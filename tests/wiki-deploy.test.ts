import { describe, expect, it, vi } from 'vitest';
import { DEPLOY_TARGETS, DeploymentError, DeploymentWiki, type DeployPage } from '../scripts/wiki-deploy-client.js';

function harness() {
  const pages = new Map<string, DeployPage>(DEPLOY_TARGETS.map((target, index) => [target.title, { title: target.title, missing: target.expectedRevid === null, model: target.model, revid: target.expectedRevid ?? undefined, pageid: target.expectedRevid === null ? undefined : index + 100, fetchedAt: '2026-11-12T00:00:00Z', text: target.model === 'json' ? '{"schemaVersion":1,"records":{}}' : 'return {}', canEdit: true }]));
  const writes: URLSearchParams[] = [];
  let loggedIn = false;
  let race = false;
  let uncertain = false;
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    expect(new URL(String(input)).origin).toBe('https://wum.hetonger.cn');
    const params = init?.method === 'POST' ? new URLSearchParams(String(init.body)) : new URL(String(input)).searchParams;
    const respond = (data: unknown, cookie?: string) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
    if (params.get('action') === 'login') {
      expect(params.get('lgname')).toBe('User@Test'); expect(params.get('lgpassword')).toBe('fake-test-secret'); expect(params.get('lgtoken')).toBe('login-token');
      loggedIn = true; return respond({ login: { result: 'Success', lgusername: 'User' } }, 'wiki-session=test; Secure; Path=/');
    }
    if (params.get('action') === 'logout') { loggedIn = false; return respond({}); }
    if (params.get('meta') === 'tokens') return respond({ query: { tokens: params.get('type') === 'login' ? { logintoken: 'login-token' } : { csrftoken: 'csrf-token' } } });
    if (params.get('meta') === 'userinfo') return respond({ query: { userinfo: loggedIn ? { id: 1, name: 'User', rights: ['read', 'edit'] } : { id: 0, anon: true, rights: ['read'] } } });
    if (params.get('action') === 'edit') {
      writes.push(params);
      if (race) return respond({ error: { code: 'editconflict', info: 'fake-test-secret parameter dump' } });
      const title = params.get('title')!;
      pages.set(title, { ...pages.get(title)!, missing: false, model: params.get('contentmodel')!, revid: 3000 + writes.length, pageid: pages.get(title)!.pageid ?? 500, text: params.get('text')! });
      if (uncertain) throw new Error('response lost');
      return respond({ edit: { result: 'Success' } });
    }
    if (params.get('action') === 'parse') return respond({ parse: { text: '<p>路线示例</p>' } });
    const page = pages.get(params.get('titles')!)!;
    return respond({ curtimestamp: page.fetchedAt, query: { pages: [{ title: page.title, missing: page.missing || undefined, pageid: page.pageid, contentmodel: page.model, actions: { edit: true }, ...(page.missing ? {} : { revisions: [{ revid: page.revid, timestamp: '2026-11-11T00:00:00Z', slots: { main: { content: page.text } } }] }) }] } });
  }) as unknown as typeof fetch;
  return { wiki: new DeploymentWiki(fetcher), pages, writes, fetcher, setRace: () => { race = true; }, loseResponse: () => { uncertain = true; } };
}

describe('fixed-scope BotPassword deployment', () => {
  it('uses action=login and verified user identity without persisting secrets', async () => {
    const { wiki, fetcher } = harness();
    expect(await wiki.loginBot('User@Test', 'fake-test-secret')).toBe('User');
    await wiki.logout();
    expect(fetcher).toHaveBeenCalled();
  });
  it('rejects ordinary account credentials and unknown page targets', async () => {
    const { wiki, fetcher } = harness();
    await expect(wiki.loginBot('User', 'secret')).rejects.toMatchObject({ code: 'credentials' });
    await expect(wiki.read('首页')).rejects.toMatchObject({ code: 'scope' });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('protects existing pages with strict revisions and explicit identity assertions', async () => {
    const { wiki, writes } = harness();
    await wiki.loginBot('User@Test', 'fake-test-secret');
    const before = await wiki.read('模块:地点数据');
    await wiki.edit('模块:地点数据', before, 'return {new=true}');
    expect(writes).toHaveLength(1);
    expect(writes[0].get('baserevid')).toBe('1683');
    expect(writes[0].has('basetimestamp')).toBe(false);
    expect(writes[0].get('assertuser')).toBe('User');
    expect(writes[0].get('nocreate')).toBe('1');
    expect(writes[0].has('lgpassword')).toBe(false);
  });
  it('uses createonly for the previously missing module', async () => {
    const { wiki, writes } = harness();
    await wiki.loginBot('User@Test', 'fake-test-secret');
    const before = await wiki.read('模块:地点解锁');
    await wiki.edit('模块:地点解锁', before, 'return {render=true}');
    expect(writes[0].get('createonly')).toBe('1');
    expect(writes[0].has('nocreate')).toBe(false);
  });
  it('stops on revision changes before issuing an edit', async () => {
    const { wiki, pages, writes } = harness();
    await wiki.loginBot('User@Test', 'fake-test-secret');
    const before = await wiki.read('模块:地点介绍');
    pages.get('模块:地点介绍')!.revid = 1900;
    await expect(wiki.edit('模块:地点介绍', before, 'new')).rejects.toMatchObject({ code: 'editconflict' });
    expect(writes).toHaveLength(0);
  });
  it('does not overwrite racing edits or leak arbitrary upstream diagnostics', async () => {
    const { wiki, writes, setRace } = harness();
    await wiki.loginBot('User@Test', 'fake-test-secret');
    const before = await wiki.read('模块:地点介绍'); setRace();
    try { await wiki.edit('模块:地点介绍', before, 'new'); throw new Error('expected rejection'); }
    catch (error) { expect(error).toBeInstanceOf(DeploymentError); expect((error as Error).message).not.toContain('fake-test-secret'); }
    expect(writes).toHaveLength(1);
  });
  it('verifies a lost response instead of retrying a potentially completed write', async () => {
    const { wiki, writes, loseResponse } = harness();
    await wiki.loginBot('User@Test', 'fake-test-secret');
    const before = await wiki.read('模块:地点介绍'); loseResponse();
    expect((await wiki.edit('模块:地点介绍', before, 'new')).text).toBe('new');
    expect(writes).toHaveLength(1);
  });
  it('uses unsaved parse text for native rendering checks', async () => {
    const { wiki, writes } = harness();
    expect(await wiki.renderRoutes(['月宫', 'UFO'])).toContain('路线示例');
    await expect(wiki.renderRoutes(['malicious|argument'])).rejects.toMatchObject({ code: 'render' });
    expect(writes).toHaveLength(0);
  });
});
