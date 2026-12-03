import { mkdir } from "node:fs/promises";
import path from "node:path";

import { DatabaseSync } from "./sqlite.js";
import { replaceReferenceUsageInTransaction } from "./reference-usage-transaction.js";

const RECORD_COLUMNS = {
  title: "TEXT NOT NULL DEFAULT ''",
  sourceName: "TEXT NOT NULL DEFAULT ''",
  sourceVersion: "TEXT NOT NULL DEFAULT ''",
  riskCount: "INTEGER NOT NULL DEFAULT 0",
  workItemCount: "INTEGER NOT NULL DEFAULT 0",
  manualRevision: "INTEGER NOT NULL DEFAULT 0",
  analysisStatus: "TEXT NOT NULL DEFAULT ''",
  analysisProgressJson: "TEXT NOT NULL DEFAULT '{}'",
  authorizationStatus: "TEXT NOT NULL DEFAULT ''"
};

function createRequirementStore({ dbPath, logger = console } = {}) {
  if (!dbPath) throw new Error("Requirement store requires dbPath");
  let db = null;

  function requireDb() {
    if (!db) throw new Error("Requirement store is not initialized");
    return db;
  }

  return {
    async init() {
      if (dbPath !== ":memory:") await mkdir(path.dirname(dbPath), { recursive: true });
      db = new DatabaseSync(dbPath);
      db.pragma("journal_mode = WAL");
      db.pragma("synchronous = NORMAL");
      db.exec(`
        CREATE TABLE IF NOT EXISTS art_requirement_records (
          id TEXT PRIMARY KEY,
          owner TEXT NOT NULL,
          status TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          recordJson TEXT NOT NULL,
          title TEXT NOT NULL DEFAULT '',
          sourceName TEXT NOT NULL DEFAULT '',
          sourceVersion TEXT NOT NULL DEFAULT '',
          riskCount INTEGER NOT NULL DEFAULT 0,
          workItemCount INTEGER NOT NULL DEFAULT 0,
          manualRevision INTEGER NOT NULL DEFAULT 0,
          analysisStatus TEXT NOT NULL DEFAULT '',
          analysisProgressJson TEXT NOT NULL DEFAULT '{}',
          authorizationStatus TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS art_requirement_sources (
          owner TEXT NOT NULL,
          recordId TEXT NOT NULL,
          sourceVersion TEXT NOT NULL,
          format TEXT NOT NULL DEFAULT '',
          sourceName TEXT NOT NULL DEFAULT '',
          sourceSha256 TEXT NOT NULL DEFAULT '',
          sourceText TEXT NOT NULL DEFAULT '',
          charCount INTEGER NOT NULL DEFAULT 0,
          paragraphCount INTEGER NOT NULL DEFAULT 0,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          PRIMARY KEY (owner, recordId, sourceVersion)
        );
        CREATE TABLE IF NOT EXISTS art_requirement_paragraphs (
          owner TEXT NOT NULL,
          recordId TEXT NOT NULL,
          sourceVersion TEXT NOT NULL,
          number INTEGER NOT NULL,
          sourceParagraphNumber INTEGER NOT NULL DEFAULT 0,
          partIndex INTEGER NOT NULL DEFAULT 0,
          text TEXT NOT NULL,
          PRIMARY KEY (owner, recordId, sourceVersion, number)
        );
        CREATE TABLE IF NOT EXISTS art_requirement_analysis_runs (
          owner TEXT NOT NULL,
          id TEXT NOT NULL,
          recordId TEXT NOT NULL,
          sourceVersion TEXT NOT NULL,
          referenceSetHash TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL,
          totalChunks INTEGER NOT NULL DEFAULT 0,
          completedChunks INTEGER NOT NULL DEFAULT 0,
          estimatedRequestCount INTEGER NOT NULL DEFAULT 0,
          runJson TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          PRIMARY KEY (owner, id)
        );
        CREATE TABLE IF NOT EXISTS art_requirement_analysis_chunks (
          owner TEXT NOT NULL,
          runId TEXT NOT NULL,
          chunkIndex INTEGER NOT NULL,
          recordId TEXT NOT NULL,
          sourceVersion TEXT NOT NULL,
          status TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          chunkJson TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          PRIMARY KEY (owner, runId, chunkIndex)
        );
        CREATE TABLE IF NOT EXISTS art_requirement_reference_digests (
          owner TEXT NOT NULL,
          recordId TEXT NOT NULL,
          referenceSetHash TEXT NOT NULL,
          sourceVersion TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL,
          digestJson TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          PRIMARY KEY (owner, recordId, referenceSetHash)
        );
        CREATE TABLE IF NOT EXISTS art_requirement_authorization_events (
          owner TEXT NOT NULL,
          id TEXT NOT NULL,
          recordId TEXT NOT NULL,
          authorizationId TEXT NOT NULL DEFAULT '',
          type TEXT NOT NULL,
          actor TEXT NOT NULL DEFAULT '',
          eventJson TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          PRIMARY KEY (owner, id)
        );
      `);
      migrateRequirementRecordColumns(db);
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_art_requirement_owner_updated
          ON art_requirement_records(owner, updatedAt DESC);
        CREATE INDEX IF NOT EXISTS idx_art_requirement_paragraph_lookup
          ON art_requirement_paragraphs(owner, recordId, sourceVersion, number);
        CREATE INDEX IF NOT EXISTS idx_art_requirement_run_record
          ON art_requirement_analysis_runs(owner, recordId, updatedAt DESC);
        CREATE INDEX IF NOT EXISTS idx_art_requirement_auth_record
          ON art_requirement_authorization_events(owner, recordId, createdAt DESC);
      `);
      migrateLegacyRequirementPayloads(db);
    },

    async listByOwner(owner, { limit = 40 } = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const normalizedLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 40)));
      return requireDb().prepare(`
        SELECT id, owner, status, createdAt, updatedAt, title, sourceName, sourceVersion,
               riskCount, workItemCount, manualRevision, analysisStatus,
               analysisProgressJson, authorizationStatus
        FROM art_requirement_records
        WHERE owner = ?
        ORDER BY updatedAt DESC, id DESC
        LIMIT ?
      `).all(normalizedOwner, normalizedLimit).map(rowToSummary);
    },

    async findById(owner, id, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const recordId = String(id || "");
      const row = requireDb().prepare(`
        SELECT recordJson
        FROM art_requirement_records
        WHERE owner = ? AND id = ?
        LIMIT 1
      `).get(normalizedOwner, recordId);
      if (!row) return null;
      const record = rowToRecord(row);
      if (!record) return null;
      if (options.includeSource === false) return compactRequirementRecord(record);
      const sourceVersion = normalizeSourceVersion(record);
      const source = requireDb().prepare(`
        SELECT format, sourceName, sourceSha256, sourceText, charCount, paragraphCount
        FROM art_requirement_sources
        WHERE owner = ? AND recordId = ? AND sourceVersion = ?
        LIMIT 1
      `).get(normalizedOwner, recordId, sourceVersion);
      if (!source) return record;
      const paragraphs = requireDb().prepare(`
        SELECT number, text, sourceParagraphNumber, partIndex
        FROM art_requirement_paragraphs
        WHERE owner = ? AND recordId = ? AND sourceVersion = ?
        ORDER BY number ASC
      `).all(normalizedOwner, recordId, sourceVersion).map(rowToParagraph);
      return {
        ...record,
        sourceText: source.sourceText,
        paragraphs,
        source: {
          ...(record.source && typeof record.source === "object" ? record.source : {}),
          format: source.format,
          name: source.sourceName,
          sha256: source.sourceSha256,
          charCount: Number(source.charCount || 0),
          paragraphCount: Number(source.paragraphCount || 0)
        }
      };
    },

    async upsert(record) {
      const normalized = normalizeRecord(record);
      const write = requireDb().transaction(() => {
        writeRequirementRecordSync(requireDb(), normalized);
      });
      write();
      return normalized;
    },

    async upsertWithAuthorizationEvent(record, event = null) {
      const normalized = normalizeRecord(record);
      const write = requireDb().transaction(() => {
        writeRequirementRecordSync(requireDb(), normalized);
        if (event) insertAuthorizationEventSync(requireDb(), normalized.owner, normalized.id, event);
      });
      write();
      return normalized;
    },

    async upsertWithReferenceUsages(record, usages = [], options = {}) {
      const normalized = normalizeRecord(record);
      const affectedFiles = new Set();
      const write = requireDb().transaction(() => {
        writeRequirementRecordSync(requireDb(), normalized);
        for (const usage of usages) {
          const result = replaceReferenceUsageInTransaction(requireDb(), {
            owner: normalized.owner,
            usageId: usage.usageId,
            files: usage.files,
            recycleAt: options.recycleAt,
            allowLegacy: Boolean(options.allowLegacy)
          });
          result.affectedFiles.forEach((file) => affectedFiles.add(file));
        }
      });
      write();
      return { record: normalized, affectedFiles: [...affectedFiles] };
    },

    async upsertSource(owner, source) {
      const normalizedOwner = normalizeOwner(owner);
      return upsertSourceSync(requireDb(), normalizedOwner, source);
    },

    async replaceParagraphs(owner, recordId, sourceVersion, paragraphs) {
      const normalizedOwner = normalizeOwner(owner);
      const write = requireDb().transaction(() => (
        replaceParagraphsSync(requireDb(), normalizedOwner, recordId, sourceVersion, paragraphs)
      ));
      return write();
    },

    async listParagraphs(owner, recordId, sourceVersion, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const normalizedVersion = requiredText(sourceVersion, "sourceVersion", 160);
      const after = Math.max(0, Math.floor(Number(options.after) || 0));
      const limit = Math.max(1, Math.min(500, Math.floor(Number(options.limit) || 100)));
      const rows = requireDb().prepare(`
        SELECT number, text, sourceParagraphNumber, partIndex
        FROM art_requirement_paragraphs
        WHERE owner = ? AND recordId = ? AND sourceVersion = ? AND number > ?
        ORDER BY number ASC
        LIMIT ?
      `).all(normalizedOwner, String(recordId || ""), normalizedVersion, after, limit + 1);
      const hasMore = rows.length > limit;
      const items = rows.slice(0, limit).map(rowToParagraph);
      const totalRow = requireDb().prepare(`
        SELECT COUNT(*) AS total
        FROM art_requirement_paragraphs
        WHERE owner = ? AND recordId = ? AND sourceVersion = ?
      `).get(normalizedOwner, String(recordId || ""), normalizedVersion);
      return {
        items,
        nextAfter: hasMore && items.length ? items[items.length - 1].number : null,
        hasMore,
        total: Number(totalRow?.total || 0)
      };
    },

    async upsertAnalysisRun(owner, run) {
      const normalizedOwner = normalizeOwner(owner);
      const value = normalizeJsonEntity(run, ["id", "recordId", "sourceVersion"]);
      const now = value.updatedAt || new Date().toISOString();
      requireDb().prepare(`
        INSERT INTO art_requirement_analysis_runs (
          owner, id, recordId, sourceVersion, referenceSetHash, status, totalChunks,
          completedChunks, estimatedRequestCount, runJson, createdAt, updatedAt
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner, id) DO UPDATE SET
          recordId = excluded.recordId,
          sourceVersion = excluded.sourceVersion,
          referenceSetHash = excluded.referenceSetHash,
          status = excluded.status,
          totalChunks = excluded.totalChunks,
          completedChunks = excluded.completedChunks,
          estimatedRequestCount = excluded.estimatedRequestCount,
          runJson = excluded.runJson,
          updatedAt = excluded.updatedAt
      `).run(
        normalizedOwner,
        value.id,
        value.recordId,
        value.sourceVersion,
        String(value.referenceSetHash || ""),
        String(value.status || "pending"),
        Math.max(0, Math.floor(Number(value.totalChunks) || 0)),
        Math.max(0, Math.floor(Number(value.completedChunks) || 0)),
        Math.max(0, Math.floor(Number(value.estimatedRequestCount) || 0)),
        JSON.stringify(value),
        value.createdAt || now,
        now
      );
      return value;
    },

    async findAnalysisRun(owner, runId) {
      const row = requireDb().prepare(`
        SELECT runJson
        FROM art_requirement_analysis_runs
        WHERE owner = ? AND id = ?
        LIMIT 1
      `).get(normalizeOwner(owner), String(runId || ""));
      return row ? parseJson(row.runJson) : null;
    },

    async listAnalysisRuns(owner, recordId, { limit = 20 } = {}) {
      const normalizedLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 20)));
      return requireDb().prepare(`
        SELECT runJson
        FROM art_requirement_analysis_runs
        WHERE owner = ? AND recordId = ?
        ORDER BY updatedAt DESC, id DESC
        LIMIT ?
      `).all(normalizeOwner(owner), String(recordId || ""), normalizedLimit)
        .map((row) => parseJson(row.runJson))
        .filter(Boolean);
    },

    async listRecoverableAnalysisRuns({ limit = 100 } = {}) {
      const normalizedLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 100)));
      return requireDb().prepare(`
        SELECT owner, runJson
        FROM art_requirement_analysis_runs
        WHERE status IN ('pending', 'running', 'merging')
        ORDER BY updatedAt ASC, id ASC
        LIMIT ?
      `).all(normalizedLimit)
        .map((row) => {
          const run = parseJson(row.runJson);
          return run ? { owner: row.owner, run } : null;
        })
        .filter(Boolean);
    },

    async deleteAnalysisRun(owner, runId) {
      const normalizedOwner = normalizeOwner(owner);
      const normalizedRunId = String(runId || "");
      const remove = requireDb().transaction(() => {
        requireDb().prepare(`
          DELETE FROM art_requirement_analysis_chunks
          WHERE owner = ? AND runId = ?
        `).run(normalizedOwner, normalizedRunId);
        return requireDb().prepare(`
          DELETE FROM art_requirement_analysis_runs
          WHERE owner = ? AND id = ?
        `).run(normalizedOwner, normalizedRunId).changes;
      });
      return Number(remove() || 0);
    },

    async upsertAnalysisChunk(owner, chunk) {
      const normalizedOwner = normalizeOwner(owner);
      const value = normalizeJsonEntity(chunk, ["runId", "recordId", "sourceVersion"]);
      const chunkIndex = Math.max(0, Math.floor(Number(value.chunkIndex) || 0));
      requireDb().prepare(`
        INSERT INTO art_requirement_analysis_chunks (
          owner, runId, chunkIndex, recordId, sourceVersion, status, attempts, chunkJson, updatedAt
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner, runId, chunkIndex) DO UPDATE SET
          status = excluded.status,
          attempts = excluded.attempts,
          chunkJson = excluded.chunkJson,
          updatedAt = excluded.updatedAt
      `).run(
        normalizedOwner,
        value.runId,
        chunkIndex,
        value.recordId,
        value.sourceVersion,
        String(value.status || "pending"),
        Math.max(0, Math.floor(Number(value.attempts) || 0)),
        JSON.stringify(value),
        value.updatedAt || new Date().toISOString()
      );
      return value;
    },

    async listAnalysisChunks(owner, runId) {
      return requireDb().prepare(`
        SELECT chunkJson
        FROM art_requirement_analysis_chunks
        WHERE owner = ? AND runId = ?
        ORDER BY chunkIndex ASC
      `).all(normalizeOwner(owner), String(runId || "")).map((row) => parseJson(row.chunkJson)).filter(Boolean);
    },

    async upsertReferenceDigest(owner, digest) {
      const normalizedOwner = normalizeOwner(owner);
      const value = normalizeJsonEntity(digest, ["recordId", "referenceSetHash"]);
      const now = value.updatedAt || new Date().toISOString();
      requireDb().prepare(`
        INSERT INTO art_requirement_reference_digests (
          owner, recordId, referenceSetHash, sourceVersion, status, digestJson, createdAt, updatedAt
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner, recordId, referenceSetHash) DO UPDATE SET
          sourceVersion = excluded.sourceVersion,
          status = excluded.status,
          digestJson = excluded.digestJson,
          updatedAt = excluded.updatedAt
      `).run(
        normalizedOwner,
        value.recordId,
        value.referenceSetHash,
        String(value.sourceVersion || ""),
        String(value.status || "pending"),
        JSON.stringify(value),
        value.createdAt || now,
        now
      );
      return value;
    },

    async findReferenceDigest(owner, recordId, referenceSetHash) {
      const row = requireDb().prepare(`
        SELECT digestJson
        FROM art_requirement_reference_digests
        WHERE owner = ? AND recordId = ? AND referenceSetHash = ?
        LIMIT 1
      `).get(normalizeOwner(owner), String(recordId || ""), String(referenceSetHash || ""));
      return row ? parseJson(row.digestJson) : null;
    },

    async setRiskAuthorization(owner, recordId, authorization, event) {
      const normalizedOwner = normalizeOwner(owner);
      const normalizedRecordId = String(recordId || "");
      const write = requireDb().transaction(() => {
        const row = requireDb().prepare(`
          SELECT recordJson
          FROM art_requirement_records
          WHERE owner = ? AND id = ?
          LIMIT 1
        `).get(normalizedOwner, normalizedRecordId);
        if (!row) return null;
        const record = rowToRecord(row);
        const next = { ...record, riskAuthorization: authorization, updatedAt: new Date().toISOString() };
        requireDb().prepare(`
          UPDATE art_requirement_records
          SET recordJson = ?, authorizationStatus = ?, updatedAt = ?
          WHERE owner = ? AND id = ?
        `).run(
          JSON.stringify(compactRequirementRecord(next)),
          String(authorization?.status || ""),
          next.updatedAt,
          normalizedOwner,
          normalizedRecordId
        );
        if (event) insertAuthorizationEventSync(requireDb(), normalizedOwner, normalizedRecordId, event);
        return next;
      });
      return write();
    },

    async listAuthorizationEvents(owner, recordId, { limit = 100 } = {}) {
      const normalizedLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 100)));
      return requireDb().prepare(`
        SELECT eventJson
        FROM art_requirement_authorization_events
        WHERE owner = ? AND recordId = ?
        ORDER BY createdAt DESC, id DESC
        LIMIT ?
      `).all(normalizeOwner(owner), String(recordId || ""), normalizedLimit)
        .map((row) => parseJson(row.eventJson))
        .filter(Boolean);
    },

    async deleteById(owner, id) {
      const normalizedOwner = normalizeOwner(owner);
      const recordId = String(id || "");
      const remove = requireDb().transaction(() => (
        deleteRequirementRecordSync(requireDb(), normalizedOwner, recordId)
      ));
      return Number(remove() || 0);
    },

    async deleteWithReferenceUsages(owner, id, usageIds = [], options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const recordId = String(id || "");
      const affectedFiles = new Set();
      const remove = requireDb().transaction(() => {
        const changes = deleteRequirementRecordSync(requireDb(), normalizedOwner, recordId);
        if (changes) {
          for (const usageId of usageIds) {
            const result = replaceReferenceUsageInTransaction(requireDb(), {
              owner: normalizedOwner,
              usageId,
              files: [],
              recycleAt: options.recycleAt,
              allowLegacy: Boolean(options.allowLegacy)
            });
            result.affectedFiles.forEach((file) => affectedFiles.add(file));
          }
        }
        return changes;
      });
      return { changes: Number(remove() || 0), affectedFiles: [...affectedFiles] };
    },

    close() {
      try {
        db?.close();
      } catch (error) {
        logger.warn?.(`Failed to close requirement store: ${error.message}`);
      } finally {
        db = null;
      }
    }
  };
}

function writeRequirementRecordSync(database, normalized) {
  const compact = compactRequirementRecord(normalized);
  const summary = summarizeRequirementRecord(normalized);
  const existing = database.prepare("SELECT owner FROM art_requirement_records WHERE id = ? LIMIT 1")
    .get(normalized.id);
  if (existing && existing.owner !== normalized.owner) {
    throw new Error("Requirement record id already belongs to another owner");
  }
  database.prepare(`
    INSERT INTO art_requirement_records (
      id, owner, status, createdAt, updatedAt, recordJson, title, sourceName,
      sourceVersion, riskCount, workItemCount, manualRevision, analysisStatus,
      analysisProgressJson, authorizationStatus
    )
    VALUES (
      $id, $owner, $status, $createdAt, $updatedAt, $recordJson, $title, $sourceName,
      $sourceVersion, $riskCount, $workItemCount, $manualRevision, $analysisStatus,
      $analysisProgressJson, $authorizationStatus
    )
    ON CONFLICT(id) DO UPDATE SET
      status = excluded.status,
      createdAt = excluded.createdAt,
      updatedAt = excluded.updatedAt,
      recordJson = excluded.recordJson,
      title = excluded.title,
      sourceName = excluded.sourceName,
      sourceVersion = excluded.sourceVersion,
      riskCount = excluded.riskCount,
      workItemCount = excluded.workItemCount,
      manualRevision = excluded.manualRevision,
      analysisStatus = excluded.analysisStatus,
      analysisProgressJson = excluded.analysisProgressJson,
      authorizationStatus = excluded.authorizationStatus
    WHERE art_requirement_records.owner = excluded.owner
  `).run({
    ...summary,
    recordJson: JSON.stringify(compact),
    analysisProgressJson: JSON.stringify(summary.analysisProgress || {})
  });
  if (hasRequirementSourcePayload(normalized)) {
    upsertSourceSync(database, normalized.owner, sourceFromRecord(normalized));
    replaceParagraphsSync(
      database,
      normalized.owner,
      normalized.id,
      normalizeSourceVersion(normalized),
      normalized.paragraphs || []
    );
  }
}

function deleteRequirementRecordSync(database, owner, recordId) {
  const runIds = database.prepare(`
    SELECT id FROM art_requirement_analysis_runs WHERE owner = ? AND recordId = ?
  `).all(owner, recordId).map((row) => row.id);
  for (const runId of runIds) {
    database.prepare(`
      DELETE FROM art_requirement_analysis_chunks WHERE owner = ? AND runId = ?
    `).run(owner, runId);
  }
  database.prepare("DELETE FROM art_requirement_analysis_runs WHERE owner = ? AND recordId = ?")
    .run(owner, recordId);
  database.prepare("DELETE FROM art_requirement_reference_digests WHERE owner = ? AND recordId = ?")
    .run(owner, recordId);
  database.prepare("DELETE FROM art_requirement_authorization_events WHERE owner = ? AND recordId = ?")
    .run(owner, recordId);
  database.prepare("DELETE FROM art_requirement_paragraphs WHERE owner = ? AND recordId = ?")
    .run(owner, recordId);
  database.prepare("DELETE FROM art_requirement_sources WHERE owner = ? AND recordId = ?")
    .run(owner, recordId);
  return database.prepare("DELETE FROM art_requirement_records WHERE owner = ? AND id = ?")
    .run(owner, recordId).changes;
}

function migrateRequirementRecordColumns(db) {
  const existing = new Set(db.prepare("PRAGMA table_info(art_requirement_records)").all().map((row) => row.name));
  for (const [column, definition] of Object.entries(RECORD_COLUMNS)) {
    if (!existing.has(column)) db.exec(`ALTER TABLE art_requirement_records ADD COLUMN ${column} ${definition}`);
  }
}

function migrateLegacyRequirementPayloads(database) {
  const rows = database.prepare(`
    SELECT id, owner, recordJson
    FROM art_requirement_records
  `).all();
  const pending = rows
    .map((row) => ({
      row,
      record: parseJson(row.recordJson)
    }))
    .filter(({ record }) => record && hasRequirementSourcePayload(record));
  if (!pending.length) return 0;
  const migrate = database.transaction(() => {
    for (const { row, record } of pending) {
      writeRequirementRecordSync(database, normalizeRecord({
        ...record,
        id: row.id,
        owner: row.owner
      }));
    }
  });
  migrate();
  return pending.length;
}

function normalizeOwner(value) {
  const owner = String(value || "").trim();
  if (!owner) throw new Error("Requirement record requires owner");
  return owner.slice(0, 80);
}

function normalizeRecord(record = {}) {
  const now = new Date().toISOString();
  const id = String(record.id || "").trim();
  if (!id) throw new Error("Requirement record requires id");
  return {
    ...record,
    id: id.slice(0, 120),
    owner: normalizeOwner(record.owner),
    sourceVersion: normalizeSourceVersion(record),
    status: String(record.status || "draft").slice(0, 40),
    createdAt: record.createdAt || now,
    updatedAt: record.updatedAt || now
  };
}

function compactRequirementRecord(record) {
  const compact = { ...record };
  delete compact.sourceText;
  delete compact.paragraphs;
  if (compact.source && typeof compact.source === "object") {
    compact.source = { ...compact.source };
    delete compact.source.text;
    delete compact.source.paragraphs;
  }
  return compact;
}

function summarizeRequirementRecord(record) {
  const analysisProgress = record.analysisProgress || record.analysisRun?.progress || {};
  return {
    id: record.id,
    owner: record.owner,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    title: String(record.title || record.analysis?.overview?.projectTitle || "").slice(0, 120),
    sourceName: String(record.source?.name || record.sourceName || "").slice(0, 260),
    sourceVersion: normalizeSourceVersion(record),
    riskCount: Array.isArray(record.riskFlags) ? record.riskFlags.length : Math.max(0, Number(record.riskCount) || 0),
    workItemCount: Array.isArray(record.analysis?.workItems)
      ? record.analysis.workItems.length
      : Math.max(0, Number(record.workItemCount) || 0),
    manualRevision: Math.max(0, Math.floor(Number(record.manualRevision) || 0)),
    analysisStatus: String(record.analysisRun?.status || record.analysisStatus || "").slice(0, 40),
    analysisProgress,
    authorizationStatus: String(record.riskAuthorization?.status || record.authorizationStatus || "").slice(0, 40)
  };
}

function rowToSummary(row) {
  return {
    id: row.id,
    owner: row.owner,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    title: row.title,
    sourceName: row.sourceName,
    sourceVersion: row.sourceVersion,
    riskCount: Number(row.riskCount || 0),
    workItemCount: Number(row.workItemCount || 0),
    manualRevision: Number(row.manualRevision || 0),
    analysisStatus: row.analysisStatus,
    analysisProgress: parseJson(row.analysisProgressJson) || {},
    authorizationStatus: row.authorizationStatus
  };
}

function hasRequirementSourcePayload(record) {
  return Object.hasOwn(record, "sourceText")
    || Array.isArray(record.paragraphs)
    || typeof record.source?.text === "string";
}

function sourceFromRecord(record) {
  const sourceVersion = normalizeSourceVersion(record);
  const paragraphs = Array.isArray(record.paragraphs) ? record.paragraphs : [];
  const sourceText = String(
    record.sourceText
      ?? record.source?.text
      ?? paragraphs.map((paragraph) => String(paragraph?.text || "")).filter(Boolean).join("\n")
  );
  return {
    recordId: record.id,
    sourceVersion,
    format: record.source?.format || record.sourceFormat || "",
    sourceName: record.source?.name || record.sourceName || "",
    sourceSha256: record.source?.sha256 || record.sourceSha256 || "",
    sourceText,
    charCount: sourceText.length,
    paragraphCount: paragraphs.length,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  };
}

function upsertSourceSync(db, owner, source = {}) {
  const recordId = requiredText(source.recordId, "recordId", 120);
  const sourceVersion = requiredText(source.sourceVersion, "sourceVersion", 160);
  const now = new Date().toISOString();
  const normalized = {
    recordId,
    sourceVersion,
    format: String(source.format || "").slice(0, 40),
    sourceName: String(source.sourceName || source.name || "").slice(0, 260),
    sourceSha256: String(source.sourceSha256 || source.sha256 || "").toLowerCase().slice(0, 128),
    sourceText: String(source.sourceText ?? source.text ?? ""),
    charCount: Math.max(0, Math.floor(Number(source.charCount) || String(source.sourceText ?? source.text ?? "").length)),
    paragraphCount: Math.max(0, Math.floor(Number(source.paragraphCount) || 0)),
    createdAt: source.createdAt || now,
    updatedAt: source.updatedAt || now
  };
  db.prepare(`
    INSERT INTO art_requirement_sources (
      owner, recordId, sourceVersion, format, sourceName, sourceSha256, sourceText,
      charCount, paragraphCount, createdAt, updatedAt
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner, recordId, sourceVersion) DO UPDATE SET
      format = excluded.format,
      sourceName = excluded.sourceName,
      sourceSha256 = excluded.sourceSha256,
      sourceText = excluded.sourceText,
      charCount = excluded.charCount,
      paragraphCount = excluded.paragraphCount,
      updatedAt = excluded.updatedAt
  `).run(
    owner,
    normalized.recordId,
    normalized.sourceVersion,
    normalized.format,
    normalized.sourceName,
    normalized.sourceSha256,
    normalized.sourceText,
    normalized.charCount,
    normalized.paragraphCount,
    normalized.createdAt,
    normalized.updatedAt
  );
  return normalized;
}

function replaceParagraphsSync(db, owner, recordId, sourceVersion, paragraphs) {
  const normalizedRecordId = requiredText(recordId, "recordId", 120);
  const normalizedVersion = requiredText(sourceVersion, "sourceVersion", 160);
  db.prepare(`
    DELETE FROM art_requirement_paragraphs
    WHERE owner = ? AND recordId = ? AND sourceVersion = ?
  `).run(owner, normalizedRecordId, normalizedVersion);
  const insert = db.prepare(`
    INSERT INTO art_requirement_paragraphs (
      owner, recordId, sourceVersion, number, sourceParagraphNumber, partIndex, text
    )
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  let count = 0;
  for (const paragraph of Array.isArray(paragraphs) ? paragraphs : []) {
    const number = Math.max(0, Math.floor(Number(paragraph?.number) || 0));
    const text = String(paragraph?.text || "").trim();
    if (!number || !text) continue;
    insert.run(
      owner,
      normalizedRecordId,
      normalizedVersion,
      number,
      Math.max(0, Math.floor(Number(paragraph?.sourceParagraphNumber) || 0)),
      Math.max(0, Math.floor(Number(paragraph?.partIndex) || 0)),
      text
    );
    count += 1;
  }
  return count;
}

function insertAuthorizationEventSync(db, owner, recordId, event = {}) {
  const id = requiredText(event.id, "event.id", 120);
  const createdAt = event.createdAt || new Date().toISOString();
  db.prepare(`
    INSERT INTO art_requirement_authorization_events (
      owner, id, recordId, authorizationId, type, actor, eventJson, createdAt
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    owner,
    id,
    recordId,
    String(event.authorizationId || "").slice(0, 120),
    String(event.type || "content_changed").slice(0, 40),
    String(event.actor || "").slice(0, 120),
    JSON.stringify(event),
    createdAt
  );
}

function normalizeSourceVersion(record) {
  return String(
    record.sourceVersion
    || record.source?.version
    || record.source?.sha256
    || record.sourceSha256
    || "current"
  ).slice(0, 160);
}

function normalizeJsonEntity(value, requiredFields) {
  if (!value || typeof value !== "object") throw new Error("Requirement state must be an object");
  const normalized = { ...value };
  for (const field of requiredFields) normalized[field] = requiredText(value[field], field, 160);
  return normalized;
}

function requiredText(value, field, maxLength) {
  const text = String(value || "").trim();
  if (!text) throw new Error(`Requirement state requires ${field}`);
  return text.slice(0, maxLength);
}

function rowToParagraph(row) {
  return {
    number: Number(row.number),
    text: row.text,
    ...(Number(row.sourceParagraphNumber || 0) ? { sourceParagraphNumber: Number(row.sourceParagraphNumber) } : {}),
    ...(Number(row.partIndex || 0) ? { partIndex: Number(row.partIndex) } : {})
  };
}

function rowToRecord(row) {
  return parseJson(row.recordJson);
}

function parseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export { createRequirementStore };
