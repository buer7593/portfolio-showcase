import http from "node:http";
import { chmodSync, existsSync, mkdirSync, unlinkSync, readFileSync } from "node:fs";
import path from "node:path";

import { createCacheWorkerStore } from "./cache-worker-store.js";
import { createQdrantCacheClient } from "./qdrant-cache-client.js";
import { drainQdrantWrites, dispatchQdrantWindowAction } from "./qdrant-write-window.js";
import { createQdrantLegacyDrainClient, drainQdrantLegacyWrites } from "./qdrant-legacy-drain.js";

loadDotEnv();

const socketPath = path.resolve(process.env.CACHE_SOCKET_PATH || "/run/grsai-cache/cache.sock");
const loopbackPort = Number(process.env.CACHE_PORT || 3015);
const dbPath = path.resolve(process.env.CACHE_DB_PATH || "data/cache/cache.db");
const internalToken = String(process.env.CACHE_INTERNAL_TOKEN || "");
const isProduction = process.env.NODE_ENV === "production";
if (isProduction && internalToken.length < 32) {
  throw new Error("CACHE_INTERNAL_TOKEN must contain at least 32 bytes");
}
if (loopbackPort !== 3015) throw new Error("CACHE_PORT must be 3015");

const store = createCacheWorkerStore({
  dbPath,
  maxBytes: Number(process.env.CACHE_L1_MAX_BYTES || 1024 * 1024 * 1024)
});
const qdrantEnabled = process.env.CACHE_QDRANT_ENABLED === "1";
const embeddingModel = String(process.env.CACHE_EMBEDDING_MODEL || "");
const embeddingDimension = Number(process.env.CACHE_EMBEDDING_DIMENSION || 0);
if (
  qdrantEnabled
  && (embeddingModel !== "huimaomao-hash-ngrams-v1" || embeddingDimension !== 384)
) {
  throw new Error("Qdrant requires huimaomao-hash-ngrams-v1 with 384 dimensions");
}
const qdrant = qdrantEnabled
  ? createQdrantCacheClient({
      baseUrl: process.env.QDRANT_URL,
      readApiKey: process.env.QDRANT_READ_ONLY_API_KEY,
      writeApiKey: process.env.QDRANT_API_KEY,
      budgetMs: Number(process.env.CACHE_NAS_QUERY_BUDGET_MS || 350)
    })
  : null;

let breakerUntil = 0;
let lastQdrantError = "";
let lastQdrantSuccessAt = "";
let draining = false;
const coordinator = store.createWriteCoordinator({ loadReadiness: () => {
  if (process.env.CACHE_QDRANT_WRITE_WINDOWS_ENABLED !== "1") return null;
  return JSON.parse(readFileSync("/etc/huimaomao-backup/qdrant-write-window-readiness.json", "utf8"));
} });
coordinator.start();

const server = http.createServer(async (req, res) => {
  try {
    if (!authorized(req)) return sendJson(res, 401, { error: "Unauthorized" });
    if (req.method === "GET" && req.url === "/health") {
      return sendJson(res, 200, cacheHealthPayload());
    }
    const body = await readJson(req);
    if (req.method === "POST" && req.url === "/v1/qdrant/window") {
      if (!qdrantEnabled) return sendJson(res, 409, { error: "QDRANT_DISABLED" });
      try {
        if (body.action === "qualify-legacy" && !/^[a-f0-9-]{36}$/.test(body.attemptId ?? "")) throw new Error("QDRANT_ATTEMPT_INVALID");
        const result = body.action === "qualify-legacy"
          ? await drainQdrantLegacyWrites({ coordinator, attemptId: body.attemptId, client: createQdrantLegacyDrainClient({
              baseUrl: process.env.QDRANT_URL, apiKey: process.env.QDRANT_API_KEY }) })
          : dispatchQdrantWindowAction(coordinator, body);
        return sendJson(res, 200, { result: result ?? null });
      } catch { return sendJson(res, 409, { error: "QDRANT_WINDOW_REFUSED" }); }
    }
    if (req.method === "POST" && req.url === "/v1/cache/get") {
      const entry = store.get(body);
      return sendJson(res, 200, { hit: Boolean(entry), entry });
    }
    if (req.method === "POST" && req.url === "/v1/cache/put") {
      return sendJson(res, 200, store.put(body));
    }
    if (req.method === "POST" && req.url === "/v1/cache/invalidate") {
      return sendJson(res, 200, store.invalidate(body));
    }
    if (req.method === "POST" && req.url === "/v1/idempotency/begin") {
      return sendJson(res, 200, store.beginIdempotency(body));
    }
    if (req.method === "POST" && req.url === "/v1/idempotency/complete") {
      return sendJson(res, 200, store.completeIdempotency(body));
    }
    if (req.method === "POST" && req.url === "/v1/qdrant/enqueue") {
      if (!qdrantEnabled) return sendJson(res, 200, { queued: false, disabled: true });
      const queued = store.enqueue(normalizeQdrantQueueBody(body));
      scheduleDrain();
      return sendJson(res, 202, queued);
    }
    if (req.method === "POST" && req.url === "/v1/qdrant/query") {
      if (!qdrantEnabled) return sendJson(res, 200, { points: [], disabled: true });
      if (breakerUntil > Date.now()) return sendJson(res, 200, { points: [], bypassed: true, breakerOpen: true });
      const query = normalizeQdrantQuery(body);
      try {
        const result = await qdrant.query(query.collection, {
          query: query.vector,
          filter: {
            must: [
              { key: "ownerKey", match: { value: query.ownerKey } },
              ...query.must
            ]
          },
          limit: query.limit,
          with_payload: true,
          with_vector: false
        });
        lastQdrantSuccessAt = new Date().toISOString();
        lastQdrantError = "";
        const points = Array.isArray(result?.result?.points)
          ? result.result.points
          : Array.isArray(result?.result) ? result.result : [];
        return sendJson(res, 200, { points: points.slice(0, query.limit).map(safeQdrantPoint) });
      } catch (error) {
        lastQdrantError = String(error.message || error).slice(0, 300);
        breakerUntil = Date.now() + 30_000;
        return sendJson(res, 200, { points: [], bypassed: true });
      }
    }
    sendJson(res, 404, { error: "Not found" });
  } catch (error) {
    if (error?.message === "QDRANT_QUEUE_CAPACITY_EXCEEDED") return sendJson(res, 503, { error: "QDRANT_QUEUE_FULL", retryable: true });
    console.warn(JSON.stringify({ event: "cache_worker_request_failed", reason: String(error.message || error).slice(0, 300) }));
    sendJson(res, 400, { error: "Cache request rejected" });
  }
});
const healthServer = http.createServer((req, res) => {
  if (!authorized(req)) return sendJson(res, 401, { error: "Unauthorized" });
  if (req.method !== "GET" || req.url !== "/health") {
    return sendJson(res, 404, { error: "Not found" });
  }
  return sendJson(res, 200, cacheHealthPayload());
});

start();

function start() {
  mkdirSync(path.dirname(socketPath), { recursive: true });
  if (existsSync(socketPath)) unlinkSync(socketPath);
  server.listen(socketPath, () => {
    chmodSync(socketPath, 0o660);
    console.log(JSON.stringify({ event: "cache_worker_ready", socketPath, dbPath, qdrantEnabled }));
  });
  healthServer.listen(loopbackPort, "127.0.0.1", () => {
    console.log(JSON.stringify({ event: "cache_worker_health_ready", host: "127.0.0.1", port: loopbackPort }));
  });
  setInterval(() => store.cleanup(), 10 * 60 * 1000).unref();
  setInterval(scheduleDrain, 5000).unref();
  setInterval(() => {
    try { coordinator.status(); } catch { lastQdrantError = "QDRANT_COORDINATOR_UNAVAILABLE"; }
  }, 1000).unref();
}

function cacheHealthPayload() {
  return {
    ok: true,
    mode: process.env.CACHE_SHADOW_MODE === "1" ? "shadow" : "active",
    store: store.stats(),
    qdrant: {
      enabled: qdrantEnabled,
      embeddingModel: qdrantEnabled ? embeddingModel : null,
      embeddingDimension: qdrantEnabled ? embeddingDimension : null,
      breakerOpen: breakerUntil > Date.now(),
      lastSuccessAt: lastQdrantSuccessAt || null,
      lastError: lastQdrantError || null,
      writeControl: writeControlHealth()
    }
  };
}

function writeControlHealth() {
  try {
    const state = coordinator.status();
    return { mode: state.mode, epoch: state.epoch, activeWrites: state.activeWrites,
      unknownWrites: state.unknownWrites, maintenance: state.maintenance?.status || null,
      lastWindowOutcome: state.window?.outcome || null };
  } catch { return { mode: "unavailable" }; }
}

function authorized(req) {
  if (!internalToken) return !isProduction;
  return String(req.headers["x-cache-token"] || "") === internalToken;
}

function scheduleDrain() {
  if (!qdrant || draining || breakerUntil > Date.now()) return;
  draining = true;
  setImmediate(async () => {
    try {
      const result = await drainQdrantWrites(coordinator, qdrant);
      if (result.completed) lastQdrantSuccessAt = new Date().toISOString();
      lastQdrantError = result.unknown ? "QDRANT_WRITE_OUTCOME_UNKNOWN" : "";
    } catch {
      lastQdrantError = "QDRANT_COORDINATOR_UNAVAILABLE";
    } finally {
      draining = false;
    }
  });
}

async function readJson(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 3 * 1024 * 1024) throw new Error("Cache request too large");
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

function sendJson(res, status, body) {
  const buffer = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": buffer.length,
    "Cache-Control": "no-store"
  });
  res.end(buffer);
}

function loadDotEnv() {
  const file = path.resolve(process.cwd(), ".env");
  if (!existsSync(file)) return;
  const content = requireRead(file);
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    process.env[match[1]] = match[2].trim().replace(/^(['"])(.*)\1$/, "$2");
  }
}

function requireRead(file) {
  return process.getBuiltinModule("node:fs").readFileSync(file, "utf8");
}

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  let pending = 2;
  const finish = () => {
    pending -= 1;
    if (pending > 0) return;
    store.close();
    if (existsSync(socketPath)) unlinkSync(socketPath);
    process.exit(0);
  };
  server.close(finish);
  healthServer.close(finish);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

const ALLOWED_QDRANT_COLLECTIONS = new Set([
  "huimaomao_knowledge_v1",
  "huimaomao_semantic_cache_v1",
  "huimaomao_prompt_cases_v1"
]);
const ALLOWED_QDRANT_PAYLOAD_KEYS = new Set([
  "ownerKey",
  "sourceType",
  "sourceId",
  "sourceVersion",
  "chunkNumber",
  "contentHash",
  "projectId",
  "episodeId",
  "shotId",
  "assetId",
  "summary",
  "uri",
  "model",
  "createdAt"
]);

function normalizeQdrantQueueBody(body = {}) {
  const collection = safeQdrantCollection(body.collection);
  const ownerKey = String(body.ownerKey || "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(ownerKey)) throw new Error("Invalid Qdrant owner");
  const points = Array.isArray(body.payload?.points) ? body.payload.points : [];
  if (!points.length || points.length > 64) throw new Error("Qdrant writes require 1-64 points");
  return {
    ownerKey,
    collection,
    operation: "upsert",
    payload: {
      points: points.map((point) => ({
        id: String(point.id || "").slice(0, 128),
        vector: normalizeVector(point.vector),
        payload: normalizeQdrantPayload(point.payload, ownerKey)
      }))
    }
  };
}

function normalizeQdrantQuery(body = {}) {
  const ownerKey = String(body.ownerKey || "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(ownerKey)) throw new Error("Invalid Qdrant owner");
  const must = (Array.isArray(body.must) ? body.must : [])
    .filter((item) => item && typeof item === "object")
    .slice(0, 8)
    .map((item) => {
      const key = String(item.key || "");
      if (!ALLOWED_QDRANT_PAYLOAD_KEYS.has(key) || key === "ownerKey") throw new Error("Invalid Qdrant filter");
      const value = String(item.match?.value || "").slice(0, 256);
      return { key, match: { value } };
    });
  return {
    ownerKey,
    collection: safeQdrantCollection(body.collection),
    vector: normalizeVector(body.vector),
    limit: Math.max(1, Math.min(20, Number(body.limit) || 10)),
    must
  };
}

function normalizeQdrantPayload(value, ownerKey) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const payload = { ownerKey };
  for (const [key, rawValue] of Object.entries(source)) {
    if (!ALLOWED_QDRANT_PAYLOAD_KEYS.has(key) || key === "ownerKey") continue;
    if (["content", "text", "raw", "body", "base64"].includes(key.toLowerCase())) continue;
    payload[key] = typeof rawValue === "number"
      ? rawValue
      : String(rawValue ?? "").slice(0, key === "summary" ? 2000 : 512);
  }
  return payload;
}

function normalizeVector(value) {
  if (!Array.isArray(value) || !value.length || value.length > 4096) throw new Error("Invalid Qdrant vector");
  return value.map((item) => {
    const number = Number(item);
    if (!Number.isFinite(number)) throw new Error("Invalid Qdrant vector");
    return number;
  });
}

function safeQdrantCollection(value) {
  const collection = String(value || "");
  if (!ALLOWED_QDRANT_COLLECTIONS.has(collection)) throw new Error("Qdrant collection is not allowed");
  return collection;
}

function safeQdrantPoint(point = {}) {
  const payload = {};
  for (const [key, value] of Object.entries(point.payload || {})) {
    if (key === "ownerKey" || !ALLOWED_QDRANT_PAYLOAD_KEYS.has(key)) continue;
    payload[key] = value;
  }
  return {
    id: String(point.id || ""),
    score: Number.isFinite(Number(point.score)) ? Number(point.score) : 0,
    payload
  };
}
