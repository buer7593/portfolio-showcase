import assert from "node:assert/strict";
import test from "node:test";

import {
  createMaskCanvasState,
  maskCanvasPoint,
  recordMaskCanvasSnapshot,
  redoMaskCanvas,
  resizeMaskCanvasState,
  setMaskCanvasBrushSize,
  setMaskCanvasTool,
  setMaskCanvasZoom,
  undoMaskCanvas
} from "../public/mask-canvas-state.js";

test("mask canvas keeps source dimensions and bounded controls", () => {
  const state = createMaskCanvasState({ width: 2048, height: 1024 });
  setMaskCanvasTool(state, "protect");
  setMaskCanvasBrushSize(state, 999);
  setMaskCanvasZoom(state, 0.01);
  assert.deepEqual({ width: state.width, height: state.height, tool: state.tool, brush: state.brushSize, zoom: state.zoom },
    { width: 2048, height: 1024, tool: "protect", brush: 240, zoom: 0.25 });
  assert.deepEqual(maskCanvasPoint({ clientX: 250, clientY: 125 }, { left: 50, top: 25, width: 400, height: 200 }, state),
    { x: 1024, y: 512 });
});

test("mask canvas undo and redo are bounded and reset after resize", () => {
  const state = createMaskCanvasState({ width: 100, height: 100 });
  recordMaskCanvasSnapshot(state, "one", { limit: 2 });
  recordMaskCanvasSnapshot(state, "two", { limit: 2 });
  recordMaskCanvasSnapshot(state, "three", { limit: 2 });
  assert.equal(undoMaskCanvas(state, "current").snapshot, "three");
  assert.equal(redoMaskCanvas(state, "after-undo").snapshot, "current");
  resizeMaskCanvasState(state, { width: 300, height: 200 });
  assert.equal(state.undoStack.length, 0);
  assert.equal(state.redoStack.length, 0);
});
