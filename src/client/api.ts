import type { Identity, Json, LoginResult, PageId, PublishRequest, Snapshot } from '../shared/model.js';
import type { UnlockPreview } from '../shared/unlock.js';
import type { GameImageUploadProgress, GameImageUploadResult, GameScanOptions, GameScanState } from '../shared/game-scan.js';

let token = '';
export class RequestError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
async function request<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/${url}`, { credentials: 'same-origin', signal, headers: body === undefined ? {} : { 'Content-Type': 'application/json', 'X-VisualJSON-Token': token }, ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }) });
  const result = await response.json();
  if (!response.ok) throw new RequestError(result.code ?? 'request', result.message ?? '请求失败');
  return result as T;
}
export const api = {
  async session() { const value = await request<Identity & { csrfToken: string; demo: boolean; instanceId: string }>('session'); token = value.csrfToken; return value; },
  page: (id: PageId) => request<Snapshot>(`pages/${id}`),
  revision: (id: PageId, revid: number) => request<Snapshot>(`pages/${id}/revisions/${revid}`),
  login: (fields: Record<string, string | boolean>, remember: boolean, continuing = false) => request<LoginResult>('login', { fields, remember, continuing }),
  logout: () => request<{ ok: boolean; notice?: string }>('logout', {}),
  publish: (body: PublishRequest) => request<Snapshot>('publish', body),
  unlockPreview: (condition: Json | undefined, signal?: AbortSignal) => request<UnlockPreview>('unlock-preview', { condition }, signal),
  startGameScan: (options: GameScanOptions) => request<GameScanState>('game-scans', options),
  gameScan: (id: string, signal?: AbortSignal) => request<GameScanState>(`game-scans/${id}`, undefined, signal),
  closeGameScan: (id: string) => request<{ ok: boolean }>(`game-scans/${id}/close`, {}),
  gameImageUploadProgress: (id: string, signal?: AbortSignal) => request<{ progress: GameImageUploadProgress | null }>(`game-scans/${id}/upload-progress`, undefined, signal),
  uploadGameImages: (id: string, ids: number[]) => request<GameImageUploadResult[]>(`game-scans/${id}/upload`, { ids }),
};
