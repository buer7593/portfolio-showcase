// Native access.Change / Limit contracts aligned with Magpie 0.1.3771.
// This module plans requests only; the desktop page is not enabled by importing it.
export class CallerContractError extends Error {
  constructor(code = "INVALID_DRAFT") { super("Caller-key operation does not satisfy the native contract."); this.code = code; }
}
const fail = (code) => { throw new CallerContractError(code); };
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fields = (value, allowed) => {
  if (!object(value) || Object.keys(value).some(k => !allowed.includes(k))) fail();
};
const flag = (value, key) => {
  if (own(value, key) && typeof value[key] !== "boolean") fail();
  return value[key] || false;
};
const id = value => {
  if (typeof value !== "string" || !value || value.length > 300 || /[\x00-\x20\x7f]/.test(value)) fail();
  return value;
};
const text = value => typeof value === "string" ? value : "";
const name = value => {
  if (typeof value !== "string") fail();
  const out = value.trim();
  if (!out || [...out].length > 120) fail();
  return out;
};

function scope(value) {
  if (!Array.isArray(value)) fail();
  const out = [], seen = new Set();
  for (const entry of value) {
    if (typeof entry !== "string") fail();
    const next = entry.trim();
    if (!next || seen.has(next.toLowerCase())) continue;
    const pattern = /^re:./i.test(next);
    if ((!pattern && (!next.includes("/") || next.startsWith("/") || next.endsWith("/"))) ||
      new TextEncoder().encode(next).length > 300) fail();
    seen.add(next.toLowerCase()); out.push(next);
  }
  if (out.length > 500) fail();
  return out;
}

function accountScope(value) {
  if (!Array.isArray(value)) fail();
  const out = [], seen = new Set();
  for (const entry of value) {
    if (typeof entry !== "string") fail();
    const next = entry.trim();
    if (!next || seen.has(next.toLowerCase())) continue;
    if (/^!?@[^/\\\s]+$/.test(next)) {
      seen.add(next.toLowerCase()); out.push(next); continue;
    }
    const body = next.replace("/!", "/");
    if (!body.includes("/") || body.startsWith("/") || body.endsWith("/") ||
      new TextEncoder().encode(next).length > 300) fail();
    seen.add(next.toLowerCase()); out.push(next);
  }
  if (out.length > 500) fail();
  return out;
}

function aliases(value) {
  if (!object(value) || Object.keys(value).length > 200) fail();
  const out = {}, seen = new Set();
  for (const [rawName, rawTarget] of Object.entries(value)) {
    const name = rawName.trim(), target = rawTarget.trim();
    if (!name && !target) continue;
    if (!name || !target || [...name].length > 120 || /[\s*\u0000-\u001f\u007f]/u.test(name) ||
      /^re:./i.test(name) || !target.includes("/") || target.startsWith("/") || target.endsWith("/") ||
      target.includes("*") || /^re:./i.test(target) || target.length > 300 ||
      name.toLowerCase() === target.toLowerCase() || seen.has(name.toLowerCase())) fail();
    seen.add(name.toLowerCase()); out[name] = target;
  }
  return Object.keys(out).length ? out : null;
}

function mcpScope(value) {
  if (!Array.isArray(value)) fail();
  const out = [], seen = new Set();
  for (const entry of value) {
    if (typeof entry !== "string") fail();
    const next = entry.trim();
    if (!next || seen.has(next.toLowerCase())) continue;
    if (next !== "-" && (!/^[A-Za-z0-9][A-Za-z0-9_-]*(?:\/[A-Za-z0-9_.-]+)?$/.test(next) ||
      new TextEncoder().encode(next).length > 300)) fail();
    seen.add(next.toLowerCase()); out.push(next);
  }
  if (out.includes("-") && out.length > 1) fail();
  return out;
}

function limit(value, reading = false) {
  if (value === null || value === undefined) return null;
  fields(value, ["period", "days", "hours", "tokens", "cost", "cacheReads", "models", ...(reading ? ["since"] : [])]);
  if (own(value, "period") && typeof value.period !== "string") fail();
  for (const field of ["days", "hours"]) if (own(value, field) && !Number.isInteger(value[field])) fail();
  const tokens = value.tokens ?? 0, cost = value.cost ?? 0;
  if (!Number.isSafeInteger(tokens) || tokens < 0 || typeof cost !== "number" || !Number.isFinite(cost)
    || cost < 0 || cost > Number.MAX_SAFE_INTEGER / 1e4) fail();
  const cacheReads = flag(value, "cacheReads");
  if (!tokens && !cost) return null;
  const period = value.period || "day";
  if (!["day", "week", "month", "days", "hours", "total"].includes(period)) fail();
  const days = period === "days" ? value.days : 0, hours = period === "hours" ? value.hours : 0;
  if (period === "days" && (!Number.isInteger(days) || days < 1 || days > 3650)) fail();
  if (period === "hours" && (!Number.isInteger(hours) || hours < 1 || hours > 8760)) fail();
  const models = scope(value.models ?? []);
  if (models.length > 50) fail();
  return { period, days, hours, tokens, cost: Math.round(cost * 1e4) / 1e4, cacheReads, ...(models.length ? { models } : {}) };
}

function expiry(value) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) fail("REQUEST_FAILED");
  return value;
}

export function parseNativeCallerData(data) {
  if (!object(data) || !Array.isArray(data.keys)) fail("REQUEST_FAILED");
  const ids = new Set();
  const keys = data.keys.map(key => {
    if (!object(key) || typeof key.name !== "string" || (own(key, "secret") && key.secret !== "")) fail("REQUEST_FAILED");
    const keyID = id(key.id);
    if (ids.has(keyID)) fail("REQUEST_FAILED");
    ids.add(keyID);
    if (key.moreLimits !== undefined && !Array.isArray(key.moreLimits)) fail("REQUEST_FAILED");
    const limits = [key.limit, ...(key.moreLimits || [])].map(v => limit(v, true)).filter(Boolean);
    if (limits.length > 5) fail("REQUEST_FAILED");
    const maxConcurrency = key.maxConcurrency ?? 0;
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 0 || maxConcurrency > 1000) fail("REQUEST_FAILED");
    const serviceTier = key.serviceTier ?? "";
    if (!["", "default", "priority", "ultrafast"].includes(serviceTier)) fail("REQUEST_FAILED");
    return { id: keyID, name: key.name, masked: text(key.masked), off: flag(key, "off"), lan: flag(key, "lan"),
      readOnly: flag(key, "readOnly"), browser: flag(key, "browser"), quotas: flag(key, "quotas"),
      expires: expiry(key.expires),
      maxConcurrency, serviceTier, aliases: aliases(key.aliases || {}),
      models: scope(key.models ?? []), accounts: accountScope(key.accounts ?? []), mcp: mcpScope(key.mcp ?? []), limits };
  });
  return { keys };
}

const ACTION_FIELDS = {
  "add-key": ["name", "secret"], "rename-key": ["key", "name"],
  "on-key": ["key"], "off-key": ["key"], "remove-key": ["key"], "rotate-key": ["key"], "copy-key": ["key"],
  "models-key": ["key", "models"], "aliases-key": ["key", "aliases"],
  "accounts-key": ["key", "accounts"], "mcp-key": ["key", "mcp"], "quotas-key": ["key", "quotas"],
  "access-key": ["key", "readOnly"], "concurrency-key": ["key", "maxConcurrency"],
  "tier-key": ["key", "serviceTier"], "move-key": ["key", "index"],
  "limit-key": ["key", "limit", "index"], "reset-limit-key": ["key", "index"],
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sameScope = (a, b) => same(a.map(v => v.toLowerCase()).sort(), b.map(v => v.toLowerCase()).sort());
const sameMap = (a, b) => same(Object.entries(a || {}).sort(), Object.entries(b || {}).sort());
const windowOf = l => `${l.period}:${l.days}:${l.hours}`;

export function nativeCallerOperation(action, input, data, { explicitSecretRead = false } = {}) {
  if (!own(ACTION_FIELDS, action) || (action === "copy-key" && explicitSecretRead !== true)) fail("ACTION_NOT_SHARED");
  fields(input, ACTION_FIELDS[action]);
  const snapshot = parseNativeCallerData(data);
  const key = action === "add-key" ? null : snapshot.keys.find(k => k.id === id(input.key));
  if (action !== "add-key" && !key) fail("INVALID_DRAFT");
  const body = key ? { key: key.id } : {};
  const intent = { action, ...(key ? { id: key.id } : {}) };
  if (action === "add-key" || action === "rename-key") {
    body.name = name(input.name); intent.name = body.name;
  }
  if (action === "add-key") {
    if (own(input, "secret") && typeof input.secret !== "string") fail();
    if (input.secret) {
      const secret = input.secret.trim();
      if (secret.length < 8 || secret.length > 256 || /[^\x21-\x7e]/.test(secret) || secret.startsWith("sk-magpie-")) fail();
      body.secret = secret;
    }
    intent.previousIDs = snapshot.keys.map(k => k.id);
  }
  if (action === "on-key" || action === "off-key") intent.off = action === "off-key";
  if (action === "quotas-key") {
    if (typeof input.quotas !== "boolean") fail();
    body.quotas = input.quotas; intent.quotas = body.quotas;
  }
  if (action === "access-key") {
    if (typeof input.readOnly !== "boolean") fail();
    body.readOnly = input.readOnly; intent.readOnly = body.readOnly;
  }
  if (action === "concurrency-key") {
    if (!Number.isInteger(input.maxConcurrency) || input.maxConcurrency < 0 || input.maxConcurrency > 1000) fail();
    body.maxConcurrency = input.maxConcurrency; intent.maxConcurrency = body.maxConcurrency;
  }
  if (action === "tier-key") {
    if (!["", "default", "priority", "ultrafast"].includes(input.serviceTier)) fail();
    body.serviceTier = input.serviceTier; intent.serviceTier = body.serviceTier;
  }
  for (const field of ["models", "accounts"]) if (action === field + "-key") {
    body[field] = field === "accounts" ? accountScope(input[field]) : scope(input[field]);
    intent[field] = [...body[field]];
  }
  if (action === "aliases-key") {
    body.aliases = aliases(input.aliases || {}) || {};
    intent.aliases = { ...body.aliases };
  }
  if (action === "mcp-key") {
    body.mcp = mcpScope(input.mcp);
    intent.mcp = [...body.mcp];
  }
  if (action === "move-key") {
    if (!Number.isInteger(input.index) || input.index < 0 || input.index >= snapshot.keys.length) fail();
    body.index = input.index; intent.index = body.index;
  }
  if (action === "limit-key" || action === "reset-limit-key") {
    const count = key.limits.length;
    if (own(input, "index")) {
      if (!Number.isInteger(input.index) || input.index < 0 || input.index > count
        || (action === "reset-limit-key" && input.index === count)) fail();
      body.index = input.index;
    }
    if (action === "reset-limit-key" && count === 0) fail();
    if (action === "limit-key") {
      if (!own(input, "limit")) fail();
      body.limit = limit(input.limit);
      const next = key.limits.slice();
      if (!own(body, "index")) next.splice(0, next.length, ...(body.limit ? [body.limit] : []));
      else if (body.limit) next.splice(body.index, body.index === count ? 0 : 1, body.limit);
      else {
        if (body.index === count) fail();
        next.splice(body.index, 1);
      }
      if (next.length > 5 || new Set(next.map(windowOf)).size !== next.length) fail();
      intent.limits = next;
    }
  }
  const destructive = ["remove-key", "rotate-key", "reset-limit-key", "copy-key"].includes(action);
  return { path: "/api/caller-keys/" + action, body, intent,
    confirmation: destructive ? { action, name: key.name, affectsLegacyMirror: key.lan && ["rotate-key", "remove-key"].includes(action) } : null };
}

// Native models-key and accounts-key are separate writes. Consumers must stop on
// any failure/unknown result and may never label this plan an atomic transaction.
export function nativeCallerScopePlan(input, data) {
  fields(input, ["key", "models", "accounts"]);
  const snapshot = parseNativeCallerData(data), key = snapshot.keys.find(k => k.id === id(input.key));
  if (!key) fail();
  const models = scope(input.models), accounts = scope(input.accounts);
  const steps = [];
  if (!sameScope(models, key.models)) steps.push(nativeCallerOperation("models-key", { key: key.id, models }, data));
  if (!sameScope(accounts, key.accounts)) steps.push(nativeCallerOperation("accounts-key", { key: key.id, accounts }, data));
  return { steps, atomic: false, stopOnFailure: true, automaticRetry: false,
    intent: { action: "scopes-key", id: key.id, models, accounts } };
}

export function nativeCallerReadback(intent, data) {
  const result = { state: "unverifiable", fields: {}, successProven: false, automaticRetry: false };
  try {
    const snapshot = parseNativeCallerData(data);
    if (!intent || ![...Object.keys(ACTION_FIELDS), "scopes-key"].includes(intent.action)) return result;
    const key = snapshot.keys.find(k => k.id === intent.id);
    if (intent.action === "add-key") {
      if (!Array.isArray(intent.previousIDs)) return result;
      const matching = snapshot.keys.filter(k => !intent.previousIDs.includes(k.id) && k.name === intent.name);
      return { ...result, state: matching.length === 1 ? "present-not-proof" : matching.length > 1 ? "ambiguous" : "absent" };
    }
    if (intent.action === "remove-key") return { ...result, state: key ? "present" : "absent" };
    if (!key) return { ...result, state: "absent" };
    for (const field of ["name", "off", "readOnly", "maxConcurrency", "serviceTier", "quotas", "models", "aliases", "accounts", "mcp", "limits"]) {
      if (!own(intent, field)) continue;
      result.fields[field] = ["models", "accounts", "mcp"].includes(field)
        ? sameScope(key[field], intent[field])
        : field === "aliases" ? sameMap(key[field], intent[field])
          : same(key[field], intent[field]);
    }
    if (own(intent, "index")) {
      result.fields.index = snapshot.keys.findIndex(k => k.id === key.id) === intent.index;
    }
    if (Object.keys(result.fields).length) result.state = Object.values(result.fields).every(Boolean) ? "matches" : "differs";
    return result;
  } catch { return { ...result, state: "invalid" }; }
}
