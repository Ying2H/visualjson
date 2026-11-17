import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateText, validationErrors } from '../src/shared/schema.js';
import { parseJson, editText, renameRecord } from '../src/shared/json.js';
import { changeCatchRoute, catchRoute, changeProductKind, changeProbabilityStatus, fishingEntries, parseFishingQuantity } from '../src/shared/fishing.js';
import { mergeDocuments } from '../src/shared/merge.js';
import { importDraft } from '../src/shared/draft.js';
import { SITE, pageDefinition, type JsonObject, type Snapshot } from '../src/shared/model.js';

const snapshot: Snapshot = JSON.parse(readFileSync('tests/fixtures/fishing.json', 'utf8'));
const candidate = parseJson(snapshot.text);
const simple = (rows: unknown[]) => ({ schemaVersion: 1, grounds: {}, disassembly: { 母物品: rows } }) as JsonObject;

describe('fishing v1 data contract', () => {
  it('accepts the exact published 4-ground / 8-pool data without rewriting it', () => {
    expect(pageDefinition('fishing').title).toBe('模板:钓鱼掉落/json');
    expect(snapshot.revid).toBe(2114);
    expect(() => validateText('fishing', snapshot.text)).not.toThrow();
    expect(fishingEntries(candidate, 'grounds')).toHaveLength(4);
    expect(fishingEntries(candidate, 'disassembly')).toHaveLength(8);
  });
  it.each([
    {}, { minQuantity: null, maxQuantity: null }, { minQuantity: 0, maxQuantity: 0 }, { minQuantity: '未知', maxQuantity: '>10' }, { maxQuantity: '' },
  ])('accepts optional or fuzzy quantities %j', (quantities) => {
    expect(validationErrors('fishing', simple([{ item: '产物', probabilityStatus: 'known', probability: 1, ...quantities }]))).toEqual([]);
  });
  it('normalizes no probabilities and includes currency/no-output in full known totals', () => {
    expect(validationErrors('fishing', simple([{ item: '物品', probabilityStatus: 'known', probability: 0.2 }, { item: '啥币', rewardType: 'currency', probabilityStatus: 'known', probability: 0.3 }, { rewardType: 'none', probabilityStatus: 'known', probability: 0.5 }]))).toEqual([]);
    expect(validationErrors('fishing', simple([{ item: '物品', probabilityStatus: 'known', probability: 0.2 }])).join('')).toContain('100%');
    expect(validationErrors('fishing', simple([{ item: '物品', probabilityStatus: 'known', probability: 0.2 }, { item: '未知', probabilityStatus: 'unknown' }]))).toEqual([]);
    expect(validationErrors('fishing', simple([{ item: '物品', probabilityStatus: 'known', probability: 0.8 }, { item: '其他', probabilityStatus: 'known', probability: 0.3 }, { item: '未知', probabilityStatus: 'unknown' }])).join('')).toContain('100%');
    expect(validationErrors('fishing', simple([{ item: '物品', probabilityStatus: 'known', probability: 0.9999999 }]))).toEqual([]);
  });
  it.each([
    [{ rewardType: 'none', item: '假物品', probabilityStatus: 'known', probability: 1 }],
    [{ rewardType: 'none', minQuantity: null, probabilityStatus: 'known', probability: 1 }],
    [{ item: '物品', probabilityStatus: 'unknown', probability: 0 }],
    [{ item: '物品', probabilityStatus: 'known' }],
    [{ item: '物品', rewardType: 'wum', probabilityStatus: 'known', probability: 1 }],
    [{ item: '物品', probabilityStatus: 'known', probability: 1, minQuantity: -1 }],
    [{ item: '物品', probabilityStatus: 'known', probability: 1, minQuantity: 1.5 }],
    [{ item: '物品', probabilityStatus: 'known', probability: 1, minQuantity: 3, maxQuantity: 1 }],
    [{ item: '物品', probabilityStatus: 'known', probability: 1, weight: 1 }],
    [],
  ].map((rows) => ({ rows })))('rejects invalid disassembly rows $rows', ({ rows }) => {
    expect(validationErrors('fishing', simple(rows))).not.toEqual([]);
  });
  it.each([
    { item: '鱼', smallToBigBaits: [] }, { item: '鱼', ordinaryCatch: false }, { item: '鱼', ordinaryCatch: true },
    { item: '鱼', smallToBigBaits: [' '] }, { item: '鱼', smallToBigBaits: ['饵'], ordinaryCatch: 'true' },
    { item: '鱼', rewardType: 'currency' }, { item: '鱼', acquisition_power: 10 },
  ])('rejects invalid branch metadata %j', (row) => {
    expect(validationErrors('fishing', { schemaVersion: 1, grounds: { 钓场: [row] }, disassembly: {} } as unknown as JsonObject)).not.toEqual([]);
  });
  it('allows repeated same-kind catches but rejects contradictory item/WUM classifications', () => {
    const row = { item: '鱼', smallToBigBaits: ['饵'], ordinaryCatch: true };
    expect(validationErrors('fishing', { schemaVersion: 1, grounds: { 钓场: [row, row] }, disassembly: {} })).toEqual([]);
    expect(validationErrors('fishing', { schemaVersion: 1, grounds: { 钓场: [row, { item: '鱼', rewardType: 'wum' }] }, disassembly: {} }).join('')).toContain('类别冲突');
  });
  it('bounds raw catch/bait work and checks Lua-compatible byte limits', () => {
    expect(validationErrors('fishing', { schemaVersion: 1, grounds: { 钓场: [{ item: '鱼', smallToBigBaits: Array(5000).fill('饵') }] }, disassembly: {} }).join('')).toContain('5000');
    expect(validationErrors('fishing', { schemaVersion: 1, grounds: { 钓场: [{ item: '鱼'.repeat(300) }] }, disassembly: {} }).join('')).toContain('800字节');
  });
  it('does not accept unrelated bundle fields or legacy table envelopes', () => {
    expect(validationErrors('fishing', { ...candidate, testData: false })).not.toEqual([]);
    expect(validationErrors('fishing', { schemaVersion: 1, records: {} })).not.toEqual([]);
  });
});

describe('lossless fishing form transitions, drafts and merge', () => {
  it('retains all bait relationships when switching branch/both and requires explicit ordinary removal', () => {
    const row = { item: '月壤月饼', smallToBigBaits: ['莲蓉月饼', '锶瓜月饼'], rewardType: 'wum', extra: 'preserve while editing' };
    const both = changeCatchRoute(row, 'both');
    expect(catchRoute(both)).toBe('both'); expect(both.smallToBigBaits).toEqual(row.smallToBigBaits);
    expect(changeCatchRoute(both, 'branch')).toEqual(row);
    expect(changeCatchRoute(row, 'ordinary')).toEqual({ item: row.item, rewardType: 'wum', extra: row.extra });
    expect(row).not.toHaveProperty('ordinaryCatch');
  });
  it('removes forbidden item/quantity fields only for no-output and deletes unknown numeric probability', () => {
    const row = { item: '啥币', rewardType: 'currency', minQuantity: null, maxQuantity: '未知', probabilityStatus: 'known', probability: 0.5 };
    const none = changeProductKind(row, 'none');
    expect(none).toEqual({ rewardType: 'none', probabilityStatus: 'known', probability: 0.5 });
    expect(changeProductKind(none, 'item')).toEqual({ item: '', probabilityStatus: 'known', probability: 0.5 });
    expect(changeProbabilityStatus(row, 'unknown')).not.toHaveProperty('probability');
    expect(row.minQuantity).toBeNull();
  });
  it.each([['0', 0], ['3', 3], ['未知', '未知'], ['>10', '>10'], ['', undefined]])('preserves quantity input %s', (input, expected) => {
    expect(parseFishingQuantity(input as string)).toBe(expected);
  });
  it('renames only the selected section, preserving array order and references as data', () => {
    const text = '{\r\n\t"schemaVersion":1,\r\n\t"grounds":{"旧名":[{"item":"母物品"}],"另一个":[]},\r\n\t"disassembly":{"旧名":[{"rewardType":"none","probabilityStatus":"known","probability":1}]}\r\n}';
    const renamed = renameRecord(text, '旧名', '新名', 'grounds');
    expect(Object.keys(parseJson(renamed).grounds!)).toEqual(['新名', '另一个']);
    expect(parseJson(renamed).disassembly).toEqual(parseJson(text).disassembly);
    expect(renamed).toContain('\r\n\t');
    expect(() => renameRecord(text, '旧名', '另一个', 'grounds')).toThrow('名称已存在');
  });
  it('merges independent ground/pool edits but keeps concurrent array/bait edits manual', () => {
    const base = { schemaVersion: 1, grounds: { A: [{ item: '甲' }], B: [{ item: '乙' }] }, disassembly: {} };
    const local = parseJson(editText(JSON.stringify(base), ['grounds', 'A', 0, 'item'], '新甲'));
    const remote = parseJson(editText(JSON.stringify(base), ['grounds', 'B', 0, 'item'], '新乙'));
    expect(mergeDocuments(base, local, remote).conflicts).toEqual([]);
    const racing = parseJson(editText(JSON.stringify(base), ['grounds', 'A', 0, 'smallToBigBaits'], ['饵']));
    expect(mergeDocuments(base, local, racing).conflicts[0].path).toEqual(['grounds', 'A']);
  });
  it('imports new fishing drafts without arbitrary secrets and preserves invalid local source', () => {
    const draft = importDraft(JSON.stringify({ formatVersion: 1, site: SITE, id: 'fishing', owner: null, base: snapshot, text: '{unfinished', lastValidText: snapshot.text, password: 'never-export' }));
    expect(draft.id).toBe('fishing'); expect(draft.text).toBe('{unfinished'); expect(draft.lastValidText).toBe(snapshot.text);
    expect(JSON.stringify(draft)).not.toContain('never-export');
    expect(() => importDraft(JSON.stringify({ ...draft, base: { ...snapshot, title: '模块:钓鱼数据' } }))).toThrow('基准');
  });
});
