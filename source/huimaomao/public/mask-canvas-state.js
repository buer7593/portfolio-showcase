const MASK_TOOLS = new Set(["redraw", "protect"]);

export function createMaskCanvasState({ width = 0, height = 0 } = {}) {
  return {
    width: positiveInteger(width),
    height: positiveInteger(height),
    tool: "redraw",
    brushSize: 48,
    zoom: 1,
    undoStack: [],
    redoStack: []
  };
}

export function resizeMaskCanvasState(state, { width, height } = {}) {
  state.width = positiveInteger(width);
  state.height = positiveInteger(height);
  state.undoStack = [];
  state.redoStack = [];
  return state;
}

export function setMaskCanvasTool(state, tool) {
  state.tool = MASK_TOOLS.has(tool) ? tool : "redraw";
  return state;
}

export function setMaskCanvasBrushSize(state, value) {
  state.brushSize = Math.max(4, Math.min(240, Number(value) || 48));
  return state;
}

export function setMaskCanvasZoom(state, value) {
  state.zoom = Math.max(0.25, Math.min(4, Number(value) || 1));
  return state;
}

export function recordMaskCanvasSnapshot(state, snapshot, { limit = 20 } = {}) {
  if (!snapshot) return state;
  state.undoStack.push(snapshot);
  if (state.undoStack.length > limit) state.undoStack.splice(0, state.undoStack.length - limit);
  state.redoStack = [];
  return state;
}

export function undoMaskCanvas(state, currentSnapshot) {
  if (!state.undoStack.length) return { snapshot: null, state };
  if (currentSnapshot) state.redoStack.push(currentSnapshot);
  return { snapshot: state.undoStack.pop(), state };
}

export function redoMaskCanvas(state, currentSnapshot) {
  if (!state.redoStack.length) return { snapshot: null, state };
  if (currentSnapshot) state.undoStack.push(currentSnapshot);
  return { snapshot: state.redoStack.pop(), state };
}

export function maskCanvasPoint({ clientX, clientY } = {}, rect = {}, state = {}) {
  const width = Number(state.width) || 0;
  const height = Number(state.height) || 0;
  const rectWidth = Number(rect.width) || 0;
  const rectHeight = Number(rect.height) || 0;
  if (!width || !height || !rectWidth || !rectHeight) return null;
  return {
    x: Math.max(0, Math.min(width, ((Number(clientX) || 0) - (Number(rect.left) || 0)) * width / rectWidth)),
    y: Math.max(0, Math.min(height, ((Number(clientY) || 0) - (Number(rect.top) || 0)) * height / rectHeight))
  };
}

function positiveInteger(value) {
  return Math.max(0, Math.floor(Number(value) || 0));
}
