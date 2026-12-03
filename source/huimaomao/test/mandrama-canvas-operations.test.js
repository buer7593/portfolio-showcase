import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createMandramaStore } from "../mandrama-store.js";
import { DatabaseSync } from "../sqlite.js";
import { ToolRegistry } from "../agent-service/src/tool-registry.js";

const add = (id, label = id, x = 25) => ({ type: "node.add", node: { id: `draft:${id}`, kind: "text", label, position: { x, y: 30 }, summary: "原始设定" } });
async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "hmm-canvas-operations-")), dbPath = path.join(dir, "app.db");
  let store = createMandramaStore({ dbPath }); await store.init();
  const project = await store.create("alice", { title: "同一项目三视图", canvasMode: "free" });
  t.after(async () => { store.close(); await rm(dir, { recursive: true, force: true }); });
  return { project, dbPath, get store() { return store; }, async reopen() { store.close(); store = createMandramaStore({ dbPath }); await store.init(); } };
}

test("confirmed canvas operations preserve layout, lineage, history, and idempotent receipts across reopen", async t => {
  const f = await fixture(t), id = f.project.id;
  const first = await f.store.patchCanvasView("alice", id, { expectedRevision: 0, operationId: "run:first", operations: [add("one"), add("two"), { type: "edge.add", id: "one-to-two", source: "draft:one", target: "draft:two" }] });
  assert.equal(first.canvasView.revision, 1); assert.equal(first.canvasView.view.freeEdges.length, 1);
  const view = first.canvasView.view; view.viewport = { x: 110, y: 70, zoom: .8 }; view.nodes = [{ id: "draft:one", position: { x: 25, y: 30 } }];
  const saved = await f.store.saveCanvasView("alice", id, view, { expectedRevision: 1 });
  const args = { expectedRevision: 2, operationId: "run:edit", operations: [{ type: "node.update", id: "draft:one", fields: { label: "Agent 修改后的设定", position: { x: 350, y: 50 } } }] };
  const changed = await f.store.patchCanvasView("alice", id, args);
  assert.equal(changed.canvasView.view.freeNodes[0].data.draftRevision, 2);
  assert.deepEqual(changed.canvasView.view.viewport, saved.view.viewport);
  assert.deepEqual(changed.canvasView.view.nodes[0].position, { x: 350, y: 50 });
  await f.reopen();
  assert.equal((await f.store.readCanvasView("alice", id)).view.freeNodes[0].data.label, "Agent 修改后的设定");
  const retry = await f.store.patchCanvasView("alice", id, args);
  assert.equal(retry.receipt.reused, true); assert.deepEqual(retry.canvasView, changed.canvasView);
  assert.equal(await f.store.readCanvasRevision("alice", id), 3);
  await assert.rejects(f.store.patchCanvasView("alice", id, { ...args, operations: [add("other")] }), { statusCode: 409 });
  const history = await f.store.readCanvasHistory("alice", id);
  assert.deepEqual(history.records.map(row => row.revision), [3, 2, 1]);
  assert.equal(history.records.some(row => Object.hasOwn(row, "viewJson")), false);
  const restored = await f.store.restoreCanvasView("alice", id, { expectedRevision: 3, targetRevision: 1, operationId: "run:restore" });
  assert.equal(restored.canvasView.revision, 4);
  assert.deepEqual(restored.canvasView.view.freeNodes, first.canvasView.view.freeNodes);
  assert.equal((await f.store.readCanvasHistory("alice", id)).records.length, 4);
  assert.deepEqual(await f.store.findById("alice", id), f.project, "draft operations do not rewrite business history");
});

test("canvas patch refuses foreign projects, stale approvals, executable metadata, dangling edges, and partial operations", async t => {
  const f = await fixture(t), id = f.project.id;
  const request = { expectedRevision: 0, operationId: "test:patch", operations: [add("one")] };
  await assert.rejects(f.store.patchCanvasView("bob", id, request), { statusCode: 404 });
  await assert.rejects(f.store.patchCanvasView("alice", id, { ...request, operations: [{ ...add("one"), node: { ...add("one").node, workflow: { state: "completed" } } }] }), { statusCode: 400 });
  await assert.rejects(f.store.patchCanvasView("alice", id, { ...request, operations: [add("one"), { type: "edge.add", id: "bad", source: "draft:one", target: "draft:absent" }] }), { statusCode: 409 });
  assert.equal(await f.store.readCanvasView("alice", id), null);
  assert.equal((await f.store.readCanvasHistory("alice", id)).records.length, 0);
  await f.store.patchCanvasView("alice", id, request);
  await assert.rejects(f.store.patchCanvasView("alice", id, { ...request, operationId: "stale:other" }), { statusCode: 409 });
  const business = await f.store.create("alice", { title: "业务正史" });
  await assert.rejects(f.store.patchCanvasView("alice", business.id, request), { statusCode: 409 });
  await assert.rejects(f.store.restoreCanvasView("bob", id, { expectedRevision: 1, targetRevision: 1, operationId: "restore:foreign" }), { statusCode: 404 });
  await assert.rejects(f.store.restoreCanvasView("alice", id, { expectedRevision: 1, targetRevision: 99, operationId: "restore:missing" }), { statusCode: 404 });
});

test("reset keeps a monotonic revision and immutable versions so an old create approval cannot become current again", async t => {
  const f = await fixture(t), id = f.project.id;
  await f.store.patchCanvasView("alice", id, { expectedRevision: 0, operationId: "first", operations: [add("one"), add("two"), { type: "edge.add", id: "link", source: "draft:one", target: "draft:two" }] });
  const removed = await f.store.patchCanvasView("alice", id, { expectedRevision: 1, operationId: "remove", operations: [{ type: "node.remove", id: "draft:one" }] });
  assert.deepEqual(removed.canvasView.view.freeEdges, []);
  await f.store.resetCanvasView("alice", id, { expectedRevision: 2 });
  assert.equal(await f.store.readCanvasView("alice", id), null); assert.equal(await f.store.readCanvasRevision("alice", id), 3);
  await assert.rejects(f.store.saveCanvasView("alice", id, {}, { expectedRevision: 0 }), { statusCode: 409 });
  await f.store.saveCanvasView("alice", id, {}, { expectedRevision: 3 });
  const db = new DatabaseSync(f.dbPath);
  try {
    assert.throws(() => db.exec("UPDATE mandrama_canvas_versions SET operation = 'tampered'"), /immutable/);
    assert.throws(() => db.exec("DELETE FROM mandrama_canvas_operations"), /immutable/);
  } finally { db.close(); }
  assert.equal((await f.store.readCanvasHistory("alice", id)).records.find(row => row.revision === 3).canRestore, false);
});

test("receipt failure rolls back snapshot, history and current view together; existing layouts are backfilled once", async t => {
  const f = await fixture(t), id = f.project.id;
  const db = new DatabaseSync(f.dbPath);
  const legacy = { viewport: { x: 12, y: 23, zoom: .7 }, freeNodes: [] };
  db.prepare("INSERT INTO mandrama_canvas_views VALUES (?, ?, 7, ?, ?)").run("alice", id, new Date().toISOString(), JSON.stringify(legacy));
  db.close(); await f.reopen();
  assert.deepEqual((await f.store.readCanvasHistory("alice", id)).records.map(row => [row.revision, row.operation]), [[7, "legacy"]]);
  const guard = new DatabaseSync(f.dbPath);
  guard.exec("CREATE TRIGGER fixture_receipt_failure BEFORE INSERT ON mandrama_canvas_operations BEGIN SELECT RAISE(ABORT, 'fixture receipt failure'); END;");
  try {
    await assert.rejects(f.store.patchCanvasView("alice", id, { expectedRevision: 7, operationId: "rollback", operations: [add("one")] }), /fixture receipt failure/);
    assert.equal(await f.store.readCanvasRevision("alice", id), 7);
    assert.equal((await f.store.readCanvasView("alice", id)).view.freeNodes.length, 0);
    assert.equal((await f.store.readCanvasHistory("alice", id)).records.length, 1);
  } finally { guard.close(); }
  await f.reopen();assert.equal((await f.store.readCanvasHistory("alice", id)).records.length, 1);
});

test("canvas tools are selected for natural-language node edits, require confirmation and forbid extra metadata", () => {
  const registry = new ToolRegistry(), tool = registry.get("mandrama.canvas.update");
  assert.equal(tool.requiresConfirmation, true); assert.equal(tool.isPaid, false); assert.equal(tool.providerCallsAllowed, false);
  registry.validateArguments(tool.name, { projectId: "p", expectedRevision: 0, operations: [add("one")] });
  assert.throws(() => registry.validateArguments(tool.name, { projectId: "p", expectedRevision: 0, operations: [{ type: "node.update", id: "draft:x", fields: { owner: "other" } }] }), /Invalid arguments/);
  const selected = registry.selectForGoal("修改画布节点并连接两张卡片", "user");
  for (const id of ["mandrama.context.get", "mandrama.canvas.update", "mandrama.canvas.history", "mandrama.canvas.restore"]) assert.ok(selected.some(tool => tool.name === id));
});

test("draft text edits cannot rewrite a workflow execution prompt or replay an existing generation", async t => {
  const f = await fixture(t), id = f.project.id;
  const first = await f.store.patchCanvasView("alice", id, { expectedRevision: 0, operationId: "workflow:initial", operations: [add("workflow")] });
  first.canvasView.view.freeNodes[0].data.workflow = { key: "image", state: "completed", config: { prompt: "已确认的原提示词" } };
  const saved = await f.store.saveCanvasView("alice", id, first.canvasView.view, { expectedRevision: 1 });
  assert.ok(saved.view.freeNodes[0].data.workflow);
  await assert.rejects(f.store.patchCanvasView("alice", id, { expectedRevision: 2, operationId: "workflow:forbidden", operations: [{ type: "node.update", id: "draft:workflow", fields: { prompt: "偷偷换成另一提示词" } }] }), { statusCode: 409 });
  assert.deepEqual((await f.store.readCanvasView("alice", id)).view, saved.view);
});

test("returning from an older application preserves its latest canvas without rewriting existing versions", async t => {
  const f = await fixture(t), id = f.project.id;
  const first = await f.store.patchCanvasView("alice", id, { expectedRevision: 0, operationId: "before:rollback", operations: [add("one", "原始版本")] });
  await f.store.patchCanvasView("alice", id, { expectedRevision: 1, operationId: "before:newer", operations: [{ type: "node.update", id: "draft:one", fields: { label: "新应用写入" } }] });
  const legacyView = first.canvasView.view; legacyView.freeNodes[0].data.label = "旧应用期间的最新改动";
  const db = new DatabaseSync(f.dbPath);
  try { db.prepare("UPDATE mandrama_canvas_views SET revision = 1, viewJson = ? WHERE owner = ? AND projectId = ?").run(JSON.stringify(legacyView), "alice", id); }
  finally { db.close(); }
  await f.reopen();
  const recovered = await f.store.readCanvasSnapshot("alice", id);
  assert.equal(recovered.revision, 3); assert.equal(recovered.canvasView.revision, 3);
  assert.equal(recovered.canvasView.view.freeNodes[0].data.label, "旧应用期间的最新改动");
  assert.equal((await f.store.readCanvasHistory("alice", id)).records.length, 3);
  await f.reopen();assert.equal((await f.store.readCanvasHistory("alice", id)).records.length, 3);
});
