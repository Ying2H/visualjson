import { useEffect, useMemo, useState } from 'react';
import { GAME_API_INTERVAL, type GameImageReview, type GameImageUploadResult, type GameScanState } from '../../shared/game-scan.js';
import { api, RequestError } from '../api.js';
import { applyGameDraft, planGameDraft, type GameDraftEdit } from '../game-draft.js';
import { Modal } from './Modal.js';

const settingKey = 'visualjson-game-api-interval';
const errorText = (error: unknown) => error instanceof Error ? error.message : '操作失败';
const phaseLabels = { inventory: '背包扫描', descriptions: '描述扫描', images: '图片扫描' };
const imageLabels = { new: '新增图片', different: '图片有差异', same: '图片一致', locked: '图片未解锁', unavailable: '图片待核对' };

export function readGameInterval() {
  try {
    const value = Number(localStorage.getItem(settingKey));
    if (Number.isInteger(value) && value >= GAME_API_INTERVAL.min && value <= GAME_API_INTERVAL.max) return value;
  } catch { /* The default also works when local storage is unavailable. */ }
  return GAME_API_INTERVAL.default;
}

export function GameScanSettings({ interval, onSave, onClose }: { interval: number; onSave: (value: number, persisted: boolean) => void; onClose: () => void }) {
  const [input, setInput] = useState(String(interval));
  return <Modal title="设置" onClose={onClose}>
    <form className="dialog-form" onSubmit={(event) => {
      event.preventDefault();
      const value = Number(input);
      let persisted = true;
      try { localStorage.setItem(settingKey, String(value)); } catch { persisted = false; }
      onSave(value, persisted);
    }}>
      <label className="field"><span>API 访问间隔（毫秒）</span><input type="number" value={input} required step={1}
        min={GAME_API_INTERVAL.min} max={GAME_API_INTERVAL.max} onChange={(event) => setInput(event.target.value)} /></label>
      <p className="muted">扫描和图片上传时，对游戏与 Wiki 的相邻 API 请求至少间隔此时间。默认 {GAME_API_INTERVAL.default} 毫秒。</p>
      <footer className="dialog-actions"><button type="button" onClick={onClose}>取消</button><button className="primary">保存设置</button></footer>
    </form>
  </Modal>;
}

function DescriptionPreview({ edit }: { edit: GameDraftEdit }) {
  return <details className="scan-preview"><summary>修改预览</summary>
    {edit.level === undefined ? <p>在物品信息表新增「{edit.name}」。</p> : <dl className="scan-preview-grid">
      {edit.localDifference && <div><dt>Wiki</dt><dd>{edit.wikiText ?? '无此档位'}</dd></div>}
      <div><dt>当前草稿</dt><dd>{edit.before ?? '无此档位'}</dd></div>
      <div><dt>游戏描述</dt><dd>{String(edit.value)}</dd></div>
    </dl>}
  </details>;
}

function ImagePreview({ image, scanId }: { image: GameImageReview; scanId: string }) {
  const [open, setOpen] = useState(false);
  return <details className="scan-preview" onToggle={(event) => setOpen(event.currentTarget.open)}><summary>图片预览</summary>
    {open && <div className="scan-image-preview">
      <figure><img src={`/api/game-scans/${scanId}/images/${image.id}`} alt={`${image.name}的游戏图片`} /><figcaption>游戏 · {image.filename}</figcaption></figure>
      {image.wikiFiles.map((file) => <figure key={file.filename}>
        {file.preview && <img src={file.preview} alt={`${image.name}的 Wiki 图片`} />}
        <figcaption>Wiki · {file.filename}</figcaption>
      </figure>)}
    </div>}
  </details>;
}

interface ScanProps {
  username: string | null;
  interval: number;
  itemText?: string;
  itemStale?: boolean;
  onApply: (expected: string, text: string, name: string) => void;
  onLogin: () => void;
  onClose: () => void;
}

export function GameScanDialog({ username, interval, itemText, itemStale, onApply, onLogin, onClose }: ScanProps) {
  const [descriptions, setDescriptions] = useState(false);
  const [images, setImages] = useState(false);
  const [omitFragments, setOmitFragments] = useState(true);
  const [scan, setScan] = useState<GameScanState>();
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [applied, setApplied] = useState(false);
  const [editChoices, setEditChoices] = useState<Record<string, boolean>>({});
  const [imageChoices, setImageChoices] = useState<number[]>([]);
  const [imageOutcomes, setImageOutcomes] = useState<Record<number, GameImageUploadResult>>({});

  const result = scan?.status === 'ready' ? scan.result : undefined;
  const plan = useMemo<{ edits: GameDraftEdit[]; unavailable: string[]; problem?: string }>(() => {
    if (!result?.changes.length) return { edits: [], unavailable: [] };
    if (!itemText || itemStale) return { edits: [], unavailable: [], problem: '请恢复或重新读取本地物品信息草稿。' };
    try { return planGameDraft(itemText, result.changes); }
    catch { return { edits: [], unavailable: [], problem: '请先修正本地物品信息 JSON，再应用扫描变更。' }; }
  }, [result, itemText, itemStale]);
  const parents = new Set(plan.edits.filter((edit) => edit.level === undefined && editChoices[edit.id] !== false).map((edit) => edit.id));
  const checked = (edit: GameDraftEdit) => (!edit.parent || parents.has(edit.parent)) && (editChoices[edit.id] ?? !edit.localDifference);
  const selected = plan.edits.filter(checked);
  const uploadable = result?.images.filter((image) => image.status === 'new' || image.status === 'different') ?? [];
  const checkedImages = uploadable.filter((image) => imageChoices.includes(image.id) && imageOutcomes[image.id]?.status !== 'uploaded');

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
    try { setScan(await api.startGameScan({ descriptions, images, omitFragments, intervalMs: interval })); }
    catch (error) { setError(errorText(error)); }
    finally { setStarting(false); }
  }

  function close() {
    if (starting || uploading) return;
    if (scan) void api.closeGameScan(scan.id).catch(() => undefined);
    onClose();
  }

  async function upload() {
    if (!scan || !checkedImages.length) return;
    setUploading(true); setError('');
    try {
      const outcomes = await api.uploadGameImages(scan.id, checkedImages.map((image) => image.id));
      setImageOutcomes((previous) => ({ ...previous, ...Object.fromEntries(outcomes.map((outcome) => [outcome.id, outcome])) }));
    } catch (error) { setError(errorText(error)); }
    finally { setUploading(false); }
  }

  function apply() {
    if (!itemText || !selected.length) return;
    try {
      onApply(itemText, applyGameDraft(itemText, selected), selected[0].name);
      setApplied(true); setError('');
    } catch (error) { setError(errorText(error)); }
  }

  if (!scan || scan.status === 'failed') return <Modal title="扫描范围" onClose={close}>
    <form className="dialog-form" onSubmit={(event) => { event.preventDefault(); if (username) void start(); else onLogin(); }}>
      <label className="checkbox"><input type="checkbox" checked disabled />背包扫描</label>
      <label className="checkbox"><input type="checkbox" checked={descriptions} onChange={(event) => setDescriptions(event.target.checked)} />描述扫描</label>
      <label className="checkbox"><input type="checkbox" checked={images} onChange={(event) => setImages(event.target.checked)} />图片扫描</label>
      <label className="checkbox"><input type="checkbox" checked={omitFragments} onChange={(event) => setOmitFragments(event.target.checked)} />省略碎片</label>
      <p className="muted">每次读取全部背包页，API 访问间隔 {interval} 毫秒。</p>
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

  const otherImages = scan.result.images.filter((image) => image.status !== 'new' && image.status !== 'different');
  return <Modal title="确认扫描结果" wide onClose={close}>
    <p className="muted">已扫描 {scan.result.scanned} 件物品，省略 {scan.result.omittedFragments} 件碎片。Wiki 物品表修订 {scan.result.wikiRevision}。</p>
    <section className="scan-section" aria-label="物品和描述变更">
      <h3>物品和描述</h3>
      {plan.problem && <p className="error" role="alert">{plan.problem}</p>}
      {plan.unavailable.length > 0 && <p className="error">当前草稿中找不到这些已有物品，应用前请核对草稿。{plan.unavailable.join('、')}</p>}
      {scan.result.descriptionFailures.length > 0 && <details><summary>{scan.result.descriptionFailures.length} 件物品的描述读取失败</summary><p>{scan.result.descriptionFailures.join('、')}</p></details>}
      {applied ? <p role="status">已应用到物品信息草稿，可通过编辑器的「发布」统一提交。</p> : <>
        {!plan.edits.length && !plan.problem && <p className="muted">当前草稿没有待应用的物品或描述变更。</p>}
        {plan.edits.map((edit) => <div key={edit.id} className={`scan-row${edit.parent ? ' scan-child' : ''}`}>
          <label className="checkbox"><input type="checkbox" checked={checked(edit)} disabled={uploading || Boolean(edit.parent && !parents.has(edit.parent))}
            onChange={(event) => setEditChoices({ ...editChoices, [edit.id]: event.target.checked })} />
            <span><strong>{edit.name}</strong> · {edit.level === undefined ? '新增物品' : `${edit.wikiText === undefined ? '新增描述' : '描述差异'} ${edit.level}%`}</span>
            {edit.localDifference && <small className="scan-caution">草稿有差异</small>}
          </label>
          <DescriptionPreview edit={edit} />
        </div>)}
      </>}
    </section>
    {scan.result.images.length > 0 && <section className="scan-section" aria-label="物品图片">
      <h3>图片</h3>
      {uploadable.map((image) => {
        const outcome = imageOutcomes[image.id];
        const replacing = image.wikiFiles.some((file) => file.filename === image.filename);
        return <div className="scan-row" key={image.id}>
          <label className="checkbox"><input type="checkbox" checked={imageChoices.includes(image.id) && outcome?.status !== 'uploaded'} disabled={uploading || outcome?.status === 'uploaded'}
            onChange={(event) => setImageChoices(event.target.checked ? [...imageChoices, image.id] : imageChoices.filter((id) => id !== image.id))} />
            <span><strong>{image.name}</strong> · {imageLabels[image.status]} · {image.filename}</span>
            {replacing && <small className="scan-caution">将覆盖同名图片</small>}
          </label>
          {image.wikiFiles.length > 0 && <p className="muted scan-files">Wiki 已有 {image.wikiFiles.map((file) => file.filename).join('、')}</p>}
          {outcome?.status === 'uploaded' ? <p role="status">已上传</p> : <ImagePreview image={image} scanId={scan.id} />}
          {outcome?.status === 'failed' && <p className="error" role="alert">{outcome.message}</p>}
        </div>;
      })}
      {otherImages.length > 0 && <details className="scan-preview"><summary>其余图片核对结果 · {otherImages.length} 件</summary>
        <ul className="scan-checked-images">{otherImages.map((image) => <li key={image.id}>{image.name} · {imageLabels[image.status]}
          {image.wikiFiles.length > 0 && ` · Wiki 已有 ${image.wikiFiles.map((file) => file.filename).join('、')}`}{image.message && ` · ${image.message}`}</li>)}</ul>
      </details>}
    </section>}
    {error && <p role="alert" className="error">{error}</p>}
    <footer className="dialog-actions scan-actions">
      <button disabled={uploading} onClick={close}>完成</button>
      {uploadable.length > 0 && <button disabled={uploading || !checkedImages.length} onClick={() => { void upload(); }}>{uploading ? '正在上传…' : `上传选中图片（${checkedImages.length}）`}</button>}
      {!applied && plan.edits.length > 0 && <button className="primary" disabled={!selected.length || uploading} onClick={apply}>应用到本地草稿（{selected.length}）</button>}
    </footer>
  </Modal>;
}
