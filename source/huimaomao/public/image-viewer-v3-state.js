export const IMAGE_VIEWER_V3_MIN_SCALE = 0.05;
export const IMAGE_VIEWER_V3_MAX_SCALE = 4;

const EPSILON = 0.001;

export function clampImageViewerV3Scale(value) {
  const scale = Number(value);
  if (!Number.isFinite(scale)) return 1;
  return Math.min(IMAGE_VIEWER_V3_MAX_SCALE, Math.max(IMAGE_VIEWER_V3_MIN_SCALE, scale));
}

export function imageViewerV3FitScale(imageWidth, imageHeight, viewportWidth, viewportHeight) {
  const width = positive(imageWidth);
  const height = positive(imageHeight);
  const availableWidth = positive(viewportWidth);
  const availableHeight = positive(viewportHeight);
  return clampImageViewerV3Scale(Math.min(1, availableWidth / width, availableHeight / height));
}

export function createImageViewerV3State() {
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

export function resetImageViewerV3State(state) {
  Object.assign(state, createImageViewerV3State());
  return state;
}

export function constrainImageViewerV3Pan(state) {
  const overflowX = Math.max(0, (positive(state.imageWidth) * state.scale - positive(state.viewportWidth)) / 2);
  const overflowY = Math.max(0, (positive(state.imageHeight) * state.scale - positive(state.viewportHeight)) / 2);
  state.offsetX = Math.min(overflowX, Math.max(-overflowX, finite(state.offsetX)));
  state.offsetY = Math.min(overflowY, Math.max(-overflowY, finite(state.offsetY)));
  return state;
}

export function fitImageViewerV3State(state, dimensions = {}) {
  assignDimensions(state, dimensions);
  state.fitScale = imageViewerV3FitScale(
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

export function replaceImageViewerV3Source(state, dimensions = {}) {
  const previousWidth = positive(state.imageWidth);
  const previousScale = clampImageViewerV3Scale(state.scale);
  const wasFit = state.mode === "fit";
  assignDimensions(state, dimensions);
  state.fitScale = imageViewerV3FitScale(
    state.imageWidth,
    state.imageHeight,
    state.viewportWidth,
    state.viewportHeight
  );
  if (wasFit) {
    state.scale = state.fitScale;
    state.offsetX = 0;
    state.offsetY = 0;
  } else {
    const previousRenderedWidth = previousWidth * previousScale;
    state.scale = clampImageViewerV3Scale(previousRenderedWidth / state.imageWidth);
  }
  return constrainImageViewerV3Pan(state);
}

export function resizeImageViewerV3Viewport(state, viewportWidth, viewportHeight) {
  const wasFit = state.mode === "fit";
  state.viewportWidth = positive(viewportWidth);
  state.viewportHeight = positive(viewportHeight);
  state.fitScale = imageViewerV3FitScale(
    state.imageWidth,
    state.imageHeight,
    state.viewportWidth,
    state.viewportHeight
  );
  if (wasFit) {
    state.scale = state.fitScale;
    state.offsetX = 0;
    state.offsetY = 0;
  }
  return constrainImageViewerV3Pan(state);
}

export function zoomImageViewerV3State(state, nextScale, focus = {}) {
  const scale = clampImageViewerV3Scale(nextScale);
  const previous = clampImageViewerV3Scale(state.scale);
  const ratio = scale / previous;
  const focusX = finite(focus.x);
  const focusY = finite(focus.y);
  state.offsetX = focusX - (focusX - finite(state.offsetX)) * ratio;
  state.offsetY = focusY - (focusY - finite(state.offsetY)) * ratio;
  state.scale = scale;
  state.mode = Math.abs(scale - state.fitScale) < EPSILON ? "fit" : "manual";
  return constrainImageViewerV3Pan(state);
}

export function panImageViewerV3State(state, deltaX, deltaY) {
  state.offsetX = finite(state.offsetX) + finite(deltaX);
  state.offsetY = finite(state.offsetY) + finite(deltaY);
  state.mode = "manual";
  return constrainImageViewerV3Pan(state);
}

function assignDimensions(state, dimensions) {
  state.imageWidth = positive(dimensions.imageWidth ?? state.imageWidth);
  state.imageHeight = positive(dimensions.imageHeight ?? state.imageHeight);
  state.viewportWidth = positive(dimensions.viewportWidth ?? state.viewportWidth);
  state.viewportHeight = positive(dimensions.viewportHeight ?? state.viewportHeight);
}

function positive(value) {
  return Math.max(1, Number(value) || 1);
}

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}
