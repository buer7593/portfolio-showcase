import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { MODEL_RELAY_ROUTE_DEFINITIONS, MODEL_RELAY_ROUTE_IDS, modelRelayRouteDefinition, modelRelayRouteOperation, modelRelayRouteModality, modelRelayModelSupportsRoute } from "./public/model-relay-route-definitions.js";
import path from "node:path";

import { DatabaseSync } from "./sqlite.js";
import {parseVideoPriceCatalog, parseImagePriceCatalog, IMAGE_MODELS, workflowHash} from './src/mandrama/video-workflow.js';
import {imageRouteId, publicImageBinding} from './model-relay-router.js';
import { banana21ConnectionIssue, modelRelayImageRouteMatches, modelRelayArkRouteMatches } from "./public/model-relay-route-definitions.js";
import {
  DEFAULT_MODEL_RELAY_PROVIDER_SERVICE_CATALOGS,
  normalizeModelRelayCatalog,
  selectModelRelayModel,
  normalizeModelRelayServiceCatalog,
  summarizeModelRelayServiceCatalog,
  summarizeModelRelayCatalog
} from "./model-relay-protocols.js";

export { MODEL_RELAY_ROUTE_IDS };
const LEGACY_ROUTE_IDS = MODEL_RELAY_ROUTE_DEFINITIONS.filter(item => item.legacy).map(item => item.routeId);
const LEGACY_IMAGE_ROUTE_IDS = MODEL_RELAY_ROUTE_DEFINITIONS.filter(item => item.legacy && item.modality === "image").map(item => item.routeId);
const LEGACY_TEXT_ROUTE_IDS = MODEL_RELAY_ROUTE_DEFINITIONS.filter(item => item.legacy && item.modality === "llm").map(item => item.routeId);

export const MODEL_RELAY_TABLES = Object.freeze([
  "model_relay_providers",
  "model_relay_provider_revisions",
  "model_relay_connection_revisions",
  "model_relay_routes",
  "model_relay_task_bindings",
  "model_relay_audit_events",
  "model_relay_meta"
]);

const FIXED_PROVIDER_DIRECTORY = Object.freeze([
  Object.freeze({ id: "cliproxy", displayName: "CLIProxy" }),
  Object.freeze({ id: "grsai", displayName: "GRSAI" }),
  Object.freeze({ id: "laozhang", displayName: "LaoZhang" }),
  Object.freeze({ id: "openai", displayName: "OpenAI" }),
  Object.freeze({ id: "gemini", displayName: "Gemini" }),
  Object.freeze({ id: "apimart", displayName: "ApiMart" })
]);
export class ModelRelayRevisionConflictError extends Error {
  constructor(subject, expectedRevision, actualRevision) {
    super(`${subject} revision conflict: expected ${expectedRevision}, actual ${actualRevision}`);
    this.name = "ModelRelayRevisionConflictError";
    this.code = "MODEL_RELAY_REVISION_CONFLICT";
    this.statusCode = 409;
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}

export function createModelRelayStore({
  dbPath,
  database = null,
  now = () => new Date(),
  idFactory = () => randomUUID(),
  encrypt = null,
  decrypt = null
} = {}) {
  if (!dbPath && !database) throw new Error("Model relay store requires dbPath or database");
  let db = database;
  let initialized = false;
  let ownsDatabase = !database;

  function requireDb() {
    if (!db || !initialized) throw new Error("Model relay store is not initialized");
    return db;
  }

  function timestamp() {
    const value = typeof now === "function" ? now() : now;
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) throw new Error("Invalid model relay timestamp");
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
    const legacyConfig = options.legacyConfig || options.legacy || null;
    const migration = legacyConfig ? await importLegacy(legacyConfig) : { imported: false, reason: "not_requested" };
    const normalization = await normalizeLegacyV2();
    const providerDirectory = await normalizeProviderDirectoryV3();
    const createdAt = timestamp();
    transaction((databaseHandle) => {
      const insert = databaseHandle.prepare(`
        INSERT OR IGNORE INTO model_relay_routes
          (routeId, connectionId, revision, createdAt, updatedAt)
        VALUES (?, NULL, 1, ?, ?)
      `);
      for (const routeId of MODEL_RELAY_ROUTE_IDS) insert.run(routeId, createdAt, createdAt);
    });
    return { ...(await listBundle()), migration: { ...migration, normalization, providerDirectory } };
  }

  async function importLegacy(legacyConfig) {
    const current = requireDb();
    const existing = current.prepare("SELECT value FROM model_relay_meta WHERE key = 'model_relay_import_v1'").get();
    if (existing) return { imported: false, reason: "already_imported" };
    const providerMap = new Map();
    const routeConnections = new Map();
    const legacyProviderAliases = new Map();
    const ensureProvider = (profile) => {
      const providerId = requiredId(profile.id || profile.profileId, "legacy provider id");
      requireFixedProvider(providerId);
      if (!providerMap.has(providerId)) {
        providerMap.set(providerId, {
          id: providerId,
          displayName: cleanText(profile.displayName || profile.name || providerId, 160) || providerId,
          enabled: profile.enabled !== false,
          connections: []
        });
      }
      return providerMap.get(providerId);
    };
    for (const profile of legacyConfig?.image?.profiles || []) {
      const provider = ensureProvider(profile);
      if (provider.id === "laozhang") {
        provider.connections.push({
          id: "laozhang-gemini", displayName: "Gemini 图片连接", compatibilityMode: "gemini",
          baseUrl: profile.baseUrl || "", apiKey: profile.apiKey || "", enabled: profile.enabled !== false,
          capabilities: {
            nano_banana_pro: ["generation", "edit"],
            nano_banana_2: ["generation", "edit"]
          },
          modelMap: {
            nano_banana_pro: profile.modelMap?.nano_banana_pro || "",
            nano_banana_2: profile.modelMap?.nano_banana_2 || ""
          }, legacySource: "image:laozhang"
        });
        provider.connections.push({
          id: "laozhang-openai", displayName: "OpenAI 图片连接", compatibilityMode: "openai",
          baseUrl: profile.baseUrl || "", apiKey: profile.apiKey || "", enabled: profile.enabled !== false,
          capabilities: { gpt_image_2: ["generation", "edit", "mask_edit"] },
          modelMap: { gpt_image_2: profile.modelMap?.gpt_image_2 || "" }, legacySource: "image:laozhang"
        });
        routeConnections.set("nano_banana_pro", "laozhang-gemini");
        routeConnections.set("nano_banana_2", "laozhang-gemini");
        routeConnections.set("gpt_image_2", "laozhang-openai");
      } else {
        const connectionId = `${provider.id}-image`;
        const mode = provider.id === "grsai" ? "async_task" : "openai";
        const capabilities = {};
        const modelMap = {};
        for (const routeId of LEGACY_IMAGE_ROUTE_IDS) {
          if (!profile.modelMap?.[routeId]) continue;
          capabilities[routeId] = routeId === "gpt_image_2"
            ? ["generation", "edit", "mask_edit"]
            : ["generation", "edit"];
          modelMap[routeId] = profile.modelMap[routeId];
        }
        provider.connections.push({
          id: connectionId, displayName: `${provider.displayName} 图片连接`, compatibilityMode: mode,
          baseUrl: profile.baseUrl || "", apiKey: profile.apiKey || "", enabled: profile.enabled !== false,
          capabilities, modelMap, legacySource: `image:${provider.id}`
        });
      }
    }
    for (const [routeId, providerId] of Object.entries(legacyConfig?.image?.routes || {})) {
      const normalizedRouteId = normalizeRouteId(routeId);
      const normalizedProviderId = requiredId(providerId, "legacy image route provider id");
      requireFixedProvider(normalizedProviderId);
      routeConnections.set(
        normalizedRouteId,
        normalizedProviderId === "laozhang"
          ? (normalizedRouteId === "gpt_image_2" ? "laozhang-openai" : "laozhang-gemini")
          : `${normalizedProviderId}-image`
      );
    }
    for (const profile of legacyConfig?.llm?.profiles || []) {
      const legacyProviderId = requiredId(profile.id || profile.profileId, "legacy provider id");
      const providerId = classifyLegacyProviderId(profile);
      legacyProviderAliases.set(legacyProviderId, providerId);
      const provider = ensureProvider({
        ...profile,
        id: providerId,
        displayName: FIXED_PROVIDER_DIRECTORY.find((item) => item.id === providerId)?.displayName
          || profile.displayName
          || profile.name
          || providerId
      });
      const connectionId = `${provider.id}-llm`;
      const capabilities = {};
      const modelMap = {};
      for (const routeId of LEGACY_TEXT_ROUTE_IDS) {
        if (!profile.modelMap?.[routeId]) continue;
        capabilities[routeId] = routeId === "character_reference" ? ["responses", "web_search"] : ["chat"];
        modelMap[routeId] = profile.modelMap[routeId];
      }
      provider.connections.push({
        id: connectionId, displayName: `${provider.displayName} LLM 连接`, compatibilityMode: "openai",
        baseUrl: profile.baseUrl || "", apiKey: profile.apiKey || "", enabled: profile.enabled !== false,
        capabilities, modelMap, legacySource: `llm:${provider.id}`
      });
      if (legacyProviderId === legacyConfig?.llm?.defaultProfileId) {
        for (const routeId of Object.keys(capabilities)) routeConnections.set(routeId, connectionId);
      }
    }
    for (const [routeId, providerId] of Object.entries(legacyConfig?.llm?.routes || {})) {
      const legacyProviderId = requiredId(providerId, "legacy LLM route provider id");
      const targetProviderId = legacyProviderAliases.get(legacyProviderId) || legacyProviderId;
      requireFixedProvider(targetProviderId);
      routeConnections.set(
        normalizeRouteId(routeId),
        `${targetProviderId}-llm`
      );
    }
    const cliProxy = providerMap.get("cliproxy");
    if (cliProxy) {
      const imageConnection = cliProxy.connections.find((item) => item.id === "cliproxy-image");
      const llmConnection = cliProxy.connections.find((item) => item.id === "cliproxy-llm");
      const sameAddress = imageConnection && llmConnection
        && normalizeComparableUrl(imageConnection.baseUrl) === normalizeComparableUrl(llmConnection.baseUrl);
      const sameKey = sameAddress && imageConnection.apiKey === llmConnection.apiKey;
      if (sameKey) {
        const mergedId = "cliproxy";
        const merged = {
          ...imageConnection,
          id: mergedId,
          displayName: "CLIProxy 连接",
          capabilities: { ...imageConnection.capabilities, ...llmConnection.capabilities },
          modelMap: { ...imageConnection.modelMap, ...llmConnection.modelMap },
          legacySource: "image+llm:cliproxy"
        };
        cliProxy.connections = cliProxy.connections.filter((item) => ![imageConnection, llmConnection].includes(item));
        cliProxy.connections.push(merged);
        for (const [routeId, connectionId] of routeConnections) {
          if (connectionId === "cliproxy-image" || connectionId === "cliproxy-llm") routeConnections.set(routeId, mergedId);
        }
      }
    }
    const preparedProviders = [];
    for (const provider of providerMap.values()) {
      const connections = [];
      for (const connection of provider.connections) {
        if (!Object.keys(connection.capabilities).length) continue;
        connections.push(await prepareConnection(connection, provider.id, 1));
      }
      if (connections.length) preparedProviders.push({ ...provider, connections });
    }
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      const checked = databaseHandle.prepare("SELECT value FROM model_relay_meta WHERE key = 'model_relay_import_v1'").get();
      if (checked) return { imported: false, reason: "already_imported" };
      for (const provider of preparedProviders) {
        databaseHandle.prepare(`
          INSERT INTO model_relay_providers (
            id, displayName, enabled, state, revision, appliedRevision, archivedAt, createdAt, updatedAt
          ) VALUES (?, ?, ?, 'active', 1, 1, NULL, ?, ?)
        `).run(provider.id, provider.displayName, provider.enabled ? 1 : 0, createdAt, createdAt);
        insertProviderRevision(databaseHandle, {
          id: provider.id, displayName: provider.displayName, enabled: provider.enabled,
          revision: 1, state: "applied", actor: "migration", createdAt
        });
        for (const connection of provider.connections) {
          insertConnectionRevision(databaseHandle, provider.id, 1, connection, "migration", createdAt);
        }
      }
      const insertRoute = databaseHandle.prepare(`
        INSERT INTO model_relay_routes (routeId, connectionId, revision, createdAt, updatedAt)
        VALUES (?, ?, 1, ?, ?)
        ON CONFLICT(routeId) DO UPDATE SET connectionId = excluded.connectionId
      `);
      for (const routeId of LEGACY_ROUTE_IDS) {
        insertRoute.run(routeId, routeConnections.get(routeId) || null, createdAt, createdAt);
      }
      appendAudit(databaseHandle, {
        eventType: "legacy_imported", actor: "migration",
        details: { providerIds: preparedProviders.map((item) => item.id), routeIds: [...routeConnections.keys()] }, createdAt
      });
      databaseHandle.prepare("INSERT INTO model_relay_meta (key, value, updatedAt) VALUES ('model_relay_import_v1', ?, ?)")
        .run(JSON.stringify({ version: 1, importedAt: createdAt }), createdAt);
      return { imported: true, providerCount: preparedProviders.length, routeCount: routeConnections.size };
    });
  }

  async function normalizeLegacyV2() {
    const current = requireDb();
    const existing = current.prepare("SELECT value FROM model_relay_meta WHERE key = 'model_relay_normalize_v2'").get();
    if (existing) return { normalized: false, reason: "already_normalized" };
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      const checked = databaseHandle.prepare("SELECT value FROM model_relay_meta WHERE key = 'model_relay_normalize_v2'").get();
      if (checked) return { normalized: false, reason: "already_normalized" };

      const laoZhang = databaseHandle.prepare("SELECT * FROM model_relay_providers WHERE id = 'laozhang'").get();
      if (laoZhang) {
        const rows = databaseHandle.prepare(`
          SELECT * FROM model_relay_connection_revisions
          WHERE providerId = 'laozhang' AND providerRevision = ?
          ORDER BY connectionId
        `).all(laoZhang.revision);
        const splitRows = rows.filter((row) => ["laozhang-gemini", "laozhang-openai"].includes(row.connectionId));
        if (splitRows.length) {
          const fingerprints = [...new Set(splitRows.map((row) => row.apiKeyFingerprint || "").filter(Boolean))];
          const baseUrls = [...new Set(splitRows.map((row) => normalizeComparableUrl(row.baseUrl)).filter(Boolean))];
          if (fingerprints.length > 1 || baseUrls.length > 1) {
            throw validationError("LaoZhang 拆分连接的地址或密钥指纹不一致，无法安全合并");
          }
          const capabilities = {};
          const modelMap = {};
          for (const row of splitRows) {
            Object.assign(capabilities, parseJson(row.capabilitiesJson, {}));
            Object.assign(modelMap, parseJson(row.modelMapJson, {}));
          }
          const source = splitRows.find((row) => row.apiKeyEnvelope != null) || splitRows[0];
          const revision = Number(laoZhang.revision) + 1;
          insertProviderRevision(databaseHandle, {
            id: "laozhang", displayName: "LaoZhang", enabled: Boolean(laoZhang.enabled),
            revision, state: "applied", actor: "migration:v2", createdAt
          });
          insertConnectionRevision(databaseHandle, "laozhang", revision, {
            id: "laozhang",
            displayName: "LaoZhang 原生连接",
            compatibilityMode: "laozhang",
            baseUrl: source?.baseUrl || "",
            enabled: Boolean(laoZhang.enabled) && splitRows.some((row) => Boolean(row.enabled)),
            capabilities,
            modelMap,
            envelope: source?.apiKeyEnvelope == null
              ? null
              : parseStoredEnvelope(source.apiKeyEnvelope),
            fingerprint: source?.apiKeyFingerprint || null,
            legacySource: "normalize:v2:image:laozhang"
          }, "migration:v2", createdAt);
          databaseHandle.prepare(`
            UPDATE model_relay_providers
            SET displayName = 'LaoZhang', revision = ?, appliedRevision = ?, updatedAt = ?
            WHERE id = 'laozhang'
          `).run(revision, revision, createdAt);
          databaseHandle.prepare(`
            UPDATE model_relay_routes
            SET connectionId = 'laozhang', revision = revision + 1, updatedAt = ?
            WHERE routeId IN ('nano_banana_pro', 'nano_banana_2', 'gpt_image_2')
              AND connectionId IN ('laozhang-gemini', 'laozhang-openai')
          `).run(createdAt);
        } else {
          databaseHandle.prepare("UPDATE model_relay_providers SET displayName = 'LaoZhang', updatedAt = ? WHERE id = 'laozhang'")
            .run(createdAt);
        }
      }

      const primaryLlm = databaseHandle.prepare("SELECT * FROM model_relay_providers WHERE id = 'primary-llm'").get();
      if (primaryLlm && primaryLlm.state !== "archived") {
        const primaryRows = databaseHandle.prepare(`
          SELECT * FROM model_relay_connection_revisions
          WHERE providerId = 'primary-llm' AND providerRevision = ?
          ORDER BY connectionId
        `).all(primaryLlm.revision);
        const capabilities = {};
        const modelMap = {};
        for (const row of primaryRows) {
          Object.assign(capabilities, parseJson(row.capabilitiesJson, {}));
          Object.assign(modelMap, parseJson(row.modelMapJson, {}));
        }
        const targetId = classifyLegacyProviderId({ id: "primary-llm", modelMap });
        const targetDefinition = FIXED_PROVIDER_DIRECTORY.find((item) => item.id === targetId);
        let target = databaseHandle.prepare("SELECT * FROM model_relay_providers WHERE id = ?").get(targetId);
        if (!target) {
          databaseHandle.prepare(`
            INSERT INTO model_relay_providers (
              id, displayName, enabled, state, revision, appliedRevision, archivedAt, createdAt, updatedAt
            ) VALUES (?, ?, 0, 'active', 1, 1, NULL, ?, ?)
          `).run(targetId, targetDefinition.displayName, createdAt, createdAt);
          insertProviderRevision(databaseHandle, {
            id: targetId, displayName: targetDefinition.displayName, enabled: false,
            revision: 1, state: "applied", actor: "migration:v2", createdAt
          });
          target = databaseHandle.prepare("SELECT * FROM model_relay_providers WHERE id = ?").get(targetId);
        }
        const targetRows = databaseHandle.prepare(`
          SELECT * FROM model_relay_connection_revisions
          WHERE providerId = ? AND providerRevision = ?
          ORDER BY connectionId
        `).all(targetId, target.revision);
        if (targetRows.length) {
          throw validationError(`primary-llm 不能覆盖已有 ${targetDefinition.displayName} 独立连接`);
        }
        const fingerprints = [...new Set(primaryRows.map((row) => row.apiKeyFingerprint || "").filter(Boolean))];
        const baseUrls = [...new Set(primaryRows.map((row) => normalizeComparableUrl(row.baseUrl)).filter(Boolean))];
        if (fingerprints.length > 1 || baseUrls.length > 1) {
          throw validationError("primary-llm 当前连接的地址或密钥指纹不一致，无法安全迁移");
        }
        const source = primaryRows.find((row) => row.apiKeyEnvelope != null) || primaryRows[0];
        const targetRevision = Number(target.revision) + 1;
        insertProviderRevision(databaseHandle, {
          id: targetId, displayName: targetDefinition.displayName, enabled: Boolean(primaryLlm.enabled),
          revision: targetRevision, state: "applied", actor: "migration:v2", createdAt
        });
        insertConnectionRevision(databaseHandle, targetId, targetRevision, {
          id: `${targetId}-llm`,
          displayName: `${targetDefinition.displayName} LLM 连接`,
          compatibilityMode: targetId,
          baseUrl: source?.baseUrl || "",
          enabled: Boolean(primaryLlm.enabled) && primaryRows.some((row) => Boolean(row.enabled)),
          capabilities,
          modelMap,
          envelope: source?.apiKeyEnvelope == null
            ? null
            : parseStoredEnvelope(source.apiKeyEnvelope),
          fingerprint: source?.apiKeyFingerprint || null,
          legacySource: "normalize:v2:llm:primary-llm"
        }, "migration:v2", createdAt);
        databaseHandle.prepare(`
          UPDATE model_relay_providers
          SET displayName = ?, enabled = ?, state = 'active', revision = ?, appliedRevision = ?, updatedAt = ?
          WHERE id = ?
        `).run(
          targetDefinition.displayName, primaryLlm.enabled ? 1 : 0,
          targetRevision, targetRevision, createdAt, targetId
        );
        const primaryConnectionIds = primaryRows.map((row) => row.connectionId);
        if (primaryConnectionIds.length) {
          const placeholders = primaryConnectionIds.map(() => "?").join(", ");
          databaseHandle.prepare(`
            UPDATE model_relay_routes
            SET connectionId = ?, revision = revision + 1, updatedAt = ?
            WHERE connectionId IN (${placeholders})
          `).run(`${targetId}-llm`, createdAt, ...primaryConnectionIds);
        }
        const archivedRevision = Number(primaryLlm.revision) + 1;
        insertProviderRevision(databaseHandle, {
          id: "primary-llm", displayName: primaryLlm.displayName, enabled: false,
          revision: archivedRevision, state: "archived", actor: "migration:v2", createdAt
        });
        databaseHandle.prepare(`
          UPDATE model_relay_providers
          SET enabled = 0, state = 'archived', revision = ?, archivedAt = ?, updatedAt = ?
          WHERE id = 'primary-llm'
        `).run(archivedRevision, createdAt, createdAt);
      }

      const insertedProviderIds = [];
      for (const provider of FIXED_PROVIDER_DIRECTORY) {
        const row = databaseHandle.prepare("SELECT id FROM model_relay_providers WHERE id = ?").get(provider.id);
        if (row) {
          databaseHandle.prepare(`
            UPDATE model_relay_providers SET displayName = ?, updatedAt = ?
            WHERE id = ? AND displayName <> ?
          `).run(provider.displayName, createdAt, provider.id, provider.displayName);
          continue;
        }
        databaseHandle.prepare(`
          INSERT INTO model_relay_providers (
            id, displayName, enabled, state, revision, appliedRevision, archivedAt, createdAt, updatedAt
          ) VALUES (?, ?, 0, 'active', 1, 1, NULL, ?, ?)
        `).run(provider.id, provider.displayName, createdAt, createdAt);
        insertProviderRevision(databaseHandle, {
          id: provider.id, displayName: provider.displayName, enabled: false,
          revision: 1, state: "applied", actor: "migration:v2", createdAt
        });
        insertedProviderIds.push(provider.id);
      }
      appendAudit(databaseHandle, {
        eventType: "provider_directory_normalized_v2",
        actor: "migration:v2",
        details: { providerIds: FIXED_PROVIDER_DIRECTORY.map((item) => item.id), insertedProviderIds },
        createdAt
      });
      databaseHandle.prepare("INSERT INTO model_relay_meta (key, value, updatedAt) VALUES ('model_relay_normalize_v2', ?, ?)")
        .run(JSON.stringify({ version: 2, normalizedAt: createdAt }), createdAt);
      return { normalized: true, version: 2, insertedProviderIds };
    });
  }

  async function normalizeProviderDirectoryV3() {
    const current = requireDb();
    const existing = current.prepare("SELECT value FROM model_relay_meta WHERE key = 'model_relay_provider_directory_v3'").get();
    if (existing) return { normalized: false, reason: "already_normalized" };
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      const checked = databaseHandle.prepare("SELECT value FROM model_relay_meta WHERE key = 'model_relay_provider_directory_v3'").get();
      if (checked) return { normalized: false, reason: "already_normalized" };
      const insertedProviderIds = [];
      for (const provider of FIXED_PROVIDER_DIRECTORY) {
        if (databaseHandle.prepare("SELECT id FROM model_relay_providers WHERE id = ?").get(provider.id)) continue;
        databaseHandle.prepare(`
          INSERT INTO model_relay_providers (
            id, displayName, enabled, state, revision, appliedRevision, archivedAt, createdAt, updatedAt
          ) VALUES (?, ?, 0, 'active', 1, 1, NULL, ?, ?)
        `).run(provider.id, provider.displayName, createdAt, createdAt);
        insertProviderRevision(databaseHandle, {
          id: provider.id, displayName: provider.displayName, enabled: false,
          revision: 1, state: "applied", actor: "migration:v3", createdAt
        });
        insertedProviderIds.push(provider.id);
      }
      appendAudit(databaseHandle, {
        eventType: "provider_directory_normalized_v3", actor: "migration:v3",
        details: { providerIds: FIXED_PROVIDER_DIRECTORY.map((item) => item.id), insertedProviderIds }, createdAt
      });
      databaseHandle.prepare("INSERT INTO model_relay_meta (key, value, updatedAt) VALUES ('model_relay_provider_directory_v3', ?, ?)")
        .run(JSON.stringify({ version: 3, normalizedAt: createdAt }), createdAt);
      return { normalized: true, version: 3, insertedProviderIds };
    });
  }

  async function prepareConnection(connection, providerId, providerRevision, inherited = null) {
    const normalized = normalizeConnection(connection);
    let envelope = inherited?.apiKeyEnvelope == null
      ? null
      : parseStoredEnvelope(inherited.apiKeyEnvelope);
    let fingerprint = inherited?.apiKeyFingerprint || null;
    if (normalized.apiKeyProvided) {
      if (!normalized.apiKey) {
        envelope = null;
        fingerprint = null;
      } else {
        if (!encrypt) throw new Error("Model relay encryption is not configured");
        const result = await encrypt(normalized.apiKey, {
          providerId,
          providerRevision,
          connectionId: normalized.id
        });
        envelope = typeof result === "object" && result !== null
          ? (result.envelope ?? result.ciphertext ?? result.encrypted ?? result)
          : result;
        fingerprint = typeof result === "object" && result !== null
          ? cleanText(result.fingerprint || result.apiKeyFingerprint, 256)
          : "";
        if (!fingerprint) fingerprint = createHash("sha256").update(normalized.apiKey).digest("hex");
      }
    }
    return { ...normalized, envelope, fingerprint };
  }

  async function saveProviderDraft(input, options = {}) {
    const id = requiredId(input?.id || input?.providerId || `provider-${idFactory()}`, "provider id");
    const receiptKey = options.apply === true && options.requestId ? configurationReceiptKey(id, options.requestId, options.actor) : "";
    const requestSha256 = receiptKey ? createHash("sha256").update(JSON.stringify({ input, expectedRevision: options.expectedRevision })).digest("hex") : "";
    const priorResult = database => {
      if (!receiptKey) return null;
      const row = database.prepare("SELECT value FROM model_relay_meta WHERE key = ?").get(receiptKey);
      if (!row) return null;
      const saved = JSON.parse(row.value);
      if (saved.requestSha256 !== requestSha256) throw validationError("该操作编号已用于不同的接入参数，请重新核对配置");
      return saved.provider;
    };
    const previousResult = priorResult(requireDb());
    if (previousResult) return previousResult;
    const existing = requireDb().prepare("SELECT * FROM model_relay_providers WHERE id = ?").get(id);
    const expectedRevision = requiredRevision(options.expectedRevision ?? input?.expectedRevision);
    assertRevision(`provider ${id}`, expectedRevision, Number(existing?.revision || 0));
    const nextRevision = expectedRevision + 1;
    const existingRevision = existing
      ? requireDb().prepare(`SELECT serviceCatalogJson FROM model_relay_provider_revisions WHERE providerId = ? AND revision = ?`).get(id, existing.revision)
      : null;
    const serviceCatalog = Object.prototype.hasOwnProperty.call(input || {}, "serviceCatalog")
      ? normalizeModelRelayServiceCatalog(input.serviceCatalog)
      : storedServiceCatalog(id, existingRevision);
    const rawConnections = Array.isArray(input?.connections) ? input.connections : [];
    const prepared = [];
    for (const connection of rawConnections) {
      const connectionId = requiredId(connection?.id || connection?.connectionId, "connection id");
      const inherited = existing
        ? requireDb().prepare(`
            SELECT apiKeyEnvelope, apiKeyFingerprint
            FROM model_relay_connection_revisions
            WHERE providerId = ? AND providerRevision = ? AND connectionId = ?
          `).get(id, existing.revision, connectionId)
        : null;
      prepared.push(await prepareConnection({ ...connection, id: connectionId }, id, nextRevision, inherited));
    }
    if (new Set(prepared.map((item) => item.id)).size !== prepared.length) {
      throw validationError("连接 ID 不能重复");
    }
    for (const connection of prepared) {
      for (const model of connection.models || []) {
        if (model.modality !== "image" || model.enabled === false) continue;
        if (model.available === false) throw validationError(`无法保存模型 ${model.upstreamModel}：${model.unavailableReason}；请修正或停用该模型`);
        const issue = banana21ConnectionIssue({ ...connection, compatibilityMode: connection.transportMode || connection.compatibilityMode, providerId: id }, model.upstreamModel);
        if (issue) throw validationError(issue);
      }
    }
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      const concurrentResult = priorResult(databaseHandle);
      if (concurrentResult) return concurrentResult;
      const latest = databaseHandle.prepare("SELECT * FROM model_relay_providers WHERE id = ?").get(id);
      assertRevision(`provider ${id}`, expectedRevision, Number(latest?.revision || 0));
      const displayName = cleanText(input?.displayName || existing?.displayName || id, 160);
      if (!displayName) throw validationError("供应商名称不能为空");
      const enabled = input?.enabled !== false;
      databaseHandle.prepare(`
        INSERT INTO model_relay_providers (
          id, displayName, enabled, state, revision, appliedRevision,
          archivedAt, createdAt, updatedAt
        ) VALUES (?, ?, ?, 'draft', ?, NULL, NULL, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          displayName = excluded.displayName,
          enabled = excluded.enabled,
          state = 'draft',
          revision = excluded.revision,
          archivedAt = NULL,
          updatedAt = excluded.updatedAt
      `).run(id, displayName, enabled ? 1 : 0, nextRevision, latest?.createdAt || createdAt, createdAt);
      insertProviderRevision(databaseHandle, {
        id, displayName, enabled, revision: nextRevision, state: "draft",
        actor: options.actor, createdAt, serviceCatalog
      });
      for (const connection of prepared) {
        insertConnectionRevision(databaseHandle, id, nextRevision, connection, options.actor, createdAt);
      }
      appendAudit(databaseHandle, {
        eventType: "provider_draft_saved", providerId: id, providerRevision: nextRevision,
        actor: options.actor, details: { previousRevision: expectedRevision, connectionIds: prepared.map((item) => item.id), serviceIds: serviceCatalog.map((item) => item.id) },
        createdAt
      });
      // Activation shares this transaction: a rejected dependency cannot leave a saved draft.
      const result = options.apply === true
        ? applyProviderTransaction(id, { expectedRevision: nextRevision, actor: options.actor, inTransaction: true })
        : readProvider(databaseHandle, id);
      if (receiptKey) databaseHandle.prepare("INSERT INTO model_relay_meta(key,value,updatedAt) VALUES(?,?,?)")
        .run(receiptKey, JSON.stringify({ requestSha256, provider: result }), createdAt);
      return result;
    });
  }

  function configurationReceiptKey(providerId, requestId, actor) {
    if (!/^[a-f0-9-]{36}$/i.test(String(requestId))) throw validationError("接入操作编号格式不正确");
    return `configuration:${createHash("sha256").update(`${actor || ""}:${providerId}:${requestId}`).digest("hex")}`;
  }

  function getConfigurationResult(providerId, requestId, actor) {
    const row = requireDb().prepare("SELECT value FROM model_relay_meta WHERE key = ?")
      .get(configurationReceiptKey(requiredId(providerId, "provider id"), requestId, actor));
    return row ? { requestId, provider: JSON.parse(row.value).provider } : null;
  }

  async function applyProvider(providerId, options = {}) {
    return applyProviderTransaction(providerId, options);
  }

  function applyProviderTransaction(providerId, options = {}) {
    const id = requiredId(providerId, "provider id");
    const expectedRevision = requiredRevision(options.expectedRevision);
    const createdAt = timestamp();
    const commit = options.inTransaction === true ? callback => callback(requireDb()) : transaction;
    return commit((databaseHandle) => {
      const provider = databaseHandle.prepare("SELECT * FROM model_relay_providers WHERE id = ?").get(id);
      if (!provider) throw missingError(`Model relay provider ${id} was not found`);
      assertRevision(`provider ${id}`, expectedRevision, Number(provider.revision));
      const sourceProvider = databaseHandle.prepare(`
        SELECT * FROM model_relay_provider_revisions WHERE providerId = ? AND revision = ?
      `).get(id, provider.revision);
      const sourceConnections = databaseHandle.prepare(`
        SELECT * FROM model_relay_connection_revisions
        WHERE providerId = ? AND providerRevision = ? ORDER BY connectionId
      `).all(id, provider.revision);
      const previousConnections = provider.appliedRevision == null ? [] : databaseHandle.prepare(`
        SELECT * FROM model_relay_connection_revisions
        WHERE providerId = ? AND providerRevision = ? ORDER BY connectionId
      `).all(id, provider.appliedRevision);
      if (!sourceProvider) throw new Error(`Model relay provider ${id} draft is incomplete`);
      for (const connection of sourceConnections) {
        const unavailable = normalizeStoredCatalog(connection)
          .filter((model) => model.enabled !== false && model.available === false);
        if (unavailable.length) {
          throw validationError(`接入点 ${connection.connectionId} 含不可用模型：${unavailable.map((model) => `${model.upstreamModel}（${model.unavailableReason}）`).join("、")}`);
        }
      }
      // Disabling a provider intentionally makes its routes unavailable; model
      // removal is guarded only while the provider remains enabled.
      if (sourceProvider.enabled) {
        const routes = databaseHandle.prepare(`
          SELECT * FROM model_relay_routes WHERE connectionId IS NOT NULL
        `).all();
        const sourceById = new Map(sourceConnections.map((connection) => [connection.connectionId, connection]));
        const previousIds = new Set(previousConnections.map((connection) => connection.connectionId));
        for (const route of routes) {
          if (!MODEL_RELAY_ROUTE_IDS.includes(route.routeId)) continue;
          if (!sourceById.has(route.connectionId)) {
            if (previousIds.has(route.connectionId)) {
              throw validationError(`无法应用草稿：活动用途路由 ${route.routeId} / ${route.connectionId} 的接入点已从修订中移除`);
            }
            continue;
          }
          const connection = sourceById.get(route.connectionId);
          try {
            assertConnectionCapability(connection, route.routeId, route.model || undefined);
          } catch (error) {
            const affectedModel = route.model || parseJson(connection.modelMapJson, {})[route.routeId] || "未指定模型";
            throw validationError(
              `无法应用草稿：活动用途路由 ${route.routeId} / ${route.connectionId} / ${affectedModel} 在修订中不可用；请先清空该用途或切换到已应用的新模型（${error.message}）`
            );
          }
        }
      }
      const nextRevision = expectedRevision + 1;
      databaseHandle.prepare(`
        UPDATE model_relay_providers
        SET state = 'active', revision = ?, appliedRevision = ?, updatedAt = ?
        WHERE id = ? AND revision = ?
      `).run(nextRevision, nextRevision, createdAt, id, expectedRevision);
      insertProviderRevision(databaseHandle, {
        id, displayName: sourceProvider.displayName, enabled: Boolean(sourceProvider.enabled),
        revision: nextRevision, state: "applied", actor: options.actor, createdAt,
        serviceCatalog: storedServiceCatalog(id, sourceProvider)
      });
      for (const source of sourceConnections) {
        insertConnectionRevision(databaseHandle, id, nextRevision, storedConnection(source), options.actor, createdAt);
      }
      appendAudit(databaseHandle, {
        eventType: "provider_applied", providerId: id, providerRevision: nextRevision,
        actor: options.actor, details: { sourceRevision: expectedRevision }, createdAt
      });
      return readProvider(databaseHandle, id);
    });
  }

  async function migrateApiMartGptImage2StandardModel(options = {}) {
    const providerId = "apimart";
    const previousModel = "gpt-image-2-official";
    const standardModel = "gpt-image-2";
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      const provider = databaseHandle.prepare(
        "SELECT * FROM model_relay_providers WHERE id = ?"
      ).get(providerId);
      if (!provider) return { migrated: false, reason: "provider_missing" };
      if (provider.state !== "active" || Number(provider.appliedRevision) !== Number(provider.revision)) {
        return { migrated: false, reason: "provider_not_active" };
      }

      const sourceProvider = databaseHandle.prepare(`
        SELECT * FROM model_relay_provider_revisions
        WHERE providerId = ? AND revision = ?
      `).get(providerId, provider.revision);
      const sourceConnections = databaseHandle.prepare(`
        SELECT * FROM model_relay_connection_revisions
        WHERE providerId = ? AND providerRevision = ? ORDER BY connectionId
      `).all(providerId, provider.revision);
      if (!sourceProvider || !sourceConnections.length) {
        return { migrated: false, reason: "provider_revision_incomplete" };
      }

      const connections = sourceConnections.map(storedConnection);
      const mappedModels = connections
        .map((connection) => connection.modelMap.gpt_image_2)
        .filter(Boolean);
      const affected = connections.filter(
        (connection) => connection.modelMap.gpt_image_2 === previousModel
      );
      if (!affected.length) {
        if (mappedModels.length && mappedModels.every((model) => model === standardModel)) {
          return { migrated: false, reason: "already_standard" };
        }
        return { migrated: false, reason: "mapping_not_expected" };
      }
      if (mappedModels.some((model) => model !== previousModel && model !== standardModel)) {
        return { migrated: false, reason: "mapping_not_expected" };
      }

      const previousRevision = Number(provider.revision);
      const providerRevision = previousRevision + 1;
      databaseHandle.prepare(`
        UPDATE model_relay_providers
        SET state = 'active', revision = ?, appliedRevision = ?, updatedAt = ?
        WHERE id = ? AND revision = ?
      `).run(providerRevision, providerRevision, createdAt, providerId, previousRevision);
      insertProviderRevision(databaseHandle, {
        id: providerId,
        displayName: sourceProvider.displayName,
        enabled: Boolean(sourceProvider.enabled),
        revision: providerRevision,
        state: "applied",
        actor: options.actor,
        createdAt,
        serviceCatalog: storedServiceCatalog(providerId, sourceProvider)
      });
      for (const connection of connections) {
        const modelMap = connection.modelMap.gpt_image_2 === previousModel
          ? { ...connection.modelMap, gpt_image_2: standardModel }
          : connection.modelMap;
        insertConnectionRevision(
          databaseHandle,
          providerId,
          providerRevision,
          { ...connection, modelMap },
          options.actor,
          createdAt
        );
      }
      const connectionIds = affected.map((connection) => connection.id);
      appendAudit(databaseHandle, {
        eventType: "provider_model_mapping_migrated",
        providerId,
        providerRevision,
        routeId: "gpt_image_2",
        actor: options.actor,
        details: {
          previousRevision,
          previousModel,
          standardModel,
          connectionIds
        },
        createdAt
      });
      return {
        migrated: true,
        providerId,
        previousRevision,
        providerRevision,
        connectionIds
      };
    });
  }

  async function migrateGptImage26Routes(options = {}) {
    const migrationKey = "migration:gpt-image-26-routes-v1";
    return transaction(databaseHandle => {
      if (databaseHandle.prepare("SELECT key FROM model_relay_meta WHERE key = ?").get(migrationKey)) return { migrated: false, reason: "already_migrated" };
      const previousRoute = databaseHandle.prepare("SELECT * FROM model_relay_routes WHERE routeId = 'gpt_image_2'").get();
      if (!previousRoute?.connectionId) return { migrated: false, reason: "grsai_connection_missing" };
      const provider = databaseHandle.prepare("SELECT * FROM model_relay_providers WHERE id = 'grsai'").get();
      if (!provider?.enabled || provider.state !== "active" || Number(provider.revision) !== Number(provider.appliedRevision)) return { migrated: false, reason: "grsai_not_active_or_has_draft" };
      const rows = databaseHandle.prepare("SELECT * FROM model_relay_connection_revisions WHERE providerId = ? AND providerRevision = ? ORDER BY connectionId").all(provider.id, provider.appliedRevision);
      const source = rows.find(row => row.connectionId === previousRoute.connectionId);
      if (!source?.enabled || !source.apiKeyEnvelope || (source.adapterMode || source.compatibilityMode) !== "async_task") return { migrated: false, reason: "grsai_connection_incompatible" };
      const targets = [
        ["gpt_image_26_sunburst", "gpt-image-2.6-sunburst"],
        ["gpt_image_26_flare", "gpt-image-2.6-flare"]
      ];
      const routes = targets.map(([routeId]) => databaseHandle.prepare("SELECT * FROM model_relay_routes WHERE routeId = ?").get(routeId));
      if (routes.some(route => !route || route.connectionId || route.model || Number(route.revision) !== 1)) return { migrated: false, reason: "target_routes_already_managed" };
      const connections = rows.map(storedConnection);
      const selected = connections.find(item => item.id === source.connectionId);
      // Existing disabled models are an intentional operator decision; do not re-enable them.
      if (targets.some(([, name]) => selected.models.some(model => model.upstreamModel === name && (model.enabled === false || model.available === false)))) return { migrated: false, reason: "target_model_disabled" };
      const createdAt = timestamp(), previousRevision = Number(provider.revision), revision = previousRevision + 1;
      for (const [routeId, modelName] of targets) {
        if (!selected.models.some(model => model.upstreamModel === modelName)) {
          const [entry] = normalizeModelRelayCatalog([{ id: `image:${modelName}`, modality: "image", upstreamModel: modelName, adapterId: "async_task", operations: ["image_generation", "image_edit"], enabled: true }], { adapterId: "async_task", authoritative: true });
          if (!entry.available) throw validationError(`GPT Image 2.6 目录不可用：${modelName}`);
          selected.models.push(entry);
        }
        selected.capabilities[routeId] = ["generation", "edit"];
        selected.modelMap[routeId] = modelName;
      }
      selected.modelCatalogAuthoritative = true;
      const applied = databaseHandle.prepare("SELECT * FROM model_relay_provider_revisions WHERE providerId = ? AND revision = ?").get(provider.id, previousRevision);
      databaseHandle.prepare("UPDATE model_relay_providers SET revision = ?, appliedRevision = ?, updatedAt = ? WHERE id = ? AND revision = ?").run(revision, revision, createdAt, provider.id, previousRevision);
      insertProviderRevision(databaseHandle, { id: provider.id, displayName: applied.displayName, enabled: true, revision, state: "applied", actor: options.actor, createdAt, serviceCatalog: storedServiceCatalog(provider.id, applied) });
      for (const connection of connections) insertConnectionRevision(databaseHandle, provider.id, revision, connection, options.actor, createdAt);
      for (const [routeId, modelName] of targets) databaseHandle.prepare("UPDATE model_relay_routes SET connectionId = ?, model = ?, revision = revision + 1, updatedAt = ? WHERE routeId = ? AND revision = 1 AND connectionId IS NULL").run(source.connectionId, modelName, createdAt, routeId);
      const receipt = { providerId: provider.id, previousRevision, providerRevision: revision, connectionId: source.connectionId, routes: targets.map(([routeId, model]) => ({ routeId, model })) };
      databaseHandle.prepare("INSERT INTO model_relay_meta(key,value,updatedAt) VALUES(?,?,?)").run(migrationKey, JSON.stringify(receipt), createdAt);
      appendAudit(databaseHandle, { eventType: "gpt_image_26_routes_migrated", providerId: provider.id, providerRevision: revision, actor: options.actor, details: receipt, createdAt });
      return { migrated: true, ...receipt };
    });
  }

  async function restoreGptImage26Routes(options = {}) {
    return transaction(databaseHandle => {
      const key = "migration:gpt-image-26-routes-v1";
      const saved = databaseHandle.prepare("SELECT value FROM model_relay_meta WHERE key = ?").get(key);
      if (!saved) throw validationError("本次 GPT Image 2.6 配置恢复点不存在");
      const receipt = JSON.parse(saved.value);
      if (receipt.rolledBack) return { restored: false, reason: "already_restored" };
      const provider = databaseHandle.prepare("SELECT * FROM model_relay_providers WHERE id = ?").get(receipt.providerId);
      assertRevision("GRSAI rollback", requiredRevision(options.expectedProviderRevision), Number(provider.revision));
      if (Number(provider.revision) !== receipt.providerRevision || Number(provider.appliedRevision) !== receipt.providerRevision) throw validationError("GRSAI 配置已发生后续变化，禁止覆盖恢复");
      for (const target of receipt.routes) {
        const row = databaseHandle.prepare("SELECT * FROM model_relay_routes WHERE routeId = ?").get(target.routeId);
        if (row?.revision !== 2 || row.connectionId !== receipt.connectionId || row.model !== target.model) throw validationError("新模型路由已发生后续变化，禁止覆盖恢复");
      }
      const previous = databaseHandle.prepare("SELECT * FROM model_relay_provider_revisions WHERE providerId = ? AND revision = ?").get(provider.id, receipt.previousRevision);
      const rows = databaseHandle.prepare("SELECT * FROM model_relay_connection_revisions WHERE providerId = ? AND providerRevision = ?").all(provider.id, receipt.previousRevision);
      if (!previous || !rows.length) throw validationError("原始配置修订不完整，禁止恢复");
      const createdAt = timestamp(), revision = Number(provider.revision) + 1;
      insertProviderRevision(databaseHandle, { id: provider.id, displayName: previous.displayName, enabled: Boolean(previous.enabled), revision, state: "applied", actor: options.actor, createdAt, serviceCatalog: storedServiceCatalog(provider.id, previous) });
      for (const row of rows) insertConnectionRevision(databaseHandle, provider.id, revision, storedConnection(row), options.actor, createdAt);
      databaseHandle.prepare("UPDATE model_relay_providers SET revision = ?, appliedRevision = ?, updatedAt = ? WHERE id = ?").run(revision, revision, createdAt, provider.id);
      for (const target of receipt.routes) databaseHandle.prepare("UPDATE model_relay_routes SET connectionId = NULL, model = NULL, revision = revision + 1, updatedAt = ? WHERE routeId = ?").run(createdAt, target.routeId);
      databaseHandle.prepare("UPDATE model_relay_meta SET value = ?, updatedAt = ? WHERE key = ?").run(JSON.stringify({ ...receipt, rolledBack: true, restoredRevision: revision }), createdAt, key);
      appendAudit(databaseHandle, { eventType: "gpt_image_26_routes_restored", providerId: provider.id, providerRevision: revision, actor: options.actor, details: { restoredFromRevision: receipt.previousRevision }, createdAt });
      return { restored: true, providerRevision: revision };
    });
  }

  async function updateRoute(routeValue, connectionValue, options = {}) {
    const routeId = normalizeRouteId(routeValue);
    const routeInput = connectionValue && typeof connectionValue === "object" && !Array.isArray(connectionValue)
      ? connectionValue
      : null;
    const requestedConnectionId = routeInput ? routeInput.connectionId : connectionValue;
    const clear = routeInput
      ? routeInput.connectionId == null || routeInput.connectionId === ""
      : requestedConnectionId == null || requestedConnectionId === "";
    const connectionId = clear ? null : requiredId(requestedConnectionId, "connection id");
    const requestedModel = routeInput && Object.prototype.hasOwnProperty.call(routeInput, "model")
      ? routeInput.model
      : options.model;
    const model = clear || requestedModel == null || requestedModel === ""
      ? null
      : cleanText(requestedModel, 300);
    if (!clear && requestedModel != null && requestedModel !== "" && !model) throw validationError("路由模型不能为空");
    if (!clear && !modelRelayRouteDefinition(routeId).legacy && !model) throw validationError("新增用途必须明确选择具体模型");
    const expectedRevision = requiredRevision(options.expectedRevision);
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      const route = databaseHandle.prepare("SELECT * FROM model_relay_routes WHERE routeId = ?").get(routeId);
      if (!route) throw missingError(`Model relay route ${routeId} was not found`);
      assertRevision(`route ${routeId}`, expectedRevision, Number(route.revision));
      let connection = null;
      if (!clear) {
        connection = findAppliedConnection(databaseHandle, connectionId);
        assertConnectionCapability(connection, routeId, model || undefined);
      }
      const nextRevision = expectedRevision + 1;
      databaseHandle.prepare(`
        UPDATE model_relay_routes SET connectionId = ?, model = ?, revision = ?, updatedAt = ?
        WHERE routeId = ? AND revision = ?
      `).run(connectionId, model, nextRevision, createdAt, routeId, expectedRevision);
      appendAudit(databaseHandle, {
        eventType: "route_updated", providerId: connection?.providerId || null,
        providerRevision: connection?.providerRevision || null, connectionId, routeId,
        routeRevision: nextRevision, actor: options.actor,
        details: { previousRevision: expectedRevision, model }, createdAt
      });
      return publicRoute(databaseHandle.prepare("SELECT * FROM model_relay_routes WHERE routeId = ?").get(routeId));
    });
  }

  async function resolveRoute(routeValue, { allowUnbound = false } = {}) {
    const routeId = normalizeRouteId(routeValue);
    const route = requireDb().prepare("SELECT * FROM model_relay_routes WHERE routeId = ?").get(routeId);
    if (route && !route.connectionId && allowUnbound) return null;
    if (!route?.connectionId) throw routeError(`模型中转用途 ${routeId} 尚未配置连接`);
    const connection = findAppliedConnection(requireDb(), route.connectionId);
    const stored = storedConnection(connection);
    const selected = assertConnectionCapability(connection, routeId, route.model || undefined);
    const model = selected.model || selected.selectedModel?.upstreamModel || stored.modelMap[routeId];
    if (!model) throw validationError(`连接 ${connection.connectionId} 缺少 ${routeId} 上游模型映射`);
    let apiKey = "";
    if (stored.envelope != null) {
      if (!decrypt) throw new Error("Model relay decryption is not configured");
      apiKey = await decrypt(stored.envelope, {
        providerId: connection.providerId,
        providerRevision: connection.providerRevision,
        connectionId: connection.connectionId
      });
    }
    return {
      routeId,
      routeRevision: Number(route.revision),
      providerId: connection.providerId,
      providerRevision: Number(connection.providerRevision),
      connectionId: connection.connectionId,
      displayName: connection.displayName,
      compatibilityMode: selected.compatibilityMode,
      transportMode: stored.transportMode,
      baseUrl: selected.baseUrl,
      capabilities: stored.capabilities,
      modelMap: stored.modelMap,
      model,
      apiKey,
      models: stored.models
    };
  }

  async function archiveProvider(providerId, options = {}) {
    const id = requiredId(providerId, "provider id");
    const expectedRevision = requiredRevision(options.expectedRevision);
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      const provider = databaseHandle.prepare("SELECT * FROM model_relay_providers WHERE id = ?").get(id);
      if (!provider) throw missingError(`Model relay provider ${id} was not found`);
      assertRevision(`provider ${id}`, expectedRevision, Number(provider.revision));
      const route = databaseHandle.prepare(`
        SELECT route.routeId FROM model_relay_routes AS route
        JOIN model_relay_connection_revisions AS connection
          ON connection.connectionId = route.connectionId
         AND connection.providerId = ?
         AND connection.providerRevision = ?
        LIMIT 1
      `).get(id, provider.appliedRevision);
      if (route) throw validationError(`供应商仍被路由 ${route.routeId} 使用，不能归档`);
      const nextRevision = expectedRevision + 1;
      databaseHandle.prepare(`
        UPDATE model_relay_providers SET state = 'archived', revision = ?, archivedAt = ?, updatedAt = ?
        WHERE id = ? AND revision = ?
      `).run(nextRevision, createdAt, createdAt, id, expectedRevision);
      insertProviderRevision(databaseHandle, {
        id, displayName: provider.displayName, enabled: Boolean(provider.enabled),
        revision: nextRevision, state: "archived", actor: options.actor, createdAt,
        serviceCatalog: storedServiceCatalog(id, databaseHandle.prepare(`
          SELECT serviceCatalogJson FROM model_relay_provider_revisions WHERE providerId = ? AND revision = ?
        `).get(id, expectedRevision))
      });
      appendAudit(databaseHandle, {
        eventType: "provider_archived", providerId: id, providerRevision: nextRevision,
        actor: options.actor, createdAt
      });
      return readProvider(databaseHandle, id);
    });
  }

  async function bindTask(taskValue, routeValue, options = {}) {
    const taskId = requiredId(taskValue, "task id", 240);
    let resolved;
    if (options.binding) {
      const binding=options.binding;
      if(binding.routeId!==routeValue||!Number.isSafeInteger(binding.routeRevision)||binding.routeRevision<1)throw validationError('Invalid task route binding');
      const connection=await resolveConnectionRevision(binding.providerId,binding.providerRevision,binding.connectionId);
      const bindingModel = binding.model || connection?.modelMap?.[binding.routeId];
      const operation = modelRelayRouteOperation(binding.routeId);
      const selected=connection&&selectModelRelayModel(connection,operation,bindingModel);
      if(!selected||selected.compatibilityMode!==binding.compatibilityMode)throw validationError('Pinned task connection revision is unavailable');
      resolved={...connection,...binding,model:bindingModel};
    } else resolved = await resolveRoute(routeValue);
    const createdAt = timestamp();
    return transaction((databaseHandle) => {
      databaseHandle.prepare(`
        INSERT INTO model_relay_task_bindings (
          taskId, routeId, providerId, connectionId, providerRevision,
          routeRevision, model, createdAt, createdBy
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        taskId, resolved.routeId, resolved.providerId, resolved.connectionId,
        resolved.providerRevision, resolved.routeRevision, resolved.model || null,
        createdAt, cleanText(options.actor, 120)
      );
      appendAudit(databaseHandle, {
        eventType: "task_bound", providerId: resolved.providerId,
        providerRevision: resolved.providerRevision, connectionId: resolved.connectionId,
        routeId: resolved.routeId, routeRevision: resolved.routeRevision,
        taskId, actor: options.actor, createdAt, details: { model: resolved.model || null }
      });
      return publicBinding(databaseHandle.prepare("SELECT * FROM model_relay_task_bindings WHERE taskId = ?").get(taskId));
    });
  }

  async function getTaskBinding(taskValue) {
    const taskId = requiredId(taskValue, "task id", 240);
    return publicBinding(requireDb().prepare("SELECT * FROM model_relay_task_bindings WHERE taskId = ?").get(taskId));
  }

  async function resolveConnectionRevision(providerValue, revisionValue, connectionValue) {
    const providerId = requiredId(providerValue, "provider id");
    const providerRevision = Number(revisionValue);
    if (!Number.isSafeInteger(providerRevision) || providerRevision < 1) {
      throw validationError("providerRevision must be a positive integer");
    }
    const connectionId = requiredId(connectionValue, "connection id");
    const row = requireDb().prepare(`
      SELECT * FROM model_relay_connection_revisions
      WHERE providerId = ? AND providerRevision = ? AND connectionId = ?
    `).get(providerId, providerRevision, connectionId);
    if (!row) return null;
    const stored = storedConnection(row);
    let apiKey = "";
    if (stored.envelope != null) {
      if (!decrypt) throw new Error("Model relay decryption is not configured");
      apiKey = await decrypt(stored.envelope, { providerId, providerRevision, connectionId });
    }
    return { ...publicConnection(row), ...stored, apiKey };
  }

  async function listBundle() {
    const current = requireDb();
    const routes = current.prepare("SELECT * FROM model_relay_routes ORDER BY routeId").all()
      .filter(row => MODEL_RELAY_ROUTE_IDS.includes(row.routeId)).map(publicRoute);
    const directoryOrder = new Map(FIXED_PROVIDER_DIRECTORY.map((provider, index) => [provider.id, index]));
    const providers = current.prepare("SELECT id FROM model_relay_providers WHERE state <> 'archived'").all()
      .map(({ id }) => {
        const provider = readProvider(current, id);
        const appliedConnectionIds = new Set((provider.appliedConnections || []).map((connection) => connection.connectionId));
        return {
          ...provider,
          routedCapabilityTypes: relayCapabilityOrder([...new Set(routes
            .filter((route) => route.connectionId && appliedConnectionIds.has(route.connectionId))
            .map((route) => routeModality(route.routeId))
            .filter(Boolean))])
        };
      })
      .sort((left, right) => {
        const leftOrder = directoryOrder.get(left.id) ?? Number.MAX_SAFE_INTEGER;
        const rightOrder = directoryOrder.get(right.id) ?? Number.MAX_SAFE_INTEGER;
        return leftOrder - rightOrder || left.displayName.localeCompare(right.displayName, "zh-CN");
      });
    return {
      providers,
      connections: providers.flatMap((provider) => provider.appliedConnections?.length
        ? provider.appliedConnections
        : provider.connections),
      routes,
      audit: current.prepare("SELECT * FROM model_relay_audit_events ORDER BY createdAt DESC, id DESC LIMIT 100").all().map(publicAudit)
    };
  }

  async function appendProbeResult(connectionId, result, options = {}) {
    const id = requiredId(connectionId, "connection id");
    const provider = requireDb().prepare(`
      SELECT provider.* FROM model_relay_providers AS provider
      JOIN model_relay_connection_revisions AS connection
        ON connection.providerId = provider.id
       AND connection.providerRevision = provider.revision
      WHERE connection.connectionId = ?
    `).get(id);
    if (!provider) throw missingError(`Model relay connection ${id} was not found`);
    const createdAt = timestamp();
    transaction((databaseHandle) => appendAudit(databaseHandle, {
      eventType: "connection_probed", providerId: provider.id,
      providerRevision: provider.revision, connectionId: id,
      actor: options.actor, details: sanitizeProbeResult(result), createdAt
    }));
    return sanitizeProbeResult(result);
  }

  async function beginMediaOperation({requestId, connectionId, expectedRevision, operation, model}, {actor = "system"} = {}) {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestId || "")) throw validationError("媒体请求ID无效");
    if (!["video_generation", "speech_synthesis", "speech_recognition"].includes(operation)) throw validationError("媒体操作不受支持");
    const taskId = `media:${requestId}`;
    return transaction(database => {
      if (database.prepare("SELECT taskId FROM model_relay_task_bindings WHERE taskId = ?").get(taskId)) {
        const error = validationError("该请求已提交或结果不确定，请查询记录，不可重复收费提交");
        error.code = "MODEL_RELAY_SUBMISSION_ALREADY_STARTED"; throw error;
      }
      const row = findAppliedConnection(database, connectionId);
      assertRevision("media connection", Number(expectedRevision), Number(row.providerRevision));
      if (!row.apiKeyEnvelope) throw validationError("接入点未配置密钥");
      selectModelRelayModel(storedConnection(row), operation, model);
      const createdAt = timestamp();
      database.prepare(`INSERT INTO model_relay_task_bindings (taskId,routeId,providerId,connectionId,providerRevision,routeRevision,createdAt,createdBy) VALUES (?,?,?,?,?,0,?,?)`)
        .run(taskId,operation,row.providerId,connectionId,row.providerRevision,createdAt,actor);
      appendAudit(database, {eventType:"media_submission_started", taskId, providerId:row.providerId, providerRevision:row.providerRevision, connectionId, routeId:operation, actor, createdAt,
        details:{model, operation, status:"submitting", feeConfirmed:true}});
      return {taskId, providerId:row.providerId, providerRevision:row.providerRevision, connectionId, model, operation};
    });
  }

  async function finishMediaOperation(taskId, result, {actor = "system"} = {}) {
    const binding = await getTaskBinding(taskId);
    if (!binding || !taskId.startsWith("media:")) throw missingError("媒体操作记录不存在");
    transaction(database => appendAudit(database, {
      eventType:"media_submission_finished", taskId, providerId:binding.providerId, providerRevision:binding.providerRevision,
      connectionId:binding.connectionId, routeId:binding.routeId, actor, createdAt:timestamp(),
      details:{status:cleanText(result.status,40), upstreamTaskId:cleanText(result.upstreamTaskId,200), code:cleanText(result.code,80), submissionUncertain:Boolean(result.submissionUncertain)}
    }));
  }

  function readMediaOperation(database, taskId) {
    if (typeof taskId !== "string" || !taskId.startsWith("media:")) return null;
    const binding = publicBinding(database.prepare("SELECT * FROM model_relay_task_bindings WHERE taskId = ?").get(taskId));
    const start = database.prepare("SELECT detailsJson FROM model_relay_audit_events WHERE taskId = ? AND eventType = 'media_submission_started' ORDER BY rowid LIMIT 1").get(taskId);
    if (!binding || !start) return null;
    const finish = database.prepare("SELECT rowid AS eventRevision, detailsJson FROM model_relay_audit_events WHERE taskId = ? AND eventType = 'media_submission_finished' ORDER BY rowid DESC LIMIT 1").get(taskId);
    const operation = {...binding, ...parseJson(start.detailsJson,{}), ...parseJson(finish?.detailsJson,{})};
    const operationFingerprint = workflowHash({taskId, createdBy:binding.createdBy, createdAt:binding.createdAt, providerId:binding.providerId,
      providerRevision:binding.providerRevision, connectionId:binding.connectionId, model:operation.model, operation:operation.operation,
      status:operation.status, upstreamTaskId:operation.upstreamTaskId || '', code:operation.code || '', submissionUncertain:Boolean(operation.submissionUncertain), eventRevision:Number(finish?.eventRevision || 0)});
    const row = database.prepare("SELECT detailsJson FROM model_relay_audit_events WHERE taskId = ? AND eventType = 'media_operator_no_submission' ORDER BY rowid DESC LIMIT 1").get(taskId);
    const operatorResolution = row ? parseJson(row.detailsJson, {}) : null;
    if (operatorResolution && !operation.upstreamTaskId) return {...operation, operationFingerprint, originalSubmissionStatus:operation.status,
      status:'failed', code:'OPERATOR_CONFIRMED_NO_TASK', submissionUncertain:false, operatorResolution};
    return {...operation, operationFingerprint, ...(operatorResolution ? {operatorResolution, recoveryConflict:true} : {})};
  }

  async function getMediaOperation(taskId) {
    return readMediaOperation(requireDb(), taskId);
  }

  async function resolveUncertainMediaOperation(input, {actor, owner, transactionDatabase} = {}) {
    const fields=['taskId','projectId','attemptId','requestSha256','expectedOperationSha256','expectedRevision','operationId','acknowledgeNoSupplierTask','sourceReference','note'];
    const invalid = !input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key=>!fields.includes(key));
    if (invalid || !/^[A-Za-z0-9._:-]{8,160}$/.test(input.operationId || '') || !/^[a-f0-9]{64}$/.test(input.requestSha256 || '') || !/^[a-f0-9]{64}$/.test(input.expectedOperationSha256 || '')
      || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1 || input.acknowledgeNoSupplierTask !== true
      || ![input.taskId,input.projectId,input.attemptId,actor,owner,input.sourceReference,input.note].every(value=>typeof value==='string' && value.trim() && value.length<=1200)
      || input.sourceReference.length>500 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(input.note+input.sourceReference)) throw validationError('请明确核对原操作、无供应商任务事实、来源和操作编号');
    const requestFingerprint = workflowHash({actor, owner, ...input});
    const conflict = message => Object.assign(validationError(message), {statusCode:409,code:'MODEL_RELAY_RECOVERY_CONFLICT'});
    const apply = database => {
      const operation = readMediaOperation(database, input.taskId);
      if (!operation || operation.createdBy !== owner) throw missingError('原媒体操作不存在或无权核对');
      const prior = database.prepare("SELECT taskId,detailsJson FROM model_relay_audit_events WHERE eventType='media_operator_no_submission' AND json_extract(detailsJson,'$.operationId')=? ORDER BY rowid LIMIT 1").get(input.operationId);
      if (prior) {
        const receipt = parseJson(prior.detailsJson,{});
        if (prior.taskId !== input.taskId || receipt.requestFingerprint !== requestFingerprint) throw conflict('核查操作编号已用于不同请求');
        return {...receipt,replayed:true};
      }
      if (operation.operatorResolution) throw conflict('该原操作已经核查，请读取原核查记录');
      if (operation.operation !== 'video_generation' || operation.upstreamTaskId || !['submission_uncertain','unknown'].includes(operation.status)) throw conflict('只有缺少供应商任务号的未知视频提交可记录未提交事实');
      if (operation.operationFingerprint !== input.expectedOperationSha256) throw conflict('原提交状态已变化，请重新读取核查信息');
      const receipt = {schemaVersion:1,operationId:input.operationId,requestFingerprint,taskId:input.taskId,owner,projectId:input.projectId,
        attemptId:input.attemptId,requestSha256:input.requestSha256,originalOperationSha256:operation.operationFingerprint,
        originalStatus:operation.status,originalCode:operation.code || '',outcome:'operator_confirmed_no_task',actor,recordedAt:timestamp(),
        sourceReference:input.sourceReference,note:input.note,resultProjectRevision:input.expectedRevision+1};
      appendAudit(database,{eventType:'media_operator_no_submission',taskId:input.taskId,providerId:operation.providerId,providerRevision:operation.providerRevision,
        connectionId:operation.connectionId,routeId:operation.routeId,actor,createdAt:receipt.recordedAt,details:receipt});
      return {...receipt,replayed:false};
    };
    return transactionDatabase ? apply(transactionDatabase) : transaction(apply);
  }

  function videoPriceSnapshot() {
    const row=requireDb().prepare("SELECT value FROM model_relay_meta WHERE key='video_price_catalog_v1'").get();
    return row ? JSON.parse(row.value) : {revision:0,catalog:null,updatedAt:null,updatedBy:null};
  }

  const quoteFailure=(statusCode,message)=>Object.assign(new Error(message),{statusCode,code:'MODEL_RELAY_VIDEO_QUOTE_REJECTED',expose:true});
  function quoteOperation(value){if(typeof value!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(value))throw quoteFailure(422,'报价操作编号无效');return value;}
  function quoteActor(value){if(typeof value!=='string'||!value.trim()||value.length>120)throw quoteFailure(403,'报价操作必须绑定管理员');return value.trim();}
  const quoteReceiptKey=(actor,operationId)=>'video_price_command_v1:'+workflowHash([actor,operationId]);

  function videoPriceReceipt(operationId,{actor}={}) {
    const row=requireDb().prepare('SELECT value FROM model_relay_meta WHERE key=?').get(quoteReceiptKey(quoteActor(actor),quoteOperation(operationId)));
    if(!row)throw quoteFailure(404,'该报价操作尚无回执，请稍后核对');
    return {...JSON.parse(row.value).receipt,reused:true};
  }

  function saveVideoPriceCommand(body,{actor,fallbackCatalog={}}={}) {
    actor=quoteActor(actor);
    if(!body||typeof body!=='object'||Array.isArray(body)||!['save','deactivate'].includes(body.action)
      ||Object.keys(body).some(key=>!(body.action==='save'?['action','quote','expectedRevision','operationId']:['action','quoteKey','expectedRevision','operationId']).includes(key))
      ||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)throw quoteFailure(422,'报价操作字段或修订无效');
    const operationId=quoteOperation(body.operationId),{operationId:ignored,...argumentsValue}=body,requestSha256=workflowHash(argumentsValue);
    let quoteKey=body.quoteKey;
    if(body.action==='save'){
      const quote=body.quote;
      if(!quote||typeof quote!=='object'||Array.isArray(quote))throw quoteFailure(422,'请填写完整报价');
      quoteKey=`${quote.connectionId}/${quote.model}`;
      const parsed=parseVideoPriceCatalog(JSON.stringify({[quoteKey]:quote}));
      if(!parsed?.[quoteKey]||typeof parsed[quoteKey]!=='object')throw quoteFailure(422,'报价、币种、规格、来源或有效期无效');
    }
    if(typeof quoteKey!=='string'||!/^[A-Za-z0-9._:/-]{1,200}$/.test(quoteKey))throw quoteFailure(422,'报价模型标识无效');
    return transaction(database=>{
      const prior=database.prepare('SELECT value FROM model_relay_meta WHERE key=?').get(quoteReceiptKey(actor,operationId));
      if(prior){const saved=JSON.parse(prior.value);if(saved.requestSha256!==requestSha256)throw quoteFailure(409,'操作编号已用于不同报价参数');return {...saved.receipt,reused:true};}
      const current=videoPriceSnapshot();
      if(current.revision!==body.expectedRevision)throw quoteFailure(409,'报价目录已变化，请刷新后重新核对');
      const catalog=structuredClone(current.catalog??fallbackCatalog),beforeQuote=catalog[quoteKey]??null,deactivatedQuotes={};
      if(body.action==='save'){
        if(Date.parse(body.quote.verifiedAt)>Date.parse(timestamp())||Date.parse(body.quote.expiresAt)<=Date.parse(timestamp()))throw quoteFailure(422,'报价尚未生效或已经过期');
        let row;try{row=findAppliedConnection(database,body.quote.connectionId);}catch{throw quoteFailure(409,'报价接入点已停用或不在当前应用修订');}
        if(row.providerId!==body.quote.providerId||Number(row.providerRevision)!==body.quote.providerRevision)throw quoteFailure(409,'报价与当前应用的接入修订不一致');
        if(!row.apiKeyEnvelope)throw quoteFailure(409,'报价接入点未配置凭据');
        selectModelRelayModel(storedConnection(row),'video_generation',body.quote.model);
        catalog[quoteKey]=structuredClone(body.quote);
      }else{
        if(!Object.hasOwn(catalog,quoteKey))throw quoteFailure(404,'该模型没有活动报价');
        // An older environment may use a model-only alias. Deactivating the
        // binding must not expose that alias as an unintended fallback price.
        for(const [key,value] of Object.entries(catalog))if(key===quoteKey||(beforeQuote&&typeof beforeQuote==='object'&&value&&typeof value==='object'&&['providerId','connectionId','model'].every(field=>value[field]===beforeQuote[field]))){deactivatedQuotes[key]=value;delete catalog[key];}
      }
      if(Object.keys(catalog).length>200||Buffer.byteLength(JSON.stringify(catalog))>256*1024)throw quoteFailure(422,'报价目录超出容量');
      const createdAt=timestamp(),next={revision:current.revision+1,catalog,updatedAt:createdAt,updatedBy:actor};
      const receipt={operationId,requestSha256,action:body.action,quoteKey,beforeQuote,deactivatedQuotes,quote:catalog[quoteKey]??null,catalogRevision:next.revision,actor,createdAt,reused:false};
      database.prepare('INSERT INTO model_relay_meta(key,value,updatedAt) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updatedAt=excluded.updatedAt').run('video_price_catalog_v1',JSON.stringify(next),createdAt);
      database.prepare('INSERT INTO model_relay_meta(key,value,updatedAt) VALUES(?,?,?)').run(quoteReceiptKey(actor,operationId),JSON.stringify({requestSha256,receipt}),createdAt);
      appendAudit(database,{eventType:'video_price_'+body.action,actor,providerId:body.quote?.providerId,providerRevision:body.quote?.providerRevision,connectionId:body.quote?.connectionId,createdAt,details:{operationId,requestSha256,quoteKey,catalogRevision:next.revision,quoteSha256:workflowHash(catalog[quoteKey]??null)}});
      return receipt;
    });
  }

  const imageQuoteFailure=(statusCode,message)=>Object.assign(new Error(message),{statusCode,code:'MODEL_RELAY_IMAGE_QUOTE_REJECTED',expose:true});
  const imageReceiptKey=(actor,operationId)=>'image_price_command_v1:'+workflowHash([actor,operationId]);
  function imagePriceSnapshot(){
    const row=requireDb().prepare("SELECT value FROM model_relay_meta WHERE key='image_price_catalog_v1'").get();
    return row?JSON.parse(row.value):{revision:0,catalog:null,updatedAt:null,updatedBy:null};
  }
  function imagePriceBinding(model,database=requireDb()){
    const routeId=imageRouteId(model),route=database.prepare('SELECT * FROM model_relay_routes WHERE routeId=?').get(routeId);
    if(!route?.connectionId)throw imageQuoteFailure(409,'生图用途尚未应用接入点');
    let row;try{row=findAppliedConnection(database,route.connectionId);}catch{throw imageQuoteFailure(409,'生图接入点尚未应用、已停用或已归档');}assertConnectionCapability(row,routeId,route.model||undefined);
    const stored=storedConnection(row),upstreamModel=route.model||stored.modelMap[routeId];
    if(!upstreamModel)throw imageQuoteFailure(409,'生图路由未选择具体模型');
    const selected=selectModelRelayModel(stored,'image_generation',upstreamModel);
    if(!row.apiKeyEnvelope)throw imageQuoteFailure(409,'生图接入点未配置凭据');
    return publicImageBinding({routeId,routeRevision:Number(route.revision),providerId:row.providerId,providerRevision:Number(row.providerRevision),connectionId:row.connectionId,compatibilityMode:selected.compatibilityMode,model:upstreamModel});
  }
  function imagePriceBindings(){
    return IMAGE_MODELS.flatMap(model=>{try{const binding=imagePriceBinding(model);return [{model,binding,bindingSha256:workflowHash(binding)}];}catch{return [];}});
  }
  function imagePriceReceipt(operationId,{actor}={}){
    const row=requireDb().prepare('SELECT value FROM model_relay_meta WHERE key=?').get(imageReceiptKey(quoteActor(actor),quoteOperation(operationId)));
    if(!row)throw imageQuoteFailure(404,'该生图报价操作尚无回执，请稍后核对');
    return {...JSON.parse(row.value).receipt,reused:true};
  }
  function saveImagePriceCommand(body,{actor,fallbackCatalog={}}={}){
    actor=quoteActor(actor);
    if(!body||typeof body!=='object'||Array.isArray(body)||!['save','deactivate'].includes(body.action)||!IMAGE_MODELS.includes(body.model)
      ||Object.keys(body).some(key=>!(body.action==='save'?['action','model','quote','expectedRevision','operationId']:['action','model','expectedRevision','operationId']).includes(key))
      ||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)throw imageQuoteFailure(422,'生图报价操作字段、模型或修订无效');
    const operationId=quoteOperation(body.operationId),{operationId:ignored,...argumentsValue}=body,requestSha256=workflowHash(argumentsValue),model=body.model;
    if(body.action==='save'&&!parseImagePriceCatalog(JSON.stringify({[model]:body.quote}))?.[model])throw imageQuoteFailure(422,'生图报价、币种、规格、来源或有效期无效');
    return transaction(database=>{
      const prior=database.prepare('SELECT value FROM model_relay_meta WHERE key=?').get(imageReceiptKey(actor,operationId));
      if(prior){const saved=JSON.parse(prior.value);if(saved.requestSha256!==requestSha256)throw imageQuoteFailure(409,'操作编号已用于不同生图报价参数');return {...saved.receipt,reused:true};}
      const current=imagePriceSnapshot();if(current.revision!==body.expectedRevision)throw imageQuoteFailure(409,'生图报价目录已变化，请刷新后重新核对');
      const catalog=structuredClone(current.catalog??fallbackCatalog),beforeQuote=catalog[model]??null;
      let binding=null;
      if(body.action==='save'){
        if(Date.parse(body.quote.verifiedAt)>Date.parse(timestamp())||Date.parse(body.quote.expiresAt)<=Date.parse(timestamp()))throw imageQuoteFailure(422,'生图报价尚未生效或已经过期');
        binding=imagePriceBinding(model,database);
        if(workflowHash(binding)!==body.quote.bindingSha256)throw imageQuoteFailure(409,'生图用途或供应商修订已变化，请刷新后重新报价');
        catalog[model]=structuredClone(body.quote);
      }else{
        if(!Object.hasOwn(catalog,model))throw imageQuoteFailure(404,'该模型没有活动生图报价');
        delete catalog[model];
      }
      if(Object.keys(catalog).length>IMAGE_MODELS.length||Buffer.byteLength(JSON.stringify(catalog))>256*1024)throw imageQuoteFailure(422,'生图报价目录超出容量');
      const createdAt=timestamp(),next={revision:current.revision+1,catalog,updatedAt:createdAt,updatedBy:actor};
      const receipt={operationId,requestSha256,action:body.action,model,binding,beforeQuote,quote:catalog[model]??null,catalogRevision:next.revision,actor,createdAt,reused:false};
      database.prepare('INSERT INTO model_relay_meta(key,value,updatedAt) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updatedAt=excluded.updatedAt').run('image_price_catalog_v1',JSON.stringify(next),createdAt);
      database.prepare('INSERT INTO model_relay_meta(key,value,updatedAt) VALUES(?,?,?)').run(imageReceiptKey(actor,operationId),JSON.stringify({requestSha256,receipt}),createdAt);
      appendAudit(database,{eventType:'image_price_'+body.action,actor,providerId:binding?.providerId,providerRevision:binding?.providerRevision,connectionId:binding?.connectionId,routeId:binding?.routeId,routeRevision:binding?.routeRevision,createdAt,details:{operationId,requestSha256,model,catalogRevision:next.revision,quoteSha256:workflowHash(catalog[model]??null)}});
      return receipt;
    });
  }

  function close() {
    if (db && ownsDatabase) db.close();
    db = null;
    initialized = false;
  }


  function getArkModelPolicy(model) {
    const row = requireDb().prepare("SELECT * FROM ark_model_policies WHERE model = ?").get(model);
    return row ? {model, enabled:Boolean(row.enabled), allowedRoles:JSON.parse(row.allowedRolesJson), revision:row.revision, updatedAt:row.updatedAt}
      : {model, enabled:true, allowedRoles:["admin","user"], revision:0, updatedAt:null};
  }

  function saveArkModelPolicy(model, catalog, input, {actor="admin"} = {}) {
    if (!Object.hasOwn(catalog, model)) throw validationError("未知的即梦模型");
    if (!input || typeof input!=="object" || Array.isArray(input)
      || Object.keys(input).some(k=>!["enabled","allowedRoles","expectedRevision"].includes(k))
      || typeof input.enabled!=="boolean" || !Array.isArray(input.allowedRoles)
      || input.allowedRoles.some(r=>!["admin","user"].includes(r))
      || new Set(input.allowedRoles).size!==input.allowedRoles.length
      || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision<0) throw validationError("即梦策略参数无效");
    return transaction(database=>{
      const prior=getArkModelPolicy(model);assertRevision("Ark model "+model,input.expectedRevision,prior.revision);
      const next={model,enabled:input.enabled,allowedRoles:[...input.allowedRoles].sort(),revision:prior.revision+1,updatedAt:timestamp()};
      database.prepare(`INSERT INTO ark_model_policies(model,enabled,allowedRolesJson,revision,updatedAt)
        VALUES(?,?,?,?,?) ON CONFLICT(model) DO UPDATE SET enabled=excluded.enabled,
        allowedRolesJson=excluded.allowedRolesJson,revision=excluded.revision,updatedAt=excluded.updatedAt`)
        .run(model,Number(next.enabled),JSON.stringify(next.allowedRoles),next.revision,next.updatedAt);
      appendAudit(database,{id:idFactory(),eventType:"ark_model_policy_updated",providerId:"ark",connectionId:"ark-official",
        actor,details:{model,previous:prior,current:next},createdAt:next.updatedAt});
      return next;
    });
  }

  function recordArkModelCall(model, result) {
    const at=timestamp(), status=["queued","running","succeeded","failed","expired","cancelled"].includes(result.taskStatus)?result.taskStatus:null;
    const duration=Number.isFinite(result.durationMs)?Math.max(0,Math.min(86400000,Math.round(result.durationMs))):0;
    requireDb().prepare(`INSERT INTO ark_model_runtime(model,successCount,failureCount,lastAt,lastSuccessAt,lastFailureAt,lastCode,lastTaskStatus,lastDurationMs)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(model) DO UPDATE SET
      successCount=successCount+excluded.successCount,failureCount=failureCount+excluded.failureCount,
      lastAt=excluded.lastAt,lastSuccessAt=COALESCE(excluded.lastSuccessAt,lastSuccessAt),
      lastFailureAt=COALESCE(excluded.lastFailureAt,lastFailureAt),lastCode=excluded.lastCode,
      lastTaskStatus=COALESCE(excluded.lastTaskStatus,lastTaskStatus),lastDurationMs=excluded.lastDurationMs`)
      .run(model,result.ok?1:0,result.ok?0:1,at,result.ok?at:null,result.ok?null:at,result.ok?null:"ARK_REQUEST_FAILED",status,duration);
  }

  function getArkModelRuntime(model) {
    return requireDb().prepare("SELECT * FROM ark_model_runtime WHERE model = ?").get(model)
      || {model,successCount:0,failureCount:0,lastAt:null,lastSuccessAt:null,lastFailureAt:null,lastCode:null,lastTaskStatus:null,lastDurationMs:null};
  }

  return {
    initialize,
    listBundle,
    getArkModelPolicy, saveArkModelPolicy, recordArkModelCall, getArkModelRuntime,
    saveProviderDraft,
    saveAndApplyProvider: (input, options = {}) => saveProviderDraft(input, { ...options, apply: true }),
    getConfigurationResult,
    applyProvider,
    migrateApiMartGptImage2StandardModel,
    migrateGptImage26Routes,
    restoreGptImage26Routes,
    archiveProvider,
    updateRoute,
    resolveRoute,
    bindTask,
    getTaskBinding,
    resolveConnectionRevision,
    appendProbeResult,
    beginMediaOperation,
    finishMediaOperation,
    getMediaOperation,
    resolveUncertainMediaOperation,
    videoPriceSnapshot,
    videoPriceReceipt,
    saveVideoPriceCommand,
    imagePriceSnapshot,
    imagePriceBindings,
    imagePriceReceipt,
    saveImagePriceCommand,
    close,
    get database() { return requireDb(); }
  };

  function appendAudit(databaseHandle, event) {
    databaseHandle.prepare(`
      INSERT INTO model_relay_audit_events (
        id, eventType, providerId, providerRevision, connectionId,
        routeId, routeRevision, taskId, actor, detailsJson, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(idFactory()), event.eventType, event.providerId || null,
      event.providerRevision ?? null, event.connectionId || null,
      event.routeId || null, event.routeRevision ?? null, event.taskId || null,
      cleanText(event.actor, 120), JSON.stringify(event.details || {}), event.createdAt
    );
  }
}

function createSchema(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS ark_model_policies (
      model TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
      allowedRolesJson TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0), updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ark_model_runtime (
      model TEXT PRIMARY KEY,successCount INTEGER NOT NULL DEFAULT 0,failureCount INTEGER NOT NULL DEFAULT 0,
      lastAt TEXT,lastSuccessAt TEXT,lastFailureAt TEXT,lastCode TEXT,lastTaskStatus TEXT,lastDurationMs INTEGER
    );
    CREATE TABLE IF NOT EXISTS model_relay_providers (
      id TEXT PRIMARY KEY,
      displayName TEXT NOT NULL,
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
      state TEXT NOT NULL CHECK (state IN ('draft', 'active', 'archived')),
      revision INTEGER NOT NULL CHECK (revision > 0),
      appliedRevision INTEGER,
      archivedAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS model_relay_provider_revisions (
      providerId TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision > 0),
      displayName TEXT NOT NULL,
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
      state TEXT NOT NULL CHECK (state IN ('draft', 'applied', 'archived')),
      serviceCatalogJson TEXT NOT NULL DEFAULT 'null',
      createdAt TEXT NOT NULL,
      createdBy TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (providerId, revision),
      FOREIGN KEY (providerId) REFERENCES model_relay_providers(id)
    );
    CREATE TABLE IF NOT EXISTS model_relay_connection_revisions (
      providerId TEXT NOT NULL,
      providerRevision INTEGER NOT NULL CHECK (providerRevision > 0),
      connectionId TEXT NOT NULL,
      displayName TEXT NOT NULL,
      compatibilityMode TEXT NOT NULL CHECK (compatibilityMode IN ('openai', 'gemini', 'async_task')),
      adapterMode TEXT,
      baseUrl TEXT NOT NULL,
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
      capabilitiesJson TEXT NOT NULL,
      modelMapJson TEXT NOT NULL,
      modelCatalogJson TEXT NOT NULL DEFAULT '[]',
      modelCatalogAuthoritative INTEGER NOT NULL DEFAULT 0,
      apiKeyEnvelope TEXT,
      apiKeyFingerprint TEXT,
      legacySource TEXT,
      createdAt TEXT NOT NULL,
      createdBy TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (providerId, providerRevision, connectionId),
      FOREIGN KEY (providerId, providerRevision)
        REFERENCES model_relay_provider_revisions(providerId, revision)
    );
    CREATE TABLE IF NOT EXISTS model_relay_routes (
      routeId TEXT PRIMARY KEY,
      connectionId TEXT,
      model TEXT,
      revision INTEGER NOT NULL CHECK (revision > 0),
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS model_relay_task_bindings (
      taskId TEXT PRIMARY KEY,
      routeId TEXT NOT NULL,
      providerId TEXT NOT NULL,
      connectionId TEXT NOT NULL,
      providerRevision INTEGER NOT NULL,
      routeRevision INTEGER NOT NULL,
      model TEXT,
      createdAt TEXT NOT NULL,
      createdBy TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS model_relay_audit_events (
      id TEXT PRIMARY KEY,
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
    CREATE TABLE IF NOT EXISTS model_relay_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_model_relay_connections_id
      ON model_relay_connection_revisions(connectionId, providerRevision DESC);
    CREATE INDEX IF NOT EXISTS idx_model_relay_audit_created
      ON model_relay_audit_events(createdAt DESC);
    CREATE TRIGGER IF NOT EXISTS model_relay_provider_revisions_no_update
      BEFORE UPDATE ON model_relay_provider_revisions
      BEGIN SELECT RAISE(ABORT, 'model relay provider revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_provider_revisions_no_delete
      BEFORE DELETE ON model_relay_provider_revisions
      BEGIN SELECT RAISE(ABORT, 'model relay provider revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_connection_revisions_no_update
      BEFORE UPDATE ON model_relay_connection_revisions
      BEGIN SELECT RAISE(ABORT, 'model relay connection revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_connection_revisions_no_delete
      BEFORE DELETE ON model_relay_connection_revisions
      BEGIN SELECT RAISE(ABORT, 'model relay connection revisions are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_task_bindings_no_update
      BEFORE UPDATE ON model_relay_task_bindings
      BEGIN SELECT RAISE(ABORT, 'model relay task bindings are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_task_bindings_no_delete
      BEFORE DELETE ON model_relay_task_bindings
      BEGIN SELECT RAISE(ABORT, 'model relay task bindings are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_audit_events_no_update
      BEFORE UPDATE ON model_relay_audit_events
      BEGIN SELECT RAISE(ABORT, 'model relay audit events are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS model_relay_audit_events_no_delete
      BEFORE DELETE ON model_relay_audit_events
      BEGIN SELECT RAISE(ABORT, 'model relay audit events are append-only'); END;
  `);
  const connectionColumns = database.prepare("PRAGMA table_info(model_relay_connection_revisions)").all();
  const providerRevisionColumns = database.prepare("PRAGMA table_info(model_relay_provider_revisions)").all();
  if (!providerRevisionColumns.some((column) => column.name === "serviceCatalogJson")) {
    database.exec("ALTER TABLE model_relay_provider_revisions ADD COLUMN serviceCatalogJson TEXT NOT NULL DEFAULT 'null'");
  }
  if (!connectionColumns.some((column) => column.name === "adapterMode")) {
    database.exec("ALTER TABLE model_relay_connection_revisions ADD COLUMN adapterMode TEXT");
  }
  if (!connectionColumns.some((column) => column.name === "modelCatalogJson")) {
    database.exec("ALTER TABLE model_relay_connection_revisions ADD COLUMN modelCatalogJson TEXT NOT NULL DEFAULT '[]'");
  }
  if (!connectionColumns.some((column) => column.name === "modelCatalogAuthoritative")) {
    database.exec("ALTER TABLE model_relay_connection_revisions ADD COLUMN modelCatalogAuthoritative INTEGER NOT NULL DEFAULT 0");
  }
  const routeColumns = database.prepare("PRAGMA table_info(model_relay_routes)").all();
  if (!routeColumns.some((column) => column.name === "model")) {
    database.exec("ALTER TABLE model_relay_routes ADD COLUMN model TEXT");
  }
  const taskBindingColumns = database.prepare("PRAGMA table_info(model_relay_task_bindings)").all();
  if (!taskBindingColumns.some((column) => column.name === "model")) {
    database.exec("ALTER TABLE model_relay_task_bindings ADD COLUMN model TEXT");
  }
}

function insertProviderRevision(database, value) {
  const serviceCatalog = normalizeModelRelayServiceCatalog(
    value.serviceCatalog ?? DEFAULT_MODEL_RELAY_PROVIDER_SERVICE_CATALOGS[value.id] ?? []
  );
  database.prepare(`
    INSERT INTO model_relay_provider_revisions (
      providerId, revision, displayName, enabled, state, serviceCatalogJson, createdAt, createdBy
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    value.id, value.revision, value.displayName, value.enabled ? 1 : 0,
    value.state, JSON.stringify(serviceCatalog), value.createdAt, cleanText(value.actor, 120)
  );
}

function insertConnectionRevision(database, providerId, providerRevision, connection, actor, createdAt) {
  database.prepare(`
    INSERT INTO model_relay_connection_revisions (
      providerId, providerRevision, connectionId, displayName, compatibilityMode, adapterMode,
      baseUrl, enabled, capabilitiesJson, modelMapJson, modelCatalogJson, modelCatalogAuthoritative, apiKeyEnvelope,
      apiKeyFingerprint, legacySource, createdAt, createdBy
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    providerId, providerRevision, connection.id, connection.displayName,
    connection.compatibilityMode === "laozhang"
      ? "openai"
      : connection.compatibilityMode === "apimart" ? "async_task" : connection.compatibilityMode,
    connection.compatibilityMode,
    connection.baseUrl, connection.enabled ? 1 : 0,
    JSON.stringify(connection.capabilities), JSON.stringify(connection.modelMap),
    JSON.stringify(connection.models || []),
    connection.modelCatalogAuthoritative ? 1 : 0,
    connection.envelope == null ? null : JSON.stringify(connection.envelope),
    connection.fingerprint || null, connection.legacySource || null,
    createdAt, cleanText(actor, 120)
  );
}

function normalizeConnection(value = {}) {
  const id = requiredId(value.id || value.connectionId, "connection id");
  const compatibilityMode = cleanText(value.compatibilityMode, 40);
  if (!["openai", "gemini", "async_task", "laozhang", "apimart"].includes(compatibilityMode)) {
    throw validationError(`不支持的兼容模式: ${compatibilityMode}`);
  }
  const capabilities = normalizeCapabilities(value.capabilities ?? {});
  const modelMap = normalizeModelMap(value.modelMap ?? {});
  const modelCatalogAuthoritative = Object.prototype.hasOwnProperty.call(value, "models") && Array.isArray(value.models);
  const models = normalizeModelRelayCatalog(value.models, {
    adapterId: compatibilityMode,
    legacyCapabilities: capabilities,
    legacyModelMap: modelMap,
    authoritative: modelCatalogAuthoritative
  });
  for (const routeId of Object.keys(capabilities)) {
    if (modelCatalogAuthoritative && models.length === 0) break;
    const operation = modelRelayRouteOperation(routeId);
    if (!modelMap[routeId] && !models.some((model) => model.available
      && model.modality === routeModality(routeId) && model.operations?.includes(operation)
      && (!model.adapterId || model.adapterId === compatibilityMode || routeModality(routeId) === "llm"))) {
      throw validationError(`连接 ${id} 缺少 ${routeId} 上游模型映射`);
    }
  }
  const apiKeyProvided = Object.prototype.hasOwnProperty.call(value, "apiKey");
  return {
    id,
    displayName: cleanText(value.displayName || value.name || id, 160) || id,
    compatibilityMode,
    baseUrl: cleanText(value.baseUrl, 2048),
    enabled: value.enabled !== false,
    capabilities,
    modelMap,
    models,
    modelCatalogAuthoritative,
    apiKeyProvided,
    apiKey: apiKeyProvided ? String(value.apiKey || "") : "",
    legacySource: cleanText(value.legacySource, 80)
  };
}

function normalizeCapabilities(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw validationError("连接能力必须是对象");
  const result = {};
  for (const [routeId, operations] of Object.entries(value)) {
    const normalizedRoute = normalizeRouteId(routeId);
    if (!Array.isArray(operations) || !operations.length) throw validationError(`连接能力 ${routeId} 必须包含操作`);
    result[normalizedRoute] = [...new Set(operations.map((item) => cleanText(item, 60)).filter(Boolean))];
  }
  return result;
}

function normalizeModelMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw validationError("模型映射必须是对象");
  const result = {};
  for (const [routeId, model] of Object.entries(value)) {
    result[normalizeRouteId(routeId)] = cleanText(model, 300);
  }
  return result;
}

function storedConnection(row) {
  return {
    id: row.connectionId,
    providerId: row.providerId,
    displayName: row.displayName,
    compatibilityMode: row.adapterMode || row.compatibilityMode,
    transportMode: row.compatibilityMode,
    baseUrl: row.baseUrl,
    enabled: Boolean(row.enabled),
    capabilities: parseJson(row.capabilitiesJson, {}),
    modelMap: parseJson(row.modelMapJson, {}),
    models: normalizeStoredCatalog(row),
    modelCatalogAuthoritative: Boolean(row.modelCatalogAuthoritative),
    envelope: row.apiKeyEnvelope == null ? null : parseStoredEnvelope(row.apiKeyEnvelope),
    fingerprint: row.apiKeyFingerprint || null,
    legacySource: row.legacySource || ""
  };
}

function readProvider(database, providerId) {
  const provider = database.prepare("SELECT * FROM model_relay_providers WHERE id = ?").get(providerId);
  if (!provider) return null;
  const rows = database.prepare(`
    SELECT * FROM model_relay_connection_revisions
    WHERE providerId = ? AND providerRevision = ? ORDER BY connectionId
  `).all(providerId, provider.revision);
  const connections = rows.map(publicConnection);
  const appliedRows = provider.appliedRevision == null || Number(provider.appliedRevision) === Number(provider.revision)
    ? rows
    : database.prepare(`
        SELECT * FROM model_relay_connection_revisions
        WHERE providerId = ? AND providerRevision = ? ORDER BY connectionId
      `).all(providerId, provider.appliedRevision);
  const appliedConnections = appliedRows.map(publicConnection);
  const appliedProvider = provider.appliedRevision == null
    ? null
    : database.prepare(`
        SELECT enabled, state, serviceCatalogJson FROM model_relay_provider_revisions
        WHERE providerId = ? AND revision = ?
      `).get(providerId, provider.appliedRevision);
  const modelSummary = summarizeModelRelayCatalog(connections.flatMap((connection) => connection.models || []));
  const connectedSummary = summarizeModelRelayCatalog(appliedProvider?.enabled
    ? appliedConnections.filter((connection) => connection.enabled && connection.apiKeyConfigured)
      .flatMap((connection) => (connection.models || []).filter((model) => model.enabled && model.available)) : []);
  const currentProviderRevision = database.prepare(`
    SELECT serviceCatalogJson FROM model_relay_provider_revisions
    WHERE providerId = ? AND revision = ?
  `).get(providerId, provider.revision);
  const serviceCatalog = storedServiceCatalog(provider.id, currentProviderRevision);
  const serviceSummary = summarizeModelRelayServiceCatalog(serviceCatalog);
  return {
    id: provider.id,
    providerId: provider.id,
    displayName: provider.displayName,
    enabled: Boolean(provider.enabled),
    state: provider.state,
    revision: Number(provider.revision),
    appliedRevision: provider.appliedRevision == null ? null : Number(provider.appliedRevision),
    appliedEnabled: appliedProvider ? Boolean(appliedProvider.enabled) : false,
    appliedState: appliedProvider?.state || null,
    archivedAt: provider.archivedAt || null,
    createdAt: provider.createdAt,
    updatedAt: provider.updatedAt,
    capabilityTypes: modelSummary.capabilityTypes,
    serviceCatalog,
    offeredCapabilityTypes: serviceSummary.offeredCapabilityTypes,
    connectedCapabilityTypes: relayCapabilityOrder(connectedSummary.capabilityTypes),
    routedCapabilityTypes: [],
    offeredServiceCount: serviceSummary.offeredServiceCount,
    serviceCount: serviceSummary.serviceCount,
    modelCount: modelSummary.modelCount,
    availableModelCount: modelSummary.availableModelCount,
    endpointCount: connections.length,
    connections,
    appliedConnections
  };
}

function storedServiceCatalog(providerId, row) {
  if (row?.serviceCatalogJson) {
    const parsed = parseJson(row.serviceCatalogJson, []);
    if (Array.isArray(parsed)) return normalizeModelRelayServiceCatalog(parsed);
  }
  return normalizeModelRelayServiceCatalog(DEFAULT_MODEL_RELAY_PROVIDER_SERVICE_CATALOGS[providerId] || []);
}

function routeModality(routeId) {
  return modelRelayRouteModality(routeId);
}

function relayCapabilityOrder(values) {
  const order = ["llm", "image", "video", "audio", "platform"];
  const set = new Set(values);
  return order.filter((value) => set.has(value));
}

function publicConnection(row) {
  const models = normalizeStoredCatalog(row);
  const summary = summarizeModelRelayCatalog(models);
  return {
    id: row.connectionId,
    connectionId: row.connectionId,
    providerId: row.providerId,
    providerRevision: Number(row.providerRevision),
    displayName: row.displayName,
    compatibilityMode: row.adapterMode || row.compatibilityMode,
    baseUrl: row.baseUrl,
    enabled: Boolean(row.enabled),
    capabilities: parseJson(row.capabilitiesJson, {}),
    modelMap: parseJson(row.modelMapJson, {}),
    models,
    modelCatalogAuthoritative: Boolean(row.modelCatalogAuthoritative),
    capabilityTypes: summary.capabilityTypes,
    modelCount: summary.modelCount,
    availableModelCount: summary.availableModelCount,
    apiKeyConfigured: Boolean(row.apiKeyEnvelope),
    supportedRouteIds: MODEL_RELAY_ROUTE_IDS.filter((routeId) => {
      try { if (!row.enabled) return false; assertConnectionCapability(row, routeId); return true; } catch { return false; }
    }),
    apiKeyFingerprint: row.apiKeyFingerprint || null,
    legacySource: row.legacySource || null
  };
}

function publicRoute(row) {
  return row ? {
    routeId: row.routeId,
    connectionId: row.connectionId || null,
    model: row.model || null,
    revision: Number(row.revision),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  } : null;
}

function publicBinding(row) {
  return row ? {
    taskId: row.taskId,
    routeId: row.routeId,
    providerId: row.providerId,
    connectionId: row.connectionId,
    providerRevision: Number(row.providerRevision),
    routeRevision: Number(row.routeRevision),
    model: row.model || null,
    createdAt: row.createdAt,
    createdBy: row.createdBy || ""
  } : null;
}

function publicAudit(row) {
  return {
    id: row.id,
    eventType: row.eventType,
    providerId: row.providerId || null,
    providerRevision: row.providerRevision == null ? null : Number(row.providerRevision),
    connectionId: row.connectionId || null,
    routeId: row.routeId || null,
    routeRevision: row.routeRevision == null ? null : Number(row.routeRevision),
    taskId: row.taskId || null,
    actor: row.actor || "",
    details: parseJson(row.detailsJson, {}),
    createdAt: row.createdAt
  };
}

function findAppliedConnection(database, connectionId) {
  const row = database.prepare(`
    SELECT connection.* FROM model_relay_connection_revisions AS connection
    JOIN model_relay_providers AS provider
      ON provider.id = connection.providerId
     AND provider.appliedRevision = connection.providerRevision
    JOIN model_relay_provider_revisions AS appliedProvider
      ON appliedProvider.providerId = provider.id
     AND appliedProvider.revision = provider.appliedRevision
    WHERE connection.connectionId = ?
      AND provider.state <> 'archived'
      AND appliedProvider.state = 'applied'
      AND appliedProvider.enabled = 1
      AND connection.enabled = 1
    ORDER BY connection.providerRevision DESC
    LIMIT 1
  `).get(connectionId);
  if (!row) throw validationError(`连接 ${connectionId} 尚未应用、未启用或已归档`);
  return row;
}

function normalizeStoredCatalog(row) {
  const stored = parseJson(row.modelCatalogJson, []);
  if (Boolean(row.modelCatalogAuthoritative)) {
    try {
      return normalizeModelRelayCatalog(stored, {
        adapterId: row.adapterMode || row.compatibilityMode,
        authoritative: true
      });
    } catch {
      return [];
    }
  }
  if (Array.isArray(stored) && stored.length) return stored;
  try {
    return normalizeModelRelayCatalog([], {
      adapterId: row.adapterMode || row.compatibilityMode,
      legacyCapabilities: parseJson(row.capabilitiesJson, {}),
      legacyModelMap: parseJson(row.modelMapJson, {}),
      authoritative: false
    });
  } catch {
    return [];
  }
}

function requireFixedProvider(providerId) {
  const provider = FIXED_PROVIDER_DIRECTORY.find((item) => item.id === providerId);
  if (!provider) {
    throw validationError("供应商必须是受管六项：CLIProxy、GRSAI、LaoZhang、OpenAI、Gemini、ApiMart");
  }
  return provider;
}

function assertConnectionCapability(connection, routeId, explicitModel = undefined) {
  const capabilities = parseJson(connection.capabilitiesJson, {});
  const stored = storedConnection(connection);
  const operation = modelRelayRouteOperation(routeId);
  const modelMap = parseJson(connection.modelMapJson, {});
  const matches = model => modelRelayImageRouteMatches(stored, routeId, model) && modelRelayArkRouteMatches(stored, routeId, model);
  const compatible = (stored.models || []).filter(model => modelRelayModelSupportsRoute(model, routeId) && matches(model.upstreamModel));
  if ((!Array.isArray(capabilities[routeId]) || !capabilities[routeId].length) && !compatible.length) {
    throw validationError(`连接 ${connection.connectionId} 不支持路由能力 ${routeId}`);
  }
  if (!connection.apiKeyEnvelope) throw validationError(`连接 ${connection.connectionId} 未配置密钥`);
  const model = explicitModel || modelMap[routeId] || compatible[0]?.upstreamModel;
  if (!model) throw validationError(`连接 ${connection.connectionId} 缺少 ${routeId} 上游模型映射`);
  if (!matches(model)) throw validationError("所选模型与当前用途或接口协议不兼容");
  return selectModelRelayModel(stored, operation, model);
}

function normalizeRouteId(value) {
  const id = cleanText(value, 80).toLowerCase().replace(/[\s-]+/g, "_");
  if (!MODEL_RELAY_ROUTE_IDS.includes(id)) throw validationError(`不支持的模型中转路由: ${value}`);
  return id;
}

function requiredRevision(value) {
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision < 0) throw validationError("expectedRevision must be a non-negative integer");
  return revision;
}

function assertRevision(subject, expected, actual) {
  if (expected !== actual) throw new ModelRelayRevisionConflictError(subject, expected, actual);
}

function requiredId(value, label, limit = 120) {
  const id = cleanText(value, limit);
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)) throw validationError(`Invalid model relay ${label}`);
  return id;
}

function cleanText(value, limit = 500) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, limit);
}

function parseJson(value, fallback) {
  try { return JSON.parse(String(value)); } catch { return fallback; }
}

function parseStoredEnvelope(value) {
  const parsed = parseJson(value, value);
  return typeof parsed === "string" ? parseJson(parsed, parsed) : parsed;
}

function validationError(message) {
  const error = new Error(message);
  error.code = "MODEL_RELAY_VALIDATION_FAILED";
  error.statusCode = 400;
  return error;
}

function missingError(message) {
  const error = new Error(message);
  error.code = "MODEL_RELAY_NOT_FOUND";
  error.statusCode = 404;
  return error;
}

function routeError(message) {
  const error = new Error(message);
  error.code = "MODEL_RELAY_ROUTE_NOT_CONFIGURED";
  error.statusCode = 503;
  return error;
}

function sanitizeProbeResult(value) {
  return {
    level: cleanText(value?.level || "failed", 40),
    statusCategory: cleanText(value?.statusCategory, 40),
    errorCode: cleanText(value?.errorCode, 120),
    checkedAt: cleanText(value?.checkedAt, 80)
  };
}

function classifyLegacyProviderId(profile = {}) {
  const id = requiredId(profile.id || profile.profileId, "legacy provider id");
  if (id !== "primary-llm") return id;
  const evidence = new Set();
  const providerKey = String(profile.providerKey || profile.provider || "").trim().toLowerCase();
  if (["openai", "gemini"].includes(providerKey)) evidence.add(providerKey);
  for (const model of Object.values(profile.modelMap || {})) {
    const normalized = String(model || "").trim().toLowerCase();
    if (!normalized) continue;
    if (normalized.includes("gemini")) evidence.add("gemini");
    else if (/^(?:gpt-|chatgpt-|o[134](?:-|$))/.test(normalized)) evidence.add("openai");
  }
  if (evidence.size !== 1) {
    throw validationError("primary-llm 的自身 provider/model 证据无法唯一分类为 OpenAI 或 Gemini");
  }
  return [...evidence][0];
}

function normalizeComparableUrl(value) {
  return String(value || "").trim().replace(/\/+$/, "").toLowerCase();
}


/** Global availability is still the outer permission ceiling. */
export function arkModelAccess(policy, user, globallyAvailable) {
  return Boolean(globallyAvailable && policy?.enabled && policy.allowedRoles?.includes(user?.role));
}

/** Record only model identity, outcome and timing; never prompts, URLs or error bodies. */
export function observeArkProvider(provider, {getStore, catalog, warn=()=>{}}) {
  const observed={};
  for (const [method, invoke] of Object.entries(provider)) {
    observed[method]=async(...args)=>{
      const store=await getStore(), began=performance.now();
      let model=typeof args[0]==="object"?args[0]?.model:args[1]?.model;
      const record=(ok,result)=>{
        if(!Object.hasOwn(catalog,model))return;
        try{store.recordArkModelCall(model,{ok,taskStatus:result?.status,durationMs:performance.now()-began});}
        catch{warn({code:"ARK_RUNTIME_RECORD_FAILED"});}
      };
      try {
        const result=await invoke(...args);model ||= result?.model;record(true,result);return result;
      }catch(error){record(false);throw error;}
    };
  }
  return Object.freeze(observed);
}
