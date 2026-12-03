import assert from "node:assert/strict";
import test from "node:test";

import {
  createUploadPlan,
  normalizeCompletedParts,
  safeMediaFilename,
  sniffMediaMime,
  validateUploadCompletion
} from "../media-library-upload.js";

test("upload plan selects direct or multipart COS upload without a product size limit", () => {
  assert.deepEqual(createUploadPlan({
    filename: "../成片 01.MP4",
    bytes: 7 * 1024 * 1024,
    mime: "video/mp4"
  }, {
    multipartThresholdBytes: 8 * 1024 * 1024
  }), {
    filename: "成片-01.mp4",
    declaredBytes: 7 * 1024 * 1024,
    declaredMime: "video/mp4",
    mediaType: "video",
    multipart: false,
    partSize: 8 * 1024 * 1024,
    partCount: 1
  });

  const huge = createUploadPlan({
    filename: "母版.mov",
    bytes: 12 * 1024 * 1024 * 1024,
    mime: "video/quicktime"
  });
  assert.equal(huge.multipart, true);
  assert.ok(huge.partCount > 1);
  assert.ok(huge.partCount <= 10_000);
});

test("media magic detection rejects declared MIME spoofing", () => {
  assert.equal(sniffMediaMime(Buffer.from('fff15080001ffc','hex')),'audio/aac');
  assert.equal(sniffMediaMime(Buffer.from('fff95080001ffc','hex')),'audio/aac');
  assert.equal(sniffMediaMime(Buffer.from('fffb9064','hex')),'audio/mpeg');
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  assert.equal(sniffMediaMime(png), "image/png");
  assert.throws(() => validateUploadCompletion({
    declaredBytes: png.length,
    declaredMime: "image/jpeg"
  }, {
    contentLength: png.length,
    contentType: "image/jpeg"
  }, sniffMediaMime(png)), /真实格式/);
});

test("completion requires exact COS bytes and MIME", () => {
  const validated = validateUploadCompletion({
    declaredBytes: 512,
    declaredMime: "audio/wav"
  }, {
    contentLength: 512,
    contentType: "audio/wav",
    etag: "\"abc\""
  }, "audio/wav");
  assert.deepEqual(validated, {
    bytes: 512,
    mime: "audio/wav",
    mediaType: "audio",
    etag: "abc"
  });
  assert.throws(() => validateUploadCompletion({
    declaredBytes: 512,
    declaredMime: "audio/wav"
  }, {
    contentLength: 511,
    contentType: "audio/wav"
  }, "audio/wav"), /字节数校验失败/);
});

test("completed multipart parts are contiguous and unique", () => {
  assert.deepEqual(normalizeCompletedParts([
    { partNumber: 2, etag: "b" },
    { partNumber: 1, etag: "a" }
  ], 2), [
    { PartNumber: 1, ETag: "a" },
    { PartNumber: 2, ETag: "b" }
  ]);
  assert.throws(() => normalizeCompletedParts([{ partNumber: 2, etag: "b" }], 1), /连续或重复/);
});

test("safe media filename strips traversal and unsafe punctuation", () => {
  assert.equal(safeMediaFilename("../../王者:终稿?.wav"), "王者-终稿.wav");
});
