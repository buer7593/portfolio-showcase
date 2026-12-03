import path from "node:path";
import { mkdirSync, statSync } from "node:fs";
import Database from "better-sqlite3";
import { createQdrantWriteCoordinator } from "./qdrant-write-window.js";

import {
  normalizeNamespace,
  normalizeOwnerKey,
  normalizeTtl,
  serializeCacheValue
} from "./cache-core.js";

const CACHE_DB_LIMIT_BYTES = 1024 * 1024 * 1024;

function createCacheWorkerStore({
  dbPath,
  maxBytes = CACHE_DB_LIMIT_BYTES,
  maxQueueItems = 10_000,
  maxQueueBytes = 64 * 1024 * 1024,
  now = Date.now
} = {}) {
  const resolvedPath = path.resolve(String(dbPath || "data/cache/cache.db"));
  mkdirSync(path.dirname(resolvedPath), { recursive: true });
  const db = new Database(resolvedPath);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("busy_timeout = 5000");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS cache_entries (
      owner_key TEXT NOT NULL,
      namespace TEXT NOT NULL,
      cache_key TEXT NOT NULL,
      source_version TEXT NOT NULL DEFAULT '',
      value_json TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      accessed_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (owner_key, namespace, cache_key)
    );
    CREATE INDEX IF NOT EXISTS cache_entries_expiry_idx
      ON cache_entries (expires_at);
    CREATE INDEX IF NOT EXISTS cache_entries_lru_idx
      ON cache_entries (accessed_at);

    CREATE TABLE IF NOT EXISTS cache_idempotency (
      owner_key TEXT NOT NULL,
      operation TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      status TEXT NOT NULL,
      response_json TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (owner_key, operation, idempotency_key)
    );
    CREATE INDEX IF NOT EXISTS cache_idempotency_expiry_idx
      ON cache_idempotency (expires_at);

    CREATE TABLE IF NOT EXISTS cache_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_key TEXT NOT NULL,
      collection_name TEXT NOT NULL,
      operation TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_error TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS cache_queue_pending_idx
      ON cache_queue (status, next_attempt_at, id);
  `);

  const getEntryStatement = db.prepare(`
    SELECT value_json, source_version, expires_at
    FROM cache_entries
    WHERE owner_key = ? AND namespace = ? AND cache_key = ?
  `);
  const touchEntryStatement = db.prepare(`
    UPDATE cache_entries SET accessed_at = ? WHERE owner_key = ? AND namespace = ? AND cache_key = ?
  `);
  const putEntryStatement = db.prepare(`
    INSERT INTO cache_entries (
      owner_key, namespace, cache_key, source_version, value_json, bytes,
      created_at, updated_at, accessed_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_key, namespace, cache_key) DO UPDATE SET
      source_version = excluded.source_version,
      value_json = excluded.value_json,
      bytes = excluded.bytes,
      updated_at = excluded.updated_at,
      accessed_at = excluded.accessed_at,
      expires_at = excluded.expires_at
  `);

  function cleanup() {
    const timestamp = now();
    db.prepare("DELETE FROM cache_entries WHERE expires_at <= ?").run(timestamp);
    db.prepare("DELETE FROM cache_idempotency WHERE expires_at <= ?").run(timestamp);
    enforceSizeLimit();
  }

  function enforceSizeLimit() {
    const limit = Math.max(16 * 1024 * 1024, Math.min(CACHE_DB_LIMIT_BYTES, Number(maxBytes) || CACHE_DB_LIMIT_BYTES));
    let size = databaseBytes(resolvedPath);
    while (size > limit) {
      const removed = db.prepare(`
        DELETE FROM cache_entries WHERE rowid IN (
          SELECT rowid FROM cache_entries ORDER BY accessed_at ASC LIMIT 500
        )
      `).run().changes;
      if (!removed) break;
      db.pragma("wal_checkpoint(PASSIVE)");
      size = databaseBytes(resolvedPath);
    }
  }

  return {
    dbPath: resolvedPath,
    createWriteCoordinator(options = {}) { return createQdrantWriteCoordinator({ db, now, ...options }); },
    get({ ownerKey, namespace, key, sourceVersion = "" }) {
      const normalizedOwner = normalizeOwnerKey(ownerKey);
      const normalizedNamespace = normalizeNamespace(namespace);
      const row = getEntryStatement.get(normalizedOwner, normalizedNamespace, String(key || ""));
      if (!row) return null;
      if (row.expires_at <= now() || (sourceVersion && row.source_version !== String(sourceVersion))) {
        db.prepare("DELETE FROM cache_entries WHERE owner_key = ? AND namespace = ? AND cache_key = ?")
          .run(normalizedOwner, normalizedNamespace, String(key || ""));
        return null;
      }
      touchEntryStatement.run(now(), normalizedOwner, normalizedNamespace, String(key || ""));
      return { value: JSON.parse(row.value_json), sourceVersion: row.source_version };
    },
    put({ ownerKey, namespace, key, sourceVersion = "", value, ttlMs }) {
      const normalizedOwner = normalizeOwnerKey(ownerKey);
      const normalizedNamespace = normalizeNamespace(namespace);
      const normalizedKey = String(key || "").trim();
      if (!normalizedKey || normalizedKey.length > 256) throw new Error("Invalid cache key");
      const valueJson = serializeCacheValue(value);
      const timestamp = now();
      putEntryStatement.run(
        normalizedOwner,
        normalizedNamespace,
        normalizedKey,
        String(sourceVersion || "").slice(0, 128),
        valueJson,
        Buffer.byteLength(valueJson),
        timestamp,
        timestamp,
        timestamp,
        timestamp + normalizeTtl(ttlMs, normalizedNamespace)
      );
      return { stored: true, bytes: Buffer.byteLength(valueJson) };
    },
    invalidate({ ownerKey, namespace, keyPrefix = "" }) {
      const normalizedOwner = normalizeOwnerKey(ownerKey);
      const normalizedNamespace = normalizeNamespace(namespace);
      const prefix = String(keyPrefix || "");
      const result = prefix
        ? db.prepare(`
            DELETE FROM cache_entries
            WHERE owner_key = ? AND namespace = ? AND cache_key LIKE ? ESCAPE '\\'
          `).run(normalizedOwner, normalizedNamespace, `${escapeLike(prefix)}%`)
        : db.prepare("DELETE FROM cache_entries WHERE owner_key = ? AND namespace = ?")
          .run(normalizedOwner, normalizedNamespace);
      return { deleted: result.changes };
    },
    beginIdempotency({ ownerKey, operation, idempotencyKey, requestHash, ttlMs = 24 * 60 * 60 * 1000 }) {
      const owner = normalizeOwnerKey(ownerKey);
      const op = limited(operation, 80);
      const key = limited(idempotencyKey, 160);
      const hash = limited(requestHash, 128);
      if (!op || !key || !hash) throw new Error("Incomplete idempotency request");
      const timestamp = now();
      const existing = db.prepare(`
        SELECT request_hash, status, response_json, expires_at
        FROM cache_idempotency WHERE owner_key = ? AND operation = ? AND idempotency_key = ?
      `).get(owner, op, key);
      if (existing && existing.expires_at > timestamp) {
        if (existing.request_hash !== hash) return { state: "conflict" };
        return {
          state: existing.status,
          response: existing.response_json ? JSON.parse(existing.response_json) : null
        };
      }
      db.prepare(`
        INSERT INTO cache_idempotency (
          owner_key, operation, idempotency_key, request_hash, status,
          response_json, created_at, updated_at, expires_at
        ) VALUES (?, ?, ?, ?, 'pending', NULL, ?, ?, ?)
        ON CONFLICT(owner_key, operation, idempotency_key) DO UPDATE SET
          request_hash = excluded.request_hash,
          status = 'pending',
          response_json = NULL,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          expires_at = excluded.expires_at
      `).run(owner, op, key, hash, timestamp, timestamp, timestamp + normalizeTtl(ttlMs));
      return { state: "created" };
    },
    completeIdempotency({ ownerKey, operation, idempotencyKey, requestHash, response }) {
      const responseJson = serializeCacheValue(response);
      const result = db.prepare(`
        UPDATE cache_idempotency SET status = 'completed', response_json = ?, updated_at = ?
        WHERE owner_key = ? AND operation = ? AND idempotency_key = ? AND request_hash = ?
      `).run(
        responseJson,
        now(),
        normalizeOwnerKey(ownerKey),
        limited(operation, 80),
        limited(idempotencyKey, 160),
        limited(requestHash, 128)
      );
      return { completed: result.changes === 1 };
    },
    enqueue({ ownerKey, collection, operation = "upsert", payload }) {
      const payloadJson = serializeCacheValue(payload);
      const timestamp = now();
      return db.transaction(() => {
      const queue = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(length(CAST(payload_json AS BLOB))),0) bytes FROM cache_queue").get();
      if (queue.n >= maxQueueItems || queue.bytes + Buffer.byteLength(payloadJson) > maxQueueBytes
          || databaseBytes(resolvedPath) >= maxBytes) throw new Error("QDRANT_QUEUE_CAPACITY_EXCEEDED");
      const result = db.prepare(`
        INSERT INTO cache_queue (
          owner_key, collection_name, operation, payload_json,
          status, attempts, next_attempt_at, created_at, updated_at, last_error
        ) VALUES (?, ?, ?, ?, 'pending', 0, ?, ?, ?, '')
      `).run(
        normalizeOwnerKey(ownerKey),
        safeCollection(collection),
        limited(operation, 32),
        payloadJson,
        timestamp,
        timestamp,
        timestamp
      );
      return { queued: true, id: Number(result.lastInsertRowid) };
      }).immediate();
    },
    takeQueue(limit = 16) {
      const rows = db.prepare(`
        SELECT * FROM cache_queue
        WHERE status = 'pending' AND next_attempt_at <= ?
        ORDER BY id ASC LIMIT ?
      `).all(now(), Math.max(1, Math.min(64, Number(limit) || 16)));
      return rows.map((row) => ({ ...row, payload: JSON.parse(row.payload_json) }));
    },
    markQueueDone(id) {
      db.prepare("DELETE FROM cache_queue WHERE id = ?").run(Number(id));
    },
    markQueueRetry(id, error, delayMs) {
      db.prepare(`
        UPDATE cache_queue
        SET attempts = attempts + 1, next_attempt_at = ?, updated_at = ?, last_error = ?
        WHERE id = ?
      `).run(now() + Math.max(1000, Number(delayMs) || 5000), now(), limited(error, 300), Number(id));
    },
    stats() {
      const entries = db.prepare("SELECT COUNT(*) count, COALESCE(SUM(bytes), 0) bytes FROM cache_entries").get();
      const queue = db.prepare("SELECT COUNT(*) count FROM cache_queue WHERE status = 'pending'").get();
      return {
        entries: Number(entries.count),
        valueBytes: Number(entries.bytes),
        databaseBytes: databaseBytes(resolvedPath),
        maxDatabaseBytes: Math.min(CACHE_DB_LIMIT_BYTES, Number(maxBytes) || CACHE_DB_LIMIT_BYTES),
        queuedWrites: Number(queue.count)
      };
    },
    cleanup,
    close() {
      db.close();
    }
  };
}

function databaseBytes(dbPath) {
  return [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]
    .reduce((sum, file) => {
      try {
        return sum + statSync(file).size;
      } catch {
        return sum;
      }
    }, 0);
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function limited(value, max) {
  return String(value || "").trim().slice(0, max);
}

function safeCollection(value) {
  const normalized = limited(value, 128);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(normalized)) throw new Error("Invalid collection name");
  return normalized;
}

export { CACHE_DB_LIMIT_BYTES, createCacheWorkerStore };
