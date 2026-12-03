import test from "node:test";
import assert from "node:assert/strict";
import { createFreeCanvasGraph, normalizeMandramaCanvasView, mergeMandramaCanvasView, writeMandramaCanvasLocalView, readMandramaCanvasLocalView } from "../src/mandrama-canvas/canvas-state.js";
const draft = (id, summary = "hello") => ({ id: `draft:text:${id}`, type: "text", position: { x: 80, y: 120 }, data: { userCreated: true, label: "note", presentation: { summary } } });
test("free canvas stays empty through normalization and reload", () => {
  const graph = createFreeCanvasGraph();
  const reloaded = mergeMandramaCanvasView(graph, normalizeMandramaCanvasView({}));
  assert.deepEqual(reloaded.nodes, []);
  assert.deepEqual(reloaded.edges, []);
});
test("free nodes, edits and connections survive persisted view round trip", () => {
  const a = draft("a", "edited"), b = draft("b");
  const view = { freeNodes: [a,b], freeEdges: [{ id: "ab", source: a.id, target: b.id }] };
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key,value) => values.set(key,value) };
  writeMandramaCanvasLocalView(storage, "mdp-one", view);
  const restored = mergeMandramaCanvasView(createFreeCanvasGraph(), readMandramaCanvasLocalView(storage, "mdp-one"));
  assert.equal(restored.nodes[0].data.presentation.summary, "edited");
  assert.deepEqual(restored.nodes[0].position, a.position);
  assert.deepEqual(restored.edges, view.freeEdges);
  assert.equal(readMandramaCanvasLocalView(storage, "mdp-other"), null);
  const deleted = mergeMandramaCanvasView(createFreeCanvasGraph(), { freeNodes: [b], freeEdges: view.freeEdges });
  assert.equal(deleted.nodes.length, 1);
  assert.deepEqual(deleted.edges, []);
});
test("legacy graphs preserve business nodes and ignore free nodes", () => {
  const business = { id: "project", type: "project", position: { x: 0, y: 0 } };
  const merged = mergeMandramaCanvasView({ nodes: [business], edges: [] }, { freeNodes: [draft("a")] });
  assert.deepEqual(merged.nodes, [business]);
});
test("free canvas retains real project outputs when a saved user view is restored", () => {
  const output = { id: "artifact:real", type: "artifact", position: { x: 200, y: 300 }, data: { label: "已有生成结果" } };
  const note = draft("reference");
  const edge = { id: "reference-output", source: note.id, target: output.id };
  const saved = normalizeMandramaCanvasView({ nodes: [output, note], freeNodes: [note], freeEdges: [edge] });
  const graph = { ...createFreeCanvasGraph(), nodes: [output] };
  const restored = mergeMandramaCanvasView(graph, saved);
  assert.deepEqual(restored.nodes.map(node => node.id), [output.id, note.id]);
  assert.deepEqual(restored.edges, [edge]);
});
test("free view rejects arbitrary node types, properties and unsafe preview schemes", () => {
  const a = draft("a"); a.data.presentation.previewUrl = "javascript:alert(1)"; a.data.html = "<script>";
  const view = normalizeMandramaCanvasView({ freeNodes: [a, {...draft("bad"),type: "html"}], freeEdges: [{ source: a.id, target: "unknown" }] });
  assert.equal(view.freeNodes.length, 1);
  assert.equal(view.freeNodes[0].data.html, undefined);
  assert.equal(view.freeNodes[0].data.presentation.previewUrl, "");
  assert.deepEqual(view.freeEdges, []);
});
