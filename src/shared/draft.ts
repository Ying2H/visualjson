import { isObject, pageDefinition, SITE, type Draft } from './model.js';
import { parseJson } from './json.js';
import { validateText } from './schema.js';

export function importDraft(text: string): Draft {
  if (new TextEncoder().encode(text).length > 16 * 1024 * 1024) throw new Error('草稿超过 16 MiB');
  const value: unknown = JSON.parse(text);
  if (!isObject(value) || value.formatVersion !== 1 || value.site !== SITE || typeof value.id !== 'string' || typeof value.text !== 'string' || (value.owner !== null && typeof value.owner !== 'string') || !isObject(value.base)) throw new Error('草稿格式或站点不匹配');
  const page = pageDefinition(value.id);
  const base = value.base;
  if (base.id !== page.id || base.title !== page.title || !Number.isInteger(base.revid) || Number(base.revid) <= 0 || !Number.isInteger(base.pageid) || Number(base.pageid) <= 0 || typeof base.text !== 'string' || typeof base.timestamp !== 'string' || !Number.isFinite(Date.parse(base.timestamp)) || typeof base.fetchedAt !== 'string' || !Number.isFinite(Date.parse(base.fetchedAt))) throw new Error('草稿基准修订不完整');
  validateText(page.id, base.text);
  // Local syntax errors are intentionally recoverable; only constrain their size.
  if (new TextEncoder().encode(value.text).length > 2 * 1024 * 1024) throw new Error('草稿中的页面内容过大');
  parseJson(base.text);
  let lastValidText = base.text;
  if (typeof value.lastValidText === 'string') { parseJson(value.lastValidText); lastValidText = value.lastValidText; }
  else { try { parseJson(value.text); lastValidText = value.text; } catch { /* Older drafts may contain only raw text and baseline. */ } }
  // Construct the public format explicitly: never re-export arbitrary imported fields.
  return {
    formatVersion: 1, site: SITE, owner: value.owner as string | null, id: page.id,
    base: { id: page.id, title: page.title, pageid: Number(base.pageid), revid: Number(base.revid), timestamp: base.timestamp, fetchedAt: base.fetchedAt, text: base.text, canEdit: false },
    text: value.text, lastValidText, updatedAt: new Date().toISOString(), generation: '', writer: '',
  };
}
