import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes
} from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const ENVELOPE_VERSION = 1;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const AAD = Buffer.from("huimaomao:image-relay-secret:v1", "utf8");
const REDACTED = "[REDACTED]";
const SENSITIVE_KEY = /(?:^|[_-])(?:api[_-]?key|authorization|auth|bearer|cookie|credential|password|passphrase|secret|token|private[_-]?key|client[_-]?secret|ciphertext)(?:$|[_-])/i;

function invalidKey() {
  return new TypeError("Image relay master key must contain exactly 32 bytes");
}

function decodeBase64Strict(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized || normalized.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
    throw new TypeError(`${label} must be canonical base64`);
  }
  const decoded = Buffer.from(normalized, "base64");
  if (decoded.toString("base64") !== normalized) {
    throw new TypeError(`${label} must be canonical base64`);
  }
  return decoded;
}

export function parseImageRelayMasterKey(value) {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    const key = Buffer.from(value);
    if (key.length !== KEY_BYTES) throw invalidKey();
    return key;
  }
  if (typeof value !== "string" || value.length === 0) throw invalidKey();

  const trimmed = value.trim();
  let key;
  if (/^hex:/i.test(trimmed)) {
    const encoded = trimmed.slice(4);
    if (!/^[a-f0-9]{64}$/i.test(encoded)) throw invalidKey();
    key = Buffer.from(encoded, "hex");
  } else if (/^base64:/i.test(trimmed)) {
    try {
      key = decodeBase64Strict(trimmed.slice(7), "Image relay master key");
    } catch {
      throw invalidKey();
    }
  } else if (/^[a-f0-9]{64}$/i.test(trimmed)) {
    key = Buffer.from(trimmed, "hex");
  } else {
    try {
      const decoded = decodeBase64Strict(trimmed, "Image relay master key");
      key = decoded.length === KEY_BYTES ? decoded : Buffer.from(value, "utf8");
    } catch {
      key = Buffer.from(value, "utf8");
    }
  }
  if (key.length !== KEY_BYTES) throw invalidKey();
  return key;
}

export function encryptImageRelaySecret(plaintext, key) {
  if (typeof plaintext !== "string" || plaintext.length === 0) {
    throw new TypeError("Image relay secret must be a non-empty string");
  }
  const masterKey = parseImageRelayMasterKey(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, masterKey, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(AAD);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Object.freeze({
    version: ENVELOPE_VERSION,
    algorithm: ALGORITHM,
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64")
  });
}

export function decryptImageRelaySecret(envelope, key) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    throw new TypeError("Invalid image relay secret envelope");
  }
  if (envelope.version !== ENVELOPE_VERSION || envelope.algorithm !== ALGORITHM) {
    throw new TypeError("Unsupported image relay secret envelope");
  }
  const iv = decodeBase64Strict(envelope.iv, "Image relay secret iv");
  const ciphertext = decodeBase64Strict(envelope.ciphertext, "Image relay secret ciphertext");
  const authTag = decodeBase64Strict(envelope.authTag, "Image relay secret authTag");
  if (iv.length !== IV_BYTES || authTag.length !== TAG_BYTES || ciphertext.length === 0) {
    throw new TypeError("Invalid image relay secret envelope");
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, parseImageRelayMasterKey(key), iv, {
      authTagLength: TAG_BYTES
    });
    decipher.setAAD(AAD);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Image relay secret authentication failed");
  }
}

export function fingerprintImageRelaySecret(value) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError("Image relay secret fingerprint input must be a non-empty string");
  }
  return createHash("sha256")
    .update("huimaomao:image-relay-secret-fingerprint:v1\0", "utf8")
    .update(value, "utf8")
    .digest("hex");
}

function sanitizeString(value) {
  return value
    .replace(/\bBearer\s+[^\s,;]+/gi, `Bearer ${REDACTED}`)
    .replace(/\b(?:sk|rk|pk)-[A-Za-z0-9_-]{8,}\b/g, REDACTED)
    .replace(/([?&](?:api[_-]?key|key|token|secret|password)=)[^&#\s]*/gi, `$1${encodeURIComponent(REDACTED)}`)
    .replace(/:\/\/[^\s/@:]+:[^\s/@]+@/g, `://${REDACTED}@`)
    .replace(/((?:api[_-]?key|authorization|cookie|credential|password|secret|token)\s*[:=]\s*)[^\s,;]+/gi, `$1${REDACTED}`);
}

export function sanitizeImageRelayValue(value) {
  const seen = new WeakSet();
  const visit = (current, key = "") => {
    if (SENSITIVE_KEY.test(key)) return REDACTED;
    if (typeof current === "string") return sanitizeString(current);
    if (current === null || typeof current !== "object") return current;
    if (seen.has(current)) return "[Circular]";
    seen.add(current);
    if (Array.isArray(current)) return current.map((item) => visit(item));
    if (current instanceof Date) return current.toISOString();
    const sanitized = {};
    for (const [childKey, childValue] of Object.entries(current)) {
      sanitized[childKey] = visit(childValue, childKey);
    }
    return sanitized;
  };
  return visit(value);
}

export const parseMasterKey = parseImageRelayMasterKey;
export const encryptSecret = encryptImageRelaySecret;
export const decryptSecret = decryptImageRelaySecret;
export const fingerprintSecret = fingerprintImageRelaySecret;
export const sanitizeSensitiveFields = sanitizeImageRelayValue;
