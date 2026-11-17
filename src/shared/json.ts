import { applyEdits, modify, parseTree, printParseErrorCode, type Node, type ParseError } from 'jsonc-parser';
import equal from 'fast-deep-equal';
import { isObject, MAX_TEXT_BYTES, type Json, type JsonObject, type Path } from './model.js';

export { equal };

export function parseJson(text: string): JsonObject {
  if (new TextEncoder().encode(text).length > MAX_TEXT_BYTES) throw new Error('JSON 超过 2 MiB');
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { disallowComments: true, allowTrailingComma: false, allowEmptyContent: false });
  if (errors.length || !tree) {
    const error = errors[0];
    const line = error ? text.slice(0, error.offset).split('\n').length : 1;
    throw new Error(`JSON 语法错误，第 ${line} 行${error ? ` (${printParseErrorCode(error.error)})` : ''}`);
  }
  let count = 0;
  function inspect(node: Node, depth: number) {
    if (++count > 300_000 || depth > 100) throw new Error('JSON 嵌套或节点数量过多');
    if (node.type === 'object') {
      const keys = new Set<string>();
      for (const property of node.children ?? []) {
        const key = property.children?.[0]?.value as string;
        if (keys.has(key)) throw new Error(`重复的 JSON 字段：${key}`);
        keys.add(key);
      }
    }
    if (node.type === 'number' && !Number.isFinite(node.value)) throw new Error('数值超出可表示范围');
    for (const child of node.children ?? []) inspect(child, depth + 1);
  }
  inspect(tree, 0);
  // Native JSON.parse preserves __proto__ as data, rather than assigning its setter.
  const value: unknown = JSON.parse(text);
  if (!isObject(value)) throw new Error('页面 JSON 顶层必须是对象');
  return value;
}

function formatting(text: string) {
  const indentation = text.match(/\n([\t ]+)\S/)?.[1];
  return { insertSpaces: !indentation?.includes('\t'), tabSize: indentation?.length || 2, eol: text.includes('\r\n') ? '\r\n' : '\n' };
}

export function editText(text: string, path: Path, value: Json | undefined): string {
  return applyEdits(text, modify(text, path, value, { formattingOptions: formatting(text) }));
}

export function reconcileText(source: string, target: JsonObject): string {
  const original = parseJson(source);
  let text = source;
  function walk(before: Json | undefined, after: Json | undefined, path: Path) {
    if (equal(before, after)) return;
    if (isObject(before) && isObject(after)) {
      for (const key of Object.keys(before)) if (!Object.hasOwn(after, key)) text = editText(text, [...path, key], undefined);
      for (const key of Object.keys(after)) walk(Object.hasOwn(before, key) ? before[key] : undefined, after[key], [...path, key]);
    } else text = editText(text, path, after);
  }
  walk(original, target, []);
  return text;
}

export function valueAt(root: Json, path: Path): Json | undefined {
  let value: Json | undefined = root;
  for (const key of path) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined;
    value = (value as JsonObject)[key];
  }
  return value;
}

export function renameRecord(text: string, oldName: string, newName: string, collection: 'records' | 'grounds' | 'disassembly' = 'records'): string {
  if (!newName.trim()) throw new Error('名称不能为空');
  const records = parseJson(text)[collection];
  if (!isObject(records) || !Object.hasOwn(records, oldName)) throw new Error('条目不存在');
  if (oldName === newName) return text;
  if (Object.hasOwn(records, newName)) throw new Error('名称已存在');
  const index = Object.keys(records).indexOf(oldName);
  const value = records[oldName];
  const removed = editText(text, [collection, oldName], undefined);
  return applyEdits(removed, modify(removed, [collection, newName], value, { formattingOptions: formatting(text), getInsertionIndex: () => index }));
}
