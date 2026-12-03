import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { boundedNumber } from "../server.js";

const projectRoot = path.resolve(import.meta.dirname, "..");

test("browser references use direct COS upload while the legacy streaming route remains as fallback", () => {
  const server = readFileSync(path.join(projectRoot, "server.js"), "utf8");
  const upload = server.slice(
    server.indexOf("async function storeReferenceUpload"),
    server.indexOf("async function selectStoredGeneratedReference")
  );
  const handler = server.slice(
    server.indexOf("async function handleReferenceUpload"),
    server.indexOf("async function handleReferenceSelect")
  );

  const multipart = readFileSync(path.join(projectRoot, "multipart-reference-upload.js"), "utf8");
  const browser = readFileSync(path.join(projectRoot, "public", "app.js"), "utf8");

  assert.match(handler, /receiveReferenceMultipart/);
  assert.match(upload, /registerLocalReferenceAsset/);
  assert.match(upload, /scheduleReferenceArchive/);
  assert.match(upload, /localDeleteAt/);
  assert.match(upload, /Reference COS byte verification did not pass before local cleanup/);
  assert.match(server, /const cdnUrl = await storedFileCdnUrl\(cosCategory, file\)/);
  assert.match(server, /baseUrl: cdnPublicBaseUrl/);
  assert.match(multipart, /createWriteStream/);
  assert.match(multipart, /stream\.pipe\(output\)/);
  const directUpload = browser.slice(
    browser.indexOf("async function prepareGenerationReferenceFile"),
    browser.indexOf("function normalizeReferenceSize")
  );
  assert.match(directUpload, /purpose: "reference"/);
  assert.match(directUpload, /uploadReferenceDirect/);
  assert.match(directUpload, /uploadReferenceMultipart/);
  assert.doesNotMatch(directUpload, /new FormData\(\)/);
  assert.doesNotMatch(directUpload, /\/api\/reference-upload/);
});

test("browser caps simultaneous original reference uploads at three", () => {
  const app = readFileSync(path.join(projectRoot, "public", "app.js"), "utf8");
  assert.match(app, /settleWithConcurrency\(acceptedFiles, prepareGenerationReferenceFile, 3\)/);
  assert.match(app, /async function settleWithConcurrency/);
  assert.doesNotMatch(app, /Promise\.allSettled\(acceptedFiles\.map\(prepareGenerationReferenceFile\)\)/);
});

test("malformed reference retention settings fall back to a safe finite duration", () => {
  assert.equal(boundedNumber("24n", 24, 0, 24 * 365), 24);
  assert.equal(boundedNumber("-1", 24, 0, 24 * 365), 0);
  assert.equal(boundedNumber("99999", 24, 0, 24 * 365), 24 * 365);
});
