export const IMAGE_VIEWER_MIN_SCALE = 0.25;
export const IMAGE_VIEWER_MAX_SCALE = 4;

export function clampImageViewerScale(value) {
  const scale = Number(value);
  if (!Number.isFinite(scale)) return 1;
  return Math.min(IMAGE_VIEWER_MAX_SCALE, Math.max(IMAGE_VIEWER_MIN_SCALE, scale));
}

export function imageViewerFitScale(imageWidth, imageHeight, viewportWidth, viewportHeight) {
  const width = Math.max(1, Number(imageWidth) || 1);
  const height = Math.max(1, Number(imageHeight) || 1);
  const availableWidth = Math.max(1, Number(viewportWidth) || 1);
  const availableHeight = Math.max(1, Number(viewportHeight) || 1);
  return clampImageViewerScale(Math.min(1, availableWidth / width, availableHeight / height));
}

export function createImageViewerState() {
  return {
    imageWidth: 1,
    imageHeight: 1,
    viewportWidth: 1,
    viewportHeight: 1,
    scale: 1,
    fitScale: 1,
    offsetX: 0,
    offsetY: 0,
    mode: "fit"
  };
}

export function resetImageViewerState(state) {
  Object.assign(state, createImageViewerState());
  return state;
}

export function constrainImageViewerPan(state) {
  const overflowX = Math.max(0, (state.imageWidth * state.scale - state.viewportWidth) / 2);
  const overflowY = Math.max(0, (state.imageHeight * state.scale - state.viewportHeight) / 2);
  state.offsetX = Math.min(overflowX, Math.max(-overflowX, Number(state.offsetX) || 0));
  state.offsetY = Math.min(overflowY, Math.max(-overflowY, Number(state.offsetY) || 0));
  return state;
}

export function fitImageViewerState(state, dimensions = {}) {
  state.imageWidth = Math.max(1, Number(dimensions.imageWidth ?? state.imageWidth) || 1);
  state.imageHeight = Math.max(1, Number(dimensions.imageHeight ?? state.imageHeight) || 1);
  state.viewportWidth = Math.max(1, Number(dimensions.viewportWidth ?? state.viewportWidth) || 1);
  state.viewportHeight = Math.max(1, Number(dimensions.viewportHeight ?? state.viewportHeight) || 1);
  state.fitScale = imageViewerFitScale(
    state.imageWidth,
    state.imageHeight,
    state.viewportWidth,
    state.viewportHeight
  );
  state.scale = state.fitScale;
  state.offsetX = 0;
  state.offsetY = 0;
  state.mode = "fit";
  return state;
}

export function zoomImageViewerState(state, nextScale, focus = {}) {
  const scale = clampImageViewerScale(nextScale);
  const previous = state.scale || 1;
  const ratio = scale / previous;
  const focusX = Number(focus.x) || 0;
  const focusY = Number(focus.y) || 0;
  state.offsetX = focusX - (focusX - state.offsetX) * ratio;
  state.offsetY = focusY - (focusY - state.offsetY) * ratio;
  state.scale = scale;
  state.mode = Math.abs(scale - state.fitScale) < 0.001 ? "fit" : "manual";
  return constrainImageViewerPan(state);
}

export function panImageViewerState(state, deltaX, deltaY) {
  state.offsetX += Number(deltaX) || 0;
  state.offsetY += Number(deltaY) || 0;
  state.mode = "manual";
  return constrainImageViewerPan(state);
}
