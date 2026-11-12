import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseJson } from '../src/shared/json.js';
import { isObject, type JsonObject, type Snapshot } from '../src/shared/model.js';
import { runLua } from '../scripts/lua-runtime.js';
import { migrationReport, simulateMigration } from '../scripts/unlock-migration.js';

const source: Snapshot = JSON.parse(readFileSync(new URL('./fixtures/locations-unlock-source.json', import.meta.url), 'utf8'));
const original = parseJson(source.text);
const originalRecords = original.records as JsonObject;
const preview = simulateMigration(source);
const records = preview.document.records as JsonObject;
function replacedRecord(name: string, record: JsonObject) {
  const value = structuredClone(original);
  (value.records as JsonObject)[name] = record;
  return { ...source, text: JSON.stringify(value) };
}

describe('one-time offline deployment conversion preview', () => {
  it('captures the latest reviewed revision without replacing the older regression fixture', () => {
    expect(source.revid).toBe(2007);
    expect(Object.keys(originalRecords)).toHaveLength(18);
    const prior: Snapshot = JSON.parse(readFileSync(new URL('./fixtures/locations.json', import.meta.url), 'utf8'));
    expect(prior.revid).toBe(2003);
  });
  it('preserves all unrelated fields, omissions, names and source data', () => {
    const before = structuredClone(source);
    const result = simulateMigration(source);
    expect(source).toEqual(before);
    expect(Object.keys(result.document.records!)).toEqual(Object.keys(originalRecords));
    const unrelated = (record: JsonObject) => Object.fromEntries(Object.entries(record).filter(([key]) => !['unlock', 'entryEquipment', 'entryDisabled'].includes(key)));
    for (const [name, record] of Object.entries(originalRecords)) {
      expect(unrelated((result.document.records as JsonObject)[name] as JsonObject)).toEqual(unrelated(record as JsonObject));
    }
    expect(result.document.schemaVersion).toBe(2);
    expect(Object.keys(result.document).filter((key) => key !== 'schemaVersion')).toEqual(Object.keys(original).filter((key) => key !== 'schemaVersion'));
  });
  it.each(preview.entries)('validates and describes converted $name through the actual Lua module', (entry) => {
    expect(runLua('describe', records[entry.name], 2)).toMatchObject({ status: entry.condition ? 'known' : 'none', text: entry.phrase });
  });
  it('commits an exact reproducible candidate and report without formatting unrelated content', () => {
    const text = readFileSync(new URL('../lua/simulation/locations-v2.json', import.meta.url), 'utf8');
    expect(text).toBe(preview.text);
    expect(parseJson(text)).toEqual(preview.document);
    expect(readFileSync(new URL('../docs/UNLOCK_MIGRATION_PREVIEW.md', import.meta.url), 'utf8')).toBe(migrationReport(source, preview));
    expect(text).toContain('\n\t"schemaVersion": 2');
  });
  it('classifies the full reviewed dataset', () => {
    expect(preview.entries.filter((entry) => entry.category === '结构化')).toHaveLength(10);
    expect(preview.entries.filter((entry) => entry.category === '文字分组')).toHaveLength(2);
    expect(preview.entries.filter((entry) => entry.category === '文字条件')).toHaveLength(3);
    expect(preview.entries.filter((entry) => entry.category === '无需解锁')).toHaveLength(3);
  });
  it('keeps corrected Moon Palace thresholds and separately identifies the approved UFO addition', () => {
    expect(JSON.stringify((records['月宫'] as JsonObject).unlock)).toContain('"percent":300');
    expect(JSON.stringify((records.UFO as JsonObject).unlock)).toContain('便携式土钥匙');
    expect(source.text).not.toContain('便携式土钥匙');
    expect(preview.entries.find((entry) => entry.name === 'UFO')!.notes.join('')).toContain('业务新增');
  });
  it('extracts Saturn possession without retaining literal quotation marks', () => {
    expect((records['土星'] as JsonObject).unlock).toEqual({ and: [{ type: 'have', item: 'R.E.V.O.' }, { type: 'have', item: '小型土星' }] });
    expect(preview.entries.find((entry) => entry.name === '土星')!.phrase).toBe('持有R.E.V.O.和小型土星');
  });
  it('uses explicit use conditions and the approved solar possession correction, preserving time and probability text', () => {
    expect((records['北月'] as JsonObject).unlock).toEqual({ or: [{ type: 'use', item: '阿波罗？号' }, { type: 'use', item: '阿波罗？号S' }] });
    expect((records['太阳'] as JsonObject).unlock).toEqual({ type: 'have', item: '光环', addition: '时间位于20:00至次日6:00' });
    expect((records['？'] as JsonObject).unlock).toEqual({ or: [{ text: '被在？内旅行的人@' }, { text: '获取？后根据持有问号数量概率进入' }] });
  });
  it('retains task and activity text that has no confirmed atomic type', () => {
    for (const name of ['?', '？？', '麻将桌']) expect((records[name] as JsonObject).unlock).toEqual((originalRecords[name] as JsonObject).unlock);
  });
  it('removes internal fields only in the new candidate', () => {
    expect((originalRecords['月宫'] as JsonObject).entryEquipment).toBeDefined();
    expect((records['月宫'] as JsonObject).entryEquipment).toBeUndefined();
    const serialized = JSON.stringify(records);
    for (const key of ['hidden', 'tag', 'entryEquipment', 'failure_message', 'fallback_place', 'any_of']) expect(serialized).not.toContain(`"${key}":`);
  });
  it('rejects simultaneous direct and alternate conditions instead of guessing precedence', () => {
    expect(() => simulateMigration(replacedRecord('地球', { unlock: { item: 'A', any_of: [{ equipment: ['B'] }] } }))).toThrow('需人工确认');
  });
  it('rejects quantity/collection and text/equipment ambiguities', () => {
    expect(() => simulateMigration(replacedRecord('地球', { unlock: { item: 'A', count: 1, collection: 200 } }))).toThrow('需人工确认');
    expect(() => simulateMigration(replacedRecord('地球', { unlock: { text: 'manual' }, entryEquipment: { any_of: ['A'] } }))).toThrow('需人工确认');
  });
  it('refuses revised manually reviewed text and UFO routes', () => {
    expect(() => simulateMigration(replacedRecord('北月', { unlock: { text: '使用另一种道具' } }))).toThrow('已变化');
    expect(() => simulateMigration(replacedRecord('UFO', { unlock: { equipment: ['另一种钥匙'] } }))).toThrow('原条件');
  });
  it('rejects unknown fields and illegal quantities rather than dropping them', () => {
    expect(() => simulateMigration(replacedRecord('地球', { unlock: { mystery: 'unknown' } }))).toThrow('未确认的字段');
    expect(() => simulateMigration(replacedRecord('地球', { unlock: { item: 'A', count: 0 } }))).toThrow('Lua 校验');
    expect(() => simulateMigration(replacedRecord('地球', { entryDisabled: true }))).toThrow('人工确认');
  });
  it('is not a compatibility path in the runtime parser', () => {
    expect(runLua('describe', originalRecords['月宫'], 1).code).toBe('unsupported-version');
    expect(() => simulateMigration({ ...source, text: preview.text })).toThrow('版本 1');
    expect(isObject((records['地球'] as JsonObject).unlock)).toBe(false);
  });
});
