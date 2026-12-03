import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const webpush = require(process.env.AGENT_WEB_PUSH_MODULE || "web-push");

function notificationSource(tag) {
  const value = String(tag || "");
  if (value.includes("approval")) return "approval";
  if (value.includes("generation")) return "generation";
  if (value.includes("task")) return "task";
  if (value.includes("system")) return "system";
  return "agent";
}

function buildNotificationEnvelope({ title, body, tag, runId }) {
  const source = notificationSource(tag);
  const targetId = String(runId || "").slice(0, 200);
  return Object.freeze({
    kind: String(tag || "agent-update").slice(0, 50),
    title: String(title || "绘猫猫").slice(0, 100),
    body: String(body || "任务状态已更新。").slice(0, 300),
    targetType: targetId ? "run" : "",
    targetId,
    source,
    eventKey: `${source}:${String(tag || "agent-update")}:${targetId || "global"}`.slice(0, 200),
    publicUrl: targetId ? `/?agentRun=${encodeURIComponent(targetId)}#agent` : "/#agent",
    sensitive: false,
  });
}

export class PushNotifier {
  constructor({ config, agentCoreClient, logger, webPushImplementation = webpush }) {
    this.config = config;
    this.agentCoreClient = agentCoreClient;
    this.logger = logger;
    this.webpush = webPushImplementation;
    this.enabled = Boolean(
      config.agentCoreEnabled
      && agentCoreClient
      && config.webPushPublicKey
      && config.webPushPrivateKey
    );
    if (this.enabled) {
      this.webpush.setVapidDetails(
        config.webPushSubject,
        config.webPushPublicKey,
        config.webPushPrivateKey,
      );
    }
  }

  async notify({ owner, role = "user", title, body, tag, runId, urgency = "normal" }) {
    const envelope = buildNotificationEnvelope({ title, body, tag, runId });
    let persisted = false;
    if (this.config.agentCoreEnabled && typeof this.agentCoreClient?.addNotification === "function") {
      try {
        await this.agentCoreClient.addNotification({ owner, role, ...envelope });
        persisted = true;
      } catch (error) {
        this.logger.error("notification.persist.failed", { owner, runId, error: error?.message || "failed" });
      }
    }
    if (!this.enabled) return { enabled: false, persisted, sent: 0, removed: 0 };
    let records = [];
    try {
      const payload = await this.agentCoreClient.listPushSubscriptions({ owner, role });
      records = Array.isArray(payload.records) ? payload.records : [];
    } catch (error) {
      this.logger.error("push.subscription.list_failed", { owner, error: error.message });
      return { enabled: true, sent: 0, removed: 0 };
    }
    let sent = 0;
    let removed = 0;
    const message = JSON.stringify({
      title: envelope.title,
      body: envelope.body,
      tag: String(tag || "huimaomao-agent").slice(0, 32),
      url: envelope.publicUrl,
    });
    for (const subscription of records) {
      try {
        await this.webpush.sendNotification(subscription, message, {
          TTL: 60 * 60,
          urgency,
          topic: String(tag || "agent-update").replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 32),
          timeout: 10_000,
        });
        sent += 1;
      } catch (error) {
        if ([404, 410].includes(Number(error?.statusCode))) {
          await this.agentCoreClient.deletePushSubscription({
            owner,
            role,
            endpoint: subscription.endpoint,
          }).catch(() => {});
          removed += 1;
        } else {
          this.logger.error("push.delivery.failed", {
            owner,
            statusCode: error?.statusCode || 0,
          });
        }
      }
    }
    return { enabled: true, persisted, sent, removed };
  }
}

export { buildNotificationEnvelope, notificationSource };
