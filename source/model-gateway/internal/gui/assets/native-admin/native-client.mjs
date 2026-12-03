const ERROR_MESSAGES = Object.freeze({
  ABORTED: "The request was aborted. Its server-side outcome may be unknown.",
  CALLBACK_FAILED: "A state notification callback failed.",
  CLIENT_DISPOSED: "The client has been disposed.",
  CREDENTIAL_QUERY_FORBIDDEN: "Credential query parameters are not allowed.",
  DEPENDENCY_ERROR: "A required client dependency is missing or invalid.",
  HTTP_ERROR: "The server returned an unsuccessful response.",
  INTERNAL_ERROR: "The client could not complete the operation.",
  INVALID_CALLBACK: "A subscription requires a callback function.",
  INVALID_ETAG: "The response must contain one strong, quoted revision ETag.",
  INVALID_JSON_BODY: "The request body must be JSON serializable.",
  INVALID_JSON_RESPONSE: "The response did not contain valid JSON.",
  INVALID_METHOD: "A mutation requires POST, PUT, PATCH, or DELETE.",
  INVALID_OPTIONS: "Request options must be an object.",
  INVALID_PATH: "A request requires an unambiguous same-origin /api/ path.",
  INVALID_RESPONSE: "The server response did not satisfy the HTTP contract.",
  INVALID_REVISION: "The revision must be a nonempty, unquoted ETag value.",
  INVALID_SIGNAL: "The request signal must be an AbortSignal.",
  NETWORK_ERROR: "The request failed. Its server-side outcome may be unknown.",
  REVISION_CONFLICT: "The editing revision is stale. Reload and reconcile before submitting again.",
  REVISION_REQUIRED: "An explicit editing revision is required.",
  SSE_CONNECTION_ERROR: "The state notification connection is unavailable; EventSource controls reconnection.",
  SSE_UNAVAILABLE: "The state notification connection could not be created.",
  STATE_REVISION_MISMATCH: "The state revision and response ETag must agree.",
});

const INVALID_REVISION_CHARACTERS = /[^\x21\x23-\x7e\x80-\xff]/;
const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const CREDENTIAL_WORDS = new Set(["auth", "oauth", "pwd", "pass", "key", "sig", "code"]);
const STATE_PATH = "/api/shared/state";
const EVENTS_PATH = "/api/shared/events";

export class NativeClientError extends Error {
  constructor(code, { status = 0 } = {}) {
    const safeCode = Object.hasOwn(ERROR_MESSAGES, code) ? code : "INTERNAL_ERROR";
    super(ERROR_MESSAGES[safeCode]);
    this.name = "NativeClientError";
    this.code = safeCode;
    this.status = Number.isInteger(status) && status >= 0 && status <= 599 ? status : 0;
    this.writeMayHaveApplied = false;
  }
}

function optionsObject(options) {
  if (options === undefined) return {};
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new NativeClientError("INVALID_OPTIONS");
  }
  return options;
}

function decodeComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new NativeClientError("INVALID_PATH");
  }
}

function credentialQueryName(name) {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[^a-z0-9]+/);
  const compact = words.join("");
  return /token|secret|password|passwd|credential|authorization|authentication|cookie|bearer|apikey|accesskey|privatekey|session|signature|authcode|authkey/.test(compact)
    || words.some((word) => CREDENTIAL_WORDS.has(word));
}

function validatePath(path, method) {
  if (typeof path !== "string" || !path.startsWith("/api/") || /[\s\x00-\x1f\x7f\\#]/.test(path)) {
    throw new NativeClientError("INVALID_PATH");
  }
  const question = path.indexOf("?");
  const pathname = question === -1 ? path : path.slice(0, question);
  const decodedPath = decodeComponent(pathname);

  // Reject normalization ambiguities before fetch or an intermediary can normalize them.
  if (/%2f|%5c/i.test(pathname) || /[\s\x00-\x1f\x7f\\#?%]/.test(decodedPath)
    || decodedPath.includes("//") || decodedPath.includes("..")
    || decodedPath.split("/").includes(".")) {
    throw new NativeClientError("INVALID_PATH");
  }

  if (question !== -1) {
    for (const pair of path.slice(question + 1).split("&")) {
      if (pair === "") continue;
      const equals = pair.indexOf("=");
      const rawName = equals === -1 ? pair : pair.slice(0, equals);
      const rawValue = equals === -1 ? "" : pair.slice(equals + 1);
      const name = decodeComponent(rawName.replace(/\+/g, " "));
      const value = decodeComponent(rawValue.replace(/\+/g, " "));
      if (!name || /[\s\x00-\x1f\x7f\\%?&;=#]/.test(name)
        || /[\x00-\x1f\x7f\\]/.test(value) || pair.includes(";")) {
        throw new NativeClientError("INVALID_PATH");
      }
      // This native filter is a public record ID, never the caller's secret.
      const callerID = method === 'GET' && ['/api/shared/usage/requests', '/api/shared/usage/heatmap'].includes(pathname)
        && rawName === 'callerKey' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
      if (credentialQueryName(name) && !callerID) {
        throw new NativeClientError("CREDENTIAL_QUERY_FORBIDDEN");
      }
    }
  }
  return path;
}

function isRevision(value) {
  return typeof value === "string" && value.length > 0 && !INVALID_REVISION_CHARACTERS.test(value);
}

function parseETag(response, status) {
  let tag;
  try {
    tag = response.headers.get("ETag");
  } catch {
    throw new NativeClientError("INVALID_RESPONSE", { status });
  }
  if (typeof tag !== "string" || !tag.startsWith('"') || !tag.endsWith('"') || !isRevision(tag.slice(1, -1))) {
    throw new NativeClientError("INVALID_ETAG", { status });
  }
  return tag.slice(1, -1);
}

export class NativeClient {
  #fetch;
  #eventSourceFactory;
  #abortControllerFactory;
  #onEventError;
  #disposed = false;
  #requests = new Set();
  #subscribers = new Set();
  #connection = null;

  constructor({ fetch, eventSourceFactory, onEventError, abortControllerFactory = () => new AbortController() } = {}) {
    if (typeof fetch !== "function" || typeof abortControllerFactory !== "function"
      || (eventSourceFactory !== undefined && typeof eventSourceFactory !== "function")
      || (onEventError !== undefined && typeof onEventError !== "function")) {
      throw new NativeClientError("DEPENDENCY_ERROR");
    }
    this.#fetch = fetch;
    this.#eventSourceFactory = eventSourceFactory;
    this.#abortControllerFactory = abortControllerFactory;
    this.#onEventError = onEventError;
  }

  async get(path, options) {
    const { signal } = optionsObject(options);
    return this.#request(path, { method: "GET", signal });
  }

  async mutate(path, body, options) {
    this.#assertActive();
    const settings = optionsObject(options);
    const { revision, method = "POST", signal, rawJSON = false } = settings;
    if (!Object.hasOwn(settings, "revision") || revision === undefined || revision === null) {
      throw new NativeClientError("REVISION_REQUIRED", { status: 428 });
    }
    if (!isRevision(revision)) throw new NativeClientError("INVALID_REVISION");
    const normalizedMethod = typeof method === "string" ? method.toUpperCase() : "";
    if (!MUTATION_METHODS.has(normalizedMethod)) throw new NativeClientError("INVALID_METHOD");
    validatePath(path, method);
    let serialized;
    if (body !== undefined) {
      try {
        if (rawJSON) {
          const rawJSONPath = path === '/api/shared/provider-settings' || path === '/api/shared/plugins/manage';
          if (rawJSON !== true || !rawJSONPath || normalizedMethod !== 'POST' || typeof body !== 'string' || body.length > 256 * 1024) throw new Error();
          const parsed = JSON.parse(body);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
          serialized = body;
        } else serialized = JSON.stringify(body);
      } catch {
        throw new NativeClientError("INVALID_JSON_BODY");
      }
      if (serialized === undefined) throw new NativeClientError("INVALID_JSON_BODY");
    }
    return this.#request(path, {
      method: normalizedMethod,
      signal,
      body: serialized,
      revision,
    });
  }

  async getState(options) {
    const { signal } = optionsObject(options);
    const { revision } = await this.#request(STATE_PATH, { method: "GET", signal, validateState: true });
    return { revision };
  }

  subscribe(callback) {
    this.#assertActive();
    if (typeof callback !== "function") throw new NativeClientError("INVALID_CALLBACK");
    if (!this.#eventSourceFactory) throw new NativeClientError("SSE_UNAVAILABLE");
    const subscription = { callback };
    this.#subscribers.add(subscription);
    try {
      if (!this.#connection) this.#connect();
    } catch (error) {
      this.#subscribers.delete(subscription);
      throw error;
    }
    return () => {
      this.#subscribers.delete(subscription);
      if (this.#subscribers.size === 0) this.#closeConnection();
    };
  }

  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#subscribers.clear();
    this.#closeConnection();
    for (const controller of this.#requests) {
      try {
        controller.abort();
      } catch {
        // Dependency failures cannot reactivate a disposed client.
      }
    }
    this.#requests.clear();
  }

  #assertActive(signal) {
    if (this.#disposed) throw new NativeClientError("CLIENT_DISPOSED");
    if (signal?.aborted) throw new NativeClientError("ABORTED");
  }

  #requestLifetime(signal) {
    if (signal !== undefined && (!signal || typeof signal.aborted !== "boolean"
      || typeof signal.addEventListener !== "function" || typeof signal.removeEventListener !== "function")) {
      throw new NativeClientError("INVALID_SIGNAL");
    }
    let controller;
    try {
      const factory = this.#abortControllerFactory;
      controller = factory();
      if (!controller || typeof controller.abort !== "function" || typeof controller.signal?.aborted !== "boolean") {
        throw new Error();
      }
    } catch {
      throw new NativeClientError("DEPENDENCY_ERROR");
    }
    const relayAbort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener("abort", relayAbort, { once: true });
    this.#requests.add(controller);
    return {
      signal: controller.signal,
      release: () => {
        this.#requests.delete(controller);
        signal?.removeEventListener("abort", relayAbort);
      },
    };
  }

  async #request(path, { method, signal, body, revision, validateState = false }) {
    this.#assertActive();
    validatePath(path, method);
    const lifetime = this.#requestLifetime(signal);
    let sent = false;
    try {
      this.#assertActive(lifetime.signal);
      const headers = { Accept: "application/json" };
      if (revision !== undefined) headers["If-Match"] = `"${revision}"`;
      if (body !== undefined) headers["Content-Type"] = "application/json";
      let response;
      try {
        const fetch = this.#fetch;
        sent = true;
        response = await fetch(path, {
          method,
          headers,
          credentials: "same-origin",
          mode: "same-origin",
          redirect: "error",
          cache: "no-store",
          signal: lifetime.signal,
          ...(body === undefined ? {} : { body }),
        });
      } catch {
        this.#assertActive(lifetime.signal);
        throw new NativeClientError("NETWORK_ERROR");
      }
      this.#assertActive(lifetime.signal);
      const status = response?.status;
      if (!Number.isInteger(status) || status < 100 || status > 599 || response.redirected === true) {
        throw new NativeClientError("INVALID_RESPONSE");
      }
      if (status < 200 || status >= 300) {
        const code = status === 412 ? "REVISION_CONFLICT" : status === 428 ? "REVISION_REQUIRED" : "HTTP_ERROR";
        // Error bodies may contain account data. Never read them or attach a cause.
        throw new NativeClientError(code, { status });
      }
      const responseRevision = parseETag(response, status);
      let data = null;
      if (status !== 204 && status !== 205) {
        try {
          data = await response.json();
        } catch {
          this.#assertActive(lifetime.signal);
          throw new NativeClientError("INVALID_JSON_RESPONSE", { status });
        }
      }
      this.#assertActive(lifetime.signal);
      if (validateState && (!data || typeof data !== "object" || Array.isArray(data) || data.revision !== responseRevision)) {
        throw new NativeClientError("STATE_REVISION_MISMATCH", { status });
      }
      return { data, revision: responseRevision };
    } catch (error) {
      if (sent && method !== "GET" && error instanceof NativeClientError
        && error.code !== "REVISION_CONFLICT" && error.code !== "REVISION_REQUIRED") {
        // A failed reply (including abort/dispose) cannot prove a native write
        // did not commit. Only the version gate proves a rejected edit here.
        error.writeMayHaveApplied = true;
      }
      throw error;
    } finally {
      lifetime.release();
    }
  }

  #isCurrent(connection) {
    return !this.#disposed && this.#connection === connection && this.#subscribers.size > 0;
  }

  #connect() {
    const connection = { source: null, onState: null, onActivity: null, onError: null, lastRevision: null, lastActivity: null };
    connection.onState = (event) => this.#receiveState(connection, event);
    connection.onActivity = (event) => this.#receiveActivity(connection, event);
    connection.onError = () => {
      // Reconnection may legitimately report the same revision. Its first frame
      // must reach subscribers so they can clear the disconnected state.
      connection.lastRevision = null;
      connection.lastActivity = null;
      this.#reportEventError(connection, new NativeClientError("SSE_CONNECTION_ERROR"));
    };
    this.#connection = connection;
    try {
      const factory = this.#eventSourceFactory;
      connection.source = factory(EVENTS_PATH, { withCredentials: false });
      const source = connection.source;
      if (!source || typeof source.addEventListener !== "function"
        || typeof source.removeEventListener !== "function" || typeof source.close !== "function") {
        throw new Error();
      }
      this.#assertActive();
      source.addEventListener("state", connection.onState);
      source.addEventListener("activity", connection.onActivity);
      source.addEventListener("error", connection.onError);
    } catch {
      this.#closeConnection(connection);
      this.#assertActive();
      throw new NativeClientError("SSE_UNAVAILABLE");
    }
  }

  #closeConnection(connection = this.#connection) {
    if (!connection) return;
    if (this.#connection === connection) this.#connection = null;
    const source = connection.source;
    if (!source) return;
    for (const [name, listener] of [["state", connection.onState], ["activity", connection.onActivity], ["error", connection.onError]]) {
      try {
        source.removeEventListener(name, listener);
      } catch {
        // Identity guards also reject callbacks already queued by the old source.
      }
    }
    try {
      source.close();
    } catch {
      // The detached source can no longer notify subscribers.
    }
  }

  #receiveState(connection, event) {
    if (!this.#isCurrent(connection)) return;
    let revision;
    try {
      if (typeof event.data !== "string") return;
      const payload = JSON.parse(event.data);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)
        || !isRevision(payload.revision) || event.lastEventId !== payload.revision) return;
      revision = payload.revision;
    } catch {
      return;
    }
    if (connection.lastRevision === revision) return;
    connection.lastRevision = revision;
    this.#notify(connection, Object.freeze({ revision }));
  }

  #receiveActivity(connection, event) {
    if (!this.#isCurrent(connection)) return;
    let payload;
    try { payload = JSON.parse(event.data); } catch { return; }
    if (!payload || !isRevision(payload.activity) || typeof payload.available !== "boolean") return;
    if (connection.lastActivity === payload.activity) return;
    connection.lastActivity = payload.activity;
    this.#notify(connection, Object.freeze({ activity: payload.activity, available: payload.available }));
  }

  #notify(connection, notice) {
    for (const subscription of [...this.#subscribers]) {
      if (!this.#isCurrent(connection)) break;
      if (!this.#subscribers.has(subscription)) continue;
      try {
        const result = subscription.callback(notice);
        Promise.resolve(result).catch(() => {
          if (this.#subscribers.has(subscription)) {
            this.#reportEventError(connection, new NativeClientError("CALLBACK_FAILED"));
          }
        });
      } catch {
        this.#reportEventError(connection, new NativeClientError("CALLBACK_FAILED"));
      }
    }
  }

  #reportEventError(connection, error) {
    if (!this.#isCurrent(connection) || !this.#onEventError) return;
    try {
      const report = this.#onEventError;
      Promise.resolve(report(error)).catch(() => {});
    } catch {
      // Notification errors must not escape an EventSource callback.
    }
  }
}

export default NativeClient;
