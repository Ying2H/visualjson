import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import type { GameDescriptionChange, GameImageReview, GameImageUploadProgress, GameImageUploadResult, GameItemChange, GameScanOptions, GameScanProgress, GameScanState } from '../shared/game-scan.js';
import { valueAt } from '../shared/json.js';
import { type JsonObject } from '../shared/model.js';
import { validateText } from '../shared/schema.js';
import { ApiError } from './api-error.js';
import { imageExtensions, lockedGameImageSha1, type InventoryItem, type RemoteRequestOptions } from './game-api.js';
import type { GameUpload, WikiPort } from './wiki.js';

const imageSuffixes = ['png', 'gif', 'jpg', 'jpeg', 'webp', 'svg'];
const maxPreviewBytes = 48 * 1024 * 1024;
const reviewLifetime = 30 * 60 * 1000;

function failureMessage(error: unknown, fallback: string) { return error instanceof ApiError ? error.message : fallback; }

function stopOnSessionError(error: unknown, signal: AbortSignal) {
  signal.throwIfAborted();
  if (error instanceof ApiError && ['gamesession', 'assertuserfailed', 'assertnameduserfailed', 'ratelimited', 'maxlag'].includes(error.code)) throw error;
}

function fileStem(name: string) {
  const stem = name.replaceAll('_', ' ').trim().replace(/ +/g, ' ');
  if (!stem || /^[. ]|[. ]$|[#:<>\[\]|{}\/\\\u0000-\u001f\u007f]/u.test(stem) || Buffer.byteLength(stem) > 240) return null;
  return stem;
}

function compareDescriptions(root: JsonObject, item: InventoryItem): GameDescriptionChange[] {
  const changes = new Map<number, GameDescriptionChange>();
  for (const { level, text } of item.descriptions) {
    if (!Number.isSafeInteger(level) || level < 1 || level > item.collection || !text.trim()) continue;
    const before = valueAt(root, ['records', item.name, String(level)]);
    if (before !== text) changes.set(level, { level, before: typeof before === 'string' ? before : undefined, after: text });
  }
  return [...changes.values()];
}

export class GameScan {
  readonly id = randomUUID();
  readonly controller = new AbortController();
  state: GameScanState;
  private readonly uploads = new Map<number, GameUpload>();
  private activeUpload: GameImageUploadProgress | null = null;
  private bytes = 0;
  private lastRequest = -Infinity;
  private expires = Infinity;
  private expiryTimer?: ReturnType<typeof setTimeout>;
  private readonly phases: GameScanProgress['phase'][] = ['inventory'];

  constructor(readonly owner: string, private options: GameScanOptions) {
    if (options.descriptions) this.phases.push('descriptions');
    if (options.images) this.phases.push('images');
    this.state = { id: this.id, status: 'scanning', progress: this.progress('inventory', 0, 0) };
  }

  get expired() { return Date.now() >= this.expires; }
  get uploadProgress() { return this.activeUpload; }

  close() {
    this.controller.abort();
    clearTimeout(this.expiryTimer);
    this.uploads.clear();
    this.bytes = 0;
  }

  private scheduleExpiry() {
    this.expires = Date.now() + reviewLifetime;
    if (!this.controller.signal.aborted) this.expiryTimer = setTimeout(() => this.close(), reviewLifetime).unref();
  }

  private progress(phase: GameScanProgress['phase'], completed: number, total: number): GameScanProgress {
    return { phase, completed, total, step: this.phases.indexOf(phase), steps: this.phases.length };
  }

  private report(phase: GameScanProgress['phase'], completed: number, total: number) {
    this.state = { id: this.id, status: 'scanning', progress: this.progress(phase, completed, total) };
  }

  private async scanItems<T>(phase: 'descriptions' | 'images', items: InventoryItem[], scan: (item: InventoryItem, index: number) => Promise<T>): Promise<T[]> {
    const { signal } = this.controller;
    let cursor = 0;
    let completed = 0;
    const results: T[] = [];
    this.report(phase, completed, items.length);
    const worker = async () => {
      while (!signal.aborted && cursor < items.length) {
        const index = cursor++;
        try {
          results[index] = await scan(items[index], index);
          if (!signal.aborted) this.report(phase, ++completed, items.length);
        } catch (error) {
          this.controller.abort(error);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.options.concurrency, items.length) }, worker));
    signal.throwIfAborted();
    return results;
  }

  private readonly request: RemoteRequestOptions = {
    signal: this.controller.signal,
    beforeRequest: async (signal) => {
      while (performance.now() - this.lastRequest < this.options.intervalMs) {
        await wait(Math.ceil(this.lastRequest + this.options.intervalMs - performance.now()), undefined, { signal });
      }
      this.lastRequest = performance.now();
    },
  };

  private async details(wiki: WikiPort, item: InventoryItem) {
    const first = await wiki.gameInventory(1, item.name, this.request);
    let found = first.items.find((value) => value.id === item.id && value.name === item.name);
    const pages = Math.ceil(first.total / first.pageSize);
    for (let page = 2; !found && page <= pages; page++) {
      this.controller.signal.throwIfAborted();
      const result = await wiki.gameInventory(page, item.name, this.request);
      found = result.items.find((value) => value.id === item.id && value.name === item.name);
    }
    if (!found) throw new ApiError('gameitem', '游戏搜索结果中找不到该物品');
    return found;
  }

  private async inspectImage(wiki: WikiPort, item: InventoryItem, id: number, stem: string | null): Promise<GameImageReview> {
    const review: GameImageReview = { id, name: item.name, status: 'unavailable', wikiFiles: [] };
    if (!stem) return { ...review, message: '物品名无法直接用作 Wiki 文件名' };
    try {
      const names = imageSuffixes.flatMap((ext) => [`${stem}.${ext}`, `${stem}.${ext.toUpperCase()}`]);
      const wikiFiles = await wiki.gameFiles(names, this.request);
      review.wikiFiles = wikiFiles.map(({ filename, preview }) => ({ filename, preview }));
      if (this.options.quickScan && wikiFiles.length) return { ...review, status: 'skipped' };
      const image = await wiki.gameImage(item, this.request);
      if (!image) return { ...review, message: '游戏未提供图片' };
      if (image.sha1 === lockedGameImageSha1) return { ...review, status: 'locked' };
      const suffix = imageExtensions[image.mime];
      const target = wikiFiles.find((file) => file.filename.toLowerCase().endsWith(`.${suffix}`))
        ?? (suffix === 'jpg' ? wikiFiles.find((file) => file.filename.toLowerCase().endsWith('.jpeg')) : undefined);
      const filename = target?.filename ?? `${stem}.${suffix}`;
      if (wikiFiles.some((file) => file.sha1 === image.sha1)) return { ...review, filename, status: 'same' };
      if (target && !target.local) return { ...review, filename, message: '同名图片来自共享文件库' };
      if (this.bytes + image.bytes.byteLength > maxPreviewBytes) return { ...review, filename, message: '图片预览暂存已满' };
      this.uploads.set(id, { filename, previousSha1: target?.sha1, image, owner: this.owner });
      this.bytes += image.bytes.byteLength;
      return { ...review, filename, status: wikiFiles.length ? 'different' : 'new' };
    } catch (error) {
      stopOnSessionError(error, this.controller.signal);
      return { ...review, message: failureMessage(error, '图片读取失败') };
    }
  }

  async run(wiki: WikiPort) {
    try {
      if ((await wiki.identity(this.request)).username !== this.owner) throw new ApiError('gamesession', '请先登录对应的 Wiki 账号', 401);
      const first = await wiki.gameInventory(1, '', this.request);
      const totalPages = Math.ceil(first.total / first.pageSize);
      const startPage = this.options.pageStart ?? 1;
      const endPage = Math.min(this.options.pageEnd ?? totalPages, totalPages);
      this.controller.signal.throwIfAborted();
      if (startPage > endPage) {
        this.state = { id: this.id, status: 'ready', result: {
          pagesScanned: 0, totalPages, scanned: 0, omittedFragments: 0, changes: [], images: [], descriptionFailures: [],
        } };
        return;
      }
      const pagesScanned = endPage - startPage + 1;
      this.report('inventory', 0, pagesScanned);
      const wikiPage = await wiki.read('items', this.request);
      const root = validateText('items', wikiPage.text);
      const all: InventoryItem[] = [];
      for (let page = startPage; page <= endPage; page++) {
        this.controller.signal.throwIfAborted();
        const result = page === 1 ? first : await wiki.gameInventory(page, '', this.request);
        if (result.total !== first.total || result.pageSize !== first.pageSize) throw new ApiError('inventorychanged', '背包在扫描期间发生变化，请重新扫描', 409);
        all.push(...result.items);
        this.report('inventory', page - startPage + 1, pagesScanned);
      }
      const expectedItems = Math.min(first.total, endPage * first.pageSize) - (startPage - 1) * first.pageSize;
      if (all.length !== expectedItems || new Set(all.map((item) => item.id)).size !== all.length) throw new ApiError('inventorychanged', '背包分页缺项或重复，请重新扫描', 409);
      const items = this.options.omitFragments ? all.filter((item) => !/^[0-9]{5}碎片$/.test(item.name)) : all;
      if (new Set(items.map((item) => item.name)).size !== items.length) throw new ApiError('inventorychanged', '背包含有无法按名称区分的同名物品');
      const changes: GameItemChange[] = items.map(({ name }) => ({ name, missing: valueAt(root, ['records', name]) === undefined, descriptions: [] }));

      let descriptionFailures: string[] = [];
      if (this.options.descriptions) {
        const failures = await this.scanItems('descriptions', items, async (item, i) => {
          if (this.options.quickScan) {
            const description = valueAt(root, ['records', item.name, '500']);
            if (typeof description === 'string' && description.trim()) return;
          }
          try { changes[i].descriptions = compareDescriptions(root, await this.details(wiki, item)); }
          catch (error) { stopOnSessionError(error, this.controller.signal); return item.name; }
        });
        descriptionFailures = failures.filter((name): name is string => name !== undefined);
      }

      let images: GameImageReview[] = [];
      if (this.options.images) {
        const eligible = items.filter((item) => item.name !== '开盒机' && item.id !== '开盒机');
        const stems = eligible.map((item) => fileStem(item.name));
        const duplicates = new Set(stems.filter((stem, i) => stem && stems.indexOf(stem) !== i));
        images = await this.scanItems<GameImageReview>('images', eligible, async (item, i) => duplicates.has(stems[i])
          ? { id: i, name: item.name, status: 'unavailable', wikiFiles: [], message: '有多个物品对应同一个 Wiki 文件名' }
          : this.inspectImage(wiki, item, i, stems[i]));
      }
      this.controller.signal.throwIfAborted();
      this.state = { id: this.id, status: 'ready', result: {
        wikiRevision: wikiPage.revid, firstPage: startPage, pagesScanned, totalPages, scanned: all.length, omittedFragments: all.length - items.length,
        changes: changes.filter((entry) => entry.missing || entry.descriptions.length), images, descriptionFailures,
      } };
    } catch (error) {
      this.uploads.clear();
      this.bytes = 0;
      const cancelled = error instanceof DOMException && error.name === 'AbortError';
      this.state = { id: this.id, status: 'failed', message: failureMessage(error, cancelled ? '扫描已取消' : '扫描失败，请重试') };
    } finally { this.scheduleExpiry(); }
  }

  preview(id: number) { return this.state.status === 'ready' ? this.uploads.get(id)?.image : undefined; }

  async upload(wiki: WikiPort, ids: number[]): Promise<GameImageUploadResult[]> {
    if (this.expired || this.state.status !== 'ready' || new Set(ids).size !== ids.length || !ids.every((id) => this.uploads.has(id))) {
      throw new ApiError('scanselection', '上传选择已失效，请重新扫描', 409);
    }
    clearTimeout(this.expiryTimer);
    this.expires = Infinity;
    this.activeUpload = { completed: 0, total: ids.length };
    try {
      if ((await wiki.identity(this.request)).username !== this.owner) throw new ApiError('gamesession', '请先登录对应的 Wiki 账号', 401);
      const results: GameImageUploadResult[] = [];
      for (const id of ids) {
        const upload = this.uploads.get(id)!;
        this.activeUpload = { completed: results.length, total: ids.length, filename: upload.filename };
        try {
          await wiki.uploadGameImage(upload, this.request);
          results.push({ id, status: 'uploaded' });
          this.bytes -= upload.image.bytes.byteLength;
          this.uploads.delete(id);
        } catch (error) {
          results.push({ id, status: 'failed', message: failureMessage(error, '上传失败，请核对 Wiki 文件') });
          try { stopOnSessionError(error, this.controller.signal); }
          catch { return [...results, ...ids.slice(results.length).map((pending): GameImageUploadResult => ({ id: pending, status: 'failed', message: '上传已暂停' }))]; }
        }
      }
      return results;
    } finally {
      this.activeUpload = null;
      this.scheduleExpiry();
    }
  }
}
