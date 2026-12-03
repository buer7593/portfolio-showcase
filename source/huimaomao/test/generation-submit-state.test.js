import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  buildGenerationPayloads,
  migrateStoredGenerationModel,
  normalizeGenerationModel
} from "../public/generation-submit-state.js";
import * as serverState from "../server.js";
import { createHistoryStore } from "../history-store.js";

const { isStuckSubmittingHistoryRecord } = serverState;

test("single image generation payload does not include batch fields", () => {
  const payloads = buildGenerationPayloads({ prompt: "one", model: "nano" }, 1, () => "batch-id");

  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].prompt, "one");
  assert.equal(Object.hasOwn(payloads[0], "batchGroupId"), false);
  assert.equal(Object.hasOwn(payloads[0], "batchIndex"), false);
  assert.equal(Object.hasOwn(payloads[0], "batchTotal"), false);
});

test("multi image generation payloads share a batch group", () => {
  const payloads = buildGenerationPayloads({ prompt: "two" }, 2, () => "batch-id");

  assert.equal(payloads.length, 2);
  assert.deepEqual(payloads.map((payload) => payload.batchGroupId), ["batch-id", "batch-id"]);
  assert.deepEqual(payloads.map((payload) => payload.batchIndex), [1, 2]);
  assert.deepEqual(payloads.map((payload) => payload.batchTotal), [2, 2]);
});

test("multi image generation payloads preserve reference images for every item", () => {
  const references = ["/api/stored-reference?file=ref.png"];
  const payloads = buildGenerationPayloads({ prompt: "two", images: references }, 3, () => "batch-id");

  assert.deepEqual(payloads.map((payload) => payload.images), [references, references, references]);
});

test("legacy VIP submissions and stored model settings migrate without mutating history payloads", () => {
  const historyPayload = { model: "gpt-image-2-vip", prompt: "legacy" };
  const payloads = buildGenerationPayloads(historyPayload, 1, () => "batch-id");
  const values = new Map([
    ["grsai-image-model", "gpt-image-2-vip"],
    ["grsai-image-model-v1", "gpt-image-2-vip"]
  ]);
  const storage = {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => values.set(key, value)
  };

  assert.equal(normalizeGenerationModel("gpt-image-2-vip"), "gpt-image-2");
  assert.equal(payloads[0].model, "gpt-image-2.6-sunburst");
  assert.equal(historyPayload.model, "gpt-image-2-vip");
  assert.equal(migrateStoredGenerationModel(storage), "gpt-image-2.6-sunburst");
  assert.equal(values.get("grsai-image-model"), "gpt-image-2.6-sunburst");
  assert.equal(values.get("grsai-image-model-v1"), "gpt-image-2.6-sunburst");
});

test("legacy Banana selections migrate to the replacement 4K models", () => {
  const values = new Map([
    ["grsai-image-model", "nano-banana-pro"],
    ["grsai-image-model-v1", "nano-banana-2"]
  ]);
  const storage = {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => values.set(key, value)
  };

  assert.equal(normalizeGenerationModel("nano-banana-pro"), "nano-banana-pro-4k-vip");
  assert.equal(normalizeGenerationModel("nano-banana-2"), "nano-banana-2-4k-cl");
  assert.equal(migrateStoredGenerationModel(storage), "nano-banana-pro-4k-vip");
  assert.equal(values.get("grsai-image-model"), "nano-banana-pro-4k-vip");
  assert.equal(values.get("grsai-image-model-v1"), "nano-banana-2-4k-cl");
});

test("interrupted submission recovery only targets prior-process records without task ids or result images", () => {
  const processStartedAt = "2026-07-01T16:00:00.000Z";
  const interrupted = {
    localId: "interrupted",
    status: "submitting",
    createdAt: "2026-07-01T15:55:00.000Z",
    updatedAt: "2026-07-01T15:55:00.000Z"
  };
  const eligible = (record) => isStuckSubmittingHistoryRecord(record, { processStartedAt });

  assert.equal(eligible(interrupted), true);
  assert.equal(eligible({ ...interrupted, status: "created" }), true);
  assert.equal(eligible({ ...interrupted, status: "running" }), true);
  assert.equal(eligible({ ...interrupted, status: "failed" }), false);
  assert.equal(eligible({ ...interrupted, id: "task-id" }), false);
  assert.equal(eligible({ ...interrupted, raw: { taskId: "raw-task-id" } }), false);
  for (const field of [
    "url",
    "originalUrl",
    "previewUrl",
    "thumbnailUrl",
    "storedImage",
    "storedPreview",
    "storedThumbnail",
    "cosImageKey",
    "cosPreviewKey",
    "cosThumbnailKey"
  ]) {
    assert.equal(eligible({ ...interrupted, [field]: `${field}.png` }), false, field);
  }
  assert.equal(eligible({ ...interrupted, raw: { results: [{ url: "raw-result.png" }] } }), false);
  assert.equal(eligible({ ...interrupted, updatedAt: processStartedAt }), false);
  assert.equal(eligible({ ...interrupted, updatedAt: "2026-07-01T16:00:00.001Z" }), false);
  assert.equal(eligible({ ...interrupted, updatedAt: "not-a-date" }), false);
});

test("startup recovery fails interrupted records once while preserving payload and reference images", async () => {
  const recoverInterruptedSubmissionHistory = serverState.recoverInterruptedSubmissionHistory;
  assert.equal(typeof recoverInterruptedSubmissionHistory, "function");

  const processStartedAt = "2026-07-01T16:00:00.000Z";
  const recoveredAt = "2026-07-01T16:00:05.000Z";
  let records = [{
    localId: "interrupted",
    owner: "artist",
    status: "submitting",
    createdAt: "2026-07-01T15:55:00.000Z",
    updatedAt: "2026-07-01T15:55:00.000Z",
    progress: 0,
    raw: { requestAcceptedLocally: true },
    payload: {
      prompt: "保留提示词",
      images: ["/api/stored-reference?file=keep-reference.png"]
    }
  }, {
    localId: "current-process",
    status: "submitting",
    createdAt: "2026-07-01T16:00:01.000Z",
    updatedAt: "2026-07-01T16:00:01.000Z",
    payload: { prompt: "本进程任务" }
  }];
  const writes = [];
  const store = {
    async readAll() {
      return records;
    },
    async upsert(record) {
      writes.push(record);
      records = records.map((item) => item.localId === record.localId ? record : item);
      return record;
    }
  };

  const first = await recoverInterruptedSubmissionHistory({ store, processStartedAt, recoveredAt });

  assert.deepEqual(first, { scanned: 2, recovered: 1 });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].status, "failed");
  assert.equal(writes[0].progress, 0);
  assert.match(writes[0].error, /服务重启.*重新发起/);
  assert.deepEqual(writes[0].payload, {
    prompt: "保留提示词",
    images: ["/api/stored-reference?file=keep-reference.png"]
  });
  assert.deepEqual(writes[0].raw, {
    requestAcceptedLocally: true,
    interruptedSubmissionRecovery: {
      previousStatus: "submitting",
      processStartedAt,
      recoveredAt
    }
  });

  const second = await recoverInterruptedSubmissionHistory({ store, processStartedAt, recoveredAt });
  assert.deepEqual(second, { scanned: 2, recovered: 0 });
  assert.equal(writes.length, 1);
});

test("SQLite rehearsal recovers exactly the three frozen interrupted submissions", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "hm-20260806-003-rehearsal-"));
  const store = createHistoryStore({ dbPath: path.join(root, "site.db") });
  const processStartedAt = "2026-08-05T00:57:52.000+08:00";
  const recoveredAt = "2026-08-06T15:30:00.000+08:00";
  const targetIds = [
    "1785862585720-bec07913bb73c",
    "1785862597173-2ec364b8996dc8",
    "1785862642003-e5a0484f0e264"
  ];
  try {
    await store.init();
    for (const [index, localId] of targetIds.entries()) {
      await store.upsert({
        localId,
        owner: "xiaoxian",
        status: "submitting",
        createdAt: `2026-08-05T00:5${6 + Math.min(index, 1)}:00.000+08:00`,
        updatedAt: `2026-08-05T00:5${6 + Math.min(index, 1)}:30.000+08:00`,
        progress: 0,
        payload: {
          model: "nano-banana-2-4k-cl",
          prompt: `frozen-${index + 1}`,
          images: [`/api/stored-reference?file=frozen-${index + 1}.png`]
        }
      });
    }
    await store.upsert({
      localId: "has-upstream-id",
      id: "upstream-task-id",
      status: "submitting",
      createdAt: "2026-08-05T00:56:00.000+08:00",
      updatedAt: "2026-08-05T00:56:30.000+08:00",
      payload: { prompt: "must remain pending" }
    });
    const before = new Map((await store.readAll()).map((record) => [record.localId, record]));

    const result = await serverState.recoverInterruptedSubmissionHistory({
      store,
      processStartedAt,
      recoveredAt
    });
    const after = new Map((await store.readAll()).map((record) => [record.localId, record]));

    assert.deepEqual(result, { scanned: 4, recovered: 3 });
    assert.equal(after.get("has-upstream-id").status, "submitting");
    for (const localId of targetIds) {
      const previous = before.get(localId);
      const recovered = after.get(localId);
      assert.equal(recovered.status, "failed");
      assert.equal(recovered.updatedAt, recoveredAt);
      assert.match(recovered.error, /服务重启.*重新发起/);
      assert.deepEqual(recovered.payload, previous.payload);
      assert.equal(recovered.owner, previous.owner);
      assert.equal(recovered.localId, previous.localId);
      assert.equal(
        recovered.raw.interruptedSubmissionRecovery.previousStatus,
        "submitting"
      );
    }
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
