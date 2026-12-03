import { prepareLosslessUploadFile } from './image-upload-lossless.js?v=20261108-lossless';
import { withRequestDeadline } from "./request-lifecycle.js?v=20260929-request-v1";
import {
  ASSET_LIBRARY_KINDS,
  assetFolderRows,
  assetFolderMoveTargets,
  assetLibraryCardKindLabel,
  assetLibraryFilterLabel,
  assetLibraryTrashLabel,
  currentPageAssetIds,
  normalizeAssetLibraryKind,
  normalizeAssetLibraryQuery,
  normalizeAssetLibraryScope,
  normalizeAssetLibraryTags,
  recoverLegacyAssetProjectId,
  summarizeCurrentPageSelection,
  toggleCurrentPageSelection
} from "./asset-library-state.js?v=20261130-asset-project-recovery";
import {
  initAssetLibraryPicker
} from "./asset-library-picker.js?v=20261130-team-pixel-canvas";
import {
  canvasToJpegBlob,
  normalizeSupportedImageFile
} from "./reference-upload-state.js?v=20260730-cos-shanghai-primary-v1";
import {
  listImageUrls,
  viewerImageRequest
} from "./image-delivery-v3-state.js?v=20260805-image-three-tier-safe-relaunch-v1";
import { openUnifiedImageViewer } from "./image-viewer-v3.js?v=20260811-image-gallery-mask-consolidated-v1";

const PAGE_SIZE = 50;
const PROJECT_DRAG_THRESHOLD = 6;
const ASSET_VIEW_STORAGE_KEY = "huimaomao.asset-library.view";
const PRODUCTION_VIEW_STORAGE_KEY = "huimaomao.production-library.view";
const PRODUCTION_SOURCE_TYPES = Object.freeze(["generation", "requirement", "story", "video"]);
const RESOURCE_MODULES = Object.freeze({
  assets: { label: "资产库", treeLabel: "项目分类" },
  production: { label: "生产资源库", treeLabel: "资源分类" },
  tools: { label: "生产工具", treeLabel: "工具分类" }
});
const ASSET_TYPE_FILTERS = Object.freeze([
  { id: "", label: "全部" },
  { id: "character", label: "角色" },
  { id: "scene", label: "场景" },
  { id: "prop", label: "道具" },
  { id: "audio", label: "音频", mediaType: "audio" }
]);
const PRODUCTION_TYPE_FILTERS = Object.freeze([
  { id: "image", label: "图片", mediaType: "image", sourceTypes: ["generation", "requirement"] },
  { id: "video", label: "视频", mediaType: "video", sourceTypes: ["video"] },
  { id: "script", label: "剧本", sourceTypes: ["story"] },
  { id: "audio", label: "音频", mediaType: "audio", sourceTypes: ["video", "requirement"] }
]);
const PRODUCTION_TOOL_GROUPS = Object.freeze([
  { id: "models", label: "模型", copy: "统一查看主站已配置的图片、视频与语言模型。", state: "已接入" },
  { id: "workflows", label: "工作流", copy: "沉淀可重复使用的生成步骤与节点组合。", state: "规划中" },
  { id: "prompts", label: "提示词模板", copy: "管理角色、场景、镜头与视频提示词模板。", state: "规划中" },
  { id: "presets", label: "生成预设", copy: "保存常用尺寸、时长、模型与质量参数组合。", state: "规划中" }
]);
const MEDIA_TYPES = Object.freeze([
  { id: "", label: "全部媒体" },
  { id: "image", label: "图片" },
  { id: "video", label: "视频" },
  { id: "audio", label: "音频" }
]);
const VIEW_MODES = Object.freeze([
  { id: "medium", label: "中图标", glyph: "▦" },
  { id: "large", label: "大图标", glyph: "▥" },
  { id: "details", label: "详细列表", glyph: "☷" }
]);
const ASSET_UPLOAD_STAGE_LABELS = Object.freeze({
  session: "创建上传会话",
  direct: "上传对象存储",
  multipart: "上传对象存储分片",
  complete: "完成素材登记"
});

const state = {
  initialized: false,
  loading: false,
  loadError: "",
  assets: [],
  projects: [],
  groups: [],
  categories: [],
  total: 0,
  allAssetCount: 0,
  offset: 0,
  module: "assets",
  productionType: "image",
  kind: "",
  mediaType: "",
  projectId: "",
  workspaceProjectId: "",
  workspace: null,
  collapsedGroups: new Set(),
  groupId: "",
  categoryId: "",
  query: "",
  editingId: "",
  scope: "active",
  viewMode: readStoredViewMode("assets"),
  datePreset: "",
  createdFrom: "",
  createdTo: "",
  selectionMode: false,
  selectedIds: new Set(),
  loadSequence: 0,
  loadController: null,
  appendLoading: false,
  uploading: false,
  canUpload: true,
  projectDrag: null,
  suppressProjectContextMenuId: "",
  suppressProjectContextMenuUntil: 0,
  productionLoadError: "",
  productionScrollObserver: null
};

let elements = {};

function initAssetLibrary() {
  if (state.initialized) return;
  elements = {
    view: document.querySelector(".asset-library-page"),
    moduleTitle: document.querySelector("#assetLibraryModuleTitle"),
    moduleNav: document.querySelector("#assetLibraryModuleNav"),
    treeTitle: document.querySelector("#assetLibraryTreeTitle"),
    productionTypes: document.querySelector("#assetLibraryProductionTypes"),
    tools: document.querySelector("#assetLibraryTools"),
    trashExit: document.querySelector("#assetLibraryTrashExit"),
    backButton: document.querySelector("#assetLibraryBackButton"),
    newProjectButton: document.querySelector("#assetLibraryNewProjectButton"),
    trashButton: document.querySelector("#assetLibraryTrashButton"),
    kindList: document.querySelector("#assetLibraryKinds"),
    projectList: document.querySelector(".asset-library-project-list"),
    categoryList: document.querySelector("#assetLibraryCategories"),
    folderHeading: document.querySelector(".asset-library-category-heading"),
    folderRootButton: document.querySelector("#assetLibraryFolderRootButton"),
    folderCloseButton: document.querySelector("#assetLibraryFolderCloseButton"),
    title: document.querySelector("#assetLibraryTitle"),
    count: document.querySelector("#assetLibraryCount"),
    grid: document.querySelector("#assetLibraryGrid"),
    empty: document.querySelector("#assetLibraryEmpty"),
    status: document.querySelector("#assetLibraryStatus"),
    retry: document.querySelector("#assetLibraryRetry"),
    search: document.querySelector("#assetLibrarySearch"),
    searchButton: document.querySelector("#assetLibrarySearchButton"),
    resetButton: document.querySelector("#assetLibraryResetButton"),
    uploadButton: document.querySelector("#assetLibraryUploadButton"),
    uploadInput: document.querySelector("#assetLibraryUploadInput"),
    newCategoryButton: document.querySelector("#assetLibraryNewCategoryButton"),
    newFolderButton: document.querySelector("#assetLibraryNewFolderButton"),
    prevButton: document.querySelector("#assetLibraryPrevButton"),
    nextButton: document.querySelector("#assetLibraryNextButton"),
    page: document.querySelector("#assetLibraryPage"),
    pagination: document.querySelector(".asset-library-pagination"),
    dialog: document.querySelector("#assetLibraryEditor"),
    editorTitle: document.querySelector("#assetLibraryEditorTitle"),
    editorName: document.querySelector("#assetLibraryEditorName"),
    editorKind: document.querySelector("#assetLibraryEditorKind"),
    editorProject: document.querySelector("#assetLibraryEditorProject"),
    editorTags: document.querySelector("#assetLibraryEditorTags"),
    editorNotes: document.querySelector("#assetLibraryEditorNotes"),
    editorSave: document.querySelector("#assetLibraryEditorSave"),
    editorCancel: document.querySelector("#assetLibraryEditorCancel"),
    batchDialog: document.querySelector("#assetLibraryBatchEditor"),
    batchSummary: document.querySelector("#assetLibraryBatchSummary"),
    batchProject: document.querySelector("#assetLibraryBatchProject"),
    batchKind: document.querySelector("#assetLibraryBatchKind"),
    batchTags: document.querySelector("#assetLibraryBatchTags"),
    batchSave: document.querySelector("#assetLibraryBatchSave"),
    batchCancel: document.querySelector("#assetLibraryBatchCancel")
  };
  if (!elements.view) return;
  ensureWorkbenchChrome();
  ensureProductionScrollSentinel();
  ensureScopeControls();
  ensureCustomDialog();
  initAssetLibraryPicker();
  state.initialized = true;
  elements.retry?.addEventListener("click", () => loadAssetLibrary({ resetOffset: true }));
  elements.searchButton?.addEventListener("click", applySearch);
  elements.search?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") applySearch();
  });
  elements.resetButton?.addEventListener("click", resetFilters);
  elements.trashButton?.addEventListener("click", () => openAssetLibraryScope("trash"));
  elements.backButton?.addEventListener("click", () => openAssetLibraryScope("active"));
  document.addEventListener("keydown", handleAssetLibraryEscape);
  document.addEventListener("click", closeProjectActionMenus);
  elements.newProjectButton?.addEventListener("click", createProject);
  elements.uploadButton?.addEventListener("click", prepareAssetUpload);
  elements.uploadInput?.addEventListener("change", uploadSelectedAssets);
  elements.newCategoryButton?.addEventListener("click", createAssetGroup);
  elements.newFolderButton?.addEventListener("click", createAssetGroup);
  elements.folderCloseButton?.addEventListener("click", closeAssetLibraryTree);
  elements.folderRootButton?.addEventListener("click", () => {
    state.projectId = state.scope === "trash" ? "" : state.workspaceProjectId;
    state.groupId = ""; state.categoryId = ""; state.kind = "";
    loadAssetLibrary({ resetOffset: true });
  });
  elements.prevButton?.addEventListener("click", () => changePage(-1));
  elements.nextButton?.addEventListener("click", () => changePage(1));
  elements.editorSave?.addEventListener("click", saveAssetEditor);
  elements.editorCancel?.addEventListener("click", () => elements.dialog?.close());
  elements.batchSave?.addEventListener("click", saveBatchEditor);
  elements.batchCancel?.addEventListener("click", () => elements.batchDialog?.close());
  elements.moduleNav?.querySelectorAll("[data-resource-module]").forEach((button) => {
    button.addEventListener("click", () => switchResourceModule(button.dataset.resourceModule));
  });
  renderKindList();
}

function switchResourceModule(module) {
  if (!RESOURCE_MODULES[module] || state.module === module) return;
  state.module = module;
  state.viewMode = readStoredViewMode(module);
  state.kind = "";
  state.mediaType = module === "production" ? "image" : "";
  state.productionType = "image";
  state.projectId = "";
  state.groupId = "";
  state.categoryId = "";
  state.query = "";
  state.offset = 0;
  state.assets = [];
  state.total = 0;
  state.loadError = "";
  clearAssetSelection();
  if (elements.search) elements.search.value = "";
  renderAssetLibrary();
  if (module !== "tools") loadAssetLibrary({ resetOffset: true });
}

async function showAssetLibrary(options = {}) {
  initAssetLibrary();
  const requestedProject = options.projectId ?? new URLSearchParams(location.search).get("assetProjectId");
  if (requestedProject) state.workspaceProjectId = String(requestedProject);
  const hostViewId = options.hostViewId
    || (options.scope === "trash" ? "assetLibraryTrashView" : "assetLibraryView");
  const host = document.getElementById(hostViewId);
  if (host && elements.view && elements.view.parentElement !== host) {
    host.append(elements.view);
    if (elements.dialog) host.append(elements.dialog);
  }
  let filtersChanged = false;
  if (options.scope !== undefined) {
    const scope = normalizeAssetLibraryScope(options.scope);
    const scopeChanged = scope !== state.scope;
    filtersChanged ||= scopeChanged;
    state.scope = scope;
    if (scopeChanged) {
      state.kind = "";
      state.productionType = state.module === "production" ? "image" : "";
      state.mediaType = state.module === "production" ? "image" : "";
      state.projectId = "";
      state.groupId = "";
      state.categoryId = "";
      state.query = "";
      if (elements.search) elements.search.value = "";
      clearAssetSelection();
    }
  }
  if (options.kind !== undefined) {
    const kind = normalizeAssetLibraryKind(options.kind, "");
    filtersChanged ||= kind !== state.kind;
    state.kind = kind;
  }
  if (options.categoryId !== undefined) {
    const categoryId = String(options.categoryId || "");
    filtersChanged ||= categoryId !== state.categoryId;
    state.categoryId = categoryId;
    state.groupId = categoryId;
  }
  if (options.projectId !== undefined) {
    const projectId = String(options.projectId || "");
    filtersChanged ||= projectId !== state.projectId;
    state.projectId = projectId;
  } else if (!state.projectId && requestedProject && options.scope !== "trash") {
    state.projectId = String(requestedProject);
    filtersChanged = true;
  }
  if (options.groupId !== undefined) {
    const groupId = String(options.groupId || "");
    filtersChanged ||= groupId !== state.groupId;
    state.groupId = groupId;
    state.categoryId = groupId;
  }
  if (options.mediaType !== undefined) {
    const mediaType = normalizeMediaType(options.mediaType, "");
    filtersChanged ||= mediaType !== state.mediaType;
    state.mediaType = mediaType;
  }
  if (!state.assets.length || options.refresh || filtersChanged) await loadAssetLibrary({ resetOffset: true });
  else renderAssetLibrary();
}

async function saveGeneratedImagesToAssetLibrary(items = [], options = {}) {
  initAssetLibrary();
  const seen = new Set();
  const valid = (Array.isArray(items) ? items : []).filter((item) => {
    const sourceHistoryId = String(item?.sourceHistoryId || "").trim();
    if (!sourceHistoryId || seen.has(sourceHistoryId)) return false;
    seen.add(sourceHistoryId);
    return true;
  }).slice(0, 4);
  if (!valid.length) throw new Error("当前记录没有可入库的已完成图片");
  const characterIngest = options.kind === "character";
  const project = await selectAssetIngestProject({
    title: characterIngest ? "存为角色资产" : "选择入库项目",
    message: characterIngest
      ? "将这张设定图存入所选项目的角色分类。"
      : "生成图片必须归入一个项目；没有合适项目可以直接新建。",
    preferredProjectId: options.preferredProjectId
  });
  if (!project?.id) {
    if (characterIngest) return [];
    throw new Error("已取消入库：必须选择所属项目");
  }
  const kind = characterIngest ? "character" : state.kind || "other";
  const category = characterIngest ? null : state.categories.find((item) => item.id === state.categoryId && item.kind === kind);
  const response = await apiJson("/api/asset-library/batch", {
    method: "POST",
    body: {
      operationId: createOperationId("generation"),
      ...(characterIngest ? { preserveExistingAssetPlacement: true } : {}),
      items: valid.map((item) => ({
        sourceType: "generation",
        sourceHistoryId: item.sourceHistoryId,
        idempotencyKey: `generation:${item.sourceHistoryId}`,
        name: item.name || "AI生成资产",
        kind,
        projectId: project.id,
        categoryId: category?.id || "",
        tags: characterIngest ? normalizeAssetLibraryTags(item.tags) : ["AI生图"],
        ...(characterIngest && item.notes ? { notes: String(item.notes).slice(0, 2000) } : {})
      }))
    }
  });
  const results = Array.isArray(response.assets) ? response.assets : [];
  setAssetLibraryStatus(`已将 ${results.length} 张AI成图存入资产库。`);
  await loadAssetLibrary({ resetOffset: true, silent: true });
  return results;
}

async function loadAssetLibrary({ resetOffset = false, silent = false, append = false, recoveredProject = false } = {}) {
  if (append && (state.loading || state.module !== "production" || state.assets.length >= state.total)) return;
  state.loadController?.abort();
  const controller = new AbortController();
  const sequence = ++state.loadSequence;
  const scopedProjectId = state.projectId || state.workspaceProjectId;
  state.loadController = controller;
  state.loading = true;
  state.loadError = "";
  if (elements.retry) elements.retry.hidden = true;
  if (elements.empty) elements.empty.hidden = true;
  state.appendLoading = append;
  state.productionLoadError = "";
  if (resetOffset) {
    state.offset = 0;
    clearAssetSelection();
  } else if (append) {
    state.offset = state.assets.length;
  }
  if (!silent) setAssetLibraryStatus(append ? "正在加载更多生成记录…" : "正在整理资产…");
  try {
    const params = new URLSearchParams({
      limit: String(PAGE_SIZE),
      offset: String(state.offset),
      scope: state.scope
    });
    if (state.kind) params.set("kind", state.kind);
    if (state.mediaType) params.set("mediaType", state.mediaType);
    if (state.module === "production") {
      params.set("includeVersionHistory", "1");
      const activeProductionType = PRODUCTION_TYPE_FILTERS.find((item) => item.id === state.productionType);
      params.set("sourceTypes", (activeProductionType?.sourceTypes || PRODUCTION_SOURCE_TYPES).join(","));
      if (state.scope !== "trash") {
        params.set("sort", "created");
        params.set("order", "desc");
        if (state.createdFrom) params.set("createdFrom", state.createdFrom);
        if (state.createdTo) params.set("createdTo", state.createdTo);
      }
    }
    if (state.projectId) params.set("projectId", state.projectId);
    if (state.groupId) {
      params.set("groupId", state.groupId);
      params.set("categoryId", state.groupId);
    }
    if (state.query) params.set("query", state.query);
    const endpoint = state.module === "production" && state.productionType === "image"
      ? `/api/production-history?${params.toString()}`
      : `/api/asset-library?${params.toString()}`;
    const response = await apiJson(endpoint, {
      signal: controller.signal
    });
    if (sequence !== state.loadSequence) return;
    state.workspace=response.workspace||{kind:'personal',canWrite:true};
    if (state.projectId) state.workspaceProjectId = state.projectId;
    if (state.workspaceProjectId) updateAssetLibraryProjectUrl(state.workspaceProjectId);
    if (state.module === "assets" && typeof response.capabilities?.canUpload === "boolean") {
      state.canUpload = response.capabilities.canUpload;
    }
    const nextProjects = normalizeProjects(response);
    if (state.module === "assets" && state.scope !== "trash" && !nextProjects.some((project) => project.id === state.projectId)) {
      if (recoveredProject) {
        showUnavailableAssetProject(nextProjects);
        return;
      }
      state.projects = nextProjects;
      state.projectId = nextProjects[0]?.id || "";
      state.groupId = "";
      state.categoryId = "";
      if (state.projectId) {
        await loadAssetLibrary({ resetOffset: true, silent });
        return;
      }
    }
    const responseAssets = Array.isArray(response.assets) ? response.assets : [];
    state.assets = state.module === "assets" && state.scope !== "trash" && !state.projectId
      ? []
      : append && state.module === "production"
        ? mergeProductionHistoryAssets(state.assets, responseAssets)
        : responseAssets;
    if (state.module === "production") state.offset = state.assets.length;
    state.projects = nextProjects;
    state.groups = normalizeGroups(response);
    state.categories = state.groups;
    state.total = state.module === "assets" && state.scope !== "trash" && !state.projectId
      ? 0
      : Math.max(0, Number(response.total) || 0);
    pruneSelectionToCurrentPage();
    renderAssetLibrary();
    if (recoveredProject) {
      setAssetLibraryStatus("旧项目链接已更新，已打开原项目。");
      return;
    }
    if (!silent || append) {
      const unit = state.module === "production" ? "条生成记录" : "项资产";
      const fullyLoaded = state.module === "production" && state.total > 0 && state.assets.length >= state.total;
      setAssetLibraryStatus(fullyLoaded
        ? `已加载全部 ${state.total} 条生成记录。`
        : state.total
          ? `已载入 ${state.assets.length} / ${state.total} ${unit}。`
          : `${state.module === "production" ? "生产资源库" : "资产库"}已准备好。`);
    }
  } catch (error) {
    if (error.name === "AbortError" || sequence !== state.loadSequence) return;
    if (!recoveredProject && state.module === "assets" && state.scope === "active"
      && scopedProjectId && error.status === 404 && error.message === "项目不存在或无权访问"
      && await recoverAssetLibraryProject(scopedProjectId, controller.signal, sequence)) return;
    state.loadError = error.message;
    if (elements.retry) elements.retry.hidden = false;
    if (elements.empty) elements.empty.hidden = true;
    if (state.module === "production") state.productionLoadError = error.message;
    setAssetLibraryStatus(`资产库加载失败：${error.message}`, true);
  } finally {
    if (sequence === state.loadSequence) {
      state.loading = false;
      state.appendLoading = false;
      state.loadController = null;
      renderProductionScrollState();
    }
  }
}

async function recoverAssetLibraryProject(scopedProjectId, signal, sequence) {
  const response = await apiJson("/api/asset-library/projects?scope=active", {
    signal,
    scopeProjectId: ""
  }).catch(() => null);
  if (signal.aborted || sequence !== state.loadSequence || state.module !== "assets" || state.scope !== "active") return true;
  if (!response) return false;
  const projects = normalizeProjects(response);
  const projectId = recoverLegacyAssetProjectId(scopedProjectId, projects);
  if (!projectId) {
    showUnavailableAssetProject(projects);
    return true;
  }
  setRecoveredAssetProject(projects, projectId);
  await loadAssetLibrary({ resetOffset: true, recoveredProject: true });
  return true;
}

function showUnavailableAssetProject(projects) {
  setRecoveredAssetProject(projects, "");
  renderAssetLibrary();
  setAssetLibraryStatus("原项目链接已失效。你可以从左侧选择可访问的项目。");
}

function setRecoveredAssetProject(projects, projectId) {
  state.projects = projects;
  state.projectId = projectId;
  state.workspaceProjectId = state.projectId;
  state.groupId = "";
  state.categoryId = "";
  state.groups = [];
  state.categories = [];
  state.assets = [];
  state.total = 0;
  updateAssetLibraryProjectUrl(state.projectId);
}

function updateAssetLibraryProjectUrl(projectId) {
  const address = new URL(location.href);
  if (!["assetLibraryView", "assetLibraryTrashView"].includes(address.searchParams.get("view"))) return;
  if (projectId) address.searchParams.set("assetProjectId", projectId);
  else address.searchParams.delete("assetProjectId");
  history.replaceState(history.state, "", address);
}

function mergeProductionHistoryAssets(current = [], incoming = []) {
  const merged = [];
  const seen = new Set();
  [...current, ...incoming].forEach((asset) => {
    const key = String(asset?.sourceHistoryId || asset?.id || "").trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    merged.push(asset);
  });
  return merged;
}

function ensureProductionScrollSentinel() {
  if (elements.productionScrollSentinel || !elements.grid) return;
  const sentinel = document.createElement("div");
  sentinel.className = "asset-library-production-scroll-sentinel";
  sentinel.setAttribute("aria-live", "polite");
  const message = document.createElement("span");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "重试";
  retry.hidden = true;
  retry.addEventListener("click", () => {
    state.productionLoadError = "";
    loadNextProductionPage();
  });
  sentinel.append(message, retry);
  elements.grid.after(sentinel);
  elements.productionScrollSentinel = sentinel;
  elements.productionScrollMessage = message;
  elements.productionScrollRetry = retry;
  if ("IntersectionObserver" in globalThis) {
    state.productionScrollObserver = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadNextProductionPage();
    }, { rootMargin: "600px 0px" });
    state.productionScrollObserver.observe(sentinel);
  }
}

function loadNextProductionPage() {
  if (state.module !== "production"
    || state.productionType !== "image"
    || state.loading
    || state.productionLoadError
    || state.assets.length >= state.total) return;
  loadAssetLibrary({ append: true, silent: true });
}

function renderProductionScrollState() {
  const sentinel = elements.productionScrollSentinel;
  if (!sentinel) return;
  const productionMode = state.module === "production" && state.productionType === "image";
  sentinel.hidden = !productionMode || (!state.total && !state.productionLoadError);
  if (sentinel.hidden) return;
  if (elements.productionScrollRetry) elements.productionScrollRetry.hidden = !state.productionLoadError;
  if (!elements.productionScrollMessage) return;
  elements.productionScrollMessage.textContent = state.productionLoadError
    ? `加载失败：${state.productionLoadError}。`
    : state.appendLoading
      ? "正在加载更多生成记录…"
      : state.assets.length >= state.total
        ? `已加载全部 ${state.total} 条生成记录。`
        : `已载入 ${state.assets.length} / ${state.total} 条，继续向下滚动加载。`;
}

function renderAssetLibrary() {
  elements.view?.classList.toggle("asset-library-trash-mode", state.scope === "trash");
  elements.view?.setAttribute("data-resource-module", state.module);
  const moduleConfig = RESOURCE_MODULES[state.module] || RESOURCE_MODULES.assets;
  document.querySelector("#viewTitle")?.replaceChildren("全站资源");
  document.querySelector("#viewSubtitle")?.replaceChildren(state.workspace?.kind==='team'?`${moduleConfig.label} / 团队 · ${state.workspace.name}${state.workspace.canWrite?'':' · 只读'}`:`${moduleConfig.label} / 个人工作区`);
  if (elements.moduleTitle) elements.moduleTitle.textContent = moduleConfig.label;
  if (elements.treeTitle) elements.treeTitle.textContent = moduleConfig.treeLabel;
  elements.moduleNav?.querySelectorAll("[data-resource-module]").forEach((button) => {
    const active = button.dataset.resourceModule === state.module;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  const toolsMode = state.module === "tools";
  const productionMode = state.module === "production";
  const trashMode = state.scope === "trash";
  if (elements.tools) elements.tools.hidden = !toolsMode;
  if (elements.grid) elements.grid.hidden = toolsMode;
  if (elements.trashExit) elements.trashExit.hidden = !trashMode;
  if (elements.backButton) {
    elements.backButton.hidden = !trashMode;
    elements.backButton.textContent = productionMode ? "返回生产资源库" : "返回资产库";
  }
  if (elements.trashButton) elements.trashButton.hidden = trashMode || state.module === "tools";
  if (elements.newProjectButton) elements.newProjectButton.hidden = trashMode || state.module !== "assets";
  const canUpload = state.module === "assets" && state.scope === "active" && state.canUpload;
  if (elements.uploadButton) {
    elements.uploadButton.hidden = true;
    elements.uploadButton.disabled = !canUpload || state.uploading;
  }
  renderScopeControls();
  renderProjectTree();
  renderProductionTypeFilters();
  renderProductionDateFilter();
  renderViewControls();
  renderKindList();
  renderCategoryList();
  if (toolsMode) renderProductionTools();
  else renderAssetGrid();
  const activeFolder = state.groups.find((item) => item.id === state.groupId);
  const activeProject = state.projects.find((item) => item.id === state.projectId);
  const filterLabel = productionMode
    ? (PRODUCTION_TYPE_FILTERS.find((item) => item.id === state.productionType)?.label || "图片")
    : activeFolder?.name
    || activeProject?.name
    || assetLibraryFilterLabel({
      kind: state.kind,
      categoryId: state.categoryId,
      categories: state.categories
    });
  if (elements.title) {
    elements.title.textContent = state.scope === "trash"
      ? (productionMode ? "生产资源回收站" : "资产回收站")
      : (toolsMode ? "生产工具" : filterLabel);
  }
  if (elements.count) {
    elements.count.textContent = toolsMode
      ? `${PRODUCTION_TOOL_GROUPS.length} 类`
      : state.scope === "trash"
      ? `${state.total} ${productionMode ? "条" : "项"} · 自动清理期 30 天`
      : `${state.total} ${productionMode ? "条" : "项"}`;
  }
  if (elements.uploadButton) {
    elements.uploadButton.hidden = true;
    elements.uploadButton.disabled = state.scope === "trash" || state.uploading || !state.canUpload;
  }
  const canCreateFolder = state.scope !== "trash"
    && state.module === "assets"
    && state.workspace?.canWrite !== false
    && Boolean(activeProject)
    && !activeProject.isDefault
    && !activeProject.legacy;
  if (elements.newCategoryButton) elements.newCategoryButton.disabled = !canCreateFolder;
  if (elements.newFolderButton) elements.newFolderButton.disabled = !canCreateFolder;
  if (elements.newFolderButton) elements.newFolderButton.hidden = trashMode;
  if (elements.folderHeading) elements.folderHeading.hidden = state.module !== "assets";
  if (elements.categoryList) elements.categoryList.hidden = state.module !== "assets";
  if (elements.folderRootButton) {
    elements.folderRootButton.textContent = trashMode ? "全部回收站素材" : "项目全部素材";
    elements.folderRootButton.disabled = !trashMode && !state.projectId;
  }
  if (elements.canvasProjectButton) {
    elements.canvasProjectButton.hidden = !activeProject || state.scope !== "active" || state.module !== "assets";
  }
  if (elements.syncButton) elements.syncButton.disabled = state.scope === "trash" || !state.projectId || state.workspace?.canWrite===false;
  elements.view?.classList.toggle("asset-library-tree-open", Boolean(state.treeOpen));
  if (elements.empty) {
    elements.empty.hidden = Boolean(state.loadError) || toolsMode || shouldRenderAssetUploadEntry() || state.assets.length > 0;
    const heading = elements.empty.querySelector("h3");
    const copy = elements.empty.querySelector("p");
    if (heading) heading.textContent = state.scope === "trash" ? "回收站是空的" : (productionMode ? `还没有${filterLabel}记录` : "这里还没有资产");
    if (copy) {
      copy.textContent = state.scope === "trash"
        ? (productionMode ? "移入生产资源回收站的生成记录会保留 30 天，期间可以恢复。" : "移入回收站的资产会保留 30 天，期间可以恢复。")
        : (productionMode
          ? "在主站创作工具中生成的内容会自动归入这里。"
          : (state.projects.length ? "从生产资源中添加内容，建立可持续复用的项目资产。" : "请先新建项目，再把素材归入该项目。"));
    }
  }
  if (elements.pagination) elements.pagination.hidden = productionMode;
  const pageIndex = Math.floor(state.offset / PAGE_SIZE) + 1;
  const pageTotal = Math.max(1, Math.ceil(state.total / PAGE_SIZE));
  if (elements.page) elements.page.textContent = `${pageIndex} / ${pageTotal}`;
  if (elements.prevButton) elements.prevButton.disabled = state.offset <= 0;
  if (elements.nextButton) elements.nextButton.disabled = state.offset + PAGE_SIZE >= state.total;
  renderProductionScrollState();
  renderSelectionControls();
}

function ensureWorkbenchChrome() {
  elements.uploadInput?.setAttribute("accept", "image/*,video/*,audio/*");

  const tree = elements.view.querySelector(".asset-library-tree");
  if (tree && !tree.querySelector(".asset-library-projects")) {
    const projectSection = document.createElement("section");
    projectSection.className = "asset-library-projects";
    projectSection.innerHTML = `
      <div class="asset-library-category-heading">
        <span>项目</span>
        <button type="button" data-action="new-project">新建</button>
      </div>
      <div class="asset-library-project-list"></div>
    `;
    tree.append(projectSection);
    projectSection.querySelector("[data-action='new-project']")?.addEventListener("click", createProject);
    elements.projectList = projectSection.querySelector(".asset-library-project-list");
  }

  const collectionHeading = elements.view.querySelector(".asset-library-collection-heading");
  if (collectionHeading && !collectionHeading.querySelector(".asset-library-mobile-tree-toggle")) {
    const treeToggle = document.createElement("button");
    treeToggle.type = "button";
    treeToggle.className = "asset-library-mobile-tree-toggle";
    treeToggle.textContent = "项目";
    treeToggle.setAttribute("aria-label", "打开项目树");
    treeToggle.addEventListener("click", () => {
      state.treeOpen = !state.treeOpen;
      elements.view.classList.toggle("asset-library-tree-open", state.treeOpen);
      treeToggle.setAttribute("aria-expanded", String(state.treeOpen));
    });
    collectionHeading.prepend(treeToggle);
    elements.treeToggle = treeToggle;
  }

  elements.projectList ||= tree?.querySelector(".asset-library-project-list");
  elements.mediaFilters ||= collectionHeading?.querySelector(".asset-library-media-filters");
  elements.viewControls ||= collectionHeading?.querySelector(".asset-library-view-controls");
  if (collectionHeading && !collectionHeading.querySelector(".asset-library-date-filter")) {
    const dateFilter = document.createElement("div");
    dateFilter.className = "asset-library-date-filter";
    dateFilter.hidden = true;
    collectionHeading.insertBefore(dateFilter, collectionHeading.querySelector(".asset-library-search"));
    elements.dateFilter = dateFilter;
  } else {
    elements.dateFilter ||= collectionHeading?.querySelector(".asset-library-date-filter");
  }
  elements.syncButton ||= collectionHeading?.querySelector("[data-action='sync']");
  elements.selectAllButton ||= collectionHeading?.querySelector("[data-action='select-all']");
  elements.batchOrganizeButton ||= collectionHeading?.querySelector("[data-action='batch-organize']");
  elements.canvasProjectButton ||= collectionHeading?.querySelector("[data-action='free-canvas-project']");
  if (elements.canvasProjectButton && !elements.canvasProjectButton.dataset.bound) {
    elements.canvasProjectButton.dataset.bound = "true";
    elements.canvasProjectButton.addEventListener("click", () => {
      openFreeCanvasProjectList(state.projects.find(item => item.id === state.projectId));
    });
  }
  elements.canvasSelectionButton ||= collectionHeading?.querySelector("[data-action='free-canvas']");
  elements.canvasExistingButton ||= collectionHeading?.querySelector("[data-action='free-canvas-existing']");
  for (const [control, existing] of [[elements.canvasSelectionButton, false], [elements.canvasExistingButton, true]]) {
    if (!control || control.dataset.bound) continue;
    control.dataset.bound = "true";
    control.addEventListener("click", () => {
      const selected = selectedCanvasAssets();
      const firstProjectId = selected[0]?.projectId;
      const inferredProjectId = firstProjectId && selected.every(asset => asset.projectId === firstProjectId) ? firstProjectId : null;
      const project = state.projects.find(item => item.id === (state.projectId || inferredProjectId) && !item.isDefault && !item.legacy);
      openAssetsOnFreeCanvas(project, selected, control, { existing });
    });
  }
  elements.selectionButton ||= collectionHeading?.querySelector("[data-action='select']");
  if (elements.syncButton && !elements.syncButton.dataset.bound) {
    elements.syncButton.dataset.bound = "true";
    elements.syncButton.addEventListener("click", syncProjectAssets);
  }
  if (elements.selectionButton && !elements.selectionButton.dataset.bound) {
    elements.selectionButton.dataset.bound = "true";
    elements.selectionButton.addEventListener("click", toggleSelectionMode);
  }
  if (elements.selectAllButton && !elements.selectAllButton.dataset.bound) {
    elements.selectAllButton.dataset.bound = "true";
    elements.selectAllButton.addEventListener("click", toggleSelectAllCurrentPage);
  }
  const newProjectButton = tree?.querySelector("[data-action='new-project']");
  if (newProjectButton && !newProjectButton.dataset.bound) {
    newProjectButton.dataset.bound = "true";
    newProjectButton.addEventListener("click", createProject);
  }

  initAssetPreview();
}

function ensureScopeControls() {
  elements.scopeControls = null;
}

function renderScopeControls() {
  if (!elements.scopeControls) return;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = state.scope === "trash" ? "返回素材库" : "回收站";
  button.addEventListener("click", () => {
    const targetViewId = state.scope === "trash"
      ? "assetLibraryView"
      : "assetLibraryTrashView";
    document.querySelector(`.nav-item[data-view="${targetViewId}"]`)?.click();
  });
  elements.scopeControls.replaceChildren(button);
}

function openAssetLibraryScope(scope) {
  const targetViewId = scope === "trash" ? "assetLibraryTrashView" : "assetLibraryView";
  document.querySelector(`.nav-item[data-view="${targetViewId}"]`)?.click();
}

function handleAssetLibraryEscape(event) {
  if (event.key !== "Escape") return;
  if (state.projectDrag) {
    event.preventDefault();
    cancelProjectDrag();
    return;
  }
  if (event.defaultPrevented || document.querySelector("dialog[open]")) return;
  if (state.treeOpen) {
    closeAssetLibraryTree();
    event.preventDefault();
    return;
  }
  if (state.scope !== "trash") return;
  event.preventDefault();
  openAssetLibraryScope("active");
}

function closeAssetLibraryTree() {
  state.treeOpen = false;
  elements.view?.classList.remove("asset-library-tree-open");
  elements.treeToggle?.setAttribute("aria-expanded", "false");
}

function normalizeProjects(response = {}) {
  const projects = Array.isArray(response.projects) ? response.projects : [];
  return projects
    .filter((project) => !project.isDefault && !project.legacy)
    .map((project) => ({
      ...project,
      id: String(project.id || ""),
      name: String(project.name || "未命名项目")
    }));
}

function normalizeGroups(response = {}) {
  const groups = Array.isArray(response.groups)
    ? response.groups
    : (Array.isArray(response.categories) ? response.categories : []);
  return groups.map((group) => ({
    ...group,
    id: String(group.id || group.categoryId || ""),
    categoryId: String(group.categoryId || group.id || ""),
    projectId: String(group.projectId || ""),
    parentGroupId: String(group.parentGroupId || ""),
    name: String(group.name || "未命名文件夹")
  }));
}

function renderProjectTree() {
  if (elements.projectList) {
    const rows = state.projects.map((project) => createProjectRow(project));
    elements.projectList.replaceChildren(...rows);
  }
  if (elements.batchOrganizeButton && !elements.batchOrganizeButton.dataset.bound) {
    elements.batchOrganizeButton.dataset.bound = "true";
    elements.batchOrganizeButton.addEventListener("click", handleBatchOrganizeAction);
  }
}

function createProjectRow(project) {
    const row = document.createElement("div");
    row.className = "asset-library-project-row";
    row.dataset.projectId = project.id;
    row.classList.toggle("active", state.projectId === project.id);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "asset-library-project-main";
    button.innerHTML = `<strong></strong><small></small>`;
    button.querySelector("strong").textContent = project.name;
    button.querySelector("small").textContent = String(project.assetCount ?? project.itemCount ?? 0);
    button.title = "按住鼠标右键拖动排序";
    button.addEventListener("click", () => {
      state.projectId = project.id;
      state.workspaceProjectId = project.id;
      state.groupId = "";
      state.categoryId = "";
      state.selectedIds.clear();
      closeAssetLibraryTree();
      loadAssetLibrary({ resetOffset: true });
      if (matchMedia("(max-width: 820px)").matches) {
        state.treeOpen = false;
        elements.view.classList.remove("asset-library-tree-open");
      }
    });
    button.addEventListener("pointerdown", (event) => beginProjectDrag(event, project, row, button));
    button.addEventListener("pointermove", updateProjectDrag);
    button.addEventListener("pointerup", finishProjectDrag);
    button.addEventListener("pointercancel", cancelProjectDrag);
    button.addEventListener("contextmenu", (event) => {
      const suppress = state.projectDrag?.dragging
        || (state.suppressProjectContextMenuId === project.id && Date.now() < state.suppressProjectContextMenuUntil);
      if (suppress) event.preventDefault();
    });
    const actions = document.createElement("details");
    actions.className = "asset-library-project-actions";
    const summary = document.createElement("summary");
    summary.textContent = "•••";
    summary.setAttribute("aria-label", `管理项目 ${project.name}`);
    const menu = document.createElement("div");
    menu.append(
      actionButton("重命名", () => renameProject(project)),
      actionButton("删除", () => deleteProject(project), "danger")
    );
    if(state.workspace?.kind==='team')menu.replaceChildren(actionButton('在统一项目中管理',()=>window.dispatchEvent(new CustomEvent('teams-workspace-open',{detail:{teamId:state.workspace.teamId}}))));
    if (state.scope === "active" && !project.isDefault && !project.legacy) {
      menu.prepend(actionButton("查看项目画布", () => openFreeCanvasProjectList(project)));
    }
    if (state.scope === "active" && state.workspace?.canWrite !== false && !project.isDefault && !project.legacy) {
      const startCanvas = document.createElement("button");
      startCanvas.type = "button";
      startCanvas.textContent = "新建自由画布";
      startCanvas.addEventListener("click", () => openAssetsOnFreeCanvas(project, [], startCanvas, { onCreated: () => { actions.open = false; } }));
      menu.prepend(startCanvas);
    }
    actions.append(summary, menu);
    row.append(button, actions);
    return row;
}

function beginProjectDrag(event, project, row, button) {
  if (event.button !== 2 || state.module !== "assets" || state.scope !== "active") return;
  cancelProjectDrag({ restore: false });
  state.projectDrag = {
    pointerId: event.pointerId,
    projectId: project.id,
    startX: event.clientX,
    startY: event.clientY,
    dragging: false,
    row,
    button,
    originalProjects: [...state.projects]
  };
  button.setPointerCapture(event.pointerId);
}

function updateProjectDrag(event) {
  const drag = state.projectDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (!drag.dragging) {
    const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
    if (distance < PROJECT_DRAG_THRESHOLD) return;
    drag.dragging = true;
    drag.row.classList.add("is-dragging");
  }
  event.preventDefault();
  elements.projectList?.querySelectorAll(".is-drop-target").forEach((item) => item.classList.remove("is-drop-target"));
  const targetRow = document.elementFromPoint(event.clientX, event.clientY)?.closest(".asset-library-project-row");
  const targetId = String(targetRow?.dataset.projectId || "");
  if (!targetId || targetId === drag.projectId || !elements.projectList?.contains(targetRow)) return;
  targetRow.classList.add("is-drop-target");
  const fromIndex = state.projects.findIndex((project) => project.id === drag.projectId);
  const targetIndex = state.projects.findIndex((project) => project.id === targetId);
  if (fromIndex < 0 || targetIndex < 0 || fromIndex === targetIndex) return;
  const [moved] = state.projects.splice(fromIndex, 1);
  state.projects.splice(targetIndex, 0, moved);
  const rowsById = new Map([...elements.projectList.children].map((item) => [item.dataset.projectId, item]));
  state.projects.forEach((project) => elements.projectList.append(rowsById.get(project.id)));
}

async function finishProjectDrag(event) {
  const drag = state.projectDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (drag.button.hasPointerCapture(event.pointerId)) drag.button.releasePointerCapture(event.pointerId);
  if (!drag.dragging) {
    state.projectDrag = null;
    return;
  }
  event.preventDefault();
  state.suppressProjectContextMenuId = drag.projectId;
  state.suppressProjectContextMenuUntil = Date.now() + 600;
  state.projectDrag = null;
  clearProjectDragClasses();
  const originalProjects = drag.originalProjects;
  try {
    const response = await apiJson("/api/asset-library/projects?action=reorder", {
      method: "POST",
      body: { projectIds: state.projects.map((project) => project.id) }
    });
    state.projects = normalizeProjects(response);
    renderProjectTree();
    setAssetLibraryStatus("项目顺序已保存。");
  } catch (error) {
    state.projects = originalProjects;
    renderProjectTree();
    setAssetLibraryStatus(`项目排序保存失败：${error.message}`, true);
  }
}

function cancelProjectDrag(options = {}) {
  const drag = state.projectDrag;
  if (!drag) return;
  if (drag.button?.hasPointerCapture?.(drag.pointerId)) drag.button.releasePointerCapture(drag.pointerId);
  state.projectDrag = null;
  if (options.restore !== false && drag.dragging) {
    state.projects = drag.originalProjects;
    renderProjectTree();
  } else {
    clearProjectDragClasses();
  }
}

function clearProjectDragClasses() {
  elements.projectList?.querySelectorAll(".is-dragging, .is-drop-target").forEach((item) => {
    item.classList.remove("is-dragging", "is-drop-target");
  });
}

function closeProjectActionMenus(event) {
  document.querySelectorAll([
    ".asset-library-project-actions[open]",
    ".asset-library-action-menu[open]"
  ].join(", ")).forEach((details) => {
    if (!details.contains(event.target)) details.removeAttribute("open");
  });
}

function renderProductionTypeFilters() {
  if (!elements.productionTypes) return;
  const visible = state.module === "production" && state.scope !== "trash";
  elements.productionTypes.hidden = !visible;
  if (!visible) {
    elements.productionTypes.replaceChildren();
    return;
  }
  elements.productionTypes.replaceChildren(...PRODUCTION_TYPE_FILTERS.map((type) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = type.label;
    button.className = "asset-library-production-type";
    button.classList.toggle("active", state.productionType === type.id);
    button.setAttribute("aria-pressed", String(state.productionType === type.id));
    button.addEventListener("click", () => {
      if (state.productionType === type.id) return;
      state.productionType = type.id;
      state.mediaType = type.mediaType || "";
      state.selectedIds.clear();
      loadAssetLibrary({ resetOffset: true });
    });
    return button;
  }));
}

function renderViewControls() {
  if (!elements.viewControls) return;
  elements.viewControls.replaceChildren(...VIEW_MODES.map((mode) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = mode.glyph;
    button.title = mode.label;
    button.setAttribute("aria-label", mode.label);
    button.setAttribute("aria-pressed", String(state.viewMode === mode.id));
    button.classList.toggle("active", state.viewMode === mode.id);
    button.addEventListener("click", () => {
      state.viewMode = mode.id;
      try {
        localStorage.setItem(viewStorageKey(state.module), mode.id);
      } catch {}
      renderViewControls();
      renderAssetGrid();
    });
    return button;
  }));
}

function viewStorageKey(module) {
  return module === "production" ? PRODUCTION_VIEW_STORAGE_KEY : ASSET_VIEW_STORAGE_KEY;
}

function readStoredViewMode(module = "assets") {
  const fallback = module === "production" ? "details" : "medium";
  try {
    const stored = localStorage.getItem(viewStorageKey(module));
    return VIEW_MODES.some((mode) => mode.id === stored) ? stored : fallback;
  } catch {
    return fallback;
  }
}

function renderProductionDateFilter() {
  if (!elements.dateFilter) return;
  const visible = state.module === "production" && state.scope !== "trash";
  elements.dateFilter.hidden = !visible;
  if (!visible) {
    elements.dateFilter.replaceChildren();
    return;
  }
  const label = document.createElement("span");
  label.textContent = "生成日期";
  const shortcuts = document.createElement("div");
  shortcuts.className = "asset-library-date-shortcuts";
  for (const preset of [
    { id: "today", label: "今天", days: 1 },
    { id: "7d", label: "近 7 天", days: 7 },
    { id: "30d", label: "近 30 天", days: 30 }
  ]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = preset.label;
    button.classList.toggle("active", state.datePreset === preset.id);
    button.setAttribute("aria-pressed", String(state.datePreset === preset.id));
    button.addEventListener("click", () => applyProductionDatePreset(preset));
    shortcuts.append(button);
  }
  const from = document.createElement("input");
  from.type = "date";
  from.value = isoBoundaryToShanghaiDate(state.createdFrom);
  from.setAttribute("aria-label", "生成开始日期");
  const separator = document.createElement("span");
  separator.textContent = "至";
  const to = document.createElement("input");
  to.type = "date";
  to.value = isoBoundaryToShanghaiDate(state.createdTo, true);
  to.setAttribute("aria-label", "生成结束日期");
  const apply = document.createElement("button");
  apply.type = "button";
  apply.textContent = "筛选";
  apply.addEventListener("click", () => applyCustomProductionDates(from.value, to.value));
  const clear = document.createElement("button");
  clear.type = "button";
  clear.textContent = "清除";
  clear.disabled = !state.createdFrom && !state.createdTo;
  clear.addEventListener("click", clearProductionDateFilter);
  elements.dateFilter.replaceChildren(label, shortcuts, from, separator, to, apply, clear);
}

function applyProductionDatePreset(preset) {
  const today = shanghaiDateString(new Date());
  state.datePreset = preset.id;
  state.createdFrom = shanghaiDateOffset(today, -(preset.days - 1));
  state.createdTo = shanghaiDateOffset(today, 1);
  loadAssetLibrary({ resetOffset: true });
}

function applyCustomProductionDates(fromDate, toDate) {
  if (fromDate && toDate && fromDate > toDate) {
    setAssetLibraryStatus("开始日期不能晚于结束日期。", true);
    return;
  }
  state.datePreset = "custom";
  state.createdFrom = fromDate ? shanghaiDateBoundary(fromDate) : "";
  state.createdTo = toDate ? shanghaiDateOffset(toDate, 1) : "";
  loadAssetLibrary({ resetOffset: true });
}

function clearProductionDateFilter() {
  state.datePreset = "";
  state.createdFrom = "";
  state.createdTo = "";
  loadAssetLibrary({ resetOffset: true });
}

function shanghaiDateString(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function shanghaiDateBoundary(dateString) {
  return `${dateString}T00:00:00.000+08:00`;
}

function shanghaiDateOffset(dateString, days) {
  const [year, month, day] = dateString.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shanghaiDateBoundary(shifted.toISOString().slice(0, 10));
}

function isoBoundaryToShanghaiDate(value, exclusiveEnd = false) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  if (exclusiveEnd) date.setUTCDate(date.getUTCDate() - 1);
  return shanghaiDateString(date);
}

function normalizeMediaType(value, fallback = "image") {
  const mediaType = String(value || "").trim().toLowerCase();
  return MEDIA_TYPES.some((type) => type.id === mediaType) ? mediaType : fallback;
}

function assetMediaType(asset = {}) {
  const explicit = normalizeMediaType(asset.mediaType, "");
  if (explicit) return explicit;
  const mime = String(asset.mime || asset.contentType || "").toLowerCase();
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "image";
}

function renderKindList() {
  if (!elements.kindList) return;
  elements.kindList.hidden = state.module !== "assets";
  if (state.module !== "assets") {
    elements.kindList.replaceChildren();
    return;
  }
  elements.kindList.replaceChildren(...ASSET_TYPE_FILTERS.map(createAssetTypeFilterButton));
}

function createAssetTypeFilterButton(filter) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "asset-library-purpose-button";
  const active = filter.mediaType
    ? state.mediaType === filter.mediaType
    : state.kind === filter.id && !state.mediaType && !state.categoryId;
  button.classList.toggle("active", active);
  button.dataset.kind = filter.id;
  const text = document.createElement("strong");
  text.textContent = filter.label;
  button.append(text);
  button.addEventListener("click", () => {
    state.kind = filter.mediaType ? "" : filter.id;
    state.mediaType = filter.mediaType || "";
    state.groupId = "";
    state.categoryId = "";
    loadAssetLibrary({ resetOffset: true });
  });
  return button;
}

function renderProductionTools() {
  if (!elements.tools) return;
  elements.tools.replaceChildren(...PRODUCTION_TOOL_GROUPS.map((tool) => {
    const article = document.createElement("article");
    article.className = "asset-library-tool-card";
    article.innerHTML = `<span aria-hidden="true"></span><div><strong></strong><p></p></div><small></small>`;
    article.querySelector("span").textContent = tool.label.slice(0, 1);
    article.querySelector("strong").textContent = tool.label;
    article.querySelector("p").textContent = tool.copy;
    article.querySelector("small").textContent = tool.state;
    return article;
  }));
}

function renderCategoryList() {
  if (!elements.categoryList) return;
  const categories = state.groups.filter((item) => (
    item.projectId
    && (!state.projectId || item.projectId === state.projectId)
  ));
  if (!categories.length) {
    const empty = document.createElement("p");
    empty.className = "asset-library-tree-empty";
    empty.textContent = state.scope === "trash" ? "没有可恢复的文件夹。" : state.projectId
      ? "当前项目还没有文件夹。"
      : "选择项目后新建文件夹。";
    elements.categoryList.replaceChildren(empty);
    return;
  }
  elements.categoryList.setAttribute("role", "list");
  elements.categoryList.replaceChildren(...flattenAssetGroups(categories).map(({ category, depth, path, hasChildren }) => {
    const row = document.createElement("div");
    row.className = "asset-library-category-row";
    row.dataset.depth = String(depth);
    row.style.setProperty("--asset-folder-depth", String(depth));
    row.setAttribute("role", "listitem");
    row.dataset.groupId = category.id;
    row.classList.toggle("active", state.groupId === category.id);
    const toggle = document.createElement(hasChildren ? "button" : "span");
    toggle.className = "asset-library-folder-toggle";
    if (hasChildren) {
      toggle.type = "button";
      const expanded = !state.collapsedGroups.has(category.id);
      toggle.textContent = expanded ? "⌄" : "›";
      toggle.setAttribute("aria-expanded", String(expanded));
      toggle.setAttribute("aria-label", `${expanded ? "收起" : "展开"}文件夹 ${category.name}`);
      toggle.addEventListener("click", () => {
        if (expanded) state.collapsedGroups.add(category.id);
        else state.collapsedGroups.delete(category.id);
        renderCategoryList();
      });
    } else toggle.setAttribute("aria-hidden", "true");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "asset-library-category-main";
    button.innerHTML = `<strong></strong><small></small>`;
    button.setAttribute("aria-label", `打开文件夹 ${path}`);
    button.title = path;
    button.querySelector("strong").textContent = category.name;
    button.querySelector("small").textContent = String(category.assetCount || 0);
    button.addEventListener("click", () => {
      state.kind = category.kind;
      state.projectId = category.projectId;
      state.workspaceProjectId = category.projectId;
      state.groupId = category.id;
      state.categoryId = category.id;
      closeAssetLibraryTree();
      loadAssetLibrary({ resetOffset: true });
    });
    const menu = document.createElement("details");
    menu.className = "asset-library-project-actions";
    const summary = document.createElement("summary");
    summary.textContent = "•••";
    summary.setAttribute("aria-label", `管理文件夹 ${category.name}`);
    const actions = document.createElement("div");
    const commands = state.scope === "trash"
      ? [["恢复", restoreAssetFolder]]
      : [["重命名", renameAssetFolder], ["移动", moveAssetFolder], ["删除", deleteAssetFolder]];
    for (const [label, handler] of commands) {
      const action = actionButton(label, () => { menu.open = false; handler(category); }, label === "删除" ? "danger" : "");
      action.setAttribute("aria-label", `${label}文件夹 ${category.name}`);
      action.disabled = state.workspace?.canWrite === false;
      actions.append(action);
    }
    menu.append(summary, actions);
    row.append(toggle, button, menu);
    return row;
  }));
}

function flattenAssetGroups(groups) {
  return assetFolderRows(groups, state.collapsedGroups);
}

function renderAssetGrid() {
  if (!elements.grid) return;
  elements.grid.dataset.view = state.viewMode;
  elements.grid.classList.toggle("selection-mode", state.selectionMode);
  const cards = state.assets.map(renderAssetCard);
  if (shouldRenderAssetUploadEntry()) cards.unshift(createAssetUploadEntry());
  elements.grid.replaceChildren(...cards);
  if (elements.empty) elements.empty.hidden = Boolean(state.loadError) || shouldRenderAssetUploadEntry() || state.assets.length > 0;
}

function shouldRenderAssetUploadEntry() {
  return state.module === "assets"
    && state.scope === "active"
    && !state.selectionMode
    && state.canUpload
    && Boolean(elements.uploadInput)
    && !elements.uploadInput.disabled;
}

function createAssetUploadEntry() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "asset-library-upload-entry";
  button.dataset.assetUploadEntry = "true";
  button.disabled = state.uploading;
  button.setAttribute("aria-controls", "assetLibraryUploadInput");
  button.setAttribute("aria-busy", String(state.uploading));
  button.setAttribute("aria-label", state.uploading ? "正在上传素材" : "上传素材");
  button.innerHTML = `
    <span class="asset-library-upload-entry-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none">
        <path d="M12 16V5m0 0L7.8 9.2M12 5l4.2 4.2" />
        <path d="M5 14.5V18a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18v-3.5" />
      </svg>
    </span>
    <span class="asset-library-upload-entry-copy">
      <strong>${state.uploading ? "正在上传" : "上传素材"}</strong>
      <small>${state.uploading ? "请保持当前页面开启" : "图片、视频或音频"}</small>
    </span>
  `;
  button.addEventListener("click", prepareAssetUpload);
  return button;
}

function setAssetUploadBusy(uploading) {
  state.uploading = Boolean(uploading);
  if (elements.uploadButton) {
    elements.uploadButton.hidden = true;
    elements.uploadButton.disabled = state.scope === "trash" || state.uploading || !state.canUpload;
  }
  const entry = elements.grid?.querySelector("[data-asset-upload-entry]");
  if (!entry) return;
  entry.disabled = state.uploading;
  entry.setAttribute("aria-busy", String(state.uploading));
  entry.setAttribute("aria-label", state.uploading ? "正在上传素材" : "上传素材");
  const title = entry.querySelector("strong");
  const hint = entry.querySelector("small");
  if (title) title.textContent = state.uploading ? "正在上传" : "上传素材";
  if (hint) hint.textContent = state.uploading ? "请保持当前页面开启" : "图片、视频或音频";
}

function renderAssetCard(asset) {
  const mediaType = assetMediaType(asset);
  const article = document.createElement("article");
  article.className = `asset-library-card kind-${asset.kind || "other"} media-${mediaType}`;
  article.classList.toggle("trashed", state.scope === "trash");
  article.classList.toggle("selected", state.selectedIds.has(String(asset.id)));
  article.dataset.mediaType = mediaType;
  if (state.selectionMode) {
    const selection = document.createElement("label");
    selection.className = "asset-library-card-select";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = state.selectedIds.has(String(asset.id));
    checkbox.setAttribute("aria-label", `选择 ${asset.name}`);
    checkbox.addEventListener("change", () => toggleAssetSelection(asset, checkbox.checked));
    selection.append(checkbox, document.createElement("span"));
    article.append(selection);
  }
  const preview = document.createElement("button");
  preview.type = "button";
  preview.className = "asset-library-preview";
  preview.setAttribute("aria-label", state.selectionMode
    ? `${state.selectedIds.has(String(asset.id)) ? "取消选择" : "选择"} ${asset.name}`
    : `查看 ${asset.name}`);
  preview.setAttribute("aria-pressed", state.selectionMode ? String(state.selectedIds.has(String(asset.id))) : "false");
  preview.addEventListener("click", () => {
    if (state.selectionMode) {
      toggleAssetSelection(asset);
      return;
    }
    openAssetPreview(asset);
  });
  const visual = createAssetVisual(asset, mediaType);
  const kind = document.createElement("span");
  kind.className = "asset-library-kind-tag";
  kind.textContent = assetLibraryCardKindLabel(asset.kind);
  preview.append(visual);
  article.append(kind);
  if (state.scope !== "trash" && state.workspace?.canWrite !== false) article.append(createAssetActionMenu(asset));
  if (state.selectionMode) {
    const zoom = document.createElement("button");
    zoom.type = "button";
    zoom.className = "asset-library-zoom-button";
    zoom.textContent = "⛶";
    zoom.title = "查看大图";
    zoom.setAttribute("aria-label", `查看大图 ${asset.name}`);
    zoom.addEventListener("click", (event) => {
      event.stopPropagation();
      openAssetPreview(asset);
    });
    article.append(zoom);
  }

  const body = document.createElement("div");
  body.className = "asset-library-card-body";
  const title = document.createElement("strong");
  title.textContent = asset.name;
  const meta = document.createElement("span");
  meta.textContent = [
    asset.groupName
      || asset.categoryName
      || (!asset.projectIsDefault && asset.projectName)
      || (state.module === "production" ? "平台生成" : "项目素材"),
    mediaType === "image" && asset.width && asset.height ? `${asset.width}×${asset.height}` : "",
    mediaType !== "image" ? formatDuration(assetDurationSeconds(asset)) : "",
    formatBytes(asset.bytes),
    state.scope === "trash" ? assetLibraryTrashLabel(asset) : ""
  ].filter(Boolean).join(" · ");
  const actions = document.createElement("div");
  actions.className = "asset-library-card-actions";
  const versions = actionButton(asset.assetVersionFamilyId ? `版本 v${asset.assetVersionNumber}` : "版本", () => openAssetVersions(asset));
  versions.classList.add("asset-library-version-button");
  versions.setAttribute("aria-label", `素材版本 ${asset.name}`);
  actions.append(versions);
  if (state.scope === "trash") {
    const restore = document.createElement("button");
    restore.type = "button";
    restore.textContent = "恢复";
    restore.disabled = state.workspace?.canWrite === false;
    restore.addEventListener("click", () => restoreAsset(asset));
    const purge = document.createElement("button");
    purge.type = "button";
    purge.className = "danger";
    purge.textContent = "永久删除";
    purge.disabled = state.workspace?.canWrite === false;
    purge.addEventListener("click", () => permanentlyDeleteAsset(asset));
    actions.append(restore, purge);
  } else {
    const download = document.createElement("a");
    download.className = "asset-library-download-button";
    download.href = `${assetMediaEndpoint(asset)}&variant=original&download=1`;
    download.download = "";
    download.textContent = "下载";
    download.setAttribute("aria-label", `下载 ${asset.name}`);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "asset-library-delete-button";
    remove.textContent = "删除";
    remove.disabled = state.workspace?.canWrite === false;
    remove.title = "移入回收站";
    remove.addEventListener("click", () => deleteAsset(asset));
    actions.append(download, remove);
  }
  const details = document.createElement("dl");
  details.className = "asset-library-details";
  details.innerHTML = `
    <div><dt>名称</dt><dd></dd></div>
    <div><dt>类型</dt><dd>${mediaTypeLabel(mediaType)}</dd></div>
    <div><dt>尺寸 / 时长</dt><dd>${asset.width && asset.height ? `${asset.width}×${asset.height}` : (formatDuration(assetDurationSeconds(asset)) || "—")}</dd></div>
    <div><dt>体积</dt><dd>${formatBytes(asset.bytes) || "—"}</dd></div>
    <div><dt>${state.module === "production" ? "生成时间" : "更新时间"}</dt><dd>${formatDate(state.module === "production" ? asset.createdAt : (asset.updatedAt || asset.createdAt))}</dd></div>
  `;
  details.querySelector("dd").textContent = asset.name || "未命名素材";
  body.append(title, meta, details, actions);
  article.append(preview, body);
  return article;
}

function toggleAssetSelection(asset, selected = !state.selectedIds.has(String(asset.id))) {
  const id = String(asset.id);
  if (selected) state.selectedIds.add(id);
  else state.selectedIds.delete(id);
  renderSelectionControls();
  renderAssetGrid();
}

function createAssetVisual(asset, mediaType) {
  const source = mediaType === "image"
    ? listImageUrls(asset)[0]
    : (asset.thumbnailUrl || asset.previewUrl || "");
  if (source) {
    const img = document.createElement("img");
    img.src = source;
    img.alt = asset.name || "";
    img.loading = "lazy";
    img.decoding = "async";
    if (mediaType === "image") {
      img.addEventListener("error", () => {
        img.replaceWith(createAssetPlaceholder("image", "缩略预览不可用"));
      }, { once: true });
    }
    return img;
  }
  return createAssetPlaceholder(mediaType);
}

function createAssetPlaceholder(mediaType, message = "") {
  const placeholder = document.createElement("span");
  placeholder.className = "asset-library-media-placeholder";
  placeholder.innerHTML = mediaType === "video"
    ? `<b aria-hidden="true">▶</b><small>${message || "视频封面处理中"}</small>`
    : mediaType === "audio"
      ? `<b aria-hidden="true">≋</b><small>${message || "音频波形处理中"}</small>`
      : `<b aria-hidden="true">□</b><small>${message || "暂无缩略预览"}</small>`;
  return placeholder;
}

function mediaTypeLabel(mediaType) {
  return MEDIA_TYPES.find((item) => item.id === mediaType)?.label || "图片";
}

function formatDuration(value) {
  const seconds = Math.max(0, Number(value) || 0);
  if (!seconds) return "";
  const minutes = Math.floor(seconds / 60);
  const remain = Math.floor(seconds % 60);
  return `${minutes}:${String(remain).padStart(2, "0")}`;
}

function assetDurationSeconds(asset = {}) {
  const durationMs = Number(asset.durationMs);
  if (Number.isFinite(durationMs) && durationMs > 0) return durationMs / 1000;
  return Math.max(0, Number(asset.durationSeconds ?? asset.duration) || 0);
}

function formatBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (!bytes) return "";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function formatDate(value) {
  const date = new Date(value || "");
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function createAssetActionMenu(asset) {
  const details = document.createElement("details");
  details.className = "asset-library-action-menu";
  const summary = document.createElement("summary");
  summary.textContent = "•••";
  summary.setAttribute("aria-label", `管理 ${asset.name}`);
  const menu = document.createElement("div");
  if (state.module === "production") {
    const label = document.createElement("span");
    label.className = "asset-library-action-menu-label";
    label.textContent = "添加到项目";
    menu.append(label);
    const projects = state.projects.filter((project) => !project.isDefault && !project.legacy);
    if (!projects.length) {
      menu.append(actionButton("新建项目并添加", async () => {
        const project = await createProject({ reload: false });
        if (project) await addAssetToProject(asset, project);
      }));
    } else {
      projects.forEach((project) => {
        menu.append(actionButton(project.name, () => addAssetToProject(asset, project)));
      });
    }
  } else {
    menu.append(actionButton("重命名与移动", () => openAssetEditor(asset)));
  }
  details.append(summary, menu);
  details.addEventListener("toggle", () => {
    details.closest(".asset-library-card")?.classList.toggle("action-menu-open", details.open);
  });
  return details;
}

async function openAssetVersions(asset) {
  let dialog = elements.versionDialog;
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.className = "asset-library-version-dialog";
    dialog.setAttribute("aria-labelledby", "assetLibraryVersionsTitle");
    dialog.innerHTML = `<header><div><h2 id="assetLibraryVersionsTitle">素材版本</h2><p data-version-name></p></div><button type="button" data-version-close aria-label="关闭素材版本">关闭</button></header>
      <p class="asset-library-version-explanation">切换当前版本会更新资产库与新选择。已保存的镜头和任务继续使用原素材与原SHA。</p>
      <p data-version-status role="status"></p><div data-version-content></div>`;
    dialog.querySelector("[data-version-close]").addEventListener("click", () => dialog.close());
    document.body.append(dialog); elements.versionDialog = dialog;
  }
  dialog.dataset.assetId = asset.id;
  dialog.querySelector("[data-version-name]").textContent = asset.name;
  dialog.querySelector("[data-version-content]").replaceChildren();
  dialog.querySelector("[data-version-status]").textContent = "正在读取版本…";
  if (!dialog.open) dialog.showModal();
  let history, canWrite = state.workspace?.canWrite !== false, busy = false, uncertain = false;
  const currentDialog = () => dialog.open && dialog.dataset.assetId === asset.id;
  const status = (message, error = false) => {
    if (!currentDialog()) return;
    const node = dialog.querySelector("[data-version-status]"); node.textContent = message; node.classList.toggle("is-error", error);
  };
  const read = async () => {
    const response = await apiJson(`/api/asset-library/versions?id=${encodeURIComponent(asset.id)}`, { scopeProjectId: asset.projectId });
    history = response.history;
    uncertain = false;
    canWrite = response.workspace?.canWrite !== false && state.workspace?.canWrite !== false;
  };
  const mutate = async command => {
    if (busy || uncertain || !canWrite) return;
    busy = true; render();
    const operationId = crypto.randomUUID();
    try {
      await apiJson(`/api/asset-library/versions?id=${encodeURIComponent(asset.id)}`, { method: "POST", scopeProjectId: asset.projectId,
        body: { ...command, expectedRevision: history.revision, operationId } });
      await read(); status("当前版本已更新，原版本与已保存引用保持。");
      await loadAssetLibrary({ silent: true });
    } catch (error) {
      try {
        await read();
        if (history.events?.some(event => event.operationId === operationId)) status("已核对到本次操作收据，当前版本已更新。");
        else status(error.status ? `版本操作被拒绝：${error.message}` : "尚未查到本次操作收据，请刷新版本核对结果。", true);
      } catch { uncertain = true; status("尚未确认操作结果，请刷新版本核对后再继续。", true); return; }
    } finally {
      busy = false; render();
    }
  };
  function render() {
    if (!currentDialog() || !history) return;
    const content = dialog.querySelector("[data-version-content]"); content.replaceChildren();
    const toolbar = document.createElement("div"); toolbar.className = "asset-library-version-toolbar";
    const revision = document.createElement("span"); revision.textContent = `${history.versions.length} 个版本 · 修订 ${history.revision}${canWrite ? "" : " · 只读"}`;
    const refresh = actionButton("刷新版本", async () => { try { await read(); render(); status("版本记录已刷新。"); } catch (error) { status(`刷新失败：${error.message}`, true); } });
    refresh.disabled = busy; toolbar.append(revision, refresh); content.append(toolbar);
    const compare = document.createElement("section"); compare.className = "asset-library-version-compare"; compare.setAttribute("aria-label", "版本比较");
    const versions = history.versions, selected = versions.find(v => v.isCurrent) || versions[0];
    for (const [side, initial] of [["左侧", selected], ["右侧", versions.find(v => !v.isCurrent) || selected]]) {
      const column = document.createElement("div"), label = document.createElement("label"), select = document.createElement("select"), preview = document.createElement("div");
      label.textContent = `${side}比较版本`; select.setAttribute("aria-label", `${side}比较版本`);
      select.replaceChildren(...versions.map(v => new Option(`v${v.number} · ${v.label}${v.isCurrent ? " · 当前" : ""}`, String(v.number))));
      select.value = String(initial.number);
      const show = () => {
        const version = versions.find(v => String(v.number) === select.value), media = document.createElement(version.asset.mediaType === "image" ? "img" : version.asset.mediaType === "audio" ? "audio" : "video");
        const loading = document.createElement("p"); loading.textContent = "正在加载版本预览…"; loading.setAttribute("aria-live", "polite");
        const retry = actionButton(`重试${side}版本预览`, () => {
          retry.hidden = true; loading.textContent = "正在加载版本预览…";
          media.src = version.asset.originalUrl;
          if (!(media instanceof HTMLImageElement)) media.load();
        });
        retry.hidden = true;
        media.addEventListener(media instanceof HTMLImageElement ? "load" : "loadedmetadata", () => { loading.textContent = "版本预览已加载"; retry.hidden = true; });
        media.addEventListener("error", () => { loading.textContent = "版本预览未能加载，可重试或下载原文件。"; retry.hidden = false; });
        media.src = version.asset.originalUrl;
        if (media instanceof HTMLImageElement) { media.alt = `${side}版本 v${version.number} ${version.label}`; media.decoding = "async"; }
        else { media.controls = true; media.preload = "metadata"; media.setAttribute("aria-label", `${side}版本 v${version.number}`); }
        const caption = document.createElement("p"); caption.textContent = `v${version.number} · ${version.asset.name} · ${formatBytes(version.asset.bytes)}`;
        const hash = document.createElement("code"); hash.textContent = `SHA ${version.asset.sha256 || "原文件待校验"}`;
        const download = document.createElement("a"); download.href = version.asset.originalUrl + "&download=1"; download.textContent = `下载${side}版本`; download.download = "";
        preview.replaceChildren(media, loading, retry, caption, hash, download);
      };
      select.addEventListener("change", show); label.append(select); column.append(label, preview); compare.append(column); show();
    }
    content.append(compare);
    const list = document.createElement("ol"); list.className = "asset-library-version-history"; list.setAttribute("aria-label", "素材版本历史");
    for (const version of versions) {
      const item = document.createElement("li"), info = document.createElement("div"), title = document.createElement("strong"), metadata = document.createElement("p"), note = document.createElement("p");
      item.dataset.versionNumber = String(version.number);
      title.textContent = `v${version.number} · ${version.label}${version.isCurrent ? " · 当前版本" : ""}`;
      metadata.textContent = `${version.createdBy || "素材原记录"} · ${formatDate(version.createdAt)}${version.asset.deletedAt ? " · 已在回收站" : ""}`;
      note.textContent = version.note || version.asset.name;
      info.append(title, metadata, note);
      const select = actionButton(`设为当前 v${version.number}`, () => mutate({ action: "select", versionId: version.id }));
      select.disabled = busy || uncertain || !canWrite || version.isCurrent || !version.id || Boolean(version.asset.deletedAt);
      item.append(info, select); list.append(item);
    }
    content.append(list);
    const append = document.createElement("form"); append.className = "asset-library-version-add";
    append.innerHTML = `<h3>添加项目素材为新版本</h3><p>原文件会作为版本保留；更换当前版本不会改写已有镜头。</p>
      <div class="asset-library-version-search"><input type="search" aria-label="搜索可添加的素材" placeholder="搜索当前项目素材" /><button type="button" data-version-search>查找素材</button></div>
      <label>新版本素材<select aria-label="新版本素材"><option value="">正在读取项目素材…</option></select></label>
      <label>版本名称<input aria-label="版本名称" maxlength="120" placeholder="例如：调色定稿" /></label>
      <label>修改说明<textarea aria-label="版本修改说明" maxlength="1000" rows="2"></textarea></label>
      <button type="submit">添加为新版本</button>`;
    const candidates = append.querySelector("select"), search = append.querySelector('input[type="search"]'), searchButton = append.querySelector("[data-version-search]"), submit = append.querySelector('button[type="submit"]');
    for (const input of append.querySelectorAll("input,textarea,select,button")) input.disabled = busy || uncertain || !canWrite || Boolean(asset.deletedAt);
    const loadCandidates = async () => {
      candidates.disabled = true; submit.disabled = true;
      try {
        const query = new URLSearchParams({ projectId: asset.projectId, mediaType: asset.mediaType, includeVersionHistory: "1", limit: "500", query: search.value });
        const response = await apiJson("/api/asset-library?" + query, { scopeProjectId: asset.projectId });
        if (!currentDialog() || !append.isConnected) return;
        const eligible = (response.assets || []).filter(item => item.id !== asset.id && !item.assetVersionFamilyId);
        candidates.replaceChildren(new Option(eligible.length ? "请选择已上传的项目素材" : "没有可添加的素材，请先上传或搜索", ""), ...eligible.map(item => new Option(`${item.name} · ${formatBytes(item.bytes)}`, item.id)));
      } catch (error) { if (append.isConnected) status(`读取素材失败：${error.message}`, true); }
      finally { if (append.isConnected) { candidates.disabled = busy || uncertain || !canWrite; submit.disabled = busy || uncertain || !canWrite || !candidates.value; } }
    };
    candidates.addEventListener("change", () => { submit.disabled = busy || uncertain || !canWrite || !candidates.value; });
    searchButton.addEventListener("click", loadCandidates);
    append.addEventListener("submit", event => { event.preventDefault(); if (candidates.value) mutate({ action: "append", targetAssetId: candidates.value, label: append.querySelector('[aria-label="版本名称"]').value, note: append.querySelector("textarea").value }); });
    content.append(append);
    if (canWrite && !busy && !uncertain && !asset.deletedAt) loadCandidates();
    else if (!canWrite) candidates.replaceChildren(new Option("查看成员不能添加版本", ""));
    if (history.events?.length) {
      const events = document.createElement("details"), summary = document.createElement("summary"); summary.textContent = "版本操作记录"; events.append(summary);
      for (const event of history.events) { const line = document.createElement("p"); line.textContent = `${event.actor} · ${event.action === "append" ? "添加版本" : "切换当前版本"} · 修订 ${event.revision} · ${formatDate(event.createdAt)}`; events.append(line); }
      content.append(events);
    }
  }
  try { await read(); render(); status(canWrite ? "可比较和切换版本；原文件与已保存引用会保留。" : "可比较历史版本；当前账号只读，原文件与已保存引用保持。"); }
  catch (error) { status(`读取版本失败：${error.message}`, true); }
}

async function addAssetToProject(asset, project) {
  if (!project?.id) {
    setAssetLibraryStatus("请先选择要添加到的项目。", true);
    return;
  }
  try {
    if (asset.sourceHistoryId) {
      await apiJson("/api/asset-library/batch", {
        method: "POST",
        body: {
          operationId: createOperationId("production-history"),
          items: [{
            sourceType: "generation",
            sourceHistoryId: asset.sourceHistoryId,
            idempotencyKey: `generation:${asset.sourceHistoryId}`,
            name: asset.name,
            kind: asset.kind || "other",
            projectId: project.id,
            tags: asset.tags || ["AI生图"]
          }]
        }
      });
    } else {
      await apiJson("/api/asset-library", {
        method: "PATCH",
        body: {
          action: "add-to-project",
          id: asset.id,
          name: asset.name,
          kind: asset.kind,
          mediaType: assetMediaType(asset),
          projectId: project.id,
          groupId: "",
          categoryId: "",
          tags: asset.tags || [],
          notes: asset.notes || ""
        }
      });
    }
    await loadAssetLibrary({ silent: true });
    setAssetLibraryStatus(`已将“${asset.name}”添加到项目“${project.name}”。`);
  } catch (error) {
    setAssetLibraryStatus(`添加到项目失败：${error.message}`, true);
  }
}

function actionButton(label, handler, className = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  if (className) button.className = className;
  button.addEventListener("click", () => {
    handler();
    button.closest("details")?.removeAttribute("open");
  });
  return button;
}

async function uploadSelectedAssets() {
  const selectedFiles = [...(elements.uploadInput?.files || [])];
  if (!selectedFiles.length) return;
  const project = state.projects.find((item) => item.id === state.projectId);
  if (!project) {
    setAssetLibraryStatus("上传前必须选择所属项目。", true);
    if (elements.uploadInput) elements.uploadInput.value = "";
    return;
  }
  const kind = state.kind || "other";
  const group = state.groups.find((item) => item.id === state.groupId);
  setAssetUploadBusy(true);
  const operationId = createOperationId("upload");
  try {
    const files = selectedFiles.map(normalizeMediaFile);
    setAssetLibraryStatus(`正在准备 ${files.length} 个媒体文件…`);
    let completed = 0;
    for (const [index, file] of files.entries()) {
      try {
        await uploadMediaFile(file, {
          operationId,
          index,
          kind,
          projectId: project.id,
          groupId: group?.id || ""
        });
      } catch (error) {
        if (!isRouteUnavailable(error) || assetMediaType({ mime: file.type }) !== "image") throw error;
        await uploadLegacyImage(file, {
          operationId,
          index,
          kind,
          projectId: project.id,
          groupId: group?.id || ""
        });
      }
      completed += 1;
      setAssetLibraryStatus(`已上传 ${completed} / ${files.length} 个素材。`);
    }
    await loadAssetLibrary({ resetOffset: true, silent: true });
    setAssetLibraryStatus(`${completed} 个素材已经入库，派生预览将在后台生成。`);
  } catch (error) {
    setAssetLibraryStatus(`上传中止：${error.message}`, true);
  } finally {
    setAssetUploadBusy(false);
    if (elements.uploadInput) elements.uploadInput.value = "";
  }
}

function normalizeMediaFile(file) {
  const mime = String(file?.type || "").toLowerCase();
  if (mime.startsWith("image/")) {
    const normalized = normalizeSupportedImageFile(file);
    if (!normalized) throw new Error(`${file.name || "所选文件"}不是支持的图片格式`);
    return normalized;
  }
  if (!mime.startsWith("video/") && !mime.startsWith("audio/")) {
    throw new Error(`${file.name || "所选文件"}不是支持的图片、视频或音频`);
  }
  return file;
}

async function uploadMediaFile(file, context) {
  const mediaType = assetMediaType({ mime: file.type });
  const response = await runAssetUploadStage("session", () => (
    apiJson("/api/asset-library/uploads", {
      method: "POST",
      body: {
        name: file.name,
        bytes: file.size,
        mime: file.type,
        mediaType,
        projectId: context.projectId,
        groupId: context.groupId,
        categoryId: context.groupId,
        kind: context.kind,
        operationId: context.operationId,
        idempotencyKey: `upload:${context.operationId}:${context.index}`
      }
    })
  ));
  const uploadSession = response.session || response;
  const upload = response.upload || response;
  const uploadId = uploadSession.id || upload.uploadId || response.id;
  if (!uploadId) throw new Error("上传会话没有返回有效标识");
  try {
    let parts = [];
    if (upload.mode === "multipart") {
      parts = await runAssetUploadStage("multipart", () => uploadMultipartFile(file, uploadId, upload, context.projectId));
    } else if (Array.isArray(upload.parts) && upload.parts.length) {
      parts = await runAssetUploadStage("multipart", () => uploadMultipartDescriptors(file, upload.parts));
    } else {
      await runAssetUploadStage("direct", async () => {
        const uploadUrl = String(upload.uploadUrl || upload.url || "");
        if (!uploadUrl) throw new Error("上传会话没有返回对象存储地址");
        const uploadResponse = await fetch(uploadUrl, {
          method: upload.method || "PUT",
          headers: upload.headers || { "Content-Type": file.type },
          body: file
        });
        if (!uploadResponse.ok) {
          const error = new Error("对象存储拒绝上传");
          error.status = uploadResponse.status;
          throw error;
        }
      });
    }
    return runAssetUploadStage("complete", () => (
      apiJson("/api/asset-library/uploads/complete", {
        method: "POST",
        scopeProjectId: context.projectId,
        body: { id: uploadId, parts, kind: context.kind }
      })
    ));
  } catch (error) {
    await apiJson(`/api/asset-library/uploads?id=${encodeURIComponent(uploadId)}`, {
      method: "DELETE", scopeProjectId: context.projectId
    }).catch(() => null);
    throw error;
  }
}

async function uploadAssetFiles(files, options = {}) {
  const projectId = String(options.projectId || "").trim();
  if (!projectId) throw new Error("上传图片前需要选择项目。");
  const normalizedFiles = [...(files || [])].map(normalizeMediaFile);
  if (!normalizedFiles.length) return [];
  const operationId = createOperationId("home-upload");
  const assets = [];
  for (const [index, file] of normalizedFiles.entries()) {
    const response = await uploadMediaFile(file, {
      operationId,
      index,
      kind: options.kind || "scene",
      projectId,
      groupId: String(options.groupId || "")
    });
    const asset = response?.asset || response?.record || response?.assets?.[0];
    if (!asset?.id) throw new Error(`${file.name || "图片"}已上传，但素材登记没有返回有效标识。`);
    assets.push(asset);
  }
  return assets;
}

async function uploadMultipartFile(file, uploadId, plan, projectId) {
  const partSize = Math.max(1, Number(plan.partSize) || 8 * 1024 * 1024);
  const partCount = Math.max(1, Number(plan.partCount) || Math.ceil(file.size / partSize));
  const descriptors = [];
  for (let partNumber = 1; partNumber <= partCount; partNumber += 1) {
    descriptors.push(await apiJson(plan.signPartEndpoint || "/api/asset-library/uploads/parts", {
      method: "POST",
      scopeProjectId: projectId,
      body: { id: uploadId, partNumber }
    }));
  }
  return uploadMultipartDescriptors(file, descriptors, partSize);
}

async function uploadMultipartDescriptors(file, descriptors, fallbackPartSize = 8 * 1024 * 1024) {
  const completed = [];
  let offset = 0;
  for (const [index, descriptor] of descriptors.entries()) {
    const partSize = Math.max(1, Number(descriptor.size) || Number(descriptor.partSize) || fallbackPartSize);
    const body = file.slice(offset, Math.min(file.size, offset + partSize));
    const response = await fetch(descriptor.uploadUrl || descriptor.url, {
      method: descriptor.method || "PUT",
      headers: descriptor.headers || {},
      body
    });
    if (!response.ok) {
      const error = new Error(`第 ${index + 1} 个分片上传失败`);
      error.status = response.status;
      throw error;
    }
    const etag = response.headers.get("etag") || "";
    if (!etag) throw new Error(`第 ${index + 1} 个分片没有返回ETag`);
    completed.push({
      partNumber: Number(descriptor.partNumber) || index + 1,
      etag
    });
    offset += body.size;
  }
  if (offset < file.size) throw new Error("上传会话返回的分片容量不足");
  return completed;
}

async function uploadLegacyImage(file, context) {
  file = await prepareLosslessUploadFile(file);
  const thumbnail = await createAssetUploadThumbnail(file);
  const form = new FormData();
  form.append("image", file, file.name);
  form.append("thumbnail", thumbnail.blob, `${file.name.replace(/\.[^.]+$/, "") || "asset"}-thumb.jpg`);
  form.append("width", String(thumbnail.width));
  form.append("height", String(thumbnail.height));
  const uploadResponse = await fetch("/api/reference-upload", {
    method: "POST",
    credentials: "same-origin",
    body: form
  });
  const uploaded = await readResponse(uploadResponse);
  return apiJson("/api/asset-library/batch", {
    method: "POST",
    body: {
      operationId: `${context.operationId}:${context.index}`,
      items: [{
        sourceType: "upload",
        referenceUrl: uploaded.url,
        idempotencyKey: `upload:${context.operationId}:${context.index}`,
        name: file.name.replace(/\.[^.]+$/, "").slice(0, 120) || "上传资产",
        kind: context.kind,
        projectId: context.projectId,
        mediaType: "image",
        groupId: context.groupId,
        categoryId: context.groupId,
        tags: ["本地上传"]
      }]
    }
  });
}

async function createAssetUploadThumbnail(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const maxSide = 720;
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("缩略图生成失败：浏览器无法创建画布。");
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvasToJpegBlob(canvas, 0.86);
    return { blob, width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

async function prepareAssetUpload() {
  if (state.uploading || !state.canUpload || state.scope === "trash" || state.module !== "assets") return;
  let project = state.projects.find((item) => item.id === state.projectId);
  if (!project) {
    project = await selectAssetIngestProject({
      title: "选择上传项目",
      message: "上传素材必须归入一个项目；没有合适项目可以直接新建。"
    });
  }
  if (project?.id) elements.uploadInput?.click();
}

async function createProject(options = {}) {
  if(state.workspace?.kind==='team'){window.dispatchEvent(new CustomEvent('teams-workspace-open',{detail:{teamId:state.workspace.teamId}}));return null;}
  const name = await openLibraryPrompt({
    title: "新建项目",
    message: "输入项目名称，后续可以继续创建文件夹。",
    placeholder: "例如：至纯之血第一集",
    confirmLabel: "创建项目"
  });
  if (!name?.trim()) return;
  try {
    const response = await apiJson("/api/asset-library/projects", {
      method: "POST",
      body: { name }
    });
    state.projectId = response.project?.id || "";
    state.groupId = "";
    state.categoryId = "";
    const project = response.project ? normalizeProjects({ projects: [response.project] })[0] : null;
    if (project && !state.projects.some((item) => item.id === project.id)) state.projects.push(project);
    if (options.reload !== false) await loadAssetLibrary({ resetOffset: true });
    else renderProjectTree();
    return project;
  } catch (error) {
    setAssetLibraryStatus(`新建项目失败：${error.message}`, true);
    return null;
  }
}

async function renameProject(project) {
  const nextName = await openLibraryPrompt({
    title: "重命名项目",
    message: "输入新的项目名称。",
    value: project.name,
    confirmLabel: "保存名称"
  });
  if (!nextName?.trim()) return;
  try {
    await apiJson("/api/asset-library/projects", {
      method: "PATCH",
      body: { id: project.id, name: nextName }
    });
    await loadAssetLibrary({ resetOffset: true });
  } catch (error) {
    setAssetLibraryStatus(`项目重命名失败：${error.message}`, true);
  }
}

async function deleteProject(project) {
  if (!await openLibraryConfirm({
    title: "删除项目",
    message: `将项目“${project.name}”及其文件夹移入回收站？30 天内可以恢复。`,
    confirmLabel: "删除项目",
    danger: true
  })) return;
  try {
    await apiJson(`/api/asset-library/projects?id=${encodeURIComponent(project.id)}`, { method: "DELETE" });
    if (state.projectId === project.id) {
      state.projectId = "";
      state.groupId = "";
      state.categoryId = "";
    }
    await loadAssetLibrary({ resetOffset: true });
  } catch (error) {
    setAssetLibraryStatus(`项目删除失败：${error.message}`, true);
  }
}

async function linkProjectFlow(project) {
  try {
    setAssetLibraryStatus("正在读取可关联的生产流程…");
    const settled = await Promise.allSettled([
      apiJson("/api/requirements/records?limit=100"),
      apiJson("/api/story-workflow/records?limit=100"),
      apiJson("/api/video-workflows")
    ]);
    const candidates = [];
    const requirements = settled[0].status === "fulfilled"
      ? (settled[0].value.records || [])
      : [];
    const stories = settled[1].status === "fulfilled"
      ? (settled[1].value.records || [])
      : [];
    const videos = settled[2].status === "fulfilled"
      ? (settled[2].value.projects || [])
      : [];
    requirements.forEach((record) => candidates.push({
      linkType: "requirement",
      linkId: String(record.id || ""),
      label: `需求 · ${record.name || record.title || "未命名"}`
    }));
    stories.forEach((record) => candidates.push({
      linkType: "story",
      linkId: String(record.id || ""),
      label: `漫剧 · ${record.title || "未命名"}`
    }));
    videos.forEach((record) => candidates.push({
      linkType: "video",
      linkId: String(record.id || ""),
      label: `视频 · ${record.name || record.title || "未命名"}`
    }));
    if (!candidates.length) {
      setAssetLibraryStatus("当前账号没有可关联的需求、漫剧或视频项目。", true);
      return;
    }
    const menu = candidates
      .slice(0, 50)
      .map((candidate, index) => `${index + 1}. ${candidate.label}`)
      .join("\n");
    const choice = await openLibraryPrompt({
      title: "关联生产流程",
      message: `输入要关联的序号：\n${menu}`,
      placeholder: "请输入序号",
      confirmLabel: "确认关联"
    });
    if (choice === null) {
      setAssetLibraryStatus("已取消关联。");
      return;
    }
    const selected = candidates[Math.floor(Number(choice)) - 1];
    if (!selected?.linkId) {
      setAssetLibraryStatus("关联序号无效。", true);
      return;
    }
    await apiJson("/api/asset-library/project-links", {
      method: "POST",
      body: {
        projectId: project.id,
        linkType: selected.linkType,
        linkId: selected.linkId
      }
    });
    setAssetLibraryStatus(`已关联：${selected.label}。`);
  } catch (error) {
    setAssetLibraryStatus(`关联失败：${error.message}`, true);
  }
}

async function createAssetGroup() {
  const activeProject = state.projects.find((project) => project.id === state.projectId);
  if (!activeProject || activeProject.isDefault || activeProject.legacy) {
    setAssetLibraryStatus("请先选择一个项目，再新建文件夹。", true);
    return;
  }
  const name = await openLibraryPrompt({
    title: "新建文件夹",
    message: "为当前项目创建一个文件夹。",
    placeholder: "例如：十八岁女主、月夜河岸",
    confirmLabel: "创建文件夹"
  });
  if (!name?.trim()) return;
  const kind = state.kind || "other";
  try {
    let response;
    try {
      response = await apiJson("/api/asset-library/groups", {
        method: "POST",
        body: { name, kind, projectId: state.projectId, parentGroupId: state.groupId || "" }
      });
    } catch (error) {
      if (!isRouteUnavailable(error)) throw error;
      response = await apiJson("/api/asset-library/categories", {
        method: "POST",
        body: { name, kind }
      });
    }
    state.groupId = response.group?.id || response.category?.id || "";
    state.categoryId = state.groupId;
    state.collapsedGroups.clear();
    await loadAssetLibrary({ resetOffset: true });
  } catch (error) {
    setAssetLibraryStatus(`新建文件夹失败：${error.message}`, true);
  }
}

async function renameAssetFolder(group) {
  const nextName = await openLibraryPrompt({
    title: "重命名文件夹",
    message: "输入新的文件夹名称。",
    value: group.name,
    confirmLabel: "保存名称"
  });
  if (!nextName?.trim()) return;
  try {
    await apiJson("/api/asset-library/groups", {
      method: "PATCH",
      body: { id: group.id, name: nextName, projectId: group.projectId, expectedUpdatedAt: group.updatedAt }
    });
    await loadAssetLibrary({ resetOffset: true });
  } catch (error) {
    setAssetLibraryStatus(`文件夹重命名失败：${error.message}`, true);
  }
}

async function deleteAssetFolder(group) {
  if (!await openLibraryConfirm({
    title: "删除文件夹",
    message: `删除文件夹“${group.name}”？直属素材将进入回收站，保留 30 天；子文件夹将移到项目根目录。`,
    confirmLabel: "删除文件夹",
    danger: true
  })) return;
  try {
    await apiJson(`/api/asset-library/groups?id=${encodeURIComponent(group.id)}`, {
      method: "DELETE", body: { projectId: group.projectId, expectedUpdatedAt: group.updatedAt }
    });
    if (state.groupId === group.id) {
      state.groupId = "";
      state.categoryId = "";
    }
    await loadAssetLibrary({ resetOffset: true });
  } catch (error) {
    setAssetLibraryStatus(`文件夹删除失败：${error.message}`, true);
  }
}

async function moveAssetFolder(group) {
  const dialog = ensureCustomDialog();
  dialog.querySelector("[data-dialog-title]").textContent = "移动文件夹";
  dialog.querySelector("[data-dialog-message]").textContent = `将“${group.name}”移动到同一项目中的文件夹。`;
  dialog.querySelector("[data-dialog-input]").hidden = true;
  const select = dialog.querySelector("[data-dialog-select]");
  select.hidden = false;
  select.setAttribute("aria-label", "目标文件夹");
  select.replaceChildren(new Option("项目根目录", ""), ...assetFolderMoveTargets(state.groups, group).map(({ category, path }) => new Option(path, category.id)));
  select.value = group.parentGroupId || "";
  const confirm = dialog.querySelector("[data-confirm]");
  confirm.textContent = "移动文件夹";
  confirm.classList.remove("is-danger");
  const destination = await new Promise((resolve) => {
    const form = dialog.querySelector("form"), cancel = dialog.querySelector("[data-cancel]");
    const finish = (value) => {
      form.removeEventListener("submit", submit);
      cancel.removeEventListener("click", abort);
      dialog.removeEventListener("cancel", abort);
      if (dialog.open) dialog.close();
      resolve(value);
    };
    const submit = (event) => { event.preventDefault(); finish(select.value); };
    const abort = (event) => { event.preventDefault(); finish(null); };
    form.addEventListener("submit", submit);
    cancel.addEventListener("click", abort);
    dialog.addEventListener("cancel", abort);
    dialog.showModal();
    select.focus();
  });
  if (destination === null || destination === (group.parentGroupId || "")) return;
  try {
    await apiJson("/api/asset-library/groups", { method: "PATCH", body: {
      id: group.id, projectId: group.projectId, parentGroupId: destination, expectedUpdatedAt: group.updatedAt
    } });
    state.collapsedGroups.clear();
    await loadAssetLibrary({ resetOffset: true });
  } catch (error) { setAssetLibraryStatus(`移动文件夹失败：${error.message}`, true); }
}

async function restoreAssetFolder(group) {
  try {
    await apiJson("/api/asset-library/groups", { method: "POST", body: {
      action: "restore", id: group.id, projectId: group.projectId, expectedUpdatedAt: group.updatedAt
    } });
    if (state.groupId === group.id) { state.groupId = ""; state.categoryId = ""; }
    await loadAssetLibrary({ resetOffset: true });
  } catch (error) { setAssetLibraryStatus(`恢复文件夹失败：${error.message}`, true); }
}

function openAssetEditor(asset) {
  state.editingId = asset.id;
  elements.editorTitle.textContent = `整理：${asset.name}`;
  elements.editorName.value = asset.name;
  elements.editorKind.value = asset.kind;
  elements.editorTags.value = (asset.tags || []).join("，");
  elements.editorNotes.value = asset.notes || "";
  renderEditorProjects();
  elements.editorProject.value = state.projects.some((project) => (
    project.id === asset.projectId && !project.isDefault && !project.legacy
  )) ? asset.projectId : "";
  elements.dialog.showModal();
  elements.editorName.focus();
}

function renderEditorProjects() {
  const options = [new Option("请选择项目", "")];
  state.projects
    .filter((project) => !project.isDefault && !project.legacy)
    .forEach((project) => options.push(new Option(project.name, project.id)));
  options.push(new Option("＋ 新建项目…", "__new__"));
  elements.editorProject?.replaceChildren(...options);
}

async function saveAssetEditor() {
  if (!state.editingId) return;
  let selectedProjectId = String(elements.editorProject?.value || "").trim();
  if (selectedProjectId === "__new__") {
    const currentAsset = state.assets.find((asset) => asset.id === state.editingId);
    elements.dialog?.close();
    selectedProjectId = (await createProject({ reload: false }))?.id || "";
    if (currentAsset) {
      openAssetEditor(currentAsset);
      elements.editorProject.value = selectedProjectId;
    }
  }
  if (!selectedProjectId) {
    setAssetLibraryStatus("请选择所属项目。", true);
    elements.editorProject?.focus();
    return;
  }
  const currentAsset = state.assets.find((asset) => asset.id === state.editingId);
  if (!currentAsset) {
    setAssetLibraryStatus("当前资产已不在列表中，请刷新后重试。", true);
    return;
  }
  const keepCurrentGroup = selectedProjectId === currentAsset.projectId;
  elements.editorSave.disabled = true;
  try {
    await apiJson("/api/asset-library", {
      method: "PATCH",
      body: {
        id: state.editingId,
        name: elements.editorName.value,
        kind: elements.editorKind.value,
        projectId: selectedProjectId,
        groupId: keepCurrentGroup ? (currentAsset.groupId || currentAsset.categoryId || "") : "",
        categoryId: keepCurrentGroup ? (currentAsset.groupId || currentAsset.categoryId || "") : "",
        tags: normalizeAssetLibraryTags(elements.editorTags.value),
        notes: elements.editorNotes.value
      }
    });
    elements.dialog.close();
    await loadAssetLibrary({ silent: true });
    setAssetLibraryStatus("资产信息已更新。");
  } catch (error) {
    setAssetLibraryStatus(`保存失败：${error.message}`, true);
  } finally {
    elements.editorSave.disabled = false;
  }
}

async function deleteAsset(asset) {
  if (!await openLibraryConfirm({
    title: "删除素材",
    message: asset.sourceHistoryId
      ? `将“${asset.name}”移入生产资源回收站？30 天内可以恢复。`
      : `将“${asset.name}”移入回收站？30 天内可以恢复，生成历史不会受影响。`,
    confirmLabel: "删除并移入回收站",
    danger: true
  })) return;
  try {
    const endpoint = asset.sourceHistoryId ? "/api/production-history" : "/api/asset-library";
    await apiJson(`${endpoint}?id=${encodeURIComponent(asset.id)}`, { method: "DELETE" });
    await loadAssetLibrary({ resetOffset: state.module === "production" || (state.assets.length === 1 && state.offset > 0) });
    setAssetLibraryStatus(`${asset.sourceHistoryId ? "生成记录" : "资产"}已移入回收站，将保留 30 天。`);
  } catch (error) {
    setAssetLibraryStatus(`删除失败：${error.message}`, true);
  }
}

async function restoreAsset(asset) {
  try {
    await apiJson(asset.sourceHistoryId ? "/api/production-history/restore" : "/api/asset-library/restore", {
      method: "POST",
      body: { id: asset.id }
    });
    await loadAssetLibrary({ resetOffset: state.module === "production" || (state.assets.length === 1 && state.offset > 0) });
    setAssetLibraryStatus(`“${asset.name}”已恢复到使用中。`);
  } catch (error) {
    setAssetLibraryStatus(`恢复失败：${error.message}`, true);
  }
}

async function permanentlyDeleteAsset(asset) {
  const confirmation = await openLibraryPrompt({
    title: "永久删除素材",
    message: `永久删除“${asset.name}”后无法恢复。请输入“永久删除”继续。`,
    placeholder: "永久删除",
    confirmLabel: "永久删除",
    danger: true
  });
  if (confirmation !== "永久删除") return;
  try {
    await apiJson(asset.sourceHistoryId ? "/api/production-history/trash" : "/api/asset-library/trash", {
      method: "DELETE",
      body: { id: asset.id, confirmation }
    });
    await loadAssetLibrary({ resetOffset: state.module === "production" || (state.assets.length === 1 && state.offset > 0) });
    setAssetLibraryStatus("资产已永久删除。");
  } catch (error) {
    setAssetLibraryStatus(`永久删除失败：${error.message}`, true);
  }
}

function applySearch() {
  state.query = normalizeAssetLibraryQuery(elements.search?.value);
  loadAssetLibrary({ resetOffset: true });
}

function resetFilters() {
  state.kind = "";
  state.mediaType = state.module === "production" ? "image" : "";
  state.productionType = "image";
  state.projectId = "";
  state.groupId = "";
  state.categoryId = "";
  state.query = "";
  if (state.module === "production") {
    state.datePreset = "";
    state.createdFrom = "";
    state.createdTo = "";
  }
  clearAssetSelection();
  if (elements.search) elements.search.value = "";
  loadAssetLibrary({ resetOffset: true });
}

function changePage(direction) {
  const next = Math.max(0, state.offset + direction * PAGE_SIZE);
  if (next === state.offset || next >= state.total && direction > 0) return;
  state.offset = next;
  clearAssetSelection();
  loadAssetLibrary();
}

function ensureCustomDialog() {
  if (elements.confirmDialog) return elements.confirmDialog;
  const dialog = document.createElement("dialog");
  dialog.className = "asset-library-confirm-dialog";
  dialog.setAttribute("aria-labelledby", "assetLibraryConfirmTitle");
  dialog.innerHTML = `
    <form method="dialog" class="asset-library-confirm-card">
      <h2 id="assetLibraryConfirmTitle" data-dialog-title></h2>
      <p data-dialog-message></p>
      <input data-dialog-input type="text" maxlength="160" />
      <select data-dialog-select hidden></select>
      <div class="asset-library-confirm-actions">
        <button type="button" data-cancel>取消</button>
        <button type="submit" data-confirm>确认</button>
      </div>
    </form>
  `;
  document.body.append(dialog);
  elements.confirmDialog = dialog;
  return dialog;
}

function openLibraryPrompt(options = {}) {
  const dialog = ensureCustomDialog();
  const title = dialog.querySelector("[data-dialog-title]");
  const message = dialog.querySelector("[data-dialog-message]");
  const input = dialog.querySelector("[data-dialog-input]");
  const select = dialog.querySelector("[data-dialog-select]");
  const cancel = dialog.querySelector("[data-cancel]");
  const confirm = dialog.querySelector("[data-confirm]");
  title.textContent = options.title || "请输入";
  message.textContent = options.message || "";
  message.style.whiteSpace = "pre-line";
  input.hidden = false;
  select.hidden = true;
  input.value = options.value || "";
  input.setAttribute("aria-label", options.title || "名称");
  input.placeholder = options.placeholder || "";
  confirm.textContent = options.confirmLabel || "确认";
  confirm.classList.toggle("is-danger", Boolean(options.danger));
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (dialog.open) dialog.close();
      resolve(value);
    };
    const onSubmit = (event) => {
      event.preventDefault();
      finish(input.value);
    };
    const onCancel = (event) => {
      event?.preventDefault();
      finish(null);
    };
    const cleanup = () => {
      dialog.querySelector("form")?.removeEventListener("submit", onSubmit);
      cancel.removeEventListener("click", onCancel);
      dialog.removeEventListener("cancel", onCancel);
    };
    dialog.querySelector("form")?.addEventListener("submit", onSubmit);
    cancel.addEventListener("click", onCancel);
    dialog.addEventListener("cancel", onCancel);
    dialog.showModal();
    window.setTimeout(() => input.focus(), 0);
  });
}

function openLibraryConfirm(options = {}) {
  const dialog = ensureCustomDialog();
  const title = dialog.querySelector("[data-dialog-title]");
  const message = dialog.querySelector("[data-dialog-message]");
  const input = dialog.querySelector("[data-dialog-input]");
  const select = dialog.querySelector("[data-dialog-select]");
  const cancel = dialog.querySelector("[data-cancel]");
  const confirm = dialog.querySelector("[data-confirm]");
  title.textContent = options.title || "确认操作";
  message.textContent = options.message || "";
  message.style.whiteSpace = "pre-line";
  input.hidden = true;
  select.hidden = true;
  confirm.textContent = options.confirmLabel || "确认";
  confirm.classList.toggle("is-danger", Boolean(options.danger));
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (dialog.open) dialog.close();
      resolve(value);
    };
    const onSubmit = (event) => {
      event.preventDefault();
      finish(true);
    };
    const onCancel = (event) => {
      event?.preventDefault();
      finish(false);
    };
    const cleanup = () => {
      dialog.querySelector("form")?.removeEventListener("submit", onSubmit);
      cancel.removeEventListener("click", onCancel);
      dialog.removeEventListener("cancel", onCancel);
    };
    dialog.querySelector("form")?.addEventListener("submit", onSubmit);
    cancel.addEventListener("click", onCancel);
    dialog.addEventListener("cancel", onCancel);
    dialog.showModal();
    window.setTimeout(() => confirm.focus(), 0);
  });
}

async function selectAssetIngestProject(options = {}) {
  if (!state.projects.length) {
    const response = await apiJson("/api/asset-library?limit=1&offset=0&scope=active");
    state.projects = normalizeProjects(response);
  }
  if (!state.projects.length) return createProject({ reload: false });
  const dialog = ensureCustomDialog();
  const title = dialog.querySelector("[data-dialog-title]");
  const message = dialog.querySelector("[data-dialog-message]");
  const input = dialog.querySelector("[data-dialog-input]");
  const select = dialog.querySelector("[data-dialog-select]");
  const cancel = dialog.querySelector("[data-cancel]");
  const confirm = dialog.querySelector("[data-confirm]");
  title.textContent = options.title || "选择所属项目";
  message.textContent = options.message || "请选择素材要归入的项目。";
  input.hidden = true;
  select.hidden = false;
  select.replaceChildren(
    ...state.projects.map((project) => new Option(project.name, project.id)),
    new Option("＋ 新建项目…", "__new__")
  );
  select.value = [options.preferredProjectId, state.projectId].find((id) => state.projects.some((project) => project.id === id))
    || state.projects[0].id;
  confirm.textContent = options.confirmLabel || "确认入库";
  confirm.classList.remove("is-danger");
  const selectedId = await new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (dialog.open) dialog.close();
      resolve(value);
    };
    const onSubmit = (event) => {
      event.preventDefault();
      finish(select.value);
    };
    const onCancel = (event) => {
      event?.preventDefault();
      finish("");
    };
    const cleanup = () => {
      dialog.querySelector("form")?.removeEventListener("submit", onSubmit);
      cancel.removeEventListener("click", onCancel);
      dialog.removeEventListener("cancel", onCancel);
    };
    dialog.querySelector("form")?.addEventListener("submit", onSubmit);
    cancel.addEventListener("click", onCancel);
    dialog.addEventListener("cancel", onCancel);
    dialog.showModal();
    window.setTimeout(() => select.focus(), 0);
  });
  if (!selectedId) return null;
  if (selectedId === "__new__") return createProject({ reload: false });
  const project = state.projects.find((item) => item.id === selectedId) || null;
  if (project) {
    state.projectId = project.id;
    state.groupId = "";
    state.categoryId = "";
  }
  return project;
}

async function syncProjectAssets() {
  if (!state.projectId) {
    setAssetLibraryStatus("请选择要同步的素材库项目。", true);
    return;
  }
  elements.syncButton.disabled = true;
  setAssetLibraryStatus("正在同步已确认或已审批的流程产物…");
  try {
    const response = await apiJson("/api/asset-library/sync", {
      method: "POST",
      body: { projectId: state.projectId }
    });
    const added = Number(response.addedCount ?? response.added ?? response.summary?.added ?? 0);
    const skipped = Number(response.skippedCount ?? response.skipped ?? response.summary?.skipped ?? 0);
    const failed = Number(response.failedCount ?? response.failed ?? response.summary?.failed ?? 0);
    await loadAssetLibrary({ resetOffset: true, silent: true });
    setAssetLibraryStatus(`同步完成：新增 ${added}，跳过 ${skipped}，失败 ${failed}。`, failed > 0);
  } catch (error) {
    setAssetLibraryStatus(`同步失败：${error.message}`, true);
  } finally {
    elements.syncButton.disabled = state.scope === "trash" || !state.projectId;
  }
}

function toggleSelectionMode() {
  if (state.scope === "trash") return;
  state.selectionMode = !state.selectionMode;
  if (!state.selectionMode) state.selectedIds.clear();
  renderSelectionControls();
  renderAssetGrid();
}

function toggleSelectAllCurrentPage() {
  if (!state.selectionMode || state.scope === "trash") return;
  state.selectedIds = new Set(toggleCurrentPageSelection(state.assets, state.selectedIds));
  renderSelectionControls();
  renderAssetGrid();
}

function assetCanvasScope(project) {
  if (!project?.id || !state.workspace || state.loading || state.loadError
    || !state.projects.some(item => item.id === project.id)) return null;
  const teamId = state.workspace.kind === "team" ? state.workspace.teamId : undefined;
  if (state.workspace.kind === "team" && !teamId) return null;
  return { assetProjectId: project.id, assetProjectName: project.name, teamId };
}

function openFreeCanvasProjectList(project) {
  const scope = assetCanvasScope(project);
  if (scope) window.dispatchEvent(new CustomEvent("open-free-canvas-list", { detail: scope }));
}

function selectedCanvasAssets() {
  return state.assets.filter(asset => state.selectedIds.has(String(asset.id)) && assetMediaType(asset) === "image");
}

function openAssetsOnFreeCanvas(project, assets, control, { existing = false, onCreated } = {}) {
  const scope = assetCanvasScope(project);
  if (control.disabled || !scope || state.workspace.canWrite === false) return;
  if (assets.length > 8) {
    setAssetLibraryStatus("一次最多可使用 8 张图片，请减少选择。", true);
    return;
  }
  const buttonText = control.textContent;
  control.disabled = true;
  control.textContent = "正在打开…";
  const { assetProjectId, teamId } = scope;
  const fingerprint = JSON.stringify([teamId, assetProjectId, assets.map(asset => asset.id)]);
  if (control.dataset.canvasInput !== fingerprint) {
    control.dataset.canvasInput = fingerprint;
    control.dataset.canvasLaunchId = crypto.randomUUID();
  }
  control.dataset.canvasBusy = "true";
  const event = new CustomEvent("create-free-canvas", {
    cancelable: true,
    detail: {
      launchId: control.dataset.canvasLaunchId,
      ...scope,
      title: project?.name ? `${project.name.slice(0, 105)} · 自由画布` : "素材草稿",
      source: { type: "asset_project", id: assetProjectId || undefined, title: project?.name || "选中的素材" },
      attachmentAssetIds: assets.map(asset => asset.id),
      ...(existing ? { additionalAssets: assets } : {}),
      complete(error) {
        if (error) setAssetLibraryStatus(error.message, true);
        else {
          delete control.dataset.canvasInput;
          delete control.dataset.canvasLaunchId;
          onCreated?.();
        }
        delete control.dataset.canvasBusy;
        control.disabled = false;
        control.textContent = buttonText;
        if (control === elements.canvasSelectionButton || control === elements.canvasExistingButton) renderSelectionControls();
      }
    }
  });
  if (window.dispatchEvent(event)) event.detail.complete(new Error("自由画布入口还未就绪，请稍后重试。"));
}

function renderSelectionControls() {
  const summary = summarizeCurrentPageSelection(state.assets, state.selectedIds);
  const selectable = state.scope !== "trash";
  if (elements.selectionButton) {
    elements.selectionButton.hidden = !selectable;
    elements.selectionButton.textContent = state.selectionMode
      ? `完成（${summary.selectedCount}）`
      : "选择";
    elements.selectionButton.setAttribute("aria-pressed", String(state.selectionMode));
  }
  if (elements.selectAllButton) {
    elements.selectAllButton.hidden = !selectable || !state.selectionMode;
    elements.selectAllButton.disabled = summary.visibleIds.length === 0;
    elements.selectAllButton.textContent = summary.allSelected ? "取消全选" : "全选";
    elements.selectAllButton.setAttribute("aria-label", summary.allSelected ? "取消全选当前页" : "全选当前页");
    elements.selectAllButton.setAttribute("aria-pressed", summary.partiallySelected ? "mixed" : String(summary.allSelected));
    elements.selectAllButton.dataset.state = summary.partiallySelected
      ? "mixed"
      : (summary.allSelected ? "all" : "none");
  }
  if (elements.canvasSelectionButton || elements.canvasExistingButton) {
    const selectedImages = selectedCanvasAssets();
    const available = selectable && state.module === "assets" && state.selectionMode && state.workspace?.canWrite !== false;
    const valid = selectedImages.length > 0 && selectedImages.length <= 8 && selectedImages.length === summary.selectedCount;
    for (const control of [elements.canvasSelectionButton, elements.canvasExistingButton].filter(Boolean)) {
      control.hidden = !available;
      control.disabled = control.dataset.canvasBusy === "true" || !valid;
      control.title = "请选择 1 到 8 张图片";
    }
  }
  if (elements.batchOrganizeButton) {
    elements.batchOrganizeButton.hidden = !selectable || state.module !== "assets";
    elements.batchOrganizeButton.disabled = state.selectionMode && summary.selectedCount === 0;
    elements.batchOrganizeButton.textContent = summary.selectedCount
      ? `批量整理（${summary.selectedCount}）`
      : "批量整理";
  }
}

function handleBatchOrganizeAction() {
  if (state.scope === "trash" || state.module !== "assets") return;
  if (!state.selectionMode) {
    state.selectionMode = true;
    setAssetLibraryStatus("请选择要批量整理的资产，选好后再次点击“批量整理”。");
    renderSelectionControls();
    renderAssetGrid();
    return;
  }
  openBatchEditor();
}

function openBatchEditor() {
  const selectedIds = [...state.selectedIds];
  if (!selectedIds.length) {
    setAssetLibraryStatus("请选择至少一项资产。", true);
    return;
  }
  const options = [new Option("请选择项目", "")];
  state.projects
    .filter((project) => !project.isDefault && !project.legacy)
    .forEach((project) => options.push(new Option(project.name, project.id)));
  options.push(new Option("＋ 新建项目…", "__new__"));
  elements.batchProject?.replaceChildren(...options);
  elements.batchProject.value = state.projectId && options.some((option) => option.value === state.projectId)
    ? state.projectId
    : "";
  elements.batchKind.value = "";
  elements.batchTags.value = "";
  elements.batchSummary.textContent = `已选择 ${selectedIds.length} 项资产。统一设置所属项目，可选修改资产类型并追加标签。`;
  elements.batchDialog?.showModal();
  elements.batchProject?.focus();
}

async function saveBatchEditor() {
  const selectedIds = [...state.selectedIds];
  if (!selectedIds.length) {
    setAssetLibraryStatus("请选择至少一项资产。", true);
    elements.batchDialog?.close();
    return;
  }
  let projectId = String(elements.batchProject?.value || "").trim();
  if (projectId === "__new__") {
    elements.batchDialog?.close();
    projectId = (await createProject({ reload: false }))?.id || "";
    openBatchEditor();
    elements.batchProject.value = projectId;
  }
  if (!projectId) {
    setAssetLibraryStatus("请选择所属项目。", true);
    elements.batchProject?.focus();
    return;
  }
  elements.batchSave.disabled = true;
  try {
    const response = await apiJson("/api/asset-library/batch", {
      method: "PATCH",
      body: {
        action: "organize",
        ids: selectedIds,
        projectId,
        kind: String(elements.batchKind?.value || ""),
        appendTags: normalizeAssetLibraryTags(elements.batchTags?.value || "")
      }
    });
    elements.batchDialog?.close();
    state.selectionMode = false;
    state.selectedIds.clear();
    await loadAssetLibrary({ silent: true });
    setAssetLibraryStatus(`已整理 ${Number(response.updatedCount) || selectedIds.length} 项资产。`);
  } catch (error) {
    setAssetLibraryStatus(`批量整理失败：${error.message}`, true);
  } finally {
    elements.batchSave.disabled = false;
  }
}

function clearAssetSelection() {
  state.selectionMode = false;
  state.selectedIds.clear();
  renderSelectionControls();
}

function pruneSelectionToCurrentPage() {
  const visibleIds = new Set(currentPageAssetIds(state.assets));
  state.selectedIds = new Set([...state.selectedIds].filter((id) => visibleIds.has(id)));
}

function initAssetPreview() {
  if (elements.previewDialog) return;
  const dialog = document.createElement("dialog");
  dialog.className = "asset-library-media-viewer";
  dialog.setAttribute("aria-labelledby", "assetLibraryPreviewTitle");
  dialog.innerHTML = `
    <section>
      <header>
        <div>
          <span>MEDIA PREVIEW</span>
          <h2 id="assetLibraryPreviewTitle">素材预览</h2>
          <p class="asset-library-preview-meta"></p>
        </div>
        <button type="button" data-action="close" aria-label="关闭预览">×</button>
      </header>
      <div class="asset-library-preview-stage"></div>
    </section>
  `;
  document.body.append(dialog);
  dialog.querySelector("[data-action='close']")?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  elements.previewDialog = dialog;
  elements.previewTitle = dialog.querySelector("h2");
  elements.previewMeta = dialog.querySelector(".asset-library-preview-meta");
  elements.previewStage = dialog.querySelector(".asset-library-preview-stage");
}

async function openAssetPreview(asset) {
  const mediaType = assetMediaType(asset);
  const mediaEndpoint = assetMediaEndpoint(asset);
  if (mediaType === "image") {
    openUnifiedImageViewer(viewerImageRequest(asset, {
      originalEndpoint: `${mediaEndpoint}&variant=original`
    }));
    return;
  }
  initAssetPreview();
  elements.previewTitle.textContent = asset.name || "素材预览";
  elements.previewMeta.textContent = [
    mediaTypeLabel(mediaType),
    asset.groupName || asset.categoryName,
    asset.width && asset.height ? `${asset.width}×${asset.height}` : formatDuration(assetDurationSeconds(asset)),
    formatBytes(asset.bytes)
  ].filter(Boolean).join(" · ");
  // Derived previews for video/audio are JPEG posters or waveforms. Playback
  // must use the authenticated original media endpoint.
  const previewUrl = asset.originalUrl || `${mediaEndpoint}&variant=original`;
  elements.previewStage.replaceChildren(createPreviewElement(mediaType, previewUrl, asset.name));
  if (!elements.previewDialog.open) elements.previewDialog.showModal();
}

function assetMediaEndpoint(asset = {}) {
  const endpoint = asset.sourceHistoryId
    ? "/api/production-history/media"
    : "/api/asset-library/media";
  return `${endpoint}?id=${encodeURIComponent(asset.id)}`;
}

function createPreviewElement(mediaType, url, name) {
  if (!url) {
    const empty = document.createElement("p");
    empty.className = "asset-library-preview-empty";
    empty.textContent = "预览资源正在生成，原文件仍已保留。";
    return empty;
  }
  if (mediaType === "video") {
    const video = document.createElement("video");
    video.src = url;
    video.controls = true;
    video.preload = "metadata";
    return video;
  }
  if (mediaType === "audio") {
    const audio = document.createElement("audio");
    audio.src = url;
    audio.controls = true;
    audio.preload = "metadata";
    return audio;
  }
  const image = document.createElement("img");
  image.src = url;
  image.alt = name || "";
  image.addEventListener("error", () => {
    image.replaceWith(createAssetPlaceholder("image", "原图加载失败"));
  }, { once: true });
  return image;
}

function setAssetLibraryStatus(message, isError = false) {
  if (!elements.status) return;
  elements.status.textContent = message;
  elements.status.classList.toggle("error", Boolean(isError));
}

function createOperationId(prefix) {
  const suffix = globalThis.crypto?.randomUUID?.()
    || `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}:${suffix}`;
}

async function runAssetUploadStage(stage, operation) {
  try {
    return await operation();
  } catch (error) {
    throw createAssetUploadError(error, stage);
  }
}

function createAssetUploadError(error, stage) {
  if (error?.assetUploadStage) return error;
  const normalizedStage = ASSET_UPLOAD_STAGE_LABELS[stage] ? stage : "direct";
  const status = Number(error?.status);
  const message = String(error?.message || "");
  const isNetworkFailure = error instanceof TypeError
    || error?.name === "TypeError"
    || /failed to fetch|networkerror|load failed/i.test(message);
  let userMessage = "";
  if (isNetworkFailure && normalizedStage === "session") {
    userMessage = "无法连接主站以创建上传会话，请检查网络后重试。";
  } else if (isNetworkFailure && ["direct", "multipart"].includes(normalizedStage)) {
    userMessage = "素材未能连接对象存储，请检查站点上传策略或网络后重试。";
  } else if (isNetworkFailure && normalizedStage === "complete") {
    userMessage = "主站未能完成素材登记，请检查网络后重试。";
  } else if (Number.isInteger(status) && status >= 100 && status <= 599) {
    userMessage = `${ASSET_UPLOAD_STAGE_LABELS[normalizedStage]}失败（${status}）`;
  } else {
    userMessage = `${ASSET_UPLOAD_STAGE_LABELS[normalizedStage]}失败，请稍后重试。`;
  }
  const uploadError = new Error(userMessage);
  uploadError.name = "AssetUploadError";
  uploadError.assetUploadStage = normalizedStage;
  if (Number.isInteger(status)) uploadError.status = status;
  return uploadError;
}

async function apiJson(url, options = {}) {
  const method = options.method || "GET";
  const scopeProjectId = options.scopeProjectId ?? (options.body?.projectId || state.projectId || state.workspaceProjectId);
  if(state.workspace?.canWrite===false&&(!scopeProjectId||scopeProjectId===(state.projectId||state.workspaceProjectId))&&!['GET','HEAD'].includes(method)&&url.startsWith('/api/asset-library')&&url!=='/api/asset-library/selection')throw new Error('你在此团队中仅可查看素材。');
  return withRequestDeadline(async (signal) => {
    const response = await fetch(url, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      signal,
      headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(scopeProjectId&&url.startsWith('/api/asset-library')?{'x-hmm-project-id':scopeProjectId}:{}) },
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    return readResponse(response);
  }, { signal: options.signal, method, timeoutMs: options.timeoutMs || (method === "GET" ? 20_000 : 120_000) });
}

async function readResponse(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `请求失败（${response.status}）`);
    error.status = response.status;
    throw error;
  }
  return data;
}

function isRouteUnavailable(error) {
  return error?.status === 404 || error?.status === 405;
}

export {
  createAssetUploadError,
  initAssetLibrary,
  saveGeneratedImagesToAssetLibrary,
  showAssetLibrary,
  uploadAssetFiles
};
