import { readFile } from "node:fs/promises";
import path from "node:path";

import { unzipSync } from "fflate";

import {
  normalizeRequirementParagraphs,
  normalizeRequirementSource,
  planRequirementAnalysisChunks
} from "./public/requirement-state.js";

const DOCX_ENTRY_LIMIT = 2000;
const DOCX_UNCOMPRESSED_LIMIT_BYTES = 64 * 1024 * 1024;
const DOCX_XML_LIMIT_BYTES = 8 * 1024 * 1024;
const DOCX_RELATIONSHIPS_LIMIT_BYTES = 1024 * 1024;
const DOCX_COMPRESSION_RATIO_LIMIT = 120;

async function extractRequirementDocument(filePath, options = {}) {
  const extension = String(options.extension || path.extname(filePath)).toLowerCase();
  const buffer = await readFile(filePath);
  if (extension === ".docx") return extractDocxRequirement(buffer);
  if (extension === ".md" || extension === ".txt") {
    const text = decodeRequirementText(buffer);
    return requirementDocumentResult(text, extension.slice(1));
  }
  throw statusError(415, "只支持 DOCX、MD 或 TXT 需求文档");
}

function extractDocxRequirement(buffer) {
  if (!Buffer.isBuffer(buffer) && !(buffer instanceof Uint8Array)) {
    throw statusError(422, "DOCX 文件内容无效");
  }
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw statusError(422, "文件扩展名为 DOCX，但内容不是有效的 Office 文档");
  }
  let entryCount = 0;
  let totalOriginalSize = 0;
  let archive;
  try {
    archive = unzipSync(new Uint8Array(buffer), {
      filter(file) {
        entryCount += 1;
        if (entryCount > DOCX_ENTRY_LIMIT) throw statusError(422, "DOCX 包含过多文件");
        const name = String(file.name || "").replace(/\\/g, "/");
        if (name.startsWith("/") || name.split("/").includes("..")) {
          throw statusError(422, "DOCX 包含不安全的文件路径");
        }
        totalOriginalSize += Math.max(0, Number(file.originalSize) || 0);
        if (totalOriginalSize > DOCX_UNCOMPRESSED_LIMIT_BYTES) {
          throw statusError(413, "DOCX 解压体积超过 64MB");
        }
        const compressed = Math.max(1, Number(file.size) || 0);
        const ratio = Math.max(0, Number(file.originalSize) || 0) / compressed;
        if (ratio > DOCX_COMPRESSION_RATIO_LIMIT && Number(file.originalSize) > 1024 * 1024) {
          throw statusError(422, "DOCX 压缩比异常，已拒绝解析");
        }
        return name === "word/document.xml" || name === "word/_rels/document.xml.rels";
      }
    });
  } catch (error) {
    if (error?.statusCode) throw error;
    throw statusError(422, `DOCX 无法解析：${error.message}`);
  }
  const xmlBytes = archive["word/document.xml"];
  if (!xmlBytes?.length) throw statusError(422, "DOCX 缺少正文 document.xml");
  if (xmlBytes.length > DOCX_XML_LIMIT_BYTES) throw statusError(413, "DOCX 正文 XML 超过 8MB");
  const relationshipsBytes = archive["word/_rels/document.xml.rels"];
  if (relationshipsBytes?.length > DOCX_RELATIONSHIPS_LIMIT_BYTES) {
    throw statusError(413, "DOCX 外部链接关系文件超过 1MB");
  }
  const relationships = relationshipsBytes?.length
    ? parseDocxRelationships(new TextDecoder("utf-8", { fatal: false }).decode(relationshipsBytes))
    : new Map();
  const xml = injectDocxHyperlinkTargets(
    new TextDecoder("utf-8", { fatal: false }).decode(xmlBytes),
    relationships
  );
  const text = docxXmlToText(xml);
  return requirementDocumentResult(text, "docx");
}

function parseDocxRelationships(xml) {
  const relationships = new Map();
  for (const match of String(xml || "").matchAll(/<Relationship\b([^>]*)\/?>/gi)) {
    const attributes = match[1] || "";
    const id = xmlAttribute(attributes, "Id");
    const target = decodeXmlText(xmlAttribute(attributes, "Target"));
    const mode = xmlAttribute(attributes, "TargetMode");
    if (id && /^https?:\/\//i.test(target) && /^external$/i.test(mode)) {
      relationships.set(id, target.slice(0, 2000));
    }
  }
  return relationships;
}

function injectDocxHyperlinkTargets(xml, relationships) {
  if (!(relationships instanceof Map) || !relationships.size) return String(xml || "");
  return String(xml || "").replace(/<w:hyperlink\b([^>]*)>([\s\S]*?)<\/w:hyperlink>/gi, (full, attributes, body) => {
    const relationshipId = xmlAttribute(attributes, "r:id");
    const target = relationships.get(relationshipId);
    if (!target) return full;
    const visibleText = decodeXmlText(String(body || "").replace(/<[^>]+>/g, ""));
    if (visibleText.includes(target)) return full;
    return `<w:hyperlink${attributes}>${body}<w:r><w:t xml:space="preserve"> ${escapeXmlText(target)}</w:t></w:r></w:hyperlink>`;
  });
}

function xmlAttribute(attributes, name) {
  const escaped = String(name || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(attributes || "").match(new RegExp(`\\b${escaped}\\s*=\\s*["']([^"']*)["']`, "i"));
  return match?.[1] || "";
}

function decodeXmlText(value) {
  return String(value || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)));
}

function escapeXmlText(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function docxXmlToText(xml) {
  const body = String(xml || "")
    .replace(/<w:tab\b[^>]*\/>/gi, "\t")
    .replace(/<w:br\b[^>]*\/>/gi, "\n")
    .replace(/<\/w:p>/gi, "\n")
    .replace(/<\/w:tr>/gi, "\n")
    .replace(/<\/w:tc>/gi, "\t");
  const text = decodeXmlText(body
    .replace(/<[^>]+>/g, "")
  )
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  if (!text) throw statusError(422, "DOCX 正文为空");
  return text;
}

function decodeRequirementText(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
    } catch {
      throw statusError(422, "文本文件编码无法识别，请保存为 UTF-8 或 GB18030");
    }
  }
}

function requirementDocumentResult(text, format) {
  const normalizedText = normalizeRequirementSource(text);
  const paragraphs = normalizeRequirementParagraphs(normalizedText);
  if (!paragraphs.length) throw statusError(422, "需求文档没有可读取的正文");
  return {
    format,
    text: normalizedText,
    paragraphs,
    analysisPlan: planRequirementAnalysisChunks(paragraphs)
  };
}

function statusError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export {
  DOCX_COMPRESSION_RATIO_LIMIT,
  DOCX_ENTRY_LIMIT,
  DOCX_RELATIONSHIPS_LIMIT_BYTES,
  DOCX_UNCOMPRESSED_LIMIT_BYTES,
  decodeRequirementText,
  docxXmlToText,
  extractDocxRequirement,
  extractRequirementDocument,
  injectDocxHyperlinkTargets,
  parseDocxRelationships
};
