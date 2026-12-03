import {
  assetPickerLimit,
  assetPickerRequiresExactCount,
  assetSelectionKey,
  dedupeAssetSelection,
  mergeAssetSelections,
  moveAssetSelection,
  normalizeAssetPickerContext,
  toggleAssetSelection
} from "./asset-library-picker-state.js?v=20260730-cos-shanghai-primary-v1";
import {
  listImageUrls,
  viewerImageRequest
} from "./image-delivery-v3-state.js?v=20260805-image-three-tier-safe-relaunch-v1";
import { openUnifiedImageViewer } from "./image-viewer-v3.js?v=20260811-image-gallery-mask-consolidated-v1";

const ASSET_LIBRARY_USE_EVENT = "asset-library:use";
const ASSET_LIBRARY_PICKER_CONFIRM_EVENT = "asset-library:picker-confirm";
const MEDIA_TYPES = new Set(["image", "video", "audio"]);
const CONTEXT_MEDIA_TYPES = Object.freeze({
  "image-studio": ["image"],
  "character-source": ["image"],
  "character-generation": ["image"],
  "requirement-concept": ["image"],
  "story-visual": ["image"],
  "story-roughcut": ["image", "audio"],
  "video-generation": ["image", "video", "audio"],
  "video-workflow": ["image", "video", "audio"]
});

let picker = null;
let pickerSession = null;
let loadSequence = 0;
let loadController = null;

function initAssetLibraryPicker() {
  if (picker) return picker.dialog;
  const dialog = document.createElement("dialog");
  dialog.id = "assetLibraryPickerDialog";
  dialog.className = "asset-library-picker";
  dialog.setAttribute("aria-labelledby", "assetLibraryPickerTitle");
  dialog.innerHTML = `
    <section class="asset-library-picker-card">
      <header>
        <div>
          <span>PRODUCTION ASSETS</span>
          <h2 id="assetLibraryPickerTitle">从素材库选择</h2>
          <p id="assetLibraryPickerSummary">点击卡片切换选择，左上角按钮只负责预览。</p>
        </div>
        <button class="asset-library-picker-close" type="button" aria-label="关闭">×</button>
      </header>
      <div class="asset-library-picker-toolbar">
        <select data-filter="project" aria-label="筛选项目">
          <option value="">全部项目</option>
        </select>
        <select data-filter="group" aria-label="筛选文件夹">
          <option value="">全部文件夹</option>
        </select>
        <input type="search" maxlength="120" placeholder="搜索名称或标签" aria-label="搜索素材库" />
        <button type="button" data-action="search">搜索</button>
      </div>
      <p class="asset-library-picker-status" role="status" aria-live="polite"></p>
      <div class="asset-library-picker-layout">
        <div class="asset-library-picker-grid" aria-label="可选素材"></div>
        <aside aria-label="选择顺序">
          <strong>本次使用顺序</strong>
          <small class="asset-library-picker-existing"></small>
          <ol class="asset-library-picker-selection"></ol>
        </aside>
      </div>
      <footer>
        <button type="button" data-action="cancel">取消</button>
        <button class="primary" type="button" data-action="confirm">应用选择</button>
      </footer>
    </section>
  `;
  document.body.append(dialog);
  picker = {
    dialog,
    title: dialog.querySelector("#assetLibraryPickerTitle"),
    summary: dialog.querySelector("#assetLibraryPickerSummary"),
    close: dialog.querySelector(".asset-library-picker-close"),
    project: dialog.querySelector("[data-filter='project']"),
    group: dialog.querySelector("[data-filter='group']"),
    category: dialog.querySelector("[data-filter='group']"),
    search: dialog.querySelector("input[type='search']"),
    searchButton: dialog.querySelector("[data-action='search']"),
    status: dialog.querySelector(".asset-library-picker-status"),
    grid: dialog.querySelector(".asset-library-picker-grid"),
    existing: dialog.querySelector(".asset-library-picker-existing"),
    selection: dialog.querySelector(".asset-library-picker-selection"),
    cancel: dialog.querySelector("[data-action='cancel']"),
    confirm: dialog.querySelector("[data-action='confirm']")
  };
  picker.close.addEventListener("click", cancelPicker);
  picker.cancel.addEventListener("click", cancelPicker);
  picker.confirm.addEventListener("click", confirmPicker);
  picker.searchButton.addEventListener("click", () => loadPickerAssets());
  picker.project.addEventListener("change", () => {
    picker.group.value = "";
    renderPickerGroups(pickerSession?.groups || []);
    loadPickerAssets();
  });
  picker.group.addEventListener("change", () => loadPickerAssets());
  picker.search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      loadPickerAssets();
    }
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    cancelPicker();
  });
  initPickerPreview();
  return dialog;
}

function openAssetLibraryPicker(options = {}) {
  initAssetLibraryPicker();
  if (pickerSession) cancelPicker();
  const rawContext = String(options.context || "image-studio").trim().toLowerCase();
  const context = normalizeAssetPickerContext(rawContext);
  const max = assetPickerLimit(context, options.max);
  const existing = dedupeAssetSelection(options.existing);
  const allowedKinds = normalizeSet(options.allowedKinds);
  const allowedMediaTypes = normalizeMediaTypes(options.allowedMediaTypes, rawContext);
  const promise = new Promise((resolve) => {
    pickerSession = {
      scopeProjectId: String(options.projectId || ""),
      teamId: String(options.teamId || ""),
      context,
      rawContext,
      max,
      initial: existing,
      selected: [...existing],
      assets: [],
      projects: [],
      groups: [],
      allowedKinds,
      allowedMediaTypes,
      expectedImageCount: Number.isFinite(Number(options.expectedImageCount))
        ? Math.max(0, Math.floor(Number(options.expectedImageCount)))
        : null,
      expectedCount: Math.max(0, Math.floor(Number(options.expectedCount) || 0)),
      localCount: Math.max(0, Math.floor(Number(options.localCount) || 0)),
      onConfirm: typeof options.onConfirm === "function" ? options.onConfirm : null,
      resolve,
      done: false
    };
  });
  picker.title.textContent = String(options.title || "从素材库选择");
  picker.summary.textContent = `已选 ${existing.length} / ${max} 项；点击已勾选素材可取消。`;
  picker.search.value = "";
  picker.project.replaceChildren(new Option("全部项目", ""));
  if(pickerSession.scopeProjectId){picker.project.append(new Option('当前项目',pickerSession.scopeProjectId));picker.project.value=pickerSession.scopeProjectId;}
  picker.group.replaceChildren(new Option("全部文件夹", ""));
  picker.grid.replaceChildren();
  picker.selection.replaceChildren();
  setPickerStatus("正在读取素材库…");
  picker.confirm.disabled = true;
  if (!picker.dialog.open) picker.dialog.showModal();
  renderPickerSelection();
  loadPickerAssets();
  return promise;
}

function normalizeSet(items) {
  return new Set((Array.isArray(items) ? items : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean));
}

function normalizeMediaTypes(items, context) {
  const candidates = Array.isArray(items) && items.length
    ? items
    : (CONTEXT_MEDIA_TYPES[context] || ["image"]);
  const normalized = new Set(candidates
    .map((item) => String(item || "").trim().toLowerCase())
    .filter((item) => MEDIA_TYPES.has(item)));
  return normalized.size ? normalized : new Set(["image"]);
}

async function loadPickerAssets() {
  if (!pickerSession) return;
  loadController?.abort();
  loadController = new AbortController();
  const sequence = ++loadSequence;
  const params = new URLSearchParams({
    scope: "active",
    projectAssigned: "1",
    limit: "200",
    offset: "0"
  });
  const query = String(picker.search.value || "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (query) params.set("query", query);
  const projectId = String(picker.project.value || "").trim();
  const groupId = String(picker.group.value || "").trim();
  if (projectId) params.set("projectId", projectId);
  if (groupId) {
    params.set("groupId", groupId);
    params.set("categoryId", groupId);
  }
  const mediaTypes = [...pickerSession.allowedMediaTypes];
  if (mediaTypes.length === 1) params.set("mediaType", mediaTypes[0]);
  else params.set("mediaTypes", mediaTypes.join(","));
  setPickerStatus("正在读取素材库…");
  try {
    const response = await apiJson(`/api/asset-library?${params.toString()}`, {
      signal: loadController.signal
    });
    if (!pickerSession || sequence !== loadSequence) return;
    pickerSession.projects = normalizeProjects(response);
    pickerSession.groups = normalizeGroups(response);
    renderPickerProjects();
    renderPickerGroups(pickerSession.groups);
    const assets = Array.isArray(response.assets) ? response.assets : [];
    pickerSession.assets = assets.filter((asset) => (
      (!pickerSession.allowedKinds.size || pickerSession.allowedKinds.has(asset.kind))
      && pickerSession.allowedMediaTypes.has(assetMediaType(asset))
    ));
    renderPickerAssets();
    setPickerStatus(
      pickerSession.assets.length
        ? `找到 ${pickerSession.assets.length} 项可用素材。`
        : "没有符合当前流程和筛选条件的素材。"
    );
  } catch (error) {
    if (error.name === "AbortError" || !pickerSession || sequence !== loadSequence) return;
    setPickerStatus(`素材读取失败：${error.message}`, true);
  }
}

function normalizeProjects(response = {}) {
  const projects = Array.isArray(response.projects) ? response.projects : [];
  return projects.filter((project) => !project.isDefault && !project.legacy);
}

function normalizeGroups(response = {}) {
  const groups = Array.isArray(response.groups)
    ? response.groups
    : (Array.isArray(response.categories) ? response.categories : []);
  return groups.map((group) => ({
    ...group,
    id: String(group.id || group.categoryId || ""),
    projectId: String(group.projectId || "")
  }));
}

function renderPickerProjects() {
  if (!pickerSession) return;
  const selected = picker.project.value;
  const options = [new Option("全部项目", "")];
  for (const project of pickerSession.projects) {
    options.push(new Option(`${project.name || "未命名项目"} (${Number(project.assetCount || 0)})`, String(project.id || "")));
  }
  picker.project.replaceChildren(...options);
  if (options.some((option) => option.value === selected)) picker.project.value = selected;
}

function renderPickerGroups(groups) {
  if (!pickerSession) return;
  const selected = picker.group.value;
  const projectId = picker.project.value;
  const options = [new Option("全部文件夹", "")];
  for (const group of Array.isArray(groups) ? groups : []) {
    if (!group.projectId || (projectId && group.projectId !== projectId)) continue;
    if (pickerSession.allowedKinds.size && !pickerSession.allowedKinds.has(group.kind)) continue;
    options.push(new Option(`${group.name || "未命名文件夹"} (${Number(group.assetCount || 0)})`, String(group.id || "")));
  }
  picker.group.replaceChildren(...options);
  if (options.some((option) => option.value === selected)) picker.group.value = selected;
}

function renderPickerAssets() {
  if (!pickerSession) return;
  const selectedKeys = pickerSession.selected.map(assetSelectionKey);
  picker.grid.replaceChildren(...pickerSession.assets.map((asset) => {
    const key = assetSelectionKey(asset);
    const order = selectedKeys.indexOf(key);
    const card = document.createElement("article");
    card.className = "asset-library-picker-item";
    card.classList.toggle("selected", order >= 0);
    card.setAttribute("aria-selected", String(order >= 0));
    const selection = document.createElement("button");
    selection.type = "button";
    selection.className = "asset-library-picker-select";
    selection.setAttribute("aria-pressed", String(order >= 0));
    selection.setAttribute("aria-label", order >= 0 ? `取消选择 ${asset.name}` : `选择 ${asset.name}`);
    selection.addEventListener("click", () => togglePickerAsset(asset));
    const visual = createPickerVisual(asset);
    const copy = document.createElement("span");
    const name = document.createElement("strong");
    name.textContent = asset.name || "未命名素材";
    const meta = document.createElement("small");
    meta.textContent = order >= 0
      ? `当前第 ${order + 1} 项`
      : [asset.groupName || asset.categoryName || "项目素材", mediaTypeLabel(assetMediaType(asset))].join(" · ");
    copy.append(name, meta);
    const badge = document.createElement("b");
    badge.textContent = order >= 0 ? "✓" : "+";
    selection.append(visual, copy, badge);
    const preview = document.createElement("button");
    preview.type = "button";
    preview.className = "asset-library-picker-preview";
    preview.textContent = "↗";
    preview.setAttribute("aria-label", `预览 ${asset.name}`);
    preview.addEventListener("click", (event) => {
      event.stopPropagation();
      previewPickerAsset(asset);
    });
    card.append(selection, preview);
    return card;
  }));
}

function createPickerVisual(asset) {
  const mediaType = assetMediaType(asset);
  const source = mediaType === "image"
    ? listImageUrls(asset)[0]
    : (asset.thumbnailUrl || asset.previewUrl || "");
  if (source) {
    const image = document.createElement("img");
    image.src = source;
    image.alt = "";
    image.loading = "lazy";
    return image;
  }
  const placeholder = document.createElement("span");
  placeholder.className = "asset-library-picker-placeholder";
  placeholder.textContent = mediaType === "video" ? "▶" : "≋";
  return placeholder;
}

function assetMediaType(asset = {}) {
  const explicit = String(asset.mediaType || "").toLowerCase();
  if (MEDIA_TYPES.has(explicit)) return explicit;
  const mime = String(asset.mime || asset.contentType || "").toLowerCase();
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "image";
}

function mediaTypeLabel(mediaType) {
  return mediaType === "video" ? "视频" : (mediaType === "audio" ? "音频" : "图片");
}

function togglePickerAsset(asset) {
  if (!pickerSession) return;
  const result = toggleAssetSelection(pickerSession.selected, asset, { max: pickerSession.max });
  pickerSession.selected = result.items;
  setPickerStatus(
    result.rejected.length
      ? `当前流程最多使用 ${pickerSession.max} 项。`
      : (result.selected ? "已加入本次选择。" : "已取消选择。"),
    result.rejected.length > 0
  );
  renderPickerAssets();
  renderPickerSelection();
}

function renderPickerSelection() {
  if (!pickerSession) return;
  picker.existing.textContent = pickerSession.selected.length
    ? "这里显示应用后的顺序；取消弹窗不会改变原选择。"
    : "当前没有选择素材。";
  picker.selection.replaceChildren(...pickerSession.selected.map((asset, index) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = `${index + 1}. ${asset.name || "未命名素材"}`;
    const controls = document.createElement("span");
    const preview = orderButton("看", "预览素材", false, () => previewPickerAsset(asset));
    const up = orderButton("↑", "上移", index === 0, () => movePickerAsset(asset, "up"));
    const down = orderButton("↓", "下移", index === pickerSession.selected.length - 1, () => movePickerAsset(asset, "down"));
    const remove = orderButton("×", "移除", false, () => togglePickerAsset(asset));
    controls.append(preview, up, down, remove);
    item.append(name, controls);
    return item;
  }));
  const total = pickerSession.selected.length;
  const requiresExactCount = assetPickerRequiresExactCount(pickerSession.context);
  const imageCount = pickerSession.selected.filter((asset) => assetMediaType(asset) === "image").length;
  const audioCount = pickerSession.selected.filter((asset) => assetMediaType(asset) === "audio").length;
  const exactImageCount = pickerSession.expectedImageCount === null
    ? pickerSession.max
    : pickerSession.expectedImageCount;
  picker.confirm.disabled = requiresExactCount && (imageCount !== exactImageCount || audioCount > 1);
  picker.summary.textContent = requiresExactCount
    ? `关键帧 ${imageCount} / ${exactImageCount} 张${audioCount ? " · 临时音频 1 条" : ""}；音频可选。`
    : `已选 ${total} / ${pickerSession.max} 项；点击已勾选素材可取消。`;
}

function orderButton(text, label, disabled, handler) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.disabled = disabled;
  button.setAttribute("aria-label", label);
  button.addEventListener("click", handler);
  return button;
}

function movePickerAsset(asset, direction) {
  if (!pickerSession) return;
  pickerSession.selected = moveAssetSelection(pickerSession.selected, assetSelectionKey(asset), direction);
  renderPickerAssets();
  renderPickerSelection();
}

function initPickerPreview() {
  if (picker.previewDialog) return;
  const dialog = document.createElement("dialog");
  dialog.className = "asset-library-picker-viewer";
  dialog.innerHTML = `
    <section>
      <header>
        <div><span>PREVIEW</span><h2>素材预览</h2><p></p></div>
        <button type="button" data-action="close" aria-label="关闭预览">×</button>
      </header>
      <div class="asset-library-picker-viewer-stage"></div>
      <footer>
        <a data-action="open" target="_blank" rel="noopener noreferrer">打开原文件</a>
        <a data-action="download" download>下载原文件</a>
      </footer>
    </section>
  `;
  document.body.append(dialog);
  dialog.querySelector("[data-action='close']").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  picker.previewDialog = dialog;
  picker.previewTitle = dialog.querySelector("h2");
  picker.previewMeta = dialog.querySelector("header p");
  picker.previewStage = dialog.querySelector(".asset-library-picker-viewer-stage");
  picker.previewOpen = dialog.querySelector("[data-action='open']");
  picker.previewDownload = dialog.querySelector("[data-action='download']");
}

async function previewPickerAsset(asset) {
  const mediaType = assetMediaType(asset);
  const mediaEndpoint = `/api/asset-library/media?id=${encodeURIComponent(asset.id)}`;
  if (mediaType === "image") {
    openUnifiedImageViewer(viewerImageRequest(asset, {
      originalEndpoint: `${mediaEndpoint}&variant=original`
    }));
    return;
  }
  initPickerPreview();
  const previewUrl = asset.previewUrl
    || asset.thumbnailUrl
    || (asset.processingStatus === "ready" ? `${mediaEndpoint}&variant=preview` : "");
  picker.previewTitle.textContent = asset.name || "素材预览";
  picker.previewMeta.textContent = [mediaTypeLabel(mediaType), asset.groupName || asset.categoryName].filter(Boolean).join(" · ");
  picker.previewStage.replaceChildren(createPreviewElement(mediaType, previewUrl, asset.name));
  setPreviewLinks(asset.referenceUrl || asset.url, asset.name);
  if (!picker.previewDialog.open) picker.previewDialog.showModal();
}

function createPreviewElement(mediaType, url, name) {
  if (!url) {
    const empty = document.createElement("p");
    empty.textContent = "预览资源正在生成。";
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
  return image;
}

function setPreviewLinks(url, name, downloadUrl = url) {
  picker.previewOpen.hidden = !url;
  picker.previewOpen.href = url || "";
  picker.previewDownload.hidden = !downloadUrl;
  picker.previewDownload.href = downloadUrl || "";
  picker.previewDownload.download = name || "asset";
}

async function confirmPicker() {
  if (!pickerSession) return;
  const session = pickerSession;
  picker.confirm.disabled = true;
  setPickerStatus("正在确认素材权限与可用状态…");
  try {
    const requestedIds = session.selected.map((asset) => String(asset.id || "").trim());
    if (requestedIds.some((id) => !id)) throw new Error("所选素材缺少有效 ID");
    const response = requestedIds.length
      ? await apiJson("/api/asset-library/selection", {
          method: "POST",
          body: {
            context: session.context,
            ids: requestedIds,
            mediaTypes: [...session.allowedMediaTypes],
            expectedCount: session.expectedCount,
            localCount: session.localCount
          }
        })
      : { assets: [] };
    if (pickerSession !== session) return;
    const resolvedById = new Map((Array.isArray(response.assets) ? response.assets : [])
      .map((asset) => [String(asset.id || ""), asset]));
    const resolved = requestedIds.map((id) => resolvedById.get(id)).filter(Boolean);
    if (resolved.length !== requestedIds.length) throw new Error("部分素材已失效，请刷新后重新选择");
    if (resolved.some((asset) => !session.allowedMediaTypes.has(assetMediaType(asset)))) {
      throw new Error("部分素材类型不适用于当前流程");
    }
    const normalized = mergeAssetSelections([], resolved, { max: session.max });
    if (normalized.rejected.length || normalized.duplicates.length) {
      throw new Error("素材数量或重复项发生变化，请重新选择");
    }
    const initialKeys = new Set(session.initial.map(assetSelectionKey));
    const finalKeys = new Set(normalized.items.map(assetSelectionKey));
    const detail = {
      context: session.context,
      assets: normalized.items.filter((asset) => !initialKeys.has(assetSelectionKey(asset))),
      merged: normalized.items,
      removed: session.initial.filter((asset) => !finalKeys.has(assetSelectionKey(asset))),
      existing: session.initial
    };
    await session.onConfirm?.(detail);
    document.dispatchEvent(new CustomEvent(ASSET_LIBRARY_PICKER_CONFIRM_EVENT, { detail }));
    finishPicker(detail);
  } catch (error) {
    if (pickerSession !== session) return;
    picker.confirm.disabled = false;
    setPickerStatus(`应用失败：${error.message}`, true);
  }
}

function cancelPicker() {
  finishPicker(null);
}

function finishPicker(result) {
  const session = pickerSession;
  if (!session || session.done) return;
  session.done = true;
  pickerSession = null;
  loadController?.abort();
  loadController = null;
  if (picker.dialog.open) picker.dialog.close();
  session.resolve(result);
}

function emitAssetLibraryUse(target, assets = []) {
  const context = normalizeAssetPickerContext(target);
  const normalizedAssets = dedupeAssetSelection(assets);
  const detail = { context, assets: normalizedAssets };
  document.dispatchEvent(new CustomEvent(ASSET_LIBRARY_USE_EVENT, { detail }));
  return detail;
}

function setPickerStatus(message, isError = false) {
  if (!picker) return;
  picker.status.textContent = message;
  picker.status.classList.toggle("error", Boolean(isError));
}

async function apiJson(url, options = {}) {
  const response = await fetch(url, {
    method: options.method || "GET",
    credentials: "same-origin",
    cache: "no-store",
    signal: options.signal,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(pickerSession?.scopeProjectId ? { "X-HMM-Project-Id": pickerSession.scopeProjectId } : {}),
      ...(pickerSession?.teamId ? { "X-HMM-Team-Id": pickerSession.teamId } : {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `请求失败（${response.status}）`);
    error.status = response.status;
    throw error;
  }
  return data;
}

export {
  ASSET_LIBRARY_PICKER_CONFIRM_EVENT,
  ASSET_LIBRARY_USE_EVENT,
  emitAssetLibraryUse,
  initAssetLibraryPicker,
  openAssetLibraryPicker
};
