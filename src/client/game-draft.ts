import type { GameItemChange } from '../shared/game-scan.js';
import { editText, valueAt } from '../shared/json.js';
import { isObject, type Json, type Path } from '../shared/model.js';
import { validateText } from '../shared/schema.js';

export interface GameDraftEdit {
  id: string;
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
    if (parent) edits.push({ id: parent, path, name, value: {}, localDifference: false });
    else if (!isObject(record)) { unavailable.push(name); continue; }

    for (const description of descriptions) {
      const tier = [...path, String(description.level)];
      const current = valueAt(root, tier);
      if (current === description.after) continue;
      const before = typeof current === 'string' ? current : undefined;
      edits.push({
        id: JSON.stringify(tier), path: tier, name, level: description.level, before, wikiText: description.before,
        value: description.after, localDifference: before !== description.before, parent,
      });
    }
  }
  return { edits, unavailable };
}

export function applyGameDraft(text: string, selected: GameDraftEdit[]) {
  for (const edit of selected) text = editText(text, edit.path, edit.value);
  validateText('items', text);
  return text;
}
