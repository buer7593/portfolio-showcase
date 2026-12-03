import assert from "node:assert/strict";
import test from "node:test";

import { createVideoGenerationStore } from "../video-generation-store.js";

test("video generation tasks are isolated by owner and persist provider state", async () => {
  const store = createVideoGenerationStore({ dbPath: ":memory:" });
  await store.init();
  try {
    const created = await store.create({
      id: "video-1",
      owner: "alice",
      provider: "ark",
      providerTaskId: "ark-task-1",
      model: "doubao-seedance-2-0-260128",
      mode: "first_frame",
      status: "queued",
      prompt: "镜头缓慢推进",
      inputs: [{ assetId: "asset-1", mediaType: "image", role: "first_frame" }]
    });
    assert.equal(created.status, "queued");
    assert.equal((await store.findById("bob", "video-1")), null);
    assert.equal((await store.findByProviderTaskId("ark", "ark-task-1")).owner, "alice");

    await store.upsert({
      ...created,
      status: "running",
      updatedAt: "2026-07-26T01:00:00.000Z"
    });
    const page = await store.listByOwner("alice", { limit: 20, offset: 0 });
    assert.equal(page.total, 1);
    assert.equal(page.tasks[0].status, "running");
    assert.deepEqual((await store.listRecoverable()).map((item) => item.id), ["video-1"]);

    await store.upsert({
      ...page.tasks[0],
      status: "succeeded",
      outputs: [{ kind: "video", cosObject: "video/alice/video-1.mp4" }]
    });
    assert.equal((await store.listRecoverable()).length, 0);
    assert.equal(await store.deleteById("bob", "video-1"), 0);
    assert.equal(await store.deleteById("alice", "video-1"), 1);
  } finally {
    store.close();
  }
});

test("video generation store rejects invalid task state", async () => {
  const store = createVideoGenerationStore({ dbPath: ":memory:" });
  await store.init();
  try {
    await assert.rejects(
      store.create({
        id: "video-bad",
        owner: "alice",
        model: "doubao-seedance-2-0-260128",
        status: "unknown"
      }),
      /Unsupported video generation status/
    );
  } finally {
    store.close();
  }
});

test("video generation store guards retries, stale submissions and terminal state races", async () => {
  const store = createVideoGenerationStore({ dbPath: ":memory:" });
  await store.init();
  try {
    const submitting = await store.create({
      id: "video-attempt",
      owner: "alice",
      provider: "ark",
      providerTaskId: null,
      attemptId: "attempt-new",
      model: "doubao-seedance-2-0-260128",
      mode: "text",
      status: "submitting",
      updatedAt: "2020-01-01T00:00:00.000Z"
    });
    assert.equal(await store.bindProviderTaskId(submitting.id, "ark-old", {
      expectedAttemptId: "attempt-old"
    }), null);
    const bound = await store.bindProviderTaskId(submitting.id, "ark-new", {
      expectedAttemptId: "attempt-new",
      status: "queued"
    });
    assert.equal(bound.providerTaskId, "ark-new");

    const claimed = await store.claimForArchiving(submitting.id);
    assert.equal(claimed.status, "archiving");
    assert.equal(await store.claimForArchiving(submitting.id), null);

    await store.upsert({
      ...claimed,
      status: "cancelled",
      updatedAt: new Date().toISOString()
    });
    assert.equal(await store.updateIfActive({
      ...claimed,
      status: "succeeded",
      updatedAt: new Date().toISOString()
    }), null);
    assert.equal((await store.findById("alice", submitting.id)).status, "cancelled");

    await store.create({
      id: "video-stale",
      owner: "alice",
      provider: "ark",
      providerTaskId: null,
      model: "doubao-seedance-2-0-260128",
      mode: "text",
      status: "submitting",
      updatedAt: "2020-01-01T00:00:00.000Z"
    });
    const expired = await store.expireStaleSubmitting({ olderThanMs: 60_000 });
    assert.deepEqual(expired.map((task) => task.id), ["video-stale"]);
    assert.equal(expired[0].status, "failed");
    assert.equal(expired[0].phase, "submission_unknown");
  } finally {
    store.close();
  }
});

test("conditional retry reservation cannot overwrite a callback-bound task", async () => {
  const store = createVideoGenerationStore({ dbPath: ":memory:" });
  await store.init();
  try {
    const failed = await store.create({
      id: "video-retry-race",
      owner: "alice",
      provider: "ark",
      providerTaskId: null,
      attemptId: "attempt-original",
      model: "doubao-seedance-2-0-260128",
      mode: "text",
      status: "failed",
      phase: "submission_unknown",
      updatedAt: "2026-07-26T02:00:00.000Z"
    });
    const callbackBound = await store.bindProviderTaskId(failed.id, "ark-recovered", {
      expectedAttemptId: failed.attemptId,
      status: "queued"
    });
    assert.equal(callbackBound.providerTaskId, "ark-recovered");

    const replacement = await store.replaceIfUnchanged(failed, {
      ...failed,
      providerTaskId: null,
      attemptId: "attempt-retry",
      status: "submitting",
      phase: "submitting",
      updatedAt: "2026-07-26T02:00:01.000Z"
    });
    assert.equal(replacement, null);
    const current = await store.findById("alice", failed.id);
    assert.equal(current.providerTaskId, "ark-recovered");
    assert.equal(current.status, "queued");
  } finally {
    store.close();
  }
});
