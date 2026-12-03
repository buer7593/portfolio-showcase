import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { DatabaseSync } from "./sqlite.js";

export const MODEL_RELAY_DISCOVERY_TABLES = Object.freeze([
  "model_relay_provider_credential_revisions",
  "model_relay_capability_channel_revisions",
  "model_relay_audio_capability_channel_revisions",
  "model_relay_discoveries",
  "model_relay_discovery_revisions",
  "model_relay_discovery_evidence",
  "model_relay_discovery_probes",
  "model_relay_discovery_audit_events"
]);

const LLM_ROUTE_IDS = new Set(["prompt_optimization", "requirement_analysis", "character_design", "character_reference", "story_workflow"]);
const IMAGE_ROUTE_IDS = new Set(["nano_banana_pro", "nano_banana_2", "gpt_image_2"]);
const MAX_SOURCE_BYTES = 512 * 1024;

export function createModelRelayDiscoveryStore({
  dbPath,
  database = null,
  now = () => new Date(),
  idFactory = () => randomUUID(),
  encrypt = null
} = {}) {
  if (!dbPath && !database) throw new Error("Model relay discovery store requires dbPath or database");
  let db = database;
  let initialized = false;
  let ownsDatabase = !database;

  function requireDb() {
    if (!db || !initialized) throw storeError("MODEL_RELAY_DISCOVERY_STORE_NOT_READY", "Model relay discovery store is not initialized", 503);
    return db;
  }

  function timestamp() {
    const value = typeof now === "function" ? now() : now;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) throw new Error("Invalid model relay discovery timestamp");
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

  async function initialize() {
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
    return { tables: [...MODEL_RELAY_DISCOVERY_TABLES] };
  }

  async function createDiscovery({ source, discovery, actor = "" } = {}) {
    const id = requiredId(idFactory(), "discovery id");
    const supplierId = normalizeSupplierId(discovery?.supplier?.supplierId);
    const normalizedSource = normalizeSource(source);
    const createdAt = timestamp();
    return transaction((database) => {
      if (database.prepare("SELECT 1 FROM model_relay_discoveries WHERE discoveryId = ?").get(id)) {
        throw storeError("MODEL_RELAY_DISCOVERY_EXISTS", "Discovery id already exists", 409);
      }
      database.prepare(`
        INSERT INTO model_relay_discoveries (
          discoveryId, supplierId, sourceType, sourceUrl, filename, sourceText,
          documentSha256, currentRevision, status, applicationRevision,
          appliedDiscoveryRevision, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'draft', 0, NULL, ?, ?)
      `).run(id, supplierId, normalizedSource.sourceType, normalizedSource.sourceUrl, normalizedSource.filename,
        normalizedSource.text, normalizedSource.sha256, createdAt, createdAt);
      insertDiscoveryRevision(database, id, 1, normalizedSource, discovery, actor, createdAt);
      appendAudit(database, "discovery_created", supplierId, actor, { discoveryId: id, discoveryRevision: 1, documentSha256: normalizedSource.sha256 }, createdAt);
      return readDiscovery(database, id);
    });
  }

  async function appendRevision(discoveryValue, { source, discovery, expectedRevision, actor = "" } = {}) {
    const id = requiredId(discoveryValue, "discovery id");
    const normalizedSource = normalizeSource(source);
    const createdAt = timestamp();
    return transaction((database) => {
      const current = requireDiscovery(database, id);
      assertRevision(expectedRevision, current.currentRevision);
      const supplierId = normalizeSupplierId(discovery?.supplier?.supplierId);
      if (supplierId !== current.supplierId) throw storeError("MODEL_RELAY_DISCOVERY_SUPPLIER_CONFLICT", "Reparse cannot change supplier identity", 409);
      const revision = Number(current.currentRevision) + 1;
      insertDiscoveryRevision(database, id, revision, normalizedSource, discovery, actor, createdAt);
      database.prepare(`
        UPDATE model_relay_discoveries
        SET sourceType = ?, sourceUrl = ?, filename = ?, sourceText = ?, documentSha256 = ?,
            currentRevision = ?, status = 'draft', updatedAt = ?
        WHERE discoveryId = ? AND currentRevision = ?
      `).run(normalizedSource.sourceType, normalizedSource.sourceUrl, normalizedSource.filename, normalizedSource.text,
        normalizedSource.sha256, revision, createdAt, id, current.currentRevision);
      appendAudit(database, "discovery_reparsed", supplierId, actor, { discoveryId: id, discoveryRevision: revision, previousRevision: Number(current.currentRevision), documentSha256: normalizedSource.sha256 }, createdAt);
      return readDiscovery(database, id);
    });
  }

  async function getDiscovery(discoveryValue) {
    return readDiscovery(requireDb(), requiredId(discoveryValue, "discovery id"));
  }

  async function listDiscoveries({ limit = 100 } = {}) {
    const boundedLimit = Math.max(1, Math.min(200, Number(limit) || 100));
    return requireDb().prepare(`
      SELECT discoveryId FROM model_relay_discoveries ORDER BY updatedAt DESC, discoveryId LIMIT ?
    `).all(boundedLimit).map((row) => readDiscovery(requireDb(), row.discoveryId));
  }

  async function getDiscoverySource(discoveryValue) {
    const row = requireDiscovery(requireDb(), requiredId(discoveryValue, "discovery id"));
    return Object.freeze({
      sourceType: row.sourceType,
      sourceUrl: row.sourceUrl || "",
      filename: row.filename || "",
      text: row.sourceText,
      sha256: row.documentSha256,
      redactionCount: 0
    });
  }

  async function listRevisions(discoveryValue) {
    const id = requiredId(discoveryValue, "discovery id");
    requireDiscovery(requireDb(), id);
    return requireDb().prepare(`
      SELECT discoveryId, revision, documentSha256, canApply, status, createdBy, createdAt
      FROM model_relay_discovery_revisions WHERE discoveryId = ? ORDER BY revision DESC
    `).all(id).map(publicRevision);
  }

  async function appendProbe(discoveryValue, revisionValue, result, { actor = "" } = {}) {
    const id = requiredId(discoveryValue, "discovery id");
    const revision = requiredRevision(revisionValue);
    const createdAt = timestamp();
    return transaction((database) => {
      const current = requireDiscovery(database, id);
      if (!database.prepare("SELECT 1 FROM model_relay_discovery_revisions WHERE discoveryId = ? AND revision = ?").get(id, revision)) {
        throw storeError("MODEL_RELAY_DISCOVERY_REVISION_NOT_FOUND", "Discovery revision was not found", 404);
      }
      const status = String(result?.status || "failed").slice(0, 40);
      database.prepare(`
        INSERT INTO model_relay_discovery_probes (discoveryId, discoveryRevision, status, resultJson, createdBy, createdAt)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, revision, status, JSON.stringify(result || {}), cleanText(actor, 160), createdAt);
      appendAudit(database, "discovery_probe_recorded", current.supplierId, actor, { discoveryId: id, discoveryRevision: revision, status }, createdAt);
      return Object.freeze({ discoveryId: id, discoveryRevision: revision, ...structuredClone(result) });
    });
  }

  async function applyDiscovery(discoveryValue, { expectedRevision, apiKey = "", actor = "" } = {}) {
    const id = requiredId(discoveryValue, "discovery id");
    const revision = requiredRevision(expectedRevision);
    return applyRevision(id, revision, { apiKey, actor, eventType: "discovery_applied" });
  }

  async function rollbackDiscovery(discoveryValue, { targetRevision, actor = "" } = {}) {
    const id = requiredId(discoveryValue, "discovery id");
    const revision = requiredRevision(targetRevision);
    return applyRevision(id, revision, { apiKey: "", actor, eventType: "discovery_rollback_applied" });
  }

  async function applyRevision(id, revision, { apiKey, actor, eventType }) {
    const createdAt = timestamp();
    const preparedCredential = apiKey ? await prepareCredential(apiKey) : null;
    return transaction((database) => {
      const current = requireDiscovery(database, id);
      if (eventType === "discovery_applied") assertRevision(revision, current.currentRevision);
      const revisionRow = database.prepare("SELECT * FROM model_relay_discovery_revisions WHERE discoveryId = ? AND revision = ?").get(id, revision);
      if (!revisionRow) throw storeError("MODEL_RELAY_DISCOVERY_REVISION_NOT_FOUND", "Discovery revision was not found", 404);
      const discovery = parseJson(revisionRow.discoveryJson, {});
      if (!revisionRow.canApply || discovery.canApply !== true || !Array.isArray(discovery.channels)
          || !discovery.channels.length || discovery.channels.some((channel) => channel.canApply !== true)) {
        throw storeError("MODEL_RELAY_DISCOVERY_CANNOT_APPLY", "Discovery cannot apply while protocol is unknown, conflicting, unverified, or unsupported", 409);
      }
      let credentialRevision = latestCredentialRevision(database, current.supplierId);
      if (preparedCredential) {
        credentialRevision = credentialRevision + 1;
        database.prepare(`
          INSERT INTO model_relay_provider_credential_revisions
            (supplierId, revision, envelopeJson, fingerprint, createdBy, createdAt)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(current.supplierId, credentialRevision, JSON.stringify(preparedCredential.envelope), preparedCredential.fingerprint, cleanText(actor, 160), createdAt);
      }
      const applicationRevision = Number(current.applicationRevision || 0) + 1;
      for (const channel of discovery.channels) {
        const channelId = requiredId(channel.channelId, "channel id");
        const channelTable = capabilityChannelTable(channel.capabilityType);
        const channelRevision = latestChannelRevision(database, current.supplierId, channelId) + 1;
        database.prepare(`
          INSERT INTO ${channelTable} (
            supplierId, channelId, revision, applicationRevision, discoveryId,
            discoveryRevision, capabilityType, protocolFamily, adapterId,
            credentialRevision, status, channelJson, createdBy, createdAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'applied', ?, ?, ?)
        `).run(current.supplierId, channelId, channelRevision, applicationRevision, id, revision,
          channel.capabilityType, channel.protocolFamily, channel.adapterId,
          credentialRevision || null, JSON.stringify(channel), cleanText(actor, 160), createdAt);
      }
      database.prepare(`
        UPDATE model_relay_discoveries
        SET status = 'applied', applicationRevision = ?, appliedDiscoveryRevision = ?, updatedAt = ?
        WHERE discoveryId = ?
      `).run(applicationRevision, revision, createdAt, id);
      appendAudit(database, eventType, current.supplierId, actor, {
        discoveryId: id,
        discoveryRevision: revision,
        applicationRevision,
        channelIds: discovery.channels.map((channel) => channel.channelId),
        credentialRevision: credentialRevision || null
      }, createdAt);
      return readApplication(database, id, applicationRevision);
    });
  }

  async function listCapabilityChannels(supplierValue = "") {
    const supplierId = supplierValue ? normalizeSupplierId(supplierValue) : "";
    const rows = requireDb().prepare(`
      SELECT * FROM (
        SELECT * FROM model_relay_capability_channel_revisions
        UNION ALL
        SELECT * FROM model_relay_audio_capability_channel_revisions
      )
      ${supplierId ? "WHERE supplierId = ?" : ""}
      ORDER BY supplierId, channelId, applicationRevision DESC, revision DESC
    `).all(...(supplierId ? [supplierId] : []));
    const seen = new Set();
    return rows.filter((row) => {
      const key = `${row.supplierId}:${row.channelId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(publicChannel);
  }

  async function countLegacyRoutes() {
    const exists = requireDb().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'model_relay_routes'").get();
    if (!exists) return 0;
    return Number(requireDb().prepare("SELECT COUNT(*) AS count FROM model_relay_routes").get()?.count || 0);
  }

  async function migrateExistingModelRelays({ actor = "migration:model-relay-discovery" } = {}) {
    const database = requireDb();
    const table = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'model_relay_connection_revisions'").get();
    if (!table) return { migrated: false, reason: "legacy_table_missing", suppliers: [] };
    const rows = database.prepare(`
      SELECT c.* FROM model_relay_connection_revisions c
      JOIN model_relay_providers p ON p.id = c.providerId AND p.appliedRevision = c.providerRevision
      ORDER BY c.providerId, c.connectionId
    `).all();
    const groups = new Map();
    for (const row of rows) {
      if (!groups.has(row.providerId)) groups.set(row.providerId, []);
      groups.get(row.providerId).push(row);
    }
    for (const [supplierId, items] of groups) {
      const fingerprints = new Set(items.map((item) => String(item.apiKeyFingerprint || "")).filter(Boolean));
      if (fingerprints.size > 1) throw storeError("MODEL_RELAY_DISCOVERY_CREDENTIAL_CONFLICT", `Existing ${supplierId} credentials do not share one fingerprint`, 409);
    }
    const createdAt = timestamp();
    return transaction((handle) => {
      const suppliers = [];
      for (const [supplierId, items] of groups) {
        normalizeSupplierId(supplierId);
        if (handle.prepare("SELECT 1 FROM model_relay_capability_channel_revisions WHERE supplierId = ? AND discoveryId = 'legacy-migration'").get(supplierId)) continue;
        const fingerprint = String(items[0]?.apiKeyFingerprint || "");
        let credentialRevision = latestCredentialRevision(handle, supplierId);
        if (fingerprint && items[0]?.apiKeyEnvelope) {
          credentialRevision += 1;
          handle.prepare(`INSERT INTO model_relay_provider_credential_revisions
            (supplierId, revision, envelopeJson, fingerprint, createdBy, createdAt) VALUES (?, ?, ?, ?, ?, ?)`)
            .run(supplierId, credentialRevision, String(items[0].apiKeyEnvelope), fingerprint, actor, createdAt);
        }
        const capabilityTypes = new Set();
        for (const item of items) {
          const capabilities = Object.keys(parseJson(item.capabilitiesJson, {}));
          if (capabilities.some((id) => ["prompt_optimization", "requirement_analysis", "character_design", "character_reference", "story_workflow"].includes(id))) capabilityTypes.add("llm");
          if (capabilities.some((id) => ["nano_banana_pro", "nano_banana_2", "gpt_image_2"].includes(id))) capabilityTypes.add("image");
        }
        for (const capabilityType of capabilityTypes) {
          const channelId = `${supplierId}-${capabilityType}`;
          const source = items.find((item) => Object.keys(parseJson(item.capabilitiesJson, {})).some((id) => capabilityType === "llm" ? LLM_ROUTE_IDS.has(id) : IMAGE_ROUTE_IDS.has(id))) || items[0];
          const adapterId = supplierId === "laozhang" || source.adapterMode === "laozhang"
            ? "laozhang_native"
            : (source.adapterMode || source.compatibilityMode);
          const channel = {
            channelId,
            capabilityType,
            baseUrl: source.baseUrl,
            protocolFamily: source.compatibilityMode === "gemini" ? "gemini_native" : source.compatibilityMode === "async_task" ? "async_task" : "openai_compatible",
            adapterId,
            migrated: true
          };
          handle.prepare(`INSERT INTO model_relay_capability_channel_revisions
            (supplierId, channelId, revision, applicationRevision, discoveryId, discoveryRevision,
             capabilityType, protocolFamily, adapterId, credentialRevision, status, channelJson, createdBy, createdAt)
            VALUES (?, ?, 1, 1, 'legacy-migration', 1, ?, ?, ?, ?, 'applied', ?, ?, ?)`)
            .run(supplierId, channelId, capabilityType, channel.protocolFamily, channel.adapterId,
              credentialRevision || null, JSON.stringify(channel), actor, createdAt);
        }
        appendAudit(handle, "legacy_migration_applied", supplierId, actor, {
          discoveryId: "legacy-migration",
          discoveryRevision: 1,
          channelIds: [...capabilityTypes].map((capabilityType) => `${supplierId}-${capabilityType}`),
          credentialRevision: credentialRevision || null
        }, createdAt);
        suppliers.push(supplierId);
      }
      return { migrated: suppliers.length > 0, reason: suppliers.length ? "migrated" : "already_migrated", suppliers };
    });
  }

  async function close() {
    if (db && ownsDatabase) db.close();
    db = null;
    initialized = false;
  }

  async function prepareCredential(apiKey) {
    const value = String(apiKey || "").trim();
    if (!value) return null;
    if (typeof encrypt !== "function") throw storeError("MODEL_RELAY_DISCOVERY_ENCRYPTION_REQUIRED", "Credential encryption is not configured", 503);
    const result = await encrypt(value);
    const envelope = result && typeof result === "object" ? (result.envelope ?? result.encrypted ?? result.ciphertext ?? result) : result;
    const fingerprint = cleanText(result?.fingerprint || result?.apiKeyFingerprint, 256);
    if (!envelope || !fingerprint) throw storeError("MODEL_RELAY_DISCOVERY_ENCRYPTION_INVALID", "Credential encryption result is incomplete", 503);
    return { envelope, fingerprint };
  }

  return Object.freeze({
    initialize,
    createDiscovery,
    appendRevision,
    getDiscovery,
    listDiscoveries,
    getDiscoverySource,
    listRevisions,
    appendProbe,
    applyDiscovery,
    rollbackDiscovery,
    listCapabilityChannels,
    countLegacyRoutes,
    migrateExistingModelRelays,
    close
  });
}

function createSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS model_relay_discoveries (
      discoveryId TEXT PRIMARY KEY,
      supplierId TEXT NOT NULL,
      sourceType TEXT NOT NULL,
      sourceUrl TEXT NOT NULL DEFAULT '',
      filename TEXT NOT NULL DEFAULT '',
      sourceText TEXT NOT NULL,
      documentSha256 TEXT NOT NULL,
      currentRevision INTEGER NOT NULL CHECK (currentRevision > 0),
      status TEXT NOT NULL CHECK (status IN ('draft', 'applied', 'failed')),
      applicationRevision INTEGER NOT NULL DEFAULT 0,
      appliedDiscoveryRevision INTEGER,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS model_relay_discovery_revisions (
      discoveryId TEXT NOT NULL,
      revision INTEGER NOT NULL,
      documentSha256 TEXT NOT NULL,
      discoveryJson TEXT NOT NULL,
      canApply INTEGER NOT NULL,
      status TEXT NOT NULL,
      createdBy TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL,
      PRIMARY KEY (discoveryId, revision),
      FOREIGN KEY (discoveryId) REFERENCES model_relay_discoveries(discoveryId)
    );
    CREATE TABLE IF NOT EXISTS model_relay_discovery_evidence (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      discoveryId TEXT NOT NULL,
      discoveryRevision INTEGER NOT NULL,
      fieldPath TEXT NOT NULL,
      quote TEXT NOT NULL,
      sourceLocation TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (discoveryId, discoveryRevision) REFERENCES model_relay_discovery_revisions(discoveryId, revision)
    );
    CREATE TABLE IF NOT EXISTS model_relay_discovery_probes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      discoveryId TEXT NOT NULL,
      discoveryRevision INTEGER NOT NULL,
      status TEXT NOT NULL,
      resultJson TEXT NOT NULL,
      createdBy TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL,
      FOREIGN KEY (discoveryId, discoveryRevision) REFERENCES model_relay_discovery_revisions(discoveryId, revision)
    );
    CREATE TABLE IF NOT EXISTS model_relay_provider_credential_revisions (
      supplierId TEXT NOT NULL,
      revision INTEGER NOT NULL,
      envelopeJson TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      createdBy TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL,
      PRIMARY KEY (supplierId, revision)
    );
    CREATE TABLE IF NOT EXISTS model_relay_capability_channel_revisions (
      supplierId TEXT NOT NULL,
      channelId TEXT NOT NULL,
      revision INTEGER NOT NULL,
      applicationRevision INTEGER NOT NULL,
      discoveryId TEXT NOT NULL,
      discoveryRevision INTEGER NOT NULL,
      capabilityType TEXT NOT NULL CHECK (capabilityType IN ('llm', 'image', 'video')),
      protocolFamily TEXT NOT NULL,
      adapterId TEXT NOT NULL,
      credentialRevision INTEGER,
      status TEXT NOT NULL CHECK (status IN ('draft', 'applied', 'rolled_back')),
      channelJson TEXT NOT NULL,
      createdBy TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL,
      PRIMARY KEY (supplierId, channelId, revision)
    );
    CREATE TABLE IF NOT EXISTS model_relay_audio_capability_channel_revisions (
      supplierId TEXT NOT NULL,
      channelId TEXT NOT NULL,
      revision INTEGER NOT NULL,
      applicationRevision INTEGER NOT NULL,
      discoveryId TEXT NOT NULL,
      discoveryRevision INTEGER NOT NULL,
      capabilityType TEXT NOT NULL CHECK (capabilityType = 'audio'),
      protocolFamily TEXT NOT NULL,
      adapterId TEXT NOT NULL,
      credentialRevision INTEGER,
      status TEXT NOT NULL CHECK (status IN ('draft', 'applied', 'rolled_back')),
      channelJson TEXT NOT NULL,
      createdBy TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL,
      PRIMARY KEY (supplierId, channelId, revision)
    );
    CREATE TABLE IF NOT EXISTS model_relay_discovery_audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      eventType TEXT NOT NULL,
      providerId TEXT,
      providerRevision INTEGER,
      connectionId TEXT,
      routeId TEXT,
      routeRevision INTEGER,
      taskId TEXT,
      actor TEXT NOT NULL DEFAULT '',
      detailsJson TEXT NOT NULL DEFAULT '{}',
      createdAt TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS model_relay_discovery_audit_events_no_update
      BEFORE UPDATE ON model_relay_discovery_audit_events
      BEGIN SELECT RAISE(ABORT, 'model relay discovery audit events are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_discovery_audit_events_no_delete
      BEFORE DELETE ON model_relay_discovery_audit_events
      BEGIN SELECT RAISE(ABORT, 'model relay discovery audit events are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_discovery_revisions_no_update
      BEFORE UPDATE ON model_relay_discovery_revisions
      BEGIN SELECT RAISE(ABORT, 'model relay discovery revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_discovery_revisions_no_delete
      BEFORE DELETE ON model_relay_discovery_revisions
      BEGIN SELECT RAISE(ABORT, 'model relay discovery revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_discovery_evidence_no_update
      BEFORE UPDATE ON model_relay_discovery_evidence
      BEGIN SELECT RAISE(ABORT, 'model relay discovery evidence is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_discovery_evidence_no_delete
      BEFORE DELETE ON model_relay_discovery_evidence
      BEGIN SELECT RAISE(ABORT, 'model relay discovery evidence is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_discovery_probes_no_update
      BEFORE UPDATE ON model_relay_discovery_probes
      BEGIN SELECT RAISE(ABORT, 'model relay discovery probes are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_discovery_probes_no_delete
      BEFORE DELETE ON model_relay_discovery_probes
      BEGIN SELECT RAISE(ABORT, 'model relay discovery probes are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_provider_credential_revisions_no_update
      BEFORE UPDATE ON model_relay_provider_credential_revisions
      BEGIN SELECT RAISE(ABORT, 'model relay provider credential revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_provider_credential_revisions_no_delete
      BEFORE DELETE ON model_relay_provider_credential_revisions
      BEGIN SELECT RAISE(ABORT, 'model relay provider credential revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_capability_channel_revisions_no_update
      BEFORE UPDATE ON model_relay_capability_channel_revisions
      BEGIN SELECT RAISE(ABORT, 'model relay capability channel revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_capability_channel_revisions_no_delete
      BEFORE DELETE ON model_relay_capability_channel_revisions
      BEGIN SELECT RAISE(ABORT, 'model relay capability channel revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_audio_capability_channel_revisions_no_update
      BEFORE UPDATE ON model_relay_audio_capability_channel_revisions
      BEGIN SELECT RAISE(ABORT, 'model relay audio capability channel revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_audio_capability_channel_revisions_no_delete
      BEFORE DELETE ON model_relay_audio_capability_channel_revisions
      BEGIN SELECT RAISE(ABORT, 'model relay audio capability channel revisions are append-only'); END;
    CREATE INDEX IF NOT EXISTS idx_model_relay_discovery_supplier ON model_relay_discoveries(supplierId, updatedAt);
    CREATE INDEX IF NOT EXISTS idx_model_relay_channel_latest ON model_relay_capability_channel_revisions(supplierId, channelId, applicationRevision DESC);
    CREATE INDEX IF NOT EXISTS idx_model_relay_audio_channel_latest ON model_relay_audio_capability_channel_revisions(supplierId, channelId, applicationRevision DESC);
  `);
}

function insertDiscoveryRevision(db, id, revision, source, discovery, actor, createdAt) {
  const canApply = discovery?.canApply === true && Array.isArray(discovery?.channels) && discovery.channels.every((channel) => channel.canApply === true);
  db.prepare(`
    INSERT INTO model_relay_discovery_revisions
      (discoveryId, revision, documentSha256, discoveryJson, canApply, status, createdBy, createdAt)
    VALUES (?, ?, ?, ?, ?, 'draft', ?, ?)
  `).run(id, revision, source.sha256, JSON.stringify(discovery || {}), canApply ? 1 : 0, cleanText(actor, 160), createdAt);
  const evidence = collectEvidence(discovery);
  const insert = db.prepare(`
    INSERT INTO model_relay_discovery_evidence
      (discoveryId, discoveryRevision, fieldPath, quote, sourceLocation, createdAt)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const item of evidence) insert.run(id, revision, item.field, item.quote, item.sourceLocation, createdAt);
}

function readDiscovery(db, id) {
  const row = requireDiscovery(db, id);
  const revision = db.prepare("SELECT * FROM model_relay_discovery_revisions WHERE discoveryId = ? AND revision = ?").get(id, row.currentRevision);
  const probes = db.prepare("SELECT * FROM model_relay_discovery_probes WHERE discoveryId = ? ORDER BY id DESC").all(id).map((item) => ({
    id: Number(item.id),
    discoveryRevision: Number(item.discoveryRevision),
    status: item.status,
    result: parseJson(item.resultJson, {}),
    createdAt: item.createdAt
  }));
  const audit = db.prepare("SELECT * FROM model_relay_discovery_audit_events WHERE providerId = ? ORDER BY id DESC LIMIT 500").all(row.supplierId)
    .map(publicAudit)
    .filter((item) => item.details.discoveryId === id);
  return Object.freeze({
    id: row.discoveryId,
    supplierId: row.supplierId,
    sourceType: row.sourceType,
    sourceUrl: row.sourceUrl || "",
    filename: row.filename || "",
    documentSha256: row.documentSha256,
    revision: Number(row.currentRevision),
    status: row.status,
    applicationRevision: Number(row.applicationRevision || 0),
    appliedDiscoveryRevision: row.appliedDiscoveryRevision == null ? null : Number(row.appliedDiscoveryRevision),
    canApply: Boolean(revision.canApply),
    discovery: parseJson(revision.discoveryJson, {}),
    probes,
    audit,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  });
}

function readApplication(db, id, applicationRevision) {
  const row = requireDiscovery(db, id);
  const channels = db.prepare(`
    SELECT * FROM (
      SELECT * FROM model_relay_capability_channel_revisions
      UNION ALL
      SELECT * FROM model_relay_audio_capability_channel_revisions
    )
    WHERE discoveryId = ? AND applicationRevision = ? ORDER BY channelId
  `).all(id, applicationRevision).map(publicChannel);
  const credentialRevision = Math.max(0, ...channels.map((channel) => Number(channel.credentialRevision || 0)));
  const credential = credentialRevision
    ? db.prepare("SELECT fingerprint FROM model_relay_provider_credential_revisions WHERE supplierId = ? AND revision = ?").get(row.supplierId, credentialRevision)
    : null;
  return Object.freeze({
    id,
    supplierId: row.supplierId,
    status: row.status,
    applicationRevision,
    appliedDiscoveryRevision: Number(row.appliedDiscoveryRevision),
    credentialConfigured: Boolean(credential),
    credentialFingerprint: credential?.fingerprint || null,
    channels
  });
}

function publicChannel(row) {
  const channel = parseJson(row.channelJson, {});
  return Object.freeze({
    ...channel,
    supplierId: row.supplierId,
    channelId: row.channelId,
    revision: Number(row.revision),
    applicationRevision: Number(row.applicationRevision),
    discoveryId: row.discoveryId,
    discoveryRevision: Number(row.discoveryRevision),
    capabilityType: row.capabilityType,
    protocolFamily: row.protocolFamily,
    adapterId: row.adapterId,
    credentialRevision: row.credentialRevision == null ? null : Number(row.credentialRevision),
    status: row.status,
    createdAt: row.createdAt
  });
}

function capabilityChannelTable(capabilityType) {
  return capabilityType === "audio"
    ? "model_relay_audio_capability_channel_revisions"
    : "model_relay_capability_channel_revisions";
}

function latestChannelRevision(db, supplierId, channelId) {
  return Number(db.prepare(`
    SELECT COALESCE(MAX(revision), 0) AS revision FROM (
      SELECT revision FROM model_relay_capability_channel_revisions WHERE supplierId = ? AND channelId = ?
      UNION ALL
      SELECT revision FROM model_relay_audio_capability_channel_revisions WHERE supplierId = ? AND channelId = ?
    )
  `).get(supplierId, channelId, supplierId, channelId)?.revision || 0);
}

function publicRevision(row) {
  return Object.freeze({
    discoveryId: row.discoveryId,
    revision: Number(row.revision),
    documentSha256: row.documentSha256,
    canApply: Boolean(row.canApply),
    status: row.status,
    createdBy: row.createdBy || "",
    createdAt: row.createdAt
  });
}

function publicAudit(row) {
  return Object.freeze({ id: Number(row.id), eventType: row.eventType, actor: row.actor || "", details: parseJson(row.detailsJson, {}), createdAt: row.createdAt });
}

function appendAudit(db, eventType, supplierId, actor, details, createdAt) {
  db.prepare(`
    INSERT INTO model_relay_discovery_audit_events
      (eventType, providerId, providerRevision, connectionId, routeId, routeRevision, taskId, actor, detailsJson, createdAt)
    VALUES (?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?, ?)
  `).run(eventType, supplierId, cleanText(actor, 160), JSON.stringify(details || {}), createdAt);
}

function latestCredentialRevision(db, supplierId) {
  return Number(db.prepare("SELECT COALESCE(MAX(revision), 0) AS revision FROM model_relay_provider_credential_revisions WHERE supplierId = ?").get(supplierId)?.revision || 0);
}

function requireDiscovery(db, id) {
  const row = db.prepare("SELECT * FROM model_relay_discoveries WHERE discoveryId = ?").get(id);
  if (!row) throw storeError("MODEL_RELAY_DISCOVERY_NOT_FOUND", "Discovery was not found", 404);
  return row;
}

function collectEvidence(value) {
  const items = [];
  const stack = [value];
  while (stack.length) {
    const current = stack.pop();
    if (!current || typeof current !== "object") continue;
    if (typeof current.field === "string" && typeof current.quote === "string" && typeof current.sourceLocation === "string") {
      items.push({ field: current.field.slice(0, 240), quote: current.quote.slice(0, 2000), sourceLocation: current.sourceLocation.slice(0, 240) });
      continue;
    }
    for (const child of Object.values(current)) stack.push(child);
  }
  return items;
}

function normalizeSource(source) {
  if (!source || typeof source !== "object") throw storeError("MODEL_RELAY_DISCOVERY_SOURCE_INVALID", "Discovery source is required", 422);
  const text = String(source.text || "");
  const sha256 = String(source.sha256 || "").toLowerCase();
  const sourceType = String(source.sourceType || "");
  const actualSha256 = createHash("sha256").update(text, "utf8").digest("hex");
  if (!text || Buffer.byteLength(text, "utf8") > MAX_SOURCE_BYTES || !["url", "markdown", "md_file"].includes(sourceType)
      || !/^[a-f0-9]{64}$/.test(sha256) || sha256 !== actualSha256) {
    throw storeError("MODEL_RELAY_DISCOVERY_SOURCE_INVALID", "Discovery source text, type, size, or digest is invalid", 422);
  }
  return {
    sourceType,
    sourceUrl: cleanText(source.sourceUrl, 2000),
    filename: cleanText(source.filename, 500),
    text,
    sha256
  };
}

function normalizeSupplierId(value) {
  const id = requiredId(value, "supplier id").toLowerCase();
  return id;
}

function requiredId(value, label) {
  const id = String(value || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{2,159}$/.test(id)) throw storeError("MODEL_RELAY_DISCOVERY_ID_INVALID", `${label} is invalid`, 422);
  return id;
}

function requiredRevision(value) {
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision < 1) throw storeError("MODEL_RELAY_DISCOVERY_REVISION_INVALID", "Discovery revision is invalid", 422);
  return revision;
}

function assertRevision(expected, actual) {
  if (requiredRevision(expected) !== Number(actual)) throw storeError("MODEL_RELAY_DISCOVERY_REVISION_CONFLICT", `Discovery revision conflict: expected ${expected}, actual ${actual}`, 409);
}

function cleanText(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function parseJson(value, fallback) {
  try { return JSON.parse(value); } catch { return fallback; }
}

function storeError(code, message, statusCode) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}
