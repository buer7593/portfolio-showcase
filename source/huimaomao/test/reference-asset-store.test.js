import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createReferenceAssetStore } from "../reference-asset-store.js";

test("reference assets survive restart and retain owner/archive state", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "reference-assets-"));
  const dbPath = path.join(directory, "app.db");
  const asset = {
    file: "ref-example.png",
    thumbnailFile: "ref-example-thumb.jpg",
    mime: "image/png",
    bytes: 1234,
    width: 1024,
    height: 768,
    sha256: "a".repeat(64)
  };

  const first = createReferenceAssetStore({ dbPath });
  await first.init();
  const registered = await first.registerLocal(asset, "owner-a");
  assert.equal(registered.status, "local-ready");
  assert.equal(await first.ownerCanAccess(asset.file, "owner-a"), true);
  assert.equal(await first.ownerCanAccess(asset.file, "owner-b"), false);
  first.close();

  const second = createReferenceAssetStore({ dbPath });
  await second.init();
  assert.deepEqual((await second.pending()).map((item) => item.file), [asset.file]);
  const archiving = await second.markArchiving(asset.file);
  assert.equal(archiving.archiveAttempts, 1);
  const archived = await second.markArchived(asset.file, {
    cosKey: "prefix/references/ref-example.png",
    thumbnailCosKey: "prefix/thumbnails/ref-example-thumb.jpg",
    localDeleteAt: "2026-07-22T00:00:00.000Z"
  });
  assert.equal(archived.status, "archived");
  assert.equal((await second.localCleanupPending()).length, 1);
  assert.equal((await second.cleanupCandidates("2026-07-23T00:00:00.000Z")).length, 1);
  await second.markLocalDeleted(asset.file);
  assert.equal((await second.cleanupCandidates("2026-07-23T00:00:00.000Z")).length, 0);
  second.close();
});

test("failed reference archives are retried only after their due time", async () => {
  const store = createReferenceAssetStore({ dbPath: ":memory:" });
  await store.init();
  await store.registerLocal({
    file: "ref-retry.png",
    mime: "image/png",
    bytes: 10,
    sha256: "b".repeat(64)
  }, "owner-a");
  await store.markArchiving("ref-retry.png");
  await store.markFailed("ref-retry.png", {
    error: "temporary failure",
    retryAt: "2026-07-23T00:00:00.000Z"
  });
  assert.equal((await store.pending("2026-07-22T23:59:59.000Z")).length, 0);
  assert.equal((await store.pending("2026-07-23T00:00:00.000Z")).length, 1);
  store.close();
});

test("reference usage cancels recycling and last release schedules durable deletion", async () => {
  const store = createReferenceAssetStore({ dbPath: ":memory:" });
  await store.init();
  await store.registerLocal({
    file: "ref-shared.png",
    thumbnailFile: "ref-shared-thumb.jpg",
    mime: "image/png",
    bytes: 20,
    sha256: "c".repeat(64),
    recycleAt: "2026-07-22T00:00:00.000Z"
  }, "owner-a");

  await store.replaceUsage("owner-a", "history-1", ["ref-shared.png"], {
    recycleAt: "2026-07-23T00:00:00.000Z"
  });
  assert.equal(await store.usageCount("ref-shared.png"), 1);
  assert.equal((await store.get("ref-shared.png")).recycleAt, null);
  assert.equal((await store.recyclePending("2026-07-24T00:00:00.000Z")).length, 0);

  const released = await store.replaceUsage("owner-a", "history-1", [], {
    recycleAt: "2026-07-23T00:00:00.000Z"
  });
  assert.equal(released.length, 1);
  assert.equal(await store.usageCount("ref-shared.png"), 0);
  assert.equal((await store.recyclePending("2026-07-22T23:59:59.000Z")).length, 0);
  assert.equal((await store.recyclePending("2026-07-23T00:00:00.000Z")).length, 1);

  await store.markDeleting("ref-shared.png");
  const failed = await store.markDeleteFailed("ref-shared.png", {
    error: "temporary COS failure",
    retryAt: "2026-07-23T00:05:00.000Z"
  });
  assert.equal(failed.deleteAttempts, 1);
  assert.equal((await store.recyclePending("2026-07-23T00:04:59.000Z")).length, 0);
  assert.equal((await store.recyclePending("2026-07-23T00:05:00.000Z")).length, 1);
  await store.markDeleted("ref-shared.png");
  assert.equal((await store.get("ref-shared.png")).deleteStatus, "deleted");
  assert.equal(await store.ownerCanAccess("ref-shared.png", "owner-a", { allowLegacy: false }), false);
  store.close();
});

test("reference owner rollback preserves a shared file until the final owner releases it", async () => {
  const store = createReferenceAssetStore({ dbPath: ":memory:" });
  await store.init();
  const asset = {
    file: "ref-shared-owner.png",
    mime: "image/png",
    bytes: 20,
    sha256: "e".repeat(64)
  };
  await store.registerLocal(asset, "owner-a");
  await store.registerLocal(asset, "owner-b");
  assert.equal(await store.ownerCount(asset.file), 2);

  const firstRelease = await store.releaseOwner(asset.file, "owner-a", {
    recycleAt: "2026-07-23T00:00:00.000Z"
  });
  assert.equal(await store.ownerCount(asset.file), 1);
  assert.equal(await store.ownerCanAccess(asset.file, "owner-a", { allowLegacy: false }), false);
  assert.equal(await store.ownerCanAccess(asset.file, "owner-b", { allowLegacy: false }), true);
  assert.equal(firstRelease.recycleAt, null);

  const finalRelease = await store.releaseOwner(asset.file, "owner-b", {
    recycleAt: "2026-07-23T00:00:00.000Z"
  });
  assert.equal(await store.ownerCount(asset.file), 0);
  assert.equal(finalRelease.recycleAt, "2026-07-23T00:00:00.000Z");
  store.close();
});

test("reuploading a recycled reference creates a fresh archive job", async () => {
  const store = createReferenceAssetStore({ dbPath: ":memory:" });
  await store.init();
  const asset = {
    file: "ref-reupload.png",
    thumbnailFile: "ref-reupload-thumb.jpg",
    mime: "image/png",
    bytes: 30,
    sha256: "d".repeat(64)
  };
  await store.registerLocal(asset, "owner-a");
  await store.markArchived(asset.file, {
    cosKey: "prefix/references/ref-reupload.png",
    thumbnailCosKey: "prefix/thumbnails/ref-reupload-thumb.jpg",
    localDeleteAt: "2026-07-23T00:00:00.000Z"
  });
  await store.markDeleted(asset.file);

  const registered = await store.registerLocal(asset, "owner-a");
  assert.equal(registered.status, "local-ready");
  assert.equal(registered.cosKey, null);
  assert.equal(registered.thumbnailCosKey, null);
  assert.equal(registered.archivedAt, null);
  assert.equal(registered.deletedAt, null);
  assert.equal(registered.deleteAttempts, 0);
  assert.deepEqual((await store.pending()).map((item) => item.file), [asset.file]);
  store.close();
});

test("reference lossless jobs persist retries and terminal results", async () => {
  const store = createReferenceAssetStore({ dbPath: ":memory:" });
  await store.init();
  await store.registerArchived({
    file: "ref-lossless.webp",
    mime: "image/webp",
    bytes: 100,
    sha256: "f".repeat(64),
    cosKey: "prefix/references/ref-lossless.webp"
  }, "owner-a");
  const queued = await store.enqueueLosslessJob({
    id: "ref-lossless-job",
    owner: "owner-a",
    file: "ref-lossless.webp",
    objectKey: "prefix/references/ref-lossless.webp",
    originalBytes: 100,
    originalMime: "image/webp",
    sha256: "f".repeat(64),
    maxAttempts: 2
  });
  assert.equal(queued.job.status, "queued");
  const claimed = await store.claimLosslessJob({ now: "2026-11-12T00:00:00.000Z", leaseMs: 60_000 });
  assert.equal(claimed.status, "processing");
  assert.equal((await store.get("ref-lossless.webp")).losslessStatus, "processing");
  const retried = await store.failLosslessJob("owner-a", claimed.id, Error("temporary"));
  assert.equal(retried.status, "queued");
  assert.equal((await store.get("ref-lossless.webp")).losslessStatus, "pending");
  const done = await store.completeLosslessJob("owner-a", claimed.id, { cacheHit: true });
  assert.equal(done.status, "completed");
  await store.updateLosslessResult("ref-lossless.webp", {
    objectKey: "prefix/references/f-lossless.webp",
    bytes: 80,
    mime: "image/webp"
  });
  const result = await store.get("ref-lossless.webp");
  assert.equal(result.losslessStatus, "ready");
  assert.equal(result.cosKey, "prefix/references/f-lossless.webp");
  assert.equal(result.bytes, 80);
  store.close();
});
