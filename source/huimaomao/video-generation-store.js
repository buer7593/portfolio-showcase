import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "./sqlite.js";

const VIDEO_GENERATION_STATUSES = new Set([
  "submitting",
  "queued",
  "running",
  "archiving",
  "succeeded",
  "failed",
  "expired",
  "cancelled"
]);

function createVideoGenerationStore({ dbPath, logger = console } = {}) {
  if (!dbPath) throw new Error("Video generation store requires dbPath");
  let db = null;

  function requireDb() {
    if (!db) throw new Error("Video generation store is not initialized");
    return db;
  }

  return {
    async init() {
      if (dbPath !== ":memory:") await mkdir(path.dirname(dbPath), { recursive: true });
      db = new DatabaseSync(dbPath);
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA synchronous = NORMAL");
      db.exec(`
        CREATE TABLE IF NOT EXISTS video_generation_tasks (
          id TEXT PRIMARY KEY,
          owner TEXT NOT NULL,
          provider TEXT NOT NULL,
          providerTaskId TEXT,
          model TEXT NOT NULL,
          mode TEXT NOT NULL,
          status TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          retryCount INTEGER NOT NULL DEFAULT 0,
          taskJson TEXT NOT NULL
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_video_generation_owner_updated ON video_generation_tasks(owner, updatedAt DESC)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_video_generation_status_updated ON video_generation_tasks(status, updatedAt ASC)");
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_video_generation_provider_task ON video_generation_tasks(provider, providerTaskId) WHERE providerTaskId IS NOT NULL");
    },
    async create(task) {
      const normalized = normalizeTask(task);
      requireDb().prepare(`
        INSERT INTO video_generation_tasks (
          id, owner, provider, providerTaskId, model, mode, status,
          createdAt, updatedAt, retryCount, taskJson
        ) VALUES (
          $id, $owner, $provider, $providerTaskId, $model, $mode, $status,
          $createdAt, $updatedAt, $retryCount, $taskJson
        )
      `).run(toRow(normalized));
      return normalized;
    },
    async upsert(task) {
      const normalized = normalizeTask(task);
      requireDb().prepare(`
        INSERT INTO video_generation_tasks (
          id, owner, provider, providerTaskId, model, mode, status,
          createdAt, updatedAt, retryCount, taskJson
        ) VALUES (
          $id, $owner, $provider, $providerTaskId, $model, $mode, $status,
          $createdAt, $updatedAt, $retryCount, $taskJson
        )
        ON CONFLICT(id) DO UPDATE SET
          owner = excluded.owner,
          provider = excluded.provider,
          providerTaskId = excluded.providerTaskId,
          model = excluded.model,
          mode = excluded.mode,
          status = excluded.status,
          createdAt = excluded.createdAt,
          updatedAt = excluded.updatedAt,
          retryCount = excluded.retryCount,
          taskJson = excluded.taskJson
      `).run(toRow(normalized));
      return normalized;
    },
    async replaceIfUnchanged(expectedTask, nextTask) {
      const database = requireDb();
      const expectedOwner = normalizeOwner(expectedTask?.owner);
      const expectedId = normalizeId(expectedTask?.id);
      const normalized = normalizeTask(nextTask);
      if (normalized.owner !== expectedOwner || normalized.id !== expectedId) {
        throw new Error("Conditional video generation replacement cannot change owner or id");
      }
      const row = database.prepare(`
        SELECT owner, status, updatedAt, providerTaskId, taskJson
        FROM video_generation_tasks
        WHERE owner = ? AND id = ?
        LIMIT 1
      `).get(expectedOwner, expectedId);
      const current = row ? rowToTask(row) : null;
      if (!current) return null;
      if (String(current.status || "") !== String(expectedTask?.status || "")) return null;
      if (String(current.updatedAt || "") !== String(expectedTask?.updatedAt || "")) return null;
      if (String(current.attemptId || "") !== String(expectedTask?.attemptId || "")) return null;
      if (String(current.providerTaskId || "") !== String(expectedTask?.providerTaskId || "")) return null;
      const result = database.prepare(`
        UPDATE video_generation_tasks
        SET owner = $owner,
            provider = $provider,
            providerTaskId = $providerTaskId,
            model = $model,
            mode = $mode,
            status = $status,
            createdAt = $createdAt,
            updatedAt = $updatedAt,
            retryCount = $retryCount,
            taskJson = $taskJson
        WHERE id = $id
          AND owner = $owner
          AND status = $expectedStatus
          AND updatedAt = $expectedUpdatedAt
          AND taskJson = $expectedTaskJson
      `).run({
        ...toRow(normalized),
        expectedStatus: row.status,
        expectedUpdatedAt: row.updatedAt,
        expectedTaskJson: row.taskJson
      });
      return Number(result.changes || 0) === 1 ? normalized : null;
    },
    async findById(owner, id) {
      const row = requireDb().prepare(`
        SELECT taskJson
        FROM video_generation_tasks
        WHERE owner = ? AND id = ?
        LIMIT 1
      `).get(normalizeOwner(owner), normalizeId(id));
      return row ? rowToTask(row) : null;
    },
    async findByIdAnyOwner(id) {
      const row = requireDb().prepare(`
        SELECT taskJson
        FROM video_generation_tasks
        WHERE id = ?
        LIMIT 1
      `).get(normalizeId(id));
      return row ? rowToTask(row) : null;
    },
    async findByProviderTaskId(provider, providerTaskId) {
      const row = requireDb().prepare(`
        SELECT taskJson
        FROM video_generation_tasks
        WHERE provider = ? AND providerTaskId = ?
        LIMIT 1
      `).get(
        String(provider || "").trim().slice(0, 40),
        String(providerTaskId || "").trim().slice(0, 180)
      );
      return row ? rowToTask(row) : null;
    },
    async bindProviderTaskId(id, providerTaskId, fields = {}) {
      const database = requireDb();
      const normalizedId = normalizeId(id);
      const normalizedProviderTaskId = String(providerTaskId || "").trim().slice(0, 180);
      if (!normalizedProviderTaskId) throw new Error("Provider task id is required");
      const row = database.prepare(`
        SELECT status, updatedAt, providerTaskId, taskJson
        FROM video_generation_tasks
        WHERE id = ?
        LIMIT 1
      `).get(normalizedId);
      const current = row ? rowToTask(row) : null;
      if (!current) return null;
      const expectedAttemptId = String(fields.expectedAttemptId || "").trim();
      if (expectedAttemptId && String(current.attemptId || "") !== expectedAttemptId) return null;
      if (current.providerTaskId) {
        return current.providerTaskId === normalizedProviderTaskId ? current : null;
      }
      const recoverable = current.status === "submitting"
        || (current.status === "failed" && current.phase === "submission_unknown");
      if (!recoverable) return null;
      const { expectedAttemptId: _ignoredExpectedAttemptId, ...updates } = fields;
      const now = new Date().toISOString();
      const bound = normalizeTask({
        ...current,
        ...updates,
        providerTaskId: normalizedProviderTaskId,
        status: String(updates.status || "queued"),
        phase: String(updates.phase || "generating"),
        progress: Number(updates.progress ?? 5),
        error: null,
        updatedAt: now
      });
      const result = database.prepare(`
        UPDATE video_generation_tasks
        SET providerTaskId = ?, status = ?, updatedAt = ?, taskJson = ?
        WHERE id = ? AND providerTaskId IS NULL AND status = ? AND updatedAt = ?
      `).run(
        bound.providerTaskId,
        bound.status,
        bound.updatedAt,
        JSON.stringify(bound),
        normalizedId,
        row.status,
        row.updatedAt
      );
      if (Number(result.changes || 0) === 1) return bound;
      const latest = database.prepare(`
        SELECT taskJson
        FROM video_generation_tasks
        WHERE id = ?
        LIMIT 1
      `).get(normalizedId);
      const task = latest ? rowToTask(latest) : null;
      return task?.providerTaskId === normalizedProviderTaskId ? task : null;
    },
    async listByOwner(owner, { limit = 50, offset = 0 } = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const normalizedLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 50)));
      const normalizedOffset = Math.max(0, Math.floor(Number(offset) || 0));
      const database = requireDb();
      const tasks = database.prepare(`
        SELECT taskJson
        FROM video_generation_tasks
        WHERE owner = ?
        ORDER BY updatedAt DESC, id DESC
        LIMIT ? OFFSET ?
      `).all(normalizedOwner, normalizedLimit, normalizedOffset).map(rowToTask).filter(Boolean);
      const total = Number(database.prepare(`
        SELECT COUNT(*) AS total
        FROM video_generation_tasks
        WHERE owner = ?
      `).get(normalizedOwner)?.total || 0);
      return { tasks, total, limit: normalizedLimit, offset: normalizedOffset };
    },
    async listRecoverable({ limit = 100 } = {}) {
      const normalizedLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 100)));
      return requireDb().prepare(`
        SELECT taskJson
        FROM video_generation_tasks
        WHERE providerTaskId IS NOT NULL AND status IN ('queued', 'running', 'archiving')
        ORDER BY updatedAt ASC, id ASC
        LIMIT ?
      `).all(normalizedLimit).map(rowToTask).filter(Boolean);
    },
    async countActive({ owner = "", excludeId = "" } = {}) {
      const clauses = ["status IN ('submitting', 'queued', 'running', 'archiving')"];
      const params = [];
      if (String(owner || "").trim()) {
        clauses.push("owner = ?");
        params.push(normalizeOwner(owner));
      }
      if (String(excludeId || "").trim()) {
        clauses.push("id != ?");
        params.push(normalizeId(excludeId));
      }
      const row = requireDb().prepare(`
        SELECT COUNT(*) AS total
        FROM video_generation_tasks
        WHERE ${clauses.join(" AND ")}
      `).get(...params);
      return Number(row?.total || 0);
    },
    async expireStaleSubmitting({ olderThanMs = 10 * 60 * 1000, limit = 100 } = {}) {
      const database = requireDb();
      const cutoff = new Date(Date.now() - Math.max(60_000, Number(olderThanMs) || 0)).toISOString();
      const normalizedLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 100)));
      const rows = database.prepare(`
        SELECT id, updatedAt, taskJson
        FROM video_generation_tasks
        WHERE status = 'submitting' AND updatedAt <= ?
        ORDER BY updatedAt ASC, id ASC
        LIMIT ?
      `).all(cutoff, normalizedLimit);
      const expired = [];
      for (const row of rows) {
        const task = rowToTask(row);
        if (!task) continue;
        const now = new Date().toISOString();
        const failed = normalizeTask({
          ...task,
          status: "failed",
          phase: "submission_unknown",
          progress: 0,
          error: {
            code: "submission_interrupted",
            message: "视频任务提交被服务重启中断，请稍后重试"
          },
          updatedAt: now
        });
        const result = database.prepare(`
          UPDATE video_generation_tasks
          SET status = ?, updatedAt = ?, taskJson = ?
          WHERE id = ? AND status = 'submitting' AND updatedAt = ?
        `).run(
          failed.status,
          failed.updatedAt,
          JSON.stringify(failed),
          row.id,
          row.updatedAt
        );
        if (Number(result.changes || 0) === 1) expired.push(failed);
      }
      return expired;
    },
    async updateIfActive(task) {
      const normalized = normalizeTask(task);
      if (!normalized.providerTaskId) {
        throw new Error("Active video generation update requires providerTaskId");
      }
      const result = requireDb().prepare(`
        UPDATE video_generation_tasks
        SET owner = $owner,
            provider = $provider,
            providerTaskId = $providerTaskId,
            model = $model,
            mode = $mode,
            status = $status,
            createdAt = $createdAt,
            updatedAt = $updatedAt,
            retryCount = $retryCount,
            taskJson = $taskJson
        WHERE id = $id
          AND provider = $provider
          AND providerTaskId = $providerTaskId
          AND status IN ('queued', 'running', 'archiving')
      `).run(toRow(normalized));
      return Number(result.changes || 0) === 1 ? normalized : null;
    },
    async claimForArchiving(id, { leaseMs = 30 * 60 * 1000 } = {}) {
      const database = requireDb();
      const normalizedId = normalizeId(id);
      const row = database.prepare(`
        SELECT status, updatedAt, taskJson
        FROM video_generation_tasks
        WHERE id = ?
        LIMIT 1
      `).get(normalizedId);
      const task = row ? rowToTask(row) : null;
      if (!task || !["queued", "running", "archiving"].includes(task.status)) return null;
      if (task.status === "archiving") {
        const updatedAt = Date.parse(task.updatedAt || row.updatedAt || "");
        if (Number.isFinite(updatedAt) && updatedAt > Date.now() - Math.max(30_000, Number(leaseMs) || 0)) {
          return null;
        }
      }
      const now = new Date().toISOString();
      const claimed = normalizeTask({
        ...task,
        status: "archiving",
        phase: "archiving",
        progress: Math.max(96, Number(task.progress || 0)),
        updatedAt: now
      });
      const result = database.prepare(`
        UPDATE video_generation_tasks
        SET status = ?, updatedAt = ?, taskJson = ?
        WHERE id = ? AND status = ? AND updatedAt = ?
      `).run(
        claimed.status,
        claimed.updatedAt,
        JSON.stringify(claimed),
        normalizedId,
        row.status,
        row.updatedAt
      );
      return Number(result.changes || 0) === 1 ? claimed : null;
    },
    async deleteById(owner, id) {
      const result = requireDb().prepare(`
        DELETE FROM video_generation_tasks
        WHERE owner = ? AND id = ?
      `).run(normalizeOwner(owner), normalizeId(id));
      return Number(result.changes || 0);
    },
    close() {
      try {
        db?.close();
      } catch (error) {
        logger.warn?.(`Failed to close video generation store: ${error.message}`);
      } finally {
        db = null;
      }
    }
  };
}

function normalizeOwner(value) {
  const owner = String(value || "").trim();
  if (!owner) throw new Error("Video generation task requires owner");
  return owner.slice(0, 80);
}

function normalizeId(value) {
  const id = String(value || "").trim();
  if (!id) throw new Error("Video generation task requires id");
  return id.slice(0, 120);
}

function normalizeTask(task = {}) {
  const now = new Date().toISOString();
  const status = String(task.status || "queued").trim().toLowerCase();
  if (!VIDEO_GENERATION_STATUSES.has(status)) {
    throw new Error(`Unsupported video generation status: ${status}`);
  }
  const provider = String(task.provider || "ark").trim().toLowerCase().slice(0, 40);
  const providerTaskId = String(task.providerTaskId || "").trim().slice(0, 180) || null;
  const model = String(task.model || "").trim().slice(0, 120);
  const mode = String(task.mode || "text").trim().toLowerCase().slice(0, 40);
  if (!model) throw new Error("Video generation task requires model");
  return {
    ...task,
    id: normalizeId(task.id),
    owner: normalizeOwner(task.owner),
    provider,
    providerTaskId,
    model,
    mode,
    status,
    prompt: String(task.prompt || "").slice(0, 12000),
    retryCount: Math.max(0, Math.floor(Number(task.retryCount) || 0)),
    createdAt: task.createdAt || now,
    updatedAt: task.updatedAt || now,
    inputs: Array.isArray(task.inputs) ? task.inputs : [],
    outputs: Array.isArray(task.outputs) ? task.outputs : [],
    params: task.params && typeof task.params === "object" ? task.params : {},
    error: task.error && typeof task.error === "object" ? task.error : null
  };
}

function toRow(task) {
  return {
    id: task.id,
    owner: task.owner,
    provider: task.provider,
    providerTaskId: task.providerTaskId,
    model: task.model,
    mode: task.mode,
    status: task.status,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    retryCount: task.retryCount,
    taskJson: JSON.stringify(task)
  };
}

function rowToTask(row) {
  try {
    return JSON.parse(row.taskJson);
  } catch {
    return null;
  }
}

export {
  VIDEO_GENERATION_STATUSES,
  createVideoGenerationStore,
  normalizeTask as normalizeVideoGenerationTask
};
