import path from "node:path";

const MEDIA_TYPES = new Set(["image", "video", "audio"]);
const UPLOAD_PART_MIN_BYTES = 5 * 1024 * 1024;
const UPLOAD_PART_DEFAULT_BYTES = 8 * 1024 * 1024;
const UPLOAD_MAX_PARTS = 10_000;
const MIME_ALIASES = new Map([
  ["image/jpg", "image/jpeg"],
  ["audio/x-wav", "audio/wav"],
  ["audio/mp3", "audio/mpeg"],
  ["video/x-m4v", "video/mp4"]
]);

const MIME_MEDIA_TYPES = new Map([
  ["image/jpeg", "image"],
  ["image/png", "image"],
  ["image/webp", "image"],
  ["image/gif", "image"],
  ["image/avif", "image"],
  ["video/mp4", "video"],
  ["video/webm", "video"],
  ["video/quicktime", "video"],
  ["audio/mpeg", "audio"],
  ["audio/wav", "audio"],
  ["audio/ogg", "audio"],
  ["audio/mp4", "audio"],
  ["audio/aac", "audio"],
  ["audio/flac", "audio"]
]);

function normalizeMediaMime(value) {
  const normalized = String(value || "").trim().toLowerCase().split(";")[0];
  return MIME_ALIASES.get(normalized) || normalized;
}

function mediaTypeForMime(value) {
  return MIME_MEDIA_TYPES.get(normalizeMediaMime(value)) || "";
}

function normalizeMediaType(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return MEDIA_TYPES.has(normalized) ? normalized : "";
}

function safeMediaFilename(value, fallback = "media") {
  const parsed = path.parse(path.basename(String(value || "").replace(/\0/g, "")));
  const name = parsed.name
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}._ -]+/gu, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 96) || fallback;
  const extension = parsed.ext.toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 12);
  return `${name}${extension}`;
}

function createUploadPlan(input = {}, options = {}) {
  const declaredBytes = positiveInteger(input.bytes);
  if (!declaredBytes) throw validationError("素材字节数必须大于 0");
  const mime = normalizeMediaMime(input.mime);
  const inferredMediaType = mediaTypeForMime(mime);
  const requestedMediaType = normalizeMediaType(input.mediaType);
  if (!inferredMediaType) throw validationError("暂不支持该素材格式");
  if (requestedMediaType && requestedMediaType !== inferredMediaType) {
    throw validationError("素材类型与声明的 MIME 不一致");
  }
  const partSize = Math.max(
    UPLOAD_PART_MIN_BYTES,
    positiveInteger(options.partSizeBytes) || UPLOAD_PART_DEFAULT_BYTES,
    Math.ceil(declaredBytes / UPLOAD_MAX_PARTS)
  );
  const multipartThreshold = Math.max(
    UPLOAD_PART_MIN_BYTES,
    positiveInteger(options.multipartThresholdBytes) || UPLOAD_PART_DEFAULT_BYTES
  );
  const multipart = declaredBytes >= multipartThreshold;
  const partCount = multipart ? Math.ceil(declaredBytes / partSize) : 1;
  if (partCount > UPLOAD_MAX_PARTS) throw validationError("素材过大，无法创建安全的分片上传");
  return {
    filename: safeMediaFilename(input.filename),
    declaredBytes,
    declaredMime: mime,
    mediaType: requestedMediaType || inferredMediaType,
    multipart,
    partSize,
    partCount
  };
}

function sniffMediaMime(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (bytes.length < 4) return "";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (ascii(bytes, 0, 4) === "GIF8") return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "image/webp";
  if (ascii(bytes, 4, 4) === "ftyp") {
    const brand = ascii(bytes, 8, 4).toLowerCase();
    if (["avif", "avis"].includes(brand)) return "image/avif";
    if (["m4a ", "m4b ", "m4p "].includes(brand)) return "audio/mp4";
    return brand === "qt  " ? "video/quicktime" : "video/mp4";
  }
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE") return "audio/wav";
  if (ascii(bytes, 0, 4) === "OggS") return "audio/ogg";
  if (ascii(bytes, 0, 4) === "fLaC") return "audio/flac";
  if (ascii(bytes, 0, 3) === "ID3" || isMp3Frame(bytes)) return "audio/mpeg";
  if (isAacFrame(bytes)) return "audio/aac";
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return "video/webm";
  return "";
}

function validateUploadCompletion(session, metadata, sniffedMime) {
  if (!session) throw validationError("上传会话不存在或已过期");
  const expectedBytes = positiveInteger(session.declaredBytes ?? session.bytes);
  const actualBytes = positiveInteger(metadata?.contentLength ?? metadata?.bytes);
  if (!expectedBytes || !actualBytes || expectedBytes !== actualBytes) {
    throw validationError(`素材字节数校验失败：期望 ${expectedBytes || 0}，实际 ${actualBytes || 0}`);
  }
  const declaredMime = normalizeMediaMime(session.declaredMime ?? session.mime);
  const actualMime = normalizeMediaMime(sniffedMime);
  if (!actualMime || !mediaTypeForMime(actualMime)) {
    throw validationError("无法从文件头确认素材格式");
  }
  if (actualMime !== declaredMime) {
    throw validationError("素材真实格式与上传声明不一致");
  }
  const responseMime = normalizeMediaMime(metadata?.contentType);
  if (responseMime && responseMime !== "application/octet-stream" && responseMime !== declaredMime) {
    throw validationError("COS 对象 MIME 与上传声明不一致");
  }
  return {
    bytes: actualBytes,
    mime: actualMime,
    mediaType: mediaTypeForMime(actualMime),
    etag: String(metadata?.etag || "").replace(/^"|"$/g, "") || null
  };
}

function normalizeCompletedParts(parts, expectedCount) {
  const normalized = (Array.isArray(parts) ? parts : [])
    .map((part) => ({
      PartNumber: positiveInteger(part?.partNumber ?? part?.PartNumber),
      ETag: String(part?.etag ?? part?.ETag ?? "").trim()
    }))
    .filter((part) => part.PartNumber && part.ETag)
    .sort((left, right) => left.PartNumber - right.PartNumber);
  if (normalized.length !== expectedCount) throw validationError("分片数量与上传会话不一致");
  const seen = new Set();
  for (let index = 0; index < normalized.length; index += 1) {
    const part = normalized[index];
    if (part.PartNumber !== index + 1 || seen.has(part.PartNumber)) {
      throw validationError("分片序号不连续或重复");
    }
    seen.add(part.PartNumber);
  }
  return normalized;
}

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 422;
  return error;
}

function positiveInteger(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function startsWith(buffer, signature) {
  if (buffer.length < signature.length) return false;
  return signature.every((byte, index) => buffer[index] === byte);
}

function ascii(buffer, offset, length) {
  if (buffer.length < offset + length) return "";
  return buffer.subarray(offset, offset + length).toString("ascii");
}

function isMp3Frame(buffer) {
  // ADTS AAC shares the sync prefix but has reserved MPEG-audio layer bits 00.
  return buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0 && (buffer[1] & 0x06) !== 0;
}

function isAacFrame(buffer) {
  return buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xf6) === 0xf0;
}

export {
  MEDIA_TYPES,
  UPLOAD_MAX_PARTS,
  createUploadPlan,
  mediaTypeForMime,
  normalizeCompletedParts,
  normalizeMediaMime,
  normalizeMediaType,
  safeMediaFilename,
  sniffMediaMime,
  validateUploadCompletion
};
