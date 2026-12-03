import assert from "node:assert/strict";
import test from "node:test";

import {
  editableBatchCount,
  shouldSynthesizeMissingBatchItems
} from "../public/history-batch-state.js";

test("malformed succeeded single record with batchTotal 2 should not synthesize pending item", () => {
  const record = {
    localId: "bad-single",
    status: "succeeded",
    url: "/api/stored-image?file=one.png",
    payload: {
      batchGroupId: "group-1",
      batchIndex: 1,
      batchTotal: 2
    }
  };

  assert.equal(shouldSynthesizeMissingBatchItems({
    record,
    sourceItems: [record],
    total: 2,
    presentCount: 1
  }), false);
});

test("pending real batch should synthesize missing item while generation is active", () => {
  const record = {
    localId: "batch-1",
    status: "running",
    payload: {
      batchGroupId: "group-2",
      batchIndex: 1,
      batchTotal: 2
    }
  };

  assert.equal(shouldSynthesizeMissingBatchItems({
    record,
    sourceItems: [record],
    total: 2,
    presentCount: 1
  }), true);
});

test("again edit defaults malformed single-as-batch record back to one image", () => {
  const count = editableBatchCount({
    status: "succeeded",
    url: "/api/stored-image?file=one.png",
    payload: {
      batchGroupId: "group-3",
      batchIndex: 1,
      batchTotal: 2
    },
    batchItems: []
  });

  assert.equal(count, 1);
});

test("again edit preserves count for complete real batch record", () => {
  const count = editableBatchCount({
    status: "succeeded",
    payload: {
      batchGroupId: "group-4",
      batchIndex: 1,
      batchTotal: 2
    },
    batchItems: [
      { localId: "one", url: "/api/stored-image?file=one.png", payload: { batchIndex: 1, batchTotal: 2 } },
      { localId: "two", url: "/api/stored-image?file=two.png", payload: { batchIndex: 2, batchTotal: 2 } }
    ]
  });

  assert.equal(count, 2);
});
