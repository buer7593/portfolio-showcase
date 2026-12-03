import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createAssetUploadError } from "../public/asset-library-view.js";
import {
  PRODUCTION_ORIGINS,
  buildDesiredCorsRules,
  normalizeCorsRules,
  parseArgs,
  runCorsCommand,
  validateDesiredCorsRules
} from "../scripts/manage-asset-upload-cors.js";

const PROJECT_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PRODUCTION_COS_ORIGIN = "https://huimaomao-backup-shanghai-1435455143.cos.ap-shanghai.myqcloud.com";
const TEST_ENV = Object.freeze({
  COS_BUCKET: "bucket-123456",
  COS_REGION: "ap-shanghai",
  COS_SECRET_ID: "test-id",
  COS_SECRET_KEY: "test-key"
});

test("production CSP permits only the exact COS upload origin", async () => {
  const nginx = await readFile(path.join(PROJECT_ROOT, "ops", "nginx-xiaoyue-security.conf"), "utf8");
  const csp = nginx.split(/\r?\n/).find((line) => line.includes("Content-Security-Policy")) || "";

  assert.match(csp, new RegExp(`connect-src 'self' ${escapeRegExp(PRODUCTION_COS_ORIGIN)};`));
  assert.doesNotMatch(csp, /connect-src[^;]*\shttps:\s*;/);
  assert.doesNotMatch(csp, /connect-src[^;]*\*/);
  assert.doesNotMatch(csp, /\*\.myqcloud\.com/);
});

test("asset upload CORS contract is minimal and exposes multipart ETag", () => {
  assert.deepEqual(PRODUCTION_ORIGINS, [
    "https://example.invalid",
    "https://example.invalid"
  ]);
  assert.deepEqual(buildDesiredCorsRules(), [{
    ID: "xiaoyue-asset-upload-v1",
    AllowedOrigins: [...PRODUCTION_ORIGINS],
    AllowedMethods: ["PUT"],
    AllowedHeaders: ["content-type"],
    ExposeHeaders: ["ETag"],
    MaxAgeSeconds: 600
  }]);
  assert.equal(validateDesiredCorsRules(buildDesiredCorsRules()).valid, true);
  assert.equal(validateDesiredCorsRules([{
    AllowedOrigins: ["*"],
    AllowedMethods: ["PUT", "DELETE"],
    AllowedHeaders: ["*"],
    ExposeHeaders: ["ETag"]
  }]).valid, false);
});

test("CORS manager defaults to read-only and requires explicit write confirmation", async () => {
  assert.deepEqual(parseArgs([]), { mode: "check" });
  const client = createMockCorsClient([]);
  const checked = await runCorsCommand({ mode: "check" }, { env: TEST_ENV, client });
  assert.equal(checked.mode, "check");
  assert.equal(checked.valid, false);
  assert.equal(client.calls.some(([method]) => method === "putBucketCors"), false);
  await assert.rejects(
    runCorsCommand({ mode: "apply", backupPath: "missing.json" }, { env: TEST_ENV, client }),
    /--confirm-origin is required/
  );
});

test("CORS export, apply and restore preserve a verified rollback path", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "asset-upload-cors-"));
  const backupPath = path.join(tempDir, "cors-before.json");
  const client = createMockCorsClient([]);
  const targetOrigin = "https://bucket-123456.cos.ap-shanghai.myqcloud.com";

  const exported = await runCorsCommand(
    { mode: "export", outputPath: backupPath },
    { env: TEST_ENV, client, now: () => new Date("2026-07-28T00:00:00.000Z") }
  );
  assert.equal(exported.backupPath, backupPath);
  assert.match(exported.backupSha256, /^[a-f0-9]{64}$/);

  const applied = await runCorsCommand({
    mode: "apply",
    backupPath,
    confirmOrigin: targetOrigin
  }, { env: TEST_ENV, client });
  assert.equal(applied.valid, true);
  assert.deepEqual(client.rules, normalizeCorsRules(buildDesiredCorsRules()));

  const restored = await runCorsCommand({
    mode: "restore",
    backupPath,
    confirmOrigin: targetOrigin
  }, { env: TEST_ENV, client });
  assert.equal(restored.restored, true);
  assert.deepEqual(client.rules, []);
  assert.equal(client.calls.some(([method]) => method === "deleteBucketCors"), true);
});

test("asset upload errors identify the failed stage without leaking signed URLs", () => {
  const networkError = new TypeError(
    "Failed to fetch https://bucket.cos.ap-test.myqcloud.com/object?q-signature=secret"
  );
  const direct = createAssetUploadError(networkError, "direct");
  assert.equal(
    direct.message,
    "素材未能连接对象存储，请检查站点上传策略或网络后重试。"
  );
  assert.doesNotMatch(direct.message, /myqcloud|q-signature|https?:\/\//i);

  const statusError = new Error("provider body");
  statusError.status = 403;
  const multipart = createAssetUploadError(statusError, "multipart");
  assert.equal(multipart.message, "上传对象存储分片失败（403）");
  assert.equal(multipart.status, 403);
});

test("asset upload source aborts failed sessions and requires multipart ETag", async () => {
  const source = await readFile(path.join(PROJECT_ROOT, "public", "asset-library-view.js"), "utf8");
  assert.match(source, /method:\s*"DELETE"/);
  assert.match(source, /response\.headers\.get\("etag"\)/);
  assert.match(source, /分片没有返回ETag/);
  assert.match(source, /runAssetUploadStage\("direct"/);
  assert.match(source, /runAssetUploadStage\("multipart"/);
  assert.doesNotMatch(source, /new Error\(\s*error\.message\s*\)/);
});

function createMockCorsClient(initialRules) {
  const client = {
    rules: structuredClone(initialRules),
    calls: [],
    getBucketCors(params, callback) {
      client.calls.push(["getBucketCors", params]);
      callback(null, { CORSRules: structuredClone(client.rules), statusCode: 200 });
    },
    putBucketCors(params, callback) {
      client.calls.push(["putBucketCors", params]);
      client.rules = structuredClone(params.CORSConfiguration.CORSRules);
      callback(null, { statusCode: 200 });
    },
    deleteBucketCors(params, callback) {
      client.calls.push(["deleteBucketCors", params]);
      client.rules = [];
      callback(null, { statusCode: 204 });
    }
  };
  return client;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
