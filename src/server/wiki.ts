import { CookieJar } from 'tough-cookie';
import { equal, parseJson } from '../shared/json.js';
import { pageDefinition, SITE, type Identity, type LoginField, type LoginResult, type PageId, type PublishRequest, type Snapshot } from '../shared/model.js';
import { validateText } from '../shared/schema.js';

type ApiData = Record<string, any>;
type Fetcher = typeof fetch;

export class ApiError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}

const messages: Record<string, string> = {
  editconflict: '线上修订已变化，请重新合并', badtoken: '编辑令牌失效，请重试', assertuserfailed: '登录账号已变化，请重新登录', assertnameduserfailed: '登录已过期，请重新登录', assertbotfailed: '账号权限不足', permissiondenied: '没有编辑权限', protectedpage: '页面受保护', maxlag: 'Wiki 正忙，请稍后重试', ratelimited: '操作频率过高，请稍后重试', readonly: 'Wiki 当前只读', missingtitle: '页面已删除或移动', abusefilter: '编辑被站点过滤器阻止', blocked: '账号被站点封禁', captcha: '站点要求编辑验证码，请保留草稿并在 Wiki 核验',
};

export interface WikiPort {
  identity(): Promise<Omit<Identity, 'remembered'>>;
  read(id: PageId): Promise<Snapshot>;
  readRevision(id: PageId, revid: number): Promise<Snapshot>;
  login(fields: Record<string, string | boolean>, continuing: boolean): Promise<LoginResult>;
  logout(): Promise<void>;
  publish(input: PublishRequest): Promise<Snapshot>;
  serialize(): Promise<string>;
  restore(serialized: string): Promise<void>;
  reset(): void;
}

export class WikiClient implements WikiPort {
  private jar = new CookieJar();
  private allowedLoginFields = new Set(['username', 'password']);
  private loginToken = '';
  constructor(private fetcher: Fetcher = fetch) {}

  async serialize() { return JSON.stringify(await this.jar.serialize()); }
  async restore(serialized: string) { this.jar = await CookieJar.deserialize(serialized); }
  reset() { this.jar = new CookieJar(); this.loginToken = ''; }

  private async request(params: Record<string, string>, post = false): Promise<ApiData> {
    const endpoint = `${SITE}/api.php`;
    const form = new URLSearchParams({ format: 'json', formatversion: '2', errorformat: 'plaintext', ...params });
    const cookie = await this.jar.getCookieString(endpoint);
    let response: Response;
    try {
      response = await this.fetcher(post ? endpoint : `${endpoint}?${form}`, {
        method: post ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(25_000),
        headers: { 'User-Agent': 'VisualJSON/0.1 (local MediaWiki JSON editor)', ...(cookie ? { Cookie: cookie } : {}), ...(post ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
        ...(post ? { body: form.toString() } : {}),
      });
      for (const setCookie of response.headers.getSetCookie()) await this.jar.setCookie(setCookie, endpoint);
    } catch { throw new ApiError('transport', '无法连接 Wiki，请检查网络', 502); }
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

  async identity() {
    const data = await this.request({ action: 'query', meta: 'userinfo', uiprop: 'rights' });
    const user = data.query?.userinfo;
    return { username: user?.id && !user.anon ? String(user.name) : null, canEdit: Boolean(user?.id && user.rights?.includes('edit')) };
  }

  async read(id: PageId): Promise<Snapshot> { return this.readRevision(id, 0); }

  async readRevision(id: PageId, revid: number): Promise<Snapshot> {
    const definition = pageDefinition(id);
    const data = await this.request({ action: 'query', prop: 'revisions|info', titles: definition.title, rvprop: 'ids|timestamp|content|contentmodel', rvslots: 'main', intestactions: 'edit', curtimestamp: '1', ...(revid ? { rvstartid: String(revid), rvendid: String(revid), rvlimit: '1' } : {}) });
    const page = data.query?.pages?.[0];
    const revision = page?.revisions?.[0];
    const text = revision?.slots?.main?.content;
    if (!page || page.missing || !revision || typeof text !== 'string') throw new ApiError('missingtitle', '页面不存在或无法读取修订', 409);
    if (revid && revision.revid !== revid) throw new ApiError('revision', '无法核验草稿历史修订', 409);
    if (page.title !== definition.title || page.contentmodel !== 'json') throw new ApiError('contentmodel', '页面标题或内容模型已改变', 409);
    parseJson(text);
    return { id, title: definition.title, pageid: page.pageid, revid: revision.revid, timestamp: revision.timestamp, fetchedAt: data.curtimestamp, text, canEdit: page.actions?.edit === true };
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
