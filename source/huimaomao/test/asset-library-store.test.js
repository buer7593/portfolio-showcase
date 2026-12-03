import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  ASSET_IMAGE_DERIVATIVE_VERSION,
  assetDerivativeJobId,
  createAssetLibraryStore,
  trashPurgeAt
} from "../asset-library-store.js";
import { DatabaseSync } from "../sqlite.js";

test("asset library keeps categories and assets private per owner", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-library-store-"));
  const store = createAssetLibraryStore({ dbPath: path.join(dir, "app.db") });
  try {
    await store.init();
    const character = await store.createCategory({
      id: "category-hero",
      owner: "alice",
      name: "女主定稿",
      kind: "character"
    });
    await store.createCategory({
      id: "category-private",
      owner: "bob",
      name: "Bob 场景",
      kind: "scene"
    });
    await store.createAsset({
      id: "asset-hero",
      owner: "alice",
      name: "女主冬装正面",
      kind: "character",
      categoryId: character.id,
      sourceType: "generation",
      sourceHistoryId: "history-a",
      referenceUrl: "/api/stored-reference?file=hero.png",
      thumbnailUrl: "/api/stored-reference?file=hero-thumb.webp",
      width: 1536,
      height: 2048,
      tags: ["女主", "冬装"]
    });
    await store.createAsset({
      id: "asset-private",
      owner: "bob",
      name: "Bob 私有素材",
      kind: "scene",
      sourceType: "upload",
      referenceUrl: "/api/stored-reference?file=private.png"
    });

    const alice = await store.listAssets("alice");
    assert.equal(alice.total, 1);
    assert.equal(alice.assets[0].categoryName, "女主定稿");
    assert.deepEqual(alice.assets[0].tags, ["女主", "冬装"]);
    assert.equal(await store.findAssetById("alice", "asset-private"), null);
    assert.equal((await store.listCategories("alice"))[0].assetCount, 1);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("asset library filters platform-generated records by source type without changing default listings", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-library-source-filter-"));
  const store = createAssetLibraryStore({ dbPath: path.join(dir, "app.db") });
  try {
    await store.init();
    await store.createAssets([
      { id: "generated-image", owner: "alice", name: "生成图片", kind: "character", sourceType: "generation", mediaType: "image", referenceUrl: "/api/stored-reference?file=generated.png" },
      { id: "generated-script", owner: "alice", name: "生成剧本", kind: "other", sourceType: "story", mediaType: "image", referenceUrl: "/api/stored-reference?file=story.md" },
      { id: "uploaded-image", owner: "alice", name: "上传图片", kind: "character", sourceType: "upload", mediaType: "image", referenceUrl: "/api/stored-reference?file=uploaded.png" }
    ]);

    assert.equal((await store.listAssets("alice")).total, 3);
    const generated = await store.listAssets("alice", { sourceTypes: "generation,requirement,story,video" });
    assert.deepEqual(generated.assets.map((asset) => asset.id).sort(), ["generated-image", "generated-script"]);
    assert.equal((await store.listAssets("alice", { sourceType: "upload" })).total, 1);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("production records stay unassigned until a real project is selected", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-library-project-assignment-"));
  const store = createAssetLibraryStore({ dbPath: path.join(dir, "app.db") });
  try {
    await store.init();
    await store.createAsset({
      id: "generated-unassigned",
      owner: "alice",
      name: "待纳入项目的生成图",
      kind: "character",
      sourceType: "generation",
      referenceUrl: "/api/stored-reference?file=unassigned.png"
    });

    assert.equal((await store.listProjects("alice")).length, 0);
    assert.equal((await store.listAssets("alice", { sourceType: "generation" })).total, 1);
    assert.equal((await store.listAssets("alice", { projectAssigned: true })).total, 0);
    assert.equal((await store.listAssets("alice", { projectAssigned: "0" })).total, 1);

    const project = await store.createProject({
      id: "project-story",
      owner: "alice",
      name: "雾城来信"
    });
    await store.updateAsset("alice", "generated-unassigned", { projectId: project.id });

    const assigned = await store.listAssets("alice", { projectAssigned: true });
    assert.equal(assigned.total, 1);
    assert.equal(assigned.assets[0].projectId, project.id);
    assert.equal((await store.listAssets("alice", { projectAssigned: false })).total, 0);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("explicit asset ingestion requires a real project while child folders remain optional", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-library-required-project-"));
  const store = createAssetLibraryStore({ dbPath: path.join(dir, "app.db") });
  try {
    await store.init();
    await assert.rejects(
      store.createAssets([{
        id: "missing-project",
        owner: "alice",
        name: "缺少项目",
        sourceType: "upload",
        referenceUrl: "/api/stored-reference?file=missing-project.png"
      }], { requireRealProject: true }),
      /requires a project/
    );
    const project = await store.createProject({
      id: "project-required",
      owner: "alice",
      name: "明确项目"
    });
    const result = await store.createAssets([{
      id: "project-only",
      owner: "alice",
      projectId: project.id,
      name: "只选项目即可入库",
      sourceType: "upload",
      referenceUrl: "/api/stored-reference?file=project-only.png"
    }], { requireRealProject: true });
    assert.equal(result.assets[0].projectId, project.id);
    assert.equal(result.assets[0].groupId, "");
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("generation derivative jobs are owner-scoped, deterministic, and idempotent", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-library-generation-derivatives-"));
  const store = createAssetLibraryStore({ dbPath: path.join(dir, "app.db") });
  try {
    await store.init();
    await store.createAssets([
      { id: "generation-alice", owner: "alice", name: "Alice", kind: "character", sourceType: "generation", referenceUrl: "/api/stored-reference?file=alice.png" },
      { id: "upload-alice", owner: "alice", name: "Upload", kind: "character", sourceType: "upload", referenceUrl: "/api/stored-reference?file=upload.png" },
      { id: "generation-ready", owner: "alice", name: "Ready", kind: "character", sourceType: "generation", referenceUrl: "/api/stored-reference?file=ready.png", thumbnailObject: "thumb/ready.jpg", previewObject: "preview/ready.jpg" }
    ]);
    assert.deepEqual((await store.listMissingGenerationImageDerivatives({ owner: "alice" })).map((asset) => asset.id), ["generation-alice"]);
    const id = assetDerivativeJobId({ owner: "alice", assetId: "generation-alice" });
    const input = { id, owner: "alice", assetId: "generation-alice", type: "derive-preview", payload: { derivativeVersion: ASSET_IMAGE_DERIVATIVE_VERSION }, maxAttempts: 3 };
    assert.equal((await store.ensureMediaJob(input)).status, "created");
    assert.equal((await store.ensureMediaJob(input)).status, "reused");
    const pending = await store.markAssetDerivativePending("alice", "generation-alice", ASSET_IMAGE_DERIVATIVE_VERSION);
    assert.equal(pending.derivativeStatus, "pending");
    await store.completeProcessingJob("alice", id, {});
    assert.equal((await store.ensureMediaJob(input, { requeueTerminal: true })).status, "requeued");
    assert.equal((await store.listMediaJobs("alice", { assetId: "generation-alice" })).length, 1);
    assert.notEqual(assetDerivativeJobId({ owner: "bob", assetId: "generation-alice" }), id);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("asset library filters, updates, and preserves assets when a category is deleted", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-library-filter-"));
  const store = createAssetLibraryStore({ dbPath: path.join(dir, "app.db") });
  try {
    await store.init();
    await store.createCategory({
      id: "category-scene",
      owner: "alice",
      name: "雨夜街道",
      kind: "scene"
    });
    await store.createAsset({
      id: "asset-scene",
      owner: "alice",
      name: "雨夜街道远景",
      kind: "scene",
      categoryId: "category-scene",
      sourceType: "upload",
      referenceUrl: "/api/stored-reference?file=scene.png",
      tags: ["赛博", "雨夜"]
    });

    assert.equal((await store.listAssets("alice", { kind: "scene" })).total, 1);
    assert.equal((await store.listAssets("alice", { query: "赛博" })).total, 1);
    assert.equal((await store.listAssets("alice", { query: "不存在" })).total, 0);

    const updated = await store.updateAsset("alice", "asset-scene", {
      name: "雨夜街道大全景",
      kind: "scene",
      categoryId: "category-scene",
      tags: ["定稿"]
    });
    assert.equal(updated.name, "雨夜街道大全景");
    assert.deepEqual(updated.tags, ["定稿"]);

    assert.equal(await store.deleteCategory("alice", "category-scene"), 1);
    const preserved = await store.findAssetById("alice", "asset-scene");
    assert.equal(preserved.categoryId, "");
    assert.equal(preserved.categoryName, "");
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("asset library incrementally migrates legacy rows and backfills canonical identity", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-library-migration-"));
  const dbPath = path.join(dir, "app.db");
  const legacy = new DatabaseSync(dbPath);
  legacy.exec(`
    CREATE TABLE asset_library_categories (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      UNIQUE(owner, kind, name)
    );
    CREATE TABLE asset_library_items (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      categoryId TEXT,
      sourceType TEXT NOT NULL,
      sourceHistoryId TEXT,
      referenceUrl TEXT NOT NULL,
      thumbnailUrl TEXT,
      width INTEGER,
      height INTEGER,
      bytes INTEGER,
      mime TEXT,
      tagsJson TEXT NOT NULL,
      notes TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    INSERT INTO asset_library_items (
      id, owner, name, kind, categoryId, sourceType, sourceHistoryId,
      referenceUrl, thumbnailUrl, width, height, bytes, mime, tagsJson,
      notes, createdAt, updatedAt
    ) VALUES (
      'legacy-asset', 'alice', '旧生成图', 'character', NULL, 'generation', 'history-legacy',
      '/api/stored-reference?file=legacy.png', NULL, 100, 200, 300, 'image/png', '[]',
      '', '2026-07-20T00:00:00.000Z', '2026-07-20T00:00:00.000Z'
    );
  `);
  legacy.close();
  const store = createAssetLibraryStore({ dbPath });
  try {
    await store.init();
    const asset = await store.findAssetById("alice", "legacy-asset");
    assert.equal(asset.referenceFile, "legacy.png");
    assert.equal(asset.idempotencyKey, "generation:history-legacy");
    assert.equal(asset.status, "active");
    const migrated = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const columns = migrated.prepare("PRAGMA table_info(asset_library_items)").all().map((row) => row.name);
      assert.deepEqual(
        ["referenceFile", "deletedAt", "purgeAt", "idempotencyKey"].filter((name) => !columns.includes(name)),
        []
      );
    } finally {
      migrated.close();
    }
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("asset library batches are idempotent and trash supports restore, expiry, and purge", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-library-trash-"));
  const store = createAssetLibraryStore({ dbPath: path.join(dir, "app.db") });
  try {
    await store.init();
    await store.createCategory({
      id: "category-character",
      owner: "alice",
      name: "角色",
      kind: "character"
    });
    const first = await store.createAssets([
      {
        id: "asset-a",
        owner: "alice",
        name: "女主正面",
        kind: "character",
        categoryId: "category-character",
        sourceType: "generation",
        sourceHistoryId: "history-a",
        referenceUrl: "/api/stored-reference?file=asset-a.png",
        idempotencyKey: "generation:history-a"
      },
      {
        id: "asset-b",
        owner: "alice",
        name: "女主侧面",
        kind: "character",
        categoryId: "category-character",
        sourceType: "upload",
        referenceUrl: "/api/stored-reference?file=asset-b.png",
        idempotencyKey: "upload:operation:1"
      }
    ]);
    assert.equal(first.createdCount, 2);
    const replay = await store.createAssets([{
      id: "ignored-new-id",
      owner: "alice",
      name: "重复请求",
      kind: "character",
      sourceType: "generation",
      sourceHistoryId: "history-a",
      referenceUrl: "/api/stored-reference?file=asset-a.png",
      idempotencyKey: "generation:history-a"
    }]);
    assert.equal(replay.reusedCount, 1);
    assert.equal(replay.assets[0].id, "asset-a");
    const duplicateFileReplay = await store.createAssets([{
      id: "duplicate-file-id",
      owner: "alice",
      name: "同一原图的另一批请求",
      kind: "character",
      sourceType: "upload",
      referenceUrl: "/api/stored-reference?file=asset-a.png",
      idempotencyKey: "different-operation:0"
    }]);
    assert.equal(duplicateFileReplay.reusedCount, 1);
    assert.equal(duplicateFileReplay.assets[0].id, "asset-a");
    assert.equal((await store.listAssets("alice", { scope: "all" })).total, 2);

    const deletedAt = "2026-07-01T00:00:00.000Z";
    const trashed = await store.softDeleteAsset("alice", "asset-a", { now: deletedAt });
    assert.equal(trashed.status, "trashed");
    assert.equal(trashed.purgeAt, trashPurgeAt(deletedAt, 30));
    assert.equal((await store.listAssets("alice")).total, 1);
    assert.equal((await store.listAssets("alice", { scope: "trash" })).total, 1);
    assert.equal((await store.listCategories("alice"))[0].assetCount, 1);
    assert.equal((await store.listExpiredAssets({ now: "2026-07-30T23:59:59.999Z" })).length, 0);
    assert.equal((await store.listExpiredAssets({ now: "2026-07-31T00:00:00.000Z" }))[0].id, "asset-a");
    assert.equal(await store.purgeAsset("alice", "asset-b"), null);

    const restoredByReplay = await store.createAssets([{
      id: "another-ignored-id",
      owner: "alice",
      name: "恢复请求",
      kind: "character",
      sourceType: "generation",
      sourceHistoryId: "history-a",
      referenceUrl: "/api/stored-reference?file=asset-a.png",
      idempotencyKey: "generation:history-a"
    }]);
    assert.equal(restoredByReplay.restoredCount, 1);
    assert.equal(restoredByReplay.assets[0].status, "active");
    await store.softDeleteAsset("alice", "asset-a", { now: deletedAt });
    assert.equal((await store.restoreAsset("alice", "asset-a", { now: "2026-07-02T00:00:00.000Z" })).status, "active");
    await store.softDeleteAsset("alice", "asset-a", { now: deletedAt });
    assert.equal((await store.purgeAsset("alice", "asset-a")).id, "asset-a");
    assert.equal(await store.findAssetById("alice", "asset-a"), null);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("asset library expiry selection respects the 100 item cleanup batch boundary", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-library-expiry-boundary-"));
  const dbPath = path.join(dir, "app.db");
  const store = createAssetLibraryStore({ dbPath });
  try {
    await store.init();
    const assets = Array.from({ length: 101 }, (_value, index) => ({
      id: `expired-${String(index + 1).padStart(3, "0")}`,
      owner: "alice",
      name: `Expired ${index + 1}`,
      kind: "other",
      sourceType: "upload",
      referenceUrl: `/api/stored-reference?file=expired-${index + 1}.png`
    }));
    for (let index = 0; index < assets.length; index += 12) {
      await store.createAssets(assets.slice(index, index + 12));
    }
    const database = new DatabaseSync(dbPath);
    database.prepare(`
      UPDATE asset_library_items
      SET deletedAt = ?, purgeAt = ?, updatedAt = ?
      WHERE owner = ?
    `).run(
      "2026-07-01T00:00:00.000Z",
      "2026-07-31T00:00:00.000Z",
      "2026-07-01T00:00:00.000Z",
      "alice"
    );
    database.close();
    const expired = await store.listExpiredAssets({
      now: "2026-08-01T00:00:00.000Z",
      limit: 100
    });
    assert.equal(expired.length, 100);
    assert.equal((await store.listAssets("alice", { scope: "trash", limit: 200 })).total, 101);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("asset library nested transaction reuses its boundary and rolls back as one unit", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-library-transaction-"));
  const store = createAssetLibraryStore({ dbPath: path.join(dir, "app.db") });
  try {
    await store.init();
    await assert.rejects(
      store.withTransaction(async (transactionDatabase) => {
        await store.createAssets([{
          id: "rolled-back",
          owner: "alice",
          name: "回滚素材",
          kind: "other",
          sourceType: "upload",
          referenceUrl: "/api/stored-reference?file=rollback.png"
        }], { transactionDatabase });
        await store.withTransaction(async (nestedDatabase) => {
          assert.equal(nestedDatabase, transactionDatabase);
          throw new Error("rollback");
        });
      }),
      /rollback/
    );
    assert.equal((await store.listAssets("alice", { scope: "all" })).total, 0);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("project order is owner-scoped, persistent, validated as a complete set, and restored projects append", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-library-project-order-"));
  const dbPath = path.join(dir, "app.db");
  let store = createAssetLibraryStore({ dbPath });
  try {
    await store.init();
    for (const id of ["alice-a", "alice-b", "alice-c"]) {
      await store.createProject({ id, owner: "alice", name: id });
    }
    await store.createProject({ id: "bob-a", owner: "bob", name: "Bob A" });

    assert.deepEqual((await store.listProjects("alice")).map((project) => project.id), ["alice-a", "alice-b", "alice-c"]);
    assert.deepEqual(
      (await store.reorderProjects("alice", ["alice-c", "alice-a", "alice-b"])).map((project) => project.id),
      ["alice-c", "alice-a", "alice-b"]
    );
    assert.deepEqual((await store.listProjects("bob")).map((project) => project.id), ["bob-a"]);

    for (const invalidIds of [
      ["alice-c", "alice-a"],
      ["alice-c", "alice-a", "alice-a"],
      ["alice-c", "alice-a", "bob-a"]
    ]) {
      await assert.rejects(store.reorderProjects("alice", invalidIds), /complete active project set/i);
    }
    assert.deepEqual((await store.listProjects("alice")).map((project) => project.id), ["alice-c", "alice-a", "alice-b"]);

    await store.softDeleteProject("alice", "alice-b", { now: "2026-08-25T02:10:00.000Z" });
    assert.deepEqual((await store.listProjects("alice")).map((project) => project.id), ["alice-c", "alice-a"]);
    await store.restoreProject("alice", "alice-b", { now: "2026-08-25T02:11:00.000Z" });
    assert.deepEqual((await store.listProjects("alice")).map((project) => project.id), ["alice-c", "alice-a", "alice-b"]);

    store.close();
    store = createAssetLibraryStore({ dbPath });
    await store.init();
    assert.deepEqual((await store.listProjects("alice")).map((project) => project.id), ["alice-c", "alice-a", "alice-b"]);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("project order migration preserves the previous updated-time and name ordering", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-library-project-order-migration-"));
  const dbPath = path.join(dir, "app.db");
  const legacyDb = new DatabaseSync(dbPath);
  legacyDb.exec(`
    CREATE TABLE asset_library_projects (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      isDefault INTEGER NOT NULL DEFAULT 0,
      deletedAt TEXT,
      purgeAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      UNIQUE(owner, name)
    )
  `);
  const insert = legacyDb.prepare(`
    INSERT INTO asset_library_projects (
      id, owner, name, description, isDefault, deletedAt, purgeAt, createdAt, updatedAt
    ) VALUES (?, 'alice', ?, '', 0, NULL, NULL, ?, ?)
  `);
  insert.run("project-older", "旧项目", "2026-08-20T00:00:00.000Z", "2026-08-20T00:00:00.000Z");
  insert.run("project-new-b", "B 项目", "2026-08-21T00:00:00.000Z", "2026-08-21T00:00:00.000Z");
  insert.run("project-new-a", "A 项目", "2026-08-21T00:00:00.000Z", "2026-08-21T00:00:00.000Z");
  legacyDb.close();

  const store = createAssetLibraryStore({ dbPath });
  try {
    await store.init();
    const projects = await store.listProjects("alice");
    assert.deepEqual(projects.map((project) => project.id), ["project-new-a", "project-new-b", "project-older"]);
    assert.deepEqual(projects.map((project) => project.sortOrder), [0, 1, 2]);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("asset library serializes independent top-level transactions", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-library-transaction-queue-"));
  const store = createAssetLibraryStore({ dbPath: path.join(dir, "app.db") });
  try {
    await store.init();
    const order = [];
    let releaseFirst;
    let markFirstEntered;
    const firstEntered = new Promise((resolve) => {
      markFirstEntered = resolve;
    });
    const firstGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    const first = store.withTransaction(async () => {
      order.push("first-start");
      markFirstEntered();
      await firstGate;
      order.push("first-end");
    });
    await firstEntered;
    const second = store.withTransaction(async () => {
      order.push("second");
    });
    await Promise.resolve();
    assert.deepEqual(order, ["first-start"]);
    releaseFirst();
    await Promise.all([first, second]);
    assert.deepEqual(order, ["first-start", "first-end", "second"]);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

