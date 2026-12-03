import {
  createPinnedPublicDispatcher,
  readLimitedResponseBytes,
  resolvePublicDocumentTarget
} from "./model-relay-document-source.js";
import { fetch as undiciFetch } from "undici";

const SAFE_OPERATIONS = new Set(["models", "model_discovery", "capabilities", "health"]);
const MAX_PROBE_BYTES = 256 * 1024;
const MAX_PROBE_REQUESTS = 8;
const SAFE_PATHS = Object.freeze({
  models: /^\/(?:v\d+(?:beta)?\/)?models\/?$/i,
  model_discovery: /^\/(?:v\d+(?:beta)?\/)?models\/?$/i,
  capabilities: /^\/(?:v\d+(?:beta)?\/)?capabilities\/?$/i,
  health: /^\/(?:v\d+(?:beta)?\/)?(?:healthz?|readyz)\/?$/i
});

export function buildModelRelayDiscoveryProbePlan(channel) {
  const baseUrl = normalizeBaseUrl(channel?.baseUrl);
  const requests = [];
  const rejectedOperations = [];
  for (const endpoint of Array.isArray(channel?.endpoints) ? channel.endpoints : []) {
    const operation = String(endpoint?.operation || "").trim().toLowerCase();
    const method = String(endpoint?.method || "").trim().toUpperCase();
    const path = String(endpoint?.path || "").trim();
    if (!isSafeProbeTarget(operation, method, path) || requests.length >= MAX_PROBE_REQUESTS) {
      if (operation) rejectedOperations.push(operation);
      continue;
    }
    const url = new URL(path, new URL(baseUrl).origin).toString();
    requests.push({ operation, method, url });
  }
  if (!requests.length && String(channel?.protocolFamily || "") === "openai_compatible") {
    const origin = new URL(baseUrl).origin;
    const prefix = new URL(baseUrl).pathname.replace(/\/+$/, "");
    const path = /\/v1$/i.test(prefix) ? `${prefix}/models` : `${prefix}/v1/models`;
    requests.push({ operation: "models", method: "GET", url: new URL(path, origin).toString() });
  }
  return Object.freeze({ requests, rejectedOperations: [...new Set(rejectedOperations)] });
}

export async function executeModelRelayDiscoveryProbe(plan, {
  lookup,
  fetch: fetchImpl = undiciFetch,
  headers = {},
  now = () => new Date(),
  timeoutMs = 10_000,
  nowMs = Date.now,
  dispatcherFactory = createPinnedPublicDispatcher
} = {}) {
  if (!plan || !Array.isArray(plan.requests) || !plan.requests.length) throw probeError("MODEL_RELAY_DISCOVERY_PROBE_EMPTY", "No safe probe endpoint is available");
  if (plan.requests.length > MAX_PROBE_REQUESTS) throw probeError("MODEL_RELAY_DISCOVERY_PROBE_FORBIDDEN", "Probe request count exceeds the non-paid allowlist");
  if (typeof fetchImpl !== "function") throw probeError("MODEL_RELAY_DISCOVERY_PROBE_FETCH", "Probe fetch is unavailable");
  const deadline = Number(nowMs()) + normalizeProbeTimeout(timeoutMs);
  const results = [];
  for (const request of plan.requests) {
    const method = String(request.method || "").toUpperCase();
    const operation = String(request.operation || "").trim().toLowerCase();
    if (!isSafeProbeTarget(operation, method, String(request.url || ""))) {
      throw probeError("MODEL_RELAY_DISCOVERY_PROBE_FORBIDDEN", "Probe request is not on the non-paid allowlist");
    }
    remainingProbeTimeout(deadline, nowMs);
    const target = await resolvePublicDocumentTarget(request.url, { lookup });
    const dispatcher = dispatcherFactory(target);
    let response;
    let consumed = method === "HEAD";
    try {
      const requestTimeoutMs = remainingProbeTimeout(deadline, nowMs);
      response = await fetchImpl(target.url, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(requestTimeoutMs),
        dispatcher,
        headers: { ...headers }
      });
      const declaredLength = Number(response?.headers?.get?.("content-length") || 0);
      if (declaredLength > MAX_PROBE_BYTES) throw probeError("MODEL_RELAY_DISCOVERY_PROBE_TOO_LARGE", "Probe response is too large");
      const bytes = method === "HEAD"
        ? new Uint8Array()
        : await readLimitedResponseBytes(response, MAX_PROBE_BYTES, () => probeError("MODEL_RELAY_DISCOVERY_PROBE_TOO_LARGE", "Probe response is too large"));
      consumed = true;
      results.push({ operation: request.operation, method, status: Number(response.status), ok: Boolean(response.ok), byteLength: bytes.byteLength });
    } catch (error) {
      if (["AbortError", "TimeoutError"].includes(error?.name)) throw probeError("MODEL_RELAY_DISCOVERY_PROBE_TIMEOUT", "Probe request timed out");
      throw error;
    } finally {
      if (!consumed) await response?.body?.cancel?.().catch?.(() => {});
      await dispatcher?.close?.();
    }
  }
  return Object.freeze({
    status: results.every((result) => result.ok) ? "verified" : "failed",
    checkedAt: normalizeDate(now()),
    results
  });
}

function isSafeProbeTarget(operation, method, value) {
  if (!SAFE_OPERATIONS.has(operation) || !["GET", "HEAD"].includes(method)) return false;
  let parsed;
  try {
    parsed = new URL(String(value || ""), "https://probe.invalid");
  } catch {
    return false;
  }
  return !parsed.search && !parsed.hash && Boolean(SAFE_PATHS[operation]?.test(parsed.pathname));
}

function normalizeProbeTimeout(value) {
  const timeout = Number(value);
  if (!Number.isFinite(timeout) || timeout <= 0) return 10_000;
  return Math.max(1, Math.min(60_000, Math.floor(timeout)));
}

function remainingProbeTimeout(deadline, nowMs) {
  const remaining = Math.floor(Number(deadline) - Number(nowMs()));
  if (!Number.isFinite(remaining) || remaining <= 0) throw probeError("MODEL_RELAY_DISCOVERY_PROBE_TIMEOUT", "Probe request timed out");
  return Math.max(1, remaining);
}

function normalizeBaseUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || "").trim());
  } catch {
    throw probeError("MODEL_RELAY_DISCOVERY_BASE_URL", "A valid base URL is required");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) {
    throw probeError("MODEL_RELAY_DISCOVERY_BASE_URL", "Probe base URL must use public HTTPS");
  }
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

function normalizeDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw probeError("MODEL_RELAY_DISCOVERY_PROBE_TIME", "Probe time is invalid");
  return date.toISOString();
}

function probeError(code, message) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = 422;
  return error;
}
