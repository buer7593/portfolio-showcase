import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { loadConfig } from "../src/config.js";
import { createSignedHeaders } from "../src/security.js";
import { createAgentService } from "../src/service.js";

export async function startTestService(overrides = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "grsai-agent-"));
  const config = {
    ...loadConfig({
      AGENT_DB_PATH: path.join(directory, "agent.db"),
      AGENT_INTERNAL_TOKEN: "test-service-token-1234567890",
      AGENT_OWNER_SECRET: "test-signing-secret-that-is-at-least-32-characters",
    }),
    port: 0,
    ...overrides,
  };
  const logs = [];
  const output = { write: (line) => logs.push(line) };
  const service = createAgentService({
    config,
    output,
    fetchImplementation: overrides.fetchImplementation || fetch,
    agentCoreClient: overrides.agentCoreClient || null,
  });
  const address = await service.start();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    config,
    service,
    baseUrl,
    logs,
    async close() {
      await service.close();
      fs.rmSync(directory, { recursive: true, force: true });
    },
  };
}

export async function signedRequest({
  baseUrl,
  config,
  pathname,
  method = "GET",
  body,
  owner = "user-a",
  role = "user",
  nonce = randomBytes(12).toString("hex"),
}) {
  const rawBody = body == null ? "" : JSON.stringify(body);
  const canonicalPathname = new URL(pathname, "http://127.0.0.1").pathname;
  const headers = createSignedHeaders({
    method,
    pathname: canonicalPathname,
    owner,
    role,
    rawBody,
    serviceToken: config.serviceToken,
    hmacSecret: config.hmacSecret,
    nonce,
  });
  if (rawBody) headers["content-type"] = "application/json";
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: rawBody || undefined,
  });
  const payload = await response.json();
  return { response, payload };
}

export async function waitForRun(store, owner, runId, expected, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const run = store.getRun(owner, runId);
    if (expected.includes(run.status)) return run;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Run ${runId} did not reach ${expected.join(", ")}`);
}
