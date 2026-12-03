let bootstrappedAuthSession = globalThis.__hmmAuthSessionPromise || null;

export function consumeBootstrappedAuthSession() {
  const promise = bootstrappedAuthSession;
  bootstrappedAuthSession = null;
  try { delete globalThis.__hmmAuthSessionPromise; } catch {}
  return promise;
}

const viewModuleUrls = Object.freeze({
  requirements: "./requirements-view.js?v=20261130-team-pixel-canvas",
  assets: "./asset-library-view.js?v=20261130-team-pixel-canvas",
  picker: "./asset-library-picker.js?v=20261130-team-pixel-canvas"
});
const viewStyles = Object.freeze({
  requirements: ["requirementsStyles", "assetLibraryPickerStyles"],
  assets: ["assetLibraryStyles", "assetLibraryPickerStyles"],
  picker: ["assetLibraryPickerStyles"]
});
const viewModuleCache = new Map();
let requirementAdminAccess = false;
let requirementModule = null;
let requirementInitialized = false;
let assetLibraryInitialized = false;

function ensureViewStyle(id) {
  const link = document.getElementById(id);
  if (!link || link.getAttribute("href")) return Promise.resolve();
  const href = link.dataset.href;
  if (!href) return Promise.resolve();
  return new Promise((resolve, reject) => {
    link.addEventListener("load", resolve, { once: true });
    link.addEventListener("error", () => reject(new Error(`样式加载失败：${href}`)), { once: true });
    link.setAttribute("href", href);
  });
}

function loadViewModule(kind) {
  if (!viewModuleCache.has(kind)) {
    viewModuleCache.set(kind, Promise.all(viewStyles[kind].map(ensureViewStyle)).then(() => import(viewModuleUrls[kind])));
  }
  return viewModuleCache.get(kind).then(module => {
    if (kind === "requirements") {
      requirementModule = module;
      module.setRequirementAdminAccess?.(requirementAdminAccess);
    }
    return module;
  });
}

export function setRequirementAdminAccess(value) {
  requirementAdminAccess = Boolean(value);
  document.querySelectorAll("[data-requirement-admin]").forEach(element => { element.hidden = !requirementAdminAccess; });
  requirementModule?.setRequirementAdminAccess?.(requirementAdminAccess);
}

export function recordRequirementGenerationHistoryId(value) {
  if (requirementModule) requirementModule.recordRequirementGenerationHistoryId(value);
  else void viewModuleCache.get("requirements")?.then(module => module.recordRequirementGenerationHistoryId(value));
}

export async function initRequirementManagement(options) {
  const module = await loadViewModule("requirements");
  if (!requirementInitialized) { requirementInitialized = true; module.initRequirementManagement(options); }
  return module;
}

export async function initAssetLibrary() {
  const module = await loadViewModule("assets");
  if (!assetLibraryInitialized) { assetLibraryInitialized = true; module.initAssetLibrary(); }
  return module;
}

export async function showAssetLibrary(options) {
  return (await initAssetLibrary()).showAssetLibrary(options);
}

export async function saveGeneratedImagesToAssetLibrary(items, options) {
  return (await loadViewModule("assets")).saveGeneratedImagesToAssetLibrary(items, options);
}

export async function uploadAssetFiles(...args) {
  return (await loadViewModule("assets")).uploadAssetFiles(...args);
}

export async function openAssetLibraryPicker(...args) {
  return (await loadViewModule("picker")).openAssetLibraryPicker(...args);
}

// Covers fetch AND response consumption. A timeout is not proof a write failed.
export async function withRequestDeadline(operation, { signal, timeoutMs = 20_000, method = "GET" } = {}) {
  const controller = new AbortController();
  let timer;
  let rejectDeadline;
  const deadline = new Promise((_, reject) => { rejectDeadline = reject; });
  const cancel = () => {
    const reason = signal?.reason || new DOMException("请求已取消", "AbortError");
    controller.abort(reason);
    rejectDeadline(reason);
  };
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  if (!controller.signal.aborted) {
    timer = setTimeout(() => {
      const readOnly = /^(GET|HEAD)$/i.test(method);
      const error = new Error(readOnly
        ? "请求超时，请重试。"
        : "请求超时，操作结果尚未确认，请先核对服务端状态，不要重复提交。");
      error.name = "TimeoutError";
      error.code = "REQUEST_TIMEOUT";
      error.resultUncertain = !readOnly;
      controller.abort(error);
      rejectDeadline(error);
    }, timeoutMs);
  }
  try {
    return await Promise.race([deadline, Promise.resolve().then(() => {
      if (controller.signal.aborted) throw controller.signal.reason;
      return operation(controller.signal);
    })]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

export function isAuthenticationFailure(error) {
  // A forbidden request (403) or a network error does not invalidate a session.
  return Number(error?.statusCode ?? error?.status) === 401;
}

// Each next tick is scheduled after settlement, never alongside an in-flight read.
export function createSingleFlightPoller({ read, onData, onError, interval, visible = () => true }) {
  let enabled = false;
  let timer = null;
  let pending = null;
  let generation = 0;
  const pause = () => { clearTimeout(timer); timer = null; };
  const schedule = () => {
    pause();
    if (enabled && visible()) timer = setTimeout(refresh, interval());
  };
  function refresh() {
    pause();
    if (pending) return pending;
    if (!visible()) return Promise.resolve(false);
    const currentGeneration = generation;
    pending = Promise.resolve().then(read).then(data => {
      if (currentGeneration !== generation) return false;
      onData(data);
      return true;
    }).catch(error => { if (currentGeneration === generation) onError?.(error); return false; }).finally(() => {
      pending = null;
      schedule();
    });
    return pending;
  }
  return {
    refresh,
    start() { enabled = true; return refresh(); },
    pause,
    stop() { enabled = false; generation += 1; pause(); },
    reschedule: schedule
  };
}
