const DEFAULT_BUDGET_MS = 350;

function createQdrantCacheClient({
  baseUrl = "http://127.0.0.1:16334",
  readApiKey,
  writeApiKey,
  budgetMs = DEFAULT_BUDGET_MS,
  fetchImpl = globalThis.fetch
} = {}) {
  const base = normalizeLoopbackUrl(baseUrl);

  async function request(method, pathname, { body, write = false, timeoutMs = budgetMs } = {}) {
    const key = String(write ? writeApiKey : readApiKey || "").trim();
    if (!key) throw qdrantError("CONFIGURATION", "Qdrant API key is not configured");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.max(50, Number(timeoutMs) || DEFAULT_BUDGET_MS));
    try {
      const response = await fetchImpl(new URL(pathname, `${base}/`), {
        method,
        signal: controller.signal,
        redirect: "error",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "api-key": key
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      if (!response.ok) {
        await response.body?.cancel?.().catch?.(() => {});
        throw qdrantError(response.status === 401 || response.status === 403 ? "AUTH" : "UPSTREAM", "Qdrant request failed");
      }
      if (response.status === 204) return {};
      return await response.json().catch(() => ({}));
    } catch (error) {
      if (error?.name === "AbortError") throw qdrantError("TIMEOUT", "Qdrant request exceeded its budget");
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    async health() {
      return request("GET", "collections", { timeoutMs: budgetMs });
    },
    async query(collection, body) {
      return request("POST", `collections/${encodeURIComponent(collection)}/points/query`, { body });
    },
    async upsert(collection, points) {
      const response = await request("PUT", `collections/${encodeURIComponent(collection)}/points?wait=true`, {
        write: true,
        timeoutMs: 10_000,
        body: { points }
      });
      if (response?.result?.status !== "completed") throw qdrantError("UNKNOWN", "Qdrant write completion is unconfirmed");
      return response;
    }
  };
}

function normalizeLoopbackUrl(value) {
  const parsed = new URL(String(value || ""));
  if (parsed.protocol !== "http:" || !["127.0.0.1", "::1", "localhost"].includes(parsed.hostname)) {
    throw qdrantError("CONFIGURATION", "Qdrant must use the local loopback tunnel");
  }
  if (!parsed.port || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw qdrantError("CONFIGURATION", "Invalid Qdrant loopback URL");
  }
  return parsed.href.replace(/\/+$/, "");
}

function qdrantError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export { DEFAULT_BUDGET_MS, createQdrantCacheClient, normalizeLoopbackUrl };
