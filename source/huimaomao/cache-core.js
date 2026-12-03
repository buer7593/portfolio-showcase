import { createHash, createHmac } from "node:crypto";

const CACHE_NAMESPACES = Object.freeze({
  promptExact: "prompt-exact",
  nasQuery: "nas-query",
  referenceDigest: "reference-digest",
  requirementChunk: "requirement-chunk",
  agentContext: "agent-context",
  mandramaStage: "mandrama-stage",
  shotIntermediate: "shot-intermediate",
  videoIntermediate: "video-intermediate"
});

const CACHE_TTLS = Object.freeze({
  [CACHE_NAMESPACES.promptExact]: 7 * 24 * 60 * 60 * 1000,
  [CACHE_NAMESPACES.nasQuery]: 15 * 60 * 1000,
  [CACHE_NAMESPACES.referenceDigest]: 30 * 24 * 60 * 60 * 1000,
  [CACHE_NAMESPACES.requirementChunk]: 30 * 24 * 60 * 60 * 1000,
  [CACHE_NAMESPACES.agentContext]: 24 * 60 * 60 * 1000,
  [CACHE_NAMESPACES.mandramaStage]: 7 * 24 * 60 * 60 * 1000,
  [CACHE_NAMESPACES.shotIntermediate]: 7 * 24 * 60 * 60 * 1000,
  [CACHE_NAMESPACES.videoIntermediate]: 24 * 60 * 60 * 1000
});

const CACHE_NAMESPACE_SET = new Set(Object.values(CACHE_NAMESPACES));
const MAX_CACHE_VALUE_BYTES = 2 * 1024 * 1024;

class BoundedLruCache {
  constructor({ maxBytes = 32 * 1024 * 1024, now = Date.now } = {}) {
    this.maxBytes = Math.max(1024, Math.min(32 * 1024 * 1024, Number(maxBytes) || 0));
    this.now = now;
    this.items = new Map();
    this.bytes = 0;
  }

  get(key) {
    const item = this.items.get(key);
    if (!item) return null;
    if (item.expiresAt <= this.now()) {
      this.delete(key);
      return null;
    }
    this.items.delete(key);
    this.items.set(key, item);
    return structuredClone(item.value);
  }

  set(key, value, ttlMs) {
    const normalizedKey = String(key || "");
    const serialized = serializeCacheValue(value);
    const bytes = Buffer.byteLength(normalizedKey) + Buffer.byteLength(serialized);
    if (!normalizedKey || bytes > this.maxBytes || bytes > MAX_CACHE_VALUE_BYTES) return false;
    this.delete(normalizedKey);
    this.items.set(normalizedKey, {
      value: JSON.parse(serialized),
      bytes,
      expiresAt: this.now() + normalizeTtl(ttlMs)
    });
    this.bytes += bytes;
    this.evict();
    return true;
  }

  delete(key) {
    const item = this.items.get(key);
    if (!item) return false;
    this.items.delete(key);
    this.bytes -= item.bytes;
    return true;
  }

  clear() {
    this.items.clear();
    this.bytes = 0;
  }

  evict() {
    while (this.bytes > this.maxBytes && this.items.size) {
      this.delete(this.items.keys().next().value);
    }
  }

  stats() {
    return { entries: this.items.size, bytes: this.bytes, maxBytes: this.maxBytes };
  }
}

function cacheKey(namespace, parts) {
  const normalizedNamespace = normalizeNamespace(namespace);
  return `${normalizedNamespace}:${sha256(canonicalJson(parts))}`;
}

function ownerKey(secret, owner) {
  const normalizedSecret = String(secret || "");
  const normalizedOwner = String(owner || "").trim().toLowerCase();
  if (normalizedSecret.length < 32) throw new Error("CACHE_OWNER_HMAC_SECRET must contain at least 32 bytes");
  if (!normalizedOwner) throw new Error("Cache owner is required");
  return createHmac("sha256", normalizedSecret).update(normalizedOwner).digest("hex");
}

function canonicalJson(value) {
  return JSON.stringify(sortValue(value));
}

function sortValue(value) {
  if (Array.isArray(value)) return value.map(sortValue);
  if (!value || typeof value !== "object") return value;
  const next = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] !== undefined) next[key] = sortValue(value[key]);
  }
  return next;
}

function sha256(value) {
  return createHash("sha256").update(String(value ?? "")).digest("hex");
}

function normalizeNamespace(value) {
  const namespace = String(value || "").trim();
  if (!CACHE_NAMESPACE_SET.has(namespace)) throw new Error("Unsupported cache namespace");
  return namespace;
}

function normalizeOwnerKey(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) throw new Error("Invalid cache owner key");
  return normalized;
}

function normalizeTtl(value, namespace) {
  const fallback = CACHE_TTLS[namespace] || 60 * 60 * 1000;
  const parsed = Number(value);
  return Math.max(1000, Math.min(30 * 24 * 60 * 60 * 1000, Number.isFinite(parsed) ? parsed : fallback));
}

function serializeCacheValue(value) {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) throw new Error("Cache value is not serializable");
  const bytes = Buffer.byteLength(serialized);
  if (bytes > MAX_CACHE_VALUE_BYTES) throw new Error("Cache value exceeds 2MB");
  if (/(?:data:(?:image|video|audio)\/|\"(?:image|video|audio|file)Base64\")/i.test(serialized)) {
    throw new Error("Binary or Base64 media cannot be cached");
  }
  return serialized;
}

export {
  BoundedLruCache,
  CACHE_NAMESPACES,
  CACHE_TTLS,
  MAX_CACHE_VALUE_BYTES,
  cacheKey,
  canonicalJson,
  normalizeNamespace,
  normalizeOwnerKey,
  normalizeTtl,
  ownerKey,
  serializeCacheValue,
  sha256
};
