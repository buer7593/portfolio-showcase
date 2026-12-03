import { loadModelRelayDocument } from "./model-relay-document-source.js";
import { extractModelRelayDiscovery } from "./model-relay-document-extractor.js";
import { detectModelRelayProtocols } from "./model-relay-protocol-detector.js";
import { buildModelRelayDiscoveryProbePlan, executeModelRelayDiscoveryProbe } from "./model-relay-discovery-probe.js";
import { validateModelRelayServiceCatalogDraft } from "./model-relay-discovery-schema.js";
import { normalizeModelRelayServiceCatalog } from "./model-relay-protocols.js";

export function createModelRelayDiscoveryService({
  store,
  analyze = null,
  loadDocument = loadModelRelayDocument,
  extract = extractModelRelayDiscovery,
  detect = detectModelRelayProtocols,
  buildProbePlan = buildModelRelayDiscoveryProbePlan,
  executeProbe = executeModelRelayDiscoveryProbe
} = {}) {
  if (!store) throw new TypeError("Model relay discovery store is required");

  async function parseSource(input) {
    const source = await loadDocument(input);
    return parseLoadedSource(source);
  }

  async function parseLoadedSource(source) {
    const extracted = await extract(source, { analyze });
    const detected = detect(extracted.discovery);
    const serviceCatalogDraft = buildServiceCatalogDraft(detected, source);
    const discovery = { ...detected, serviceCatalogDraft };
    return { source, discovery };
  }

  async function create(input, { actor = "" } = {}) {
    const parsed = await parseSource(input);
    return store.createDiscovery({ ...parsed, actor });
  }

  async function get(discoveryId) {
    return store.getDiscovery(discoveryId);
  }

  async function list(options = {}) {
    return store.listDiscoveries(options);
  }

  async function revisions(discoveryId) {
    return store.listRevisions(discoveryId);
  }

  async function reparse(discoveryId, input = null, { actor = "", expectedRevision } = {}) {
    const current = await store.getDiscovery(discoveryId);
    assertExpectedRevision(expectedRevision, current.revision);
    const parsed = input
      ? await parseSource(input)
      : await parseLoadedSource(await store.getDiscoverySource(discoveryId));
    return store.appendRevision(discoveryId, { ...parsed, expectedRevision, actor });
  }

  async function probe(discoveryId, { actor = "", apiKey = "", expectedRevision } = {}) {
    const current = await store.getDiscovery(discoveryId);
    assertExpectedRevision(expectedRevision, current.revision);
    const headers = probeHeaders(current.discovery.credential, apiKey);
    const results = [];
    for (const channel of current.discovery.channels || []) {
      const plan = buildProbePlan(channel);
      if (!plan.requests.length) {
        results.push({ channelId: channel.channelId, status: "documentation_only", checkedAt: new Date().toISOString(), results: [], rejectedOperations: plan.rejectedOperations });
        continue;
      }
      const result = await executeProbe(plan, { headers });
      results.push({ channelId: channel.channelId, ...result, rejectedOperations: plan.rejectedOperations });
    }
    const aggregate = {
      status: results.length > 0 && results.every((item) => item.status === "verified") ? "verified" : results.some((item) => item.status === "failed") ? "failed" : "documentation_only",
      checkedAt: new Date().toISOString(),
      results
    };
    return store.appendProbe(discoveryId, current.revision, aggregate, { actor });
  }

  async function apply(discoveryId, input = {}, { actor = "" } = {}) {
    return store.applyDiscovery(discoveryId, { expectedRevision: input.expectedRevision, apiKey: input.apiKey || "", actor });
  }

  async function rollback(discoveryId, input = {}, { actor = "" } = {}) {
    return store.rollbackDiscovery(discoveryId, { targetRevision: input.targetRevision, actor });
  }

  return Object.freeze({ create, list, get, revisions, reparse, probe, apply, rollback });
}

function buildServiceCatalogDraft(discovery, source) {
  const supplierId = String(discovery?.supplier?.supplierId || "relay").trim().toLowerCase();
  const sourceUrl = /^https:\/\//i.test(String(source?.sourceUrl || "").trim()) ? String(source.sourceUrl).trim() : "";
  const verifiedAt = new Date().toISOString().slice(0, 10);
  const labels = { llm: "LLM 服务", image: "图像服务", video: "视频服务", audio: "音频服务" };
  const services = normalizeModelRelayServiceCatalog((discovery?.channels || []).map((channel) => ({
    id: `${supplierId}-${channel.channelId}`.slice(0, 160),
    modality: channel.capabilityType,
    displayName: labels[channel.capabilityType] || `${channel.capabilityType} 服务`,
    modelFamilies: (channel.models || []).map((model) => model.id).filter(Boolean),
    operations: [...new Set((channel.endpoints || []).map((endpoint) => endpoint.operation).filter(Boolean))],
    availability: sourceUrl && Number(channel.confidence || 0) >= 0.75 && Array.isArray(channel.evidence) && channel.evidence.length ? "offered" : "unconfirmed",
    sourceUrl,
    verifiedAt,
    notes: sourceUrl ? "由公开文档识别生成的服务目录草稿；不会创建接入点或切换用途路由。" : "来源不是公开 HTTPS 文档，需人工核实后才能标记为明确提供。"
  })));
  const draft = { schemaVersion: 1, sourceUrl, verifiedAt, services };
  const validation = validateModelRelayServiceCatalogDraft(draft);
  if (!validation.valid) throw serviceError("MODEL_RELAY_SERVICE_CATALOG_DRAFT_INVALID", validation.errors.join("; "));
  return draft;
}

function probeHeaders(credential, apiKey) {
  const value = String(apiKey || "").trim();
  if (!value) return {};
  const authType = String(credential?.authType || "unknown");
  if (authType === "bearer") return { Authorization: `Bearer ${value}` };
  if (authType === "api_key_header") {
    const name = String(credential?.headerName || "").trim();
    if (!/^[A-Za-z0-9-]{1,120}$/.test(name)) throw serviceError("MODEL_RELAY_DISCOVERY_AUTH_HEADER", "Discovery API key header is invalid");
    return { [name]: value };
  }
  if (authType === "none") return {};
  throw serviceError("MODEL_RELAY_DISCOVERY_AUTH_UNSUPPORTED", "Automatic probe does not place credentials in query strings");
}

function serviceError(code, message) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = 422;
  return error;
}

function assertExpectedRevision(value, actual) {
  const expected = Number(value);
  if (!Number.isSafeInteger(expected) || expected < 1) {
    throw serviceError("MODEL_RELAY_DISCOVERY_REVISION_REQUIRED", "A positive expectedRevision is required");
  }
  if (expected !== Number(actual)) {
    const error = serviceError("MODEL_RELAY_DISCOVERY_REVISION_CONFLICT", `Discovery revision conflict: expected ${expected}, actual ${actual}`);
    error.statusCode = 409;
    throw error;
  }
}
