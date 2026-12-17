import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { GameImageReview, GameImageUploadProgress, GameImageUploadResult, GameScanResult } from '../../shared/game-scan.js';
import { api } from '../api.js';
import { applyGameDraft, planGameDraft, selectGameDraftEdits, type GameDraftEdit, type GameDraftEditKind } from '../game-draft.js';
import { Modal } from './Modal.js';

const textGroups = [
  { kind: 'newItem', label: '新增物品' },
  { kind: 'newDescription', label: '新增描述' },
  { kind: 'changedDescription', label: '修改描述' },
] as const satisfies { kind: GameDraftEditKind; label: string }[];
const imageGroups = [{ kind: 'new', label: '新增图片' }, { kind: 'different', label: '图片差异' }] as const;
const imageLabels = { new: '新增图片', different: '图片差异', same: '图片一致', locked: '图片未解锁', unavailable: '图片待核对' };

function SelectionActions({ label, count, total, disabled, onSelect }: {
  label: string; count: number; total: number; disabled?: boolean; onSelect: (select: boolean) => void;
}) {
  return <div className="scan-selection" role="group" aria-label={label}>
    <span className="muted">已选 {count}/{total}</span>
    <button className="quiet" disabled={disabled || count === total} onClick={() => onSelect(true)}>全选</button>
    <button className="quiet" disabled={disabled || count === 0} onClick={() => onSelect(false)}>全不选</button>
  </div>;
}

function ReviewRow({ label, checked, disabled, onSelect, preview, status }: {
  label: ReactNode; checked: boolean; disabled?: boolean; onSelect: (select: boolean) => void; preview?: ReactNode; status?: string;
}) {
  const [open, setOpen] = useState(false);
  return <div className="scan-row">
    <div className="scan-row-controls">
      <label className="checkbox"><input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onSelect(event.target.checked)} />{label}</label>
      {status ? <span className="muted scan-row-status" role="status">{status}</span> : preview &&
        <button className="quiet scan-preview-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起' : '预览'}</button>}
    </div>
    {open && !status && <div className="scan-row-preview">{preview}</div>}
  </div>;
}

function DescriptionPreview({ edit }: { edit: GameDraftEdit }) {
  return <>
    {edit.parent && <p className="muted">应用这条描述时会一并新增物品。</p>}
    <dl className="scan-preview-grid">
      {edit.localDifference && <div><dt>Wiki</dt><dd>{edit.wikiText ?? '无此档位'}</dd></div>}
      <div><dt>当前草稿</dt><dd>{edit.before ?? '无此档位'}</dd></div>
      <div><dt>游戏描述</dt><dd>{String(edit.value)}</dd></div>
    </dl>
  </>;
}

function ImagePreview({ image, scanId }: { image: GameImageReview; scanId: string }) {
  return <div className="scan-image-preview">
    <figure><img src={`/api/game-scans/${scanId}/images/${image.id}`} alt={`${image.name}的游戏图片`} /><figcaption>游戏 · {image.filename}</figcaption></figure>
    {image.wikiFiles.map((file) => <figure key={file.filename}>
      {file.preview && <img src={file.preview} alt={`${image.name}的 Wiki 图片`} />}
      <figcaption>Wiki · {file.filename}</figcaption>
    </figure>)}
  </div>;
}

interface ReviewProps {
  scanId: string;
  result: GameScanResult;
  itemText?: string;
  itemStale?: boolean;
  onApply: (expected: string, text: string, name: string) => void;
  onClose: () => void;
}

export function GameScanReview({ scanId, result, itemText, itemStale, onApply, onClose }: ReviewProps) {
  const [panel, setPanel] = useState<'text' | 'images'>('text');
  const [editChoices, setEditChoices] = useState<Record<string, boolean>>({});
  const [imageChoices, setImageChoices] = useState<Set<number>>(new Set());
  const [imageOutcomes, setImageOutcomes] = useState<Record<number, GameImageUploadResult>>({});
  const [error, setError] = useState('');
  const [applied, setApplied] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<GameImageUploadProgress | null>(null);
  const uploading = uploadProgress !== null;

  const plan = useMemo<{ edits: GameDraftEdit[]; unavailable: string[]; problem?: string }>(() => {
    if (!result.changes.length) return { edits: [], unavailable: [] };
    if (!itemText || itemStale) return { edits: [], unavailable: [], problem: '请恢复或重新读取本地物品信息草稿。' };
    try { return planGameDraft(itemText, result.changes); }
    catch { return { edits: [], unavailable: [], problem: '请先修正本地物品信息 JSON，再应用扫描变更。' }; }
  }, [result, itemText, itemStale]);
  const edits = applied ? [] : plan.edits;
  const chosen = new Set(edits.filter((edit) => editChoices[edit.id] ?? !edit.localDifference).map((edit) => edit.id));
  const selected = edits.filter((edit) => chosen.has(edit.id) && (!edit.parent || chosen.has(edit.parent)));
  const selectedIds = new Set(selected.map((edit) => edit.id));
  const selectEdits = (targets: GameDraftEdit[], select: boolean) => setEditChoices((old) => selectGameDraftEdits(old, edits, targets, select));
  const isUploaded = (image: GameImageReview) => imageOutcomes[image.id]?.status === 'uploaded';
  const uploadable = result.images.filter((image) => (image.status === 'new' || image.status === 'different') && !isUploaded(image));
  const checkedImages = uploadable.filter((image) => imageChoices.has(image.id));

  useEffect(() => {
    if (!uploading) return;
    const controller = new AbortController();
    let timer: number;
    const poll = async () => {
      try {
        const { progress } = await api.gameImageUploadProgress(scanId, controller.signal);
        if (progress && !controller.signal.aborted) setUploadProgress((current) => current && progress);
      } catch { /* The upload request still reports the final outcome. */ }
      if (!controller.signal.aborted) timer = window.setTimeout(() => { void poll(); }, 250);
    };
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [scanId, uploading]);

  function selectImages(targets: GameImageReview[], select: boolean) {
    setImageChoices((old) => {
      const next = new Set(old);
      for (const image of targets) if (select) next.add(image.id); else next.delete(image.id);
      return next;
    });
  }

  async function upload() {
    if (!checkedImages.length) return;
    setUploadProgress({ completed: 0, total: checkedImages.length }); setError('');
    try {
      const outcomes = await api.uploadGameImages(scanId, checkedImages.map((image) => image.id));
      setImageOutcomes((old) => ({ ...old, ...Object.fromEntries(outcomes.map((outcome) => [outcome.id, outcome])) }));
    } catch (error) { setError(error instanceof Error ? error.message : '上传失败'); }
    finally { setUploadProgress(null); }
  }

  function apply() {
    if (!itemText || !selected.length) return;
    try {
      onApply(itemText, applyGameDraft(itemText, selected), selected[0].name);
      setApplied(true); setError('');
    } catch (error) { setError(error instanceof Error ? error.message : '应用失败'); }
  }

  const otherImages = result.images.filter((image) => image.status === 'same' || image.status === 'locked' || image.status === 'unavailable');
  const { firstPage, pagesScanned, totalPages } = result;
  const pageRange = firstPage !== undefined && pagesScanned > 1 ? `${firstPage}–${firstPage + pagesScanned - 1}` : firstPage;
  return <Modal title="确认扫描结果" wide onClose={() => { if (!uploading) onClose(); }}>
    <p className="muted scan-result-count">
      已扫描 {result.scanned} 件物品，省略 {result.omittedFragments} 件碎片。
      {pageRange === undefined ? `所选范围内没有背包页（共 ${totalPages} 页）。` : `实际扫描第 ${pageRange} 页（共 ${totalPages} 页）。`}
      {result.wikiRevision !== undefined && `Wiki 物品表修订 ${result.wikiRevision}。`}
    </p>
    {result.images.length > 0 && <div className="segmented scan-result-tabs" role="group" aria-label="选择结果类别">
      <button aria-pressed={panel === 'text'} className={panel === 'text' ? 'active' : ''} onClick={() => { setPanel('text'); setError(''); }}>文本{selected.length > 0 && ` · ${selected.length}`}</button>
      <button aria-pressed={panel === 'images'} className={panel === 'images' ? 'active' : ''} onClick={() => { setPanel('images'); setError(''); }}>图片{checkedImages.length > 0 && ` · ${checkedImages.length}`}</button>
    </div>}
    {panel === 'text' ? <section className="scan-section" aria-label="文本选择">
      {applied ? <p role="status">已应用到物品信息草稿，可通过编辑器的「发布」统一提交。</p> : <>
        {plan.problem && <p className="error" role="alert">{plan.problem}</p>}
        {plan.unavailable.length > 0 && <p className="error">当前草稿中找不到这些已有物品。{plan.unavailable.join('、')}</p>}
        {result.descriptionFailures.length > 0 && <details><summary>{result.descriptionFailures.length} 件物品的描述读取失败</summary><p>{result.descriptionFailures.join('、')}</p></details>}
        {!edits.length && !plan.problem && <p className="muted">当前草稿没有待应用的文本变更。</p>}
        {edits.length > 0 && <SelectionActions label="全部文本" count={selected.length} total={edits.length} onSelect={(select) => selectEdits(edits, select)} />}
        {textGroups.map(({ kind, label }) => {
          const group = edits.filter((edit) => edit.kind === kind);
          if (!group.length) return null;
          return <section className="scan-group" key={kind} aria-label={label}>
            <header><h3>{label}</h3><SelectionActions label={`${label}批量选择`} count={group.filter((edit) => selectedIds.has(edit.id)).length} total={group.length} onSelect={(select) => selectEdits(group, select)} /></header>
            {group.map((edit) => <ReviewRow key={edit.id} checked={selectedIds.has(edit.id)} onSelect={(select) => selectEdits([edit], select)}
              label={<><span>{edit.name}</span>{edit.level !== undefined && <small className="muted">{edit.level}%</small>}{edit.localDifference && <small className="scan-caution">草稿有差异</small>}</>}
              preview={edit.kind !== 'newItem' && <DescriptionPreview edit={edit} />} />)}
          </section>;
        })}
      </>}
    </section> : <section className="scan-section" aria-label="图片选择">
      {uploadable.length > 0 && <SelectionActions label="全部图片" count={checkedImages.length} total={uploadable.length} disabled={uploading} onSelect={(select) => selectImages(uploadable, select)} />}
      {imageGroups.map(({ kind, label }) => {
        const group = result.images.filter((image) => image.status === kind);
        if (!group.length) return null;
        const pending = group.filter((image) => !isUploaded(image));
        return <section className="scan-group" key={kind} aria-label={label}>
          <header><h3>{label}</h3>{pending.length > 0 && <SelectionActions label={`${label}批量选择`} count={pending.filter((image) => imageChoices.has(image.id)).length} total={pending.length} disabled={uploading} onSelect={(select) => selectImages(pending, select)} />}</header>
          {group.map((image) => {
            const outcome = imageOutcomes[image.id];
            return <div key={image.id}>
              <ReviewRow checked={imageChoices.has(image.id) && !isUploaded(image)} disabled={uploading || isUploaded(image)} onSelect={(select) => selectImages([image], select)}
                label={<><span>{image.name}</span><small className="muted">{image.filename}</small>{image.wikiFiles.some((file) => file.filename === image.filename) && <small className="scan-caution">覆盖同名</small>}</>}
                status={isUploaded(image) ? '已上传' : undefined} preview={<ImagePreview image={image} scanId={scanId} />} />
              {outcome?.status === 'failed' && <p className="error scan-image-error" role="alert">{outcome.message}</p>}
            </div>;
          })}
        </section>;
      })}
      {otherImages.length > 0 && <details className="scan-other-images"><summary>其余图片核对结果 · {otherImages.length} 件</summary>
        <ul className="scan-checked-images">{otherImages.map((image) => <li key={image.id}>{image.name} · {imageLabels[image.status]}
          {image.wikiFiles.length > 0 && ` · Wiki 已有 ${image.wikiFiles.map((file) => file.filename).join('、')}`}{image.message && ` · ${image.message}`}</li>)}</ul>
      </details>}
    </section>}
    {error && <p role="alert" className="error">{error}</p>}
    <footer className="scan-actions">
      {uploadProgress && <div className="scan-upload-progress">
        <p role="status">图片上传 · 已处理 {uploadProgress.completed}/{uploadProgress.total} 张{uploadProgress.filename && ` · ${uploadProgress.filename}`}</p>
        <progress className="scan-progress" aria-label="图片上传进度" value={uploadProgress.completed} max={uploadProgress.total} />
      </div>}
      <div className="dialog-actions">
        <button disabled={uploading} onClick={onClose}>完成</button>
        {panel === 'text' && edits.length > 0 && <button className="primary" disabled={!selected.length || uploading} onClick={apply}>应用到本地草稿（{selected.length}）</button>}
        {panel === 'images' && uploadable.length > 0 && <button className="primary" disabled={uploading || !checkedImages.length} onClick={() => { void upload(); }}>{uploading ? '正在上传…' : `上传选中图片（${checkedImages.length}）`}</button>}
      </div>
    </footer>
  </Modal>;
}
