let activeBatchId = null;
let activeBatchName = "";
let batches = [];
let activeItems = [];
let batchSelectionToken = 0;
let batchMutationGeneration = 0;
let activeBatchMutation = null;
const dirtyItems = new Set();
let currentRoute = { view: "workspace", projectId: null, platformView: null, status: null };
let lastAcceptedHash = "#workspace";
let pendingWorkspaceIntent = null;
let activeDashboardDays = 7;
let uiMessageTimer = null;

const $ = (id) => document.getElementById(id);
const NO_BATCH_REASON = "请先导入需求表或从左侧选择批次，之后才能添加附件、整理待确认点和导出确认稿。";

function log(message) {
  const serialized = typeof message === "string" ? message : JSON.stringify(message, null, 2);
  const text = serialized === undefined ? String(message) : serialized;
  const current = $("log").textContent;
  const previous = current === "等待操作。" ? "" : current;
  $("log").textContent = `[${new Date().toLocaleTimeString()}] ${text}\n\n${previous}`;
}

async function api(path, payload) {
  const hasPayload = payload !== undefined;
  const options = hasPayload
    ? { method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(payload) }
    : {};
  let responseLogged = false;

  try {
    const resp = await fetch(path, options);
    const raw = await resp.text();
    const contentType = resp.headers.get("content-type") || "";
    const isJson = /^(application\/json|application\/[\w.+-]+\+json)(?:;|$)/i.test(contentType.trim());
    if (!isJson) {
      log({ api: path, status: resp.status, contentType, response: raw });
      responseLogged = true;
      const error = new Error(`接口 ${path} 响应不是有效的 JSON（Content-Type：${contentType || "缺失"}）`);
      error.details = { status: resp.status, contentType, raw };
      throw error;
    }

    let data;
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch (_error) {
      log({ api: path, status: resp.status, contentType, response: raw });
      responseLogged = true;
      const error = new Error(`接口 ${path} 响应不是有效的 JSON`);
      error.details = { status: resp.status, contentType, raw };
      throw error;
    }

    log({ api: path, status: resp.status, response: data });
    responseLogged = true;

    if (!resp.ok || data.ok === false) {
      const error = new Error(data.error || `请求失败：${resp.status}`);
      error.details = data;
      throw error;
    }
    validateApiResponse(path, data);
    return data;
  } catch (error) {
    if (!responseLogged) {
      log({ api: path, error: errorMessage(error) });
    }
    throw error;
  }
}

function contractError(path, message, data) {
  const error = new Error(`接口 ${path} 响应格式错误：${message}`);
  error.details = data;
  return error;
}

function validateApiResponse(path, data) {
  const endpoint = path.split("?")[0];
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw contractError(endpoint, "应返回 JSON 对象", data);
  }

  if (endpoint === "/api/health") {
    if (data.ok !== true || typeof data.workspaceRoot !== "string") {
      throw contractError(endpoint, "缺少 ok=true 或 workspaceRoot", data);
    }
  } else if (endpoint === "/api/batches") {
    if (!Array.isArray(data.batches)) throw contractError(endpoint, "缺少 batches 数组", data);
  } else if (endpoint === "/api/requirements" || endpoint === "/api/requirements/analyze") {
    if (!Array.isArray(data.items)) throw contractError(endpoint, "缺少 items 数组", data);
  } else if (endpoint === "/api/requirements/update") {
    if (!Number.isInteger(Number(data.id)) || !Number.isInteger(Number(data.batchId)) || typeof data.status !== "string") {
      throw contractError(endpoint, "缺少需求项 id、batchId 或 status", data);
    }
  } else if (endpoint === "/api/export/confirmation") {
    if (!Number.isInteger(Number(data.batchId)) || typeof data.markdownPath !== "string" || typeof data.jsonPath !== "string") {
      throw contractError(endpoint, "缺少 batchId、markdownPath 或 jsonPath", data);
    }
  } else if (endpoint === "/api/import/table") {
    if (!data.batch || !Number.isInteger(Number(data.batch.id)) || !Number.isInteger(Number(data.itemCount))) {
      throw contractError(endpoint, "缺少 batch 或 itemCount", data);
    }
  } else if (endpoint === "/api/import/attachments") {
    if (!Number.isInteger(Number(data.id)) || typeof data.originalName !== "string") {
      throw contractError(endpoint, "缺少附件 id 或 originalName", data);
    }
  }
}

function setBusy(button, busy, busyText = "处理中…") {
  if (!button) return false;

  if (busy) {
    if (button.dataset.busy === "true") return false;

    const label = button.querySelector("[data-busy-label]") || (button.childElementCount === 0 ? button : null);
    button.dataset.busy = "true";
    button.dataset.disabledBeforeBusy = button.disabled ? "true" : "false";
    button.dataset.hadAriaLabel = button.hasAttribute("aria-label") ? "true" : "false";
    button.dataset.ariaLabelBeforeBusy = button.getAttribute("aria-label") || "";
    if (label && busyText) {
      button.dataset.textBeforeBusy = label.textContent;
      label.textContent = busyText;
    }
    if (busyText) button.setAttribute("aria-label", busyText);
    button.disabled = true;
    button.classList.add("is-busy");
    button.setAttribute("aria-busy", "true");
    return true;
  }

  if (button.dataset.busy !== "true") return false;

  const label = button.querySelector("[data-busy-label]") || (button.childElementCount === 0 ? button : null);
  if (label && Object.prototype.hasOwnProperty.call(button.dataset, "textBeforeBusy")) {
    label.textContent = button.dataset.textBeforeBusy;
  }
  if (button.dataset.hadAriaLabel === "true") {
    button.setAttribute("aria-label", button.dataset.ariaLabelBeforeBusy);
  } else {
    button.removeAttribute("aria-label");
  }
  button.disabled = button.dataset.disabledBeforeBusy === "true";
  button.classList.remove("is-busy");
  button.removeAttribute("aria-busy");
  delete button.dataset.busy;
  delete button.dataset.disabledBeforeBusy;
  delete button.dataset.hadAriaLabel;
  delete button.dataset.ariaLabelBeforeBusy;
  delete button.dataset.textBeforeBusy;
  return true;
}

function showMessage(message, type = "info") {
  const region = $("uiMessage");
  const text = String(message || "").trim();
  region.textContent = text;
  region.className = `ui-message global-message ${type}`;
  region.hidden = !text;
  region.setAttribute("role", type === "error" ? "alert" : "status");
  region.setAttribute("aria-live", type === "error" ? "assertive" : "polite");
  if (uiMessageTimer) window.clearTimeout(uiMessageTimer);
  if (text && type !== "error") {
    uiMessageTimer = window.setTimeout(() => {
      if (region.textContent === text) region.hidden = true;
    }, type === "success" ? 3500 : 5000);
  }
}

function setFieldError(input, message) {
  if (!input) return;
  const error = input.id ? $(`${input.id}Error`) : null;
  const text = String(message || "").trim();

  if (text) {
    input.setAttribute("aria-invalid", "true");
    if (error) {
      error.textContent = text;
      error.hidden = false;
    }
    input.focus({ preventScroll: false });
  } else {
    input.removeAttribute("aria-invalid");
    if (error) {
      error.textContent = "";
      error.hidden = true;
    }
  }
}

function setPrimaryAction(stage) {
  const actions = {
    import: $("importBtn"),
    review: $("analyzeBtn"),
    export: $("exportBtn"),
  };
  const primaryStage = Object.prototype.hasOwnProperty.call(actions, stage) ? stage : "import";

  Object.entries(actions).forEach(([name, button]) => {
    if (!button) return;
    const isPrimary = name === primaryStage;
    button.classList.toggle("primary", isPrimary);
    button.classList.toggle("secondary", !isPrimary);
  });
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error || "未知错误");
}

async function performAction(button, busyText, action, options = {}) {
  const focusedBefore = document.activeElement;
  if (!setBusy(button, true, busyText)) return null;

  try {
    return await action();
  } catch (error) {
    const prefix = options.failurePrefix || "操作失败";
    log({ action: prefix, error: errorMessage(error), details: error.details || null });
    if (typeof options.onError === "function") options.onError(error);
    showMessage(`${prefix}：${errorMessage(error)}`, "error");
    return null;
  } finally {
    if (typeof options.onFinally === "function") options.onFinally();
    setBusy(button, false);
    updateBatchActions();
    if (
      focusedBefore
      && focusedBefore.isConnected
      && (document.activeElement === document.body || document.activeElement === null)
    ) {
      focusedBefore.focus({ preventScroll: true });
    }
  }
}

function guardUnsavedChanges(action = "继续操作") {
  if (dirtyItems.size === 0) return true;

  const firstDirtyId = dirtyItems.values().next().value;
  const row = [...document.querySelectorAll("#itemsBody tr[data-item-id]")]
    .find((candidate) => candidate.dataset.itemId === String(firstDirtyId));
  const field = row?.querySelector('[data-field][data-dirty="true"]') || row?.querySelector("[data-field]");
  showMessage(`存在未保存的需求项，请先保存后再${action}。`, "error");
  if (field) field.focus({ preventScroll: false });
  return false;
}

function parseHashRoute(hash = window.location.hash) {
  const raw = (hash || "#workspace").replace(/^#/, "");
  const [name, query = ""] = raw.split("?");
  if (name === "batches") {
    const status = new URLSearchParams(query).get("status") === "pending" ? "pending" : null;
    return { view: "batches", projectId: null, platformView: null, scope: null, iterationId: null, status };
  }
  const parts = name.split("/");
  if (parts[0] === "project" || parts[0] === "dashboard") {
    const projectId = parts[0] === "project" && Number(parts[1]) > 0 ? Number(parts[1]) : null;
    const iterationScope = parts[0] === "project" && parts[2] === "iteration";
    const iterationId = iterationScope && Number(parts[3]) > 0 ? Number(parts[3]) : null;
    const requestedView = parts[0] === "project"
      ? (iterationScope ? (parts[4] || "overview") : (parts[2] || "overview"))
      : (parts[1] || "overview");
    const aliases = { decompose: "requirements", approval: "quality" };
    const platformView = aliases[requestedView] || requestedView || "overview";
    const allowedViews = new Set(["overview", "requirements", "schedule", "work-items", "quality", "reports", "memory", "settings", "board", "gantt"]);
    return {
      view: "project", projectId,
      platformView: allowedViews.has(platformView) ? platformView : "overview",
      scope: iterationScope && iterationId ? "iteration" : "project",
      iterationId,
      status: null,
    };
  }
  return { view: "workspace", projectId: null, platformView: null, scope: null, iterationId: null, status: null };
}

function canonicalHash(route) {
  if (route.view === "workspace") return "#workspace";
  if (route.view === "project") {
    if (route.scope === "iteration" && route.projectId && route.iterationId) {
      return `#project/${route.projectId}/iteration/${route.iterationId}/${route.platformView || "overview"}`;
    }
    return route.projectId
      ? `#project/${route.projectId}/${route.platformView || "overview"}`
      : `#dashboard/${route.platformView || "overview"}`;
  }
  return route.status === "pending" ? "#batches?status=pending" : "#batches";
}

function setSidebarOpen(open) {
  const sidebar = $("appSidebar");
  const toggles = [$("mobileNavToggle"), $("tapdNavToggle")].filter(Boolean);
  const backdrop = $("sidebarBackdrop");
  sidebar.classList.toggle("open", open);
  toggles.forEach((toggle) => {
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "关闭项目菜单" : "打开项目菜单");
  });
  backdrop.hidden = !open;
}

function updateRouteChrome(route) {
  $("workspaceView").hidden = route.view !== "workspace";
  $("dashboardView").hidden = route.view !== "project";
  $("batchesView").hidden = route.view !== "batches";
  document.querySelectorAll("[data-route]").forEach((link) => {
    const active = link.dataset.route === route.view
      && (route.view !== "project" || link.dataset.platformView === route.platformView);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  document.body.classList.toggle("workspace-mode", route.view === "workspace");
  setSidebarOpen(false);
}

async function loadDashboard(days = activeDashboardDays, force = false) {
  activeDashboardDays = days;
  try {
    return await window.ArtWorkflowDashboard.load({ days, request: api, force });
  } catch (error) {
    log({ action: "仪表盘加载失败", error: errorMessage(error), details: error.details || null });
    return null;
  }
}

async function applyRoute(route) {
  const targetHash = canonicalHash(route);
  const leavingBatches = currentRoute.view === "batches" && route.view !== "batches";
  const changingBatchFilter = (
    currentRoute.view === "batches"
    && route.view === "batches"
    && currentRoute.status !== route.status
  );
  if (leavingBatches && !guardUnsavedChanges("离开需求批次")) {
    history.replaceState(null, "", lastAcceptedHash);
    return false;
  }
  if (changingBatchFilter && !guardUnsavedChanges("切换需求筛选")) {
    history.replaceState(null, "", lastAcceptedHash);
    return false;
  }

  currentRoute = route;
  lastAcceptedHash = targetHash;
  if (window.location.hash !== targetHash) history.replaceState(null, "", targetHash);
  updateRouteChrome(route);
  if (route.view === "workspace") {
    await window.ResearchPlatform?.loadWorkspace();
  } else if (route.view === "project") {
    const projectId = await window.ResearchPlatform?.openProject(
      route.projectId, route.platformView,
      { updateHash: false, focusHeading: false, keepScroll: true, scope: route.scope, iterationId: route.iterationId },
    );
    if (!route.projectId && projectId) {
      route.projectId = projectId;
      currentRoute.projectId = projectId;
      lastAcceptedHash = canonicalHash(route);
      history.replaceState(null, "", lastAcceptedHash);
    }
    if (route.scope !== "iteration" && route.platformView === "overview") await loadDashboard(activeDashboardDays);
  } else {
    applyPendingFilter();
    await consumeWorkspaceIntent();
  }
  return true;
}

async function handleHashChange() {
  await applyRoute(parseHashRoute());
}

function navigateToWorkspace(options = {}) {
  pendingWorkspaceIntent = {
    batchId: Number.isInteger(Number(options.batchId)) && Number(options.batchId) > 0
      ? Number(options.batchId)
      : null,
    focusImport: options.focusImport === true,
    pendingOnly: options.pendingOnly === true,
  };
  const hash = pendingWorkspaceIntent.pendingOnly ? "#batches?status=pending" : "#batches";
  if (window.location.hash === hash) void applyRoute(parseHashRoute(hash));
  else window.location.hash = hash;
}

async function consumeWorkspaceIntent() {
  const intent = pendingWorkspaceIntent;
  pendingWorkspaceIntent = null;
  if (!intent) return;
  if (intent.batchId) {
    const batch = batches.find((entry) => Number(entry.id) === intent.batchId);
    if (!batch) {
      showMessage("记录已不存在", "error");
      window.ArtWorkflowDashboard.markStale();
      return;
    }
    await selectBatch(batch.id, batch.projectName);
  }
  applyPendingFilter();
  if (intent.focusImport) {
    requestAnimationFrame(() => $("tablePath")?.focus({ preventScroll: false }));
  }
}

function applyPendingFilter() {
  const pendingOnly = currentRoute.view === "batches" && currentRoute.status === "pending";
  let visible = 0;
  document.querySelectorAll("#itemsBody tr[data-item-id]").forEach((row) => {
    const status = row.querySelector('[data-field="status"]')?.value || "";
    row.hidden = pendingOnly && !["草稿", "待确认"].includes(status);
    if (!row.hidden) visible += 1;
  });
  if (activeItems.length > 0 && visible > 0) {
    $("requirementsTableWrap").hidden = false;
    $("emptyState").hidden = true;
  }
  if (pendingOnly && activeItems.length > 0 && visible === 0) {
    $("requirementsTableWrap").hidden = true;
    $("emptyState").hidden = false;
    setEmptyState("当前批次没有待处理需求", "可切换到“需求批次”查看全部需求项。");
  }
}

function markDashboardStale() {
  window.ArtWorkflowDashboard?.markStale();
}

function startBatchMutation(label) {
  if (activeBatchMutation) {
    showMessage(`当前批次正在处理“${activeBatchMutation.label}”，请稍后再试。`, "info");
    return null;
  }

  const mutation = {
    batchId: activeBatchId,
    selectionToken: batchSelectionToken,
    generation: ++batchMutationGeneration,
    label,
  };
  activeBatchMutation = mutation;
  return mutation;
}

function finishBatchMutation(mutation) {
  if (activeBatchMutation?.generation === mutation?.generation) activeBatchMutation = null;
}

function isCurrentBatchMutation(mutation) {
  return Boolean(
    mutation
    && mutation.batchId === activeBatchId
    && mutation.selectionToken === batchSelectionToken
    && mutation.generation === batchMutationGeneration
  );
}

function updateSummary(items) {
  const list = Array.isArray(items) ? items : [];
  $("summaryTotal").textContent = String(list.length);
  $("summaryPending").textContent = String(list.filter((item) => ["草稿", "待确认"].includes(item.status)).length);
  $("summaryConfirmed").textContent = String(list.filter((item) => item.status === "已确认").length);
  $("summaryExported").textContent = String(list.filter((item) => item.status === "已导出").length);
}

function updateWorkflow(items) {
  const list = Array.isArray(items) ? items : [];
  let states;

  if (!activeBatchId) {
    states = { import: "current", review: "pending", export: "pending" };
  } else if (list.length > 0 && list.every((item) => item.status === "已导出")) {
    states = { import: "completed", review: "completed", export: "completed" };
  } else if (list.length > 0 && list.every((item) => ["已确认", "已导出"].includes(item.status))) {
    states = { import: "completed", review: "completed", export: "current" };
  } else {
    states = { import: "completed", review: "current", export: "pending" };
  }

  Object.entries(states).forEach(([name, state]) => {
    const step = document.querySelector(`[data-step="${name}"]`);
    if (!step) return;
    step.classList.toggle("current", state === "current");
    step.classList.toggle("completed", state === "completed");
    if (state === "current") step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
    const stateText = step.querySelector(".step-state");
    if (stateText) stateText.textContent = state === "completed" ? "已完成" : state === "current" ? "当前" : "待开始";
  });

  const primaryStage = states.review === "current" ? "review" : states.export === "current" ? "export" : "import";
  setPrimaryAction(primaryStage);
}

function updateBatchActions() {
  const hasBatch = Number.isInteger(activeBatchId) && activeBatchId > 0;
  const actions = [$("attachBtn"), $("analyzeBtn"), $("exportBtn")];

  actions.forEach((button) => {
    if (!button) return;
    if (button.dataset.busy !== "true") button.disabled = !hasBatch;
    button.title = hasBatch ? "" : NO_BATCH_REASON;
  });

  const attachmentHelp = $("attachmentPathHelp");
  attachmentHelp.textContent = hasBatch
    ? `附件会保存到“${activeBatchName}”批次工作区。`
    : "请先选择批次；附件会保存到该批次工作区。";
}

function setEmptyState(title, description) {
  const empty = $("emptyState");
  const heading = empty.querySelector("h3");
  const paragraph = empty.querySelector("p");
  if (heading) heading.textContent = title;
  if (paragraph) paragraph.textContent = description;
}

function resetActiveBatch() {
  batchSelectionToken += 1;
  activeBatchId = null;
  activeBatchName = "";
  $("activeBatch").textContent = "未选择批次";
  $("activeBatchTop").textContent = "未选择批次";
  $("batchSource").textContent = NO_BATCH_REASON;
  $("exportResult").hidden = true;
  renderItems([]);
  markSelectedBatch();
  updateBatchActions();
}

function batchFileName(path) {
  return String(path || "").split(/[\\/]/).filter(Boolean).pop() || "";
}

function formatBatchDate(value) {
  if (!value) return "";
  const date = new Date(String(value).replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit" }).format(date);
}

function markSelectedBatch() {
  document.querySelectorAll(".batch-item[data-batch-id]").forEach((button) => {
    const selected = Number(button.dataset.batchId) === activeBatchId;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-current", selected ? "true" : "false");
  });
}

function renderBatches() {
  const list = $("batchList");
  const query = $("batchSearch").value.trim().toLowerCase();
  const visible = batches.filter((batch) => {
    if (!query) return true;
    const searchable = [batch.id, `#${batch.id}`, batch.projectName, batch.sourceFile].join(" ").toLowerCase();
    return searchable.includes(query);
  });

  list.replaceChildren();
  visible.forEach((batch) => {
    const button = document.createElement("button");
    const name = document.createElement("span");
    const date = document.createElement("span");
    const meta = document.createElement("span");

    button.type = "button";
    button.className = "batch-item";
    button.dataset.batchId = String(batch.id);
    button.title = `打开批次 #${batch.id} ${batch.projectName || "未命名项目"}`;

    name.className = "batch-name";
    name.dataset.busyLabel = "";
    name.textContent = batch.projectName || "未命名项目";
    date.className = "batch-date";
    date.textContent = `#${batch.id}${batch.updatedAt ? ` · ${formatBatchDate(batch.updatedAt)}` : ""}`;
    meta.className = "batch-meta";
    meta.textContent = batch.sourceFile ? `来源：${batchFileName(batch.sourceFile)}` : "未记录来源文件";

    button.append(name, date, meta);
    button.onclick = () => {
      void performAction(button, "加载中…", async () => {
        const selected = await selectBatch(batch.id, batch.projectName);
        if (selected) showMessage(`已打开批次 #${batch.id}：${batch.projectName || "未命名项目"}`, "success");
      }, { failurePrefix: `批次 #${batch.id} 加载失败` });
    };
    list.appendChild(button);
  });

  markSelectedBatch();
  $("batchListEmpty").hidden = visible.length > 0;
  $("batchListEmpty").textContent = batches.length === 0 ? "暂无需求批次。" : "没有匹配的批次。";
}

async function refreshBatches() {
  const data = await api("/api/batches");
  batches = data.batches;

  const selected = batches.find((batch) => Number(batch.id) === activeBatchId);
  if (activeBatchId && !selected) resetActiveBatch();
  if (selected) {
    activeBatchName = selected.projectName || "未命名项目";
    updateActiveBatchHeading(selected);
  }

  renderBatches();

  if (!activeBatchId && batches[0]) {
    await selectBatch(batches[0].id, batches[0].projectName);
  } else if (!activeBatchId) {
    resetActiveBatch();
  }
  return data;
}

function updateActiveBatchHeading(batch) {
  const name = batch.projectName || activeBatchName || "未命名项目";
  activeBatchName = name;
  $("activeBatch").textContent = `${name} · 批次 #${activeBatchId}`;
  $("activeBatchTop").textContent = `#${activeBatchId} ${name}`;
  $("batchSource").textContent = batch.sourceFile
    ? `来源：${batch.sourceFile}`
    : "该批次未记录来源文件。";
  updateBatchActions();
}

async function selectBatch(batchId, projectName = "") {
  const id = Number(batchId);
  if (!Number.isInteger(id) || id <= 0) throw new Error("批次编号无效");
  if (!guardUnsavedChanges(id === activeBatchId ? "重新加载批次" : "切换批次")) return false;

  const batch = batches.find((entry) => Number(entry.id) === id) || { id, projectName };
  const selectionToken = ++batchSelectionToken;
  let data;
  try {
    data = await api(`/api/requirements?batchId=${id}`);
  } catch (error) {
    if (selectionToken !== batchSelectionToken) return false;
    throw error;
  }
  if (selectionToken !== batchSelectionToken) {
    log({ action: "忽略过期批次响应", batchId: id, selectionToken });
    return false;
  }
  if (dirtyItems.size > 0 && !guardUnsavedChanges("切换批次")) return false;

  activeBatchId = id;
  activeBatchName = projectName || batch.projectName || "未命名项目";
  batch.projectName = activeBatchName;
  updateActiveBatchHeading(batch);
  markSelectedBatch();
  $("exportResult").hidden = true;
  renderItems(data.items);
  return true;
}

async function refreshItems(
  batchId = activeBatchId,
  selectionToken = batchSelectionToken,
  mutationGeneration = null,
) {
  const requestedBatchId = Number(batchId);
  if (!Number.isInteger(requestedBatchId) || requestedBatchId <= 0) {
    return { items: [], applied: false };
  }
  const data = await api(`/api/requirements?batchId=${requestedBatchId}`);
  const selectionIsCurrent = requestedBatchId === activeBatchId && selectionToken === batchSelectionToken;
  const mutationIsCurrent = mutationGeneration === null || mutationGeneration === batchMutationGeneration;
  if (!selectionIsCurrent || !mutationIsCurrent) {
    log({
      action: "忽略非当前批次或世代的需求响应",
      requestedBatchId,
      activeBatchId,
      selectionToken,
      batchSelectionToken,
      mutationGeneration,
      batchMutationGeneration,
    });
    return { ...data, applied: false };
  }
  renderItems(data.items);
  return { ...data, applied: true };
}

function renderItems(items) {
  activeItems = Array.isArray(items) ? items : [];
  dirtyItems.clear();
  const body = $("itemsBody");
  body.replaceChildren();
  activeItems.forEach((item) => body.appendChild(itemRow(item)));

  const hasItems = activeItems.length > 0;
  $("requirementsTableWrap").hidden = !hasItems;
  $("emptyState").hidden = hasItems;
  if (!hasItems && activeBatchId) {
    setEmptyState("当前批次暂无需求项", "可以重新导入需求表，或检查该批次的原始数据。");
  } else if (!hasItems) {
    setEmptyState("选择一个批次开始整理", "导入新需求表，或从批次导航中打开已有项目。");
  }

  updateSummary(activeItems);
  updateWorkflow(activeItems);
  updateBatchActions();
  applyPendingFilter();
}

function statusClass(status) {
  return {
    "草稿": "status-draft",
    "待确认": "status-pending",
    "已确认": "status-confirmed",
    "已导出": "status-exported",
  }[status] || "status-draft";
}

function updateStatusClass(select) {
  select.classList.remove("status-draft", "status-pending", "status-confirmed", "status-exported");
  select.classList.add(statusClass(select.value));
}

function itemRow(item) {
  const tr = document.createElement("tr");
  tr.dataset.itemId = String(item.id);
  tr.innerHTML = `
    <td data-label="ID">${escapeHtml(item.id)}</td>
    <td data-label="状态">
      <select class="status-select ${statusClass(item.status)}" data-field="status" aria-label="需求项 ${escapeAttr(item.id)} 的状态">
        ${["草稿", "待确认", "已确认", "已导出"].map((status) => `<option ${status === item.status ? "selected" : ""}>${status}</option>`).join("")}
      </select>
    </td>
    <td data-label="类型"><input data-field="requirementType" aria-label="需求项 ${escapeAttr(item.id)} 的类型" value="${escapeAttr(item.requirementType)}"></td>
    <td data-label="标题"><textarea data-field="title" aria-label="需求项 ${escapeAttr(item.id)} 的标题">${escapeHtml(item.title)}</textarea></td>
    <td data-label="目标效果"><textarea data-field="targetEffect" aria-label="需求项 ${escapeAttr(item.id)} 的目标效果">${escapeHtml(item.targetEffect)}</textarea></td>
    <td data-label="负责人"><input data-field="owner" aria-label="需求项 ${escapeAttr(item.id)} 的负责人" value="${escapeAttr(item.owner)}"></td>
    <td data-label="待确认"><textarea data-field="questions" aria-label="需求项 ${escapeAttr(item.id)} 的待确认点">${escapeHtml(item.questions)}</textarea></td>
    <td data-label="操作" class="save-cell">
      <button class="button secondary" type="button">保存</button>
      <span class="row-feedback" role="status" aria-live="polite"></span>
    </td>
  `;

  const saveButton = tr.querySelector("button");
  const feedback = tr.querySelector(".row-feedback");
  const statusSelect = tr.querySelector('[data-field="status"]');
  const fields = [...tr.querySelectorAll("[data-field]")];

  statusSelect.addEventListener("change", () => updateStatusClass(statusSelect));
  fields.forEach((field) => {
    const markDirty = () => {
      field.dataset.dirty = "true";
      tr.dataset.dirty = "true";
      dirtyItems.add(String(item.id));
      feedback.textContent = "未保存";
      feedback.classList.remove("error");
      feedback.classList.add("dirty");
    };
    field.addEventListener(field.tagName === "SELECT" ? "change" : "input", markDirty);
  });

  saveButton.onclick = () => {
    if (saveButton.dataset.busy === "true") return;
    const mutation = startBatchMutation(`保存需求项 #${item.id}`);
    if (!mutation) return;
    const patch = {};
    fields.forEach((field) => { patch[field.dataset.field] = field.value; });
    const disabledBeforeSave = fields.map((field) => field.disabled);
    fields.forEach((field) => { field.disabled = true; });
    feedback.textContent = "";
    feedback.classList.remove("dirty", "error");

    void performAction(saveButton, "保存中…", async () => {
      const saved = await api("/api/requirements/update", { id: item.id, patch });
      if (!isCurrentBatchMutation(mutation)) {
        log({ action: "忽略过期需求项保存响应", itemId: item.id, mutation });
        feedback.textContent = "未保存";
        feedback.classList.add("dirty");
        return;
      }
      const index = activeItems.findIndex((entry) => Number(entry.id) === Number(item.id));
      if (index >= 0) activeItems[index] = saved;
      dirtyItems.delete(String(item.id));
      delete tr.dataset.dirty;
      fields.forEach((field) => { delete field.dataset.dirty; });
      updateStatusClass(statusSelect);
      updateSummary(activeItems);
      updateWorkflow(activeItems);
      markDashboardStale();
      applyPendingFilter();
      feedback.textContent = "已保存";
      showMessage(`需求项 #${item.id} 已保存。`, "success");
    }, {
      failurePrefix: `需求项 #${item.id} 保存失败`,
      onError: () => {
        feedback.textContent = "保存失败，请重试";
        feedback.classList.remove("dirty");
        feedback.classList.add("error");
      },
      onFinally: () => {
        fields.forEach((field, index) => { field.disabled = disabledBeforeSave[index]; });
        finishBatchMutation(mutation);
      },
    });
  };
  return tr;
}

function escapeHtml(text) {
  return String(text ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeAttr(text) {
  return escapeHtml(text).replaceAll('"', "&quot;");
}

async function checkHealth() {
  return api("/api/health");
}

async function refreshBatchList() {
  return performAction($("refreshBtn"), "刷新中…", async () => {
    const data = await refreshBatches();
    if (activeBatchId) {
      showMessage(`批次列表已刷新，共 ${batches.length} 个批次。`, "success");
    } else {
      showMessage(NO_BATCH_REASON, "info");
    }
    return data;
  }, { failurePrefix: "批次列表刷新失败" });
}

function importTable() {
  if (!guardUnsavedChanges("导入新表")) return;
  const input = $("tablePath");
  const path = input.value.trim();
  setFieldError(input, "");
  if (!path) {
    const message = "请填写服务器可访问的需求表路径。";
    setFieldError(input, message);
    showMessage(message, "error");
    input.focus();
    return;
  }

  void performAction($("importBtn"), "导入中…", async () => {
    const data = await api("/api/import/table", { path });
    markDashboardStale();
    const batch = data.batch;
    batches = [batch, ...batches.filter((entry) => Number(entry.id) !== Number(batch.id))];
    renderBatches();
    let selected;
    try {
      selected = await selectBatch(batch.id, batch.projectName);
    } catch (error) {
      log({ action: `已导入批次 #${batch.id}，后续加载失败`, error: errorMessage(error) });
      showMessage(`已导入批次 #${batch.id}，但加载失败，请刷新重试。`, "error");
      return;
    }
    if (!selected) {
      showMessage(`已导入批次 #${batch.id}，但未自动打开，请从批次列表重试。`, "info");
      return;
    }
    showMessage(`已导入批次 #${batch.id}“${batch.projectName || "未命名项目"}”，共 ${data.itemCount} 条需求。`, "success");
  }, {
    failurePrefix: "需求表导入失败",
    onError: (error) => setFieldError(input, errorMessage(error)),
  });
}

function importAttachment() {
  if (!activeBatchId) {
    showMessage(NO_BATCH_REASON, "error");
    return;
  }
  const input = $("attachmentPath");
  const path = input.value.trim();
  setFieldError(input, "");
  if (!path) {
    const message = "请填写附件路径。";
    setFieldError(input, message);
    showMessage(message, "error");
    input.focus();
    return;
  }

  void performAction($("attachBtn"), "添加中…", async () => {
    const attachment = await api("/api/import/attachments", { batchId: activeBatchId, path });
    markDashboardStale();
    showMessage(`附件“${attachment.originalName || batchFileName(path)}”已添加。`, "success");
  }, {
    failurePrefix: "附件添加失败",
    onError: (error) => setFieldError(input, errorMessage(error)),
  });
}

function analyzeRequirements() {
  if (!activeBatchId) {
    showMessage(NO_BATCH_REASON, "error");
    return;
  }
  const mutation = startBatchMutation("整理待确认点");
  if (!mutation) return;
  if (!guardUnsavedChanges("整理待确认点")) {
    finishBatchMutation(mutation);
    return;
  }
  const batchId = mutation.batchId;
  void performAction($("analyzeBtn"), "整理中…", async () => {
    const data = await api("/api/requirements/analyze", { batchId });
    markDashboardStale();
    if (!isCurrentBatchMutation(mutation)) {
      log({ action: "忽略非当前批次或世代的整理响应", batchId, activeBatchId, mutation });
      showMessage(`批次 #${batchId} 已整理，但当前批次已切换，未覆盖当前表格。`, "info");
      return;
    }
    if (dirtyItems.size > 0) {
      log({ action: "整理期间出现未保存编辑，未应用响应", batchId });
      guardUnsavedChanges("应用整理结果");
      return;
    }
    renderItems(data.items);
    showMessage(`批次 #${batchId} 已整理，请检查待确认点。`, "success");
  }, {
    failurePrefix: "需求整理失败",
    onFinally: () => finishBatchMutation(mutation),
  });
}

function showExportResult(data) {
  const markdownName = batchFileName(data.markdownPath);
  const jsonName = batchFileName(data.jsonPath);
  $("exportSummary").textContent = `已生成 ${markdownName || "Markdown 文件"} 和 ${jsonName || "JSON 文件"}。`;
  $("markdownPath").textContent = `Markdown：${markdownName || "未返回文件名"} ｜ ${data.markdownPath || "未返回路径"}`;
  $("jsonPath").textContent = `JSON：${jsonName || "未返回文件名"} ｜ ${data.jsonPath || "未返回路径"}`;
  $("markdownPath").title = data.markdownPath || "";
  $("jsonPath").title = data.jsonPath || "";
  $("exportResult").hidden = false;
}

function exportConfirmation() {
  if (!activeBatchId) {
    showMessage(NO_BATCH_REASON, "error");
    return;
  }
  const mutation = startBatchMutation("导出确认稿");
  if (!mutation) return;
  if (!guardUnsavedChanges("导出确认稿")) {
    finishBatchMutation(mutation);
    return;
  }
  const batchId = mutation.batchId;
  void performAction($("exportBtn"), "导出中…", async () => {
    const data = await api("/api/export/confirmation", { batchId });
    markDashboardStale();
    if (!isCurrentBatchMutation(mutation)) {
      log({ action: "旧批次或世代确认稿已导出", batchId, activeBatchId, mutation, response: data });
      showMessage(`批次 #${batchId} 已导出，但当前批次已切换，结果未显示在当前批次。`, "info");
      return;
    }
    showExportResult(data);
    if (dirtyItems.size > 0) {
      log({ action: "导出期间出现未保存编辑，跳过列表刷新", batchId });
      showMessage(`批次 #${batchId} 已导出；为保留未保存编辑，需求列表未刷新。`, "info");
      return;
    }
    try {
      const refreshed = await refreshItems(batchId, mutation.selectionToken, mutation.generation);
      if (refreshed.applied) {
        showMessage(`确认稿已导出：${batchFileName(data.markdownPath)}、${batchFileName(data.jsonPath)}`, "success");
      } else {
        $("exportResult").hidden = true;
        showMessage(`批次 #${batchId} 已导出，但当前批次已切换，结果未显示在当前批次。`, "info");
      }
    } catch (error) {
      log({ action: "导出后刷新需求项失败", error: errorMessage(error) });
      showMessage(`确认稿已导出，但需求列表刷新失败：${errorMessage(error)}`, "error");
    }
  }, {
    failurePrefix: "确认稿导出失败",
    onFinally: () => finishBatchMutation(mutation),
  });
}

async function copyDiagnostics() {
  return performAction($("copyDiagnostics"), "复制中…", async () => {
    await navigator.clipboard.writeText($("log").textContent);
    showMessage("诊断信息已复制到剪贴板。", "success");
  }, { failurePrefix: "诊断信息复制失败" });
}

function clearDiagnostics() {
  $("log").textContent = "";
  showMessage("诊断信息已清空。", "info");
}

async function openDashboardBatch(batchId, pendingOnly = false) {
  const id = Number(batchId);
  if (!Number.isInteger(id) || id <= 0) return;
  let batch = batches.find((entry) => Number(entry.id) === id);
  if (!batch) {
    try {
      await refreshBatches();
    } catch (error) {
      log({ action: "打开仪表盘批次前刷新失败", error: errorMessage(error) });
    }
    batch = batches.find((entry) => Number(entry.id) === id);
  }
  if (!batch) {
    showMessage("记录已不存在", "error");
    markDashboardStale();
    await loadDashboard(activeDashboardDays, true);
    return;
  }
  navigateToWorkspace({ batchId: id, pendingOnly });
}

async function handleDashboardAction(event) {
  const button = event.target.closest("[data-dashboard-action]");
  if (!button || button.disabled) return;
  const action = button.dataset.dashboardAction;
  if (action === "import") {
    navigateToWorkspace({ focusImport: true });
  } else if (action === "open-batches") {
    navigateToWorkspace();
  } else if (action === "open-pending") {
    await openDashboardBatch(button.dataset.batchId, true);
  } else if (action === "open-recent" || action === "open-batch") {
    await openDashboardBatch(button.dataset.batchId, false);
  } else if (action === "retry") {
    await loadDashboard(activeDashboardDays, true);
  }
}

async function initialize() {
  const route = parseHashRoute();
  const initialHash = canonicalHash(route);
  currentRoute = route;
  lastAcceptedHash = initialHash;
  history.replaceState(null, "", initialHash);
  updateRouteChrome(route);
  if (route.view === "project") {
    const projectId = await window.ResearchPlatform?.openProject(
      route.projectId, route.platformView,
      { updateHash: false, focusHeading: false, keepScroll: true, instant: true, scope: route.scope, iterationId: route.iterationId },
    );
    if (!route.projectId && projectId) {
      route.projectId = projectId;
      currentRoute.projectId = projectId;
      lastAcceptedHash = canonicalHash(route);
      history.replaceState(null, "", lastAcceptedHash);
    }
  } else if (route.view === "workspace") {
    await window.ResearchPlatform?.loadWorkspace();
  }

  const operations = [checkHealth(), refreshBatches()];
  if (route.view === "project" && route.scope !== "iteration" && route.platformView === "overview") operations.push(loadDashboard(7));
  const results = await Promise.allSettled(operations);
  results.forEach((result, index) => {
    if (result.status !== "rejected") return;
    const label = index === 1 ? "批次列表初始化失败" : "页面初始化失败";
    log({ action: label, error: errorMessage(result.reason) });
    if (index === 1) showMessage(`${label}：${errorMessage(result.reason)}`, "error");
  });
  if (route.view === "batches") applyPendingFilter();
  updateBatchActions();
}

function bind() {
  $("refreshBtn").onclick = () => { void refreshBatchList(); };
  $("importBtn").onclick = importTable;
  $("attachBtn").onclick = importAttachment;
  $("analyzeBtn").onclick = analyzeRequirements;
  $("exportBtn").onclick = exportConfirmation;
  $("copyDiagnostics").onclick = () => { void copyDiagnostics(); };
  $("clearDiagnostics").onclick = clearDiagnostics;
  $("batchSearch").addEventListener("input", renderBatches);
  $("tablePath").addEventListener("input", () => setFieldError($("tablePath"), ""));
  $("attachmentPath").addEventListener("input", () => setFieldError($("attachmentPath"), ""));
  $("dashboardView").addEventListener("click", (event) => { void handleDashboardAction(event); });
  $("dashboardRefreshBtn").onclick = () => {
    void performAction(
      $("dashboardRefreshBtn"),
      "刷新中…",
      () => loadDashboard(activeDashboardDays, true),
      { failurePrefix: "仪表盘刷新失败" },
    );
  };
  document.querySelectorAll("[data-dashboard-days]").forEach((button) => {
    button.onclick = () => { void loadDashboard(Number(button.dataset.dashboardDays), true); };
  });
  $("mobileNavToggle").onclick = () => setSidebarOpen(!$("appSidebar").classList.contains("open"));
  $("tapdNavToggle").onclick = () => setSidebarOpen(!$("appSidebar").classList.contains("open"));
  $("sidebarClose").onclick = () => setSidebarOpen(false);
  $("sidebarBackdrop").onclick = () => setSidebarOpen(false);
  $("sidebarProjectList").addEventListener("click", (event) => {
    if (event.target.closest("[data-sidebar-project]")) setSidebarOpen(false);
  });
  $("sidebarSettingsLink").addEventListener("click", () => setSidebarOpen(false));
  window.addEventListener("hashchange", () => { void handleHashChange(); });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setSidebarOpen(false);
  });
  window.addEventListener("beforeunload", (event) => {
    if (dirtyItems.size === 0) return;
    event.preventDefault();
    event.returnValue = "";
  });

  resetActiveBatch();
  void initialize();
}

bind();
