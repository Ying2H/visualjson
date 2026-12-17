import { describe, expect, it } from 'vitest';
import { mergeDocuments, resolveConflicts } from '../src/shared/merge.js';
import { parseJson } from '../src/shared/json.js';
import type { JsonObject } from '../src/shared/model.js';

describe('conservative three-way merge', () => {
  it('merges non-overlapping nested fields and identical changes', () => {
    const result = mergeDocuments({ record: { a: 1, b: 2 }, same: 0 }, { record: { a: 3, b: 2 }, same: 1 }, { record: { a: 1, b: 4 }, same: 1 });
    expect(result.conflicts).toEqual([]);
    expect(result.merged).toEqual({ record: { a: 3, b: 4 }, same: 1 });
  });
  it('reports delete-edit conflicts instead of winning by last-write', () => {
    const result = mergeDocuments({ a: '' }, {}, { a: 'new' });
    expect(result.conflicts[0]).toMatchObject({ path: ['a'], local: { present: false }, remote: { present: true, value: 'new' } });
    const text = JSON.stringify(result.merged);
    expect(parseJson(resolveConflicts(text, result.conflicts, { '["a"]': 'local' }))).toEqual({});
  });
  it('does not confuse null, absence, empty strings and empty objects', () => {
    const result = mergeDocuments({ a: null }, { a: '' }, {});
    expect(result.conflicts).toHaveLength(1);
    expect(result.merged).toEqual({ a: null });
    expect(mergeDocuments({ a: {} }, { a: {} }, { a: null }).merged).toEqual({ a: null });
  });
  it('treats duplicate-containing arrays as indivisible conflicting lists', () => {
    const result = mergeDocuments({ drops: ['a', 'a'] }, { drops: ['b', 'a'] }, { drops: ['a', 'c'] });
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0].path).toEqual(['drops']);
    expect(() => resolveConflicts(JSON.stringify(result.merged), result.conflicts, {})).toThrow();
  });
  it('merges different uniquely named pools but not an ambiguous reorder', () => {
    const pool = (name: string, drops: string[]) => ({ name, kind: 'travel', drops });
    const base = { pools: [pool('A', ['a']), pool('B', ['b'])] };
    const local = { pools: [pool('A', ['x']), pool('B', ['b'])] };
    const remote = { pools: [pool('A', ['a']), pool('B', ['y'])] };
    const result = mergeDocuments(base, local, remote);
    expect(result.conflicts).toEqual([]);
    expect(result.merged.pools).toEqual([pool('A', ['x']), pool('B', ['y'])]);
    expect(mergeDocuments(base, { pools: [...base.pools].reverse() }, remote).conflicts[0].path).toEqual(['pools']);
  });
  it('resolves multiple array deletions from the end', () => {
    const pool = (name: string, extra: number) => ({ name, kind: 'travel', extra });
    const result = mergeDocuments({ pools: [pool('A', 0), pool('B', 0)] }, { pools: [] }, { pools: [pool('A', 1), pool('B', 1)] });
    const choices = Object.fromEntries(result.conflicts.map((conflict) => [JSON.stringify(conflict.path), 'local' as const]));
    expect(parseJson(resolveConflicts(JSON.stringify(result.merged), result.conflicts, choices)).pools).toEqual([]);
  });
  it('preserves both sides’ insertion order or reports a list conflict', () => {
    const pool = (name: string) => ({ name, kind: 'travel' });
    const base = { pools: ['A', 'B', 'C'].map(pool) };
    const local = { pools: ['A', 'X', 'B', 'C'].map(pool) };
    const remote = { pools: ['A', 'B', 'Y', 'C'].map(pool) };
    expect(mergeDocuments(base, local, remote)).toEqual({ conflicts: [], merged: { pools: ['A', 'X', 'B', 'Y', 'C'].map(pool) } });
    const conflicting = { pools: ['A', 'B', 'X', 'C'].map(pool) };
    expect(mergeDocuments(base, local, conflicting).conflicts).toMatchObject([{ path: ['pools'] }]);
  });
  it('merges prototype-like keys without mutating prototypes or inputs', () => {
    const base = parseJson('{"__proto__":{"x":1}}');
    const local = parseJson('{"__proto__":{"x":2}}');
    const remote = parseJson('{"__proto__":{"x":1},"other":3}');
    expect(mergeDocuments(base, local, remote).merged).toEqual(parseJson('{"__proto__":{"x":2},"other":3}'));
    expect(({} as JsonObject).x).toBeUndefined();
    expect(base).toEqual(parseJson('{"__proto__":{"x":1}}'));
  });
});
