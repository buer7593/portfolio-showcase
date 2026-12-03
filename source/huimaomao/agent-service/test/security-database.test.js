import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import {
  canonicalJson,
  createCanonicalRequest,
  hashCanonicalJson,
  sha256,
  signRequest,
} from "../src/security.js";
import { startTestService, signedRequest } from "./helpers.js";
import { AgentStore } from "../src/database.js";

test("canonical JSON recursively sorts keys before hashing", () => {
  const left = { z: 1, nested: { y: [2, { b: true, a: false }], x: "x" } };
  const right = { nested: { x: "x", y: [2, { a: false, b: true }] }, z: 1 };
  assert.equal(canonicalJson(left), canonicalJson(right));
  assert.equal(hashCanonicalJson(left), hashCanonicalJson(right));
});

test("HMAC canonical format exactly matches the service contract", () => {
  const fields = {
    method: "post",
    pathname: "/internal/agent-tools/v1/execute",
    owner: "owner-1",
    role: "user",
    timestamp: "1700000000",
    nonce: "nonce-1",
    bodySha256: sha256("{}"),
  };
  assert.equal(
    createCanonicalRequest(fields),
    `POST\n/internal/agent-tools/v1/execute\nowner-1\nuser\n1700000000\nnonce-1\n${sha256("{}")}`,
  );
  assert.match(signRequest(fields, "secret"), /^[a-f0-9]{64}$/);
});

test("database enables WAL, foreign keys, required tables, and nonce replay defense", async () => {
  const context = await startTestService();
  try {
    const healthResponse = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/internal/health",
      owner: "system-monitor",
      role: "admin",
    });
    const health = healthResponse.payload;
    assert.equal(health.ok, true);
    assert.equal(health.database.journalMode, "wal");
    assert.equal(health.database.foreignKeys, true);
    assert.equal(health.status, "degraded");

    const tables = context.service.store.database
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'agent_%'",
      )
      .all()
      .map((row) => row.name);
    for (const required of [
      "agent_conversations",
      "agent_messages",
      "agent_runs",
      "agent_steps",
      "agent_tool_calls",
      "agent_approvals",
      "agent_memories",
      "agent_skill_versions",
      "agent_eval_cases",
      "agent_data_consents",
      "agent_trace_events",
      "agent_daily_usage",
      "agent_request_nonces",
      "agent_subscriptions",
      "agent_token_ledger",
    ]) {
      assert.ok(tables.includes(required), required);
    }
    const subscriptionColumns = context.service.store.database
      .prepare("PRAGMA table_info(agent_subscriptions)").all().map((row) => row.name);
    assert.ok(subscriptionColumns.includes("conversation_id"));
    assert.equal(
      context.service.store.database.prepare("SELECT COUNT(*) AS count FROM schema_migrations WHERE version = 7").get().count,
      1,
    );
    context.service.store.recordTokenUsage({
      id: "usage-a", owner: "owner-a", runId: "run-a", provider: "ark", model: "m1",
      occurredAt: "2026-08-11T00:00:00.000Z",
      processing: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      cache: { readTokens: null, writeTokens: null },
      settlement: { amount: null, currency: "CNY" },
    });
    context.service.store.recordTokenUsage({
      id: "usage-a", owner: "owner-a", runId: "run-a", provider: "ark", model: "m1",
      occurredAt: "2026-08-11T00:00:00.000Z",
      processing: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      cache: { readTokens: null, writeTokens: null },
      settlement: { amount: null, currency: "CNY" },
    });
    const ledger = context.service.store.listTokenUsage("owner-a");
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].cache_read_tokens, null);
    assert.equal(ledger[0].settled_amount, null);

    const request = {
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/conversations",
      method: "POST",
      body: {},
      nonce: "fixed-replay-nonce",
    };
    const first = await signedRequest(request);
    assert.equal(first.response.status, 201);
    const replay = await signedRequest(request);
    assert.equal(replay.response.status, 409);
    assert.equal(replay.payload.error.code, "replayed_nonce");
  } finally {
    await context.close();
  }
});

test("conversation project migration preserves historical rows without guessing scope", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "grsai-agent-migration-"));
  const databasePath = path.join(directory, "agent.db");
  const legacyDatabase = new Database(databasePath);
  legacyDatabase.exec(`
    CREATE TABLE agent_conversations (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      title TEXT NOT NULL,
      idempotency_key TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      UNIQUE(owner, idempotency_key)
    );
    INSERT INTO agent_conversations(
      id, owner, title, idempotency_key, created_at, updated_at
    ) VALUES(
      'legacy-conversation', 'legacy-owner', '历史对话', 'legacy-key',
      '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
    );
  `);
  legacyDatabase.close();

  const store = new AgentStore(databasePath);
  try {
    const columns = store.database
      .prepare("PRAGMA table_info(agent_conversations)")
      .all()
      .map((row) => row.name);
    assert.ok(columns.includes("project_id"));
    assert.ok(columns.includes("project_version"));

    const indexColumns = store.database
      .prepare("PRAGMA index_info(idx_agent_conversations_owner_project_updated)")
      .all()
      .map((row) => row.name);
    assert.deepEqual(indexColumns, ["owner", "project_id", "updated_at"]);

    const legacyRow = store.database
      .prepare(
        "SELECT project_id, project_version FROM agent_conversations WHERE id = ?",
      )
      .get("legacy-conversation");
    assert.equal(legacyRow.project_id, null);
    assert.equal(legacyRow.project_version, null);
    assert.equal(store.getConversation("legacy-owner", "legacy-conversation").projectId, null);
    assert.equal(
      store.database
        .prepare("SELECT COUNT(*) AS count FROM schema_migrations WHERE version = 7")
        .get().count,
      1,
    );
  } finally {
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("90-day cleanup removes expired trace data and opt-out creates a tombstone", async () => {
  const context = await startTestService();
  try {
    const store = context.service.store;
    store.updateConsent({
      owner: "owner-cleanup",
      projectId: "",
      optimizationEnabled: false,
    });
    store.database
      .prepare(
        `UPDATE agent_data_consents SET opted_out_at = '2020-01-01T00:00:00.000Z'
         WHERE owner = 'owner-cleanup'`,
      )
      .run();
    store.database
      .prepare(
        `INSERT INTO agent_trace_events(
          owner, event_type, payload_json, created_at
        ) VALUES('owner-cleanup', 'old.event', '{}', '2020-01-01T00:00:00.000Z')`,
      )
      .run();
    const result = store.cleanup({
      retentionCutoff: "2026-01-01T00:00:00.000Z",
      optOutCutoff: "2026-01-01T00:00:00.000Z",
      now: Date.parse("2026-07-25T00:00:00.000Z"),
    });
    assert.equal(result.purgedTraces, 1);
    assert.equal(result.tombstones, 1);
    const consent = store.database
      .prepare(
        "SELECT deletion_tombstone_at, purge_due_at FROM agent_data_consents WHERE owner = ?",
      )
      .get("owner-cleanup");
    assert.equal(consent.deletion_tombstone_at, "2026-07-25T00:00:00.000Z");
    assert.equal(consent.purge_due_at, null);
  } finally {
    await context.close();
  }
});

test("admin routes protect hidden evals and can fail closed without redeploy", async () => {
  const context = await startTestService();
  try {
    const denied = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/admin/switches",
    });
    assert.equal(denied.response.status, 403);

    const created = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/admin/evals",
      method: "POST",
      owner: "admin",
      role: "admin",
      body: {
        caseKey: "hidden.case-001",
        hidden: true,
        definition: { goal: "verify isolation" },
      },
    });
    assert.equal(created.response.status, 201);

    const visible = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/admin/evals",
      owner: "admin",
      role: "admin",
    });
    assert.equal(visible.payload.records.length, 0);

    const disabled = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/admin/switches",
      method: "PUT",
      owner: "admin",
      role: "admin",
      body: {
        agentEnabled: false,
        toolExecutionEnabled: true,
        paidEnabled: true,
      },
    });
    assert.deepEqual(disabled.payload.switches, {
      agentEnabled: false,
      toolExecutionEnabled: false,
      paidEnabled: false,
      skillLearningEnabled: false,
      proactiveEnabled: false,
    });

    const reenabled = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/admin/switches",
      method: "PUT",
      owner: "admin",
      role: "admin",
      body: { agentEnabled: true },
    });
    assert.equal(reenabled.response.status, 200);
    assert.equal(reenabled.payload.switches.agentEnabled, true);
  } finally {
    await context.close();
  }
});
