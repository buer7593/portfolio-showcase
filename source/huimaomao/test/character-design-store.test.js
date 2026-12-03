import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createCharacterDesignStore } from "../character-design-store.js";
import { createReferenceAssetStore } from "../reference-asset-store.js";

test("character design records persist per owner and newest first", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "character-design-store-"));
  const store = createCharacterDesignStore({ dbPath: path.join(dir, "app.db") });
  try {
    await store.init();
    await store.upsert({
      id: "record-a",
      owner: "alice",
      status: "analyzed",
      createdAt: "2026-07-18T01:00:00.000Z",
      updatedAt: "2026-07-18T01:00:00.000Z",
      sourceText: "first"
    });
    await store.upsert({
      id: "record-b",
      owner: "alice",
      status: "references_ready",
      createdAt: "2026-07-18T02:00:00.000Z",
      updatedAt: "2026-07-18T02:00:00.000Z",
      sourceText: "second"
    });
    await store.upsert({ id: "record-c", owner: "bob", status: "draft", sourceText: "private" });

    const alice = await store.listByOwner("alice");
    assert.deepEqual(alice.map((record) => record.id), ["record-b", "record-a"]);
    assert.equal((await store.findById("alice", "record-b")).sourceText, "second");
    assert.equal(await store.findById("bob", "record-b"), null);

    await store.upsert({
      ...alice[0],
      status: "generated",
      generationHistoryIds: ["task-1"],
      title: "沙漠机关师",
      clarifications: [{ question: "服装？", answer: "民用" }]
    });
    const updated = await store.findById("alice", "record-b");
    assert.deepEqual(updated.generationHistoryIds, ["task-1"]);
    assert.equal(updated.title, "沙漠机关师");
    assert.deepEqual(updated.clarifications, [{ question: "服装？", answer: "民用" }]);
    assert.equal(await store.deleteById("alice", "record-a"), 1);
    assert.equal((await store.listByOwner("alice")).length, 1);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("character design record and reference usages commit atomically", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "character-design-reference-"));
  const dbPath = path.join(dir, "app.db");
  const referenceStore = createReferenceAssetStore({ dbPath });
  const store = createCharacterDesignStore({ dbPath });
  try {
    await referenceStore.init();
    await store.init();
    await referenceStore.registerLocal({
      file: "alice-source.png",
      thumbnailFile: "alice-source.thumb.jpg",
      mime: "image/png",
      bytes: 128,
      width: 16,
      height: 16,
      sha256: "a".repeat(64)
    }, "alice");

    const saved = await store.upsertWithReferenceUsages({
      id: "record-with-reference",
      owner: "alice",
      status: "draft"
    }, [{
      usageId: "character-design:record-with-reference:source",
      files: ["alice-source.png"]
    }]);
    assert.equal(saved.record.id, "record-with-reference");
    assert.deepEqual(saved.affectedFiles, ["alice-source.png"]);
    assert.equal(await referenceStore.usageCount("alice-source.png"), 1);

    await assert.rejects(
      store.upsertWithReferenceUsages({
        id: "record-must-rollback",
        owner: "bob",
        status: "draft"
      }, [{
        usageId: "character-design:record-must-rollback:source",
        files: ["alice-source.png"]
      }]),
      /Reference asset not found/
    );
    assert.equal(await store.findById("bob", "record-must-rollback"), null);

    const removed = await store.deleteWithReferenceUsages(
      "alice",
      "record-with-reference",
      ["character-design:record-with-reference:source"],
      { recycleAt: "2026-08-24T00:00:00.000Z" }
    );
    assert.equal(removed.changes, 1);
    assert.equal(await referenceStore.usageCount("alice-source.png"), 0);
    assert.equal((await referenceStore.get("alice-source.png")).recycleAt, "2026-08-24T00:00:00.000Z");
  } finally {
    store.close();
    referenceStore.close();
    await rm(dir, { recursive: true, force: true });
  }
});
