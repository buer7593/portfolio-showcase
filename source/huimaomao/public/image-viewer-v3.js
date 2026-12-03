import {
  IMAGE_VIEWER_V3_MAX_SCALE,
  IMAGE_VIEWER_V3_MIN_SCALE,
  createImageViewerV3State,
  fitImageViewerV3State,
  panImageViewerV3State,
  resetImageViewerV3State,
  resizeImageViewerV3Viewport,
  zoomImageViewerV3State
} from "./image-viewer-v3-state.js?v=20260805-image-three-tier-safe-relaunch-v1";
import { storedImageFallbackUrl } from "./result-delivery-state.js?v=20261113-history-display-v1";

const STAGE_TAP_MOVE_THRESHOLD = 6;

let controller = null;

function ensureController() {
  if (controller) return controller;
  const root = document.querySelector("#imageViewer");
  if (!root) throw new Error("统一图片查看器未挂载");
  root.classList.add("image-viewer-v3");
  const elements = {
    root,
    stage: root.querySelector("#viewerStage"),
    image: root.querySelector("#viewerImage"),
    status: root.querySelector("#viewerStatus"),
    scale: root.querySelector("#viewerScale"),
    close: root.querySelector("#viewerClose"),
    backdrop: root.querySelector("#viewerBackdrop"),
    zoomOut: root.querySelector("[data-viewer-action='zoom-out']"),
    zoomIn: root.querySelector("[data-viewer-action='zoom-in']"),
    actual: root.querySelector("[data-viewer-action='actual']"),
    fit: root.querySelector("[data-viewer-action='fit']")
  };
  controller = {
    elements,
    state: createImageViewerV3State(),
    requestId: 0,
    visibleUrl: "",
    pointers: new Map(),
    dragPoint: null,
    pinch: null,
    tapGesture: null
  };
  bindViewer(controller);
  return controller;
}

function bindViewer(viewer) {
  const { elements } = viewer;
  elements.close.addEventListener("click", closeUnifiedImageViewer);
  elements.backdrop.addEventListener("click", closeUnifiedImageViewer);
  elements.zoomOut.addEventListener("click", () => stepZoom(viewer, -0.1));
  elements.zoomIn.addEventListener("click", () => stepZoom(viewer, 0.1));
  elements.actual.addEventListener("click", () => setScale(viewer, 1));
  elements.fit.addEventListener("click", () => fitViewer(viewer));
  elements.stage.addEventListener("wheel", (event) => {
    event.preventDefault();
    const rect = elements.stage.getBoundingClientRect();
    const focus = {
      x: event.clientX - (rect.left + rect.width / 2),
      y: event.clientY - (rect.top + rect.height / 2)
    };
    setScale(viewer, viewer.state.scale * (event.deltaY < 0 ? 1.12 : 1 / 1.12), focus);
  }, { passive: false });
  elements.stage.addEventListener("dblclick", (event) => {
    event.preventDefault();
    if (viewer.state.mode === "fit") setScale(viewer, 1);
    else fitViewer(viewer);
  });
  elements.stage.addEventListener("pointerdown", (event) => pointerDown(viewer, event));
  elements.stage.addEventListener("pointermove", (event) => pointerMove(viewer, event));
  elements.stage.addEventListener("pointerup", (event) => pointerUp(viewer, event));
  elements.stage.addEventListener("pointercancel", (event) => pointerUp(viewer, event, true));
  document.addEventListener("keydown", (event) => handleViewerKeydown(viewer, event));
  window.addEventListener("resize", () => {
    if (viewer.elements.root.hidden || !viewer.visibleUrl) return;
    resizeImageViewerV3Viewport(viewer.state, elements.stage.clientWidth, elements.stage.clientHeight);
    renderViewer(viewer);
  });
}

export function openUnifiedImageViewer(request = {}) {
  const viewer = ensureController();
  const requestId = ++viewer.requestId;
  resetImageViewerV3State(viewer.state);
  viewer.visibleUrl = "";
  viewer.pointers.clear();
  viewer.tapGesture = null;
  viewer.elements.image.removeAttribute("src");
  viewer.elements.image.style.opacity = "0";
  viewer.elements.image.style.removeProperty("width");
  viewer.elements.image.style.removeProperty("height");
  viewer.elements.root.hidden = false;
  document.body.classList.add("viewer-open");
  renderViewer(viewer);

  const originalCandidates = viewerOriginalCandidates(request);
  if (!originalCandidates.length) {
    setStatus(viewer, "没有可查看的图片。", true);
    return;
  }
  setStatus(viewer, "正在加载原图…");
  loadDecodedCandidate(originalCandidates)
    .then((result) => {
      if (applyDecodedOriginal(viewer, requestId, result)) setStatus(viewer, "");
    })
    .catch(() => {
      if (requestId !== viewer.requestId || viewer.elements.root.hidden) return;
      setStatus(viewer, "图片加载失败。", true);
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "重试加载原图";
      retry.addEventListener("click", () => openUnifiedImageViewer(request));
      viewer.elements.status.append(retry);
    });
}

export function closeUnifiedImageViewer() {
  if (!controller) return;
  controller.requestId += 1;
  controller.elements.root.hidden = true;
  controller.elements.image.removeAttribute("src");
  controller.elements.image.style.opacity = "0";
  controller.elements.image.style.removeProperty("width");
  controller.elements.image.style.removeProperty("height");
  controller.visibleUrl = "";
  controller.pointers.clear();
  controller.tapGesture = null;
  resetImageViewerV3State(controller.state);
  setStatus(controller, "");
  document.body.classList.remove("viewer-open");
}

export function isUnifiedImageViewerOpen() {
  return Boolean(controller && !controller.elements.root.hidden);
}

export async function loadDecodedCandidate(candidates, { ImageCtor = Image, timeoutMs = 8000 } = {}) {
  let lastError = null;
  for (const source of candidates) {
    try {
      const image = new ImageCtor();
      image.decoding = "async";
      let timer;
      try {
        await Promise.race([
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("图片加载超时")), timeoutMs); }),
          (async () => {
            await new Promise((resolve, reject) => {
              image.addEventListener("load", resolve, { once: true });
              image.addEventListener("error", () => reject(new Error("图片加载失败")), { once: true });
              image.src = source;
              if (image.complete) image.naturalWidth ? resolve() : reject(new Error("图片尺寸无效"));
            });
            if (!image.naturalWidth || !image.naturalHeight) throw new Error("图片尺寸无效");
            if (typeof image.decode === "function") await image.decode();
          })()
        ]);
        return { url: source, width: image.naturalWidth, height: image.naturalHeight };
      } finally { clearTimeout(timer); image.removeAttribute("src"); }
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("没有可用图片候选");
}

function applyDecodedOriginal(viewer, requestId, result) {
  if (requestId !== viewer.requestId || viewer.elements.root.hidden) return false;
  const dimensions = {
    imageWidth: result.width,
    imageHeight: result.height,
    viewportWidth: viewer.elements.stage.clientWidth,
    viewportHeight: viewer.elements.stage.clientHeight
  };
  fitImageViewerV3State(viewer.state, dimensions);
  viewer.visibleUrl = result.url;
  viewer.elements.image.style.width = `${result.width}px`;
  viewer.elements.image.style.height = `${result.height}px`;
  renderViewer(viewer);
  viewer.elements.image.src = result.url;
  viewer.elements.image.style.opacity = "1";
  return true;
}

export function viewerOriginalCandidates(request = {}) {
  if (Array.isArray(request) || typeof request === "string") {
    return unique(request).flatMap((url) => unique([url, storedImageFallbackUrl(url)]));
  }
  return unique(unique(request?.original).flatMap((url) => [url, storedImageFallbackUrl(url)]));
}

function unique(values) {
  const list = Array.isArray(values) ? values : [values];
  return [...new Set(list.map((value) => String(value || "").trim()).filter(Boolean))];
}

function setStatus(viewer, message, isError = false) {
  viewer.elements.status.textContent = message;
  viewer.elements.status.hidden = !message;
  viewer.elements.status.classList.toggle("error", Boolean(isError));
}

function renderViewer(viewer) {
  const { state, elements } = viewer;
  elements.image.style.transform = `translate3d(${state.offsetX}px, ${state.offsetY}px, 0) scale(${state.scale})`;
  elements.scale.textContent = `${Math.round(state.scale * 100)}%`;
  elements.actual.setAttribute("aria-pressed", String(Math.abs(state.scale - 1) < 0.001));
  elements.fit.setAttribute("aria-pressed", String(state.mode === "fit"));
  elements.zoomOut.disabled = state.scale <= IMAGE_VIEWER_V3_MIN_SCALE + 0.001;
  elements.zoomIn.disabled = state.scale >= IMAGE_VIEWER_V3_MAX_SCALE - 0.001;
}

function fitViewer(viewer) {
  if (!viewer.visibleUrl) return;
  fitImageViewerV3State(viewer.state, {
    viewportWidth: viewer.elements.stage.clientWidth,
    viewportHeight: viewer.elements.stage.clientHeight
  });
  renderViewer(viewer);
}

function setScale(viewer, scale, focus = {}) {
  if (!viewer.visibleUrl) return;
  zoomImageViewerV3State(viewer.state, scale, focus);
  renderViewer(viewer);
}

function stepZoom(viewer, amount) {
  setScale(viewer, viewer.state.scale + amount);
}

function pointerDown(viewer, event) {
  if (event.button !== undefined && event.button !== 0) return;
  if (!viewer.pointers.size) {
    viewer.tapGesture = beginImageViewerV3StageTap({
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      targetIsStage: event.target === viewer.elements.stage,
      button: event.button
    });
  }
  viewer.elements.stage.setPointerCapture?.(event.pointerId);
  viewer.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  updateImageViewerV3StageTap(viewer.tapGesture, {
    pointerId: event.pointerId,
    clientX: event.clientX,
    clientY: event.clientY,
    pointerCount: viewer.pointers.size
  });
  if (viewer.pointers.size === 1) {
    viewer.dragPoint = { x: event.clientX, y: event.clientY };
    viewer.pinch = null;
  } else if (viewer.pointers.size === 2) {
    viewer.dragPoint = null;
    viewer.pinch = pinchSnapshot(viewer);
  }
}

function pointerMove(viewer, event) {
  if (!viewer.pointers.has(event.pointerId)) return;
  const previous = viewer.pointers.get(event.pointerId);
  viewer.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  updateImageViewerV3StageTap(viewer.tapGesture, {
    pointerId: event.pointerId,
    clientX: event.clientX,
    clientY: event.clientY,
    pointerCount: viewer.pointers.size
  });
  if (viewer.pointers.size === 1 && viewer.dragPoint) {
    panImageViewerV3State(viewer.state, event.clientX - previous.x, event.clientY - previous.y);
    renderViewer(viewer);
    return;
  }
  if (viewer.pointers.size === 2 && viewer.pinch) {
    const current = pinchSnapshot(viewer);
    const rect = viewer.elements.stage.getBoundingClientRect();
    setScale(viewer, viewer.pinch.scale * (current.distance / Math.max(1, viewer.pinch.distance)), {
      x: current.centerX - (rect.left + rect.width / 2),
      y: current.centerY - (rect.top + rect.height / 2)
    });
    panImageViewerV3State(
      viewer.state,
      current.centerX - viewer.pinch.centerX,
      current.centerY - viewer.pinch.centerY
    );
    viewer.pinch = { ...current, scale: viewer.state.scale };
    renderViewer(viewer);
  }
}

function pointerUp(viewer, event, cancelled = false) {
  const shouldClose = shouldCloseImageViewerV3FromStageTap(viewer.tapGesture, {
    pointerId: event.pointerId,
    pointerCount: viewer.pointers.size,
    cancelled
  });
  viewer.pointers.delete(event.pointerId);
  if (viewer.pointers.size === 1) {
    viewer.dragPoint = { ...[...viewer.pointers.values()][0] };
    viewer.pinch = null;
  } else {
    viewer.dragPoint = null;
    viewer.pinch = null;
  }
  if (viewer.tapGesture?.pointerId === event.pointerId || !viewer.pointers.size) viewer.tapGesture = null;
  if (shouldClose) closeUnifiedImageViewer();
}

export function beginImageViewerV3StageTap({ pointerId, clientX, clientY, targetIsStage, button = 0 } = {}) {
  if (button !== 0) return null;
  return {
    pointerId,
    startX: Number(clientX) || 0,
    startY: Number(clientY) || 0,
    targetIsStage: Boolean(targetIsStage),
    moved: false,
    multiplePointers: false
  };
}

export function updateImageViewerV3StageTap(gesture, { pointerId, clientX, clientY, pointerCount = 1 } = {}) {
  if (!gesture) return null;
  if (pointerCount > 1) gesture.multiplePointers = true;
  if (gesture.pointerId !== pointerId) return gesture;
  const distance = Math.hypot((Number(clientX) || 0) - gesture.startX, (Number(clientY) || 0) - gesture.startY);
  if (distance > STAGE_TAP_MOVE_THRESHOLD) gesture.moved = true;
  return gesture;
}

export function shouldCloseImageViewerV3FromStageTap(gesture, { pointerId, pointerCount = 1, cancelled = false } = {}) {
  return Boolean(gesture && gesture.pointerId === pointerId && gesture.targetIsStage && !gesture.moved
    && !gesture.multiplePointers && pointerCount === 1 && !cancelled);
}

function pinchSnapshot(viewer) {
  const [first, second] = [...viewer.pointers.values()];
  return {
    distance: Math.hypot(second.x - first.x, second.y - first.y),
    centerX: (first.x + second.x) / 2,
    centerY: (first.y + second.y) / 2,
    scale: viewer.state.scale
  };
}

function handleViewerKeydown(viewer, event) {
  if (viewer.elements.root.hidden) return;
  if (event.key === "Escape") closeUnifiedImageViewer();
  else if (event.key === "+" || event.key === "=") stepZoom(viewer, 0.1);
  else if (event.key === "-") stepZoom(viewer, -0.1);
  else if (event.key === "0") setScale(viewer, 1);
  else if (event.key.toLowerCase() === "f") fitViewer(viewer);
  else if (event.key === "ArrowLeft") panImageViewerV3State(viewer.state, -40, 0);
  else if (event.key === "ArrowRight") panImageViewerV3State(viewer.state, 40, 0);
  else if (event.key === "ArrowUp") panImageViewerV3State(viewer.state, 0, -40);
  else if (event.key === "ArrowDown") panImageViewerV3State(viewer.state, 0, 40);
  else return;
  event.preventDefault();
  renderViewer(viewer);
}
