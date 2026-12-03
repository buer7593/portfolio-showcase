import { isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";

const MODEL_KEYS = Object.freeze(["nano_banana_pro", "nano_banana_2", "gpt_image_2"]);
const PROFILE_KEYS = Object.freeze([
  "protocolId",
  "displayName",
  "baseUrl",
  "enabled",
  "modelMap",
  "apiKeyConfigured"
]);
const CLIPROXY_BASE_URLS = new Set(["http://127.0.0.1:8317/v1", "http://127.0.0.1:8787/v1"]);

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

const REGISTRY = deepFreeze({
  laozhang_compatible: {
    id: "laozhang_compatible",
    label: "老张兼容协议",
    modelMap: {
      nano_banana_pro: "gemini-3-pro-image",
      nano_banana_2: "gemini-3.1-flash-image",
      gpt_image_2: "gpt-image-2-vip"
    },
    capabilities: {
      nano_banana_pro: ["generation", "edit"],
      nano_banana_2: ["generation", "edit"],
      gpt_image_2: ["generation", "edit", "mask_edit"]
    },
    transports: {
      nano_banana_pro: "gemini_generate_content",
      nano_banana_2: "gemini_generate_content",
      gpt_image_2: "openai_images"
    }
  },
  openai_compatible: {
    id: "openai_compatible",
    label: "OpenAI 兼容协议",
    modelMap: {
      nano_banana_pro: "nano-banana-pro",
      nano_banana_2: "nano-banana-2",
      gpt_image_2: "gpt-image-2"
    },
    capabilities: {
      nano_banana_pro: ["generation", "edit"],
      nano_banana_2: ["generation", "edit"],
      gpt_image_2: ["generation", "edit", "mask_edit"]
    },
    transports: {
      nano_banana_pro: "openai_images",
      nano_banana_2: "openai_images",
      gpt_image_2: "openai_images"
    }
  },
  grsai_compatible: {
    id: "grsai_compatible",
    label: "GRSAI 兼容协议",
    modelMap: {
      nano_banana_pro: "nano-banana-pro-4k-vip",
      nano_banana_2: "nano-banana-2-4k-cl",
      gpt_image_2: "gpt-image-2"
    },
    capabilities: {
      nano_banana_pro: ["generation", "edit"],
      nano_banana_2: ["generation", "edit"],
      gpt_image_2: ["generation", "edit"]
    },
    transports: {
      nano_banana_pro: "grsai_async",
      nano_banana_2: "grsai_async",
      gpt_image_2: "grsai_async"
    }
  }
});

export const IMAGE_RELAY_PROTOCOL_IDS = Object.freeze(Object.keys(REGISTRY));

function clone(value) {
  return structuredClone(value);
}

export function listImageRelayProtocols() {
  return IMAGE_RELAY_PROTOCOL_IDS.map((id) => clone(REGISTRY[id]));
}

export function getImageRelayProtocol(id) {
  const protocol = REGISTRY[String(id || "").trim()];
  return protocol ? clone(protocol) : null;
}

function assertPlainObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(`${label} must be a plain object`);
  }
}

function assertExactKeys(value, allowed, label) {
  const extras = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extras.length) throw new TypeError(`${label} contains forbidden field: ${extras.join(", ")}`);
}

function isPrivateOrReservedIpv4(address) {
  const [a, b, c] = address.split(".").map(Number);
  return a === 0
    || a === 10
    || a === 127
    || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && c === 0)
    || (a === 192 && b === 0 && c === 2)
    || (a === 192 && b === 88 && c === 99)
    || (a === 198 && (b === 18 || b === 19))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113);
}

function expandedIpv6(address) {
  const lower = address.toLowerCase().split("%")[0];
  if (lower.includes(".")) {
    const index = lower.lastIndexOf(":");
    const ipv4 = lower.slice(index + 1);
    if (isIP(ipv4) === 4) return { embeddedIpv4: ipv4 };
  }
  const [head, tail = ""] = lower.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  if (left.length + right.length > 8) return null;
  return [...left, ...Array(8 - left.length - right.length).fill("0"), ...right]
    .map((part) => part.padStart(4, "0"));
}

function isPrivateOrReservedAddress(address) {
  const normalized = String(address || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  const family = isIP(normalized);
  if (family === 4) return isPrivateOrReservedIpv4(normalized);
  if (family !== 6) return true;
  const expanded = expandedIpv6(normalized);
  if (!expanded) return true;
  if (expanded.embeddedIpv4) return isPrivateOrReservedIpv4(expanded.embeddedIpv4);
  if (
    expanded.slice(0, 5).every((part) => part === "0000")
    && ["0000", "ffff"].includes(expanded[5])
  ) {
    const high = Number.parseInt(expanded[6], 16);
    const low = Number.parseInt(expanded[7], 16);
    return isPrivateOrReservedIpv4([
      high >>> 8,
      high & 0xff,
      low >>> 8,
      low & 0xff
    ].join("."));
  }
  const first = Number.parseInt(expanded[0], 16);
  const allZeroExceptLast = expanded.slice(0, 7).every((part) => part === "0000");
  return expanded.every((part) => part === "0000")
    || (allZeroExceptLast && expanded[7] === "0001")
    || (first & 0xfe00) === 0xfc00
    || (first & 0xffc0) === 0xfe80
    || (first & 0xff00) === 0xff00
    || expanded.slice(0, 2).join(":") === "2001:0db8";
}

function normalizeBaseUrlSyntax(value, protocolId) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError("baseUrl is required");
  const raw = value.trim();
  if (/[\\\u0000-\u001f\u007f]/.test(raw) || /%(?:2e|2f|5c)/i.test(raw)) {
    throw new TypeError("baseUrl contains unsafe path encoding");
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new TypeError("baseUrl must be an absolute URL");
  }
  if (parsed.username || parsed.password) throw new TypeError("baseUrl must not contain credentials");
  if (parsed.search) throw new TypeError("baseUrl must not contain a query string");
  if (parsed.hash) throw new TypeError("baseUrl must not contain a fragment");

  const normalizedPath = parsed.pathname.replace(/\/+$/, "") || "";
  const normalized = `${parsed.origin}${normalizedPath}`;
  if (CLIPROXY_BASE_URLS.has(normalized)) {
    if (protocolId !== "openai_compatible") {
      throw new TypeError("CLIProxy loopback is only allowed for openai_compatible");
    }
    return { baseUrl: normalized, hostname: parsed.hostname, loopback: true };
  }
  if (parsed.protocol !== "https:") throw new TypeError("baseUrl must use public HTTPS");
  if (parsed.port && parsed.port !== "443") throw new TypeError("baseUrl uses a forbidden port");
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new TypeError("baseUrl must use a public hostname");
  }
  if (isIP(hostname) && isPrivateOrReservedAddress(hostname)) {
    throw new TypeError("baseUrl must not target a private or reserved address");
  }
  return { baseUrl: normalized, hostname, loopback: false };
}

async function assertPublicResolution(hostname, lookup) {
  let result;
  try {
    result = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new TypeError("baseUrl hostname could not be resolved");
  }
  const entries = (Array.isArray(result) ? result : [result])
    .map((item) => typeof item === "string" ? item : item?.address)
    .filter(Boolean);
  if (!entries.length) throw new TypeError("baseUrl hostname could not be resolved");
  if (entries.some(isPrivateOrReservedAddress)) {
    throw new TypeError("baseUrl hostname resolves to a private or reserved address");
  }
}

export async function validateImageRelayProfile(input, { lookup = dnsLookup, validateModelMap = true } = {}) {
  assertPlainObject(input, "Image relay profile");
  assertExactKeys(input, PROFILE_KEYS, "Image relay profile");
  const protocolId = String(input.protocolId || "").trim();
  const protocol = REGISTRY[protocolId];
  if (!protocol) throw new TypeError("Unsupported image relay protocol");
  const displayName = String(input.displayName || "").trim();
  if (!displayName || displayName.length > 80 || /[\u0000-\u001f\u007f]/.test(displayName)) {
    throw new TypeError("displayName must contain 1 to 80 printable characters");
  }
  if (typeof input.enabled !== "boolean") throw new TypeError("enabled must be boolean");
  if (typeof input.apiKeyConfigured !== "boolean") throw new TypeError("apiKeyConfigured must be boolean");
  assertPlainObject(input.modelMap, "modelMap");
  if (validateModelMap) assertExactKeys(input.modelMap, MODEL_KEYS, "modelMap");
  for (const modelKey of validateModelMap ? MODEL_KEYS : []) {
    const providerModel = input.modelMap[modelKey];
    if (
      typeof providerModel !== "string"
      || providerModel.length < 1
      || providerModel.length > 120
      || providerModel.trim() !== providerModel
      || /[\u0000-\u001f\u007f]/.test(providerModel)
    ) {
      throw new TypeError(`modelMap.${modelKey} must contain 1 to 120 printable characters`);
    }
  }
  const target = normalizeBaseUrlSyntax(input.baseUrl, protocolId);
  if (!target.loopback && !isIP(target.hostname)) await assertPublicResolution(target.hostname, lookup);
  return {
    protocolId,
    displayName,
    baseUrl: target.baseUrl,
    enabled: input.enabled,
    modelMap: clone(input.modelMap),
    apiKeyConfigured: input.apiKeyConfigured
  };
}
