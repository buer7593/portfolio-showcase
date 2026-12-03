import {ui,useInterfaceLocale} from '../ui/locale-react.js';
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { CREATION_MODES, createCreativeId, modelOptionsForMode, normalizeCreativeOptions, assetItems, safeMediaUrl } from "../../public/creative-workspace-state.js";
export { createHomeProjectLauncher } from "../../public/home-project-launch.js";
export { resolveHomeCreationTarget } from "../../public/home-project-launch.js";
import { describeHomeCreationReview } from "../../public/home-project-launch.js";

function Icon({ name, size = 18 }) {
  const paths = {
    plus: <><path d="M12 5v14M5 12h14" /></>, close: <path d="m6 6 12 12M18 6 6 18" />,
    arrow: <path d="M12 19V5m-6 6 6-6 6 6" />, back: <path d="m14 6-6 6 6 6" />,
    down: <path d="m7 10 5 5 5-5" />, image: <><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m4 17 5-5 4 4 3-3 4 4"/></>,
    video: <><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/></>,
    text: <path d="M5 5h14M12 5v15M8 20h8"/>, spark: <><path d="m12 3 2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3z"/><path d="m20 2 .5 1.5L22 4l-1.5.5L20 6l-.5-1.5L18 4l1.5-.5z"/></>,
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></>,
    folder: <path d="M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>,
    attach: <path d="m9 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l8-8"/>,
    chat: <path d="M21 11a8 8 0 0 1-8 8H7l-4 3V7a4 4 0 0 1 4-4h6a8 8 0 0 1 8 8z"/>,
    history: <><path d="M3 11a9 9 0 1 1 3 8M3 5v6h6M12 7v5l3 2"/></>,
    trash: <><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/></>,
    undo: <path d="m8 4-5 5 5 5M4 9h10a7 7 0 0 1 0 14"/>,
    cursor: <path d="m5 3 14 10-7 1-3 7z"/>, check: <path d="m5 12 4 4L19 6"/>,
    reference: <><rect x="3" y="7" width="14" height="14" rx="2"/><path d="M7 3h12a2 2 0 0 1 2 2v12"/></>, more: <><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
    expand: <path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5"/>
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name] || paths.spark}</svg>;
}

async function fetchJson(url, { method = "GET", body } = {}) {
  const response = await fetch(url, { method, credentials: "same-origin", cache: "no-store", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(value.error?.message || value.message || `请求失败（${response.status}）`); error.status = response.status; error.code = value.error?.code; throw error; }
  return value;
}

function Composer({ capabilities, value, onChange, mode, setMode, generationOptions, setGenerationOptions, onSend, busy, attachments, setAttachments, files, setFiles, onPick, onSkills, onCreateBlank, skillSelection, compact = false, selectedCount = 0 }) {
  const [menu, setMenu] = useState(false);
  const upload = useRef(null), menuTrigger = useRef(null), menuPopover = useRef(null);
  const models = modelOptionsForMode(capabilities, mode);
  const selectedModel = models.find(item => item.id === generationOptions.modelId);
  const review = compact ? null : describeHomeCreationReview({ content: value, mode, skillSelection });
  const updateOptions = next => setGenerationOptions(normalizeCreativeOptions({ ...generationOptions, ...next }, mode, capabilities));
  const addFiles = entries => {
    // Snapshot the live FileList before the input is reset and React runs the updater.
    const selected = Array.from(entries || []).filter(item => /^(image|video)\//.test(item.type));
    setFiles(current => [...current, ...selected].slice(0, 12));
  };
  useEffect(() => {
    if (!menu) return undefined;
    const handlePointerDown = event => {
      if (menuTrigger.current?.contains(event.target) || menuPopover.current?.contains(event.target)) return;
      setMenu(false);
    };
    const handleKeyDown = event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setMenu(false);
      queueMicrotask(() => menuTrigger.current?.focus());
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menu]);
  return <form id={compact ? undefined : "homeCreationForm"} className={`cw-composer ${compact ? "is-compact" : "home-creation-form"}`} onSubmit={event => { event.preventDefault(); onSend(); }} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!busy) addFiles(event.dataTransfer.files); }}>
    {!compact && <label htmlFor="homeCreationPrompt">{ui('今天想创造什么？')}</label>}
    {(attachments.length > 0 || files.length > 0 || selectedCount > 0) && <div className="cw-attachments">
      {selectedCount > 0 && <span className="cw-reference-chip"><Icon name="reference" size={13}/>{selectedCount} 个选中节点</span>}
      {attachments.map(item => <span key={item.id} className="cw-reference-chip"><Icon name="image" size={13}/>{item.title}<button type="button" disabled={busy} aria-label={`移除 ${item.title}`} onClick={() => setAttachments(current => current.filter(asset => asset.id !== item.id))}><Icon name="close" size={12}/></button></span>)}
      {files.map((file, index) => <span key={`${file.name}-${index}`} className="cw-reference-chip"><Icon name="attach" size={13}/>{file.name}<button type="button" disabled={busy} aria-label={`移除 ${file.name}`} onClick={() => setFiles(current => current.filter((_, i) => i !== index))}><Icon name="close" size={12}/></button></span>)}
    </div>}
    <textarea id={compact ? undefined : "homeCreationPrompt"} disabled={busy} aria-label={compact ? ui('继续对话') : ui('描述你的创作想法')} placeholder={compact ? ui('描述想法，或告诉 Agent 如何修改…') : ui('描述一个画面、故事、角色或制作任务……')} value={value} maxLength={8000} onChange={event => onChange(event.target.value)} onPaste={event => { const pasted = Array.from(event.clipboardData?.files || []); if (pasted.length) addFiles(pasted); }} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!busy && value.trim()) onSend(); } }}/>
    <div className="cw-composer-bottom"><div className="cw-composer-tools">
      <button type="button" disabled={busy} className="cw-icon-button" title={ui('上传参考素材')} aria-label={ui('上传参考素材')} onClick={() => upload.current?.click()}><Icon name="plus"/></button>
      <input disabled={busy} ref={upload} type="file" multiple accept="image/*,video/*" hidden onChange={event => { addFiles(event.target.files); event.target.value = ""; }}/>
      <button type="button" disabled={busy} className="home-creation-tool" title={ui('从资产库引用')} aria-label={ui('从资产库引用')} onClick={onPick}><Icon name="reference" size={17}/>{!compact && ui('资产库')}</button>
      {!compact && <button type="button" className="home-creation-tool" disabled={busy} onClick={onSkills}><Icon name="spark" size={16}/>{skillSelection ? `${skillSelection.skillName} · v${skillSelection.skillVersion}` : ui('技能')}</button>}
      <span className="cw-tool-divider"/>
      <div className="cw-mode-select"><select disabled={busy} aria-label={ui('创作模式')} value={mode} onChange={event => { const next = event.target.value; setMode(next); setGenerationOptions(normalizeCreativeOptions({}, next, capabilities)); }}>{CREATION_MODES.map(item => <option key={item.id} value={item.id}>{ui(item.label)}</option>)}</select><Icon name="down" size={12}/></div>
      <button ref={menuTrigger} type="button" disabled={busy} className={`cw-model-trigger ${menu ? "active" : ""}`} onClick={() => setMenu(!menu)} aria-expanded={menu} aria-haspopup="dialog" aria-controls="cw-creation-settings" aria-label={ui('生成参数')}><span>{mode === "auto" ? ui('智能匹配') : selectedModel?.label || ui('选择模型')}</span><Icon name="down" size={12}/></button>
      {!compact && <button type="button" className="home-creation-tool" disabled={busy} onClick={onCreateBlank}><Icon name="plus" size={16}/>{ui('新建空白画布')}</button>}
    </div><button type="submit" className={compact ? "cw-send" : "home-creation-submit"} disabled={busy || !value.trim()} aria-label={compact ? ui("发送消息") : undefined} aria-describedby={review ? "homeCreationReview" : undefined}>
      {busy ? <span className="cw-spinner" aria-hidden="true"/> : <Icon name="arrow" size={19}/>}
      {review && ui(busy ? "正在打开工作台…" : review.action)}
    </button></div>
    {review && <span id="homeCreationReview" role="status" className="home-creation-status">{ui(review.hint)}</span>}
    {menu && <div ref={menuPopover} id="cw-creation-settings" className="cw-parameters" role="dialog" aria-label="创作设置"><div className="cw-popover-heading"><strong>创作设置</strong><button type="button" disabled={busy} aria-label="关闭生成参数" onClick={() => setMenu(false)}><Icon name="close" size={15}/></button></div>
      {mode === "auto" ? <p>Agent 会根据你的目标判断需要图片、视频或进一步沟通。</p> : <>
        <label>模型<select disabled={busy} aria-label="生成模型" value={generationOptions.modelId || ""} onChange={event => setGenerationOptions(normalizeCreativeOptions({ modelId: event.target.value }, mode, capabilities))}>{models.length === 0 && <option value="">暂无可用模型</option>}{models.map(item => <option value={item.id} key={item.id}>{item.label}{!item.available ? " · 不可用" : ""}</option>)}</select></label>
        <div className="cw-parameter-grid">{[["ratio", "画面比例", selectedModel?.ratios], ["resolution", "清晰度", selectedModel?.resolutions]].map(([key, label, choices]) => Array.isArray(choices) && choices.length > 0 && <label key={key}>{label}<select disabled={busy} aria-label={label} value={generationOptions[key] || choices[0]} onChange={event => updateOptions({ [key]: event.target.value })}>{choices.map(item => <option key={item}>{item}</option>)}</select></label>)}
          {mode === "image" && selectedModel && <label>生成数量<select disabled={busy} aria-label="生成数量" value={generationOptions.outputCount || 1} onChange={event => updateOptions({ outputCount: Number(event.target.value) })}>{Array.from({ length: Math.min(Number(selectedModel.maxOutputs) || 1, 8) }, (_, i) => <option key={i} value={i + 1}>{i + 1} 张</option>)}</select></label>}
          {mode === "video" && selectedModel && (selectedModel.durations || selectedModel.maxDuration) && <label>时长<select disabled={busy} aria-label="视频时长" value={generationOptions.duration || selectedModel.defaultDuration || 5} onChange={event => updateOptions({ duration: Number(event.target.value) })}>{(selectedModel.durations || Array.from({ length: Math.min(30, (selectedModel.maxDuration || 15) - (selectedModel.minDuration || 4) + 1) }, (_, i) => i + (selectedModel.minDuration || 4))).map(item => <option key={item} value={item}>{item} 秒</option>)}</select></label>}
        </div>{!selectedModel?.available && <p>当前模型尚不可用，可以先在画布整理创作内容。</p>}
      </>}
    </div>}
  </form>;
}

function Workspace({ options, controller }) {
  useInterfaceLocale();
  const [capabilities, setCapabilities] = useState({ imageModels: [], videoModels: [] });
  const [projects, setProjects] = useState([]);
  const [mode, setMode] = useState("auto"), [generationOptions, setGenerationOptions] = useState({});
  const [prompt, setPrompt] = useState(""), [attachments, setAttachments] = useState([]), [files, setFiles] = useState([]);
  const [skillSelection, setSkillSelection] = useState(null);
  const [busy, setBusy] = useState(false), [actionError, setActionError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState(() => new URL(window.location.href).searchParams.has("creativeProject")
    ? "旧版创作内容仍然保留。首页已统一接入原项目，请从项目入口继续创作。" : "");
  const mounted = useRef(true), busyRef = useRef(false), launchAttempt = useRef(null);

  const refresh = useCallback(async () => {
    const results = await Promise.allSettled([
      (options.request || fetchJson)("/api/creative/capabilities"),
      typeof options.loadProjects === "function" ? options.loadProjects() : Promise.reject(new Error("项目入口尚未连接，请刷新后重试。"))
    ]);
    if (!mounted.current) return;
    if (results[0].status === "fulfilled") setCapabilities(results[0].value);
    if (results[1].status === "fulfilled") setProjects(Array.isArray(results[1].value?.projects) ? results[1].value.projects : []);
    const failure = results.find(result => result.status === "rejected");
    if (failure) setLoadError(failure.reason?.message || "暂时无法载入项目。");
    if (!failure) setLoadError("");
  }, [options]);

  const openProject = useCallback(async id => {
    if (busyRef.current) return false;
    busyRef.current = true; setBusy(true); setActionError("");
    try {
      if (typeof options.onOpenProject !== "function") throw new Error("项目入口尚未连接，请刷新后重试。");
      await options.onOpenProject(id);
      return true;
    } catch (cause) { setActionError(cause.message || "未能进入项目，请重试。"); return false; }
    finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  }, [options]);
  const deleteProject = async (project) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setActionError("");
    try {
      if (typeof options.onDeleteProject !== "function") throw new Error("删除入口尚未连接，请刷新后重试。");
      if (await options.onDeleteProject(project) === false) return;
      setProjects(current => current.filter(item => item.id !== project.id));
      setNotice("项目已删除，已有素材保留。");
      await refresh();
    } catch (cause) { setActionError(cause.message || "删除失败，项目已保留，请重试。"); }
    finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  };
  useEffect(() => {
    const deleted = event => setProjects(current => current.filter(item => item.id !== event.detail?.projectId));
    window.addEventListener("mandrama-project-deleted", deleted);
    return () => window.removeEventListener("mandrama-project-deleted", deleted);
  }, []);
  const goHome = useCallback(async () => { options.onNavigate?.("homeView"); await refresh(); }, [options, refresh]);
  useEffect(() => { mounted.current = true; void refresh(); return () => { mounted.current = false; }; }, [refresh]);
  useEffect(() => { controller.current = { refresh, openProject, goHome }; }, [refresh, openProject, goHome, controller]);
  useEffect(() => {
    if (mode !== "auto" && !generationOptions.modelId) setGenerationOptions(normalizeCreativeOptions({}, mode, capabilities));
  }, [capabilities, mode, generationOptions.modelId]);

  const pickAssets = async () => {
    if (!options.pickAssets) { setNotice("请使用上传按钮添加参考素材。"); return; }
    try {
      const picked = assetItems(await options.pickAssets());
      setAttachments(current => [...new Map([...current, ...picked].map(item => [item.id, item])).values()].slice(0, 8));
    } catch (cause) { setActionError(cause.message || "暂时无法引用素材。"); }
  };
  const pickSkill = async () => {
    if (busyRef.current) return;
    try {
      if (!options.pickSkill) throw new Error('技能入口暂不可用，请刷新后重试。');
      const choice = await options.pickSkill(skillSelection);
      if (choice) setSkillSelection(choice.clear ? null : choice);
    } catch(cause) { setActionError(cause.message || '暂时无法选择技能。'); }
  };
  const send = async (blank = false, entryIntent = "auto", prepareOnly = false) => {
    if (busyRef.current || (!blank && !prompt.trim())) return;
    busyRef.current = true; setBusy(true); setActionError("");
    const entryMode = prepareOnly ? (["image", "video"].includes(entryIntent) ? entryIntent : "auto") : mode;
    const input = {
      content: blank ? "" : prompt.trim(), mode: blank && !prepareOnly ? "auto" : entryMode,
      generationOptions: blank && !prepareOnly ? {} : normalizeCreativeOptions(prepareOnly && entryMode !== mode ? {} : generationOptions, entryMode, capabilities),
      files: blank ? [] : files, attachments: blank ? [] : attachments, skillSelection: blank ? null : skillSelection, blank, prepareOnly, intent: prepareOnly ? entryIntent : blank ? "auto" : mode
    };
    const signature = JSON.stringify({ ...input, files: input.files.map(file => [file.name, file.size, file.type, file.lastModified]) });
    if (launchAttempt.current?.signature !== signature) launchAttempt.current = { signature, id: createCreativeId("launch") };
    try {
      if (typeof options.onStartCreation !== "function") throw new Error("项目入口尚未连接，请刷新后重试。");
      const result = await options.onStartCreation({ ...input, launchId: launchAttempt.current.id });
      if (result?.accepted !== true) throw new Error(typeof result?.error === "string" ? result.error : result?.error?.message || "工作台尚未打开，内容已保留，请重试。");
      // A blank-project action does not consume the separate composer draft.
      if (!blank) { setPrompt(""); setAttachments([]); setFiles([]); }
      launchAttempt.current = null;
      void refresh();
    } catch (cause) { if (mounted.current) setActionError(cause.message || "暂时无法开始创作，内容已保留。"); }
    finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  };
  const prepareEntry = intent => send(true, intent, true);
  const entries = [
    { intent: "previs", icon: "grid", title: "3D预演台", description: "布置场景、调整机位，预演镜头关系", categories: ["skill", "template"] },
    { intent: "script", icon: "text", title: "创作剧本", description: "从故事想法开始，整理人物与剧情", categories: ["skill", "agent", "template"] },
    { intent: "character", icon: "spark", title: "设计角色", description: "建立人物设定、造型与视觉身份", categories: ["skill", "agent", "style"] },
    { intent: "storyboard", icon: "video", title: "拆分分镜", description: "把剧本展开为镜头与分镜工作流", categories: ["skill", "agent", "template"] },
    { intent: "image", icon: "image", title: "图像创作", description: "探索构图、光影与画面风格", categories: ["style"] },
    { intent: "video", icon: "video", title: "视频创作", description: "用画面和参考素材组织视频任务", categories: ["style"] },
    { intent: "assets", icon: "reference", title: "我的素材", description: "引用资产，在当前项目继续创作", categories: ["asset"] }
  ];

  return <div className="home-studio cw-director-home">
    <div className="home-content-column">
      <header className="home-studio-hero">
        <div className="home-studio-copy">
          <span className="home-studio-kicker"><i/>{ui('绘猫猫创作入口')}</span>
          <h1>{ui('晚上好，导演')}</h1>
          <p>{ui('写下目标，或者拖入一张图片。绘猫猫会把 Agent、技能、风格、资产与制作工具组织到同一次创作里。')}</p>
        </div>
        <Composer capabilities={capabilities} value={prompt} onChange={setPrompt} mode={mode} setMode={setMode} generationOptions={generationOptions} setGenerationOptions={setGenerationOptions} onSend={() => send(false, mode, true)} busy={busy} attachments={attachments} setAttachments={setAttachments} files={files} setFiles={setFiles} onPick={pickAssets} onSkills={pickSkill} skillSelection={skillSelection} onCreateBlank={() => void send(true)}/>
        {loadError && <div className="cw-inline-error" role="alert">{loadError}<button onClick={() => setLoadError("")} aria-label="关闭加载提示"><Icon name="close" size={14}/></button></div>}
        {actionError && <div className="cw-inline-error" role="alert">{actionError}<button onClick={() => setActionError("")} aria-label="关闭操作提示"><Icon name="close" size={14}/></button></div>}
        {notice && <p className="cw-notice" role="status">{notice}</p>}
      </header>
      <section id="homeCapabilities" className="home-studio-section home-capabilities" aria-labelledby="homeCapabilitiesTitle">
        <header className="home-studio-section-head"><div><span>{ui('创作能力')}</span><h2 id="homeCapabilitiesTitle">{ui('从哪里开始都可以')}</h2></div><p>{ui('剧本先在工作台筹备，定稿后交给画布制作')}</p></header>
        <div id="homeRecentTools" className="home-capability-grid home-direct-entries">
          <button type="button" className="studio-tool-card home-direct-new" disabled={busy} onClick={() => void send(true)}><span className="home-direct-art" aria-hidden="true"><Icon name="image" size={44}/><span>＋</span><Icon name="text" size={44}/></span><strong>{ui('新建画布')}</strong></button>
          {entries.filter(entry => entry.categories.includes('skill')).map(entry => <button key={entry.intent} type="button" data-entry-intent={entry.intent} className={`studio-tool-card tool-${entry.intent}`} title={ui(entry.description)} disabled={busy} onClick={() => void prepareEntry(entry.intent)}>
            <span className="studio-tool-icon" aria-hidden="true"><Icon name={entry.icon} size={28}/></span>
            <span className="studio-tool-copy"><strong>{ui(entry.title)}</strong></span>
          </button>)}
        </div>
      </section>
      <section className="home-recent-projects" aria-labelledby="homeRecentProjectsTitle">
        <header className="home-studio-section-head home-recent-projects-head">
          <div><span>{ui('继续创作')}</span><h2 id="homeRecentProjectsTitle">{ui('最近画布')}</h2></div>
          <button type="button" onClick={() => options.onNavigate?.("freeCanvasView")}>{ui('全部画布')}</button>
        </header>
        <div id="homeRecentProjects" className="home-recent-projects-track">
          {projects.slice(0, 8).map(item => <div className="home-project-card" key={item.id}>
            {safeMediaUrl(item.thumbnailUrl) && <img className="home-project-preview" src={safeMediaUrl(item.thumbnailUrl)} alt=""/>}
            <strong>{item.title || "未命名画布"}</strong><small>{item.updatedAt ? (window.HmmI18n?.date(item.updatedAt)||new Date(item.updatedAt).toLocaleDateString()) : ui('刚刚创建')}</small><small>{ui('进入画布 →')}</small>
            <button className="hm-project-open" type="button" disabled={busy} aria-label={`进入画布：${item.title || "未命名画布"}`} onClick={() => void openProject(item.id)}/>
            {options.onDeleteProject && <button className="hm-project-delete" type="button" disabled={busy} aria-label={`删除项目：${item.title || "未命名项目"}`} title={ui('删除项目')} onClick={() => void deleteProject(item)}>{ui('删除')}</button>}
          </div>)}
        </div>
      </section>
    </div>
  </div>;
}

export function mountCreativeWorkbench(container, options = {}) {
  const root = createRoot(container), controller = { current: {} };
  root.render(<Workspace options={options} controller={controller}/>);
  return { refresh: () => controller.current.refresh?.(), openProject: id => controller.current.openProject?.(id), goHome: () => controller.current.goHome?.(), destroy: () => root.unmount() };
}
