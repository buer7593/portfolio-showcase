import { createHash } from "node:crypto";
import { validateModelRelayConnection } from "./model-relay-protocols.js";
import { identifyModelFields, readOfficialModelEvidence } from "./model-relay-model-evidence.js";

const CLIPROXY_BASE_URLS = new Set(["http://127.0.0.1:8317/v1", "http://127.0.0.1:8787/v1"]);
const OPERATIONS = Object.freeze({
  llm: ["text_generation"],
  image: ["image_generation", "image_edit"],
  video: ["video_generation"],
  audio: ["speech_synthesis", "speech_recognition"]
});
function discoveryError(code) {
  return Object.assign(new Error(code), { code });
}

function boundedInteger(value, fallback, max) {
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, max) : fallback;
}

function modelName(value) {
  return typeof value === "string" && value.length <= 300 && /^[A-Za-z0-9][A-Za-z0-9._:/+\-]*$/.test(value) ? value : "";
}

function directoryModelName(value) {
  return modelName(String(value || "").replace(/^models\//, ""));
}

function directoryRows(body) {
  if (Array.isArray(body?.data)) return body.data;
  if (Array.isArray(body?.models)) {
    return body.models.map((row) => ({
      ...row,
      id: row?.id || directoryModelName(row?.name)
    }));
  }
  return null;
}

function safeOperations(modality, operations) {
  return [...new Set((Array.isArray(operations) ? operations : []).filter((op) => OPERATIONS[modality]?.includes(op)))];
}

async function checkedBaseUrl(connection, options) {
  const compatibilityMode = connection.compatibilityMode;
  const isLoopback = CLIPROXY_BASE_URLS.has(String(connection.baseUrl || "").replace(/\/+$/, ""));
  if (isLoopback && options.trustedExistingConnection !== true) throw discoveryError("MODEL_DISCOVERY_LOOPBACK_NOT_REGISTERED");
  // Project URL validation owns protocol, host, DNS and the exact CLIProxy /
  // ApiMart exceptions. Synthetic catalog fields exercise only that existing
  // validator and do not infer, change, or persist any connection capability.
  const validated = await validateModelRelayConnection({
    id: "model-discovery", displayName: "Model discovery", compatibilityMode,
    baseUrl: connection.baseUrl, enabled: false, apiKeyConfigured: true,
    capabilities: [], modelMap: {},
    models: [{ id: "discovery-check", modality: "llm", upstreamModel: "discovery-check", operations: [], enabled: false }]
  }, options.lookup ? { lookup: options.lookup } : {});
  return validated.baseUrl;
}

async function readBoundedJson(response, maxBytes) {
  const length = response.headers?.get?.("content-length");
  if (length && Number(length) > maxBytes) throw discoveryError("MODEL_DISCOVERY_BODY_TOO_LARGE");
  if (!response.body?.getReader) throw discoveryError("MODEL_DISCOVERY_INVALID_RESPONSE");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw discoveryError("MODEL_DISCOVERY_BODY_TOO_LARGE");
      chunks.push(Buffer.from(value));
    }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { throw discoveryError("MODEL_DISCOVERY_INVALID_RESPONSE"); }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function parseModels(body, connection, checkedAt, maxModels, document) {
  const rows = directoryRows(body);
  if (!rows || body.success === false) throw discoveryError("MODEL_DISCOVERY_INVALID_RESPONSE");
  const limitations = new Set(["MODEL_DIRECTORY_IS_NOT_CALL_VERIFICATION"]);
  if (document.status === "unavailable") limitations.add("MODEL_DISCOVERY_DOCUMENT_UNAVAILABLE");
  const models = new Map(), unclassified = new Map();
  if (rows.length > maxModels || body.has_more === true || body.next || body.next_cursor) limitations.add("MODEL_DISCOVERY_INCOMPLETE_LIST");
  if (!rows.length) limitations.add("MODEL_DISCOVERY_EMPTY_LIST");
  for (const [index,row] of rows.slice(0,maxModels).entries()) {
    const name = directoryModelName(row?.id || row?.name);
    if (!name || name.includes(connection.apiKey)) { limitations.add("MODEL_DISCOVERY_INVALID_MODEL_ID"); continue; }
    const identification = identifyModelFields({...row,id:name},connection,{index,documentFacts:document.facts,documentStatus:document.status});
    const modality = identification.modality.status === "confirmed" ? identification.modality.value : "";
    if (!modality) {
      limitations.add("MODEL_DISCOVERY_UNKNOWN_CLASSIFICATION");
      unclassified.set(name,{upstreamModel:name,source:"account_model_directory",verifiedAt:checkedAt,identification});
      continue;
    }
    const operations = OPERATIONS[modality].filter(op=>identification.operations[op].status === "confirmed" && identification.operations[op].value === true);
    if (identification.status !== "confirmed") limitations.add("MODEL_DISCOVERY_OPERATION_REQUIRES_REVIEW");
    const sources = identification.modality.evidence.map(item=>item.source);
    const source = sources.includes("apimart_documented_image_profile") ? "apimart_documented_image_profile"
      : sources.includes("apimart_model_category") ? "apimart_model_category"
      : sources.includes("existing_model_metadata") ? "existing_model_metadata" : "model_field_evidence";
    const identity = `${modality}:${name}`;
    models.set(identity,{id:`discovered:${createHash("sha256").update(identity).digest("hex").slice(0,24)}`,upstreamModel:name,modality,operations,enabled:false,source,verifiedAt:checkedAt,identification});
  }
  return {models:[...models.values()],unclassifiedModels:[...unclassified.values()],limitations:[...limitations]};
}

/** Read an account-scoped directory only; never generates, persists, or enables models.
 * apiKey must be injected server-side from the existing credential reference.
 * trustedExistingConnection must be set only after server-side ownership lookup.
 */
export async function discoverModelRelayModels(connection, options = {}) {
  const checkedAt = (options.now || (() => new Date()))().toISOString();
  const result = (statusCategory, limitations, models = []) => ({ models, checkedAt, statusCategory, limitations });
  const mode = connection?.compatibilityMode;
  if (!["apimart", "openai", "laozhang", "async_task", "gemini"].includes(mode)) {
    return result("manual_required", ["MODEL_DISCOVERY_UNSUPPORTED_PROTOCOL"]);
  }
  if (typeof connection.apiKey !== "string" || !connection.apiKey || /[\r\n]/.test(connection.apiKey)) {
    return result("missing_credentials", ["MODEL_DISCOVERY_CREDENTIAL_REQUIRED"]);
  }
  const controller = new AbortController();
  const timeoutMs = boundedInteger(options.timeoutMs, 10000, 60000);
  const maxBytes = boundedInteger(options.maxBytes, 1024 * 1024, 5 * 1024 * 1024);
  const maxModels = boundedInteger(options.maxModels, 5000, 10000);
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(discoveryError("MODEL_DISCOVERY_TIMEOUT"));
    }, timeoutMs);
  });
  try {
    const work = async () => {
      let baseUrl;
      try { baseUrl = await checkedBaseUrl(connection, options); }
      catch (error) { throw discoveryError(error.code === "MODEL_DISCOVERY_LOOPBACK_NOT_REGISTERED" ? error.code : "MODEL_DISCOVERY_UNSAFE_TARGET"); }
      // DNS validation is included in the deadline, and may finish after it.
      if (controller.signal.aborted) throw discoveryError("MODEL_DISCOVERY_TIMEOUT");
      const endpoint = mode === "apimart"
        ? `${baseUrl}/models?expand=category`
        : mode === "gemini"
          ? `${/\/v1(?:beta)?$/i.test(baseUrl) ? baseUrl : `${baseUrl}/v1beta`}/models`
          : `${baseUrl}/models`;
      const headers = mode === "gemini"
        ? { Accept: "application/json", "x-goog-api-key": connection.apiKey }
        : { Accept: "application/json", Authorization: `Bearer ${connection.apiKey}` };
      const fetchCatalog = options.fetch || globalThis.fetch;
      const requestOptions = {
        method: "GET", redirect: "error", signal: controller.signal,
        headers
      };
      let response = await fetchCatalog(endpoint, requestOptions);
      // Async generation hosts may expose their read-only catalog under /v1.
      // Only an explicit missing root directory permits this same-origin retry.
      if (mode === "async_task" && new URL(baseUrl).pathname === "/" && !response.redirected && [404, 405].includes(response.status)) {
        await response.body?.cancel?.().catch(() => {});
        if (controller.signal.aborted) throw discoveryError("MODEL_DISCOVERY_TIMEOUT");
        response = await fetchCatalog(`${baseUrl}/v1/models`, requestOptions);
      }
      if (response.redirected || (response.status >= 300 && response.status < 400)) throw discoveryError("MODEL_DISCOVERY_REDIRECT_BLOCKED");
      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {});
        if (response.status === 404 || response.status === 405) {
          throw discoveryError("MODEL_DISCOVERY_DIRECTORY_UNSUPPORTED");
        }
        const code = response.status === 401 || response.status === 403 ? "MODEL_DISCOVERY_AUTH_FAILED"
          : response.status === 429 ? "MODEL_DISCOVERY_RATE_LIMITED" : "MODEL_DISCOVERY_HTTP_FAILED";
        throw discoveryError(code);
      }
      const body = await readBoundedJson(response, maxBytes);
      // A failed public document must not turn an available account directory into a failure.
      let document;
      try { document = await (options.readEvidence || readOfficialModelEvidence)({...connection,baseUrl}); }
      catch { document = {facts:[],status:"unavailable"}; }
      return parseModels(body, connection, checkedAt, maxModels, document);
    };
    const parsed = await Promise.race([work(), timeout]);
    const incomplete = parsed.limitations.some((item) => item !== "MODEL_DIRECTORY_IS_NOT_CALL_VERIFICATION");
    return {...result(incomplete ? "directory_requires_review" : "directory_verified", parsed.limitations, parsed.models),unclassifiedModels:parsed.unclassifiedModels};
  } catch (error) {
    const safeCodes = new Set([
      "MODEL_DISCOVERY_TIMEOUT", "MODEL_DISCOVERY_UNSAFE_TARGET", "MODEL_DISCOVERY_LOOPBACK_NOT_REGISTERED",
      "MODEL_DISCOVERY_BODY_TOO_LARGE", "MODEL_DISCOVERY_INVALID_RESPONSE", "MODEL_DISCOVERY_REDIRECT_BLOCKED",
      "MODEL_DISCOVERY_AUTH_FAILED", "MODEL_DISCOVERY_RATE_LIMITED", "MODEL_DISCOVERY_HTTP_FAILED",
      "MODEL_DISCOVERY_DIRECTORY_UNSUPPORTED"
    ]);
    const code = safeCodes.has(error?.code) ? error.code : "MODEL_DISCOVERY_NETWORK_FAILED";
    if (code === "MODEL_DISCOVERY_DIRECTORY_UNSUPPORTED") {
      return result("manual_required", [code]);
    }
    return result("failed", [code]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/** Explicit selection produces a separate draft; existing models always win. */
export function mergeDiscoveryDraft(existingModels, discovery, selectedIds = []) {
  const models = structuredClone(Array.isArray(existingModels) ? existingModels : []);
  const selected = new Set(selectedIds);
  const names = new Set(models.map((model) => `${model.modality}:${model.upstreamModel}`));
  const ids = new Set(models.map((model) => model.id));
  for (const entry of Array.isArray(discovery?.models) ? discovery.models : []) {
    const name = modelName(entry.upstreamModel);
    const identity = `${entry.modality}:${name}`;
    const id = `discovered:${createHash("sha256").update(identity).digest("hex").slice(0, 24)}`;
    if (!selected.has(entry.id) || !name || !Object.hasOwn(OPERATIONS, entry.modality) || names.has(identity) || ids.has(entry.id) || ids.has(id)) continue;
    // Copy only the discovery contract, never upstream schema / URLs / secrets.
    models.push({
      id,
      upstreamModel: name, modality: entry.modality,
      operations: safeOperations(entry.modality, entry.operations), enabled: false,
      source: ["existing_model_metadata", "apimart_model_category", "apimart_documented_image_profile", "model_field_evidence"].includes(entry.source) ? entry.source : "model_directory",
      verifiedAt: typeof entry.verifiedAt === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(entry.verifiedAt) ? entry.verifiedAt : ""
    });
    names.add(identity);
    ids.add(models.at(-1).id);
  }
  return models;
}
