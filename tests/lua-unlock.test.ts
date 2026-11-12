import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runLua } from '../scripts/lua-runtime.js';

const examples = JSON.parse(readFileSync(new URL('./fixtures/unlock-cases.json', import.meta.url), 'utf8'));
const have = (item: string, count?: number) => ({ type: 'have', item, ...(count === undefined ? {} : { count }) });
const equipment = (item: string) => ({ type: 'equipment', item });

describe('actual Lua natural-language rendering', () => {
  it.each([
    ['月宫', '环形山收集度达到300%且（装备有放大镜或显微镜）'],
    ['UFO', '（装备有土钥匙或便携式土钥匙）或（持有塔顶钥匙且小型UFO收集度达到200%）'],
    ['土星', '持有R.E.V.O.和小型土星'],
  ])('renders the approved %s rule', (name, text) => {
    const input = examples.records[name];
    const before = structuredClone(input);
    const result = runLua('describe', input, 2);
    expect(result.status).toBe('known');
    expect(result.text).toBe(text);
    expect(result.condition).toEqual(input.unlock);
    expect(input).toEqual(before);
  });
  it('distinguishes possession, thresholds and equipped items', () => {
    expect(runLua('render', have('材料')).text).toBe('持有材料');
    expect(runLua('render', have('材料', 2)).text).toBe('持有至少2个材料');
    expect(runLua('render', { type: 'collection', item: '材料', percent: 300.5 }).text).toBe('材料收集度达到300.5%');
    expect(runLua('render', equipment('放大镜')).text).toBe('装备有放大镜');
    expect(runLua('render', { type: 'use', item: '阿波罗？号' }).text).toBe('使用阿波罗？号');
  });
  it('formats alternatives of usable items without inventing consumption or quantity rules', () => {
    expect(runLua('render', { or: [{ type: 'use', item: 'A' }, { type: 'use', item: 'B' }] }).text).toBe('使用A或B');
    expect(runLua('render', { and: [{ type: 'use', item: 'A' }, { type: 'have', item: 'B' }] }).text).toBe('使用A且持有B');
    expect(runLua('render', { type: 'use', item: 'A', addition: '仅在活动期间' }).text).toBe('使用A且仅在活动期间');
    expect(runLua('render', { type: 'use', item: 'A', count: 2 }).code).toBe('unknown-field');
  });
  it('keeps nested mixed alternatives explicitly grouped', () => {
    const condition = { and: [{ or: [have('A'), { and: [have('B'), equipment('C')] }] }, equipment('D')] };
    expect(runLua('render', condition).text).toBe('（持有A或（持有B且装备有C））且装备有D');
  });
  it('keeps a group addition outside its alternatives', () => {
    expect(runLua('render', { or: [equipment('A'), equipment('B')], addition: '仅在活动期间可进入' }).text).toBe('（装备有A或B）且仅在活动期间可进入');
  });
  it('does not let child additions constrain another alternative', () => {
    const condition = { or: [{ or: [equipment('A'), equipment('B')], addition: '夜间开放' }, have('C')] };
    expect(runLua('render', condition).text).toBe('（（装备有A或B）且夜间开放）或持有C');
  });
  it('overrides just the current node and still appends its addition', () => {
    const condition = { and: [{ or: [have('A'), have('B')], text: '完成指定任务', addition: '在活动期间' }, equipment('C')] };
    expect(runLua('render', condition).text).toBe('（完成指定任务且在活动期间）且装备有C');
  });
  it('overrides all structured conditions at the root without losing them', () => {
    const condition = { and: [have('A'), equipment('B')], text: '完成科研', addition: '达到指定等级' };
    const result = runLua('describe', { unlock: condition }, 2);
    expect(result.text).toBe('完成科研且达到指定等级');
    expect(result.condition).toEqual(condition);
  });
  it('ignores blank metadata and brackets compound free text', () => {
    expect(runLua('render', { ...have('A'), text: '　 ', addition: '\t' }).text).toBe('持有A');
    expect(runLua('render', { text: '完成任务A或任务B', addition: '白天或周末' }).text).toBe('（完成任务A或任务B）且（白天或周末）');
  });
  it('preserves the no-unlock default without treating null as absent', () => {
    expect(runLua('render', undefined)).toMatchObject({ status: 'none', text: '无需解锁' });
    expect(runLua('describe', {}, 2)).toMatchObject({ status: 'none', text: '无需解锁' });
    expect(runLua('describe', { unlock: null }, 2).status).toBe('error');
  });
  it('produces controlled wiki links and escapes text instead of executing it', () => {
    expect(runLua('render', have('R.E.V.O.'), undefined, { format: 'wiki', pageTitles: { 'R.E.V.O.': 'R.E.V.O.（装备）' } }).text).toBe('持有[[:R.E.V.O.（装备）|R.E.V.O.]]');
    const text = runLua('render', { text: '<script>danger</script>{{template}}[[link]]\nnext' }, undefined, { format: 'wiki' }).text!;
    expect(text).not.toContain('<script>');
    expect(text).not.toContain('{{');
    expect(text).not.toContain('[[link]]');
    expect(text).toContain('<br>');
    expect(runLua('render', have('w:Other'), undefined, { format: 'wiki' }).text).not.toContain('[[:w:');
  });
});

describe('Lua validation and fail-closed limits', () => {
  it.each([
    [{ and: [] }, 'empty-group'],
    [{ or: [] }, 'empty-group'],
    [{ and: { first: have('A') } }, 'invalid-list'],
    [{ and: [null] }, 'invalid-node'],
    [{ or: [1] }, 'invalid-node'],
    [{}, 'empty-node'],
    [{ addition: 'only' }, 'empty-node'],
    [{ text: ' ' }, 'empty-node'],
    [{ and: [have('A')], or: [have('B')] }, 'conflicting-shapes'],
    [{ ...have('A'), and: [have('B')] }, 'conflicting-shapes'],
    [{ type: 'unknown', item: 'A' }, 'unknown-type'],
    [{ type: 'equipment', item: '' }, 'invalid-item'],
    [{ type: 'have', item: 'A', count: 0 }, 'invalid-count'],
    [{ type: 'have', item: 'A', count: -1 }, 'invalid-count'],
    [{ type: 'have', item: 'A', count: 1.5 }, 'invalid-count'],
    [{ type: 'have', item: 'A', count: '2' }, 'invalid-count'],
    [{ type: 'have', item: 'A', count: Infinity }, 'invalid-count'],
    [{ type: 'collection', item: 'A' }, 'invalid-percent'],
    [{ type: 'collection', item: 'A', percent: -1 }, 'invalid-percent'],
    [{ type: 'collection', item: 'A', percent: NaN }, 'invalid-percent'],
    [{ type: 'collection', item: 'A', percent: '300' }, 'invalid-percent'],
    [{ ...equipment('A'), count: 1 }, 'unknown-field'],
    [{ ...have('A'), hidden: true }, 'unknown-field'],
    [{ ...have('A'), text: 1 }, 'invalid-text'],
    [{ ...have('A'), addition: false }, 'invalid-text'],
  ])('rejects %j with %s rather than announcing no requirements', (input, code) => {
    const result = runLua('render', input);
    expect(result.status).toBe('error'); expect(result.code).toBe(code); expect(result.text).toBeUndefined();
  });
  it('reports the exact nested error path even under a text override', () => {
    const result = runLua('render', { and: [have('A'), { or: [equipment('B'), { type: 'collection', item: 'C', percent: -1 }] }], text: 'replacement' });
    expect(result).toMatchObject({ status: 'error', code: 'invalid-percent', path: '$.and[2].or[2].percent' });
  });
  it('accepts percentages greater than 100 and does not invent upper bounds', () => {
    for (const percent of [0, 200, 10000]) expect(runLua('validate', { type: 'collection', item: 'A', percent }).status).toBe('known');
  });
  it('allows up to eight levels and fails explicitly beyond that', () => {
    let condition: unknown = have('A');
    for (let index = 0; index < 7; index++) condition = { and: [condition] };
    expect(runLua('render', condition).status).toBe('known');
    expect(runLua('render', { and: [condition] }).code).toBe('depth-limit');
  });
  it('bounds total nodes rather than just each group size', () => {
    expect(runLua('render', { and: Array.from({ length: 199 }, () => have('A')) }).status).toBe('known');
    expect(runLua('render', { and: Array.from({ length: 200 }, () => have('A')) }).code).toBe('node-limit');
  });
  it('refuses cyclic host input without executing arbitrary code', () => {
    const condition: { and: unknown[] } = { and: [] }; condition.and.push(condition);
    expect(() => runLua('render', condition)).toThrow('cycles');
  });
  it('refuses unsupported versions, records and obsolete entry fields', () => {
    expect(runLua('describe', {}, 3).code).toBe('unsupported-version');
    expect(runLua('describe', null, 2).code).toBe('invalid-record');
    expect(runLua('describe', { entryEquipment: { any_of: ['A'] } }, 2).code).toBe('obsolete-field');
  });
});

describe('new-format-only contract', () => {
  it('rejects version 1 even when its condition happens to match the new syntax', () => {
    const result = runLua('describe', { unlock: have('A') }, 1);
    expect(result).toMatchObject({ status: 'error', code: 'unsupported-version', path: 'schemaVersion' });
    expect(result.text).toBeUndefined();
  });
  it.each([
    { item: 'A', collection: 300 },
    { items: { A: { count: 1 } } },
    { equipment: ['A'] },
    { any_of: [{ item: 'A' }] },
  ])('rejects old condition syntax instead of converting it: %j', (unlock) => {
    expect(runLua('describe', { unlock }, 2)).toMatchObject({ status: 'error', code: 'unknown-field' });
  });
  it.each(['entryEquipment', 'entryDisabled'])('rejects obsolete %s even with a text override', (key) => {
    const result = runLua('describe', { unlock: { text: 'manual' }, [key]: key === 'entryDisabled' ? false : { any_of: ['A'] } }, 2);
    expect(result).toMatchObject({ status: 'error', code: 'obsolete-field', path: `$.${key}` });
  });
  it('does not silently ignore old tags or emit conversion metadata', () => {
    expect(runLua('describe', { unlock: { ...have('A'), tag: 'old-tag', text: 'manual' } }, 2).code).toBe('unknown-field');
    const result = runLua('describe', examples.records.UFO, 2);
    expect(Object.hasOwn(result, 'warnings')).toBe(false);
    expect(Object.hasOwn(result, 'ignored')).toBe(false);
  });
});
