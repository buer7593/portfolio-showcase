import test from "node:test";
import assert from "node:assert/strict";

import { SubscriptionRunner } from "../src/subscription-runner.js";
import { signedRequest, startTestService } from "./helpers.js";

test("subscription runner creates one idempotent run for one schedule", async () => {
  const subscriptions = [{
    id: "subscription-a",
    owner: "user-a",
    title: "项目检查",
    goal: "汇总当前阻塞",
    nextRunAt: "2026-07-31T00:00:00.000Z",
    projectId: null,
    projectVersion: null,
    conversationId: "source-conversation-a",
  }];
  const runs = new Map();
  let advanced = false;
  const enqueued = [];
  let createdFallback = false;
  let runInput = null;
  const store = {
    listDueSubscriptions: () => subscriptions,
    getConversation: (owner, id) => ({ id, owner }),
    createConversation: () => { createdFallback = true; return { id: "conversation-a" }; },
    createRun(input) {
      runInput = input;
      if (!runs.has(input.idempotencyKey)) {
        runs.set(input.idempotencyKey, { id: "run-a", status: "queued" });
      }
      return runs.get(input.idempotencyKey);
    },
    advanceSubscription() {
      if (advanced) return null;
      advanced = true;
      return { id: "subscription-a" };
    },
    createBusinessRef: () => ({ id: "ref-a" }),
  };
  const runner = new SubscriptionRunner({
    config: {
      isProactiveEnabled: true,
      maxRunSteps: 20,
      maxRunToolCalls: 30,
      maxRunMinutes: 60,
    },
    store,
    engine: { enqueue: (input) => enqueued.push(input) },
    logger: { error() {} },
  });

  assert.equal(await runner.tick(new Date("2026-07-31T00:01:00.000Z")), 1);
  assert.equal(await runner.tick(new Date("2026-07-31T00:02:00.000Z")), 0);
  assert.equal(runs.size, 1);
  assert.equal(createdFallback, false);
  assert.equal(runInput.conversationId, "source-conversation-a");
  assert.deepEqual(enqueued, [{ owner: "user-a", role: "user", runId: "run-a" }]);
});

test("subscription source loss falls back only to the same owner's primary conversation", () => {
  const calls = [];
  const runner = new SubscriptionRunner({ config: {}, store: {
    getConversation() { const error = new Error("missing"); error.code = "conversation_not_found"; throw error; },
    createConversation(input) { calls.push(input); return { id: "primary" }; },
  }, engine: {}, logger: { error() {} } });
  assert.equal(runner.resolveConversation({ owner: "user-a", conversationId: "deleted" }).id, "primary");
  assert.deepEqual(calls, [{ owner: "user-a", title: "主会话", idempotencyKey: "primary-conversation:user-a" }]);
});

test("subscription runner performs no work while the global switch is off", async () => {
  let queried = false;
  const runner = new SubscriptionRunner({
    config: { isProactiveEnabled: false },
    store: { listDueSubscriptions: () => { queried = true; return []; } },
    engine: {},
    logger: { error() {} },
  });
  assert.equal(await runner.tick(), 0);
  assert.equal(queried, false);
});

test("subscription API is owner isolated and enabling fails closed by default", async () => {
  const context = await startTestService();
  try {
    const source = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/conversations",
      method: "POST",
      owner: "user-a",
      body: { title: "来源会话" },
    });
    const created = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/subscriptions",
      method: "POST",
      owner: "user-a",
      body: {
        title: "定期项目检查",
        goal: "检查项目是否存在阻塞",
        intervalMinutes: 60,
        conversationId: source.payload.record.id,
        enabled: false,
      },
    });
    assert.equal(created.response.status, 201);
    assert.equal(created.payload.record.enabled, false);
    assert.equal(created.payload.record.conversationId, source.payload.record.id);

    const otherOwner = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/subscriptions/enable",
      method: "POST",
      owner: "user-b",
      body: { subscriptionId: created.payload.record.id, enabled: false },
    });
    assert.equal(otherOwner.response.status, 404);

    const blocked = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/subscriptions/enable",
      method: "POST",
      owner: "user-a",
      body: { subscriptionId: created.payload.record.id, enabled: true },
    });
    assert.equal(blocked.response.status, 503);
    assert.equal(blocked.payload.error.code, "proactive_tasks_disabled");
  } finally {
    await context.close();
  }
});
