import { setTimeout as wait } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import { applyGameDraft, planGameDraft } from '../src/client/game-draft.js';
import { editText, parseJson, valueAt } from '../src/shared/json.js';
import { DemoWiki } from '../src/server/demo.js';
import { GameScan } from '../src/server/game-scan.js';
import { WikiClient } from '../src/server/wiki.js';

const settings = { descriptions: false, images: false, omitFragments: true, intervalMs: 0, concurrency: 1 };

describe('game scan', () => {
  it('reads every inventory page and only proposes names when optional scans are off', async () => {
    const wiki = new DemoWiki(); wiki.username = 'Scanner';
    const inventory = vi.spyOn(wiki, 'gameInventory');
    const images = vi.spyOn(wiki, 'gameImage');
    const scan = new GameScan('Scanner', settings);
    try {
      await scan.run(wiki);
      expect(inventory.mock.calls.map(([page, query]) => [page, query])).toEqual([[1, ''], [2, '']]);
      expect(images).not.toHaveBeenCalled();
      expect(scan.state).toMatchObject({ status: 'ready', result: { pagesScanned: 2, totalPages: 2, scanned: 5, omittedFragments: 1, images: [], changes: [
        { name: '星光矿石', missing: true, descriptions: [] }, { name: '开盒机', missing: true }, { name: '暗色种子', missing: true },
      ] } });
    } finally { scan.close(); }
  });

  it.each([
    { options: { pageEnd: 1 }, calls: [1], firstPage: 1, scanned: 3, names: ['淡水', '星光矿石'], imageNames: ['淡水', '星光矿石'] },
    { options: { pageStart: 2, pageEnd: 9 }, calls: [1, 2], firstPage: 2, scanned: 2, names: ['开盒机', '暗色种子'], imageNames: ['暗色种子'] },
    { options: { pageStart: 2 }, calls: [1, 2], firstPage: 2, scanned: 2, names: ['开盒机', '暗色种子'], imageNames: ['暗色种子'] },
  ])('processes only inventory pages in $options and within the current inventory', async ({ options, calls, firstPage, scanned, names, imageNames }) => {
    const wiki = new DemoWiki(); wiki.username = 'Scanner';
    const inventory = vi.spyOn(wiki, 'gameInventory');
    const scan = new GameScan('Scanner', { ...settings, ...options, descriptions: true, images: true });
    try {
      await scan.run(wiki);
      expect(inventory.mock.calls.filter(([, query]) => !query).map(([page]) => page)).toEqual(calls);
      expect(inventory.mock.calls.slice(calls.length).map(([, query]) => query)).toEqual(names);
      expect(scan.state).toMatchObject({ status: 'ready', result: {
        firstPage, pagesScanned: 1, totalPages: 2, scanned, images: imageNames.map((name) => ({ name })),
      } });
    } finally { scan.close(); }
  });

  it.each([
    { pageStart: 3, empty: false, totalPages: 2 },
    { pageStart: 1, empty: true, totalPages: 0 },
  ])('returns immediately when no inventory page intersects the range starting at $pageStart', async ({ pageStart, empty, totalPages }) => {
    const wiki = new DemoWiki(); wiki.username = 'Scanner';
    const inventory = vi.spyOn(wiki, 'gameInventory');
    if (empty) inventory.mockResolvedValue({ items: [], pageSize: 3, total: 0 });
    const read = vi.spyOn(wiki, 'read');
    const image = vi.spyOn(wiki, 'gameImage');
    const scan = new GameScan('Scanner', { ...settings, pageStart, descriptions: true, images: true });
    try {
      await scan.run(wiki);
      expect(inventory.mock.calls.map(([page, query]) => [page, query])).toEqual([[1, '']]);
      expect(read).not.toHaveBeenCalled();
      expect(image).not.toHaveBeenCalled();
      expect(scan.state).toEqual({ id: scan.id, status: 'ready', result: {
        pagesScanned: 0, totalPages, scanned: 0, omittedFragments: 0, changes: [], images: [], descriptionFailures: [],
      } });
    } finally { scan.close(); }
  });

  it('queries descriptions per retained item, compares image names, and excludes placeholder and avatar uploads', async () => {
    const wiki = new DemoWiki(); wiki.username = 'Scanner';
    const inventory = vi.spyOn(wiki, 'gameInventory');
    const images = vi.spyOn(wiki, 'gameImage');
    const upload = vi.spyOn(wiki, 'uploadGameImage');
    const scan = new GameScan('Scanner', { ...settings, descriptions: true, images: true });
    try {
      await scan.run(wiki);
      expect(inventory.mock.calls.slice(2).map(([, query]) => query)).toEqual(['淡水', '星光矿石', '开盒机', '暗色种子']);
      expect(images.mock.calls.map(([item]) => item.name)).toEqual(['淡水', '星光矿石', '暗色种子']);
      if (scan.state.status !== 'ready') throw new Error('Expected scan result');
      expect(scan.state.result.changes[0]).toEqual({ name: '淡水', missing: false, descriptions: [{ level: 100, before: '清澈的水', after: '可以饮用的清水。' }] });
      expect(scan.state.result.images).toMatchObject([
        { name: '淡水', status: 'different', wikiFiles: [{ filename: '淡水.png' }] },
        { name: '星光矿石', status: 'new', wikiFiles: [] },
        { name: '暗色种子', status: 'locked' },
      ]);
      expect(upload).not.toHaveBeenCalled();
      await expect(scan.upload(wiki, [1, 2])).rejects.toMatchObject({ code: 'scanselection' });
      expect(upload).not.toHaveBeenCalled();
      expect(await scan.upload(wiki, [1])).toEqual([{ id: 1, status: 'uploaded' }]);
      expect(upload.mock.calls[0][0].filename).toBe('星光矿石.png');
    } finally { scan.close(); }
  });

  it('in quick scan skips existing 500% descriptions and Wiki images before requesting their game data', async () => {
    const wiki = new DemoWiki(); wiki.username = 'Scanner';
    const items = wiki.pages.items;
    items.text = editText(items.text, ['records', '淡水', '500'], '已有描述');
    items.text = editText(items.text, ['records', '星光矿石'], { '500': '  ' });
    const inventory = vi.spyOn(wiki, 'gameInventory');
    const files = vi.spyOn(wiki, 'gameFiles');
    const images = vi.spyOn(wiki, 'gameImage');
    const scan = new GameScan('Scanner', { ...settings, descriptions: true, images: true, quickScan: true });
    try {
      await scan.run(wiki);
      expect(inventory.mock.calls.map(([, query]) => query)).toEqual(['', '', '星光矿石', '开盒机', '暗色种子']);
      expect(files.mock.calls.map(([names]) => names[0])).toEqual(['淡水.png', '星光矿石.png', '暗色种子.png']);
      expect(images.mock.calls.map(([item]) => item.name)).toEqual(['星光矿石', '暗色种子']);
      expect(scan.state).toMatchObject({ status: 'ready', result: {
        changes: [
          { name: '星光矿石', missing: false, descriptions: [{ level: 100, after: '矿石表面闪着星光。' }] },
          { name: '开盒机', missing: true }, { name: '暗色种子', missing: true },
        ],
        images: [
          { id: 0, name: '淡水', status: 'skipped', wikiFiles: [{ filename: '淡水.png' }] },
          { name: '星光矿石', status: 'new' }, { name: '暗色种子', status: 'locked' },
        ],
        descriptionFailures: [],
      } });
      expect(scan.preview(0)).toBeUndefined();
      await expect(scan.upload(wiki, [0])).rejects.toMatchObject({ code: 'scanselection' });
    } finally { scan.close(); }
  });

  it('recognizes a Wiki image whose filename starts with a lowercase letter', async () => {
    const wiki = new DemoWiki(); wiki.username = 'Scanner';
    const item = { id: 'warp', name: 'warp', collection: 100, descriptions: [], image: '' };
    const { sha1 } = await wiki.gameImage(item, {});
    const existing = { filename: 'warp.png', sha1, local: true };
    vi.spyOn(wiki, 'gameInventory').mockResolvedValue({ items: [item], pageSize: 1, total: 1 });
    vi.spyOn(wiki, 'gameFiles').mockImplementation(async (filenames) => filenames.includes(existing.filename) ? [existing] : []);
    const scan = new GameScan('Scanner', { ...settings, images: true });
    try {
      await scan.run(wiki);
      expect(scan.state).toMatchObject({ status: 'ready', result: { images: [
        { name: 'warp', filename: 'warp.png', status: 'same', wikiFiles: [{ filename: 'warp.png' }] },
      ] } });
    } finally { scan.close(); }
  });

  it('keeps optional reads within the configured concurrency and shares the request interval', async () => {
    const wiki = new DemoWiki(); wiki.username = 'Scanner';
    const inventory = wiki.gameInventory.bind(wiki);
    const requests: { page: number; query: string; time: number }[] = [];
    let inFlight = 0;
    let peak = 0;
    vi.spyOn(wiki, 'gameInventory').mockImplementation(async (page, query, options) => {
      await options.beforeRequest?.(options.signal);
      requests.push({ page, query, time: performance.now() });
      inFlight++;
      peak = Math.max(peak, inFlight);
      try {
        await wait(45, undefined, { signal: options.signal });
        return await inventory(page, query, {});
      } finally { inFlight--; }
    });
    const scan = new GameScan('Scanner', { ...settings, descriptions: true, intervalMs: 15, concurrency: 2 });
    try {
      await scan.run(wiki);
      expect(scan.state.status).toBe('ready');
      expect(requests.slice(0, 2).map(({ page, query }) => [page, query])).toEqual([[1, ''], [2, '']]);
      expect(requests).toHaveLength(6);
      expect(peak).toBe(2);
      expect(requests.slice(1).every(({ time }, index) => time - requests[index].time >= 14)).toBe(true);
    } finally { scan.close(); }
  });

  it('preserves hidden text and unrelated draft edits and identifies a local text conflict', () => {
    const { text } = new DemoWiki().pages.items;
    const draft = editText(text, ['records', '淡水', '100'], '本地改写');
    const plan = planGameDraft(draft, [
      { name: '淡水', missing: false, descriptions: [{ level: 100, before: '清澈的水', after: '游戏改写' }] },
      { name: '矿石', missing: true, descriptions: [{ level: 200, after: '矿石描述' }] },
    ]);
    expect(plan.edits[0]).toMatchObject({ before: '本地改写', localDifference: true });
    expect(plan.edits[2].parent).toBe(plan.edits[1].id);
    const next = parseJson(applyGameDraft(draft, plan.edits.slice(1)));
    expect(valueAt(next, ['records', '淡水'])).toEqual({ '100': '本地改写', '10000': '' });
    expect(valueAt(next, ['records', '矿石'])).toEqual({ '200': '矿石描述' });
  });
});

describe('Wiki game-image upload', () => {
  const oldHash = '0'.repeat(40), newHash = '1'.repeat(40), conflictingHash = '2'.repeat(40);
  const image = { mime: 'image/png' as const, bytes: Buffer.from([1, 2, 3]), sha1: newHash };

  function mockWiki(firstHash: string, afterWarning?: string) {
    let hash = firstHash;
    const posts: (FormData | URLSearchParams)[] = [];
    const json = (data: unknown) => Response.json(data);
    const wiki = new WikiClient(async (input, options) => {
      const url = new URL(String(input));
      if (options?.method === 'POST') {
        if (options.body instanceof FormData) {
          posts.push(options.body);
          if (afterWarning) hash = afterWarning;
          return json({ upload: { result: 'Warning', warnings: { exists: '淡水.png' }, filekey: 'stash-key' } });
        }
        posts.push(new URLSearchParams(String(options.body)));
        hash = newHash;
        return json({ upload: { result: 'Success' } });
      }
      if (url.searchParams.has('meta')) return json({ query: { tokens: { csrftoken: 'csrf' } } });
      return json({ query: { pages: [{ ns: 6, title: '文件:淡水.png', imagerepository: 'local', imageinfo: [{ sha1: hash }] }] } });
    });
    return { wiki, posts };
  }

  it('uses multipart and confirms only an already-reviewed same-name replacement warning', async () => {
    const { wiki, posts } = mockWiki(oldHash);
    await wiki.uploadGameImage({ filename: '淡水.png', image, previousSha1: oldHash, owner: 'Scanner' }, {});
    expect(posts).toHaveLength(2);
    expect(posts[0].get('file')).toBeInstanceOf(Blob);
    expect(posts[0].get('ignorewarnings')).toBeNull();
    expect(posts[1].get('filekey')).toBe('stash-key');
    expect(posts[1].get('ignorewarnings')).toBe('1');
    expect(posts[1].get('assertuser')).toBe('Scanner');
  });

  it('stops when the target changes before upload or in between the two upload steps', async () => {
    const input = { filename: '淡水.png', image, previousSha1: oldHash, owner: 'Scanner' };
    const before = mockWiki(conflictingHash);
    await expect(before.wiki.uploadGameImage(input, {})).rejects.toMatchObject({ code: 'imageconflict' });
    expect(before.posts).toHaveLength(0);
    const during = mockWiki(oldHash, conflictingHash);
    await expect(during.wiki.uploadGameImage(input, {})).rejects.toMatchObject({ code: 'imageconflict' });
    expect(during.posts).toHaveLength(1);
  });
});
