import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "./sqlite.js";

function createHistoryStore({ dbPath, logger = console } = {}) {
  if (!dbPath) throw new Error("SQLite history store requires dbPath");
  let db = null;

  function requireDb() {
    if (!db) throw new Error("SQLite history store is not initialized");
    return db;
  }

  return {
    get dbPath() {
      return dbPath;
    },
    async init() {
      await mkdir(path.dirname(dbPath), { recursive: true });
      db = new DatabaseSync(dbPath);
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA synchronous = NORMAL");
      db.exec(`
        CREATE TABLE IF NOT EXISTS history_records (
          localId TEXT PRIMARY KEY,
          id TEXT,
          status TEXT,
          createdAt TEXT,
          updatedAt TEXT,
          url TEXT,
          previewUrl TEXT,
          thumbnailUrl TEXT,
          storedImage TEXT,
          storedPreview TEXT,
          storedThumbnail TEXT,
          cosImageKey TEXT,
          cosPreviewKey TEXT,
          cosThumbnailKey TEXT,
          batchGroupId TEXT,
          batchTotal INTEGER,
          hasDisplayImage INTEGER,
          recordJson TEXT NOT NULL
        )
      `);
      ensureColumn(db, "history_records", "batchTotal", "INTEGER");
      ensureColumn(db, "history_records", "hasDisplayImage", "INTEGER");
      db.exec(`
        UPDATE history_records
        SET batchTotal = COALESCE(CAST(json_extract(recordJson, '$.payload.batchTotal') AS INTEGER), 1)
        WHERE batchTotal IS NULL
      `);
      db.exec(`
        UPDATE history_records
        SET hasDisplayImage = CASE
          WHEN COALESCE(url, '') <> ''
            OR COALESCE(previewUrl, '') <> ''
            OR COALESCE(thumbnailUrl, '') <> ''
            OR EXISTS (
              SELECT 1
              FROM json_each(recordJson, '$.batchItems') AS child
              WHERE COALESCE(json_extract(child.value, '$.url'), '') <> ''
                OR COALESCE(json_extract(child.value, '$.previewUrl'), '') <> ''
                OR COALESCE(json_extract(child.value, '$.thumbnailUrl'), '') <> ''
            )
          THEN 1 ELSE 0
        END
        WHERE hasDisplayImage IS NULL
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_history_records_createdAt ON history_records(createdAt)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_history_records_status ON history_records(status)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_history_records_batchGroupId ON history_records(batchGroupId)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_history_records_id ON history_records(id)");
      db.exec(`
        CREATE TABLE IF NOT EXISTS history_deletions (
          localId TEXT PRIMARY KEY,
          owner TEXT,
          deletedAt TEXT NOT NULL
        )
      `);
      ensureColumn(db, "history_deletions", "owner", "TEXT");
      db.exec("CREATE INDEX IF NOT EXISTS idx_history_deletions_deletedAt ON history_deletions(deletedAt, localId)");
      db.exec(`
        CREATE TABLE IF NOT EXISTS production_history_trash (
          localId TEXT NOT NULL,
          owner TEXT NOT NULL,
          deletedAt TEXT NOT NULL,
          PRIMARY KEY (localId, owner)
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_production_history_trash_owner_deletedAt ON production_history_trash(owner, deletedAt DESC, localId)");
      db.exec(`
        CREATE TABLE IF NOT EXISTS chat_messages (
          id TEXT PRIMARY KEY,
          name TEXT,
          text TEXT,
          image TEXT,
          imageFile TEXT,
          imageOriginalUrl TEXT,
          imageThumbnailUrl TEXT,
          imageArchivedAt TEXT,
          createdAt TEXT,
          messageJson TEXT NOT NULL
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_chat_messages_createdAt ON chat_messages(createdAt)");
    },
    async readAll() {
      const rows = requireDb()
        .prepare("SELECT recordJson FROM history_records")
        .all();
      return rows
        .map(rowToRecord)
        .filter(Boolean)
        .sort((a, b) => recordTime(a) - recordTime(b));
    },
    async countGrouped({ requireImage = false } = {}) {
      return groupedRecordCount(requireDb(), requireImage);
    },
    async readGroupedPage({ offset = 0, limit = 20, requireImage = false } = {}) {
      const normalizedOffset = Math.max(0, Math.floor(Number(offset) || 0));
      const normalizedLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || 20)));
      return groupedRecordPage(requireDb(), {
        offset: normalizedOffset,
        limit: normalizedLimit,
        requireImage
      });
    },
    async readGroupedPageWindow({ offset = 0, limit = 20, tail = false, requireImage = false } = {}) {
      const database = requireDb();
      const total = groupedRecordCount(database, requireImage);
      const normalizedLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || total || 20)));
      const requestedOffset = Math.max(0, Math.floor(Number(offset) || 0));
      const normalizedOffset = tail
        ? Math.max(0, total - normalizedLimit)
        : Math.min(requestedOffset, Math.max(0, total));
      return {
        records: groupedRecordPage(database, {
          offset: normalizedOffset,
          limit: normalizedLimit,
          requireImage
        }),
        total,
        offset: normalizedOffset,
        limit: normalizedLimit
      };
    },
    async listProductionHistory({
      owner = "",
      allowLegacy = false,
      scope = "active",
      query = "",
      createdFrom = "",
      createdTo = "",
      offset = 0,
      limit = 50
    } = {}) {
      const database = requireDb();
      const normalizedOwner = String(owner || "").trim();
      const normalizedScope = scope === "trash" ? "trash" : "active";
      const normalizedQuery = String(query || "").trim().toLowerCase();
      const normalizedOffset = Math.max(0, Math.floor(Number(offset) || 0));
      const normalizedLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || 50)));
      const ownerCondition = allowLegacy
        ? "COALESCE(json_extract(r.recordJson, '$.owner'), json_extract(r.recordJson, '$.payload.owner'), '') IN (?, '')"
        : "COALESCE(json_extract(r.recordJson, '$.owner'), json_extract(r.recordJson, '$.payload.owner'), '') = ?";
      const conditions = [
        "COALESCE(r.status, '') = 'succeeded'",
        "COALESCE(r.hasDisplayImage, 0) = 1",
        ownerCondition,
        normalizedScope === "trash" ? "t.localId IS NOT NULL" : "t.localId IS NULL"
      ];
      const parameters = [normalizedOwner];
      if (createdFrom) {
        conditions.push("COALESCE(NULLIF(r.createdAt, ''), NULLIF(r.updatedAt, ''), '') >= ?");
        parameters.push(normalizeIsoTime(createdFrom, "createdFrom"));
      }
      if (createdTo) {
        conditions.push("COALESCE(NULLIF(r.createdAt, ''), NULLIF(r.updatedAt, ''), '') < ?");
        parameters.push(normalizeIsoTime(createdTo, "createdTo"));
      }
      if (normalizedQuery) {
        conditions.push("LOWER(COALESCE(r.recordJson, '')) LIKE ?");
        parameters.push(`%${normalizedQuery}%`);
      }
      const where = conditions.join(" AND ");
      const total = Number(database.prepare(`
        SELECT COUNT(*) AS count
        FROM history_records AS r
        LEFT JOIN production_history_trash AS t
          ON t.localId = r.localId AND t.owner = ?
        WHERE ${where}
      `).get(normalizedOwner, ...parameters)?.count || 0);
      const rows = database.prepare(`
        SELECT r.recordJson, t.deletedAt
        FROM history_records AS r
        LEFT JOIN production_history_trash AS t
          ON t.localId = r.localId AND t.owner = ?
        WHERE ${where}
        ORDER BY
          COALESCE(NULLIF(r.createdAt, ''), NULLIF(r.updatedAt, ''), '') DESC,
          r.localId DESC
        LIMIT ? OFFSET ?
      `).all(normalizedOwner, ...parameters, normalizedLimit, normalizedOffset);
      return {
        records: rows.map((row) => {
          const record = rowToRecord(row);
          return record && row.deletedAt ? { ...record, deletedAt: row.deletedAt } : record;
        }).filter(Boolean),
        total,
        offset: normalizedOffset,
        limit: normalizedLimit
      };
    },
    async findProductionHistory(owner, value, { scope = "any", allowLegacy = false } = {}) {
      return findProductionHistoryRecord(requireDb(), owner, value, scope, allowLegacy);
    },
    async softDeleteProductionHistory(owner, value, { allowLegacy = false } = {}) {
      const database = requireDb();
      const record = findProductionHistoryRecord(database, owner, value, "active", allowLegacy);
      if (!record) return null;
      const normalizedOwner = String(owner || "").trim();
      const deletedAt = new Date().toISOString();
      database.prepare(`
        INSERT INTO production_history_trash (localId, owner, deletedAt) VALUES (?, ?, ?)
        ON CONFLICT(localId, owner) DO UPDATE SET deletedAt = excluded.deletedAt
      `).run(record.localId, normalizedOwner, deletedAt);
      return { ...record, deletedAt };
    },
    async restoreProductionHistory(owner, value, { allowLegacy = false } = {}) {
      const database = requireDb();
      const record = findProductionHistoryRecord(database, owner, value, "trash", allowLegacy);
      if (!record) return null;
      database.prepare("DELETE FROM production_history_trash WHERE localId = ? AND owner = ?")
        .run(record.localId, String(owner || "").trim());
      return record;
    },
    async purgeProductionHistory(owner, value, { allowLegacy = false } = {}) {
      const database = requireDb();
      const normalizedOwner = String(owner || "").trim();
      const record = findProductionHistoryRecord(database, normalizedOwner, value, "trash", allowLegacy);
      if (!record) return null;
      try {
        database.exec("BEGIN");
        database.prepare("DELETE FROM production_history_trash WHERE localId = ? AND owner = ?")
          .run(record.localId, normalizedOwner);
        database.prepare("DELETE FROM history_records WHERE localId = ?").run(record.localId);
        recordDeletion(database, record.localId, normalizedOwner);
        database.exec("COMMIT");
      } catch (error) {
        try { database.exec("ROLLBACK"); } catch {}
        throw error;
      }
      return record;
    },
    async readChanges({ updatedSince, cursor = "", limit = 50, owner = "" } = {}) {
      const database = requireDb();
      const since = normalizeIsoTime(updatedSince, "updatedSince");
      const after = decodeChangeCursor(cursor, since);
      const normalizedLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || 50)));
      const changes = database.prepare(`
        SELECT 'record' AS kind, localId,
          COALESCE(NULLIF(updatedAt, ''), NULLIF(createdAt, ''), '') AS changedAt,
          recordJson
        FROM history_records
        WHERE COALESCE(NULLIF(updatedAt, ''), NULLIF(createdAt, ''), '') >= ?
          AND (? = '' OR COALESCE(json_extract(recordJson, '$.owner'), json_extract(recordJson, '$.payload.owner'), '') = ?)
        UNION ALL
        SELECT 'deleted' AS kind, localId, deletedAt AS changedAt, NULL AS recordJson
        FROM history_deletions
        WHERE deletedAt >= ? AND (? = '' OR COALESCE(owner, '') = ?)
        ORDER BY changedAt ASC, localId ASC
      `).all(since, owner, owner, since, owner, owner)
        .filter((item) => item.changedAt > after.changedAt
          || (item.changedAt === after.changedAt && item.localId > after.localId));
      const page = changes.slice(0, normalizedLimit);
      const hasMore = changes.length > page.length;
      const last = page.at(-1);
      return {
        items: page.filter((item) => item.kind === "record").map(rowToRecord).filter(Boolean),
        deleted: page.filter((item) => item.kind === "deleted").map((item) => ({
          localId: item.localId,
          deletedAt: item.changedAt
        })),
        nextCursor: hasMore && last ? encodeChangeCursor(last.changedAt, last.localId) : null,
        dataVersion: last?.changedAt || since
      };
    },
    async findByLocalIdOrId(value) {
      const row = requireDb()
        .prepare("SELECT recordJson FROM history_records WHERE localId = ? OR id = ? LIMIT 1")
        .get(value, value);
      return row ? rowToRecord(row) : null;
    },
    async readByBatchGroupId(batchGroupId) {
      const rows = requireDb()
        .prepare(`
          SELECT recordJson
          FROM history_records
          WHERE batchGroupId = ?
          ORDER BY COALESCE(NULLIF(createdAt, ''), NULLIF(updatedAt, ''), '') ASC, localId ASC
        `)
        .all(batchGroupId);
      return rows.map(rowToRecord).filter(Boolean);
    },
    async writeAll(records) {
      const database = requireDb();
      try {
        database.exec("BEGIN");
        database.prepare("DELETE FROM history_records").run();
        database.prepare("DELETE FROM history_deletions").run();
        const statement = upsertStatement(database);
        for (const record of Array.isArray(records) ? records : []) {
          if (record?.localId) statement.run(recordParams(record));
        }
        database.exec("COMMIT");
      } catch (error) {
        try {
          database.exec("ROLLBACK");
        } catch {}
        throw error;
      }
    },
    async upsert(record) {
      if (!record?.localId) return null;
      const database = requireDb();
      upsertStatement(database).run(recordParams(record));
      database.prepare("DELETE FROM history_deletions WHERE localId = ?").run(record.localId);
      return record;
    },
    async deleteByLocalIdOrId(value) {
      const database = requireDb();
      const existing = database.prepare("SELECT localId, recordJson FROM history_records WHERE localId = ? OR id = ? LIMIT 1").get(value, value);
      const result = database.prepare("DELETE FROM history_records WHERE localId = ? OR id = ?").run(value, value);
      if (existing?.localId) {
        recordDeletion(database, existing.localId, recordOwner(rowToRecord(existing)));
      }
      return Number(result.changes || 0);
    },
    async deleteByBatchGroupId(batchGroupId) {
      const database = requireDb();
      const rows = database.prepare("SELECT localId, recordJson FROM history_records WHERE batchGroupId = ?").all(batchGroupId);
      const result = database.prepare("DELETE FROM history_records WHERE batchGroupId = ?").run(batchGroupId);
      for (const row of rows) recordDeletion(database, row.localId, recordOwner(rowToRecord(row)));
      return Number(result.changes || 0);
    },
    async readAllChat() {
      const rows = requireDb()
        .prepare("SELECT messageJson FROM chat_messages")
        .all();
      return rows
        .map(rowToMessage)
        .filter(Boolean)
        .sort((a, b) => recordTime(a) - recordTime(b));
    },
    async writeAllChat(messages) {
      const database = requireDb();
      try {
        database.exec("BEGIN");
        database.prepare("DELETE FROM chat_messages").run();
        const statement = upsertChatStatement(database);
        for (const message of Array.isArray(messages) ? messages : []) {
          if (message?.id) statement.run(chatParams(message));
        }
        database.exec("COMMIT");
      } catch (error) {
        try {
          database.exec("ROLLBACK");
        } catch {}
        throw error;
      }
    },
    async upsertChat(message) {
      if (!message?.id) return null;
      upsertChatStatement(requireDb()).run(chatParams(message));
      return message;
    },
    close() {
      try {
        db?.close();
      } catch (error) {
        logger.warn?.(`Failed to close SQLite history store: ${error.message}`);
      } finally {
        db = null;
      }
    }
  };
}

function upsertChatStatement(db) {
  return db.prepare(`
    INSERT INTO chat_messages (
      id, name, text, image, imageFile, imageOriginalUrl, imageThumbnailUrl,
      imageArchivedAt, createdAt, messageJson
    ) VALUES (
      $id, $name, $text, $image, $imageFile, $imageOriginalUrl, $imageThumbnailUrl,
      $imageArchivedAt, $createdAt, $messageJson
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      text = excluded.text,
      image = excluded.image,
      imageFile = excluded.imageFile,
      imageOriginalUrl = excluded.imageOriginalUrl,
      imageThumbnailUrl = excluded.imageThumbnailUrl,
      imageArchivedAt = excluded.imageArchivedAt,
      createdAt = excluded.createdAt,
      messageJson = excluded.messageJson
  `);
}

function upsertStatement(db) {
  return db.prepare(`
    INSERT INTO history_records (
      localId, id, status, createdAt, updatedAt, url, previewUrl, thumbnailUrl,
      storedImage, storedPreview, storedThumbnail, cosImageKey, cosPreviewKey,
      cosThumbnailKey, batchGroupId, batchTotal, hasDisplayImage, recordJson
    ) VALUES (
      $localId, $id, $status, $createdAt, $updatedAt, $url, $previewUrl, $thumbnailUrl,
      $storedImage, $storedPreview, $storedThumbnail, $cosImageKey, $cosPreviewKey,
      $cosThumbnailKey, $batchGroupId, $batchTotal, $hasDisplayImage, $recordJson
    )
    ON CONFLICT(localId) DO UPDATE SET
      id = excluded.id,
      status = excluded.status,
      createdAt = excluded.createdAt,
      updatedAt = excluded.updatedAt,
      url = excluded.url,
      previewUrl = excluded.previewUrl,
      thumbnailUrl = excluded.thumbnailUrl,
      storedImage = excluded.storedImage,
      storedPreview = excluded.storedPreview,
      storedThumbnail = excluded.storedThumbnail,
      cosImageKey = excluded.cosImageKey,
      cosPreviewKey = excluded.cosPreviewKey,
      cosThumbnailKey = excluded.cosThumbnailKey,
      batchGroupId = excluded.batchGroupId,
      batchTotal = excluded.batchTotal,
      hasDisplayImage = excluded.hasDisplayImage,
      recordJson = excluded.recordJson
  `);
}

function recordParams(record) {
  const parsedBatchTotal = Math.floor(Number(record.payload?.batchTotal || 1));
  return {
    localId: stringOrNull(record.localId),
    id: stringOrNull(record.id),
    status: stringOrNull(record.status),
    createdAt: stringOrNull(record.createdAt),
    updatedAt: stringOrNull(record.updatedAt),
    url: stringOrNull(record.url),
    previewUrl: stringOrNull(record.previewUrl),
    thumbnailUrl: stringOrNull(record.thumbnailUrl),
    storedImage: stringOrNull(record.storedImage),
    storedPreview: stringOrNull(record.storedPreview),
    storedThumbnail: stringOrNull(record.storedThumbnail),
    cosImageKey: stringOrNull(record.cosImageKey),
    cosPreviewKey: stringOrNull(record.cosPreviewKey),
    cosThumbnailKey: stringOrNull(record.cosThumbnailKey),
    batchGroupId: stringOrNull(record.payload?.batchGroupId),
    batchTotal: Number.isFinite(parsedBatchTotal) ? Math.max(1, parsedBatchTotal) : 1,
    hasDisplayImage: hasRecordDisplayImage(record) ? 1 : 0,
    recordJson: JSON.stringify(record)
  };
}

function rowToRecord(row) {
  try {
    return JSON.parse(row.recordJson);
  } catch {
    return null;
  }
}

function chatParams(message) {
  return {
    id: stringOrNull(message.id),
    name: stringOrNull(message.name),
    text: stringOrNull(message.text),
    image: stringOrNull(message.image),
    imageFile: stringOrNull(message.imageFile),
    imageOriginalUrl: stringOrNull(message.imageOriginalUrl),
    imageThumbnailUrl: stringOrNull(message.imageThumbnailUrl),
    imageArchivedAt: stringOrNull(message.imageArchivedAt),
    createdAt: stringOrNull(message.createdAt),
    messageJson: JSON.stringify(message)
  };
}

function rowToMessage(row) {
  try {
    return JSON.parse(row.messageJson);
  } catch {
    return null;
  }
}

function stringOrNull(value) {
  return value === undefined || value === null ? null : String(value);
}

function ensureColumn(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (columns.some((item) => item.name === column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function groupedRecordCount(db, requireImage) {
  const row = db.prepare(`
    SELECT COUNT(*) AS count
    FROM (
      SELECT ${historyGroupKeySql()} AS groupKey
      FROM history_records
      GROUP BY groupKey
      HAVING ? = 0 OR MAX(COALESCE(hasDisplayImage, 0)) = 1
    )
  `).get(requireImage ? 1 : 0);
  return Number(row?.count || 0);
}

function groupedRecordPage(db, { offset, limit, requireImage }) {
  const rows = db.prepare(`
    WITH keyed_records AS (
      SELECT
        recordJson,
        localId,
        createdAt,
        updatedAt,
        rowid,
        hasDisplayImage,
        ${historyGroupKeySql()} AS groupKey
      FROM history_records
    ),
    visible_groups AS (
      SELECT
        groupKey,
        MIN(COALESCE(NULLIF(createdAt, ''), NULLIF(updatedAt, ''), '')) AS sortTime,
        MIN(rowid) AS sortRowId
      FROM keyed_records
      GROUP BY groupKey
      HAVING ? = 0 OR MAX(COALESCE(hasDisplayImage, 0)) = 1
      ORDER BY sortTime ASC, sortRowId ASC, groupKey ASC
      LIMIT ? OFFSET ?
    )
    SELECT records.recordJson
    FROM visible_groups
    JOIN keyed_records AS records ON records.groupKey = visible_groups.groupKey
    ORDER BY
      visible_groups.sortTime ASC,
      visible_groups.sortRowId ASC,
      visible_groups.groupKey ASC,
      COALESCE(NULLIF(records.createdAt, ''), NULLIF(records.updatedAt, ''), '') ASC,
      records.rowid ASC
  `).all(requireImage ? 1 : 0, limit, offset);
  return rows.map(rowToRecord).filter(Boolean);
}

function historyGroupKeySql() {
  return `CASE
    WHEN COALESCE(batchGroupId, '') <> '' AND COALESCE(batchTotal, 1) > 1
      THEN 'B:' || batchGroupId
    ELSE 'R:' || localId
  END`;
}

function hasRecordDisplayImage(record = {}) {
  if (record.url || record.previewUrl || record.thumbnailUrl) return true;
  return Array.isArray(record.batchItems) && record.batchItems.some(hasRecordDisplayImage);
}

function recordTime(record) {
  const time = new Date(record?.createdAt || record?.updatedAt || 0).getTime();
  return Number.isFinite(time) ? time : 0;
}

function recordDeletion(db, localId, owner = "") {
  db.prepare(`
    INSERT INTO history_deletions (localId, owner, deletedAt) VALUES (?, ?, ?)
    ON CONFLICT(localId) DO UPDATE SET owner = excluded.owner, deletedAt = excluded.deletedAt
  `).run(localId, owner, new Date().toISOString());
}

function recordOwner(record = {}) { return String(record?.owner || record?.payload?.owner || "").trim(); }

function findProductionHistoryRecord(db, owner, value, scope = "any", allowLegacy = false) {
  const normalizedOwner = String(owner || "").trim();
  const normalizedValue = String(value || "").trim();
  if (!normalizedOwner || !normalizedValue) return null;
  const scopeCondition = scope === "trash"
    ? "AND t.localId IS NOT NULL"
    : scope === "active"
      ? "AND t.localId IS NULL"
      : "";
  const ownerCondition = allowLegacy
    ? "COALESCE(json_extract(r.recordJson, '$.owner'), json_extract(r.recordJson, '$.payload.owner'), '') IN (?, '')"
    : "COALESCE(json_extract(r.recordJson, '$.owner'), json_extract(r.recordJson, '$.payload.owner'), '') = ?";
  const row = db.prepare(`
    SELECT r.recordJson, t.deletedAt
    FROM history_records AS r
    LEFT JOIN production_history_trash AS t
      ON t.localId = r.localId AND t.owner = ?
    WHERE (r.localId = ? OR r.id = ?)
      AND COALESCE(r.status, '') = 'succeeded'
      AND COALESCE(r.hasDisplayImage, 0) = 1
      AND ${ownerCondition}
      ${scopeCondition}
    LIMIT 1
  `).get(normalizedOwner, normalizedValue, normalizedValue, normalizedOwner);
  const record = row ? rowToRecord(row) : null;
  return record && row.deletedAt ? { ...record, deletedAt: row.deletedAt } : record;
}

function normalizeIsoTime(value, name) {
  const text = String(value || "").trim();
  const time = Date.parse(text);
  if (!text || !Number.isFinite(time)) throw new Error(`${name} must be a valid ISO timestamp`);
  return new Date(time).toISOString();
}

function encodeChangeCursor(changedAt, localId) {
  return Buffer.from(JSON.stringify({ changedAt, localId }), "utf8").toString("base64url");
}

function decodeChangeCursor(value, since) {
  if (!value) return { changedAt: since, localId: "" };
  try {
    const parsed = JSON.parse(Buffer.from(String(value), "base64url").toString("utf8"));
    const changedAt = normalizeIsoTime(parsed.changedAt, "cursor changedAt");
    const localId = String(parsed.localId || "");
    if (!localId || changedAt < since) throw new Error("invalid cursor boundary");
    return { changedAt, localId };
  } catch {
    throw new Error("cursor is invalid");
  }
}

export {
  createHistoryStore,
  chatParams,
  recordParams
};
