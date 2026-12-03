import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { startTestService, signedRequest } from "./helpers.js";
import { AgentStore } from "../src/database.js";
import { MainSiteToolClient } from "../src/tool-client.js";
import { hashCanonicalJson } from "../src/security.js";
import { createAgentServiceProxy } from "../../agent-service-proxy.js";
import { createAgentToolGateway } from "../../agent-tool-gateway.js";
import { runtimePolicySignature, verifyRuntimePolicyResponse } from "../../agent-internal-auth.js";

const defaults = { agentEnabled: true, toolExecutionEnabled: false, paidEnabled: false, skillLearningEnabled: false, proactiveEnabled: false };
const request = (context, pathname, body, role = "admin") => signedRequest({ baseUrl: context.baseUrl, config: context.config, pathname, role, owner: role, ...(body ? { method: "PUT", body } : {}) });

test("runtime switch versions survive restart, reject stale writes and retain administrator history", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "hmm-policy-")), databasePath = path.join(directory, "agent.db");
  let context = await startTestService({ databasePath });
  try {
    const first = await request(context, "/v1/admin/switches");
    assert.equal(first.payload.revision, 1); assert.deepEqual(first.payload.switches, defaults);
    const enabled = await request(context, "/v1/admin/switches", { expectedRevision: 1, toolExecutionEnabled: true });
    assert.equal(enabled.response.status, 200); assert.equal(enabled.payload.revision, 2);
    assert.equal(enabled.payload.switches.paidEnabled, false);
    assert.equal((await request(context, "/v1/admin/switches", { expectedRevision: 1, toolExecutionEnabled: false })).response.status, 409);
    assert.equal((await request(context, "/v1/admin/switches", { expectedRevision: 2, toolExecutionEnabled: true })).payload.revision, 2);
    await context.close();
    context = await startTestService({ databasePath, isToolExecutionEnabled: false });
    const restarted = await request(context, "/v1/admin/switches");
    assert.equal(restarted.payload.revision, 2); assert.equal(restarted.payload.switches.toolExecutionEnabled, true);
    assert.equal((await request(context, "/v1/admin/switches/history", null, "user")).response.status, 403);
    const history = (await request(context, "/v1/admin/switches/history")).payload.records;
    assert.deepEqual(history.map(row => row.revision), [2, 1]); assert.equal(history[0].actor, "admin");
    const disabled = await request(context, "/v1/admin/switches", { expectedRevision: 2, agentEnabled: false, paidEnabled: true });
    assert.equal(disabled.payload.revision, 3); assert.deepEqual(disabled.payload.switches, { ...defaults, agentEnabled: false });
  } finally { await context.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test("policy audit failure leaves both live configuration and stored policy unchanged", async () => {
  const context = await startTestService();
  try {
    context.service.store.database.exec("CREATE TRIGGER fail_policy_insert BEFORE INSERT ON agent_runtime_policies WHEN NEW.revision > 1 BEGIN SELECT RAISE(ABORT, 'fixture audit failure'); END");
    const result = await request(context, "/v1/admin/switches", { expectedRevision: 1, toolExecutionEnabled: true });
    assert.equal(result.response.status, 500);
    assert.equal(context.config.isToolExecutionEnabled, false);
    assert.equal(context.service.store.getRuntimePolicy().revision, 1);
    assert.equal(context.service.store.runtimePolicyHistory().length, 1);
  } finally { await context.close(); }
});

test("v7 Agent database upgrade preserves conversations and initializes disabled execution", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "hmm-policy-v7-")), databasePath = path.join(directory, "agent.db");
  let store = new AgentStore(databasePath);
  try {
    const conversation = store.createConversation({ owner: "legacy-owner", title: "原项目对话" });
    store.database.exec("DROP TABLE agent_runtime_policies; DELETE FROM schema_migrations WHERE version=8");
    store.close(); store = new AgentStore(databasePath);
    assert.equal(store.database.prepare("SELECT title FROM agent_conversations WHERE id=?").get(conversation.id).title, "原项目对话");
    assert.equal(store.initializeRuntimePolicy(defaults).switches.toolExecutionEnabled, false);
    assert.equal(store.getRuntimePolicy().revision, 1);
    assert.equal(store.database.prepare("SELECT count(*) AS count FROM schema_migrations WHERE version=8").get().count, 1);
  } finally { store.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test("invalid dependent settings and unknown fields fail without partially changing the Agent", async () => {
  const context = await startTestService();
  try {
    const invalid = await request(context, "/v1/admin/switches", { expectedRevision: 1, agentEnabled: false, proactiveEnabled: true });
    assert.equal(invalid.response.status, 409); assert.equal(context.config.isAgentEnabled, true);
    assert.equal((await request(context, "/v1/admin/switches", { owner: "forged", toolExecutionEnabled: true })).response.status, 400);
    assert.equal(context.service.store.getRuntimePolicy().revision, 1);
  } finally { await context.close(); }
});

test("runtime policy response attestation rejects replay, altered flags and malformed policy", () => {
  const secret = "fixture-runtime-policy-secret-at-least-32-characters", nonce = "a".repeat(32), policy = { revision: 2, switches: { ...defaults, toolExecutionEnabled: true } };
  const value = { ok: true, policy, nonce, signature: runtimePolicySignature(policy, nonce, secret) };
  assert.equal(verifyRuntimePolicyResponse(value, nonce, secret), policy);
  assert.throws(() => verifyRuntimePolicyResponse(value, "b".repeat(32), secret));
  assert.throws(() => verifyRuntimePolicyResponse({ ...value, policy: { ...policy, switches: { ...policy.switches, paidEnabled: true } } }, nonce, secret));
  assert.throws(() => verifyRuntimePolicyResponse({ ...value, policy: { revision: 2, switches: { toolExecutionEnabled: true } } }, nonce, secret));
});

test("policy endpoint is restricted to the signed main-site caller, including when Agent is disabled", async () => {
  const context = await startTestService({ isAgentEnabled: false });
  try {
    assert.equal((await request(context, "/internal/runtime-policy")).response.status, 403);
    const result = await signedRequest({ baseUrl: context.baseUrl, config: context.config, pathname: "/internal/runtime-policy", owner: "system-runtime-policy", role: "admin" });
    assert.equal(result.response.status, 200); assert.equal(result.payload.policy.switches.agentEnabled, false);
    assert.equal((await signedRequest({ baseUrl: context.baseUrl, config: context.config, pathname: "/internal/runtime-policy?owner=forged", owner: "system-runtime-policy", role: "admin" })).response.status, 400);
    const proxy = createAgentServiceProxy({ env: { AGENT_INTERNAL_TOKEN: context.config.serviceToken, AGENT_OWNER_SECRET: context.config.hmacSecret },
      fetch: (url, init) => fetch(context.baseUrl + new URL(url).pathname, init) });
    const health = await proxy.health();
    assert.equal(health.mainSitePolicy.verified, true); assert.equal(health.mainSitePolicy.switches.agentEnabled, false);
  } finally { await context.close(); }
});

test("main gateway follows fresh durable policy, keeps payment disabled and refuses unverified policy", async () => {
  const context = await startTestService();
  let mode = "normal", policyReads = 0, writes = 0;
  const proxy = createAgentServiceProxy({ env: { AGENT_INTERNAL_TOKEN: context.config.serviceToken, AGENT_OWNER_SECRET: context.config.hmacSecret }, fetch: async (url, init) => {
    assert.equal(new URL(url).pathname, "/internal/runtime-policy"); policyReads++;
    if (mode === "offline") throw new Error("fixture offline");
    if (mode === "oversized") return new Response("x".repeat(5000), { status: 200 });
    const response = await fetch(context.baseUrl + "/internal/runtime-policy", init);
    if (mode !== "tampered") return response;
    const value = await response.json(); value.policy.switches.paidEnabled = true;
    return new Response(JSON.stringify(value), { status: 200 });
  } });
  const gateway = createAgentToolGateway({ token: context.config.serviceToken, secret: context.config.hmacSecret, executionEnabled: true, paidEnabled: true,
    getExecutionPolicy: () => proxy.runtimePolicy(), execute: async () => { writes++; return { id: "fixture-project" }; } });
  const server = http.createServer((req, res) => { gateway.handle(req, res, new URL(req.url, "http://127.0.0.1")).catch(() => { res.statusCode = 500; res.end("{}"); }); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const client = new MainSiteToolClient({ config: { ...context.config, mainSiteBaseUrl: `http://127.0.0.1:${server.address().port}` } });
  const execute = () => client.execute({ owner: "user-a", role: "user", toolId: "mandrama.project.create", argumentsValue: { title: "fixture" }, idempotencyKey: "policy-fixture-project" });
  try {
    await assert.rejects(execute(), { code: "AGENT_READ_ONLY" });
    await request(context, "/v1/admin/switches", { expectedRevision: 1, toolExecutionEnabled: true });
    assert.equal((await execute()).ok, true); assert.equal(writes, 1);
    const paidArguments = { model: "gpt-image-2", prompt: "fixture", count: 1, aspectRatio: "1:1" };
    await assert.rejects(client.execute({ owner: "admin", role: "admin", toolId: "image.generate", argumentsValue: paidArguments, idempotencyKey: "policy-paid-fixture",
      approval: { decision: "approve", toolId: "image.generate", argumentsSha256: hashCanonicalJson(paidArguments) } }), { code: "AGENT_PAID_DISABLED" });
    mode = "tampered"; await assert.rejects(execute(), { code: "AGENT_POLICY_UNAVAILABLE" });
    mode = "oversized"; await assert.rejects(execute(), { code: "AGENT_POLICY_UNAVAILABLE" });
    mode = "offline"; await assert.rejects(execute(), { code: "AGENT_POLICY_UNAVAILABLE" });
    mode = "normal";
    await request(context, "/v1/admin/switches", { expectedRevision: 2, toolExecutionEnabled: false });
    await assert.rejects(execute(), { code: "AGENT_READ_ONLY" });
    assert.equal(writes, 1); assert.equal(policyReads, 7);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await context.close(); }
});
