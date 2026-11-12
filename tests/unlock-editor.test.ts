import { describe, expect, it } from 'vitest';
import { conversionLosesDetails, convertUnlockKind, ensureUnlockLimits, moveTargets, moveUnlock, newUnlock, reorderUnlock, replaceUnlock, unlockAt, unlockGroups, unlockKind, unlockStats } from '../src/shared/unlock.js';
import { runLua } from '../scripts/lua-runtime.js';
import type { JsonObject } from '../src/shared/model.js';

const have = (item: string): JsonObject => ({ type: 'have', item });
describe('modular unlock operations', () => {
  it('recognizes supported nodes, including intentionally incomplete draft inputs', () => {
    for (const kind of ['and', 'or', 'have', 'collection', 'equipment', 'use', 'text'] as const) expect(unlockKind(newUnlock(kind))).toBe(kind);
    expect(unlockKind({ and: [], or: [] })).toBeUndefined();
    expect(unlockKind({ type: 'future' })).toBeUndefined();
    expect(unlockKind(null)).toBeUndefined();
  });
  it('creates pending conditions rather than silently inventing an item or threshold', () => {
    expect(newUnlock()).toEqual({ type: 'have', item: '' });
    expect(newUnlock('collection')).toEqual({ type: 'collection', item: '', percent: null });
    expect(runLua('render', newUnlock('collection')).status).toBe('error');
  });
  it('wraps an existing node into a group without changing text scope or discarding data', () => {
    const node = { ...have('A'), text: 'manual', addition: 'night' };
    const grouped = convertUnlockKind(node, 'or');
    expect(grouped).toEqual({ or: [node] });
    expect(runLua('render', grouped).text).toBe(runLua('render', node).text);
    expect(node).toEqual({ ...have('A'), text: 'manual', addition: 'night' });
  });
  it('changes AND/OR in place and preserves metadata, children and unknown fields', () => {
    const input = { and: [have('A'), have('B')], text: 'manual', addition: 'extra', future: 'retained' };
    expect(convertUnlockKind(input, 'or')).toEqual({ or: input.and, text: 'manual', addition: 'extra', future: 'retained' });
    expect(input.and).toHaveLength(2);
  });
  it('changes a basic type while retaining the item, text and extras but not unrelated numeric semantics', () => {
    expect(convertUnlockKind({ type: 'have', item: 'A', count: 3, addition: 'extra', future: 'retained' }, 'use')).toEqual({ type: 'use', item: 'A', addition: 'extra', future: 'retained' });
    expect(convertUnlockKind({ type: 'collection', item: 'A', percent: 300, text: 'manual' }, 'have')).toEqual({ type: 'have', item: 'A', text: 'manual' });
  });
  it('asks for confirmation before discarding group members or numeric requirements', () => {
    expect(conversionLosesDetails({ and: [have('A')] }, 'text')).toBe(true);
    expect(conversionLosesDetails({ type: 'collection', item: 'A', percent: 300 }, 'have')).toBe(true);
    expect(conversionLosesDetails({ ...have('A'), count: 2 }, 'use')).toBe(true);
    expect(conversionLosesDetails(have('A'), 'and')).toBe(false);
    expect(conversionLosesDetails(have('A'), 'equipment')).toBe(false);
  });
  it('replaces a nested node without changing siblings or mutating the input', () => {
    const root = { and: [have('A'), { or: [have('B'), have('C')] }], addition: 'extra' };
    const before = structuredClone(root);
    const next = replaceUnlock(root, ['and', 1, 'or', 0], have('D'));
    expect(unlockAt(next, ['and', 1, 'or', 0])).toEqual(have('D'));
    expect(unlockAt(next, ['and', 0])).toEqual(have('A'));
    expect(root).toEqual(before);
  });
  it('deletes a last child without pretending an empty annotated group means no requirements', () => {
    const next = replaceUnlock({ and: [have('A')], addition: 'extra' }, ['and', 0], undefined);
    expect(next).toEqual({ and: [], addition: 'extra' });
    expect(runLua('render', next).code).toBe('empty-group');
    expect(replaceUnlock(next, [], undefined)).toBeUndefined();
  });
  it('moves a condition into a later group while accounting for shifted array indices', () => {
    const root = { and: [have('A'), { or: [have('B'), have('C')] }] };
    const next = moveUnlock(root, ['and', 0], ['and', 1]);
    expect(next).toEqual({ and: [{ or: [have('B'), have('C'), have('A')] }] });
    expect(root.and).toHaveLength(2);
  });
  it('moves a condition back to an ancestor while preserving branch metadata', () => {
    const root = { and: [{ or: [have('A'), have('B')], addition: 'extra' }, have('C')] };
    expect(moveUnlock(root, ['and', 0, 'or', 0], [])).toEqual({ and: [{ or: [have('B')], addition: 'extra' }, have('C'), have('A')] });
  });
  it('refuses moves into self, descendants or the same parent', () => {
    const root = { and: [have('A'), { or: [have('B')] }] };
    expect(moveTargets(root, ['and', 1])).toEqual([]);
    expect(() => moveUnlock(root, ['and', 1], ['and', 1])).toThrow();
    expect(() => moveUnlock(root, ['and', 0], [])).toThrow();
  });
  it('reorders siblings without changing their condition data', () => {
    const root = { or: [have('A'), have('B')] };
    expect(reorderUnlock(root, ['or', 1], -1)).toEqual({ or: [have('B'), have('A')] });
    expect(() => reorderUnlock(root, ['or', 0], -1)).toThrow();
    expect(unlockGroups(root)).toEqual([{ path: [], label: '根条件组 · 任一满足' }]);
  });
  it('bounds adding/wrapping nodes according to the live parser limits', () => {
    expect(unlockStats(undefined)).toEqual({ nodes: 0, depth: 0 });
    let root: JsonObject = have('A');
    for (let index = 0; index < 7; index++) root = { and: [root] };
    expect(ensureUnlockLimits(root)).toBe(root);
    expect(() => ensureUnlockLimits({ and: [root] })).toThrow('最多8层');
    expect(() => ensureUnlockLimits({ and: Array.from({ length: 200 }, () => have('A')) })).toThrow('200个节点');
  });
});
