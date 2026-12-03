import http from "node:http";

import {
  BoundedLruCache,
  CACHE_TTLS,
  cacheKey,
  ownerKey
} from "./cache-core.js";

function createCacheClient({ env = process.env, logger = console } = {}) {
  const requested = env.CACHE_ENABLED === "1";
  const token = String(env.CACHE_INTERNAL_TOKEN || "");
  const ownerSecret = String(env.CACHE_OWNER_HMAC_SECRET || "");
  const config = {
    requested,
    enabled: requested && token.length >= 32 && ownerSecret.length >= 32,
    shadow: env.CACHE_SHADOW_MODE !== "0",
    readEnabled: env.CACHE_READ_ENABLED === "1",
    writeEnabled: env.CACHE_WRITE_ENABLED !== "0",
    socketPath: String(env.CACHE_SOCKET_PATH || "/run/grsai-cache/cache.sock"),
    token,
    ownerSecret,
    timeoutMs: Math.max(20, Math.min(500, Number(env.CACHE_LOCAL_TIMEOUT_MS || 100))),
    nasQueryBudgetMs: Math.max(
      100,
      Math.min(1000, Number(env.CACHE_NAS_QUERY_BUDGET_MS || 350))
    )
  };
  const l0 = new BoundedLruCache({
    maxBytes: Math.min(32 * 1024 * 1024, Number(env.CACHE_L0_MAX_BYTES || 32 * 1024 * 1024))
  });
  const metrics = {
    requests: 0,
    l0Hits: 0,
    l1Hits: 0,
    wouldHits: 0,
    misses: 0,
    writes: 0,
    bypasses: 0,
    errors: 0
  };

  function ownerKeyFor(owner) {
    return ownerKey(config.ownerSecret, owner);
  }

  async function get({ owner, namespace, parts, sourceVersion = "" }) {
    metrics.requests += 1;
    if (!config.enabled) {
      metrics.bypasses += 1;
      return { hit: false, bypassed: true };
    }
    const key = cacheKey(namespace, parts);
    const ownerKeyValue = ownerKeyFor(owner);
    const l0Key = `${ownerKeyValue}:${key}:${sourceVersion}`;
    const local = l0.get(l0Key);
    if (local !== null) {
      metrics.l0Hits += 1;
      if (config.shadow || !config.readEnabled) {
        metrics.wouldHits += 1;
        return { hit: false, wouldHit: true, tier: "l0" };
      }
      return { hit: true, value: local, tier: "l0" };
    }
    try {
      const response = await request("/v1/cache/get", {
        ownerKey: ownerKeyValue,
        namespace,
        key,
        sourceVersion
      });
      if (!response.entry) {
        metrics.misses += 1;
        return { hit: false };
      }
      l0.set(l0Key, response.entry.value, CACHE_TTLS[namespace]);
      metrics.l1Hits += 1;
      if (config.shadow || !config.readEnabled) {
        metrics.wouldHits += 1;
        return { hit: false, wouldHit: true, tier: "l1" };
      }
      return { hit: true, value: response.entry.value, tier: "l1" };
    } catch (error) {
      failOpen(error);
      return { hit: false, bypassed: true };
    }
  }

  async function put({ owner, namespace, parts, sourceVersion = "", value, ttlMs }) {
    if (!config.enabled || !config.writeEnabled) return { stored: false, bypassed: true };
    const key = cacheKey(namespace, parts);
    const ownerKeyValue = ownerKeyFor(owner);
    try {
      const result = await request("/v1/cache/put", {
        ownerKey: ownerKeyValue,
        namespace,
        key,
        sourceVersion,
        value,
        ttlMs: ttlMs || CACHE_TTLS[namespace]
      });
      l0.set(`${ownerKeyValue}:${key}:${sourceVersion}`, value, ttlMs || CACHE_TTLS[namespace]);
      metrics.writes += 1;
      return result;
    } catch (error) {
      failOpen(error);
      return { stored: false, bypassed: true };
    }
  }

  async function invalidate({ owner, namespace, keyPrefix = "" }) {
    if (!config.enabled) return { deleted: 0, bypassed: true };
    l0.clear();
    try {
      return await request("/v1/cache/invalidate", {
        ownerKey: ownerKeyFor(owner),
        namespace,
        keyPrefix
      });
    } catch (error) {
      failOpen(error);
      return { deleted: 0, bypassed: true };
    }
  }

  async function beginIdempotency({ owner, operation, idempotencyKey, requestHash, ttlMs }) {
    if (!config.enabled) return { state: "bypassed" };
    try {
      return await request("/v1/idempotency/begin", {
        ownerKey: ownerKeyFor(owner),
        operation,
        idempotencyKey,
        requestHash,
        ttlMs
      });
    } catch (error) {
      failOpen(error);
      return { state: "bypassed" };
    }
  }

  async function completeIdempotency({ owner, operation, idempotencyKey, requestHash, response }) {
    if (!config.enabled) return { completed: false, bypassed: true };
    try {
      return await request("/v1/idempotency/complete", {
        ownerKey: ownerKeyFor(owner),
        operation,
        idempotencyKey,
        requestHash,
        response
      });
    } catch (error) {
      failOpen(error);
      return { completed: false, bypassed: true };
    }
  }

  async function enqueueQdrant({ owner, collection, operation, payload }) {
    if (!config.enabled) return { queued: false, bypassed: true };
    try {
      return await request("/v1/qdrant/enqueue", {
        ownerKey: ownerKeyFor(owner),
        collection,
        operation,
        payload
      });
    } catch (error) {
      failOpen(error);
      return { queued: false, bypassed: true };
    }
  }

  async function queryNas({ owner, collection, vector, must = [], limit = 10 }) {
    if (!config.enabled) return { points: [], bypassed: true };
    try {
      return await request("/v1/qdrant/query", {
        ownerKey: ownerKeyFor(owner),
        collection,
        vector,
        must,
        limit
      }, config.nasQueryBudgetMs);
    } catch (error) {
      failOpen(error);
      return { points: [], bypassed: true };
    }
  }

  function request(pathname, body, timeoutMs = config.timeoutMs) {
    return new Promise((resolve, reject) => {
      const payload = Buffer.from(JSON.stringify(body));
      const req = http.request({
        socketPath: config.socketPath,
        path: pathname,
        method: "POST",
        timeout: timeoutMs,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": payload.length,
          "X-Cache-Token": config.token
        }
      }, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`Cache worker returned ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch (error) {
            reject(error);
          }
        });
      });
      req.on("timeout", () => req.destroy(new Error("Cache worker timeout")));
      req.on("error", reject);
      req.end(payload);
    });
  }

  function failOpen(error) {
    metrics.errors += 1;
    logger.warn?.(JSON.stringify({
      event: "cache_fail_open",
      reason: String(error?.message || error).slice(0, 200)
    }));
  }

  async function health() {
    if (!config.enabled) {
      return {
        enabled: false,
        requested: config.requested,
        configured: !config.requested || (config.token.length >= 32 && config.ownerSecret.length >= 32),
        mode: "disabled",
        metrics: { ...metrics },
        l0: l0.stats()
      };
    }
    try {
      const worker = await new Promise((resolve, reject) => {
        const req = http.request({
          socketPath: config.socketPath,
          path: "/health",
          method: "GET",
          timeout: config.timeoutMs,
          headers: { "X-Cache-Token": config.token }
        }, (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            } catch (error) {
              reject(error);
            }
          });
        });
        req.on("timeout", () => req.destroy(new Error("Cache worker timeout")));
        req.on("error", reject);
        req.end();
      });
      return { enabled: true, mode: config.shadow ? "shadow" : "active", metrics: { ...metrics }, l0: l0.stats(), worker };
    } catch (error) {
      return { enabled: true, mode: config.shadow ? "shadow" : "active", available: false, metrics: { ...metrics }, l0: l0.stats() };
    }
  }

  return {
    config: Object.freeze({ ...config, token: config.token ? "[configured]" : "", ownerSecret: config.ownerSecret ? "[configured]" : "" }),
    beginIdempotency,
    completeIdempotency,
    enqueueQdrant,
    get,
    health,
    invalidate,
    ownerKeyFor,
    put,
    queryNas,
    stats: () => ({ ...metrics, l0: l0.stats() })
  };
}

export { createCacheClient };
