import { CookieJar } from 'tough-cookie';
import { createHash } from 'node:crypto';
import { SITE } from '../src/shared/model.js';
import type { DeployPage } from './wiki-deploy-client.js';

export const DOCUMENTATION_TITLE = '物品样板文档';
export const DOCUMENTATION_REVISION = 1979;
export const DOCUMENTATION_PAGEID = 1387;
// Reviewed live on 2026-11-13; all references are read-only, never edit targets.
export const DOCUMENTATION_REFERENCES = [
  ['模块:物品配置', 785, 'Scribunto'], ['模块:物品通用', 786, 'Scribunto'],
  ['模块:物品数据', 1977, 'Scribunto'], ['模块:物品查询', 787, 'Scribunto'],
  ['模块:物品描述', 722, 'Scribunto'], ['模块:物品图片', 721, 'Scribunto'],
  ['模块:物品来源', 775, 'Scribunto'], ['模块:物品合成', 1891, 'Scribunto'],
  ['模块:物品产出', 1978, 'Scribunto'], ['模块:物品用途', 761, 'Scribunto'],
  ['模块:物品收集度', 778, 'Scribunto'], ['模块:物品趣闻', 726, 'Scribunto'],
  ['模块:地点通用', 1346, 'Scribunto'], ['模块:地点数据', 2011, 'Scribunto'],
  ['模块:地点介绍', 2012, 'Scribunto'], ['模块:地点描述', 1348, 'Scribunto'],
  ['模块:地点解锁', 2009, 'Scribunto'],
  ['模板:物品介绍', 730, 'wikitext'], ['模板:旅行介绍', 2002, 'wikitext'],
  ['模板:物品描述', 734, 'wikitext'], ['模板:物品图片', 733, 'wikitext'],
  ['模板:物品来源', 736, 'wikitext'], ['模板:物品合成', 732, 'wikitext'],
  ['模板:物品产出', 729, 'wikitext'], ['模板:物品用途', 737, 'wikitext'],
  ['模板:物品收集度', 735, 'wikitext'], ['模板:物品趣闻', 738, 'wikitext'],
  ['模板:地点简介', 1349, 'wikitext'], ['模板:地点概况', 1350, 'wikitext'],
  ['模板:地点前往', 1351, 'wikitext'], ['模板:地点描述', 1352, 'wikitext'],
  ['模板:地点掉落', 1353, 'wikitext'], ['模板:所有地点', 2097, 'wikitext'],
  ['模板:地点介绍', 216, 'wikitext'], ['模板:能否SB洪', 773, 'wikitext'],
  ['模板:物品信息/json', 2020, 'json'], ['模板:物品配方/json', 2018, 'json'],
  ['模板:物品掉落/json', 2019, 'json'], ['模板:能否SB洪/json', 1983, 'json'],
  ['模板:地点信息/json', 2100, 'json'],
] as const;
const readTitles = new Set<string>([DOCUMENTATION_TITLE, ...DOCUMENTATION_REFERENCES.map(([title]) => title)]);
const sameText = (a: string, b: string) => a.replace(/\r\n/g, '\n').trimEnd() === b.replace(/\r\n/g, '\n').trimEnd();
export class DocumentationError extends Error { constructor(public code: string, message: string) { super(message); } }
type ApiData = Record<string, any>;

// Deliberately separate from both the five-page editor and the four-page migration.
export class ItemDocumentationWiki {
  private jar = new CookieJar();
  private username: string | null = null;
  constructor(private fetcher: typeof fetch = fetch) {}

  private async request(params: Record<string, string>, post = false): Promise<ApiData> {
    const endpoint = `${SITE}/api.php`;
    const form = new URLSearchParams({ format: 'json', formatversion: '2', errorformat: 'plaintext', ...params });
    const cookie = await this.jar.getCookieString(endpoint);
    let response: Response;
    try {
      response = await this.fetcher(post ? endpoint : `${endpoint}?${form}`, {
        method: post ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(30_000),
        headers: { 'User-Agent': 'VisualJSON/0.1 (authorized item documentation update)', ...(cookie ? { Cookie: cookie } : {}), ...(post ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
        ...(post ? { body: form.toString() } : {}),
      });
      for (const value of response.headers.getSetCookie()) await this.jar.setCookie(value, endpoint);
    } catch { throw new DocumentationError('transport', 'Wiki 请求失败；未确认的写入不能自动重试'); }
    if (!response.ok) throw new DocumentationError('transport', `Wiki 返回 HTTP ${response.status}`);
    let data: ApiData;
    try { data = await response.json() as ApiData; } catch { throw new DocumentationError('transport', 'Wiki 返回非 JSON 响应'); }
    if (data.error || data.errors?.length) {
      const code = String(data.error?.code ?? data.errors[0].code).replace(/[^a-z0-9_-]/gi, '').slice(0, 60);
      throw new DocumentationError(code, `Wiki 拒绝请求 (${code})`);
    }
    return data;
  }

  async readPages(titles: string[]): Promise<Map<string, DeployPage>> {
    if (!titles.length || titles.some((title) => !readTitles.has(title))) throw new DocumentationError('scope', '读取超出文档核验范围');
    const data = await this.request({ action: 'query', prop: 'revisions|info', titles: titles.join('|'), rvprop: 'ids|timestamp|content|contentmodel', rvslots: 'main', intestactions: 'edit', curtimestamp: '1' });
    const result = new Map<string, DeployPage>();
    for (const title of titles) {
      const page = data.query?.pages?.find((entry: ApiData) => entry.title === title), revision = page?.revisions?.[0];
      if (!page || page.missing || !revision || typeof revision.slots?.main?.content !== 'string') throw new DocumentationError('revision', `${title} 无法核验源修订`);
      result.set(title, { title, missing: false, pageid: page.pageid, revid: revision.revid, timestamp: revision.timestamp, fetchedAt: data.curtimestamp, model: page.contentmodel, text: revision.slots.main.content, canEdit: page.actions?.edit === true });
    }
    return result;
  }
  async readDocument() { return (await this.readPages([DOCUMENTATION_TITLE])).get(DOCUMENTATION_TITLE)!; }

  async preflight() {
    const pages = await this.readPages([...readTitles]);
    const before = pages.get(DOCUMENTATION_TITLE)!;
    if (before.revid !== DOCUMENTATION_REVISION || before.pageid !== DOCUMENTATION_PAGEID || before.model !== 'wikitext') throw new DocumentationError('editconflict', '文档不再是已审阅的源修订，停止覆盖');
    for (const [title, revid, model] of DOCUMENTATION_REFERENCES) {
      const page = pages.get(title)!;
      if (page.revid !== revid || page.model !== model) throw new DocumentationError('dependency', `${title} 已变化，请重新审阅文档`);
    }
    return pages;
  }

  async loginBot(username: string, password: string) {
    if (!username.includes('@') || !password) throw new DocumentationError('credentials', '需要 .env 中的 MediaWiki BotPassword，值不会输出');
    try {
      const tokens = await this.request({ action: 'query', meta: 'tokens', type: 'login' });
      const token = tokens.query?.tokens?.logintoken;
      if (typeof token !== 'string') throw new DocumentationError('login-token', '无法取得登录令牌');
      const data = await this.request({ action: 'login', lgname: username, lgpassword: password, lgtoken: token }, true);
      if (data.login?.result !== 'Success') throw new DocumentationError('login', 'BotPassword 登录失败，上游详情已隐藏');
      const identity = await this.request({ action: 'query', meta: 'userinfo', uiprop: 'rights' });
      const user = identity.query?.userinfo;
      if (!user?.id || user.anon || !user.rights?.includes('edit')) throw new DocumentationError('permission', '账号没有有效编辑权限');
      this.username = String(user.name);
    } catch (error) { this.jar = new CookieJar(); this.username = null; throw error; }
  }

  async render(text: string): Promise<string> {
    const data = await this.request({ action: 'parse', title: DOCUMENTATION_TITLE, text, contentmodel: 'wikitext', prop: 'text', disablelimitreport: '1' }, true);
    if (typeof data.parse?.text !== 'string') throw new DocumentationError('parse', '无法核验文档渲染');
    return data.parse.text;
  }

  async editDocument(before: DeployPage, text: string): Promise<DeployPage> {
    if (before.title !== DOCUMENTATION_TITLE || before.revid !== DOCUMENTATION_REVISION || before.pageid !== DOCUMENTATION_PAGEID || before.model !== 'wikitext') throw new DocumentationError('scope', '只允许修改已审阅的物品样板文档');
    if (!this.username) throw new DocumentationError('identity', '发布前必须登录');
    if (sameText(text, before.text)) throw new DocumentationError('nochange', '文档没有修改，无需发布');
    const pages = await this.preflight();
    const current = pages.get(DOCUMENTATION_TITLE)!;
    if (!current.canEdit || !sameText(current.text, before.text)) throw new DocumentationError('permission', '文档不可编辑或内容已变化');
    const tokens = await this.request({ action: 'query', meta: 'tokens', type: 'csrf', assert: 'user', assertuser: this.username });
    const token = tokens.query?.tokens?.csrftoken;
    if (typeof token !== 'string') throw new DocumentationError('csrf', '无法取得编辑令牌');
    try {
      const data = await this.request({ action: 'edit', title: DOCUMENTATION_TITLE, text, summary: '按当前 Lua 更新物品样板文档：地点 v2 解锁条件树、文字作用域与旅行导航', md5: createHash('md5').update(text).digest('hex'), contentmodel: 'wikitext', baserevid: String(before.revid), nocreate: '1', starttimestamp: before.fetchedAt, assert: 'user', assertuser: this.username, watchlist: 'nochange', notminor: '1', maxlag: '5', token }, true);
      if (data.edit?.result !== 'Success' || data.edit?.captcha) throw new DocumentationError('edit-result', 'Wiki 未确认文档发布成功');
      const saved = await this.readDocument();
      if (saved.revid === before.revid || saved.pageid !== before.pageid || saved.model !== 'wikitext' || !sameText(saved.text, text)) throw new DocumentationError('verify', '文档发布后核验失败，请检查修订，勿直接重试');
      return saved;
    } catch (error) {
      if (error instanceof DocumentationError && error.code === 'transport') {
        try {
          const saved = await this.readDocument();
          if (saved.revid !== before.revid && saved.pageid === before.pageid && saved.model === 'wikitext' && sameText(saved.text, text)) return saved;
        } catch { /* Never repeat an uncertain edit. */ }
        throw new DocumentationError('uncertain', '文档写入结果未知，请检查线上修订，勿直接重试');
      }
      throw error;
    }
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
