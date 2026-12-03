import test from "node:test";
import assert from "node:assert/strict";

import { mergeHistorySyncPage } from "../public/history-sync-state.js";

test("history sync appends cross-device new records without forcing scroll when user is browsing older items", () => {
  const current = [{
    localId: "local-old",
    createdAt: "2026-06-30T10:00:00.000Z",
    status: "succeeded",
    thumbnailUrl: "/api/stored-thumbnail?file=local-old.jpg",
    payload: { prompt: "old" }
  }];

  const result = mergeHistorySyncPage({
    history: current,
    pageItems: [{
      localId: "remote-new",
      createdAt: "2026-06-30T10:05:00.000Z",
      status: "running",
      payload: { prompt: "remote" }
    }],
    total: 2,
    offset: 0,
    isNearLatest: false
  });

  assert.deepEqual(result.history.map((record) => record.localId), ["local-old", "remote-new"]);
  assert.equal(result.changed, true);
  assert.equal(result.hasNewRecords, true);
  assert.equal(result.shouldScrollToLatest, false);
  assert.equal(result.historyTotal, 2);
});

test("history sync preserves existing image fields when server sends thinner status updates", () => {
  const result = mergeHistorySyncPage({
    history: [{
      localId: "record-1",
      createdAt: "2026-06-30T10:00:00.000Z",
      status: "succeeded",
      progress: 100,
      url: "/api/stored-image?file=record-1.png",
      previewUrl: "/api/stored-preview?file=record-1.jpg",
      thumbnailUrl: "/api/stored-thumbnail?file=record-1.jpg",
      payload: { prompt: "keep image" }
    }],
    pageItems: [{
      localId: "record-1",
      createdAt: "2026-06-30T10:00:00.000Z",
      updatedAt: "2026-06-30T10:01:00.000Z",
      status: "running",
      progress: 30,
      payload: { model: "nano-banana-pro" }
    }],
    total: 1,
    offset: 0,
    isNearLatest: true
  });

  assert.equal(result.history.length, 1);
  assert.equal(result.history[0].status, "succeeded");
  assert.equal(result.history[0].progress, 100);
  assert.equal(result.history[0].url, "/api/stored-image?file=record-1.png");
  assert.equal(result.history[0].thumbnailUrl, "/api/stored-thumbnail?file=record-1.jpg");
  assert.equal(result.history[0].payload.model, "nano-banana-pro");
  assert.equal(result.changed, true);
});

test("history sync does not report changes when the newest page is already represented", () => {
  const current = [{
    localId: "record-1",
    createdAt: "2026-06-30T10:00:00.000Z",
    status: "succeeded",
    thumbnailUrl: "/api/stored-thumbnail?file=record-1.jpg",
    payload: { prompt: "same" }
  }];

  const result = mergeHistorySyncPage({
    history: current,
    pageItems: current,
    total: 1,
    offset: 0,
    isNearLatest: true
  });

  assert.equal(result.history, current);
  assert.equal(result.changed, false);
  assert.equal(result.hasNewRecords, false);
});

test("history sync ignores timestamp and raw payload churn from overlapping pollers", () => {
  const current = [{
    localId: "record-1",
    createdAt: "2026-06-30T10:00:00.000Z",
    updatedAt: "2026-06-30T10:00:10.000Z",
    status: "running",
    progress: 40,
    raw: { request: 1 },
    payload: { prompt: "same" }
  }];

  const result = mergeHistorySyncPage({
    history: current,
    pageItems: [{
      ...current[0],
      updatedAt: "2026-06-30T10:00:20.000Z",
      raw: { request: 2 }
    }],
    total: 1,
    offset: 0,
    isNearLatest: true
  });

  assert.equal(result.history, current);
  assert.equal(result.changed, false);
});
