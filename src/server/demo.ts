import { createHash } from 'node:crypto';
import type { JsonObject, PageId, PublishRequest, Snapshot } from '../shared/model.js';
import { PAGES } from '../shared/model.js';
import { validateText } from '../shared/schema.js';
import { ApiError, type GameUpload, type WikiGameFile, type WikiPort } from './wiki.js';
import { lockedGameImageSha1, type GameImage, type InventoryItem, type RemoteRequestOptions } from './game-api.js';
import type { SessionVault } from './vault.js';

export const samples: Record<PageId, JsonObject> = {
  locations: { schemaVersion: 2, records: { 地球: { cost: 75, hours: 3, distance: 60, experience: 1.8, descriptions: { '100': '广阔的地球。' } }, 月宫: { cost: 95, hours: 3, descriptions: {}, unlock: { and: [{ type: 'collection', item: '环形山', percent: 300 }, { or: [{ type: 'equipment', item: '放大镜' }, { type: 'equipment', item: '显微镜' }] }] } }, UFO: { cost: 155, hours: 3.5, descriptions: {}, unlock: { or: [{ or: [{ type: 'equipment', item: '土钥匙' }, { type: 'equipment', item: '便携式土钥匙' }] }, { and: [{ type: 'have', item: '塔顶钥匙' }, { type: 'collection', item: '小型UFO', percent: 200 }] }] } }, 北月: { cost: 95, hours: 3, descriptions: {}, unlock: { or: [{ type: 'use', item: '阿波罗？号' }, { type: 'use', item: '阿波罗？号S' }] } }, 太阳: { cost: 175, hours: 4, descriptions: {}, unlock: { type: 'have', item: '光环', addition: '时间位于20:00至次日6:00' } } } },
  recipes: { schemaVersion: 1, testData: false, records: { 淡水: { 配方: [3, ['氢原子', 2], ['氧原子', 1]], 信息: '淡水', 类别: 'item' }, 十万伏特刺激器: { 配方: [1, ['电刺激器', 0]], 信息: '持有但不消耗', 类别: 'equipment', 每人一次: true } } },
  drops: { schemaVersion: 1, testData: false, description: '离线演示', pools: [{ name: '地球旅行', kind: 'travel', drops: [{ item: '淡水', probabilityStatus: 'known', probability: 0.25, minQuantity: 0, maxQuantity: 3, note: '' }, { item: '淡水', probabilityStatus: 'unknown', minQuantity: 1, maxQuantity: 1 }] }] },
  items: { schemaVersion: 1, testData: false, records: { 淡水: { '100': '清澈的水', '10000': '' }, 空物品: {} } },
  shops: { schemaVersion: 1, testData: false, records: { 淡水: '能', 神奇方块: '仅申必物品' } },
  fishing: { schemaVersion: 1, grounds: {
    海洋钓场: [{ item: '海鳅' }, { item: '变异wum', rewardType: 'wum' }],
    月饼钓场: [{ item: '月壤月饼', smallToBigBaits: ['莲蓉月饼', '锶瓜月饼', '五仁月饼', '蓝莓月饼', '芒果月饼', '玫瑰豆沙月饼', '铪密瓜月饼', '蜂蜜月饼'] }],
    云海钓场: [{ item: '大气能量' }, { item: '流星碎片', smallToBigBaits: ['大气能量'] }, { item: '闪光wum', rewardType: 'wum', smallToBigBaits: ['大气能量'] }],
    宇宙钓场: [{ item: '星屑' }],
  }, disassembly: {
    海鳅: [{ item: '鱼骨头', probabilityStatus: 'known', probability: 0.5, minQuantity: 1, maxQuantity: 3 }, { item: '骨粉', probabilityStatus: 'known', probability: 0.02, minQuantity: 1, maxQuantity: 1 }, { item: '啥币', rewardType: 'currency', probabilityStatus: 'known', probability: 0.48, minQuantity: 80, maxQuantity: 160 }],
    星屑: [{ item: '星星粉末', probabilityStatus: 'known', probability: 0.5, minQuantity: 1, maxQuantity: 1 }, { rewardType: 'none', probabilityStatus: 'known', probability: 0.5 }],
  } },
};

const inventory: InventoryItem[] = [
  { id: 'water', name: '淡水', collection: 150, descriptions: [{ level: 100, text: '可以饮用的清水。' }], image: '' },
  { id: 'mineral', name: '星光矿石', collection: 330, descriptions: [{ level: 100, text: '矿石表面闪着星光。' }], image: '' },
  { id: 'fragment', name: '01234碎片', collection: 100, descriptions: [{ level: 100, text: '一片碎片。' }], image: '' },
  { id: 'avatar', name: '开盒机', collection: 100, descriptions: [], image: '' },
  { id: 'locked', name: '暗色种子', collection: 10, descriptions: [], image: '' },
];
const demoImage = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2S0AAAAASUVORK5CYII=', 'base64');

async function waitForDemoRequest(options?: RemoteRequestOptions) {
  await options?.beforeRequest?.(options.signal);
  options?.signal?.throwIfAborted();
}

export class DemoWiki implements WikiPort {
  username: string | null = null;
  pages: Record<PageId, Snapshot>;
  private history = new Map<number, Snapshot>();
  private files: WikiGameFile[] = [{ filename: '淡水.png', sha1: '0'.repeat(40), local: true }];
  constructor() {
    this.pages = Object.fromEntries(PAGES.map((page, index) => [page.id, { id: page.id, title: page.title, pageid: index + 1, revid: 100 + index, timestamp: '2026-11-11T00:00:00Z', fetchedAt: '2026-11-11T00:00:00Z', text: JSON.stringify(samples[page.id], null, 2), canEdit: true }])) as unknown as Record<PageId, Snapshot>;
    Object.values(this.pages).forEach((page) => this.history.set(page.revid, structuredClone(page)));
  }
  async identity(options?: RemoteRequestOptions) { await waitForDemoRequest(options); return { username: this.username, canEdit: Boolean(this.username) }; }
  async read(id: PageId, options?: RemoteRequestOptions) { await waitForDemoRequest(options); return structuredClone(this.pages[id]); }
  async readRevision(id: PageId, revid: number) {
    const current = this.pages[id];
    const page = current.revid === revid ? current : this.history.get(revid);
    if (!page || page.id !== id) throw new ApiError('revision', '演示历史修订不存在', 409);
    return structuredClone(page);
  }
  async login(fields: Record<string, string | boolean>) { this.username = String(fields.username || '演示账号'); return { status: 'PASS' as const, username: this.username }; }
  async logout() { this.username = null; }
  async publish(input: PublishRequest) {
    if (this.username !== input.owner) throw new ApiError('assertuserfailed', '演示账号不匹配', 401);
    const page = this.pages[input.id];
    if (page.revid !== input.expectedRevid || page.pageid !== input.expectedPageid) throw new ApiError('editconflict', '演示修订冲突', 409);
    validateText(input.id, input.text);
    const revid = Math.max(...Object.values(this.pages).map((snapshot) => snapshot.revid)) + 1;
    this.pages[input.id] = { ...page, text: input.text, revid, timestamp: new Date().toISOString(), fetchedAt: new Date().toISOString() };
    this.history.set(page.revid, structuredClone(page));
    return this.read(input.id);
  }
  async gameInventory(page: number, query: string, options: RemoteRequestOptions) {
    await waitForDemoRequest(options);
    const matches = inventory.filter((item) => item.name.includes(query));
    const pageSize = 3;
    return { items: structuredClone(matches.slice((page - 1) * pageSize, page * pageSize)), pageSize, total: matches.length };
  }
  async gameImage(item: InventoryItem, options: RemoteRequestOptions): Promise<GameImage> {
    await waitForDemoRequest(options);
    const sha1 = item.id === 'locked' ? lockedGameImageSha1 : createHash('sha1').update(demoImage).digest('hex');
    return { bytes: demoImage, mime: 'image/png', sha1 };
  }
  async gameFiles(filenames: string[], options: RemoteRequestOptions) {
    await waitForDemoRequest(options);
    return this.files.filter((file) => filenames.includes(file.filename));
  }
  async uploadGameImage(upload: GameUpload, options: RemoteRequestOptions) {
    await waitForDemoRequest(options);
    if (upload.owner !== this.username) throw new ApiError('assertuserfailed', '演示账号不匹配', 401);
    const previous = this.files.find((file) => file.filename === upload.filename);
    if (previous?.sha1 !== upload.previousSha1) throw new ApiError('imageconflict', '演示图片已变化', 409);
    this.files = this.files.filter((file) => file.filename !== upload.filename);
    this.files.push({ filename: upload.filename, sha1: upload.image.sha1, local: true });
  }
  async serialize() { return JSON.stringify({ username: this.username }); }
  async restore(text: string) { this.username = JSON.parse(text).username; }
  reset() { this.username = null; }
}

export class MemoryVault implements SessionVault {
  value: { username: string; serialized: string } | null = null;
  async load() { return this.value; }
  async save(value: { username: string; serialized: string }) { this.value = value; }
  async clear() { this.value = null; }
}
