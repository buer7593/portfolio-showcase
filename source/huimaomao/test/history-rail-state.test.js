import test from "node:test";
import assert from "node:assert/strict";

import {
  createInitialHistoryLoadPair,
  mergeRailHistoryPage,
  railImageLoadingAttributes,
  railRenderRecords,
  runInitialRailLoad
} from "../public/history-rail-state.js";

test("rail merge preserves a local new record when server page does not include it", () => {
  const merged = mergeRailHistoryPage({
    railHistory: [],
    history: [{
      localId: "local-new",
      createdAt: "2026-06-17T10:00:00.000Z",
      status: "succeeded",
      thumbnailUrl: "/api/stored-thumbnail?file=local-new.jpg",
      payload: { prompt: "new image" }
    }],
    pageItems: [{
      localId: "server-old",
      createdAt: "2026-06-17T09:00:00.000Z",
      status: "succeeded",
      thumbnailUrl: "/api/stored-thumbnail?file=server-old.jpg",
      payload: { prompt: "old image" }
    }]
  });

  assert.deepEqual(merged.map((record) => record.localId), ["local-new", "server-old"]);
});

test("rail merge keeps existing image fields when server sends thinner data for same record", () => {
  const merged = mergeRailHistoryPage({
    railHistory: [{
      localId: "record-1",
      createdAt: "2026-06-17T10:00:00.000Z",
      status: "succeeded",
      progress: 100,
      url: "/api/stored-image?file=record-1.png",
      previewUrl: "/api/stored-preview?file=record-1.jpg",
      thumbnailUrl: "/api/stored-thumbnail?file=record-1.jpg",
      payload: { prompt: "existing" }
    }],
    history: [],
    pageItems: [{
      localId: "record-1",
      createdAt: "2026-06-17T10:00:00.000Z",
      updatedAt: "2026-06-17T10:01:00.000Z",
      status: "running",
      progress: 50,
      payload: { prompt: "existing", model: "nano-banana-pro" }
    }]
  });

  assert.equal(merged.length, 1);
  assert.equal(merged[0].status, "succeeded");
  assert.equal(merged[0].progress, 100);
  assert.equal(merged[0].url, "/api/stored-image?file=record-1.png");
  assert.equal(merged[0].previewUrl, "/api/stored-preview?file=record-1.jpg");
  assert.equal(merged[0].thumbnailUrl, "/api/stored-thumbnail?file=record-1.jpg");
  assert.equal(merged[0].payload.model, "nano-banana-pro");
});

test("rail merge deduplicates older records and sorts newest first", () => {
  const merged = mergeRailHistoryPage({
    railHistory: [{
      localId: "record-2",
      createdAt: "2026-06-17T09:00:00.000Z",
      status: "succeeded",
      thumbnailUrl: "/api/stored-thumbnail?file=record-2-old.jpg",
      payload: { prompt: "old copy" }
    }],
    history: [],
    pageItems: [{
      localId: "record-1",
      createdAt: "2026-06-17T10:00:00.000Z",
      status: "succeeded",
      thumbnailUrl: "/api/stored-thumbnail?file=record-1.jpg",
      payload: { prompt: "newer" }
    }, {
      localId: "record-2",
      createdAt: "2026-06-17T09:00:00.000Z",
      updatedAt: "2026-06-17T09:30:00.000Z",
      status: "succeeded",
      thumbnailUrl: "/api/stored-thumbnail?file=record-2-new.jpg",
      payload: { prompt: "updated copy" }
    }]
  });

  assert.deepEqual(merged.map((record) => record.localId), ["record-1", "record-2"]);
  assert.equal(merged[1].thumbnailUrl, "/api/stored-thumbnail?file=record-2-new.jpg");
});

test("rail merge honors an expanded limit for loading more records", () => {
  const railHistory = Array.from({ length: 150 }, (_, index) => ({
    localId: `current-${index}`,
    createdAt: new Date(Date.UTC(2026, 5, 17, 10, 0, 0) - index * 1000).toISOString(),
    status: "succeeded",
    thumbnailUrl: `/api/stored-thumbnail?file=current-${index}.jpg`,
    payload: { prompt: `current ${index}` }
  }));
  const pageItems = Array.from({ length: 50 }, (_, index) => ({
    localId: `older-${index}`,
    createdAt: new Date(Date.UTC(2026, 5, 17, 8, 0, 0) - index * 1000).toISOString(),
    status: "succeeded",
    thumbnailUrl: `/api/stored-thumbnail?file=older-${index}.jpg`,
    payload: { prompt: `older ${index}` }
  }));

  const merged = mergeRailHistoryPage({
    railHistory,
    history: [],
    pageItems,
    limit: railHistory.length + pageItems.length
  });

  assert.equal(merged.length, 200);
  assert.equal(merged[0].localId, "current-0");
  assert.equal(merged[199].localId, "older-49");
});

test("initial rail load runs immediately instead of waiting for idle timeout", async () => {
  let calls = 0;
  const promise = runInitialRailLoad(() => {
    calls += 1;
    return Promise.resolve("loaded");
  });

  assert.equal(calls, 1);
  assert.equal(await promise, "loaded");
});

test("initial rail load keeps fallback rendering on errors", async () => {
  const errors = [];
  await runInitialRailLoad(() => Promise.reject(new Error("rail failed")), (error) => {
    errors.push(error.message);
  });

  assert.deepEqual(errors, ["rail failed"]);
});

test("initial history and rail loads start in parallel", async () => {
  const calls = [];
  let resolveHistory;
  let resolveRail;
  const loadHistory = () => {
    calls.push("history:start");
    return new Promise((resolve) => {
      resolveHistory = resolve;
    });
  };
  const loadRail = () => {
    calls.push("rail:start");
    return new Promise((resolve) => {
      resolveRail = resolve;
    });
  };

  const pair = createInitialHistoryLoadPair({ loadHistory, loadRail });

  assert.deepEqual(calls, ["history:start", "rail:start"]);
  resolveRail("rail");
  resolveHistory("history");
  assert.equal(await pair.rail, "rail");
  assert.equal(await pair.history, "history");
});

test("initial rail loading does not render ordinary history fallback", () => {
  const railHistory = [];
  const fallbackRecords = [{
    localId: "fallback-1",
    createdAt: "2026-07-03T01:00:00.000Z",
    thumbnailUrl: "/api/stored-thumbnail?file=fallback.jpg"
  }];

  assert.deepEqual(railRenderRecords({
    railHistoryLoaded: false,
    railHistory,
    fallbackRecords,
    isInitialRailLoading: true
  }), []);
});

test("rail fallback is allowed only after initial rail load fails or ends empty", () => {
  const fallbackRecords = [{
    localId: "fallback-1",
    createdAt: "2026-07-03T01:00:00.000Z",
    thumbnailUrl: "/api/stored-thumbnail?file=fallback.jpg"
  }];

  assert.deepEqual(railRenderRecords({
    railHistoryLoaded: false,
    railHistory: [],
    fallbackRecords,
    isInitialRailLoading: false
  }), fallbackRecords);
});

test("loaded rail records always win over ordinary history fallback", () => {
  const railHistory = [{
    localId: "rail-1",
    createdAt: "2026-07-03T01:01:00.000Z",
    thumbnailUrl: "/api/stored-thumbnail?file=rail.jpg"
  }];
  const fallbackRecords = [{
    localId: "fallback-1",
    createdAt: "2026-07-03T01:00:00.000Z",
    thumbnailUrl: "/api/stored-thumbnail?file=fallback.jpg"
  }];

  assert.deepEqual(railRenderRecords({
    railHistoryLoaded: true,
    railHistory,
    fallbackRecords,
    isInitialRailLoading: true
  }), railHistory);
});

test("rail images load eagerly only for the first visible screenful", () => {
  assert.deepEqual(railImageLoadingAttributes(0), {
    loading: "eager",
    decoding: "async",
    fetchPriority: "auto"
  });
  assert.deepEqual(railImageLoadingAttributes(31), {
    loading: "eager",
    decoding: "async",
    fetchPriority: "auto"
  });
  assert.deepEqual(railImageLoadingAttributes(32), {
    loading: "lazy",
    decoding: "async",
    fetchPriority: "low"
  });
});
