import { isObject, type Json, type JsonObject, type Path } from './model.js';

export const UNLOCK_KINDS = [
  { value: 'and', label: '全部满足' },
  { value: 'or', label: '任一满足' },
  { value: 'have', label: '持有' },
  { value: 'collection', label: '收集度' },
  { value: 'equipment', label: '装备' },
  { value: 'use', label: '使用' },
  { value: 'text', label: '自由文本' },
] as const;
export type UnlockKind = (typeof UNLOCK_KINDS)[number]['value'];
export type GroupKind = 'and' | 'or';
export interface UnlockPreview { status: 'known' | 'none' | 'error'; text?: string; code?: string; path?: string; message?: string }
export interface UnlockGroup { path: Path; label: string }

export function unlockKind(value: Json | undefined): UnlockKind | undefined {
  if (!isObject(value)) return undefined;
  const shapes = ['and', 'or', 'type'].filter((key) => Object.hasOwn(value, key));
  if (shapes.length > 1) return undefined;
  if (shapes[0] === 'and' || shapes[0] === 'or') return Array.isArray(value[shapes[0]]) ? shapes[0] : undefined;
  if (shapes[0] === 'type') return ['have', 'collection', 'equipment', 'use'].includes(String(value.type)) ? value.type as UnlockKind : undefined;
  return Object.hasOwn(value, 'text') ? 'text' : undefined;
}
export const isGroupKind = (kind: UnlockKind | undefined): kind is GroupKind => kind === 'and' || kind === 'or';
export function newUnlock(kind: UnlockKind = 'have'): JsonObject {
  if (isGroupKind(kind)) return { [kind]: [newUnlock()] };
  if (kind === 'text') return { text: '' };
  return { type: kind, item: '', ...(kind === 'collection' ? { percent: null } : {}) };
}
export function unlockAt(root: Json | undefined, path: Path): Json | undefined {
  let value = root;
  for (const key of path) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) throw new Error('条件位置已改变，请重试');
    value = (value as JsonObject)[key];
  }
  return value;
}
export function replaceUnlock(root: Json | undefined, path: Path, next: Json | undefined): Json | undefined {
  if (!path.length) return next === undefined ? undefined : structuredClone(next);
  const copy = structuredClone(root);
  const parent = unlockAt(copy, path.slice(0, -1));
  const key = path.at(-1)!;
  if (!parent || typeof parent !== 'object') throw new Error('条件位置无效');
  if (Array.isArray(parent)) {
    if (typeof key !== 'number' || !Number.isInteger(key) || key < 0 || key >= parent.length) throw new Error('条件行不存在');
    if (next === undefined) parent.splice(key, 1); else parent[key] = structuredClone(next);
  } else if (typeof key === 'string' && Object.hasOwn(parent, key)) {
    if (next === undefined) delete parent[key]; else Object.defineProperty(parent, key, { value: structuredClone(next), enumerable: true, writable: true, configurable: true });
  } else throw new Error('条件位置无效');
  return copy;
}
export function convertUnlockKind(node: JsonObject, kind: UnlockKind): JsonObject {
  const oldKind = unlockKind(node);
  if (oldKind === kind) return structuredClone(node);
  if (isGroupKind(kind)) {
    if (isGroupKind(oldKind)) {
      const result = structuredClone(node); const children = result[oldKind]; delete result[oldKind]; result[kind] = children; return result;
    }
    return { [kind]: [structuredClone(node)] };
  }
  const metadata = Object.fromEntries(Object.entries(node).filter(([key]) => !['and', 'or', 'type', 'item', 'count', 'percent'].includes(key)));
  const result = { ...metadata, ...newUnlock(kind) };
  if (kind === 'text') result.text = typeof node.text === 'string' ? node.text : '';
  else {
    result.item = typeof node.item === 'string' ? node.item : '';
    if (typeof node.text === 'string') result.text = node.text;
    if (kind === 'collection' && oldKind === 'collection') result.percent = node.percent;
    if (kind === 'have' && oldKind === 'have' && Object.hasOwn(node, 'count')) result.count = node.count;
  }
  return result;
}
export function conversionLosesDetails(node: JsonObject, kind: UnlockKind) {
  const oldKind = unlockKind(node);
  if (oldKind === kind || isGroupKind(kind)) return false;
  if (isGroupKind(oldKind)) return true;
  if (kind === 'text' && typeof node.item === 'string' && node.item.trim()) return true;
  if (oldKind === 'collection' && typeof node.percent === 'number') return true;
  return oldKind === 'have' && typeof node.count === 'number' && node.count !== 1;
}
export function unlockStats(root: Json | undefined): { nodes: number; depth: number } {
  let nodes = 0, depth = 0;
  const walk = (node: Json | undefined, current: number) => {
    if (node === undefined) return;
    if (current > 100 || ++nodes > 100_000) throw new Error('条件数量或嵌套过多');
    depth = Math.max(depth, current);
    const kind = unlockKind(node);
    if (isObject(node) && isGroupKind(kind)) for (const child of node[kind] as Json[]) walk(child, current + 1);
  };
  walk(root, 1); return { nodes, depth };
}
export function ensureUnlockLimits(root: Json | undefined) {
  const stats = unlockStats(root);
  if (stats.nodes > 200 || stats.depth > 8) throw new Error('解锁条件最多8层、200个节点');
  return root;
}
export function unlockGroups(root: Json | undefined): UnlockGroup[] {
  const groups: UnlockGroup[] = [];
  const walk = (node: Json | undefined, path: Path) => {
    const kind = unlockKind(node);
    if (!isObject(node) || !isGroupKind(kind) || path.length >= 16) return;
    const address = path.filter((key) => typeof key === 'number').map((key) => Number(key) + 1).join('.');
    groups.push({ path, label: `${address ? `条件组 ${address}` : '根条件组'} · ${kind === 'and' ? '全部满足' : '任一满足'}` });
    (node[kind] as Json[]).forEach((child, index) => walk(child, [...path, kind, index]));
  };
  walk(root, []); return groups;
}
const samePath = (a: Path, b: Path) => JSON.stringify(a) === JSON.stringify(b);
const descendant = (path: Path, ancestor: Path) => ancestor.length <= path.length && ancestor.every((key, index) => key === path[index]);
export function moveTargets(root: Json | undefined, path: Path) {
  return unlockGroups(root).filter((group) => !descendant(group.path, path) && !samePath(group.path, path.slice(0, -2)));
}
export function moveUnlock(root: Json | undefined, source: Path, destination: Path): Json | undefined {
  if (!source.length || !moveTargets(root, source).some((group) => samePath(group.path, destination))) throw new Error('不能移入自身、子组或当前位置');
  const moving = unlockAt(root, source);
  if (moving === undefined) throw new Error('条件不存在');
  const target = [...destination];
  const parentPath = source.slice(0, -1), index = Number(source.at(-1));
  if (descendant(target, parentPath) && typeof target[parentPath.length] === 'number' && Number(target[parentPath.length]) > index) target[parentPath.length] = Number(target[parentPath.length]) - 1;
  const removed = replaceUnlock(root, source, undefined);
  const group = unlockAt(removed, target), kind = unlockKind(group);
  if (!isObject(group) || !isGroupKind(kind)) throw new Error('目标条件组不存在');
  return ensureUnlockLimits(replaceUnlock(removed, target, { ...group, [kind]: [...group[kind] as Json[], moving] }));
}
export function reorderUnlock(root: Json | undefined, path: Path, offset: -1 | 1) {
  const index = path.at(-1), list = unlockAt(root, path.slice(0, -1));
  if (typeof index !== 'number' || !Array.isArray(list) || index + offset < 0 || index + offset >= list.length) throw new Error('不能移动到该位置');
  const next = [...list]; [next[index], next[index + offset]] = [next[index + offset], next[index]];
  return replaceUnlock(root, path.slice(0, -1), next);
}
