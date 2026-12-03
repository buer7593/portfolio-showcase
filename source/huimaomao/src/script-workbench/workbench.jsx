import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './workbench.css';
import { safeMediaUrl } from '../../public/creative-workspace-state.js';
import { withRequestDeadline } from '../../public/request-lifecycle.js';

const uid = () => globalThis.crypto?.randomUUID?.() || `sw-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const copy = (value) => JSON.parse(JSON.stringify(value));
const blank = () => ({ title: '未命名剧本', brief: '', outline: '', episodes: [], characters: [], locations: [], props: [], shotDrafts: [] });
const block = (type = 'action') => ({ id: uid(), type, character: '', text: '' });
const scene = (title = '新场次') => ({ id: uid(), title, blocks: [block()] });
const episode = (title = '新分集') => ({ id: uid(), title, goal: '', hook: '', scenes: [scene('第 1 场')] });
const normalize = (value) => ({ ...blank(), ...value, episodes: value?.episodes || [], characters: value?.characters || [], locations: value?.locations || [], props: value?.props || [], shotDrafts: value?.shotDrafts || [] });
const fingerprint = (value) => JSON.stringify(value);
const dateLabel = (value) => value ? new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const typeLabels = { action: '动作', dialogue: '对白', narration: '旁白' };
const sectionLabels = { brief: '故事设定', outline: '总体大纲', episodes: '分集大纲', characters: '人物', locations: '场景', props: '道具', shotDrafts: '文字分镜', scene: '场次正文' };

async function request(url, body, signal) {
  const method = body === undefined ? 'GET' : 'POST';
  return withRequestDeadline(async (requestSignal) => {
  const response = await fetch(url, { credentials: 'same-origin', signal: requestSignal, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }) });
  let data;
  try { data = await response.json(); } catch { throw new Error(`服务响应无法读取（${response.status}），请重新读取服务端版本核对。`); }
  if (!response.ok || data.ok === false) {
    const error = new Error(data.error?.message || data.error || data.message || `请求失败（${response.status}）`);
    error.code = data.code || data.error?.code; error.status = response.status; throw error;
  }
  return data.data || data;
  }, { signal, method, timeoutMs: method === 'GET' ? 20_000 : 180_000 });
}

function Icon({ name, size = 18 }) {
  const paths = {
    plus: <path d="M12 5v14M5 12h14" />, close: <path d="m6 6 12 12M6 18 12-12" />,
    arrow: <path d="M5 12h14m-6-6 6 6-6 6" />, back: <path d="M19 12H5m6-6-6 6 6 6" />,
    book: <><path d="M4 4h7c2 0 3 1 3 2v15c0-2-2-3-4-3H4zM14 6c0-1 1-2 3-2h3v14h-3c-1 0-3 1-3 3" /></>,
    spark: <><path d="m12 3 2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6zM20 2v4M18 4h4" /></>,
    upload: <path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5" />,
    download: <path d="M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5" />,
    history: <><path d="M3 10a9 9 0 1 1 1 8M3 4v6h6M12 7v6l4 2" /></>,
    undo: <path d="M4 9h10a6 6 0 0 1 0 12M9 4 4 9l5 5" />,
    redo: <path d="M20 9H10a6 6 0 0 0 0 12m5-17 5 5-5 5" />,
    copy: <><rect x="8" y="8" width="12" height="13" rx="2" /><path d="M15 5V3H3v13h2" /></>,
    trash: <><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7" /></>,
    up: <path d="m6 14 6-6 6 6" />, down: <path d="m6 10 6 6 6-6" />,
    check: <path d="m5 12 4 4L19 6" />, file: <><path d="M14 3H5v18h14V8zm0 0v5h5M8 12h8M8 16h6" /></>,
    panel: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></>,
    send: <path d="m3 3 18 9-18 9 4-9zm4 9h14" />,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name] || paths.file}</svg>;
}

function Button({ children, title, icon, className = '', ...props }) {
  return <button type="button" title={title || (typeof children === 'string' ? children : '')} aria-label={title || undefined} className={`sw-button ${className}`} {...props}>{icon && <Icon name={icon} />}{children}</button>;
}

function TextArea({ value, onChange, className = '', ...props }) {
  const ref = useRef(null);
  useEffect(() => { const el = ref.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.max(el.scrollHeight, 36)}px`; } }, [value]);
  return <textarea ref={ref} value={value || ''} onChange={onChange} className={`sw-auto-text ${className}`} {...props} />;
}

function Modal({ title, description, children, onClose, footer, wide = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    ref.current?.focus();
    const listener = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      if (event.key === 'Tab') {
        const items = [...ref.current.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter((el) => el.offsetParent !== null);
        if (!items.length) { event.preventDefault(); return; }
        if (event.shiftKey && (document.activeElement === items[0] || document.activeElement === ref.current)) { event.preventDefault(); items.at(-1).focus(); }
        else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0].focus(); }
      }
    };
    document.addEventListener('keydown', listener);
    return () => { document.removeEventListener('keydown', listener); previous?.focus?.(); };
  }, []);
  return <div className="sw-modal-shade" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`sw-modal ${wide ? 'sw-modal-wide' : ''}`}><header><div><h2>{title}</h2>{description && <p>{description}</p>}</div><Button title="关闭弹窗" icon="close" className="sw-icon-button" onClick={onClose} /></header><div className="sw-modal-body">{children}</div>{footer && <footer>{footer}</footer>}</section></div>;
}

function SourceScenes({ item, episodes, onChange }) {
  return <details className="sw-source-scenes"><summary>来源场次 · {item.sourceSceneIds?.length || '全剧设定'}</summary>{episodes.flatMap(ep => ep.scenes.map(sc => <label key={sc.id}><input type="checkbox" checked={item.sourceSceneIds?.includes(sc.id) || false} onChange={event => onChange(event.target.checked ? [...(item.sourceSceneIds || []), sc.id] : item.sourceSceneIds.filter(id => id !== sc.id))} />{ep.title} / {sc.title}</label>))}</details>;
}

function plainText(draft) {
  return [draft.title, '', '故事设定', draft.brief, '', '总体大纲', draft.outline, ...draft.episodes.flatMap((ep, index) => ['', `第 ${index + 1} 集 · ${ep.title}`, ep.goal ? `本集目标：${ep.goal}` : '', ep.hook ? `结尾悬念：${ep.hook}` : '', ...ep.scenes.flatMap((sc) => ['', sc.title, ...sc.blocks.map((b) => b.type === 'dialogue' ? `${b.character || '角色'}：${b.text}` : b.type === 'narration' ? `旁白：${b.text}` : b.text)])])].filter((value) => value !== undefined).join('\n');
}

function ScriptWorkbench({ projectId, onNavigate, onProjectChange }) {
  const [activeId, setActiveId] = useState(projectId || '');
  const [projects, setProjects] = useState([]);
  const [projectListFailed, setProjectListFailed] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [project, setProject] = useState(null);
  const [documentState, setDocumentState] = useState(null);
  const [draft, setDraft] = useState(blank);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState('brief');
  const [episodeId, setEpisodeId] = useState('');
  const [agentOpen, setAgentOpen] = useState(() => !globalThis.matchMedia?.('(max-width: 900px)').matches);
  const [agent, setAgent] = useState({ configured: false, fixture: false });
  const [prompt, setPrompt] = useState('');
  const [selection, setSelection] = useState(null);
  const [checkedChanges, setCheckedChanges] = useState({});
  const [error, setError] = useState('');
  const [status, setStatus] = useState('saved');
  const [busy, setBusy] = useState('');
  const [modal, setModal] = useState(null);
  const [importText, setImportText] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [recovery, setRecovery] = useState(null);
  const [handoffEpisodes, setHandoffEpisodes] = useState([]);
  const [handoffShots, setHandoffShots] = useState([]);
  const [handoffPreview, setHandoffPreview] = useState(null);
  const [versionId, setVersionId] = useState('');
  const [historyTick, setHistoryTick] = useState(0);
  const [readOnly, setReadOnly] = useState(Boolean(projectId));
  const accessRef = useRef({ actor: '', canWrite: false });
  useEffect(() => {
    const narrow = globalThis.matchMedia?.('(max-width: 900px)');
    if (!narrow) return;
    const closeOverlay = event => { if (event.matches) setAgentOpen(false); };
    narrow.addEventListener('change', closeOverlay);
    return () => narrow.removeEventListener('change', closeOverlay);
  }, []);
  const draftRef = useRef(draft);
  const docRef = useRef(documentState);
  const projectRef = useRef(project);
  const savedRef = useRef(fingerprint(draft));
  const saveRef = useRef(null);
  const pausedRef = useRef(false);
  const undoRef = useRef([]);
  const redoRef = useRef([]);
  const actionRef = useRef(false);
  const fileRef = useRef(null);
  const editorRef = useRef(null);
  const loadGeneration = useRef(0);
  const loadController = useRef(null);
  const loadedIdRef = useRef('');
  const cacheKey = () => accessRef.current.actor
    ? `hmm-script-draft:v2:${encodeURIComponent(accessRef.current.actor)}:${loadedIdRef.current}`
    : `hmm-script-draft:${projectRef.current?.userId || projectRef.current?.ownerId || projectRef.current?.ownerUserId || projectRef.current?.owner || 'account'}:${loadedIdRef.current}`;

  const cacheDraft = (value, revision = docRef.current?.revision) => {
    if (!loadedIdRef.current) return;
    try { localStorage.setItem(cacheKey(), JSON.stringify({ baseRevision: revision, draft: value, savedAt: new Date().toISOString() })); } catch { /* Server save remains available when storage is full. */ }
  };
  const clearCache = () => { try { localStorage.removeItem(cacheKey()); } catch {} };
  const assignDraft = (value) => { draftRef.current = value; setDraft(value); };
  const assignDocument = (value) => { docRef.current = value; setDocumentState(value); };
  const edit = (updater) => {
    if (actionRef.current || !docRef.current || !accessRef.current.canWrite) return;
    const previous = draftRef.current;
    const next = copy(previous);
    updater(next);
    if (fingerprint(next) === fingerprint(previous)) return;
    undoRef.current = [...undoRef.current.slice(-99), previous]; redoRef.current = [];
    setHistoryTick((n) => n + 1); assignDraft(next); cacheDraft(next);
    setStatus(pausedRef.current ? 'paused' : 'dirty');
  };
  const undo = (redo = false) => {
    if (actionRef.current || !accessRef.current.canWrite) return;
    const from = redo ? redoRef : undoRef; const to = redo ? undoRef : redoRef;
    if (!from.current.length) return;
    to.current.push(draftRef.current); const next = from.current.pop();
    assignDraft(next); cacheDraft(next); setHistoryTick((n) => n + 1); setStatus(pausedRef.current ? 'paused' : 'dirty');
  };

  const save = useCallback(async (label = '自动保存') => {
    if (saveRef.current) return saveRef.current;
    if (!loadedIdRef.current || !docRef.current) return false;
    if (!accessRef.current.canWrite) return false;
    if (pausedRef.current) { setError('请先核对服务端版本，再继续保存或其他操作。'); return false; }
    if (fingerprint(draftRef.current) === savedRef.current) return true;
    const snapshot = copy(draftRef.current); const snapshotFingerprint = fingerprint(snapshot);
    setStatus('saving');
    const promise = request(`/api/mandrama/projects/${encodeURIComponent(loadedIdRef.current)}/script/save`, { expectedRevision: docRef.current.revision, operationId: uid(), draft: snapshot, label })
      .then((result) => {
        if (!result.document) throw new Error('服务端没有返回已保存的剧本版本。');
        assignDocument(result.document); savedRef.current = fingerprint(normalize(result.document.draft));
        if (fingerprint(draftRef.current) === snapshotFingerprint) { assignDraft(normalize(result.document.draft)); clearCache(); setStatus('saved'); }
        else { cacheDraft(draftRef.current, result.document.revision); setStatus('dirty'); }
        setError(''); return true;
      }).catch((cause) => { if ([403, 404].includes(cause.status)) { accessRef.current.canWrite = false; setReadOnly(true); } pausedRef.current = true; setStatus('paused'); cacheDraft(draftRef.current); setError(`保存未确认：${cause.message}。草稿仍保留在当前浏览器，请先核对服务端版本。`); return false; })
      .finally(() => { saveRef.current = null; });
    saveRef.current = promise;
    return promise;
  }, []);

  const loadProject = async (id, { reconcile = false } = {}) => {
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    const generation = ++loadGeneration.current;
    accessRef.current.canWrite = false;
    setReadOnly(true);
    setLoading(true); setError('');
    try {
      const result = await request(`/api/mandrama/projects/${encodeURIComponent(id)}/script`, undefined, controller.signal);
      if (generation !== loadGeneration.current) return;
      if (!result.document) throw new Error('未读取到剧本文档。');
      loadedIdRef.current = id; projectRef.current = result.project; setProject(result.project);
      accessRef.current = { actor: result.access?.actor || '', canWrite: result.access?.canWrite !== false };
      setReadOnly(!accessRef.current.canWrite);
      const serverDraft = normalize(result.document.draft);
      const currentDraft = draftRef.current;
      let pending = null;
      try { pending = JSON.parse(localStorage.getItem(cacheKey()) || 'null'); } catch {}
      assignDocument(result.document); savedRef.current = fingerprint(serverDraft); setAgent(result.agent || { configured: false, fixture: false });
      // A home request stays available for the writer, without starting a paid call on navigation.
      if (result.project?.entryIntent === 'script' && !result.document.messages?.length) setPrompt(result.project.creationContext?.content || '');
      pausedRef.current = false; undoRef.current = []; redoRef.current = []; setHistoryTick((n) => n + 1);
      if (reconcile && fingerprint(currentDraft) !== fingerprint(serverDraft)) {
        assignDraft(serverDraft); setRecovery({ draft: currentDraft, baseRevision: result.document.revision, savedAt: new Date().toISOString() }); setStatus('saved');
      } else if (pending?.draft && fingerprint(normalize(pending.draft)) !== fingerprint(serverDraft)) {
        assignDraft(serverDraft); setRecovery(pending); setStatus('saved');
      } else { assignDraft(serverDraft); clearCache(); setRecovery(null); setStatus('saved'); }
      setEpisodeId((existing) => serverDraft.episodes.some((ep) => ep.id === existing) ? existing : serverDraft.episodes[0]?.id || '');
    } catch (cause) { if (generation === loadGeneration.current && cause.name !== 'AbortError') setError(cause.message); }
    finally { if (generation === loadGeneration.current) setLoading(false); }
  };

  useEffect(() => {
    if (activeId) loadProject(activeId);
    else {
      const generation = ++loadGeneration.current;
      const controller = new AbortController();
      loadController.current = controller;
      loadedIdRef.current = ''; setLoading(true); setError(''); setProjectListFailed(false);
      request('/api/mandrama/projects?limit=100', undefined, controller.signal)
        .then((result) => { if (generation === loadGeneration.current) setProjects(Array.isArray(result) ? result : result.projects || result.items || []); })
        .catch((cause) => { if (generation === loadGeneration.current && cause.name !== 'AbortError') { setError(cause.message); setProjectListFailed(true); } })
        .finally(() => { if (generation === loadGeneration.current) setLoading(false); });
    }
    return () => { loadGeneration.current += 1; loadController.current?.abort(); };
  }, [activeId, reloadTick]);

  useEffect(() => { if (status !== 'dirty' || loading || busy || recovery) return; const timer = setTimeout(() => save(), 1400); return () => clearTimeout(timer); }, [draft, status, loading, busy, recovery, save]);
  useEffect(() => {
    const beforeUnload = (event) => { if (fingerprint(draftRef.current) !== savedRef.current) { cacheDraft(draftRef.current); event.preventDefault(); event.returnValue = ''; } };
    const keyboard = (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() === 's') { event.preventDefault(); save('手动保存'); }
      if (event.key.toLowerCase() === 'z') { event.preventDefault(); undo(event.shiftKey); }
      if (event.key.toLowerCase() === 'y') { event.preventDefault(); undo(true); }
    };
    window.addEventListener('beforeunload', beforeUnload); editorRef.current?.addEventListener('keydown', keyboard);
    const editor = editorRef.current;
    return () => { window.removeEventListener('beforeunload', beforeUnload); editor?.removeEventListener('keydown', keyboard); if (fingerprint(draftRef.current) !== savedRef.current) cacheDraft(draftRef.current); };
  }, []);

  const command = async (name, body = {}) => {
    if (actionRef.current || !accessRef.current.canWrite) return null;
    actionRef.current = true; setBusy(name); setError('');
    try {
      if (!(await save('操作前保存'))) return null;
      const result = await request(`/api/mandrama/projects/${encodeURIComponent(loadedIdRef.current)}/script/${name}`, { ...body, expectedRevision: docRef.current.revision, operationId: uid() });
      if (result.document) {
        const next = normalize(result.document.draft); assignDocument(result.document); assignDraft(next); savedRef.current = fingerprint(next); clearCache(); setStatus('saved');
      }
      if (result.project) { projectRef.current = result.project; setProject(result.project); }
      return result;
    } catch (cause) {
      setError(cause.message);
      if ([403, 404].includes(cause.status)) { accessRef.current.canWrite = false; setReadOnly(true); }
      if (!cause.status || cause.status === 409) { pausedRef.current = true; setStatus('paused'); cacheDraft(draftRef.current); }
      return null;
    } finally { actionRef.current = false; setBusy(''); }
  };

  const openProject = async (id) => { setActiveId(id); setPage('brief'); setRecovery(null); onProjectChange?.(id); };
  const createProject = async (text = '') => {
    if (actionRef.current) return;
    actionRef.current = true; setBusy('create'); setError('');
    try {
      const result = await request('/api/mandrama/projects', { title: newTitle.trim() || '未命名剧本', canvasMode: 'free', entryIntent: 'script' });
      const nextProject = result.project || result; const id = nextProject.id || nextProject.projectId;
      if (!id) throw new Error('新建项目未返回项目编号，请检查项目列表，避免重复创建。');
      const current = await request(`/api/mandrama/projects/${encodeURIComponent(id)}/script`);
      if (text.trim()) {
        const next = normalize(current.document.draft); next.title = newTitle.trim() || nextProject.title || '导入的剧本';
        next.episodes = [{ ...episode('导入正文'), scenes: [{ ...scene('导入正文'), blocks: (text.match(/[\s\S]{1,100000}/g) || ['']).map((part) => ({ ...block(), text: part })) }] }];
        await request(`/api/mandrama/projects/${encodeURIComponent(id)}/script/save`, { expectedRevision: current.document.revision, operationId: uid(), draft: next, label: '导入 TXT 正文' });
      }
      setModal(null); setImportText(''); setNewTitle(''); await openProject(id);
    } catch (cause) { setError(`创建未完成：${cause.message}。若请求中断，请先检查项目列表。`); }
    finally { actionRef.current = false; setBusy(''); }
  };
  const importFile = async (file) => {
    if (!file) return;
    if (!/\.txt$/i.test(file.name)) { setError('目前支持 UTF-8 编码的 .txt 文件，也可以直接粘贴正文。'); return; }
    if (file.size > 1024 * 1024) { setError('文件超过 1 MB，请分段导入；原文不会被截断。'); return; }
    try { const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); setImportText(text); setNewTitle(file.name.replace(/\.txt$/i, '')); setModal({ type: 'import' }); }
    catch { setError('文件不是有效 UTF-8 文本，请另存为 UTF-8 TXT 后重试。'); }
  };
  const exportDraft = () => {
    const url = URL.createObjectURL(new Blob(['\uFEFF', plainText(draftRef.current)], { type: 'text/plain;charset=utf-8' }));
    const link = window.document.createElement('a'); link.href = url; link.download = `${(draftRef.current.title || '剧本').replace(/[\\/:*?"<>|]/g, '_')}.txt`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const currentEpisode = draft.episodes.find((ep) => ep.id === episodeId) || draft.episodes[0];
  const changeEpisode = (id, update) => edit((next) => { const ep = next.episodes.find((item) => item.id === id); if (ep) update(ep); });
  const changeScene = (epId, scId, update) => changeEpisode(epId, (ep) => { const sc = ep.scenes.find((item) => item.id === scId); if (sc) update(sc); });
  const move = (list, index, delta) => { const to = index + delta; if (to < 0 || to >= list.length) return; [list[index], list[to]] = [list[to], list[index]]; };
  const addEpisode = () => { const ep = episode(`第 ${draft.episodes.length + 1} 集`); edit((next) => next.episodes.push(ep)); setEpisodeId(ep.id); setPage('script'); };
  const duplicateEpisode = (ep) => { const next = copy(ep); next.id = uid(); next.title += ' · 副本'; next.scenes = next.scenes.map((sc) => ({ ...sc, id: uid(), blocks: sc.blocks.map((b) => ({ ...b, id: uid() })) })); edit((value) => value.episodes.splice(value.episodes.findIndex((item) => item.id === ep.id) + 1, 0, next)); setEpisodeId(next.id); };
  const captureSelection = (event, epId, scId) => {
    const el = event.target;
    if (el.selectionEnd > el.selectionStart) setSelection({ episodeId: epId, sceneId: scId, text: el.value.slice(el.selectionStart, el.selectionEnd) });
  };
  const askAgent = async (text = prompt) => {
    if (!text.trim() || !(agent.configured || agent.fixture)) return;
    const result = await command('propose', { prompt: text.trim(), ...(selection ? { selection } : {}) });
    if (result) { setPrompt(''); setSelection(null); }
  };
  const navigateBack = async () => { if (accessRef.current.canWrite && !(await save('离开前保存'))) return; setActiveId(''); onProjectChange?.(''); assignDocument(null); setProject(null); };
  const beginHandoff = () => { if (!accessRef.current.canWrite) return; setHandoffEpisodes(draft.episodes.map((ep) => ep.id)); setHandoffShots(draft.shotDrafts.map((shot) => shot.id)); setHandoffPreview(null); setModal({ type: 'handoff' }); };
  const handoff = async () => {
    if (!handoffPreview) {
      const result = await command('handoff-preview', { episodeIds: handoffEpisodes, shotIds: handoffShots.filter((id) => draftRef.current.shotDrafts.some((shot) => shot.id === id && handoffEpisodes.includes(shot.episodeId))) });
      if (result?.preview) setHandoffPreview(result.preview);
      else if (result) setError('未收到交接预览，请重新检查所选分集。');
    } else {
      const result = await command('handoff', { episodeIds: handoffEpisodes, shotIds: handoffShots.filter((id) => draftRef.current.shotDrafts.some((shot) => shot.id === id && handoffEpisodes.includes(shot.episodeId))), previewToken: handoffPreview.token });
      if (result) { setModal(null); onNavigate?.('mandramaView', { projectId: activeId }); }
    }
  };

  const banner = error && <div className="sw-alert" role="alert"><span>{error}</span>{activeId && status === 'paused' && <Button onClick={() => loadProject(activeId, { reconcile: true })} title="重新读取服务端版本，保留本地草稿供核对">核对服务端版本</Button>}<Button title="关闭错误提示" icon="close" className="sw-icon-button" onClick={() => setError('')} /></div>;
  const busyDisabled = Boolean(busy) || loading;
  const writeDisabled = busyDisabled || readOnly;

  return <div className="script-workbench" ref={editorRef} data-script-workbench="independent">
    <input type="file" accept=".txt,text/plain" ref={fileRef} hidden onChange={(event) => { importFile(event.target.files?.[0]); event.target.value = ''; }} />
    {!activeId ? <div className="sw-start">
      <header className="sw-start-heading"><div><span className="sw-eyebrow">绘猫猫 · 前期创作</span><h1>编剧工作台</h1><p>让故事先成立，再让每一个画面发生。</p></div><span className="sw-start-badge"><Icon name="book" />从想法写到定稿</span></header>
      {banner}
      <div className="sw-start-actions"><button type="button" className="sw-new-script" title="创建独立剧本项目，开始写作" onClick={() => { setNewTitle(''); setModal({ type: 'new' }); }}><span className="sw-new-art"><Icon name="file" size={42} /><span>+</span></span><div><h2>开始一个新故事</h2><p>从灵感、人物或一句开场白开始。</p></div><Icon name="arrow" size={24} /></button><button type="button" className="sw-import-script" title="导入 UTF-8 TXT 或粘贴已有剧本" onClick={() => { setImportText(''); setNewTitle(''); setModal({ type: 'import' }); }}><Icon name="upload" size={24} /><h2>已有剧本，继续创作</h2><p>导入 TXT，或直接粘贴正文。</p></button></div>
      <section className="sw-recent"><header><div><span className="sw-eyebrow">继续写作</span><h2>最近剧本</h2></div><span>{projects.length} 个项目</span></header>{loading ? <div className="sw-empty">正在读取项目…</div> : projectListFailed ? <div className="sw-empty"><h3>项目列表暂时无法读取</h3><p>已有剧本没有被删除，请重试连接。</p><Button onClick={() => setReloadTick((n) => n + 1)}>重新读取项目</Button></div> : !projects.length ? <div className="sw-empty"><Icon name="book" size={30} /><h3>第一个故事，从这里开始</h3><p>剧本会独立保存。定稿后，由你决定何时交给画布制作。</p></div> : <div className="sw-project-list">{projects.map((item, index) => <button type="button" key={item.id || item.projectId} title={`继续编写 ${item.title || '未命名剧本'}`} onClick={() => openProject(item.id || item.projectId)}><span className="sw-project-monogram">{String(index + 1).padStart(2, '0')}</span><div><h3>{item.title || '未命名剧本'}</h3><p>{dateLabel(item.updatedAt || item.updated_at) || '项目剧本'} · 继续编写</p></div><Icon name="arrow" /></button>)}</div>}</section>
      <div className="sw-process"><span>故事设定</span><i>→</i><span>分集大纲</span><i>→</i><span>剧本正文</span><i>→</i><span>定稿与制作交接</span></div>
    </div> : <>
      <header className="sw-topbar"><div className="sw-project-heading"><Button icon="back" title="保存并返回剧本项目" className="sw-icon-button" disabled={busyDisabled} onClick={navigateBack} /><span className="sw-topbar-divider" /><div><span>编剧工作台</span><input aria-label="剧本标题" title="编辑剧本标题" value={draft.title} disabled={writeDisabled} onChange={(event) => edit((next) => { next.title = event.target.value; })} /></div></div><div className="sw-top-actions"><span className={`sw-save-status sw-save-${status}`} role="status"><i />{loading ? '读取中' : readOnly ? `只读 · v${documentState?.revision ?? 0}` : status === 'saved' ? `已保存 · v${documentState?.revision ?? 0}` : status === 'saving' ? '正在保存' : status === 'paused' ? '保存待核对' : '尚有修改'}</span><Button icon="undo" title="撤销上一步（Ctrl+Z）" className="sw-icon-button" disabled={writeDisabled || !undoRef.current.length} onClick={() => undo()} /><Button icon="redo" title="重做（Ctrl+Shift+Z）" className="sw-icon-button" disabled={writeDisabled || !redoRef.current.length} onClick={() => undo(true)} /><Button title="手动保存剧本（Ctrl+S）" onClick={() => save('手动保存')} disabled={writeDisabled}>保存</Button><Button icon="history" title="查看历史版本与差异" className="sw-icon-button" onClick={() => { setVersionId(documentState?.history?.at(-1)?.id || ''); setModal({ type: 'versions' }); }} disabled={busyDisabled} /><Button icon="download" title="导出当前草稿为 UTF-8 TXT" className="sw-icon-button" onClick={exportDraft} disabled={busyDisabled} /><Button icon="panel" title={agentOpen ? '收起编剧助手' : '展开编剧助手'} className={`sw-icon-button ${agentOpen ? 'is-active' : ''}`} onClick={() => setAgentOpen(!agentOpen)} /><Button icon="arrow" className="sw-primary" title="选择分集和文字分镜，预览后定稿交接到原画布" onClick={beginHandoff} disabled={writeDisabled || !draft.episodes.length}>定稿交接</Button></div></header>
      {banner}
      {readOnly && !loading && <div className="sw-alert" role="status">此项目为只读，可阅读、查看历史和导出。</div>}
      {recovery && <div className="sw-recovery" role="status"><Icon name="history" /><div><strong>发现尚未同步的浏览器草稿</strong><span>{dateLabel(recovery.savedAt)} · 可先导出备份，再选择是否恢复到编辑区。</span></div><Button onClick={() => { const source = draftRef.current; draftRef.current = recovery.draft; exportDraft(); draftRef.current = source; }} title="导出未同步草稿供备份">导出备份</Button><Button onClick={() => { edit((next) => Object.assign(next, normalize(recovery.draft))); setRecovery(null); }} disabled={writeDisabled} title="恢复未同步内容到编辑区，随后保存为新版本">恢复草稿</Button><Button onClick={() => { clearCache(); setRecovery(null); }} title="继续使用服务端版本">使用服务端版本</Button></div>}
      <div className={`sw-editor-layout ${agentOpen ? '' : 'sw-agent-hidden'}`}>
        <aside className="sw-outline"><div className="sw-outline-label">故事目录</div><nav aria-label="剧本导航">{[['brief', '故事设定', 'spark'], ['outline', '分集大纲', 'book'], ['script', '剧本正文', 'file']].map(([key, label, icon]) => <button type="button" key={key} title={`编辑${label}`} className={page === key ? 'is-active' : ''} onClick={() => setPage(key)}><Icon name={icon} />{label}</button>)}</nav><div className="sw-directory-heading"><span>分集与场次</span><Button icon="plus" title="添加分集" className="sw-icon-button" onClick={addEpisode} disabled={writeDisabled} /></div><div className="sw-episode-tree">{draft.episodes.map((ep, index) => <div className="sw-tree-episode" key={ep.id}><button type="button" title={`打开第 ${index + 1} 集 ${ep.title}`} className={currentEpisode?.id === ep.id && page === 'script' ? 'is-current' : ''} onClick={() => { setEpisodeId(ep.id); setPage('script'); }}><span>{String(index + 1).padStart(2, '0')}</span><strong>{ep.title || '未命名分集'}</strong><small>{ep.scenes.length}</small></button>{currentEpisode?.id === ep.id && page === 'script' && ep.scenes.map((sc, scIndex) => <button type="button" className="sw-tree-scene" key={sc.id} title={`定位到 ${sc.title}`} onClick={() => editorRef.current?.querySelector(`[data-scene-id="${sc.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}><i />{scIndex + 1}. {sc.title || '未命名场次'}</button>)}</div>)}{!draft.episodes.length && <p className="sw-directory-empty">添加第一集，开始写正文。</p>}</div><nav className="sw-outline-bottom" aria-label="前期筹备">{[['assets', '人物与场景'], ['shots', '文字分镜']].map(([key, label]) => <button type="button" title={`编辑${label}`} key={key} className={page === key ? 'is-active' : ''} onClick={() => setPage(key)}><Icon name={key === 'assets' ? 'book' : 'file'} />{label}</button>)}</nav><div className="sw-draft-note"><span>草稿阶段</span><p>自由编写，按需定稿。交接前，制作内容不变。</p></div></aside>
        <main className="sw-document-scroll" aria-label="剧本编辑文档">{loading ? <div className="sw-empty">正在读取剧本…</div> : !documentState ? <div className="sw-empty"><h3>暂时无法打开剧本</h3><Button onClick={() => loadProject(activeId)}>重新读取</Button></div> : <>
          <div className="sw-document-tabs" role="tablist" aria-label="写作阶段">{[['brief', '故事设定'], ['outline', '分集大纲'], ['script', '剧本正文']].map(([key, label], index) => <button role="tab" type="button" aria-selected={page === key} className={page === key ? 'is-active' : ''} key={key} title={`切换到${label}`} onClick={() => setPage(key)}><span>0{index + 1}</span>{label}</button>)}</div>
          <fieldset className="sw-document-fieldset" disabled={Boolean(busy) || readOnly}>
          {page === 'brief' && project?.freeAssets?.length > 0 && <section className="sw-entry-references" aria-label="项目参考素材"><strong>参考素材</strong><div>{project.freeAssets.map(asset => { const url = safeMediaUrl(asset.referenceUrl || asset.previewUrl); return <a key={asset.id} href={url || undefined} target="_blank" rel="noreferrer" title={`查看参考素材：${asset.name || '素材'}`}>{safeMediaUrl(asset.previewUrl) && <img src={safeMediaUrl(asset.previewUrl)} alt="" />}<span>{asset.name || '参考素材'}</span></a>; })}</div><small>已保存在当前项目，可供编剧和后续制作参考。</small></section>}
          {page === 'brief' && <article className="sw-document"><div className="sw-page-overline">STORY DEVELOPMENT</div><h1>每个故事，都有一个起点。</h1><p className="sw-page-description">记下你想讲述的故事。设定可以不断生长，不必一次想清所有细节。</p><div className="sw-writing-label"><span>故事设定</span><small>主题 · 世界观 · 人物关系 · 主线冲突</small></div><TextArea className="sw-long-writing" aria-label="故事设定" placeholder={'这是一个怎样的世界？\n\n谁是故事的主角，想要什么，又被什么阻挡？\n\n你希望观众在最后感受到什么？'} value={draft.brief} onChange={(event) => edit((next) => { next.brief = event.target.value; })} onSelect={(event) => captureSelection(event)} /><div className="sw-writing-footer"><span>{draft.brief.length} 字</span><Button icon="arrow" title="继续编辑分集大纲" onClick={() => setPage('outline')}>继续构思大纲</Button></div></article>}
          {page === 'outline' && <article className="sw-document"><div className="sw-page-overline">STORY OUTLINE</div><h1>把故事，写成清晰的脉络。</h1><p className="sw-page-description">先把握完整故事，再安排每一集的推进与悬念。</p><div className="sw-writing-label"><span>总体大纲</span></div><TextArea aria-label="总体大纲" className="sw-outline-writing" placeholder="故事如何开始、冲突如何升级、最终走向哪里……" value={draft.outline} onChange={(event) => edit((next) => { next.outline = event.target.value; })} onSelect={(event) => captureSelection(event)} /><div className="sw-section-heading"><h2>分集大纲 <small>{draft.episodes.length} 集</small></h2><Button icon="plus" onClick={addEpisode}>添加分集</Button></div>{draft.episodes.map((ep, index) => <section className="sw-episode-outline" key={ep.id}><header><span className="sw-number">{String(index + 1).padStart(2, '0')}</span><input aria-label={`第 ${index + 1} 集标题`} value={ep.title} onChange={(event) => changeEpisode(ep.id, (value) => { value.title = event.target.value; })} /><div className="sw-mini-actions"><Button icon="up" title="本集向前移动" className="sw-icon-button" disabled={index === 0} onClick={() => edit((next) => move(next.episodes, index, -1))} /><Button icon="down" title="本集向后移动" className="sw-icon-button" disabled={index === draft.episodes.length - 1} onClick={() => edit((next) => move(next.episodes, index, 1))} /><Button icon="copy" title="复制本集和场次为新分集" className="sw-icon-button" onClick={() => duplicateEpisode(ep)} /></div></header><label>本集目标与主要事件<TextArea aria-label={`第 ${index + 1} 集目标`} placeholder="这一集改变了什么？" value={ep.goal} onChange={(event) => changeEpisode(ep.id, (value) => { value.goal = event.target.value; })} /></label><label>结尾悬念<TextArea aria-label={`第 ${index + 1} 集悬念`} placeholder="留下什么问题，让观众想继续看？" value={ep.hook} onChange={(event) => changeEpisode(ep.id, (value) => { value.hook = event.target.value; })} /></label><button type="button" className="sw-text-link" title="展开本集剧本正文" onClick={() => { setEpisodeId(ep.id); setPage('script'); }}>{ep.scenes.length} 个场次 · 进入正文 <Icon name="arrow" size={14} /></button></section>)}{!draft.episodes.length && <div className="sw-inline-empty">还没有分集。可以手动添加，也可以让编剧助手提出大纲建议。</div>}</article>}
          {page === 'script' && <article className="sw-document sw-screenplay">{!currentEpisode ? <div className="sw-empty"><Icon name="file" size={36} /><h2>第一场，会发生什么？</h2><p>创建一个分集，把你的开场写下来。</p><Button className="sw-primary" icon="plus" onClick={addEpisode}>添加第一集</Button></div> : <><div className="sw-page-overline">SCREENPLAY · 第 {draft.episodes.findIndex((ep) => ep.id === currentEpisode.id) + 1} 集</div><div className="sw-script-title-row"><input className="sw-script-title" aria-label="当前分集标题" value={currentEpisode.title} onChange={(event) => changeEpisode(currentEpisode.id, (ep) => { ep.title = event.target.value; })} /><Button icon="copy" title="复制当前分集与正文" className="sw-icon-button" onClick={() => duplicateEpisode(currentEpisode)} /></div><p className="sw-page-description">{currentEpisode.goal || '用场景、动作与对白，让故事发生。选中正文，可引用给编剧助手。'}</p>{currentEpisode.scenes.map((sc, index) => <section className="sw-scene" key={sc.id} data-scene-id={sc.id}><header><span className="sw-scene-marker">{String(index + 1).padStart(2, '0')}</span><input aria-label={`场次 ${index + 1} 标题`} placeholder="内景 / 地点 / 日夜" value={sc.title} onChange={(event) => changeScene(currentEpisode.id, sc.id, (value) => { value.title = event.target.value; })} /><div className="sw-mini-actions"><Button icon="up" title="场次向前移动" className="sw-icon-button" disabled={index === 0} onClick={() => changeEpisode(currentEpisode.id, (ep) => move(ep.scenes, index, -1))} /><Button icon="down" title="场次向后移动" className="sw-icon-button" disabled={index === currentEpisode.scenes.length - 1} onClick={() => changeEpisode(currentEpisode.id, (ep) => move(ep.scenes, index, 1))} /><Button icon="copy" title="复制场次为新场次" className="sw-icon-button" onClick={() => changeEpisode(currentEpisode.id, (ep) => { const next = copy(sc); next.id = uid(); next.title += ' · 副本'; next.blocks = next.blocks.map((b) => ({ ...b, id: uid() })); ep.scenes.splice(index + 1, 0, next); })} /><Button icon="trash" title="删除此场次（可撤销）" className="sw-icon-button" onClick={() => setModal({ type: 'deleteScene', episodeId: currentEpisode.id, sceneId: sc.id, title: sc.title })} /></div></header><div className="sw-scene-blocks">{sc.blocks.map((b, bi) => <div key={b.id} className={`sw-script-block sw-block-${b.type}`}><div className="sw-block-controls"><select title="段落类型：动作、对白或旁白" aria-label={`场次 ${index + 1} 第 ${bi + 1} 段类型`} value={b.type} onChange={(event) => changeScene(currentEpisode.id, sc.id, (value) => { value.blocks[bi].type = event.target.value; })}>{Object.entries(typeLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select><Button icon="up" title="段落向上移动" className="sw-icon-button" disabled={bi === 0} onClick={() => changeScene(currentEpisode.id, sc.id, (value) => move(value.blocks, bi, -1))} /><Button icon="trash" title="删除此段落（可撤销）" className="sw-icon-button" onClick={() => changeScene(currentEpisode.id, sc.id, (value) => value.blocks.splice(bi, 1))} /></div>{b.type === 'dialogue' && <input aria-label={`场次 ${index + 1} 第 ${bi + 1} 段说话角色`} className="sw-speaker" placeholder="角色名" value={b.character || ''} onChange={(event) => changeScene(currentEpisode.id, sc.id, (value) => { value.blocks[bi].character = event.target.value; })} />}<TextArea aria-label={`场次 ${index + 1} 第 ${bi + 1} 段${typeLabels[b.type]}`} placeholder={b.type === 'dialogue' ? '角色会说什么……' : b.type === 'narration' ? '写下旁白……' : '人物在哪里，做了什么，画面里发生了什么……'} value={b.text} onChange={(event) => changeScene(currentEpisode.id, sc.id, (value) => { value.blocks[bi].text = event.target.value; })} onSelect={(event) => captureSelection(event, currentEpisode.id, sc.id)} /></div>)}</div><div className="sw-add-block">{Object.entries(typeLabels).map(([key, label]) => <button type="button" key={key} title={`在场次末尾添加${label}段落`} onClick={() => changeScene(currentEpisode.id, sc.id, (value) => value.blocks.push(block(key)))}>+ {label}</button>)}</div></section>)}<button type="button" className="sw-add-scene" title="在当前分集末尾添加场次" onClick={() => changeEpisode(currentEpisode.id, (ep) => ep.scenes.push(scene(`第 ${ep.scenes.length + 1} 场`)))}><Icon name="plus" />添加场次</button></>}</article>}
          {page === 'assets' && <article className="sw-document"><div className="sw-page-overline">STORY BIBLE</div><h1>让故事中的一切，有据可循。</h1><p className="sw-page-description">整理人物、场景与道具的文字设定；定稿后，再将它们交给制作。</p>{[['characters', '人物', '角色名', '人物身份、性格、动机与关系……'], ['locations', '场景', '场景名', '空间、氛围、时段与必要细节……'], ['props', '道具', '道具名', '道具外观、用途与情节关联……']].map(([key, label, placeholder, description]) => <section className="sw-bible-section" key={key}><div className="sw-section-heading"><h2>{label} <small>{draft[key].length}</small></h2><Button icon="plus" title={`添加${label}设定`} onClick={() => edit((next) => next[key].push({ id: uid(), name: '', description: '' }))}>添加{label}</Button></div>{draft[key].map((item, index) => <div className="sw-bible-item" key={item.id}><header><input aria-label={`${label} ${index + 1} 名称`} placeholder={placeholder} value={item.name || ''} onChange={(event) => edit((next) => { next[key][index].name = event.target.value; })} /><Button icon="trash" title={`删除${label}设定（可撤销）`} className="sw-icon-button" onClick={() => edit((next) => next[key].splice(index, 1))} /></header><TextArea aria-label={`${label} ${index + 1} 描述`} placeholder={description} value={item.description || ''} onChange={(event) => edit((next) => { next[key][index].description = event.target.value; })} /><SourceScenes item={item} episodes={draft.episodes} onChange={ids => edit(next => { next[key][index].sourceSceneIds = ids; })} /></div>)}{!draft[key].length && <p className="sw-inline-empty">尚未整理{label}。可手动添加，或让编剧助手根据正文提出建议。</p>}</section>)}</article>}
          {page === 'shots' && <article className="sw-document"><div className="sw-page-overline">TEXT STORYBOARD</div><h1>从一场戏，到一个个镜头。</h1><p className="sw-page-description">这里是文字分镜草稿。关联来源场次，确认叙事与镜头，再交给画布制作。</p><div className="sw-section-heading"><h2>文字分镜 <small>{draft.shotDrafts.length} 镜</small></h2><Button icon="plus" title="添加文字分镜并关联当前分集场次" disabled={!draft.episodes.length} onClick={() => edit((next) => { const ep = currentEpisode || next.episodes[0]; next.shotDrafts.push({ id: uid(), episodeId: ep?.id || '', sceneId: ep?.scenes[0]?.id || '', title: `镜头 ${next.shotDrafts.length + 1}`, action: '', dialogue: '', framing: '', camera: '', durationSeconds: 5, assetIds: [] }); })}>添加镜头</Button></div>{draft.shotDrafts.map((shot, index) => { const sourceEp = draft.episodes.find((ep) => ep.id === shot.episodeId); return <section key={shot.id} className="sw-shot-draft"><header><span className="sw-number">{String(index + 1).padStart(2, '0')}</span><input aria-label={`镜头 ${index + 1} 标题`} value={shot.title || ''} onChange={(event) => edit((next) => { next.shotDrafts[index].title = event.target.value; })} /><Button icon="up" title="镜头向前移动" className="sw-icon-button" disabled={index === 0} onClick={() => edit((next) => move(next.shotDrafts, index, -1))} /><Button icon="down" title="镜头向后移动" className="sw-icon-button" disabled={index === draft.shotDrafts.length - 1} onClick={() => edit((next) => move(next.shotDrafts, index, 1))} /><Button icon="trash" title="删除文字分镜（可撤销）" className="sw-icon-button" onClick={() => edit((next) => next.shotDrafts.splice(index, 1))} /></header><div className="sw-shot-source"><label>来源分集<select aria-label={`镜头 ${index + 1} 来源分集`} value={shot.episodeId} onChange={(event) => edit((next) => { const item = next.shotDrafts[index]; item.episodeId = event.target.value; item.sceneId = next.episodes.find((ep) => ep.id === item.episodeId)?.scenes[0]?.id || ''; })}><option value="">请选择分集</option>{draft.episodes.map((ep) => <option key={ep.id} value={ep.id}>{ep.title}</option>)}</select></label><label>来源场次<select aria-label={`镜头 ${index + 1} 来源场次`} value={shot.sceneId} onChange={(event) => edit((next) => { next.shotDrafts[index].sceneId = event.target.value; })}><option value="">请选择场次</option>{sourceEp?.scenes.map((sc) => <option key={sc.id} value={sc.id}>{sc.title}</option>)}</select></label></div><TextArea aria-label={`镜头 ${index + 1} 画面动作`} placeholder="画面与动作：这个镜头让观众看到什么？" value={shot.action || ''} onChange={(event) => edit((next) => { next.shotDrafts[index].action = event.target.value; })} /><TextArea aria-label={`镜头 ${index + 1} 对白旁白`} placeholder="对白 / 旁白 / 声音提示……" value={shot.dialogue || ''} onChange={(event) => edit((next) => { next.shotDrafts[index].dialogue = event.target.value; })} /><div className="sw-shot-meta"><label>景别<input aria-label={`镜头 ${index + 1} 景别`} placeholder="如：近景" value={shot.framing || ''} onChange={(event) => edit((next) => { next.shotDrafts[index].framing = event.target.value; })} /></label><label>运镜<input aria-label={`镜头 ${index + 1} 运镜`} placeholder="如：缓慢推进" value={shot.camera || ''} onChange={(event) => edit((next) => { next.shotDrafts[index].camera = event.target.value; })} /></label><label>预计秒数<input aria-label={`镜头 ${index + 1} 预计秒数`} type="number" min="0.5" max="15" step="0.5" value={shot.durationSeconds || ''} onChange={(event) => edit((next) => { next.shotDrafts[index].durationSeconds = Number(event.target.value); })} /></label></div></section>; })}{!draft.shotDrafts.length && <div className="sw-inline-empty">从已有剧本添加镜头，或向编剧助手请求“为这一场提出文字分镜建议”。</div>}</article>}
        </fieldset></>}</main>
        {agentOpen && <aside className="sw-agent"><header><span><Icon name="spark" />编剧助手</span><Button icon="close" title="收起编剧助手" className="sw-icon-button" onClick={() => setAgentOpen(false)} /></header>{agent.fixture && <div className="sw-fixture-label">本地演示 · 固定响应，非真实 AI</div>}{!agent.configured && !agent.fixture && <div className="sw-agent-unconfigured">编剧模型尚未配置，当前可手动编写、保存和定稿。</div>}<div className="sw-agent-feed">{!(documentState?.messages?.length || documentState?.proposals?.length) && <div className="sw-agent-welcome"><div className="sw-agent-orbit"><Icon name="spark" size={28} /></div><h3>一起把故事写好。</h3><p>讨论设定、构思分集，或选中一段正文，打磨它的动作与对白。</p><div className="sw-agent-prompts">{['帮我梳理故事的主线冲突', '根据设定提出分集大纲建议', '检查人物动机与情节连续性'].map((text) => <button type="button" key={text} title={`填入编剧建议：${text}`} disabled={writeDisabled} onClick={() => setPrompt(text)}>{text}<Icon name="arrow" size={13} /></button>)}</div></div>}{documentState?.messages?.map((message, index) => <div className={`sw-message sw-message-${message.role || 'assistant'}`} key={message.id || index}><span>{message.role === 'user' ? '你' : '编剧助手'}</span><p>{typeof message.content === 'string' ? message.content : message.text || message.message || ''}</p></div>)}{documentState?.proposals?.map((proposal) => {
          const changes = proposal.changes || [];
          const pending = !proposal.status || ['pending', 'proposed', 'partial'].includes(proposal.status);
          const appliedIds = proposal.appliedChangeIds || [];
          const ids = (checkedChanges[proposal.id] || changes.filter((change) => !change.applied && !change.rejected).map((change) => change.id)).filter((id) => !appliedIds.includes(id));
          return <section className="sw-proposal" key={proposal.id}><header><strong>{pending ? '待你确认的建议' : proposal.status === 'rejected' ? '已放弃建议' : '建议已处理'}</strong><span>{changes.length} 项</span></header>{proposal.message && <p>{proposal.message}</p>}{changes.map((change) => <label className="sw-proposal-change" key={change.id}><input type="checkbox" checked={ids.includes(change.id)} disabled={!pending || busyDisabled || change.applied || appliedIds.includes(change.id)} onChange={(event) => setCheckedChanges((current) => ({ ...current, [proposal.id]: event.target.checked ? [...ids, change.id] : ids.filter((id) => id !== change.id) }))} /><div><strong>{change.label || sectionLabels[change.section] || '剧本修改'}</strong><small>{sectionLabels[change.section] || change.section}{change.applied || appliedIds.includes(change.id) ? ' · 已采纳' : ''}</small><details><summary title="展开查看这项建议的完整内容">查看建议内容</summary><pre>{typeof change.value === 'string' ? change.value : JSON.stringify(change.value, null, 2)}</pre></details></div></label>)}{pending && <footer><Button disabled={writeDisabled || !ids.length} className="sw-primary" title="将勾选的建议写入剧本并保存" onClick={() => command('apply', { proposalId: proposal.id, changeIds: ids })}>采纳所选</Button><Button disabled={writeDisabled} title="拒绝本条建议，不修改正文" onClick={() => command('reject', { proposalId: proposal.id })}>放弃建议</Button></footer>}</section>;
        })}</div><div className="sw-agent-compose">{selection && <div className="sw-selection"><span>已引用正文 · {selection.text.length} 字</span><Button icon="close" title="取消正文引用" className="sw-icon-button" onClick={() => setSelection(null)} /><p>{selection.text.slice(0, 180)}{selection.text.length > 180 ? '…' : ''}</p></div>}<textarea aria-label="向编剧助手提问" placeholder={agent.configured || agent.fixture ? '和我聊聊你的故事，或提出具体修改要求…' : '配置编剧模型后，可在这里共同创作'} value={prompt} onChange={(event) => setPrompt(event.target.value)} disabled={writeDisabled || !(agent.configured || agent.fixture)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); askAgent(); } }} /><footer><span>{busy === 'propose' ? '正在构思建议…' : '建议经采纳后写入正文'}</span><Button icon="send" title="发送给编剧助手（Enter，Shift+Enter 换行）" className="sw-send" disabled={writeDisabled || !prompt.trim() || !(agent.configured || agent.fixture)} onClick={() => askAgent()} /></footer></div></aside>}
      </div>
    </>}
    {modal?.type === 'new' && <Modal title="开始一个新故事" description="先给故事起个名字，之后可以随时修改。" onClose={() => !busy && setModal(null)} footer={<><Button disabled={busyDisabled} onClick={() => setModal(null)}>取消</Button><Button className="sw-primary" disabled={busyDisabled} onClick={() => createProject()}>{busy === 'create' ? '正在创建…' : '开始编写'}</Button></>}><label className="sw-form-label">剧本名称<input autoFocus aria-label="新剧本名称" placeholder="未命名剧本" value={newTitle} onChange={(event) => setNewTitle(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !busy) createProject(); }} /></label></Modal>}
    {modal?.type === 'import' && <Modal title="导入已有剧本" description="支持粘贴正文或 UTF-8 TXT（最多 1 MB），原文完整保留。" wide onClose={() => !busy && setModal(null)} footer={<><Button icon="upload" disabled={busyDisabled} onClick={() => fileRef.current?.click()}>选择 TXT 文件</Button><Button className="sw-primary" disabled={busyDisabled || !importText.trim()} onClick={() => createProject(importText)}>{busy === 'create' ? '正在导入…' : '导入并继续编写'}</Button></>}><label className="sw-form-label">剧本名称<input aria-label="导入剧本名称" value={newTitle} placeholder="为剧本起个名字" onChange={(event) => setNewTitle(event.target.value)} /></label><label className="sw-form-label">剧本正文<textarea className="sw-import-text" aria-label="导入剧本正文" placeholder="把已有正文粘贴在这里……" value={importText} onChange={(event) => setImportText(event.target.value)} /></label><span className="sw-muted">{importText.length} 字 · 导入后可自行划分分集与场次</span></Modal>}
    {modal?.type === 'deleteScene' && <Modal title="删除这个场次？" description={`“${modal.title || '未命名场次'}”及关联文字分镜将从当前草稿中移除。可通过撤销恢复；已交接的制作内容不会改变。`} onClose={() => setModal(null)} footer={<><Button onClick={() => setModal(null)}>保留场次</Button><Button className="sw-danger" disabled={writeDisabled} onClick={() => { edit((next) => { const ep = next.episodes.find((item) => item.id === modal.episodeId); if (ep) ep.scenes = ep.scenes.filter((sc) => sc.id !== modal.sceneId); next.shotDrafts = next.shotDrafts.filter((shot) => shot.sceneId !== modal.sceneId); for (const field of ['characters', 'locations', 'props']) for (const item of next[field]) if (item.sourceSceneIds) item.sourceSceneIds = item.sourceSceneIds.filter(id => id !== modal.sceneId); }); setModal(null); }}>删除场次</Button></>} />}
    {modal?.type === 'versions' && <Modal title="版本与修改记录" description="恢复历史版本会形成一份新草稿；旧定稿与制作素材保留。" wide onClose={() => !busy && setModal(null)} footer={<><Button onClick={() => setModal(null)}>关闭</Button><Button className="sw-primary" disabled={writeDisabled || !versionId} onClick={() => setModal({ type: 'restore', versionId })}>恢复所选版本…</Button></>}><div className="sw-version-layout"><div className="sw-version-list">{[...(documentState?.history || [])].reverse().map((version) => <button type="button" title={`比较版本 ${version.revision}`} key={version.id} className={versionId === version.id ? 'is-active' : ''} onClick={() => setVersionId(version.id)}><strong>{version.label || `版本 ${version.revision}`}</strong><span>v{version.revision} · {dateLabel(version.createdAt)}</span></button>)}{!documentState?.history?.length && <p className="sw-muted">保存后，历史版本会出现在这里。</p>}</div><div className="sw-version-compare">{(() => { const version = documentState?.history?.find((item) => item.id === versionId); if (!version) return <p className="sw-muted">选择一个版本，查看与当前草稿的区别。</p>; const past = normalize(version.draft); return <><div className="sw-diff-summary">{Object.keys(sectionLabels).filter((key) => key !== 'scene' && fingerprint(past[key]) !== fingerprint(draft[key])).map((key) => <span key={key}>{sectionLabels[key]}有变化</span>)}</div><div className="sw-diff-columns"><section><h3>所选历史版本</h3><pre>{plainText(past)}</pre></section><section><h3>当前草稿</h3><pre>{plainText(draft)}</pre></section></div></>; })()}</div></div></Modal>}
    {modal?.type === 'restore' && <Modal title="将历史版本恢复为新草稿？" description="当前未保存修改会先保存，随后恢复所选版本。此操作不回滚已交接的画布内容。" onClose={() => !busy && setModal(null)} footer={<><Button disabled={busyDisabled} onClick={() => setModal({ type: 'versions' })}>返回比较</Button><Button className="sw-primary" disabled={writeDisabled} onClick={async () => { const result = await command('restore', { versionId: modal.versionId }); if (result) setModal(null); }}>确认恢复为新草稿</Button></>} />}
    {modal?.type === 'handoff' && <Modal title={handoffPreview ? '确认定稿交接' : '选择要交接的内容'} description="把审核后的文字分镜和制作资料交给原画布。此次交接不会启动图像或视频生成。" wide onClose={() => !busy && setModal(null)} footer={<><Button disabled={busyDisabled} onClick={() => handoffPreview ? setHandoffPreview(null) : setModal(null)}>{handoffPreview ? '返回调整选择' : '继续编写'}</Button><Button className="sw-primary" disabled={writeDisabled || !handoffEpisodes.length} onClick={handoff}>{busy ? '正在处理…' : handoffPreview ? '确认定稿并进入画布' : '预览交接差异'}</Button></>}>
      {error && <div role="alert" className="sw-handoff-warnings">{error}</div>}
      {!handoffPreview ? <div className="sw-handoff-selection">{draft.episodes.map((ep) => <section key={ep.id}><label className="sw-checkbox-row"><input type="checkbox" checked={handoffEpisodes.includes(ep.id)} onChange={(event) => { setHandoffEpisodes((ids) => event.target.checked ? [...ids, ep.id] : ids.filter((id) => id !== ep.id)); setHandoffPreview(null); }} /><div><strong>{ep.title}</strong><small>{ep.scenes.length} 个场次 · {draft.shotDrafts.filter((shot) => shot.episodeId === ep.id).length} 个文字分镜</small></div></label>{handoffEpisodes.includes(ep.id) && draft.shotDrafts.filter((shot) => shot.episodeId === ep.id).map((shot) => <label className="sw-checkbox-row sw-shot-checkbox" key={shot.id}><input type="checkbox" checked={handoffShots.includes(shot.id)} onChange={(event) => setHandoffShots((ids) => event.target.checked ? [...ids, shot.id] : ids.filter((id) => id !== shot.id))} /><span>{shot.title || '未命名镜头'}</span></label>)}</section>)}</div> : <div className="sw-handoff-preview"><div className="sw-handoff-total"><Icon name="check" /><div><strong>{handoffPreview.shotCount ?? 0} 个镜头进入制作</strong><span>定稿与草稿分别保存；后续修改需再次确认交接。</span></div></div>{handoffPreview.episodes?.map((ep) => <div className="sw-handoff-episode" key={ep.id}><strong>{ep.title}</strong><div><span>镜头：新增 {ep.created ?? 0} · 更新 {ep.updated ?? 0} · 不变 {ep.unchanged ?? 0}</span>{ep.assetDiff?.length > 0 && <p className="sw-asset-handoff-diff">前期资料：{ep.assetDiff.map(item => `${item.name}（${({created:"新增",updated:"更新",unchanged:"保留"})[item.status]}）`).join("、")}</p>}</div></div>)}{handoffPreview.warnings?.length > 0 && <div className="sw-handoff-warnings"><strong>交接前请留意</strong><ul>{handoffPreview.warnings.map((warning, index) => <li key={index}>{typeof warning === 'string' ? warning : warning.message || warning.label || JSON.stringify(warning)}</li>)}</ul></div>}</div>}
    </Modal>}
  </div>;
}

export function mountScriptWorkbench(host, options = {}) {
  const root = createRoot(host);
  root.render(<ScriptWorkbench {...options} />);
  return { destroy() { root.unmount(); } };
}
