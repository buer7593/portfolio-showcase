import { createHash } from "node:crypto";
import Ajv from "ajv";

import { createAgentNonceStore, verifyAgentRequest } from "./agent-internal-auth.js";
import { agentToolContract, publicAgentToolContracts } from "./agent-tool-contracts.js";

const MAX_INTERNAL_BODY_BYTES = 2 * 1024 * 1024;

function createAgentToolGateway({
  token,
  secret,
  execute,
  enabled = true,
  executionEnabled = false,
  paidEnabled = false,
  getExecutionPolicy = null,
  nonceStore = createAgentNonceStore()
} = {}) {
  if (typeof execute !== "function") throw new Error("Agent tool gateway requires an execute function");
  const ajv = new Ajv({ allErrors: true, strict: true });
  const argumentValidators = new Map(
    publicAgentToolContracts().map((contract) => [
      contract.id,
      ajv.compile(contract.inputSchema)
    ])
  );
  return {
    enabled: Boolean(enabled),
    executionEnabled: Boolean(executionEnabled),
    paidEnabled: Boolean(paidEnabled),
    contracts: publicAgentToolContracts(),
    async handle(req, res, url) {
      if (!this.enabled) return sendJson(res, 404, { error: "Agent is disabled" });
      if (req.method === "GET" && url.pathname === "/internal/agent-tools/v1/catalog") {
        const raw = Buffer.alloc(0);
        const auth = verifyAgentRequest(req, raw, { token, secret, nonceStore });
        return sendJson(res, 200, { version: 1, owner: auth.owner, tools: this.contracts });
      }
      if (req.method !== "POST" || url.pathname !== "/internal/agent-tools/v1/execute") {
        return sendJson(res, 404, { error: "Agent internal tool route does not exist" });
      }
      const raw = await readBody(req, MAX_INTERNAL_BODY_BYTES);
      const auth = verifyAgentRequest(req, raw, { token, secret, nonceStore });
      let body;
      try {
        body = JSON.parse(raw.toString("utf8"));
      } catch {
        return sendJson(res, 400, { error: "Agent tool request must be valid JSON" });
      }
      const toolId = String(body?.toolId || "").trim();
      const contract = agentToolContract(toolId);
      if (!contract) return sendJson(res, 404, { error: "Unknown Agent tool" });
      const argumentsValue = plainObject(body.arguments);
      const validateArguments = argumentValidators.get(toolId);
      if (!validateArguments(argumentsValue)) {
        return sendJson(res, 400, {
          error: "Agent tool arguments do not match the registered schema",
          code: "AGENT_INVALID_TOOL_ARGUMENTS",
          details: validateArguments.errors
        });
      }
      if (contract.adminOnly && auth.role !== "admin") return sendJson(res, 403, { error: "Admin permission required" });
      let executionEnabled = this.executionEnabled, paidEnabled = this.paidEnabled;
      if (contract.risk !== "read" && getExecutionPolicy) {
        try {
          const policy = await getExecutionPolicy();
          if (!Number.isSafeInteger(policy?.revision) || policy.revision < 1 || ["agentEnabled", "toolExecutionEnabled", "paidEnabled"].some(key => typeof policy?.switches?.[key] !== "boolean")) throw new Error("Invalid policy");
          executionEnabled = policy.switches.agentEnabled && policy.switches.toolExecutionEnabled;
          paidEnabled = executionEnabled && policy.switches.paidEnabled;
        } catch {
          return sendJson(res, 503, { error: "Agent runtime policy could not be verified", code: "AGENT_POLICY_UNAVAILABLE" });
        }
      }
      if (contract.risk !== "read" && !executionEnabled) {
        return sendJson(res, 503, { error: "Agent tool execution is disabled", code: "AGENT_READ_ONLY" });
      }
      if (contract.paid && !paidEnabled) {
        return sendJson(res, 503, { error: "Agent paid tools are disabled", code: "AGENT_PAID_DISABLED" });
      }
      if (contract.requiresConfirmation && !validApproval(body.approval, toolId, argumentsValue)) {
        return sendJson(res, 409, { error: "A matching Agent approval is required", code: "AGENT_APPROVAL_REQUIRED" });
      }
      try {
        const result = await execute({
          contract,
          arguments: argumentsValue,
          idempotencyKey: normalizeIdempotencyKey(body.idempotencyKey, contract.idempotent),
          approval: body.approval || null,
          owner: auth.owner,
          user: { username: auth.owner, role: auth.role, source: "agent" }
        });
        return sendJson(res, 200, {
          ok: true,
          toolId,
          toolVersion: contract.version,
          result
        });
      } catch (error) {
        const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
        return sendJson(res, statusCode, {
          ok: false,
          toolId,
          error: statusCode >= 500 ? "Agent tool execution failed" : String(error?.message || "Agent tool failed"),
          code: String(error?.code || "")
        });
      }
    }
  };
}

function validApproval(approval, toolId, args) {
  if (!approval || typeof approval !== "object" || Array.isArray(approval)) return false;
  if (approval.decision !== "approve" || approval.toolId !== toolId) return false;
  if (!/^[a-f0-9]{64}$/.test(String(approval.argumentsSha256 || ""))) return false;
  return String(approval.argumentsSha256) === sha256Json(plainObject(args));
}

function sha256Json(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function plainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function normalizeIdempotencyKey(value, required) {
  const key = String(value || "").trim();
  if (required && !/^[A-Za-z0-9._:-]{8,160}$/.test(key)) {
    const error = new Error("A valid idempotency key is required");
    error.statusCode = 400;
    throw error;
  }
  return key;
}

async function readBody(req, limitBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limitBytes) {
      const error = new Error("Agent internal request is too large");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function sendJson(res, statusCode, data) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

export {
  canonicalJson,
  createAgentToolGateway,
  sha256Json
};
