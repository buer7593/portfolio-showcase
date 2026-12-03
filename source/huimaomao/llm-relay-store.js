import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { DatabaseSync } from "./sqlite.js";

const LLM_RELAY_PURPOSES = Object.freeze([
  "prompt_optimization",
  "requirement_analysis",
  "character_design",
  "character_reference",
  "story_workflow"
]);
const LLM_RELAY_TABLES = Object.freeze([
  "llm_relay_profiles",
  "llm_relay_profile_revisions",
  "llm_relay_routes",
  "llm_relay_task_bindings",
  "llm_relay_audit_events",
  "llm_relay_meta"
]);
const LEGACY_IMPORT_META_KEY = "legacy_import_v1";

class LlmRelayRevisionConflictError extends Error {
  constructor(subject, expectedRevision, actualRevision) {
    super(`${subject} revision conflict: expected ${expectedRevision}, actual ${actualRevision}`);
    this.name = "LlmRelayRevisionConflictError";
    this.code = "LLM_RELAY_REVISION_CONFLICT";
    this.statusCode = 409;
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}

function createLlmRelayStore({
  dbPath,
  database = null,
  now = () => new Date(),
  idFactory = () => randomUUID(),
  encryptProfile = null,
  decryptProfile = null,
  crypto = null
} = {}) {
  if (!dbPath && !database) throw new Error("LLM relay store requires dbPath or database");
  let db = database;
  let ownsDatabase = !database;
  let initialized = false;
  const encrypt = encryptProfile || crypto?.encryptProfile || crypto?.encrypt || null;
  const decrypt = decryptProfile || crypto?.decryptProfile || crypto?.decrypt || null;

  function requireDb() {
    if (!db || !initialized) throw new Error("LLM relay store is not initialized");
    return db;
  }

  function timestamp() {
    const value = typeof now === "function" ? now() : now;
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) throw new Error("Invalid LLM relay timestamp");
    return date.toISOString();
  }

  function transaction(callback) {
    const current = requireDb();
    current.exec("BEGIN IMMEDIATE");
    try {
      const result = callback(current);
      current.exec("COMMIT");
      return result;
    } catch (error) {
      try { current.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }

  async function encryptApiKey(profile, revision) {
    if (!profile.apiKey) return { envelope: null, fingerprint: null };
    if (!encrypt) throw new Error("LLM relay profile encryption is not configured");
    const result = await encryptedProfileResult(encrypt, profile, revision);
    return normalizeEncryptedResult(result, profile.apiKey);
  }

  async function initialize(options = {}) {
    if (!db) {
      if (dbPath !== ":memory:") await mkdir(path.dirname(path.resolve(dbPath)), { recursive: true });
      db = new DatabaseSync(dbPath);
      ownsDatabase = true;
    }
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    db.pragma("foreign_keys = ON");
    createSchema(db);
    initialized = true;
    const legacyConfig = options?.legacyConfig ?? options?.legacy ?? null;
    return importLegacy(legacyConfig);
  }

  async function importLegacy(legacyConfig = null) {
    const current = requireDb();
    const existing = current.prepare("SELECT value FROM llm_relay_meta WHERE key = ?")
      .get(LEGACY_IMPORT_META_KEY);
    if (existing) return { imported: false, reason: "already_imported", ...migrationSummary(current) };

    const profiles = normalizeLegacyProfiles(legacyConfig);
    const defaultProfileId = requiredId(
      legacyConfig?.defaultProfileId || profiles[0]?.id,
      "defaultProfileId"
    );
    if (!profiles.some((profile) => profile.id === defaultProfileId)) {
      throw new Error(`Default LLM relay profile ${defaultProfileId} was not provided`);
    }
    const prepared = [];
    for (const profile of profiles) {
      prepared.push({
        profile,
        secret: await encryptApiKey(profile, 1)
      });
    }
    const importedAt = timestamp();
    return transaction((databaseHandle) => {
      const checked = databaseHandle.prepare("SELECT value FROM llm_relay_meta WHERE key = ?")
        .get(LEGACY_IMPORT_META_KEY);
      if (checked) return { imported: false, reason: "already_imported", ...migrationSummary(databaseHandle) };
      for (const item of prepared) insertImportedProfile(databaseHandle, item.profile, item.secret, importedAt);
      for (const purposeId of LLM_RELAY_PURPOSES) {
        databaseHandle.prepare(`
          INSERT OR IGNORE INTO llm_relay_routes (
            purposeId, primaryProfileId, backupProfileId, revision, createdAt, updatedAt
          ) VALUES (?, ?, NULL, 1, ?, ?)
        `).run(purposeId, defaultProfileId, importedAt, importedAt);
      }
      appendAudit(databaseHandle, {
        idFactory,
        eventType: "legacy_imported",
        actor: "migration",
        details: {
          importedProfileIds: prepared.map((item) => item.profile.id),
          ignoredLegacyRoutes: Boolean(legacyConfig?.routes),
          defaultRouteProfileId: defaultProfileId
        },
        createdAt: importedAt
      });
      databaseHandle.prepare("INSERT INTO llm_relay_meta (key, value, updatedAt) VALUES (?, ?, ?)")
        .run(LEGACY_IMPORT_META_KEY, JSON.stringify({ version: 1, importedAt }), importedAt);
      return { imported: true, ...migrationSummary(databaseHandle) };
    });
  }

  async function saveDraft(input, options = {}) {
    const candidateInput = input?.id || input?.profileId
      ? input
      : { ...input, id: `relay-${randomUUID()}` };
    const profile = normalizeProfileInput(candidateInput);
    const expectedRevision = requiredRevision(options.expectedRevision ?? input?.expectedRevision);
    const existing = requireDb().prepare("SELECT * FROM llm_relay_profiles WHERE id = ?").get(profile.id);
    assertRevision(`profile ${profile.id}`, expectedRevision, Number(existing?.revision || 0));
    const nextRevision = expectedRevision + 1;
    const inherited = existing
      ? requireDb().prepare(`
          SELECT apiKeyEnvelope, apiKeyFingerprint
          FROM llm_relay_profile_revisions
          WHERE profileId = ? AND revision = ?
        `).get(profile.id, existing.revision)
      : null;
    const secret = profile.apiKeyProvided
      ? await encryptApiKey(profile, nextRevision)
      : normalizeStoredSecret(inherited);
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      const latest = databaseHandle.prepare("SELECT * FROM llm_relay_profiles WHERE id = ?").get(profile.id);
      assertRevision(`profile ${profile.id}`, expectedRevision, Number(latest?.revision || 0));
      const merged = mergeProfile(profile, latest);
      databaseHandle.prepare(`
        INSERT INTO llm_relay_profiles (
          id, providerKey, displayName, baseUrl, enabled, modelMapJson, state,
          revision, appliedRevision, archivedAt, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, NULL, NULL, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          providerKey = excluded.providerKey,
          displayName = excluded.displayName,
          baseUrl = excluded.baseUrl,
          enabled = excluded.enabled,
          modelMapJson = excluded.modelMapJson,
          state = 'draft',
          revision = excluded.revision,
          archivedAt = NULL,
          updatedAt = excluded.updatedAt
      `).run(
        merged.id, merged.providerKey, merged.displayName, merged.baseUrl,
        merged.enabled ? 1 : 0, JSON.stringify(merged.modelMap), nextRevision,
        latest?.createdAt || createdAt, createdAt
      );
      insertProfileRevision(databaseHandle, merged, nextRevision, "draft", secret, options.actor, createdAt);
      appendAudit(databaseHandle, {
        idFactory,
        eventType: "profile_draft_saved",
        profileId: merged.id,
        profileRevision: nextRevision,
        actor: options.actor,
        details: { previousRevision: expectedRevision },
        createdAt
      });
      return readProfile(databaseHandle, merged.id);
    });
  }

  async function applyProfile(profileId, options = {}) {
    const id = requiredId(profileId, "profileId");
    const expectedRevision = requiredRevision(options.expectedRevision);
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      const current = databaseHandle.prepare("SELECT * FROM llm_relay_profiles WHERE id = ?").get(id);
      if (!current) throw missingError(`LLM relay profile ${id} was not found`);
      assertRevision(`profile ${id}`, expectedRevision, Number(current.revision));
      const source = databaseHandle.prepare(`
        SELECT * FROM llm_relay_profile_revisions WHERE profileId = ? AND revision = ?
      `).get(id, current.revision);
      if (!source) throw new Error(`LLM relay profile ${id} revision ${current.revision} is missing`);
      const nextRevision = expectedRevision + 1;
      databaseHandle.prepare(`
        UPDATE llm_relay_profiles
        SET state = 'active', revision = ?, appliedRevision = ?, archivedAt = NULL, updatedAt = ?
        WHERE id = ?
      `).run(nextRevision, nextRevision, createdAt, id);
      copyProfileRevision(databaseHandle, source, nextRevision, "applied", options.actor, createdAt);
      const requestedRoutes = normalizeApplyRoutes(options.routes ?? options.purposeIds, id);
      for (const route of requestedRoutes) {
        updateRouteSync(databaseHandle, route.purposeId, route, {
          expectedRevision: options.routeExpectedRevisions?.[route.purposeId],
          actor: options.actor,
          createdAt,
          idFactory
        });
      }
      appendAudit(databaseHandle, {
        idFactory,
        eventType: "profile_applied",
        profileId: id,
        profileRevision: nextRevision,
        actor: options.actor,
        details: { previousRevision: expectedRevision, routedPurposes: requestedRoutes.map((route) => route.purposeId) },
        createdAt
      });
      return readProfile(databaseHandle, id);
    });
  }

  async function archiveProfile(profileId, options = {}) {
    const id = requiredId(profileId, "profileId");
    const expectedRevision = requiredRevision(options.expectedRevision);
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      const current = databaseHandle.prepare("SELECT * FROM llm_relay_profiles WHERE id = ?").get(id);
      if (!current) throw missingError(`LLM relay profile ${id} was not found`);
      assertRevision(`profile ${id}`, expectedRevision, Number(current.revision));
      const routed = databaseHandle.prepare(`
        SELECT purposeId FROM llm_relay_routes
        WHERE primaryProfileId = ? OR backupProfileId = ?
        ORDER BY purposeId
      `).all(id, id);
      if (routed.length) {
        const error = new Error(`LLM relay profile ${id} is still routed by ${routed.map((row) => row.purposeId).join(", ")}`);
        error.code = "LLM_RELAY_PROFILE_IN_USE";
        error.statusCode = 409;
        throw error;
      }
      const source = databaseHandle.prepare(`
        SELECT * FROM llm_relay_profile_revisions WHERE profileId = ? AND revision = ?
      `).get(id, current.revision);
      const nextRevision = expectedRevision + 1;
      databaseHandle.prepare(`
        UPDATE llm_relay_profiles
        SET state = 'archived', enabled = 0, revision = ?, archivedAt = ?, updatedAt = ?
        WHERE id = ?
      `).run(nextRevision, createdAt, createdAt, id);
      copyProfileRevision(databaseHandle, { ...source, enabled: 0 }, nextRevision, "archived", options.actor, createdAt);
      appendAudit(databaseHandle, {
        idFactory,
        eventType: "profile_archived",
        profileId: id,
        profileRevision: nextRevision,
        actor: options.actor,
        details: { previousRevision: expectedRevision },
        createdAt
      });
      return readProfile(databaseHandle, id);
    });
  }

  async function listProfiles(options = {}) {
    const includeArchived = Boolean(options.includeArchived);
    const rows = requireDb().prepare(`
      SELECT profile.*,
        EXISTS (
          SELECT 1 FROM llm_relay_profile_revisions AS revision
          WHERE revision.profileId = profile.id
            AND revision.revision = profile.revision
            AND revision.apiKeyEnvelope IS NOT NULL
        ) AS apiKeyConfigured,
        (
          SELECT revision.apiKeyFingerprint FROM llm_relay_profile_revisions AS revision
          WHERE revision.profileId = profile.id AND revision.revision = profile.revision
        ) AS apiKeyFingerprint
      FROM llm_relay_profiles AS profile
      ${includeArchived ? "" : "WHERE state <> 'archived'"}
      ORDER BY displayName COLLATE NOCASE, id
    `).all();
    return rows.map(publicProfile);
  }

  async function getProfile(profileId) {
    return readProfile(requireDb(), requiredId(profileId, "profileId"));
  }

  async function resolveProfileRevision(profileId, revision = null) {
    const id = requiredId(profileId, "profileId");
    const profile = requireDb().prepare("SELECT * FROM llm_relay_profiles WHERE id = ?").get(id);
    if (!profile) return null;
    const resolvedRevision = revision == null ? Number(profile.appliedRevision || 0) : requiredPositiveRevision(revision);
    if (!resolvedRevision) return null;
    const row = requireDb().prepare(`
      SELECT * FROM llm_relay_profile_revisions WHERE profileId = ? AND revision = ?
    `).get(id, resolvedRevision);
    if (!row) return null;
    const result = publicRevision(row);
    if (!row.apiKeyEnvelope) return { ...result, apiKey: "" };
    if (!decrypt) throw new Error("LLM relay profile decryption is not configured");
    const decrypted = await decrypt({
      ...result,
      envelope: parseJson(row.apiKeyEnvelope, row.apiKeyEnvelope),
      fingerprint: row.apiKeyFingerprint || null
    }, { profileId: id, revision: resolvedRevision });
    const apiKey = typeof decrypted === "string" ? decrypted : String(decrypted?.apiKey || decrypted?.plaintext || "");
    if (!apiKey) throw new Error(`LLM relay profile ${id} revision ${resolvedRevision} decrypted without apiKey`);
    return { ...result, apiKey };
  }

  async function getRoutes() {
    return requireDb().prepare("SELECT * FROM llm_relay_routes")
      .all()
      .map(publicRoute)
      .sort((left, right) => LLM_RELAY_PURPOSES.indexOf(left.purposeId) - LLM_RELAY_PURPOSES.indexOf(right.purposeId));
  }

  async function updateRoute(purposeId, input = {}, options = {}) {
    const route = typeof input === "string"
      ? { primaryProfileId: input, backupProfileId: options.backupProfileId }
      : { ...input };
    if (options.expectedRevision == null && route.expectedRevision != null) {
      options = { ...options, expectedRevision: route.expectedRevision };
    }
    const createdAt = timestamp();
    return transaction((databaseHandle) => updateRouteSync(databaseHandle, purposeId, route, {
      expectedRevision: options.expectedRevision,
      actor: options.actor,
      createdAt,
      idFactory
    }));
  }

  async function bindTask(taskId, purposeId, options = {}) {
    const id = requiredId(taskId, "taskId", 200);
    const normalizedPurposeId = normalizePurposeId(purposeId);
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      const existing = databaseHandle.prepare("SELECT * FROM llm_relay_task_bindings WHERE taskId = ?").get(id);
      const route = databaseHandle.prepare("SELECT * FROM llm_relay_routes WHERE purposeId = ?").get(normalizedPurposeId);
      if (!route) throw missingError(`LLM relay route ${normalizedPurposeId} was not found`);
      const routeRevision = options.routeRevision == null ? Number(route.revision) : requiredPositiveRevision(options.routeRevision);
      if (routeRevision !== Number(route.revision)) {
        throw new LlmRelayRevisionConflictError(`route ${normalizedPurposeId}`, routeRevision, Number(route.revision));
      }
      const profileId = requiredId(options.profileId || options.primaryProfileId || route.primaryProfileId, "profileId");
      const profile = databaseHandle.prepare("SELECT * FROM llm_relay_profiles WHERE id = ?").get(profileId);
      if (!profile) throw missingError(`LLM relay profile ${profileId} was not found`);
      const profileRevision = options.profileRevision == null
        ? Number(profile.appliedRevision || 0)
        : requiredPositiveRevision(options.profileRevision);
      const revisionRow = databaseHandle.prepare(`
        SELECT revision FROM llm_relay_profile_revisions WHERE profileId = ? AND revision = ?
      `).get(profileId, profileRevision);
      if (!revisionRow) throw missingError(`LLM relay profile ${profileId} revision ${profileRevision} was not found`);
      const candidate = {
        taskId: id,
        purposeId: normalizedPurposeId,
        profileId,
        profileRevision,
        routeRevision,
        createdAt,
        createdBy: cleanText(options.actor, 120)
      };
      if (existing) {
        const same = existing.purposeId === candidate.purposeId
          && existing.profileId === candidate.profileId
          && Number(existing.profileRevision) === candidate.profileRevision
          && Number(existing.routeRevision) === candidate.routeRevision;
        if (same) return publicBinding(existing);
        const error = new Error(`LLM relay task ${id} is already bound to an immutable revision`);
        error.code = "LLM_RELAY_TASK_ALREADY_BOUND";
        error.statusCode = 409;
        throw error;
      }
      databaseHandle.prepare(`
        INSERT INTO llm_relay_task_bindings (
          taskId, purposeId, profileId, profileRevision, routeRevision, createdAt, createdBy
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        candidate.taskId, candidate.purposeId, candidate.profileId, candidate.profileRevision,
        candidate.routeRevision, candidate.createdAt, candidate.createdBy
      );
      appendAudit(databaseHandle, {
        idFactory,
        eventType: "task_bound",
        taskId: id,
        profileId,
        profileRevision,
        routePurposeId: normalizedPurposeId,
        routeRevision,
        actor: options.actor,
        details: {},
        createdAt
      });
      return publicBinding(candidate);
    });
  }

  async function getTaskBinding(taskId) {
    const row = requireDb().prepare("SELECT * FROM llm_relay_task_bindings WHERE taskId = ?")
      .get(requiredId(taskId, "taskId", 200));
    return publicBinding(row);
  }

  async function listAudit(options = {}) {
    const clauses = [];
    const params = [];
    if (options.profileId) {
      clauses.push("profileId = ?");
      params.push(requiredId(options.profileId, "profileId"));
    }
    if (options.taskId) {
      clauses.push("taskId = ?");
      params.push(requiredId(options.taskId, "taskId", 200));
    }
    const limit = Math.max(1, Math.min(500, Math.floor(Number(options.limit) || 100)));
    const rows = requireDb().prepare(`
      SELECT * FROM llm_relay_audit_events
      ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
      ORDER BY createdAt DESC, id DESC
      LIMIT ?
    `).all(...params, limit);
    return rows.map((row) => ({
      id: row.id,
      eventType: row.eventType,
      profileId: row.profileId || null,
      profileRevision: nullableInteger(row.profileRevision),
      routePurposeId: row.routePurposeId || null,
      routeRevision: nullableInteger(row.routeRevision),
      taskId: row.taskId || null,
      actor: row.actor || "",
      details: parseJson(row.detailsJson, {}),
      createdAt: row.createdAt
    }));
  }

  async function quickCheck() {
    return String(requireDb().pragma("quick_check", { simple: true }) || "").toLowerCase();
  }

  async function close() {
    if (db && ownsDatabase) db.close();
    db = null;
    initialized = false;
  }

  return {
    initialize,
    init: initialize,
    importLegacy,
    listProfiles,
    getProfile,
    saveDraft,
    applyProfile,
    apply: applyProfile,
    archiveProfile,
    archive: archiveProfile,
    resolveProfileRevision,
    getRoutes,
    updateRoute,
    bindTask,
    getTaskBinding,
    listAudit,
    quickCheck,
    close
  };
}

function createSchema(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS llm_relay_profiles (
      id TEXT PRIMARY KEY,
      providerKey TEXT NOT NULL,
      displayName TEXT NOT NULL,
      baseUrl TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
      modelMapJson TEXT NOT NULL DEFAULT '{}',
      state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'active', 'archived')),
      revision INTEGER NOT NULL CHECK (revision > 0),
      appliedRevision INTEGER,
      archivedAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS llm_relay_profile_revisions (
      profileId TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision > 0),
      providerKey TEXT NOT NULL,
      displayName TEXT NOT NULL,
      baseUrl TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
      modelMapJson TEXT NOT NULL DEFAULT '{}',
      state TEXT NOT NULL CHECK (state IN ('draft', 'applied', 'archived')),
      apiKeyEnvelope TEXT,
      apiKeyFingerprint TEXT,
      createdAt TEXT NOT NULL,
      createdBy TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (profileId, revision),
      FOREIGN KEY (profileId) REFERENCES llm_relay_profiles(id)
    );
    CREATE TABLE IF NOT EXISTS llm_relay_routes (
      purposeId TEXT PRIMARY KEY,
      primaryProfileId TEXT NOT NULL,
      backupProfileId TEXT,
      revision INTEGER NOT NULL CHECK (revision > 0),
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (primaryProfileId) REFERENCES llm_relay_profiles(id),
      FOREIGN KEY (backupProfileId) REFERENCES llm_relay_profiles(id)
    );
    CREATE TABLE IF NOT EXISTS llm_relay_task_bindings (
      taskId TEXT PRIMARY KEY,
      purposeId TEXT NOT NULL,
      profileId TEXT NOT NULL,
      profileRevision INTEGER NOT NULL CHECK (profileRevision > 0),
      routeRevision INTEGER NOT NULL CHECK (routeRevision > 0),
      createdAt TEXT NOT NULL,
      createdBy TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (purposeId) REFERENCES llm_relay_routes(purposeId),
      FOREIGN KEY (profileId, profileRevision)
        REFERENCES llm_relay_profile_revisions(profileId, revision)
    );
    CREATE TABLE IF NOT EXISTS llm_relay_audit_events (
      id TEXT PRIMARY KEY,
      eventType TEXT NOT NULL,
      profileId TEXT,
      profileRevision INTEGER,
      routePurposeId TEXT,
      routeRevision INTEGER,
      taskId TEXT,
      actor TEXT NOT NULL DEFAULT '',
      detailsJson TEXT NOT NULL DEFAULT '{}',
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS llm_relay_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_llm_relay_profile_revision_created
      ON llm_relay_profile_revisions(profileId, revision DESC);
    CREATE INDEX IF NOT EXISTS idx_llm_relay_audit_profile
      ON llm_relay_audit_events(profileId, createdAt DESC);
    CREATE INDEX IF NOT EXISTS idx_llm_relay_audit_task
      ON llm_relay_audit_events(taskId, createdAt DESC);
    CREATE TRIGGER IF NOT EXISTS llm_relay_profile_revisions_no_update
      BEFORE UPDATE ON llm_relay_profile_revisions
      BEGIN SELECT RAISE(ABORT, 'LLM relay profile revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS llm_relay_profile_revisions_no_delete
      BEFORE DELETE ON llm_relay_profile_revisions
      BEGIN SELECT RAISE(ABORT, 'LLM relay profile revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS llm_relay_audit_events_no_update
      BEFORE UPDATE ON llm_relay_audit_events
      BEGIN SELECT RAISE(ABORT, 'LLM relay audit events are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS llm_relay_audit_events_no_delete
      BEFORE DELETE ON llm_relay_audit_events
      BEGIN SELECT RAISE(ABORT, 'LLM relay audit events are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS llm_relay_task_bindings_no_update
      BEFORE UPDATE ON llm_relay_task_bindings
      BEGIN SELECT RAISE(ABORT, 'LLM relay task bindings are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS llm_relay_task_bindings_no_delete
      BEFORE DELETE ON llm_relay_task_bindings
      BEGIN SELECT RAISE(ABORT, 'LLM relay task bindings are immutable'); END;
  `);
}

function insertImportedProfile(database, profile, secret, createdAt) {
  const existing = database.prepare("SELECT id FROM llm_relay_profiles WHERE id = ?").get(profile.id);
  if (existing) return;
  database.prepare(`
    INSERT INTO llm_relay_profiles (
      id, providerKey, displayName, baseUrl, enabled, modelMapJson, state,
      revision, appliedRevision, archivedAt, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, 'active', 1, 1, NULL, ?, ?)
  `).run(
    profile.id, profile.providerKey, profile.displayName, profile.baseUrl,
    profile.enabled ? 1 : 0, JSON.stringify(profile.modelMap), createdAt, createdAt
  );
  insertProfileRevision(database, profile, 1, "applied", secret, "migration", createdAt);
}

function insertProfileRevision(database, profile, revision, state, secret, actor, createdAt) {
  database.prepare(`
    INSERT INTO llm_relay_profile_revisions (
      profileId, revision, providerKey, displayName, baseUrl, enabled, modelMapJson,
      state, apiKeyEnvelope, apiKeyFingerprint, createdAt, createdBy
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    profile.id, revision, profile.providerKey, profile.displayName, profile.baseUrl,
    profile.enabled ? 1 : 0, JSON.stringify(profile.modelMap), state,
    secret?.envelope == null ? null : JSON.stringify(secret.envelope),
    secret?.fingerprint || null, createdAt, cleanText(actor, 120)
  );
}

function copyProfileRevision(database, source, revision, state, actor, createdAt) {
  database.prepare(`
    INSERT INTO llm_relay_profile_revisions (
      profileId, revision, providerKey, displayName, baseUrl, enabled, modelMapJson,
      state, apiKeyEnvelope, apiKeyFingerprint, createdAt, createdBy
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    source.profileId, revision, source.providerKey, source.displayName, source.baseUrl,
    Number(source.enabled) ? 1 : 0, source.modelMapJson, state,
    source.apiKeyEnvelope, source.apiKeyFingerprint, createdAt, cleanText(actor, 120)
  );
}

function updateRouteSync(database, purposeId, input, options) {
  const normalizedPurposeId = normalizePurposeId(purposeId);
  const current = database.prepare("SELECT * FROM llm_relay_routes WHERE purposeId = ?").get(normalizedPurposeId);
  if (!current) throw missingError(`LLM relay route ${normalizedPurposeId} was not found`);
  const expectedRevision = options.expectedRevision == null
    ? Number(current.revision)
    : requiredRevision(options.expectedRevision);
  assertRevision(`route ${normalizedPurposeId}`, expectedRevision, Number(current.revision));
  const primaryProfileId = requiredId(
    input.primaryProfileId || input.profileId || current.primaryProfileId,
    "primaryProfileId"
  );
  const backupProfileId = input.backupProfileId === undefined
    ? current.backupProfileId
    : nullableId(input.backupProfileId, "backupProfileId");
  validateAppliedProfile(database, primaryProfileId);
  if (backupProfileId) validateAppliedProfile(database, backupProfileId);
  if (backupProfileId === primaryProfileId) throw new Error("LLM relay backup profile must differ from primary profile");
  const nextRevision = expectedRevision + 1;
  database.prepare(`
    UPDATE llm_relay_routes
    SET primaryProfileId = ?, backupProfileId = ?, revision = ?, updatedAt = ?
    WHERE purposeId = ? AND revision = ?
  `).run(primaryProfileId, backupProfileId, nextRevision, options.createdAt, normalizedPurposeId, expectedRevision);
  appendAudit(database, {
    idFactory: options.idFactory,
    eventType: "route_updated",
    profileId: primaryProfileId,
    profileRevision: database.prepare("SELECT appliedRevision FROM llm_relay_profiles WHERE id = ?").get(primaryProfileId)?.appliedRevision,
    routePurposeId: normalizedPurposeId,
    routeRevision: nextRevision,
    actor: options.actor,
    details: { previousRevision: expectedRevision, backupProfileId },
    createdAt: options.createdAt
  });
  return publicRoute(database.prepare("SELECT * FROM llm_relay_routes WHERE purposeId = ?").get(normalizedPurposeId));
}

function validateAppliedProfile(database, profileId) {
  const profile = database.prepare("SELECT state, enabled, appliedRevision FROM llm_relay_profiles WHERE id = ?")
    .get(profileId);
  if (!profile || profile.state !== "active" || !Number(profile.enabled) || !Number(profile.appliedRevision)) {
    const error = new Error(`LLM relay profile ${profileId} is not active and applied`);
    error.code = "LLM_RELAY_PROFILE_NOT_APPLIED";
    error.statusCode = 409;
    throw error;
  }
}

function appendAudit(database, event) {
  database.prepare(`
    INSERT INTO llm_relay_audit_events (
      id, eventType, profileId, profileRevision, routePurposeId, routeRevision,
      taskId, actor, detailsJson, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(event.idFactory()), event.eventType, event.profileId || null,
    event.profileRevision ?? null, event.routePurposeId || null, event.routeRevision ?? null,
    event.taskId || null, cleanText(event.actor, 120), JSON.stringify(event.details || {}), event.createdAt
  );
}

function migrationSummary(database) {
  return {
    profileCount: Number(database.prepare("SELECT COUNT(*) AS count FROM llm_relay_profiles").get().count),
    routeCount: Number(database.prepare("SELECT COUNT(*) AS count FROM llm_relay_routes").get().count)
  };
}

function normalizeLegacyProfiles(config) {
  const result = [];
  const explicit = Array.isArray(config?.profiles) ? config.profiles : [];
  for (const profile of explicit) result.push(normalizeProfileInput(profile));
  for (const id of ["cliproxy", "primary-llm"]) {
    if (!config?.[id] || result.some((profile) => profile.id === id)) continue;
    result.push(normalizeProfileInput({ id, ...config[id] }));
  }
  return result;
}

function normalizeProfileInput(value = {}) {
  const id = requiredId(value.id || value.profileId, "profile id");
  const providerKey = cleanText(value.providerKey || value.protocol || id, 80) || id;
  const displayName = cleanText(value.displayName || value.name || id, 160) || id;
  const baseUrl = cleanText(value.baseUrl || value.apiBase || value.url, 2048);
  const apiKeyProvided = Object.prototype.hasOwnProperty.call(value, "apiKey");
  return {
    id,
    providerKey,
    displayName,
    baseUrl,
    apiKey: apiKeyProvided ? String(value.apiKey || "") : "",
    apiKeyProvided,
    enabled: value.enabled !== false,
    modelMap: normalizeModelMap(value.modelMap)
  };
}

function mergeProfile(profile, existing) {
  if (!existing) return profile;
  return {
    ...profile,
    providerKey: profile.providerKey || existing.providerKey,
    displayName: profile.displayName || existing.displayName,
    baseUrl: profile.baseUrl || existing.baseUrl,
    modelMap: Object.keys(profile.modelMap).length ? profile.modelMap : parseJson(existing.modelMapJson, {})
  };
}

function normalizeModelMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result = {};
  for (const [key, item] of Object.entries(value).slice(0, 100)) {
    const normalizedKey = cleanText(key, 160);
    const normalizedValue = cleanText(item, 300);
    if (normalizedKey && normalizedValue) result[normalizedKey] = normalizedValue;
  }
  return result;
}

function normalizeApplyRoutes(value, profileId) {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((purposeId) => ({ purposeId: normalizePurposeId(purposeId), primaryProfileId: profileId }));
  if (typeof value === "object") {
    return Object.entries(value).map(([purposeId, route]) => ({
      purposeId: normalizePurposeId(purposeId),
      primaryProfileId: route?.primaryProfileId || route?.profileId || profileId,
      backupProfileId: route?.backupProfileId
    }));
  }
  throw new Error("LLM relay apply routes must be an array or object");
}

async function encryptedProfileResult(encrypt, profile, revision) {
  return encrypt({
    id: profile.id,
    providerKey: profile.providerKey,
    displayName: profile.displayName,
    baseUrl: profile.baseUrl,
    enabled: profile.enabled,
    modelMap: profile.modelMap,
    apiKey: profile.apiKey
  }, { profileId: profile.id, revision });
}

function normalizeEncryptedResult(result, apiKey) {
  if (result == null) throw new Error("LLM relay profile encryption returned no envelope");
  const envelope = typeof result === "object" && !Array.isArray(result)
    ? (result.envelope ?? result.ciphertext ?? result.encrypted ?? result)
    : result;
  const fingerprint = typeof result === "object" && !Array.isArray(result)
    ? cleanText(result.fingerprint || result.apiKeyFingerprint, 256)
    : "";
  return {
    envelope,
    fingerprint: fingerprint || createHash("sha256").update(apiKey).digest("hex")
  };
}

function normalizeStoredSecret(row) {
  if (!row?.apiKeyEnvelope) return { envelope: null, fingerprint: null };
  return {
    envelope: parseJson(row.apiKeyEnvelope, row.apiKeyEnvelope),
    fingerprint: row.apiKeyFingerprint || null
  };
}

function publicProfile(row) {
  if (!row) return null;
  return {
    id: row.id,
    profileId: row.id,
    providerKey: row.providerKey,
    displayName: row.displayName,
    baseUrl: row.baseUrl,
    enabled: Boolean(row.enabled),
    modelMap: parseJson(row.modelMapJson, {}),
    state: row.state,
    revision: Number(row.revision),
    appliedRevision: nullableInteger(row.appliedRevision),
    activeRevision: nullableInteger(row.appliedRevision),
    apiKeyConfigured: Boolean(row.apiKeyConfigured),
    apiKeyFingerprint: row.apiKeyFingerprint || null,
    archivedAt: row.archivedAt || null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function publicRevision(row) {
  if (!row) return null;
  return {
    id: row.profileId,
    profileId: row.profileId,
    revision: Number(row.revision),
    activeRevision: Number(row.revision),
    appliedRevision: Number(row.revision),
    providerKey: row.providerKey,
    displayName: row.displayName,
    baseUrl: row.baseUrl,
    enabled: Boolean(row.enabled),
    modelMap: parseJson(row.modelMapJson, {}),
    state: row.state,
    fingerprint: row.apiKeyFingerprint || null,
    createdAt: row.createdAt,
    createdBy: row.createdBy || ""
  };
}

function publicRoute(row) {
  if (!row) return null;
  return {
    purposeId: row.purposeId,
    primaryProfileId: row.primaryProfileId,
    profileId: row.primaryProfileId,
    backupProfileId: row.backupProfileId || null,
    revision: Number(row.revision),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function publicBinding(row) {
  if (!row) return null;
  return {
    taskId: row.taskId,
    purposeId: row.purposeId,
    profileId: row.profileId,
    primaryProfileId: row.profileId,
    profileRevision: Number(row.profileRevision),
    routeRevision: Number(row.routeRevision),
    createdAt: row.createdAt,
    createdBy: row.createdBy || ""
  };
}

function readProfile(database, profileId) {
  return publicProfile(database.prepare(`
    SELECT profile.*,
      EXISTS (
        SELECT 1 FROM llm_relay_profile_revisions AS revision
        WHERE revision.profileId = profile.id
          AND revision.revision = profile.revision
          AND revision.apiKeyEnvelope IS NOT NULL
      ) AS apiKeyConfigured,
      (
        SELECT revision.apiKeyFingerprint FROM llm_relay_profile_revisions AS revision
        WHERE revision.profileId = profile.id AND revision.revision = profile.revision
      ) AS apiKeyFingerprint
    FROM llm_relay_profiles AS profile
    WHERE profile.id = ?
  `).get(profileId));
}

function normalizePurposeId(value) {
  const purposeId = cleanText(value, 80).toLowerCase().replace(/[\s-]+/g, "_");
  if (!LLM_RELAY_PURPOSES.includes(purposeId)) throw new Error(`Unsupported LLM relay purpose: ${value}`);
  return purposeId;
}

function requiredRevision(value) {
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision < 0) throw new Error("expectedRevision must be a non-negative integer");
  return revision;
}

function requiredPositiveRevision(value) {
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("revision must be a positive integer");
  return revision;
}

function assertRevision(subject, expected, actual) {
  if (expected !== actual) throw new LlmRelayRevisionConflictError(subject, expected, actual);
}

function requiredId(value, label, limit = 120) {
  const id = cleanText(value, limit);
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)) throw new Error(`Invalid LLM relay ${label}`);
  return id;
}

function nullableId(value, label) {
  if (value == null || value === "") return null;
  return requiredId(value, label);
}

function cleanText(value, limit = 500) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, limit);
}

function parseJson(value, fallback) {
  try { return JSON.parse(String(value)); } catch { return fallback; }
}

function nullableInteger(value) {
  return value == null ? null : Number(value);
}

function missingError(message) {
  const error = new Error(message);
  error.code = "LLM_RELAY_NOT_FOUND";
  error.statusCode = 404;
  return error;
}

export {
  LLM_RELAY_PURPOSES,
  LLM_RELAY_TABLES,
  LlmRelayRevisionConflictError,
  createLlmRelayStore
};
