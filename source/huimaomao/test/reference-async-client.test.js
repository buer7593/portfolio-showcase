import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");

test("reference and asset-library clients do not synchronously preprocess before async COS upload", () => {
  for (const file of ["app.js", "app-image-v3.js"]) {
    const source = readFileSync(path.join(root, "public", file), "utf8");
    const start = source.indexOf("async function prepareGenerationReferenceFile");
    const end = source.indexOf("function normalizeReferenceSize", start);
    assert.ok(start >= 0 && end > start, `${file} reference upload function missing`);
    assert.doesNotMatch(source.slice(start, end), /prepareLosslessUploadFile/);
  }
  const assetView = readFileSync(path.join(root, "public", "asset-library-view.js"), "utf8");
  const start = assetView.indexOf("async function uploadMediaFile");
  const end = assetView.indexOf("async function uploadAssetFiles", start);
  assert.ok(start >= 0 && end > start, "asset upload function missing");
  assert.doesNotMatch(assetView.slice(start, end), /prepareLosslessUploadFile/);
});
