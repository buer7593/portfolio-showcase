import { HttpError } from "./errors.js";
import { createSignedHeaders } from "./security.js";

function assertCoreUrl(value) {
  const parsed = new URL(String(value));
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if (
    parsed.protocol !== "http:" ||
    !["127.0.0.1", "::1", "localhost"].includes(hostname) ||
    Number(parsed.port) !== 3014 ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error("AGENT_CORE_URL must use loopback port 3014");
  }
  return parsed.toString().replace(/\/$/, "");
}

export class AgentCoreClient {
  constructor({ config, fetchImplementation = fetch }) {
    this.config = config;
    this.fetch = fetchImplementation;
    this.baseUrl = assertCoreUrl(config.agentCoreUrl);
  }

  preparePlan({ owner, role, signal, ...payload }) {
    return this.request("/v1/plan/prepare", { owner, role, payload, signal });
  }

  finalizePlan({ owner, role, signal, ...payload }) {
    return this.request("/v1/plan/finalize", { owner, role, payload, signal });
  }

  resolveIdentity({ owner, role }) {
    return this.request("/v2/identity/resolve", { owner, role, payload: {} });
  }

  ensureConversation({ owner, role, signal, ...payload }) {
    return this.request("/v2/conversations/ensure", { owner, role, payload, signal });
  }

  appendMessage({ owner, role, messageRole, signal, ...payload }) {
    if (!["system", "user", "assistant", "tool"].includes(messageRole)) {
      throw new HttpError(400, "invalid_message_role", "A valid conversation message role is required");
    }
    return this.request("/v2/messages/append", {
      owner, role, payload: { ...payload, role: messageRole }, signal,
    });
  }

  buildContext({ owner, role, signal, ...payload }) {
    return this.request("/v2/context/build", { owner, role, payload, signal });
  }

  storeToolResult({ owner, role, signal, ...payload }) {
    return this.request("/v2/tool-results/store", { owner, role, payload, signal });
  }

  getToolResult({ owner, role, signal, ...payload }) {
    return this.request("/v2/tool-results/get", { owner, role, payload, signal });
  }

  startLoop({ owner, role, signal, ...payload }) {
    return this.request("/v2/loop/start", { owner, role, payload, signal });
  }

  advanceLoop({ owner, role, signal, ...payload }) {
    return this.request("/v2/loop/advance", { owner, role, payload, signal });
  }

  submitLoopToolResults({ owner, role, signal, ...payload }) {
    return this.request("/v2/loop/tool-results", { owner, role, payload, signal });
  }

  getLoop({ owner, role, signal, ...payload }) {
    return this.request("/v2/loop/get", { owner, role, payload, signal });
  }

  cancelLoop({ owner, role, signal, ...payload }) {
    return this.request("/v2/loop/cancel", { owner, role, payload, signal });
  }

  putPushSubscription({ owner, role, signal, ...payload }) {
    return this.request("/v2/push/subscribe", { owner, role, payload, signal });
  }

  listPushSubscriptions({ owner, role, signal }) {
    return this.request("/v2/push/list", { owner, role, payload: {}, signal });
  }

  deletePushSubscription({ owner, role, signal, ...payload }) {
    return this.request("/v2/push/unsubscribe", { owner, role, payload, signal });
  }

  addNotification({ owner, role, signal, ...payload }) {
    return this.request("/v2/notifications/add", { owner, role, payload, signal });
  }

  sendImMessage({ owner, role, signal, ...payload }) {
    return this.request("/v2/im/messages/send", { owner, role, payload, signal });
  }

  sendImAgentResult({ owner, role, signal, ...payload }) {
    return this.request("/v2/im/bot/send", { owner, role, payload, signal });
  }

  compactContext({ owner, role, value, cap = 20_000 }) {
    return this.request("/v1/context/compact", {
      owner,
      role,
      payload: { value, cap },
    });
  }

  evaluate({ owner, role, ...payload }) {
    return this.request("/v1/evaluate", { owner, role, payload });
  }

  async health({ owner = "agent-health", role = "admin" } = {}) {
    return this.request("/internal/health", {
      owner,
      role,
      method: "GET",
      payload: null,
    });
  }

  async request(pathname, {
    owner,
    role,
    method = "POST",
    payload,
    signal,
  }) {
    const rawBody = payload == null ? "" : JSON.stringify(payload);
    const headers = createSignedHeaders({
      method,
      pathname,
      owner,
      role,
      rawBody,
      serviceToken: this.config.serviceToken,
      hmacSecret: this.config.hmacSecret,
    });
    if (rawBody) headers["content-type"] = "application/json";
    let response;
    try {
      response = await this.fetch(`${this.baseUrl}${pathname}`, {
        method,
        headers,
        body: rawBody || undefined,
        signal: combinedSignal(signal, this.config.agentCoreTimeoutMs),
      });
    } catch (error) {
      throw new HttpError(
        502,
        "agent_core_unavailable",
        "Agent core is unavailable",
        { cause: error?.name || "network_error" },
      );
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.ok !== true) {
      throw new HttpError(
        response.status >= 500 ? 502 : response.status,
        result?.error?.code || "agent_core_request_failed",
        result?.error?.message || "Agent core request failed",
        result?.error?.details || { status: response.status },
      );
    }
    return result;
  }
}

function combinedSignal(signal, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}
