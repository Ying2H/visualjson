import { createHash } from 'node:crypto';
import { isObject, SITE } from '../shared/model.js';
import { ApiError } from './api-error.js';

export interface RemoteRequestOptions {
  beforeRequest?: (signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
}

export interface InventoryItem {
  id: string;
  name: string;
  collection: number;
  descriptions: { level: number; text: string }[];
  image: string;
}

export interface InventoryPage {
  items: InventoryItem[];
  pageSize: number;
  total: number;
}

export const imageExtensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' } as const;
type ImageMime = keyof typeof imageExtensions;
export interface GameImage {
  bytes: Buffer;
  mime: ImageMime;
  sha1: string;
}

// The game serves these exact PNG bytes for the locked question-mark icon.
export const lockedGameImageSha1 = '7d2198e46c0123c9831420d28cc0eb766c3c5847';
const gameEndpoint = `${SITE}/game/api.php`;
const maxImageBytes = 8 * 1024 * 1024;

function itemFromResponse(value: unknown): InventoryItem {
  if (!isObject(value) || typeof value.id !== 'string' || !value.id || typeof value.name !== 'string' || !value.name.trim()
    || typeof value.collection !== 'number' || !Number.isFinite(value.collection) || !Array.isArray(value.descriptions)) {
    throw new ApiError('gameformat', '游戏库存物品格式已变化', 502);
  }
  const descriptions = value.descriptions.map((entry) => {
    if (!isObject(entry) || typeof entry.level !== 'number' || typeof entry.text !== 'string') throw new ApiError('gameformat', '游戏物品描述格式已变化', 502);
    return { level: entry.level, text: entry.text };
  });
  return { id: value.id, name: value.name, collection: value.collection, descriptions, image: typeof value.image === 'string' ? value.image : '' };
}

function matchesImageMime(bytes: Buffer, mime: ImageMime): boolean {
  if (mime === 'image/png') return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  if (mime === 'image/jpeg') return bytes.subarray(0, 3).toString('hex') === 'ffd8ff';
  if (mime === 'image/gif') return /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6));
  return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
}

export class GameClient {
  constructor(private fetchSite: (url: string, options: RequestInit, request?: RemoteRequestOptions) => Promise<Response>) {}

  private async request(params: URLSearchParams, options: RemoteRequestOptions) {
    let response: Response;
    try {
      response = await this.fetchSite(`${gameEndpoint}?${params}`, { redirect: 'error' }, options);
    } catch {
      options.signal?.throwIfAborted();
      throw new ApiError('gameconnection', '无法连接游戏 API', 502);
    }
    if (response.ok) return response;
    await response.body?.cancel();
    if (response.status === 401 || response.status === 403) throw new ApiError('gamesession', '游戏会话不可用，请重新登录 Wiki', 401);
    if (response.status === 429) throw new ApiError('ratelimited', '游戏 API 请求过于频繁，请调大访问间隔后重试', 429);
    throw new ApiError('gamehttp', `游戏 API 返回 HTTP ${response.status}`, 502);
  }

  async inventory(page: number, query: string, options: RemoteRequestOptions): Promise<InventoryPage> {
    const params = new URLSearchParams({ action: 'game-state', resource: 'inventory', stock: 'false', page: String(page) });
    if (query) params.set('q', query);
    const response = await this.request(params, options);
    const result: unknown = await response.json().catch(() => null);
    if (!isObject(result) || !isObject(result.data)) throw new ApiError('gameformat', '游戏库存返回的内容不是有效数据', 502);
    const { items, pageSize, total } = result.data;
    if (result.data.page !== page || !Array.isArray(items) || typeof pageSize !== 'number' || !Number.isSafeInteger(pageSize) || pageSize < 1
      || typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0 || items.length > pageSize) {
      throw new ApiError('gameformat', '游戏库存分页格式已变化', 502);
    }
    return { items: items.map(itemFromResponse), pageSize, total };
  }

  async image(item: InventoryItem, options: RemoteRequestOptions): Promise<GameImage | null> {
    if (!item.image || item.name === '开盒机' || item.id === '开盒机') return null;
    const url = URL.parse(item.image, `${SITE}/gametest/`);
    if (!url || `${url.origin}${url.pathname}` !== gameEndpoint || url.searchParams.get('action') !== 'game-image'
      || url.searchParams.get('kind') !== 'item' || url.searchParams.get('id') !== item.id) {
      throw new ApiError('gameimage', '游戏图片地址格式已变化');
    }
    const response = await this.request(new URLSearchParams({ action: 'game-image', kind: 'item', id: item.id }), options);
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!mime || !Object.hasOwn(imageExtensions, mime)) {
      await response.body?.cancel();
      throw new ApiError('gameimage', '游戏图片格式不受支持');
    }
    const reader = response.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxImageBytes) {
        await reader.cancel();
        throw new ApiError('gameimage', '物品图片超过 8 MiB');
      }
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks, size);
    if (!matchesImageMime(bytes, mime as ImageMime)) throw new ApiError('gameimage', '游戏图片数据与类型不符');
    return { bytes, mime: mime as ImageMime, sha1: createHash('sha1').update(bytes).digest('hex') };
  }
}
