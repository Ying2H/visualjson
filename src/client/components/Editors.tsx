import { useState } from 'react';
import { isObject, type Json, type JsonObject, type PageId, type Path } from '../../shared/model.js';
import UnlockEditor from './unlock/UnlockEditor.js';
import FishingEditor from './FishingEditor.js';
import type { FishingSection } from '../../shared/fishing.js';
type Change = (path: Path, value: Json | undefined) => void;

function Field({ label, value, onChange, numeric = false, multiline = false, suggestions = false }: { label: string; value: Json | undefined; onChange: (value: Json | undefined) => void; numeric?: boolean; multiline?: boolean; suggestions?: boolean }) {
  return <label className={`field ${multiline ? 'field-wide' : ''}`}><span>{label}</span>{multiline
    ? <textarea rows={3} value={typeof value === 'string' ? value : ''} onChange={(event) => onChange(event.target.value)} />
    : <input type={numeric ? 'number' : 'text'} step={numeric ? 'any' : undefined} list={suggestions ? 'item-names' : undefined} value={typeof value === 'string' || typeof value === 'number' ? value : ''} onChange={(event) => onChange(numeric ? (event.target.value === '' ? undefined : Number(event.target.value)) : event.target.value)} />}</label>;
}

function OptionalField({ object, name, label, numeric, change, keepWhenEmpty = false }: { object: JsonObject; name: string; label: string; numeric?: boolean; change: Change; keepWhenEmpty?: boolean }) {
  // A selected empty number uses a draft-only null, never an implicit deletion or zero.
  return <div className={`optional-field${Object.hasOwn(object, name) ? '' : ' optional-field-empty'}`}>{Object.hasOwn(object, name)
    ? <><Field label={label} value={object[name]} numeric={numeric} onChange={(value) => change([name], keepWhenEmpty && value === undefined ? null : value)} /><button type="button" className="icon-button" aria-label={`移除${label}`} onClick={() => change([name], undefined)}>×</button></>
    : <button type="button" className="quiet" onClick={() => change([name], numeric ? 0 : '')}>+ {label}</button>}</div>;
}

function Descriptions({ data, change }: { data: JsonObject; change: Change }) {
  const [level, setLevel] = useState('');
  const [error, setError] = useState('');
  return <div className="description-fields">
    {Object.entries(data).map(([threshold, value]) => <div className="description-row" key={threshold}>
      <Field label={`收集度 ${threshold}`} multiline value={value} onChange={(next) => change([threshold], next)} />
      <button type="button" className="icon-button" aria-label={`移除收集度 ${threshold}`} onClick={() => change([threshold], undefined)}>×</button>
    </div>)}
    <div className="inline-controls"><input type="number" min="1" step="1" placeholder="收集度" aria-label="新增收集度" value={level} onChange={(event) => { setLevel(event.target.value); setError(''); }} /><button type="button" onClick={() => {
      if (!/^[1-9][0-9]*$/.test(level) || Object.hasOwn(data, level)) { setError('请输入未使用的正整数档位'); return; }
      change([level], ''); setLevel('');
    }}>添加描述</button></div>{error && <small role="alert" className="error">{error}</small>}
  </div>;
}

function LocationEditor({ data, change, version, onShowSource }: { data: JsonObject; change: Change; version?: number; onShowSource?: () => void }) {
  return <>
    <div className="field-grid"><Field label="消耗" numeric value={data.cost} onChange={(value) => change(['cost'], value)} /><Field label="时间（小时）" numeric value={data.hours} onChange={(value) => change(['hours'], value)} /><OptionalField object={data} name="distance" label="距离" numeric keepWhenEmpty change={change} /><OptionalField object={data} name="experience" label="经验" numeric keepWhenEmpty change={change} /></div>
    {version === 2 ? <UnlockEditor value={data.unlock} onChange={(value) => change(['unlock'], value)} onShowSource={onShowSource} /> : <div className="unlock-invalid">此为旧格式草稿，解锁条件请在 JSON 中查看。<button type="button" className="quiet" onClick={onShowSource}>打开 JSON</button></div>}
    <details className="section-details"><summary>地点描述</summary><Descriptions data={isObject(data.descriptions) ? data.descriptions : {}} change={(path, value) => change(['descriptions', ...path], value)} /></details>
  </>;
}

function RecipeEditor({ data, change }: { data: JsonObject; change: Change }) {
  const recipe = Array.isArray(data['配方']) ? data['配方'] : [];
  const category = typeof data['类别'] === 'string' ? data['类别'] : '';
  return <>
    <div className="field-grid"><Field label="产出数量" numeric value={recipe[0]} onChange={(value) => change(['配方', 0], value ?? null)} /><label className="field"><span>类别</span><select value={category} onChange={(event) => change(['类别'], event.target.value)}>{[...new Set(['item', 'equipment', 'wum', category])].map((kind) => <option key={kind} value={kind}>{{ item: '物品', equipment: '装备', wum: 'wum' }[kind] ?? kind}</option>)}</select></label></div>
    <section><h3>材料</h3>{recipe.slice(1).map((material, index) => <div className="material-row" key={index}>
      <Field label={`材料 ${index + 1}`} suggestions value={Array.isArray(material) ? material[0] : ''} onChange={(value) => change(['配方', index + 1, 0], value)} />
      <Field label="数量" numeric value={Array.isArray(material) ? material[1] : undefined} onChange={(value) => change(['配方', index + 1, 1], value ?? null)} />
      <button type="button" className="icon-button" aria-label={`移除材料 ${index + 1}`} onClick={() => change(['配方', index + 1], undefined)}>×</button>
      {Array.isArray(material) && material[1] === 0 && <small className="muted row-note">需持有，不消耗</small>}
    </div>)}<button type="button" onClick={() => change(['配方'], [...recipe, ['', 1]])}>添加材料</button></section>
    <Field label="信息" multiline value={data['信息']} onChange={(value) => change(['信息'], value)} />
    <details className="section-details"><summary>更多属性</summary><div className="field-grid"><OptionalField object={data} name="等级" label="等级" numeric change={change} /><OptionalField object={data} name="科研条件" label="科研条件" change={change} /><OptionalField object={data} name="合成增加收集度" label="合成增加收集度" numeric change={change} /></div><label className="checkbox"><input type="checkbox" checked={data['每人一次'] === true} onChange={(event) => change(['每人一次'], event.target.checked)} />每人一次</label>{Object.hasOwn(data, '每人一次') && <button type="button" className="quiet" onClick={() => change(['每人一次'], undefined)}>移除限制字段</button>}</details>
  </>;
}

function DropQuantityInput({ label, value, onChange }: { label: string; value: Json | undefined; onChange: (value: Json | undefined) => void }) {
  return <input aria-label={label} title="非负整数或未知" list="drop-quantity-values" value={typeof value === 'number' || typeof value === 'string' ? value : ''} onChange={(event) => {
    const input = event.target.value;
    // Preserve partial text while typing “未知”; only complete integers become numbers.
    onChange(input === '' ? undefined : /^[0-9]+$/.test(input) ? Number(input) : input);
  }} />;
}

function DropEditor({ data, change }: { data: JsonObject; change: Change }) {
  const drops = Array.isArray(data.drops) ? data.drops : [];
  return <>
    <label className="drop-kind"><span>掉落类型</span><select value={String(data.kind ?? '')} onChange={(event) => change(['kind'], event.target.value)}>{[...new Set(['travel', 'planting', String(data.kind ?? '')])].map((kind) => <option key={kind} value={kind}>{{ travel: '旅行', planting: '种植' }[kind] ?? kind}</option>)}</select></label>
    <div className="drop-list">
      <table className="drop-table" aria-label="掉落列表">
        <colgroup><col className="drop-item-column" /><col className="drop-probability-column" /><col className="drop-quantity-column" /><col className="drop-quantity-column" /><col /><col className="drop-action-column" /></colgroup>
        <thead><tr><th scope="col">物品</th><th scope="col">概率</th><th scope="col">最小数量</th><th scope="col">最大数量</th><th scope="col">备注</th><th scope="col" aria-label="操作" /></tr></thead>
        <tbody>{drops.map((entry, index) => isObject(entry) ? <tr className="drop-row" key={index}>
          <td><input aria-label={`掉落物品 ${index + 1}`} list="item-names" value={typeof entry.item === 'string' ? entry.item : ''} title={typeof entry.item === 'string' ? entry.item : undefined} onChange={(event) => change(['drops', index, 'item'], event.target.value)} /></td>
          <td><div className="drop-probability"><select aria-label="概率" value={String(entry.probabilityStatus)} onChange={(event) => change(['drops', index, 'probabilityStatus'], event.target.value)}><option value="known">已知</option><option value="unknown">未知</option></select>{entry.probabilityStatus === 'known' && <div className="drop-percentage"><input aria-label="百分比（%）" type="number" step="any" min="0" max="100" value={typeof entry.probability === 'number' ? Number((entry.probability * 100).toPrecision(12)) : ''} onChange={(event) => change(['drops', index, 'probability'], event.target.value === '' ? undefined : Number((Number(event.target.value) / 100).toPrecision(12)))} /><span aria-hidden="true">%</span></div>}</div></td>
          <td><DropQuantityInput label="最小数量" value={entry.minQuantity} onChange={(value) => change(['drops', index, 'minQuantity'], value)} /></td>
          <td><DropQuantityInput label="最大数量" value={entry.maxQuantity} onChange={(value) => change(['drops', index, 'maxQuantity'], value)} /></td>
          <td><input aria-label="备注" value={typeof entry.note === 'string' ? entry.note : ''} title={typeof entry.note === 'string' ? entry.note : undefined} onChange={(event) => change(['drops', index, 'note'], event.target.value)} /></td>
          <td><button type="button" className="icon-button" aria-label={`移除掉落 ${index + 1}`} onClick={() => change(['drops', index], undefined)}>×</button></td>
        </tr> : <tr key={index}><td colSpan={6} className="error">掉落行结构无效，请在源码中修正</td></tr>)}</tbody>
      </table>
    </div>
    <datalist id="drop-quantity-values"><option value="未知" /></datalist>
    <button type="button" onClick={() => change(['drops'], [...drops, { item: '', probabilityStatus: 'unknown', minQuantity: 1, maxQuantity: 1 }])}>添加掉落</button>
  </>;
}

export function EntryEditor({ id, value, change, version, onShowSource, fishingSection = 'grounds' }: { id: PageId; value: Json; change: Change; version?: number; onShowSource?: () => void; fishingSection?: FishingSection }) {
  if (id === 'fishing') return <FishingEditor value={value} section={fishingSection} change={change} />;
  if (id === 'shops') {
    const options = [...new Set(['能', '仅申必物品', '仅更申必物品', typeof value === 'string' ? value : ''])];
    return <label className="field compact-field"><span>可购买状态</span><select value={typeof value === 'string' ? value : ''} onChange={(event) => change([], event.target.value)}>{options.map((state) => <option key={state} value={state}>{state || '空记录'}</option>)}</select></label>;
  }
  if (!isObject(value)) return <p className="error">条目结构无效，请在源码中修正</p>;
  if (id === 'locations') return <LocationEditor data={value} change={change} version={version} onShowSource={onShowSource} />;
  if (id === 'recipes') return <RecipeEditor data={value} change={change} />;
  if (id === 'drops') return <DropEditor data={value} change={change} />;
  return <Descriptions data={value} change={change} />;
}
