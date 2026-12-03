import { Readable } from "node:stream";
import { spawn } from "node:child_process";

import { createAgentNonceStore, isLoopbackRequest, signAgentRequest, verifyAgentRequest, verifyRuntimePolicyResponse } from "./agent-internal-auth.js";

const DEFAULT_AGENT_INTERNAL_URL = "http://127.0.0.1:3013";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_STREAM_TIMEOUT_MS = 65 * 60_000;
const MAX_PROXY_BODY_BYTES = 2 * 1024 * 1024;
const FORWARDED_RESPONSE_HEADERS = new Set([
  "cache-control",
  "content-type",
  "etag",
  "last-event-id",
  "retry-after",
  "x-accel-buffering"
]);

function createAgentServiceProxy(options = {}) {
  const env = options.env || process.env;
  const enabled = String(env.AGENT_ENABLED ?? "1") !== "0";
  const internalUrl = normalizeInternalUrl(env.AGENT_INTERNAL_URL || DEFAULT_AGENT_INTERNAL_URL);
  const token = String(env.AGENT_INTERNAL_TOKEN || "").trim();
  const ownerSecret = String(env.AGENT_OWNER_SECRET || "").trim();
  const timeoutMs = boundedNumber(env.AGENT_INTERNAL_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 1_000, 300_000);
  const streamTimeoutMs = boundedNumber(
    env.AGENT_STREAM_TIMEOUT_MS,
    DEFAULT_STREAM_TIMEOUT_MS,
    30_000,
    2 * 60 * 60_000
  );
  const fetchImpl = options.fetch || fetch;
  const catalogBroker = createMcpCatalogBroker({ env });
  const callBroker = createMcpCallBroker({ env });

  return {
    enabled,
    internalUrl,
    configured: Boolean(enabled && token && ownerSecret),
    handleCatalog: catalogBroker.handle,
    handleMcpCall: callBroker.handle,
    async runtimePolicy() {
      if (!enabled || !token || !ownerSecret) throw new Error("Agent runtime policy is unavailable");
      const pathname = "/internal/runtime-policy";
      const headers = signAgentRequest({ method: "GET", pathname, owner: "system-runtime-policy", role: "admin", body: "", token, secret: ownerSecret });
      const response = await fetchImpl(new URL(pathname, `${internalUrl}/`), { headers, redirect: "error", signal: AbortSignal.timeout(5_000) });
      if (!response.ok || !response.body) throw new Error("Agent runtime policy is unavailable");
      const reader = response.body.getReader(), chunks = []; let size = 0;
      try {
        while (true) {
          const part = await reader.read(); if (part.done) break;
          size += part.value.length; if (size > 4096) throw new Error("Agent runtime policy is too large");
          chunks.push(part.value);
        }
      } finally { await reader.cancel().catch(() => {}); }
      return verifyRuntimePolicyResponse(JSON.parse(Buffer.concat(chunks).toString("utf8")), headers["x-agent-nonce"], ownerSecret);
    },
    async health() {
      if (!enabled) return { ok: false, disabled: true };
      if (!token || !ownerSecret) return { ok: false, configured: false };
      const pathname = "/internal/health";
      const headers = signAgentRequest({
        method: "GET",
        pathname,
        owner: "system-monitor",
        role: "admin",
        body: "",
        token,
        secret: ownerSecret
      });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 10_000));
      try {
        const response = await fetchImpl(new URL(pathname, `${internalUrl}/`), {
          headers,
          signal: controller.signal
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) return { ok: false, statusCode: response.status };
        const policy = await this.runtimePolicy();
        return { ok: true, ...data, mainSitePolicy: { verified: true, ...policy } };
      } catch (error) {
        return {
          ok: false,
          error: error?.name === "AbortError" ? "timeout" : "unavailable"
        };
      } finally {
        clearTimeout(timer);
      }
    },
    async handle(req, res, url, user = {}) {
      if (!enabled) return sendJson(res, 404, { error: "Agent is disabled" });
      if (!token || !ownerSecret) return sendJson(res, 503, { error: "Agent service is not configured" });
      const targetPath = publicPathToInternal(url.pathname);
      if (!targetPath) return sendJson(res, 404, { error: "Agent API does not exist" });
      const body = await readRequestBody(req, MAX_PROXY_BODY_BYTES);
      const target = new URL(`${targetPath}${url.search || ""}`, `${internalUrl}/`);
      const headers = signAgentRequest({
        method: req.method,
        pathname: target.pathname,
        owner: user.username,
        role: user.role,
        body,
        token,
        secret: ownerSecret
      });
      if (body.length) headers["content-type"] = "application/json; charset=utf-8";
      headers.accept = String(req.headers.accept || "application/json");
      const isStream =
        target.pathname === "/v1/runs/stream" ||
        /^\/v1\/conversations\/[^/]+\/stream$/.test(target.pathname);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), isStream ? streamTimeoutMs : timeoutMs);
      const abort = () => controller.abort();
      res.once("close", abort);
      try {
        const response = await fetchImpl(target, {
          method: req.method,
          headers,
          body: body.length ? body : undefined,
          signal: controller.signal
        });
        res.statusCode = response.status;
        for (const [name, value] of response.headers) {
          if (FORWARDED_RESPONSE_HEADERS.has(name.toLowerCase())) res.setHeader(name, value);
        }
        if (isStream) {
          res.setHeader("Cache-Control", "no-cache, no-store");
          res.setHeader("X-Accel-Buffering", "no");
        }
        if (!response.body) {
          res.end();
          return;
        }
        await new Promise((resolve, reject) => {
          const stream = Readable.fromWeb(response.body);
          stream.once("error", reject);
          res.once("error", reject);
          res.once("finish", resolve);
          stream.pipe(res);
        });
      } catch (error) {
        if (res.headersSent) {
          res.destroy(error);
          return;
        }
        sendJson(res, 503, {
          error: error?.name === "AbortError"
            ? "Agent service request timed out"
            : "Agent service is unavailable"
        });
      } finally {
        clearTimeout(timer);
        res.off("close", abort);
      }
    }
  };
}

function publicPathToInternal(pathname) {
  const value = String(pathname || "");
  if (value === "/api/agent/health") return "/internal/health";
  if (value === "/api/agent" || value.startsWith("/api/agent/")) {
    return `/v1${value.slice("/api/agent".length) || "/"}`;
  }
  if (value === "/api/admin/agent" || value.startsWith("/api/admin/agent/")) {
    return `/v1/admin${value.slice("/api/admin/agent".length) || "/"}`;
  }
  return "";
}

async function readRequestBody(req, limitBytes) {
  const method = String(req?.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") return Buffer.alloc(0);
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limitBytes) {
      const error = new Error("Agent proxy request is too large");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return Buffer.alloc(0);
  const body = Buffer.concat(chunks);
  try {
    JSON.parse(body.toString("utf8"));
  } catch {
    const error = new Error("Agent proxy requires a valid JSON body");
    error.statusCode = 400;
    throw error;
  }
  return body;
}

function normalizeInternalUrl(value) {
  const parsed = new URL(String(value || DEFAULT_AGENT_INTERNAL_URL));
  if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "3013") {
    throw new Error("AGENT_INTERNAL_URL must be http://127.0.0.1:3013");
  }
  parsed.pathname = "/";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/$/, "");
}

function boundedNumber(value, fallback, minimum, maximum) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(maximum, Math.max(minimum, number));
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}

export function runMcpCatalogEgress(job, { secret, spawnImpl = spawn } = {}) {
  return runMcpEgress(job, { secret, spawnImpl, operation: "--mcp-catalog-egress" });
}

export function runMcpCallEgress(job, { secret, spawnImpl = spawn } = {}) {
  return runMcpEgress(job, { secret, spawnImpl, operation: "--mcp-call-egress" });
}

function runMcpEgress(job, { secret, spawnImpl, operation }) {
  return new Promise((resolve, reject) => {
    let settled = false, bytes = 0, chunks = [];
    const fail = () => { if (!settled) { settled = true; clearTimeout(timer); child.kill(); reject(new Error("MCP catalog egress failed")); } };
    // 可执行文件、模块和操作均已固定；不接受用户控制的 Shell 或参数。
    const child = spawnImpl("/opt/grsai-image-studio/agent-kernel-python-runtime", ["-m", "huimaomao_core", operation], {
      stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH || "/usr/bin:/bin", LANG: "C.UTF-8", AGENT_OWNER_SECRET: secret }
    });
    const timer = setTimeout(fail, 20_000); timer.unref?.();
    child.on("error", fail); child.stdin.on("error", fail); child.stderr.resume();
    child.stdout.on("data", chunk => { bytes += chunk.length; if (bytes > 3 * 1024 * 1024) fail(); else chunks.push(chunk); });
    child.on("close", code => {
      if (settled) return;
      clearTimeout(timer);
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString("utf8")); chunks = [];
        if (code !== 0 || value?.ok !== true) return fail();
        settled = true; resolve(value);
      } catch { fail(); }
    });
    child.stdin.end(JSON.stringify(job));
  });
}

export function createMcpCatalogBroker({ env = process.env, run = runMcpCatalogEgress } = {}) {
  return createMcpBroker({ env, run, path: "/internal/agent-mcp/v1/catalog", methods: ["tools/list", "initialize", "notifications/initialized"], keys: "authorizationBox,body,expiresAt,headers,url" });
}

export function createMcpCallBroker({ env = process.env, run = runMcpCallEgress } = {}) {
  return createMcpBroker({ env, run, path: "/internal/agent-mcp/v1/call", methods: ["tools/call"], keys: "authorizationBox,binding,body,expiresAt,headers,url" });
}

function createMcpBroker({ env, run, path, methods, keys: expectedKeys }) {
  const token = String(env.AGENT_INTERNAL_TOKEN || "").trim(), secret = String(env.AGENT_OWNER_SECRET || "").trim();
  const nonces = createAgentNonceStore(); let active = 0;
  return { async handle(req, res, url) {
    let reserved = false;
    try {
      if (String(env.AGENT_ENABLED ?? "1") === "0" || !token || !secret) return sendJson(res, 503, { ok: false, error: { code: "mcp_broker_unavailable" } });
      if (req.method !== "POST" || url.pathname !== path) return sendJson(res, 404, { ok: false, error: { code: "mcp_broker_route_invalid" } });
      if (!isLoopbackRequest(req) || ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip"].some(name => req.headers[name])) {
        return sendJson(res, 403, { ok: false, error: { code: "mcp_broker_loopback_required" } });
      }
      const raw = await readRequestBody(req, 256 * 1024);
      const identity = verifyAgentRequest(req, raw, { token, secret, nonceStore: nonces });
      const value = JSON.parse(raw.toString("utf8"));
      const keys = Object.keys(value || {}).sort().join(",");
      if (keys !== expectedKeys || !methods.includes(value.body?.method)
          || !Number.isSafeInteger(value.expiresAt) || value.expiresAt < Date.now() / 1000 || value.expiresAt > Date.now() / 1000 + 30
          || typeof value.authorizationBox !== "string" || value.authorizationBox.length > 30_000) return sendJson(res, 400, { ok: false, error: { code: "mcp_catalog_request_invalid" } });
      if (active >= 4) return sendJson(res, 429, { ok: false, error: { code: "mcp_catalog_busy" } });
      active++; reserved = true;
      const result = await run({ ...value, owner: identity.owner }, { secret });
      return sendJson(res, 200, result);
    } catch (error) {
      const status = [400, 401, 403, 409, 413].includes(error.statusCode) ? error.statusCode : 502;
      return sendJson(res, status, { ok: false, error: { code: "mcp_catalog_request_failed", message: "MCP 目录出口请求未完成" } });
    } finally { if (reserved) active--; }
  } };
}

export {
  createAgentServiceProxy,
  publicPathToInternal
};
