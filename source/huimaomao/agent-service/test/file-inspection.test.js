import assert from "node:assert/strict";
import test from "node:test";
import { zipSync, strToU8 } from "fflate";
import { excelExtractImages, excelReadSheet, excelReviewManifest, inspectImage, validateAssetFile } from "../src/file-inspection.js";
import { createHash } from "node:crypto";

function png(width = 64, height = 48) {
  const bytes = Buffer.alloc(24);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);
  bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20);
  return bytes;
}

function workbook() {
  return Buffer.from(zipSync({
    "[Content_Types].xml": strToU8("<Types />"),
    "xl/workbook.xml": strToU8("<workbook />"),
    "xl/sharedStrings.xml": strToU8("<sst><si><t>绘猫猫</t></si></sst>"),
    "xl/worksheets/sheet1.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>42</v></c></row></sheetData></worksheet>'),
    "xl/media/image1.png": png(),
  }));
}

test("xlsx manifest, bounded sheet reader and image extraction stay deterministic", () => {
  const bytes = workbook();
  assert.deepEqual(excelReviewManifest(bytes), {
    format: "xlsx", entryCount: 5, declaredUncompressedBytes: 195,
    sheetCount: 1, imageCount: 1, hasMacros: false, hasExternalLinks: false,
    sheets: ["xl/worksheets/sheet1.xml"],
  });
  assert.deepEqual(excelReadSheet(bytes, { sheet: 1 }).rows[0].cells, [
    { ref: "A1", value: "绘猫猫" }, { ref: "B1", value: "42" },
  ]);
  const images = excelExtractImages(bytes);
  assert.equal(images.length, 1);
  assert.deepEqual({ width: images[0].width, height: images[0].height, format: images[0].format }, { width: 64, height: 48, format: "png" });
});

test("asset binding and image regions fail closed", () => {
  const bytes = png(100, 80), digest = createHash("sha256").update(bytes).digest("hex");
  assert.equal(validateAssetFile({ asset: { id: "a", owner: "alice", size: bytes.length, sha256: digest, mimeType: "image/png" }, owner: "alice", bytes, expectedSha256: digest, allowedMimeTypes: ["image/png"] }).sha256, digest);
  assert.equal(inspectImage(bytes, { mode: "tiles" }).regions.length, 4);
  assert.throws(() => inspectImage(bytes, { mode: "region", region: { x: .9, y: 0, width: .2, height: 1 } }), /区域坐标/);
  assert.throws(() => validateAssetFile({ asset: { owner: "bob", size: bytes.length, sha256: digest }, owner: "alice", bytes, expectedSha256: digest }), /不属于当前用户/);
});

test("xlsx rejects traversal and external-link content", () => {
  assert.throws(() => excelReviewManifest(Buffer.from(zipSync({ "../escape": strToU8("x") }))), /不安全路径/);
  const bytes = Buffer.from(zipSync({
    "[Content_Types].xml": strToU8("<Types />"), "xl/workbook.xml": strToU8("<workbook />"),
    "xl/worksheets/sheet1.xml": strToU8("<worksheet />"), "xl/externalLinks/externalLink1.xml": strToU8("<x />"),
  }));
  assert.throws(() => excelReadSheet(bytes, { sheet: 1 }), /外部链接/);
});
