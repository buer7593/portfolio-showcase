import { sha256Canonical } from "./fusion-contracts.js";

const FUSION_TASK_STORE_SCHEMA_VERSION = 1;

function createFusionTaskStore({ database, now = () => new Date() } = {}) {
  if (!database || typeof database.prepare !== "function" || typeof database.exec !== "function") {
    throw storeError(500, "fusion task store requires an initialized SQLite database", "MANDRAMA_TASK_STORE_DATABASE_REQUIRED");
  }

  return Object.freeze({
    init() {
      database.exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;

        CREATE TABLE IF NOT EXISTS mandrama_fusion_task_states (
          owner TEXT NOT NULL,
          projectId TEXT NOT NULL,
          revision INTEGER NOT NULL,
          stateJson TEXT NOT NULL,
          stateSha256 TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          PRIMARY KEY (owner, projectId),
          FOREIGN KEY (owner, projectId) REFERENCES mandrama_projects(owner, id) ON DELETE RESTRICT,
          CHECK (revision >= 0),
          CHECK (length(stateSha256) = 64),
          CHECK (json_valid(stateJson))
        );

        CREATE TABLE IF NOT EXISTS mandrama_fusion_task_events (
          owner TEXT NOT NULL,
          projectId TEXT NOT NULL,
          sequence INTEGER NOT NULL,
          eventId TEXT NOT NULL,
          eventType TEXT NOT NULL,
          occurredAt TEXT NOT NULL,
          payloadSha256 TEXT NOT NULL,
          eventSha256 TEXT NOT NULL,
          eventJson TEXT NOT NULL,
          PRIMARY KEY (owner, projectId, sequence),
          UNIQUE (owner, projectId, eventId),
          FOREIGN KEY (owner, projectId) REFERENCES mandrama_fusion_task_states(owner, projectId) ON DELETE RESTRICT,
          CHECK (sequence > 0),
          CHECK (length(payloadSha256) = 64),
          CHECK (length(eventSha256) = 64),
          CHECK (json_valid(eventJson))
        );

        CREATE INDEX IF NOT EXISTS idx_mandrama_fusion_task_events_cursor
          ON mandrama_fusion_task_events(owner, projectId, sequence);

        CREATE TRIGGER IF NOT EXISTS trg_mandrama_fusion_task_events_no_update
        BEFORE UPDATE ON mandrama_fusion_task_events
        BEGIN
          SELECT RAISE(ABORT, 'mandrama fusion task events are append-only');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_mandrama_fusion_task_events_no_delete
        BEFORE DELETE ON mandrama_fusion_task_events
        BEGIN
          SELECT RAISE(ABORT, 'mandrama fusion task events are append-only');
        END;
      `);
      return Object.freeze({ schemaVersion: FUSION_TASK_STORE_SCHEMA_VERSION });
    },

    save(owner, projectId, state, { expectedRevision } = {}) {
      const identity = normalizeIdentity(owner, projectId);
      const normalizedExpectedRevision = nonNegativeInteger(expectedRevision, "expectedRevision");
      const normalizedState = validateFusionTaskState(state);
      assertStateProjectScope(normalizedState, identity.projectId);
      const stateJson = JSON.stringify(normalizedState);
      const stateSha256 = sha256Canonical(normalizedState);
      const timestamp = strictTimestamp(now());

      database.exec("BEGIN IMMEDIATE");
      try {
        assertProjectExists(database, identity);
        const persisted = selectStateRow(database, identity);
        const currentRevision = persisted ? Number(persisted.revision) : 0;

        if (persisted && persisted.stateSha256 === stateSha256 && currentRevision === normalizedState.revision) {
          assertPersistedEventPrefix(database, identity, normalizedState.events, currentRevision);
          database.exec("COMMIT");
          return Object.freeze({
            saved: false,
            idempotent: true,
            revision: currentRevision,
            stateSha256,
            appendedEvents: 0
          });
        }
        if (currentRevision !== normalizedExpectedRevision) {
          throw storeError(409, `fusion task revision conflict: expected ${normalizedExpectedRevision}, current ${currentRevision}`, "MANDRAMA_TASK_STORE_CAS_CONFLICT");
        }
        if (normalizedState.revision < currentRevision) {
          throw storeError(409, "fusion task state revision cannot move backward", "MANDRAMA_TASK_STORE_REVISION_REGRESSION");
        }
        if (normalizedState.revision === currentRevision && persisted) {
          throw storeError(409, "fusion task state changed without a new append-only event", "MANDRAMA_TASK_STORE_SAME_REVISION_MUTATION");
        }

        assertPersistedEventPrefix(database, identity, normalizedState.events, currentRevision);
        if (!persisted) {
          if (normalizedState.revision === 0) {
            database.prepare(`
              INSERT INTO mandrama_fusion_task_states(
                owner, projectId, revision, stateJson, stateSha256, createdAt, updatedAt
              ) VALUES (?, ?, 0, ?, ?, ?, ?)
            `).run(identity.owner, identity.projectId, stateJson, stateSha256, timestamp, timestamp);
            database.exec("COMMIT");
            return Object.freeze({
              saved: true,
              idempotent: false,
              revision: 0,
              stateSha256,
              appendedEvents: 0
            });
          }
          database.prepare(`
            INSERT INTO mandrama_fusion_task_states(
              owner, projectId, revision, stateJson, stateSha256, createdAt, updatedAt
            ) VALUES (?, ?, 0, ?, ?, ?, ?)
          `).run(
            identity.owner,
            identity.projectId,
            JSON.stringify(emptyPersistedEnvelope(normalizedState)),
            sha256Canonical(emptyPersistedEnvelope(normalizedState)),
            timestamp,
            timestamp
          );
        }

        const appendEvent = database.prepare(`
          INSERT INTO mandrama_fusion_task_events(
            owner, projectId, sequence, eventId, eventType, occurredAt,
            payloadSha256, eventSha256, eventJson
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const newEvents = normalizedState.events.slice(currentRevision);
        for (const event of newEvents) {
          appendEvent.run(
            identity.owner,
            identity.projectId,
            event.sequence,
            event.id,
            event.type,
            event.at,
            event.payloadSha256,
            sha256Canonical(event),
            JSON.stringify(event)
          );
        }

        const update = database.prepare(`
          UPDATE mandrama_fusion_task_states
          SET revision = ?, stateJson = ?, stateSha256 = ?, updatedAt = ?
          WHERE owner = ? AND projectId = ? AND revision = ?
        `).run(
          normalizedState.revision,
          stateJson,
          stateSha256,
          timestamp,
          identity.owner,
          identity.projectId,
          currentRevision
        );
        if (Number(update.changes) !== 1) {
          throw storeError(409, "fusion task compare-and-swap lost the write race", "MANDRAMA_TASK_STORE_CAS_CONFLICT");
        }
        database.exec("COMMIT");
        return Object.freeze({
          saved: true,
          idempotent: false,
          revision: normalizedState.revision,
          stateSha256,
          appendedEvents: newEvents.length
        });
      } catch (error) {
        rollbackQuietly(database);
        throw normalizeSqliteError(error);
      }
    },

    read(owner, projectId) {
      const identity = normalizeIdentity(owner, projectId);
      assertProjectExists(database, identity);
      const row = selectStateRow(database, identity);
      if (!row) return null;
      const state = parseJsonStrict(row.stateJson, "persisted fusion task state");
      if (sha256Canonical(state) !== row.stateSha256) {
        throw storeError(500, "persisted fusion task state hash mismatch", "MANDRAMA_TASK_STORE_STATE_CORRUPT");
      }
      const normalized = validateFusionTaskState(state);
      assertStateProjectScope(normalized, identity.projectId);
      if (normalized.revision !== Number(row.revision)) {
        throw storeError(500, "persisted fusion task revision mismatch", "MANDRAMA_TASK_STORE_STATE_CORRUPT");
      }
      assertPersistedEventPrefix(database, identity, normalized.events, normalized.revision);
      return deepFreeze(normalized);
    },

    listEvents(owner, projectId, { afterSequence = 0, limit = 100 } = {}) {
      const identity = normalizeIdentity(owner, projectId);
      assertProjectExists(database, identity);
      const cursor = nonNegativeInteger(afterSequence, "afterSequence");
      const boundedLimit = boundedInteger(limit, 1, 1_000, "limit");
      return database.prepare(`
        SELECT sequence, eventSha256, eventJson
        FROM mandrama_fusion_task_events
        WHERE owner = ? AND projectId = ? AND sequence > ?
        ORDER BY sequence
        LIMIT ?
      `).all(identity.owner, identity.projectId, cursor, boundedLimit).map((row) => {
        const event = parseJsonStrict(row.eventJson, "persisted fusion task event");
        if (sha256Canonical(event) !== row.eventSha256 || Number(row.sequence) !== event.sequence) {
          throw storeError(500, "persisted fusion task event hash mismatch", "MANDRAMA_TASK_STORE_EVENT_CORRUPT");
        }
        return deepFreeze(event);
      });
    }
  });
}

function validateFusionTaskState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw storeError(400, "fusion task state must be an object", "MANDRAMA_TASK_STORE_STATE_INVALID");
  }
  if (value.schemaVersion !== 1) {
    throw storeError(400, "unsupported fusion task state schema", "MANDRAMA_TASK_STORE_STATE_INVALID");
  }
  const revision = nonNegativeInteger(value.revision, "state.revision");
  if (!Array.isArray(value.events) || value.events.length !== revision) {
    throw storeError(400, "fusion task revision must equal its append-only event count", "MANDRAMA_TASK_STORE_STATE_INVALID");
  }
  for (const key of [
    "tasks", "callbacks", "mediaArchives", "candidates", "shortlistFacts", "finalTakeFacts",
    "acceptanceFacts", "continuityLedger", "costs"
  ]) {
    if (!Array.isArray(value[key])) {
      throw storeError(400, `state.${key} must be an array`, "MANDRAMA_TASK_STORE_STATE_INVALID");
    }
  }
  if (!value.metrics || typeof value.metrics !== "object" || Array.isArray(value.metrics)) {
    throw storeError(400, "state.metrics must be an object", "MANDRAMA_TASK_STORE_STATE_INVALID");
  }
  nonNegativeInteger(value.metrics.paidSubmissions, "state.metrics.paidSubmissions");
  const eventIds = new Set();
  value.events.forEach((event, index) => {
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      throw storeError(400, `state.events[${index}] must be an object`, "MANDRAMA_TASK_STORE_STATE_INVALID");
    }
    if (event.sequence !== index + 1) {
      throw storeError(400, "fusion task event sequences must be contiguous", "MANDRAMA_TASK_STORE_STATE_INVALID");
    }
    const eventId = requiredId(event.id, `state.events[${index}].id`);
    if (eventIds.has(eventId)) {
      throw storeError(400, `duplicate fusion task event id: ${eventId}`, "MANDRAMA_TASK_STORE_STATE_INVALID");
    }
    eventIds.add(eventId);
    requiredText(event.type, `state.events[${index}].type`, 200);
    strictTimestamp(event.at);
    const payloadSha256 = requiredSha256(event.payloadSha256, `state.events[${index}].payloadSha256`);
    if (sha256Canonical(event.payload) !== payloadSha256) {
      throw storeError(400, `fusion task event payload hash mismatch at sequence ${event.sequence}`, "MANDRAMA_TASK_STORE_STATE_INVALID");
    }
  });
  assertJsonRoundTrip(value);
  return structuredClone(value);
}

function assertPersistedEventPrefix(database, identity, events, count) {
  const rows = database.prepare(`
    SELECT sequence, eventId, eventSha256, eventJson
    FROM mandrama_fusion_task_events
    WHERE owner = ? AND projectId = ?
    ORDER BY sequence
  `).all(identity.owner, identity.projectId);
  if (rows.length !== count) {
    throw storeError(500, "persisted fusion task event sequence has gaps", "MANDRAMA_TASK_STORE_EVENT_CORRUPT");
  }
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const expected = events[index];
    const persistedEvent = parseJsonStrict(row.eventJson, "persisted fusion task event");
    if (
      Number(row.sequence) !== index + 1
      || row.eventId !== expected.id
      || row.eventSha256 !== sha256Canonical(expected)
      || row.eventSha256 !== sha256Canonical(persistedEvent)
    ) {
      throw storeError(409, "persisted event prefix differs from the proposed state", "MANDRAMA_TASK_STORE_EVENT_DIVERGED");
    }
  }
}

function assertStateProjectScope(state, projectId) {
  const foreignTask = state.tasks.find((task) => task?.projectId !== projectId);
  if (foreignTask) {
    throw storeError(
      400,
      "fusion task state contains a task from another project",
      "MANDRAMA_TASK_STORE_PROJECT_SCOPE_MISMATCH"
    );
  }
}

function emptyPersistedEnvelope(state) {
  const empty = structuredClone(state);
  empty.revision = 0;
  empty.tasks = [];
  empty.callbacks = [];
  empty.mediaArchives = [];
  empty.candidates = [];
  empty.shortlistFacts = [];
  empty.finalTakeFacts = [];
  empty.acceptanceFacts = [];
  empty.continuityLedger = [];
  empty.costs = [];
  empty.metrics = { paidSubmissions: 0 };
  empty.events = [];
  return empty;
}

function selectStateRow(database, identity) {
  return database.prepare(`
    SELECT revision, stateJson, stateSha256, createdAt, updatedAt
    FROM mandrama_fusion_task_states
    WHERE owner = ? AND projectId = ?
    LIMIT 1
  `).get(identity.owner, identity.projectId);
}

function assertProjectExists(database, identity) {
  let row;
  try {
    row = database.prepare(`
      SELECT 1 FROM mandrama_projects WHERE owner = ? AND id = ? LIMIT 1
    `).get(identity.owner, identity.projectId);
  } catch (error) {
    throw storeError(500, "mandrama project registry is unavailable", "MANDRAMA_TASK_STORE_PROJECT_REGISTRY_REQUIRED", error);
  }
  if (!row) {
    throw storeError(404, "mandrama project not found or access denied", "MANDRAMA_TASK_STORE_PROJECT_NOT_FOUND");
  }
}

function normalizeIdentity(owner, projectId) {
  const normalizedOwner = String(owner || "").trim();
  const normalizedProjectId = String(projectId || "").trim();
  if (!normalizedOwner || normalizedOwner.length > 160) {
    throw storeError(400, "owner is invalid", "MANDRAMA_TASK_STORE_OWNER_INVALID");
  }
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(normalizedProjectId)) {
    throw storeError(400, "projectId is invalid", "MANDRAMA_TASK_STORE_PROJECT_ID_INVALID");
  }
  return { owner: normalizedOwner, projectId: normalizedProjectId };
}

function assertJsonRoundTrip(value) {
  let serialized;
  try {
    serialized = JSON.stringify(value);
  } catch (error) {
    throw storeError(400, "fusion task state must be JSON serializable", "MANDRAMA_TASK_STORE_STATE_INVALID", error);
  }
  if (serialized == null) {
    throw storeError(400, "fusion task state must be JSON serializable", "MANDRAMA_TASK_STORE_STATE_INVALID");
  }
  const roundTrip = JSON.parse(serialized);
  if (sha256Canonical(roundTrip) !== sha256Canonical(value)) {
    throw storeError(400, "fusion task state changes during JSON serialization", "MANDRAMA_TASK_STORE_STATE_INVALID");
  }
}

function parseJsonStrict(value, label) {
  try {
    return JSON.parse(value);
  } catch (error) {
    throw storeError(500, `${label} is invalid JSON`, "MANDRAMA_TASK_STORE_JSON_CORRUPT", error);
  }
}

function rollbackQuietly(database) {
  try {
    if (database.inTransaction) database.exec("ROLLBACK");
  } catch {
    // Preserve the original transaction failure.
  }
}

function normalizeSqliteError(error) {
  if (error?.code?.startsWith?.("MANDRAMA_")) return error;
  if (String(error?.message || "").includes("append-only")) {
    return storeError(409, "fusion task events are append-only", "MANDRAMA_TASK_STORE_EVENT_IMMUTABLE", error);
  }
  return error;
}

function strictTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw storeError(400, "timestamp is invalid", "MANDRAMA_TASK_STORE_TIMESTAMP_INVALID");
  }
  return date.toISOString();
}

function requiredId(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(normalized)) {
    throw storeError(400, `${label} is invalid`, "MANDRAMA_TASK_STORE_STATE_INVALID");
  }
  return normalized;
}

function requiredSha256(value, label) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) {
    throw storeError(400, `${label} must be SHA-256`, "MANDRAMA_TASK_STORE_STATE_INVALID");
  }
  return normalized;
}

function requiredText(value, label, maxLength) {
  const normalized = String(value || "").trim();
  if (!normalized) throw storeError(400, `${label} is required`, "MANDRAMA_TASK_STORE_STATE_INVALID");
  if (normalized.length > maxLength) {
    throw storeError(400, `${label} exceeds ${maxLength} characters`, "MANDRAMA_TASK_STORE_STATE_INVALID");
  }
  return normalized;
}

function nonNegativeInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) {
    throw storeError(400, `${label} must be a non-negative integer`, "MANDRAMA_TASK_STORE_REVISION_INVALID");
  }
  return number;
}

function boundedInteger(value, minimum, maximum, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) {
    throw storeError(400, `${label} must be from ${minimum} to ${maximum}`, "MANDRAMA_TASK_STORE_LIMIT_INVALID");
  }
  return number;
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  Object.values(value).forEach(deepFreeze);
  return value;
}

function storeError(statusCode, message, code, cause) {
  const error = new Error(message, cause ? { cause } : undefined);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

export {
  FUSION_TASK_STORE_SCHEMA_VERSION,
  createFusionTaskStore
};
