import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createStoryWorkflowStore } from "../story-workflow-store.js";
import { createReferenceAssetStore } from "../reference-asset-store.js";

test("story workflow records persist arbitrary fields and stay isolated per owner", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "story-workflow-store-"));
  const dbPath = path.join(dir, "app.db");
  let store = createStoryWorkflowStore({ dbPath });
  try {
    await store.init();
    await store.upsert({
      id: "shared-record",
      owner: "alice",
      status: "story_approved",
      createdAt: "2026-07-19T01:00:00.000Z",
      updatedAt: "2026-07-19T01:00:00.000Z",
      title: "午夜电梯",
      sourceStory: "电梯每晚多停一层。",
      currentStage: "story",
      approvedStages: ["story"],
      outputs: { story: { logline: "她发现不存在的十三层。" } },
      failureNotes: [{ stage: "story", reason: "反转出现过早" }],
      customField: { retained: true }
    });
    await store.upsert({
      id: "shared-record",
      owner: "bob",
      status: "draft",
      title: "同名但独立"
    });

    assert.equal((await store.findById("alice", "shared-record")).title, "午夜电梯");
    assert.equal((await store.findById("bob", "shared-record")).title, "同名但独立");
    assert.deepEqual((await store.findById("alice", "shared-record")).customField, { retained: true });
    assert.equal(await store.deleteById("bob", "shared-record"), 1);
    assert.equal(await store.findById("bob", "shared-record"), null);
    assert.equal((await store.findById("alice", "shared-record")).title, "午夜电梯");

    store.close();
    store = createStoryWorkflowStore({ dbPath });
    await store.init();
    const persisted = await store.findById("alice", "shared-record");
    assert.deepEqual(persisted.approvedStages, ["story"]);
    assert.deepEqual(persisted.outputs, { story: { logline: "她发现不存在的十三层。" } });
    assert.deepEqual(persisted.failureNotes, [{ stage: "story", reason: "反转出现过早" }]);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("story workflow lists newest records first and normalizes limits", async () => {
  const store = createStoryWorkflowStore({ dbPath: ":memory:" });
  try {
    await store.init();
    await store.upsert({ id: "record-a", owner: "alice", updatedAt: "2026-07-19T01:00:00.000Z" });
    await store.upsert({ id: "record-b", owner: "alice", updatedAt: "2026-07-19T02:00:00.000Z" });
    await store.upsert({ id: "record-c", owner: "alice", updatedAt: "2026-07-19T02:00:00.000Z" });
    await store.upsert({ id: "record-z", owner: "bob", updatedAt: "2026-07-19T03:00:00.000Z" });

    assert.deepEqual((await store.listByOwner("alice")).map(({ id }) => id), ["record-c", "record-b", "record-a"]);
    assert.deepEqual((await store.listByOwner("alice", { limit: 2.9 })).map(({ id }) => id), ["record-c", "record-b"]);
    assert.deepEqual((await store.listByOwner("alice", { limit: 0 })).map(({ id }) => id), ["record-c", "record-b", "record-a"]);
    assert.deepEqual((await store.listByOwner("alice", { limit: -5 })).map(({ id }) => id), ["record-c"]);
  } finally {
    store.close();
  }
});

test("story workflow normalizes bounded identity fields and requires initialization", async () => {
  const store = createStoryWorkflowStore({ dbPath: ":memory:" });
  await assert.rejects(store.listByOwner("alice"), /not initialized/);
  await assert.rejects(store.upsert({ id: "record", owner: "" }), /requires owner/);
  try {
    await store.init();
    const normalized = await store.upsert({
      id: `  ${"i".repeat(130)}  `,
      owner: `  ${"o".repeat(90)}  `,
      status: "s".repeat(50),
      title: "字段不会被丢弃"
    });
    assert.equal(normalized.id.length, 120);
    assert.equal(normalized.owner.length, 80);
    assert.equal(normalized.status.length, 40);
    assert.equal(normalized.title, "字段不会被丢弃");
    assert.ok(normalized.createdAt);
    assert.ok(normalized.updatedAt);
    await assert.rejects(store.upsert({ owner: "alice" }), /requires id/);
  } finally {
    store.close();
  }
});

test("story workflow and visual or roughcut usages roll back together", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "story-workflow-reference-"));
  const dbPath = path.join(dir, "app.db");
  const referenceStore = createReferenceAssetStore({ dbPath });
  const store = createStoryWorkflowStore({ dbPath });
  try {
    await referenceStore.init();
    await store.init();
    await referenceStore.registerLocal({
      file: "story-frame.webp",
      thumbnailFile: "story-frame.thumb.jpg",
      mime: "image/webp",
      bytes: 256,
      width: 32,
      height: 18,
      sha256: "b".repeat(64)
    }, "alice");

    const saved = await store.upsertWithReferenceUsages({
      id: "story-with-assets",
      owner: "alice",
      status: "visuals_ready"
    }, [
      { usageId: "story-workflow:story-with-assets:visual", files: ["story-frame.webp"] },
      { usageId: "story-workflow:story-with-assets:roughcut", files: ["story-frame.webp"] }
    ]);
    assert.equal(saved.record.id, "story-with-assets");
    assert.equal(await referenceStore.usageCount("story-frame.webp"), 2);

    await assert.rejects(
      store.upsertWithReferenceUsages({
        id: "story-rollback",
        owner: "mallory",
        status: "draft"
      }, [{
        usageId: "story-workflow:story-rollback:visual",
        files: ["story-frame.webp"]
      }]),
      /Reference asset not found/
    );
    assert.equal(await store.findById("mallory", "story-rollback"), null);

    const removed = await store.deleteWithReferenceUsages(
      "alice",
      "story-with-assets",
      [
        "story-workflow:story-with-assets:visual",
        "story-workflow:story-with-assets:roughcut"
      ],
      { recycleAt: "2026-08-24T00:00:00.000Z" }
    );
    assert.equal(removed.changes, 1);
    assert.equal(await referenceStore.usageCount("story-frame.webp"), 0);
    assert.equal((await referenceStore.get("story-frame.webp")).recycleAt, "2026-08-24T00:00:00.000Z");
  } finally {
    store.close();
    referenceStore.close();
    await rm(dir, { recursive: true, force: true });
  }
});
