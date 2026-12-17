import { useEffect, useState } from 'react';
import { GAME_API_INTERVAL, GAME_SCAN_CONCURRENCY, type GameApiSettings, type GameScanState } from '../../shared/game-scan.js';
import { isObject } from '../../shared/model.js';
import { api, RequestError } from '../api.js';
import { GameScanReview } from './GameScanReview.js';
import { Modal } from './Modal.js';

const settingKey = 'visualjson-game-api-settings';
const legacyIntervalKey = 'visualjson-game-api-interval';
const phaseLabels = { inventory: '背包扫描', descriptions: '描述扫描', images: '图片扫描' };

function settingNumber(value: unknown, bounds: { min: number; max: number; default: number }) {
  return typeof value === 'number' && Number.isInteger(value) && value >= bounds.min && value <= bounds.max ? value : bounds.default;
}

export function readGameScanSettings(): GameApiSettings {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(settingKey) ?? 'null');
    return {
      intervalMs: settingNumber(isObject(stored) ? stored.intervalMs : Number(localStorage.getItem(legacyIntervalKey)), GAME_API_INTERVAL),
      concurrency: settingNumber(isObject(stored) ? stored.concurrency : undefined, GAME_SCAN_CONCURRENCY),
    };
  } catch { return { intervalMs: GAME_API_INTERVAL.default, concurrency: GAME_SCAN_CONCURRENCY.default }; }
}

export function GameScanSettings({ settings, onSave, onClose }: { settings: GameApiSettings; onSave: (value: GameApiSettings, persisted: boolean) => void; onClose: () => void }) {
  const [interval, setInterval] = useState(String(settings.intervalMs));
  const [concurrency, setConcurrency] = useState(String(settings.concurrency));
  return <Modal title="设置" onClose={onClose}>
    <form className="dialog-form" onSubmit={(event) => {
      event.preventDefault();
      const value = { intervalMs: Number(interval), concurrency: Number(concurrency) };
      let persisted = true;
      try { localStorage.setItem(settingKey, JSON.stringify(value)); } catch { persisted = false; }
      onSave(value, persisted);
    }}>
      <label className="field"><span>API 访问间隔（毫秒）</span><input type="number" value={interval} required step={1}
        min={GAME_API_INTERVAL.min} max={GAME_API_INTERVAL.max} onChange={(event) => setInterval(event.target.value)} /></label>
      <label className="field"><span>扫描并发数</span><input type="number" value={concurrency} required step={1}
        min={GAME_SCAN_CONCURRENCY.min} max={GAME_SCAN_CONCURRENCY.max} onChange={(event) => setConcurrency(event.target.value)} /></label>
      <p className="muted">间隔可设为 {GAME_API_INTERVAL.min}–{GAME_API_INTERVAL.max} 毫秒。描述和图片可并发扫描 {GAME_SCAN_CONCURRENCY.min}–{GAME_SCAN_CONCURRENCY.max} 件物品，共用同一个请求间隔。背包逐页读取。</p>
      <footer className="dialog-actions"><button type="button" onClick={onClose}>取消</button><button className="primary">保存设置</button></footer>
    </form>
  </Modal>;
}

interface ScanProps {
  username: string | null;
  settings: GameApiSettings;
  itemText?: string;
  itemStale?: boolean;
  onApply: (expected: string, text: string, name: string) => void;
  onLogin: () => void;
  onClose: () => void;
}

export function GameScanDialog({ username, settings, itemText, itemStale, onApply, onLogin, onClose }: ScanProps) {
  const [pageStart, setPageStart] = useState('');
  const [pageEnd, setPageEnd] = useState('');
  const [descriptions, setDescriptions] = useState(false);
  const [images, setImages] = useState(false);
  const [quickScan, setQuickScan] = useState(false);
  const [omitFragments, setOmitFragments] = useState(true);
  const [scan, setScan] = useState<GameScanState>();
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (!scan || scan.status !== 'scanning') return;
    const controller = new AbortController();
    let timer: number;
    const poll = async () => {
      try {
        const next = await api.gameScan(scan.id, controller.signal);
        if (controller.signal.aborted) return;
        setScan(next); setError('');
        if (next.status !== 'scanning') return;
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof RequestError) { setScan({ id: scan.id, status: 'failed', message: error.message }); return; }
        setError('暂时无法读取本地扫描进度，正在重试。');
      }
      timer = window.setTimeout(() => { void poll(); }, 350);
    };
    timer = window.setTimeout(() => { void poll(); }, 200);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [scan?.id, scan?.status]);

  async function start() {
    setStarting(true); setError('');
    try {
      setScan(await api.startGameScan({
        pageStart: pageStart === '' ? undefined : Number(pageStart),
        pageEnd: pageEnd === '' ? undefined : Number(pageEnd),
        descriptions, images, quickScan, omitFragments, ...settings,
      }));
    }
    catch (error) { setError(error instanceof Error ? error.message : '扫描失败'); }
    finally { setStarting(false); }
  }

  function close() {
    if (starting) return;
    if (scan) void api.closeGameScan(scan.id).catch(() => undefined);
    onClose();
  }

  if (!scan || scan.status === 'failed') return <Modal title="扫描范围" onClose={close}>
    <form className="dialog-form" onSubmit={(event) => { event.preventDefault(); if (username) void start(); else onLogin(); }}>
      <label className="checkbox"><input type="checkbox" checked disabled />背包扫描</label>
      <div className="scan-page-range">
        <label className="field"><span>起始页</span><input type="number" min={1} max={Number.MAX_SAFE_INTEGER} step={1} placeholder="1"
          value={pageStart} onChange={(event) => setPageStart(event.target.value)} /></label>
        <label className="field"><span>结束页</span><input type="number" min={1} max={Number.MAX_SAFE_INTEGER} step={1} placeholder="最后一页"
          value={pageEnd} onChange={(event) => setPageEnd(event.target.value)} /></label>
      </div>
      <label className="checkbox"><input type="checkbox" checked={descriptions} onChange={(event) => setDescriptions(event.target.checked)} />描述扫描</label>
      <label className="checkbox"><input type="checkbox" checked={images} onChange={(event) => setImages(event.target.checked)} />图片扫描</label>
      <div>
        <label className="checkbox"><input type="checkbox" checked={quickScan} onChange={(event) => setQuickScan(event.target.checked)}
          aria-describedby="quick-scan-help" />快扫模式</label>
        <small id="quick-scan-help" className="muted">物品已有 500% 描述时跳过描述扫描，Wiki 有同名图片时跳过比对。</small>
      </div>
      <label className="checkbox"><input type="checkbox" checked={omitFragments} onChange={(event) => setOmitFragments(event.target.checked)} />省略碎片</label>
      <p className="muted">API 访问间隔 {settings.intervalMs} 毫秒，扫描并发数 {settings.concurrency}。</p>
      {(error || scan?.message) && <p role="alert" className="error">{error || scan?.message}</p>}
      <footer className="dialog-actions"><button type="button" disabled={starting} onClick={close}>取消</button>
        <button className="primary" disabled={starting}>{starting ? '正在开始…' : username ? '开始扫描' : '登录后扫描'}</button></footer>
    </form>
  </Modal>;

  if (scan.status === 'scanning') {
    const { phase, completed, total, step, steps } = scan.progress;
    return <Modal title="正在扫描物品" onClose={close}>
      <p role="status">{phaseLabels[phase]}{total > 0 && ` · ${completed} / ${total}`}</p>
      <progress className="scan-progress" aria-label="扫描进度" max={steps} value={total > 0 ? step + completed / total : step} />
      {error && <p role="alert" className="error">{error}</p>}
      <footer className="dialog-actions"><button onClick={close}>取消扫描</button></footer>
    </Modal>;
  }

  return <GameScanReview scanId={scan.id} result={scan.result} itemText={itemText} itemStale={itemStale} onApply={onApply} onClose={close} />;
}
