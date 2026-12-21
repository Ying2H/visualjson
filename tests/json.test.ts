import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { editText, parseJson, reconcileText, renameRecord } from '../src/shared/json.js';
import { validateText, validationErrors } from '../src/shared/schema.js';
import { PAGES, type Snapshot } from '../src/shared/model.js';
import { samples } from '../src/server/demo.js';

describe('strict lossless JSON', () => {
  it.each(['{"a":1,}', '{/* comment */"a":1}', '{"a":1,"a":2}', '{"x":{"a":1,"\\u0061":2}}', '{"n":1e999}', '[]', ''])('rejects unsafe input: %s', (text) => { expect(() => parseJson(text)).toThrow(); });
  it('changes only a property, preserving CRLF, unknown values and blank strings', () => {
    const source = '{\r\n\t"records": {\r\n\t\t"地球": {"cost": 75, "extra": "", "empty": {}}\r\n\t},\r\n\t"schemaVersion": 1\r\n}\r\n';
    const updated = editText(source, ['records', '地球', 'cost'], 80);
    expect(updated).toBe(source.replace('75', '80'));
    expect(reconcileText(source, parseJson(updated))).toBe(updated);
  });
  it('renames in place without normalizing full-width names', () => {
    const source = '{"schemaVersion":1,"records":{"?":{},"？":{},"？？":{}}}';
    const renamed = renameRecord(source, '？', '新地点');
    expect(Object.keys(parseJson(renamed).records!)).toEqual(['?', '新地点', '？？']);
    expect(() => renameRecord(source, '?', '？')).toThrow('名称已存在');
  });
  it('deletes arrays by index, preserving duplicate entries', () => {
    const source = '{"values":["a","a","b"]}';
    expect(parseJson(editText(source, ['values', 1], undefined)).values).toEqual(['a', 'b']);
  });
  it('keeps prototype-like names as data', () => {
    const source = '{"__proto__":{"polluted":true},"constructor":1}';
    const result = reconcileText(source, parseJson('{"__proto__":{"polluted":false},"constructor":2}'));
    expect(Object.hasOwn(parseJson(result), '__proto__')).toBe(true);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });
});

describe('domain schemas', () => {
  it.each(PAGES)('accepts offline $id with zero quantities and empty records', ({ id }) => {
    expect(validationErrors(id, samples[id])).toEqual([]);
  });
  it.each(PAGES)('validates captured real $id snapshot without edits', async ({ id }) => {
    const snapshot: Snapshot = JSON.parse(await readFile(new URL(`./fixtures/${id}.json`, import.meta.url), 'utf8'));
    expect(() => validateText(id, snapshot.text)).not.toThrow();
    expect(reconcileText(snapshot.text, parseJson(snapshot.text))).toBe(snapshot.text);
  });
  it('does not enforce the sum of drop probabilities or deduplicate rows', () => {
    const sample = structuredClone(samples.drops);
    sample.pools = [{ name: '池', kind: 'travel', drops: Array.from({ length: 3 }, () => ({ item: '重复', probabilityStatus: 'known', probability: 0.8, minQuantity: 0, maxQuantity: 1 })) }];
    expect(validationErrors('drops', sample)).toEqual([]);
  });
  it('rejects reversed quantity ranges and unsupported schema versions', () => {
    expect(validationErrors('drops', { schemaVersion: 1, pools: [{ name: '池', kind: 'travel', drops: [{ item: '水', probabilityStatus: 'unknown', minQuantity: 3, maxQuantity: 1 }] }] })).not.toEqual([]);
    expect(validationErrors('items', { schemaVersion: 2, records: {} })).not.toEqual([]);
  });
  it.each([[0, '未知'], ['未知', 3], ['约 1 个', '>10'], ['9', 2], [3, '1'], ['', '第一阶段\n第二阶段']])('accepts numbers and literal text as drop quantities: %s, %s', (minQuantity, maxQuantity) => {
    const value = { schemaVersion: 1, pools: [{ name: '池', kind: 'travel', drops: [{ item: '水', probabilityStatus: 'unknown', minQuantity, maxQuantity }] }] };
    expect(validationErrors('drops', value)).toEqual([]);
    expect(validateText('drops', JSON.stringify(value))).toEqual(value);
  });
  it.each([-1, 0.5, false, null, {}])('rejects unsupported drop quantity values: %s', (minQuantity) => {
    expect(validationErrors('drops', { schemaVersion: 1, pools: [{ name: '池', kind: 'travel', drops: [{ item: '水', probabilityStatus: 'unknown', minQuantity, maxQuantity: '未知' }] }] })).not.toEqual([]);
  });
  it('keeps recipe quantities numeric and selected empty location fields unpublishable', () => {
    expect(validationErrors('recipes', { schemaVersion: 1, records: { 水: { 配方: [1, ['材料', '未知']], 信息: '', 类别: 'item' } } })).not.toEqual([]);
    expect(validationErrors('locations', { schemaVersion: 1, records: { 地球: { cost: 0, hours: 1, descriptions: {}, distance: null } } })).not.toEqual([]);
  });
  it('validates migrated location data and use nodes without accepting old entry fields', async () => {
    const text = await readFile(new URL('../lua/simulation/locations-v2.json', import.meta.url), 'utf8');
    expect(() => validateText('locations', text)).not.toThrow();
    expect(validationErrors('locations', { schemaVersion: 2, records: { 北月: { cost: 95, hours: 3, descriptions: {}, unlock: { type: 'use', item: '阿波罗？号' } } } })).toEqual([]);
    expect(validationErrors('locations', { schemaVersion: 2, records: { 北月: { cost: 95, hours: 3, descriptions: {}, entryEquipment: { any_of: ['A'] } } } })).not.toEqual([]);
    expect(validationErrors('locations', { schemaVersion: 2, records: { 北月: { cost: 95, hours: 3, descriptions: {}, unlock: { any_of: [] } } } })).not.toEqual([]);
  });
});
