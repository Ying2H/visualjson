import { equal, parseJson, reconcileText } from '../src/shared/json.js';
import { isObject, type Json, type JsonObject, type Snapshot } from '../src/shared/model.js';
import { runLua } from './lua-runtime.js';

export interface MigrationEntry {
  name: string;
  condition?: JsonObject;
  category: '无需解锁' | '结构化' | '文字条件' | '文字分组';
  phrase: string;
  notes: string[];
  removed: string[];
}
export interface MigrationPreview { document: JsonObject; text: string; entries: MigrationEntry[] }
const own = (value: JsonObject, key: string) => Object.hasOwn(value, key) ? value[key] : undefined;
const hasText = (value: JsonObject) => typeof value.text === 'string' && value.text.trim() !== '';

function allowedKeys(value: JsonObject, keys: string[], path: string) {
  const extra = Object.keys(value).filter((key) => !keys.includes(key));
  if (extra.length) throw new Error(`${path} 含未确认的字段：${extra.join('、')}`);
}
function group(operator: 'and' | 'or', children: JsonObject[]): JsonObject | undefined {
  if (!children.length) return undefined;
  return children.length === 1 ? children[0] : { [operator]: children };
}
function requireName(value: Json | undefined, path: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${path} 缺少有效名称`);
  return value;
}
function itemCondition(item: string, value: JsonObject, path: string): JsonObject {
  allowedKeys(value, ['count', 'collection'], path);
  if (Object.hasOwn(value, 'count') && Object.hasOwn(value, 'collection')) throw new Error(`${path} 同时包含数量与收集度，需人工确认`);
  if (Object.hasOwn(value, 'collection')) return { type: 'collection', item, percent: value.collection };
  return { type: 'have', item, ...(Object.hasOwn(value, 'count') && value.count !== 1 ? { count: value.count } : {}) };
}

// Deployment-only preview tool. Not imported by the application or the Lua parser.
// Refuse ambiguous source shapes rather than supporting them as a compatibility layer.
function structuralCondition(value: JsonObject, path: string): JsonObject | undefined {
  allowedKeys(value, ['item', 'count', 'collection', 'items', 'equipment', 'any_of', 'hidden', 'tag', 'text'], path);
  const direct: JsonObject[] = [];
  if (Object.hasOwn(value, 'item')) {
    const name = requireName(value.item, `${path}.item`);
    const requirements: JsonObject = {};
    for (const key of ['count', 'collection']) if (Object.hasOwn(value, key)) requirements[key] = value[key];
    direct.push(itemCondition(name, requirements, path));
  } else if (Object.hasOwn(value, 'count') || Object.hasOwn(value, 'collection')) throw new Error(`${path} 数量或收集度缺少物品`);
  if (Object.hasOwn(value, 'items')) {
    if (!isObject(value.items)) throw new Error(`${path}.items 必须是物品映射`);
    for (const [name, requirements] of Object.entries(value.items)) {
      requireName(name, `${path}.items`);
      if (!isObject(requirements)) throw new Error(`${path}.items.${name} 必须是对象`);
      direct.push(itemCondition(name, requirements, `${path}.items.${name}`));
    }
  }
  if (Object.hasOwn(value, 'equipment')) {
    if (!Array.isArray(value.equipment) || !value.equipment.length) throw new Error(`${path}.equipment 必须是非空列表`);
    direct.push(...value.equipment.map((name) => ({ type: 'equipment', item: requireName(name, `${path}.equipment`) })));
  }
  if (Object.hasOwn(value, 'any_of')) {
    if (direct.length) throw new Error(`${path} 根条件与 any_of 并存，需人工确认原本被忽略的条件`);
    if (!Array.isArray(value.any_of) || !value.any_of.length) throw new Error(`${path}.any_of 必须是非空列表`);
    return group('or', value.any_of.map((option, index) => {
      if (!isObject(option) || hasText(option)) throw new Error(`${path}.any_of[${index}] 不是已确认的结构条件`);
      const condition = structuralCondition(option, `${path}.any_of[${index}]`);
      if (!condition) throw new Error(`${path}.any_of[${index}] 条件为空`);
      return condition;
    }));
  }
  return group('and', direct);
}

const textPlans: Record<string, { source: string; condition: JsonObject; notes: string[] }> = {
  土星: {
    source: '"持有小型土星和R.E.V.O."',
    condition: { and: [{ type: 'have', item: 'R.E.V.O.' }, { type: 'have', item: '小型土星' }] },
    notes: ['将已确认的持有说明转为两项结构化条件，移除外层冗余引号。'],
  },
  北月: {
    source: '使用阿波罗？号或者阿波罗？号S',
    condition: { or: [{ type: 'use', item: '阿波罗？号' }, { type: 'use', item: '阿波罗？号S' }] },
    notes: ['使用新增 use 类型把两种道具结构化为替代路线；不改成持有或装备，不推断是否消耗。'],
  },
  太阳: {
    source: '合成光环且时间位于20:00至次日6:00',
    condition: { type: 'have', item: '光环', addition: '时间位于20:00至次日6:00' },
    notes: ['业务修正：按用户确认将“合成光环”改为“持有光环”；时间按原文保留，未补充时区或边界规则。'],
  },
  '？': {
    source: '被在？内旅行的人@\n或获取？后根据持有问号数量概率进入',
    condition: { or: [{ text: '被在？内旅行的人@' }, { text: '获取？后根据持有问号数量概率进入' }] },
    notes: ['拆分两条进入路线，保留@、问号和概率说明，不推断具体物品数量或概率值。'],
  },
};

export function simulateMigration(source: Snapshot): MigrationPreview {
  if (source.id !== 'locations' || source.title !== '模板:地点信息/json') throw new Error('只能模拟指定地点数据页');
  const original = parseJson(source.text);
  if (original.schemaVersion !== 1 || !isObject(original.records)) throw new Error('该工具仅针对部署前的版本 1 快照；新格式请直接使用 Lua 解析');
  const document = structuredClone(original);
  const records = document.records as JsonObject;
  const entries: MigrationEntry[] = [];
  for (const [name, originalRecord] of Object.entries(original.records)) {
    if (!isObject(originalRecord)) throw new Error(`${name} 记录必须是对象`);
    const record = records[name] as JsonObject;
    const notes: string[] = [], removed: string[] = [];
    let condition: JsonObject | undefined;
    const sourceUnlock = own(originalRecord, 'unlock');
    if (sourceUnlock !== undefined) {
      if (!isObject(sourceUnlock)) throw new Error(`${name}.unlock 必须是对象`);
      const structured = structuralCondition(sourceUnlock, `${name}.unlock`);
      for (const key of ['hidden', 'tag']) if (Object.hasOwn(sourceUnlock, key)) removed.push(`unlock.${key}`);
      if (Object.hasOwn(sourceUnlock, 'text') && typeof sourceUnlock.text !== 'string') throw new Error(`${name}.unlock.text 必须是文本`);
      if (hasText(sourceUnlock)) {
        if (structured) throw new Error(`${name} 同时有文字覆盖和结构条件，需人工确认`);
        const plan = Object.hasOwn(textPlans, name) ? textPlans[name] : undefined;
        if (plan) {
          if (sourceUnlock.text !== plan.source) throw new Error(`${name} 文字条件已变化，请重新审阅模拟方案`);
          condition = structuredClone(plan.condition); notes.push(...plan.notes);
        } else {
          condition = { text: sourceUnlock.text! };
          notes.push('没有明确的对应基本类型，原样保留文字；不推断任务完成状态或活动规则。');
        }
      } else condition = structured;
    }
    if (Object.hasOwn(originalRecord, 'entryEquipment')) {
      const entry = originalRecord.entryEquipment;
      if (!isObject(entry)) throw new Error(`${name}.entryEquipment 必须是对象`);
      allowedKeys(entry, ['slot', 'any_of', 'failure_message', 'fallback_place'], `${name}.entryEquipment`);
      if (!Array.isArray(entry.any_of) || !entry.any_of.length) throw new Error(`${name}.entryEquipment.any_of 必须是非空列表`);
      if (sourceUnlock && isObject(sourceUnlock) && hasText(sourceUnlock)) throw new Error(`${name} 文字覆盖与进入装备并存，需人工确认`);
      const equipment = group('or', entry.any_of.map((value) => ({ type: 'equipment', item: requireName(value, `${name}.entryEquipment.any_of`) })))!;
      condition = condition ? { and: [condition, equipment] } : equipment;
      removed.push(...Object.keys(entry).map((key) => `entryEquipment.${key}`));
      notes.push('将进入时的装备要求并入 unlock；仅移除内部槽位、失败提示和回退地点等字段。');
    }
    if (Object.hasOwn(originalRecord, 'entryDisabled')) throw new Error(`${name} 包含 entryDisabled，请人工确认后再转换`);
    if (name === 'UFO') {
      const itemRoute: JsonObject = { and: [{ type: 'have', item: '塔顶钥匙' }, { type: 'collection', item: '小型UFO', percent: 200 }] };
      const expected: JsonObject = { or: [{ type: 'equipment', item: '土钥匙' }, itemRoute] };
      if (!equal(condition, expected)) throw new Error('UFO 原条件与已确认的方案不同，不能自动加入便携式土钥匙');
      condition = { or: [{ or: [{ type: 'equipment', item: '土钥匙' }, { type: 'equipment', item: '便携式土钥匙' }] }, itemRoute] };
      notes.push('业务新增：按用户确认增加“便携式土钥匙”装备替代条件，不属于单纯格式转换。');
    }
    if (name === '月宫') notes.push('收集度数值按源数据保留300%，不使用此前笔误的200%。');
    delete record.entryEquipment;
    if (condition) record.unlock = condition;
    else delete record.unlock;
    const rendered = runLua('describe', record, 2);
    if (rendered.status === 'error') throw new Error(`${name} 新条件未通过 Lua 校验：${rendered.path} ${rendered.message}`);
    let structuredLeaves = 0, textLeaves = 0;
    const inspect = (node: JsonObject) => {
      if (node.type) structuredLeaves++;
      if (hasText(node)) textLeaves++;
      if (typeof node.addition === 'string' && node.addition.trim()) textLeaves++;
      for (const key of ['and', 'or']) if (Array.isArray(node[key])) for (const child of node[key]) if (isObject(child)) inspect(child);
    };
    if (condition) inspect(condition);
    const category = !condition ? '无需解锁' : !textLeaves ? '结构化' : structuredLeaves || condition.and || condition.or || condition.addition ? '文字分组' : '文字条件';
    entries.push({ name, condition, category, phrase: rendered.text!, notes, removed });
  }
  document.schemaVersion = 2;
  return { document, text: reconcileText(source.text, document), entries };
}

export function migrationReport(source: Snapshot, preview: MigrationPreview): string {
  const counts = Object.fromEntries(['无需解锁', '结构化', '文字条件', '文字分组'].map((category) => [category, preview.entries.filter((entry) => entry.category === category).length]));
  const escapeCell = (text: string) => text.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
  return [
    '# 地点解锁转换模拟', '',
    `来源：[${source.title} 修订 ${source.revid}](https://wum.hetonger.cn/index.php?title=${encodeURIComponent(source.title)}&oldid=${source.revid})；读取时间 ${source.fetchedAt}。`, '',
    '**本报告基于迁移前快照。已完成的线上发布见 [发布记录](WIKI_DEPLOYMENT.md)；Lua 解析器只接受新格式，不包含旧格式兼容。**', '',
    '候选文件：`lua/simulation/locations-v2.json`。保留全部地点与非解锁字段，只修改版本号、解锁条件及移除独立进入装备字段；未改变原始快照。', '',
    `共 ${preview.entries.length} 个地点：${Object.entries(counts).map(([key, count]) => `${key} ${count}`).join('；')}。`, '',
    '| 地点 | 分类 | Lua 解析结果 |', '| --- | --- | --- |',
    ...preview.entries.map((entry) => `| ${escapeCell(entry.name)} | ${entry.category} | ${escapeCell(entry.phrase)} |`), '',
    '## 转换说明', '',
    ...preview.entries.filter((entry) => entry.notes.length || entry.removed.length).flatMap((entry) => [
      `### ${entry.name}`, '', ...entry.notes.map((note) => `- ${note}`),
      ...(entry.removed.length ? [`- 移除的旧字段：${entry.removed.map((field) => `\`${field}\``).join('、')}。`] : []), '',
    ]),
    '## 后续确认', '',
    '- 北月使用道具已结构化为 use；不推断使用是否消耗物品。问号概率进入仍按原文保留。',
    '- 收集度和物品数量沿用本次快照；UFO 新增便携式土钥匙、太阳改为持有光环是用户明确确认的规则调整。',
    '- 部署前重新核验源修订；若线上条件变化，应重新审阅，不直接使用此候选文件。',
    '- 网页已接入地点 v2 基础校验；后续本地阶段已完成模块化条件编辑与实际 Lua 预览，见[编辑器说明](UNLOCK_EDITOR.md)。', '',
  ].join('\n');
}
