import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";

import COS from "cos-nodejs-sdk-v5";

const DEFAULT_PREFIX = "grsai-image-studio";
const DEFAULT_SIGNED_URL_TTL_SECONDS = 6 * 60 * 60;
const DEFAULT_MULTIPART_THRESHOLD_BYTES = 8 * 1024 * 1024;
const DEFAULT_MULTIPART_PART_SIZE_BYTES = 5 * 1024 * 1024;
const DEFAULT_MULTIPART_CONCURRENCY = 3;
const MIN_MULTIPART_PART_SIZE_BYTES = 1024 * 1024;
const MAX_MULTIPART_PARTS = 10_000;

function createCosStorage(env = process.env, logger = console, options = {}) {
  const enabled = env.COS_ENABLED === "1";
  const bucket = env.COS_BUCKET || "";
  const region = env.COS_REGION || "";
  const secretId = env.COS_SECRET_ID || "";
  const secretKey = env.COS_SECRET_KEY || "";
  const prefix = normalizePrefix(env.COS_PREFIX || DEFAULT_PREFIX);
  const signedUrlTtlSeconds = Math.max(60, Number(env.COS_SIGNED_URL_TTL_SECONDS || DEFAULT_SIGNED_URL_TTL_SECONDS));
  const multipart = resolveMultipartConfig(env, options.multipart);

  const ready = Boolean(enabled && bucket && region && secretId && secretKey);
  const missing = [];
  if (enabled) {
    if (!bucket) missing.push("COS_BUCKET");
    if (!region) missing.push("COS_REGION");
    if (!secretId) missing.push("COS_SECRET_ID");
    if (!secretKey) missing.push("COS_SECRET_KEY");
    if (missing.length) {
      logger.warn?.(`COS is enabled but missing configuration: ${missing.join(", ")}`);
    }
  }

  const client = ready ? options.client || new COS({ SecretId: secretId, SecretKey: secretKey }) : null;

  return {
    enabled: ready,
    bucket,
    region,
    prefix,
    signedUrlTtlSeconds,
    multipart,
    keyFor(category, file) {
      return cosObjectKey(prefix, category, file);
    },
    async uploadFile({ category, file, filePath, contentType, signal }) {
      if (!ready) return { skipped: true };
      const key = cosObjectKey(prefix, category, file);
      const fileStat = await stat(filePath);
      const shouldUseMultipart = fileStat.size > 0
        && multipart.enabled
        && fileStat.size >= multipart.thresholdBytes;
      if (shouldUseMultipart) {
        try {
          return await uploadFileMultipart({
            client,
            bucket,
            region,
            key,
            filePath,
            fileSize: fileStat.size,
            contentType,
            partSizeBytes: multipart.partSizeBytes,
            concurrency: multipart.concurrency,
            logger,
            signal
          });
        } catch (error) {
          if (!isMultipartPermissionDenied(error)) throw error;
          logger.warn?.(`COS multipart permission denied for ${key}; falling back to putObject`);
        }
      }
      await callCos(client, "putObject", {
        Bucket: bucket,
        Region: region,
        Key: key,
        Body: createReadStream(filePath),
        ContentLength: fileStat.size,
        ContentType: contentType || undefined
      }, { signal });
      return { key, ...(shouldUseMultipart ? { multipartFallback: true } : {}) };
    },
    async uploadBuffer({ category, file, buffer, contentType, picOperations, multipart: uploadMultipart, signal }) {
      if (!ready) return { skipped: true };
      const body = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
      const key = cosObjectKey(prefix, category, file);
      const multipartConfig = resolveUploadMultipartConfig(multipart, uploadMultipart);
      const shouldUseMultipart = body.length > 0
        && !picOperations
        && multipartConfig.enabled
        && (multipartConfig.force || body.length >= multipartConfig.thresholdBytes);
      if (shouldUseMultipart) {
        try {
          return await uploadBufferMultipart({
            client,
            bucket,
            region,
            key,
            body,
            contentType,
            partSizeBytes: multipartConfig.partSizeBytes,
            concurrency: multipartConfig.concurrency,
            logger,
            signal
          });
        } catch (error) {
          if (!isMultipartPermissionDenied(error)) throw error;
          logger.warn?.(`COS multipart permission denied for ${key}; falling back to putObject`);
        }
      }
      const params = {
        Bucket: bucket,
        Region: region,
        Key: key,
        Body: body,
        ContentLength: body.length,
        ContentType: contentType || undefined
      };
      if (picOperations) {
        params.PicOperations = typeof picOperations === "string"
          ? picOperations
          : buildCiPicOperations(picOperations);
      }
      await callCos(client, "putObject", params, { signal });
      return { key, ...(shouldUseMultipart ? { multipartFallback: true } : {}) };
    },
    async objectExists(category, file) {
      if (!ready) return false;
      const key = cosObjectKey(prefix, category, file);
      try {
        await callCos(client, "headObject", {
          Bucket: bucket,
          Region: region,
          Key: key
        });
        return true;
      } catch (error) {
        if (["NoSuchKey", "NotFound"].includes(error?.code) || error?.statusCode === 404) {
          return false;
        }
        throw error;
      }
    },
    async objectMetadata(category, file) {
      if (!ready) return null;
      const key = cosObjectKey(prefix, category, file);
      try {
        const data = await callCos(client, "headObject", {
          Bucket: bucket,
          Region: region,
          Key: key
        });
        const headers = data?.headers || {};
        const contentLength = Number(headers["content-length"] ?? data?.ContentLength);
        return {
          key,
          contentLength: Number.isFinite(contentLength) ? contentLength : null,
          etag: headers.etag || data?.ETag || null,
          contentType: headers["content-type"] || data?.ContentType || null,
          versionId: headers["x-cos-version-id"] || data?.VersionId || null,
          lastModified: headers["last-modified"] || data?.LastModified || null,
          storageClass: headers["x-cos-storage-class"] || data?.StorageClass || null,
          crc64: headers["x-cos-hash-crc64ecma"] || data?.CRC64 || null
        };
      } catch (error) {
        if (["NoSuchKey", "NotFound"].includes(error?.code) || error?.statusCode === 404) return null;
        throw error;
      }
    },
    async getSignedUrl(category, file, options = {}) {
      if (!ready) return null;
      const key = cosObjectKey(prefix, category, file);
      const query = { ...(options.query || {}) };
      return callCos(client, "getObjectUrl", {
        Bucket: bucket,
        Region: region,
        Key: key,
        Method: options.method || "GET",
        Expires: Math.max(60, Number(options.expires || signedUrlTtlSeconds)),
        Query: Object.keys(query).length ? query : undefined
      }).then((data) => data?.Url || null);
    },
    async createDirectUpload({ category, file, contentType, expires }) {
      if (!ready) return { skipped: true };
      const key = cosObjectKey(prefix, category, file);
      const url = await callCos(client, "getObjectUrl", {
        Bucket: bucket,
        Region: region,
        Key: key,
        Method: "PUT",
        Expires: Math.max(60, Number(expires || signedUrlTtlSeconds)),
        Headers: contentType ? { "content-type": contentType } : undefined
      }).then((data) => data?.Url || null);
      return { key, url, method: "PUT" };
    },
    async startMultipartUpload({ category, file, contentType }) {
      if (!ready) return { skipped: true };
      const key = cosObjectKey(prefix, category, file);
      const data = await callCos(client, "multipartInit", {
        Bucket: bucket,
        Region: region,
        Key: key,
        ContentType: contentType || undefined
      });
      if (!data?.UploadId) throw new Error("COS multipart upload did not return an UploadId");
      return { key, uploadId: data.UploadId };
    },
    async signMultipartPart({ category, file, uploadId, partNumber, expires }) {
      if (!ready) return { skipped: true };
      const key = cosObjectKey(prefix, category, file);
      const normalizedPartNumber = positiveInteger(partNumber, 0, 1, MAX_MULTIPART_PARTS);
      if (!uploadId || !normalizedPartNumber) throw new Error("COS multipart part requires uploadId and partNumber");
      const url = await callCos(client, "getObjectUrl", {
        Bucket: bucket,
        Region: region,
        Key: key,
        Method: "PUT",
        Expires: Math.max(60, Number(expires || signedUrlTtlSeconds)),
        Query: {
          uploadId: String(uploadId),
          partNumber: normalizedPartNumber
        }
      }).then((data) => data?.Url || null);
      return { key, url, method: "PUT", partNumber: normalizedPartNumber };
    },
    async completeMultipartUpload({ category, file, uploadId, parts }) {
      if (!ready) return { skipped: true };
      const key = cosObjectKey(prefix, category, file);
      await callCos(client, "multipartComplete", {
        Bucket: bucket,
        Region: region,
        Key: key,
        UploadId: String(uploadId || ""),
        Parts: Array.isArray(parts) ? parts : []
      });
      return { key, completed: true };
    },
    async abortMultipartUpload({ category, file, uploadId }) {
      if (!ready) return { skipped: true };
      const key = cosObjectKey(prefix, category, file);
      await callCos(client, "multipartAbort", {
        Bucket: bucket,
        Region: region,
        Key: key,
        UploadId: String(uploadId || "")
      });
      return { key, aborted: true };
    },
    async getObjectBuffer(category, file) {
      if (!ready) return null;
      const key = cosObjectKey(prefix, category, file);
      const data = await callCos(client, "getObject", {
        Bucket: bucket,
        Region: region,
        Key: key
      });
      const body = data?.Body;
      if (!body) return null;
      return {
        key,
        buffer: Buffer.isBuffer(body) ? body : Buffer.from(body),
        contentType: data?.headers?.["content-type"] || data?.ContentType || null
      };
    },
    async getObjectRangeBuffer(category, file, start = 0, end = 511) {
      if (!ready) return null;
      const key = cosObjectKey(prefix, category, file);
      const normalizedStart = Math.max(0, Math.floor(Number(start) || 0));
      const normalizedEnd = Math.max(normalizedStart, Math.floor(Number(end) || normalizedStart));
      const data = await callCos(client, "getObject", {
        Bucket: bucket,
        Region: region,
        Key: key,
        Range: `bytes=${normalizedStart}-${normalizedEnd}`
      });
      const body = data?.Body;
      if (!body) return null;
      return {
        key,
        buffer: Buffer.isBuffer(body) ? body : Buffer.from(body),
        contentType: data?.headers?.["content-type"] || data?.ContentType || null
      };
    },
    async deleteObject(category, file) {
      if (!ready) return { skipped: true };
      const key = cosObjectKey(prefix, category, file);
      try {
        await callCos(client, "deleteObject", {
          Bucket: bucket,
          Region: region,
          Key: key
        });
        return { key, deleted: true };
      } catch (error) {
        if (["NoSuchKey", "NotFound"].includes(error?.code) || error?.statusCode === 404) {
          return { key, deleted: false, missing: true };
        }
        throw error;
      }
    }
  };
}

function cosObjectKey(prefix, category, file) {
  const safeCategory = safeSegment(category);
  const safeFile = path.basename(String(file || ""));
  if (!safeCategory || !safeFile) {
    throw new Error("COS object key requires category and file");
  }
  return [prefix, safeCategory, safeFile].filter(Boolean).join("/");
}

function normalizePrefix(value) {
  return String(value || "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean)
    .map(safeSegment)
    .join("/");
}

function safeSegment(value) {
  return String(value || "").replace(/[^A-Za-z0-9._-]/g, "_");
}

function buildCiPicOperations(rules, options = {}) {
  const normalizedRules = (Array.isArray(rules) ? rules : [])
    .map((rule) => ({
      fileid: normalizeCiFileId(rule?.fileid || rule?.key),
      rule: String(rule?.rule || "")
    }))
    .filter((rule) => rule.fileid && rule.rule);
  if (!normalizedRules.length) return "";
  return JSON.stringify({
    is_pic_info: options.isPicInfo ?? 1,
    rules: normalizedRules
  });
}

function normalizeCiFileId(value) {
  const normalized = String(value || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  return normalized ? `/${normalized}` : "";
}

function resolveMultipartConfig(env, options = {}) {
  return Object.freeze({
    enabled: options?.enabled ?? env.COS_MULTIPART_ENABLED === "1",
    thresholdBytes: positiveInteger(
      options?.thresholdBytes ?? env.COS_MULTIPART_THRESHOLD_BYTES,
      DEFAULT_MULTIPART_THRESHOLD_BYTES,
      1
    ),
    partSizeBytes: positiveInteger(
      options?.partSizeBytes ?? env.COS_MULTIPART_PART_SIZE_BYTES,
      DEFAULT_MULTIPART_PART_SIZE_BYTES,
      MIN_MULTIPART_PART_SIZE_BYTES
    ),
    concurrency: positiveInteger(
      options?.concurrency ?? env.COS_MULTIPART_CONCURRENCY,
      DEFAULT_MULTIPART_CONCURRENCY,
      1,
      32
    )
  });
}

function resolveUploadMultipartConfig(config, override) {
  if (override === false) return { ...config, enabled: false, force: false };
  if (override === true) return { ...config, enabled: true, force: true };
  if (!override || typeof override !== "object") {
    return { ...config, force: false };
  }
  return {
    enabled: override.enabled ?? config.enabled,
    thresholdBytes: positiveInteger(override.thresholdBytes, config.thresholdBytes, 1),
    partSizeBytes: positiveInteger(
      override.partSizeBytes,
      config.partSizeBytes,
      MIN_MULTIPART_PART_SIZE_BYTES
    ),
    concurrency: positiveInteger(override.concurrency, config.concurrency, 1, 32),
    force: override.force === true
  };
}

function positiveInteger(value, fallback, minimum, maximum = Number.MAX_SAFE_INTEGER) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum) return fallback;
  return Math.min(maximum, Math.floor(parsed));
}

function isMultipartPermissionDenied(error) {
  return error?.code === "AccessDenied" || error?.statusCode === 403;
}

async function uploadBufferMultipart({
  client,
  bucket,
  region,
  key,
  body,
  contentType,
  partSizeBytes,
  concurrency,
  logger,
  signal
}) {
  const effectivePartSize = Math.max(partSizeBytes, Math.ceil(body.length / MAX_MULTIPART_PARTS));
  const partCount = Math.max(1, Math.ceil(body.length / effectivePartSize));
  const initData = await callCos(client, "multipartInit", {
    Bucket: bucket,
    Region: region,
    Key: key,
    ContentType: contentType || undefined
  }, { signal });
  const uploadId = initData?.UploadId;
  if (!uploadId) {
    throw new Error("COS multipart upload did not return an UploadId");
  }

  const parts = new Array(partCount);
  let nextPartIndex = 0;
  let uploadError = null;

  async function uploadWorker() {
    while (!uploadError) {
      const partIndex = nextPartIndex;
      nextPartIndex += 1;
      if (partIndex >= partCount) return;
      const start = partIndex * effectivePartSize;
      const chunk = body.subarray(start, Math.min(body.length, start + effectivePartSize));
      try {
        const data = await callCos(client, "multipartUpload", {
          Bucket: bucket,
          Region: region,
          Key: key,
          UploadId: uploadId,
          PartNumber: partIndex + 1,
          Body: chunk,
          ContentLength: chunk.length
        }, { signal });
        if (!data?.ETag) {
          throw new Error(`COS multipart part ${partIndex + 1} did not return an ETag`);
        }
        parts[partIndex] = { PartNumber: partIndex + 1, ETag: data.ETag };
      } catch (error) {
        uploadError ||= error;
      }
    }
  }

  try {
    const workerCount = Math.min(concurrency, partCount);
    await Promise.allSettled(Array.from({ length: workerCount }, () => uploadWorker()));
    if (uploadError) throw uploadError;
    await callCos(client, "multipartComplete", {
      Bucket: bucket,
      Region: region,
      Key: key,
      UploadId: uploadId,
      Parts: parts
    }, { signal });
    return { key, multipart: true, partCount };
  } catch (error) {
    try {
      await callCos(client, "multipartAbort", {
        Bucket: bucket,
        Region: region,
        Key: key,
        UploadId: uploadId
      });
    } catch (abortError) {
      logger.warn?.(`Failed to abort COS multipart upload for ${key}: ${abortError?.message || abortError}`);
    }
    throw error;
  }
}

async function uploadFileMultipart({
  client,
  bucket,
  region,
  key,
  filePath,
  fileSize,
  contentType,
  partSizeBytes,
  concurrency,
  logger,
  signal
}) {
  const effectivePartSize = Math.max(partSizeBytes, Math.ceil(fileSize / MAX_MULTIPART_PARTS));
  const partCount = Math.max(1, Math.ceil(fileSize / effectivePartSize));
  const initData = await callCos(client, "multipartInit", {
    Bucket: bucket,
    Region: region,
    Key: key,
    ContentType: contentType || undefined
  }, { signal });
  const uploadId = initData?.UploadId;
  if (!uploadId) throw new Error("COS multipart upload did not return an UploadId");

  const parts = new Array(partCount);
  let nextPartIndex = 0;
  let uploadError = null;

  async function uploadWorker() {
    while (!uploadError) {
      const partIndex = nextPartIndex;
      nextPartIndex += 1;
      if (partIndex >= partCount) return;
      const start = partIndex * effectivePartSize;
      const end = Math.min(fileSize, start + effectivePartSize) - 1;
      const contentLength = end - start + 1;
      try {
        const data = await callCos(client, "multipartUpload", {
          Bucket: bucket,
          Region: region,
          Key: key,
          UploadId: uploadId,
          PartNumber: partIndex + 1,
          Body: createReadStream(filePath, { start, end }),
          ContentLength: contentLength
        }, { signal });
        if (!data?.ETag) throw new Error(`COS multipart part ${partIndex + 1} did not return an ETag`);
        parts[partIndex] = { PartNumber: partIndex + 1, ETag: data.ETag };
      } catch (error) {
        uploadError ||= error;
      }
    }
  }

  try {
    const workerCount = Math.min(concurrency, partCount);
    await Promise.allSettled(Array.from({ length: workerCount }, () => uploadWorker()));
    if (uploadError) throw uploadError;
    await callCos(client, "multipartComplete", {
      Bucket: bucket,
      Region: region,
      Key: key,
      UploadId: uploadId,
      Parts: parts
    }, { signal });
    return { key, multipart: true, partCount };
  } catch (error) {
    try {
      await callCos(client, "multipartAbort", {
        Bucket: bucket,
        Region: region,
        Key: key,
        UploadId: uploadId
      });
    } catch (abortError) {
      logger.warn?.(`Failed to abort COS multipart upload for ${key}: ${abortError?.message || abortError}`);
    }
    throw error;
  }
}

function callCos(client, method, params, options = {}) {
  return new Promise((resolve, reject) => {
    const signal = options.signal;
    if (signal?.aborted) {
      reject(abortReason(signal));
      return;
    }

    let settled = false;
    let taskId = null;
    const originalOnTaskReady = params.onTaskReady;
    const requestParams = signal && method === "putObject"
      ? {
          ...params,
          onTaskReady(id) {
            taskId = id;
            originalOnTaskReady?.(id);
            if (signal.aborted) {
              client.cancelTask?.(id);
              settle(reject, abortReason(signal));
            }
          }
        }
      : params;

    const onAbort = () => {
      if (taskId) {
        client.cancelTask?.(taskId);
        settle(reject, abortReason(signal));
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      client[method](requestParams, (error, data) => {
        if (signal?.aborted) {
          settle(reject, abortReason(signal));
          return;
        }
        if (error) {
          settle(reject, error);
          return;
        }
        settle(resolve, data);
      });
    } catch (error) {
      settle(reject, error);
    }

    function settle(callback, value) {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      callback(value);
    }
  });
}

function abortReason(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  const error = new Error("COS request aborted");
  error.name = "AbortError";
  return error;
}

export {
  buildCiPicOperations,
  createCosStorage,
  cosObjectKey,
  normalizePrefix
};
