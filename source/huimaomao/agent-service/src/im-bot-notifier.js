function safeResultText(run, fallback) {
  const finalText = String(run?.result?.finalText || "").trim();
  if (finalText) return finalText.slice(0, 12_000);
  const assistant = [...(run?.messages || [])]
    .reverse()
    .find((message) => message.role === "assistant" && String(message.content || "").trim());
  return String(assistant?.content || fallback).trim().slice(0, 12_000);
}

export class ImBotNotifier {
  constructor({ store, agentCoreClient, logger }) {
    this.store = store;
    this.agentCoreClient = agentCoreClient;
    this.logger = logger;
  }

  async notify({ owner, role = "user", runId, status }) {
    if (!this.agentCoreClient) return false;
    const reference = this.store.getBusinessRefByRun(owner, runId, "im");
    if (!reference) return false;
    const allowedFrom = status === "awaiting_confirmation"
      ? ["linked"]
      : ["linked", "awaiting_confirmation"];
    const sending = `${status}_sending`;
    if (!this.store.updateBusinessRefStatus({
      owner,
      runId,
      refType: "im",
      from: allowedFrom,
      to: sending,
    })) return false;
    try {
      const run = this.store.getRun(owner, runId);
      const content = this.messageFor(run, status);
      await this.agentCoreClient.sendImAgentResult({
        owner,
        role,
        conversationId: reference.containerId,
        replyToId: reference.externalId,
        content,
      });
      this.store.updateBusinessRefStatus({
        owner,
        runId,
        refType: "im",
        from: [sending],
        to: status,
      });
      return true;
    } catch (error) {
      this.store.updateBusinessRefStatus({
        owner,
        runId,
        refType: "im",
        from: [sending],
        to: reference.status,
      });
      this.logger.error("im.bot.notify_failed", {
        owner,
        runId,
        status,
        error: error?.message || "IM Bot notification failed",
      });
      return false;
    }
  }

  messageFor(run, status) {
    const link = `/?agentRun=${encodeURIComponent(run.id)}#agent`;
    if (status === "awaiting_confirmation") {
      return `绘猫猫已暂停任务，等待发起人确认后继续。\n${link}`;
    }
    if (status === "failed_recoverable") {
      return `绘猫猫暂时无法继续，这个任务可以安全续跑。\n${link}`;
    }
    if (status === "cancelled") {
      return `绘猫猫任务已由发起人取消。\n${link}`;
    }
    return `${safeResultText(run, "绘猫猫已完成任务。")}\n${link}`;
  }
}

export default ImBotNotifier;
