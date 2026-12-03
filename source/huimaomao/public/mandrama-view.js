import { confirmProjectDeletion } from "./creative-workspace.js?v=20261130-pixel-canvas";
import { createHomeProjectLauncher } from "./home-project-launch.js?v=20260907-delete-center-v1";
import { mountMandramaWorkbench } from "./mandrama-canvas/workbench.js?v=20261108-lossless-uploads-v1";
import {MANDRAMA_LIMITS} from './mandrama-limits.js?v=20261105-multi-episode-v1';
import {WORKFLOW_RESULT_KINDS} from './canvas-node-capabilities.js?v=20261105-workflow-results-v1';

const STAGES = Object.freeze([
  ["intake", "01", "内容接入与正史体检"],
  ["series", "02", "总设定与卷章规划"],
  ["episodes", "03", "章节与分集剧本"],
  ["assets", "04", "角色、场景与道具资产"],
  ["storyboard", "05", "导演设计与分镜"],
  ["roughcut", "06", "静态分镜"],
  ["dynamic", "07", "动态镜头"],
  ["delivery", "08", "验收与交付"]
]);

let host = null;
let projects = [];
let activeProject = null;
let activeProjectContext = null;
let activeStage = "intake";
let activeEpisodeId = "";
let initialized = false;
let active = false;
let loading = false;
let deletingProjectId = "";
let statusMessage = "";
let statusError = false;
let openAssetLibrary = null;
let openAssetLibraryPicker = null;
let uploadAssetFiles = null;
let prepareImageGeneration = null;
let openAgent = null;
let onWorkspaceContextChange = null;
let workspaceMode = "entry";
let lastWorkspaceContextKey = "";
let workbenchController = null;
let createProjectOpen = false;
let createProjectMode = "new";
let newProjectLaunchId = "";
const projectListLauncher = createHomeProjectLauncher({
  request: (...args) => apiJson(...args),
  enterProject: (projectId) => showMandrama({ projectId }),
  storage: window.sessionStorage,
  storageKey: "hmm-project-list-launch-v1"
});
let stageDialogOpen = false;
let stagePanelNodeId = "";
let entryFilter = "all";
let entrySearchQuery = "";
let agentProjectRefreshSequence = 0;

function initMandrama(options = {}) {
  if (initialized) return;
  initialized = true;
  host = options.container || document.querySelector("#mandramaViewHost");
  openAssetLibrary = typeof options.openAssetLibrary === "function" ? options.openAssetLibrary : null;
  openAssetLibraryPicker = typeof options.openAssetLibraryPicker === "function" ? options.openAssetLibraryPicker : null;
  uploadAssetFiles = typeof options.uploadAssetFiles === "function" ? options.uploadAssetFiles : null;
  prepareImageGeneration = typeof options.prepareImageGeneration === "function" ? options.prepareImageGeneration : null;
  openAgent = typeof options.openAgent === "function" ? options.openAgent : null;
  onWorkspaceContextChange = typeof options.onWorkspaceContextChange === "function"
    ? options.onWorkspaceContextChange
    : null;
  if (!host) return;
  host.addEventListener("click", handleClick);
  host.addEventListener("submit", handleSubmit);
  host.addEventListener("change", handleChange);
  host.addEventListener("input", handleInput);
  window.addEventListener("mandrama:project-updated", event => {
    void refreshProjectFromAgent(event.detail?.projectId);
  });
  window.addEventListener("mandrama-project-deleted", (event) => {
    const projectId = event.detail?.projectId;
    projects = projects.filter(project => project.id !== projectId);
    if (activeProject?.id === projectId) {
      activeProject = null;
      activeProjectContext = null;
      activeEpisodeId = "";
      workspaceMode = "entry";
      stageDialogOpen = false;
      stagePanelNodeId = "";
      const url = new URL(window.location.href);
      if (url.searchParams.get("projectId") === projectId) {
        url.searchParams.delete("projectId");
        window.history.replaceState(window.history.state, "", url);
      }
    }
    if (active) render();
  });
  render();
}

async function showMandrama({ refresh = false, projectId = "" } = {}) {
  agentProjectRefreshSequence++;
  active = true;
  if (!projects.length || refresh) await loadProjects();
  const requestedProjectId = String(projectId || "").trim();
  if (requestedProjectId) {
    const data = await apiJson("/api/mandrama/projects/" + encodeURIComponent(requestedProjectId) + "/context");
    const requestedProject = data.project;
    if (!requestedProject || requestedProject.id !== requestedProjectId) throw new Error("没有找到要进入的项目");
    if (requestedProject) {
      activeProject = { ...requestedProject, libraryAssets: data.assets || [] };
      activeProjectContext = data;
      activeStage = activeProject.activeStage || "intake";
      workspaceMode = "canvas";
      stageDialogOpen = false;
      stagePanelNodeId = "";
      syncActiveEpisode();
    }
  }
  render();
}

function hideMandrama() {
  agentProjectRefreshSequence++;
  active = false;
  workbenchController?.dispose?.();
  workbenchController = null;
  host?.replaceChildren();
}

function showMandramaEntry() {
  agentProjectRefreshSequence++;
  active = true;
  stageDialogOpen = false;
  stagePanelNodeId = "";
  workspaceMode = "entry";
  render();
}

async function refreshProjectFromAgent(projectId) {
  if (!active || workspaceMode !== "canvas" || activeProject?.id !== projectId) return;
  const sequence = ++agentProjectRefreshSequence;
  const current = () => sequence === agentProjectRefreshSequence && active && workspaceMode === "canvas" && activeProject?.id === projectId;
  try {
    const data = await apiJson(`/api/mandrama/projects/${encodeURIComponent(projectId)}/context`);
    if (!current() || data.project?.id !== projectId || data.project.revision < activeProject.revision) return;
    activeProject = { ...data.project, libraryAssets: data.assets || [] };
    activeProjectContext = data;
    replaceProject(activeProject);
    syncActiveEpisode();
    workbenchController?.update?.({ project: activeProject, unifiedContext: data, activeEpisodeId });
    notifyWorkspaceContext();
    host.querySelector(".mandrama-agent-sync-status")?.remove();
  } catch {
    if (!current()) return;
    host.querySelector(".mandrama-agent-sync-status")?.remove();
    const notice = element("aside", "mandrama-status error mandrama-agent-sync-status");
    Object.assign(notice.style, { position: "fixed", zIndex: "1250", top: "84px", left: "16px", width: "min(560px, calc(100vw - 32px))", boxSizing: "border-box", margin: "0", padding: "14px 16px", border: "1px solid rgba(255,255,255,.14)", borderRadius: "12px", background: "#202020", color: "#dedede", display: "flex", alignItems: "center", flexWrap: "wrap", gap: "12px", fontSize: "13px", lineHeight: "1.55" });
    notice.append(uiTextElement("span", "", "Agent 结果已保存，页面同步失败；本机未保存内容已保留。"));
    notice.setAttribute("role", "status");
    const retry = uiTextElement("button", "mandrama-small-button", "重试同步");
    retry.type = "button";
    retry.onclick = () => { retry.disabled = true; void refreshProjectFromAgent(projectId); };
    notice.append(retry);
    host.prepend(notice);
  }
}

async function loadProjects() {
  if (loading) return;
  loading = true;
  setStatus("正在读取项目…");
  try {
    const data = await apiJson("/api/mandrama/projects?limit=100");
    projects = Array.isArray(data.projects) ? data.projects : [];
    if (activeProject) {
      activeProject = projects.find((project) => project.id === activeProject.id) || null;
    }
    if (!activeProject && projects.length) activeProject = projects[0];
    syncActiveEpisode();
    setStatus("");
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    loading = false;
    render();
  }
}

function render() {
  if (!host) return;
  workbenchController?.dispose?.();
  workbenchController = null;
  host.replaceChildren();
  const canvasMode = Boolean(activeProject) && workspaceMode === "canvas";
  const page = element("div", `mandrama-page${canvasMode ? " is-canvas" : ""}`);
  if (canvasMode) {
    page.append(renderCanvasWorkspace());
  } else {
    page.append(renderEntryWorkspace());
  }
  if (createProjectOpen) page.append(renderCreateProjectDialog());
  host.append(page);
  notifyWorkspaceContext();
}

function notifyWorkspaceContext() {
  const projectActive = Boolean(activeProject) && workspaceMode !== "entry";
  const context = {
    mode: workspaceMode,
    projectActive,
    projectId: projectActive ? activeProject.id : "",
    projectName: projectActive ? String(activeProject.title || "") : "",
    projectVersion: projectActive
      ? String(activeProject.revision || activeProject.updatedAt || "current")
      : ""
  };
  const contextKey = `${context.mode}:${context.projectId}:${context.projectVersion}:${context.projectName}:${context.projectActive ? "active" : "entry"}`;
  if (contextKey === lastWorkspaceContextKey) return;
  lastWorkspaceContextKey = contextKey;
  onWorkspaceContextChange?.(context);
}

function renderEntryWorkspace() {
  const entry = element("main", "mandrama-entry");
  const header = element("header", "mandrama-entry-header");
  const heading = element("div", "mandrama-entry-heading");
  heading.append(
    uiTextElement("h1", "", "我的项目"),
    uiTextElement("p", "", "选择项目进入自由画布，或从新的想法开始创作。")
  );
  header.append(heading);

  const toolbar = element("div", "mandrama-entry-toolbar");
  const tabs = element("nav", "mandrama-entry-tabs");
  tabs.setAttribute("aria-label", "项目筛选");
  [
    ["all", "全部"],
    ["active", "制作中"],
    ["archived", "已归档"]
  ].forEach(([filter, label]) => {
    const button = uiTextElement("button", entryFilter === filter ? "is-active" : "", label);
    button.type = "button";
    button.dataset.action = "filter-projects";
    button.dataset.filter = filter;
    button.setAttribute("aria-pressed", String(entryFilter === filter));
    tabs.append(button);
  });

  const controls = element("div", "mandrama-entry-controls");
  const search = element("label", "mandrama-entry-search");
  setInterfaceAttribute(search, 'aria-label', "搜索项目");
  search.append(textElement("span", "", "⌕"));
  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.name = "projectSearch";
  searchInput.value = entrySearchQuery;
  setInterfaceAttribute(searchInput,"placeholder","搜索项目");
  searchInput.autocomplete = "off";
  search.append(searchInput);
  const importButton = uiTextElement("button", "mandrama-entry-import", "导入小说或剧本");
  importButton.type = "button";
  importButton.dataset.action = "import-project";
  const communityButton=uiTextElement('button','mandrama-entry-import','灵感与工作流');communityButton.type='button';communityButton.dataset.action='workflow-community';
  controls.append(communityButton, importButton, search);
  toolbar.append(tabs, controls);
  header.append(toolbar);
  entry.append(header, renderEntryProjectList(), renderStatus());
  return entry;
}

function renderEntryProjectList() {
  const visibleProjects = filteredEntryProjects();
  const section = element("section", "mandrama-entry-library");
  const meta = element("div", "mandrama-entry-library-meta");
  meta.append(
    uiTextElement("strong", "", "项目"),
    uiTextElement("span", "mandrama-entry-result-count", "{count} 个项目",{count:visibleProjects.length})
  );
  const track = element("div", "mandrama-entry-projects");
  track.append(renderEntryCreateCard());
  for (const project of visibleProjects) track.append(renderEntryProjectCard(project));
  if (!visibleProjects.length) {
    const empty = element("article", "mandrama-entry-empty");
    empty.append(
      uiTextElement("strong", "", projects.length ? "没有符合条件的项目" : "还没有漫剧项目"),
      uiTextElement("p", "", projects.length ? "换一个关键词或筛选条件试试。" : "点击左侧卡片新建项目，或导入已有小说与剧本。")
    );
    track.append(empty);
  }
  section.append(meta, track);
  return section;
}

function renderEntryCreateCard() {
  const card = element("button", "mandrama-entry-create-card");
  card.type = "button";
  card.dataset.action = "new-project";
  card.append(
    textElement("span", "mandrama-entry-create-icon", "+"),
    uiTextElement("strong", "", "进入创作"),
    uiTextElement("small", "", "新建项目")
  );
  return card;
}

function renderEntryProjectCard(project) {
  const card = element("div", "mandrama-entry-project-card");
  const enter = element("button", "hm-project-open");
  enter.type = "button";
  enter.dataset.action = "resume-project";
  enter.dataset.projectId = project.id;
  setInterfaceAttribute(enter,"aria-label","进入项目：{title}",{title:project.title || "未命名项目"});
  const remove = uiTextElement("button", "hm-project-delete", "删除");
  remove.type = "button";
  remove.dataset.action = "delete-project";
  remove.dataset.projectId = project.id;
  remove.title = "删除项目";
  setInterfaceAttribute(remove,"aria-label","删除项目：{title}",{title:project.title || "未命名项目"});
  enter.disabled = remove.disabled = Boolean(deletingProjectId);
  if(project.workspace?.kind==='team'&&!['owner','admin'].includes(project.workspace.role))remove.disabled=true;
  const free = project.canvasMode === "free";
  const completed = STAGES.filter(([id]) => project.stageStates?.[id]?.status === "completed").length;
  const percent = Math.round((completed / STAGES.length) * 100);
  const activeStageLabel = stageLabel(project.activeStage);
  const heading = element("header", "mandrama-entry-card-heading");
  heading.append(
    uiTextElement("span", "", project.workspace?.kind==='team' ? `${project.workspace.name} · ${project.workspace.canWrite?'团队项目':'只读'}` : project.status === "archived" ? "已归档" : "制作中"),
    uiTextElement("small", "", "修订 {revision}",{revision:project.revision||1})
  );
  const progress = element("div", "mandrama-entry-progress");
  const bar = element("i");
  bar.style.width = `${percent}%`;
  progress.append(bar);
  card.append(
    enter, remove, heading,
    textElement("h2", "", project.title || "未命名漫剧"),
    uiTextElement("p", "", free ? "在智能画布中继续创作" : project.nextAction || project.workflow?.nextAction || `继续制作 · ${activeStageLabel}`),
    progress,
    uiTextElement("small", "mandrama-entry-progress-copy", free ? "自由创作项目" : `${completed} / ${STAGES.length} 阶段完成 · ${percent}%`),
    uiTextElement("span", "mandrama-entry-card-action", free ? "进入智能画布 →" : `进入 ${activeStageLabel}  →`)
  );
  return card;
}

function filteredEntryProjects() {
  const query = entrySearchQuery.trim().toLocaleLowerCase("zh-CN");
  return projects.filter((project) => {
    const archived = project.status === "archived";
    if (entryFilter === "active" && archived) return false;
    if (entryFilter === "archived" && !archived) return false;
    if (!query) return true;
    return [project.title, project.nextAction, project.workflow?.nextAction, stageLabel(project.activeStage)]
      .filter(Boolean)
      .some((value) => String(value).toLocaleLowerCase("zh-CN").includes(query));
  });
}

function entryProjectCountLabel(visibleCount) {
  if (entryFilter === "all" && !entrySearchQuery.trim()) return `${projects.length} 个项目`;
  return `${visibleCount} / ${projects.length} 个项目`;
}

function refreshEntryProjectList() {
  const current = host?.querySelector(".mandrama-entry-library");
  if (!current || workspaceMode !== "entry") return;
  current.replaceWith(renderEntryProjectList());
}

function renderCreateProjectDialog() {
  const backdrop = element("div", "mandrama-dialog-backdrop");
  const dialog = element("section", "mandrama-dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "mandrama-create-title");

  const heading = element("header", "mandrama-dialog-heading");
  const copy = element("div", "mandrama-dialog-copy");
  const importing = createProjectMode === "import";
  const kicker = textElement("span", "mandrama-dialog-kicker", importing ? "导入内容" : "新建项目");
  const title = textElement("h2", "", importing ? "导入小说或剧本" : "新建项目");
  title.id = "mandrama-create-title";
  copy.append(kicker, title, textElement("p", "", importing
    ? "原始文件会保存为不可覆盖版本，并进入包含 01 至 08 的统一自由画布。"
    : "创建后直接进入 01 至 08 统一自由画布，业务门仍按阶段顺序生效。"));
  const close = uiTextElement("button", "mandrama-dialog-close", "关闭");
  close.type = "button";
  close.dataset.action = "close-create-project";
  close.setAttribute("aria-label", "关闭新建项目窗口");
  heading.append(copy, close);

  const form = element("form", "mandrama-dialog-form");
  form.dataset.form = "create-project";
  const label = element("label", "mandrama-dialog-field");
  label.append(textElement("span", "", "项目名称"));
  const input = document.createElement("input");
  input.type = "text";
  input.name = "title";
  input.placeholder = "例如：月蚀档案 · 第一季";
  input.autocomplete = "off";
  input.maxLength = 80;
  input.required = true;
  input.dataset.autofocus = "true";
  label.append(input, textElement("small", "", "后续可在项目设置中修改，不影响已有版本和回执。"));

  if (importing) {
    form.append(label);
    const kind = fieldSelect("内容类型", "kind", [
      ["novel", "小说"],
      ["complete_script", "完整剧本"],
      ["episode_scripts", "分集剧本"],
      ["outline", "故事大纲"],
      ["storyboard_script", "分镜剧本"]
    ], "novel");
    kind.classList.add("mandrama-dialog-field");
    const source = fieldTextarea("粘贴原始内容", "content", "", "可以直接粘贴；也可以在下方选择本机 UTF-8 文本文件。");
    source.classList.add("mandrama-dialog-field");
    const fileLabel = element("label", "mandrama-dialog-field");
    fileLabel.append(textElement("span", "", "从电脑选择文件"));
    const file = document.createElement("input");
    file.type = "file";
    file.name = "sourceFile";
    file.accept = ".txt,.md,.markdown,.json,text/plain,text/markdown,application/json";
    fileLabel.append(file, textElement("small", "", "选择文件会打开电脑文件夹；文件内容只在提交时读取。"));
    form.append(kind, source, fileLabel);
  } else {
    form.append(label);
  }

  const actions = element("div", "mandrama-dialog-actions");
  const cancel = uiTextElement("button", "mandrama-secondary", "取消");
  cancel.type = "button";
  cancel.dataset.action = "close-create-project";
  const submit = textElement("button", "mandrama-primary", importing ? "导入并进入内容接入" : "创建并进入智能画布");
  submit.type = "submit";
  actions.append(cancel, submit);
  form.append(actions);
  dialog.append(heading, form);
  backdrop.append(dialog);
  queueMicrotask(() => input.isConnected && input.focus());
  return backdrop;
}

function renderCanvasWorkspace() {
  const canvasHost = element("div", "mandrama-canvas-host");
  canvasHost.setAttribute("aria-live", "polite");
  queueMicrotask(() => {
    if (!active || !canvasHost.isConnected || workspaceMode !== "canvas" || !activeProject) return;
    workbenchController = mountMandramaWorkbench({
      container: canvasHost,
      project: activeProject,
      unifiedContext: activeProjectContext,
      activeEpisodeId,
      onSelectEpisode: (episodeId) => {
        if (!activeProject.episodes?.some((episode) => episode.id === episodeId)) return;
        activeEpisodeId = episodeId;
        render();
      },
      onReturnToEntry: () => {
        stageDialogOpen = false;
        stagePanelNodeId = "";
        workspaceMode = "entry";
        render();
      },
      onOpenStage: (stageId, context = {}) => {
        if (!["intake", "series", "episodes"].includes(stageId)) return;
        activeStage = stageId;
        stagePanelNodeId = String(context.nodeId || "");
        stageDialogOpen = true;
        workbenchController?.update?.(canvasStagePanelProps());
      },
      onCloseStage: (options = {}) => {
        if (!stageDialogOpen) return;
        stageDialogOpen = false;
        stagePanelNodeId = "";
        workbenchController?.update?.(canvasStagePanelProps());
      },
      ...canvasStagePanelProps(),
      onDeleteProject: deleteProject,
      onOpenAssets: () => openAssetLibrary?.(),
      onUploadAsset: handleCanvasAssetUpload,
      onPickAsset: handleCanvasAssetPick,
      onPrepareImageGeneration: handleCanvasImageGeneration,
      onLockAsset: handleCanvasAssetLock,
      onRunWorkflow: handleCanvasWorkflow,
      onSavePrevis: handleSavePrevis,
      onSaveShot: handleCanvasShotSave,
      onLockStaticFrame: handleCanvasStaticLock,
      onEstimateDynamic: handleCanvasDynamicEstimate,
      onProductionAction: handleProductionAction,
      onOpenAgent: (context = {}) => {
        const node = context.node || null;
        const prompt = context.prompt || (node
          ? `请结合当前漫剧项目，查看画布节点“${node.label || node.id || "未命名节点"}”（阶段：${node.stageId || "待整理"}，状态：${node.status || "待处理"}），解释其上下游关系并建议下一步。`
          : "请结合当前项目，说明当前进度、待确认事项和下一步。");
        return openAgent?.({ projectId: activeProject.id, prompt, autoStart: false });
      }
    });
  });
  return canvasHost;
}

function canvasStagePanelProps() {
  return {
    stagePanelElement: stageDialogOpen ? renderCanvasStagePanel() : null,
    stagePanelStageId: activeStage,
    stagePanelNodeId
  };
}

function renderCanvasStagePanel() {
  const stage = STAGES.find(([id]) => id === activeStage) || STAGES[0];
  const sheet = element("section", "mandrama-stage-sheet");
  sheet.setAttribute("role", "region");
  sheet.setAttribute("aria-labelledby", "mandrama-stage-sheet-title");
  const heading = element("header", "mandrama-stage-sheet-heading");
  const copy = element("div", "mandrama-stage-sheet-copy");
  const title = textElement("h2", "", `${stage[1]} · ${stage[2]}`);
  title.id = "mandrama-stage-sheet-title";
  copy.append(title, textElement("p", "", `${stageDescription(activeStage)} 保存后仍停留在当前自由画布。`));
  const close = uiTextElement("button", "mandrama-dialog-close", "关闭");
  close.type = "button";
  close.dataset.action = "close-stage-dialog";
  close.setAttribute("aria-label", "关闭阶段编辑窗口");
  heading.append(copy, close);
  sheet.append(heading, renderStagePanel({ embedded: true }), renderStatus());
  return sheet;
}

function renderStagePanel({ embedded = false } = {}) {
  const panel = element("section", "mandrama-stage-panel");
  const heading = element("header", "mandrama-stage-heading");
  const stage = STAGES.find(([id]) => id === activeStage) || STAGES[0];
  heading.append(
    textElement("span", "", `阶段 ${stage[1]}`),
    textElement("h2", "", stage[2]),
    textElement("p", "", stageDescription(activeStage))
  );
  if (!embedded) panel.append(heading);
  const renderer = {
    intake: renderIntake,
    series: renderSeries,
    episodes: renderEpisodes,
    storyboard: renderStoryboard,
    assets: renderAssets,
    roughcut: renderRoughcut,
    dynamic: renderDynamic,
    delivery: renderDelivery
  }[activeStage];
  panel.append(renderer());
  return panel;
}

function renderIntake() {
  const form = element("form", "mandrama-form");
  form.dataset.form = "intake";
  const source = activeProject.sourceVersions?.at(-1);
  form.append(
    fieldSelect("内容类型", "kind", [
      ["complete_script", "完整剧本"],
      ["episode_scripts", "分集剧本"],
      ["novel", "小说"],
      ["outline", "故事大纲"],
      ["storyboard_script", "分镜剧本"],
      ["idea", "构思"]
    ], source?.kind || "complete_script"),
    fieldSelect("处理模式", "mode", [
      ["original", "原样导入"],
      ["inspect", "仅检查"],
      ["complete_after_confirm", "确认后补全"],
      ["optimized_copy", "生成优化副本"]
    ], source?.mode || "original"),
    fieldTextarea("原始内容", "content", source?.content || "", "完整剧本默认原样导入；保存后该原稿版本不可覆盖。"),
    fieldTextarea("独立工作稿（仅优化/补全模式）", "workingContent", "", "AI 修改只能写入这里，不能覆盖上面的原稿。"),
    submitButton("保存不可变原稿")
  );
  return form;
}

function renderSeries() {
  const form = element("form", "mandrama-form mandrama-grid-form");
  form.dataset.form = "series";
  const series = activeProject.series || {};
  form.append(
    fieldInput("总集数", "episodeCount", series.episodeCount || 1, "number"),
    fieldInput("单集目标时长（秒）", "targetDurationSeconds", series.targetDurationSeconds || 60, "number"),
    fieldTextarea("世界观与背景规则", "world", series.world || ""),
    fieldTextarea("主要人物与成长线", "characters", series.characters || ""),
    fieldTextarea("不可违背的正史规则", "canon", series.canon || "", "AI 只能提出候选，人工确认后才形成新的正史版本。"),
    fieldTextarea("卷结构规划", "volumePlan", series.volumePlan || "", "卷 → 章 → 场景；不要与漫剧单集强行一一对应。"),
    fieldTextarea("章节结构规划", "chapterPlan", series.chapterPlan || ""),
    fieldTextarea("主线冲突", "conflict", series.conflict || ""),
    fieldTextarea("阶段高潮", "climax", series.climax || ""),
    fieldTextarea("结局方向", "ending", series.ending || ""),
    fieldTextarea("导演风格基因", "directorDna", series.directorDna || ""),
    fieldTextarea("美术风格基因", "artDna", series.artDna || ""),
    submitButton("保存总设定与卷章规划")
  );
  const count=form.querySelector('[name="episodeCount"]'),duration=form.querySelector('[name="targetDurationSeconds"]');
  Object.assign(count,{min:String(MANDRAMA_LIMITS.seriesPlanning.minEpisodes),max:String(MANDRAMA_LIMITS.seriesPlanning.maxEpisodes),step:'1'});
  Object.assign(duration,{min:String(MANDRAMA_LIMITS.seriesPlanning.minTargetSeconds),max:String(MANDRAMA_LIMITS.seriesPlanning.maxTargetSeconds),step:'1'});
  return form;
}

function renderEpisodes() {
  const wrap = element("div", "mandrama-episode-stack");
  const toolbar = element("section", "mandrama-episode-adapt");
  toolbar.append(
    textElement("div", "", "章节剧本自动改编为分集剧本"),
    textElement("p", "", "绘猫猫会按目标时长、剧情钩子和章集映射生成并润色草稿；不会自动审批，也不会静默修改正史。")
  );
  const adapt = textElement("button", "mandrama-secondary", "交给绘猫猫自动改编");
  adapt.type = "button";
  adapt.dataset.action = "adapt-episodes";
  toolbar.append(adapt);
  wrap.append(toolbar);
  for (const episode of activeProject.episodes || []) {
    const form = element("form", "mandrama-episode-card");
    form.dataset.form = "episode";
    form.dataset.episodeId = episode.id;
    const head = element("header", "");
    head.append(
      textElement("strong", "", `${String(episode.index).padStart(2, "0")} · ${episode.title}`),
      textElement("span", episode.script?.approvedAt ? "approved" : "pending", episode.script?.approvedAt ? "已审批" : "待审批")
    );
    form.append(
      head,
      fieldInput("分集标题", "title", episode.title),
      fieldTextarea("本集目标", "goal", episode.goal || ""),
      fieldTextarea("核心冲突 / 反转 / 钩子", "conflictPack", [episode.conflict, episode.reversal, episode.hook].filter(Boolean).join("\n")),
      fieldTextarea("分集剧本", "script", episode.script?.content || "", "修改剧本只会使本集第 4—8 阶段失效，历史原稿仍保留。")
    );
    const actions = element("div", "mandrama-form-actions");
    actions.append(submitButton("保存本集", "save-episode"));
    const approve = textElement("button", "mandrama-secondary", "审批本集剧本");
    approve.type = "button";
    approve.dataset.action = "approve-episode";
    approve.dataset.episodeId = episode.id;
    actions.append(approve);
    form.append(actions);
    wrap.append(form);
  }
  return wrap;
}

function renderStoryboard() {
  const episode = activeEpisode();
  const wrap = element("div", "mandrama-stage-body");
  wrap.append(renderEpisodePicker());
  if (!episode) return wrap;
  const form = element("form", "mandrama-form");
  form.dataset.form = "storyboard";
  const shotJson = JSON.stringify(episode.shots || [], null, 2);
  form.append(
    fieldTextarea("镜头 JSON", "shots", shotJson, "每个镜头保留稳定 shotId、景别、机位、动作、声音、对白、时长、进入状态、离开状态和叙事目的。"),
    submitButton("保存本集分镜")
  );
  wrap.append(form);
  return wrap;
}

function renderAssets() {
  const episode = activeEpisode();
  const wrap = element("div", "mandrama-stage-body");
  wrap.append(renderEpisodePicker());
  if (!episode) return wrap;
  const form = element("form", "mandrama-form");
  form.dataset.form = "assets";
  form.append(
    fieldTextarea("资产关联 JSON", "assets", JSON.stringify(episode.assets || [], null, 2), "资产需包含 id、scope（series/episode）、kind、name、sha256 和 source。"),
    submitButton("保存资产关联")
  );
  if (openAssetLibrary) {
    const button = textElement("button", "mandrama-secondary", "打开统一资产库");
    button.type = "button";
    button.dataset.action = "open-assets";
    form.append(button);
  }
  wrap.append(form);
  return wrap;
}

function renderRoughcut() {
  const episode = activeEpisode();
  const wrap = element("div", "mandrama-stage-body");
  wrap.append(renderEpisodePicker());
  if (!episode) return wrap;
  if (episode.roughcut?.videoUrl) {
    const result = element("div", "mandrama-artifact-card");
    result.append(
      textElement("strong", "", "静态粗剪已生成"),
      textElement("span", "", `${episode.roughcut.durationSeconds}s · SHA-256 ${episode.roughcut.artifactHash.slice(0, 12)}…`)
    );
    const video = document.createElement("video");
    video.controls = true;
    video.preload = "metadata";
    video.src = episode.roughcut.videoUrl;
    result.append(video);
    wrap.append(result);
  }
  const form = element("form", "mandrama-form");
  form.dataset.form = "roughcut";
  form.enctype = "multipart/form-data";
  for (const shot of episode.shots || []) {
    const label = element("label", "mandrama-field");
    label.append(textElement("span", "", `镜头 ${shot.number} 关键帧`));
    const input = document.createElement("input");
    input.type = "file";
    input.name = `shot-${shot.id}`;
    input.accept = "image/jpeg,image/png,image/webp";
    input.required = true;
    label.append(input);
    form.append(label);
  }
  const subtitles = element("label", "mandrama-check");
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.name = "subtitlesEnabled";
  checkbox.checked = true;
  subtitles.append(checkbox, document.createTextNode("启用对白字幕"));
  form.append(subtitles, submitButton("用 FFmpeg 生成零模型费用粗剪"));
  wrap.append(form);
  return wrap;
}

function renderDynamic() {
  const episode = activeEpisode();
  const wrap = element("div", "mandrama-stage-body");
  wrap.append(renderEpisodePicker());
  if (!episode) return wrap;
  const notice = element("div", "mandrama-cost-notice");
  notice.append(
    textElement("strong", "", "付费失败关闭"),
    textElement("p", "", "使用已配置并应用的视频模型；价格或通道未配置时不会提交。生成前需确认本次费用。")
  );
  wrap.append(notice);
  const form = element("form", "mandrama-inline-form");
  form.dataset.form = "estimate";
  form.append(fieldInput("模型（留空使用已配置模型）", "model", ""), submitButton("计算逐镜费用"));
  wrap.append(form);
  const candidates = episode.dynamic?.candidates || [];
  for (const shot of episode.shots || []) {
    const card = element("article", "mandrama-shot-card");
    card.append(
      textElement("strong", "", `镜头 ${shot.number}`),
      textElement("span", "", `${shot.durationSeconds}s · ${shot.action || "未填写动作"}`)
    );
    const shotCandidates = candidates.filter((candidate) => candidate.shotId === shot.id);
    if (!shotCandidates.length) card.append(textElement("p", "", "暂无候选。"));
    for (const candidate of shotCandidates) {
      const row = element("div", "mandrama-candidate");
      row.append(textElement("code", "", candidate.id), textElement("span", "", candidate.selected ? "已选中" : candidate.status));
      if (!candidate.selected) {
        const select = textElement("button", "mandrama-small-button", "选择");
        select.type = "button";
        select.dataset.action = "select-candidate";
        select.dataset.shotId = shot.id;
        select.dataset.candidateId = candidate.id;
        row.append(select);
      }
      card.append(row);
    }
    wrap.append(card);
  }
  return wrap;
}

function renderDelivery() {
  const episode = activeEpisode();
  const wrap = element("div", "mandrama-stage-body");
  wrap.append(renderEpisodePicker());
  if (!episode) return wrap;
  if (episode.delivery) {
    wrap.append(textElement("div", "mandrama-success", `本集已验收 · SHA-256 ${episode.delivery.artifactHash}`));
  }
  const form = element("form", "mandrama-form");
  form.dataset.form = "delivery";
  form.append(
    fieldTextarea("质检结论", "qualityChecks", "", "逐行记录编码、字幕、音频、连续性和人工验收结果。"),
    submitButton("生成制作报告并交付")
  );
  wrap.append(form);
  return wrap;
}

function renderEpisodePicker() {
  const label = element("label", "mandrama-episode-picker");
  label.append(textElement("span", "", "当前分集"));
  const select = document.createElement("select");
  select.name = "activeEpisode";
  for (const episode of activeProject.episodes || []) {
    const option = document.createElement("option");
    option.value = episode.id;
    option.textContent = `${String(episode.index).padStart(2, "0")} · ${episode.title}`;
    option.selected = episode.id === activeEpisodeId;
    select.append(option);
  }
  label.append(select);
  return label;
}

function renderStatus() {
  const status = textElement("p", `mandrama-status${statusError ? " error" : ""}`, statusMessage);
  status.setAttribute("aria-live", "polite");
  return status;
}

async function deleteProject(projectOrId = activeProject?.id) {
  const projectId = typeof projectOrId === "object" ? projectOrId?.id : projectOrId;
  const project = activeProject?.id === projectId ? activeProject : projects.find(item => item.id === projectId);
  if (!project || deletingProjectId) return false;
  deletingProjectId = projectId;
  try {
    if (!await confirmProjectDeletion(project)) return false;
    await apiJson("/api/mandrama/projects/" + encodeURIComponent(projectId), {
      method: "DELETE", body: { expectedRevision: project.revision }
    });
    window.dispatchEvent(new CustomEvent("mandrama-project-deleted", { detail: { projectId } }));
    await loadProjects();
    setStatus("项目已删除，已有素材保留。");
    return true;
  } catch (error) {
    setStatus(error.message || "删除失败，项目已保留，请重试。", true);

    return false;
  } finally { deletingProjectId = ""; if (workspaceMode === "entry") render(); }
}

async function handleClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "filter-projects") {
    entryFilter = ["all", "active", "archived"].includes(button.dataset.filter)
      ? button.dataset.filter
      : "all";
    render();
  } else if (action === "new-project") {
    createProject("new");
  } else if (action === 'workflow-community') {
    await openWorkflowCommunity();
  } else if (action === "import-project") {
    createProject("import");
  } else if (action === "close-create-project") {
    createProjectOpen = false;
    render();
  } else if (action === "select-project") {
    await selectProject(button.dataset.projectId);
  } else if (action === "delete-project") {
    await deleteProject(button.dataset.projectId);
  } else if (action === "resume-project") {
    await selectProject(button.dataset.projectId, { resume: true });
  } else if (action === "workspace-entry") {
    stageDialogOpen = false;
    stagePanelNodeId = "";
    workspaceMode = "entry";
    render();
  } else if (action === "close-stage-dialog") {
    stageDialogOpen = false;
    stagePanelNodeId = "";
    workbenchController?.update?.(canvasStagePanelProps());
  } else if (action === "approve-episode") {
    await runProjectAction(`/episodes/${encodeURIComponent(button.dataset.episodeId)}/approve`, {}, "本集剧本已审批");
  } else if (action === "adapt-episodes") {
    const prompt = [
      `为漫剧项目“${activeProject?.title || "未命名漫剧"}”把章节内容自动改编为分集剧本。`,
      "请读取当前项目的原始内容、总设定、卷章规划和现有分集。",
      "保留正史与章节到分集的改编映射，按单集目标时长重组场景断点和结尾钩子。",
      "允许润色对白、节奏和画面化表达，但不得新增或改写正史事实。",
      "只写入分集剧本草稿，不得代替人工审批；完成后列出每集来源章节和修改摘要。"
    ].join("\n");
    await openAgent?.({ prompt, projectId: activeProject?.id || "", autoStart: true });
  } else if (action === "open-assets") {
    openAssetLibrary?.();
  } else if (action === "select-candidate") {
    await runProjectAction(
      `/episodes/${encodeURIComponent(activeEpisodeId)}/shots/${encodeURIComponent(button.dataset.shotId)}/candidates/${encodeURIComponent(button.dataset.candidateId)}/select`,
      {},
      "候选已选中"
    );
  }
}

function createProject(mode = "new") {
  if (mode !== "import") {
    if (loading) return;
    if (!newProjectLaunchId) {
      try { newProjectLaunchId = window.sessionStorage.getItem("hmm-project-list-pending-launch") || ""; } catch {}
      newProjectLaunchId ||= `project-list:${crypto.randomUUID()}`;
      try { window.sessionStorage.setItem("hmm-project-list-pending-launch", newProjectLaunchId); } catch {}
    }
    void runAction(async () => {
      await projectListLauncher.start({ launchId: newProjectLaunchId, blank: true, mode: "auto", entryIntent: "auto" });
      newProjectLaunchId = "";
      try { window.sessionStorage.removeItem("hmm-project-list-pending-launch"); } catch {}
    }, "项目已创建，已进入智能画布");
    return;
  }
  createProjectMode = mode === "import" ? "import" : "new";
  createProjectOpen = true;
  render();
}

async function handleSubmit(event) {
  const form = event.target.closest("form[data-form]");
  if (!form) return;
  event.preventDefault();
  try {
    const values = Object.fromEntries(new FormData(form));
    const formType = form.dataset.form;
    if (formType === "create-project") {
      const title = String(values.title || "").trim();
      if (!title) return;
      const sourceFile = createProjectMode === "import" ? (form.elements.sourceFile?.files?.[0] || null) : null;
      const sourceContent = createProjectMode === "import"
        ? String((sourceFile ? await sourceFile.text() : "") || values.content || "").trim()
        : "";
      if (createProjectMode === "import" && !sourceContent) {
        throw new Error("请粘贴原始内容，或从电脑选择一个文本文件");
      }
      await runAction(async () => {
        const data = await apiJson("/api/mandrama/projects", { method: "POST", body: { title } });
        projects.unshift(data.project);
        activeProject = data.project;
        activeStage = "intake";
        workspaceMode = "canvas";
        stageDialogOpen = false;
        stagePanelNodeId = "";
        createProjectOpen = false;
        syncActiveEpisode();
        if (createProjectMode === "import") {
          const imported = await apiJson(`/api/mandrama/projects/${encodeURIComponent(activeProject.id)}/content`, {
            method: "POST",
            body: {
              kind: values.kind || "novel",
              mode: "original",
              content: sourceContent,
              expectedRevision: activeProject.revision
            }
          });
          activeProject = imported.project;
          replaceProject(activeProject);
          syncActiveEpisode();
        }
      }, "项目已创建");
    } else if (formType === "intake") {
      await runProjectAction("/content", {
        kind: values.kind,
        mode: values.mode,
        content: values.content,
        workingContent: values.workingContent
      }, "原稿已保存为不可变版本");
    } else if (formType === "series") {
      await runProjectAction("/series", {
        episodeCount: Number(values.episodeCount),
        targetDurationSeconds: Number(values.targetDurationSeconds),
        world: values.world,
        characters: values.characters,
        canon: values.canon,
        volumePlan: values.volumePlan,
        chapterPlan: values.chapterPlan,
        conflict: values.conflict,
        climax: values.climax,
        ending: values.ending,
        directorDna: values.directorDna,
        artDna: values.artDna
      }, "剧集总纲已保存", "PUT");
    } else if (formType === "episode") {
      const lines = String(values.conflictPack || "").split("\n");
      await runProjectAction("/episodes", {
        id: form.dataset.episodeId,
        title: values.title,
        goal: values.goal,
        conflict: lines[0] || "",
        reversal: lines[1] || "",
        hook: lines[2] || "",
        script: { content: values.script }
      }, "分集剧本已保存", "PUT");
    } else if (formType === "storyboard") {
      await runProjectAction(`/episodes/${encodeURIComponent(activeEpisodeId)}/storyboard`, {
        shots: parseJsonField(values.shots, "镜头 JSON")
      }, "分镜已保存", "PUT");
    } else if (formType === "assets") {
      await runProjectAction(`/episodes/${encodeURIComponent(activeEpisodeId)}/assets`, {
        assets: parseJsonField(values.assets, "资产关联 JSON")
      }, "资产关联已保存", "PUT");
    } else if (formType === "roughcut") {
      await submitRoughcut(form);
    } else if (formType === "estimate") {
      await runProjectAction(`/episodes/${encodeURIComponent(activeEpisodeId)}/video/estimate`, {
        model: values.model
      }, "费用估算已生成");
    } else if (formType === "delivery") {
      await runProjectAction(`/episodes/${encodeURIComponent(activeEpisodeId)}/delivery`, {
        status: "approved",
        qualityChecks: String(values.qualityChecks || "").split("\n").map((line) => line.trim()).filter(Boolean)
      }, "制作报告已生成");
    }
  } catch (error) {
    setStatus(error.message, true);
    render();
  }
}

function handleChange(event) {
  if (event.target.name === "activeEpisode") {
    activeEpisodeId = event.target.value;
    render();
  }
}

function handleInput(event) {
  if (event.target?.name !== "projectSearch") return;
  entrySearchQuery = event.target.value;
  refreshEntryProjectList();
}

async function selectProject(projectId) {
  await runAction(async () => {
    const data = await apiJson(`/api/mandrama/projects/${encodeURIComponent(projectId)}`);
    activeProject = data.project;
    activeStage = activeProject.activeStage || "intake";
    syncActiveEpisode();
    workspaceMode = "canvas";
    stageDialogOpen = false;
    stagePanelNodeId = "";
  });
}

function handleCanvasAssetUpload(context = {}) {
  return new Promise((resolve, reject) => {
    if (!uploadAssetFiles || !activeProject) {
      reject(new Error("主站上传能力暂不可用"));
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/jpeg,image/png,image/webp";
    input.multiple = true;
    input.hidden = true;
    document.body.append(input);
    input.addEventListener("cancel", () => { input.remove(); resolve([]); }, { once: true });
    input.addEventListener("change", async () => {
      try {
        const files = [...(input.files || [])];
        if (!files.length) {
          resolve([]);
          return;
        }
        const assetProject = await ensureMandramaAssetProject();
        const assets = await uploadAssetFiles(files, {
          projectId: assetProject.id,
          kind: normalizeCanvasAssetKind(context.kind)
        });
        if (context.purpose !== "reference") await attachCanvasAssets(assets, context);
        resolve(assets);
      } catch (error) {
        reject(error);
      } finally {
        input.remove();
      }
    }, { once: true });
    input.click();
  });
}

async function handleCanvasAssetPick(context = {}) {
  if (!openAssetLibraryPicker) throw new Error("主站资产库选择能力暂不可用");
  const kind = normalizeCanvasAssetKind(context.kind);
  const selection = await openAssetLibraryPicker({
    projectId: activeProject?.id || '',
    context: "image-studio",
    title: `选择${canvasAssetKindLabel(kind)}资产`,
    ...(context.purpose === "static-frame" ? {} : { allowedKinds: [kind] }),
    allowedMediaTypes: ["image"],
    max: 4
  });
  const assets = selection?.assets || [];
  if (assets.length && !["reference", "static-frame"].includes(context.purpose)) await attachCanvasAssets(assets, context);
  return assets;
}

async function handleCanvasImageGeneration(context = {}) {
  const episode = activeProject?.episodes?.find(item=>item.id===context.episodeId), shot = episode?.shots?.find(item=>item.id===context.shotId);
  const lockedSubject = (episode?.assets || []).some(asset=>shot?.assetIds?.includes(asset.id)&&asset.identityLock);
  if(activeProject?.workspace?.kind==='team' || lockedSubject){
    const projectId=activeProject.id,prompt=[context.prompt||'',context.style?'风格约束：'+context.style:''].filter(Boolean).join('\n'),assets=await openProjectImageGeneration({projectId,request:{model:context.model||'gpt-image-2',prompt,count:context.count||1,ratio:context.ratio||'1:1',resolution:context.resolution||'2K',kind:context.kind||'other',name:context.name||context.node?.label||'AI 生成素材',referenceAssetIds:(context.references||[]).map(a=>a.id),...(context.maskEdit?{maskEdit:context.maskEdit}:{}),...(context.shotId?{shotContext:{episodeId:context.episodeId,shotId:context.shotId}}:{})}});
    if(activeProject?.id!==projectId)throw new Error('项目已切换，成果保留在原项目');
    const latest=await apiJson('/api/mandrama/projects/'+encodeURIComponent(projectId));activeProject=latest.project;replaceProject(activeProject);return assets;
  }
  if (!prepareImageGeneration) throw new Error("主站生图能力暂不可用");
  const assetProject = await ensureMandramaAssetProject();
  const assets = await prepareImageGeneration({
    ...context,
    projectId: activeProject?.id || "",
    episodeId: String(context.episodeId || activeEpisodeId || ""),
    assetProjectId: assetProject.id
  });
  return assets || [];
}

async function handleCanvasAssetLock(context = {}) {
  const assets = Array.isArray(context.assets) ? context.assets : [];
  if (!assets.length) throw new Error("请先选择一张候选图片");
  await attachCanvasAssets(assets.slice(0, 1), { ...context, purpose: "master" });
  return assets[0];
}

async function handleCanvasShotSave(context = {}) {
  const episodeId = String(context.episodeId || activeEpisodeId || "");
  const shotId = String(context.shotId || "");
  if (!episodeId || !shotId) throw new Error("当前镜头缺少可写入的分集或镜头编号");
  return runProjectAction(
    `/episodes/${encodeURIComponent(episodeId)}/shots/${encodeURIComponent(shotId)}`,
    context.patch || {},
    "镜头提示词已保存",
    "PUT",
    { throwOnError: true }
  );
}

async function handleCanvasStaticLock(context = {}) {
  const episodeId = String(context.episodeId || activeEpisodeId || "");
  const shotId = String(context.shotId || "");
  if (!episodeId || !shotId) throw new Error("当前静态分镜缺少业务编号");
  return runProjectAction(
    `/episodes/${encodeURIComponent(episodeId)}/shots/${encodeURIComponent(shotId)}/static`,
    {
      prompt: context.prompt,
      candidate: context.candidate,
      candidates: context.candidates,
      generation: context.generation,
      identityReviewSha256: context.identityReviewSha256
    },
    "静态分镜已人工确认",
    "PUT",
    { throwOnError: true }
  );
}

async function handleCanvasDynamicEstimate(context = {}) {
  const episodeId = String(context.episodeId || activeEpisodeId || "");
  if (!episodeId) throw new Error("当前动态镜头缺少分集编号");
  return runProjectAction(
    `/episodes/${encodeURIComponent(episodeId)}/video/estimate`,
    { ...(context.model ? { model: context.model } : {}), ...(context.shotId ? { shotIds: [context.shotId] } : {}) },
    "动态费用估算已生成",
    "POST",
    { throwOnError: true }
  );
}

async function handleProductionAction({ projectId, episodeId, action, payload = {} }) {
  if (!activeProject || activeProject.id !== projectId) throw new Error("项目已切换，请返回原项目继续");
  if(action==='uploadAudio'||action==='uploadVideo'){
    if(!uploadAssetFiles)throw Error('主站上传能力暂不可用');
    const assetProject=await ensureMandramaAssetProject();
    return {assets:await uploadAssetFiles(payload.files,{projectId:assetProject.id,kind:'other'})};
  }
  const root = `/api/mandrama/projects/${encodeURIComponent(projectId)}`;
  const ep = `${root}/episodes/${encodeURIComponent(episodeId || "")}`;
  const routes = {
    speechCapabilities: ['GET', `${root}/speech/capabilities`],
    speechEstimate: ['POST', `${root}/speech/estimate`],
    speechConfirm: ['POST', `${root}/speech/confirm`],
    speechSubmit: ['POST', `${root}/speech/submit`],
    speechStatus: ['GET', `${root}/speech/status?operationId=${encodeURIComponent(payload.operationId||'')}`],
    speechCancel: ['POST', `${root}/speech/cancel`],
    capabilities: ["GET", `${root}/video/capabilities`],
    status: ["GET", `${ep}/video/status`],
    recoveryPreview: ["GET", `${ep}/video/no-submission?attemptId=${encodeURIComponent(payload.attemptId || "")}`],
    recoverySubmit: ["POST", `${ep}/video/no-submission`],
    estimate: ["POST", `${ep}/video/estimate`],
    confirm: ["POST", `${ep}/video/confirm`],
    submit: ["POST", `${ep}/shots/${encodeURIComponent(payload.shotId || "")}/video`],
    select: ["POST", `${ep}/shots/${encodeURIComponent(payload.shotId || "")}/candidates/${encodeURIComponent(payload.candidateId || "")}/select`],
    reference: ["POST", `${ep}/shots/${encodeURIComponent(payload.shotId || "")}/video-reference`],
    render: ["POST", `${ep}/delivery/render`],
    deliveryStatus: ["GET", `${ep}/delivery/status`],
    mediaEditGet: ["GET", `${ep}/delivery/edit-settings${payload.operationId?'?operationId='+encodeURIComponent(payload.operationId):''}`],
    mediaEditSave: ["POST", `${ep}/delivery/edit-settings`],
    deliveryRestorePreview: ["GET", `${ep}/delivery/restore-preview?renderId=${encodeURIComponent(payload.renderId || "")}`],
    deliveryRestore: ["POST", `${ep}/delivery/restore`],
    deliveryRestoreReceipt: ["GET", `${ep}/delivery/restore-receipt?operationId=${encodeURIComponent(payload.operationId || "")}`],
    timeline: ["GET", `${root}/timeline`],
    timelineEdit: ["PUT", `${root}/timeline`],
    timelineRestore: ["POST", `${root}/timeline/restore`]
  };
  const route = routes[action];
  if (!route) throw new Error("不支持的制作操作");
   const expectedRevision = ["timelineEdit", "timelineRestore", "reference", "recoverySubmit", "deliveryRestore", "mediaEditSave"].includes(action) ? payload.expectedRevision : payload.expectedRevision??activeProject.revision;
   const data = await apiJson(route[1], { method: route[0], ...(["POST", "PUT"].includes(route[0]) ? { body: { ...payload, expectedRevision } } : {}), timeoutMs: 180000 });
  if (activeProject?.id !== projectId) throw new Error("结果已保留在原项目，请返回查看");
  if(action.startsWith('speech')&&Number.isSafeInteger(data.revision)&&data.revision>activeProject.revision){
    const latest=await apiJson(root);
    if(activeProject?.id!==projectId)throw new Error('结果已保留在原项目，请返回查看');
    if(latest.project?.id===projectId&&latest.project.revision>=data.revision)data.project=latest.project;
  }
  if (data.project) {
    if (Number.isSafeInteger(data.project.revision) && data.project.revision < activeProject.revision) {
      throw new Error("项目已有更新，原操作结果已保留；请刷新后继续。");
    }
    activeProject = data.project;
    replaceProject(activeProject);
    workbenchController?.update?.({ project: activeProject });
    notifyWorkspaceContext();
  }
  return data;
}

async function ensureMandramaAssetProject() {
  if (!activeProject) throw new Error("请先选择漫剧项目");
  const payload = await apiJson(`/api/mandrama/projects/${encodeURIComponent(activeProject.id)}/asset-project`, {
    method: "POST",
    body: {}
  });
  if (!payload.project?.id) throw new Error("没有取得可用的资产库项目");
  return payload.project;
}

async function attachCanvasAssets(assets = [], context = {}) {
  const episodeId = String(context.episodeId || activeEpisodeId || activeProject?.episodes?.[0]?.id || "");
  const episode = activeProject?.episodes?.find((item) => item.id === episodeId);
  const targetId = context.node?.entityRef?.entityType === "asset" ? context.node.entityRef.entityId : "";
  const target = episode?.assets?.find((asset) => asset.id === targetId);
  if (activeProject?.canvasMode === 'free' && !target) {
    const projectId=activeProject.id;
    const data=await apiJson('/api/mandrama/projects/'+encodeURIComponent(projectId)+'/canvas-assets',{method:'POST',body:{assetIds:assets.map(a=>a.id),expectedRevision:activeProject.revision}});
    if(activeProject?.id!==projectId)throw Error('项目已切换，结果保留在原项目');
    activeProject=data.project;replaceProject(activeProject);workbenchController?.update?.({ project: activeProject });return;
  }
  if (!episode) throw new Error("请先建立并选择分集剧本");
  const existing = Array.isArray(episode.assets) ? episode.assets : [];
  const kind = normalizeCanvasAssetKind(context.kind);
  const incoming = assets.map((asset, index) => ({
    ...(index === 0 ? target : {}),
    id: String(index === 0 && target ? target.id : asset.id || ""),
    libraryAssetId: String(asset.id || ""),
    scope: (index === 0 && target?.scope || context.scope) === "series" ? "series" : "episode",
    kind: normalizeCanvasAssetKind(asset.kind || kind),
    name: String(index === 0 && target ? target.name : context.name || asset.name || canvasAssetKindLabel(kind)),
    version: Math.max(1, Number(asset.version || asset.revision) || 1),
    revision: Math.max(1, Number(asset.revision || asset.version) || 1, index === 0 && target ? Number(target.revision || 1) + 1 : 1),
    status: "locked",
    ...(context.identityConstraints ? { identityConstraints: context.identityConstraints } : {}),
    sha256: String(asset.sha256 || ""),
    source: String(asset.source || asset.sourceType || "asset-library"),
    sourceHistoryId: String(asset.sourceHistoryId || asset.historyId || ""),
    referenceUrl: safeCanvasAssetUrl(asset.referenceUrl || asset.imageUrl || asset.url),
    thumbnailUrl: safeCanvasAssetUrl(asset.thumbnailUrl || asset.previewUrl),
    previewUrl: safeCanvasAssetUrl(asset.previewUrl || asset.thumbnailUrl || asset.referenceUrl || asset.imageUrl || asset.url),
    generation: {
      prompt: String(context.prompt || "").slice(0, 4000),
      model: String(context.model || "").slice(0, 120),
      style: String(context.style || "").slice(0, 120),
      ratio: String(context.ratio || "").slice(0, 24),
      resolution: String(context.resolution || "").slice(0, 24),
      count: Math.max(1, Math.min(4, Number(context.count) || 1)),
      optimizePrompt: context.optimizePrompt !== false,
      referenceAssetIds: (Array.isArray(context.references) ? context.references : []).map((item) => String(item?.id || "")).filter(Boolean).slice(0, 20),
      historyId: String(asset.sourceHistoryId || asset.historyId || ""),
      cost: Number.isFinite(Number(asset.cost)) ? Math.max(0, Number(asset.cost)) : null,
      currency: String(asset.currency || "CNY"),
      generatedAt: asset.createdAt || null
    },
    lockedAt: new Date().toISOString()
  })).filter((asset) => asset.id);
  const merged = [...existing];
  for (const asset of incoming) {
    const index = merged.findIndex((item) => String(item.id) === asset.id);
    if (index >= 0) merged[index] = asset;
    else merged.push(asset);
  }
  await runProjectAction(
    `/episodes/${encodeURIComponent(episodeId)}/assets`,
    { assets: merged, ...(context.identityConstraints ? { operationId: 'identity-' + crypto.randomUUID() } : {}) },
    "资产已绑定到当前分集",
    "PUT",
    { throwOnError: true }
  );
}

function safeCanvasAssetUrl(value) {
  const url = String(value || "").trim();
  return /^(?:https?:\/\/|\/)/i.test(url) ? url.slice(0, 4096) : "";
}

function normalizeCanvasAssetKind(value) {
  const kind = String(value || "").trim().toLowerCase();
  return ["character", "scene", "prop"].includes(kind) ? kind : "scene";
}

function canvasAssetKindLabel(kind) {
  return ({ character: "角色", scene: "场景", prop: "道具" })[kind] || "视觉";
}

async function runProjectAction(suffix, body, successMessage, method = "POST", options = {}) {
  if (!activeProject) {
    if (options.throwOnError) throw new Error("请先选择漫剧项目");
    return null;
  }
  return runAction(async () => {
    const data = await apiJson(`/api/mandrama/projects/${encodeURIComponent(activeProject.id)}${suffix}`, {
      method,
      body: { ...body, expectedRevision: activeProject.revision },
      timeoutMs: suffix.endsWith("/roughcut") ? 180_000 : 30_000
    });
    activeProject = data.project;
    replaceProject(activeProject);
    syncActiveEpisode();
    return data;
  }, successMessage, options);
}

async function submitRoughcut(form) {
  const episode = activeEpisode();
  if (!episode) return;
  const images = [];
  for (const shot of episode.shots || []) {
    const input = form.querySelector(`[name="shot-${CSS.escape(shot.id)}"]`);
    const file = input?.files?.[0];
    if (!file) throw new Error(`请选择镜头 ${shot.number} 的关键帧`);
    images.push({ dataUrl: await fileDataUrl(file) });
  }
  await runProjectAction(`/episodes/${encodeURIComponent(episode.id)}/roughcut`, {
    images,
    subtitlesEnabled: Boolean(form.elements.subtitlesEnabled?.checked)
  }, "静态粗剪已生成");
}

async function runAction(operation, successMessage = "", options = {}) {
  if (loading) {
    if (options.throwOnError) throw new Error("当前操作仍在处理中，请稍后再试");
    return null;
  }
  loading = true;
  let failed = false;
  setStatus("正在处理…");
  try {
    const result = await operation();
    setStatus(successMessage);
    return result;
  } catch (error) {
    failed = true;
    setStatus(error.message, true);
    if (options.throwOnError) throw error;
    return null;
  } finally {
    loading = false;
    if (!(failed && options.throwOnError)) render();
  }
}

function replaceProject(project) {
  const index = projects.findIndex((item) => item.id === project.id);
  if (index >= 0) projects.splice(index, 1, project);
  else projects.unshift(project);
}

function syncActiveEpisode() {
  const episodes = activeProject?.episodes || [];
  if (!episodes.some((episode) => episode.id === activeEpisodeId)) {
    activeEpisodeId = episodes[0]?.id || "";
  }
}

function activeEpisode() {
  return activeProject?.episodes?.find((episode) => episode.id === activeEpisodeId) || null;
}

function setStatus(message, isError = false) {
  statusMessage = String(message || "");
  statusError = Boolean(isError);
}

function fieldInput(labelText, name, value, type = "text") {
  const label = element("label", "mandrama-field");
  label.append(uiTextElement("span", "", labelText));
  const input = document.createElement("input");
  input.name = name;
  input.type = type;
  input.value = value ?? "";
  if (type === "number") input.min = "1";
  label.append(input);
  return label;
}

function fieldTextarea(labelText, name, value, hint = "") {
  const label = element("label", "mandrama-field mandrama-field-wide");
  label.append(uiTextElement("span", "", labelText));
  const textarea = document.createElement("textarea");
  textarea.name = name;
  setInterfaceAttribute(textarea, "aria-label", labelText);
  textarea.value = value ?? "";
  label.append(textarea);
  if (hint) label.append(textElement("small", "", hint));
  return label;
}

function fieldSelect(labelText, name, options, value) {
  const label = element("label", "mandrama-field");
  label.append(uiTextElement("span", "", labelText));
  const select = document.createElement("select");
  select.name = name;
  setInterfaceAttribute(select, "aria-label", labelText);
  for (const [optionValue, optionLabel] of options) {
    const option = document.createElement("option");
    option.value = optionValue;
    option.textContent = optionLabel;
    option.selected = optionValue === value;
    select.append(option);
  }
  label.append(select);
  return label;
}

function submitButton(label, value = "") {
  const button = textElement("button", "mandrama-primary", label);
  button.type = "submit";
  if (value) button.value = value;
  return button;
}

function element(tag, className = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function textElement(tag, className, text) {
  const node = element(tag, className);
  node.textContent = String(text ?? "");
  return node;
}

function uiTextElement(tag,className,key,params={}) {const node=textElement(tag,className,key);window.HmmI18n?.bindText(node,key,params);return node;}
function setInterfaceAttribute(node,attribute,key,params={}) {if(window.HmmI18n)window.HmmI18n.bindAttribute(node,attribute,key,params);else node.setAttribute(attribute,String(key).replace(/{([A-Za-z]+)}/g,(m,n)=>params[n]??m));}

function setInterfaceText(node,key){node.textContent=String(key);window.HmmI18n?.bindText(node,key);}
function uiOption(key,value){const option=new Option(key,value);window.HmmI18n?.bindText(option,key);return option;}

function stateText(state) {
  return ({ locked: "待解锁", available: "可进行", completed: "已完成" })[state] || state;
}

function stageLabel(stage) {
  return STAGES.find(([id]) => id === stage)?.[2] || "内容接入";
}

function stageDescription(stage) {
  return {
    intake: "原稿保存为不可覆盖版本；体检与 AI 优化只能生成独立工作稿。",
    series: "确认正史、世界观、人物线、卷章结构，以及导演与美术风格基因。",
    episodes: "章节剧本可自动拆分、合并和润色为分集草稿；逐集人工审批后才进入资产阶段。",
    assets: "先建立角色、场景与道具母版，再把具体资产版本绑定到分集。",
    storyboard: "基于已锁定资产完成导演设计、静态分镜提示词和稳定镜头编号。",
    roughcut: "按镜头分别生成静态分镜，并用字幕与临时声音预演叙事、节奏和连续性。",
    dynamic: "逐镜估价、费用确认、尝试隔离、多候选和候选选择。",
    delivery: "逐集验收、质检、费用汇总和可追溯制作报告。"
  }[stage] || "";
}

function parseJsonField(value, label) {
  try {
    const parsed = JSON.parse(String(value || ""));
    if (!Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new Error(`${label}必须是 JSON 数组`);
  }
}

function fileDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("关键帧读取失败"));
    reader.readAsDataURL(file);
  });
}

async function apiJson(url, options = {}) {
  if(activeProject?.workspace?.canWrite===false&&!['GET','HEAD'].includes(options.method||'GET')&&url.startsWith(`/api/mandrama/projects/${encodeURIComponent(activeProject.id)}/`))throw Error('你在此团队中仅可查看，请联系团队管理员调整角色。');
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), Number(options.timeoutMs) || 30_000);
  try {
    const request = {
      method: options.method || "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal
    };
    if (options.body !== undefined) {
      request.headers = { "Content-Type": "application/json" };
      request.body = JSON.stringify(options.body);
    }
    const response = await fetch(url, request);
    const text = await response.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text || `HTTP ${response.status}` };
    }
    if (!response.ok) throw Object.assign(new Error(data.error?.message || data.error || data.message || `请求失败（${response.status}）`), {status:response.status,compliance:data.compliance});
    return data;
  } finally {
    window.clearTimeout(timeout);
  }
}

export { hideMandrama, initMandrama, showMandrama, showMandramaEntry };

export async function openProjectImageGeneration({projectId,request={},readOnly=false,apiRoot,dialogTitle='项目生图与记录',signal,cancelAsNull=false,canvasTracking,workflowRequest=apiJson}={}){
  if(signal?.aborted)return null;
  if(document.querySelector('.project-image-dialog'))throw Error('请先关闭已打开的项目生图窗口');
  const root=apiRoot||('/api/mandrama/projects/'+encodeURIComponent(projectId)+'/images/');
  const dialog=element('dialog','project-image-dialog');dialog.setAttribute('aria-label',dialogTitle);
  const style=element('style');style.textContent=`.project-image-dialog{box-sizing:border-box;width:min(760px,calc(100vw - 32px));max-height:88dvh;overflow:auto;padding:24px;border:1px solid #3b3b3b;border-radius:18px;background:#161616;color:#eee;font:14px/1.6 var(--hm-font-sans,system-ui)}.project-image-dialog::backdrop{background:#0009}.project-image-dialog *{box-sizing:border-box}.project-image-dialog header,.project-image-dialog .image-actions{display:flex;gap:10px;justify-content:space-between;align-items:center;flex-wrap:wrap}.project-image-dialog h2{font-size:20px;margin:0}.project-image-dialog p{color:#aaa}.project-image-dialog button,.project-image-dialog input,.project-image-dialog select,.project-image-dialog textarea{font:inherit;color:inherit;border:1px solid #3c3c3c;border-radius:9px;background:#252525;padding:9px 12px;max-width:100%;min-height:38px}.project-image-dialog button{cursor:pointer}.project-image-dialog button:hover{background:#303030}.project-image-dialog button:disabled{opacity:.45;cursor:default}.project-image-dialog label{display:grid;gap:6px;min-width:0}.project-image-dialog textarea{width:100%;min-height:110px;resize:vertical}.project-image-dialog .image-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:16px 0}.project-image-dialog .image-record{border:1px solid #333;border-radius:12px;padding:14px;margin-top:12px;overflow-wrap:anywhere}.project-image-dialog .image-status{min-height:24px;color:#a1c5ca}.project-image-dialog img{display:block;max-width:100%;max-height:320px;margin:12px auto}.project-image-dialog :focus-visible{outline:2px solid #8fb6bc;outline-offset:2px}@media(max-width:600px){.project-image-dialog{padding:16px}.project-image-dialog .image-fields{grid-template-columns:minmax(0,1fr)}}`;
  const heading=element('header'),close=uiTextElement('button','','关闭');close.type='button';close.onclick=()=>dialog.close();heading.append(textElement('h2','',dialogTitle),close);
  const status=textElement('p','image-status','正在读取当前项目…');status.setAttribute('role','status');
  const form=element('div'),records=element('section');dialog.append(style,heading,textElement('p','','成果保存在当前项目。先估价，再确认金额；关闭窗口后可从项目记录继续查询。'),status,form,records);document.body.append(dialog);dialog.showModal();
  let resolveResult,rejectResult,finished=false,busy=false,current,estimate,confirmation,checkStatus,formReady=false,formRequest={...request},pendingMaskedSubmit=null,pendingSourceReview=null,activeActor='';
  const sourceReviewKey=()=> 'hmm-image-source-review:'+projectId+':'+activeActor;
  function clearSourceReview(){sessionStorage.removeItem(sourceReviewKey());pendingSourceReview=null;}
  async function querySourceReview(){const value=await apiJson('/api/mandrama/generation-checks/operations/'+encodeURIComponent(pendingSourceReview.operationId));if(value.receipt?.operationId!==pendingSourceReview.operationId||value.receipt.actor!==activeActor)throw Error('原来源审核回执尚未确认，请保留原编号');clearSourceReview();await loadCheck();status.textContent='已读回原来源审核回执，未重复提交。';}
  const maskSubmitKey='hmm-project-mask-submit:v1:'+encodeURIComponent(projectId);
  if(request.maskEdit)try{pendingMaskedSubmit=JSON.parse(sessionStorage.getItem(maskSubmitKey)||'null');}catch{pendingMaskedSubmit={unconfirmed:true};}
  const result=new Promise((resolve,reject)=>{resolveResult=resolve;rejectResult=reject;});
  result.catch(()=>{});
  const closeOnNavigation=()=>dialog.close();
  signal?.addEventListener('abort',closeOnNavigation,{once:true});
  dialog.addEventListener('close',()=>{signal?.removeEventListener('abort',closeOnNavigation);dialog.remove();if(!finished){finished=true;if(cancelAsNull)resolveResult(null);else rejectResult(Error('已关闭生图窗口；已提交操作仍保留在项目记录中'));}},{once:true});
  const call=async(action,body)=>{const data=await workflowRequest(root+action,body===undefined?{}:{method:'POST',body});if(data.project)current=data.project;if(data.imageGeneration)canvasTracking?.onState(data);return data;};
  async function run(fn,refreshAfter=true){if(busy)return;busy=true;dialog.querySelectorAll('button,input,select,textarea').forEach(b=>b.disabled=true);try{await fn();if(dialog.isConnected&&refreshAfter)await refresh();}catch(e){status.textContent=e.message;if(e.status===409){estimate=null;confirmation=null;try{await refresh();}catch{}}}finally{busy=false;if(dialog.isConnected){dialog.querySelectorAll('button,input,select,textarea').forEach(b=>b.disabled=b.dataset.locked==='true');renderApproval();}}}
  const button=(label,fn,locked=false,refreshAfter=true)=>{const b=uiTextElement('button','',label);b.type='button';b.dataset.locked=String(locked);b.disabled=busy||locked;b.onclick=()=>run(fn,refreshAfter);return b;};
  const prompt=fieldTextarea('生图提示词','projectImagePrompt',request.prompt||'','最多 30000 字，参考素材沿用所选项目图片。'),fields=element('div','image-fields');
  prompt.querySelector('textarea').setAttribute('aria-label','生图提示词');prompt.querySelector('textarea').maxLength=30000;
  const model=fieldSelect('生图模型','projectImageModel',[],'');
  const ratio=fieldSelect('画幅','projectImageRatio',['1:1','16:9','9:16','4:3','3:4','21:9'].map(v=>[v,v]),request.ratio||'1:1');
  const resolution=fieldSelect('分辨率','projectImageResolution',['1K','2K','4K'].map(v=>[v,v]),request.resolution||'2K');
  const count=fieldSelect('图片数量','projectImageCount',[1,2,3,4].map(v=>[String(v),String(v)]),String(request.count||1));fields.append(model,ratio,resolution,count);
  const sourceRights=fieldSelect('内容来源声明','projectImageContentRights',[['unknown','尚未核实'],['original','本人原创内容'],['licensed','已取得使用许可'],['denied','没有所需使用权利']],request.rightsDeclaration?.content||'unknown');
  const referenceRights=fieldSelect('参考图使用声明','projectImageReferenceRights',[['unknown','尚未核实'],['authorized','本人有权使用所选参考图'],['denied','没有所需使用权利']],request.rightsDeclaration?.references||'unknown');
  const identityRights=fieldSelect('真实人物用途','projectImageIdentityRights',[['unknown','尚待核对'],['none','不涉及真实人物身份'],['present','涉及真实人物身份']],request.rightsDeclaration?.realPerson||'unknown');
  fields.append(sourceRights,referenceRights,identityRights);
  if(request.maskEdit){model.querySelector('select').dataset.locked='true';count.querySelector('select').dataset.locked='true';}
  if(request.maskEdit?.expansion){ratio.querySelector('select').dataset.locked='true';resolution.querySelector('select').dataset.locked='true';}
  const approval=element('div','image-record'),actions=element('div','image-actions');
  const referencePanel=element('section','image-record'),referenceSelection=element('div'),referenceChoices=element('div','image-reference-choices'),referenceSearch=element('input');
  referencePanel.setAttribute('aria-label','项目参考图');referenceSearch.type='search';referenceSearch.setAttribute('aria-label','搜索项目参考图');referenceSearch.placeholder='搜索当前项目图片';
  if(request.maskEdit)referencePanel.hidden=true;
  const referenceStyle=element('style');referenceStyle.textContent='.project-image-dialog .image-reference-choices{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:12px 0}.project-image-dialog .image-reference-choice{display:flex;align-items:center;gap:8px;padding:8px;border:1px solid #333;border-radius:9px;overflow-wrap:anywhere}.project-image-dialog .image-reference-choice input{flex:none;min-height:20px}.project-image-dialog .image-reference-choice img{width:44px;height:44px;object-fit:cover;margin:0;border-radius:6px}.project-image-dialog .image-reference-choice span{min-width:0}.project-image-dialog .image-reference-selected{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}@media(max-width:600px){.project-image-dialog .image-reference-choices{grid-template-columns:minmax(0,1fr)}}';
  const referenceControls=element('div','image-actions'),referencePage=textElement('span','',''),referenceNames=new Map();let referenceItems=[],referenceOffset=0,referenceTotal=0;
  const referenceIds=()=>formRequest.referenceAssetIds||[];
  const referenceName=id=>referenceNames.get(id)||id;
  function invalidateApproval(){estimate=null;confirmation=null;checkStatus=null;renderApproval();}
  function changeReferences(ids){formRequest={...formRequest,referenceAssetIds:ids};invalidateApproval();renderReferences();}
  const previousReferences=button('上一页参考图',async()=>{referenceOffset=Math.max(0,referenceOffset-12);await loadReferences();},true,false);
  const nextReferences=button('下一页参考图',async()=>{referenceOffset+=12;await loadReferences();},true,false);
  const searchReferences=button('搜索参考图',async()=>{referenceOffset=0;await loadReferences();},false,false);referenceSearch.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();searchReferences.click();}};
  referenceControls.append(referenceSearch,searchReferences,previousReferences,referencePage,nextReferences);
  referencePanel.append(referenceStyle,textElement('h3','','项目参考图'),textElement('p','','最多选择4张。参考图片随本次估价锁定；更换后需要重新估价。'),referenceSelection,referenceControls,referenceChoices);
  function renderReferences(){
    const ids=referenceIds();referenceSelection.replaceChildren(textElement('p','',ids.length?`已选择 ${ids.length} / 4 张参考图`:'未选择参考图，将仅使用文字生成。'));
    const selected=element('div','image-reference-selected');for(const id of ids)selected.append(button('移除参考图：'+referenceName(id),()=>changeReferences(referenceIds().filter(value=>value!==id)),readOnly,false));referenceSelection.append(selected);
    referenceChoices.replaceChildren();for(const asset of referenceItems){
      const label=element('label','image-reference-choice'),check=element('input'),thumbnail=element('img');check.type='checkbox';check.value=asset.id;check.setAttribute('aria-label','选择参考图：'+asset.name);check.checked=ids.includes(asset.id);check.dataset.locked=String(readOnly||(!check.checked&&ids.length>=4));check.disabled=busy||check.dataset.locked==='true';
      check.onchange=()=>changeReferences(check.checked?[...referenceIds(),asset.id]:referenceIds().filter(id=>id!==asset.id));
      thumbnail.alt='';thumbnail.loading='lazy';thumbnail.src='/api/asset-library/media?id='+encodeURIComponent(asset.id)+'&variant='+(asset.derivativeStatus==='ready'?'thumbnail':'original')+'&v='+encodeURIComponent(asset.sha256||asset.objectVersion||asset.objectEtag||'');label.append(check,thumbnail,textElement('span','',asset.name));referenceChoices.append(label);
    }
    if(!referenceItems.length)referenceChoices.append(textElement('p','','当前条件下没有可选图片。'));
    referencePage.textContent=`${referenceTotal?referenceOffset+1:0}–${Math.min(referenceOffset+12,referenceTotal)} / ${referenceTotal}`;
    for(const [control,locked]of [[previousReferences,referenceOffset===0],[nextReferences,referenceOffset+12>=referenceTotal]]){control.dataset.locked=String(locked);control.disabled=busy||locked;}
  }
  async function loadReferences(){
    const query=new URLSearchParams({projectId,mediaType:'image',scope:'active',limit:'12',offset:String(referenceOffset),query:referenceSearch.value});
    const page=await apiJson('/api/asset-library?'+query);referenceTotal=page.total||0;referenceItems=(page.assets||[]).filter(asset=>asset.mediaType==='image'&&Boolean(asset.sha256||asset.objectEtag||asset.objectVersion));
    for(const asset of referenceItems)referenceNames.set(asset.id,asset.name||'项目图片');
    renderReferences();const selected=referenceIds();if(selected.length){
      const response=await fetch('/api/asset-library/selection',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-hmm-project-id':projectId},body:JSON.stringify({context:'image-studio',ids:selected})}),value=await response.json();if(!response.ok)throw Object.assign(Error(value.error||'所选参考图片不可用，请移除后重新估价。'),{status:response.status});
      for(const asset of value.assets||[])referenceNames.set(asset.id,asset.name||'项目图片');
    }
    renderReferences();
  }
  const loadCheck=async()=>{if(estimate?.compliance?.id)checkStatus=(await apiJson('/api/mandrama/generation-checks/'+encodeURIComponent(estimate.compliance.id))).item;};
  const cost=button('获取本次估价',async()=>{const data=await call('estimate',{expectedRevision:current.revision,request:{...formRequest,model:model.querySelector('select').value,prompt:prompt.querySelector('textarea').value,count:Number(count.querySelector('select').value),ratio:ratio.querySelector('select').value,resolution:resolution.querySelector('select').value,rightsDeclaration:{content:sourceRights.querySelector('select').value,references:referenceRights.querySelector('select').value,realPerson:identityRights.querySelector('select').value}}});estimate=data.estimate;confirmation=null;await loadCheck();status.textContent='估价已保存，尚未提交生成。';});
  actions.append(cost,button('刷新生成记录',()=>refresh(),false,false));
  function renderApproval(){approval.replaceChildren();if(pendingMaskedSubmit){approval.append(textElement('p','','局部编辑提交结果尚未核对，只查询原操作，不会重新提交。'),button('查询原局部编辑操作',()=>refresh(),false,false));return;}if(!estimate&&pendingSourceReview){approval.append(textElement('p','','来源审核操作结果尚未确认，只查询原操作。'),button('查询原来源审核操作',querySourceReview,false));return;}if(!estimate){approval.append(textElement('p','','本次费用尚未确认。'));return;}const q=estimate.quote;approval.append(textElement('strong','',`本次 ${q.total} ${q.currency==='platform-credit'?'平台积分':q.currency} · ${estimate.request.count} 张`),textElement('p','',`${estimate.request.model} · ${estimate.request.resolution} · ${estimate.request.ratio} · ${estimate.request.prompt.slice(0,300)}`),textElement('p','image-approved-references',estimate.references?.length?`本次参考图 ${estimate.references.length} 张：${estimate.references.map(ref=>referenceName(ref.id)).join('、')}`:'本次参考图 0 张：仅使用文字生成。'),textElement('p','',`报价来源：${q.sourceReference}；有效至 ${new Date(estimate.expiresAt).toLocaleString()}`));
    const checked=checkStatus?.currentCheck||estimate.compliance?.check,approved=checkStatus?.state==='approved'&&!checkStatus.stale;
    const complianceBox=element('section','image-record');complianceBox.setAttribute('aria-label','图片来源检查');
    complianceBox.append(textElement('strong','',approved?'本次来源已通过人工审核':checked?.decision==='allow'?'来源规则检查通过':checked?.decision==='deny'?'当前来源不可生成':'本次来源需要人工审核'));
    if(checked)for(const finding of checked.findings)complianceBox.append(textElement('p','',finding.code+' · '+finding.location+' · '+(approved?'本次已有对应的人工审核结论。':finding.message)));
    if(checkStatus?.stale)complianceBox.append(textElement('p','','内容、规则或权限已变化，请重新估价；旧审核不再可用。'));
    if(pendingSourceReview){complianceBox.append(textElement('p','','来源审核操作结果尚未确认，只查询原操作。'),button('查询原来源审核操作',querySourceReview,false));approval.append(complianceBox);return;}
    if(checked?.decision==='review'&&checkStatus?.state==='private')complianceBox.append(button('提交本次来源审核',async()=>{
      const marker={operationId:crypto.randomUUID(),checkId:checkStatus.id,actor:activeActor};sessionStorage.setItem(sourceReviewKey(),JSON.stringify(marker));pendingSourceReview=marker;
      try{const value=await apiJson('/api/mandrama/generation-checks/'+checkStatus.id+'/commands',{method:'POST',body:{action:'request-review',inputSha256:checkStatus.check.inputSha256,operationId:marker.operationId}});if(value.receipt?.operationId!==marker.operationId)throw Error('原来源审核回执尚未确认');clearSourceReview();}
      catch(error){if(error.status>=400&&error.status<500)clearSourceReview();throw error;}
      await loadCheck();status.textContent='已提交给站点审核员，尚未生成或扣费。';
    },readOnly));
    if(checkStatus?.state==='submitted')complianceBox.append(textElement('p','','已送审，审核通过后仍需本人确认本次费用。'));
    if(checkStatus?.state==='rejected')complianceBox.append(textElement('p','','本次来源审核未通过，请修订声明或参考后重新估价。'));
    complianceBox.append(button('刷新本次来源检查',async()=>{await loadCheck();},false));approval.append(complianceBox);
    if(!checked||checkStatus?.stale||checked.decision!=='allow'&&!approved)return;
    if(estimate.request.maskEdit){const edit=estimate.request.maskEdit;approval.append(textElement('p','','本次为遮罩局部编辑：透明区域重绘，原图和遮罩版本均已固定；成果另存，不覆盖原图。'),textElement('p','',`原图 ${edit.source.sha256.slice(0,12)} · 遮罩 ${edit.mask.sha256.slice(0,12)} · ${edit.width} × ${edit.height}`));}
    if(estimate.subjectSnapshot)approval.append(textElement('p','',`主体锁 ${estimate.subjectSnapshot.sha256.slice(0,12)}：`+estimate.subjectSnapshot.subjects.map(subject=>`${subject.name} · 原版 ${subject.sha256.slice(0,12)} · 保留 ${subject.constraints.preserve} · 允许 ${subject.constraints.allow || '镜头要求的视角与光照'}`).join('；')));
    if(!confirmation)approval.append(button('确认本次金额',async()=>{const data=await call('confirm',{expectedRevision:current.revision,estimateId:estimate.id,estimateSha256:estimate.sha256,maximumCost:q.total,currency:q.currency});confirmation=data.confirmation;status.textContent='金额已确认，点击提交后才会生成。';},readOnly));
    else approval.append(button('按已确认费用提交生成',async()=>{
      const confirmationId=confirmation.id;
      if(canvasTracking){
        const {count,ratio,prompt,referenceAssetIds}=estimate.request;
        await canvasTracking.beforeSubmit({confirmationId,count,ratio,title:prompt,referenceAssetIds});
        if(!dialog.open||signal?.aborted)return;
      }
      if(estimate.request.maskEdit){const marker={confirmationId:confirmation.id,actor:estimate.actor};sessionStorage.setItem(maskSubmitKey,JSON.stringify(marker));pendingMaskedSubmit=marker;renderApproval();}
      await call('submit',{expectedRevision:current.revision,confirmationId});
      if(pendingMaskedSubmit){sessionStorage.removeItem(maskSubmitKey);pendingMaskedSubmit=null;}
      estimate=null;confirmation=null;status.textContent='操作已记录，请查看下方结果；状态不明时只查询原操作。';
    },readOnly));
  }
  const maskPreview=element('section','image-record');maskPreview.hidden=!request.maskEdit;
  if(request.maskEdit){maskPreview.append(textElement('h3','','本次局部编辑原图与遮罩'));for(const [label,binding]of [['原图',request.maskEdit.source],['遮罩（透明区域重绘）',request.maskEdit.mask]]){const image=element('img');image.alt=label;image.src='/api/asset-library/media?id='+encodeURIComponent(binding.assetId)+'&assetVersionId='+encodeURIComponent(binding.assetVersionId)+'&projectId='+encodeURIComponent(projectId)+'&variant=original';maskPreview.append(textElement('p','',label),image);}}
  form.append(prompt,fields,maskPreview,referencePanel,actions,approval);form.addEventListener('input',event=>{if(event.target!==referenceSearch)invalidateApproval();});
  async function refresh(){const data=await call('status');activeActor=data.currentActor||activeActor;try{pendingSourceReview=JSON.parse(sessionStorage.getItem(sourceReviewKey())||'null');}catch{pendingSourceReview=null;}records.replaceChildren(textElement('h3','','生成记录'));
    if(pendingMaskedSubmit&&pendingMaskedSubmit.actor===data.currentActor&&data.imageGeneration.attempts.some(a=>a.confirmationId===pendingMaskedSubmit.confirmationId&&a.actor===data.currentActor)){sessionStorage.removeItem(maskSubmitKey);pendingMaskedSubmit=null;estimate=null;confirmation=null;}
    if(!formReady){const latest=[...(data.imageGeneration.estimates||[])].reverse().find(e=>e.actor===data.currentActor&&JSON.stringify(e.sourceRequest?.shotContext||e.request.shotContext||null)===JSON.stringify(request.shotContext||null)&&JSON.stringify(e.sourceRequest?.maskEdit||e.request.maskEdit||null)===JSON.stringify(request.maskEdit||null)&&Date.parse(e.expiresAt)>Date.now()&&!data.imageGeneration.attempts.some(a=>a.estimateId===e.id));if(latest){estimate=latest;confirmation=data.imageGeneration.confirmations.find(c=>c.estimateId===latest.id&&c.actor===data.currentActor)||null;formRequest=latest.sourceRequest||latest.request;prompt.querySelector('textarea').value=formRequest.prompt;ratio.querySelector('select').value=latest.request.ratio;resolution.querySelector('select').value=latest.request.resolution;count.querySelector('select').value=String(latest.request.count);sourceRights.querySelector('select').value=latest.request.rightsDeclaration?.content||'unknown';referenceRights.querySelector('select').value=latest.request.rightsDeclaration?.references||'unknown';identityRights.querySelector('select').value=latest.request.rightsDeclaration?.realPerson||'unknown';}}
    const labels={not_submitted:'尚未提交',submitting:'提交待确认',unknown:'状态未确认',queued:'排队中',running:'生成中',archiving:'正在入库',succeeded:'已入库',failed:'生成失败',cancelled:'未提交并已取消'};
    for(const attempt of [...(data.imageGeneration.attempts||[])].reverse()){
      const record=element('article','image-record');record.append(textElement('strong','',`${labels[attempt.status]||attempt.status} · 预估 ${attempt.amount} ${attempt.currency}`),textElement('p','','该金额为已确认估价，实际结算以供应商账单为准。'),textElement('p','',`${attempt.actor} · ${new Date(attempt.createdAt).toLocaleString()} · ${attempt.id}`));if(attempt.error)record.append(textElement('p','',attempt.error));
      if(attempt.assetId){const outputUrl='/api/asset-library/media?id='+encodeURIComponent(attempt.assetId)+(attempt.assetVersionId?'&assetVersionId='+encodeURIComponent(attempt.assetVersionId):'')+'&projectId='+encodeURIComponent(projectId)+'&variant=original';record.append(button('查看成果',async()=>{const image=element('img');image.alt='当前项目生成成果';image.src=outputUrl;record.append(image);},false,false));if(canvasTracking?.isTracked(attempt.confirmationId))record.append(textElement('p','','这个结果随批次回填到画布。'));else if(!canvasTracking||!readOnly)record.append(button('使用这张素材',async()=>{const response=await fetch('/api/asset-library/selection',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-hmm-project-id':projectId},body:JSON.stringify({context:'image-studio',ids:[attempt.assetId]})});const value=await response.json();if(!response.ok)throw Error(value.error||'素材不可用');finished=true;resolveResult((value.assets||[]).map(a=>({...a,...(attempt.assetVersionId?{assetVersionId:attempt.assetVersionId,sha256:attempt.artifactSha256,referenceUrl:outputUrl,originalUrl:outputUrl,previewUrl:outputUrl}:{}),cost:attempt.amount,currency:attempt.currency,historyId:attempt.id})));dialog.close();}));}
      else if(attempt.status==='not_submitted'){record.append(button('继续尚未提交的图片',()=>call('resume',{expectedRevision:current.revision,confirmationId:attempt.confirmationId}),readOnly),button('取消尚未提交的图片',()=>call('cancel',{expectedRevision:current.revision,confirmationId:attempt.confirmationId}),readOnly));}
      else if(!['failed','cancelled'].includes(attempt.status))record.append(button('只查询或恢复入库',async()=>{await call('reconcile',{attemptId:attempt.id});status.textContent='已查询原操作，未重新提交生成。';},readOnly));records.append(record);
    }
    if(!data.imageGeneration.attempts?.length)records.append(textElement('p','','还没有提交过生图操作。'));
    if(!formReady){const caps=await call('capabilities'),select=model.querySelector('select');select.replaceChildren(...caps.models.map(m=>new Option(m.model+(m.priceConfigured?'':'（缺少有效报价）'),m.model)));select.value=caps.models.some(m=>m.model===formRequest.model)?formRequest.model:caps.models[0]?.model||'';const maskCapability=caps.models.find(m=>m.model===formRequest.model)?.maskEditing;cost.dataset.locked=String(readOnly||caps.paidEnabled===false||!caps.models.length||Boolean(formRequest.maskEdit&&(!maskCapability?.supported||!maskCapability.priceConfigured)));cost.disabled=busy||cost.dataset.locked==='true';status.textContent=readOnly?'当前项目已读取，仅可查看生成记录。':'当前项目已读取，可编辑提示词并获取估价。';if(caps.paidEnabled===false)status.textContent='当前环境未开放付费生图，可查看生成记录。';else if(!caps.models.some(m=>m.priceConfigured))status.textContent='账户报价尚未配置，当前不能确认或提交生成。';if(formRequest.maskEdit&&!maskCapability?.supported)status.textContent='当前已选通道未接通透明PNG遮罩编辑，未提交；不会自动改用其他通道。';else if(formRequest.maskEdit&&!maskCapability.priceConfigured)status.textContent='当前遮罩编辑没有有效的独立账户报价，未提交。';if(caps.fixture)status.textContent='本地隔离夹具：费用和图片仅用于验证，不是实际供应商结果。';formReady=true;}
    await loadReferences();await loadCheck();renderApproval();
  }
  await run(()=>refresh(),false);return result;
}

export async function openTeamsWorkspace({openProject,openAssets,teamId=''}={}){
  const existing=document.querySelector('.mandrama-teams-dialog');if(existing){if(!existing.open)existing.showModal();return;}
  if(!document.getElementById('mandramaTeamsStyle')){
    const style=document.createElement('style');style.id='mandramaTeamsStyle';style.textContent=`
    .mandrama-teams-dialog{box-sizing:border-box;width:min(1120px,calc(100vw - 32px));max-height:88dvh;padding:24px;border:1px solid #393939;border-radius:18px;background:#151515;color:#eee;font:14px/1.55 var(--hm-font-sans,system-ui)}
    .mandrama-teams-dialog::backdrop{background:#0009}.mandrama-teams-dialog *{box-sizing:border-box}.mandrama-teams-dialog header,.mandrama-teams-dialog .team-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.mandrama-teams-dialog h2,.mandrama-teams-dialog h3{margin:0 0 10px;font-size:20px}.mandrama-teams-dialog h3{font-size:16px}.mandrama-teams-dialog p{color:#aaa;margin:8px 0}.mandrama-teams-dialog button,.mandrama-teams-dialog input,.mandrama-teams-dialog select{min-width:0;max-width:100%;min-height:38px;padding:8px 12px;border:1px solid #3b3b3b;border-radius:9px;background:#242424;color:inherit;font:inherit}.mandrama-teams-dialog button{cursor:pointer}.mandrama-teams-dialog button:hover{background:#303030;border-color:#6b8589}.mandrama-teams-dialog :disabled{opacity:.45;cursor:default}.mandrama-teams-dialog input,.mandrama-teams-dialog select{width:100%}.mandrama-teams-dialog label{display:grid;gap:6px;min-width:0}.mandrama-teams-dialog form{display:grid;gap:12px}.mandrama-teams-dialog .team-grid{display:grid;grid-template-columns:240px minmax(0,1fr);gap:24px}.mandrama-teams-dialog .team-section{display:grid;gap:12px;padding:18px;border:1px solid #333;border-radius:12px;background:#1d1d1d;margin:14px 0;min-width:0}.mandrama-teams-dialog .team-row>span{min-width:0;overflow-wrap:anywhere;flex:1}.mandrama-teams-dialog .team-row>select{width:120px;flex:none}.mandrama-teams-dialog .team-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.mandrama-teams-dialog .team-status{min-height:24px;color:#99c4cd}.mandrama-teams-dialog details{overflow-wrap:anywhere}.mandrama-teams-dialog li{padding:6px 0;color:#bbb}.mandrama-teams-dialog button:focus-visible,.mandrama-teams-dialog input:focus-visible,.mandrama-teams-dialog select:focus-visible{outline:2px solid #8fb6bc;outline-offset:2px}@media(max-width:640px){.mandrama-teams-dialog{padding:16px}.mandrama-teams-dialog .team-grid{grid-template-columns:minmax(0,1fr);gap:8px}.mandrama-teams-dialog .team-row{gap:8px}.mandrama-teams-dialog .team-fields{grid-template-columns:minmax(0,1fr)}}`;
    document.head.append(style);
  }
  const dialog=element('dialog','mandrama-teams-dialog');setInterfaceAttribute(dialog, 'aria-label', '团队与配额');
  const header=element('header'),title=uiTextElement('h2','','团队与配额'),close=textElement('button','','×');close.type='button';close.setAttribute('aria-label','关闭团队与配额');close.onclick=()=>dialog.close();header.append(title,close);
  const status=textElement('p','team-status','正在读取团队…');status.setAttribute('role','status');
  const grid=element('div','team-grid'),left=element('aside'),right=element('main');grid.append(left,right);
  dialog.append(header,textElement('p','','在团队中共用项目和素材；个人项目保持独立。席位与项目配额不会自动兑换成付费模型额度。'),status,grid);document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
  const roleNames={owner:'所有者',admin:'管理员',editor:'创作成员',viewer:'查看成员'};
  const actionNames={'team.created':'创建团队','team.update':'调整团队与配额','generation.policy':'调整共享生成额度','generation.reserved':'占用生成名额','generation.released':'释放未提交名额','member.add':'添加成员','member.role':'修改角色','member.remove':'移除成员','member.leave':'退出团队','owner.transfer':'转交所有权','team.archive':'归档团队','team.restore':'恢复团队','project.created':'新建团队项目'};
  let selectedId=teamId,team=null,busy=false,createId=crypto.randomUUID();
  const field=(label,name,type,value)=>{const wrapper=textElement('label','',label),input=element('input');input.name=name;input.type=type;input.value=String(value??'');wrapper.append(input);return {wrapper,input};};
  const button=(label,callback,disabled=false)=>{const value=textElement('button','',label);value.type='button';value.disabled=disabled;value.onclick=()=>run(callback);return value;};
  const request=async(path,body)=>{const response=await fetch(path,{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',headers:body===undefined?{}:{'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const value=await response.json();if(!response.ok){const error=Error(value.error||'团队操作未完成');error.status=response.status;throw error;}return value;};
  async function run(operation){if(busy)return;busy=true;setInterfaceText(status,'正在处理…');const disabled=[...dialog.querySelectorAll('button,input,select')].map(node=>[node,node.disabled]);for(const [node]of disabled)node.disabled=true;try{await operation();if(dialog.isConnected)setInterfaceText(status,'已更新。');}catch(error){status.textContent=error.message;if([403,404,409].includes(error.status))try{await refresh();}catch{}}finally{busy=false;for(const [node,prior]of disabled)if(node.isConnected)node.disabled=prior;}}
  const chooser=element('select');chooser.setAttribute('aria-label','当前团队');chooser.onchange=()=>run(async()=>{selectedId=chooser.value;await loadDetail();});
  const create=element('form','team-section'),createName=field('团队名称','name','text',''),createSeats=field('席位上限','seatLimit','number',20),createProjects=field('项目上限','projectLimit','number',100),createButton=uiTextElement('button','','创建团队');createName.input.required=true;createName.input.maxLength=80;
  for(const [input,max]of [[createSeats.input,200],[createProjects.input,1000]]){input.min='1';input.max=String(max);input.required=true;}
  create.append(uiTextElement('h3','','创建团队'),createName.wrapper,createSeats.wrapper,createProjects.wrapper,createButton);create.onsubmit=event=>{event.preventDefault();run(async()=>{const value=await request('/api/teams',{name:createName.input.value,seatLimit:Number(createSeats.input.value),projectLimit:Number(createProjects.input.value),operationId:createId});selectedId=value.team.id;createId=crypto.randomUUID();createName.input.value='';await refresh();});};
  const createDetails=element('details');createDetails.append(textElement('summary','','创建新团队'),create);
  left.append(uiTextElement('h3','','工作区'),chooser,button('刷新团队',refresh),button('个人素材',async()=>{dialog.close();if(openAssets)await openAssets('');}),createDetails);
  async function command(action,fields={}){const value=await request('/api/teams/'+encodeURIComponent(team.id)+'/commands',{action,...fields,expectedRevision:team.revision,operationId:crypto.randomUUID()});if(value.team.left)selectedId='';await refresh();}
  async function refresh(){const data=await request('/api/teams?includeArchived=1');if(!dialog.isConnected)return;const teams=data.teams||[];createDetails.open=teams.length===0;if(!teams.some(value=>value.id===selectedId))selectedId=teams[0]?.id||'';chooser.replaceChildren(...teams.map(value=>new Option(value.name+(value.status==='archived'?'（已归档）':''),value.id)));chooser.value=selectedId;await loadDetail();}
  async function loadDetail(){
    right.replaceChildren();team=null;if(!selectedId){right.append(textElement('p','','还没有团队。创建团队后，可添加已有账号并共同创作。'));return;}
    const data=await request('/api/teams/'+encodeURIComponent(selectedId));if(!dialog.isConnected)return;team=data.team;
    const active=team.status==='active',manage=active&&['owner','admin'].includes(team.role),write=active&&['owner','admin','editor'].includes(team.role);
    const overview=element('section','team-section');overview.append(textElement('h3','',team.name),textElement('p','',`你的角色：${roleNames[team.role]} · ${active?'活跃':'已归档'} · 修订 ${team.revision}`),textElement('p','',`席位 ${team.usage.members} / ${team.seatLimit} · 项目 ${team.usage.projects} / ${team.projectLimit}`));right.append(overview);
    if(team.role==='owner')overview.append(button(active?'归档团队（保留项目）':'恢复团队',()=>command(active?'team.archive':'team.restore')));
    else if(active)overview.append(button('退出团队',()=>command('member.leave')));
    if(manage){
      const form=element('form','team-section'),name=field('修改团队名称','name','text',team.name),seats=field('调整席位上限','seatLimit','number',team.seatLimit),projects=field('调整项目上限','projectLimit','number',team.projectLimit),fields=element('div','team-fields');
      seats.input.min=projects.input.min='1';seats.input.max='200';projects.input.max='1000';name.input.required=seats.input.required=projects.input.required=true;fields.append(seats.wrapper,projects.wrapper);form.append(name.wrapper,fields,textElement('button','','保存团队配额'));form.onsubmit=event=>{event.preventDefault();run(()=>command('team.update',{name:name.input.value,seatLimit:Number(seats.input.value),projectLimit:Number(projects.input.value)}));};right.append(form);
    }
    if(team.generation){
      const value=team.generation,section=element('section','team-section');section.append(textElement('h3','','共享生成额度'),textElement('p','',`今日（UTC ${value.day}）图片 ${value.usage.imageUsed} / ${value.policy.dailyImageLimit} · 视频 ${value.usage.videoUsed} / ${value.policy.dailyVideoLimit} · 同时生成 ${value.usage.active} / ${value.policy.maxConcurrent}`),textElement('p','','图片与视频按提交尝试计数；失败或结果未知的请求保留名额。配额不代表供应商余额，也不替代费用确认。'));
      if(manage){
        const form=element('form'),fields=element('div','team-fields'),inputs={};
        for(const [key,label,max]of [['dailyImageLimit','每日图片上限',10000],['dailyVideoLimit','每日视频上限',1000],['maxConcurrent','同时生成上限',100]]){const item=field(label,key,'number',value.policy[key]);item.input.min='0';item.input.max=String(max);item.input.required=true;inputs[key]=item.input;fields.append(item.wrapper);}
        form.append(fields,textElement('p','','0 表示暂停新增；调整上限保留原任务及记录。'),textElement('button','','保存生成额度'));form.onsubmit=event=>{event.preventDefault();run(()=>command('generation.policy',Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,Number(input.value)]))));};section.append(form);
      }
      if(value.records.length){const details=element('details'),list=element('ul');details.append(textElement('summary','','最近生成记录'));const statuses={not_submitted:'尚未提交',cancelled:'已取消未提交',reserved:'已占名额',submitting:'正在提交',unknown:'结果待核对',queued:'排队中',running:'生成中',archiving:'入库中',succeeded:'已完成',failed:'已失败',violation:'生成未通过'};for(const record of value.records.slice(0,20))list.append(textElement('li','',`${record.actor||'历史成员'} · ${record.kind==='image'?'图片':'视频'} · ${statuses[record.status]||'结果待核对'}${record.released?' · 未占用名额':''}`));details.append(list);section.append(details);}right.append(section);
    }
    const members=element('section','team-section');members.append(textElement('h3','','成员与角色'));
    for(const member of team.members.filter(value=>value.status==='active')){
      const row=element('div','team-row');row.append(textElement('span','',member.username+(member.username===team.currentUsername?'（我）':'')+' · '+roleNames[member.role]));
      if(manage&&member.role!=='owner'&&(team.role==='owner'||member.role!=='admin')){
        const role=element('select');role.setAttribute('aria-label',`成员 ${member.username} 角色`);for(const value of team.role==='owner'?['admin','editor','viewer']:['editor','viewer'])role.append(new Option(roleNames[value],value));role.value=member.role;
        row.append(role,button('保存角色',()=>command('member.role',{username:member.username,role:role.value})),button('移除成员',()=>command('member.remove',{username:member.username})));
        if(team.role==='owner')row.append(button('转交所有权',()=>command('owner.transfer',{username:member.username})));
      }members.append(row);
    }
    if(manage){const form=element('form'),username=field('添加已有账号','username','text',''),role=element('select');username.input.required=true;username.input.placeholder='填写对方的账号名';role.setAttribute('aria-label','新成员角色');for(const value of team.role==='owner'?['editor','viewer','admin']:['editor','viewer'])role.append(new Option(roleNames[value],value));form.append(username.wrapper,role,uiTextElement('button','','添加成员'));form.onsubmit=event=>{event.preventDefault();run(()=>command('member.add',{username:username.input.value,role:role.value}));};members.append(form);}right.append(members);
    const projects=element('section','team-section');projects.append(uiTextElement('h3','','团队项目'));
    if(active){const values=await request('/api/teams/'+encodeURIComponent(team.id)+'/projects');for(const project of values.projects||[]){const row=element('div','team-row');row.append(textElement('span','',project.title),button('打开项目',async()=>{dialog.close();if(openProject)await openProject(project.id);}),button('打开素材',async()=>{dialog.close();if(openAssets)await openAssets(project.id);}),button('生图与记录',async()=>{dialog.close();await openProjectImageGeneration({projectId:project.id,readOnly:!write});}));projects.append(row);}}
    if(write){const form=element('form'),name=field('团队项目名称','title','text',''),operationId=crypto.randomUUID();name.input.required=true;const submit=textElement('button','','新建团队项目');submit.disabled=team.usage.projects>=team.projectLimit;form.append(name.wrapper,submit);form.onsubmit=event=>{event.preventDefault();run(async()=>{await request('/api/mandrama/projects',{teamId:team.id,expectedTeamRevision:team.revision,operationId,title:name.input.value,canvasMode:'free',entryIntent:'assets'});await refresh();});};projects.append(form);}right.append(projects);
    const history=element('details','team-section'),summary=textElement('summary','','变更记录');history.append(summary);history.addEventListener('toggle',()=>{if(history.open&&!history.dataset.loaded)run(async()=>{const data=await request('/api/teams/'+encodeURIComponent(team.id)+'/events?limit=50'),list=element('ol');for(const value of data.records||[])list.append(textElement('li','',`${new Date(value.createdAt).toLocaleString()} · ${value.actor} · ${actionNames[value.action]||value.action}${value.details?.username?' · '+value.details.username:''}`));history.append(list);history.dataset.loaded='true';});});right.append(history);
  }
  let loaded=false;await run(async()=>{await refresh();loaded=true;});if(loaded)status.textContent='';
}

async function handleCanvasWorkflow(context) {
  const projectId=activeProject?.id;
  if(!projectId || context.projectId!==projectId)throw Error('项目已切换');
  const assertScope=()=>{if(activeProject?.id!==projectId)throw Error('项目已切换，结果保留在原项目');};
  const proof={projectId,instanceId:context.instanceId,key:context.key};
  if(['script','storyboard','video'].includes(context.key)){
    if(context.action==='estimate') { const data=await handleProductionAction({projectId,episodeId:context.episodeId,action:'estimate',payload:{}});assertScope();return {kind:'estimate',proof:{...proof,episodeId:context.episodeId,estimateId:data.estimate.id,estimateSha256:data.estimate.sha256},result:JSON.stringify(data.estimate,null,2).slice(0,16000)}; }
    const data=context.action==='check'?await apiJson('/api/mandrama/projects/'+encodeURIComponent(projectId)):await apiJson('/api/mandrama/projects/'+encodeURIComponent(projectId)+'/canvas-workflows',{method:'POST',body:{...context,expectedRevision:activeProject.revision}});assertScope();
    activeProject=data.project;replaceProject(activeProject);workbenchController?.update?.({project:activeProject});
    const episodeId=activeProject.canvasWorkflowBindings?.[context.instanceId],episode=activeProject.episodes?.find(e=>e.id===episodeId);
    if(!episode||episode.script?.content!==String(context.content||'').trim())throw Error('工作流结果缺少匹配的产物记录，请核对原操作');
    return {kind:WORKFLOW_RESULT_KINDS[context.key],proof:{...proof,episodeId,contentSha256:episode.script.sha256,revision:activeProject.revision},episodeId,result:episode.script.content};
  }
  if(context.action==='check')throw Error('请从原图片或模型任务记录核对结果，未重新提交工作流');
  if(context.key==='style')return {kind:'constraints-prepared',proof,result:context.style||context.content};
  if(context.key==='prompt'){
    const data=await apiJson('/api/optimize-prompt',{method:'POST',body:{prompt:context.content,imageModel:context.modelId,aspectRatio:context.ratio,imageSize:context.resolution}});assertScope();
    if(!data.prompt)throw Error('优化服务没有返回提示词');return {kind:'text-returned',proof,result:data.prompt,runId:data.id||data.requestId||''};
  }
  if(['image','character'].includes(context.key)){
    const picked=(context.assetIds||[]).length?await apiJson('/api/mandrama/projects/'+encodeURIComponent(projectId)+'/canvas-assets',{method:'POST',body:{assetIds:context.assetIds,expectedRevision:activeProject.revision}}):null;
    assertScope();if(picked){activeProject=picked.project;replaceProject(activeProject);}
    const generated=await handleCanvasImageGeneration({prompt:context.content,model:context.modelId,ratio:context.ratio,resolution:context.resolution,count:context.outputCount,kind:context.key==='character'?'character':'scene',style:context.style,references:picked?.assets||[]});
    const assets=Array.isArray(generated)?generated:generated?.assets;
    assertScope();if(!assets?.length)throw Error('生成未返回素材，请在任务记录核对');
    await attachCanvasAssets(assets,context);assertScope();const canonical=assets.map(a=>activeProject.freeAssets?.find(item=>item.id===a.id)||activeProject.episodes?.flatMap(e=>e.assets||[]).find(item=>(item.libraryAssetId||item.id)===a.id));
    if(canonical.some(a=>!a?.sha256||a.projectId!==projectId||a.sourceType!=='generation'))throw Error('工作流结果缺少匹配的产物记录，请核对原操作');
    const a=canonical[0];return {kind:'image-generated',proof:{...proof,assets:canonical.map(a=>({assetId:a.libraryAssetId||a.id,sha256:a.sha256,sourceType:a.sourceType}))},previewUrl:a.previewUrl||a.referenceUrl,runId:assets[0].historyId||assets[0].sourceHistoryId||'',result:'已核对 '+assets.length+' 张生成图片'};
  }
  throw Error('工作流尚不支持此动作');
}
async function handleSavePrevis({previewUrl,projectId,instanceId,key='previs'}){
  if(activeProject?.id!==projectId)throw Error('项目已切换');
  if(!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(previewUrl)||previewUrl.length>8*1024*1024)throw Error('预演画面格式或大小无效');
  const blob=await (await fetch(previewUrl)).blob();
  const project=await ensureMandramaAssetProject();
  if(activeProject?.id!==projectId)throw Error('项目已切换');
  const assets=await uploadAssetFiles([new File([blob],'3D预演.png',{type:'image/png'})],{projectId:project.id,kind:'scene'});
  if(activeProject?.id!==projectId)throw Error('项目已切换，预演素材保留在原项目');
  await attachCanvasAssets(assets,{kind:'scene'});const a=assets[0];
  if(!a)throw Error('预演画面上传失败');const canonical=activeProject.freeAssets?.find(item=>item.id===a.id);if(!canonical?.sha256)throw Error('预演画面上传失败');return {kind:'previs-saved',proof:{projectId,instanceId,key,assets:[{assetId:canonical.id,sha256:canonical.sha256,sourceType:canonical.sourceType}]},previewUrl:canonical.previewUrl,result:'3D预演场景与画面已保存'};
}

// Downloaded as a self-contained Node.js 20+ program; never executed by the page.
async function runProjectDeveloperClient(){
  const {createInterface}=await import('node:readline'),{randomUUID}=await import('node:crypto');
  const base=new URL(process.env.HMM_API_URL||'https://example.invalid');
  if((base.protocol!=='https:'&&!(base.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(base.hostname)))||base.username||base.password||base.pathname!=='/'||base.search||base.hash)throw Error('HMM_API_URL must be an HTTPS origin, or a loopback HTTP origin');
  const secret=process.env.HMM_API_TOKEN;if(!/^hmm_live_[A-Za-z0-9_-]{43}$/.test(secret||''))throw Error('Set HMM_API_TOKEN to a project access key; never pass it on the command line');
  async function api(path,body){
    const response=await fetch(base.origin+path,{method:body===undefined?'GET':'POST',redirect:'error',headers:{Authorization:'Bearer '+secret,...(body===undefined?{}:{'Content-Type':'application/json',Origin:base.origin})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});
    const raw=await response.text();if(raw.length>8*1024*1024)throw Error('API response exceeds client limit');let data;try{data=JSON.parse(raw);}catch{throw Error('API returned a non-JSON response');}if(!response.ok)throw Error('HTTP '+response.status+': '+String(data.error||'request failed'));return data;
  }
  const catalog=()=>api('/api/open/v1/catalog');
  async function call(name,args,operationId){return api('/api/open/v1/call',{tool:name,input:args,operationId:operationId||randomUUID()});}
  if(process.argv[2]!=='mcp'){
    const command=process.argv[2];let result;
    if(command==='catalog')result=await catalog();
    else if(command==='receipt'){if(!process.argv[3])throw Error('Provide the original operation ID');result=await api('/api/open/v1/receipts/'+encodeURIComponent(process.argv[3]));}
    else if(command==='call'){
      const tools=(await catalog()).tools,tool=tools.find(t=>t.name===process.argv[3]);if(!tool)throw Error('Choose a tool from catalog');
      if(!tool.annotations.readOnlyHint&&!process.argv[5])throw Error('Write calls require an explicit original operation ID as the final argument');
      let input;try{input=JSON.parse(process.argv[4]||'{}');}catch{throw Error('Input must be valid JSON');}result=await call(tool.name,input,process.argv[5]);
    }else throw Error('Usage: node hmm-client.mjs catalog | call TOOL JSON [OPERATION_ID] | receipt OPERATION_ID | mcp');
    process.stdout.write(JSON.stringify(result)+'\n');return;
  }
  let initialized=false,ready=false;
  const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
  for await(const line of lines){
    let request,result,error;if(Buffer.byteLength(line)>600*1024){process.stderr.write('MCP input exceeds limit\n');continue;}
    try{request=JSON.parse(line);}catch{process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON'}})+'\n');continue;}
    if(!request||request.jsonrpc!=='2.0'||Array.isArray(request)||typeof request.method!=='string'){process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid request'}})+'\n');continue;}
    const notification=!Object.hasOwn(request,'id');
    if(notification){if(request.method==='notifications/initialized'&&initialized)ready=true;continue;}
    try{
      if(request.method==='initialize'){
        if(initialized)throw Error('Already initialized');initialized=true;
        result={protocolVersion:['2024-11-05','2025-03-26','2025-06-18'].includes(request.params?.protocolVersion)?request.params.protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'huimaomao-project',version:'1.0.0'},instructions:'Use only authorized project IDs. Mutations require a unique operationId, reuse it with identical input after interruption; inspect receipts on uncertain outcomes. This channel does not generate or spend.'};
      }else if(request.method==='ping')result={};
      else if(!ready)throw Error('Initialize the client first');
      else if(request.method==='tools/list'){
        result={tools:(await catalog()).tools.map(t=>({...t,inputSchema:{...t.inputSchema,required:[...t.inputSchema.required,...(t.annotations.readOnlyHint?[]:['operationId'])],properties:{...t.inputSchema.properties,operationId:{type:'string',minLength:8,maxLength:160,description:'Original operation ID, required for mutations; do not replace it after an uncertain result.'}}}}))};
      }else if(request.method==='tools/call'){
        const t=(await catalog()).tools.find(t=>t.name===request.params?.name);if(!t)throw Error('Unknown or unauthorized tool');const args=request.params.arguments||{}, {operationId,...input}=args;
        if(!t.annotations.readOnlyHint&&!operationId)throw Error('Mutation requires the original operationId');
        try{const value=await call(t.name,input,operationId);result={content:[{type:'text',text:JSON.stringify(value)}],isError:false};}catch(e){result={content:[{type:'text',text:String(e.message).replaceAll(secret,'[redacted]')}],isError:true};}
      }else error={code:-32601,message:'Method not found'};
    }catch(e){error={code:-32602,message:String(e.message).replaceAll(secret,'[redacted]')};}
    process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:request.id,...(error?{error}:{result})})+'\n');
  }
}
export function projectDeveloperClientSource(){return '#!/usr/bin/env node\nvoid ('+runProjectDeveloperClient.toString()+')().catch(error=>{process.stderr.write(String(error.message).replace(/hmm_live_[A-Za-z0-9_-]{43}/g,"[redacted]")+"\\n");process.exitCode=1;});\n';}

export async function openDeveloperConsole(){
  const dialog=element('dialog','mandrama-community-dialog developer-console');setInterfaceAttribute(dialog, 'aria-label', '开发者控制台');
  const header=element('header'),close=uiTextElement('button','','关闭');close.type='button';close.onclick=()=>{if(!busy)dialog.close();};header.append(uiTextElement('h2','','开发者控制台'),close);
  const status=uiTextElement('p','community-status','正在读取…');status.setAttribute('role','status');
  const intro=textElement('p','','API、CLI 和 MCP 读取同一项目与操作回执。仅授权你选择的项目和操作；此通道不执行生成、不扣费，也不能访问后台或管理其他密钥。');
  const toolbar=element('div','community-toolbar'),list=element('div','developer-keys'),form=element('section','community-section'),secretPanel=element('section','community-section');secretPanel.hidden=true;
  let busy=false,keys=[],projectItems=[];
  const api=async(path,body)=>{const r=await fetch(path,{method:body===undefined?'GET':'POST',cache:'no-store',credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)}),data=await r.json();if(!r.ok)throw Error(data.error||'操作失败');return data;};
  const button=(label,fn)=>{const b=uiTextElement('button','',label);b.type='button';b.onclick=()=>run(fn);return b;};
  async function run(fn){if(busy)return;busy=true;setInterfaceText(status,'正在处理…');try{await fn();if(status.textContent===(window.HmmI18n?.t('正在处理…')||'正在处理…'))setInterfaceText(status,'已更新。');}catch(e){status.textContent=e.message;}finally{busy=false;}}
  const nameLabel=uiTextElement('label','community-field','密钥名称'),name=element('input');name.maxLength=80;name.required=true;setInterfaceAttribute(name, 'aria-label', '密钥名称');nameLabel.append(name);
  const expiryLabel=uiTextElement('label','community-field','有效期'),expiry=element('select');setInterfaceAttribute(expiry, 'aria-label', '有效期');for(const d of [1,7,30,90])expiry.append(new Option(d+' 天',String(d)));expiry.value='30';expiryLabel.append(expiry);
  const projectsBox=element('fieldset'),scopesBox=element('fieldset');projectsBox.append(uiTextElement('legend','','可访问项目（最多 20 个）'));scopesBox.append(uiTextElement('legend','','可用操作'));
  const checks={};for(const [id,label]of [['project.read','读取项目、素材引用和任务'],['canvas.edit','修改或恢复画布'],['timeline.edit','精剪或恢复时间线']]){const l=uiTextElement('label','developer-choice',label),c=element('input');c.type='checkbox';c.value=id;c.checked=id==='project.read';c.disabled=id==='project.read';l.prepend(c);scopesBox.append(l);checks[id]=c;}
  const submit=button('创建项目访问密钥',async()=>{
    const projectIds=[...projectsBox.querySelectorAll('input:checked')].map(n=>n.value),scopes=Object.keys(checks).filter(s=>checks[s].checked);if(!projectIds.length)throw Error('请至少选择一个项目');
    secretPanel.replaceChildren();secretPanel.hidden=true;
    const result=await api('/api/developer/keys',{name:name.value,projectIds,scopes,expiresInDays:Number(expiry.value),operationId:crypto.randomUUID()});
    if(result.secret){const label=uiTextElement('label','community-field','新密钥（仅显示这一次）'),secret=element('textarea');secret.readOnly=true;secret.rows=2;secret.value=result.secret;setInterfaceAttribute(secret, 'aria-label', '新密钥（仅显示这一次）');label.append(secret);secretPanel.append(uiTextElement('h3','','请立即保存新密钥'),textElement('p','','关闭或刷新后无法找回。不要把密钥放进命令参数、URL、共享截图或源码。请求结果不明时先刷新列表，撤销未保存的密钥再创建。'),label,button('复制新密钥',()=>navigator.clipboard.writeText(secret.value)),button('隐藏新密钥',()=>{secret.value='';secretPanel.replaceChildren();secretPanel.hidden=true;}));secretPanel.hidden=false;}
    await refresh();
  });
  form.append(uiTextElement('h3','','创建访问授权'),nameLabel,expiryLabel,projectsBox,scopesBox,submit);
  const help=element('section','community-section'),example=element('pre');example.textContent=`Node.js 20+\n环境变量 HMM_API_URL = ${location.origin}\n环境变量 HMM_API_TOKEN = 你的项目访问密钥\n\nnode hmm-client.mjs catalog\nnode hmm-client.mjs call project.context '{"projectId":"项目编号"}'\nnode hmm-client.mjs call canvas.update '<目录中的 JSON 参数>' 原操作编号\nnode hmm-client.mjs receipt 原操作编号\n\nMCP 客户端：command=node，args=[hmm-client.mjs 的绝对路径, mcp]\n在客户端自己的 env 中配置 HMM_API_URL / HMM_API_TOKEN。\n写操作必须提供 operationId；中断后保留相同编号和参数，先查回执。`;
  help.append(textElement('h3','','API / CLI / MCP 接入'),textElement('p','','REST：GET /api/open/v1/catalog，POST /api/open/v1/call，GET /api/open/v1/receipts/{operationId}。Authorization: Bearer <项目访问密钥>。目录包含当前权限下的参数合同；CLI 与 MCP 使用相同目录及回执。'),example,button('下载 CLI / MCP 客户端',()=>{const url=URL.createObjectURL(new Blob([projectDeveloperClientSource()],{type:'text/javascript;charset=utf-8'})),a=element('a');a.href=url;a.download='hmm-client.mjs';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);}));
  const httpMcp=element('pre');httpMcp.textContent=`HTTP MCP（Streamable HTTP / JSON）\nURL: ${location.origin}/api/open/v1/mcp\nAuthorization: Bearer <项目访问密钥>\nMCP-Protocol-Version: 2025-11-25\nAccept: application/json, text/event-stream\nContent-Type: application/json\n\n在支持自定义请求头的客户端选择 HTTP 连接并保存密钥。\n此入口使用手工 Bearer 配置，不提供 OAuth 自动登录。\n站内连接器选择 2025-11-25 协议；凭据值存入 Vault，配置只引用标识。\n允许工具和参数通过 tools/list 读取；写操作必须提供 operationId。\n连接中断先查询原 REST 回执，密钥撤销后立即停止访问。`;
  help.append(textElement('h3','','直接连接 HTTP MCP'),httpMcp);
  toolbar.append(button('刷新密钥列表',refresh));dialog.append(header,intro,toolbar,status,secretPanel,form,help,list);document.body.append(dialog);dialog.showModal();dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});dialog.addEventListener('close',()=>{secretPanel.querySelectorAll('textarea').forEach(n=>n.value='');dialog.remove();},{once:true});
  async function refresh(){keys=(await api('/api/developer/keys')).keys;list.replaceChildren(uiTextElement('h3','','已创建的访问授权'));if(!keys.length)list.append(uiTextElement('p','','还没有项目访问密钥。'));
    for(const key of keys){const box=element('section','community-section');box.append(textElement('h4','',key.name),textElement('p','',`${key.prefix}… · ${key.status==='revoked'?'已撤销':Date.parse(key.expiresAt)<=Date.now()?'已过期':'有效'} · 到期 ${key.expiresAt}`),textElement('p','',key.projectIds.join(' · ')),textElement('p','',key.scopes.join(' · ')));
      if(key.status!=='revoked')box.append(button('撤销：'+key.name,async()=>{await api('/api/developer/keys/'+encodeURIComponent(key.id)+'/revoke',{expectedRevision:key.revision,operationId:crypto.randomUUID()});await refresh();}));
      box.append(button('使用记录：'+key.name,async()=>{const {records}=await api('/api/developer/keys/'+encodeURIComponent(key.id)+'/events');let events=box.querySelector('.developer-events');if(!events){events=element('pre','developer-events');box.append(events);}events.textContent=records.map(e=>`${e.createdAt} · ${e.action} · ${e.details.tool||''} ${e.details.status||''} ${e.details.operationId||''}`).join('\n')||'暂无记录';}));list.append(box);
    }
  }
  await run(async()=>{projectItems=(await api('/api/mandrama/projects?limit=100')).projects.filter(p=>p.status!=='archived');for(const p of projectItems){const label=textElement('label','developer-choice',p.title+' · '+p.id),c=element('input');c.type='checkbox';c.value=p.id;c.setAttribute('aria-label',p.title);label.prepend(c);projectsBox.append(label);}submit.disabled=!projectItems.length;await refresh();});
}

export async function openWorkflowCommunity(){
  const dialog=element('dialog','mandrama-community-dialog');setInterfaceAttribute(dialog, 'aria-label', '灵感与工作流');
  const header=element('header'),title=uiTextElement('h2','','灵感与工作流'),close=uiTextElement('button','','关闭');close.type='button';close.onclick=()=>dialog.close();header.append(title,close);
  const intro=textElement('p','','浏览经过站内人工审核的工作流。复制只新建可编辑项目，不生成、不扣费；私有素材需要自行补充。');
  const status=uiTextElement('p','community-status','正在读取…');status.setAttribute('role','status');
  const toolbar=element('div','community-toolbar'),scope=element('select'),search=element('input');setInterfaceAttribute(scope, 'aria-label', '工作流范围');search.type='search';search.placeholder='搜索名称、标签或内容';setInterfaceAttribute(search, 'aria-label', '搜索工作流');
  scope.append(uiOption('社区工作流','published'),uiOption('我的分享','mine'));
  const grid=element('div','community-grid'),list=element('aside','community-list'),detail=element('main','community-detail');grid.append(list,detail);
  const recovery=element('section','community-section');recovery.hidden=true;recovery.style.overflowWrap='anywhere';recovery.setAttribute('aria-label','工作流原操作恢复');
  const state={scope:'published',q:'',cursor:'',actor:'',admin:false,items:[],selected:'',teams:[]};let busy=false;
  const api=async(path,body)=>{const response=await fetch(path,{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',headers:body===undefined?{}:{'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});const data=await response.json().catch(()=>({}));if(!response.ok){const error=Error(data.error?.message||data.error||'工作流操作未完成');error.status=response.status;throw error;}return data;};
  const button=(label,callback,disabled=false)=>{const b=uiTextElement('button','',label);b.type='button';b.disabled=disabled;b.onclick=()=>run(callback);return b;};
  async function run(operation){
    if(busy)return;busy=true;dialog.setAttribute('aria-busy','true');setInterfaceText(status,'正在处理…');
    const controls=new Map();let locking=true;
    const lock=()=>{if(!locking)return;for(const node of dialog.querySelectorAll('button,input,select,textarea')){if(!controls.has(node))controls.set(node,node.disabled);node.disabled=true;}};
    // Forms and results can be inserted before their source request finishes.
    // Lock those new controls too, rather than silently discarding their clicks.
    const observer=new MutationObserver(lock);observer.observe(dialog,{childList:true,subtree:true});lock();
    try{await operation();if(dialog.isConnected&&status.textContent===(window.HmmI18n?.t('正在处理…')||'正在处理…'))setInterfaceText(status,'已更新。');}
    catch(error){status.textContent=error.message;}
    finally{lock();locking=false;observer.disconnect();busy=false;dialog.removeAttribute('aria-busy');for(const [node,disabled]of controls)if(node.isConnected)node.disabled=disabled;}
  }
  const pendingKey=()=> 'hmm-community-operation:'+encodeURIComponent(state.actor);
  function pendingOperation(){
    if(!state.actor)return null;
    try{
      const saved=JSON.parse(sessionStorage.getItem(pendingKey())||'null');
      if(saved&&saved.actor===state.actor&&typeof saved.operationId==='string'&&/^[A-Za-z0-9._:-]{8,160}$/.test(saved.operationId))return saved;
      const prefix='hmm-community-clone:'+encodeURIComponent(state.actor)+':';
      for(let index=0;index<sessionStorage.length;index++){
        const key=sessionStorage.key(index);if(!key?.startsWith(prefix))continue;
        const legacy=JSON.parse(sessionStorage.getItem(key)||'null');
        if(typeof legacy?.operationId!=='string'||!/^[A-Za-z0-9._:-]{8,160}$/.test(legacy.operationId))continue;
        const value={actor:state.actor,operationId:legacy.operationId,label:'原复制请求',legacyKey:key};sessionStorage.setItem(pendingKey(),JSON.stringify(value));return value;
      }
    }catch{}
    return null;
  }
  function clearPending(operationId){
    const value=pendingOperation();if(value?.operationId!==operationId)return;
    try{sessionStorage.removeItem(pendingKey());if(value.legacyKey?.startsWith('hmm-community-clone:'+encodeURIComponent(state.actor)+':')&&JSON.parse(sessionStorage.getItem(value.legacyKey)||'null')?.operationId===operationId)sessionStorage.removeItem(value.legacyKey);}catch{}
  }
  function copyResult(value,target){
    const recovered=value.recoveryOnly||value.reused,box=element('section','community-section');box.append(textElement('p','',`${recovered?'已找回':'已创建'}「${value.project.title}」。${recovered?'这是当前可访问的独立副本，未重新创建项目。':'副本需要补充自己的素材。'}未调用模型或扣费。`),button('打开副本',async()=>{dialog.close();await showMandrama({refresh:true,projectId:value.project.id});}));target.append(box);
  }
  function renderRecovery(){
    const pending=pendingOperation();recovery.hidden=!pending;recovery.replaceChildren();if(!pending)return;
    recovery.append(textElement('p','',`${pending.label||'工作流操作'}的结果需要核对。原编号：${pending.operationId}。读取收据不会重新发送写操作。`),button('读取原工作流操作收据',async()=>{
      const value=await api('/api/mandrama/community/operation?operationId='+encodeURIComponent(pending.operationId));
      if(value.status!=='committed')throw Error('原操作结果仍未确认，不会重新执行');
      clearPending(pending.operationId);renderRecovery();
      if(value.project){state.selected='';detail.replaceChildren();copyResult(value,detail);}
      else if(value.item){state.scope=value.item.canManage?'mine':value.item.status==='submitted'&&state.admin?'review':'published';await refresh();await showItem(value.item.id);}
      const original=value.originalResult;
      status.textContent=value.legacy?'已找回旧格式收据；只证明原操作关联，页面展示当前状态。':`原操作已提交（当时${original?.status?statusName(original.status):'副本已创建'}，修订 ${original?.revision??original?.projectRevision}）。页面展示当前状态，没有重新执行。`;
    }),button('清除此设备恢复标记',async()=>{
      if(!window.confirm('仅清除此设备的恢复标记，不会撤销服务器操作。请先核对原结果，避免另行重复创建。'))return;
      clearPending(pending.operationId);renderRecovery();setInterfaceText(status,'已清除此设备标记，没有发送写操作。');
    }));
  }
  async function postOperation(path,body,label){
    if(pendingOperation())throw Error('请先读取原工作流操作收据，未发送新的写操作');
    const pending={actor:state.actor,operationId:body.operationId,label};
    try{sessionStorage.setItem(pendingKey(),JSON.stringify(pending));if(pendingOperation()?.operationId!==body.operationId)throw Error();}
    catch{throw Error('此浏览器无法保存恢复编号，未发送工作流操作');}
    renderRecovery();
    try{const value=await api(path,body);clearPending(body.operationId);renderRecovery();return value;}
    catch(error){if(error.status>=400&&error.status<500){clearPending(body.operationId);renderRecovery();throw error;}throw Error('工作流操作结果未确认，已保留原编号。请读取原操作收据，不会自动重新执行。');}
  }
  function field(label,name,value='',multiline=false){const wrapper=uiTextElement('label','community-field',label),input=element(multiline?'textarea':'input');input.name=name;input.value=value;setInterfaceAttribute(input,'aria-label',label);if(multiline)input.rows=3;wrapper.append(input);return{wrapper,input};}
  const statusName=value=>({draft:'私有草稿',submitted:'待审核',published:'已发布',rejected:'已退回',withdrawn:'已撤回'})[value]||value;
  scope.onchange=()=>run(async()=>{state.scope=scope.value;state.selected='';await refresh();detail.replaceChildren();});
  search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();void run(async()=>{state.q=search.value.trim();await refresh();});}};
  toolbar.append(scope,search,button('搜索',async()=>{state.q=search.value.trim();await refresh();}),button('刷新',refresh),button('分享项目工作流',shareForm),button('我的副本',recentClones));
  dialog.append(header,intro,toolbar,status,recovery,grid);document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});dialog.showModal();
  function renderList(){list.replaceChildren();if(!state.items.length)list.append(uiTextElement('p','','当前没有工作流。'));
    for(const item of state.items){const card=button('',()=>showItem(item.id));card.className='community-card'+(item.id===state.selected?' is-selected':'');card.append(textElement('strong','',item.title),textElement('span','',item.displayName+' · '+statusName(item.status)),textElement('span','',item.description),textElement('small','',item.tags.join(' · ')+' · '+item.cloneCount+' 次复制'));list.append(card);}
    if(state.cursor)list.append(button('加载更多',()=>refresh(true)));
  }
  async function refresh(more=false){const query=new URLSearchParams({scope:state.scope,q:state.q,limit:'20',...(more&&state.cursor?{cursor:state.cursor}:{})}),data=await api('/api/mandrama/community?'+query);if(!dialog.isConnected)return;
    state.actor=data.currentActor;state.admin=data.canReview===true;if(state.admin&&!scope.querySelector('option[value="review"]'))scope.append(uiOption('审核队列','review'));
    scope.value=state.scope;state.items=more?[...state.items,...data.items]:data.items;state.cursor=data.nextCursor||'';renderList();renderRecovery();
    if(!more&&state.selected)try{await showItem(state.selected);}catch(error){if(error.status!==404)throw error;state.selected='';detail.replaceChildren(textElement('p','','这份工作流已撤回或当前不可访问。'));}
  }
  function renderBlueprint(blueprint,target){
    target.append(textElement('p','',`${blueprint.nodes.length} 个草稿节点 · ${blueprint.edges.length} 条连线 · ${blueprint.story.episodes.length} 个分集`));
    if(blueprint.requiredInputs.length){const section=element('section','community-section');section.append(uiTextElement('h3','','副本需要补充的素材'));for(const input of blueprint.requiredInputs)section.append(textElement('p','',input.label+'（'+input.count+' 项）'));target.append(section);}
    for(const node of blueprint.nodes){const box=element('details','community-section');box.open=true;box.append(textElement('summary','',node.data.label));
      for(const value of [node.data.summary,node.data.prompt,node.data.workflow?.content,node.data.workflow?.style].filter(Boolean))box.append(textElement('pre','',value));
      if(node.data.workflow&&['image','character','prompt'].includes(node.data.workflow.key))box.append(textElement('p','',`模型：${node.data.workflow.modelId} · ${node.data.workflow.ratio} · ${node.data.workflow.resolution} · ${node.data.workflow.outputCount} 张`));
      if(node.data.previsScene)box.append(textElement('p','','预演场景：'+node.data.previsScene.objects.map(o=>o.name).join('、')));target.append(box);
    }
    const labels={world:'世界设定',characters:'人物设定',conflict:'冲突',climax:'高潮',ending:'结尾'};
    for(const [key,value]of Object.entries(blueprint.story.series))if(value)target.append(textElement('h3','',labels[key]||key),textElement('pre','',value));
    for(const episode of blueprint.story.episodes){const box=element('details','community-section');box.open=true;box.append(textElement('summary','',episode.title),textElement('pre','',episode.script));for(const shot of episode.shots){box.append(textElement('h4','',`镜头 ${shot.number} · ${shot.durationSeconds} 秒`));for(const key of ['purpose','action','framing','camera','dialogue','voiceover','imagePrompt','motionPrompt'])if(shot[key])box.append(textElement('pre','',shot[key]));}target.append(box);}
  }
  async function command(item,action,fields={}){return(await postOperation('/api/mandrama/community/'+item.id+'/commands',{action,expectedRevision:item.revision,sha256:item.sha256,operationId:crypto.randomUUID(),...fields},'工作流状态更新')).item;}
  async function showItem(id){const item=(await api('/api/mandrama/community/'+encodeURIComponent(id))).item;if(!dialog.isConnected)return;state.selected=id;renderList();detail.replaceChildren(textElement('h2','',item.title),textElement('p','',item.description),textElement('p','',item.displayName+' · '+statusName(item.status)+' · 版本 '+item.revision));
    if(item.reviewNote)detail.append(textElement('p','community-note','审核意见：'+item.reviewNote));
    if(item.compliance){
      const check=item.compliance.currentCheck||item.compliance.check,box=element('section','community-section community-compliance');box.setAttribute('aria-label','发布检查');
      const humanApproved=!item.compliance.stale&&item.compliance.review?.decision==='approve'&&item.compliance.review.checkId===check.checkId;
      const decision=humanApproved?'本快照已通过人工审核':({allow:'规则检查通过',review:'需要人工审核',deny:'当前内容不可发布'}[check.decision]||'检查结果待核对');
      box.append(textElement('h3','','发布检查'),textElement('p','',decision),textElement('p','','来源：规则检查；人工审核另行记录。'));
      if(item.compliance.stale)box.append(textElement('p','community-note','内容、规则或权限已变化，旧检查已失效；请退回修改后重新送审。'));
      for(const finding of check.findings){const message=humanApproved&&finding.code==='HUMAN_REVIEW_REQUIRED'?'送审时要求人工审核；本快照已完成该项核对。':finding.message;box.append(textElement('p','',finding.code+' · '+finding.location+' · '+message));}
      if(item.compliance.review)box.append(textElement('p','','人工审核：'+(item.compliance.review.decision==='approve'?'通过':'退回')+' · '+item.compliance.review.note));
      detail.append(box);
    }
    if(item.canManage&&['draft','rejected','withdrawn'].includes(item.status)){const consent=textElement('label','community-consent',''),check=element('input');check.type='checkbox';setInterfaceAttribute(check, 'aria-label', '同意站内复制和修改许可');consent.append(check,document.createTextNode('确认对分享内容具有相应权利，并同意其他站内用户复制和修改这份文字与结构。'));
      const submit=button('确认许可并提交审核',async()=>{if(!check.checked)throw Error('请先确认分享许可');const value=await command(item,'submit',{rightsConfirmed:true});await refresh();await showItem(value.id);},true);check.onchange=()=>submit.disabled=!check.checked;detail.append(consent,submit);}
    if(item.canManage&&item.status!=='withdrawn')detail.append(button('撤回分享',async()=>{await command(item,'withdraw');await refresh();await showItem(item.id);}));
    if(item.canManage&&item.sourceProjectId)detail.append(button('从源项目创建新快照',()=>shareForm(item.sourceProjectId)));
    if(item.canReview){
      const blocked=!item.compliance||item.compliance.stale||item.compliance.currentCheck?.decision==='deny';
      if(!item.compliance)detail.append(textElement('p','community-note','这份旧申请缺少当前检查记录，请退回修改后重新送审。'));
      const note=field('审核意见','reviewNote','',true);note.input.maxLength=1000;
      detail.append(note.wrapper,button('审核通过并发布',async()=>{await command(item,'review',{decision:'approve',note:note.input.value});await refresh();await showItem(item.id);},blocked),button('退回修改',async()=>{await command(item,'review',{decision:'reject',note:note.input.value});await refresh();await showItem(item.id);}));
    }
    else if(state.admin&&item.status==='published'){const note=field('下架原因','reviewNote','',true);note.input.maxLength=1000;detail.append(note.wrapper,button('下架工作流（管理员）',async()=>{await command(item,'moderate.withdraw',{note:note.input.value});await refresh();await showItem(item.id);}));}
    if(item.available){
      const section=element('section','community-section'),name=field('副本名称','cloneTitle',item.title+' 副本'),target=element('select');name.input.maxLength=160;target.setAttribute('aria-label','副本工作区');target.append(uiOption('个人项目',''));
      const teams=(await api('/api/teams')).teams.filter(t=>t.status==='active'&&['owner','admin','editor'].includes(t.role));for(const team of teams)target.append(new Option(team.name,team.id));
      section.append(uiTextElement('h3','','复用工作流'),textElement('p','','创建独立副本，保留原工作流来源。源分享撤回后，已有副本仍保留；生成前仍需补充素材、重新确认内容及费用。'),name.wrapper,target,button('复制为新项目',async()=>{
        const team=teams.find(t=>t.id===target.value),body={title:name.input.value,expectedRevision:item.revision,sha256:item.sha256,operationId:crypto.randomUUID(),...(team?{teamId:team.id,expectedTeamRevision:team.revision}:{})};
        const value=await postOperation('/api/mandrama/community/'+item.id+'/clone',body,'工作流复制');copyResult(value,section);status.textContent='工作流已复制，未调用模型或扣费。';
      }));detail.append(section);
    }
    renderBlueprint(item.blueprint,detail);
  }
  async function recentClones(){state.selected='';renderList();const data=await api('/api/mandrama/community/clones');detail.replaceChildren(textElement('h2','','我的最近副本'));if(!data.items.length)detail.append(textElement('p','','还没有复制记录。'));
    for(const item of data.items){const key='hmm-community-clone:'+encodeURIComponent(state.actor)+':'+item.shareId;try{const pending=JSON.parse(sessionStorage.getItem(key)||'null');if(pending?.operationId===item.operationId)sessionStorage.removeItem(key);}catch{}detail.append(button('打开副本：'+item.title,async()=>{dialog.close();await showMandrama({refresh:true,projectId:item.projectId});}));}}
  async function shareForm(sourceId=''){
    state.selected='';renderList();
    const data=await api('/api/mandrama/projects?limit=100'),sources=data.projects.filter(p=>p.status!=='archived'&&(p.workspace?.kind!=='team'||['owner','admin'].includes(p.workspace.role)));
    detail.replaceChildren(textElement('h2','','分享已保存的工作流'),textElement('p','','预览仅包含选中的文字、节点与可选剧本。私有媒体、素材标识、模型运行和费用批准会移除；发布前需确认许可并经站内审核。'));
    if(!sources.length){detail.append(textElement('p','','请先创建项目并保存工作流。'));return;}
    const source=element('select');source.setAttribute('aria-label','分享源项目');for(const p of sources)source.append(new Option(p.title,p.id));if(sources.some(p=>p.id===sourceId))source.value=sourceId;
    const title=field('工作流名称','shareTitle',''),description=field('工作流介绍','shareDescription','可编辑的工作流，复用后请补充自己的素材。',true),display=field('公开作者名','shareDisplayName',state.actor),tags=field('标签（逗号分隔，最多八个）','shareTags','');title.input.maxLength=100;description.input.maxLength=1500;display.input.maxLength=80;
    const nodes=element('fieldset','community-section'),include=element('input'),includeLabel=textElement('label','community-consent','');include.type='checkbox';setInterfaceAttribute(include, 'aria-label', '包含项目剧本和镜头结构');includeLabel.append(include,document.createTextNode('同时分享项目剧本和镜头结构（不含素材或成片）'));
    const previewArea=element('section');let current;
    async function loadSource(){current=await api('/api/mandrama/projects/'+source.value+'/context');nodes.replaceChildren(textElement('legend','','选择要分享的草稿节点'));for(const n of current.canvasView?.view?.freeNodes||[]){const label=textElement('label','community-consent',''),check=element('input');check.type='checkbox';check.checked=true;check.value=n.id;label.append(check,document.createTextNode(n.data.label));nodes.append(label);}title.input.value=current.project.title;previewArea.replaceChildren();}
    source.onchange=()=>run(loadSource);
    const previewButton=button('预览分享内容',async()=>{
      const body={expectedProjectRevision:current.project.revision,expectedCanvasRevision:current.canvasRevision,nodeIds:[...nodes.querySelectorAll('input:checked')].map(n=>n.value),includeStory:include.checked,title:title.input.value,description:description.input.value,displayName:display.input.value,tags:tags.input.value.split(/[,，]/).map(t=>t.trim()).filter(Boolean)};
      const previewProjectId=source.value,preview=await api('/api/mandrama/projects/'+previewProjectId+'/community-preview',body);previewArea.replaceChildren(uiTextElement('h2','','将要分享的完整内容'),textElement('h3','',preview.payload.title),textElement('p','',preview.payload.description),textElement('p','','公开作者：'+preview.payload.displayName+' · '+preview.payload.tags.join('、')));renderBlueprint(preview.payload.blueprint,previewArea);
      const consent=textElement('label','community-consent',''),rights=element('input');rights.type='checkbox';setInterfaceAttribute(rights, 'aria-label', '同意站内复制和修改许可');consent.append(rights,document.createTextNode('确认对上方全部分享内容具有相应权利，并同意站内用户复制和修改。请核对文字中没有隐私、密钥或私有资源地址。'));
      const save=async submit=>{const item=await postOperation('/api/mandrama/projects/'+previewProjectId+'/community-drafts',{preview:body,previewSha256:preview.sha256,operationId:crypto.randomUUID()},'分享草稿保存');if(submit&&['draft','rejected','withdrawn'].includes(item.status)){if(!rights.checked)throw Error('请先确认分享许可');await command(item,'submit',{rightsConfirmed:true});}state.scope='mine';await refresh();await showItem(item.id);};
      const submit=button('确认许可并提交审核',()=>save(true),true);rights.onchange=()=>submit.disabled=!rights.checked;previewArea.append(consent,button('保存私有草稿',()=>save(false)),submit);
    });
    for(const input of [title.input,description.input,display.input,tags.input,include,nodes])input.addEventListener('input',()=>previewArea.replaceChildren());
    detail.append(source,title.wrapper,description.wrapper,display.wrapper,tags.wrapper,nodes,includeLabel,previewButton,previewArea);await loadSource();
  }
  await run(refresh);
}
