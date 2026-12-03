import http from "node:http";
import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";
import Ajv from "ajv";
import { AgentStore,resolveStudioInputs } from "./database.js";
import { HttpError, assertCondition } from "./errors.js";
import { createLogger } from "./logger.js";
import { ModelProvider } from "./model-provider.js";
import { ImBotNotifier } from "./im-bot-notifier.js";
import { PushNotifier } from "./push-notifier.js";
import { RunEngine } from "./run-engine.js";
import { SubscriptionRunner } from "./subscription-runner.js";
import { isLoopbackAddress, verifySignedRequest, hashCanonicalJson, canonicalJson } from "./security.js";
import { MainSiteToolClient, inspectMcpTool } from "./tool-client.js";
import { ToolRegistry } from "./tool-registry.js";
import { aggregateTokenUsage } from "./token-ledger.js";
import { validateRuntimeSecrets, normalizeModelLimits } from "./config.js";
import { createCacheClient } from "../../cache-client.js";
import { runtimePolicySignature } from "../../agent-internal-auth.js";
import { CACHE_NAMESPACES } from "../../cache-core.js";
import {currentSkillPublication} from './skill-publication.js';

const MAX_BODY_BYTES = 1024 * 1024;
const TERMINAL_STATUSES = new Set([
  "completed",
  "cancelled",
  "failed_terminal",
]);

function modelLimitsSchema() {
  return objectSchema({
    maxCalls: { type: "integer", minimum: 1, maximum: 128 },
    maxOutputTokens: { type: "integer", minimum: 64, maximum: 131072 },
    maxInputBytes: { type: "integer", minimum: 1024, maximum: 4194304 },
  }, ["maxCalls", "maxOutputTokens", "maxInputBytes"]);
}

const SCHEMAS = {
  createConversation: objectSchema({
    title: { type: "string", minLength: 1, maxLength: 300 },
    idempotencyKey: { type: "string", minLength: 8, maxLength: 200 },
    projectId: idSchema(),
    projectVersion: idSchema(),
  }),
  createRun: objectSchema(
    {
      conversationId: idSchema(),
      goal: { type: "string", minLength: 1, maxLength: 100_000 },
      idempotencyKey: { type: "string", minLength: 8, maxLength: 200 },
      intent: { type: "string", enum: ["answer", "execute", "clarify"] },
      skillVersionId: idSchema(),
      skillInputs: {type:'object',maxProperties:20,additionalProperties:{anyOf:[{type:'string',maxLength:2000},{type:'number'},{type:'boolean'}]}},
      projectId: idSchema(),
      projectVersion: idSchema(),
      agentModelId: { type: "string", minLength: 1, maxLength: 200 },
      attachmentAssetIds: { type: "array", items: idSchema(), maxItems: 8, uniqueItems: true },
      modelLimits: modelLimitsSchema(),
    },
    ["conversationId", "goal", "idempotencyKey"],
  ),
  createMessage: objectSchema(
    {
      content: { type: "string", minLength: 1, maxLength: 100_000 },
      idempotencyKey: { type: "string", minLength: 8, maxLength: 200 },
      intent: { type: "string", enum: ["answer", "execute", "clarify"] },
      skillVersionId: idSchema(),
      skillInputs: {type:'object',maxProperties:20,additionalProperties:{anyOf:[{type:'string',maxLength:2000},{type:'number'},{type:'boolean'}]}},
      projectId: idSchema(),
      projectVersion: idSchema(),
      agentModelId: { type: "string", minLength: 1, maxLength: 200 },
      attachmentAssetIds: { type: "array", items: idSchema(), maxItems: 8, uniqueItems: true },
      modelLimits: modelLimitsSchema(),
    },
    ["content", "idempotencyKey"],
  ),
  runAction: objectSchema({ runId: idSchema() }, ["runId"]),
  notificationRead: objectSchema({ notificationId: idSchema() }, ["notificationId"]),
  pushSubscribe: objectSchema(
    {
      endpoint: { type: "string", pattern: "^https://", maxLength: 4096 },
      expirationTime: {
        anyOf: [{ type: "integer", minimum: 0 }, { type: "null" }],
      },
      keys: objectSchema(
        {
          p256dh: { type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 256 },
          auth: { type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 },
        },
        ["p256dh", "auth"],
      ),
    },
    ["endpoint", "keys"],
  ),
  pushUnsubscribe: objectSchema(
    { endpoint: { type: "string", pattern: "^https://", maxLength: 4096 } },
    ["endpoint"],
  ),
  vaultPut: objectSchema(
    {
      secretKey: { type: "string", pattern: "^[A-Za-z0-9._:-]{1,120}$" },
      secretType: { type: "string", minLength: 1, maxLength: 50 },
      value: { type: "string", minLength: 1, maxLength: 65_536 },
    },
    ["secretKey", "secretType", "value"],
  ),
  vaultDelete: objectSchema({
    secretKey: { type: "string", pattern: "^[A-Za-z0-9._:-]{1,120}$" },
  }, ["secretKey"]),
  patCreate: objectSchema(
    {
      name: { type: "string", minLength: 1, maxLength: 120 },
      scopes: {
        type: "array",
        items: { type: "string", pattern: "^[A-Za-z0-9._:-]{1,120}$" },
        minItems: 1,
        maxItems: 30,
        uniqueItems: true,
      },
      expiresInDays: { type: "integer", minimum: 1, maximum: 365 },
    },
    ["name", "scopes", "expiresInDays"],
  ),
  patRevoke: objectSchema({ tokenId: idSchema() }, ["tokenId"]),
  mcpCreate: objectSchema(
    {
      name: { type: "string", minLength: 1, maxLength: 120 },
      baseUrl: { type: "string", minLength: 9, maxLength: 2_000 },
      allowedTools: {
        type: "array",
        items: { type: "string", pattern: "^[A-Za-z0-9._:-]{1,120}$" },
        minItems: 1,
        maxItems: 100,
        uniqueItems: true,
      },
      vaultSecretKey: { type: "string", pattern: "^[A-Za-z0-9._:-]{1,120}$" },
      protocolVersion: { type: "string", enum: ["2026-07-28", "2025-11-25"] },
      billingMode: { type: "string", enum: ["unverified", "non_metered"] },
      billingEvidence: { type: "string", maxLength: 2000 },
    },
    ["name", "baseUrl", "allowedTools"],
  ),
  mcpEnable: objectSchema(
    { serverId: idSchema(), enabled: { type: "boolean" }, expectedRevision: { type: "integer", minimum: 1 } },
    ["serverId", "enabled", "expectedRevision"],
  ),
  mcpAction: objectSchema({ serverId: idSchema(), expectedRevision: { type: "integer", minimum: 1 } }, ["serverId", "expectedRevision"]),
  mcpUpdate: objectSchema({
    serverId: idSchema(), expectedRevision: { type: "integer", minimum: 1 },
    name: { type: "string", minLength: 1, maxLength: 120 }, baseUrl: { type: "string", minLength: 9, maxLength: 2000 },
    allowedTools: { type: "array", minItems: 1, maxItems: 100, uniqueItems: true, items: { type: "string", pattern: "^[A-Za-z0-9._:-]{1,120}$" } },
    vaultSecretKey: { type: "string", pattern: "^[A-Za-z0-9._:-]{1,120}$" }, protocolVersion: { type: "string", enum: ["2026-07-28", "2025-11-25"] },
    billingMode: { type: "string", enum: ["unverified", "non_metered"] }, billingEvidence: { type: "string", maxLength: 2000 }
  }, ["serverId", "expectedRevision", "name", "baseUrl", "allowedTools", "protocolVersion"]),
  imConversationCreate: objectSchema(
    {
      kind: { type: "string", enum: ["direct", "group"] },
      title: { type: "string", maxLength: 200 },
      memberUserIds: {
        type: "array",
        items: idSchema(),
        minItems: 1,
        maxItems: 99,
        uniqueItems: true,
      },
    },
    ["kind", "memberUserIds"],
  ),
  imMessageSend: objectSchema(
    {
      conversationId: idSchema(),
      content: { type: "string", minLength: 1, maxLength: 20_000 },
      idempotencyKey: { type: "string", minLength: 8, maxLength: 160 },
      contentType: {
        type: "string",
        enum: ["text", "asset", "file", "agent_result"],
      },
      replyToId: idSchema(),
      forwardedFromId: idSchema(),
    },
    ["conversationId", "content"],
  ),
  imConversationRead: objectSchema(
    { conversationId: idSchema() },
    ["conversationId"],
  ),
  subscriptionCreate: objectSchema(
    {
      title: { type: "string", minLength: 1, maxLength: 120 },
      goal: { type: "string", minLength: 1, maxLength: 20_000 },
      intervalMinutes: { type: "integer", minimum: 15, maximum: 10_080 },
      projectId: idSchema(),
      projectVersion: idSchema(),
      conversationId: idSchema(),
      enabled: { type: "boolean" },
    },
    ["title", "goal", "intervalMinutes"],
  ),
  subscriptionEnable: objectSchema(
    { subscriptionId: idSchema(), enabled: { type: "boolean" } },
    ["subscriptionId", "enabled"],
  ),
  confirm: objectSchema(
    {
      runId: idSchema(),
      approvalId: idSchema(),
      decision: { type: "string", enum: ["approved", "rejected"] },
    },
    ["runId", "approvalId", "decision"],
  ),
  skillDraft: objectSchema(
    {
      sourceRunId: idSchema(),
      definition: {
        type: "object",
        properties: {
          skillKey: {
            type: "string",
            pattern: "^[a-z0-9][a-z0-9._-]{2,99}$",
          },
          name: { type: "string", minLength: 1, maxLength: 200 },
          trigger: { type: "string", minLength: 1, maxLength: 2_000 },
          allowedTools: {
            type: "array",
            items: { type: "string", minLength: 1, maxLength: 200 },
            uniqueItems: true,
            maxItems: 20,
          },
          inputSchema: { type: "object" },
          riskCeiling: { type: "string", enum: ["read", "local_write", "paid"] },
          approvalNodes: {
            type: "array",
            items: { type: "string", minLength: 1, maxLength: 200 },
            maxItems: 20,
          },
          stopConditions: {
            type: "array",
            items: { type: "string", minLength: 1, maxLength: 1_000 },
            maxItems: 20,
          },
          acceptanceCriteria: {
            type: "array",
            items: { type: "string", minLength: 1, maxLength: 1_000 },
            minItems: 1,
            maxItems: 30,
          },
          failureRecovery: { type: "string", minLength: 1, maxLength: 4_000 },
          instructions: { type: "string", minLength: 1, maxLength: 20_000 },
        },
        required: [
          "skillKey",
          "name",
          "trigger",
          "allowedTools",
          "inputSchema",
          "riskCeiling",
          "approvalNodes",
          "stopConditions",
          "acceptanceCriteria",
          "failureRecovery",
          "instructions",
        ],
        additionalProperties: false,
      },
    },
    ["sourceRunId", "definition"],
  ),
  skillAction: objectSchema(
    {
      skillId: idSchema(),
      active: { type: "boolean" },
    },
    ["skillId"],
  ),
  memoryUpsert: objectSchema(
    {
      projectId: idSchema(),
      projectVersion: idSchema(),
      memoryType: {
        type: "string",
        enum: [
          "character",
          "worldview",
          "timeline",
          "visual_style",
          "asset_relation",
          "approval",
          "user_revision",
        ],
      },
      content: { type: "object" },
    },
    ["projectId", "projectVersion", "memoryType", "content"],
  ),
  memoryDelete: objectSchema({ memoryId: idSchema() }, ["memoryId"]),
  adminSkillAction: objectSchema(
    {
      skillId: idSchema(),
      sourceOwner: idSchema(),
    },
    ["skillId"],
  ),
  consent: objectSchema(
    {
      projectId: { type: "string", maxLength: 200 },
      optimizationEnabled: { type: "boolean" },
    },
    ["optimizationEnabled"],
  ),
  adminSwitches: objectSchema({
    expectedRevision: { type: "integer", minimum: 1 },
    agentEnabled: { type: "boolean" },
    toolExecutionEnabled: { type: "boolean" },
    paidEnabled: { type: "boolean" },
    skillLearningEnabled: { type: "boolean" },
    proactiveEnabled: { type: "boolean" },
  }),
  adminEvalCase: objectSchema(
    {
      caseKey: { type: "string", pattern: "^[a-z0-9][a-z0-9._-]{2,199}$" },
      hidden: { type: "boolean" },
      definition: { type: "object" },
    },
    ["caseKey", "hidden", "definition"],
  ),
};

const CONNECTOR_SCOPE = {scope:{type:'string',enum:['private','team']},projectId:idSchema()};
const CONNECTOR_OPERATION = {type:'string',pattern:'^[A-Za-z0-9._:-]{1,120}$'};
for(const name of ['vaultPut','vaultDelete','mcpCreate','mcpUpdate','mcpEnable','mcpAction']){
  Object.assign(SCHEMAS[name].properties,CONNECTOR_SCOPE,{operationId:CONNECTOR_OPERATION});
}
for(const name of ['vaultPut','vaultDelete'])SCHEMAS[name].properties.expectedRevision={type:'integer',minimum:0};
for(const name of ['mcpCreate','mcpUpdate'])Object.assign(SCHEMAS[name].properties,{
  authMode:{type:'string',enum:['bearer','api_key']},authHeaderName:{type:'string',enum:['X-Api-Key','api-key']}
});
SCHEMAS.connectorPrepare=objectSchema({...CONNECTOR_SCOPE,operationId:CONNECTOR_OPERATION,
  arguments:objectSchema({projectId:idSchema(),serverId:idSchema(),expectedRevision:{type:'integer',minimum:1},
    catalogSha256:{type:'string',pattern:'^[a-f0-9]{64}$'},toolName:{type:'string',pattern:'^[A-Za-z0-9._:-]{1,120}$'},
    toolArguments:{type:'object'}},['projectId','serverId','expectedRevision','catalogSha256','toolName','toolArguments'])
},['projectId','scope','operationId','arguments']);
SCHEMAS.connectorInvoke=objectSchema({preparation:{type:'string',minLength:20,maxLength:200000},approved:{const:true}},['preparation','approved']);

function idSchema() {
  return { type: "string", minLength: 1, maxLength: 200 };
}

function objectSchema(properties, required = []) {
  return {
    type: "object",
    properties,
    required,
    additionalProperties: false,
  };
}

const STUDIO_VALUE={anyOf:[{type:'string',maxLength:2000},{type:'number'},{type:'boolean'}]};
SCHEMAS.studioDefinition=objectSchema({...SCHEMAS.skillDraft.properties.definition.properties,
  tags:{type:'array',maxItems:20,uniqueItems:true,items:{type:'string',minLength:1,maxLength:60}},
  inputs:{type:'array',maxItems:20,items:objectSchema({name:{type:'string',pattern:'^[A-Za-z][A-Za-z0-9_]{0,39}$'},label:{type:'string',minLength:1,maxLength:100},type:{enum:['string','number','boolean']},required:{type:'boolean'},default:STUDIO_VALUE},['name','label','type','required'])},
  examples:{type:'array',maxItems:10,items:objectSchema({input:{type:'object',maxProperties:20,additionalProperties:STUDIO_VALUE},output:{type:'string',minLength:1,maxLength:2000}},['input','output'])}
},SCHEMAS.skillDraft.properties.definition.required.filter(k=>!['inputSchema','riskCeiling','approvalNodes'].includes(k)));
SCHEMAS.studioMutation=objectSchema({action:{enum:['create','edit','import','restore','copy','validate','activate','revoke','submit','withdraw']},operationId:idSchema(),projectId:idSchema(),familyId:idSchema(),skillId:idSchema(),submissionId:idSchema(),visibility:{enum:['private','team']},newSkillKey:{type:'string',pattern:'^[a-z0-9][a-z0-9._-]{2,99}$'},expectedRevision:{type:'integer',minimum:0},definition:{type:'object'},package:{type:'object'},active:{type:'boolean'},rightsConfirmed:{type:'boolean'},allowReuse:{type:'boolean'},authorName:{type:'string',minLength:1,maxLength:80},note:{type:'string',maxLength:1000}},['action','operationId']);
SCHEMAS.studioReview=objectSchema({operationId:idSchema(),submissionId:idSchema(),sourceSha256:{type:'string',pattern:'^[a-f0-9]{64}$'},approve:{type:'boolean'},note:{type:'string',minLength:1,maxLength:1000}},['operationId','submissionId','sourceSha256','approve','note']);

function createValidators() {
  const ajv = new Ajv({ allErrors: true, strict: true });
  return Object.fromEntries(
    Object.entries(SCHEMAS).map(([name, schema]) => [name, ajv.compile(schema)]),
  );
}

function validateBody(validators, name, body) {
  const validator = validators[name];
  if (!validator(body)) {
    throw new HttpError(
      400,
      "invalid_request",
      "Request does not match the required schema",
      validator.errors,
    );
  }
}

async function readRawBody(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_BODY_BYTES) {
      throw new HttpError(413, "request_too_large", "Request body is too large");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseJsonBody(rawBody) {
  if (rawBody.length === 0) return {};
  try {
    return JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid_json", "Request body must be valid JSON");
  }
}

function sendJson(response, statusCode, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
  });
  response.end(body);
}

function sendError(response, error, traceId, logger) {
  const complianceError=error?.expose===true&&String(error.code||'').startsWith('COMPLIANCE_')&&[409,422].includes(error.statusCode);
  const statusCode = error instanceof HttpError||complianceError ? error.statusCode : 500;
  const code = error instanceof HttpError||complianceError ? error.code : "internal_error";
  logger.error("request.failed", {
    traceId,
    statusCode,
    code,
    error: error.message,
  });
  sendJson(response, statusCode, {
    ok: false,
    error: {
      code,
      message: statusCode === 500 ? "Internal server error" : error.message,
      details: complianceError?{compliance:error.compliance||null}:error instanceof HttpError ? error.details : null,
      traceId,
    },
  });
}

function assertNoUnknownQuery(url, allowed) {
  for (const key of url.searchParams.keys()) {
    if (!allowed.has(key)) {
      throw new HttpError(400, "unknown_query_parameter", `Unknown query: ${key}`);
    }
  }
}

function readConversationProjectId(url) {
  const values = url.searchParams.getAll("projectId");
  if (values.length === 0) return null;
  assertCondition(
    values.length === 1 && values[0].length >= 1 && values[0].length <= 200,
    400,
    "invalid_project_scope",
    "projectId must be a non-empty string of at most 200 characters",
  );
  return values[0];
}

async function healthPayload({ config, store, modelProvider, toolRegistry, engine }) {
  const database = store.health();
  const modelConfigured = modelProvider.isConfigured();
  let coreHealth = null;
  if (config.agentCoreEnabled && typeof modelProvider.agentCoreClient?.health === "function") {
    try {
      coreHealth = await modelProvider.agentCoreClient.health();
    } catch (error) {
      coreHealth = { ok: false, error: error.code || "agent_core_unavailable" };
    }
  }
  const coreReady = !config.agentCoreEnabled || coreHealth?.ok === true;
  const operational = store.adminSummary(new Date().toISOString().slice(0, 10));
  const runs = operational.runsByStatus;
  return {
    ok: database.quickCheck === "ok",
    status: modelConfigured && coreReady ? "ready" : "degraded",
    version: "0.1.0",
    database,
    runner: { recovered: true, ...engine.queueStatus() },
    model: {
      configured: modelConfigured,
      mode: config.modelMode,
      complex: config.complexModel,
      routine: config.routineModel,
    },
    core: {
      enabled: config.agentCoreEnabled,
      fallbackEnabled: config.agentCoreFallbackEnabled,
      mode: modelProvider.lastCoreMode,
      url: config.agentCoreUrl,
      reachable: coreReady,
      health: coreHealth,
    },
    tools: {
      registered: toolRegistry.list({ role: "admin" }).length,
      executionEnabled: config.isToolExecutionEnabled,
      paidEnabled: config.isPaidEnabled,
      priceCatalogConfigured: Boolean(config.priceCatalog),
    },
    switches: {
      agent: config.isAgentEnabled,
      skillLearning: config.isSkillLearningEnabled,
      proactive: config.isProactiveEnabled,
    },
    push: {
      enabled: Boolean(config.webPushPublicKey && config.webPushPrivateKey),
    },
    metrics: {
      queueDepth:
        Number(runs.queued || 0) +
        Number(runs.planning || 0) +
        Number(runs.running || 0),
      waitingApprovals: operational.waitingApprovals,
      failures: operational.failures,
      paidBatchesToday: operational.usage.paidBatches,
      toolCallsToday: operational.usage.toolCalls,
      paidBatchLimit: config.maxPaidBatchesGlobalDay,
      paidBatchLimitReached:
        operational.usage.paidBatches >= config.maxPaidBatchesGlobalDay,
    },
  };
}

export function createAgentService({
  config,
  output = process.stdout,
  fetchImplementation = fetch,
  cacheClient = createCacheClient({ env: process.env }),
  agentCoreClient = null,
} = {}) {
  validateRuntimeSecrets(config);
  const logger = createLogger(output);
  const store = new AgentStore(config.databasePath);
  applyRuntimePolicy(config, store.initializeRuntimePolicy(runtimeSwitchPayload(config)));
  const toolRegistry = new ToolRegistry();
  const toolClient = new MainSiteToolClient({ config, fetchImplementation });
  const modelProvider = new ModelProvider({
    config,
    toolRegistry,
    fetchImplementation,
    agentCoreClient,
    store,
  });
  const pushNotifier = new PushNotifier({
    config,
    agentCoreClient: modelProvider.agentCoreClient,
    logger,
  });
  const imBotNotifier = new ImBotNotifier({
    store,
    agentCoreClient: modelProvider.agentCoreClient,
    logger,
  });
  const engine = new RunEngine({
    config,
    store,
    modelProvider,
    toolRegistry,
    toolClient,
    cacheClient,
    logger,
    pushNotifier,
    imBotNotifier,
  });
  const subscriptionRunner = new SubscriptionRunner({ config, store, engine, logger });
  const validators = createValidators();
  const recoveredRuns = store.recoverInterruptedRuns();
  logger.info("service.database.ready", { recoveredRuns });

  const server = http.createServer(async (request, response) => {
    const traceId = request.headers["x-request-id"] || randomUUID();
    try {
      if (!isLoopbackAddress(request.socket.remoteAddress)) {
        throw new HttpError(403, "loopback_required", "Loopback connection required");
      }
      const url = new URL(request.url, "http://127.0.0.1");
      const isHealth =
        request.method === "GET" && url.pathname === "/internal/health";
      const isRuntimePolicy = request.method === "GET" && url.pathname === "/internal/runtime-policy";
      if (!isHealth && !isRuntimePolicy && !url.pathname.startsWith("/v1/")) {
        throw new HttpError(404, "route_not_found", "Route not found");
      }
      const rawBody = await readRawBody(request);
      const identity = verifySignedRequest({
        method: request.method,
        pathname: url.pathname,
        headers: request.headers,
        rawBody,
        config,
        store,
      });
      if (isRuntimePolicy) {
        assertNoUnknownQuery(url, new Set());
        assertCondition(identity.owner === "system-runtime-policy" && identity.role === "admin" && !rawBody.length
          && !["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip"].some(key => request.headers[key]),
        403, "runtime_policy_caller_denied", "Runtime policy requires the fixed main-site caller");
        const current = store.getRuntimePolicy();
        const policy = { revision: current.revision, switches: current.switches }, nonce = request.headers["x-agent-nonce"];
        return sendJson(response, 200, { ok: true, policy, nonce, signature: runtimePolicySignature(policy, nonce, config.hmacSecret) });
      }
      if (isHealth) {
        assertNoUnknownQuery(url, new Set());
        return sendJson(
          response,
          200,
          await healthPayload({ config, store, modelProvider, toolRegistry, engine }),
        );
      }
      if (!config.isAgentEnabled && !url.pathname.startsWith("/v1/admin/")) {
        throw new HttpError(503, "agent_disabled", "Agent is disabled");
      }
      logger.info("request.accepted", {
        traceId,
        owner: identity.owner,
        method: request.method,
        pathname: url.pathname,
      });
      await routeRequest({
        request,
        response,
        url,
        rawBody,
        identity,
        config,
        store,
        engine,
        modelProvider,
        toolRegistry,
        toolClient,
        validators,
        cacheClient,
        agentCoreClient: modelProvider.agentCoreClient,
        subscriptionRunner,
      });
    } catch (error) {
      if (!response.headersSent) sendError(response, error, traceId, logger);
      else response.destroy(error);
    }
  });

  let cleanupTimer;
  return {
    server,
    store,
    engine,
    async start() {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(config.port, config.host, () => {
          server.off("error", reject);
          resolve();
        });
      });
      cleanupTimer = setInterval(
        () => runCleanup({ config, store, logger }),
        60 * 60 * 1000,
      );
      cleanupTimer.unref();
      runCleanup({ config, store, logger });
      subscriptionRunner.start();
      logger.info("service.started", { host: config.host, port: config.port });
      return server.address();
    },
    async close() {
      clearInterval(cleanupTimer);
      subscriptionRunner.stop();
      if (server.listening) {
        await new Promise((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      }
      store.close();
    },
  };
}

async function routeRequest(context) {
  const { request, response, url, rawBody, identity } = context;
  const body = parseJsonBody(rawBody);
  if (url.pathname.startsWith("/v1/admin/")) {
    return routeAdminRequest(context, body);
  }
  if (request.method === "POST" && url.pathname === "/v1/conversations") {
    return createConversation(context, body);
  }
  if (request.method === "GET" && url.pathname === "/v1/conversations") {
    assertNoUnknownQuery(url, new Set(["projectId"]));
    const projectId = readConversationProjectId(url);
    return sendJson(response, 200, {
      ok: true,
      records: context.store.listConversations(identity.owner, projectId),
    });
  }
  if (request.method === "GET" && url.pathname === "/v1/usage/tokens") {
    const { store } = context;
    assertNoUnknownQuery(url, new Set(["runId", "limit"]));
    const runId = url.searchParams.get("runId"), limitText = url.searchParams.get("limit") || "100";
    assertCondition(/^[1-9]\d{0,3}$/.test(limitText) && Number(limitText) <= 1000, 422, "usage_limit_invalid", "用量读取数量必须为1至1000");
    if (runId !== null) {
      assertCondition(Boolean(runId) && runId.length <= 200, 422, "run_query_invalid", "运行编号无效");
      store.getRun(identity.owner, runId);
    }
    const records = store.listTokenUsage(identity.owner, Number(limitText), runId).map(row => ({
      id: row.id, runId: row.run_id, provider: row.provider, model: row.model, occurredAt: row.occurred_at,
      processing: { promptTokens: row.prompt_tokens, completionTokens: row.completion_tokens, totalTokens: row.total_tokens },
      cache: { readTokens: row.cache_read_tokens, writeTokens: row.cache_write_tokens, known: row.cache_read_tokens !== null || row.cache_write_tokens !== null },
      settlement: { amount: row.settled_amount, currency: row.currency },
    }));
    return sendJson(response, 200, { ok: true, records, summary: aggregateTokenUsage(records), limited: records.length === Number(limitText) });
  }
  if (request.method === "GET" && url.pathname === "/v1/activity") {
    assertNoUnknownQuery(url, new Set());
    return sendJson(response, 200, {
      ok: true,
      activity: context.store.activitySummary(identity.owner),
    });
  }
  if (request.method === "GET" && url.pathname === "/v1/capabilities") {
    assertNoUnknownQuery(url, new Set());
    return sendJson(response, 200, {
      ok: true,
      tools: context.toolRegistry.list({ role: identity.role }).map((tool) => ({
        id: tool.name,
        version: tool.version,
        risk: tool.riskLevel,
        paid: tool.isPaid,
        requiresConfirmation: tool.requiresConfirmation,
        permissions: tool.permissions,
      })),
      switches: runtimeSwitchPayload(context.config),
      policyRevision: context.config.runtimePolicyRevision,
      canManageRuntimePolicy: identity.role === "admin",
      limits: {
        runSteps: context.config.maxRunSteps,
        runToolCalls: context.config.maxRunToolCalls,
        model: context.config.modelLimits,
        paidBatchesPerRun: context.config.maxPaidBatchesPerRun,
        paidBatchesPerUserDay: context.config.maxPaidBatchesPerUserDay,
        paidBatchesGlobalDay: context.config.maxPaidBatchesGlobalDay,
      },
    });
  }
  if (request.method === "GET" && url.pathname === "/v1/models") {
    assertNoUnknownQuery(url, new Set());
    return sendJson(response, 200, {
      ok: true,
      records: context.modelProvider.catalog(),
    });
  }
  if (request.method === "GET" && url.pathname === "/v1/identity") {
    assertNoUnknownQuery(url, new Set());
    return proxyKernel(context, "/v2/identity/resolve", {});
  }
  const messageConversationId = routeId(
    url.pathname,
    /^\/v1\/conversations\/([^/]+)\/messages$/,
  );
  if (messageConversationId && request.method === "GET") {
    return getConversationMessages(context, messageConversationId);
  }
  if (messageConversationId && request.method === "POST") {
    return createConversationMessage(context, messageConversationId, body);
  }
  const streamConversationId = routeId(
    url.pathname,
    /^\/v1\/conversations\/([^/]+)\/stream$/,
  );
  if (streamConversationId && request.method === "GET") {
    return streamConversation(context, streamConversationId);
  }
  const readConversationId = routeId(
    url.pathname,
    /^\/v1\/conversations\/([^/]+)\/read$/,
  );
  if (readConversationId && request.method === "POST") {
    assertNoUnknownQuery(url, new Set(["projectId"]));
    const projectId = readConversationProjectId(url);
    return sendJson(response, 200, {
      ok: true,
      record: context.store.markConversationRead(
        identity.owner,
        readConversationId,
        projectId,
      ),
    });
  }
  const cancelRunId = routeId(url.pathname, /^\/v1\/runs\/([^/]+)\/cancel$/);
  if (cancelRunId && request.method === "POST") {
    return cancelRun(context, { runId: cancelRunId });
  }
  if (url.pathname === "/v1/runs" && request.method === "POST") {
    return createRun(context, body);
  }
  if (url.pathname === "/v1/runs" && request.method === "GET") {
    return getRuns(context);
  }
  if (url.pathname === "/v1/runs/stream" && request.method === "GET") {
    return streamRun(context);
  }
  if (url.pathname === "/v1/runs/confirm" && request.method === "POST") {
    return confirmRun(context, body);
  }
  if (url.pathname === "/v1/runs/cancel" && request.method === "POST") {
    return cancelRun(context, body);
  }
  if (url.pathname === "/v1/runs/resume" && request.method === "POST") {
    return resumeRun(context, body);
  }
  if (url.pathname === "/v1/subscriptions" && request.method === "GET") {
    assertNoUnknownQuery(url, new Set());
    return sendJson(response, 200, {
      ok: true,
      records: context.store.listSubscriptions(identity.owner),
      enabled: context.config.isProactiveEnabled,
    });
  }
  if (url.pathname === "/v1/subscriptions" && request.method === "POST") {
    validateBody(context.validators, "subscriptionCreate", body);
    assertCondition(
      Boolean(body.projectId) === Boolean(body.projectVersion),
      400,
      "project_scope_incomplete",
      "projectId and projectVersion must be provided together",
    );
    if (body.enabled) {
      assertCondition(
        context.config.isProactiveEnabled,
        503,
        "proactive_tasks_disabled",
        "Proactive tasks are disabled",
      );
    }
    return sendJson(response, 201, {
      ok: true,
      record: context.store.createSubscription({
        owner: identity.owner,
        title: body.title,
        goal: body.goal,
        intervalMinutes: body.intervalMinutes,
        projectId: body.projectId || null,
        projectVersion: body.projectVersion || null,
        conversationId: body.conversationId || null,
        enabled: body.enabled === true,
      }),
    });
  }
  if (url.pathname === "/v1/subscriptions/enable" && request.method === "POST") {
    validateBody(context.validators, "subscriptionEnable", body);
    if (body.enabled) {
      assertCondition(
        context.config.isProactiveEnabled,
        503,
        "proactive_tasks_disabled",
        "Proactive tasks are disabled",
      );
    }
    return sendJson(response, 200, {
      ok: true,
      record: context.store.setSubscriptionEnabled({
        owner: identity.owner,
        id: body.subscriptionId,
        enabled: body.enabled,
      }),
    });
  }
  if (url.pathname === "/v1/notifications" && request.method === "GET") {
    assertNoUnknownQuery(url, new Set(["limit"]));
    return proxyKernel(context, "/v2/notifications/list", {
      limit: Number(url.searchParams.get("limit") || 50),
    });
  }
  if (url.pathname === "/v1/notifications/read" && request.method === "POST") {
    validateBody(context.validators, "notificationRead", body);
    return proxyKernel(context, "/v2/notifications/read", body);
  }
  if (url.pathname === "/v1/push/config" && request.method === "GET") {
    assertNoUnknownQuery(url, new Set());
    return sendJson(response, 200, {
      ok: true,
      enabled: Boolean(context.config.webPushPublicKey && context.config.webPushPrivateKey),
      publicKey: context.config.webPushPublicKey || "",
    });
  }
  if (url.pathname === "/v1/push/subscriptions" && request.method === "POST") {
    assertCondition(
      Boolean(context.config.webPushPublicKey && context.config.webPushPrivateKey),
      503,
      "web_push_disabled",
      "Web Push is not configured",
    );
    validateBody(context.validators, "pushSubscribe", body);
    return proxyKernel(context, "/v2/push/subscribe", {
      endpoint: body.endpoint,
      expirationTime: body.expirationTime ?? null,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
    }, 201);
  }
  if (url.pathname === "/v1/push/subscriptions/delete" && request.method === "POST") {
    validateBody(context.validators, "pushUnsubscribe", body);
    return proxyKernel(context, "/v2/push/unsubscribe", body);
  }
  if (url.pathname.startsWith('/v1/connections') || url.pathname === '/v1/vault' || url.pathname === '/v1/vault/delete') {
    return connectorRoute(context);
  }
  if (url.pathname === "/v1/pat" && request.method === "GET") {
    assertNoUnknownQuery(url, new Set());
    return proxyKernel(context, "/v2/pat/list", {});
  }
  if (url.pathname === "/v1/pat" && request.method === "POST") {
    validateBody(context.validators, "patCreate", body);
    return proxyKernel(context, "/v2/pat/create", body, 201);
  }
  if (url.pathname === "/v1/pat/revoke" && request.method === "POST") {
    validateBody(context.validators, "patRevoke", body);
    return proxyKernel(context, "/v2/pat/revoke", body);
  }
  if (url.pathname === "/v1/im/conversations" && request.method === "GET") {
    assertNoUnknownQuery(url, new Set());
    return proxyKernel(context, "/v2/im/conversations/list", {});
  }
  if (url.pathname === "/v1/im/conversations" && request.method === "POST") {
    validateBody(context.validators, "imConversationCreate", body);
    return proxyKernel(context, "/v2/im/conversations/create", body, 201);
  }
  if (url.pathname === "/v1/im/messages" && request.method === "GET") {
    assertNoUnknownQuery(url, new Set(["conversationId", "query", "limit"]));
    const conversationId = url.searchParams.get("conversationId") || "";
    if (!conversationId) {
      throw new HttpError(400, "invalid_request", "conversationId is required");
    }
    const limit = Number(url.searchParams.get("limit") || 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new HttpError(400, "invalid_request", "limit must be an integer from 1 to 200");
    }
    return proxyKernel(context, "/v2/im/messages/list", {
      conversationId,
      query: url.searchParams.get("query") || "",
      limit,
    });
  }
  if (url.pathname === "/v1/im/messages" && request.method === "POST") {
    validateBody(context.validators, "imMessageSend", body);
    return sendImMessage(context, body);
  }
  if (url.pathname === "/v1/im/read" && request.method === "POST") {
    validateBody(context.validators, "imConversationRead", body);
    return proxyKernel(context, "/v2/im/conversations/read", body);
  }
  if (url.pathname === "/v1/skills" && request.method === "GET") {
    assertNoUnknownQuery(url, new Set());
    return sendJson(response, 200, {
      ok: true,
      records: context.store.listLegacySkills(identity.owner),
      policy: {
        learningEnabled: context.config.isSkillLearningEnabled,
        eligibility: context.store.getSkillEligibility(identity.owner),
        canPublish: identity.role === "admin",
        manualEnabled:true,
      },
    });
  }
  if(url.pathname.startsWith('/v1/skills/studio'))return handleSkillStudio(context,body);
  if (url.pathname === "/v1/skills/events" && request.method === "GET") {
    assertNoUnknownQuery(url, new Set(["skillId"]));
    const skillId = url.searchParams.get("skillId");
    assertCondition(Boolean(skillId), 400, "skill_id_required", "skillId is required");
    return sendJson(response, 200, { ok: true, records: context.store.listSkillEvents(identity.owner, skillId) });
  }
  if (url.pathname === "/v1/skills/drafts" && request.method === "POST") {
    return createSkillDraft(context, body);
  }
  if (url.pathname === "/v1/skills/validate" && request.method === "POST") {
    return validateSkill(context, body);
  }
  if (url.pathname === "/v1/skills/activate" && request.method === "POST") {
    return activateSkill(context, body);
  }
  if (url.pathname === "/v1/skills/revoke" && request.method === "POST") {
    validateBody(context.validators, "skillAction", body);
    return sendJson(response, 200, { ok: true, record: context.store.revokePrivateSkill({ owner: identity.owner, skillId: body.skillId }) });
  }
  if (url.pathname === "/v1/memories" && request.method === "GET") {
    return listMemories(context);
  }
  if (url.pathname === "/v1/memories" && request.method === "PUT") {
    return upsertMemory(context, body);
  }
  if (url.pathname === "/v1/memories" && request.method === "DELETE") {
    return deleteMemory(context, body);
  }
  if (url.pathname === "/v1/consent" && request.method === "GET") {
    return getConsent(context);
  }
  if (url.pathname === "/v1/consent" && request.method === "PUT") {
    return updateConsent(context, body);
  }
  throw new HttpError(404, "route_not_found", "Route not found");
}

async function connectorScope(context, value, permission='read') {
  const scope=value.scope||'private',projectId=value.projectId;
  if(!['private','team'].includes(scope)||projectId!=null&&(typeof projectId!=='string'||!projectId||projectId.length>180))throw new HttpError(400,'connector_scope_invalid','连接工作区无效');
  const workspace=projectId?await studioWorkspace(context,projectId):null;
  if(scope==='team'&&(!workspace?.teamId||permission==='manage'&&!workspace.canPublish||permission==='invoke'&&!workspace.canWrite))throw new HttpError(403,'connector_workspace_role_denied','当前项目或团队角色不能进行此连接操作');
  if(permission==='invoke'&&(!projectId||!workspace?.canWrite))throw new HttpError(403,'connector_project_denied','请选择当前可编辑项目');
  return {scope,projectId,canManage:scope==='private'||workspace?.canPublish===true,
    canInvoke:Boolean(projectId&&workspace?.canWrite),...(scope==='team'?{workspace:{projectId}}:{})};
}

function connectorPreparation(context, value) {
  const encoded=Buffer.from(canonicalJson(value)).toString('base64url');
  return encoded+'.'+createHmac('sha256',context.config.hmacSecret).update('manual-connector-v1\0'+encoded).digest('hex');
}

async function connectorRoute(context) {
  const {request,response,url,identity,agentCoreClient:core}=context,path=url.pathname;
  if(!core)throw new HttpError(503,'agent_core_disabled','Agent核心未启用');
  const call=(route,payload)=>core.request(route,{owner:identity.owner,role:identity.role,payload});
  const body=parseJsonBody(context.rawBody);
  if(path==='/v1/connections/trial/prepare'&&request.method==='POST'){
    validateBody(context.validators,'connectorPrepare',body);
    const scope=await connectorScope(context,body,'invoke');
    if(body.arguments.projectId!==body.projectId)throw new HttpError(403,'tool_project_scope_mismatch','参数必须属于当前项目');
    const info=await inspectMcpTool({owner:identity.owner,role:identity.role,run:{projectId:body.projectId},argumentsValue:body.arguments,toolClient:context.toolClient,core});
    if(info.scope!==scope.scope)throw new HttpError(403,'connector_scope_mismatch','连接归属已变化');
    await call('/v2/mcp/prepare',{arguments:body.arguments,...(scope.workspace?{workspace:scope.workspace}:{})});
    const value={actor:identity.owner,scope:scope.scope,projectId:body.projectId,operationId:body.operationId,
      arguments:body.arguments,infoSha256:hashCanonicalJson(info),expiresAt:Date.now()+5*60*1000};
    return sendJson(response,200,{ok:true,preparation:connectorPreparation(context,value),
      preview:{...info,arguments:body.arguments,argumentsSha256:hashCanonicalJson(body.arguments),operationId:body.operationId,
        expiresAt:new Date(value.expiresAt).toISOString(),sourceKind:'manual_connector'}});
  }
  if(path==='/v1/connections/trial/call'&&request.method==='POST'){
    validateBody(context.validators,'connectorInvoke',body);
    const [encoded,signature,...extra]=body.preparation.split('.');
    const digest=createHmac('sha256',context.config.hmacSecret).update('manual-connector-v1\0'+encoded).digest('hex');
    if(extra.length||!signature||signature.length!==digest.length||!timingSafeEqual(Buffer.from(signature),Buffer.from(digest)))throw new HttpError(403,'connector_approval_invalid','批准预览无效');
    let prepared;try{prepared=JSON.parse(Buffer.from(encoded,'base64url').toString('utf8'));}catch{throw new HttpError(403,'connector_approval_invalid','批准预览无效');}
    if(prepared.actor!==identity.owner||!Number.isSafeInteger(prepared.expiresAt)||prepared.expiresAt<=Date.now())throw new HttpError(409,'connector_approval_expired','批准预览已过期，请重新检查');
    if(!context.config.isToolExecutionEnabled)throw new HttpError(409,'tool_execution_disabled','工具执行开关已关闭');
    const scope=await connectorScope(context,prepared,'invoke');
    const info=await inspectMcpTool({owner:identity.owner,role:identity.role,run:{projectId:prepared.projectId},argumentsValue:prepared.arguments,toolClient:context.toolClient,core});
    if(hashCanonicalJson(info)!==prepared.infoSha256)throw new HttpError(409,'connector_approval_changed','目标或目录已变化，请重新批准');
    const result=await call('/v2/mcp/call',{arguments:prepared.arguments,argumentsCanonical:canonicalJson(prepared.arguments),
      approval:{decision:'approve',toolId:'mcp.call',argumentsSha256:hashCanonicalJson(prepared.arguments)},
      runId:'manual-connector:'+prepared.operationId,stepId:'connector-call',idempotencyKey:'manual:'+prepared.operationId,
      sourceKind:'manual_connector',...(scope.workspace?{workspace:scope.workspace}:{})});
    return sendJson(response,200,result);
  }
  const get=request.method==='GET';
  const query=new Set(['scope','projectId']);
  const readRoutes={'/v1/vault':['/v2/vault/list',null],'/v1/connections':['/v2/mcp/list',null],
    '/v1/connections/history':['/v2/mcp/history','serverId'],'/v1/connections/receipt':['/v2/mcp/receipt','receiptId'],
    '/v1/connections/operation':['/v2/connectors/operation','targetOperationId'],
    '/v1/connections/trial/operation':['/v2/mcp/call-operation','operationId']};
  if(get&&readRoutes[path]){
    const [route,key]=readRoutes[path];if(key)query.add(key);assertNoUnknownQuery(url,query);
    const scope=await connectorScope(context,Object.fromEntries(url.searchParams),path==='/v1/vault'?'manage':'read');
    const value=key?url.searchParams.get(key):null;
    if(key&&(!value||!/^[A-Za-z0-9._:-]{1,200}$/.test(value)))throw new HttpError(400,'connector_identifier_required','请提供有效操作或连接编号');
    const payload={...(scope.workspace?{workspace:scope.workspace}:{}),...(key?key==='operationId'?{idempotencyKey:'manual:'+value}:{[key]:value}:{})};
    const result=await call(route,payload);
    return sendJson(response,200,{...result,scope:scope.scope,canManage:scope.canManage,canInvoke:scope.canInvoke,
      ...(Array.isArray(result.records)?{records:result.records.map(r=>({...r,scope:scope.scope}))}:{})});
  }
  const writes={'/v1/vault':['vaultPut','/v2/vault/put',201],'/v1/vault/delete':['vaultDelete','/v2/vault/delete',200],
    '/v1/connections':['mcpCreate','/v2/mcp/create',201],'/v1/connections/enable':['mcpEnable','/v2/mcp/enable',200],
    '/v1/connections/update':['mcpUpdate','/v2/mcp/update',200],'/v1/connections/validate':['mcpAction','/v2/mcp/validate',200],
    '/v1/connections/revoke':['mcpAction','/v2/mcp/revoke',200]};
  if(request.method==='POST'&&writes[path]){
    assertNoUnknownQuery(url,new Set());const [schema,route,status]=writes[path];validateBody(context.validators,schema,body);
    const scope=await connectorScope(context,body,'manage'),{scope:ignored,projectId,...payload}=body;
    if(scope.workspace)payload.workspace=scope.workspace;
    return sendJson(response,status,await call(route,payload));
  }
  throw new HttpError(404,'route_not_found','找不到此连接操作');
}

async function proxyKernel(context, pathname, payload, statusCode = 200) {
  if (!context.agentCoreClient) {
    throw new HttpError(503, "agent_core_disabled", "Agent core is disabled");
  }
  const result = await context.agentCoreClient.request(pathname, {
    owner: context.identity.owner,
    role: context.identity.role,
    payload,
  });
  sendJson(context.response, statusCode, result);
}

async function sendImMessage(context, body) {
  if (!context.agentCoreClient) {
    throw new HttpError(503, "agent_core_disabled", "Agent core is disabled");
  }
  const result = await context.agentCoreClient.request("/v2/im/messages/send", {
    owner: context.identity.owner,
    role: context.identity.role,
    payload: body,
  });
  const message = result?.message;
  let agentRun = null;
  if (message?.agentMentioned) {
    const goal = String(message.content || "")
      .replace(/@绘猫猫(?:\s*Agent)?/giu, "")
      .trim();
    assertCondition(
      goal.length > 0,
      400,
      "agent_mention_goal_required",
      "@绘猫猫 后需要写明任务目标",
    );
    const conversation = context.store.createConversation({
      owner: context.identity.owner,
      title: `消息任务 · ${goal.slice(0, 40)}`,
      idempotencyKey: `im-conversation:${body.conversationId}`,
    });
    agentRun = context.store.createRun({
      owner: context.identity.owner,
      conversationId: conversation.id,
      goal,
      idempotencyKey: `im-message:${message.id}`,
      maxSteps: context.config.maxRunSteps,
      maxToolCalls: context.config.maxRunToolCalls,
      deadlineAt: new Date(
        Date.now() + context.config.maxRunMinutes * 60 * 1000,
      ).toISOString(),
      intent: "execute",
    });
    context.store.createBusinessRef({
      owner: context.identity.owner,
      refType: "im",
      externalId: message.id,
      containerId: body.conversationId,
      conversationId: conversation.id,
      runId: agentRun.id,
    });
    if (agentRun.status === "queued") {
      context.engine.enqueue({
        owner: context.identity.owner,
        role: context.identity.role,
        runId: agentRun.id,
      });
    }
  }
  sendJson(context.response, 201, { ok: true, message, agentRun });
}

async function routeAdminRequest(context, body) {
  assertCondition(
    context.identity.role === "admin",
    403,
    "admin_required",
    "Administrator permission required",
  );
  const { request, response, url, config, store, toolRegistry } = context;
  if(url.pathname==='/v1/admin/skills/studio'&&request.method==='GET'){
    assertNoUnknownQuery(url,new Set(['cursor','limit']));const cursor=Number(url.searchParams.get('cursor')||0),limit=Number(url.searchParams.get('limit')||10);
    if(!Number.isSafeInteger(cursor)||cursor<0||cursor>100000||!Number.isSafeInteger(limit)||limit<1||limit>20)throw new HttpError(422,'skill_query_invalid','审核分页无效');
    const page=store.studioSubmissions({actor:context.identity.owner,admin:true,cursor,limit});
    page.records=await Promise.all(page.records.map(async s=>{
      const current=await currentSkillPublication(context,s);
      return {...s,source:current.source,...(s.compliance?{compliance:{...s.compliance,currentCheck:current.currentCheck,stale:s.compliance.check.checkId!==current.currentCheck.checkId}}:{})};
    }));
    return sendJson(response,200,{ok:true,...page});
  }
  if(url.pathname==='/v1/admin/skills/studio/review'&&request.method==='POST'){
    validateBody(context.validators,'studioReview',body);
    const current=await currentSkillPublication(context,store.getStudioSubmission(body.submissionId));
    const result=store.mutateStudio({actor:context.identity.owner,operationId:body.operationId,action:'review',requestSha256:hashCanonicalJson({actor:context.identity.owner,...body})},()=>{
      const submission=store.getStudioSubmission(body.submissionId),meta=store.database.prepare('SELECT family_id FROM agent_skill_studio_versions WHERE skill_id=?').get(submission.sourceSkillId),f=store.getStudioFamily(meta.family_id),source=store.getSkill(f.ownerKey,submission.sourceSkillId,{teamId:f.teamId});
      normalizeStudioDefinition(context,source.definition);
      return store.reviewStudioSkill({actor:context.identity.owner,...body,authority:current.authority});
    });return sendJson(response,200,{ok:true,...result});
  }
  const usageDate = new Date().toISOString().slice(0, 10);
  if (request.method === "GET" && url.pathname === "/v1/admin/summary") {
    assertNoUnknownQuery(url, new Set());
    return sendJson(response, 200, {
      ok: true,
      summary: store.adminSummary(usageDate),
      switches: runtimeSwitchPayload(config),
    });
  }
  if (request.method === "GET" && url.pathname === "/v1/admin/tools") {
    assertNoUnknownQuery(url, new Set());
    return sendJson(response, 200, {
      ok: true,
      records: toolRegistry.list({ role: "admin" }),
    });
  }
  if (request.method === "GET" && url.pathname === "/v1/admin/failures") {
    assertNoUnknownQuery(url, new Set(["limit"]));
    return sendJson(response, 200, {
      ok: true,
      records: store.listAdminFailures(url.searchParams.get("limit")),
    });
  }
  if (request.method === "GET" && url.pathname === "/v1/admin/budget") {
    assertNoUnknownQuery(url, new Set());
    const summary = store.adminSummary(usageDate);
    return sendJson(response, 200, {
      ok: true,
      usage: summary.usage,
      limits: {
        perRun: config.maxPaidBatchesPerRun,
        perUserDay: config.maxPaidBatchesPerUserDay,
        globalDay: config.maxPaidBatchesGlobalDay,
        unlimited: false,
      },
      paidEnabled: config.isPaidEnabled,
    });
  }
  if (request.method === "GET" && url.pathname === "/v1/admin/switches") {
    assertNoUnknownQuery(url, new Set());
    return sendJson(response, 200, {
      ok: true,
      switches: runtimeSwitchPayload(config),
      revision: config.runtimePolicyRevision,
    });
  }
  if (request.method === "GET" && url.pathname === "/v1/admin/switches/history") {
    assertNoUnknownQuery(url, new Set());
    return sendJson(response, 200, { ok: true, records: store.runtimePolicyHistory() });
  }
  if (request.method === "PUT" && url.pathname === "/v1/admin/switches") {
    validateBody(context.validators, "adminSwitches", body);
    const { expectedRevision, ...patch } = body;
    const policy = store.updateRuntimePolicy({ actor: context.identity.owner, patch, expectedRevision });
    applyRuntimePolicy(config, policy);
    if (config.isAgentEnabled && config.isProactiveEnabled) context.subscriptionRunner.start();
    else context.subscriptionRunner.stop();
    return sendJson(response, 200, {
      ok: true,
      switches: runtimeSwitchPayload(config),
      revision: policy.revision,
    });
  }
  if (request.method === "GET" && url.pathname === "/v1/admin/evals") {
    assertNoUnknownQuery(url, new Set(["includeHidden"]));
    return sendJson(response, 200, {
      ok: true,
      records: store.listEvalCases({
        includeHidden: url.searchParams.get("includeHidden") === "1",
      }),
    });
  }
  if (request.method === "POST" && url.pathname === "/v1/admin/evals") {
    validateBody(context.validators, "adminEvalCase", body);
    return sendJson(response, 201, {
      ok: true,
      record: store.upsertEvalCase({
        owner: context.identity.owner,
        caseKey: body.caseKey,
        hidden: body.hidden,
        definition: body.definition,
      }),
    });
  }
  if (request.method === "POST" && url.pathname === "/v1/admin/skills/publish") {
    validateBody(context.validators, "adminSkillAction", body);
    return sendJson(response, 201, {
      ok: true,
      record: store.publishSkill({
        owner: body.sourceOwner || context.identity.owner,
        skillId: body.skillId,
        actor: context.identity.owner,
      }),
    });
  }
  if (request.method === "POST" && url.pathname === "/v1/admin/skills/revoke") {
    validateBody(context.validators, "adminSkillAction", body);
    return sendJson(response, 200, {
      ok: true,
      record: store.revokeGlobalSkill({
        owner: context.identity.owner,
        skillId: body.skillId,
      }),
    });
  }
  throw new HttpError(404, "route_not_found", "Admin Agent route not found");
}

function runtimeSwitchPayload(config) {
  return {
    agentEnabled: config.isAgentEnabled,
    toolExecutionEnabled: config.isToolExecutionEnabled,
    paidEnabled: config.isPaidEnabled,
    skillLearningEnabled: config.isSkillLearningEnabled,
    proactiveEnabled: config.isProactiveEnabled,
  };
}

function applyRuntimePolicy(config, policy) {
  config.runtimePolicyRevision = policy.revision;
  for (const [key, value] of Object.entries(policy.switches)) config[`is${key[0].toUpperCase()}${key.slice(1)}`] = value;
}

function createConversation(context, body) {
  validateBody(context.validators, "createConversation", body);
  assertCondition(
    Boolean(body.projectId) === Boolean(body.projectVersion),
    400,
    "project_scope_incomplete",
    "projectId and projectVersion must be provided together",
  );
  const record = context.store.createConversation({
    owner: context.identity.owner,
    title: body.title || "新对话",
    idempotencyKey: body.idempotencyKey,
    projectId: body.projectId || null,
    projectVersion: body.projectVersion || null,
  });
  sendJson(context.response, 201, { ok: true, record });
}

function createRun(context, body) {
  validateBody(context.validators, "createRun", body);
  return startRun(context, body);
}

async function startRun(context, body) {
  assertCondition(
    Boolean(body.projectId) === Boolean(body.projectVersion),
    400,
    "project_scope_incomplete",
    "projectId and projectVersion must be provided together",
  );
  context.store.getConversation(
    context.identity.owner,
    body.conversationId,
    body.projectId || null,
  );
  let studioSkillContext=null;
  if (body.skillVersionId) {
    const manual=Boolean(context.store.database.prepare('SELECT 1 FROM agent_skill_studio_versions WHERE skill_id=?').get(body.skillVersionId));
    const workspace=manual?await studioWorkspace(context,body.projectId):{teamId:null};
    const skill = context.store.getSkill(context.identity.owner, body.skillVersionId,{teamId:workspace.teamId});
    assertCondition(
      skill.status === "active",
      409,
      "skill_not_active",
      "Skill version is not active",
    );
    if(skill.manual){
      normalizeStudioDefinition(context,skill.definition);
      const inputs=resolveStudioInputs(skill.definition,body.skillInputs||{}).values;
      studioSkillContext={teamId:skill.scope==='team'?skill.teamId:null,projectId:body.projectId||null,inputs,skill:{id:skill.id,name:skill.definition.name,version:skill.version,scope:skill.scope}};
    }else if(body.skillInputs)throw new HttpError(422,'skill_inputs_not_supported','此旧版技能没有手工输入合同');
  }else if(body.skillInputs){
    throw new HttpError(422,'skill_inputs_without_version','请先选择明确的技能版本');
  }
  const selectedAgentModel = String(body.agentModelId || "auto").trim();
  const modelName = selectedAgentModel === "auto"
    ? null
    : context.modelProvider.resolveModel(selectedAgentModel, false);
  const run = context.store.createRun({
    owner: context.identity.owner,
    conversationId: body.conversationId,
    goal: body.goal,
    idempotencyKey: body.idempotencyKey,
    maxSteps: context.config.maxRunSteps,
    maxToolCalls: context.config.maxRunToolCalls,
    deadlineAt: new Date(
      Date.now() + context.config.maxRunMinutes * 60 * 1000,
    ).toISOString(),
    intent: body.intent || "execute",
    skillVersionId: body.skillVersionId || null,
    studioSkillContext,
    projectId: body.projectId || null,
    projectVersion: body.projectVersion || null,
    modelName,
    attachmentAssetIds: body.attachmentAssetIds || [],
    modelLimits: normalizeModelLimits(body.modelLimits, context.config.modelLimits),
  });
  if (run.status === "queued") {
    context.engine.enqueue({
      owner: context.identity.owner,
      role: context.identity.role,
      runId: run.id,
    });
  }
  sendJson(context.response, 202, { ok: true, run });
}

async function getConversationMessages(context, conversationId) {
  assertNoUnknownQuery(context.url, new Set(["projectId"]));
  const projectId = readConversationProjectId(context.url);
  const conversation = context.store.getConversation(
    context.identity.owner,
    conversationId,
    projectId,
  );
  const runs = context.store.listRuns(
    context.identity.owner,
    conversationId,
    projectId,
  );
  const cacheRequest = {
    owner: context.identity.owner,
    namespace: CACHE_NAMESPACES.agentContext,
    parts: {
      policy: "agent-conversation-messages-v1",
      conversationId,
      projectId: conversation.projectId || "",
      updatedAt: conversation.updatedAt,
    },
    sourceVersion: String(conversation.updatedAt || ""),
  };
  const cached = await context.cacheClient.get(cacheRequest);
  const messages = cached.hit
    ? cached.value
    : context.store.listMessages(
        context.identity.owner,
        conversationId,
        projectId,
      );
  if (!cached.hit) {
    await context.cacheClient.put({ ...cacheRequest, value: messages });
  }
  sendJson(context.response, 200, {
    ok: true,
    conversation,
    messages,
    runs,
    latestRun: runs[0] || null,
  });
}

function createConversationMessage(context, conversationId, body) {
  validateBody(context.validators, "createMessage", body);
  return startRun(context, {
    conversationId,
    goal: body.content,
    idempotencyKey: body.idempotencyKey,
    intent: body.intent,
    skillVersionId: body.skillVersionId,
    skillInputs: body.skillInputs,
    projectId: body.projectId,
    projectVersion: body.projectVersion,
    agentModelId: body.agentModelId,
    attachmentAssetIds: body.attachmentAssetIds,
    modelLimits: body.modelLimits,
  });
}

function getRuns(context) {
  assertNoUnknownQuery(context.url, new Set(["id", "conversationId"]));
  const id = context.url.searchParams.get("id");
  const conversationId = context.url.searchParams.get("conversationId");
  assertCondition(
    Boolean(id) !== Boolean(conversationId),
    400,
    "run_query_required",
    "Provide exactly one of id or conversationId",
  );
  if (id) {
    return sendJson(context.response, 200, {
      ok: true,
      run: context.store.getRun(context.identity.owner, id),
    });
  }
  return sendJson(context.response, 200, {
    ok: true,
    records: context.store.listRuns(context.identity.owner, conversationId),
  });
}

function confirmRun(context, body) {
  validateBody(context.validators, "confirm", body);
  const approval = context.store.getApproval(
    context.identity.owner,
    body.approvalId,
  );
  assertCondition(
    approval.runId === body.runId,
    409,
    "approval_run_mismatch",
    "Approval does not belong to run",
  );
  const decision = body.decision === "approved" ? "approve" : "reject";
  const decided = context.store.decideApproval({
    owner: context.identity.owner,
    approvalId: body.approvalId,
    parametersHash: approval.parametersHash,
    decision,
  });
  if (decision === "reject") {
    context.store.updateStep({
      owner: context.identity.owner,
      stepId: approval.stepId,
      status: "cancelled",
    });
    const run = context.store.transitionRun({
      owner: context.identity.owner,
      runId: body.runId,
      from: ["awaiting_confirmation"],
      to: "cancelled",
      result: { reason: "approval_rejected" },
    });
    return sendJson(context.response, 200, { ok: true, approval: decided, run });
  }
  context.store.updateStep({
    owner: context.identity.owner,
    stepId: approval.stepId,
    status: "pending",
  });
  const run = context.store.transitionRun({
    owner: context.identity.owner,
    runId: body.runId,
    from: ["awaiting_confirmation"],
    to: "running",
  });
  context.engine.enqueueContinuation({
    owner: context.identity.owner,
    role: context.identity.role,
    runId: body.runId,
  });
  sendJson(context.response, 200, { ok: true, approval: decided, run });
}

function cancelRun(context, body) {
  validateBody(context.validators, "runAction", body);
  const run = context.store.transitionRun({
    owner: context.identity.owner,
    runId: body.runId,
    from: [
      "queued",
      "planning",
      "running",
      "awaiting_confirmation",
      "failed_recoverable",
    ],
    to: "cancelled",
    result: { reason: "user_cancelled" },
  });
  context.engine.cancel(context.identity.owner, context.identity.role, body.runId);
  context.engine.notifyBot(
    context.identity.owner,
    context.identity.role,
    body.runId,
    "cancelled",
  );
  sendJson(context.response, 200, { ok: true, run });
}

function resumeRun(context, body) {
  validateBody(context.validators, "runAction", body);
  const run = context.engine.assertCanResume(context.identity.owner, body.runId);
  context.engine.enqueue({
    owner: context.identity.owner,
    role: context.identity.role,
    runId: body.runId,
    isResume: true,
  });
  sendJson(context.response, 202, { ok: true, run });
}

function streamRun(context) {
  assertNoUnknownQuery(context.url, new Set(["id"]));
  const runId = context.url.searchParams.get("id");
  assertCondition(runId, 400, "run_id_required", "Run id is required");
  context.store.getRun(context.identity.owner, runId);
  let afterId = Number(context.request.headers["last-event-id"] || 0);
  context.response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  context.response.flushHeaders();

  const flush = () => {
    const events = context.store.listTraceEvents(
      context.identity.owner,
      runId,
      afterId,
    );
    for (const event of events) {
      afterId = Number(event.id);
      context.response.write(`id: ${event.id}\n`);
      context.response.write(`event: ${event.type}\n`);
      context.response.write(`data: ${JSON.stringify(event)}\n\n`);
    }
    const run = context.store.getRun(context.identity.owner, runId);
    if (TERMINAL_STATUSES.has(run.status)) {
      clearInterval(timer);
      context.response.end();
    }
  };
  const timer = setInterval(() => {
    context.response.write(": heartbeat\n\n");
    flush();
  }, 1_000);
  timer.unref();
  context.request.on("close", () => clearInterval(timer));
  flush();
}

function streamConversation(context, conversationId) {
  assertNoUnknownQuery(context.url, new Set(["projectId"]));
  const projectId = readConversationProjectId(context.url);
  context.store.getConversation(
    context.identity.owner,
    conversationId,
    projectId,
  );
  let afterId = Number(context.request.headers["last-event-id"] || 0);
  context.response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  context.response.flushHeaders();

  const flush = () => {
    const events = context.store.listConversationTraceEvents(
      context.identity.owner,
      conversationId,
      afterId,
      projectId,
    );
    for (const event of events) {
      afterId = Number(event.id);
      context.response.write(`id: ${event.id}\n`);
      context.response.write(`event: ${event.type}\n`);
      context.response.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  };
  const timer = setInterval(() => {
    context.response.write(": heartbeat\n\n");
    flush();
  }, 1_000);
  timer.unref();
  context.request.on("close", () => clearInterval(timer));
  flush();
}

function routeId(pathname, pattern) {
  const match = pathname.match(pattern);
  return match ? decodeURIComponent(match[1]) : "";
}

function assertSkillLearning(context) {
  if (!context.config.isSkillLearningEnabled) {
    throw new HttpError(503, "skill_learning_disabled", "Skill learning is disabled");
  }
}

function boundedStudioJSON(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw new HttpError(422,'skill_definition_invalid','请提供方法定义或数据包对象');
  const stack=[[value,0]];let nodes=0;
  while(stack.length){const [v,depth]=stack.pop();if(++nodes>4000||depth>12)throw new HttpError(422,'skill_package_too_complex','技能包层级或字段数量超限');
    if(v&&typeof v==='object'){for(const [k,x] of Object.entries(v)){if(['__proto__','prototype','constructor'].includes(k))throw new HttpError(422,'skill_package_key_invalid','技能包包含不支持的字段');stack.push([x,depth+1]);}}
  }
  if(Buffer.byteLength(JSON.stringify(value),'utf8')>256*1024)throw new HttpError(413,'skill_package_too_large','技能包不能超过256KiB');
}

function normalizeStudioDefinition(context,input){
  boundedStudioJSON(input);validateBody(context.validators,'studioDefinition',input);
  const d=structuredClone(input),inputs=d.inputs||[],names=new Set();
  for(const f of inputs){
    if(names.has(f.name)||/^(?:password|apikey|access_?token|secretkey|cookie|privatekey)$/i.test(f.name))throw new HttpError(422,'skill_input_name_invalid','输入名称重复或应改用凭据引用');
    names.add(f.name);f.label=f.label.trim();if(!f.label)throw new HttpError(422,'skill_input_name_invalid','请填写输入名称');
  }
  for(const m of d.instructions.matchAll(/\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g))if(!names.has(m[1]))throw new HttpError(422,'skill_template_input_unknown','步骤中引用了未声明的输入：'+m[1]);
  const available=new Map(context.toolRegistry.list({role:context.identity.role}).map(t=>[t.name,t]));
  const tools=d.allowedTools.map(id=>{const t=available.get(id);if(!t)throw new HttpError(422,'skill_tool_unavailable','包含当前账号不可用的工具：'+id);return t;});
  const riskCeiling=tools.some(t=>t.riskLevel==='paid')?'paid':tools.some(t=>t.riskLevel==='local_write')?'local_write':'read';
  const approvalNodes=tools.filter(t=>t.requiresConfirmation).map(t=>t.name);
  const properties=Object.fromEntries(inputs.map(f=>[f.name,{type:f.type,...(f.type==='string'?{maxLength:2000}:{}),...(Object.hasOwn(f,'default')?{default:f.default}:{})}]));
  const inputSchema={type:'object',properties,required:inputs.filter(f=>f.required).map(f=>f.name),additionalProperties:false};
  if(d.riskCeiling&&d.riskCeiling!==riskCeiling||d.approvalNodes&&hashCanonicalJson(d.approvalNodes)!==hashCanonicalJson(approvalNodes)||d.inputSchema&&hashCanonicalJson(d.inputSchema)!==hashCanonicalJson(inputSchema))throw new HttpError(422,'skill_policy_mismatch','风险、确认点和输入定义需与实际工具及输入字段一致');
  for(const f of inputs)if(Object.hasOwn(f,'default'))resolveStudioInputs({inputs:[f],instructions:''},{[f.name]:f.default});
  const normalized={skillKey:d.skillKey,name:d.name.trim(),trigger:d.trigger.trim(),instructions:d.instructions.trim(),allowedTools:[...d.allowedTools],inputSchema,riskCeiling,approvalNodes,stopConditions:d.stopConditions.map(s=>s.trim()),acceptanceCriteria:d.acceptanceCriteria.map(s=>s.trim()),failureRecovery:d.failureRecovery.trim(),tags:[...new Set((d.tags||[]).map(t=>t.trim()))],inputs,examples:d.examples||[]};
  if(!normalized.name||!normalized.trigger||!normalized.instructions||!normalized.failureRecovery||!normalized.stopConditions.length||[...normalized.stopConditions,...normalized.acceptanceCriteria,...normalized.tags].some(s=>!s))throw new HttpError(422,'skill_definition_empty','请填写完整方法、停止条件与验收标准');
  for(const e of normalized.examples)resolveStudioInputs(normalized,e.input);
  return normalized;
}

function studioPackageDefinition(context,pkg){
  boundedStudioJSON(pkg);
  if(!pkg||typeof pkg!=='object'||Array.isArray(pkg)||Object.keys(pkg).some(k=>!['format','definition','sha256'].includes(k))||pkg.format!=='huimaomao.skill.v1'||!pkg.definition||typeof pkg.definition!=='object'||Array.isArray(pkg.definition)||!/^[a-f0-9]{64}$/.test(pkg.sha256||'')||hashCanonicalJson(pkg.definition)!==pkg.sha256)throw new HttpError(422,'skill_package_invalid','技能包格式或SHA-256不匹配');
  return normalizeStudioDefinition(context,pkg.definition);
}

async function studioWorkspace(context,projectId){
  if(!projectId)return {teamId:null,canWrite:true,canPublish:true,ownerKey:context.identity.owner};
  const response=await context.toolClient.execute({owner:context.identity.owner,role:context.identity.role,toolId:'mandrama.get',argumentsValue:{id:projectId},idempotencyKey:'skill-access-'+randomUUID()});
  const p=response?.result?.project;
  if(response?.ok!==true||p?.id!==projectId||!p.workspace)throw new HttpError(502,'skill_workspace_unverified','当前项目权限未核对');
  const w=p.workspace;
  return {teamId:w.kind==='team'?w.teamId:null,canWrite:w.canWrite===true,canPublish:w.kind!=='team'||['owner','admin'].includes(w.role),ownerKey:w.kind==='team'?'team:'+w.teamId:context.identity.owner,role:w.role};
}

function studioRecord(context,id,workspace){
  const record=context.store.getSkill(context.identity.owner,id,{teamId:workspace.teamId});
  if(!record.manual)throw new HttpError(409,'skill_not_manual','来源运行技能仍使用原回放流程');return record;
}

function visibleStudioRecord(context,record,workspace){
  if(!record)return record;
  let canManage=record.scope==='private'?record.owner===context.identity.owner:record.scope==='team'?record.teamId===workspace.teamId&&workspace.canWrite:false;
  if(record.scope==='global'){
    const row=context.store.database.prepare('SELECT family_id FROM agent_skill_studio_versions WHERE skill_id=?').get(record.sourceSkillId),origin=row?context.store.getStudioFamily(row.family_id):null;
    canManage=context.identity.role==='admin'||origin?.visibility==='private'&&origin.ownerKey===context.identity.owner||origin?.visibility==='team'&&origin.teamId===workspace.teamId&&workspace.canPublish;
    if(context.identity.role!=='admin'){
      const {owner,author,sourceSkillId,sourcePackageSha256,...publicRecord}=record;
      return {...publicRecord,canManage:Boolean(canManage)};
    }
  }
  return {...record,canManage:Boolean(canManage)};
}

function visibleStudioFamily(context,family){
  if(!family||family.visibility!=='global'||context.identity.role==='admin')return family;
  const {author,ownerKey,skillKey,...visible}=family;return visible;
}

function assertStudioWrite(context,record,workspace,{publish=false}={}){
  const ownerKey=record.scope==='team'?'team:'+record.teamId:record.scope==='global'?'*':context.identity.owner;
  if(record.scope==='team'&&(record.teamId!==workspace.teamId||!workspace.canWrite||publish&&!workspace.canPublish))throw new HttpError(403,'skill_team_write_denied',publish?'公开团队技能需要当前团队所有者或管理员':'当前团队权限不能修改技能');
  if(record.scope==='private'&&record.owner!==context.identity.owner)throw new HttpError(404,'skill_not_found','技能不存在或无权访问');
  return ownerKey;
}

async function handleSkillStudio(context,body){
  const {url,request,response,store,identity}=context,path=url.pathname;
  if(request.method==='GET'){
    assertNoUnknownQuery(url,new Set(['projectId','skillId','operationId','scope','query','cursor','limit']));
    const workspace=await studioWorkspace(context,url.searchParams.get('projectId'));
    if(path==='/v1/skills/studio/operation'){
      const prior=store.studioOperation(identity.owner,url.searchParams.get('operationId'));
      if((prior.record?.scope==='team'&&prior.record.teamId!==workspace.teamId)||(prior.family?.visibility==='team'&&prior.family.teamId!==workspace.teamId))throw new HttpError(404,'skill_operation_not_found','当前工作区没有此操作');
      if(prior.record)prior.record=visibleStudioRecord(context,prior.record,workspace);if(prior.family)prior.family=visibleStudioFamily(context,prior.family);
      return sendJson(response,200,{ok:true,...prior});
    }
    if(['/v1/skills/studio/version','/v1/skills/studio/history','/v1/skills/studio/export'].includes(path)){
      const record=studioRecord(context,url.searchParams.get('skillId'),workspace);
      if(path.endsWith('/export'))return sendJson(response,200,{ok:true,package:{format:'huimaomao.skill.v1',definition:record.definition,sha256:record.definitionSha256}});
      if(path.endsWith('/history'))return sendJson(response,200,{ok:true,family:visibleStudioFamily(context,store.getStudioFamily(record.familyId)),records:store.studioVersions(record.familyId).map(({actor,...v})=>record.scope==='global'&&identity.role!=='admin'?v:{...v,actor})});
      return sendJson(response,200,{ok:true,record:visibleStudioRecord(context,record,workspace),family:visibleStudioFamily(context,store.getStudioFamily(record.familyId))});
    }
    const cursor=Number(url.searchParams.get('cursor')||0),limit=Number(url.searchParams.get('limit')||10),scope=url.searchParams.get('scope')||'all',query=url.searchParams.get('query')||'';
    if(!Number.isSafeInteger(cursor)||cursor<0||cursor>100000||!Number.isSafeInteger(limit)||limit<1||limit>20||!['all','private','team','global'].includes(scope)||query.length>200)throw new HttpError(422,'skill_query_invalid','技能查询范围或分页无效');
    if(path==='/v1/skills/studio/submissions')return sendJson(response,200,{ok:true,...store.studioSubmissions({actor:identity.owner,teamId:workspace.canPublish?workspace.teamId:null,cursor,limit})});
    if(path!=='/v1/skills/studio')throw new HttpError(404,'route_not_found','技能工作室入口不存在');
    const page=store.listStudioSkills({actor:identity.owner,teamId:workspace.teamId,scope,query,cursor,limit});page.records=page.records.map(r=>visibleStudioRecord(context,r,workspace));
    return sendJson(response,200,{ok:true,...page,workspace,generated:false});
  }
  if(request.method!=='POST')throw new HttpError(405,'method_not_allowed','技能工作室不支持此操作');
  if(path==='/v1/skills/studio/preview'){
    if(Object.keys(body).some(k=>!['definition','package','values','projectId','structureOnly'].includes(k))||Boolean(body.definition)===Boolean(body.package)||('structureOnly' in body&&typeof body.structureOnly!=='boolean'))throw new HttpError(422,'skill_preview_invalid','请选择一个方法定义或技能包预览');
    await studioWorkspace(context,body.projectId);
    const definition=body.package?studioPackageDefinition(context,body.package):normalizeStudioDefinition(context,body.definition);
    const rendered=body.structureOnly?{values:{},instructions:definition.instructions,unresolvedInputs:(definition.inputs||[]).map(input=>input.name)}:resolveStudioInputs(definition,body.values||{});
    return sendJson(response,200,{ok:true,definition,sha256:hashCanonicalJson(definition),preview:rendered,validation:{mode:'static_contract_validation',passed:true,modelExecuted:false,toolsExecuted:false},generated:false});
  }
  if(path!=='/v1/skills/studio')throw new HttpError(404,'route_not_found','技能工作室入口不存在');
  validateBody(context.validators,'studioMutation',body);
  const allowed={create:['definition','visibility'],edit:['definition','skillId','familyId'],import:['package','visibility','newSkillKey'],restore:['skillId','familyId'],copy:['skillId','definition','visibility'],validate:['skillId'],activate:['skillId','active'],revoke:['skillId'],submit:['skillId','rightsConfirmed','allowReuse','authorName','note'],withdraw:['skillId','submissionId']};
  if(Object.keys(body).some(k=>!['action','operationId','projectId','expectedRevision',...allowed[body.action]].includes(k)))throw new HttpError(422,'skill_action_fields_invalid','此操作包含不支持的参数');
  if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)throw new HttpError(422,'skill_revision_required','请提供当前技能家族版本');
  const workspace=await studioWorkspace(context,body.projectId),actor=identity.owner,requestSha256=hashCanonicalJson({actor,...body});
  let source=null,ownerKey=actor,definition=null,targetVisibility=body.visibility||'private',submission=null;
  if(body.skillId)source=studioRecord(context,body.skillId,workspace);
  if(body.submissionId){
    submission=store.getStudioSubmission(body.submissionId);
    source=studioRecord(context,submission.sourceSkillId,workspace);
    if(submission.author!==actor&&!(source.scope==='team'&&workspace.canPublish))throw new HttpError(404,'skill_submission_not_found','当前工作区没有此申请');
  }
  if(['create','import','copy'].includes(body.action)){
    if(targetVisibility==='team'){if(!workspace.teamId||!workspace.canWrite)throw new HttpError(403,'skill_team_write_denied','请在有编辑权限的团队项目创建');ownerKey='team:'+workspace.teamId;}
    definition=body.action==='import'?studioPackageDefinition(context,body.package):normalizeStudioDefinition(context,body.definition||source?.definition);
    if(body.action==='import'&&body.newSkillKey)definition={...definition,skillKey:body.newSkillKey};
    if(body.action==='copy'&&(!source||source.status==='revoked'))throw new HttpError(404,'skill_not_found','来源版本已不可复制');
  }else{
    if(!source)throw new HttpError(422,'skill_id_required','请选择明确的技能版本');
    if(source.scope==='global'){
      if(body.action!=='withdraw')throw new HttpError(403,'skill_public_immutable','公开版本请先显式复制到私人或团队空间');
      const origin=store.getStudioFamily(store.database.prepare('SELECT family_id FROM agent_skill_studio_versions WHERE skill_id=?').get(source.sourceSkillId).family_id);
      if(identity.role!=='admin'&&!(origin.visibility==='private'&&origin.ownerKey===actor)&&!(origin.visibility==='team'&&origin.teamId===workspace.teamId&&workspace.canPublish))throw new HttpError(403,'skill_withdraw_denied','只能撤回本人或有管理权限的团队公开技能');
    }else ownerKey=assertStudioWrite(context,source,workspace,{publish:body.action==='submit'});
    if(['edit','restore','validate'].includes(body.action))definition=normalizeStudioDefinition(context,body.action==='edit'?body.definition:source.definition);
    if(['edit','restore'].includes(body.action)&&body.familyId&&body.familyId!==source.familyId)throw new HttpError(409,'skill_family_mismatch','历史版本不属于当前技能家族');
  }
  if(body.action==='submit'&&(body.rightsConfirmed!==true||body.allowReuse!==true))throw new HttpError(422,'skill_public_rights_required','公开前需确认方法和示例的公开权利，并允许明确复制复用');
  const publicationAuthority=body.action==='submit'?await context.toolClient.skillPublicationAuthority({owner:actor,role:identity.role,sourceActor:actor,ownerKey}):null;
  // Permission lookup completes before the synchronous CAS transaction; no model or connector is invoked.
  const result=store.mutateStudio({actor,operationId:body.operationId,requestSha256,action:body.action},()=>{
    if(['create','import','copy','edit','restore'].includes(body.action))return store.createStudioVersion({actor,ownerKey,visibility:['edit','restore'].includes(body.action)?source.scope:targetVisibility,teamId:['edit','restore'].includes(body.action)?source.teamId:targetVisibility==='team'?workspace.teamId:null,familyId:['edit','restore'].includes(body.action)?source.familyId:null,expectedRevision:body.expectedRevision,definition,origin:body.action==='create'?'manual':body.action,sourceSkillId:body.action==='copy'||body.action==='restore'?source.id:null,sourcePackageSha256:body.action==='import'?body.package.sha256:null});
    if(body.action==='submit')return store.submitStudioSkill({actor,skillId:source.id,teamId:workspace.teamId,ownerKey,expectedRevision:body.expectedRevision,authorName:body.authorName?.trim()||'创作者',note:body.note,authority:publicationAuthority});
    if(body.action==='withdraw')return submission?store.withdrawStudioSubmission({actor,submissionId:submission.id,expectedRevision:body.expectedRevision}):store.withdrawStudioPublication({actor,skillId:source.id,expectedRevision:body.expectedRevision});
    return store.setStudioStatus({actor,skillId:source.id,ownerKey,teamId:workspace.teamId,expectedRevision:body.expectedRevision,from:body.action==='validate'?['draft']:body.action==='revoke'?['draft','validated','active','disabled']:body.active===false?['active']:['validated','disabled'],to:body.action==='validate'?'validated':body.action==='revoke'?'revoked':body.active===false?'disabled':'active'});
  });
  return sendJson(response,201,{ok:true,...result,...(result.record?{record:visibleStudioRecord(context,result.record,workspace)}:{}),...(result.family?{family:visibleStudioFamily(context,result.family)}:{}),...(body.action==='validate'?{validation:{mode:'static_contract_validation',passed:true,modelExecuted:false,toolsExecuted:false}}:{})});
}

function createSkillDraft(context, body) {
  assertSkillLearning(context);
  validateBody(context.validators, "skillDraft", body);
  const eligibility = context.store.getSkillEligibility(context.identity.owner);
  if (!eligibility.eligible) {
    throw new HttpError(
      409,
      "skill_learning_not_eligible",
      "Skill learning requires 100 completed audited runs and zero security violations",
      eligibility,
    );
  }
  for (const toolId of body.definition.allowedTools) {
    const tool = context.toolRegistry.get(toolId);
    assertCondition(
      riskRank(tool.riskLevel) <= riskRank(body.definition.riskCeiling),
      400,
      "skill_risk_ceiling",
      "Skill allowlist exceeds its declared risk ceiling",
    );
  }
  const record = context.store.createSkillDraft({
    owner: context.identity.owner,
    sourceRunId: body.sourceRunId,
    definition: body.definition,
  });
  sendJson(context.response, 201, { ok: true, record });
}

function riskRank(value) {
  return { read: 0, local_write: 1, paid: 2 }[value] ?? 99;
}

function validateSkill(context, body) {
  assertSkillLearning(context);
  validateBody(context.validators, "skillAction", body);
  const validation = context.store.validateSkillReplay(
    context.identity.owner,
    body.skillId,
  );
  assertCondition(
    validation.passed,
    409,
    "skill_replay_failed",
    "Skill failed zero-side-effect sandbox replay",
  );
  const record = context.store.setSkillStatus({
    owner: context.identity.owner,
    skillId: body.skillId,
    from: "draft",
    to: "validated",
  });
  sendJson(context.response, 200, {
    ok: true,
    record,
    validation,
  });
}

function activateSkill(context, body) {
  validateBody(context.validators, "skillAction", body);
  const active = body.active !== false;
  if (active) assertSkillLearning(context);
  const skill = context.store.getSkill(context.identity.owner, body.skillId);
  assertCondition(
    skill.owner === context.identity.owner && skill.scope === "private",
    403,
    "private_skill_required",
    "Only an owned private Skill can be changed",
  );
  const record = context.store.setSkillStatus({
    owner: context.identity.owner,
    skillId: body.skillId,
    from: active
      ? (skill.status === "disabled" ? "disabled" : "validated")
      : "active",
    to: active ? "active" : "disabled",
  });
  sendJson(context.response, 200, { ok: true, record });
}

function listMemories(context) {
  assertNoUnknownQuery(context.url, new Set(["projectId", "projectVersion"]));
  const projectId = context.url.searchParams.get("projectId");
  const projectVersion = context.url.searchParams.get("projectVersion");
  assertCondition(
    projectId && projectVersion,
    400,
    "project_scope_required",
    "projectId and projectVersion are required",
  );
  sendJson(context.response, 200, {
    ok: true,
    records: context.store.listMemories(
      context.identity.owner,
      projectId,
      projectVersion,
    ),
  });
}

function upsertMemory(context, body) {
  validateBody(context.validators, "memoryUpsert", body);
  const record = context.store.upsertMemory({
    owner: context.identity.owner,
    projectId: body.projectId,
    projectVersion: body.projectVersion,
    memoryType: body.memoryType,
    content: body.content,
  });
  sendJson(context.response, 200, { ok: true, record });
}

function deleteMemory(context, body) {
  validateBody(context.validators, "memoryDelete", body);
  context.store.deleteMemory({
    owner: context.identity.owner,
    memoryId: body.memoryId,
  });
  sendJson(context.response, 200, { ok: true });
}

function getConsent(context) {
  assertNoUnknownQuery(context.url, new Set(["projectId"]));
  const projectId = context.url.searchParams.get("projectId") || "";
  sendJson(context.response, 200, {
    ok: true,
    record: context.store.getConsent(context.identity.owner, projectId),
  });
}

function updateConsent(context, body) {
  validateBody(context.validators, "consent", body);
  const record = context.store.updateConsent({
    owner: context.identity.owner,
    projectId: body.projectId || "",
    optimizationEnabled: body.optimizationEnabled,
  });
  sendJson(context.response, 200, { ok: true, record });
}

function runCleanup({ config, store, logger }) {
  const now = Date.now();
  const result = store.cleanup({
    retentionCutoff: new Date(
      now - config.retentionDays * 24 * 60 * 60 * 1000,
    ).toISOString(),
    optOutCutoff: new Date(
      now - config.optOutPurgeHours * 60 * 60 * 1000,
    ).toISOString(),
    now,
  });
  logger.info("service.cleanup.completed", result);
}
