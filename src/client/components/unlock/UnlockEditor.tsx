import { useEffect, useState } from 'react';
import * as Dropdown from '@radix-ui/react-dropdown-menu';
import { api } from '../../api.js';
import { Modal } from '../Modal.js';
import { isObject, type Json, type JsonObject, type Path } from '../../../shared/model.js';
import { conversionLosesDetails, convertUnlockKind, ensureUnlockLimits, isGroupKind, moveTargets, moveUnlock, newUnlock, reorderUnlock, replaceUnlock, UNLOCK_KINDS, unlockAt, unlockKind, unlockStats, type UnlockKind, type UnlockPreview } from '../../../shared/unlock.js';

interface Props { value: Json | undefined; onChange: (value: Json | undefined) => void; onShowSource?: () => void }
type Action = { type: 'delete'; path: Path } | { type: 'move'; path: Path } | { type: 'convert'; path: Path; kind: UnlockKind };
const nonempty = (value: Json | undefined) => typeof value === 'string' && value.trim() !== '';
const errorText = (error: unknown) => error instanceof Error ? error.message : '操作失败';

function usePreview(value: Json | undefined) {
  const [preview, setPreview] = useState<UnlockPreview | null>(null);
  useEffect(() => {
    setPreview(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api.unlockPreview(value, controller.signal).then((result) => { if (!controller.signal.aborted) setPreview(result); }).catch((error) => {
        if (!controller.signal.aborted) setPreview({ status: 'error', message: errorText(error) });
      });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [value]);
  return preview;
}

function NodeEditor({ root, node, path, siblingCount, apply, action, onShowSource }: {
  root: Json | undefined; node: Json; path: Path; siblingCount: number;
  apply: (value: Json | undefined) => void; action: (value: Action) => void; onShowSource?: () => void;
}) {
  const kind = unlockKind(node);
  const [collapsed, setCollapsed] = useState(isObject(node) && nonempty(node.text));
  const group = isGroupKind(kind);
  const address = path.filter((key) => typeof key === 'number').map((key) => Number(key) + 1).join('.') || '根';
  const overridden = isObject(node) && kind !== 'text' && nonempty(node.text);
  useEffect(() => { setCollapsed(isObject(node) && nonempty(node.text)); }, [kind]);
  if (!isObject(node) || !kind) return <div className="unlock-invalid" role="alert">此节点结构无法识别，内容已保留。<button className="quiet" type="button" onClick={onShowSource}>在 JSON 中检查</button></div>;
  const patch = (key: string, value: Json | undefined) => {
    const next = { ...node };
    if (value === undefined) delete next[key]; else next[key] = value;
    apply(replaceUnlock(root, path, next));
  };
  const append = (child: JsonObject) => {
    if (!isGroupKind(kind)) return;
    apply(replaceUnlock(root, path, { ...node, [kind]: [...node[kind] as Json[], child] }));
  };
  const copy = () => {
    if (!path.length) { apply({ and: [node, structuredClone(node)] }); return; }
    const listPath = path.slice(0, -1), siblings = unlockAt(root, listPath);
    if (!Array.isArray(siblings)) return;
    const list = [...siblings]; list.splice(Number(path.at(-1)) + 1, 0, structuredClone(node));
    apply(replaceUnlock(root, listPath, list));
  };
  const metadataVisible = (kind !== 'text' && Object.hasOwn(node, 'text')) || Object.hasOwn(node, 'addition');
  const depth = path.length / 2 + 1;
  const nodes = unlockStats(root).nodes;
  return <div className={`unlock-node ${group ? 'unlock-group' : 'unlock-leaf'}`} data-address={address}>
    <div className="unlock-row">
      {group && <button type="button" className="unlock-collapse" aria-label={`${collapsed ? '展开' : '折叠'}条件组 ${address}`} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>{collapsed ? '▸' : '▾'}</button>}
      <select className="unlock-kind" aria-label={group ? '条件组关系' : '条件类型'} value={kind} onChange={(event) => {
        const nextKind = event.target.value as UnlockKind;
        if (conversionLosesDetails(node, nextKind)) action({ type: 'convert', path, kind: nextKind });
        else apply(replaceUnlock(root, path, convertUnlockKind(node, nextKind)));
      }}><optgroup label="逻辑组">{UNLOCK_KINDS.filter((entry) => isGroupKind(entry.value)).map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}</optgroup><optgroup label="基本条件">{UNLOCK_KINDS.filter((entry) => !isGroupKind(entry.value)).map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}</optgroup></select>
      {!group && kind !== 'text' && <div className="unlock-values">
        <input className="unlock-item" aria-label="条件物品" placeholder={kind === 'equipment' ? '装备名称' : '物品名称'} list="item-names" value={typeof node.item === 'string' ? node.item : ''} title={typeof node.item === 'string' ? node.item : undefined} onChange={(event) => patch('item', event.target.value)} />
        {kind === 'have' && <label className="unlock-number"><input aria-label="持有数量" title="至少持有的数量，默认1" type="number" min="1" step="1" value={Object.hasOwn(node, 'count') ? typeof node.count === 'number' ? node.count : '' : 1} onChange={(event) => patch('count', event.target.value === '' ? null : Number(event.target.value))} /><span>个</span></label>}
        {kind === 'collection' && <label className="unlock-number"><input aria-label="收集度百分比" type="number" min="0" step="any" value={typeof node.percent === 'number' ? node.percent : ''} placeholder="收集度" onChange={(event) => patch('percent', event.target.value === '' ? null : Number(event.target.value))} /><span>%</span></label>}
      </div>}
      {overridden && <span className="unlock-override-label">文字替代</span>}
      <Dropdown.Root><Dropdown.Trigger asChild><button type="button" className="unlock-action-trigger" aria-label={`条件操作 ${address}`}>•••</button></Dropdown.Trigger><Dropdown.Portal><Dropdown.Content className="unlock-menu-content" align="end" sideOffset={4}>
        <Dropdown.Item onSelect={copy}>复制</Dropdown.Item>
        {!!path.length && <><Dropdown.Item disabled={Number(path.at(-1)) === 0} onSelect={() => apply(reorderUnlock(root, path, -1))}>上移</Dropdown.Item><Dropdown.Item disabled={Number(path.at(-1)) === siblingCount - 1} onSelect={() => apply(reorderUnlock(root, path, 1))}>下移</Dropdown.Item><Dropdown.Item disabled={!moveTargets(root, path).length} onSelect={() => action({ type: 'move', path })}>移到条件组…</Dropdown.Item></>}
        <Dropdown.Item disabled={depth >= 8} onSelect={() => apply(replaceUnlock(root, path, { and: [node] }))}>包入全部满足组</Dropdown.Item>
        <Dropdown.Item disabled={depth >= 8} onSelect={() => apply(replaceUnlock(root, path, { or: [node] }))}>包入任一满足组</Dropdown.Item>
        <Dropdown.Separator />
        {kind !== 'text' && <Dropdown.Item onSelect={() => { if (!Object.hasOwn(node, 'text')) patch('text', ''); }}>文字替代</Dropdown.Item>}
        <Dropdown.Item onSelect={() => { if (!Object.hasOwn(node, 'addition')) patch('addition', ''); }}>补充条件</Dropdown.Item>
        {kind === 'have' && Object.hasOwn(node, 'count') && <Dropdown.Item onSelect={() => patch('count', undefined)}>恢复默认数量</Dropdown.Item>}
        <Dropdown.Separator />
        <Dropdown.Item className="danger" onSelect={() => action({ type: 'delete', path })}>{path.length ? group ? '删除条件组' : '删除条件' : '设为无需解锁'}</Dropdown.Item>
      </Dropdown.Content></Dropdown.Portal></Dropdown.Root>
    </div>
    {kind === 'text' && <textarea className="unlock-text" aria-label="自由条件文本" placeholder="输入条件说明" rows={2} value={typeof node.text === 'string' ? node.text : ''} onChange={(event) => patch('text', event.target.value)} />}
    {metadataVisible && <div className="unlock-metadata">
      {kind !== 'text' && Object.hasOwn(node, 'text') && <div className="unlock-meta-row"><label className="field"><span>文字替代 · 仅覆盖当前节点</span><textarea aria-label="文字替代" rows={2} value={typeof node.text === 'string' ? node.text : ''} placeholder="留空时仍显示结构条件" onChange={(event) => patch('text', event.target.value)} /></label><button type="button" className="icon-button" aria-label="移除文字替代" onClick={() => patch('text', undefined)}>×</button></div>}
      {Object.hasOwn(node, 'addition') && <div className="unlock-meta-row"><label className="field"><span>补充条件 · 跟在当前节点之后</span><textarea aria-label="补充条件" rows={2} value={typeof node.addition === 'string' ? node.addition : ''} placeholder="例如：仅在活动期间可进入" onChange={(event) => patch('addition', event.target.value)} /></label><button type="button" className="icon-button" aria-label="移除补充条件" onClick={() => patch('addition', undefined)}>×</button></div>}
    </div>}
    {group && !collapsed && <div className="unlock-children">
      {(node[kind] as Json[]).slice(0, 200).map((child, index) => <div className="unlock-child" key={index}>{index > 0 && <span className="unlock-join">{kind === 'and' ? '且' : '或'}</span>}{depth >= 8 ? <div className="unlock-invalid">嵌套已超过8层，请在 JSON 中检查</div> : <NodeEditor root={root} node={child} path={[...path, kind, index]} siblingCount={(node[kind] as Json[]).length} apply={apply} action={action} onShowSource={onShowSource} />}</div>)}
      {!(node[kind] as Json[]).length && <div className="unlock-empty-group">此组为空，请添加条件或删除整组。</div>}
      <div className="unlock-add"><button type="button" className="quiet" disabled={depth >= 8 || nodes >= 200} onClick={() => append(newUnlock())}>+ 条件</button><button type="button" className="quiet" disabled={depth >= 7 || nodes >= 199} onClick={() => append(newUnlock('and'))}>+ 条件组</button></div>
    </div>}
    {group && collapsed && <button className="quiet unlock-collapsed-note" type="button" onClick={() => setCollapsed(false)}>{overridden ? '展开原条件（不参与展示）' : `展开 ${(node[kind] as Json[]).length} 项条件`}</button>}
  </div>;
}

export default function UnlockEditor({ value, onChange, onShowSource }: Props) {
  const preview = usePreview(value);
  const [pending, setPending] = useState<Action | null>(null);
  const [destination, setDestination] = useState('');
  const [error, setError] = useState('');
  const apply = (next: Json | undefined) => {
    try { ensureUnlockLimits(next); onChange(next); setError(''); }
    catch (failure) { setError(errorText(failure)); }
  };
  const targets = pending?.type === 'move' ? moveTargets(value, pending.path) : [];
  const confirm = () => {
    if (!pending) return;
    try {
      let next: Json | undefined;
      if (pending.type === 'delete') next = replaceUnlock(value, pending.path, undefined);
      else if (pending.type === 'move') next = moveUnlock(value, pending.path, JSON.parse(destination) as Path);
      else {
        const node = unlockAt(value, pending.path);
        if (!isObject(node)) throw new Error('条件位置已变化');
        next = replaceUnlock(value, pending.path, convertUnlockKind(node, pending.kind));
      }
      ensureUnlockLimits(next); onChange(next); setPending(null); setError('');
    } catch (failure) { setError(errorText(failure)); }
  };
  return <section className="unlock-editor" aria-label="解锁条件编辑器">
    <h3>解锁条件</h3>
    {value !== undefined && <div className={`unlock-preview ${preview?.status === 'error' ? 'error' : ''}`} role="status" aria-label="解锁条件预览"><span>预览</span><p>{preview ? preview.status === 'error' ? preview.message ?? '条件需要检查' : preview.text : '正在解析…'}</p>{preview?.status === 'error' && preview.path && <small>{preview.path}</small>}</div>}
    {value === undefined ? <div className="unlock-empty"><span className="muted">无需解锁</span><button type="button" onClick={() => apply(newUnlock())}>添加条件</button><button type="button" className="quiet" onClick={() => apply(newUnlock('and'))}>添加条件组</button></div>
      : <div className="unlock-tree"><NodeEditor root={value} node={value} path={[]} siblingCount={1} apply={apply} action={(next) => { setPending(next); setDestination(''); setError(''); }} onShowSource={onShowSource} /></div>}
    {error && <p className="error" role="alert">{error}</p>}
    {pending && <Modal title={pending.type === 'move' ? '移动条件' : pending.type === 'convert' ? '更改条件类型' : pending.path.length ? '删除条件' : '设为无需解锁'} onClose={() => setPending(null)}>
      {pending.type === 'move' ? <label className="field"><span>目标条件组</span><select aria-label="目标条件组" value={destination} onChange={(event) => setDestination(event.target.value)}><option value="">选择目标组</option>{targets.map((target) => <option key={JSON.stringify(target.path)} value={JSON.stringify(target.path)}>{target.label}</option>)}</select></label>
        : <p>{pending.type === 'convert' ? '将移除原类型专属的数值或组内条件，保留文字替代和补充。' : pending.path.length ? '删除当前条件及其子条件？' : '移除全部解锁条件？'}只修改本地草稿。</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <footer className="dialog-actions"><button type="button" onClick={() => setPending(null)}>取消</button><button type="button" className="primary" disabled={pending.type === 'move' && !destination} onClick={confirm}>确定</button></footer>
    </Modal>}
  </section>;
}
