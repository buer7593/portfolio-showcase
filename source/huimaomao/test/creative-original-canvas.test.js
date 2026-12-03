import assert from "node:assert/strict";
import test from "node:test";
import { createCreativeProjectStore } from "../creative-project-store.js";
import { toOriginalCanvasGraph, fromOriginalCanvasGraph, createOriginalCreativeNode, duplicateOriginalCreativeNode } from "../src/creative-canvas/original-canvas-adapter.js";

test("original canvas round trip preserves full creative content, model parameters and persisted preferences", async t => {
  const store = createCreativeProjectStore({ dbPath: ":memory:" });
  await store.init(); t.after(() => store.close());
  const first = store.launch("alice", { launchId: "original-canvas", blank: true, goal: "", creationMode: "auto" });
  const graph = { nodes: ["text", "character", "scene", "prop", "image", "video", "audio"].map((type, i) => createOriginalCreativeNode(type, { x: i * 410, y: 80 })), edges: [], viewport: { x: -320, y: 65, zoom: 0.67 }, preferences: { showMinimap: true } };
  graph.nodes[0].data.creativeData.content = "完整正文\n第二行";
  graph.nodes[1].data.creativeData.generationOptions = { modelId: "custom", ratio: "16:9", resolution: "2K", outputCount: 4, extra: { references: ["asset-1"] } };
  graph.edges = [{ id: "reference-edge", source: graph.nodes[0].id, target: graph.nodes[1].id }];
  const payload = fromOriginalCanvasGraph(graph);
  const saved = store.updateCanvas("alice", first.project.id, { ...payload, expectedRevision: first.canvas.revision });
  const reopened = toOriginalCanvasGraph(store.get("alice", first.project.id).canvas);
  assert.deepEqual(reopened.nodes.map(n => n.type), ["text", "character", "scene", "prop", "image", "video", "audio"]);
  assert.deepEqual(fromOriginalCanvasGraph(reopened), payload);
  assert.deepEqual(saved.canvas.preferences, { showMinimap: true });
  assert.equal(reopened.nodes[0].data.creativeData.content, "完整正文\n第二行");
  assert.deepEqual(reopened.nodes[1].data.creativeData.generationOptions, graph.nodes[1].data.creativeData.generationOptions);
});

test("copy retains media and editable parameters without replaying provider execution", () => {
  const original = createOriginalCreativeNode("video", { x: 10, y: 20 });
  Object.assign(original.data.creativeData, { url: "/asset/video.mp4", execution: { status: "running", taskId: "paid-task" }, error: "old failure", messageId: "old-message", generationOptions: { duration: 8 } });
  const copy = duplicateOriginalCreativeNode(original, { x: 420, y: 20 });
  assert.notEqual(copy.id, original.id);
  assert.equal(copy.data.creativeData.execution, undefined);
  assert.equal(copy.data.creativeData.messageId, undefined);
  assert.equal(copy.data.creativeData.error, undefined);
  assert.equal(copy.data.creativeData.url, "/asset/video.mp4");
  assert.deepEqual(copy.data.creativeData.generationOptions, { duration: 8 });
  assert.equal(copy.data.creativeData.status, "ready");
  assert.equal(original.data.creativeData.execution.taskId, "paid-task");
});

test("deleted nodes remove dangling edges and foreign original business nodes fail closed", () => {
  const node = createOriginalCreativeNode("text", { x: 0, y: 0 });
  const graph = { nodes: [node], edges: [{ id: "dangling", source: node.id, target: "deleted" }], viewport: { x: 0, y: 0, zoom: 1 } };
  assert.deepEqual(fromOriginalCanvasGraph(graph).edges, []);
  assert.throws(() => fromOriginalCanvasGraph({ ...graph, nodes: [{ id: "old-stage", type: "stage", position: { x: 0, y: 0 }, data: {} }] }), /避免丢失内容/);
});
