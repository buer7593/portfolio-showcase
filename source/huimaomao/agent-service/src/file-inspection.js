import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { HttpError } from "./errors.js";

const LIMITS = Object.freeze({
  maxZipEntries: 10_000,
  maxDeclaredBytes: 300 * 1024 * 1024,
  maxImageBytes: 8 * 1024 * 1024,
  maxImages: 4,
  maxRows: 500,
  maxPixels: 40_000_000,
});

function fail(code, message, details = null) {
  throw new HttpError(400, code, message, details);
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function validateAssetFile({ asset, owner, bytes, expectedSha256, allowedMimeTypes = [] }) {
  if (!asset || typeof asset !== "object") fail("asset_missing", "文件不存在或无权访问");
  if (asset.owner && String(asset.owner) !== String(owner)) fail("asset_forbidden", "文件不属于当前用户");
  if (!Buffer.isBuffer(bytes)) fail("asset_bytes_missing", "文件正文不可读取");
  const declaredSize = Number(asset.size ?? asset.sizeBytes ?? bytes.length);
  if (!Number.isSafeInteger(declaredSize) || declaredSize !== bytes.length) {
    fail("asset_size_mismatch", "文件大小与资产记录不一致");
  }
  const digest = sha256(bytes);
  const expected = String(expectedSha256 || asset.sha256 || "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expected) || digest !== expected) {
    fail("asset_sha256_mismatch", "文件 SHA-256 与资产记录不一致");
  }
  const mimeType = String(asset.mimeType || asset.mime || asset.contentType || "").toLowerCase();
  if (allowedMimeTypes.length && !allowedMimeTypes.includes(mimeType)) {
    fail("asset_type_not_allowed", "文件类型不在允许列表中", { allowedMimeTypes });
  }
  return { assetId: String(asset.id || ""), size: bytes.length, sha256: digest, mimeType };
}

function inspectZipDirectory(bytes) {
  const signature = 0x06054b50;
  let eocd = -1;
  for (let offset = Math.max(0, bytes.length - 65_557); offset <= bytes.length - 22; offset += 1) {
    if (bytes.readUInt32LE(offset) === signature) eocd = offset;
  }
  if (eocd < 0) fail("xlsx_invalid_zip", "Excel 文件缺少有效 ZIP 目录");
  const count = bytes.readUInt16LE(eocd + 10);
  const directorySize = bytes.readUInt32LE(eocd + 12);
  const directoryOffset = bytes.readUInt32LE(eocd + 16);
  if (count > LIMITS.maxZipEntries) fail("xlsx_too_many_entries", "Excel ZIP 条目超过 10000 个");
  if (directoryOffset + directorySize > bytes.length) fail("xlsx_invalid_zip", "Excel ZIP 目录越界");
  const entries = [];
  let cursor = directoryOffset;
  let totalDeclared = 0;
  while (cursor < directoryOffset + directorySize) {
    if (bytes.readUInt32LE(cursor) !== 0x02014b50) fail("xlsx_invalid_zip", "Excel ZIP 中央目录损坏");
    const compressedSize = bytes.readUInt32LE(cursor + 20);
    const uncompressedSize = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extraLength = bytes.readUInt16LE(cursor + 30);
    const commentLength = bytes.readUInt16LE(cursor + 32);
    const externalAttributes = bytes.readUInt32LE(cursor + 38);
    const name = bytes.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    if (!name || name.includes("\\") || name.startsWith("/") || name.split("/").includes("..")) {
      fail("xlsx_unsafe_path", "Excel ZIP 包含不安全路径");
    }
    const unixType = (externalAttributes >>> 16) & 0xf000;
    if (unixType === 0xa000) fail("xlsx_link_rejected", "Excel ZIP 不允许符号链接");
    totalDeclared += uncompressedSize;
    if (totalDeclared > LIMITS.maxDeclaredBytes) {
      fail("xlsx_declared_size_exceeded", "Excel 声明解压总量超过 300MB");
    }
    entries.push({ name, compressedSize, uncompressedSize });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (entries.length !== count) fail("xlsx_entry_count_mismatch", "Excel ZIP 条目数量不一致");
  return entries;
}

function decodeXml(value) {
  return String(value || "")
    .replaceAll("&lt;", "<").replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&amp;", "&");
}

function textEntries(bytes, accepted) {
  const wanted = new Set(accepted);
  return unzipSync(bytes, { filter: (entry) => wanted.has(entry.name) });
}

function excelReviewManifest(bytes) {
  const entries = inspectZipDirectory(bytes);
  const names = new Set(entries.map((entry) => entry.name));
  if (!names.has("[Content_Types].xml") || !names.has("xl/workbook.xml")) {
    fail("xlsx_structure_missing", "Excel 文件缺少工作簿结构");
  }
  const media = entries.filter((entry) => entry.name.startsWith("xl/media/") && !entry.name.endsWith("/"));
  const sheetFiles = entries.filter((entry) => /^xl\/worksheets\/sheet\d+\.xml$/u.test(entry.name));
  return {
    format: "xlsx",
    entryCount: entries.length,
    declaredUncompressedBytes: entries.reduce((sum, entry) => sum + entry.uncompressedSize, 0),
    sheetCount: sheetFiles.length,
    imageCount: media.length,
    hasMacros: names.has("xl/vbaProject.bin"),
    hasExternalLinks: entries.some((entry) => entry.name.startsWith("xl/externalLinks/")),
    sheets: sheetFiles.map((entry) => entry.name),
  };
}

function excelReadSheet(bytes, { sheet = 1, offset = 0, limit = LIMITS.maxRows } = {}) {
  const manifest = excelReviewManifest(bytes);
  if (manifest.hasMacros) fail("xlsx_macro_rejected", "Excel 宏内容不允许执行或读取");
  if (manifest.hasExternalLinks) fail("xlsx_external_link_rejected", "Excel 外部链接已拒绝");
  const sheetIndex = Number(sheet);
  const path = `xl/worksheets/sheet${sheetIndex}.xml`;
  if (!manifest.sheets.includes(path)) fail("xlsx_sheet_missing", "指定工作表不存在");
  const files = textEntries(bytes, [path, "xl/sharedStrings.xml"]);
  const sharedXml = files["xl/sharedStrings.xml"] ? Buffer.from(files["xl/sharedStrings.xml"]).toString("utf8") : "";
  const shared = [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gu)].map((match) =>
    decodeXml([...match[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gu)].map((item) => item[1]).join(""))
  );
  const xml = files[path] ? Buffer.from(files[path]).toString("utf8") : "";
  if (!xml) fail("xlsx_sheet_unreadable", "指定工作表无法读取");
  const rows = [];
  for (const match of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/gu)) {
    const rowNumber = Number(/\br="(\d+)"/u.exec(match[1])?.[1] || rows.length + 1);
    const cells = [];
    for (const cell of match[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gu)) {
      const ref = /\br="([A-Z]+\d+)"/u.exec(cell[1])?.[1] || "";
      const type = /\bt="([^"]+)"/u.exec(cell[1])?.[1] || "";
      const raw = /<v>([\s\S]*?)<\/v>/u.exec(cell[2])?.[1]
        ?? /<t\b[^>]*>([\s\S]*?)<\/t>/u.exec(cell[2])?.[1]
        ?? "";
      const value = type === "s" ? (shared[Number(raw)] ?? "") : decodeXml(raw);
      cells.push({ ref, value: String(value).slice(0, 20_000) });
    }
    rows.push({ row: rowNumber, cells });
    if (rows.length >= LIMITS.maxRows + Number(offset || 0)) break;
  }
  const safeOffset = Math.max(0, Number(offset) || 0);
  const safeLimit = Math.max(1, Math.min(LIMITS.maxRows, Number(limit) || LIMITS.maxRows));
  return { sheet: sheetIndex, offset: safeOffset, limit: safeLimit, rows: rows.slice(safeOffset, safeOffset + safeLimit) };
}

function imageDimensions(bytes) {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) {
    return { format: "png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let cursor = 2;
    while (cursor + 9 < bytes.length) {
      if (bytes[cursor] !== 0xff) { cursor += 1; continue; }
      const marker = bytes[cursor + 1];
      const length = bytes.readUInt16BE(cursor + 2);
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        return { format: "jpeg", width: bytes.readUInt16BE(cursor + 7), height: bytes.readUInt16BE(cursor + 5) };
      }
      if (length < 2) break;
      cursor += 2 + length;
    }
  }
  fail("image_format_unsupported", "仅支持可验证尺寸的 PNG 或 JPEG 图片");
}

function inspectImage(bytes, { mode = "overview", region = null } = {}) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > LIMITS.maxImageBytes) {
    fail("image_size_rejected", "单张图片必须大于0且不超过8MB");
  }
  const dimensions = imageDimensions(bytes);
  const pixels = dimensions.width * dimensions.height;
  if (!Number.isSafeInteger(pixels) || pixels <= 0 || pixels > LIMITS.maxPixels) {
    fail("image_pixel_budget_exceeded", "图片像素总量超过安全预算");
  }
  if (mode === "overview") return { ...dimensions, pixels, mode, sha256: sha256(bytes) };
  if (mode === "tiles") {
    const midX = Math.floor(dimensions.width / 2), midY = Math.floor(dimensions.height / 2);
    return { ...dimensions, pixels, mode, regions: [
      { x: 0, y: 0, width: midX, height: midY },
      { x: midX, y: 0, width: dimensions.width - midX, height: midY },
      { x: 0, y: midY, width: midX, height: dimensions.height - midY },
      { x: midX, y: midY, width: dimensions.width - midX, height: dimensions.height - midY },
    ] };
  }
  if (mode !== "region" || !region) fail("image_mode_invalid", "图片查看模式无效");
  const normalized = ["x", "y", "width", "height"].every((key) => Number.isFinite(region[key]));
  if (!normalized || region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0
      || region.x + region.width > 1 || region.y + region.height > 1) {
    fail("image_region_invalid", "区域坐标必须位于0到1且完整落在图片内");
  }
  const crop = {
    x: Math.floor(region.x * dimensions.width), y: Math.floor(region.y * dimensions.height),
    width: Math.ceil(region.width * dimensions.width), height: Math.ceil(region.height * dimensions.height),
  };
  if (crop.width < 32 || crop.height < 32) fail("image_region_too_small", "查看区域最小为32×32像素");
  return { ...dimensions, pixels, mode, region: crop, sha256: sha256(bytes) };
}

function excelExtractImages(bytes, { indexes = [] } = {}) {
  const entries = inspectZipDirectory(bytes).filter((entry) => entry.name.startsWith("xl/media/") && !entry.name.endsWith("/"));
  const requested = indexes.length ? indexes : entries.map((_, index) => index).slice(0, LIMITS.maxImages);
  if (requested.length > LIMITS.maxImages || requested.some((index) => !Number.isSafeInteger(index) || index < 0 || index >= entries.length)) {
    fail("xlsx_image_selection_invalid", "单次最多选择4张存在的图片");
  }
  const selected = requested.map((index) => entries[index]);
  if (selected.some((entry) => entry.uncompressedSize > LIMITS.maxImageBytes)) fail("xlsx_image_too_large", "Excel 内单图超过8MB");
  const files = textEntries(bytes, selected.map((entry) => entry.name));
  return selected.map((entry, index) => {
    const data = Buffer.from(files[entry.name]);
    return { index: requested[index], path: entry.name, size: data.length, sha256: sha256(data), ...imageDimensions(data), bytes: data };
  });
}

export { LIMITS, excelExtractImages, excelReadSheet, excelReviewManifest, inspectImage, inspectZipDirectory, validateAssetFile };
