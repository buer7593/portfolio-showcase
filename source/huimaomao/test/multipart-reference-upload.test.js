import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";

import { receiveReferenceMultipart } from "../multipart-reference-upload.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=", "base64");
const TWENTY_MB = 20 * 1024 * 1024;

test("multipart reference upload preserves original bytes and stores a separate thumbnail", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "reference-multipart-"));
  const referencesDir = path.join(directory, "references");
  const thumbnailsDir = path.join(directory, "thumbnails");
  const server = createServer(async (req, res) => {
    try {
      const result = await receiveReferenceMultipart(req, {
        referencesDir,
        thumbnailsDir,
        thumbnailLimitBytes: 1024,
        detectMime: (header) => header.subarray(0, 8).equals(PNG.subarray(0, 8)) ? "image/png" : null,
        extensionForMime: () => ".png"
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(error.statusCode || 500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: error.message }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const form = new FormData();
    form.append("image", new Blob([PNG], { type: "image/png" }), "source.png");
    form.append("thumbnail", new Blob([PNG], { type: "image/png" }), "thumb.png");
    form.append("width", "1247");
    form.append("height", "768");
    const response = await fetch(`http://127.0.0.1:${server.address().port}`, { method: "POST", body: form });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.width, 1247);
    assert.equal(result.height, 768);
    assert.equal(result.bytes, PNG.length);
    assert.deepEqual(await readFile(path.join(referencesDir, result.file)), PNG);
    assert.deepEqual(await readFile(path.join(thumbnailsDir, result.thumbnailFile)), PNG);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test("multipart reference upload streams a valid original larger than 20MB", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "reference-multipart-limit-"));
  const referencesDir = path.join(directory, "references");
  const thumbnailsDir = path.join(directory, "thumbnails");
  const original = largeValidPng(TWENTY_MB + 1);
  const server = createServer(async (req, res) => {
    try {
      const result = await receiveReferenceMultipart(req, {
        referencesDir,
        thumbnailsDir,
        thumbnailLimitBytes: 1024,
        detectMime: (header) => header.subarray(0, 8).equals(PNG.subarray(0, 8)) ? "image/png" : null,
        extensionForMime: () => ".png"
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(error.statusCode || 500).end(error.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const form = new FormData();
    form.append("image", new Blob([original], { type: "image/png" }), "source.png");
    form.append("thumbnail", new Blob([PNG], { type: "image/png" }), "thumb.png");
    const response = await fetch(`http://127.0.0.1:${server.address().port}`, { method: "POST", body: form });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.ok(result.bytes > TWENTY_MB);
    assert.equal(result.sha256, createHash("sha256").update(original).digest("hex"));
    assert.deepEqual(await readFile(path.join(referencesDir, result.file)), original);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test("multipart reference upload keeps the derivative thumbnail bounded", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "reference-multipart-thumbnail-limit-"));
  const referencesDir = path.join(directory, "references");
  const thumbnailsDir = path.join(directory, "thumbnails");
  const server = createServer(async (req, res) => {
    try {
      await receiveReferenceMultipart(req, {
        referencesDir,
        thumbnailsDir,
        thumbnailLimitBytes: 32,
        detectMime: () => "image/png",
        extensionForMime: () => ".png"
      });
      res.writeHead(204).end();
    } catch (error) {
      res.writeHead(error.statusCode || 500).end("Reference upload failed");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const form = new FormData();
    form.append("image", new Blob([PNG], { type: "image/png" }), "source.png");
    form.append("thumbnail", new Blob([PNG], { type: "image/png" }), "thumb.png");
    const response = await fetch(`http://127.0.0.1:${server.address().port}`, { method: "POST", body: form });
    assert.equal(response.status, 413);
    assert.deepEqual(await readdir(referencesDir), []);
    assert.deepEqual(await readdir(thumbnailsDir), []);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test("multipart reference upload rejects a spoofed image and removes temporary files", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "reference-multipart-spoof-"));
  const referencesDir = path.join(directory, "references");
  const thumbnailsDir = path.join(directory, "thumbnails");
  const server = createServer(async (req, res) => {
    try {
      await receiveReferenceMultipart(req, {
        referencesDir,
        thumbnailsDir,
        thumbnailLimitBytes: 1024,
        detectMime: (header) => header.subarray(0, 8).equals(PNG.subarray(0, 8)) ? "image/png" : null,
        extensionForMime: () => ".png"
      });
      res.writeHead(204).end();
    } catch (error) {
      res.writeHead(error.statusCode || 500).end("Reference upload failed");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const form = new FormData();
    form.append("image", new Blob([Buffer.from("not-a-real-image")], { type: "image/png" }), "spoofed.png");
    form.append("thumbnail", new Blob([PNG], { type: "image/png" }), "thumb.png");
    const response = await fetch(`http://127.0.0.1:${server.address().port}`, { method: "POST", body: form });
    assert.equal(response.status, 422);
    assert.deepEqual(await readdir(referencesDir), []);
    assert.deepEqual(await readdir(thumbnailsDir), []);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test("interrupted multipart reference upload rejects and removes its temporary file", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "reference-multipart-abort-"));
  const referencesDir = path.join(directory, "references");
  const thumbnailsDir = path.join(directory, "thumbnails");
  const boundary = "----reference-upload-abort";
  const req = new PassThrough();
  req.headers = {
    "content-type": `multipart/form-data; boundary=${boundary}`
  };
  try {
    const receiving = receiveReferenceMultipart(req, {
      referencesDir,
      thumbnailsDir,
      thumbnailLimitBytes: 1024,
      detectMime: () => "image/png",
      extensionForMime: () => ".png"
    });
    req.write([
      `--${boundary}`,
      'Content-Disposition: form-data; name="image"; filename="source.png"',
      "Content-Type: image/png",
      "",
      ""
    ].join("\r\n"));
    req.write(Buffer.concat([PNG.subarray(0, 16), Buffer.alloc(64 * 1024)]));
    await waitForTemporaryUpload(referencesDir);
    req.emit("aborted");
    req.destroy();

    await assert.rejects(receiving, (error) => error?.statusCode === 499);
    assert.deepEqual(await readdir(referencesDir), []);
    assert.deepEqual(await readdir(thumbnailsDir), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

function largeValidPng(minimumBytes) {
  const iendOffset = PNG.length - 12;
  const payloadLength = Math.max(1, minimumBytes - PNG.length - 12 + 1);
  const payload = Buffer.alloc(payloadLength, 0x61);
  Buffer.from("Comment\0").copy(payload);
  return Buffer.concat([
    PNG.subarray(0, iendOffset),
    pngChunk("tEXt", payload),
    PNG.subarray(iendOffset)
  ]);
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const chunk = Buffer.allocUnsafe(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  typeBytes.copy(chunk, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 8 + data.length);
  return chunk;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit += 1) {
    crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
  }
  return crc >>> 0;
});

async function waitForTemporaryUpload(directory) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const entries = await readdir(directory).catch(() => []);
    if (entries.some((entry) => entry.startsWith(".upload-"))) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Temporary reference upload did not start");
}
