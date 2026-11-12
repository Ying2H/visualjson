import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { deleteDB } from 'idb';
import { importDraft } from '../src/shared/draft.js';
import { discardDraft, readDraft, writeDraft } from '../src/client/storage.js';
import { SITE, type Draft } from '../src/shared/model.js';
import { DemoWiki } from '../src/server/demo.js';

function sample(owner: string | null = 'User'): Draft {
  const base = new DemoWiki().pages.items;
  return { formatVersion: 1, site: SITE, owner, id: 'items', base, text: '{invalid raw input', updatedAt: '', generation: '', writer: '' };
}
beforeEach(async () => { await deleteDB('visualjson-v1'); });

describe('draft persistence', () => {
  it('recovers invalid raw JSON alongside a valid merge baseline', async () => {
    const saved = await writeDraft(sample(), undefined);
    const loaded = await readDraft('User', 'items');
    expect(loaded?.text).toBe('{invalid raw input');
    expect(loaded?.base.text).toBe(saved.base.text);
  });
  it('isolates different users and anonymous drafts', async () => {
    await writeDraft(sample('A'), undefined);
    await writeDraft(sample('B'), undefined);
    expect(await readDraft(null, 'items')).toBeUndefined();
    expect((await readDraft('A', 'items'))?.owner).toBe('A');
  });
  it('rejects another tab overwriting a newer generation', async () => {
    const first = await writeDraft(sample(), undefined);
    const second = await writeDraft(sample(), first.generation);
    expect(second.generation).not.toBe(first.generation);
    await expect(writeDraft(sample(), first.generation)).rejects.toThrow('其他标签页');
  });
  it('strips arbitrary imported credential fields and refuses other sites', () => {
    const exported = importDraft(JSON.stringify({ ...sample(), password: 'never-export', cookies: 'never-export', token: 'never-export' }));
    expect(JSON.stringify(exported)).not.toContain('never-export');
    expect(() => importDraft(JSON.stringify({ ...sample(), site: 'https://attacker.example' }))).toThrow();
  });
  it('discards only the expected page and owner generation', async () => {
    const first = await writeDraft(sample('A'), undefined);
    await writeDraft(sample('B'), undefined);
    await discardDraft('A', 'items', first.generation);
    expect(await readDraft('A', 'items')).toBeUndefined();
    expect((await readDraft('B', 'items'))?.owner).toBe('B');
  });
  it('refuses to discard a draft changed by another tab', async () => {
    const first = await writeDraft(sample(), undefined);
    const second = await writeDraft({ ...sample(), text: 'new content' }, first.generation);
    await expect(discardDraft('User', 'items', first.generation)).rejects.toThrow('其他标签页');
    expect((await readDraft('User', 'items'))?.generation).toBe(second.generation);
  });
});
