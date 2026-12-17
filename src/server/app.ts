import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { GAME_API_INTERVAL, GAME_SCAN_CONCURRENCY, type GameScanOptions } from '../shared/game-scan.js';
import { pageDefinition, PAGES, type PublishRequest } from '../shared/model.js';
import { GameScan } from './game-scan.js';
import { ApiError, type WikiPort } from './wiki.js';
import type { SessionVault } from './vault.js';
import { runLua } from './lua-runtime.js';

export async function createApp(wiki: WikiPort, vault: SessionVault, port: number, demo = false) {
  const app = Fastify({ logger: false, bodyLimit: 3 * 1024 * 1024 });
  await app.register(cookie);
  const browserSession = randomBytes(32).toString('hex');
  const csrfToken = randomBytes(32).toString('hex');
  const instanceId = randomUUID();
  let remembered = false;
  let notice: string | undefined;
  let rememberPending = false;
  let cachedUsername: string | null = null;
  let gameScan: GameScan | undefined;
  let uploadingImages = false;
  let queue: Promise<unknown> = Promise.resolve();
  function locked<T>(operation: () => Promise<T>): Promise<T> {
    const result = queue.then(operation);
    queue = result.catch(() => undefined);
    return result;
  }
  function closeGameScan() { gameScan?.close(); gameScan = undefined; }
  function scanFor(id: string) {
    if (!gameScan || gameScan.id !== id || gameScan.owner !== cachedUsername || gameScan.expired) throw new ApiError('scanexpired', '扫描结果已失效，请重新扫描', 409);
    return gameScan;
  }
  app.addHook('onClose', async () => closeGameScan());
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
      return { ...identity, remembered, notice, csrfToken, demo, instanceId };
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'transport') throw error;
      return { username: cachedUsername, canEdit: false, remembered, notice: 'Wiki 暂时无法连接，可以继续编辑本地草稿', csrfToken, demo, instanceId };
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
      closeGameScan();
      cachedUsername = null;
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
    closeGameScan();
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

  app.post<{ Body: GameScanOptions & { pageLimit?: number } }>('/api/game-scans', {
    schema: { body: { type: 'object', additionalProperties: false, required: ['descriptions', 'images', 'omitFragments', 'intervalMs'], properties: {
      descriptions: { type: 'boolean' }, images: { type: 'boolean' }, omitFragments: { type: 'boolean' },
      quickScan: { type: 'boolean' },
      intervalMs: { type: 'integer', minimum: GAME_API_INTERVAL.min, maximum: GAME_API_INTERVAL.max },
      concurrency: { type: 'integer', minimum: GAME_SCAN_CONCURRENCY.min, maximum: GAME_SCAN_CONCURRENCY.max, default: GAME_SCAN_CONCURRENCY.default },
      pageStart: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
      pageEnd: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
      pageLimit: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    } } },
  }, async (request) => {
    if (!cachedUsername) throw new ApiError('gamesession', '请先登录 Wiki', 401);
    if (uploadingImages) throw new ApiError('scanbusy', '物品图片正在上传', 409);
    const { pageLimit, ...options } = request.body;
    const pageEnd = options.pageEnd ?? pageLimit;
    if (pageEnd !== undefined && pageEnd < (options.pageStart ?? 1)) throw new ApiError('scanrange', '结束页不能小于起始页');
    if (gameScan?.state.status === 'scanning' && gameScan.owner === cachedUsername) return gameScan.state;
    closeGameScan();
    const scan = new GameScan(cachedUsername, { ...options, pageEnd });
    gameScan = scan;
    void locked(() => scan.run(wiki));
    return scan.state;
  });
  app.get<{ Params: { id: string } }>('/api/game-scans/:id', async (request) => scanFor(request.params.id).state);
  app.post<{ Params: { id: string } }>('/api/game-scans/:id/close', async (request) => {
    scanFor(request.params.id);
    if (uploadingImages) throw new ApiError('scanbusy', '物品图片正在上传', 409);
    closeGameScan();
    return { ok: true };
  });
  app.get<{ Params: { id: string; image: string } }>('/api/game-scans/:id/images/:image', async (request, reply) => {
    if (!/^(0|[1-9][0-9]*)$/.test(request.params.image)) throw new ApiError('scanimage', '图片预览不存在', 404);
    const image = scanFor(request.params.id).preview(Number(request.params.image));
    if (!image) throw new ApiError('scanimage', '图片预览不存在', 404);
    return reply.type(image.mime).send(image.bytes);
  });
  app.get<{ Params: { id: string } }>('/api/game-scans/:id/upload-progress', async (request) => ({ progress: scanFor(request.params.id).uploadProgress }));
  app.post<{ Params: { id: string }; Body: { ids: number[] } }>('/api/game-scans/:id/upload', {
    schema: { body: { type: 'object', additionalProperties: false, required: ['ids'], properties: {
      ids: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER } },
    } } },
  }, async (request) => {
    if (uploadingImages) throw new ApiError('scanbusy', '物品图片正在上传', 409);
    const scan = scanFor(request.params.id);
    if (scan.state.status !== 'ready') throw new ApiError('scanselection', '请等扫描结束后再确认图片', 409);
    uploadingImages = true;
    try { return await locked(() => scan.upload(wiki, request.body.ids)); }
    finally { uploadingImages = false; }
  });
  return app;
}
