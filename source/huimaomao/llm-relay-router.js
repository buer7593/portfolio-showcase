import { LLM_RELAY_PURPOSES } from "./llm-relay-store.js";

const PURPOSE_SET = new Set(LLM_RELAY_PURPOSES);

export function logicalLlmRelayPurpose(value) {
  const purpose = String(value || "").trim().toLowerCase();
  if (!PURPOSE_SET.has(purpose)) {
    const error = new Error(`Unsupported LLM relay purpose: ${purpose || "(empty)"}`);
    error.code = "LLM_RELAY_PURPOSE_UNSUPPORTED";
    error.statusCode = 400;
    throw error;
  }
  return purpose;
}

export function createLlmRelayRouter({ store } = {}) {
  if (!store) throw new Error("LLM relay router requires store");

  async function resolve(purposeValue) {
    const purposeId = logicalLlmRelayPurpose(purposeValue);
    const route = (await store.getRoutes()).find((item) => item.purposeId === purposeId);
    if (!route?.primaryProfileId) {
      throw relayError(503, "LLM_RELAY_ROUTE_MISSING", `LLM route ${purposeId} is not configured`);
    }
    const profile = await store.resolveProfileRevision(route.primaryProfileId);
    if (!profile || profile.archivedAt || profile.enabled === false) {
      throw relayError(503, "LLM_RELAY_PROFILE_UNAVAILABLE", `LLM provider ${route.primaryProfileId} is unavailable`);
    }
    const model = String(profile.modelMap?.[purposeId] || "").trim();
    if (!profile.baseUrl || !profile.apiKey || !model) {
      throw relayError(503, "LLM_RELAY_PROFILE_INCOMPLETE", `LLM provider ${profile.id} is incomplete for ${purposeId}`);
    }
    return Object.freeze({
      purposeId,
      routeRevision: Number(route.revision),
      profileId: profile.id,
      profileRevision: Number(profile.revision),
      provider: profile.id,
      name: profile.displayName,
      base: profile.baseUrl,
      key: profile.apiKey,
      model,
      backupProfileId: route.backupProfileId || null,
      automaticFallback: false
    });
  }

  return Object.freeze({ resolve });
}

function relayError(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}
