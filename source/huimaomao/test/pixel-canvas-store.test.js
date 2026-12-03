import assert from "node:assert/strict";
import test from "node:test";
import { createCreativeProjectStore } from "../creative-project-store.js";
import { normalizePixelCanvasDocument } from "../pixel-canvas-document.js";

const draft = { launchId: "pixel-phase-one", blank: true, creationMode: "image" };
const shape = (id, type = "frame", extra = {}) => ({ id, type, x: 12, y: 14, width: 400, height: 240, ...extra });

async function withStore(t) {
  const store = createCreativeProjectStore({ dbPath: ":memory:" });
  await store.init();
  t.after(() => store.close());
  return store;
}

test("pixel canvases retain project association, origin and initial reference IDs", async (t) => {
  const store = await withStore(t);
  const input = {
    ...draft,
    title: "灵感试稿",
    attachmentAssetIds: ["reference / 1"],
    pixelCanvas: { assetProjectId: "group-2", source: { type: "inspiration", id: 7, prompt: "试稿提示词" } }
  };
  const result = store.launch("owner", input);
  assert.equal(result.project.title, "灵感试稿");
  assert.equal(result.project.assetProjectId, result.project.id);
  assert.equal(result.project.pixelCanvas.assetProjectId, "group-2");
  assert.equal(result.pixelCanvas.document.prompt, "试稿提示词");
  assert.equal(result.pixelCanvas.document.layers[0].url, "/api/asset-library/media?id=reference%20%2F%201&variant=preview");
  assert.equal(store.list("owner")[0].pixelCanvas.source.id, "7");
  assert.equal(store.launch("owner", input).project.id, result.project.id);
  assert.throws(() => store.launch("owner", { ...input, title: "另一个画布" }), { code: "IDEMPOTENCY_CONFLICT" });
  assert.throws(() => store.get("another-owner", result.project.id), { code: "PROJECT_NOT_FOUND" });
});

test("pixel saves protect concurrent changes and leave the legacy graph revision independent", async (t) => {
  const store = await withStore(t);
  const result = store.launch("owner", draft);
  assert.equal(result.pixelCanvas, undefined);
  const projectId = result.project.id;
  const first = {
    revision: 0,
    document: { layers: [shape("container"), shape("image", "image", { assetId: "asset", parentId: "container", url: "https://invalid.example/input.png" })] }
  };
  const saved = store.updatePixelCanvas("owner", projectId, first);
  assert.equal(saved.canvas.revision, result.canvas.revision);
  assert.equal(saved.pixelCanvas.revision, 1);
  assert.equal(saved.pixelCanvas.assetProjectId, null);
  assert.equal(saved.pixelCanvas.document.layers[1].url, "/api/asset-library/media?id=asset&variant=preview");
  const retried = store.updatePixelCanvas("owner", projectId, first);
  assert.equal(retried.project.revision, saved.project.revision);
  assert.throws(() => store.updatePixelCanvas("owner", projectId, { ...first, document: { layers: [] } }), { code: "PIXEL_CANVAS_REVISION_CONFLICT" });
  const updatedGraph = store.updateCanvas("owner", projectId, { expectedRevision: saved.canvas.revision, nodes: [], edges: [], viewport: { x: 5, y: 6, zoom: 1.5 } });
  assert.equal(updatedGraph.pixelCanvas.revision, 1);
  assert.deepEqual(updatedGraph.pixelCanvas.document, saved.pixelCanvas.document);
});

test("pixel validation rejects cycles, missing assets and crops outside the image", () => {
  for (const layers of [
    [shape("same"), shape("same")],
    [shape("a", "frame", { parentId: "b" }), shape("b", "group", { parentId: "a" })],
    [shape("empty", "image")],
    [shape("outside", "image", { assetId: "image", crop: { x: 0.6, y: 0, width: 0.5, height: 0.2 } })]
  ]) {
    assert.throws(() => normalizePixelCanvasDocument({ layers }), { code: "PIXEL_CANVAS_INVALID" });
  }
});

test("changing the destination keeps the source and image graph and observes the pixel revision", async (t) => {
  const store = await withStore(t);
  const result = store.launch("owner", { ...draft, pixelCanvas: { source: { type: "inspiration", id: "source", prompt: "保留" } } });
  const { document, revision } = result.pixelCanvas;
  const updated = store.updatePixelCanvas("owner", result.project.id, { revision, document, assetProjectId: "destination" });
  assert.equal(updated.pixelCanvas.assetProjectId, "destination");
  assert.equal(updated.project.pixelCanvas.assetProjectId, "destination");
  assert.equal(updated.pixelCanvas.source.id, "source");
  assert.deepEqual(updated.pixelCanvas.document, document);
  assert.throws(() => store.updatePixelCanvas("owner", result.project.id, { revision, document, assetProjectId: null }), { code: "PIXEL_CANVAS_REVISION_CONFLICT" });
  assert.equal(store.updatePixelCanvas("owner", result.project.id, { revision: updated.pixelCanvas.revision, document, assetProjectId: null }).pixelCanvas.assetProjectId, null);
});

test("scoped project lists separate unfiled canvases and legacy projects", async (t) => {
  const store = await withStore(t);
  const legacy = store.launch("owner", { ...draft, launchId: "legacy" });
  const unfiled = store.launch("owner", { ...draft, launchId: "unfiled", pixelCanvas: {} });
  const bound = store.launch("owner", { ...draft, launchId: "bound", pixelCanvas: { assetProjectId: "team-library" } });
  store.launch("other", { ...draft, launchId: "other", pixelCanvas: { assetProjectId: "team-library" } });
  const result = (options) => new Set(store.list("owner", options).map((project) => project.id));
  assert.deepEqual(result(), new Set([legacy.project.id, unfiled.project.id, bound.project.id]));
  assert.deepEqual(result({ pixelOnly: true }), new Set([unfiled.project.id, bound.project.id]));
  assert.deepEqual(result({ pixelOnly: true, assetProjectId: null }), new Set([unfiled.project.id]));
  assert.deepEqual(result({ pixelOnly: true, assetProjectId: "team-library" }), new Set([bound.project.id]));
});
