import { openAssetLibraryPicker } from "./asset-library-picker.js?v=20260730-cos-shanghai-primary-v1";

const VIDEO_GENERATION_MODELS = Object.freeze({
  "doubao-seedance-2-0-260128": Object.freeze({
    label: "Seedance 2.0",
    resolutions: Object.freeze(["480p", "720p", "1080p", "4k"]),
    modes: Object.freeze(["text", "first-frame", "first-last", "multimodal", "edit", "extend"])
  }),
  "doubao-seedance-2-0-fast-260128": Object.freeze({
    label: "Seedance 2.0 Fast",
    resolutions: Object.freeze(["480p", "720p"]),
    modes: Object.freeze(["text", "first-frame", "first-last", "multimodal", "edit", "extend"])
  }),
  "doubao-seedance-2-0-mini-260615": Object.freeze({
    label: "Seedance 2.0 Mini",
    resolutions: Object.freeze(["480p", "720p"]),
    modes: Object.freeze(["text", "first-frame", "first-last", "multimodal", "edit", "extend"])
  })
});

const VIDEO_GENERATION_MODES = Object.freeze({
  text: Object.freeze({ label: "文生视频", hint: "只使用文字描述生成视频。" }),
  "first-frame": Object.freeze({ label: "首帧生视频", hint: "需要且只能使用一张首帧图片。" }),
  "first-last": Object.freeze({ label: "首尾帧生视频", hint: "需要且只能使用两张图片，分别作为首帧和尾帧。" }),
  multimodal: Object.freeze({ label: "混合参考", hint: "可组合图片、视频和音频来约束画面、动作与声音。" }),
  edit: Object.freeze({ label: "视频编辑", hint: "需要至少一段视频，并通过提示词描述修改方向。" }),
  extend: Object.freeze({ label: "视频延展", hint: "需要至少一段视频，将在原片段基础上延续内容。" })
});

const VIDEO_GENERATION_STATUSES = Object.freeze({
  queued: Object.freeze({ label: "排队中", tone: "queued" }),
  submitting: Object.freeze({ label: "提交中", tone: "queued" }),
  created: Object.freeze({ label: "已创建", tone: "queued" }),
  running: Object.freeze({ label: "生成中", tone: "running" }),
  processing: Object.freeze({ label: "处理中", tone: "running" }),
  archiving: Object.freeze({ label: "归档中", tone: "running" }),
  succeeded: Object.freeze({ label: "已完成", tone: "succeeded" }),
  failed: Object.freeze({ label: "失败", tone: "failed" }),
  expired: Object.freeze({ label: "已过期", tone: "expired" }),
  cancelled: Object.freeze({ label: "已取消", tone: "cancelled" }),
  canceled: Object.freeze({ label: "已取消", tone: "cancelled" })
});

const ACTIVE_STATUSES = new Set(["queued", "submitting", "created", "running", "processing", "archiving"]);
const RETRYABLE_STATUSES = new Set(["failed", "expired", "cancelled", "canceled"]);
const TERMINAL_STATUSES = new Set(["succeeded", "failed", "expired", "cancelled", "canceled"]);
const VIDEO_GENERATION_POLL_MS = 4_000;
const VIDEO_GENERATION_LIST_LIMIT = 60;
const MAX_MEDIA_COUNTS = Object.freeze({ image: 9, video: 3, audio: 3 });
const MAX_TOTAL_MEDIA = 15;

const state = {
  initialized: false,
  visible: false,
  loading: false,
  submitting: false,
  tasks: [],
  total: 0,
  selectedAssets: [],
  pollTimer: 0,
  refreshEpoch: 0,
  actionIds: new Set(),
  hooks: {
    openAssetPicker: openAssetLibraryPicker,
    uploadLocalMedia: null
  }
};

let elements = {};

function initVideoGeneration(options = {}) {
  configureVideoGeneration(options);
  if (state.initialized) return Boolean(elements.view);
  state.initialized = true;
  elements.view = document.querySelector("#videoGenerationView");
  if (!elements.view) return false;

  renderVideoGenerationShell(elements.view);
  elements = {
    ...elements,
    list: elements.view.querySelector("[data-video-generation-list]"),
    empty: elements.view.querySelector("[data-video-generation-empty]"),
    count: elements.view.querySelector("[data-video-generation-count]"),
    search: elements.view.querySelector("[data-video-generation-search]"),
    refresh: elements.view.querySelector("[data-video-generation-refresh]"),
    composer: elements.view.querySelector("[data-video-generation-composer]"),
    prompt: elements.view.querySelector("[data-video-generation-prompt]"),
    model: elements.view.querySelector("[data-video-generation-model]"),
    mode: elements.view.querySelector("[data-video-generation-mode]"),
    ratio: elements.view.querySelector("[data-video-generation-ratio]"),
    resolution: elements.view.querySelector("[data-video-generation-resolution]"),
    duration: elements.view.querySelector("[data-video-generation-duration]"),
    audio: elements.view.querySelector("[data-video-generation-audio]"),
    lastFrame: elements.view.querySelector("[data-video-generation-last-frame]"),
    webSearch: elements.view.querySelector("[data-video-generation-web-search]"),
    submit: elements.view.querySelector("[data-video-generation-submit]"),
    status: elements.view.querySelector("[data-video-generation-status]"),
    capability: elements.view.querySelector("[data-video-generation-capability]"),
    assetButton: elements.view.querySelector("[data-video-generation-assets]"),
    uploadButton: elements.view.querySelector("[data-video-generation-upload]"),
    media: elements.view.querySelector("[data-video-generation-media]")
  };

  elements.refresh?.addEventListener("click", () => refreshVideoGenerations({ announce: true }));
  elements.search?.addEventListener("input", renderVideoGenerationTasks);
  elements.model?.addEventListener("change", updateVideoGenerationCapabilities);
  elements.mode?.addEventListener("change", () => {
    assignAutomaticRoles();
    updateVideoGenerationCapabilities();
    renderSelectedMedia();
  });
  elements.assetButton?.addEventListener("click", selectAssets);
  elements.uploadButton?.addEventListener("click", uploadLocalMedia);
  elements.submit?.addEventListener("click", submitVideoGeneration);
  elements.prompt?.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      submitVideoGeneration();
    }
  });
  document.addEventListener("visibilitychange", handleVisibilityChange);

  updateVideoGenerationCapabilities();
  renderSelectedMedia();
  renderVideoGenerationTasks();
  return true;
}

async function showVideoGeneration(options = {}) {
  if (!initVideoGeneration(options)) return;
  state.visible = true;
  startVideoGenerationPolling();
  if (options.refresh === false && state.tasks.length) {
    renderVideoGenerationTasks();
    return;
  }
  await refreshVideoGenerations();
}

function hideVideoGeneration() {
  state.visible = false;
  stopVideoGenerationPolling();
}

function renderVideoGenerationShell(view) {
  if (view.querySelector("[data-video-generation-root]")) return;
  view.innerHTML = `
    <div class="video-generation" data-video-generation-root>
      <header class="video-generation-header">
        <div class="video-generation-workbench-label">
          <strong>生成工作台</strong>
          <span>提示词、参考素材与参数集中编辑</span>
        </div>
        <div class="video-generation-header-actions">
          <label class="video-generation-search">
            <span class="sr-only">搜索视频任务</span>
            <input type="search" data-video-generation-search placeholder="搜索提示词或任务" autocomplete="off" />
          </label>
          <button class="video-generation-secondary" type="button" data-video-generation-refresh>刷新记录</button>
        </div>
      </header>

      <section class="video-generation-history" aria-labelledby="videoGenerationHistoryTitle">
        <div class="video-generation-history-heading">
          <div>
            <h2 id="videoGenerationHistoryTitle">生成记录</h2>
            <p data-video-generation-count>0 条记录</p>
          </div>
        </div>
        <div class="video-generation-empty" data-video-generation-empty>
          <span aria-hidden="true">▶</span>
          <strong>还没有视频任务</strong>
          <p>在上方描述画面并选择模型，提交后任务会显示在这里。</p>
        </div>
        <div class="video-generation-list" data-video-generation-list aria-live="polite"></div>
      </section>

      <section class="video-generation-composer" data-video-generation-composer aria-label="视频生成编辑器">
        <div class="video-generation-media" data-video-generation-media></div>
        <div class="video-generation-compose-main">
          <textarea data-video-generation-prompt rows="4" maxlength="12000" placeholder="描述你想生成的视频、镜头运动、主体动作和声音…"></textarea>
          <div class="video-generation-source-actions">
            <button class="video-generation-source-button" type="button" data-video-generation-assets>
              <span aria-hidden="true">＋</span>
              从资产库选择
            </button>
            <button class="video-generation-source-button" type="button" data-video-generation-upload>
              上传到资产库
            </button>
          </div>
        </div>

        <div class="video-generation-toolbar">
          <div class="video-generation-controls">
            <label>
              <span>模型</span>
              <select data-video-generation-model>
                <option value="doubao-seedance-2-0-260128">Seedance 2.0</option>
                <option value="doubao-seedance-2-0-fast-260128">Seedance 2.0 Fast</option>
                <option value="doubao-seedance-2-0-mini-260615">Seedance 2.0 Mini</option>
              </select>
            </label>
            <label>
              <span>模式</span>
              <select data-video-generation-mode>
                <option value="text">文生视频</option>
                <option value="first-frame">首帧生视频</option>
                <option value="first-last">首尾帧生视频</option>
                <option value="multimodal">混合参考</option>
                <option value="edit">视频编辑</option>
                <option value="extend">视频延展</option>
              </select>
            </label>
            <label>
              <span>比例</span>
              <select data-video-generation-ratio>
                <option value="adaptive">自适应</option>
                <option value="16:9">16:9</option>
                <option value="9:16">9:16</option>
                <option value="1:1">1:1</option>
                <option value="4:3">4:3</option>
                <option value="3:4">3:4</option>
                <option value="21:9">21:9</option>
              </select>
            </label>
            <label>
              <span>清晰度</span>
              <select data-video-generation-resolution></select>
            </label>
            <label>
              <span>时长</span>
              <select data-video-generation-duration>
                ${Array.from({ length: 12 }, (_, index) => `<option value="${index + 4}">${index + 4} 秒</option>`).join("")}
              </select>
            </label>
            <label class="video-generation-switch">
              <input type="checkbox" data-video-generation-audio checked />
              <span aria-hidden="true"></span>
              生成音频
            </label>
            <label class="video-generation-switch">
              <input type="checkbox" data-video-generation-last-frame />
              <span aria-hidden="true"></span>
              返回尾帧
            </label>
            <label class="video-generation-switch">
              <input type="checkbox" data-video-generation-web-search />
              <span aria-hidden="true"></span>
              联网检索
            </label>
          </div>
          <button class="video-generation-primary" type="button" data-video-generation-submit>生成视频</button>
        </div>
        <div class="video-generation-feedback">
          <p data-video-generation-capability></p>
          <p data-video-generation-status role="status" aria-live="polite">可添加图片、视频和音频；按 Ctrl+Enter 提交任务。</p>
        </div>
      </section>
    </div>
  `;
}

async function refreshVideoGenerations(options = {}) {
  if (!elements.view || state.loading) return;
  state.loading = true;
  const epoch = ++state.refreshEpoch;
  elements.refresh?.classList.add("is-loading");
  if (elements.refresh) {
    elements.refresh.disabled = true;
    elements.refresh.textContent = "刷新中…";
  }
  if (!state.tasks.length) renderLoadingState();
  try {
    const response = await apiJson(`/api/video-generations?limit=${VIDEO_GENERATION_LIST_LIMIT}`);
    if (epoch !== state.refreshEpoch) return;
    state.tasks = normalizeTaskList(response);
    state.total = Number(response?.total ?? state.tasks.length);
    renderVideoGenerationTasks();
    startVideoGenerationPolling();
    if (options.announce) setComposerStatus("视频记录已刷新。");
  } catch (error) {
    if (epoch !== state.refreshEpoch) return;
    renderLoadError(error);
    if (options.announce) setComposerStatus(error.message || "视频记录刷新失败", true);
  } finally {
    if (epoch === state.refreshEpoch) state.loading = false;
    elements.refresh?.classList.remove("is-loading");
    if (elements.refresh) {
      elements.refresh.disabled = false;
      elements.refresh.textContent = "刷新记录";
    }
  }
}

function normalizeTaskList(response) {
  const candidates = Array.isArray(response)
    ? response
    : response?.tasks || response?.items || response?.records || [];
  return candidates.map(normalizeVideoGenerationTask).sort((left, right) => {
    return taskTimestamp(right) - taskTimestamp(left);
  });
}

function normalizeVideoGenerationTask(task = {}) {
  const payload = task.payload && typeof task.payload === "object" ? task.payload : {};
  const params = task.params && typeof task.params === "object" ? task.params : {};
  const output = task.output && typeof task.output === "object" ? task.output : {};
  const status = String(task.status || payload.status || "queued").toLowerCase();
  return {
    ...task,
    id: String(task.id || task.localId || task.taskId || ""),
    localId: String(task.localId || task.id || task.taskId || ""),
    status,
    payload: {
      ...payload,
      prompt: String(payload.prompt ?? task.prompt ?? ""),
      model: String(payload.model ?? task.model ?? ""),
      mode: displayVideoMode(payload.mode ?? task.mode ?? "text"),
      ratio: String(payload.ratio ?? params.ratio ?? task.ratio ?? "adaptive"),
      resolution: String(payload.resolution ?? params.resolution ?? task.resolution ?? "720p"),
      duration: Number(payload.duration ?? params.duration ?? task.duration ?? 0),
      generateAudio: Boolean(payload.generateAudio ?? params.generateAudio ?? task.generateAudio),
      returnLastFrame: Boolean(payload.returnLastFrame ?? params.returnLastFrame ?? task.returnLastFrame)
    },
    output,
    videoUrl: firstUrl(
      task.videoUrl,
      task.storedVideoUrl,
      task.previewUrl,
      task.url,
      output.videoUrl,
      output.storedVideoUrl,
      output.previewUrl
    ),
    posterUrl: firstUrl(task.posterUrl, task.thumbnailUrl, output.posterUrl, output.thumbnailUrl),
    lastFrameUrl: firstUrl(task.lastFrameUrl, output.lastFrameUrl),
    downloadUrl: firstUrl(task.downloadUrl, task.storedVideoUrl, output.downloadUrl, output.storedVideoUrl),
    error: String(task.error || task.errorMessage || output.error || "")
  };
}

function displayVideoMode(mode) {
  const value = String(mode || "text");
  if (value === "first_frame") return "first-frame";
  if (value === "first_last_frame") return "first-last";
  if (value === "reference") return "multimodal";
  return value;
}

function taskTimestamp(task) {
  const value = Date.parse(task.updatedAt || task.createdAt || "");
  return Number.isFinite(value) ? value : 0;
}

function renderLoadingState() {
  if (!elements.list || !elements.empty) return;
  elements.empty.hidden = true;
  const skeletons = Array.from({ length: 2 }, () => {
    const card = document.createElement("article");
    card.className = "video-generation-card is-skeleton";
    card.setAttribute("aria-hidden", "true");
    card.innerHTML = '<div></div><div></div><div></div>';
    return card;
  });
  elements.list.replaceChildren(...skeletons);
}

function renderLoadError(error) {
  if (!elements.list || !elements.empty) return;
  elements.empty.hidden = true;
  const message = document.createElement("div");
  message.className = "video-generation-load-error";
  const strong = document.createElement("strong");
  strong.textContent = "视频记录暂时无法读取";
  const detail = document.createElement("p");
  detail.textContent = error?.message || "请检查网络后重试。";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "video-generation-secondary";
  retry.textContent = "重新加载";
  retry.addEventListener("click", () => refreshVideoGenerations());
  message.append(strong, detail, retry);
  elements.list.replaceChildren(message);
}

function renderVideoGenerationTasks() {
  if (!elements.list || !elements.empty || !elements.count) return;
  const query = String(elements.search?.value || "").trim().toLowerCase();
  const tasks = state.tasks.filter((task) => {
    if (!query) return true;
    return [
      task.id,
      task.status,
      task.payload.prompt,
      task.payload.model,
      task.payload.mode
    ].filter(Boolean).join(" ").toLowerCase().includes(query);
  });
  elements.count.textContent = `${state.total || state.tasks.length} 条记录`;
  elements.empty.hidden = state.loading || Boolean(state.tasks.length);
  if (!state.tasks.length) {
    elements.list.replaceChildren();
    return;
  }
  if (!tasks.length) {
    const empty = document.createElement("p");
    empty.className = "video-generation-filter-empty";
    empty.textContent = "没有符合当前关键词的视频任务。";
    elements.list.replaceChildren(empty);
    return;
  }
  elements.list.replaceChildren(...tasks.map(renderTaskCard));
}

function renderTaskCard(task) {
  const card = document.createElement("article");
  card.className = "video-generation-card";
  card.dataset.taskId = task.id;

  const media = document.createElement("div");
  media.className = "video-generation-result";
  if (task.videoUrl && task.status === "succeeded") {
    const video = document.createElement("video");
    video.src = task.videoUrl;
    video.poster = task.posterUrl || "";
    video.controls = true;
    video.preload = "metadata";
    video.playsInline = true;
    video.setAttribute("aria-label", task.payload.prompt ? `生成视频：${task.payload.prompt}` : "生成视频");
    media.append(video);
  } else {
    const stateBlock = document.createElement("div");
    stateBlock.className = `video-generation-result-state is-${statusMeta(task.status).tone}`;
    const symbol = document.createElement("span");
    symbol.setAttribute("aria-hidden", "true");
    symbol.textContent = task.status === "failed" ? "!" : task.status === "cancelled" || task.status === "canceled" ? "×" : "▶";
    const label = document.createElement("strong");
    label.textContent = resultStateLabel(task.status);
    stateBlock.append(symbol, label);
    if (ACTIVE_STATUSES.has(task.status)) {
      const progress = document.createElement("div");
      progress.className = "video-generation-progress";
      const bar = document.createElement("span");
      const progressValue = Math.max(4, Math.min(100, Number(task.progress || 0)));
      bar.style.setProperty("--video-generation-progress", `${progressValue}%`);
      progress.append(bar);
      stateBlock.append(progress);
    }
    media.append(stateBlock);
  }

  const body = document.createElement("div");
  body.className = "video-generation-card-body";
  const header = document.createElement("header");
  const time = document.createElement("time");
  time.dateTime = task.createdAt || "";
  time.textContent = formatTaskTime(task.createdAt || task.updatedAt);
  const status = document.createElement("span");
  const meta = statusMeta(task.status);
  status.className = `video-generation-status is-${meta.tone}`;
  status.textContent = meta.label;
  header.append(time, status);

  const prompt = document.createElement("p");
  prompt.className = "video-generation-prompt";
  prompt.textContent = task.payload.prompt || "未填写文字描述";

  const badges = document.createElement("div");
  badges.className = "video-generation-badges";
  [
    modelLabel(task.payload.model),
    VIDEO_GENERATION_MODES[task.payload.mode]?.label || task.payload.mode,
    task.payload.ratio,
    task.payload.resolution,
    task.payload.duration ? `${task.payload.duration} 秒` : "",
    task.payload.generateAudio ? "含音频" : "",
    task.payload.returnLastFrame ? "返回尾帧" : ""
  ].filter(Boolean).forEach((text) => {
    const badge = document.createElement("span");
    badge.textContent = text;
    badges.append(badge);
  });

  body.append(header, prompt, badges);
  if (task.error && (task.status === "failed" || task.status === "expired")) {
    const error = document.createElement("p");
    error.className = "video-generation-task-error";
    error.textContent = task.error;
    body.append(error);
  }
  if (task.lastFrameUrl) {
    const lastFrame = document.createElement("a");
    lastFrame.className = "video-generation-last-frame";
    lastFrame.href = task.lastFrameUrl;
    lastFrame.target = "_blank";
    lastFrame.rel = "noopener noreferrer";
    lastFrame.textContent = "查看返回尾帧";
    body.append(lastFrame);
  }

  const actions = renderTaskActions(task);
  body.append(actions);
  card.append(media, body);
  return card;
}

function renderTaskActions(task) {
  const actions = document.createElement("div");
  actions.className = "video-generation-actions";
  if (task.videoUrl && task.status === "succeeded") {
    const open = document.createElement("a");
    open.href = task.videoUrl;
    open.target = "_blank";
    open.rel = "noopener noreferrer";
    open.textContent = "打开视频";
    actions.append(open);
  }
  if (task.downloadUrl && task.status === "succeeded") {
    const download = document.createElement("a");
    download.href = task.downloadUrl;
    download.download = "";
    download.textContent = "下载视频";
    actions.append(download);
  }
  if (ACTIVE_STATUSES.has(task.status)) {
    actions.append(actionButton("取消任务", task, cancelTask, "danger"));
  } else if (RETRYABLE_STATUSES.has(task.status)) {
    actions.append(actionButton("重新生成", task, retryTask, "primary"));
  }
  if (TERMINAL_STATUSES.has(task.status)) {
    actions.append(actionButton("删除记录", task, deleteTask, "danger"));
  }
  return actions;
}

function actionButton(label, task, action, tone) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `video-generation-action is-${tone}`;
  button.textContent = label;
  button.disabled = state.actionIds.has(task.id);
  if (button.disabled) button.textContent = "处理中…";
  button.addEventListener("click", () => runTaskAction(task, action));
  return button;
}

async function runTaskAction(task, action) {
  if (!task.id || state.actionIds.has(task.id)) return;
  state.actionIds.add(task.id);
  renderVideoGenerationTasks();
  try {
    await action(task);
  } catch (error) {
    setComposerStatus(error.message || "任务操作失败", true);
  } finally {
    state.actionIds.delete(task.id);
    renderVideoGenerationTasks();
  }
}

async function cancelTask(task) {
  const response = await apiJson(`/api/video-generations/${encodeURIComponent(task.id)}`, { method: "DELETE" });
  mergeTask(response?.task || response || { ...task, status: "cancelled" });
  setComposerStatus("任务已取消。");
}

async function deleteTask(task) {
  const response = await apiJson(`/api/video-generations/${encodeURIComponent(task.id)}`, { method: "DELETE" });
  if (response?.deleted === true) {
    state.tasks = state.tasks.filter((item) => item.id !== task.id);
    state.total = Math.max(0, state.total - 1);
  } else if (response?.task) {
    mergeTask(response.task);
  } else {
    state.tasks = state.tasks.filter((item) => item.id !== task.id);
    state.total = Math.max(0, state.total - 1);
  }
  renderVideoGenerationTasks();
  setComposerStatus("记录已删除。");
}

async function retryTask(task) {
  const response = await apiJson(`/api/video-generations/${encodeURIComponent(task.id)}/retry`, {
    method: "POST",
    body: {}
  });
  mergeTask(response?.task || response);
  setComposerStatus("任务已重新提交。");
  startVideoGenerationPolling();
}

async function selectAssets() {
  if (typeof state.hooks.openAssetPicker !== "function") {
    setComposerStatus("素材选择器尚未配置，请先前往资产库选择素材。", true);
    return;
  }
  const result = await state.hooks.openAssetPicker({
    context: "video-generation",
    title: "选择视频生成素材",
    max: MAX_TOTAL_MEDIA,
    existing: state.selectedAssets,
    allowedMediaTypes: ["image", "video", "audio"]
  });
  if (!result) return;
  const next = Array.isArray(result.merged) ? result.merged : [];
  const validation = validateMediaCounts(next);
  if (!validation.ok) {
    setComposerStatus(validation.message, true);
    return;
  }
  state.selectedAssets = next.map((asset) => ({
    ...asset,
    mediaType: assetMediaType(asset),
    role: normalizeMediaRole(asset.role, assetMediaType(asset))
  }));
  assignAutomaticRoles();
  renderSelectedMedia();
  setComposerStatus(`已选择 ${state.selectedAssets.length} 项素材。`);
}

async function uploadLocalMedia() {
  if (typeof state.hooks.uploadLocalMedia !== "function") {
    setComposerStatus("请先前往资产库上传素材，上传完成后再从这里选择。", true);
    return;
  }
  try {
    const uploaded = await state.hooks.uploadLocalMedia({
      allowedMediaTypes: ["image", "video", "audio"],
      remaining: Math.max(0, MAX_TOTAL_MEDIA - state.selectedAssets.length)
    });
    if (!Array.isArray(uploaded) || !uploaded.length) return;
    const byId = new Map(state.selectedAssets.map((asset) => [String(asset.id || ""), asset]));
    uploaded.forEach((asset) => {
      if (asset?.id) byId.set(String(asset.id), asset);
    });
    const next = Array.from(byId.values());
    const validation = validateMediaCounts(next);
    if (!validation.ok) {
      setComposerStatus(validation.message, true);
      return;
    }
    state.selectedAssets = next.map((asset) => ({
      ...asset,
      mediaType: assetMediaType(asset),
      role: normalizeMediaRole(asset.role, assetMediaType(asset))
    }));
    assignAutomaticRoles();
    renderSelectedMedia();
    setComposerStatus(`已上传并选择 ${state.selectedAssets.length} 项素材。`);
  } catch (error) {
    setComposerStatus(error.message || "素材上传失败", true);
  }
}

function validateMediaCounts(assets = []) {
  const items = [...assets];
  if (items.length > MAX_TOTAL_MEDIA) {
    return { ok: false, message: `参考素材合计最多 ${MAX_TOTAL_MEDIA} 项。` };
  }
  for (const [mediaType, max] of Object.entries(MAX_MEDIA_COUNTS)) {
    const count = items.filter((item) => itemMediaType(item) === mediaType).length;
    if (count > max) {
      const labels = { image: "图片", video: "视频", audio: "音频" };
      return { ok: false, message: `${labels[mediaType]}最多 ${max} 项。` };
    }
  }
  return { ok: true, message: "" };
}

function renderSelectedMedia() {
  if (!elements.media) return;
  const items = state.selectedAssets.map((asset) => ({ type: "asset", item: asset }));
  elements.media.hidden = !items.length;
  elements.media.replaceChildren(...items.map(renderMediaChip));
}

function renderMediaChip(entry) {
  const item = entry.item;
  const mediaType = itemMediaType(item);
  const card = document.createElement("article");
  card.className = "video-generation-media-item";
  card.dataset.mediaType = mediaType;

  const preview = mediaPreviewElement(entry);
  const copy = document.createElement("div");
  const name = document.createElement("strong");
  name.textContent = item.name || item.originalName || item.file?.name || `${mediaType} 素材`;
  const meta = document.createElement("span");
  meta.textContent = mediaTypeLabel(mediaType);
  copy.append(name, meta);

  const role = document.createElement("select");
  role.className = "video-generation-role";
  role.setAttribute("aria-label", `${name.textContent}的用途`);
  mediaRoleOptions(mediaType).forEach((option) => {
    role.append(new Option(option.label, option.value));
  });
  role.value = normalizeMediaRole(item.role, mediaType);
  role.addEventListener("change", () => {
    item.role = role.value;
  });

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "video-generation-media-remove";
  remove.setAttribute("aria-label", `移除${name.textContent}`);
  remove.textContent = "×";
  remove.addEventListener("click", () => removeMediaEntry(entry));

  card.append(preview, copy, role, remove);
  return card;
}

function mediaPreviewElement(entry) {
  const item = entry.item;
  const mediaType = itemMediaType(item);
  const url = firstUrl(item.thumbnailUrl, item.previewUrl, item.referenceUrl, item.url);
  if (mediaType === "image" && url) {
    const image = document.createElement("img");
    image.src = url;
    image.alt = "";
    image.loading = "lazy";
    return image;
  }
  if (mediaType === "video" && url) {
    const video = document.createElement("video");
    video.src = url;
    video.muted = true;
    video.preload = "metadata";
    video.setAttribute("aria-hidden", "true");
    return video;
  }
  const placeholder = document.createElement("span");
  placeholder.className = "video-generation-media-placeholder";
  placeholder.setAttribute("aria-hidden", "true");
  placeholder.textContent = mediaType === "audio" ? "♪" : mediaType === "video" ? "▶" : "□";
  return placeholder;
}

function removeMediaEntry(entry) {
  state.selectedAssets = state.selectedAssets.filter((item) => item !== entry.item);
  assignAutomaticRoles();
  renderSelectedMedia();
}

function assignAutomaticRoles() {
  const mode = String(elements.mode?.value || "text");
  const items = [...state.selectedAssets];
  items.forEach((item) => {
    const mediaType = itemMediaType(item);
    if (!item.role || item.role === "first_frame" || item.role === "last_frame") {
      item.role = normalizeMediaRole("", mediaType);
    }
  });
  const images = items.filter((item) => itemMediaType(item) === "image");
  if (mode === "first-frame" && images[0]) images[0].role = "first_frame";
  if (mode === "first-last") {
    if (images[0]) images[0].role = "first_frame";
    if (images[1]) images[1].role = "last_frame";
  }
}

function updateVideoGenerationCapabilities() {
  const model = VIDEO_GENERATION_MODELS[elements.model?.value] || Object.values(VIDEO_GENERATION_MODELS)[0];
  const previousResolution = elements.resolution?.value || "720p";
  if (elements.resolution) {
    elements.resolution.replaceChildren(...model.resolutions.map((resolution) => (
      new Option(resolution === "4k" ? "4K" : resolution, resolution)
    )));
    elements.resolution.value = model.resolutions.includes(previousResolution) ? previousResolution : "720p";
  }
  const mode = String(elements.mode?.value || "text");
  if (elements.mode && !model.modes.includes(mode)) elements.mode.value = model.modes[0];
  if (elements.capability) {
    const modeMeta = VIDEO_GENERATION_MODES[elements.mode?.value] || VIDEO_GENERATION_MODES.text;
    const quality = model.resolutions.length > 2 ? "支持 480P–4K" : "支持 480P/720P";
    elements.capability.textContent = `${modeMeta.hint} ${quality}，单次 4–15 秒。`;
  }
}

function readVideoGenerationDraft() {
  return {
    prompt: String(elements.prompt?.value || "").trim(),
    model: String(elements.model?.value || ""),
    mode: String(elements.mode?.value || "text"),
    ratio: String(elements.ratio?.value || "adaptive"),
    resolution: String(elements.resolution?.value || "720p"),
    duration: Number(elements.duration?.value || 4),
    generateAudio: Boolean(elements.audio?.checked),
    returnLastFrame: Boolean(elements.lastFrame?.checked),
    webSearch: Boolean(elements.webSearch?.checked),
    references: state.selectedAssets.map((asset) => ({
      assetId: asset.id,
      mediaType: itemMediaType(asset),
      role: normalizeMediaRole(asset.role, itemMediaType(asset))
    }))
  };
}

function validateVideoGenerationDraft(draft) {
  const model = VIDEO_GENERATION_MODELS[draft.model];
  if (!model) return { ok: false, message: "请选择可用的视频模型。" };
  if (!model.modes.includes(draft.mode)) return { ok: false, message: "当前模型不支持这个生成模式。" };
  if (!model.resolutions.includes(draft.resolution)) return { ok: false, message: "当前模型不支持所选清晰度。" };
  if (!Number.isFinite(draft.duration) || draft.duration < 4 || draft.duration > 15) {
    return { ok: false, message: "视频时长必须在 4–15 秒之间。" };
  }
  if (!draft.prompt) return { ok: false, message: "请先描述想生成的视频。" };
  const allMedia = [...draft.references];
  const mediaValidation = validateMediaCounts(draft.references);
  if (!mediaValidation.ok) return mediaValidation;
  const imageCount = allMedia.filter((item) => item.mediaType === "image").length;
  const videoCount = allMedia.filter((item) => item.mediaType === "video").length;
  const audioCount = allMedia.filter((item) => item.mediaType === "audio").length;
  if (draft.mode === "text" && allMedia.length) {
    return { ok: false, message: "文生视频模式不能添加参考素材。" };
  }
  if (draft.mode === "first-frame" && (imageCount !== 1 || videoCount || audioCount)) {
    return { ok: false, message: "首帧生视频需要且只能使用一张图片，不能混用其他素材。" };
  }
  if (draft.mode === "first-last" && (imageCount !== 2 || videoCount || audioCount)) {
    return { ok: false, message: "首尾帧生视频需要且只能使用两张图片，不能混用其他素材。" };
  }
  if ((draft.mode === "edit" || draft.mode === "extend") && videoCount < 1) {
    return { ok: false, message: `${VIDEO_GENERATION_MODES[draft.mode].label}需要至少一段视频。` };
  }
  if (draft.mode === "multimodal" && !imageCount && !videoCount) {
    return { ok: false, message: audioCount ? "音频不能单独作为混合参考，请再添加图片或视频。" : "混合参考需要添加素材。" };
  }
  return { ok: true, message: "" };
}

async function submitVideoGeneration() {
  if (state.submitting) return;
  const draft = readVideoGenerationDraft();
  const validation = validateVideoGenerationDraft(draft);
  if (!validation.ok) {
    setComposerStatus(validation.message, true);
    return;
  }
  state.submitting = true;
  elements.submit.disabled = true;
  elements.submit.classList.add("is-loading");
  elements.submit.textContent = "正在提交…";
  setComposerStatus("正在创建视频任务…");
  const optimistic = normalizeVideoGenerationTask({
    id: `local-${Date.now()}`,
    localId: `local-${Date.now()}`,
    createdAt: new Date().toISOString(),
    status: "submitting",
    payload: draft
  });
  state.tasks.unshift(optimistic);
  state.total += 1;
  renderVideoGenerationTasks();
  try {
    const response = await apiJson("/api/video-generations", {
      method: "POST",
      body: draft,
      timeoutMs: 60_000
    });
    const created = normalizeVideoGenerationTask(response?.task || response);
    state.tasks = state.tasks.filter((task) => task.id !== optimistic.id);
    mergeTask(created);
    elements.prompt.value = "";
    clearSelectedMedia();
    setComposerStatus("任务已提交，可以继续创建下一条视频。");
    startVideoGenerationPolling();
    window.dispatchEvent(new CustomEvent("video-generation:submitted", { detail: { task: created } }));
  } catch (error) {
    state.tasks = state.tasks.map((task) => task.id === optimistic.id
      ? { ...task, status: "failed", error: error.message || "任务提交失败" }
      : task);
    setComposerStatus(error.message || "视频任务提交失败", true);
    renderVideoGenerationTasks();
  } finally {
    state.submitting = false;
    elements.submit.disabled = false;
    elements.submit.classList.remove("is-loading");
    elements.submit.textContent = "生成视频";
  }
}

function mergeTask(incoming) {
  if (!incoming?.id) return;
  const normalized = normalizeVideoGenerationTask(incoming);
  const index = state.tasks.findIndex((task) => task.id === normalized.id);
  if (index >= 0) {
    state.tasks[index] = normalizeVideoGenerationTask({
      ...state.tasks[index],
      ...normalized,
      payload: { ...state.tasks[index].payload, ...normalized.payload },
      output: { ...state.tasks[index].output, ...normalized.output }
    });
  } else {
    state.tasks.unshift(normalized);
  }
  state.tasks.sort((left, right) => taskTimestamp(right) - taskTimestamp(left));
  renderVideoGenerationTasks();
  window.dispatchEvent(new CustomEvent("video-generation:changed", { detail: { task: normalized } }));
}

function startVideoGenerationPolling() {
  stopVideoGenerationPolling();
  if (!state.visible || document.hidden || !state.tasks.some((task) => ACTIVE_STATUSES.has(task.status))) return;
  state.pollTimer = window.setTimeout(pollActiveVideoGenerations, VIDEO_GENERATION_POLL_MS);
}

function stopVideoGenerationPolling() {
  if (state.pollTimer) window.clearTimeout(state.pollTimer);
  state.pollTimer = 0;
}

async function pollActiveVideoGenerations() {
  stopVideoGenerationPolling();
  if (!state.visible || document.hidden) return;
  const active = state.tasks.filter((task) => task.id && !task.id.startsWith("local-") && ACTIVE_STATUSES.has(task.status));
  await Promise.allSettled(active.map(async (task) => {
    try {
      const response = await apiJson(`/api/video-generations/${encodeURIComponent(task.id)}`, {
        timeoutMs: 20_000
      });
      mergeTask(response?.task || response);
    } catch {
      // A transient polling failure must not replace a valid task with an error.
    }
  }));
  startVideoGenerationPolling();
}

function handleVisibilityChange() {
  if (document.hidden) stopVideoGenerationPolling();
  else if (state.visible) {
    pollActiveVideoGenerations();
  }
}

function clearSelectedMedia() {
  state.selectedAssets = [];
  renderSelectedMedia();
}

function statusMeta(status) {
  return VIDEO_GENERATION_STATUSES[status] || { label: status || "未知状态", tone: "queued" };
}

function resultStateLabel(status) {
  if (status === "failed") return "生成失败";
  if (status === "expired") return "任务已过期";
  if (status === "cancelled" || status === "canceled") return "任务已取消";
  if (status === "archiving") return "正在归档到 COS";
  if (status === "running" || status === "processing") return "正在生成视频";
  return "等待开始生成";
}

function modelLabel(model) {
  return VIDEO_GENERATION_MODELS[model]?.label || model || "Seedance";
}

function formatTaskTime(value) {
  const date = new Date(value || Date.now());
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date).replace(/\//g, "/");
}

function firstUrl(...values) {
  return values.find((value) => typeof value === "string" && /^(?:https?:|\/)/i.test(value.trim())) || "";
}

function itemMediaType(item) {
  return assetMediaType(item);
}

function assetMediaType(asset = {}) {
  const direct = String(asset.mediaType || asset.type || "").toLowerCase();
  if (["image", "video", "audio"].includes(direct)) return direct;
  const mime = String(asset.mimeType || asset.contentType || "").toLowerCase();
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "image";
}

function mediaTypeLabel(mediaType) {
  return ({ image: "图片", video: "视频", audio: "音频" })[mediaType] || "素材";
}

function normalizeMediaRole(role, mediaType = "image") {
  const value = String(role || "reference");
  if (mediaType === "video") return "reference_video";
  if (mediaType === "audio") return "reference_audio";
  if (value === "reference") return "reference_image";
  return ["reference_image", "first_frame", "last_frame"].includes(value) ? value : "reference_image";
}

function mediaRoleOptions(mediaType) {
  if (mediaType === "video") return [{ value: "reference_video", label: "参考视频" }];
  if (mediaType === "audio") return [{ value: "reference_audio", label: "参考音频" }];
  return [
    { value: "reference_image", label: "参考图" },
    { value: "first_frame", label: "首帧" },
    { value: "last_frame", label: "尾帧" }
  ];
}

function configureVideoGeneration(options = {}) {
  if (typeof options.openAssetPicker === "function") {
    state.hooks.openAssetPicker = options.openAssetPicker;
  }
  if (typeof options.uploadLocalMedia === "function") {
    state.hooks.uploadLocalMedia = options.uploadLocalMedia;
  }
}

function setComposerStatus(message, isError = false) {
  if (!elements.status) return;
  elements.status.textContent = message;
  elements.status.classList.toggle("error", Boolean(isError));
}

async function apiJson(url, options = {}) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), Number(options.timeoutMs) || 30_000);
  try {
    const request = {
      method: options.method || "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal
    };
    if (options.form) {
      request.body = options.form;
    } else if (options.body !== undefined) {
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
    if (!response.ok) {
      const error = new Error(data.message || data.error || `请求失败（${response.status}）`);
      error.status = response.status;
      throw error;
    }
    return data;
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("视频生成请求超时，请稍后重试");
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

export {
  VIDEO_GENERATION_MODELS,
  VIDEO_GENERATION_MODES,
  configureVideoGeneration,
  hideVideoGeneration,
  initVideoGeneration,
  normalizeVideoGenerationTask,
  showVideoGeneration,
  validateVideoGenerationDraft
};
