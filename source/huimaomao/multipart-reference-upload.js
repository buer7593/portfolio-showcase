import { optimizeUploadTemp } from './image-upload-lossless.js';
import { createHash, randomBytes } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";

import Busboy from "busboy";

async function receiveReferenceMultipart(req, {
  referencesDir,
  thumbnailsDir,
  thumbnailLimitBytes,
  detectMime,
  extensionForMime
} = {}) {
  const contentType = String(req.headers["content-type"] || "");
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    throw statusError(415, "Reference upload requires multipart/form-data");
  }
  await Promise.all([mkdir(referencesDir, { recursive: true }), mkdir(thumbnailsDir, { recursive: true })]);

  const fields = {};
  const uploads = {};
  const tasks = [];
  const activeStreams = new Set();
  const uploadAbort = new AbortController();
  let uploadError = null;
  let rejectCompleted;
  let parser;
  try {
    parser = Busboy({
      headers: req.headers,
      limits: { files: 2, fields: 6, parts: 8 }
    });
  } catch {
    throw statusError(400, "Invalid multipart upload");
  }

  const completed = new Promise((resolve, reject) => {
    rejectCompleted = reject;
    parser.on("field", (name, value) => {
      if (["width", "height"].includes(name)) fields[name] = String(value).slice(0, 20);
    });
    parser.on("file", (name, stream, info) => {
      if (!['image', 'thumbnail'].includes(name) || uploads[name]) {
        stream.resume();
        return;
      }
      const directory = name === "image" ? referencesDir : thumbnailsDir;
      const limit = name === "thumbnail" ? thumbnailLimitBytes : null;
      const tempPath = path.join(directory, `.upload-${process.pid}-${Date.now()}-${randomBytes(6).toString("hex")}.tmp`);
      activeStreams.add(stream);
      const task = streamFile(stream, tempPath, limit, { signal: uploadAbort.signal })
        .then((result) => {
          uploads[name] = { ...result, tempPath, declaredMime: info.mimeType || "" };
        })
        .catch(async (error) => {
          await removeTempFile(tempPath);
          uploadError ||= error;
        })
        .finally(() => activeStreams.delete(stream));
      tasks.push(task);
    });
    parser.once("filesLimit", () => reject(statusError(422, "Reference upload accepts one original and one thumbnail")));
    parser.once("partsLimit", () => reject(statusError(422, "Reference upload contains too many parts")));
    parser.once("error", reject);
    parser.once("close", resolve);
  });
  void completed.catch(() => {});

  const abortRequest = () => {
    if (uploadAbort.signal.aborted) return;
    const error = statusError(499, "Reference upload was interrupted");
    uploadError ||= error;
    rejectCompleted?.(error);
    uploadAbort.abort(error);
    for (const stream of activeStreams) stream.destroy(error);
    parser.destroy(error);
  };
  req.once("aborted", abortRequest);
  req.once("error", abortRequest);
  try {
    req.pipe(parser);
    await completed;
    await Promise.all(tasks);
    if (uploadError) throw uploadError;
    if (!uploads.image) throw statusError(422, "Reference original is required");
    if (!uploads.thumbnail) throw statusError(422, "Reference thumbnail is required");

    uploads.image = await optimizeUploadTemp(uploads.image);
    const originalMime = detectMime(uploads.image.header);
    const thumbnailMime = detectMime(uploads.thumbnail.header);
    if (!originalMime) throw statusError(422, "Reference image is not a supported image");
    if (!thumbnailMime) throw statusError(422, "Reference thumbnail is not a supported image");

    const referenceFile = `ref-${uploads.image.sha1.slice(0, 16)}${extensionForMime(originalMime)}`;
    const thumbnailFile = `${path.parse(referenceFile).name}-${uploads.thumbnail.sha1.slice(0, 12)}${extensionForMime(thumbnailMime)}`;
    await finalizeTempFile(uploads.image.tempPath, path.join(referencesDir, referenceFile));
    uploads.image.tempPath = "";
    await finalizeTempFile(uploads.thumbnail.tempPath, path.join(thumbnailsDir, thumbnailFile));
    uploads.thumbnail.tempPath = "";

    const width = positiveInteger(fields.width);
    const height = positiveInteger(fields.height);
    return {
      file: referenceFile,
      thumbnailFile,
      mime: originalMime,
      thumbnailMime,
      bytes: uploads.image.bytes,
      thumbnailBytes: uploads.thumbnail.bytes,
      sha256: uploads.image.sha256,
      width,
      height
    };
  } catch (error) {
    uploadAbort.abort(error);
    for (const stream of activeStreams) stream.destroy(error);
    parser.destroy();
    throw error;
  } finally {
    req.off("aborted", abortRequest);
    req.off("error", abortRequest);
    await Promise.allSettled(tasks);
    await Promise.all(Object.values(uploads).map((item) => item?.tempPath ? removeTempFile(item.tempPath) : null));
  }
}

function streamFile(stream, tempPath, limitBytes, options = {}) {
  return new Promise((resolve, reject) => {
    const output = createWriteStream(tempPath, { flags: "wx", mode: 0o600 });
    const sha1 = createHash("sha1");
    const sha256 = createHash("sha256");
    const headerChunks = [];
    let headerBytes = 0;
    let bytes = 0;
    let settled = false;
    const hasLimit = Number.isFinite(Number(limitBytes)) && Number(limitBytes) > 0;
    const onAbort = () => fail(options.signal?.reason instanceof Error
      ? options.signal.reason
      : statusError(499, "Reference upload was interrupted"));
    const fail = (error) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", onAbort);
      stream.unpipe(output);
      output.destroy();
      removeTempFile(tempPath).finally(() => reject(error));
    };
    stream.on("data", (chunk) => {
      bytes += chunk.length;
      if (hasLimit && bytes > limitBytes) {
        fail(statusError(413, `Uploaded image exceeds ${formatBytes(limitBytes)}`));
        stream.resume();
        return;
      }
      sha1.update(chunk);
      sha256.update(chunk);
      if (headerBytes < 64) {
        const part = chunk.subarray(0, Math.min(chunk.length, 64 - headerBytes));
        headerChunks.push(part);
        headerBytes += part.length;
      }
    });
    stream.once("limit", () => {
      if (hasLimit) fail(statusError(413, `Uploaded image exceeds ${formatBytes(limitBytes)}`));
    });
    stream.once("error", fail);
    output.once("error", fail);
    output.once("finish", () => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", onAbort);
      resolve({
        bytes,
        sha1: sha1.digest("hex"),
        sha256: sha256.digest("hex"),
        header: Buffer.concat(headerChunks)
      });
    });
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) {
      onAbort();
      return;
    }
    stream.pipe(output);
  });
}

async function removeTempFile(tempPath) {
  for (const delay of [0, 10, 25, 50, 100]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      await rm(tempPath, { force: true });
      return;
    } catch (error) {
      if (error?.code === "ENOENT") return;
      if (delay === 100) throw error;
    }
  }
}

async function finalizeTempFile(tempPath, finalPath) {
  if (existsSync(finalPath)) {
    await rm(tempPath, { force: true });
    return;
  }
  await rename(tempPath, finalPath);
}

function positiveInteger(value) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) && number > 0 ? number : null;
}

function statusError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function formatBytes(value) {
  return `${Math.max(0, Number(value) || 0)} bytes`;
}

export { receiveReferenceMultipart };
