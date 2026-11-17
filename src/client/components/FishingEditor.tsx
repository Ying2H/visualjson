import { catchRoute, changeCatchRoute, changeProbabilityStatus, changeProductKind, parseFishingQuantity, type FishingSection } from '../../shared/fishing.js';
import { isObject, type Json, type JsonObject, type Path } from '../../shared/model.js';

type Change = (path: Path, value: Json | undefined) => void;
const string = (value: Json | undefined) => typeof value === 'string' ? value : '';

function Quantity({ label, value, change }: { label: string; value: Json | undefined; change: (value: Json | undefined) => void }) {
  const mode = value === undefined ? 'omit' : value === null ? 'null' : 'value';
  return <div className="fishing-quantity"><select aria-label={`${label}形式`} value={mode} onChange={(event) => change(event.target.value === 'omit' ? undefined : event.target.value === 'null' ? null : '')}><option value="omit">省略</option><option value="null">null</option><option value="value">填写</option></select>{mode === 'value' && <input aria-label={label} title="非负整数或模糊文本；清空可省略" value={typeof value === 'number' || typeof value === 'string' ? value : ''} onChange={(event) => change(parseFishingQuantity(event.target.value))} />}</div>;
}

function Baits({ row, index, change }: { row: JsonObject; index: number; change: Change }) {
  if (row.smallToBigBaits === undefined) return null;
  if (!Array.isArray(row.smallToBigBaits)) return <small className="error">对应饵格式无效，请在JSON中修正</small>;
  return <details className="fishing-baits"><summary>对应饵 · {row.smallToBigBaits.length}</summary>{row.smallToBigBaits.map((bait, baitIndex) => <div className="fishing-bait-row" key={baitIndex}><input aria-label={`钓获 ${index + 1} 对应饵 ${baitIndex + 1}`} list="item-names" value={string(bait)} onChange={(event) => change([index, 'smallToBigBaits', baitIndex], event.target.value)} /><button className="icon-button" aria-label={`移除钓获 ${index + 1} 对应饵 ${baitIndex + 1}`} onClick={() => change([index, 'smallToBigBaits', baitIndex], undefined)}>×</button></div>)}<button type="button" className="quiet" onClick={() => change([index, 'smallToBigBaits'], [...row.smallToBigBaits as Json[], ''])}>添加对应饵</button></details>;
}

export default function FishingEditor({ value, section, change }: { value: Json; section: FishingSection; change: Change }) {
  if (!Array.isArray(value)) return <p className="error">钓鱼列表结构无效，请在JSON中修正</p>;
  const ground = section === 'grounds';
  const probabilities = value.filter(isObject);
  const total = probabilities.reduce((sum, row) => sum + (row.probabilityStatus === 'known' && typeof row.probability === 'number' ? row.probability : 0), 0);
  return <div className="fishing-editor">
    <p className="muted">{ground ? '只维护可能钓获及取得方式，不填写力度、时间或捕获概率。WUM在Wiki中链接到wums，不建立同名物品页。' : '分解概率包含货币和无产物；完整已知池应合计100%。数量可省略、null或模糊文本，不补造未知值。'}</p>
    {!ground && <p className="muted" aria-label="分解概率合计">已知概率合计 {Number((total * 100).toPrecision(12))}%{probabilities.some((row) => row.probabilityStatus !== 'known') ? '（含未知项）' : ''}</p>}
    <div className="drop-list fishing-list"><table className={`drop-table fishing-table ${ground ? 'fishing-catches' : 'fishing-products'}`} aria-label={ground ? '钓获列表' : '分解产物列表'}><thead><tr><th>{ground ? '钓获名称' : '产物名称'}</th><th>类别</th><th>{ground ? '取得方式／对应饵' : '概率'}</th>{!ground && <><th>最小数量</th><th>最大数量</th></>}<th aria-label="操作" /></tr></thead><tbody>
      {value.map((row, index) => isObject(row) ? <tr className="fishing-row" key={index}>
        <td>{!ground && row.rewardType === 'none' ? <span className="muted">无产物</span> : <input aria-label={`${ground ? '钓获名称' : '产物名称'} ${index + 1}`} list={row.rewardType === 'wum' ? undefined : 'item-names'} value={string(row.item)} onChange={(event) => change([index, 'item'], event.target.value)} />}</td>
        <td><select aria-label={`${ground ? '钓获' : '产物'}类别 ${index + 1}`} value={string(row.rewardType) || 'item'} onChange={(event) => {
          if (ground) { const next = { ...row }; if (event.target.value === 'item') delete next.rewardType; else next.rewardType = 'wum'; change([index], next); }
          else {
            const kind = event.target.value as 'item' | 'currency' | 'none';
            if (kind === 'none' && (row.item !== undefined || row.minQuantity !== undefined || row.maxQuantity !== undefined) && !window.confirm('改为无产物会移除该行名称和数量，保留概率。继续？')) return;
            change([index], changeProductKind(row, kind));
          }
        }}><option value="item">物品</option>{ground ? <option value="wum">WUM</option> : <><option value="currency">货币</option><option value="none">无产物</option></>}</select></td>
        <td>{ground ? <><select aria-label={`取得方式 ${index + 1}`} value={catchRoute(row)} onChange={(event) => {
          const route = event.target.value as 'ordinary' | 'branch' | 'both';
          if (route === 'ordinary' && row.smallToBigBaits !== undefined && !window.confirm('仅保留普通钓获会移除该行全部对应饵。继续？')) return;
          change([index], changeCatchRoute(row, route));
        }}><option value="ordinary">普通钓获</option><option value="branch">以小钓大</option><option value="both">普通钓获＋以小钓大</option></select><Baits row={row} index={index} change={change} /></> : <div className="drop-probability"><select aria-label={`分解概率状态 ${index + 1}`} value={string(row.probabilityStatus)} onChange={(event) => change([index], changeProbabilityStatus(row, event.target.value as 'known' | 'unknown'))}><option value="known">已知</option><option value="unknown">未知</option></select>{row.probabilityStatus === 'known' && <div className="drop-percentage"><input aria-label={`分解百分比 ${index + 1}`} type="number" min="0" max="100" step="any" value={typeof row.probability === 'number' ? Number((row.probability * 100).toPrecision(12)) : ''} onChange={(event) => change([index, 'probability'], event.target.value === '' ? undefined : Number((Number(event.target.value) / 100).toPrecision(12)))} /><span aria-hidden="true">%</span></div>}</div>}</td>
        {!ground && <><td>{row.rewardType !== 'none' && <Quantity label={`最小数量 ${index + 1}`} value={row.minQuantity} change={(next) => change([index, 'minQuantity'], next)} />}</td><td>{row.rewardType !== 'none' && <Quantity label={`最大数量 ${index + 1}`} value={row.maxQuantity} change={(next) => change([index, 'maxQuantity'], next)} />}</td></>}
        <td><button className="icon-button" aria-label={`移除${ground ? '钓获' : '分解产物'} ${index + 1}`} onClick={() => change([index], undefined)}>×</button></td>
      </tr> : <tr key={index}><td colSpan={ground ? 4 : 6} className="error">行结构无效，请在JSON中修正</td></tr>)}
    </tbody></table></div>
    <button type="button" onClick={() => change([], [...value, ground ? { item: '' } : { item: '', probabilityStatus: 'unknown' }])}>{ground ? '添加钓获' : '添加分解产物'}</button>
  </div>;
}
