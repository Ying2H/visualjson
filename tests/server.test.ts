import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/server/app.js';
import { ApiError } from '../src/server/wiki.js';
import { DemoWiki, MemoryVault } from '../src/server/demo.js';

const apps: FastifyInstance[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); });
async function setup() {
  const wiki = new DemoWiki(); const vault = new MemoryVault();
  const app = await createApp(wiki, vault, 4317, true); apps.push(app);
  const session = await app.inject({ url: '/api/session', headers: { host: '127.0.0.1:4317' } });
  const headers = { host: '127.0.0.1:4317', cookie: session.headers['set-cookie']!.toString().split(';')[0], 'x-visualjson-token': session.json().csrfToken };
  return { app, wiki, vault, headers };
}
describe('local server boundaries', () => {
  it('rejects hostile Host, Origin and CSRF headers', async () => {
    const { app, headers } = await setup();
    expect((await app.inject({ url: '/api/session', headers: { host: 'evil.example' } })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/session', headers: { ...headers, origin: 'https://evil.example' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/logout', headers: { ...headers, 'x-visualjson-token': '你'.repeat(64) }, payload: {} })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/logout', headers: { ...headers, 'x-visualjson-token': '' }, payload: {} })).statusCode).toBe(403);
  });
  it('allows only the six business JSON IDs and never exposes Wiki management or secrets', async () => {
    const { app, headers } = await setup();
    expect((await app.inject({ url: '/api/pages/other', headers })).statusCode).toBe(400);
    const response = await app.inject({ url: '/api/pages/items', headers });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).not.toMatch(/password|csrfToken|serialized/);
    expect((await app.inject({ url: '/api/pages/fishing', headers })).statusCode).toBe(200);
    for (const id of ['模块:钓鱼数据', '模板:钓场掉落', '海鳅', 'fishing/upload']) expect((await app.inject({ url: `/api/pages/${encodeURIComponent(id)}`, headers })).statusCode).toBe(400);
  });
  it('remembers the session, not the password, then clears it on logout', async () => {
    const { app, headers, vault } = await setup();
    const response = await app.inject({ method: 'POST', url: '/api/login', headers, payload: { fields: { username: 'User', password: 'example-secret' }, remember: true, continuing: false } });
    expect(response.json().status).toBe('PASS');
    expect(vault.value?.username).toBe('User');
    expect(JSON.stringify(vault.value)).not.toContain('example-secret');
    await app.inject({ method: 'POST', url: '/api/logout', headers, payload: {} });
    expect(vault.value).toBeNull();
  });
  it('falls back to memory with an explicit warning if the system store is unavailable', async () => {
    const vault = { load: async () => null, save: async () => { throw new Error('locked'); }, clear: async () => { throw new Error('locked'); } };
    const app = await createApp(new DemoWiki(), vault, 4317); apps.push(app);
    const initial = await app.inject({ url: '/api/session', headers: { host: '127.0.0.1:4317' } });
    const headers = { host: '127.0.0.1:4317', cookie: initial.headers['set-cookie']!.toString().split(';')[0], 'x-visualjson-token': initial.json().csrfToken };
    const response = await app.inject({ method: 'POST', url: '/api/login', headers, payload: { fields: { username: 'User', password: 'secret' }, remember: true, continuing: false } });
    expect(response.json().status).toBe('PASS');
    const session = (await app.inject({ url: '/api/session', headers })).json();
    expect(session.remembered).toBe(false);
    expect(session.notice).toContain('内存登录');
  });
  it('validates publish requests and rejects a revision or identity mismatch', async () => {
    const { app, headers, wiki } = await setup();
    wiki.username = 'User';
    const page = wiki.pages.items;
    const payload = { id: 'items', owner: 'User', expectedRevid: page.revid - 1, expectedPageid: page.pageid, text: page.text, starttimestamp: page.fetchedAt, summary: '' };
    expect((await app.inject({ method: 'POST', url: '/api/publish', headers, payload })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: '/api/publish', headers, payload: { ...payload, expectedRevid: page.revid, owner: 'Other' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/publish', headers, payload: { ...payload, id: 'other' } })).statusCode).toBe(400);
  });
  it('validates fishing data and revisions before a simulated publication', async () => {
    const { app, headers, wiki } = await setup();
    wiki.username = 'User';
    const page = wiki.pages.fishing;
    const payload = { id: 'fishing', owner: 'User', expectedRevid: page.revid, expectedPageid: page.pageid, text: page.text, starttimestamp: page.fetchedAt, summary: '' };
    expect((await app.inject({ method: 'POST', url: '/api/publish', headers, payload: { ...payload, expectedRevid: 1 } })).statusCode).toBe(409);
    const invalid = JSON.parse(page.text); invalid.disassembly.海鳅[0].probability = 0.9;
    const before = page.revid;
    expect((await app.inject({ method: 'POST', url: '/api/publish', headers, payload: { ...payload, text: JSON.stringify(invalid) } })).statusCode).not.toBe(200);
    expect(wiki.pages.fishing.revid).toBe(before);
    const response = await app.inject({ method: 'POST', url: '/api/publish', headers, payload });
    expect(response.statusCode).toBe(200);
    expect(response.json().title).toBe('模板:钓鱼掉落/json');
  });
  it('still bootstraps a local session when the Wiki is offline', async () => {
    const wiki = new DemoWiki();
    wiki.identity = async () => { throw new ApiError('transport', 'offline', 502); };
    const app = await createApp(wiki, new MemoryVault(), 4317); apps.push(app);
    const response = await app.inject({ url: '/api/session', headers: { host: '127.0.0.1:4317' } });
    expect(response.statusCode).toBe(200);
    expect(response.json().canEdit).toBe(false);
    expect(response.json().notice).toContain('本地草稿');
    expect(response.json().csrfToken).toHaveLength(64);
  });
  it('verifies historical revisions only for permitted page IDs', async () => {
    const { app, headers } = await setup();
    expect((await app.inject({ url: '/api/pages/items/revisions/103', headers })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/pages/items/revisions/101', headers })).statusCode).toBe(409);
    expect((await app.inject({ url: '/api/pages/items/revisions/-1', headers })).statusCode).toBe(400);
  });
  it('previews unlock conditions with the actual Lua module without accessing Wiki state', async () => {
    const { app, headers } = await setup();
    const response = await app.inject({ method: 'POST', url: '/api/unlock-preview', headers, payload: { condition: { or: [{ type: 'use', item: 'A' }, { type: 'use', item: 'B' }], addition: 'night' } } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'known', text: '（使用A或B）且night' });
    const invalid = await app.inject({ method: 'POST', url: '/api/unlock-preview', headers, payload: { condition: { and: [] } } });
    expect(invalid.json()).toMatchObject({ status: 'error', code: 'empty-group' });
  });
  it('limits scans to a logged-in session, enforces the scan settings and invalidates a canceled scan', async () => {
    const { app, headers } = await setup();
    const payload = { descriptions: true, images: true, omitFragments: true, intervalMs: 100 };
    const start = (options: typeof payload & { concurrency?: number; pageLimit?: number; pageStart?: number; pageEnd?: number } = payload) => app.inject({ method: 'POST', url: '/api/game-scans', headers, payload: options });
    expect((await start()).statusCode).toBe(401);
    await app.inject({ method: 'POST', url: '/api/login', headers, payload: { fields: { username: 'Scanner' }, remember: false, continuing: false } });
    expect((await start({ ...payload, intervalMs: 99 })).statusCode).toBe(400);
    expect((await start({ ...payload, concurrency: 0 })).statusCode).toBe(400);
    expect((await start({ ...payload, concurrency: 7 })).statusCode).toBe(400);
    expect((await start({ ...payload, pageLimit: 0 })).statusCode).toBe(400);
    expect((await start({ ...payload, pageLimit: 1.5 })).statusCode).toBe(400);
    expect((await start({ ...payload, pageStart: 0 })).statusCode).toBe(400);
    expect((await start({ ...payload, pageEnd: 1.5 })).statusCode).toBe(400);
    expect((await start({ ...payload, pageStart: 2, pageEnd: 1 })).statusCode).toBe(400);
    const started = await start();
    expect(started.json()).toMatchObject({ status: 'scanning', progress: { phase: 'inventory', steps: 3 } });
    const url = `/api/game-scans/${started.json().id}`;
    expect((await app.inject({ method: 'POST', url: `${url}/upload`, headers, payload: { ids: [0] } })).statusCode).toBe(409);
    const again = await start();
    expect(again.json().id).toBe(started.json().id);
    const stopped = await app.inject({ method: 'POST', url: `${url}/close`, headers, payload: {} });
    expect(stopped.statusCode).toBe(200);
    expect((await app.inject({ url, headers })).statusCode).toBe(409);
  });

  it('reports progress through the second image and clears it when the upload finishes', async () => {
    const { app, headers, wiki } = await setup();
    await app.inject({ method: 'POST', url: '/api/login', headers, payload: { fields: { username: 'Scanner' }, remember: false, continuing: false } });
    const started = await app.inject({ method: 'POST', url: '/api/game-scans', headers, payload: {
      pageLimit: 1, descriptions: false, images: true, omitFragments: true, intervalMs: 100,
    } });
    const url = `/api/game-scans/${started.json().id}`;
    await vi.waitFor(async () => {
      expect((await app.inject({ url, headers })).json()).toMatchObject({ status: 'ready', result: { pagesScanned: 1, totalPages: 2 } });
    }, { timeout: 3000 });

    let release!: () => void;
    const paused = new Promise<void>((resolve) => { release = resolve; });
    const uploadImage = wiki.uploadGameImage.bind(wiki);
    vi.spyOn(wiki, 'uploadGameImage').mockImplementation(async (upload, options) => {
      if (upload.filename === '星光矿石.png') await paused;
      await uploadImage(upload, options);
    });
    const uploading = app.inject({ method: 'POST', url: `${url}/upload`, headers, payload: { ids: [0, 1] } }).then((response) => response);
    try {
      await vi.waitFor(async () => {
        const progress = await app.inject({ url: `${url}/upload-progress`, headers });
        expect(progress.json()).toEqual({ progress: { completed: 1, total: 2, filename: '星光矿石.png' } });
      });
    } finally { release(); await uploading; }
    expect((await uploading).json()).toEqual([{ id: 0, status: 'uploaded' }, { id: 1, status: 'uploaded' }]);
    expect((await app.inject({ url: `${url}/upload-progress`, headers })).json()).toEqual({ progress: null });
  });
});
