import test from "node:test";
import assert from "node:assert/strict";

import { ImBotNotifier } from "../src/im-bot-notifier.js";

test("IM Bot returns verified final text once and never exposes a raw owner", async () => {
  let status = "linked";
  const calls = [];
  const store = {
    getBusinessRefByRun(owner, runId) {
      assert.equal(owner, "owner-a");
      assert.equal(runId, "run-1");
      return {
        externalId: "imsg-1",
        containerId: "im-1",
        status,
      };
    },
    updateBusinessRefStatus({ from, to }) {
      if (!from.includes(status)) return false;
      status = to;
      return true;
    },
    getRun() {
      return {
        id: "run-1",
        result: { verified: true, finalText: "已生成角色概念图。" },
        messages: [],
      };
    },
  };
  const notifier = new ImBotNotifier({
    store,
    agentCoreClient: {
      async sendImAgentResult(payload) {
        calls.push(payload);
        return { ok: true };
      },
    },
    logger: { error() {} },
  });

  assert.equal(await notifier.notify({ owner: "owner-a", runId: "run-1", status: "completed" }), true);
  assert.equal(await notifier.notify({ owner: "owner-a", runId: "run-1", status: "completed" }), false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].conversationId, "im-1");
  assert.equal(calls[0].replyToId, "imsg-1");
  assert.match(calls[0].content, /已生成角色概念图/);
  assert.doesNotMatch(calls[0].content, /owner-a/);
  assert.equal(status, "completed");
});
