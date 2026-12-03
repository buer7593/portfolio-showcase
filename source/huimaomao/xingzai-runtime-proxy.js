import { createHash, createHmac, randomBytes } from "node:crypto";
import { Readable } from "node:stream";

const DEFAULT_RUNTIME_URL = "http://127.0.0.1:3017";
const DEFAULT_TIMEOUT_MS = 15 * 60_000;
const DEFAULT_STREAM_TIMEOUT_MS = 65 * 60_000;
const FORWARDED_REQUEST_HEADERS = new Set([
  "accept", "content-type", "if-match", "if-none-match", "last-event-id", "range"
]);
const FORWARDED_RESPONSE_HEADERS = new Set([
  "accept-ranges", "cache-control", "content-disposition", "content-length",
  "content-range", "content-type", "etag", "last-event-id", "retry-after",
  "x-accel-buffering"
]);

const MANAGED_IDENTITY_PATH = "/etc/grsai/agent-kernel-secrets.env";

async function createManagedXingzaiRuntimeProxy(options = {}) {
  const env = options.env || process.env;
  if (String(env.XINGZAI_RUNTIME_ENABLED ?? "1") === "0" || resolveBridgeSecret(env).length >= 32) {
    return createXingzaiRuntimeProxy(options);
  }
  try {
    // Use the same managed identity source as the backend EnvironmentFile.
    // Keep the derived bridge key local to this proxy, out of process.env.
    const readIdentity = options.readManagedIdentity || (async () => {
      const { readKernelSecrets } = await import("./scripts/agent-kernel-keyring.js");
      const managed = await readKernelSecrets(MANAGED_IDENTITY_PATH);
      return managed.values.AGENT_KERNEL_IDENTITY_SECRET;
    });
    const identity = await readIdentity(MANAGED_IDENTITY_PATH);
    if (typeof identity !== "string" || identity.length < 32) throw new Error("Invalid managed identity");
    return createXingzaiRuntimeProxy({ ...options, env: { ...env, HMM_AUTH_BRIDGE_SECRET: resolveBridgeSecret({ AGENT_KERNEL_IDENTITY_SECRET: identity }) } });
  } catch {
    options.logger?.warn?.({ event: "xingzai_bridge_configuration_unavailable", code: "MANAGED_IDENTITY_UNAVAILABLE" });
    return createXingzaiRuntimeProxy(options);
  }
}

function createXingzaiRuntimeProxy(options = {}) {
  const env = options.env || process.env;
  const enabled = String(env.XINGZAI_RUNTIME_ENABLED ?? "1") !== "0";
  const internalUrl = normalizeInternalUrl(env.XINGZAI_RUNTIME_URL || DEFAULT_RUNTIME_URL);
  const secret = resolveBridgeSecret(env);
  const fetchImpl = options.fetch || fetch;
  const clock = options.clock || Date.now;
  const nonce = options.nonce || (() => randomBytes(18).toString("base64url"));

  return {
    enabled,
    configured: enabled && Buffer.byteLength(secret, "utf8") >= 32,
    async handle(req, res, url, user = {}) {
      if (!enabled) return sendJson(res, 404, { error: "Xingzai runtime is disabled" });
      if (Buffer.byteLength(secret, "utf8") < 32) {
        return sendJson(res, 503, { error: "Xingzai runtime identity bridge is not configured" });
      }
      const targetPath = publicPathToInternal(url.pathname);
      if (!targetPath) return sendJson(res, 404, { error: "Xingzai runtime API does not exist" });
      const target = new URL(`${targetPath}${url.search || ""}`, `${internalUrl}/`);
      const headers = {};
      for (const [name, value] of Object.entries(req.headers || {})) {
        if (FORWARDED_REQUEST_HEADERS.has(name.toLowerCase()) && value !== undefined) {
          headers[name.toLowerCase()] = Array.isArray(value) ? value.join(", ") : String(value);
        }
      }
      Object.assign(headers, signHMMRequest({
        method: req.method,
        pathname: target.pathname,
        user,
        secret,
        timestamp: Math.floor(clock() / 1000),
        nonce: nonce()
      }));
      const stream = String(headers.accept || "").includes("text/event-stream");
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        stream ? DEFAULT_STREAM_TIMEOUT_MS : DEFAULT_TIMEOUT_MS
      );
      const abort = () => controller.abort();
      res.once("close", abort);
      const hasBody = !["GET", "HEAD"].includes(String(req.method || "GET").toUpperCase());
      try {
        const response = await fetchImpl(target, {
          method: req.method,
          headers,
          body: hasBody ? req : undefined,
          duplex: hasBody ? "half" : undefined,
          redirect: "manual",
          signal: controller.signal
        });
        res.statusCode = response.status;
        for (const [name, value] of response.headers) {
          if (FORWARDED_RESPONSE_HEADERS.has(name.toLowerCase())) res.setHeader(name, value);
        }
        if (stream) {
          res.setHeader("Cache-Control", "no-cache, no-store");
          res.setHeader("X-Accel-Buffering", "no");
        }
        if (!response.body || req.method === "HEAD") return res.end();
        await new Promise((resolve, reject) => {
          const responseStream = Readable.fromWeb(response.body);
          responseStream.once("error", reject);
          res.once("error", reject);
          res.once("finish", resolve);
          responseStream.pipe(res);
        });
      } catch (error) {
        if (res.headersSent) return res.destroy(error);
        return sendJson(res, 503, {
          error: error?.name === "AbortError"
            ? "Xingzai runtime request timed out"
            : "Xingzai runtime is unavailable"
        });
      } finally {
        clearTimeout(timer);
        res.off("close", abort);
      }
    }
  };
}

function resolveBridgeSecret(env) {
  const explicit = String(env.HMM_AUTH_BRIDGE_SECRET || "");
  if (Buffer.byteLength(explicit, "utf8") >= 32) return explicit;
  const root = String(env.AGENT_INTERNAL_SECRET || env.AGENT_KERNEL_IDENTITY_SECRET || "");
  if (Buffer.byteLength(root, "utf8") < 32) return "";
  return createHash("sha256").update(`xingzai-hmm-bridge-v1:${root}`, "utf8").digest("hex");
}

function publicPathToInternal(pathname) {
  const value = String(pathname || "");
  if (value === "/agent/api") return "/api";
  if (value.startsWith("/agent/api/")) return value.slice("/agent".length);
  return "";
}

function signHMMRequest({ method, pathname, user, secret, timestamp, nonce }) {
  const username = String(user?.username || "").trim();
  if (!username) throw new Error("Authenticated HMM user is required");
  const values = {
    userId: encodeURIComponent(String(user?.id || username)),
    account: encodeURIComponent(username),
    displayName: encodeURIComponent(String(user?.displayName || user?.name || username)),
    ownerId: encodeURIComponent(username),
    timestamp: String(timestamp),
    nonce: String(nonce)
  };
  const canonical = [
    "hmm-auth-v1", String(method || "GET").toUpperCase(), pathname,
    values.timestamp, values.nonce, values.userId, values.account,
    values.displayName, values.ownerId
  ].join("\n");
  const signature = createHmac("sha256", secret).update(canonical, "utf8").digest("hex");
  return {
    "x-hmm-user-id": values.userId,
    "x-hmm-account": values.account,
    "x-hmm-display-name": values.displayName,
    "x-hmm-owner-id": values.ownerId,
    "x-hmm-timestamp": values.timestamp,
    "x-hmm-nonce": values.nonce,
    "x-hmm-signature": signature
  };
}

function normalizeInternalUrl(value) {
  const parsed = new URL(String(value || DEFAULT_RUNTIME_URL));
  if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "3017") {
    throw new Error("XINGZAI_RUNTIME_URL must be http://127.0.0.1:3017");
  }
  parsed.pathname = "/";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/$/, "");
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}

export {
  createManagedXingzaiRuntimeProxy,
  createXingzaiRuntimeProxy,
  publicPathToInternal,
  resolveBridgeSecret,
  signHMMRequest
};
