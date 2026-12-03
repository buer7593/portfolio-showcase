import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const DEFAULT_SIGNATURE_TTL_SECONDS = 60;
const HEADER_NAMES = Object.freeze({
  token: "x-agent-token",
  owner: "x-agent-owner",
  role: "x-agent-role",
  timestamp: "x-agent-timestamp",
  nonce: "x-agent-nonce",
  bodySha256: "x-agent-body-sha256",
  signature: "x-agent-signature"
});

function agentBodySha256(body = "") {
  return createHash("sha256").update(Buffer.isBuffer(body) ? body : String(body)).digest("hex");
}

function agentSignatureCanonical({
  method,
  pathname,
  owner,
  role,
  timestamp,
  nonce,
  bodySha256
} = {}) {
  return [
    String(method || "GET").toUpperCase(),
    normalizePathname(pathname),
    normalizeOwner(owner),
    normalizeRole(role),
    String(timestamp || ""),
    normalizeNonce(nonce),
    normalizeSha256(bodySha256)
  ].join("\n");
}

function signAgentRequest({
  method,
  pathname,
  owner,
  role,
  body = "",
  token,
  secret,
  timestamp = Math.floor(Date.now() / 1000),
  nonce = randomBytes(18).toString("base64url")
} = {}) {
  const normalizedToken = requireSecret(token, "Agent internal token");
  const normalizedSecret = requireSecret(secret, "Agent owner secret");
  const bodySha256 = agentBodySha256(body);
  const values = {
    method,
    pathname,
    owner,
    role,
    timestamp,
    nonce,
    bodySha256
  };
  const signature = createHmac("sha256", normalizedSecret)
    .update(agentSignatureCanonical(values))
    .digest("hex");
  return {
    [HEADER_NAMES.token]: normalizedToken,
    [HEADER_NAMES.owner]: normalizeOwner(owner),
    [HEADER_NAMES.role]: normalizeRole(role),
    [HEADER_NAMES.timestamp]: String(timestamp),
    [HEADER_NAMES.nonce]: normalizeNonce(nonce),
    [HEADER_NAMES.bodySha256]: bodySha256,
    [HEADER_NAMES.signature]: signature
  };
}

function verifyAgentRequest(req, body = "", {
  token,
  secret,
  nonceStore,
  now = () => Date.now(),
  ttlSeconds = DEFAULT_SIGNATURE_TTL_SECONDS
} = {}) {
  if (!isLoopbackRequest(req)) throw agentAuthError(403, "Agent internal requests must use loopback");
  const headers = req?.headers || {};
  const suppliedToken = headerValue(headers, HEADER_NAMES.token);
  if (!safeEqual(suppliedToken, requireSecret(token, "Agent internal token"))) {
    throw agentAuthError(401, "Invalid agent internal token");
  }
  const owner = normalizeOwner(headerValue(headers, HEADER_NAMES.owner));
  const role = normalizeRole(headerValue(headers, HEADER_NAMES.role));
  const timestamp = Number(headerValue(headers, HEADER_NAMES.timestamp));
  const nonce = normalizeNonce(headerValue(headers, HEADER_NAMES.nonce));
  const bodySha256 = normalizeSha256(headerValue(headers, HEADER_NAMES.bodySha256));
  const signature = normalizeSha256(headerValue(headers, HEADER_NAMES.signature));
  const currentSeconds = Math.floor(Number(now()) / 1000);
  if (!Number.isSafeInteger(timestamp) || Math.abs(currentSeconds - timestamp) > Number(ttlSeconds || DEFAULT_SIGNATURE_TTL_SECONDS)) {
    throw agentAuthError(401, "Expired agent request signature");
  }
  const actualBodySha256 = agentBodySha256(body);
  if (!safeEqual(bodySha256, actualBodySha256)) throw agentAuthError(401, "Agent request body hash mismatch");
  const canonical = agentSignatureCanonical({
    method: req?.method,
    pathname: safeRequestPath(req?.url),
    owner,
    role,
    timestamp,
    nonce,
    bodySha256
  });
  const expected = createHmac("sha256", requireSecret(secret, "Agent owner secret"))
    .update(canonical)
    .digest("hex");
  if (!safeEqual(signature, expected)) throw agentAuthError(401, "Invalid agent request signature");
  if (nonceStore && !nonceStore.consume(nonce, timestamp)) {
    throw agentAuthError(409, "Agent request nonce was already used");
  }
  return { owner, role, timestamp, nonce, bodySha256 };
}

function createAgentNonceStore({
  ttlSeconds = DEFAULT_SIGNATURE_TTL_SECONDS * 2,
  now = () => Date.now()
} = {}) {
  const seen = new Map();
  return {
    consume(nonce, timestamp = Math.floor(now() / 1000)) {
      const currentSeconds = Math.floor(now() / 1000);
      for (const [key, expiresAt] of seen) {
        if (expiresAt <= currentSeconds) seen.delete(key);
      }
      const normalized = normalizeNonce(nonce);
      if (seen.has(normalized)) return false;
      seen.set(normalized, Math.max(currentSeconds, Number(timestamp) || currentSeconds) + Number(ttlSeconds));
      return true;
    },
    size() {
      return seen.size;
    }
  };
}

function isLoopbackRequest(req) {
  const address = String(req?.socket?.remoteAddress || "")
    .trim()
    .replace(/^\[|\]$/g, "")
    .replace(/^::ffff:/, "");
  return address === "127.0.0.1" || address === "::1";
}

function safeRequestPath(value) {
  try {
    return new URL(String(value || "/"), "http://127.0.0.1").pathname;
  } catch {
    return "/";
  }
}

function normalizePathname(value) {
  const pathname = safeRequestPath(value);
  if (!pathname.startsWith("/")) throw agentAuthError(400, "Invalid agent request path");
  return pathname;
}

function normalizeOwner(value) {
  const owner = String(value || "").trim();
  if (!owner || owner.length > 80 || /[\u0000-\u001f\u007f]/.test(owner)) {
    throw agentAuthError(400, "Invalid agent owner");
  }
  return owner;
}

function normalizeRole(value) {
  return String(value || "").trim() === "admin" ? "admin" : "user";
}

function normalizeNonce(value) {
  const nonce = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{16,96}$/.test(nonce)) throw agentAuthError(400, "Invalid agent nonce");
  return nonce;
}

function normalizeSha256(value) {
  const digest = String(value || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(digest)) throw agentAuthError(400, "Invalid agent SHA-256 value");
  return digest;
}

function requireSecret(value, label) {
  const secret = String(value || "").trim();
  if (secret.length < 24) throw new Error(`${label} must contain at least 24 characters`);
  return secret;
}

function headerValue(headers, name) {
  const value = headers?.[name];
  return Array.isArray(value) ? String(value[0] || "") : String(value || "");
}

function safeEqual(left, right) {
  const first = Buffer.from(String(left || ""));
  const second = Buffer.from(String(right || ""));
  return first.length === second.length && timingSafeEqual(first, second);
}

const RUNTIME_POLICY_FIELDS = Object.freeze(["agentEnabled", "toolExecutionEnabled", "paidEnabled", "skillLearningEnabled", "proactiveEnabled"]);

function runtimePolicySignature(policy, nonce, secret) {
  if (!policy || Object.keys(policy).sort().join(",") !== "revision,switches" || !Number.isSafeInteger(policy.revision) || policy.revision < 1
      || !policy.switches || Object.keys(policy.switches).sort().join(",") !== [...RUNTIME_POLICY_FIELDS].sort().join(",")
      || RUNTIME_POLICY_FIELDS.some(key => typeof policy.switches[key] !== "boolean") || !/^[A-Za-z0-9_-]{16,96}$/.test(String(nonce))) {
    throw agentAuthError(503, "Agent runtime policy is invalid");
  }
  const normalized = JSON.stringify({ revision: policy.revision, switches: Object.fromEntries(RUNTIME_POLICY_FIELDS.map(key => [key, policy.switches[key]])) });
  return createHmac("sha256", requireSecret(secret, "Agent owner secret"))
    .update(`agent-runtime-policy-response-v1\n${nonce}\n${agentBodySha256(normalized)}`).digest("hex");
}

function verifyRuntimePolicyResponse(value, nonce, secret) {
  if (value?.ok !== true || value.nonce !== nonce || !safeEqual(value.signature, runtimePolicySignature(value.policy, nonce, secret))) {
    throw agentAuthError(503, "Agent runtime policy could not be verified");
  }
  return value.policy;
}

function agentAuthError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export {
  DEFAULT_SIGNATURE_TTL_SECONDS,
  HEADER_NAMES,
  agentBodySha256,
  agentSignatureCanonical,
  createAgentNonceStore,
  isLoopbackRequest,
  signAgentRequest,
  RUNTIME_POLICY_FIELDS,
  runtimePolicySignature,
  verifyRuntimePolicyResponse,
  verifyAgentRequest
};
