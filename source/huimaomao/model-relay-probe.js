export async function probeModelRelayConnection(connection, { fetch: fetchImpl = globalThis.fetch, now = () => new Date() } = {}) {
  const compatibilityMode = String(connection?.compatibilityMode || "");
  const checkedAt = now().toISOString();
  if (compatibilityMode !== "openai") {
    return { level: "basic_only", statusCategory: "configuration_validated", errorCode: "", checkedAt };
  }
  const baseUrl = String(connection?.baseUrl || "").replace(/\/+$/, "");
  const response = await fetchImpl(`${baseUrl}/models`, {
    method: "GET",
    redirect: "error",
    headers: connection?.apiKey ? { Authorization: `Bearer ${connection.apiKey}` } : {}
  });
  if (!response.ok) {
    return { level: "failed", statusCategory: `http_${Math.floor(response.status / 100)}xx`, errorCode: "MODEL_DISCOVERY_FAILED", checkedAt };
  }
  const body = await response.json();
  if (!Array.isArray(body?.data)) {
    return { level: "failed", statusCategory: "invalid_response", errorCode: "MODEL_DISCOVERY_INVALID", checkedAt };
  }
  return { level: "verified", statusCategory: "model_discovery", errorCode: "", checkedAt };
}
