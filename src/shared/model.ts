export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
export type Path = (string | number)[];

export const SITE = 'https://wum.hetonger.cn';
export const MAX_TEXT_BYTES = 2 * 1024 * 1024;
export const PAGES = [
  { id: 'locations', label: '地点', title: '模板:地点信息/json' },
  { id: 'recipes', label: '配方', title: '模板:物品配方/json' },
  { id: 'drops', label: '掉落', title: '模板:物品掉落/json' },
  { id: 'items', label: '物品信息', title: '模板:物品信息/json' },
  { id: 'shops', label: 'SB洪', title: '模板:能否SB洪/json' },
  { id: 'fishing', label: '钓鱼', title: '模板:钓鱼掉落/json' },
] as const;
export type PageId = (typeof PAGES)[number]['id'];

export function pageDefinition(id: string) {
  const page = PAGES.find((p) => p.id === id);
  if (!page) throw new Error('不支持的页面');
  return page;
}

export function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export interface Snapshot {
  id: PageId;
  title: string;
  pageid: number;
  revid: number;
  timestamp: string;
  fetchedAt: string;
  text: string;
  canEdit: boolean;
}

export interface Draft {
  formatVersion: 1;
  site: typeof SITE;
  owner: string | null;
  id: PageId;
  base: Snapshot;
  text: string;
  lastValidText?: string;
  updatedAt: string;
  generation: string;
  writer: string;
}

export interface Identity {
  username: string | null;
  canEdit: boolean;
  remembered: boolean;
  notice?: string;
}

export interface LoginField {
  name: string;
  type: string;
  label: string;
  optional: boolean;
}

export interface LoginResult {
  status: 'PASS' | 'FAIL' | 'UI' | 'REDIRECT' | 'RESTART';
  message?: string;
  fields?: LoginField[];
  username?: string;
}

export interface PublishRequest {
  id: PageId;
  owner: string;
  expectedRevid: number;
  expectedPageid: number;
  starttimestamp: string;
  text: string;
  summary: string;
}
