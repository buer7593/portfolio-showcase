import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import path from "node:path";

import { compactHistoryRecord, referencePreviewFileName, referencePreviewSourceLocation } from "../server.js";

test("reference preview reads the archived lossless object while keeping the original association", () => {
  const original = "upload.png";
  const asset = { cosKey: "grsai-image-studio/references/hash-lossless.webp" };
  const mapped = referencePreviewSourceLocation(original, asset, () => ({ category: "references", file: "hash-lossless.webp" }));
  assert.deepEqual(mapped, { category: "references", file: "hash-lossless.webp" });
  assert.equal(original, "upload.png");
  assert.deepEqual(referencePreviewSourceLocation(original, null, () => null), { category: "references", file: original });
  assert.deepEqual(referencePreviewSourceLocation(original, asset, () => ({ category: "asset-media", file: "asset.webp" })), { category: "asset-media", file: "asset.webp" });
  assert.deepEqual(referencePreviewSourceLocation(original, asset, () => ({ category: "unexpected", file: "secret" })), { category: "references", file: original });
});

test("compact history keeps every submitted reference and its matching thumbnail", () => {
  const images = [
    "/api/stored-reference?file=reference-a.png",
    "/api/stored-reference?file=reference-b.png",
    "/api/stored-reference?file=reference-c.png"
  ];
  const referenceThumbnails = [
    "/api/stored-reference?file=thumbnail-a.jpg",
    "/api/stored-reference?file=thumbnail-b.jpg",
    "/api/stored-reference?file=thumbnail-c.jpg"
  ];
  const compact = compactHistoryRecord({
    localId: "reference-preview-test",
    payload: { images, referenceThumbnails }
  });

  assert.deepEqual(compact.payload.images, images);
  assert.deepEqual(compact.payload.referenceThumbnails, referenceThumbnails);
  assert.equal(compact.referenceCount, 3);
  assert.equal(compact.referenceThumb, referenceThumbnails[0]);
});

test("reference previews use a separate deterministic cache file", () => {
  assert.equal(
    referencePreviewFileName("ref-0123456789abcdef.png"),
    "ref-0123456789abcdef-reference-thumbnail-v2.jpg"
  );
});

test("preview handler follows archived source mapping and fallback=1 delivers bytes without CDN redirect", async () => {
  const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
  const names = ["handleStoredReferencePreview", "ensureStoredReferencePreview", "referencePreviewSourceLocation", "assetCosObjectLocation"];
  const code = names.map(name => {
    const match = source.match(new RegExp(`^(?:export )?(?:async )?function ${name}\\([^]*?^}`, "m"));
    assert.ok(match, name); return match[0].replace(/^export /, "");
  }).join("\n");
  const bytes = Buffer.from("existing lossless image fixture");
  const preview = Buffer.from("existing preview fixture");
  const reads = []; const persisted = []; let cdnLookups = 0; let ownerChecks = 0;
  const handler = runInNewContext(code + "\nhandleStoredReferencePreview", {
    URL, path, referencesDir: "/references", referencePreviewsDir: "/previews", thumbnailsDir: "/thumbnails",
    cosStorage: { enabled: true, prefix: "grsai-image-studio" },
    referencePreviewJobs: new Map(), storedObjectExistenceCache: new Map(),
    referencePreviewFileName, safeFileName: value => path.basename(value), isPathInside: () => true,
    assertReferenceAssetAccess: async () => { ownerChecks++; },
    ensureReferenceAssetStore: async () => ({ get: async () => ({ cosKey: "grsai-image-studio/references/hash-lossless.webp" }) }),
    readStoredBuffer: async (category, file) => {
      reads.push({ category, file });
      if (category === "reference-previews") return null;
      assert.equal(file, "hash-lossless.webp", "the obsolete upload.png object does not exist");
      return { buffer: bytes };
    },
    resizeImageBuffer: async input => { assert.equal(input, bytes); return preview; },
    persistStoredBuffer: async (category, file, dir, input) => { assert.equal(input, preview); persisted.push({ category, file }); },
    storedFileCdnUrl: async () => { cdnLookups++; return "https://cdn.invalid/preview.jpg"; },
    statusError: (status, message) => Object.assign(new Error(message), { status }),
    console, sendJson() { assert.fail("unexpected error response"); }
  });
  let status; let body; let headers;
  await handler(new URL("https://fixture/api/stored-reference-preview?file=upload.png&fallback=1"), {
    writeHead(value, fields) { status = value; headers = fields; }, end(value) { body = value; }
  }, "GET", { username: "alice" });
  assert.equal(status, 200); assert.equal(body, preview); assert.equal(headers["Content-Type"], "image/jpeg");
  assert.equal(cdnLookups, 0); assert.equal(ownerChecks, 1);
  assert.ok(reads.some(item => item.file === "hash-lossless.webp"));
  assert.equal(persisted[0].file, referencePreviewFileName("upload.png"));
});

test("reference preview delivery persists the 420px derivative in COS for CDN delivery", async () => {
  const source = await import("node:fs/promises").then(({ readFile }) => readFile(new URL("../server.js", import.meta.url), "utf8"));
  assert.match(source, /maxEdge:\s*420/);
  assert.match(source, /persistStoredBuffer\("reference-previews"/);
  assert.match(source, /storedFileCdnUrl\("reference-previews"/);
});
