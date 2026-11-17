import { isObject, type JsonObject, type Json, type Path } from './model.js';

export type FishingSection = 'grounds' | 'disassembly';
export type CatchRoute = 'ordinary' | 'branch' | 'both';

export function fishingEntries(document: JsonObject, section: FishingSection) {
  const records = document[section];
  return isObject(records) ? Object.entries(records).map(([name, value]) => ({ key: JSON.stringify([section, name]), name, value, path: [section, name] as Path })) : [];
}
export function catchRoute(row: JsonObject): CatchRoute {
  return row.smallToBigBaits === undefined ? 'ordinary' : row.ordinaryCatch === true ? 'both' : 'branch';
}
export function changeCatchRoute(row: JsonObject, route: CatchRoute): JsonObject {
  const next = { ...row };
  if (route === 'ordinary') { delete next.smallToBigBaits; delete next.ordinaryCatch; }
  else {
    next.smallToBigBaits = Array.isArray(row.smallToBigBaits) ? [...row.smallToBigBaits] : [''];
    if (route === 'both') next.ordinaryCatch = true; else delete next.ordinaryCatch;
  }
  return next;
}
export function changeProductKind(row: JsonObject, kind: 'item' | 'currency' | 'none'): JsonObject {
  const next = { ...row };
  if (kind === 'item') delete next.rewardType; else next.rewardType = kind;
  if (kind === 'none') { delete next.item; delete next.minQuantity; delete next.maxQuantity; }
  else if (next.item === undefined) next.item = '';
  return next;
}
export function changeProbabilityStatus(row: JsonObject, status: 'known' | 'unknown'): JsonObject {
  const next: JsonObject = { ...row, probabilityStatus: status };
  if (status === 'unknown') delete next.probability;
  return next;
}
export function parseFishingQuantity(input: string): Json | undefined {
  return input === '' ? undefined : /^[0-9]+$/.test(input) ? Number(input) : input;
}

// Structural data checks only; Wiki wording/rendering remains in the independent Lua repository.
export function fishingDataIssues(document: JsonObject): string[] {
  const issues: string[] = [];
  let count = 0;
  const encoder = new TextEncoder();
  const checkName = (value: Json, path: string) => { if (typeof value === 'string' && encoder.encode(value).length > 800) issues.push(`${path}：名称最多800字节`); };
  for (const section of ['grounds', 'disassembly'] as const) {
    const records = document[section];
    if (!isObject(records)) continue;
    for (const [name, rows] of Object.entries(records)) {
      checkName(name, name);
      if (!Array.isArray(rows)) continue;
      const kinds = new Map<string, Json>();
      let total = 0, allKnown = true;
      for (const row of rows) {
        if (++count > 5000) return [...issues, '钓鱼记录与对应饵合计最多5000项'];
        if (!isObject(row)) continue;
        checkName(row.item, name);
        if (section === 'grounds') {
          if (typeof row.item === 'string') {
            const kind = row.rewardType ?? 'item';
            if (kinds.has(row.item) && kinds.get(row.item) !== kind) issues.push(`${name} / ${row.item}：同名钓获的物品／WUM类别冲突`);
            kinds.set(row.item, kind);
          }
          if (Array.isArray(row.smallToBigBaits)) for (const bait of row.smallToBigBaits) {
            if (++count > 5000) return [...issues, '钓鱼记录与对应饵合计最多5000项'];
            checkName(bait, name);
          }
        } else {
          if (row.probabilityStatus !== 'known') allKnown = false;
          else if (typeof row.probability === 'number') total += row.probability;
          else allKnown = false;
          if (typeof row.minQuantity === 'number' && typeof row.maxQuantity === 'number' && row.minQuantity > row.maxQuantity) issues.push(`${name} / ${row.item}：最小数量不能大于最大数量`);
          for (const key of ['minQuantity', 'maxQuantity']) if (typeof row[key] === 'string' && encoder.encode(row[key]).length > 800) issues.push(`${name}：数量文本最多800字节`);
        }
      }
      if (section === 'disassembly' && (total > 1 + 0.000001 || (allKnown && Math.abs(total - 1) > 0.000001))) issues.push(`${name}：分解已知概率总和${Number((total * 100).toPrecision(12))}%；完整已知池应为100%，分母包含货币和无产物`);
    }
  }
  return issues;
}
