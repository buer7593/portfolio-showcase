import test from "node:test";
import assert from "node:assert/strict";

import { signedRequest, startTestService, waitForRun } from "./helpers.js";

test("IM APIs preserve signed owner and fixed kernel routes", async () => {
  const calls = [];
  const context = await startTestService({
    agentCoreEnabled: true,
    agentCoreClient: {
      async request(pathname, request) {
        calls.push({ pathname, request });
        if (pathname === "/v2/im/conversations/create") {
          return { ok: true, conversation: { id: "im-1", kind: "direct" } };
        }
        if (pathname === "/v2/im/messages/send") {
          return { ok: true, message: { id: "imsg-1", content: request.payload.content } };
        }
        throw new Error(`unexpected kernel route ${pathname}`);
      },
    },
  });
  try {
    const conversation = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/im/conversations",
      method: "POST",
      owner: "user-a",
      body: { kind: "direct", memberUserIds: ["hm:peer"] },
    });
    assert.equal(conversation.response.status, 201);

    const message = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/im/messages",
      method: "POST",
      owner: "user-a",
      body: {
        conversationId: "im-1",
        content: "@绘猫猫 帮我整理任务",
        idempotencyKey: "im-client-message-1",
      },
    });
    assert.equal(message.response.status, 201);
    assert.equal(calls[0].request.owner, "user-a");
    assert.equal(calls[0].request.payload.owner, undefined);
    assert.deepEqual(calls.map((call) => call.pathname), [
      "/v2/im/conversations/create",
      "/v2/im/messages/send",
    ]);
  } finally {
    await context.close();
  }
});

test("IM message query rejects an invalid limit before the kernel call", async () => {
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
    const result = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/im/messages?conversationId=im-1&limit=201",
    });
    assert.equal(result.response.status, 400);
    assert.equal(called, false);
  } finally {
    await context.close();
  }
});

test("@绘猫猫 message creates one owner-scoped Agent run and business reference", async () => {
  const context = await startTestService({
    agentCoreEnabled: true,
    agentCoreClient: {
      async request(pathname, request) {
        assert.equal(pathname, "/v2/im/messages/send");
        return {
          ok: true,
          message: {
            id: "imsg-agent-1",
            conversationId: request.payload.conversationId,
            content: request.payload.content,
            agentMentioned: true,
          },
        };
      },
      async sendImAgentResult() {
        return { ok: true, message: { id: "imsg-bot-1" } };
      },
    },
  });
  try {
    const result = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/im/messages",
      method: "POST",
      owner: "user-a",
      body: {
        conversationId: "im-1",
        content: "@绘猫猫 帮我整理任务",
        idempotencyKey: "im-client-message-1",
      },
    });
    assert.equal(result.response.status, 201);
    assert.equal(result.payload.agentRun.goal, "帮我整理任务");
    const reference = context.service.store.getBusinessRefByRun(
      "user-a",
      result.payload.agentRun.id,
      "im",
    );
    assert.equal(reference.externalId, "imsg-agent-1");
    assert.equal(reference.containerId, "im-1");
    assert.throws(
      () => context.service.store.getRun("user-b", result.payload.agentRun.id),
      /Run not found/,
    );
    const duplicate = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/im/messages",
      method: "POST",
      owner: "user-a",
      body: {
        conversationId: "im-1",
        content: "@绘猫猫 帮我整理任务",
        idempotencyKey: "im-client-message-1",
      },
    });
    assert.equal(duplicate.response.status, 201);
    assert.equal(duplicate.payload.agentRun.id, result.payload.agentRun.id);
    await waitForRun(
      context.service.store,
      "user-a",
      result.payload.agentRun.id,
      ["failed_recoverable"],
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
  } finally {
    await context.close();
  }
});
