import { validateModelRelayDiscovery } from "./model-relay-discovery-schema.js";

export const INSTALLED_MODEL_RELAY_DISCOVERY_ADAPTERS = Object.freeze([
  "openai",
  "gemini",
  "async_task",
  "laozhang_native"
]);

export function detectModelRelayProtocols(input, { installedAdapters = INSTALLED_MODEL_RELAY_DISCOVERY_ADAPTERS } = {}) {
  const validation = validateModelRelayDiscovery(input);
  if (!validation.valid) throw detectorError("MODEL_RELAY_DISCOVERY_SCHEMA_INVALID", validation.errors.join("; "));
  const discovery = structuredClone(input);
  const installed = new Set(installedAdapters);
  discovery.channels = discovery.channels.map((channel) => detectChannel(discovery.supplier.supplierId, channel, installed));
  discovery.canApply = discovery.channels.length > 0 && discovery.channels.every((channel) => channel.canApply);
  discovery.issues = [...new Set(discovery.channels.flatMap((channel) => channel.issues))];
  return discovery;
}

function detectChannel(supplierId, channel, installed) {
  const signatures = new Set();
  for (const endpoint of channel.endpoints) {
    const marker = `${endpoint.operation} ${endpoint.path}`.toLowerCase();
    if (/chat_completions|responses|image_(?:generation|edit)|\/v1\/(?:chat\/completions|responses|images\/(?:generations|edits)|models)(?:$|[/?])/.test(marker)) signatures.add("openai_compatible");
    if (/generate_content|generatecontent|\/v1beta\/models\//.test(marker)) signatures.add("gemini_native");
    if (/video_create|task_create|async_task|\/videos(?:$|[/?])|\/tasks(?:$|[/?])/.test(marker)) signatures.add("async_task");
  }
  const issues = [];
  let protocolFamily = "unknown";
  if (signatures.size === 1) protocolFamily = [...signatures][0];
  else if (signatures.size > 1) issues.push("protocol_conflict");
  if (protocolFamily === "unknown") issues.push("protocol_unknown");
  if (channel.protocolFamily !== "unknown" && channel.protocolFamily !== protocolFamily && signatures.size === 1) issues.push("protocol_mismatch");
  const adapterId = selectAdapter(supplierId, protocolFamily);
  if (Number(channel.confidence) < 0.75) issues.push("low_confidence");
  if (!Array.isArray(channel.evidence) || channel.evidence.length === 0 || channel.endpoints.some((endpoint) => !endpoint.evidence?.length)) issues.push("missing_evidence");
  if (adapterId === "unknown" || !installed.has(adapterId)) issues.push("adapter_unavailable");
  return { ...channel, protocolFamily, adapterId, canApply: issues.length === 0, issues: [...new Set(issues)] };
}

function selectAdapter(supplierId, protocolFamily) {
  if (String(supplierId).toLowerCase() === "laozhang" && protocolFamily === "openai_compatible") return "laozhang_native";
  if (protocolFamily === "openai_compatible") return "openai";
  if (protocolFamily === "gemini_native") return "gemini";
  if (protocolFamily === "async_task") return "async_task";
  return "unknown";
}

function detectorError(code, message) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = 422;
  return error;
}
