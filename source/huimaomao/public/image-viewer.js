import {
  createImageViewerState,
  fitImageViewerState,
  panImageViewerState,
  resetImageViewerState,
  zoomImageViewerState
} from "./image-viewer-state.js?v=20260801-image-delivery-viewer-v2";

let controller = null;

function ensureController() {
  if (controller) return controller;
  const root = document.querySelector("#imageViewer");
  if (!root) throw new Error("统一图片查看器未挂载");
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
  const state = createImageViewerState();
  const pointers = new Map();
  controller = {
    elements,
    state,
    candidates: [],
    candidateIndex: -1,
    timeout: 0,
    pointers,
    dragPoint: null,
    pinch: null
  };
  bindViewer(controller);
  return controller;
}

function bindViewer(viewer) {
  const { elements } = viewer;
  elements.close.addEventListener("click", closeUnifiedImageViewer);
  elements.backdrop.addEventListener("click", closeUnifiedImageViewer);
  elements.zoomOut.addEventListener("click", () => stepZoom(viewer, -0.25));
  elements.zoomIn.addEventListener("click", () => stepZoom(viewer, 0.25));
  elements.actual.addEventListener("click", () => setScale(viewer, 1));
  elements.fit.addEventListener("click", () => fitViewer(viewer));
  elements.image.addEventListener("load", () => handleImageLoad(viewer));
  elements.image.addEventListener("error", () => loadNextCandidate(viewer, true));
  elements.stage.addEventListener("wheel", (event) => {
    event.preventDefault();
    const rect = elements.stage.getBoundingClientRect();
    const focus = {
      x: event.clientX - (rect.left + rect.width / 2),
      y: event.clientY - (rect.top + rect.height / 2)
    };
    const multiplier = event.deltaY < 0 ? 1.12 : 1 / 1.12;
    setScale(viewer, viewer.state.scale * multiplier, focus);
  }, { passive: false });
  elements.stage.addEventListener("dblclick", (event) => {
    event.preventDefault();
    if (Math.abs(viewer.state.scale - viewer.state.fitScale) < 0.01) setScale(viewer, 1);
    else fitViewer(viewer);
  });
  elements.stage.addEventListener("pointerdown", (event) => pointerDown(viewer, event));
  elements.stage.addEventListener("pointermove", (event) => pointerMove(viewer, event));
  elements.stage.addEventListener("pointerup", (event) => pointerUp(viewer, event));
  elements.stage.addEventListener("pointercancel", (event) => pointerUp(viewer, event));
  document.addEventListener("keydown", (event) => handleViewerKeydown(viewer, event));
  window.addEventListener("resize", () => {
    if (!viewer.elements.root.hidden && viewer.state.mode === "fit") fitViewer(viewer);
  });
}

function handleImageLoad(viewer) {
  clearViewerTimeout(viewer);
  const { image, stage } = viewer.elements;
  fitImageViewerState(viewer.state, {
    imageWidth: image.naturalWidth,
    imageHeight: image.naturalHeight,
    viewportWidth: stage.clientWidth,
    viewportHeight: stage.clientHeight
  });
  renderViewer(viewer);
  setStatus(viewer, viewer.candidateIndex > 0 ? "原图不可用，当前展示派生预览图。" : "");
}

function loadNextCandidate(viewer, fromError = false) {
  clearViewerTimeout(viewer);
  const nextIndex = viewer.candidateIndex + 1;
  if (nextIndex >= viewer.candidates.length) {
    viewer.elements.image.removeAttribute("src");
    setStatus(viewer, "原图和派生预览图均加载失败，请稍后重试。", true);
    return false;
  }
  viewer.candidateIndex = nextIndex;
  viewer.elements.image.removeAttribute("src");
  viewer.elements.image.src = viewer.candidates[nextIndex];
  setStatus(viewer, fromError || nextIndex > 0 ? "原图加载失败，正在尝试派生预览图…" : "正在加载原图…");
  if (/^https?:\/\//i.test(viewer.candidates[nextIndex]) && nextIndex + 1 < viewer.candidates.length) {
    viewer.timeout = window.setTimeout(() => loadNextCandidate(viewer, true), 8000);
  }
  return true;
}

function clearViewerTimeout(viewer) {
  if (viewer.timeout) window.clearTimeout(viewer.timeout);
  viewer.timeout = 0;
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
  elements.actual.setAttribute("aria-pressed", String(Math.abs(state.scale - 1) < 0.01));
  elements.fit.setAttribute("aria-pressed", String(state.mode === "fit"));
}

function fitViewer(viewer) {
  const { image, stage } = viewer.elements;
  if (!image.naturalWidth) return;
  fitImageViewerState(viewer.state, {
    imageWidth: image.naturalWidth,
    imageHeight: image.naturalHeight,
    viewportWidth: stage.clientWidth,
    viewportHeight: stage.clientHeight
  });
  renderViewer(viewer);
}

function setScale(viewer, scale, focus = {}) {
  zoomImageViewerState(viewer.state, scale, focus);
  renderViewer(viewer);
}

function stepZoom(viewer, amount) {
  setScale(viewer, viewer.state.scale + amount);
}

function pointerDown(viewer, event) {
  if (event.button !== undefined && event.button !== 0) return;
  viewer.elements.stage.setPointerCapture?.(event.pointerId);
  viewer.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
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
  if (viewer.pointers.size === 1 && viewer.dragPoint) {
    panImageViewerState(viewer.state, event.clientX - previous.x, event.clientY - previous.y);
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
    panImageViewerState(
      viewer.state,
      current.centerX - viewer.pinch.centerX,
      current.centerY - viewer.pinch.centerY
    );
    viewer.pinch = { ...current, scale: viewer.state.scale };
    renderViewer(viewer);
  }
}

function pointerUp(viewer, event) {
  viewer.pointers.delete(event.pointerId);
  if (viewer.pointers.size === 1) {
    const point = [...viewer.pointers.values()][0];
    viewer.dragPoint = { ...point };
    viewer.pinch = null;
  } else {
    viewer.dragPoint = null;
    viewer.pinch = null;
  }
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
  else if (event.key === "+" || event.key === "=") stepZoom(viewer, 0.25);
  else if (event.key === "-") stepZoom(viewer, -0.25);
  else if (event.key === "0") setScale(viewer, 1);
  else if (event.key.toLowerCase() === "f") fitViewer(viewer);
  else if (event.key === "ArrowLeft") panImageViewerState(viewer.state, -40, 0);
  else if (event.key === "ArrowRight") panImageViewerState(viewer.state, 40, 0);
  else if (event.key === "ArrowUp") panImageViewerState(viewer.state, 0, -40);
  else if (event.key === "ArrowDown") panImageViewerState(viewer.state, 0, 40);
  else return;
  event.preventDefault();
  renderViewer(viewer);
}

export function openUnifiedImageViewer(candidates = []) {
  const viewer = ensureController();
  clearViewerTimeout(viewer);
  resetImageViewerState(viewer.state);
  viewer.candidates = [...new Set((Array.isArray(candidates) ? candidates : [candidates])
    .map((value) => String(value || "").trim())
    .filter(Boolean))];
  viewer.candidateIndex = -1;
  viewer.pointers.clear();
  viewer.elements.image.style.transform = "";
  viewer.elements.image.removeAttribute("src");
  viewer.elements.root.hidden = false;
  document.body.classList.add("viewer-open");
  renderViewer(viewer);
  if (!loadNextCandidate(viewer)) setStatus(viewer, "没有可查看的图片。", true);
}

export function closeUnifiedImageViewer() {
  if (!controller) return;
  clearViewerTimeout(controller);
  controller.elements.root.hidden = true;
  controller.elements.image.removeAttribute("src");
  controller.elements.image.style.transform = "";
  controller.candidates = [];
  controller.candidateIndex = -1;
  controller.pointers.clear();
  resetImageViewerState(controller.state);
  setStatus(controller, "");
  document.body.classList.remove("viewer-open");
}

export function isUnifiedImageViewerOpen() {
  return Boolean(controller && !controller.elements.root.hidden);
}
