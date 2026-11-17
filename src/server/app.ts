import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { pageDefinition, PAGES, type PublishRequest } from '../shared/model.js';
import { ApiError, type WikiPort } from './wiki.js';
import type { SessionVault } from './vault.js';
import { runLua } from './lua-runtime.js';

export async function createApp(wiki: WikiPort, vault: SessionVault, port: number, demo = false) {
  const app = Fastify({ logger: false, bodyLimit: 3 * 1024 * 1024 });
  await app.register(cookie);
  const browserSession = randomBytes(32).toString('hex');
  const csrfToken = randomBytes(32).toString('hex');
  let remembered = false;
  let notice: string | undefined;
  let rememberPending = false;
  let cachedUsername: string | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  function locked<T>(operation: () => Promise<T>): Promise<T> {
    const result = queue.then(operation);
    queue = result.catch(() => undefined);
    return result;
  }
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins = new Set([...hosts].map((host) => `http://${host}`));
  app.addHook('onRequest', async (request, reply) => {
    if (!hosts.has(request.headers.host ?? '')) return reply.code(403).send({ code: 'host', message: '拒绝不受信任的 Host' });
    const origin = request.headers.origin;
    if ((origin && !origins.has(origin)) || request.headers['sec-fetch-site'] === 'cross-site') return reply.code(403).send({ code: 'origin', message: '拒绝跨站请求' });
    reply.header('X-Content-Type-Options', 'nosniff').header('Referrer-Policy', 'no-referrer');
    if (!request.url.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    if (request.url === '/api/session' && request.method === 'GET') return;
    if (request.cookies.visualjson !== browserSession) return reply.code(401).send({ code: 'localsession', message: '本地服务已重启，请刷新页面' });
    if (request.method !== 'GET') {
      const supplied = request.headers['x-visualjson-token'];
      if (typeof supplied !== 'string' || !/^[a-f0-9]{64}$/.test(supplied) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(csrfToken))) return reply.code(403).send({ code: 'csrf', message: '本地请求验证失败，请刷新页面' });
      if (!request.headers['content-type']?.startsWith('application/json')) return reply.code(415).send({ code: 'contenttype', message: '请求必须是 JSON' });
    }
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) return reply.code(error.status).send({ code: error.code, message: error.message });
    if (error && typeof error === 'object' && 'validation' in error) return reply.code(400).send({ code: 'validation', message: '请求格式不正确' });
    return reply.code(500).send({ code: 'internal', message: '本地操作失败，请保留草稿后重试' });
  });

  try {
    const stored = await vault.load();
    if (stored) {
      await wiki.restore(stored.serialized);
      cachedUsername = stored.username;
      remembered = true;
      const identity = await wiki.identity();
      if (identity.username !== stored.username) {
        wiki.reset(); cachedUsername = null; remembered = false;
        await vault.clear();
        notice = '记住的登录已失效，请重新登录';
      }
    }
  } catch { notice = '无法恢复安全存储的会话，请重新登录；不会明文降级'; }

  async function persist() {
    if (!remembered) return;
    let identity;
    try { identity = await wiki.identity(); }
    catch { notice = '暂时无法核验 Wiki 会话，安全存储的旧会话未更新'; return; }
    try {
      if (!identity.username) { remembered = false; await vault.clear(); return; }
      await vault.save({ username: identity.username, serialized: await wiki.serialize() });
    } catch {
      remembered = false;
      try { await vault.clear(); notice = '安全会话保存失败，本次仅保持内存登录'; }
      catch { notice = '安全会话保存及旧凭据清理失败，请检查 Windows 凭据管理器；不会明文降级'; }
    }
  }

  app.get('/api/session', async (_request, reply) => locked(async () => {
    reply.setCookie('visualjson', browserSession, { path: '/', httpOnly: true, sameSite: 'strict' });
    try {
      const identity = await wiki.identity(); cachedUsername = identity.username;
      return { ...identity, remembered, notice, csrfToken, demo };
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'transport') throw error;
      return { username: cachedUsername, canEdit: false, remembered, notice: 'Wiki 暂时无法连接，可以继续编辑本地草稿', csrfToken, demo };
    }
  }));
  app.get<{ Params: { id: string } }>('/api/pages/:id', async (request) => locked(async () => {
    let definition;
    try { definition = pageDefinition(request.params.id); } catch { throw new ApiError('page', '只允许编辑指定的六张业务JSON表'); }
    const page = await wiki.read(definition.id);
    await persist();
    return page;
  }));
  app.get<{ Params: { id: string; revid: string } }>('/api/pages/:id/revisions/:revid', async (request) => locked(async () => {
    let definition;
    try { definition = pageDefinition(request.params.id); } catch { throw new ApiError('page', '不支持的页面'); }
    const revid = Number(request.params.revid);
    if (!Number.isSafeInteger(revid) || revid <= 0) throw new ApiError('revision', '修订号不合法');
    return wiki.readRevision(definition.id, revid);
  }));
  app.post<{ Body: { fields: Record<string, string | boolean>; remember: boolean; continuing: boolean } }>('/api/login', {
    schema: { body: { type: 'object', required: ['fields', 'remember', 'continuing'], additionalProperties: false, properties: { fields: { type: 'object', maxProperties: 30, additionalProperties: { anyOf: [{ type: 'string', maxLength: 1000 }, { type: 'boolean' }] } }, remember: { type: 'boolean' }, continuing: { type: 'boolean' } } } },
  }, async (request) => locked(async () => {
    if (!request.body.continuing) {
      rememberPending = request.body.remember;
      remembered = false;
      notice = undefined;
      // Remove a previous persisted account before switching accounts.
      try { await vault.clear(); } catch { notice = '安全存储不可用或旧凭据清理失败，本次仅内存登录；请检查 Windows 凭据管理器'; rememberPending = false; }
    }
    const result = await wiki.login({ ...request.body.fields, rememberMe: rememberPending }, request.body.continuing);
    if (result.status === 'PASS') { cachedUsername = result.username ?? null; remembered = rememberPending; await persist(); }
    return result;
  }));
  app.post('/api/logout', async () => locked(async () => {
    let remoteFailed = false;
    try { await wiki.logout(); } catch { remoteFailed = true; }
    remembered = false;
    cachedUsername = null;
    rememberPending = false;
    try { await vault.clear(); } catch { throw new ApiError('vault', '内存登录已退出，但系统凭据清理失败，请检查 Windows 凭据管理器'); }
    notice = remoteFailed ? '本地登录已清理，Wiki 远端注销未确认' : undefined;
    return { ok: true, notice };
  }));
  app.post<{ Body: { condition?: unknown } }>('/api/unlock-preview', {
    bodyLimit: 256 * 1024,
    schema: { body: { type: 'object', additionalProperties: false, properties: { condition: {} } } },
  }, async (request) => runLua('render', request.body.condition));
  app.post<{ Body: PublishRequest }>('/api/publish', {
    schema: { body: { type: 'object', required: ['id', 'owner', 'expectedRevid', 'expectedPageid', 'starttimestamp', 'text', 'summary'], additionalProperties: false, properties: { id: { enum: PAGES.map((page) => page.id) }, owner: { type: 'string', minLength: 1, maxLength: 255 }, expectedRevid: { type: 'integer', minimum: 1 }, expectedPageid: { type: 'integer', minimum: 1 }, starttimestamp: { type: 'string', format: 'date-time' }, text: { type: 'string', maxLength: 2 * 1024 * 1024 }, summary: { type: 'string', maxLength: 500 } } } },
  }, async (request) => locked(async () => { const saved = await wiki.publish(request.body); await persist(); return saved; }));
  return app;
}
