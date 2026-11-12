import { CookieJar } from 'tough-cookie';
import { createHash } from 'node:crypto';
import { equal, parseJson } from '../src/shared/json.js';
import { SITE } from '../src/shared/model.js';

export const DEPLOY_TARGETS = [
  { title: '模块:地点解锁', file: 'lua/place_unlock.lua', model: 'Scribunto', expectedRevid: null },
  { title: '模板:地点信息/json', file: 'lua/simulation/locations-v2.json', model: 'json', expectedRevid: 2007 },
  { title: '模块:地点数据', file: 'lua/place_data.lua', model: 'Scribunto', expectedRevid: 1683 },
  { title: '模块:地点介绍', file: 'lua/place_intro.lua', model: 'Scribunto', expectedRevid: 1899 },
] as const;
export type DeployTitle = (typeof DEPLOY_TARGETS)[number]['title'];
export interface DeployPage { title: string; pageid?: number; revid?: number; timestamp?: string; fetchedAt: string; missing: boolean; model: string; text: string; canEdit: boolean }
export class DeploymentError extends Error { constructor(public code: string, message: string) { super(message); } }
type ApiData = Record<string, any>;
const readTitles = new Set<string>([...DEPLOY_TARGETS.map((target) => target.title), '模块:物品通用']);

export function sameDeployContent(model: string, a: string, b: string) {
  return model === 'json' ? equal(parseJson(a), parseJson(b)) : a.replace(/\r\n/g, '\n').trimEnd() === b.replace(/\r\n/g, '\n').trimEnd();
}

// Separate from the browser proxy: a fixed four-page deployment, not an open editor.
export class DeploymentWiki {
  private jar = new CookieJar();
  private username: string | null = null;
  constructor(private fetcher: typeof fetch = fetch) {}

  private async request(params: Record<string, string>, post = false): Promise<ApiData> {
    const endpoint = `${SITE}/api.php`;
    const form = new URLSearchParams({ format: 'json', formatversion: '2', errorformat: 'plaintext', ...params });
    const cookie = await this.jar.getCookieString(endpoint);
    let response: Response;
    try {
      response = await this.fetcher(post ? endpoint : `${endpoint}?${form}`, { method: post ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(30_000), headers: { 'User-Agent': 'VisualJSON/0.1 (authorized place-unlock migration)', ...(cookie ? { Cookie: cookie } : {}), ...(post ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, ...(post ? { body: form.toString() } : {}) });
      for (const value of response.headers.getSetCookie()) await this.jar.setCookie(value, endpoint);
    } catch { throw new DeploymentError('transport', 'Wiki 网络请求失败，未确认的写入不能自动重试'); }
    if (!response.ok) throw new DeploymentError('transport', `Wiki 返回 HTTP ${response.status}`);
    let data: ApiData;
    try { data = await response.json() as ApiData; } catch { throw new DeploymentError('transport', 'Wiki 响应不是 JSON'); }
    if (data.error || data.errors?.length) {
      const code = String(data.error?.code ?? data.errors[0].code).replace(/[^a-z0-9_-]/gi, '').slice(0, 60);
      throw new DeploymentError(code, `Wiki 拒绝请求 (${code})`);
    }
    return data;
  }

  async loginBot(username: string, password: string) {
    if (!username || !password || !username.includes('@')) throw new DeploymentError('credentials', '.env 的 wikiUser/wikiKey 必须是 MediaWiki BotPassword 账密');
    const tokens = await this.request({ action: 'query', meta: 'tokens', type: 'login' });
    const token = tokens.query?.tokens?.logintoken;
    if (typeof token !== 'string') throw new DeploymentError('login-token', '无法取得登录令牌');
    const data = await this.request({ action: 'login', lgname: username, lgpassword: password, lgtoken: token }, true);
    if (data.login?.result !== 'Success') throw new DeploymentError('login', 'BotPassword 登录失败；上游详细响应已隐藏');
    const identity = await this.request({ action: 'query', meta: 'userinfo', uiprop: 'rights' });
    const user = identity.query?.userinfo;
    if (!user?.id || user.anon || !user.rights?.includes('edit')) throw new DeploymentError('permission', 'Bot 登录未获得有效身份或编辑权限');
    this.username = String(user.name);
    return this.username;
  }

  async read(title: string): Promise<DeployPage> {
    if (!readTitles.has(title)) throw new DeploymentError('scope', '页面不在此次部署范围');
    const data = await this.request({ action: 'query', prop: 'revisions|info', titles: title, rvprop: 'ids|timestamp|content|contentmodel', rvslots: 'main', intestactions: 'edit', curtimestamp: '1' });
    const page = data.query?.pages?.[0], revision = page?.revisions?.[0];
    if (!page || page.title !== title) throw new DeploymentError('page', 'Wiki 页面标题已改变');
    const missing = page.missing === true;
    if (!missing && (!revision || typeof revision.slots?.main?.content !== 'string')) throw new DeploymentError('revision', '无法读取 Wiki 修订');
    return { title, missing, model: page.contentmodel, pageid: missing ? undefined : page.pageid, revid: revision?.revid, timestamp: revision?.timestamp, fetchedAt: data.curtimestamp, text: missing ? '' : revision.slots.main.content, canEdit: page.actions?.edit === true };
  }

  async edit(target: DeployTitle, before: DeployPage, text: string): Promise<DeployPage> {
    const definition = DEPLOY_TARGETS.find((entry) => entry.title === target);
    if (!definition || before.title !== target) throw new DeploymentError('scope', '编辑目标超出部署范围');
    if (!this.username) throw new DeploymentError('identity', '发布前必须登录');
    const current = await this.read(target);
    if (current.missing !== before.missing || current.revid !== before.revid || current.pageid !== before.pageid) throw new DeploymentError('editconflict', `${target} 修订已变化，停止覆盖`);
    if (!current.canEdit || (!current.missing && current.model !== definition.model)) throw new DeploymentError('permission', `${target} 权限或内容模型不符合预期`);
    const tokens = await this.request({ action: 'query', meta: 'tokens', type: 'csrf', assert: 'user', assertuser: this.username });
    const token = tokens.query?.tokens?.csrftoken;
    if (typeof token !== 'string') throw new DeploymentError('csrf', '无法取得编辑令牌');
    try {
      const data = await this.request({ action: 'edit', title: target, text, summary: 'VisualJSON：地点解锁迁移为 and/or 条件树，支持 use；校正太阳持有条件', md5: createHash('md5').update(text).digest('hex'), contentmodel: definition.model, assert: 'user', assertuser: this.username, starttimestamp: before.fetchedAt, ...(before.missing ? { createonly: '1' } : { nocreate: '1', baserevid: String(before.revid) }), watchlist: 'nochange', notminor: '1', maxlag: '5', token }, true);
      if (data.edit?.result !== 'Success' || data.edit?.captcha) throw new DeploymentError('edit-result', `${target} 未确认发布成功`);
      const saved = await this.read(target);
      if (saved.missing || saved.model !== definition.model || !sameDeployContent(definition.model, saved.text, text)) throw new DeploymentError('verify', `${target} 发布后内容核验失败`);
      return saved;
    } catch (error) {
      if (error instanceof DeploymentError && error.code === 'transport') {
        try {
          const saved = await this.read(target);
          if (!saved.missing && saved.revid !== before.revid && saved.model === definition.model && sameDeployContent(definition.model, saved.text, text)) return saved;
        } catch { /* Preserve uncertainty; never blindly repeat the write. */ }
        throw new DeploymentError('uncertain', `${target} 写入结果未知，请检查线上修订，勿直接重试`);
      }
      throw error;
    }
  }

  async renderRoutes(names: string[]): Promise<string> {
    if (names.some((name) => /[|{}\r\n]/.test(name))) throw new DeploymentError('render', '地点名称不适合模板验证');
    const text = names.map((name) => `== ${name} ==\n{{地点前往|地点名=${name}|分类=否}}`).join('\n');
    const data = await this.request({ action: 'parse', title: 'VisualJSON本地部署验证', text, contentmodel: 'wikitext', prop: 'text', disablelimitreport: '1' }, true);
    if (typeof data.parse?.text !== 'string') throw new DeploymentError('parse', '无法取得 Wiki 渲染结果');
    return data.parse.text;
  }

  async logout() {
    try {
      if (this.username) {
        const tokens = await this.request({ action: 'query', meta: 'tokens', type: 'csrf' });
        await this.request({ action: 'logout', token: tokens.query.tokens.csrftoken }, true);
      }
    } finally { this.username = null; this.jar = new CookieJar(); }
  }
}
