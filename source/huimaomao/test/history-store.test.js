import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createHistoryStore } from "../history-store.js";

async function withTempStore(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "history-store-"));
  let store = null;
  try {
    store = createHistoryStore({ dbPath: path.join(dir, "app.db") });
    await store.init();
    await fn(store, dir);
  } finally {
    store?.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("SQLite history store writes, updates, sorts, and deletes records", async () => {
  await withTempStore(async (store) => {
    await store.writeAll([
      {
        localId: "newer",
        id: "remote-newer",
        status: "succeeded",
        createdAt: "2026-06-30T10:00:00.000Z",
        url: "/api/stored-image?file=newer.png",
        payload: { prompt: "new", batchGroupId: "batch-1" },
        raw: { nested: true }
      },
      {
        localId: "older",
        status: "running",
        createdAt: "2026-06-30T09:00:00.000Z",
        payload: { prompt: "old" }
      }
    ]);

    assert.deepEqual((await store.readAll()).map((record) => record.localId), ["older", "newer"]);

    await store.upsert({
      localId: "older",
      status: "succeeded",
      createdAt: "2026-06-30T09:00:00.000Z",
      thumbnailUrl: "/api/stored-thumbnail?file=older-thumb.jpg",
      payload: { prompt: "old", batchGroupId: "batch-2" }
    });

    const updated = await store.findByLocalIdOrId("older");
    assert.equal(updated.status, "succeeded");
    assert.equal(updated.payload.batchGroupId, "batch-2");
    assert.equal(updated.thumbnailUrl, "/api/stored-thumbnail?file=older-thumb.jpg");

    assert.equal(await store.deleteByBatchGroupId("batch-2"), 1);
    assert.deepEqual((await store.readAll()).map((record) => record.localId), ["newer"]);

    assert.equal(await store.deleteByLocalIdOrId("remote-newer"), 1);
    assert.deepEqual(await store.readAll(), []);
  });
});

test("SQLite history store can be reopened without losing records", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "history-store-reopen-"));
  const dbPath = path.join(dir, "app.db");
  try {
    const first = createHistoryStore({ dbPath });
    await first.init();
    await first.upsert({
      localId: "persisted",
      createdAt: "2026-06-30T11:00:00.000Z",
      payload: { prompt: "keep me" }
    });
    first.close();

    const second = createHistoryStore({ dbPath });
    await second.init();
    const records = await second.readAll();
    assert.equal(records.length, 1);
    assert.equal(records[0].localId, "persisted");
    assert.equal(records[0].payload.prompt, "keep me");
    second.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("SQLite history store paginates visible groups without splitting batches", async () => {
  await withTempStore(async (store) => {
    await store.writeAll([
      {
        localId: "batch-1",
        createdAt: "2026-06-30T09:00:00.000Z",
        batchItems: [{ previewUrl: "/api/stored-preview?file=legacy-child.jpg" }],
        payload: { prompt: "legacy single", batchGroupId: "legacy-marker" }
      },
      {
        localId: "batch-a",
        createdAt: "2026-06-30T09:10:00.000Z",
        thumbnailUrl: "/api/stored-thumbnail?file=batch-a.jpg",
        payload: { prompt: "batch", batchGroupId: "batch-1", batchIndex: 1, batchTotal: 2 }
      },
      {
        localId: "batch-b",
        createdAt: "2026-06-30T09:11:00.000Z",
        thumbnailUrl: "/api/stored-thumbnail?file=batch-b.jpg",
        payload: { prompt: "batch", batchGroupId: "batch-1", batchIndex: 2, batchTotal: 2 }
      },
      {
        localId: "single-middle",
        createdAt: "2026-06-30T09:20:00.000Z",
        url: "/api/stored-image?file=middle.png",
        payload: { prompt: "middle" }
      },
      {
        localId: "single-new",
        createdAt: "2026-06-30T09:30:00.000Z",
        previewUrl: "/api/stored-preview?file=new.jpg",
        payload: { prompt: "new" }
      }
    ]);

    assert.equal(await store.countGrouped(), 4);
    assert.equal(await store.countGrouped({ requireImage: true }), 4);

    const page = await store.readGroupedPage({ offset: 1, limit: 2 });
    assert.deepEqual(page.map((record) => record.localId), ["batch-a", "batch-b", "single-middle"]);

    const rail = await store.readGroupedPage({ offset: 0, limit: 2, requireImage: true });
    assert.deepEqual(rail.map((record) => record.localId), ["batch-1", "batch-a", "batch-b"]);
    const tail = await store.readGroupedPageWindow({ offset: 0, limit: 2, tail: true });
    assert.equal(tail.total, 4);
    assert.equal(tail.offset, 2);
    assert.deepEqual(tail.records.map((record) => record.localId), ["single-middle", "single-new"]);
    assert.deepEqual(
      (await store.readByBatchGroupId("batch-1")).map((record) => record.localId),
      ["batch-a", "batch-b"]
    );
  });
});

test("production history lists successful image records individually, newest first, with recycle support", async () => {
  await withTempStore(async (store) => {
    await store.writeAll([
      {
        localId: "alice-old",
        owner: "alice",
        status: "succeeded",
        createdAt: "2026-08-20T01:00:00.000Z",
        url: "/api/stored-image?file=alice-old.png",
        payload: { owner: "alice", prompt: "雨夜旧图", batchGroupId: "batch-a", batchTotal: 2 }
      },
      {
        localId: "alice-new",
        owner: "alice",
        status: "succeeded",
        createdAt: "2026-08-22T01:00:00.000Z",
        thumbnailUrl: "/api/stored-thumbnail?file=alice-new.jpg",
        payload: { owner: "alice", prompt: "雨夜新图", batchGroupId: "batch-a", batchTotal: 2 }
      },
      {
        localId: "alice-failed",
        owner: "alice",
        status: "failed",
        createdAt: "2026-08-23T01:00:00.000Z",
        url: "/api/stored-image?file=failed.png",
        payload: { owner: "alice", prompt: "失败图" }
      },
      {
        localId: "alice-no-file",
        owner: "alice",
        status: "succeeded",
        createdAt: "2026-08-24T01:00:00.000Z",
        payload: { owner: "alice", prompt: "无文件" }
      },
      {
        localId: "bob-image",
        owner: "bob",
        status: "succeeded",
        createdAt: "2026-08-24T02:00:00.000Z",
        url: "/api/stored-image?file=bob.png",
        payload: { owner: "bob", prompt: "其他账号" }
      }
    ]);

    const active = await store.listProductionHistory({ owner: "alice", scope: "active", limit: 50 });
    assert.equal(active.total, 2);
    assert.deepEqual(active.records.map((record) => record.localId), ["alice-new", "alice-old"]);

    const filtered = await store.listProductionHistory({
      owner: "alice",
      scope: "active",
      query: "旧图",
      createdFrom: "2026-08-20T00:00:00.000Z",
      createdTo: "2026-08-21T00:00:00.000Z"
    });
    assert.deepEqual(filtered.records.map((record) => record.localId), ["alice-old"]);

    const deleted = await store.softDeleteProductionHistory("alice", "alice-new");
    assert.equal(deleted.localId, "alice-new");
    assert.equal((await store.listProductionHistory({ owner: "alice", scope: "active" })).total, 1);
    const trash = await store.listProductionHistory({ owner: "alice", scope: "trash" });
    assert.deepEqual(trash.records.map((record) => record.localId), ["alice-new"]);
    assert.ok(trash.records[0].deletedAt);

    assert.equal((await store.restoreProductionHistory("alice", "alice-new")).localId, "alice-new");
    await store.softDeleteProductionHistory("alice", "alice-old");
    assert.equal((await store.purgeProductionHistory("alice", "alice-old")).localId, "alice-old");
    assert.equal(await store.findByLocalIdOrId("alice-old"), null);
  });
});

test("production history lets only the site owner inherit ownerless legacy records across recycle actions", async () => {
  await withTempStore(async (store) => {
    await store.writeAll([
      {
        localId: "site-owned",
        owner: "site-owner",
        status: "succeeded",
        createdAt: "2026-08-24T03:00:00.000Z",
        url: "/api/stored-image?file=site-owned.png",
        payload: { owner: "site-owner", prompt: "主账号记录" }
      },
      {
        localId: "legacy-ownerless",
        status: "succeeded",
        createdAt: "2026-08-24T02:00:00.000Z",
        url: "/api/stored-image?file=legacy-ownerless.png",
        payload: { prompt: "旧版空归属记录" }
      },
      {
        localId: "other-owned",
        owner: "other-owner",
        status: "succeeded",
        createdAt: "2026-08-24T01:00:00.000Z",
        url: "/api/stored-image?file=other-owned.png",
        payload: { owner: "other-owner", prompt: "其他账号记录" }
      }
    ]);

    const strictSite = await store.listProductionHistory({ owner: "site-owner" });
    assert.deepEqual(strictSite.records.map((record) => record.localId), ["site-owned"]);

    const inherited = await store.listProductionHistory({ owner: "site-owner", allowLegacy: true });
    assert.equal(inherited.total, 2);
    assert.deepEqual(inherited.records.map((record) => record.localId), ["site-owned", "legacy-ownerless"]);
    const firstPage = await store.listProductionHistory({ owner: "site-owner", allowLegacy: true, limit: 1, offset: 0 });
    const secondPage = await store.listProductionHistory({ owner: "site-owner", allowLegacy: true, limit: 1, offset: 1 });
    assert.deepEqual(firstPage.records.map((record) => record.localId), ["site-owned"]);
    assert.deepEqual(secondPage.records.map((record) => record.localId), ["legacy-ownerless"]);

    const regularUser = await store.listProductionHistory({ owner: "other-owner" });
    assert.deepEqual(regularUser.records.map((record) => record.localId), ["other-owned"]);
    assert.equal(await store.findProductionHistory("other-owner", "legacy-ownerless", { allowLegacy: false }), null);

    assert.equal(
      (await store.findProductionHistory("site-owner", "legacy-ownerless", { allowLegacy: true }))?.localId,
      "legacy-ownerless"
    );
    assert.equal(
      (await store.softDeleteProductionHistory("site-owner", "legacy-ownerless", { allowLegacy: true }))?.localId,
      "legacy-ownerless"
    );
    assert.deepEqual(
      (await store.listProductionHistory({ owner: "site-owner", scope: "trash", allowLegacy: true }))
        .records.map((record) => record.localId),
      ["legacy-ownerless"]
    );
    assert.equal(
      (await store.restoreProductionHistory("site-owner", "legacy-ownerless", { allowLegacy: true }))?.localId,
      "legacy-ownerless"
    );
    await store.softDeleteProductionHistory("site-owner", "legacy-ownerless", { allowLegacy: true });
    assert.equal(
      (await store.purgeProductionHistory("site-owner", "legacy-ownerless", { allowLegacy: true }))?.localId,
      "legacy-ownerless"
    );
    assert.equal(await store.findByLocalIdOrId("legacy-ownerless"), null);
  });
});

test("SQLite store writes, updates, sorts, and rewrites chat messages", async () => {
  await withTempStore(async (store) => {
    await store.writeAllChat([
      {
        id: "chat-newer",
        name: "Alice",
        text: "newer",
        image: "/api/stored-chat-image?file=newer.png",
        imageFile: "newer.png",
        createdAt: "2026-06-30T10:00:00.000Z"
      },
      {
        id: "chat-older",
        name: "Bob",
        text: "older",
        createdAt: "2026-06-30T09:00:00.000Z"
      }
    ]);

    assert.deepEqual((await store.readAllChat()).map((message) => message.id), ["chat-older", "chat-newer"]);

    await store.upsertChat({
      id: "chat-older",
      name: "Bob",
      text: "older archived",
      image: "/api/stored-chat-thumbnail?file=older-thumb.jpg",
      imageThumbnailUrl: "/api/stored-chat-thumbnail?file=older-thumb.jpg",
      imageArchivedAt: "2026-06-30T11:00:00.000Z",
      createdAt: "2026-06-30T09:00:00.000Z"
    });

    const updated = (await store.readAllChat()).find((message) => message.id === "chat-older");
    assert.equal(updated.text, "older archived");
    assert.equal(updated.imageArchivedAt, "2026-06-30T11:00:00.000Z");

    await store.writeAllChat([updated]);
    assert.deepEqual((await store.readAllChat()).map((message) => message.id), ["chat-older"]);
  });
});

test("SQLite history store returns stable incremental changes and deletion tombstones", async () => {
  await withTempStore(async (store) => {
    await store.writeAll([
      { localId: "older", createdAt: "2026-08-13T10:00:00.000Z", updatedAt: "2026-08-13T10:01:00.000Z" },
      { localId: "same-a", createdAt: "2026-08-13T10:00:00.000Z", updatedAt: "2026-08-13T10:02:00.000Z" },
      { localId: "same-b", createdAt: "2026-08-13T10:00:00.000Z", updatedAt: "2026-08-13T10:02:00.000Z" }
    ]);

    const first = await store.readChanges({ updatedSince: "2026-08-13T10:01:30.000Z", limit: 1 });
    assert.deepEqual(first.items.map((item) => item.localId), ["same-a"]);
    assert.equal(first.deleted.length, 0);
    assert.ok(first.nextCursor);

    const second = await store.readChanges({
      updatedSince: "2026-08-13T10:01:30.000Z",
      cursor: first.nextCursor,
      limit: 1
    });
    assert.deepEqual(second.items.map((item) => item.localId), ["same-b"]);
    assert.equal(second.nextCursor, null);

    await store.deleteByLocalIdOrId("same-a");
    const deletion = await store.readChanges({ updatedSince: "2026-08-13T10:01:30.000Z", limit: 10 });
    assert.deepEqual(deletion.deleted.map((item) => item.localId), ["same-a"]);
    assert.ok(deletion.dataVersion);
  });
});

test("SQLite history incremental cursor rejects malformed values", async () => {
  await withTempStore(async (store) => {
    await assert.rejects(
      store.readChanges({ updatedSince: "2026-08-13T10:00:00.000Z", cursor: "not-a-cursor" }),
      /cursor/i
    );
  });
});

test("SQLite incremental changes keep records and tombstones isolated by owner", async () => {
  await withTempStore(async (store) => {
    await store.writeAll([
      { localId: "alice", owner: "alice", updatedAt: "2026-08-13T10:02:00.000Z" },
      { localId: "bob", owner: "bob", updatedAt: "2026-08-13T10:02:00.000Z" }
    ]);
    await store.deleteByLocalIdOrId("bob");
    const alice = await store.readChanges({ updatedSince: "2026-08-13T10:01:00.000Z", owner: "alice" });
    assert.deepEqual(alice.items.map((item) => item.localId), ["alice"]);
    assert.deepEqual(alice.deleted, []);
    const bob = await store.readChanges({ updatedSince: "2026-08-13T10:01:00.000Z", owner: "bob" });
    assert.deepEqual(bob.items, []);
    assert.deepEqual(bob.deleted.map((item) => item.localId), ["bob"]);
  });
});
