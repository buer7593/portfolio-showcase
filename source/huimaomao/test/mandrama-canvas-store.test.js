import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createMandramaStore } from "../mandrama-store.js";

test("画布布局按用户和项目隔离并使用独立乐观修订", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "mandrama-canvas-store-"));
  const store = createMandramaStore({ dbPath: path.join(directory, "app.db") });
  await store.init();
  t.after(async () => {
    store.close();
    await rm(directory, { recursive: true, force: true });
  });

  assert.equal(typeof store.readCanvasView, "function");
  assert.equal(typeof store.saveCanvasView, "function");
  assert.equal(typeof store.resetCanvasView, "function");

  const project = await store.create("owner-a", { title: "画布项目" });
  const initial = await store.readCanvasView("owner-a", project.id);
  assert.equal(initial, null);

  const saved = await store.saveCanvasView("owner-a", project.id, {
    schemaVersion: 1,
    projectRevision: project.revision,
    nodes: [{ id: "project:test", position: { x: 64, y: 96 } }],
    hiddenNodeIds: ["series:test"],
    viewport: { x: 12, y: 18, zoom: 0.9 },
    preferences: { showMinimap: true }
  }, { expectedRevision: 0 });
  assert.equal(saved.revision, 1);
  assert.equal(saved.projectId, project.id);
  assert.deepEqual(saved.view.hiddenNodeIds, ["series:test"]);

  const isolated = await store.readCanvasView("owner-b", project.id);
  assert.equal(isolated, null);
  await assert.rejects(
    store.saveCanvasView("owner-a", project.id, saved.view, { expectedRevision: 0 }),
    /画布布局已被其他操作更新/
  );

  const reset = await store.resetCanvasView("owner-a", project.id, { expectedRevision: 1 });
  assert.equal(reset, true);
  assert.equal(await store.readCanvasView("owner-a", project.id), null);
});
