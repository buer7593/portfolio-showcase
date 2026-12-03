import test from "node:test";
import assert from "node:assert/strict";
import webpush from "web-push";

import { signedRequest, startTestService } from "./helpers.js";

test("platform APIs remain owner signed and only proxy fixed kernel routes", async () => {
  const calls = [];
  const agentCoreClient = {
    async request(pathname, request) {
      calls.push({ pathname, request });
      if (pathname === "/v2/notifications/list") {
        return { ok: true, records: [{ id: "notice-1", title: "等待确认" }] };
      }
      if (pathname === "/v2/pat/create") {
        return {
          ok: true,
          token: {
            id: "pat-1",
            token: "hm_pat_returned_once",
            scopes: request.payload.scopes,
          },
        };
      }
      throw new Error(`unexpected kernel route ${pathname}`);
    },
  };
  const context = await startTestService({
    agentCoreEnabled: true,
    agentCoreClient,
  });
  try {
    const notifications = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/notifications?limit=20",
      owner: "user-a",
    });
    assert.equal(notifications.response.status, 200);
    assert.equal(notifications.payload.records[0].id, "notice-1");

    const pat = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/pat",
      method: "POST",
      owner: "user-a",
      body: {
        name: "自动化",
        scopes: ["agent:read"],
        expiresInDays: 30,
      },
    });
    assert.equal(pat.response.status, 201);
    assert.equal(pat.payload.token.id, "pat-1");
    assert.deepEqual(
      calls.map((call) => call.pathname),
      ["/v2/notifications/list", "/v2/pat/create"],
    );
    assert.equal(calls[0].request.owner, "user-a");
    assert.equal(calls[1].request.owner, "user-a");
    assert.equal(calls[1].request.payload.owner, undefined);
  } finally {
    await context.close();
  }
});

test("platform API rejects unknown fields before the kernel call", async () => {
  let called = false;
  const context = await startTestService({
    agentCoreEnabled: true,
    agentCoreClient: {
      async request() {
        called = true;
        return { ok: true };
      },
    },
  });
  try {
    const response = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/pat",
      method: "POST",
      body: {
        name: "越权",
        scopes: ["agent:read"],
        expiresInDays: 30,
        owner: "user-b",
      },
    });
    assert.equal(response.response.status, 400);
    assert.equal(called, false);
  } finally {
    await context.close();
  }
});

test("MCP version lifecycle proxies fixed owner-scoped routes and refuses an invocation route", async () => {
  const calls = [];
  const context = await startTestService({ agentCoreEnabled: true, agentCoreClient: { async request(pathname, request) {
    calls.push({ pathname, ...request }); return { ok: true, server: { id: "mcp-fixture", revision: 2 } };
  } } });
  try {
    const api = (pathname, body) => signedRequest({ baseUrl: context.baseUrl, config: context.config, owner: "owner-a", pathname, ...(body ? { method: "POST", body } : {}) });
    for (const action of ["validate", "revoke"]) {
      assert.equal((await api(`/v1/connections/${action}`, { serverId: "mcp-fixture", expectedRevision: 2 })).response.status, 200);
    }
    assert.equal((await api("/v1/connections/history?serverId=mcp-fixture")).response.status, 200);
    assert.equal((await api("/v1/connections/update", { serverId: "mcp-fixture", expectedRevision: 2, name: "资料连接", baseUrl: "https://mcp.example.com/v1", allowedTools: ["asset.search"], protocolVersion: "2026-07-28" })).response.status, 200);
    assert.ok(calls.every(call => call.owner === "owner-a" && !Object.hasOwn(call.payload, "owner")));
    assert.deepEqual(calls.map(call => call.pathname), ["/v2/mcp/validate", "/v2/mcp/revoke", "/v2/mcp/history", "/v2/mcp/update"]);
    for (const body of [{ serverId: "mcp-fixture" }, { serverId: "mcp-fixture", expectedRevision: 0 }, { serverId: "mcp-fixture", expectedRevision: 2, owner: "other" }]) {
      assert.equal((await api("/v1/connections/validate", body)).response.status, 400);
    }
    assert.equal((await api("/v1/connections/history?serverId=mcp-fixture&owner=other")).response.status, 400);
    assert.equal((await api("/v1/connections/call", { serverId: "mcp-fixture", name: "asset.search" })).response.status, 404);
    assert.equal(calls.length, 4);
  } finally { await context.close(); }
});

test("capability center exposes only the signed user's safe tool metadata", async () => {
  const context = await startTestService();
  try {
    const response = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/capabilities",
      owner: "user-a",
      role: "user",
    });
    assert.equal(response.response.status, 200);
    assert.ok(response.payload.tools.length > 0);
    assert.ok(response.payload.tools.every((tool) => !Object.hasOwn(tool, "inputSchema")));
    assert.ok(response.payload.tools.every((tool) => !tool.permissions.includes("admin")));
    assert.equal(response.payload.limits.paidBatchesPerRun, 3);
    assert.equal(response.payload.limits.paidBatchesPerUserDay, 10);
    assert.equal(response.payload.limits.paidBatchesGlobalDay, 50);
  } finally {
    await context.close();
  }
});

test("web push is explicit, owner scoped, and stores subscriptions through the kernel", async () => {
  const calls = [];
  const keys = webpush.generateVAPIDKeys();
  const context = await startTestService({
    agentCoreEnabled: true,
    webPushPublicKey: keys.publicKey,
    webPushPrivateKey: keys.privateKey,
    webPushSubject: "https://example.invalid",
    agentCoreClient: {
      async request(pathname, request) {
        calls.push({ pathname, request });
        return { ok: true, subscription: { endpointHash: "a".repeat(64) } };
      },
      async listPushSubscriptions() {
        return { ok: true, records: [] };
      },
    },
  });
  try {
    const config = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/push/config",
      owner: "user-a",
    });
    assert.equal(config.response.status, 200);
    assert.equal(config.payload.publicKey, keys.publicKey);

    const subscribed = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/push/subscriptions",
      method: "POST",
      owner: "user-a",
      body: {
        endpoint: "https://push.example.com/device-a",
        expirationTime: null,
        keys: { p256dh: "AbCdEf_123", auth: "Auth_456" },
      },
    });
    assert.equal(subscribed.response.status, 201);
    assert.equal(calls[0].pathname, "/v2/push/subscribe");
    assert.equal(calls[0].request.owner, "user-a");
    assert.equal(calls[0].request.payload.owner, undefined);
  } finally {
    await context.close();
  }
});
