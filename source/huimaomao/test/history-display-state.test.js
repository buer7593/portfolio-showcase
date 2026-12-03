import assert from "node:assert/strict";
import test from "node:test";

import {
  historyRailDisplaySignature,
  historyRecordForBackgroundSave,
  preserveCdnDisplayUrls
} from "../public/history-display-state.js";

test("full history records do not replace CDN display images with backend stored endpoints", () => {
  const merged = preserveCdnDisplayUrls({
    existing: {
      localId: "record-1",
      url: "/api/stored-image?file=image.png",
      previewUrl: "https://example.invalid/grsai-image-studio/previews/image-preview.jpg",
      thumbnailUrl: "https://example.invalid/grsai-image-studio/thumbnails/image-thumb.jpg"
    },
    incoming: {
      localId: "record-1",
      url: "/api/stored-image?file=image.png",
      previewUrl: "/api/stored-preview?file=image-preview.jpg",
      thumbnailUrl: "/api/stored-thumbnail?file=image-thumb.jpg",
      payload: {
        prompt: "full prompt"
      },
      raw: {
        keep: true
      }
    }
  });

  assert.equal(merged.url, "/api/stored-image?file=image.png");
  assert.equal(merged.previewUrl, "https://example.invalid/grsai-image-studio/previews/image-preview.jpg");
  assert.equal(merged.thumbnailUrl, "https://example.invalid/grsai-image-studio/thumbnails/image-thumb.jpg");
  assert.equal(merged.payload.prompt, "full prompt");
  assert.deepEqual(merged.raw, { keep: true });
});

test("display merge preserves existing references when incoming references are empty", () => {
  const merged = preserveCdnDisplayUrls({
    existing: {
      localId: "record-1",
      payload: {
        prompt: "old prompt",
        images: ["/api/stored-reference?file=ref.jpg"]
      }
    },
    incoming: {
      localId: "record-1",
      payload: {
        prompt: "updated prompt",
        images: []
      }
    }
  });

  assert.equal(merged.payload.prompt, "updated prompt");
  assert.deepEqual(merged.payload.images, ["/api/stored-reference?file=ref.jpg"]);
});

test("background history saves omit large transient fields", () => {
  const snapshot = historyRecordForBackgroundSave({
    localId: "record-1",
    status: "succeeded",
    raw: { results: [{ b64_json: "large" }] },
    batchItems: [{ localId: "child" }],
    payload: {
      prompt: "keep this",
      images: ["data:image/jpeg;base64,large"],
      maskImage: "data:image/png;base64,large"
    }
  });

  assert.equal(snapshot.localId, "record-1");
  assert.equal(snapshot.payload.prompt, "keep this");
  assert.equal("images" in snapshot.payload, false);
  assert.equal("maskImage" in snapshot.payload, false);
  assert.equal("raw" in snapshot, false);
  assert.equal("batchItems" in snapshot, false);
});

test("background history saves retain normalized stored masks", () => {
  const snapshot = historyRecordForBackgroundSave({
    localId: "record-mask",
    payload: {
      editMode: "mask",
      maskImage: "/api/stored-reference?file=mask.png"
    }
  });

  assert.equal(snapshot.payload.editMode, "mask");
  assert.equal(snapshot.payload.maskImage, "/api/stored-reference?file=mask.png");
});

test("rail display signature ignores progress-only updates", () => {
  const before = historyRailDisplaySignature({
    localId: "record-1",
    status: "running",
    progress: 20,
    updatedAt: "2026-07-17T10:00:00.000Z"
  });
  const after = historyRailDisplaySignature({
    localId: "record-1",
    status: "running",
    progress: 80,
    updatedAt: "2026-07-17T10:01:00.000Z"
  });

  assert.equal(after, before);
  assert.notEqual(after, historyRailDisplaySignature({
    localId: "record-1",
    status: "succeeded",
    thumbnailUrl: "/api/stored-thumbnail?file=record-1.jpg"
  }));
});
