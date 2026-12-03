import assert from "node:assert/strict";
import test from "node:test";

import { PushNotifier } from "../src/push-notifier.js";

test("push notifier sends generic task updates and removes expired endpoints", async () => {
  const removed = [];
  const deliveries = [];
  const notices = [];
  const subscriptions = [
    { endpoint: "https://push.example.com/live", keys: { p256dh: "key", auth: "auth" } },
    { endpoint: "https://push.example.com/gone", keys: { p256dh: "key", auth: "auth" } },
  ];
  const core = {
    async addNotification(request) { notices.push(request); return { notification: { id: "notice-a" } }; },
    async listPushSubscriptions() {
      return { records: subscriptions };
    },
    async deletePushSubscription(request) {
      removed.push(request.endpoint);
      return { deleted: true };
    },
  };
  const transport = {
    setVapidDetails() {},
    async sendNotification(subscription, payload, options) {
      deliveries.push({ subscription, payload: JSON.parse(payload), options });
      if (subscription.endpoint.endsWith("/gone")) {
        const error = new Error("expired");
        error.statusCode = 410;
        throw error;
      }
      return { statusCode: 201 };
    },
  };
  const notifier = new PushNotifier({
    config: {
      agentCoreEnabled: true,
      webPushPublicKey: "public",
      webPushPrivateKey: "private",
      webPushSubject: "https://example.invalid",
    },
    agentCoreClient: core,
    logger: { error() {} },
    webPushImplementation: transport,
  });
  const result = await notifier.notify({
    owner: "user-a",
    title: "绘猫猫已完成任务",
    body: "任务结果已经准备好。",
    tag: "agent-completed",
    runId: "run-a",
  });
  assert.deepEqual(result, { enabled: true, persisted: true, sent: 1, removed: 1 });
  assert.equal(notices[0].eventKey, "agent:agent-completed:run-a");
  assert.equal(notices[0].source, "agent");
  assert.equal(deliveries[0].payload.url, "/?agentRun=run-a#agent");
  assert.equal(deliveries[0].payload.body.includes("任务结果"), true);
  assert.deepEqual(removed, ["https://push.example.com/gone"]);
});

test("notification remains durable when web push is disabled", async () => {
  const notices = [];
  const notifier = new PushNotifier({
    config: { agentCoreEnabled: true, webPushPublicKey: "", webPushPrivateKey: "" },
    agentCoreClient: { async addNotification(value) { notices.push(value); } },
    logger: { error() {} },
  });
  assert.deepEqual(await notifier.notify({ owner: "user-a", tag: "agent-approval", runId: "run-a" }), {
    enabled: false, persisted: true, sent: 0, removed: 0,
  });
  assert.equal(notices[0].source, "approval");
});
