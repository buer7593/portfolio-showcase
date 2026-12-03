import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");

test("reference originals and thumbnails enforce owner access before delivery and generation", () => {
  assert.match(server, /handleStoredReference\(url, res, req\.method, auth\.user\)/);
  assert.match(server, /handleStoredReferencePreview\(url, res, req\.method, auth\.user\)/);
  assert.match(server, /handleStoredThumbnail\(url, res, req\.method, auth\.user\)/);
  assert.match(server, /await assertReferenceAssetAccess\(cosCategory, file, user\)/);
  assert.match(server, /async function handleStoredReferencePreview[\s\S]*?await assertReferenceAssetAccess\("references", file, user\)/);
  assert.match(server, /await assertReferenceAssetAccess\(cosCategory, file, user\);\s*const bypassCdn/);
  assert.doesNotMatch(server, /async function persistStoredBuffer[\s\S]*?await assertReferenceAssetAccess\(cosCategory, file, user\)/);
  assert.match(server, /ownerCanAccess\(file, owner/);
  assert.match(server, /expandRequestImages\(requestImages, owner\)/);
});

test("reference lifecycle tracks durable usages and retries delayed COS deletion", () => {
  assert.match(
    server,
    /replaceReferenceUsage\(owner, usageId, \[\s*\.\.\.requestImages,\s*\.\.\.\(storedMaskImage \? \[storedMaskImage\] : \[\]\)\s*\]\)/
  );
  assert.match(server, /scheduleReferenceRecycle\(asset\)/);
  assert.match(server, /await store\.markDeleting\(file\)/);
  assert.match(server, /await cosStorage\.deleteObject\("references", asset\.file\)/);
  assert.match(server, /await store\.markDeleteFailed/);
  assert.match(server, /for \(const asset of await store\.recyclable\(\)\) scheduleReferenceRecycle\(asset\)/);
  assert.match(server, /function scheduleReferenceRecycle[\s\S]*?timer\.unref\?\.\(\)/);
  assert.match(app, /\/api\/reference-asset\?file=/);
});

test("non-admin history reads are scoped to the authenticated owner", () => {
  assert.match(server, /handleSqliteHistoryGet\(res, url, user\)/);
  assert.match(server, /historyRecordOwner\(record\) === owner/);
  assert.match(server, /Only administrators can clear all history/);
});
