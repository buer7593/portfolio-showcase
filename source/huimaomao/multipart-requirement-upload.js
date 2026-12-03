import { createHash, randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";

import Busboy from "busboy";

async function receiveRequirementMultipart(req, {
  tempDir,
  maxFileBytes = 40 * 1024 * 1024,
  staleUploadMs = 24 * 60 * 60 * 1000
} = {}) {
  const contentType = String(req.headers["content-type"] || "");
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    throw statusError(415, "需求文件上传必须使用 multipart/form-data");
  }
  if (!tempDir) throw new Error("Requirement upload requires tempDir");
  const fields = {};
  let upload = null;
  let parser;
  try {
    parser = Busboy({
      headers: req.headers,
      defParamCharset: "utf8",
      limits: { files: 1, fields: 8, parts: 9, fileSize: maxFileBytes }
    });
  } catch (error) {
    throw statusError(400, `上传请求无效：${error.message}`);
  }

  const tasks = [];
  const activeStreams = new Set();
  const uploadAbort = new AbortController();
  let parserError = null;
  let rejectCompleted;
  const completed = new Promise((resolve, reject) => {
    rejectCompleted = reject;
    parser.on("field", (name, value) => {
      if (["recordId", "assetKind", "purpose"].includes(name)) {
        fields[name] = String(value).slice(0, name === "purpose" ? 240 : 120);
      }
    });
    parser.on("file", (name, stream, info) => {
      if (name !== "file" || upload) {
        stream.resume();
        return;
      }
      const tempPath = path.join(tempDir, `.requirement-${process.pid}-${Date.now()}-${randomBytes(8).toString("hex")}.tmp`);
      upload = {
        tempPath,
        originalName: String(info.filename || "upload.bin").slice(0, 240),
        declaredMime: String(info.mimeType || "").slice(0, 120)
      };
      activeStreams.add(stream);
      const task = streamUpload(stream, tempPath, maxFileBytes, { signal: uploadAbort.signal })
        .then((result) => Object.assign(upload, result))
        .catch((error) => {
          parserError = error;
          stream.resume();
        })
        .finally(() => activeStreams.delete(stream));
      tasks.push(task);
    });
    parser.once("filesLimit", () => {
      parserError = statusError(422, "每次只能上传一个需求文件");
    });
    parser.once("partsLimit", () => {
      parserError = statusError(422, "上传字段过多");
    });
    parser.once("error", reject);
    parser.once("close", resolve);
  });
  void completed.catch(() => {});

  const abortRequest = () => {
    if (uploadAbort.signal.aborted) return;
    const error = statusError(499, "Requirement upload was aborted");
    parserError = error;
    rejectCompleted?.(error);
    uploadAbort.abort(error);
    for (const stream of activeStreams) stream.destroy(error);
    parser.destroy(error);
  };
  req.once("aborted", abortRequest);
  req.once("error", abortRequest);
  try {
    await mkdir(tempDir, { recursive: true, mode: 0o700 });
    await chmod(tempDir, 0o700);
    await cleanupRequirementUploadTemp(tempDir, { olderThanMs: staleUploadMs });
    if (parserError) throw parserError;
    req.pipe(parser);
    await completed;
    await Promise.all(tasks);
    if (parserError) throw parserError;
    if (!upload?.bytes) throw statusError(422, "请选择要上传的文件");
    await chmod(upload.tempPath, 0o600);
    return { fields, upload };
  } catch (error) {
    uploadAbort.abort(error);
    for (const stream of activeStreams) stream.destroy(error);
    parser.destroy();
    if (upload?.tempPath) await removeRequirementTempFile(upload.tempPath);
    throw error;
  } finally {
    req.off("aborted", abortRequest);
    req.off("error", abortRequest);
  }
}

async function removeRequirementTempFile(tempPath) {
  for (const delay of [0, 10, 25, 50, 100]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    await rm(tempPath, { force: true }).catch(() => {});
    try {
      await stat(tempPath);
    } catch (error) {
      if (error?.code === "ENOENT") return true;
    }
  }
  return false;
}

function streamUpload(stream, tempPath, limitBytes, options = {}) {
  return new Promise((resolve, reject) => {
    const output = createWriteStream(tempPath, { flags: "wx", mode: 0o600 });
    const sha256 = createHash("sha256");
    const headerChunks = [];
    let headerBytes = 0;
    let bytes = 0;
    let settled = false;
    const onAbort = () => fail(options.signal?.reason instanceof Error
      ? options.signal.reason
      : statusError(499, "Requirement upload was aborted"));
    const fail = (error) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", onAbort);
      stream.unpipe(output);
      const rejectAfterCleanup = () => {
        rm(tempPath, { force: true }).catch(() => {}).finally(() => reject(error));
      };
      output.destroy();
      rejectAfterCleanup();
    };
    stream.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > limitBytes) {
        fail(statusError(413, `上传文件超过 ${Math.round(limitBytes / 1024 / 1024)}MB`));
        return;
      }
      sha256.update(chunk);
      if (headerBytes < 64) {
        const part = chunk.subarray(0, Math.min(chunk.length, 64 - headerBytes));
        headerChunks.push(part);
        headerBytes += part.length;
      }
    });
    stream.once("limit", () => fail(statusError(413, `上传文件超过 ${Math.round(limitBytes / 1024 / 1024)}MB`)));
    stream.once("error", fail);
    output.once("error", fail);
    output.once("finish", () => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", onAbort);
      resolve({
        bytes,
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

async function cleanupRequirementUploadTemp(tempDir, options = {}) {
  if (!tempDir) throw new Error("Requirement upload cleanup requires tempDir");
  const olderThanMs = Math.max(1000, Math.floor(Number(options.olderThanMs) || 24 * 60 * 60 * 1000));
  const now = options.now instanceof Date
    ? options.now.getTime()
    : Number.isFinite(Number(options.now))
      ? Number(options.now)
      : Date.now();
  let entries;
  try {
    entries = await readdir(tempDir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return 0;
    throw error;
  }
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !/^\.requirement-[a-zA-Z0-9-]+\.tmp$/.test(entry.name)) continue;
    const tempPath = path.join(tempDir, entry.name);
    const metadata = await stat(tempPath).catch(() => null);
    if (!metadata || now - metadata.mtimeMs < olderThanMs) continue;
    await rm(tempPath, { force: true });
    removed += 1;
  }
  return removed;
}

function statusError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export { cleanupRequirementUploadTemp, receiveRequirementMultipart, streamUpload };
