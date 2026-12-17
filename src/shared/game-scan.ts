export const GAME_API_INTERVAL = { default: 500, min: 100, max: 10_000 } as const;
export const GAME_SCAN_CONCURRENCY = { default: 2, min: 1, max: 6 } as const;

export interface GameApiSettings {
  intervalMs: number;
  concurrency: number;
}

export interface GameScanOptions extends GameApiSettings {
  pageStart?: number;
  pageEnd?: number;
  descriptions: boolean;
  images: boolean;
  quickScan?: boolean;
  omitFragments: boolean;
}

export interface GameDescriptionChange {
  level: number;
  before?: string;
  after: string;
}

export interface GameItemChange {
  name: string;
  missing: boolean;
  descriptions: GameDescriptionChange[];
}

export interface GameImageReview {
  id: number;
  name: string;
  filename?: string;
  status: 'new' | 'different' | 'same' | 'skipped' | 'locked' | 'unavailable';
  wikiFiles: { filename: string; preview?: string }[];
  message?: string;
}

export interface GameScanResult {
  wikiRevision?: number;
  firstPage?: number;
  pagesScanned: number;
  totalPages: number;
  scanned: number;
  omittedFragments: number;
  changes: GameItemChange[];
  images: GameImageReview[];
  descriptionFailures: string[];
}

export interface GameScanProgress {
  phase: 'inventory' | 'descriptions' | 'images';
  completed: number;
  total: number;
  step: number;
  steps: number;
}

export type GameScanState =
  | { id: string; status: 'scanning'; progress: GameScanProgress }
  | { id: string; status: 'ready'; result: GameScanResult }
  | { id: string; status: 'failed'; message: string };

export interface GameImageUploadProgress {
  completed: number;
  total: number;
  filename?: string;
}

export interface GameImageUploadResult {
  id: number;
  status: 'uploaded' | 'failed';
  message?: string;
}
