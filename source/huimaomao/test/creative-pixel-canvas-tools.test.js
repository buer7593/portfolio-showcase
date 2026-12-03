import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createPixelCanvasSourceBinder, normalizePixelCanvasGeneration, pixelCanvasToolAction, publicPixelCanvasGeneration, validateCleanupMaskPixels } from "../creative-pixel-canvas-tools.js";
import { createFreeCanvasOperations } from "../public/free-canvas-operations.js";

test("legacy creative projects can open free canvas operations before their first pixel save", () => {
  const operations = createFreeCanvasOperations({
    project: { project: { id: "legacy", assetProjectId: "legacy" } },
    signal: new AbortController().signal
  });
  assert.equal(typeof operations.onGenerate, "function");
  assert.equal(operations.onArchive, undefined);
});

test("cleanup masks require exact dimensions, opaque black/white and an edited area", () => {
  const black = [0, 0, 0, 255];
  const white = [255, 255, 255, 255];
  assert.doesNotThrow(() => validateCleanupMaskPixels(Uint8Array.from([...black, ...white]), 2, 1));
  for (const pixels of [black, [...black, ...black], [...black, 0, 0, 0, 0], [...black, 255, 0, 0, 255], [...black, 128, 128, 128, 255]]) {
    assert.throws(() => validateCleanupMaskPixels(Uint8Array.from(pixels), 2, 1), { status: 422, code: "CANVAS_CLEANUP_MASK" });
  }
});

const digest = createHash("sha256").update("original bytes").digest("hex");
const existing = { id: "original", owner: "alice", projectId: "group", mediaType: "image", sha256: digest };
const context = { owner: "alice", actor: "alice", projectId: "canvas", body: { assetId: "original" }, canvasAssetIds: new Set(["original"]) };

function sourceFixture() {
  const records = new Map([[existing.id, existing]]);
  let mirrorCount = 0;
  const bind = createPixelCanvasSourceBinder({
    assets: {
      findAssetById: async (owner, id) => {
        const asset = records.get(id);
        return asset?.owner === owner ? asset : null;
      },
      pinAssetVersion: async (_owner, assetId, { proof }) => ({ assetId, assetVersionId: "original-v1", sha256: proof.verifiedSha256 })
    },
    readSource: async () => Buffer.from("original bytes"),
    persistMirror: async ({ provenance }) => {
      mirrorCount += 1;
      const asset = { ...provenance, mediaType: "image" };
      records.set(asset.id, asset);
      return asset;
    },
    pinSource: async (assetId) => ({ assetId, assetVersionId: "canvas-v1", sha256: records.get(assetId).sha256 })
  });
  return { bind, records, get mirrorCount() { return mirrorCount; } };
}

test("tool allowlist protects read and write methods and rejects inherited names", () => {
  for (const tool of ["generation", "matting", "cleanup", "upscale"]) {
    for (const action of ["status", "capabilities"]) assert.deepEqual(pixelCanvasToolAction(tool, action), { method: "GET", maxBody: 0 });
    assert.deepEqual(pixelCanvasToolAction(tool, "submit"), { method: "POST", maxBody: (tool === "generation" ? 64 : 16) * 1024 });
  }
  for (const action of ["preview", "estimate", "confirm", "cancel"]) {
    assert.deepEqual(pixelCanvasToolAction("upscale", action), { method: "POST", maxBody: 16 * 1024 });
    for (const tool of ["generation", "matting", "cleanup"]) assert.equal(pixelCanvasToolAction(tool, action), null);
  }
  assert.deepEqual(pixelCanvasToolAction("generation", "reconcile"), { method: "POST", maxBody: 16 * 1024 });
  assert.equal(pixelCanvasToolAction("upscale", "toString"), null);
  assert.equal(pixelCanvasToolAction("constructor", "status"), null);
});

test("direct generation normalizes one ordered reference list and binds the mask source", () => {
  const options = { normalizeModel: model => model.trim(), normalizeMaskEdit: mask => mask, maxReferences: 2 };
  const input = { model: " gpt-image-2.6-sunburst ", prompt: " layered sketch ", count: 2, ratio: "3:2", resolution: "2k", referenceAssetIds: ["second", "first"] };
  assert.deepEqual(normalizePixelCanvasGeneration(input, options), {
    model: "gpt-image-2.6-sunburst", prompt: "layered sketch", count: 2, ratio: "3:2", resolution: "2K",
    name: "画布生图", kind: "other", referenceAssetIds: ["second", "first"]
  });
  assert.throws(() => normalizePixelCanvasGeneration({ ...input, referenceAssetIds: ["first", "first"] }, options), { status: 422 });
  assert.throws(() => normalizePixelCanvasGeneration({ ...input, editMode: "mask" }, options), { status: 422 });
  const maskEdit = { source: { assetId: "first" }, mask: { assetId: "mask" } };
  assert.throws(() => normalizePixelCanvasGeneration({ ...input, maskEdit }, options), { status: 422 });
  assert.deepEqual(normalizePixelCanvasGeneration({ ...input, maskEdit, referenceAssetIds: ["first"] }, options).referenceAssetIds, []);
});

test("batch receipts expose partial and unknown outcomes with their original slots", () => {
  const batch = { operationId: "batch", request: { model: "test", count: 2 }, createdAt: "fixture", actor: "private", requestSha256: digest };
  const receipt = (first, second) => publicPixelCanvasGeneration({ ...batch, items: [{ status: first, localId: "a" }, { status: second, localId: "b" }] });
  assert.equal(receipt("succeeded", "failed").status, "partial");
  assert.equal(receipt("queued", "succeeded").status, "running");
  assert.deepEqual(receipt("unknown", "pending"), {
    operationId: "batch", status: "unknown", model: "test", count: 2, createdAt: "fixture", items: [{ status: "unknown", localId: "a" }, { status: "pending", localId: "b" }]
  });
});
test("mirror preserves original asset placement and reuses the exact provenance binding", async () => {
  const f = sourceFixture();
  const first = await f.bind(context);
  assert.deepEqual(await f.bind(context), first);
  assert.equal(f.mirrorCount, 1);
  assert.equal(first.originalSource.assetId, "original");
  assert.equal(first.source.sha256, digest);
  const mirror = f.records.get(first.source.assetId);
  assert.equal(mirror.projectId, "canvas");
  assert.equal(mirror.sourceRecordId, "original");
  assert.equal(mirror.sourceHistoryId, "original-v1");
  assert.equal(f.records.get("original").projectId, "group");
  assert.deepEqual((await f.bind({ ...context, body: { assetId: mirror.id } })).source, first.source);
  assert.equal(f.mirrorCount, 1);
});

test("rejects foreign and unreferenced originals before creating a mirror", async () => {
  const f = sourceFixture();
  await assert.rejects(f.bind({ ...context, owner: "bob" }), { status: 404 });
  await assert.rejects(f.bind({ ...context, canvasAssetIds: new Set() }), { status: 404 });
  await assert.rejects(f.bind({ ...context, body: { assetId: "original", projectId: "group" } }), { status: 422 });
  assert.equal(f.mirrorCount, 0);
});
