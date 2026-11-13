import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { buildItemDocumentation, DOCUMENTATION_REPLACEMENTS, jsonExamples, PLACE_SECTION_END, PLACE_SECTION_START } from '../scripts/item-documentation-content.js';
import { DOCUMENTATION_PAGEID, DOCUMENTATION_REFERENCES, DOCUMENTATION_REVISION, DOCUMENTATION_TITLE, ItemDocumentationWiki } from '../scripts/item-documentation-wiki.js';
import { auditLua } from '../scripts/wiki-lua-audit.js';
import { verifyDocumentationHtml } from '../scripts/verify-item-documentation.js';
import type { DeployPage } from '../scripts/wiki-deploy-client.js';

const place = readFileSync(new URL('../wiki/item-documentation-place.wikitext', import.meta.url), 'utf8');
const sources = {
  '模块:地点解锁': readFileSync(new URL('../lua/place_unlock.lua', import.meta.url), 'utf8'),
  '模块:物品通用': 'return {trim = mw.text.trim, literal = function(value) return tostring(value) end, link = function(value) return value end}',
};
function harness() {
  const pages = new Map<string, DeployPage>(DOCUMENTATION_REFERENCES.map(([title, revid, model], index) => [title, { title, revid, model, missing: false, pageid: index + 10, text: model === 'Scribunto' ? 'return {}' : '{}', canEdit: true, fetchedAt: '2026-11-13T00:00:00Z' }]));
  pages.set(DOCUMENTATION_TITLE, { title: DOCUMENTATION_TITLE, revid: DOCUMENTATION_REVISION, pageid: DOCUMENTATION_PAGEID, model: 'wikitext', missing: false, text: 'Reviewed original content', canEdit: true, fetchedAt: '2026-11-13T00:00:00Z' });
  const writes: URLSearchParams[] = [];
  let loggedIn = false, loseResponse = false, race = false;
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    expect(new URL(String(input)).origin).toBe('https://wum.hetonger.cn');
    const params = init?.method === 'POST' ? new URLSearchParams(String(init.body)) : new URL(String(input)).searchParams;
    const respond = (data: unknown, cookie?: string) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
    if (params.get('action') === 'login') { loggedIn = true; return respond({ login: { result: 'Success' } }, 'wiki-session=example; Secure; Path=/'); }
    if (params.get('action') === 'logout') { loggedIn = false; return respond({}); }
    if (params.get('meta') === 'tokens') return respond({ query: { tokens: params.get('type') === 'login' ? { logintoken: 'fake-login-token' } : { csrftoken: 'fake-csrf-token' } } });
    if (params.get('meta') === 'userinfo') return respond({ query: { userinfo: loggedIn ? { id: 1, name: 'Test', rights: ['read', 'edit'] } : { id: 0, anon: true, rights: [] } } });
    if (params.get('action') === 'parse') return respond({ parse: { text: '<p>Read-only preview</p>' } });
    if (params.get('action') === 'edit') {
      writes.push(params);
      if (race) return respond({ error: { code: 'editconflict', info: 'fake-password parameter dump' } });
      const target = params.get('title')!;
      pages.set(target, { ...pages.get(target)!, revid: 2200, text: params.get('text')! });
      if (loseResponse) throw new Error('response lost');
      return respond({ edit: { result: 'Success' } });
    }
    return respond({ curtimestamp: '2026-11-13T00:00:00Z', query: { pages: params.get('titles')!.split('|').map((title) => {
      const page = pages.get(title)!;
      return { title, pageid: page.pageid, contentmodel: page.model, actions: { edit: page.canEdit }, revisions: [{ revid: page.revid, timestamp: page.fetchedAt, slots: { main: { content: page.text } } }] };
    }) } });
  }) as unknown as typeof fetch;
  return { wiki: new ItemDocumentationWiki(fetcher), pages, writes, fetcher, loseResponse: () => { loseResponse = true; }, race: () => { race = true; } };
}

describe('item documentation content', () => {
  it('preserves unrelated text and applies each exact reviewed correction once', () => {
    const before = 'Untouched introduction\n' + DOCUMENTATION_REPLACEMENTS.map(([old]) => old).join('\n') + '\n' + PLACE_SECTION_START + '\nOld place section\n' + PLACE_SECTION_END + '\nUntouched footer';
    const text = buildItemDocumentation(before, place);
    expect(text.startsWith('Untouched introduction\n')).toBe(true);
    expect(text.endsWith(PLACE_SECTION_END + '\nUntouched footer')).toBe(true);
    expect(text).not.toContain('Old place section');
    for (const [, replacement] of DOCUMENTATION_REPLACEMENTS) expect(text).toContain(replacement);
  });
  it('stops rather than partially rewriting changed or duplicate source text', () => {
    expect(() => buildItemDocumentation('changed source', place)).toThrow('章节边界');
    expect(() => buildItemDocumentation(PLACE_SECTION_START + '\n' + PLACE_SECTION_END, place)).toThrow('停止替换');
    expect(() => buildItemDocumentation(PLACE_SECTION_START + PLACE_SECTION_START + PLACE_SECTION_END, place)).toThrow('章节边界');
  });
  it('has six valid JSON examples and validates all five unlock trees in the actual Lua module', () => {
    const examples = jsonExamples(place);
    expect(examples).toHaveLength(6);
    for (const example of examples.slice(1)) expect(auditLua(sources, {}, '模块:地点解锁', 'render', [example]).status).toBe('known');
    expect(auditLua(sources, {}, '模块:地点解锁', 'render', [examples[5]]).text).toBe('完成指定科研且仅限活动期间');
  });
  it('preserves mw.loadJsonData null semantics without changing invalid-draft validation', () => {
    const result = auditLua({ Probe: 'return { get = function() local v = mw.loadJsonData("sample"); return { missing = v.empty == nil, zero = v.zero, text = v.text } end }' }, { sample: { empty: null, zero: 0, text: '中文\n"\\\u0000' } }, 'Probe', 'get');
    expect(result).toEqual({ missing: true, zero: 0, text: '中文\n"\\\u0000' });
  });
  it('rejects invalid overwritten condition trees in the Lua audit', () => {
    expect(auditLua(sources, {}, '模块:地点解锁', 'render', [{ and: [], text: 'cannot hide this' }])).toMatchObject({ status: 'error', code: 'empty-group' });
  });
  it('restricts the audit to registered modules and removes filesystem libraries', () => {
    expect(() => auditLua(sources, {}, 'Unreviewed', 'render')).toThrow('Unreviewed');
    expect(() => auditLua({ Probe: 'return { get = function() return io.open("anything") end }' }, {}, 'Probe', 'get')).toThrow();
  });
  it('checks MediaWiki rendering and does not treat executed examples as documentation', () => {
    const valid = ['基本解锁条件', '全部满足与任一满足', '文字替代与补充条件', '回溯之钟', '前往说明的优先级与错误检查'].join(' ');
    expect(() => verifyDocumentationHtml(valid)).not.toThrow();
    expect(() => verifyDocumentationHtml(valid + '<strong class="error">error</strong>')).toThrow('error');
    expect(() => verifyDocumentationHtml(valid + '<div class="wum-place-route"></div>')).toThrow('unexpectedly invoked');
  });
});

describe('single-page documentation publication', () => {
  it('has a public read-only preflight and never logs in or writes', async () => {
    const { wiki, writes, fetcher } = harness();
    const pages = await wiki.preflight();
    expect(pages.size).toBe(41);
    expect(writes).toHaveLength(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(wiki.readPages(['首页'])).rejects.toMatchObject({ code: 'scope' });
  });
  it('requires identity and refuses every other page as an edit target', async () => {
    const { wiki, pages, writes } = harness();
    await expect(wiki.editDocument(pages.get(DOCUMENTATION_TITLE)!, 'new')).rejects.toMatchObject({ code: 'identity' });
    await expect(wiki.editDocument(pages.get('模块:地点解锁')!, 'new')).rejects.toMatchObject({ code: 'scope' });
    await expect(wiki.loginBot('OrdinaryUser', 'fake-password')).rejects.toMatchObject({ code: 'credentials' });
    expect(writes).toHaveLength(0);
  });
  it('protects the document with a revision, page identity, account assertion and content hash', async () => {
    const { wiki, pages, writes } = harness();
    const before = pages.get(DOCUMENTATION_TITLE)!;
    await wiki.loginBot('Test@Bot', 'fake-password');
    expect((await wiki.editDocument(before, 'Reviewed new content')).revid).toBe(2200);
    expect(writes).toHaveLength(1);
    expect(Object.fromEntries(writes[0])).toMatchObject({ title: DOCUMENTATION_TITLE, baserevid: '1979', nocreate: '1', assert: 'user', assertuser: 'Test', contentmodel: 'wikitext', watchlist: 'nochange', md5: createHash('md5').update('Reviewed new content').digest('hex') });
    expect(writes[0].has('basetimestamp')).toBe(false);
    expect(writes[0].has('lgpassword')).toBe(false);
    await wiki.logout();
    await expect(wiki.editDocument(before, 'another')).rejects.toMatchObject({ code: 'identity' });
  });
  it('stops if the document or any referenced source has changed', async () => {
    for (const title of [DOCUMENTATION_TITLE, '模板:地点信息/json', '模块:物品数据']) {
      const { wiki, pages, writes } = harness();
      const before = { ...pages.get(DOCUMENTATION_TITLE)! };
      await wiki.loginBot('Test@Bot', 'fake-password');
      pages.get(title)!.revid!++;
      await expect(wiki.editDocument(before, 'new')).rejects.toBeInstanceOf(Error);
      expect(writes).toHaveLength(0);
    }
  });
  it('honors protection and does not attempt an unauthorized edit', async () => {
    const { wiki, pages, writes } = harness();
    await wiki.loginBot('Test@Bot', 'fake-password');
    pages.get(DOCUMENTATION_TITLE)!.canEdit = false;
    await expect(wiki.editDocument(pages.get(DOCUMENTATION_TITLE)!, 'new')).rejects.toMatchObject({ code: 'permission' });
    expect(writes).toHaveLength(0);
  });
  it('does not repeat a lost-response write and verifies the saved content', async () => {
    const { wiki, pages, writes, loseResponse } = harness();
    const before = pages.get(DOCUMENTATION_TITLE)!;
    await wiki.loginBot('Test@Bot', 'fake-password'); loseResponse();
    expect((await wiki.editDocument(before, 'new')).text).toBe('new');
    expect(writes).toHaveLength(1);
  });
  it('hides upstream credential dumps and never retries racing edits', async () => {
    const { wiki, pages, writes, race } = harness();
    await wiki.loginBot('Test@Bot', 'fake-password'); race();
    await expect(wiki.editDocument(pages.get(DOCUMENTATION_TITLE)!, 'new')).rejects.toMatchObject({ code: 'editconflict', message: 'Wiki 拒绝请求 (editconflict)' });
    expect(writes).toHaveLength(1);
  });
  it('previews temporary wikitext without creating or editing a test page', async () => {
    const { wiki, writes } = harness();
    expect(await wiki.render('temporary preview')).toContain('Read-only preview');
    expect(writes).toHaveLength(0);
  });
});
