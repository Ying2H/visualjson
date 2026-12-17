import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, RequestError } from './api.js';
import { discardDraft, downloadDraft, DraftChanged, readDraft, TAB_ID, writeDraft } from './storage.js';
import { importDraft } from '../shared/draft.js';
import { editText, equal, parseJson, reconcileText, renameRecord } from '../shared/json.js';
import { mergeDocuments, resolveConflicts, type Conflict } from '../shared/merge.js';
import { isObject, PAGES, SITE, type Draft, type Identity, type Json, type JsonObject, type LoginField, type PageId, type Path, type Snapshot } from '../shared/model.js';
import { validateText, validationErrors } from '../shared/schema.js';
import { fishingEntries, type FishingSection } from '../shared/fishing.js';
import { EntryEditor } from './components/Editors.js';
import { GameScanDialog, GameScanSettings, readGameScanSettings } from './components/GameScanDialog.js';
import { Modal } from './components/Modal.js';

const SourceEditor = lazy(() => import('./components/SourceEditor.js'));
const DiffView = lazy(() => import('./components/DiffView.js'));
interface DocumentState { base: Snapshot; text: string; lastValid: string; version: number; saved: string; stale?: boolean }
type Documents = Partial<Record<PageId, DocumentState>>;
type Operation = 'add' | 'copy' | 'rename' | 'delete';
interface Review { id: PageId; remote: Snapshot; text: string; conflicts: Conflict[] }
interface SyncReview extends Review { before: DocumentState }
interface SyncProblem { message: string; review?: SyncReview }
type SyncProblems = Partial<Record<PageId, SyncProblem>>;
interface PublishResult { id: PageId; status: string }
const startupSyncKey = 'visualjson-startup-sync';
const message = (error: unknown) => error instanceof Error ? error.message : '操作失败';
const pageLabel = (id: PageId) => PAGES.find((page) => page.id === id)!.label;

function draftOf(id: PageId, document: DocumentState, owner: string | null): Draft {
  return { formatVersion: 1, site: SITE, owner, id, base: document.base, text: document.text, lastValidText: document.lastValid, updatedAt: new Date().toISOString(), generation: '', writer: TAB_ID };
}
function makeState(base: Snapshot, draft?: Draft): DocumentState {
  const text = draft?.text ?? base.text;
  let lastValid = text;
  try { parseJson(text); } catch { lastValid = draft?.lastValidText ?? draft?.base.text ?? base.text; }
  return { base: draft?.base ?? base, text, lastValid, version: 0, saved: draft ? '已恢复草稿' : '无本地更改' };
}

async function reviewDraft(id: PageId, document: DocumentState, remote: Snapshot, sourceText: string): Promise<Review> {
  if (remote.pageid !== document.base.pageid) throw new Error('线上页面已重建或移动，请核对草稿');
  const local = validateText(id, document.text);
  const sameRevision = remote.revid === document.base.revid;
  const verifiedBase = sameRevision ? remote : await api.revision(id, document.base.revid);
  const base = parseJson(verifiedBase.text);
  if (verifiedBase.pageid !== document.base.pageid || verifiedBase.revid !== document.base.revid || !equal(base, parseJson(document.base.text))) throw new Error('草稿基准内容与 Wiki 修订不一致，不能自动合并；请导出后检查草稿');
  const { merged, conflicts } = mergeDocuments(base, local, validateText(id, remote.text));
  return { id, remote, text: sameRevision ? document.text : reconcileText(sourceText, merged), conflicts };
}

function ConflictChoices({ conflicts, choices, onChoose }: { conflicts: Conflict[]; choices: Record<string, 'local' | 'remote'>; onChoose: (key: string, side: 'local' | 'remote') => void }) {
  return conflicts.map((conflict) => {
    const key = JSON.stringify(conflict.path);
    return <div className="conflict" key={key}>
      <h3>{conflict.path.join(' / ')}</h3>
      <div className="conflict-options">{(['local', 'remote'] as const).map((side) => <button key={side} className={choices[key] === side ? 'chosen' : ''}
        aria-pressed={choices[key] === side} onClick={() => onChoose(key, side)}><strong>{side === 'local' ? '我的修改' : '线上修改'}</strong>
        <pre>{conflict[side].present ? JSON.stringify(conflict[side].value, null, 2).slice(0, 2200) : '删除'}</pre></button>)}</div>
      <details><summary>基准内容</summary><pre>{conflict.base.present ? JSON.stringify(conflict.base.value, null, 2).slice(0, 2200) : '原来不存在'}</pre></details>
    </div>;
  });
}

function LoginPanel({ onLogged }: { onLogged: () => Promise<void> }) {
  const [fields, setFields] = useState<Record<string, string | boolean>>({ username: '', password: '' });
  const [requirements, setRequirements] = useState<LoginField[]>([{ name: 'username', type: 'string', label: '用户名', optional: false }, { name: 'password', type: 'password', label: '密码', optional: false }]);
  const [remember, setRemember] = useState(true);
  const [continuing, setContinuing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    const submitted = { ...fields };
    setFields((old) => Object.fromEntries(Object.entries(old).map(([key, value]) => [key, requirements.find((field) => field.name === key)?.type === 'password' ? '' : value])));
    try {
      const result = await api.login(submitted, remember, continuing);
      if (result.status === 'PASS') await onLogged();
      else if (result.status === 'UI') { setRequirements(result.fields ?? []); setFields({}); setContinuing(true); }
      else { setError(result.message ?? '登录失败'); setContinuing(false); }
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <form className="dialog-form" onSubmit={(event) => { void submit(event); }}>
    {requirements.map((field) => field.type === 'checkbox'
      ? <label className="checkbox" key={field.name}><input type="checkbox" checked={Boolean(fields[field.name])} onChange={(event) => setFields({ ...fields, [field.name]: event.target.checked })} />{field.label}</label>
      : <label className="field" key={field.name}><span>{field.label}</span><input name={field.name} type={field.type === 'password' ? 'password' : 'text'} autoComplete={field.name === 'username' ? 'username' : field.type === 'password' ? 'current-password' : 'off'} required={!field.optional} value={String(fields[field.name] ?? '')} onChange={(event) => setFields({ ...fields, [field.name]: event.target.value })} /></label>)}
    {!continuing && <label className="checkbox"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />记住登录<span className="muted">不保存密码</span></label>}
    {error && <p role="alert" className="error">{error}</p>}
    <footer className="dialog-actions"><button className="primary" disabled={busy}>{busy ? '登录中…' : continuing ? '继续认证' : '登录'}</button></footer>
  </form>;
}

export default function App() {
  const [identity, setIdentity] = useState<Identity & { demo?: boolean }>({ username: null, canEdit: false, remembered: false });
  const [documents, setDocuments] = useState<Documents>({});
  const documentsRef = useRef<Documents>({});
  const owner = useRef<string | null>(null);
  const generations = useRef<Partial<Record<PageId, string>>>({});
  const savedVersions = useRef<Partial<Record<PageId, number>>>({});
  const saveQueues = useRef<Partial<Record<PageId, Promise<void>>>>({});
  const discarding = useRef<PageId | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const [active, setActive] = useState<PageId>('locations');
  const [fishingSection, setFishingSection] = useState<FishingSection>('grounds');
  const [selected, setSelected] = useState<Partial<Record<PageId, string>>>({});
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<'form' | 'source'>('form');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncProblems, setSyncProblems] = useState<SyncProblems>({});
  const [syncReview, setSyncReview] = useState<SyncReview>();
  const [syncError, setSyncError] = useState('');
  const [modal, setModal] = useState<'login' | 'operation' | 'logout' | 'review' | 'syncReview' | 'selectPublish' | 'results' | 'restore' | 'transfer' | 'import' | 'discard' | 'scan' | 'settings' | null>(null);
  const [gameSettings, setGameSettings] = useState(readGameScanSettings);
  const [operation, setOperation] = useState<Operation>('add');
  const [newName, setNewName] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [choices, setChoices] = useState<Record<string, 'local' | 'remote'>>({});
  const [summary, setSummary] = useState('');
  const [publishSelection, setPublishSelection] = useState<PageId[]>([]);
  const [results, setResults] = useState<PublishResult[]>([]);
  const publication = useRef<{ ids: PageId[]; results: PublishResult[] }>({ ids: [], results: [] });
  const pendingTransfer = useRef<Documents>({});
  const imported = useRef<Draft | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const update = useCallback((callback: (previous: Documents) => Documents) => {
    const next = callback(documentsRef.current);
    documentsRef.current = next;
    setDocuments(next);
  }, []);

  const saveOne = useCallback((id: PageId): Promise<void> => {
    const next = (saveQueues.current[id] ?? Promise.resolve()).catch(() => undefined).then(async () => {
      const document = documentsRef.current[id];
      if (!document || document.version === savedVersions.current[id] || document.stale || discarding.current === id) return;
      const account = owner.current;
      try {
        const saved = await writeDraft(draftOf(id, document, account), generations.current[id]);
        if (account !== owner.current) return;
        generations.current[id] = saved.generation;
        savedVersions.current[id] = document.version;
        update((old) => old[id] ? { ...old, [id]: { ...old[id]!, saved: old[id]!.version === document.version ? '已暂存' : '暂存中…' } } : old);
        channel.current?.postMessage({ id, owner: account, generation: saved.generation, writer: TAB_ID });
      } catch (error) {
        update((old) => old[id] ? { ...old, [id]: { ...old[id]!, saved: '暂存失败', stale: error instanceof DraftChanged || old[id]!.stale } } : old);
        throw error;
      }
    });
    saveQueues.current[id] = next;
    return next;
  }, [update]);

  const flush = useCallback(async () => {
    if (PAGES.some(({ id }) => documentsRef.current[id]?.stale && documentsRef.current[id]!.version !== savedVersions.current[id])) throw new Error('存在未暂存的冲突草稿，请先导出并恢复最新草稿，再切换账号或重新读取');
    await Promise.all(PAGES.map((page) => saveOne(page.id)));
  }, [saveOne]);

  function checkSyncTarget(id: PageId, before: DocumentState | undefined, account: string | null) {
    const latest = documentsRef.current[id];
    if (latest?.stale) throw new Error('请先恢复其他标签页更新的草稿');
    if (owner.current !== account || latest?.version !== before?.version || latest?.base !== before?.base) throw new Error('草稿已变化，请重新同步');
  }

  async function applySync(id: PageId, before: DocumentState | undefined, remote: Snapshot, text: string, account: string | null) {
    checkSyncTarget(id, before, account);
    validateText(id, text);
    const persist = before && (generations.current[id] !== undefined || before.version !== savedVersions.current[id]);
    const version = persist ? before.version + 1 : 0;
    if (!persist) savedVersions.current[id] = version;
    update((old) => ({ ...old, [id]: { base: remote, text, lastValid: text, version, saved: persist ? '暂存中…' : '无本地更改' } }));
    if (persist) {
      await saveOne(id);
      if ((savedVersions.current[id] ?? 0) < version) throw new Error('草稿暂存未完成，请核对草稿后重新同步');
    }
  }

  async function syncPage(id: PageId, remote: Snapshot, account: string | null): Promise<SyncProblem | undefined> {
    const before = documentsRef.current[id];
    if (before?.base.pageid === remote.pageid && before.base.revid === remote.revid) return;
    checkSyncTarget(id, before, account);
    let text = remote.text;
    if (before && before.text !== before.base.text) {
      const review = await reviewDraft(id, before, remote, before.text);
      checkSyncTarget(id, before, account);
      if (review.conflicts.length) return { message: `${review.conflicts.length} 处冲突需要处理`, review: { ...review, before } };
      text = review.text;
    }
    await applySync(id, before, remote, text, account);
  }

  async function loadPages(account: string | null, startupSync = false) {
    setLoading(true); owner.current = account;
    generations.current = {}; savedVersions.current = {};
    update(() => ({})); setSyncProblems({});
    let failures = 0;
    let complete = true;
    const problems: SyncProblems = {};
    await Promise.all(PAGES.map(async ({ id }) => {
      try {
        let stored: Draft | undefined;
        try { stored = await readDraft(account, id); }
        catch { complete = false; setNotice('本地草稿存储不可用，仍可读取线上数据；请使用导出备份'); }
        let remote: Snapshot | undefined;
        try { remote = await api.page(id); }
        catch (error) {
          if (!stored) throw error;
          complete = false;
          setNotice('Wiki 无法连接，已恢复本地草稿；发布前将重新核验线上版本');
        }
        if (owner.current !== account) return;
        generations.current[id] = stored?.generation;
        savedVersions.current[id] = 0;
        update((old) => ({ ...old, [id]: makeState(remote ?? stored!.base, stored) }));
        if (startupSync && remote) {
          try {
            const problem = await syncPage(id, remote, account);
            if (problem) problems[id] = problem;
          } catch (error) { problems[id] = { message: message(error) }; }
        }
      } catch (error) { failures++; problems[id] = { message: message(error) }; }
    }));
    setSyncProblems(problems);
    setLoading(false);
    if (failures === PAGES.length) setNotice('无法加载数据。请检查网络后点击同步。');
    return complete && !Object.keys(problems).length;
  }

  useEffect(() => {
    let alive = true;
    void api.session().then(async (session) => {
      if (!alive) return;
      setIdentity(session);
      if (session.notice) setNotice(session.notice);
      let startupSync = true;
      try { startupSync = localStorage.getItem(startupSyncKey) !== session.instanceId; } catch { /* Sync when browser storage is unavailable. */ }
      if (await loadPages(session.username, startupSync) && startupSync) {
        try { localStorage.setItem(startupSyncKey, session.instanceId); } catch { /* A later load may sync again. */ }
      }
    }).catch((error) => { setLoading(false); setNotice(message(error)); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const broadcast = new BroadcastChannel('visualjson-drafts-v1'); channel.current = broadcast;
    broadcast.onmessage = (event) => {
      const value = event.data;
      if (value?.writer === TAB_ID || value?.owner !== owner.current || !PAGES.some((p) => p.id === value?.id)) return;
      const id = value.id as PageId;
      if (value.generation !== generations.current[id]) update((old) => old[id] ? { ...old, [id]: { ...old[id]!, stale: true, saved: '草稿已在其他标签页更改' } } : old);
    };
    return () => { broadcast.close(); channel.current = null; };
  }, [update]);

  useEffect(() => {
    const timers = PAGES.flatMap(({ id }) => {
      const document = documents[id];
      if (!document || document.stale || document.version === savedVersions.current[id]) return [];
      return [window.setTimeout(() => { void saveOne(id).catch((error) => setNotice(message(error))); }, 450)];
    });
    return () => timers.forEach(window.clearTimeout);
  }, [documents, saveOne]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (PAGES.some(({ id }) => documentsRef.current[id] && documentsRef.current[id]!.version !== savedVersions.current[id])) event.preventDefault();
    };
    const hide = () => { if (document.visibilityState === 'hidden') void flush().catch(() => undefined); };
    window.addEventListener('beforeunload', warn); document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('visibilitychange', hide); };
  }, [flush]);

  const current = documents[active];
  const parsed = useMemo(() => {
    if (!current) return { value: {} as JsonObject, syntax: '', issues: [] as string[] };
    let syntax = '';
    try { parseJson(current.text); } catch (error) { syntax = message(error); }
    const value = parseJson(current.lastValid);
    return { value, syntax, issues: syntax ? [] : validationErrors(active, value) };
  }, [current?.text, current?.lastValid, active]);
  const entries = useMemo(() => active === 'fishing' ? fishingEntries(parsed.value, fishingSection) : active === 'drops'
    ? (Array.isArray(parsed.value.pools) ? parsed.value.pools.map((value, index) => ({ key: String(index), name: isObject(value) ? String(value.name ?? '') : `无效条目 ${index + 1}`, value, path: ['pools', index] as Path })) : [])
    : (isObject(parsed.value.records) ? Object.entries(parsed.value.records).map(([key, value]) => ({ key, name: key, value, path: ['records', key] as Path })) : []), [active, parsed.value, fishingSection]);
  const chosen = entries.find((entry) => entry.key === selected[active]) ?? entries[0];
  const visible = entries.filter((entry) => entry.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const dirtyPages = PAGES.filter(({ id }) => documents[id] && documents[id]!.text !== documents[id]!.base.text).map(({ id }) => id);
  const itemNames = useMemo(() => {
    const names = new Set<string>();
    for (const [id, state] of Object.entries(documents)) {
      if (!state || id === 'locations') continue;
      const value = parseJson(state.lastValid);
      if (isObject(value.records)) Object.keys(value.records).forEach((name) => names.add(name));
      if (Array.isArray(value.pools)) for (const pool of value.pools) if (isObject(pool) && Array.isArray(pool.drops)) for (const drop of pool.drops) if (isObject(drop) && typeof drop.item === 'string') names.add(drop.item);
      if (id === 'fishing') {
        if (isObject(value.disassembly)) Object.keys(value.disassembly).forEach((name) => names.add(name));
        for (const section of ['grounds', 'disassembly'] as const) for (const entry of fishingEntries(value, section)) if (Array.isArray(entry.value)) for (const row of entry.value) if (isObject(row)) {
          if ((!row.rewardType || row.rewardType === 'item') && typeof row.item === 'string') names.add(row.item);
          if (Array.isArray(row.smallToBigBaits)) for (const bait of row.smallToBigBaits) if (typeof bait === 'string') names.add(bait);
        }
      }
    }
    return [...names].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [documents]);
  const references = useMemo(() => {
    if (!chosen) return [];
    const matches: string[] = [];
    function contains(value: Json): boolean {
      if (typeof value === 'string') return value === chosen!.name;
      if (Array.isArray(value)) return value.some(contains);
      return isObject(value) && Object.entries(value).some(([key, child]) => key === chosen!.name || contains(child));
    }
    for (const { id, label } of PAGES) if ((id !== active || id === 'fishing') && documents[id]) {
      const root = parseJson(documents[id]!.lastValid);
      if (isObject(root.records)) for (const [name, value] of Object.entries(root.records)) if (name === chosen.name || contains(value)) matches.push(`${label} · ${name}`);
      if (Array.isArray(root.pools)) for (const pool of root.pools) if (isObject(pool) && (pool.name === chosen.name || contains(pool.drops))) matches.push(`${label} · ${pool.name}`);
      if (id === 'fishing') for (const section of ['grounds', 'disassembly'] as const) for (const entry of fishingEntries(root, section)) {
        if (id === active && entry.key === chosen.key) continue;
        if (entry.name === chosen.name || contains(entry.value)) matches.push(`钓鱼 · ${section === 'grounds' ? '钓场' : '分解'} · ${entry.name}`);
      }
    }
    return matches;
  }, [chosen?.name, chosen?.key, active, documents]);

  function changeText(id: PageId, text: string) {
    update((old) => {
      const state = old[id]; if (!state || state.stale || discarding.current === id || state.text === text) return old;
      let lastValid = state.lastValid;
      try { parseJson(text); lastValid = text; } catch { /* Keep the last valid form while retaining invalid raw input. */ }
      return { ...old, [id]: { ...state, text, lastValid, version: state.version + 1, saved: '暂存中…' } };
    });
  }
  function changeEntry(path: Path, value: Json | undefined) {
    if (!chosen || !current || parsed.syntax) return;
    try { changeText(active, editText(current.text, [...chosen.path, ...path], value)); } catch (error) { setNotice(message(error)); }
  }
  function applyGameChanges(expected: string, text: string, name: string) {
    const items = documentsRef.current.items;
    if (!items || items.stale || items.text !== expected || owner.current !== identity.username) throw new Error('物品草稿或账号已变化，请重新核对');
    changeText('items', text);
    setActive('items'); setMode('form'); setSearch('');
    setSelected((old) => ({ ...old, items: name }));
  }
  function startOperation(next: Operation) {
    setOperation(next); setNewName(next === 'copy' ? `${chosen?.name ?? ''}（副本）` : next === 'rename' ? chosen?.name ?? '' : ''); setNotice(''); setModal('operation');
  }
  function performOperation(event: FormEvent) {
    event.preventDefault(); if (!current) return;
    try {
      let text = current.text;
      if (operation === 'delete') { if (chosen) text = editText(text, chosen.path, undefined); }
      else {
        if (!newName.trim()) throw new Error('名称不能为空');
        if (entries.some((entry) => entry.name === newName && (operation !== 'rename' || entry.key !== chosen?.key))) throw new Error('名称已存在');
        if (operation === 'rename' && chosen) text = active === 'drops' ? editText(text, [...chosen.path, 'name'], newName) : renameRecord(text, chosen.name, newName, active === 'fishing' ? fishingSection : 'records');
        else {
          const defaults: Record<PageId, Json> = { locations: { cost: 0, hours: 0, descriptions: {} }, recipes: { 配方: [1, ['', 1]], 信息: '', 类别: 'item' }, drops: { name: newName, kind: 'travel', drops: [] }, items: {}, shops: '能', fishing: fishingSection === 'grounds' ? [] : [{ item: '', probabilityStatus: 'unknown' }] };
          const value = operation === 'copy' && chosen ? structuredClone(chosen.value) : defaults[active];
          if (active === 'drops') {
            if (!isObject(value)) throw new Error('掉落池结构无效');
            text = editText(text, ['pools'], [...(Array.isArray(parsed.value.pools) ? parsed.value.pools : []), { ...value, name: newName }]);
          } else text = editText(text, [active === 'fishing' ? fishingSection : 'records', newName], value);
        }
      }
      changeText(active, text);
      setSelected((old) => ({ ...old, [active]: operation === 'delete' ? '' : active === 'fishing' ? JSON.stringify([fishingSection, newName]) : active === 'drops' ? operation === 'rename' ? chosen?.key : String(entries.length) : newName }));
      setSearch(''); setModal(null);
    } catch (error) { setNotice(message(error)); }
  }

  async function synchronize(ids = PAGES.map(({ id }) => id)) {
    setSyncing(true); setNotice('');
    try {
      const session = await api.session();
      if (session.username !== owner.current) {
        await flush();
        setIdentity(session);
        await loadPages(session.username, true);
        return;
      }
      setIdentity(session);
      const updates = await Promise.all(ids.map(async (id): Promise<[PageId, SyncProblem | undefined]> => {
        try { return [id, await syncPage(id, await api.page(id), session.username)]; }
        catch (error) { return [id, { message: message(error) }]; }
      }));
      setSyncProblems((old) => ({ ...old, ...Object.fromEntries(updates) }));
    } catch (error) { setNotice(message(error)); } finally { setSyncing(false); }
  }

  async function resolveSync() {
    if (!syncReview) return;
    setBusy(true); setSyncError('');
    try {
      const { id, before, remote, text, conflicts } = syncReview;
      await applySync(id, before, remote, resolveConflicts(text, conflicts, choices), owner.current);
      setSyncProblems((old) => ({ ...old, [id]: undefined }));
      setModal(null);
    } catch (error) { setSyncError(message(error)); }
    finally { setBusy(false); }
  }

  async function discardCurrent() {
    const id = active, account = owner.current, before = documentsRef.current[id];
    if (!before || discarding.current) return;
    discarding.current = id; setBusy(true); setNotice('');
    try {
      // Prevent in-flight autosaves from restoring the discarded draft after deletion.
      await saveQueues.current[id]?.catch(() => undefined);
      const remote = await api.page(id);
      if (owner.current !== account || documentsRef.current[id]?.version !== before.version) throw new Error('账号或当前内容已变化，未放弃草稿');
      validateText(id, remote.text);
      await discardDraft(account, id, generations.current[id]);
      delete generations.current[id]; savedVersions.current[id] = 0;
      const restored = makeState(remote);
      update((old) => ({ ...old, [id]: restored }));
      setSyncProblems((old) => ({ ...old, [id]: undefined }));
      channel.current?.postMessage({ id, owner: account, generation: undefined, writer: TAB_ID });
      setModal(null); setNotice(`已放弃${pageLabel(id)}草稿，恢复线上修订 ${remote.revid}`);
    } catch (error) { setNotice(`${message(error)}；当前草稿已保留`); }
    finally {
      discarding.current = null; setBusy(false);
      void saveOne(id).catch((error) => setNotice(message(error)));
    }
  }

  async function onLogged() {
    await flush();
    const oldOwner = owner.current;
    const anonymous = oldOwner === null ? Object.fromEntries(Object.entries(documentsRef.current).filter(([, state]) => state && state.text !== state.base.text)) : {};
    const session = await api.session(); setIdentity(session); setModal(null);
    if (session.notice) setNotice(session.notice);
    await loadPages(session.username);
    if (Object.keys(anonymous).length) { pendingTransfer.current = anonymous; setModal('transfer'); }
  }

  function adopt(states: Documents) {
    for (const [id, state] of Object.entries(states) as [PageId, DocumentState][]) {
      const existing = documentsRef.current[id];
      if (existing && existing.text !== existing.base.text) { setNotice(`${pageLabel(id)}已有当前账号草稿，请先导出或处理后再导入`); return; }
    }
    update((old) => ({ ...old, ...Object.fromEntries(Object.entries(states).map(([id, state]) => [id, { ...state!, version: (old[id as PageId]?.version ?? 0) + 1, stale: false, saved: '暂存中…' }])) }));
    setModal(null);
  }

  async function finishPublication(error?: unknown) {
    if (error) {
      const id = publication.current.ids[0];
      publication.current.results.push({ id, status: message(error) });
      for (const remaining of publication.current.ids.slice(1)) publication.current.results.push({ id: remaining, status: '未提交，草稿已保留' });
    }
    setResults([...publication.current.results]); publication.current.ids = []; setModal('results');
  }
  async function prepare(id: PageId) {
    setBusy(true); setNotice('');
    try {
      await saveOne(id);
      const document = documentsRef.current[id]!;
      if (document.stale) throw new Error('请先处理其他标签页的草稿更新');
      const remote = await api.page(id);
      setReview(await reviewDraft(id, document, remote, remote.text)); setChoices({}); setSummary(''); setModal('review');
    } catch (error) { await finishPublication(error); } finally { setBusy(false); }
  }
  function beginPublish(ids: PageId[]) {
    if (!identity.username) { setModal('login'); return; }
    publication.current = { ids: [...ids], results: [] };
    if (ids[0]) void prepare(ids[0]);
  }
  const openReview = modal === 'syncReview' ? syncReview : review;
  const resolvedText = useMemo(() => {
    if (!openReview) return '';
    try { return resolveConflicts(openReview.text, openReview.conflicts, choices); } catch { return openReview.text; }
  }, [openReview, choices]);
  const unresolved = openReview?.conflicts.some(({ path }) => !choices[JSON.stringify(path)]);
  const chooseConflict = (key: string, side: 'local' | 'remote') => setChoices((old) => ({ ...old, [key]: side }));
  async function publish() {
    if (!review || !identity.username) return;
    setBusy(true);
    try {
      if (review.conflicts.some((conflict) => !choices[JSON.stringify(conflict.path)])) throw new Error('请解决全部冲突');
      const text = resolveConflicts(review.text, review.conflicts, choices);
      validateText(review.id, text);
      const before = documentsRef.current[review.id]!;
      const saved = await api.publish({ id: review.id, owner: identity.username, expectedPageid: review.remote.pageid, expectedRevid: review.remote.revid, starttimestamp: before.base.fetchedAt, text, summary });
      update((old) => {
        const existing = old[review.id]!;
        // Retain any newer local edits that appeared while the request was in flight.
        return { ...old, [review.id]: { ...existing, base: saved, text: existing.text === before.text ? saved.text : existing.text, lastValid: existing.text === before.text ? saved.text : existing.lastValid, version: existing.version + 1, saved: '暂存中…' } };
      });
      await saveOne(review.id);
      setSyncProblems((old) => ({ ...old, [review.id]: undefined }));
      publication.current.results.push({ id: review.id, status: `已发布 · 修订 ${saved.revid}` });
      publication.current.ids.shift();
      if (publication.current.ids[0]) await prepare(publication.current.ids[0]); else await finishPublication();
    } catch (error) { await finishPublication(error); } finally { setBusy(false); }
  }

  const syncingReview = modal === 'syncReview';
  return <div className="app-shell">
    <header className="app-header"><div className="brand">VisualJSON<span>Wymbot</span>{identity.demo && <small className="demo-tag">离线演示</small>}</div><div className="header-actions"><button className="quiet" disabled={busy || syncing} onClick={() => setModal('settings')}>设置</button><button className="quiet account-button" disabled={busy || loading || syncing} onClick={() => setModal(identity.username ? 'logout' : 'login')}>{identity.username ?? '登录'}</button><button disabled={busy || loading || syncing} onClick={() => { void synchronize(); }}>{syncing ? '同步中…' : '同步'}</button><button disabled={busy || loading || syncing} onClick={() => setModal('scan')}>扫描</button><button className="primary" disabled={busy || loading || syncing || !dirtyPages.length} onClick={() => {
      if (!identity.username) { setModal('login'); return; }
      if (dirtyPages.length > 1) { setPublishSelection(dirtyPages.includes(active) ? [active] : [dirtyPages[0]]); setModal('selectPublish'); } else beginPublish(dirtyPages);
    }}>{busy ? '处理中…' : '发布'}</button></div></header>
    <nav className="page-tabs" aria-label="数据页面">{PAGES.map((page) => <button key={page.id} className={active === page.id ? 'active' : ''} aria-current={active === page.id ? 'page' : undefined} onClick={() => { setActive(page.id); setSearch(''); }}>{page.label}{dirtyPages.includes(page.id) && <span className="dirty-dot" aria-label="有本地更改" />}</button>)}</nav>
    {notice && <div className="notice" role="status"><span>{notice}</span><button className="icon-button" aria-label="关闭提示" onClick={() => setNotice('')}>×</button></div>}
    {PAGES.some(({ id }) => syncProblems[id]) && <ul className="notice sync-notice" aria-label="同步待处理" aria-live="polite">
      {PAGES.map(({ id, label }) => {
        const problem = syncProblems[id];
        if (!problem) return null;
        return <li key={id}><span>{label} · {problem.message}</span>{problem.review &&
          <button className="quiet" disabled={busy || syncing} aria-label={`处理${label}冲突`} onClick={() => {
            setSyncReview(problem.review); setChoices({}); setSyncError(''); setModal('syncReview'); setActive(id); setSearch('');
          }}>处理冲突</button>}</li>;
      })}
    </ul>}
    <main className="workspace">
      <aside className="entry-sidebar">
        {active === 'fishing' && <div className="segmented fishing-sections" role="group" aria-label="钓鱼数据分类">{(['grounds', 'disassembly'] as const).map((section) => <button key={section} className={fishingSection === section ? 'active' : ''} aria-pressed={fishingSection === section} onClick={() => { setFishingSection(section); setSearch(''); }}>{section === 'grounds' ? '钓场' : '分解'}</button>)}</div>}
        <div className="search-row"><input placeholder="搜索条目" aria-label="搜索条目" value={search} onChange={(event) => setSearch(event.target.value)} /><button className="icon-button add-button" aria-label="新增条目" disabled={!current || Boolean(parsed.syntax) || current.stale} onClick={() => startOperation('add')}>+</button></div><div className="entry-list" aria-label="条目列表">{visible.map((entry) => <button key={entry.key} className={chosen?.key === entry.key ? 'selected' : ''} onClick={() => setSelected({ ...selected, [active]: entry.key })}>{entry.name}</button>)}{!visible.length && <p className="empty-list">{loading ? '加载中…' : search ? '无匹配条目' : '暂无条目'}</p>}</div><footer className="sidebar-footer"><span>{entries.length} 条</span><button className="quiet" disabled={busy || loading || syncing} onClick={() => { void synchronize([active]); }}>重新读取</button></footer></aside>
      <section className="editor-panel">
        <div className="editor-toolbar"><div className="segmented"><button className={mode === 'form' ? 'active' : ''} onClick={() => setMode('form')}>表单</button><button className={mode === 'source' ? 'active' : ''} onClick={() => setMode('source')}>JSON</button></div><div className="draft-actions"><button className="quiet" disabled={loading || syncing} onClick={() => fileInput.current?.click()}>导入</button><button className="quiet" disabled={!current} onClick={() => { if (current) { try { downloadDraft(draftOf(active, current, owner.current)); } catch (error) { setNotice(message(error)); } } }}>导出草稿</button><button className="quiet" disabled={!current || busy || loading || syncing} onClick={() => { setNotice(''); setModal('discard'); }}>放弃草稿</button></div></div>
        {current?.stale && <div className="inline-notice" role="alert">其他标签页已更新草稿。请先导出当前内容，再<button className="quiet" onClick={() => setModal('restore')}>恢复最新草稿</button>。</div>}
        {parsed.syntax && <div className="inline-notice error" role="alert">{parsed.syntax}</div>}
        {parsed.issues.length > 0 && <details className="validation-details"><summary>{parsed.issues.length} 项数据需要检查</summary><ul>{parsed.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></details>}
        <div className="editor-content">{!current ? <div className="empty-editor">{loading ? '正在读取 Wiki…' : '读取失败，请重新读取'}</div> : mode === 'source'
          ? <Suspense fallback={<p className="muted">加载编辑器…</p>}><SourceEditor text={current.text} readOnly={current.stale} onChange={(text) => { if (!current.stale) changeText(active, text); }} /></Suspense>
          : chosen ? <><div className="entry-heading"><h1>{chosen.name}</h1><details className="more-menu" key={`${active}:${chosen.key}`}><summary aria-label="条目操作">•••</summary><div><button disabled={Boolean(parsed.syntax) || current.stale} onClick={() => startOperation('copy')}>复制</button><button disabled={Boolean(parsed.syntax) || current.stale} onClick={() => startOperation('rename')}>改名</button><button disabled={Boolean(parsed.syntax) || current.stale} className="danger" onClick={() => startOperation('delete')}>删除</button></div></details></div><fieldset disabled={Boolean(parsed.syntax) || current.stale}><EntryEditor key={`${active}:${chosen.key}`} id={active} value={chosen.value} change={changeEntry} fishingSection={fishingSection} version={typeof parsed.value.schemaVersion === 'number' ? parsed.value.schemaVersion : undefined} onShowSource={() => setMode('source')} /></fieldset>{references.length > 0 && <details className="section-details references"><summary>相关条目 · {references.length}</summary><ul>{references.map((reference, index) => <li key={index}>{reference}</li>)}</ul></details>}</>
          : <div className="empty-editor"><button onClick={() => startOperation('add')}>新增条目</button></div>}</div>
        <footer className="editor-footer"><span aria-live="polite">{current?.saved ?? ''}</span>{current && <a href={`${SITE}/index.php?title=${encodeURIComponent(current.base.title)}&oldid=${current.base.revid}`} target="_blank" rel="noreferrer">基准修订 {current.base.revid}</a>}</footer>
      </section>
    </main>
    <datalist id="item-names">{itemNames.map((name) => <option key={name} value={name} />)}</datalist>
    {modal === 'scan' && <GameScanDialog username={identity.username} settings={gameSettings} itemText={documents.items?.text} itemStale={documents.items?.stale}
      onApply={applyGameChanges} onClose={() => setModal(null)} onLogin={() => setModal('login')} />}
    {modal === 'settings' && <GameScanSettings settings={gameSettings} onClose={() => setModal(null)} onSave={(value, persisted) => {
      setGameSettings(value); setModal(null); setNotice(persisted ? '已保存扫描设置' : '本地设置存储不可用，设置仅应用于当前页面');
    }} />}
    <input ref={fileInput} type="file" accept=".json" hidden onChange={(event) => {
      const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
      if (file.size > 16 * 1024 * 1024) { setNotice('草稿超过 16 MiB'); return; }
      void file.text().then((text) => { const draft = importDraft(text); if (draft.owner !== null && draft.owner !== owner.current) throw new Error(`草稿属于 ${draft.owner}，请先登录对应账号`); imported.current = draft; setModal('import'); }).catch((error) => setNotice(message(error)));
    }} />

    {modal === 'login' && <Modal title="登录 Wiki" onClose={() => setModal(null)}><LoginPanel onLogged={onLogged} /></Modal>}
    {modal === 'discard' && <Modal title={`放弃${pageLabel(active)}草稿`} onClose={() => { if (!busy) setModal(null); }}><p>将丢弃当前页面的全部本地更改，并重新读取线上内容。其他页面草稿不受影响；需要保留时请先导出。</p>{notice && <p className="error" role="alert">{notice}</p>}<footer className="dialog-actions"><button type="button" disabled={busy} onClick={() => setModal(null)}>取消</button><button type="button" className="primary" disabled={busy} onClick={() => { void discardCurrent(); }}>{busy ? '正在读取…' : '放弃并重新读取'}</button></footer></Modal>}
    {modal === 'logout' && <Modal title="退出登录" onClose={() => setModal(null)}><p>将清理记住的登录。当前账号草稿保留在本机。</p><footer className="dialog-actions"><button onClick={() => setModal(null)}>取消</button><button disabled={busy} className="primary" onClick={() => {
      setBusy(true); void flush().then(() => api.logout()).then(async (result) => { const session = await api.session(); setIdentity(session); setModal(null); setNotice(result.notice ?? '已退出登录'); await loadPages(null); }).catch((error) => setNotice(message(error))).finally(() => setBusy(false));
    }}>退出并忘记登录</button></footer></Modal>}
    {modal === 'operation' && <Modal title={{ add: '新增条目', copy: '复制条目', rename: '条目改名', delete: '删除条目' }[operation]} onClose={() => setModal(null)}><form className="dialog-form" onSubmit={performOperation}>{operation === 'delete' ? <p>删除“{chosen?.name}”？此操作仅修改本地草稿。</p> : <label className="field"><span>名称</span><input autoFocus required value={newName} onChange={(event) => setNewName(event.target.value)} /></label>}{(operation === 'delete' || operation === 'rename') && references.length > 0 && <p className="muted">发现 {references.length} 处关联，其他页面不会自动修改。</p>}{notice && <p className="error" role="alert">{notice}</p>}<footer className="dialog-actions"><button type="button" onClick={() => setModal(null)}>取消</button><button className={operation === 'delete' ? 'danger' : 'primary'}>{operation === 'delete' ? '删除' : '确定'}</button></footer></form></Modal>}
    {modal === 'restore' && <Modal title="恢复最新草稿" onClose={() => setModal(null)}><p>将替换当前标签页内容。请先导出尚未暂存的更改。</p><footer className="dialog-actions"><button onClick={() => setModal(null)}>取消</button><button className="primary" onClick={() => {
      void readDraft(owner.current, active).then((draft) => { if (!draft || !current) throw new Error('没有可恢复的草稿'); generations.current[active] = draft.generation; savedVersions.current[active] = 0; update((old) => ({ ...old, [active]: makeState(current.base, draft) })); setModal(null); }).catch((error) => setNotice(message(error)));
    }}>恢复最新草稿</button></footer></Modal>}
    {modal === 'transfer' && <Modal title="转入未登录草稿" onClose={() => setModal(null)}><p>将刚才的未登录更改转入 {identity.username}？原未登录草稿仍保留。</p><footer className="dialog-actions"><button onClick={() => setModal(null)}>只切换账号</button><button className="primary" onClick={() => adopt(pendingTransfer.current)}>转入当前账号</button></footer></Modal>}
    {modal === 'import' && imported.current && <Modal title="导入草稿" onClose={() => setModal(null)}><p>导入 {pageLabel(imported.current.id)} 草稿{imported.current.owner === null && identity.username ? `并归属 ${identity.username}` : ''}？已有本地修改不会自动覆盖。</p><footer className="dialog-actions"><button onClick={() => setModal(null)}>取消</button><button className="primary" onClick={() => { const draft = imported.current!; adopt({ [draft.id]: makeState(draft.base, draft) }); setActive(draft.id); }}>导入</button></footer></Modal>}
    {modal === 'selectPublish' && <Modal title="选择发布页面" onClose={() => setModal(null)}><div className="dialog-form">{dirtyPages.map((id) => <label key={id} className="checkbox"><input type="checkbox" checked={publishSelection.includes(id)} onChange={(event) => setPublishSelection((old) => event.target.checked ? [...old, id] : old.filter((value) => value !== id))} />{pageLabel(id)}</label>)}<small className="muted">逐页确认与发布，失败后停止，不回滚已成功的页面。</small><footer className="dialog-actions"><button onClick={() => setModal(null)}>取消</button><button className="primary" disabled={!publishSelection.length} onClick={() => beginPublish(publishSelection)}>查看差异</button></footer></div></Modal>}
    {(modal === 'review' || syncingReview) && openReview && <Modal title={`${syncingReview ? '同步冲突' : '发布'} · ${pageLabel(openReview.id)}`} wide
      onClose={() => { if (!busy) { if (!syncingReview) publication.current.ids = []; setModal(null); } }}>
      <div className="review-content">
        <ConflictChoices conflicts={openReview.conflicts} choices={choices} onChoose={chooseConflict} />
        <Suspense fallback={<p className="muted">加载差异…</p>}><DiffView before={openReview.remote.text} after={resolvedText} /></Suspense>
        {!syncingReview && <label className="field"><span>编辑摘要</span><input maxLength={500} placeholder="可选" value={summary} onChange={(event) => setSummary(event.target.value)} /></label>}
        {syncingReview && syncError && <p className="error" role="alert">{syncError}</p>}
      </div>
      <footer className="dialog-actions"><span className="muted">{!syncingReview && `${identity.username} · `}线上修订 {openReview.remote.revid}</span>
        <button disabled={busy} onClick={() => { if (!syncingReview) publication.current.ids = []; setModal(null); }}>{syncingReview ? '稍后处理' : '取消'}</button>
        <button className="primary" disabled={busy || unresolved} onClick={() => { void (syncingReview ? resolveSync() : publish()); }}>
          {syncingReview ? (busy ? '暂存中…' : '应用到本地草稿') : (busy ? '发布中…' : '确认发布')}
        </button>
      </footer>
    </Modal>}
    {modal === 'results' && <Modal title="发布结果" onClose={() => setModal(null)}><ul className="publish-results">{results.map((result) => <li key={result.id}><strong>{pageLabel(result.id)}</strong><span>{result.status}</span></li>)}</ul><footer className="dialog-actions"><button className="primary" onClick={() => setModal(null)}>完成</button></footer></Modal>}
  </div>;
}
