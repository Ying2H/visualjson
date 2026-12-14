import type { GameItemChange } from '../shared/game-scan.js';
import { editText, valueAt } from '../shared/json.js';
import { isObject, type Json, type Path } from '../shared/model.js';
import { validateText } from '../shared/schema.js';

export type GameDraftEditKind = 'newItem' | 'newDescription' | 'changedDescription';

export interface GameDraftEdit {
  id: string;
  kind: GameDraftEditKind;
  path: Path;
  name: string;
  level?: number;
  before?: string;
  wikiText?: string;
  value: Json;
  localDifference: boolean;
  parent?: string;
}

export function planGameDraft(text: string, changes: GameItemChange[]) {
  const root = validateText('items', text);
  const edits: GameDraftEdit[] = [];
  const unavailable: string[] = [];
  for (const { name, missing, descriptions } of changes) {
    const path = ['records', name];
    const record = valueAt(root, path);
    const parent = record === undefined && missing ? JSON.stringify(path) : undefined;
    if (parent) edits.push({ id: parent, kind: 'newItem', path, name, value: {}, localDifference: false });
    else if (!isObject(record)) { unavailable.push(name); continue; }

    for (const description of descriptions) {
      const tier = [...path, String(description.level)];
      const current = valueAt(root, tier);
      if (current === description.after) continue;
      const before = typeof current === 'string' ? current : undefined;
      edits.push({
        id: JSON.stringify(tier), kind: description.before === undefined ? 'newDescription' : 'changedDescription',
        path: tier, name, level: description.level, before, wikiText: description.before,
        value: description.after, localDifference: before !== description.before, parent,
      });
    }
  }
  return { edits, unavailable };
}

export function selectGameDraftEdits(choices: Record<string, boolean>, edits: GameDraftEdit[], targets: GameDraftEdit[], selected: boolean) {
  const next = { ...choices };
  const targeted = new Set(targets.map((edit) => edit.id));
  for (const edit of targets) {
    next[edit.id] = selected;
    if (selected && edit.parent) next[edit.parent] = true;
  }
  if (!selected) for (const edit of edits) if (edit.parent && targeted.has(edit.parent)) next[edit.id] = false;
  return next;
}

export function applyGameDraft(text: string, selected: GameDraftEdit[]) {
  for (const edit of selected) text = editText(text, edit.path, edit.value);
  validateText('items', text);
  return text;
}
