import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { HttpError } from "./errors.js";

export const AGENT_HEADERS = Object.freeze({
  token: "x-agent-token",
  owner: "x-agent-owner",
  role: "x-agent-role",
  timestamp: "x-agent-timestamp",
  nonce: "x-agent-nonce",
  bodySha256: "x-agent-body-sha256",
  signature: "x-agent-signature",
});

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const pairs = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${pairs.join(",")}}`;
  }
  return JSON.stringify(value);
}

export function hashCanonicalJson(value) {
  return sha256(canonicalJson(value));
}

export function createCanonicalRequest({
  method,
  pathname,
  owner,
  role,
  timestamp,
  nonce,
  bodySha256,
}) {
  return [
    method.toUpperCase(),
    pathname,
    owner,
    role,
    String(timestamp),
    nonce,
    bodySha256,
  ].join("\n");
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}

export function signRequest(fields, secret) {
  return createHmac("sha256", secret)
    .update(createCanonicalRequest(fields))
    .digest("hex");
}

export function createSignedHeaders({
  method,
  pathname,
  owner,
  role,
  rawBody,
  serviceToken,
  hmacSecret,
  now = Date.now(),
  nonce = randomBytes(18).toString("base64url"),
}) {
  const timestamp = Math.floor(now / 1000).toString();
  const bodySha256 = sha256(rawBody);
  const signature = signRequest(
    { method, pathname, owner, role, timestamp, nonce, bodySha256 },
    hmacSecret,
  );
  return {
    [AGENT_HEADERS.token]: serviceToken,
    [AGENT_HEADERS.owner]: owner,
    [AGENT_HEADERS.role]: role,
    [AGENT_HEADERS.timestamp]: timestamp,
    [AGENT_HEADERS.nonce]: nonce,
    [AGENT_HEADERS.bodySha256]: bodySha256,
    [AGENT_HEADERS.signature]: signature,
  };
}

export function isLoopbackAddress(address) {
  return (
    address === "127.0.0.1" ||
    address === "::1" ||
    address === "::ffff:127.0.0.1"
  );
}

function requireHeader(headers, name) {
  const value = headers[name];
  if (typeof value !== "string" || !value) {
    throw new HttpError(401, "missing_signature_header", `Missing ${name}`);
  }
  return value;
}

function assertSignedIdentity({ owner, role, nonce, bodySha256, signature }) {
  if (owner.length > 200 || /[\r\n\0]/u.test(owner)) {
    throw new HttpError(401, "invalid_owner", "Invalid signed owner");
  }
  if (!["user", "admin"].includes(role)) {
    throw new HttpError(403, "invalid_role", "Invalid signed role");
  }
  if (nonce.length > 200 || !/^[A-Za-z0-9_-]+$/u.test(nonce)) {
    throw new HttpError(401, "invalid_nonce", "Invalid request nonce");
  }
  if (!/^[a-f0-9]{64}$/u.test(bodySha256)) {
    throw new HttpError(401, "invalid_body_hash", "Invalid body hash");
  }
  if (!/^[a-f0-9]{64}$/u.test(signature)) {
    throw new HttpError(401, "invalid_signature", "Invalid signature");
  }
}

export function verifySignedRequest({
  method,
  pathname,
  headers,
  rawBody,
  config,
  store,
  now = Date.now(),
}) {
  const token = requireHeader(headers, AGENT_HEADERS.token);
  if (!safeEqual(token, config.serviceToken)) {
    throw new HttpError(401, "invalid_service_token", "Invalid service token");
  }

  const owner = requireHeader(headers, AGENT_HEADERS.owner);
  const role = requireHeader(headers, AGENT_HEADERS.role);
  const timestamp = requireHeader(headers, AGENT_HEADERS.timestamp);
  const nonce = requireHeader(headers, AGENT_HEADERS.nonce);
  const suppliedHash = requireHeader(headers, AGENT_HEADERS.bodySha256);
  const suppliedSignature = requireHeader(headers, AGENT_HEADERS.signature);
  assertSignedIdentity({
    owner,
    role,
    nonce,
    bodySha256: suppliedHash,
    signature: suppliedSignature,
  });
  const requestTime = Number(timestamp) * 1000;

  if (
    !Number.isFinite(requestTime) ||
    Math.abs(now - requestTime) > config.signatureTtlSeconds * 1000
  ) {
    throw new HttpError(401, "expired_signature", "Signature is expired");
  }
  const actualHash = sha256(rawBody);
  if (!safeEqual(actualHash, suppliedHash)) {
    throw new HttpError(401, "body_hash_mismatch", "Body hash mismatch");
  }

  const expectedSignature = signRequest(
    {
      method,
      pathname,
      owner,
      role,
      timestamp,
      nonce,
      bodySha256: suppliedHash,
    },
    config.hmacSecret,
  );
  if (!safeEqual(expectedSignature, suppliedSignature)) {
    throw new HttpError(401, "invalid_signature", "Invalid signature");
  }

  store.claimNonce({ nonce, owner, expiresAt: requestTime + 120_000 });
  return { owner, role };
}
