export class SubscriptionRunner {
  constructor({ config, store, engine, logger }) {
    this.config = config;
    this.store = store;
    this.engine = engine;
    this.logger = logger;
    this.timer = null;
    this.running = false;
  }

  start() {
    if (!this.config.isProactiveEnabled || this.timer) return;
    this.timer = setInterval(() => void this.tick(), 60_000);
    this.timer.unref();
    void this.tick();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  async tick(now = new Date()) {
    if (!this.config.isProactiveEnabled || this.running) return 0;
    this.running = true;
    let started = 0;
    try {
      for (const subscription of this.store.listDueSubscriptions(now.toISOString(), 20)) {
        const scheduledFor = subscription.nextRunAt;
        const conversation = this.resolveConversation(subscription);
        const run = this.store.createRun({
          owner: subscription.owner,
          conversationId: conversation.id,
          goal: subscription.goal,
          idempotencyKey: `subscription:${subscription.id}:${scheduledFor}`,
          maxSteps: this.config.maxRunSteps,
          maxToolCalls: this.config.maxRunToolCalls,
          deadlineAt: new Date(
            Date.now() + this.config.maxRunMinutes * 60_000,
          ).toISOString(),
          intent: "execute",
          projectId: subscription.projectId,
          projectVersion: subscription.projectVersion,
        });
        const advanced = this.store.advanceSubscription({
          owner: subscription.owner,
          id: subscription.id,
          scheduledFor,
          runId: run.id,
        });
        if (!advanced) continue;
        this.store.createBusinessRef({
          owner: subscription.owner,
          refType: "subscription",
          externalId: `${subscription.id}:${scheduledFor}`,
          containerId: subscription.id,
          conversationId: conversation.id,
          runId: run.id,
        });
        if (run.status === "queued") {
          this.engine.enqueue({
            owner: subscription.owner,
            role: "user",
            runId: run.id,
          });
        }
        started += 1;
      }
    } catch (error) {
      this.logger.error("subscription.tick_failed", {
        error: error?.message || "Subscription tick failed",
      });
    } finally {
      this.running = false;
    }
    return started;
  }

  resolveConversation(subscription) {
    if (subscription.conversationId) {
      try {
        return this.store.getConversation(subscription.owner, subscription.conversationId);
      } catch (error) {
        if (error?.code !== "conversation_not_found" && error?.statusCode !== 404) throw error;
      }
    }
    return this.store.createConversation({
      owner: subscription.owner,
      title: "主会话",
      idempotencyKey: `primary-conversation:${subscription.owner}`,
    });
  }
}

export default SubscriptionRunner;
