import assert from "node:assert/strict";
import test from "node:test";
import { createAssetLibraryStore } from "../asset-library-store.js";
import { prepareLosslessImage } from "../image-upload-lossless.js";

test("lossless cache stores only verified results and reuses the exact SHA entry", async () => {
  const store = createAssetLibraryStore({ dbPath: ":memory:" });
  await store.init();
  const sha256 = "a".repeat(64);
  assert.equal(await store.findLosslessCache(sha256), null);
  const written = await store.putLosslessCache({
    sha256,
    originalBytes: 100,
    originalMime: "image/webp",
    resultObjectKey: "asset-media/cache-a.webp",
    resultBytes: 80,
    resultMime: "image/webp",
    compressed: true,
    verification: { before: { pixels: "p", profiles: { icc: "i" } }, after: { pixels: "p", profiles: { icc: "i" } } }
  });
  assert.equal(written.sha256, sha256);
  assert.equal(written.resultObjectKey, "asset-media/cache-a.webp");
  assert.equal(written.compressed, true);
  assert.equal(written.verification.before.pixels, "p");
  const reused = await store.findLosslessCache(sha256);
  assert.deepEqual(reused, written);
  await assert.rejects(store.putLosslessCache({ sha256: "bad" }), /SHA-256/);
  store.close();
});

test("lossless preparation exposes the complete verification evidence used by cache entries", async () => {
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const source = Buffer.concat([png, Buffer.alloc(40, 1)]);
  const candidate = Buffer.concat([png, Buffer.alloc(20, 2)]);
  const result = await prepareLosslessImage(source, {
    mime: "image/png",
    inspect: async (value) => ({ geometry: "2,2,1,Undefined,icc;", pixels: value === source ? "before" : "before", profiles: { icc: "same" } }),
    encode: async () => candidate
  });
  assert.equal(result.compressed, true);
  assert.deepEqual(result.verification.before, result.verification.after);
  assert.equal(result.mime, "image/png");
});
