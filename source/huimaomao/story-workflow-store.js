import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "./sqlite.js";
import { replaceReferenceUsageInTransaction } from "./reference-usage-transaction.js";

function createStoryWorkflowStore({ dbPath, logger = console } = {}) {
  if (!dbPath) throw new Error("Story workflow store requires dbPath");
  let db = null;

  function requireDb() {
    if (!db) throw new Error("Story workflow store is not initialized");
    return db;
  }

  return {
    async init() {
      if (dbPath !== ":memory:") await mkdir(path.dirname(dbPath), { recursive: true });
      db = new DatabaseSync(dbPath);
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA synchronous = NORMAL");
      db.exec(`
        CREATE TABLE IF NOT EXISTS story_workflow_records (
          id TEXT NOT NULL,
          owner TEXT NOT NULL,
          status TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          recordJson TEXT NOT NULL,
          PRIMARY KEY (owner, id)
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_story_workflow_owner_updated ON story_workflow_records(owner, updatedAt DESC, id DESC)");
    },
    async listByOwner(owner, { limit = 30 } = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const normalizedLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 30)));
      return requireDb()
        .prepare(`
          SELECT recordJson
          FROM story_workflow_records
          WHERE owner = ?
          ORDER BY updatedAt DESC, id DESC
          LIMIT ?
        `)
        .all(normalizedOwner, normalizedLimit)
        .map(rowToRecord)
        .filter(Boolean);
    },
    async findById(owner, id) {
      const row = requireDb()
        .prepare("SELECT recordJson FROM story_workflow_records WHERE owner = ? AND id = ? LIMIT 1")
        .get(normalizeOwner(owner), String(id || ""));
      return row ? rowToRecord(row) : null;
    },
    async upsert(record) {
      const normalized = normalizeRecord(record);
      writeRecord(requireDb(), normalized);
      return normalized;
    },
    async upsertWithReferenceUsages(record, usages = [], options = {}) {
      const normalized = normalizeRecord(record);
      const database = requireDb();
      const affectedFiles = new Set();
      try {
        database.exec("BEGIN IMMEDIATE");
        writeRecord(database, normalized);
        for (const usage of usages) {
          const result = replaceReferenceUsageInTransaction(database, {
            owner: normalized.owner,
            usageId: usage.usageId,
            files: usage.files,
            recycleAt: options.recycleAt,
            allowLegacy: Boolean(options.allowLegacy)
          });
          result.affectedFiles.forEach((file) => affectedFiles.add(file));
        }
        database.exec("COMMIT");
      } catch (error) {
        try { database.exec("ROLLBACK"); } catch {}
        throw error;
      }
      return { record: normalized, affectedFiles: [...affectedFiles] };
    },
    async deleteById(owner, id) {
      const result = requireDb()
        .prepare("DELETE FROM story_workflow_records WHERE owner = ? AND id = ?")
        .run(normalizeOwner(owner), String(id || ""));
      return Number(result.changes || 0);
    },
    async deleteWithReferenceUsages(owner, id, usageIds = [], options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const normalizedId = String(id || "");
      const database = requireDb();
      const affectedFiles = new Set();
      let changes = 0;
      try {
        database.exec("BEGIN IMMEDIATE");
        changes = Number(database
          .prepare("DELETE FROM story_workflow_records WHERE owner = ? AND id = ?")
          .run(normalizedOwner, normalizedId).changes || 0);
        if (changes) {
          for (const usageId of usageIds) {
            const result = replaceReferenceUsageInTransaction(database, {
              owner: normalizedOwner,
              usageId,
              files: [],
              recycleAt: options.recycleAt,
              allowLegacy: Boolean(options.allowLegacy)
            });
            result.affectedFiles.forEach((file) => affectedFiles.add(file));
          }
        }
        database.exec("COMMIT");
      } catch (error) {
        try { database.exec("ROLLBACK"); } catch {}
        throw error;
      }
      return { changes, affectedFiles: [...affectedFiles] };
    },
    close() {
      try {
        db?.close();
      } catch (error) {
        logger.warn?.(`Failed to close story workflow store: ${error.message}`);
      } finally {
        db = null;
      }
    }
  };
}

function writeRecord(database, normalized) {
  database.prepare(`
    INSERT INTO story_workflow_records (id, owner, status, createdAt, updatedAt, recordJson)
    VALUES ($id, $owner, $status, $createdAt, $updatedAt, $recordJson)
    ON CONFLICT(owner, id) DO UPDATE SET
      status = excluded.status,
      createdAt = excluded.createdAt,
      updatedAt = excluded.updatedAt,
      recordJson = excluded.recordJson
  `).run({
    id: normalized.id,
    owner: normalized.owner,
    status: normalized.status,
    createdAt: normalized.createdAt,
    updatedAt: normalized.updatedAt,
    recordJson: JSON.stringify(normalized)
  });
}

function normalizeOwner(value) {
  const owner = String(value || "").trim();
  if (!owner) throw new Error("Story workflow record requires owner");
  return owner.slice(0, 80);
}

function normalizeRecord(record = {}) {
  const now = new Date().toISOString();
  const id = String(record.id || "").trim();
  if (!id) throw new Error("Story workflow record requires id");
  return {
    ...record,
    id: id.slice(0, 120),
    owner: normalizeOwner(record.owner),
    status: String(record.status || "draft").slice(0, 40),
    createdAt: record.createdAt || now,
    updatedAt: record.updatedAt || now
  };
}

function rowToRecord(row) {
  try {
    return JSON.parse(row.recordJson);
  } catch {
    return null;
  }
}

export { createStoryWorkflowStore };
