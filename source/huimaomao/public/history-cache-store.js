import { storedImageFallbackUrl } from "./result-delivery-state.js?v=20261113-history-display-v1";

export const HISTORY_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const HISTORY_CACHE_MAX_BYTES = 300 * 1024 * 1024;
export const HISTORY_CACHE_CONTENT_VERSION = 3;

const SAFE_PAYLOAD_FIELDS = new Set([
  "prompt", "originalPrompt", "model", "replyType", "resolution", "ratio", "aspectRatio",
  "batchGroupId", "batchIndex", "batchTotal", "optimizePrompt", "createdAt",
  "imageSize", "editMode", "optimizationStatus"
]);

export function cacheScopeKey({ accountId, schemaVersion, permissionVersion }) {
  return `history:${encodePart(schemaVersion)}:${encodePart(permissionVersion)}:${encodePart(accountId)}`;
}

export function sanitizeHistorySummary(record = {}) {
  return historySummary(record, 0);
}

function historySummary(record = {}, depth = 0) {
  const payload = {};
  for (const [key, value] of Object.entries(record.payload || {})) {
    if (SAFE_PAYLOAD_FIELDS.has(key) && isSmallPrimitive(value, summaryTextLimit(key))) payload[key] = value;
  }
  for (const key of ["images", "referenceThumbnails"]) {
    if (Array.isArray(record.payload?.[key])) {
      // Preserve positions: a missing thumbnail must not shift later references.
      payload[key] = record.payload[key].slice(0, 64).map(cachedMediaUrl);
    }
  }
  const summary = {};
  for (const key of [
    "id", "localId", "status", "progress", "error", "createdAt", "updatedAt", "prompt",
    "url", "previewUrl", "thumbnailUrl", "width", "height", "referenceThumb", "referenceCount",
    "storedImage", "storedPreview", "storedThumbnail", "archiveStatus", "archiveError",
    "outputSize", "estimatedSeconds", "optimizedPrompt", "optimizeTemperature"
  ]) {
    const value = record[key];
    if (["url", "previewUrl", "thumbnailUrl", "referenceThumb"].includes(key)) {
      const mediaUrl = cachedMediaUrl(value);
      if (mediaUrl) summary[key] = mediaUrl;
    } else if (isSafeSummaryValue(key, value)) summary[key] = value;
  }
  if (Object.keys(payload).length) summary.payload = payload;
  // Raw task data is intentionally omitted. Editing must hydrate the full record.
  summary.isCompact = true;
  if (record.cacheIncomplete === true) summary.cacheIncomplete = true;
  if (depth < 2 && Array.isArray(record.batchItems)) {
    summary.batchItems = record.batchItems.slice(0, 4).map((item) => historySummary(item, depth + 1));
  }
  return summary;
}

export function restoreHistoryCachePage(page = {}) {
  if (page.cacheVersion === HISTORY_CACHE_CONTENT_VERSION) return page;
  // Old summaries cannot reconstruct discarded fields. Never use their cursor
  // to ask only for changes: unchanged records need a complete server read too.
  return {
    ...page,
    items: (page.items || []).map((record) => ({ ...record, cacheIncomplete: true })),
    dataVersion: "", requiresFullRefresh: true
  };
}

export function historyCachePageNeedsRefresh(page = {}) {
  return page.requiresFullRefresh === true || (page.items || []).some((record) => record.cacheIncomplete === true);
}

export function createHistoryCacheStore({
  storage = createIndexedDbHistoryStorage(), accountId, schemaVersion = 1,
  permissionVersion = "default", now = Date.now, maxBytes = HISTORY_CACHE_MAX_BYTES,
  ttlMs = HISTORY_CACHE_TTL_MS
} = {}) {
  const key = cacheScopeKey({ accountId, schemaVersion, permissionVersion });
  return {
    key,
    async readPage() {
      try {
        const entry = await storage.get(key);
        if (!entry) return null;
        if (Number(entry.expiresAt || 0) <= now()) {
          await storage.delete(key);
          return null;
        }
        entry.accessedAt = now();
        await storage.put(entry);
        return restoreHistoryCachePage(structuredClone(entry.page));
      } catch { return null; }
    },
    async writePage(page = {}) {
      try {
        const createdAt = now();
        const safePage = {
          cacheVersion: historyCachePageNeedsRefresh(page) ? 1 : HISTORY_CACHE_CONTENT_VERSION,
          items: (Array.isArray(page.items) ? page.items : []).map(sanitizeHistorySummary),
          total: Math.max(0, Number(page.total || 0)),
          offset: Math.max(0, Number(page.offset || 0))
        };
        const dataVersion = typeof page.dataVersion === "string" ? page.dataVersion : latestHistoryVersion(page.items);
        if (dataVersion) safePage.dataVersion = dataVersion;
        const byteSize = byteLength(safePage);
        if (byteSize > maxBytes) return false;
        await storage.put({ key, page: safePage, byteSize, createdAt, accessedAt: createdAt, expiresAt: createdAt + ttlMs });
        await evictHistoryCache(storage, maxBytes, now());
        return true;
      } catch { return false; }
    },
    async clear() {
      try { await storage.delete(key); return true; } catch { return false; }
    }
  };
}

export function createIndexedDbHistoryStorage({ indexedDB = globalThis.indexedDB, dbName = "grsai-history-cache-v1" } = {}) {
  const storeName = "pages";
  async function database() {
    if (!indexedDB) throw new Error("IndexedDB unavailable");
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: "key" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function transact(mode, action) {
    const db = await database();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, mode);
        const request = action(transaction.objectStore(storeName));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        transaction.onabort = () => reject(transaction.error);
      });
    } finally { db.close(); }
  }
  return {
    get: (key) => transact("readonly", (store) => store.get(key)),
    put: (value) => transact("readwrite", (store) => store.put(value)),
    delete: (key) => transact("readwrite", (store) => store.delete(key)),
    list: () => transact("readonly", (store) => store.getAll())
  };
}

async function evictHistoryCache(storage, maxBytes, now) {
  const entries = await storage.list();
  for (const entry of entries.filter((item) => Number(item.expiresAt || 0) <= now)) await storage.delete(entry.key);
  const live = (await storage.list()).sort((a, b) => Number(a.accessedAt || 0) - Number(b.accessedAt || 0));
  let total = live.reduce((sum, entry) => sum + Math.max(0, Number(entry.byteSize || 0)), 0);
  for (const entry of live) {
    if (total <= maxBytes) break;
    await storage.delete(entry.key);
    total -= Math.max(0, Number(entry.byteSize || 0));
  }
}

function encodePart(value) { return encodeURIComponent(String(value ?? "anonymous")); }
function summaryTextLimit(key) { return /prompt$/i.test(key) ? 20_000 : 2_000; }
function isSmallPrimitive(value, limit = 2_000) { return ["string", "number", "boolean"].includes(typeof value) && String(value).length <= limit; }
function isSafeSummaryValue(key, value) {
  if (value == null) return false;
  return isSmallPrimitive(value, summaryTextLimit(key));
}
function cachedMediaUrl(value) {
  if (typeof value !== "string" || value.length > 2_000 || !/^(?:https?:\/\/|\/(?!\/))/i.test(value)) return "";
  try {
    const url = new URL(value, "https://local.invalid");
    if (url.username || url.password) return "";
    if ([...url.searchParams.keys()].some((key) => /^(?:token|access_token|authorization|signature|sign|key|x-amz-.+|q-sign-.+)$/i.test(key))) {
      // Known stored objects have a stable, owner-checked same-origin address.
      return storedImageFallbackUrl(value);
    }
    return value;
  } catch { return ""; }
}
function byteLength(value) { return new TextEncoder().encode(JSON.stringify(value)).byteLength; }
function latestHistoryVersion(items = []) {
  return items.reduce((latest, item) => {
    const value = String(item?.updatedAt || item?.createdAt || "");
    return value > latest ? value : latest;
  }, "");
}
