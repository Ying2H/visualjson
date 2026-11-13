import assert from 'node:assert/strict';
import { isObject, type JsonObject } from '../src/shared/model.js';
import { equal } from '../src/shared/json.js';
import { jsonExamples } from './item-documentation-content.js';
import { auditLua } from './wiki-lua-audit.js';
import type { DeployPage } from './wiki-deploy-client.js';

export function verifyDocumentationExamples(text: string, pages: Map<string, DeployPage>) {
  const sources = Object.fromEntries([...pages.values()].filter((page) => page.model === 'Scribunto').map((page) => [page.title, page.text]));
  const defaults = {
    '模板:物品信息/json': { schemaVersion: 1, records: {} },
    '模板:物品配方/json': { schemaVersion: 1, records: {} },
    '模板:物品掉落/json': { schemaVersion: 1, pools: [] },
    '模板:能否SB洪/json': { schemaVersion: 1, records: {} },
  };
  const call = (module: string, method: string, args: unknown[], data = {}) => {
    const result = auditLua(sources, { ...defaults, ...data }, module, method, args);
    assert.notEqual(result.status, 'error', `${module}.${method}: ${result.code ?? 'error'}`);
    return result;
  };
  const checkDrops = (pools: unknown[]) => {
    const data = { '模板:物品掉落/json': { schemaVersion: 1, pools } };
    call('模块:物品数据', 'getSources', ['DocAudit'], data);
    for (const pool of pools) {
      assert(isObject(pool as JsonObject));
      assert.equal(call('模块:物品数据', 'getOutputs', [(pool as JsonObject).name], data).status, 'known');
    }
  };
  const examples = jsonExamples(text);
  assert(examples.length > 0, 'No JSON examples found');
  let unlocks = 0;
  for (const raw of examples) {
    if (Array.isArray(raw)) { checkDrops([{ name: 'DocAudit', kind: 'travel', drops: raw }]); continue; }
    assert(raw && typeof raw === 'object' && !Array.isArray(raw), 'Expected JSON object example');
    const example = raw as JsonObject;
    if (example.schemaVersion === 2) {
      assert(isObject(example.records));
      for (const name of Object.keys(example.records)) assert.equal(call('模块:地点数据', 'get', [name], { '模板:地点信息/json': example }).status, 'known');
      continue;
    }
    if (example.schemaVersion === 1) {
      if (Array.isArray(example.pools)) { checkDrops(example.pools); continue; }
      assert(isObject(example.records));
      for (const [name, record] of Object.entries(example.records)) {
        if (typeof record === 'string') call('模块:物品数据', 'getShop', [name], { '模板:能否SB洪/json': example });
        else if (isObject(record) && Array.isArray(record['配方'])) call('模块:物品数据', 'getRecipes', [name], { '模板:物品配方/json': example });
        else call('模块:物品数据', 'getCollection', [name], { '模板:物品信息/json': example });
      }
      continue;
    }
    if (example.probabilityStatus) checkDrops([{ name: 'DocAudit', kind: 'travel', drops: [example] }]);
    else if (Array.isArray(example['配方'])) call('模块:物品数据', 'getRecipes', ['DocAudit'], { '模板:物品配方/json': { records: { DocAudit: example } } });
    else { assert.equal(call('模块:地点解锁', 'render', [example]).status, 'known'); unlocks++; }
  }
  // The named examples must match today's source data, including the newly added clock route.
  const locations = JSON.parse(pages.get('模板:地点信息/json')!.text);
  for (const name of ['月宫', 'UFO', '北月', '太阳']) assert(examples.some((example) => equal(example, locations.records[name].unlock)), `${name} example differs from the reviewed live record`);
  return { examples: examples.length, unlocks };
}

export function verifyDocumentationHtml(html: string) {
  assert(!/class=["'][^"']*\berror\b/.test(html), 'MediaWiki rendering contains an error');
  for (const phrase of ['基本解锁条件', '全部满足与任一满足', '文字替代与补充条件', '回溯之钟', '前往说明的优先级与错误检查']) assert(html.includes(phrase), `Missing rendered section: ${phrase}`);
  assert(!html.includes('wum-place-route'), 'Documentation code examples unexpectedly invoked place templates');
}
