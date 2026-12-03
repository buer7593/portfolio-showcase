import assert from "node:assert/strict";
import test from "node:test";

import {
  buildStaleBatchItemRepairCandidates,
  repairStaleBatchItems
} from "../scripts/history-batch-item-repair.js";

test("stale batch item repair finds succeeded records with pending derived batchItems", () => {
  const records = [
    {
      localId: "batch-a",
      status: "succeeded",
      url: "/api/stored-image?file=a.png",
      payload: { batchGroupId: "batch", batchIndex: 1, batchTotal: 2 },
      batchItems: [
        { localId: "batch-a", status: "running", payload: { batchGroupId: "batch", batchIndex: 1, batchTotal: 2 } },
        { localId: "batch-b", status: "running", payload: { batchGroupId: "batch", batchIndex: 2, batchTotal: 2 } }
      ]
    },
    {
      localId: "batch-b",
      status: "succeeded",
      url: "/api/stored-image?file=b.png",
      payload: { batchGroupId: "batch", batchIndex: 2, batchTotal: 2 }
    }
  ];

  const candidates = buildStaleBatchItemRepairCandidates(records);

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].localId, "batch-a");
  assert.equal(candidates[0].reason, "stale-pending-batch-items");
});

test("stale batch item repair removes only derived batchItems", () => {
  const record = {
    localId: "batch-a",
    id: "task-id",
    status: "succeeded",
    url: "/api/stored-image?file=a.png",
    previewUrl: "/api/stored-preview?file=a-preview.jpg",
    thumbnailUrl: "/api/stored-thumbnail?file=a-thumb.jpg",
    storedImage: "a.png",
    payload: {
      prompt: "keep prompt",
      images: [],
      batchGroupId: "batch",
      batchIndex: 1,
      batchTotal: 2
    },
    batchItems: [
      { localId: "batch-a", status: "running", payload: { batchGroupId: "batch", batchIndex: 1, batchTotal: 2 } }
    ]
  };

  const repaired = repairStaleBatchItems(record);

  assert.equal("batchItems" in repaired, false);
  assert.equal(repaired.localId, "batch-a");
  assert.equal(repaired.id, "task-id");
  assert.equal(repaired.status, "succeeded");
  assert.equal(repaired.url, "/api/stored-image?file=a.png");
  assert.equal(repaired.previewUrl, "/api/stored-preview?file=a-preview.jpg");
  assert.equal(repaired.thumbnailUrl, "/api/stored-thumbnail?file=a-thumb.jpg");
  assert.equal(repaired.storedImage, "a.png");
  assert.deepEqual(repaired.payload, record.payload);
});
