import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createAssetLibraryStore, trashPurgeAt } from "../asset-library-store.js";
import { DatabaseSync } from "../sqlite.js";

async function withStore(prefix, callback) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  const dbPath = path.join(dir, "app.db");
  const store = createAssetLibraryStore({ dbPath });
  try {
    await store.init();
    await callback(store, dbPath);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("legacy categories migrate to groups in the default unfiled project without changing ids", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "asset-media-migration-"));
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
    INSERT INTO asset_library_categories
      (id, owner, name, kind, createdAt, updatedAt)
    VALUES
      ('legacy-scene', 'alice', '场景', 'scene', '2026-07-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z');
    INSERT INTO asset_library_items (
      id, owner, name, kind, categoryId, sourceType, sourceHistoryId,
      referenceUrl, thumbnailUrl, width, height, bytes, mime, tagsJson,
      notes, createdAt, updatedAt
    ) VALUES (
      'legacy-image', 'alice', '旧场景图', 'scene', 'legacy-scene', 'generation', 'history-1',
      '/api/stored-reference?file=legacy.png', '/api/stored-reference?file=legacy-thumb.webp',
      1280, 720, 1024, 'image/png', '[]', '',
      '2026-07-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z'
    );
  `);
  legacy.close();

  const store = createAssetLibraryStore({ dbPath });
  try {
    await store.init();
    const projects = await store.listProjects("alice");
    assert.equal(projects.length, 1);
    assert.equal(projects[0].name, "未归档素材");
    assert.equal(projects[0].isDefault, true);

    const groups = await store.listGroups("alice", { projectId: projects[0].id });
    assert.equal(groups.length, 1);
    assert.equal(groups[0].id, "legacy-scene");
    assert.equal(groups[0].legacyCategoryId, "legacy-scene");

    const asset = await store.findAssetById("alice", "legacy-image");
    assert.equal(asset.id, "legacy-image");
    assert.equal(asset.projectId, projects[0].id);
    assert.equal(asset.groupId, "legacy-scene");
    assert.equal(asset.categoryId, "legacy-scene");
    assert.equal(asset.mediaType, "image");
    assert.equal(asset.fps, null);
    assert.equal(asset.processingStatus, "ready");
    assert.equal(asset.sourceRecordId, "history-1");
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("asset groups form an owner and project scoped folder tree without cycles", async () => {
  await withStore("asset-media-group-tree-", async (store) => {
    await store.createProject({ id: "tree-project", owner: "alice", name: "树项目" });
    await store.createProject({ id: "other-project", owner: "alice", name: "另一个项目" });
    await store.createProject({ id: "bob-project", owner: "bob", name: "Bob 项目" });
    await store.createGroup({ id: "folder-root", owner: "alice", projectId: "tree-project", name: "角色", kind: "character" });
    const child = await store.createGroup({ id: "folder-child", owner: "alice", projectId: "tree-project", name: "主角", kind: "character", parentGroupId: "folder-root" });
    assert.equal(child.parentGroupId, "folder-root");
    assert.equal((await store.listGroups("alice", { projectId: "tree-project" })).find((item) => item.id === "folder-child").parentGroupId, "folder-root");
    await assert.rejects(
      store.createGroup({ id: "foreign-parent", owner: "alice", projectId: "other-project", name: "越界", kind: "other", parentGroupId: "folder-root" }),
      /parent group does not belong/u
    );
    await assert.rejects(
      store.updateGroup("alice", "folder-root", { parentGroupId: "folder-child" }),
      /hierarchy cannot contain a cycle/u
    );
    await assert.rejects(
      store.updateGroup("alice", "folder-root", { projectId: "other-project" }),
      /with children cannot move across projects/u
    );
    await assert.rejects(
      store.createGroup({ id: "bob-child", owner: "alice", projectId: "tree-project", name: "越权", kind: "other", parentGroupId: "bob-project" }),
      /parent group does not belong/u
    );
  });
});

test("projects, groups, links, and full media metadata remain owner-scoped", async () => {
  await withStore("asset-media-projects-", async (store) => {
    for (const project of [
      { id: "project-a", owner: "alice", name: "第一集" },
      { id: "project-b", owner: "alice", name: "第二集" },
      { id: "project-private", owner: "bob", name: "Bob 项目" }
    ]) {
      await store.createProject(project);
    }
    await store.createGroup({
      id: "group-a",
      owner: "alice",
      projectId: "project-a",
      name: "成片",
      kind: "other"
    });
    await store.createGroup({
      id: "group-b",
      owner: "alice",
      projectId: "project-b",
      name: "成片",
      kind: "other"
    });

    const sha256 = "a".repeat(64);
    await store.createAsset({
      id: "video-a",
      owner: "alice",
      projectId: "project-a",
      groupId: "group-a",
      name: "第一集粗剪",
      kind: "other",
      mediaType: "video",
      sourceType: "story",
      sourceRecordId: "story-1",
      sourceArtifactId: "roughcut",
      referenceUrl: "/api/asset-library/media/video-a",
      cosObject: "asset-library/alice/video-a.mp4",
      previewObject: "asset-library/alice/video-a-poster.webp",
      width: 1920,
      height: 1080,
      durationMs: 12_345,
      fps: 23.976,
      bytes: 25 * 1024 * 1024,
      mime: "video/mp4",
      sha256,
      processingStatus: "ready",
      tags: ["分镜", "审批产物"]
    });
    await store.createAsset({
      id: "image-b",
      owner: "alice",
      projectId: "project-b",
      groupId: "group-b",
      name: "海报",
      kind: "other",
      mediaType: "image",
      sourceType: "sync",
      sourceRecordId: "video-project-2",
      sourceArtifactId: "poster",
      referenceUrl: "/api/asset-library/media/image-b",
      cosObject: "asset-library/alice/image-b.png",
      processingStatus: "pending"
    });

    const page = await store.listAssets("alice", {
      projectId: "project-a",
      groupId: "group-a",
      mediaType: "video",
      processingStatus: "ready",
      sort: "bytes",
      order: "desc"
    });
    assert.equal(page.total, 1);
    assert.equal(page.assets[0].categoryId, "group-a");
    assert.equal(page.assets[0].categoryName, "成片");
    assert.equal(page.assets[0].mediaType, "video");
    assert.equal(page.assets[0].durationMs, 12_345);
    assert.equal(page.assets[0].fps, 23.976);
    assert.equal(page.assets[0].sha256, sha256);
    assert.equal((await store.findAssetById("alice", "video-a")).fps, 23.976);

    const updatedVideo = await store.updateAsset("alice", "video-a", { fps: 60 });
    assert.equal(updatedVideo.fps, 60);
    assert.equal((await store.listAssets("alice", { mediaType: "video" })).assets[0].fps, 60);

    const clearedVideo = await store.updateAsset("alice", "video-a", { fps: 0 });
    assert.equal(clearedVideo.fps, null);
    assert.equal((await store.findAssetById("alice", "video-a")).fps, null);
    assert.equal(await store.findAssetById("bob", "video-a"), null);
    assert.equal(
      (await store.findAssetBySource("alice", {
        sourceType: "story",
        sourceRecordId: "story-1",
        sourceArtifactId: "roughcut"
      })).id,
      "video-a"
    );

    await store.upsertProjectLink({
      owner: "alice",
      projectId: "project-a",
      linkType: "story",
      linkId: "story-project-1"
    });
    await store.upsertProjectLink({
      owner: "alice",
      projectId: "project-a",
      linkType: "story",
      linkId: "story-project-1"
    });
    assert.equal((await store.listProjectLinks("alice", "project-a")).length, 1);
    assert.equal((await store.listProjectLinks("bob")).length, 0);
    assert.equal(
      await store.deleteProjectLink("alice", "project-a", "story", "story-project-1"),
      1
    );
  });
});

test("production history filters by creation window and keeps a stable newest-first order", async () => {
  await withStore("asset-media-created-filter-", async (store) => {
    for (const asset of [
      { id: "asset-a", createdAt: "2026-08-20T02:00:00.000Z" },
      { id: "asset-b", createdAt: "2026-08-21T02:00:00.000Z" },
      { id: "asset-c", createdAt: "2026-08-21T02:00:00.000Z" },
      { id: "asset-d", createdAt: "2026-08-22T02:00:00.000Z" }
    ]) {
      await store.createAsset({
        ...asset,
        owner: "alice",
        name: asset.id,
        kind: "other",
        mediaType: "image",
        sourceType: "generation",
        referenceUrl: `/api/stored-reference?file=${asset.id}.png`,
        updatedAt: "2026-08-24T00:00:00.000Z"
      });
    }
    const page = await store.listAssets("alice", {
      createdFrom: "2026-08-21T00:00:00.000Z",
      createdTo: "2026-08-22T00:00:00.000Z",
      sort: "created",
      order: "desc"
    });
    assert.deepEqual(page.assets.map((asset) => asset.id), ["asset-c", "asset-b"]);
    assert.equal(page.total, 2);
  });
});

test("fps metadata only preserves finite positive values", async () => {
  await withStore("asset-media-fps-", async (store) => {
    const inputs = [
      ["fractional", 29.97, 29.97],
      ["numeric-string", "24", 24],
      ["zero", 0, null],
      ["negative", -1, null],
      ["infinity", Number.POSITIVE_INFINITY, null],
      ["nan", Number.NaN, null],
      ["invalid-string", "not-a-number", null]
    ];

    for (const [id, fps, expected] of inputs) {
      const asset = await store.createAsset({
        id: `video-${id}`,
        owner: "alice",
        name: id,
        kind: "other",
        mediaType: "video",
        referenceUrl: `/api/asset-library/media/video-${id}`,
        cosObject: `asset-library/alice/video-${id}.mp4`,
        fps
      });
      assert.equal(asset.fps, expected);
    }
  });
});

test("project, group, and item trash use 30 day retention and restore their own descendants", async () => {
  await withStore("asset-media-trash-", async (store) => {
    await store.createProject({ id: "project-a", owner: "alice", name: "第一集" });
    await store.createGroup({
      id: "group-a",
      owner: "alice",
      projectId: "project-a",
      name: "角色",
      kind: "character"
    });
    await store.createAsset({
      id: "image-a",
      owner: "alice",
      projectId: "project-a",
      groupId: "group-a",
      name: "女主",
      kind: "character",
      mediaType: "image",
      referenceUrl: "/api/asset-library/media/image-a",
      cosObject: "asset-library/alice/image-a.png"
    });

    const projectDeletedAt = "2026-07-01T00:00:00.000Z";
    const trashedProject = await store.softDeleteProject("alice", "project-a", {
      now: projectDeletedAt
    });
    assert.equal(trashedProject.purgeAt, trashPurgeAt(projectDeletedAt, 30));
    assert.equal((await store.listGroups("alice", { scope: "trash" }))[0].id, "group-a");
    assert.equal((await store.listAssets("alice", { scope: "trash" })).assets[0].id, "image-a");
    assert.equal((await store.listExpiredProjects({ now: "2026-07-31T00:00:00.000Z" }))[0].id, "project-a");

    await store.restoreProject("alice", "project-a", { now: "2026-07-02T00:00:00.000Z" });
    assert.equal((await store.listGroups("alice")).length, 1);
    assert.equal((await store.listAssets("alice")).total, 1);

    const groupDeletedAt = "2026-07-03T00:00:00.000Z";
    await store.softDeleteGroup("alice", "group-a", { now: groupDeletedAt });
    assert.equal((await store.listExpiredGroups({ now: "2026-08-02T00:00:00.000Z" }))[0].id, "group-a");
    await store.restoreGroup("alice", "group-a", { now: "2026-07-04T00:00:00.000Z" });
    assert.equal((await store.listAssets("alice")).total, 1);
  });
});

test("large upload sessions and persistent media processing jobs survive state transitions", async () => {
  await withStore("asset-media-jobs-", async (store) => {
    await store.createProject({ id: "project-a", owner: "alice", name: "视频项目" });
    await store.createGroup({
      id: "group-a",
      owner: "alice",
      projectId: "project-a",
      name: "音频",
      kind: "other"
    });
    const declaredBytes = 512 * 1024 * 1024;
    await store.createUploadSession({
      id: "upload-a",
      owner: "alice",
      projectId: "project-a",
      groupId: "group-a",
      name: "旁白.wav",
      mediaType: "audio",
      declaredMime: "audio/wav",
      declaredBytes,
      objectKey: "asset-library/alice/audio-a.wav",
      multipartUploadId: "cos-upload-id",
      partSize: 8 * 1024 * 1024,
      expiresAt: "2026-07-26T00:00:00.000Z"
    });
    const uploaded = await store.updateUploadSession("alice", "upload-a", {
      observedMime: "audio/wav",
      observedBytes: declaredBytes,
      parts: [
        { PartNumber: 1, ETag: "etag-1", Bytes: 8 * 1024 * 1024 },
        { PartNumber: 2, ETag: "etag-2", Bytes: 8 * 1024 * 1024 }
      ],
      status: "completed",
      completedAt: "2026-07-25T00:00:00.000Z"
    });
    assert.equal(uploaded.declaredBytes, declaredBytes);
    assert.equal(uploaded.observedBytes, declaredBytes);
    assert.equal(uploaded.parts.length, 2);
    assert.deepEqual(uploaded.parts.map((part) => part.partNumber), [1, 2]);
    assert.deepEqual(uploaded.parts.map((part) => part.bytes), [8 * 1024 * 1024, 8 * 1024 * 1024]);
    assert.equal((await store.listUploadSessions("alice", { status: "completed" })).length, 1);
    assert.equal(await store.findUploadSession("bob", "upload-a"), null);

    await store.createAsset({
      id: "audio-a",
      owner: "alice",
      projectId: "project-a",
      groupId: "group-a",
      name: "旁白",
      kind: "other",
      mediaType: "audio",
      referenceUrl: "/api/asset-library/media/audio-a",
      cosObject: "asset-library/alice/audio-a.wav",
      mime: "audio/wav"
    });
    await store.enqueueMediaJob({
      id: "job-a",
      owner: "alice",
      assetId: "audio-a",
      type: "audio-waveform",
      payload: { previewObject: "asset-library/alice/audio-a-waveform.webp" },
      maxAttempts: 2
    });
    const claimed = await store.claimProcessingJob({
      owner: "alice",
      now: "2026-07-25T00:00:00.000Z",
      leaseMs: 60_000
    });
    assert.equal(claimed.id, "job-a");
    assert.equal(claimed.status, "processing");
    assert.equal(claimed.attempts, 1);

    const updated = await store.updateMediaJob("alice", "job-a", {
      result: { width: 1200, height: 180 },
      status: "processing"
    });
    assert.equal(updated.result.width, 1200);
    const retry = await store.failProcessingJob("alice", "job-a", "ffmpeg temporary failure", {
      now: "2026-07-25T00:01:00.000Z",
      nextAttemptAt: "2026-07-25T00:01:30.000Z"
    });
    assert.equal(retry.status, "queued");
    const claimedAgain = await store.claimProcessingJob({
      owner: "alice",
      now: "2026-07-25T00:01:31.000Z"
    });
    assert.equal(claimedAgain.attempts, 2);
    const completed = await store.completeProcessingJob(
      "alice",
      "job-a",
      { previewObject: "asset-library/alice/audio-a-waveform.webp" },
      { now: "2026-07-25T00:02:00.000Z" }
    );
    assert.equal(completed.status, "completed");
    assert.equal(completed.result.previewObject, "asset-library/alice/audio-a-waveform.webp");
    assert.equal((await store.listMediaJobs("alice", { status: "completed" })).length, 1);
  });
});
