import path from "node:path";
import { HttpError } from "./errors.js";

export const DEFAULT_MODEL_LIMITS = Object.freeze({ maxCalls: 20, maxOutputTokens: 8192, maxInputBytes: 524288 });
const ABSOLUTE_MODEL_LIMITS = Object.freeze({ maxCalls: 128, maxOutputTokens: 131072, maxInputBytes: 4194304 });

export function normalizeModelLimits(value, ceiling = DEFAULT_MODEL_LIMITS) {
  const requested = value ?? ceiling, result = {};
  for (const [key, minimum] of Object.entries({ maxCalls: 1, maxOutputTokens: 64, maxInputBytes: 1024 })) {
    const number = requested?.[key];
    if (!Number.isSafeInteger(number) || number < minimum || number > ceiling[key]) {
      throw new HttpError(422, "model_limits_invalid", "模型运行限额超出允许范围", { field: key, minimum, maximum: ceiling[key] });
    }
    result[key] = number;
  }
  return result;
}

const TRUE_VALUES = new Set(["1", "true", "yes", "on"]);

function readBoolean(value, fallback) {
  return value == null ? fallback : TRUE_VALUES.has(String(value).toLowerCase());
}

function readInteger(value, fallback, minimum = 1) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isInteger(parsed) && parsed >= minimum ? parsed : fallback;
}

function readRunMinutes(environment) {
  if (environment.AGENT_MAX_RUN_MINUTES != null) {
    return readInteger(environment.AGENT_MAX_RUN_MINUTES, 60);
  }
  const seconds = readInteger(environment.AGENT_MAX_RUN_SECONDS, 3600);
  return Math.max(1, Math.ceil(seconds / 60));
}

function readPriceCatalog(value) {
  if (!String(value || "").trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("AGENT_PRICE_CATALOG_JSON must be valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("AGENT_PRICE_CATALOG_JSON must be a JSON object");
  }
  return Object.freeze(parsed);
}

export function loadConfig(environment = process.env) {
  const host = environment.AGENT_HOST || "127.0.0.1";
  if (host !== "127.0.0.1") {
    throw new Error("AGENT_HOST must be 127.0.0.1");
  }
  const modelMode = environment.AGENT_MODEL_MODE || "tool_calling";
  if (!["tool_calling", "strict_json"].includes(modelMode)) {
    throw new Error("AGENT_MODEL_MODE must be tool_calling or strict_json");
  }
  const port = readInteger(environment.AGENT_PORT, 3013);
  if (port !== 3013) throw new Error("AGENT_PORT must be 3013");
  const mainSiteBaseUrl = fixedLoopbackUrl(
    environment.AGENT_MAIN_INTERNAL_URL ||
      environment.AGENT_MAIN_SITE_BASE_URL ||
      "http://127.0.0.1:3001",
    3001,
    "AGENT_MAIN_INTERNAL_URL",
  );
  const modelBaseUrl = managedModelGatewayUrl(
    environment.AGENT_MODEL_BASE_URL ||
      environment.CLIPROXY_API_BASE ||
      "http://127.0.0.1:8787/v1",
  );
  const agentCoreUrl = fixedLoopbackUrl(
    environment.AGENT_CORE_URL || "http://127.0.0.1:3014",
    3014,
    "AGENT_CORE_URL",
  );

  return {
    host,
    port,
    databasePath:
      environment.AGENT_DB_PATH ||
      environment.AGENT_DATABASE_PATH ||
      path.resolve("data", "agent-service", "agent.db"),
    serviceToken:
      environment.AGENT_INTERNAL_TOKEN ||
      environment.AGENT_INTERNAL_SERVICE_TOKEN ||
      "",
    hmacSecret:
      environment.AGENT_OWNER_SECRET ||
      environment.AGENT_OWNER_SIGNING_SECRET ||
      "",
    mainSiteBaseUrl,
    toolTimeoutMs: readInteger(environment.AGENT_TOOL_TIMEOUT_MS, 16 * 60_000, 60_000),
    modelBaseUrl,
    agentCoreUrl,
    agentCoreEnabled: readBoolean(environment.AGENT_CORE_ENABLED, false),
    agentCoreFallbackEnabled: readBoolean(
      environment.AGENT_CORE_FALLBACK_ENABLED,
      false,
    ),
    agentCoreTimeoutMs: readInteger(
      environment.AGENT_CORE_TIMEOUT_MS,
      10_000,
      1_000,
    ),
    modelApiKey:
      environment.AGENT_MODEL_API_KEY || environment.CLIPROXY_API_KEY || "",
    complexModel: environment.AGENT_COMPLEX_MODEL || "gpt-5.6-sol",
    routineModel: environment.AGENT_ROUTINE_MODEL || "gpt-5.6-terra",
    complexReasoningEffort: environment.AGENT_COMPLEX_REASONING_EFFORT || "high",
    routineReasoningEffort: environment.AGENT_ROUTINE_REASONING_EFFORT || "medium",
    modelMode,
    priceCatalog: readPriceCatalog(environment.AGENT_PRICE_CATALOG_JSON),
    modelLimits: normalizeModelLimits({
      maxCalls: readInteger(environment.AGENT_MAX_MODEL_CALLS_PER_RUN, DEFAULT_MODEL_LIMITS.maxCalls),
      maxOutputTokens: readInteger(environment.AGENT_MAX_MODEL_OUTPUT_TOKENS, DEFAULT_MODEL_LIMITS.maxOutputTokens),
      maxInputBytes: readInteger(environment.AGENT_MAX_MODEL_INPUT_BYTES, DEFAULT_MODEL_LIMITS.maxInputBytes),
    }, ABSOLUTE_MODEL_LIMITS),
    isAgentEnabled: readBoolean(environment.AGENT_ENABLED, true),
    isToolExecutionEnabled: readBoolean(
      environment.AGENT_TOOL_EXECUTION_ENABLED,
      false,
    ),
    isPaidEnabled: readBoolean(environment.AGENT_PAID_ENABLED, false),
    isSkillLearningEnabled: readBoolean(
      environment.AGENT_SKILL_LEARNING_ENABLED,
      false,
    ),
    isProactiveEnabled: readBoolean(environment.AGENT_PROACTIVE_ENABLED, false),
    signatureTtlSeconds: readInteger(
      environment.AGENT_SIGNATURE_TTL_SECONDS,
      60,
    ),
    maxRunSteps: readInteger(
      environment.AGENT_MAX_STEPS || environment.AGENT_MAX_RUN_STEPS,
      20,
    ),
    maxRunToolCalls: readInteger(environment.AGENT_MAX_TOOL_CALLS, 30),
    maxPaidBatchesPerRun: readInteger(
      environment.AGENT_MAX_PAID_BATCHES_PER_RUN,
      3,
    ),
    maxPaidBatchesPerUserDay: readInteger(
      environment.AGENT_MAX_PAID_BATCHES_PER_USER_DAY,
      10,
    ),
    maxPaidBatchesGlobalDay: readInteger(
      environment.AGENT_MAX_PAID_BATCHES_GLOBAL_DAY,
      50,
    ),
    maxRunMinutes: readRunMinutes(environment),
    maxConcurrentRuns: readInteger(environment.AGENT_MAX_CONCURRENT_RUNS, 6),
    maxConcurrentRunsPerUser: readInteger(
      environment.AGENT_MAX_CONCURRENT_RUNS_PER_USER,
      1,
    ),
    maxConcurrentSubagents: readInteger(
      environment.AGENT_MAX_CONCURRENT_SUBAGENTS,
      2,
    ),
    retentionDays: readInteger(
      environment.AGENT_DATA_RETENTION_DAYS || environment.AGENT_RETENTION_DAYS,
      90,
    ),
    optOutPurgeHours: readInteger(environment.AGENT_OPT_OUT_PURGE_HOURS, 24),
    webPushPublicKey: environment.AGENT_WEB_PUSH_PUBLIC_KEY || "",
    webPushPrivateKey: environment.AGENT_WEB_PUSH_PRIVATE_KEY || "",
    webPushSubject: environment.AGENT_WEB_PUSH_SUBJECT || "https://example.invalid",
  };
}

function managedModelGatewayUrl(value) {
  const parsed = new URL(String(value));
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if (parsed.protocol !== "http:" || !["127.0.0.1", "::1", "localhost"].includes(hostname)
      || !["8317", "8787"].includes(parsed.port)
      || parsed.pathname.replace(/\/+$/, "") !== "/v1"
      || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("AGENT_MODEL_BASE_URL must use managed loopback port 8787 and /v1");
  }
  // The existing managed gateway moved to this port; legacy local settings
  // keep their credential/model choices and no longer target the retired unit.
  return "http://127.0.0.1:8787/v1";
}

function fixedLoopbackUrl(value, expectedPort, name) {
  const parsed = new URL(String(value));
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if (
    parsed.protocol !== "http:" ||
    !["127.0.0.1", "::1", "localhost"].includes(hostname) ||
    Number(parsed.port) !== expectedPort ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error(`${name} must use loopback port ${expectedPort}`);
  }
  return parsed.toString().replace(/\/$/, "");
}

export function validateRuntimeSecrets(config) {
  if (!config.serviceToken || config.serviceToken.length < 24) {
    throw new Error("AGENT_INTERNAL_TOKEN must be at least 24 characters");
  }
  if (!config.hmacSecret || config.hmacSecret.length < 32) {
    throw new Error("AGENT_OWNER_SECRET must be at least 32 characters");
  }
  const pushKeyCount = [config.webPushPublicKey, config.webPushPrivateKey]
    .filter((value) => Boolean(String(value || "").trim())).length;
  if (pushKeyCount === 1) {
    throw new Error("AGENT_WEB_PUSH_PUBLIC_KEY and AGENT_WEB_PUSH_PRIVATE_KEY must be configured together");
  }
  if (pushKeyCount === 2 && !/^(?:https:|mailto:)/.test(config.webPushSubject)) {
    throw new Error("AGENT_WEB_PUSH_SUBJECT must be an HTTPS or mailto URI");
  }
}
