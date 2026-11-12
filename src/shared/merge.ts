import { equal, editText } from './json.js';
import { isObject, type Json, type JsonObject, type Path } from './model.js';

export interface Slot { present: boolean; value?: Json }
export interface Conflict { path: Path; base: Slot; local: Slot; remote: Slot }
export interface MergeResult { merged: JsonObject; conflicts: Conflict[] }
const absent: Slot = { present: false };
const slot = (value: Json): Slot => ({ present: true, value });
const same = (a: Slot, b: Slot) => a.present === b.present && (!a.present || equal(a.value, b.value));
const property = (object: JsonObject, key: string) => Object.hasOwn(object, key) ? slot(object[key]) : absent;

export function mergeDocuments(base: JsonObject, local: JsonObject, remote: JsonObject): MergeResult {
  const conflicts: Conflict[] = [];
  function conflict(b: Slot, l: Slot, r: Slot, path: Path): Slot {
    conflicts.push({ path, base: b, local: l, remote: r });
    return b;
  }
  function merge(b: Slot, l: Slot, r: Slot, path: Path): Slot {
    if (same(l, r)) return l;
    if (same(b, l)) return r;
    if (same(b, r)) return l;
    if (l.present && r.present && isObject(l.value) && isObject(r.value) && (!b.present || isObject(b.value))) {
      const original = b.present ? b.value as JsonObject : {};
      const result: JsonObject = {};
      const keys = new Set([...Object.keys(original), ...Object.keys(l.value), ...Object.keys(r.value)]);
      for (const key of keys) {
        const child = merge(property(original, key), property(l.value, key), property(r.value, key), [...path, key]);
        if (child.present) Object.defineProperty(result, key, { value: child.value, enumerable: true, writable: true, configurable: true });
      }
      return slot(result);
    }
    // Only uniquely named, order-preserving pools have a trustworthy identity.
    if (path.length === 1 && path[0] === 'pools' && Array.isArray(b.value) && Array.isArray(l.value) && Array.isArray(r.value)) {
      const arrays = [b.value, l.value, r.value];
      const maps = arrays.map((array) => {
        const map = new Map<string, Json>();
        for (const value of array) {
          if (!isObject(value) || typeof value.name !== 'string' || typeof value.kind !== 'string') return null;
          const key = JSON.stringify([value.kind, value.name]);
          if (map.has(key)) return null;
          map.set(key, value);
        }
        return map;
      });
      if (maps.every((map) => map !== null)) {
        const [bm, lm, rm] = maps as Map<string, Json>[];
        const originalKeys = [...bm.keys()];
        const inOriginalOrder = (map: Map<string, Json>) => equal([...map.keys()].filter((key) => bm.has(key)), originalKeys.filter((key) => map.has(key)));
        if (inOriginalOrder(lm) && inOriginalOrder(rm)) {
          const result: Json[] = [];
          for (const key of new Set([...bm.keys(), ...lm.keys(), ...rm.keys()])) {
            const get = (map: Map<string, Json>) => map.has(key) ? slot(map.get(key)!) : absent;
            const child = merge(get(bm), get(lm), get(rm), [...path, result.length]);
            // Keep a conflict placeholder so numeric paths remain stable for resolution.
            if (child.present) result.push(child.value!);
            else if (conflicts.some((c) => equal(c.path, [...path, result.length]))) result.push(null);
          }
          return slot(result);
        }
      }
    }
    return conflict(b, l, r, path);
  }
  const merged = merge(slot(base), slot(local), slot(remote), []).value as JsonObject;
  return { merged: structuredClone(merged), conflicts };
}

export function resolveConflicts(text: string, conflicts: Conflict[], choices: Record<string, 'local' | 'remote'>): string {
  // Deleting array entries from the end avoids shifting subsequent conflict paths.
  const ordered = [...conflicts].sort((a, b) => {
    const ap = a.path.slice(0, -1), bp = b.path.slice(0, -1);
    return equal(ap, bp) && typeof a.path.at(-1) === 'number' && typeof b.path.at(-1) === 'number' ? Number(b.path.at(-1)) - Number(a.path.at(-1)) : b.path.length - a.path.length;
  });
  for (const conflict of ordered) {
    const choice = choices[JSON.stringify(conflict.path)];
    if (!choice) throw new Error('请解决所有冲突');
    const selected = conflict[choice];
    text = editText(text, conflict.path, selected.present ? selected.value : undefined);
  }
  return text;
}
