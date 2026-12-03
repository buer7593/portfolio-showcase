import { mkdir } from "node:fs/promises";
import path from "node:path";

import { DatabaseSync } from "./sqlite.js";
import { replaceReferenceUsageInTransaction } from "./reference-usage-transaction.js";

function createReferenceAssetStore({ dbPath, logger = console } = {}) {
  if (!dbPath) throw new Error("Reference asset store requires dbPath");
  let db = null;

  function requireDb() {
    if (!db) throw new Error("Reference asset store is not initialized");
    return db;
  }

  return {
    async init() {
      if (dbPath !== ":memory:") await mkdir(path.dirname(dbPath), { recursive: true });
      db = new DatabaseSync(dbPath);
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA synchronous = NORMAL");
      db.exec(`
        CREATE TABLE IF NOT EXISTS reference_assets (
          file TEXT PRIMARY KEY,
          thumbnailFile TEXT,
          mime TEXT NOT NULL,
          bytes INTEGER NOT NULL,
          width INTEGER,
          height INTEGER,
          sha256 TEXT NOT NULL,
          status TEXT NOT NULL,
          cosKey TEXT,
          thumbnailCosKey TEXT,
          archiveAttempts INTEGER NOT NULL DEFAULT 0,
          archiveRetryAt TEXT,
          archiveError TEXT,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          archivedAt TEXT,
          localDeleteAt TEXT,
          localDeletedAt TEXT
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_reference_assets_status_retry ON reference_assets(status, archiveRetryAt)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_reference_assets_local_delete ON reference_assets(localDeleteAt, localDeletedAt)");
      ensureColumn(db, "reference_assets", "recycleAt", "TEXT");
      ensureColumn(db, "reference_assets", "deleteStatus", "TEXT");
      ensureColumn(db, "reference_assets", "deleteAttempts", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "reference_assets", "deleteRetryAt", "TEXT");
      ensureColumn(db, "reference_assets", "deleteError", "TEXT");
      ensureColumn(db, "reference_assets", "deletedAt", "TEXT");
      ensureColumn(db, "reference_assets", "losslessStatus", "TEXT NOT NULL DEFAULT 'ready'");
      ensureColumn(db, "reference_assets", "losslessError", "TEXT");
      ensureColumn(db, "reference_assets", "losslessAttempts", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "reference_assets", "losslessRetryAt", "TEXT");
      ensureColumn(db, "reference_assets", "losslessStartedAt", "TEXT");
      ensureColumn(db, "reference_assets", "losslessCompletedAt", "TEXT");
      db.exec("CREATE INDEX IF NOT EXISTS idx_reference_assets_recycle ON reference_assets(recycleAt, deletedAt)");
      db.exec(`
        CREATE TABLE IF NOT EXISTS reference_lossless_jobs (
          id TEXT PRIMARY KEY,
          owner TEXT NOT NULL,
          file TEXT NOT NULL,
          objectKey TEXT NOT NULL,
          originalBytes INTEGER NOT NULL,
          originalMime TEXT NOT NULL,
          sha256 TEXT NOT NULL,
          width INTEGER,
          height INTEGER,
          status TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          maxAttempts INTEGER NOT NULL DEFAULT 3,
          resultJson TEXT NOT NULL DEFAULT '{}',
          error TEXT,
          nextAttemptAt TEXT,
          leaseUntil TEXT,
          startedAt TEXT,
          completedAt TEXT,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_reference_lossless_jobs_ready ON reference_lossless_jobs(status, nextAttemptAt, createdAt)");
      db.exec(`
        CREATE TABLE IF NOT EXISTS reference_asset_owners (
          file TEXT NOT NULL,
          owner TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          PRIMARY KEY (file, owner),
          FOREIGN KEY (file) REFERENCES reference_assets(file) ON DELETE CASCADE
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_reference_asset_owners_owner ON reference_asset_owners(owner)");
      db.exec(`
        CREATE TABLE IF NOT EXISTS reference_asset_usages (
          file TEXT NOT NULL,
          owner TEXT NOT NULL,
          usageId TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          PRIMARY KEY (file, owner, usageId),
          FOREIGN KEY (file) REFERENCES reference_assets(file) ON DELETE CASCADE
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_reference_asset_usages_owner_usage ON reference_asset_usages(owner, usageId)");
    },
    async registerLocal(asset, owner = "") {
      const database = requireDb();
      const now = new Date().toISOString();
      const existing = rowToAsset(database.prepare("SELECT * FROM reference_assets WHERE file = ?").get(asset.file));
      if (!existing) {
        database.prepare(`
          INSERT INTO reference_assets (
            file, thumbnailFile, mime, bytes, width, height, sha256, status,
            cosKey, thumbnailCosKey, archiveAttempts, archiveRetryAt, archiveError,
            createdAt, updatedAt, archivedAt, localDeleteAt, localDeletedAt, recycleAt,
            deleteStatus, deleteAttempts, deleteRetryAt, deleteError, deletedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'local-ready', NULL, NULL, 0, NULL, NULL, ?, ?, NULL, NULL, NULL, ?, NULL, 0, NULL, NULL, NULL)
        `).run(
          asset.file,
          asset.thumbnailFile || null,
          asset.mime,
          asset.bytes,
          asset.width || null,
          asset.height || null,
          asset.sha256,
          now,
          now,
          asset.recycleAt || null
        );
      } else {
        database.prepare(`
          UPDATE reference_assets
          SET thumbnailFile = COALESCE(?, thumbnailFile), mime = ?, bytes = ?,
              width = COALESCE(?, width), height = COALESCE(?, height), sha256 = ?,
              status = CASE WHEN deletedAt IS NULL AND status = 'archived' THEN status ELSE 'local-ready' END,
              cosKey = CASE WHEN deletedAt IS NULL THEN cosKey ELSE NULL END,
              thumbnailCosKey = CASE WHEN deletedAt IS NULL THEN thumbnailCosKey ELSE NULL END,
              archiveAttempts = CASE WHEN deletedAt IS NULL THEN archiveAttempts ELSE 0 END,
              archiveRetryAt = CASE WHEN deletedAt IS NULL AND status = 'archived' THEN archiveRetryAt ELSE NULL END,
              archiveError = CASE WHEN deletedAt IS NULL AND status = 'archived' THEN archiveError ELSE NULL END,
              archivedAt = CASE WHEN deletedAt IS NULL THEN archivedAt ELSE NULL END,
              localDeleteAt = CASE WHEN deletedAt IS NULL THEN localDeleteAt ELSE NULL END,
              localDeletedAt = NULL, recycleAt = ?, deleteStatus = NULL,
              deleteAttempts = CASE WHEN deletedAt IS NULL THEN deleteAttempts ELSE 0 END,
              deleteRetryAt = NULL, deleteError = NULL, deletedAt = NULL, updatedAt = ?
          WHERE file = ?
        `).run(
          asset.thumbnailFile || null,
          asset.mime,
          asset.bytes,
          asset.width || null,
          asset.height || null,
          asset.sha256,
          asset.recycleAt || null,
          now,
          asset.file
        );
      }
      if (owner) {
        database.prepare(`
          INSERT OR IGNORE INTO reference_asset_owners (file, owner, createdAt)
          VALUES (?, ?, ?)
        `).run(asset.file, String(owner), now);
      }
      return rowToAsset(database.prepare("SELECT * FROM reference_assets WHERE file = ?").get(asset.file));
    },
    async registerArchived(asset, owner = "") {
      const database = requireDb();
      const now = new Date().toISOString();
      database.prepare(`
        INSERT INTO reference_assets (
          file, thumbnailFile, mime, bytes, width, height, sha256, status,
          cosKey, thumbnailCosKey, archiveAttempts, archiveRetryAt, archiveError,
          createdAt, updatedAt, archivedAt, localDeleteAt, localDeletedAt, recycleAt,
          deleteStatus, deleteAttempts, deleteRetryAt, deleteError, deletedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'archived', ?, ?, 0, NULL, NULL, ?, ?, ?, NULL, ?, ?, NULL, 0, NULL, NULL, NULL)
        ON CONFLICT(file) DO UPDATE SET
          thumbnailFile = COALESCE(excluded.thumbnailFile, reference_assets.thumbnailFile),
          mime = excluded.mime,
          bytes = excluded.bytes,
          width = COALESCE(excluded.width, reference_assets.width),
          height = COALESCE(excluded.height, reference_assets.height),
          sha256 = excluded.sha256,
          status = 'archived',
          cosKey = excluded.cosKey,
          thumbnailCosKey = COALESCE(excluded.thumbnailCosKey, reference_assets.thumbnailCosKey),
          archiveRetryAt = NULL,
          archiveError = NULL,
          archivedAt = excluded.archivedAt,
          localDeleteAt = NULL,
          localDeletedAt = excluded.localDeletedAt,
          recycleAt = excluded.recycleAt,
          deleteStatus = NULL,
          deleteRetryAt = NULL,
          deleteError = NULL,
          deletedAt = NULL,
          updatedAt = excluded.updatedAt
      `).run(
        asset.file,
        asset.thumbnailFile || null,
        asset.mime,
        asset.bytes,
        asset.width || null,
        asset.height || null,
        asset.sha256,
        asset.cosKey,
        asset.thumbnailCosKey || null,
        now,
        now,
        now,
        now,
        asset.recycleAt || null
      );
      if (owner) {
        database.prepare(`
          INSERT OR IGNORE INTO reference_asset_owners (file, owner, createdAt)
          VALUES (?, ?, ?)
        `).run(asset.file, String(owner), now);
      }
      return rowToAsset(database.prepare("SELECT * FROM reference_assets WHERE file = ?").get(asset.file));
    },
    async enqueueLosslessJob(job) {
      const database = requireDb();
      const id = String(job.id || "").trim();
      const owner = String(job.owner || "").trim();
      const file = String(job.file || "").trim();
      const objectKey = String(job.objectKey || "").trim();
      const sha256 = String(job.sha256 || "").trim().toLowerCase();
      if (!id || !owner || !file || !objectKey || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error("Invalid reference lossless job");
      const existing = database.prepare("SELECT * FROM reference_lossless_jobs WHERE id = ?").get(id);
      if (existing) return { status: "reused", job: rowToLosslessJob(existing) };
      const now = new Date().toISOString();
      database.prepare(`
        INSERT INTO reference_lossless_jobs (
          id, owner, file, objectKey, originalBytes, originalMime, sha256, width, height,
          status, attempts, maxAttempts, resultJson, error, nextAttemptAt, leaseUntil,
          startedAt, completedAt, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, '{}', NULL, NULL, NULL, NULL, NULL, ?, ?)
      `).run(id, owner, file, objectKey, Number(job.originalBytes) || 0,
        String(job.originalMime || "application/octet-stream"), sha256,
        Number.isFinite(Number(job.width)) ? Number(job.width) : null,
        Number.isFinite(Number(job.height)) ? Number(job.height) : null,
        Math.max(1, Math.min(10, Math.floor(Number(job.maxAttempts) || 3))), now, now);
      return { status: "created", job: rowToLosslessJob(database.prepare("SELECT * FROM reference_lossless_jobs WHERE id = ?").get(id)) };
    },
    async findLosslessJob(owner, id) {
      return rowToLosslessJob(requireDb().prepare("SELECT * FROM reference_lossless_jobs WHERE owner = ? AND id = ?").get(String(owner || ""), String(id || "")));
    },
    async claimLosslessJob({ now = new Date().toISOString(), leaseMs = 10 * 60 * 1000 } = {}) {
      const database = requireDb();
      const row = database.prepare(`
        SELECT * FROM reference_lossless_jobs
        WHERE status IN ('queued', 'processing')
          AND attempts < maxAttempts
          AND (nextAttemptAt IS NULL OR nextAttemptAt <= ?)
          AND (status = 'queued' OR leaseUntil IS NULL OR leaseUntil <= ?)
        ORDER BY createdAt ASC LIMIT 1
      `).get(now, now);
      if (!row) return null;
      const leaseUntil = new Date(new Date(now).getTime() + Math.max(30_000, Number(leaseMs) || 0)).toISOString();
      database.prepare(`
        UPDATE reference_lossless_jobs
        SET status = 'processing', attempts = attempts + 1, leaseUntil = ?,
            startedAt = COALESCE(startedAt, ?), updatedAt = ?
        WHERE id = ?
      `).run(leaseUntil, now, now, row.id);
      database.prepare(`
        UPDATE reference_assets
        SET losslessStatus = 'processing', losslessError = NULL,
            losslessAttempts = losslessAttempts + 1, losslessRetryAt = NULL,
            losslessStartedAt = COALESCE(losslessStartedAt, ?), updatedAt = ?
        WHERE file = ? AND deletedAt IS NULL
      `).run(now, now, row.file);
      return rowToLosslessJob(database.prepare("SELECT * FROM reference_lossless_jobs WHERE id = ?").get(row.id));
    },
    async completeLosslessJob(owner, id, result = {}) {
      const database = requireDb();
      const now = new Date().toISOString();
      const existing = database.prepare("SELECT * FROM reference_lossless_jobs WHERE owner = ? AND id = ?").get(String(owner || ""), String(id || ""));
      if (!existing) return null;
      database.prepare(`
        UPDATE reference_lossless_jobs
        SET status = 'completed', resultJson = ?, error = NULL, nextAttemptAt = NULL,
            leaseUntil = NULL, completedAt = ?, updatedAt = ?
        WHERE owner = ? AND id = ?
      `).run(JSON.stringify(result || {}), now, now, String(owner || ""), String(id || ""));
      database.prepare(`
        UPDATE reference_assets
        SET losslessStatus = 'ready', losslessError = NULL, losslessRetryAt = NULL,
            losslessCompletedAt = ?, updatedAt = ?
        WHERE file = ? AND deletedAt IS NULL
      `).run(now, now, existing.file);
      return rowToLosslessJob(database.prepare("SELECT * FROM reference_lossless_jobs WHERE id = ?").get(id));
    },
    async failLosslessJob(owner, id, error, { retry = true } = {}) {
      const database = requireDb();
      const existing = database.prepare("SELECT * FROM reference_lossless_jobs WHERE owner = ? AND id = ?").get(String(owner || ""), String(id || ""));
      if (!existing) return null;
      const now = new Date().toISOString();
      const exhausted = !retry || Number(existing.attempts) >= Number(existing.maxAttempts);
      const nextAttemptAt = exhausted ? null : new Date(Date.now() + 30_000).toISOString();
      const safeError = String(error?.message || error || "lossless processing failed").slice(0, 1000);
      database.prepare(`
        UPDATE reference_lossless_jobs
        SET status = ?, error = ?, nextAttemptAt = ?, leaseUntil = NULL,
            completedAt = ?, updatedAt = ?
        WHERE owner = ? AND id = ?
      `).run(exhausted ? "failed" : "queued", safeError, nextAttemptAt, exhausted ? now : null, now, String(owner || ""), String(id || ""));
      database.prepare(`
        UPDATE reference_assets
        SET losslessStatus = ?, losslessError = ?, losslessRetryAt = ?, updatedAt = ?
        WHERE file = ? AND deletedAt IS NULL
      `).run(exhausted ? "failed" : "pending", safeError, nextAttemptAt, now, existing.file);
      return rowToLosslessJob(database.prepare("SELECT * FROM reference_lossless_jobs WHERE id = ?").get(id));
    },
    async updateLosslessResult(file, { objectKey, bytes, mime } = {}) {
      const database = requireDb();
      const now = new Date().toISOString();
      database.prepare(`
        UPDATE reference_assets
        SET cosKey = COALESCE(?, cosKey), bytes = ?, mime = ?,
            losslessStatus = 'ready', losslessError = NULL, losslessRetryAt = NULL,
            losslessCompletedAt = ?, updatedAt = ?
        WHERE file = ? AND deletedAt IS NULL
      `).run(objectKey || null, Number(bytes) || 0, String(mime || "application/octet-stream"), now, now, String(file || ""));
      return this.get(file);
    },
    async get(file) {
      return rowToAsset(requireDb().prepare("SELECT * FROM reference_assets WHERE file = ?").get(file));
    },
    async getByThumbnail(thumbnailFile) {
      return rowToAsset(requireDb().prepare("SELECT * FROM reference_assets WHERE thumbnailFile = ? LIMIT 1").get(thumbnailFile));
    },
    async ownerCanAccess(file, owner, { allowLegacy = true } = {}) {
      const database = requireDb();
      const count = Number(database.prepare("SELECT COUNT(*) AS count FROM reference_asset_owners WHERE file = ?").get(file)?.count || 0);
      if (!count) return allowLegacy;
      return Boolean(database.prepare("SELECT 1 FROM reference_asset_owners WHERE file = ? AND owner = ?").get(file, String(owner || "")));
    },
    async replaceUsage(owner, usageId, files = [], { recycleAt = null, allowLegacy = false } = {}) {
      const database = requireDb();
      const normalizedOwner = String(owner || "");
      const normalizedUsageId = String(usageId || "");
      if (!normalizedOwner || !normalizedUsageId) return [];
      let affected = [];
      try {
        database.exec("BEGIN IMMEDIATE");
        affected = replaceReferenceUsageInTransaction(database, {
          owner: normalizedOwner,
          usageId: normalizedUsageId,
          files,
          recycleAt,
          allowLegacy
        }).affectedFiles;
        database.exec("COMMIT");
      } catch (error) {
        try { database.exec("ROLLBACK"); } catch {}
        throw error;
      }
      return affected.map((file) => rowToAsset(database.prepare("SELECT * FROM reference_assets WHERE file = ?").get(file))).filter(Boolean);
    },
    async releaseOwner(file, owner, { recycleAt = null } = {}) {
      const database = requireDb();
      const normalizedOwner = String(owner || "");
      try {
        database.exec("BEGIN IMMEDIATE");
        const ownerUsageCount = Number(database.prepare("SELECT COUNT(*) AS count FROM reference_asset_usages WHERE file = ? AND owner = ?").get(file, normalizedOwner)?.count || 0);
        if (ownerUsageCount === 0) {
          database.prepare("DELETE FROM reference_asset_owners WHERE file = ? AND owner = ?").run(file, normalizedOwner);
          const usageCount = Number(database.prepare("SELECT COUNT(*) AS count FROM reference_asset_usages WHERE file = ?").get(file)?.count || 0);
          const ownerCount = Number(database.prepare("SELECT COUNT(*) AS count FROM reference_asset_owners WHERE file = ?").get(file)?.count || 0);
          if (usageCount === 0 && ownerCount === 0) {
            const now = new Date().toISOString();
            database.prepare(`
              UPDATE reference_assets
              SET recycleAt = ?, deleteStatus = 'pending', deleteRetryAt = NULL, deleteError = NULL, updatedAt = ?
              WHERE file = ? AND deletedAt IS NULL
            `).run(recycleAt, now, file);
          }
        }
        database.exec("COMMIT");
      } catch (error) {
        try { database.exec("ROLLBACK"); } catch {}
        throw error;
      }
      return rowToAsset(database.prepare("SELECT * FROM reference_assets WHERE file = ?").get(file));
    },
    async usageCount(file) {
      return Number(requireDb().prepare("SELECT COUNT(*) AS count FROM reference_asset_usages WHERE file = ?").get(file)?.count || 0);
    },
    async ownerCount(file) {
      return Number(requireDb().prepare("SELECT COUNT(*) AS count FROM reference_asset_owners WHERE file = ?").get(file)?.count || 0);
    },
    async recyclePending(now = new Date().toISOString(), limit = 100) {
      return requireDb().prepare(`
        SELECT * FROM reference_assets
        WHERE deletedAt IS NULL AND recycleAt IS NOT NULL AND recycleAt <= ?
          AND (deleteRetryAt IS NULL OR deleteRetryAt <= ?)
          AND NOT EXISTS (SELECT 1 FROM reference_asset_usages WHERE reference_asset_usages.file = reference_assets.file)
        ORDER BY recycleAt ASC
        LIMIT ?
      `).all(now, now, Math.max(1, Math.min(500, Number(limit) || 100))).map(rowToAsset);
    },
    async recyclable(limit = 500) {
      return requireDb().prepare(`
        SELECT * FROM reference_assets
        WHERE deletedAt IS NULL AND recycleAt IS NOT NULL
        ORDER BY recycleAt ASC
        LIMIT ?
      `).all(Math.max(1, Math.min(1000, Number(limit) || 500))).map(rowToAsset);
    },
    async markDeleting(file) {
      const now = new Date().toISOString();
      requireDb().prepare(`
        UPDATE reference_assets
        SET deleteStatus = 'deleting', deleteAttempts = deleteAttempts + 1,
            deleteRetryAt = NULL, deleteError = NULL, updatedAt = ?
        WHERE file = ? AND deletedAt IS NULL
      `).run(now, file);
      return this.get(file);
    },
    async markDeleteFailed(file, { error = "", retryAt = null } = {}) {
      const now = new Date().toISOString();
      requireDb().prepare(`
        UPDATE reference_assets
        SET deleteStatus = 'delete-failed', deleteError = ?, deleteRetryAt = ?, updatedAt = ?
        WHERE file = ? AND deletedAt IS NULL
      `).run(String(error || "").slice(0, 1000), retryAt, now, file);
      return this.get(file);
    },
    async markDeleted(file) {
      const database = requireDb();
      const now = new Date().toISOString();
      try {
        database.exec("BEGIN");
        database.prepare("DELETE FROM reference_asset_usages WHERE file = ?").run(file);
        database.prepare("DELETE FROM reference_asset_owners WHERE file = ?").run(file);
        database.prepare(`
          UPDATE reference_assets
          SET deleteStatus = 'deleted', deleteRetryAt = NULL, deleteError = NULL,
              deletedAt = ?, updatedAt = ?
          WHERE file = ?
        `).run(now, now, file);
        database.exec("COMMIT");
      } catch (error) {
        try { database.exec("ROLLBACK"); } catch {}
        throw error;
      }
      return this.get(file);
    },
    async pending(now = new Date().toISOString(), limit = 50) {
      return requireDb().prepare(`
        SELECT * FROM reference_assets
        WHERE status IN ('local-ready', 'archiving')
           OR (status = 'archive-failed' AND (archiveRetryAt IS NULL OR archiveRetryAt <= ?))
        ORDER BY createdAt ASC
        LIMIT ?
      `).all(now, Math.max(1, Math.min(500, Number(limit) || 50))).map(rowToAsset);
    },
    async markArchiving(file) {
      const now = new Date().toISOString();
      requireDb().prepare(`
        UPDATE reference_assets
        SET status = 'archiving', archiveAttempts = archiveAttempts + 1,
            archiveRetryAt = NULL, archiveError = NULL, updatedAt = ?
        WHERE file = ?
      `).run(now, file);
      return this.get(file);
    },
    async markArchived(file, { cosKey, thumbnailCosKey, localDeleteAt } = {}) {
      const now = new Date().toISOString();
      requireDb().prepare(`
        UPDATE reference_assets
        SET status = 'archived', cosKey = ?, thumbnailCosKey = ?, archiveRetryAt = NULL,
            archiveError = NULL, archivedAt = ?, localDeleteAt = ?, updatedAt = ?
        WHERE file = ?
      `).run(cosKey || null, thumbnailCosKey || null, now, localDeleteAt || null, now, file);
      return this.get(file);
    },
    async markFailed(file, { error = "", retryAt = null } = {}) {
      const now = new Date().toISOString();
      requireDb().prepare(`
        UPDATE reference_assets
        SET status = 'archive-failed', archiveError = ?, archiveRetryAt = ?, updatedAt = ?
        WHERE file = ?
      `).run(String(error || "").slice(0, 1000), retryAt, now, file);
      return this.get(file);
    },
    async cleanupCandidates(now = new Date().toISOString(), limit = 100) {
      return requireDb().prepare(`
        SELECT * FROM reference_assets
        WHERE status = 'archived' AND localDeletedAt IS NULL
          AND localDeleteAt IS NOT NULL AND localDeleteAt <= ?
        ORDER BY localDeleteAt ASC
        LIMIT ?
      `).all(now, Math.max(1, Math.min(500, Number(limit) || 100))).map(rowToAsset);
    },
    async localCleanupPending(limit = 500) {
      return requireDb().prepare(`
        SELECT * FROM reference_assets
        WHERE status = 'archived' AND localDeletedAt IS NULL
          AND localDeleteAt IS NOT NULL
        ORDER BY localDeleteAt ASC
        LIMIT ?
      `).all(Math.max(1, Math.min(1000, Number(limit) || 500))).map(rowToAsset);
    },
    async markLocalDeleted(file) {
      const now = new Date().toISOString();
      requireDb().prepare("UPDATE reference_assets SET localDeletedAt = ?, updatedAt = ? WHERE file = ?").run(now, now, file);
    },
    close() {
      try {
        db?.close();
      } catch (error) {
        logger.warn?.(`Failed to close reference asset store: ${error.message}`);
      } finally {
        db = null;
      }
    }
  };
}

function ensureColumn(db, table, column, type) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
  if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

function rowToAsset(row) {
  if (!row) return null;
  return {
    ...row,
    bytes: Number(row.bytes || 0),
    width: row.width == null ? null : Number(row.width),
    height: row.height == null ? null : Number(row.height),
    archiveAttempts: Number(row.archiveAttempts || 0),
    deleteAttempts: Number(row.deleteAttempts || 0),
    losslessStatus: row.losslessStatus || "ready",
    losslessError: row.losslessError || "",
    losslessAttempts: Number(row.losslessAttempts || 0),
    losslessRetryAt: row.losslessRetryAt || null,
    losslessStartedAt: row.losslessStartedAt || null,
    losslessCompletedAt: row.losslessCompletedAt || null
  };
}

function rowToLosslessJob(row) {
  if (!row) return null;
  let result = {};
  try { result = JSON.parse(row.resultJson || "{}"); } catch {}
  return {
    ...row,
    originalBytes: Number(row.originalBytes || 0),
    width: row.width == null ? null : Number(row.width),
    height: row.height == null ? null : Number(row.height),
    attempts: Number(row.attempts || 0),
    maxAttempts: Number(row.maxAttempts || 0),
    result
  };
}

export { createReferenceAssetStore };
