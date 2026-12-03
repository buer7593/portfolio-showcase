import assert from "node:assert/strict";
import test from "node:test";

import {
  canvasToJpegBlob,
  normalizeSupportedImageFile,
  supportedImageFileType
} from "../public/reference-upload-state.js";

test("supported image type accepts PNG, JPG, JPEG and WebP MIME values", () => {
  assert.equal(supportedImageFileType({ name: "image.bin", type: "image/png" }), "image/png");
  assert.equal(supportedImageFileType({ name: "image.bin", type: "image/jpg" }), "image/jpeg");
  assert.equal(supportedImageFileType({ name: "image.bin", type: "IMAGE/JPEG" }), "image/jpeg");
  assert.equal(supportedImageFileType({ name: "image.bin", type: "image/webp" }), "image/webp");
});

test("supported image type falls back to a case-insensitive image extension", () => {
  assert.equal(supportedImageFileType({ name: "source.PNG", type: "" }), "image/png");
  assert.equal(supportedImageFileType({ name: "source.JpG", type: "" }), "image/jpeg");
  assert.equal(supportedImageFileType({ name: "source.JPEG", type: "" }), "image/jpeg");
  assert.equal(supportedImageFileType({ name: "source.WeBp", type: "" }), "image/webp");
  assert.equal(supportedImageFileType({ name: "source.gif", type: "" }), "");
});

test("normalization preserves name, lastModified and bytes while filling an empty MIME type", async () => {
  const bytes = Uint8Array.from([0, 1, 2, 127, 255]);
  const source = new File([bytes], "reference.PNG", {
    type: "",
    lastModified: 1_725_000_000_123
  });

  const normalized = normalizeSupportedImageFile(source, File);

  assert.ok(normalized instanceof File);
  assert.notEqual(normalized, source);
  assert.equal(normalized.name, source.name);
  assert.equal(normalized.lastModified, source.lastModified);
  assert.equal(normalized.type, "image/png");
  assert.deepEqual(
    new Uint8Array(await normalized.arrayBuffer()),
    bytes
  );
});

test("normalization keeps canonical files and rejects unsupported files", () => {
  const canonical = new File(["bytes"], "reference.jpg", {
    type: "image/jpeg",
    lastModified: 123
  });

  assert.equal(normalizeSupportedImageFile(canonical, File), canonical);
  assert.equal(
    normalizeSupportedImageFile(new File(["bytes"], "reference.gif", { type: "image/gif" }), File),
    null
  );
});

test("canvas conversion returns a JPEG Blob without fetching a data URL", async () => {
  const expected = new Blob(["thumbnail"], { type: "image/jpeg" });
  const calls = [];
  const canvas = {
    toBlob(callback, type, quality) {
      calls.push({ type, quality });
      queueMicrotask(() => callback(expected));
    }
  };

  const blob = await canvasToJpegBlob(canvas, 0.86);

  assert.equal(blob, expected);
  assert.deepEqual(calls, [{ type: "image/jpeg", quality: 0.86 }]);
});

test("canvas conversion reports a clear error when no Blob is produced", async () => {
  await assert.rejects(
    canvasToJpegBlob({ toBlob(callback) { callback(null); } }, 0.86),
    /缩略图生成失败/
  );
});

test("canvas conversion reports a clear error when canvas.toBlob throws", async () => {
  const failure = new Error("canvas is tainted");
  await assert.rejects(
    canvasToJpegBlob({ toBlob() { throw failure; } }, 0.86),
    (error) => {
      assert.match(error.message, /缩略图生成失败/);
      assert.equal(error.cause, failure);
      return true;
    }
  );
});
