import { Ajv, type ValidateFunction } from 'ajv';
import { parseJson } from './json.js';
import { isObject, type JsonObject, type PageId } from './model.js';
import { fishingDataIssues } from './fishing.js';

const text = { type: 'string' };
const number = { type: 'number' };
const quantity = { type: 'integer', minimum: 0 };
const dropQuantity = { anyOf: [quantity, { const: '未知' }] };
const descriptions = { type: 'object', propertyNames: { pattern: '^[1-9][0-9]*$' }, additionalProperties: text };
const nodeMetadata = { text, addition: text };
const unlockNode = {
  type: 'object',
  oneOf: [
    ...['and', 'or'].map((operator) => ({ required: [operator], additionalProperties: false, properties: { ...nodeMetadata, [operator]: { type: 'array', minItems: 1, maxItems: 200, items: { $ref: '#/$defs/unlock' } } } })),
    ...['have', 'collection', 'equipment', 'use'].map((type) => ({ required: ['type', 'item', ...(type === 'collection' ? ['percent'] : [])], additionalProperties: false, properties: { ...nodeMetadata, type: { const: type }, item: { type: 'string', pattern: '\\S' }, ...(type === 'have' ? { count: { type: 'integer', minimum: 1 } } : {}), ...(type === 'collection' ? { percent: { type: 'number', minimum: 0 } } : {}) } })),
    { required: ['text'], additionalProperties: false, properties: { ...nodeMetadata, text: { type: 'string', pattern: '\\S' } } },
  ],
};
const recordSchemas = {
  locations: {
    type: 'object', required: ['cost', 'hours', 'descriptions'],
    properties: { cost: { ...number, minimum: 0 }, hours: { ...number, minimum: 0 }, distance: number, experience: number, descriptions, unlock: { type: 'object' }, entryEquipment: { type: 'object' } },
  },
  recipes: {
    type: 'object', required: ['配方', '信息', '类别'],
    properties: {
      配方: { type: 'array', minItems: 2, items: [{ type: 'integer', minimum: 1 }], additionalItems: { type: 'array', minItems: 2, maxItems: 2, items: [text, quantity], additionalItems: false } },
      信息: text, 类别: text, 等级: number, 科研条件: text, 合成增加收集度: number, 每人一次: { type: 'boolean' },
    },
  },
  items: descriptions,
  shops: text,
};
const drop = {
  type: 'object', required: ['item', 'probabilityStatus'],
  properties: { item: { ...text, minLength: 1 }, probabilityStatus: { enum: ['known', 'unknown'] }, probability: { type: 'number', minimum: 0, maximum: 1 }, minQuantity: dropQuantity, maxQuantity: dropQuantity, note: text },
  allOf: [{ if: { properties: { probabilityStatus: { const: 'known' } } }, then: { required: ['probability'] } }],
};
const ajv = new Ajv({ allErrors: true, strict: false, ownProperties: true });
const validators: Record<string, ValidateFunction> = Object.fromEntries((['locations', 'recipes', 'drops', 'items', 'shops'] as const).map((id) => [id, ajv.compile({
  type: 'object', required: ['schemaVersion', id === 'drops' ? 'pools' : 'records'],
  ...(id === 'locations' ? {
    $defs: { unlock: unlockNode },
    allOf: [{ if: { properties: { schemaVersion: { const: 2 } } }, then: { properties: { records: { additionalProperties: { ...recordSchemas.locations, properties: { ...recordSchemas.locations.properties, unlock: { $ref: '#/$defs/unlock' } }, not: { anyOf: [{ required: ['entryEquipment'] }, { required: ['entryDisabled'] }] } } } } } }],
  } : {}),
  properties: {
    schemaVersion: id === 'locations' ? { enum: [1, 2] } : { const: 1 }, testData: { type: 'boolean' },
    ...(id === 'drops' ? { pools: { type: 'array', items: { type: 'object', required: ['name', 'kind', 'drops'], properties: { name: { ...text, minLength: 1 }, kind: text, drops: { type: 'array', items: drop } } } } } : { records: { type: 'object', propertyNames: { minLength: 1 }, additionalProperties: recordSchemas[id] } }),
  },
})]));

const fishingName = { type: 'string', pattern: '\\S', maxLength: 800 };
const fishingQuantity = { anyOf: [quantity, { type: 'string', maxLength: 800 }, { type: 'null' }] };
validators.fishing = ajv.compile({
  type: 'object', required: ['schemaVersion', 'grounds', 'disassembly'], additionalProperties: false,
  properties: {
    schemaVersion: { const: 1 },
    grounds: { type: 'object', maxProperties: 5000, propertyNames: fishingName, additionalProperties: {
      type: 'array', maxItems: 5000, items: {
        type: 'object', required: ['item'], additionalProperties: false,
        properties: { item: fishingName, rewardType: { enum: ['item', 'wum'] }, smallToBigBaits: { type: 'array', minItems: 1, maxItems: 5000, items: fishingName }, ordinaryCatch: { const: true } },
        allOf: [{ if: { required: ['ordinaryCatch'] }, then: { required: ['smallToBigBaits'] } }],
      },
    } },
    disassembly: { type: 'object', maxProperties: 5000, propertyNames: fishingName, additionalProperties: {
      type: 'array', minItems: 1, maxItems: 5000, items: {
        type: 'object', required: ['probabilityStatus'], additionalProperties: false,
        properties: { item: fishingName, rewardType: { enum: ['item', 'currency', 'none'] }, probabilityStatus: { enum: ['known', 'unknown'] }, probability: { type: 'number', minimum: 0, maximum: 1 }, minQuantity: fishingQuantity, maxQuantity: fishingQuantity },
        allOf: [
          { if: { required: ['rewardType'], properties: { rewardType: { const: 'none' } } }, then: { not: { anyOf: [{ required: ['item'] }, { required: ['minQuantity'] }, { required: ['maxQuantity'] }] } }, else: { required: ['item'] } },
          { if: { properties: { probabilityStatus: { const: 'known' } } }, then: { required: ['probability'] }, else: { not: { required: ['probability'] } } },
        ],
      },
    } },
  },
});

export function validationErrors(id: PageId, document: JsonObject): string[] {
  const validate = validators[id];
  validate(document);
  const issues = (validate.errors ?? []).slice(0, 12).map((error) => `${error.instancePath || '/'} ${error.message ?? '无效数据'}`);
  if (id === 'fishing') return [...issues, ...fishingDataIssues(document)].slice(0, 12);
  if (id === 'locations' && document.schemaVersion === 2 && isObject(document.records)) {
    for (const [name, record] of Object.entries(document.records)) if (isObject(record) && isObject(record.unlock)) {
      let count = 0;
      const walk = (node: JsonObject, depth: number) => {
        if (++count > 200 || depth > 8) return false;
        for (const operator of ['and', 'or']) if (Array.isArray(node[operator])) for (const child of node[operator]) if (isObject(child) && !walk(child, depth + 1)) return false;
        return true;
      };
      if (!walk(record.unlock, 1)) issues.push(`${name}：解锁条件最多8层、200个节点`);
    }
  }
  if (id === 'drops' && Array.isArray(document.pools)) {
    const names = new Set<string>();
    for (const pool of document.pools) if (isObject(pool)) {
      const name = JSON.stringify([pool.kind, pool.name]);
      if (names.has(name)) issues.push(`掉落池名称与类型重复：${pool.name}`);
      names.add(name);
      for (const entry of Array.isArray(pool.drops) ? pool.drops : []) if (isObject(entry)) {
        if (typeof entry.minQuantity === 'number' && typeof entry.maxQuantity === 'number' && entry.minQuantity > entry.maxQuantity) issues.push(`${pool.name} / ${entry.item}：最小数量不能大于最大数量`);
      }
    }
  }
  return issues;
}

export function validateText(id: PageId, text: string): JsonObject {
  const value = parseJson(text);
  const errors = validationErrors(id, value);
  if (errors.length) throw new Error(errors.join('\n'));
  return value;
}
