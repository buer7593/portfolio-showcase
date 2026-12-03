import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes
} from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const DOMAIN = "drawcat:model-relay:v1";

function deriveDomainKey(secret) {
  if (typeof secret !== "string" || secret.length === 0) {
    throw new TypeError("Model relay secret must be a non-empty string");
  }
  return createHash("sha256").update(`${DOMAIN}\0`, "utf8").update(secret, "utf8").digest();
}

function decodeBase64(value, label) {
  if (typeof value !== "string" || !value || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new TypeError(`${label} must be canonical base64`);
  }
  const decoded = Buffer.from(value, "base64");
  if (decoded.toString("base64") !== value) throw new TypeError(`${label} must be canonical base64`);
  return decoded;
}

function assertEnvelope(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || value.version !== VERSION || value.algorithm !== ALGORITHM) {
    throw new TypeError("Invalid model relay secret envelope");
  }
  const iv = decodeBase64(value.iv, "Model relay secret iv");
  const ciphertext = decodeBase64(value.ciphertext, "Model relay secret ciphertext");
  const authTag = decodeBase64(value.authTag, "Model relay secret authTag");
  if (iv.length !== IV_BYTES || authTag.length !== TAG_BYTES || ciphertext.length === 0) {
    throw new TypeError("Invalid model relay secret envelope");
  }
  return { iv, ciphertext, authTag };
}

function encryptEnvelope(key, plaintext) {
  if (typeof plaintext !== "string" || plaintext.length === 0) {
    throw new TypeError("Model relay key must be a non-empty string");
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(DOMAIN, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Object.freeze({
    version: VERSION,
    algorithm: ALGORITHM,
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64")
  });
}

function decryptEnvelope(key, envelope) {
  const { iv, ciphertext, authTag } = assertEnvelope(envelope);
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(DOMAIN, "utf8"));
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Model relay secret authentication failed");
  }
}

function fingerprintSecret(value) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError("Model relay fingerprint input must be a non-empty string");
  }
  return createHash("sha256")
    .update("drawcat:model-relay:fingerprint:v1\0", "utf8")
    .update(value, "utf8")
    .digest("hex");
}

export function createModelRelayCrypto({ secret } = {}) {
  const key = deriveDomainKey(secret);
  return Object.freeze({
    encrypt: (plaintext) => encryptEnvelope(key, plaintext),
    decrypt: (envelope) => decryptEnvelope(key, envelope),
    fingerprint: fingerprintSecret
  });
}

export function sanitizeModelRelayConnection(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Model relay connection must be a plain object");
  }
  const {
    apiKey,
    apiKeyEnvelope,
    version,
    algorithm,
    iv,
    ciphertext,
    authTag,
    ...safe
  } = value;
  const fingerprint = typeof apiKey === "string" && apiKey.length > 0
    ? fingerprintSecret(apiKey)
    : typeof safe.apiKeyFingerprint === "string" ? safe.apiKeyFingerprint : undefined;
  if (fingerprint) safe.apiKeyFingerprint = fingerprint;
  return {
    ...safe,
    apiKeyConfigured: Boolean(apiKey || apiKeyEnvelope || safe.apiKeyConfigured)
  };
}
