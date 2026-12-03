import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  auditReferenceIntegrity,
  normalizeReferenceImagesForRecord,
  referencePromptNeedsImages
} from "../reference-integrity-state.js";
import { DatabaseSync } from "../sqlite.js";

const pngDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+X9zWAAAAAElFTkSuQmCC";

test("submitting history records archive data url references before result images exist", async () => {
  const normalized = await normalizeReferenceImagesForRecord({
    localId: "future-reference",
    status: "submitting",
    payload: {
      prompt: "use reference",
      images: [pngDataUrl]
    }
  }, async () => "/api/stored-reference?file=ref-future.png");

  assert.deepEqual(normalized.payload.images, ["/api/stored-reference?file=ref-future.png"]);
});

test("reference archive failures preserve original images and expose an audit error", async () => {
  const normalized = await normalizeReferenceImagesForRecord({
    localId: "future-reference",
    payload: {
      images: [pngDataUrl]
    }
  }, async () => {
    throw new Error("COS unavailable");
  });

  assert.deepEqual(normalized.payload.images, [pngDataUrl]);
  assert.match(normalized.referenceStoreError, /COS unavailable/);
  assert.equal(normalized.referenceStoreErrors[0].index, 0);
});

test("reference integrity audit only flags records after the configured cutoff", () => {
  const audit = auditReferenceIntegrity([
    {
      localId: "old-missing",
      createdAt: "2026-07-02T02:00:00.000Z",
      payload: { prompt: "\u4fdd\u6301\u53c2\u8003\u56fe\u4e2d\u7684\u5168\u8eab\u4e0d\u8981\u6539\u53d8", images: [] }
    },
    {
      localId: "new-missing",
      createdAt: "2026-07-02T06:00:00.000Z",
      payload: { prompt: "\u4fdd\u6301\u53c2\u8003\u56fe\u4e2d\u7684\u5168\u8eab\u4e0d\u8981\u6539\u53d8", images: [] }
    },
    {
      localId: "new-unarchived",
      createdAt: "2026-07-02T06:01:00.000Z",
      payload: { prompt: "plain prompt", images: [pngDataUrl] }
    },
    {
      localId: "new-ok",
      createdAt: "2026-07-02T06:02:00.000Z",
      payload: {
        prompt: "\u4fdd\u6301\u53c2\u8003\u56fe\u4e2d\u7684\u5168\u8eab\u4e0d\u8981\u6539\u53d8",
        images: ["/api/stored-reference?file=ref-ok.png"]
      }
    }
  ], {
    since: "2026-07-02T05:00:00.000Z",
    sampleLimit: 5
  });

  assert.equal(audit.ok, false);
  assert.equal(audit.referenceMissingRecent, 1);
  assert.equal(audit.referenceDataUrlsUnarchived, 1);
  assert.deepEqual(audit.referenceIntegritySamples.missing.map((record) => record.localId), ["new-missing"]);
  assert.deepEqual(audit.referenceIntegritySamples.unarchived.map((record) => record.localId), ["new-unarchived"]);
});

test("ordinary preservation wording does not imply reference image dependence", () => {
  assert.equal(referencePromptNeedsImages("\u4fdd\u6301\u5168\u8eab\u4e0d\u8981\u6539\u53d8"), false);
  assert.equal(referencePromptNeedsImages("simple landscape prompt"), false);
});

test("reference integrity ignores the conditional reference boundary when no image was supplied", () => {
  const audit = auditReferenceIntegrity([{
    localId: "conditional-boundary-only",
    createdAt: "2026-08-06T01:00:00.000Z",
    payload: {
      prompt: "\u53c2\u8003\u56fe\u4f7f\u7528\u8fb9\u754c\uff1a\u82e5\u9644\u5e26\u53c2\u8003\u56fe\uff0c\u53ea\u5438\u6536\u4e0e\u672c\u65b9\u5411\u76f8\u7b26\u7684\u8f6e\u5ed3\u3001\u670d\u88c5\u7ed3\u6784\u3001\u6750\u8d28\u5de5\u827a\u548c\u914d\u8272\u542f\u53d1\uff0c\u4e0d\u590d\u5236\u53c2\u8003\u4f5c\u54c1\u4e2d\u7684\u4eba\u7269\u8eab\u4efd\u3001\u5177\u4f53\u9020\u578b\u3001\u7b7e\u540d\u6c34\u5370\u6216\u827a\u672f\u5bb6\u98ce\u683c\u3002",
      images: []
    }
  }]);

  assert.equal(audit.ok, true);
  assert.equal(audit.referenceMissingRecent, 0);
});

test("reference prompt detection still requires images for explicit reference instructions", () => {
  const audit = auditReferenceIntegrity([
    {
      localId: "explicit-recreation",
      payload: { prompt: "\u8bf7\u6839\u636e\u53c2\u8003\u56fe\u91cd\u7ed8\u89d2\u8272", images: [] }
    },
    {
      localId: "explicit-preservation",
      payload: { prompt: "\u4fdd\u6301\u53c2\u8003\u56fe\u4e2d\u7684\u89d2\u8272\u8bbe\u8ba1", images: [] }
    }
  ]);

  assert.equal(audit.ok, false);
  assert.equal(audit.referenceMissingRecent, 2);
});

test("explicit reference instructions take precedence over the conditional boundary", () => {
  const prompt = [
    "\u53c2\u8003\u56fe\u4f7f\u7528\u8fb9\u754c\uff1a\u82e5\u9644\u5e26\u53c2\u8003\u56fe\uff0c\u53ea\u5438\u6536\u4e0e\u672c\u65b9\u5411\u76f8\u7b26\u7684\u8f6e\u5ed3\u3001\u670d\u88c5\u7ed3\u6784\u3001\u6750\u8d28\u5de5\u827a\u548c\u914d\u8272\u542f\u53d1\uff0c\u4e0d\u590d\u5236\u53c2\u8003\u4f5c\u54c1\u4e2d\u7684\u4eba\u7269\u8eab\u4efd\u3001\u5177\u4f53\u9020\u578b\u3001\u7b7e\u540d\u6c34\u5370\u6216\u827a\u672f\u5bb6\u98ce\u683c\u3002",
    "\u8bf7\u6839\u636e\u53c2\u8003\u56fe\u91cd\u7ed8\u89d2\u8272\u3002"
  ].join("\n");

  const audit = auditReferenceIntegrity([{
    localId: "conditional-boundary-with-explicit-requirement",
    payload: { prompt, images: [] }
  }]);

  assert.equal(audit.ok, false);
  assert.equal(audit.referenceMissingRecent, 1);
});

test("conditional reference boundaries with ordinary preservation constraints do not require images", () => {
  const boundary = "\u53c2\u8003\u56fe\u4f7f\u7528\u8fb9\u754c\uff1a\u82e5\u9644\u5e26\u53c2\u8003\u56fe\uff0c\u53ea\u5438\u6536\u8f6e\u5ed3\u542f\u53d1\u3002";
  const prompts = [
    `${boundary}\n\u4fdd\u6301\u89d2\u8272\u6838\u5fc3\u8bbe\u8ba1\u3001\u670d\u88c5\u7ed3\u6784\u548c\u4f53\u578b\u6bd4\u4f8b\u3002`,
    `${boundary}\n\u4fdd\u7559\u4eba\u7269\u9020\u578b\u4e0e\u53d1\u578b\uff0c\u6574\u4f53\u8bbe\u8ba1\u4e0d\u8981\u4fee\u6539\u3002`,
    `${boundary}\n\u4e3b\u4f53\u6784\u56fe\u4fdd\u6301\u4e0d\u53d8\uff0c\u89d2\u8272\u5168\u8eab\u6bd4\u4f8b\u4fdd\u6301\u7edf\u4e00\u3002`
  ];

  const audit = auditReferenceIntegrity(prompts.map((prompt, index) => ({
    localId: `anonymous-production-structure-${index + 1}`,
    payload: { prompt, images: [] }
  })));

  assert.equal(audit.ok, true);
  assert.equal(audit.referenceMissingRecent, 0);
});

test("explicit image anchors still require images for preservation instructions", () => {
  const prompts = [
    "\u4fdd\u6301\u53c2\u8003\u56fe\u4e2d\u7684\u89d2\u8272\u8bbe\u8ba1",
    "\u4fdd\u7559\u8fd9\u5f20\u56fe\u7684\u4e3b\u4f53\u6784\u56fe",
    "\u56fe\u4e2d\u4eba\u7269\u7684\u670d\u88c5\u4e0e\u4f53\u578b\u4fdd\u6301\u4e0d\u53d8",
    "\u4f7f\u7528\u4e0a\u4f20\u7684\u56fe\u7247\u4fdd\u6301\u89d2\u8272\u9020\u578b"
  ];

  for (const prompt of prompts) {
    assert.equal(referencePromptNeedsImages(prompt), true, prompt);
  }
});

test("server reference storage preserves the source image extension", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "grsai-reference-test-"));
  process.env.DATA_DIR = dataDir;
  process.env.HISTORY_STORAGE = "json";
  process.env.CHAT_STORAGE = "json";
  process.env.COS_SECRET_ID = "";
  process.env.COS_SECRET_KEY = "";
  process.env.COS_BUCKET = "";
  process.env.COS_REGION = "";

  const serverModule = await import(`../server.js?reference-storage-${Date.now()}`);
  const stored = await serverModule.storeReferenceImage(pngDataUrl);

  assert.match(stored, /^\/api\/stored-reference\?file=ref-[a-f0-9]+\.png$/);
});

test("server reference storage records the supplied account owner", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "grsai-reference-owner-test-"));
  process.env.DATA_DIR = dataDir;
  process.env.HISTORY_STORAGE = "json";
  process.env.CHAT_STORAGE = "json";
  process.env.COS_SECRET_ID = "";
  process.env.COS_SECRET_KEY = "";
  process.env.COS_BUCKET = "";
  process.env.COS_REGION = "";

  const serverModule = await import(`../server.js?reference-owner-${Date.now()}`);
  const stored = await serverModule.storeReferenceImage(pngDataUrl, "alice");
  const file = new URL(stored, "http://local").searchParams.get("file");
  const database = new DatabaseSync(path.join(dataDir, "app.db"));
  const owners = database.prepare(
    "SELECT owner FROM reference_asset_owners WHERE file = ? ORDER BY owner"
  ).all(file);
  database.close();

  assert.deepEqual(owners, [{ owner: "alice" }]);
  await assert.rejects(
    () => serverModule.storeReferenceImage(stored, "bob"),
    (error) => error.statusCode === 404
  );
  assert.equal(await serverModule.storeReferenceImage(stored, "alice"), stored);
});
