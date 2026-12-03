import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { DatabaseSync } from "./sqlite.js";

const IMAGE_RELAY_MODELS = Object.freeze([
  "nano_banana_pro",
  "nano_banana_2",
  "gpt_image_2"
]);
const IMAGE_RELAY_TABLES = Object.freeze([
  "image_relay_profiles",
  "image_relay_profile_revisions",
  "image_relay_routes",
  "image_relay_task_bindings",
  "image_relay_audit_events",
  "image_relay_meta"
]);
const LEGACY_IMPORT_META_KEY = "legacy_import_v1";

class ImageRelayRevisionConflictError extends Error {
  constructor(subject, expectedRevision, actualRevision) {
    super(`${subject} revision conflict: expected ${expectedRevision}, actual ${actualRevision}`);
    this.name = "ImageRelayRevisionConflictError";
    this.code = "IMAGE_RELAY_REVISION_CONFLICT";
    this.statusCode = 409;
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}

function createImageRelayStore({
  dbPath,
  database = null,
  now = () => new Date(),
  idFactory = () => randomUUID(),
  encryptProfile = null,
  decryptProfile = null,
  crypto = null
} = {}) {
  if (!dbPath && !database) throw new Error("Image relay store requires dbPath or database");
  let db = database;
  let ownsDatabase = !database;
  let initialized = false;
  const encrypt = encryptProfile || crypto?.encryptProfile || crypto?.encrypt || null;
  const decrypt = decryptProfile || crypto?.decryptProfile || crypto?.decrypt || null;

  function requireDb() {
    if (!db || !initialized) throw new Error("Image relay store is not initialized");
    return db;
  }

  function timestamp() {
    const value = typeof now === "function" ? now() : now;
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) throw new Error("Invalid image relay timestamp");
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
    if (!encrypt) throw new Error("Image relay profile encryption is not configured");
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
    const existing = current.prepare("SELECT value FROM image_relay_meta WHERE key = ?")
      .get(LEGACY_IMPORT_META_KEY);
    if (existing) return { imported: false, reason: "already_imported", ...migrationSummary(current) };

    const profiles = normalizeLegacyProfiles(legacyConfig);
    if (!profiles.some((profile) => profile.id === "laozhang")) {
      profiles.unshift(normalizeProfileInput({
        id: "laozhang",
        protocolId: "laozhang",
        displayName: "LaoZhang",
        baseUrl: "",
        enabled: true,
        modelMap: {}
      }));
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
      const checked = databaseHandle.prepare("SELECT value FROM image_relay_meta WHERE key = ?")
        .get(LEGACY_IMPORT_META_KEY);
      if (checked) return { imported: false, reason: "already_imported", ...migrationSummary(databaseHandle) };
      for (const item of prepared) insertImportedProfile(databaseHandle, item.profile, item.secret, importedAt);
      for (const modelId of IMAGE_RELAY_MODELS) {
        databaseHandle.prepare(`
          INSERT OR IGNORE INTO image_relay_routes (
            modelId, primaryProfileId, backupProfileId, revision, createdAt, updatedAt
          ) VALUES (?, 'laozhang', NULL, 1, ?, ?)
        `).run(modelId, importedAt, importedAt);
      }
      appendAudit(databaseHandle, {
        idFactory,
        eventType: "legacy_imported",
        actor: "migration",
        details: {
          importedProfileIds: prepared.map((item) => item.profile.id),
          ignoredLegacyRoutes: Boolean(legacyConfig?.routes),
          defaultRouteProfileId: "laozhang"
        },
        createdAt: importedAt
      });
      databaseHandle.prepare("INSERT INTO image_relay_meta (key, value, updatedAt) VALUES (?, ?, ?)")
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
    const existing = requireDb().prepare("SELECT * FROM image_relay_profiles WHERE id = ?").get(profile.id);
    assertRevision(`profile ${profile.id}`, expectedRevision, Number(existing?.revision || 0));
    const nextRevision = expectedRevision + 1;
    const inherited = existing
      ? requireDb().prepare(`
          SELECT apiKeyEnvelope, apiKeyFingerprint
          FROM image_relay_profile_revisions
          WHERE profileId = ? AND revision = ?
        `).get(profile.id, existing.revision)
      : null;
    const secret = profile.apiKeyProvided
      ? await encryptApiKey(profile, nextRevision)
      : normalizeStoredSecret(inherited);
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      const latest = databaseHandle.prepare("SELECT * FROM image_relay_profiles WHERE id = ?").get(profile.id);
      assertRevision(`profile ${profile.id}`, expectedRevision, Number(latest?.revision || 0));
      const merged = mergeProfile(profile, latest);
      databaseHandle.prepare(`
        INSERT INTO image_relay_profiles (
          id, protocolId, displayName, baseUrl, enabled, modelMapJson, state,
          revision, appliedRevision, archivedAt, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, NULL, NULL, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          protocolId = excluded.protocolId,
          displayName = excluded.displayName,
          baseUrl = excluded.baseUrl,
          enabled = excluded.enabled,
          modelMapJson = excluded.modelMapJson,
          state = 'draft',
          revision = excluded.revision,
          archivedAt = NULL,
          updatedAt = excluded.updatedAt
      `).run(
        merged.id, merged.protocolId, merged.displayName, merged.baseUrl,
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
      const current = databaseHandle.prepare("SELECT * FROM image_relay_profiles WHERE id = ?").get(id);
      if (!current) throw missingError(`Image relay profile ${id} was not found`);
      assertRevision(`profile ${id}`, expectedRevision, Number(current.revision));
      const source = databaseHandle.prepare(`
        SELECT * FROM image_relay_profile_revisions WHERE profileId = ? AND revision = ?
      `).get(id, current.revision);
      if (!source) throw new Error(`Image relay profile ${id} revision ${current.revision} is missing`);
      const nextRevision = expectedRevision + 1;
      databaseHandle.prepare(`
        UPDATE image_relay_profiles
        SET state = 'active', revision = ?, appliedRevision = ?, archivedAt = NULL, updatedAt = ?
        WHERE id = ?
      `).run(nextRevision, nextRevision, createdAt, id);
      copyProfileRevision(databaseHandle, source, nextRevision, "applied", options.actor, createdAt);
      const requestedRoutes = normalizeApplyRoutes(options.routes ?? options.modelIds, id);
      for (const route of requestedRoutes) {
        updateRouteSync(databaseHandle, route.modelId, route, {
          expectedRevision: options.routeExpectedRevisions?.[route.modelId],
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
        details: { previousRevision: expectedRevision, routedModels: requestedRoutes.map((route) => route.modelId) },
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
      const current = databaseHandle.prepare("SELECT * FROM image_relay_profiles WHERE id = ?").get(id);
      if (!current) throw missingError(`Image relay profile ${id} was not found`);
      assertRevision(`profile ${id}`, expectedRevision, Number(current.revision));
      const routed = databaseHandle.prepare(`
        SELECT modelId FROM image_relay_routes
        WHERE primaryProfileId = ? OR backupProfileId = ?
        ORDER BY modelId
      `).all(id, id);
      if (routed.length) {
        const error = new Error(`Image relay profile ${id} is still routed by ${routed.map((row) => row.modelId).join(", ")}`);
        error.code = "IMAGE_RELAY_PROFILE_IN_USE";
        error.statusCode = 409;
        throw error;
      }
      const source = databaseHandle.prepare(`
        SELECT * FROM image_relay_profile_revisions WHERE profileId = ? AND revision = ?
      `).get(id, current.revision);
      const nextRevision = expectedRevision + 1;
      databaseHandle.prepare(`
        UPDATE image_relay_profiles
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
          SELECT 1 FROM image_relay_profile_revisions AS revision
          WHERE revision.profileId = profile.id
            AND revision.revision = profile.revision
            AND revision.apiKeyEnvelope IS NOT NULL
        ) AS apiKeyConfigured,
        (
          SELECT revision.apiKeyFingerprint FROM image_relay_profile_revisions AS revision
          WHERE revision.profileId = profile.id AND revision.revision = profile.revision
        ) AS apiKeyFingerprint
      FROM image_relay_profiles AS profile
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
    const profile = requireDb().prepare("SELECT * FROM image_relay_profiles WHERE id = ?").get(id);
    if (!profile) return null;
    const resolvedRevision = revision == null ? Number(profile.appliedRevision || 0) : requiredPositiveRevision(revision);
    if (!resolvedRevision) return null;
    const row = requireDb().prepare(`
      SELECT * FROM image_relay_profile_revisions WHERE profileId = ? AND revision = ?
    `).get(id, resolvedRevision);
    if (!row) return null;
    const result = publicRevision(row);
    if (!row.apiKeyEnvelope) return { ...result, apiKey: "" };
    if (!decrypt) throw new Error("Image relay profile decryption is not configured");
    const decrypted = await decrypt({
      ...result,
      envelope: parseJson(row.apiKeyEnvelope, row.apiKeyEnvelope),
      fingerprint: row.apiKeyFingerprint || null
    }, { profileId: id, revision: resolvedRevision });
    const apiKey = typeof decrypted === "string" ? decrypted : String(decrypted?.apiKey || decrypted?.plaintext || "");
    if (!apiKey) throw new Error(`Image relay profile ${id} revision ${resolvedRevision} decrypted without apiKey`);
    return { ...result, apiKey };
  }

  async function getRoutes() {
    return requireDb().prepare("SELECT * FROM image_relay_routes ORDER BY modelId")
      .all().map(publicRoute);
  }

  async function updateRoute(modelId, input = {}, options = {}) {
    const route = typeof input === "string"
      ? { primaryProfileId: input, backupProfileId: options.backupProfileId }
      : { ...input };
    if (options.expectedRevision == null && route.expectedRevision != null) {
      options = { ...options, expectedRevision: route.expectedRevision };
    }
    const createdAt = timestamp();
    return transaction((databaseHandle) => updateRouteSync(databaseHandle, modelId, route, {
      expectedRevision: options.expectedRevision,
      actor: options.actor,
      createdAt,
      idFactory
    }));
  }

  async function bindTask(taskId, modelId, options = {}) {
    const id = requiredId(taskId, "taskId", 200);
    const normalizedModelId = normalizeModelId(modelId);
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      const existing = databaseHandle.prepare("SELECT * FROM image_relay_task_bindings WHERE taskId = ?").get(id);
      const route = databaseHandle.prepare("SELECT * FROM image_relay_routes WHERE modelId = ?").get(normalizedModelId);
      if (!route) throw missingError(`Image relay route ${normalizedModelId} was not found`);
      const routeRevision = options.routeRevision == null ? Number(route.revision) : requiredPositiveRevision(options.routeRevision);
      if (routeRevision !== Number(route.revision)) {
        throw new ImageRelayRevisionConflictError(`route ${normalizedModelId}`, routeRevision, Number(route.revision));
      }
      const profileId = requiredId(options.profileId || options.primaryProfileId || route.primaryProfileId, "profileId");
      const profile = databaseHandle.prepare("SELECT * FROM image_relay_profiles WHERE id = ?").get(profileId);
      if (!profile) throw missingError(`Image relay profile ${profileId} was not found`);
      const profileRevision = options.profileRevision == null
        ? Number(profile.appliedRevision || 0)
        : requiredPositiveRevision(options.profileRevision);
      const revisionRow = databaseHandle.prepare(`
        SELECT revision FROM image_relay_profile_revisions WHERE profileId = ? AND revision = ?
      `).get(profileId, profileRevision);
      if (!revisionRow) throw missingError(`Image relay profile ${profileId} revision ${profileRevision} was not found`);
      const candidate = {
        taskId: id,
        modelId: normalizedModelId,
        profileId,
        profileRevision,
        routeRevision,
        createdAt,
        createdBy: cleanText(options.actor, 120)
      };
      if (existing) {
        const same = existing.modelId === candidate.modelId
          && existing.profileId === candidate.profileId
          && Number(existing.profileRevision) === candidate.profileRevision
          && Number(existing.routeRevision) === candidate.routeRevision;
        if (same) return publicBinding(existing);
        const error = new Error(`Image relay task ${id} is already bound to an immutable revision`);
        error.code = "IMAGE_RELAY_TASK_ALREADY_BOUND";
        error.statusCode = 409;
        throw error;
      }
      databaseHandle.prepare(`
        INSERT INTO image_relay_task_bindings (
          taskId, modelId, profileId, profileRevision, routeRevision, createdAt, createdBy
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        candidate.taskId, candidate.modelId, candidate.profileId, candidate.profileRevision,
        candidate.routeRevision, candidate.createdAt, candidate.createdBy
      );
      appendAudit(databaseHandle, {
        idFactory,
        eventType: "task_bound",
        taskId: id,
        profileId,
        profileRevision,
        routeModelId: normalizedModelId,
        routeRevision,
        actor: options.actor,
        details: {},
        createdAt
      });
      return publicBinding(candidate);
    });
  }

  async function getTaskBinding(taskId) {
    const row = requireDb().prepare("SELECT * FROM image_relay_task_bindings WHERE taskId = ?")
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
      SELECT * FROM image_relay_audit_events
      ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
      ORDER BY createdAt DESC, id DESC
      LIMIT ?
    `).all(...params, limit);
    return rows.map((row) => ({
      id: row.id,
      eventType: row.eventType,
      profileId: row.profileId || null,
      profileRevision: nullableInteger(row.profileRevision),
      routeModelId: row.routeModelId || null,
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
    CREATE TABLE IF NOT EXISTS image_relay_profiles (
      id TEXT PRIMARY KEY,
      protocolId TEXT NOT NULL,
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
    CREATE TABLE IF NOT EXISTS image_relay_profile_revisions (
      profileId TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision > 0),
      protocolId TEXT NOT NULL,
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
      FOREIGN KEY (profileId) REFERENCES image_relay_profiles(id)
    );
    CREATE TABLE IF NOT EXISTS image_relay_routes (
      modelId TEXT PRIMARY KEY,
      primaryProfileId TEXT NOT NULL,
      backupProfileId TEXT,
      revision INTEGER NOT NULL CHECK (revision > 0),
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (primaryProfileId) REFERENCES image_relay_profiles(id),
      FOREIGN KEY (backupProfileId) REFERENCES image_relay_profiles(id)
    );
    CREATE TABLE IF NOT EXISTS image_relay_task_bindings (
      taskId TEXT PRIMARY KEY,
      modelId TEXT NOT NULL,
      profileId TEXT NOT NULL,
      profileRevision INTEGER NOT NULL CHECK (profileRevision > 0),
      routeRevision INTEGER NOT NULL CHECK (routeRevision > 0),
      createdAt TEXT NOT NULL,
      createdBy TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (modelId) REFERENCES image_relay_routes(modelId),
      FOREIGN KEY (profileId, profileRevision)
        REFERENCES image_relay_profile_revisions(profileId, revision)
    );
    CREATE TABLE IF NOT EXISTS image_relay_audit_events (
      id TEXT PRIMARY KEY,
      eventType TEXT NOT NULL,
      profileId TEXT,
      profileRevision INTEGER,
      routeModelId TEXT,
      routeRevision INTEGER,
      taskId TEXT,
      actor TEXT NOT NULL DEFAULT '',
      detailsJson TEXT NOT NULL DEFAULT '{}',
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS image_relay_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_image_relay_profile_revision_created
      ON image_relay_profile_revisions(profileId, revision DESC);
    CREATE INDEX IF NOT EXISTS idx_image_relay_audit_profile
      ON image_relay_audit_events(profileId, createdAt DESC);
    CREATE INDEX IF NOT EXISTS idx_image_relay_audit_task
      ON image_relay_audit_events(taskId, createdAt DESC);
    CREATE TRIGGER IF NOT EXISTS image_relay_profile_revisions_no_update
      BEFORE UPDATE ON image_relay_profile_revisions
      BEGIN SELECT RAISE(ABORT, 'image relay profile revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS image_relay_profile_revisions_no_delete
      BEFORE DELETE ON image_relay_profile_revisions
      BEGIN SELECT RAISE(ABORT, 'image relay profile revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS image_relay_audit_events_no_update
      BEFORE UPDATE ON image_relay_audit_events
      BEGIN SELECT RAISE(ABORT, 'image relay audit events are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS image_relay_audit_events_no_delete
      BEFORE DELETE ON image_relay_audit_events
      BEGIN SELECT RAISE(ABORT, 'image relay audit events are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS image_relay_task_bindings_no_update
      BEFORE UPDATE ON image_relay_task_bindings
      BEGIN SELECT RAISE(ABORT, 'image relay task bindings are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS image_relay_task_bindings_no_delete
      BEFORE DELETE ON image_relay_task_bindings
      BEGIN SELECT RAISE(ABORT, 'image relay task bindings are immutable'); END;
  `);
}

function insertImportedProfile(database, profile, secret, createdAt) {
  const existing = database.prepare("SELECT id FROM image_relay_profiles WHERE id = ?").get(profile.id);
  if (existing) return;
  database.prepare(`
    INSERT INTO image_relay_profiles (
      id, protocolId, displayName, baseUrl, enabled, modelMapJson, state,
      revision, appliedRevision, archivedAt, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, 'active', 1, 1, NULL, ?, ?)
  `).run(
    profile.id, profile.protocolId, profile.displayName, profile.baseUrl,
    profile.enabled ? 1 : 0, JSON.stringify(profile.modelMap), createdAt, createdAt
  );
  insertProfileRevision(database, profile, 1, "applied", secret, "migration", createdAt);
}

function insertProfileRevision(database, profile, revision, state, secret, actor, createdAt) {
  database.prepare(`
    INSERT INTO image_relay_profile_revisions (
      profileId, revision, protocolId, displayName, baseUrl, enabled, modelMapJson,
      state, apiKeyEnvelope, apiKeyFingerprint, createdAt, createdBy
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    profile.id, revision, profile.protocolId, profile.displayName, profile.baseUrl,
    profile.enabled ? 1 : 0, JSON.stringify(profile.modelMap), state,
    secret?.envelope == null ? null : JSON.stringify(secret.envelope),
    secret?.fingerprint || null, createdAt, cleanText(actor, 120)
  );
}

function copyProfileRevision(database, source, revision, state, actor, createdAt) {
  database.prepare(`
    INSERT INTO image_relay_profile_revisions (
      profileId, revision, protocolId, displayName, baseUrl, enabled, modelMapJson,
      state, apiKeyEnvelope, apiKeyFingerprint, createdAt, createdBy
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    source.profileId, revision, source.protocolId, source.displayName, source.baseUrl,
    Number(source.enabled) ? 1 : 0, source.modelMapJson, state,
    source.apiKeyEnvelope, source.apiKeyFingerprint, createdAt, cleanText(actor, 120)
  );
}

function updateRouteSync(database, modelId, input, options) {
  const normalizedModelId = normalizeModelId(modelId);
  const current = database.prepare("SELECT * FROM image_relay_routes WHERE modelId = ?").get(normalizedModelId);
  if (!current) throw missingError(`Image relay route ${normalizedModelId} was not found`);
  const expectedRevision = options.expectedRevision == null
    ? Number(current.revision)
    : requiredRevision(options.expectedRevision);
  assertRevision(`route ${normalizedModelId}`, expectedRevision, Number(current.revision));
  const primaryProfileId = requiredId(
    input.primaryProfileId || input.profileId || current.primaryProfileId,
    "primaryProfileId"
  );
  const backupProfileId = input.backupProfileId === undefined
    ? current.backupProfileId
    : nullableId(input.backupProfileId, "backupProfileId");
  validateAppliedProfile(database, primaryProfileId);
  if (backupProfileId) validateAppliedProfile(database, backupProfileId);
  if (backupProfileId === primaryProfileId) throw new Error("Image relay backup profile must differ from primary profile");
  const nextRevision = expectedRevision + 1;
  database.prepare(`
    UPDATE image_relay_routes
    SET primaryProfileId = ?, backupProfileId = ?, revision = ?, updatedAt = ?
    WHERE modelId = ? AND revision = ?
  `).run(primaryProfileId, backupProfileId, nextRevision, options.createdAt, normalizedModelId, expectedRevision);
  appendAudit(database, {
    idFactory: options.idFactory,
    eventType: "route_updated",
    profileId: primaryProfileId,
    profileRevision: database.prepare("SELECT appliedRevision FROM image_relay_profiles WHERE id = ?").get(primaryProfileId)?.appliedRevision,
    routeModelId: normalizedModelId,
    routeRevision: nextRevision,
    actor: options.actor,
    details: { previousRevision: expectedRevision, backupProfileId },
    createdAt: options.createdAt
  });
  return publicRoute(database.prepare("SELECT * FROM image_relay_routes WHERE modelId = ?").get(normalizedModelId));
}

function validateAppliedProfile(database, profileId) {
  const profile = database.prepare("SELECT state, enabled, appliedRevision FROM image_relay_profiles WHERE id = ?")
    .get(profileId);
  if (!profile || profile.state !== "active" || !Number(profile.enabled) || !Number(profile.appliedRevision)) {
    const error = new Error(`Image relay profile ${profileId} is not active and applied`);
    error.code = "IMAGE_RELAY_PROFILE_NOT_APPLIED";
    error.statusCode = 409;
    throw error;
  }
}

function appendAudit(database, event) {
  database.prepare(`
    INSERT INTO image_relay_audit_events (
      id, eventType, profileId, profileRevision, routeModelId, routeRevision,
      taskId, actor, detailsJson, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(event.idFactory()), event.eventType, event.profileId || null,
    event.profileRevision ?? null, event.routeModelId || null, event.routeRevision ?? null,
    event.taskId || null, cleanText(event.actor, 120), JSON.stringify(event.details || {}), event.createdAt
  );
}

function migrationSummary(database) {
  return {
    profileCount: Number(database.prepare("SELECT COUNT(*) AS count FROM image_relay_profiles").get().count),
    routeCount: Number(database.prepare("SELECT COUNT(*) AS count FROM image_relay_routes").get().count)
  };
}

function normalizeLegacyProfiles(config) {
  const result = [];
  const explicit = Array.isArray(config?.profiles) ? config.profiles : [];
  for (const profile of explicit) result.push(normalizeProfileInput(profile));
  for (const id of ["laozhang", "cliproxy", "grsai"]) {
    if (!config?.[id] || result.some((profile) => profile.id === id)) continue;
    result.push(normalizeProfileInput({ id, ...config[id] }));
  }
  return result;
}

function normalizeProfileInput(value = {}) {
  const id = requiredId(value.id || value.profileId, "profile id");
  const protocolId = cleanText(value.protocolId || value.protocol || id, 80) || id;
  const displayName = cleanText(value.displayName || value.name || id, 160) || id;
  const baseUrl = cleanText(value.baseUrl || value.apiBase || value.url, 2048);
  const apiKeyProvided = Object.prototype.hasOwnProperty.call(value, "apiKey");
  return {
    id,
    protocolId,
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
    protocolId: profile.protocolId || existing.protocolId,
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
  if (Array.isArray(value)) return value.map((modelId) => ({ modelId: normalizeModelId(modelId), primaryProfileId: profileId }));
  if (typeof value === "object") {
    return Object.entries(value).map(([modelId, route]) => ({
      modelId: normalizeModelId(modelId),
      primaryProfileId: route?.primaryProfileId || route?.profileId || profileId,
      backupProfileId: route?.backupProfileId
    }));
  }
  throw new Error("Image relay apply routes must be an array or object");
}

async function encryptedProfileResult(encrypt, profile, revision) {
  return encrypt({
    id: profile.id,
    protocolId: profile.protocolId,
    displayName: profile.displayName,
    baseUrl: profile.baseUrl,
    enabled: profile.enabled,
    modelMap: profile.modelMap,
    apiKey: profile.apiKey
  }, { profileId: profile.id, revision });
}

function normalizeEncryptedResult(result, apiKey) {
  if (result == null) throw new Error("Image relay profile encryption returned no envelope");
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
    protocolId: row.protocolId,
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
    protocolId: row.protocolId,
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
    modelId: row.modelId,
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
    modelId: row.modelId,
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
        SELECT 1 FROM image_relay_profile_revisions AS revision
        WHERE revision.profileId = profile.id
          AND revision.revision = profile.revision
          AND revision.apiKeyEnvelope IS NOT NULL
      ) AS apiKeyConfigured,
      (
        SELECT revision.apiKeyFingerprint FROM image_relay_profile_revisions AS revision
        WHERE revision.profileId = profile.id AND revision.revision = profile.revision
      ) AS apiKeyFingerprint
    FROM image_relay_profiles AS profile
    WHERE profile.id = ?
  `).get(profileId));
}

function normalizeModelId(value) {
  const modelId = cleanText(value, 80).toLowerCase().replace(/[\s-]+/g, "_");
  const aliases = {
    "nano_banana_pro_4k_vip": "nano_banana_pro",
    "nano_banana_2_4k_cl": "nano_banana_2",
    "gpt_image_2_vip": "gpt_image_2"
  };
  const normalized = aliases[modelId] || modelId;
  if (!IMAGE_RELAY_MODELS.includes(normalized)) throw new Error(`Unsupported image relay model: ${value}`);
  return normalized;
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
  if (expected !== actual) throw new ImageRelayRevisionConflictError(subject, expected, actual);
}

function requiredId(value, label, limit = 120) {
  const id = cleanText(value, limit);
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)) throw new Error(`Invalid image relay ${label}`);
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
  error.code = "IMAGE_RELAY_NOT_FOUND";
  error.statusCode = 404;
  return error;
}

export {
  IMAGE_RELAY_MODELS,
  IMAGE_RELAY_TABLES,
  ImageRelayRevisionConflictError,
  createImageRelayStore
};
