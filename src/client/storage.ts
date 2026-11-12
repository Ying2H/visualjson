import { openDB, type DBSchema } from 'idb';
import { importDraft } from '../shared/draft.js';
import { type Draft, type PageId, SITE } from '../shared/model.js';

interface DraftDB extends DBSchema { drafts: { key: string; value: Draft } }
const database = () => openDB<DraftDB>('visualjson-v1', 1, { upgrade(db) { db.createObjectStore('drafts'); } });
const key = (owner: string | null, id: PageId) => JSON.stringify([SITE, owner, id]);
export const TAB_ID = crypto.randomUUID();
export class DraftChanged extends Error { constructor() { super('其他标签页已更新此草稿'); } }

export async function readDraft(owner: string | null, id: PageId) {
  const db = await database();
  try {
    const draft = await db.get('drafts', key(owner, id));
    if (!draft) return undefined;
    importDraft(JSON.stringify(draft));
    return draft;
  } finally { db.close(); }
}

export async function writeDraft(draft: Draft, expectedGeneration: string | undefined): Promise<Draft> {
  const db = await database();
  try {
    const transaction = db.transaction('drafts', 'readwrite');
    const storageKey = key(draft.owner, draft.id);
    const existing = await transaction.store.get(storageKey);
    if (existing?.generation !== expectedGeneration) { transaction.abort(); await transaction.done.catch(() => undefined); throw new DraftChanged(); }
    const saved = { ...draft, generation: crypto.randomUUID(), writer: TAB_ID, updatedAt: new Date().toISOString() };
    await transaction.store.put(saved, storageKey);
    await transaction.done;
    return saved;
  } finally { db.close(); }
}

export async function discardDraft(owner: string | null, id: PageId, expectedGeneration: string | undefined): Promise<void> {
  const db = await database();
  try {
    const transaction = db.transaction('drafts', 'readwrite');
    const storageKey = key(owner, id);
    const existing = await transaction.store.get(storageKey);
    if (existing?.generation !== expectedGeneration) { transaction.abort(); await transaction.done.catch(() => undefined); throw new DraftChanged(); }
    await transaction.store.delete(storageKey);
    await transaction.done;
  } finally { db.close(); }
}

export function downloadDraft(draft: Draft) {
  const safe = importDraft(JSON.stringify(draft));
  const blob = new Blob([JSON.stringify(safe, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${draft.id}-${new Date().toISOString().slice(0, 10)}.visualjson-draft.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
