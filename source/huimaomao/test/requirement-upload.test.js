import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { access, mkdtemp, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  cleanupRequirementUploadTemp,
  receiveRequirementMultipart,
  streamUpload
} from "../multipart-requirement-upload.js";

test("stream upload hashes content and removes partial files on size failure", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "requirement-stream-upload-"));
  try {
    const successfulPath = path.join(dir, ".requirement-success.tmp");
    const successfulStream = new PassThrough();
    const successful = streamUpload(successfulStream, successfulPath, 100);
    successfulStream.end(Buffer.from("safe requirement"));
    const result = await successful;
    assert.equal(result.bytes, 16);
    assert.equal(result.sha256.length, 64);

    const failedPath = path.join(dir, ".requirement-failed.tmp");
    const failedStream = new PassThrough();
    const failed = streamUpload(failedStream, failedPath, 5);
    failedStream.end(Buffer.from("too large"));
    await assert.rejects(failed, (error) => error.statusCode === 413);
    await assert.rejects(access(failedPath), (error) => error.code === "ENOENT");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("aborted multipart requirement uploads reject and clean their temporary file", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "requirement-aborted-upload-"));
  const boundary = "----codex-requirement-boundary";
  const req = new PassThrough();
  req.headers = { "content-type": `multipart/form-data; boundary=${boundary}` };
  try {
    const receiving = receiveRequirementMultipart(req, { tempDir: dir, maxFileBytes: 1024 });
    req.write([
      `--${boundary}`,
      "Content-Disposition: form-data; name=\"file\"; filename=\"brief.txt\"",
      "Content-Type: text/plain",
      "",
      "partial upload body"
    ].join("\r\n"));
    await new Promise((resolve) => setImmediate(resolve));
    req.emit("aborted");
    await assert.rejects(receiving, (error) => error.statusCode === 499);
    assert.deepEqual(await readdir(dir), []);
  } finally {
    req.destroy();
    await rm(dir, { recursive: true, force: true });
  }
});

test("stale requirement upload cleanup only removes owned temporary files", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "requirement-upload-cleanup-"));
  try {
    const owned = path.join(dir, ".requirement-123-456-abcdef.tmp");
    const unrelated = path.join(dir, "keep.txt");
    await writeFile(owned, "temporary");
    await writeFile(unrelated, "keep");
    const removed = await cleanupRequirementUploadTemp(dir, {
      olderThanMs: 1000,
      now: Date.now() + 5000
    });
    assert.equal(removed, 1);
    assert.deepEqual(await readdir(dir), ["keep.txt"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("multipart receive enforces private modes and opportunistically removes stale upload residue", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "requirement-upload-modes-"));
  const stale = path.join(dir, ".requirement-111-222-deadbeef.tmp");
  const boundary = "----codex-requirement-complete";
  const req = new PassThrough();
  req.headers = { "content-type": `multipart/form-data; boundary=${boundary}` };
  try {
    await writeFile(stale, "stale");
    const old = new Date(Date.now() - 60_000);
    await utimes(stale, old, old);
    const receiving = receiveRequirementMultipart(req, {
      tempDir: dir,
      maxFileBytes: 1024,
      staleUploadMs: 1000
    });
    req.end([
      `--${boundary}`,
      "Content-Disposition: form-data; name=\"assetKind\"",
      "",
      "source",
      `--${boundary}`,
      "Content-Disposition: form-data; name=\"file\"; filename=\"brief.txt\"",
      "Content-Type: text/plain",
      "",
      "complete upload body",
      `--${boundary}--`,
      ""
    ].join("\r\n"));
    const received = await receiving;
    assert.equal((await readdir(dir)).includes(path.basename(stale)), false);
    if (process.platform !== "win32") {
      assert.equal((await stat(dir)).mode & 0o777, 0o700);
      assert.equal((await stat(received.upload.tempPath)).mode & 0o777, 0o600);
    }
    await rm(received.upload.tempPath, { force: true });
  } finally {
    req.destroy();
    await rm(dir, { recursive: true, force: true });
  }
});
