import { CookieJar } from 'tough-cookie';
import { equal, parseJson } from '../shared/json.js';
import { pageDefinition, SITE, type Identity, type LoginField, type LoginResult, type PageId, type PublishRequest, type Snapshot } from '../shared/model.js';
import { validateText } from '../shared/schema.js';
import { ApiError } from './api-error.js';
import { GameClient, type GameImage, type InventoryItem, type InventoryPage, type RemoteRequestOptions } from './game-api.js';

type ApiData = Record<string, any>;
type Fetcher = typeof fetch;

export { ApiError } from './api-error.js';

const messages: Record<string, string> = {
  editconflict: '线上修订已变化，请重新合并', badtoken: '编辑令牌失效，请重试', assertuserfailed: '登录账号已变化，请重新登录', assertnameduserfailed: '登录已过期，请重新登录', assertbotfailed: '账号权限不足', permissiondenied: '没有编辑权限', protectedpage: '页面受保护', maxlag: 'Wiki 正忙，请稍后重试', ratelimited: '操作频率过高，请稍后重试', readonly: 'Wiki 当前只读', missingtitle: '页面已删除或移动', abusefilter: '编辑被站点过滤器阻止', blocked: '账号被站点封禁', captcha: '站点要求编辑验证码，请保留草稿并在 Wiki 核验',
};

export interface WikiGameFile {
  filename: string;
  sha1: string;
  preview?: string;
  local: boolean;
}

export interface GameUpload {
  filename: string;
  image: GameImage;
  previousSha1?: string;
  owner: string;
}

export interface WikiPort {
  identity(options?: RemoteRequestOptions): Promise<Omit<Identity, 'remembered'>>;
  read(id: PageId, options?: RemoteRequestOptions): Promise<Snapshot>;
  readRevision(id: PageId, revid: number): Promise<Snapshot>;
  login(fields: Record<string, string | boolean>, continuing: boolean): Promise<LoginResult>;
  logout(): Promise<void>;
  publish(input: PublishRequest): Promise<Snapshot>;
  serialize(): Promise<string>;
  restore(serialized: string): Promise<void>;
  reset(): void;
  gameInventory(page: number, query: string, options: RemoteRequestOptions): Promise<InventoryPage>;
  gameImage(item: InventoryItem, options: RemoteRequestOptions): Promise<GameImage | null>;
  gameFiles(filenames: string[], options: RemoteRequestOptions): Promise<WikiGameFile[]>;
  uploadGameImage(upload: GameUpload, options: RemoteRequestOptions): Promise<void>;
}

export class WikiClient implements WikiPort {
  private jar = new CookieJar();
  private allowedLoginFields = new Set(['username', 'password']);
  private loginToken = '';
  private game = new GameClient((url, init, options) => this.fetchSite(url, init, options));
  constructor(private fetcher: Fetcher = fetch) {}

  async serialize() { return JSON.stringify(await this.jar.serialize()); }
  async restore(serialized: string) { this.jar = await CookieJar.deserialize(serialized); }
  reset() { this.jar = new CookieJar(); this.loginToken = ''; }

  private async fetchSite(url: string, init: RequestInit, options?: RemoteRequestOptions, timeout = 35_000) {
    const cookie = await this.jar.getCookieString(url);
    await options?.beforeRequest?.(options.signal);
    options?.signal?.throwIfAborted();
    const signal = AbortSignal.timeout(timeout);
    const response = await this.fetcher(url, {
      ...init,
      signal: options?.signal ? AbortSignal.any([options.signal, signal]) : signal,
      headers: { 'User-Agent': 'VisualJSON/0.1 (local MediaWiki JSON editor)', ...init.headers, ...(cookie ? { Cookie: cookie } : {}) },
    });
    for (const setCookie of response.headers.getSetCookie()) await this.jar.setCookie(setCookie, url);
    return response;
  }

  private async request(params: Record<string, string>, post: boolean | FormData = false, options?: RemoteRequestOptions): Promise<ApiData> {
    const endpoint = `${SITE}/api.php`;
    const form = new URLSearchParams({ format: 'json', formatversion: '2', errorformat: 'plaintext', ...params });
    const multipart = post instanceof FormData;
    if (multipart) for (const [name, value] of form) post.set(name, value);
    let response: Response;
    try {
      response = await this.fetchSite(post ? endpoint : `${endpoint}?${form}`, {
        method: post ? 'POST' : 'GET', redirect: 'manual',
        ...(post === true ? { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() } : {}),
        ...(multipart ? { body: post } : {}),
      }, options, 25_000);
    } catch {
      options?.signal?.throwIfAborted();
      throw new ApiError('transport', '无法连接 Wiki，请检查网络', 502);
    }
    if (response.status === 429 && options) throw new ApiError('ratelimited', messages.ratelimited, 429);
    if (!response.ok) throw new ApiError('transport', `Wiki 返回 HTTP ${response.status}`, 502);
    let data: ApiData;
    try { data = await response.json() as ApiData; } catch { throw new ApiError('transport', 'Wiki 返回了非 JSON 响应', 502); }
    if (data.error || data.errors?.length) {
      const code = String(data.error?.code ?? data.errors[0].code);
      // Never surface arbitrary upstream parameter dumps containing tokens or credentials.
      throw new ApiError(code, messages[code] ?? `Wiki 拒绝请求 (${code.replace(/[^a-z0-9_-]/gi, '').slice(0, 60)})`, code === 'editconflict' ? 409 : 400);
    }
    return data;
  }

  async identity(options?: RemoteRequestOptions) {
    const data = await this.request({ action: 'query', meta: 'userinfo', uiprop: 'rights' }, false, options);
    const user = data.query?.userinfo;
    return { username: user?.id && !user.anon ? String(user.name) : null, canEdit: Boolean(user?.id && user.rights?.includes('edit')) };
  }

  async read(id: PageId, options?: RemoteRequestOptions): Promise<Snapshot> { return this.readRevision(id, 0, options); }

  async readRevision(id: PageId, revid: number, options?: RemoteRequestOptions): Promise<Snapshot> {
    const definition = pageDefinition(id);
    const data = await this.request({ action: 'query', prop: 'revisions|info', titles: definition.title, rvprop: 'ids|timestamp|content|contentmodel', rvslots: 'main', intestactions: 'edit', curtimestamp: '1', ...(revid ? { rvstartid: String(revid), rvendid: String(revid), rvlimit: '1' } : {}) }, false, options);
    const page = data.query?.pages?.[0];
    const revision = page?.revisions?.[0];
    const text = revision?.slots?.main?.content;
    if (!page || page.missing || !revision || typeof text !== 'string') throw new ApiError('missingtitle', '页面不存在或无法读取修订', 409);
    if (revid && revision.revid !== revid) throw new ApiError('revision', '无法核验草稿历史修订', 409);
    if (page.title !== definition.title || page.contentmodel !== 'json') throw new ApiError('contentmodel', '页面标题或内容模型已改变', 409);
    parseJson(text);
    return { id, title: definition.title, pageid: page.pageid, revid: revision.revid, timestamp: revision.timestamp, fetchedAt: data.curtimestamp, text, canEdit: page.actions?.edit === true };
  }

  gameInventory(page: number, query: string, options: RemoteRequestOptions) { return this.game.inventory(page, query, options); }
  gameImage(item: InventoryItem, options: RemoteRequestOptions) { return this.game.image(item, options); }

  async gameFiles(filenames: string[], options: RemoteRequestOptions): Promise<WikiGameFile[]> {
    const titles = filenames.map((name) => `File:${name}`).join('|');
    const data = await this.request({ action: 'query', titles, prop: 'imageinfo', iiprop: 'sha1|url', iiurlwidth: '160' }, false, options);
    if (!Array.isArray(data.query?.pages)) throw new ApiError('wikiimage', '无法核对 Wiki 图片', 502);
    return data.query.pages.flatMap((page: ApiData) => {
      if (!page.imagerepository) return [];
      const info = page.imageinfo?.[0];
      if (page.ns !== 6 || typeof page.title !== 'string' || !/^[a-f0-9]{40}$/i.test(info?.sha1)) throw new ApiError('wikiimage', '无法读取同名 Wiki 文件的校验值', 502);
      const imageUrl = URL.parse(info.thumburl ?? info.url ?? '', SITE);
      const preview = imageUrl?.origin === SITE && info.url ? imageUrl.href : undefined;
      return [{ filename: page.title.slice(page.title.indexOf(':') + 1), sha1: info.sha1.toLowerCase(), preview, local: page.imagerepository === 'local' }];
    });
  }

  async uploadGameImage({ filename, image, previousSha1, owner }: GameUpload, options: RemoteRequestOptions) {
    const check = async () => (await this.gameFiles([filename], options))[0];
    const assertTarget = (file: WikiGameFile | undefined) => {
      if (file?.sha1 !== previousSha1 || (file && !file.local)) throw new ApiError('imageconflict', 'Wiki 同名图片已变化，请重新扫描', 409);
    };
    const current = await check();
    if (current?.local && current.sha1 === image.sha1) return;
    assertTarget(current);
    const auth = { assert: 'user', assertuser: owner };
    const { query } = await this.request({ action: 'query', meta: 'tokens', type: 'csrf', ...auth }, false, options);
    const token = query?.tokens?.csrftoken;
    if (typeof token !== 'string' || token === '+\\') throw new ApiError('assertuserfailed', 'Wiki 登录已过期，请重新登录', 401);
    const fields = { action: 'upload', filename, token, ...auth, comment: 'VisualJSON：同步游戏物品图片', watchlist: 'nochange', maxlag: '5' };
    const file = new FormData();
    file.set('file', new Blob([new Uint8Array(image.bytes)], { type: image.mime }), filename);
    try {
      let { upload } = await this.request(fields, file, options);
      if (upload?.result === 'Warning' && previousSha1 && typeof upload.filekey === 'string'
        && Object.keys(upload.warnings ?? {}).join() === 'exists') {
        assertTarget(await check());
        ({ upload } = await this.request({ ...fields, filekey: upload.filekey, ignorewarnings: '1' }, true, options));
      }
      if (upload?.result === 'Warning' && (await check())?.sha1 === image.sha1) return;
      if (upload?.result !== 'Success') throw new ApiError('uploadwarning', 'Wiki 拒绝上传或报告了文件警告，请在 Wiki 中核对');
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'transport') throw error;
      try { if ((await check())?.sha1 === image.sha1) return; } catch { /* The write may have reached the Wiki. */ }
      throw new ApiError('uploaduncertain', '上传结果待确认，请重新扫描后核对', 409);
    }
    if ((await check())?.sha1 !== image.sha1) throw new ApiError('uploaduncertain', 'Wiki 文件校验结果已变化，请重新扫描', 409);
  }

  async login(fields: Record<string, string | boolean>, continuing: boolean): Promise<LoginResult> {
    if (!continuing) {
      // A new login cannot reuse another account's authenticated cookies.
      this.jar = new CookieJar();
      this.allowedLoginFields = new Set(['username', 'password', 'rememberMe']);
      this.loginToken = (await this.request({ action: 'query', meta: 'tokens', type: 'login' })).query.tokens.logintoken;
    }
    if (!this.loginToken) throw new ApiError('loginstate', '认证流程已失效，请重新登录');
    const approved: Record<string, string> = {};
    for (const [name, value] of Object.entries(fields)) if (this.allowedLoginFields.has(name)) approved[name] = typeof value === 'boolean' ? (value ? '1' : '0') : value;
    const data = await this.request({ ...approved, action: 'clientlogin', logintoken: this.loginToken, loginmessageformat: 'raw', loginmergerequestfields: '1', ...(continuing ? { logincontinue: '1' } : { loginreturnurl: `${SITE}/` }) }, true);
    const result = data.clientlogin;
    if (result?.status === 'PASS') { this.loginToken = ''; return { status: 'PASS', username: typeof result.username === 'string' ? result.username : undefined }; }
    if (result?.status === 'UI') {
      const fieldMap: Record<string, any> = result.fields ?? Object.assign({}, ...(result.requests ?? []).map((request: any) => request.fields ?? {}));
      const required: LoginField[] = Object.entries(fieldMap).map(([name, field]) => ({ name, type: String(field.type ?? 'string'), label: String(field.label ?? name), optional: Boolean(field.optional) }));
      this.allowedLoginFields = new Set(required.map((field) => field.name));
      if (required.some((field) => !['string', 'password', 'checkbox'].includes(field.type))) return { status: 'FAIL', message: '站点要求当前工具不支持的认证方式，请在 Wiki 核验后重试' };
      return { status: 'UI', message: '请完成额外认证', fields: required };
    }
    if (['REDIRECT', 'RESTART'].includes(result?.status)) return { status: result.status, message: '站点要求第三方或账户关联认证，当前工具不支持该流程' };
    this.loginToken = '';
    return { status: 'FAIL', message: '登录失败，请检查账号、密码或站点认证要求' };
  }

  async logout() {
    try {
      const token = (await this.request({ action: 'query', meta: 'tokens', type: 'csrf' })).query.tokens.csrftoken;
      await this.request({ action: 'logout', token }, true);
    } finally { this.jar = new CookieJar(); this.loginToken = ''; }
  }

  async publish(input: PublishRequest): Promise<Snapshot> {
    let content;
    try { content = validateText(input.id, input.text); }
    catch { throw new ApiError('validation', 'JSON 语法或业务结构不合法，请检查本地内容'); }
    const identity = await this.identity();
    if (identity.username !== input.owner) throw new ApiError('assertuserfailed', '当前账号与草稿账号不同或登录已过期', 401);
    if (!identity.canEdit) throw new ApiError('permissiondenied', '当前账号没有编辑权限', 403);
    const remote = await this.read(input.id);
    if (remote.revid !== input.expectedRevid || remote.pageid !== input.expectedPageid) throw new ApiError('editconflict', messages.editconflict, 409);
    if (input.id === 'locations' && parseJson(remote.text).schemaVersion === 2 && content.schemaVersion !== 2) throw new ApiError('validation', '地点页已迁移至版本2，不能发布旧格式覆盖新条件');
    if (!remote.canEdit) throw new ApiError('permissiondenied', '该页面不可编辑', 403);
    const getToken = async () => (await this.request({ action: 'query', meta: 'tokens', type: 'csrf', assert: 'user', assertuser: input.owner })).query.tokens.csrftoken as string;
    let token = await getToken();
    const params = () => ({ action: 'edit', title: pageDefinition(input.id).title, text: input.text, summary: input.summary || 'VisualJSON：更新数据', baserevid: String(input.expectedRevid), starttimestamp: input.starttimestamp, assert: 'user', assertuser: input.owner, nocreate: '1', watchlist: 'nochange', maxlag: '5', token });
    try {
      let response: ApiData;
      try { response = await this.request(params(), true); }
      catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'badtoken') throw error;
        token = await getToken();
        response = await this.request(params(), true);
      }
      if (response.edit?.captcha) throw new ApiError('captcha', messages.captcha);
      if (response.edit?.result !== 'Success') throw new ApiError('editfailed', 'Wiki 未确认编辑成功，请保留草稿');
      const saved = await this.read(input.id);
      if (!equal(parseJson(saved.text), content)) throw new ApiError('uncertain', '发布后内容已变化，结果需要重新核验', 409);
      return saved;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'transport') {
        try {
          const saved = await this.read(input.id);
          if (saved.revid !== input.expectedRevid && equal(parseJson(saved.text), content)) return saved;
        } catch { /* State remains explicitly unknown; never retry an uncertain write. */ }
        throw new ApiError('uncertain', '发布响应丢失，结果待确认；请重新读取，勿直接重复发布', 502);
      }
      throw error;
    }
  }
}
