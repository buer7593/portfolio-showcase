import test from "node:test";
import assert from "node:assert/strict";
import {
  startTestService,
  signedRequest,
  waitForRun,
} from "./helpers.js";
import { hashCanonicalJson } from "../src/security.js";
import { ModelProvider } from "../src/model-provider.js";
import { ToolRegistry } from "../src/tool-registry.js";
import { loadConfig } from "../src/config.js";

async function createConversation(context, owner = "user-a", extra = {}) {
  const result = await signedRequest({
    baseUrl: context.baseUrl,
    config: context.config,
    pathname: "/v1/conversations",
    method: "POST",
    body: extra,
    owner,
  });
  assert.equal(result.response.status, 201);
  return result.payload.record;
}

test("project conversations isolate list, detail, read, run, and stream access", async () => {
  const context = await startTestService();
  try {
    const projectA = await createConversation(context, "user-a", {
      title: "项目甲对话",
      idempotencyKey: "project-a-conversation-0001",
      projectId: "project-a",
      projectVersion: "version-a1",
    });
    const projectB = await createConversation(context, "user-a", {
      title: "项目乙对话",
      idempotencyKey: "project-b-conversation-0001",
      projectId: "project-b",
      projectVersion: "version-b1",
    });
    const reusedScope = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/conversations",
      method: "POST",
      body: {
        title: "不得复用项目甲的幂等键",
        idempotencyKey: "project-a-conversation-0001",
        projectId: "project-b",
        projectVersion: "version-b1",
      },
    });
    assert.equal(reusedScope.response.status, 409);
    assert.equal(reusedScope.payload.error.code, "idempotency_scope_mismatch");
    const legacy = await createConversation(context, "user-a", {
      title: "历史全局对话",
      idempotencyKey: "legacy-conversation-0001",
    });

    assert.equal(projectA.projectId, "project-a");
    assert.equal(projectA.projectVersion, "version-a1");

    const projectAList = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/conversations?projectId=project-a",
    });
    assert.equal(projectAList.response.status, 200);
    assert.deepEqual(projectAList.payload.records.map((item) => item.id), [projectA.id]);

    const globalList = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/conversations",
    });
    assert.equal(globalList.response.status, 200);
    assert.deepEqual(globalList.payload.records.map((item) => item.id), [legacy.id]);
    assert.ok(!globalList.payload.records.some((item) => item.id === projectB.id));

    const correctProject = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: `/v1/conversations/${projectA.id}/messages?projectId=project-a`,
    });
    assert.equal(correctProject.response.status, 200);
    assert.equal(correctProject.payload.conversation.id, projectA.id);

    const wrongProject = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: `/v1/conversations/${projectA.id}/messages?projectId=project-b`,
    });
    assert.equal(wrongProject.response.status, 404);
    assert.equal(wrongProject.payload.error.code, "conversation_not_found");

    const wrongRead = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: `/v1/conversations/${projectA.id}/read?projectId=project-b`,
      method: "POST",
      body: {},
    });
    assert.equal(wrongRead.response.status, 404);
    assert.equal(wrongRead.payload.error.code, "conversation_not_found");

    const wrongMessage = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: `/v1/conversations/${projectA.id}/messages`,
      method: "POST",
      body: {
        content: "不能写入另一个项目的会话",
        idempotencyKey: "project-mismatch-message-0001",
        projectId: "project-b",
        projectVersion: "version-b1",
      },
    });
    assert.equal(wrongMessage.response.status, 404);
    assert.equal(wrongMessage.payload.error.code, "conversation_not_found");

    const wrongRun = await createRun(
      context,
      projectA.id,
      "project-mismatch-run-0001",
      "user-a",
      { projectId: "project-b", projectVersion: "version-b1" },
    );
    assert.equal(wrongRun.response.status, 404);
    assert.equal(wrongRun.payload.error.code, "conversation_not_found");

    const projectARun = await createRun(
      context,
      projectA.id,
      "project-run-reuse-0001",
      "user-a",
      { projectId: "project-a", projectVersion: "version-a1" },
    );
    assert.equal(projectARun.response.status, 202);
    const reusedRunScope = await createRun(
      context,
      projectB.id,
      "project-run-reuse-0001",
      "user-a",
      { projectId: "project-b", projectVersion: "version-b1" },
    );
    assert.equal(reusedRunScope.response.status, 409);
    assert.equal(reusedRunScope.payload.error.code, "idempotency_scope_mismatch");

    const wrongStream = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: `/v1/conversations/${projectA.id}/stream?projectId=project-b`,
    });
    assert.equal(wrongStream.response.status, 404);
    assert.equal(wrongStream.payload.error.code, "conversation_not_found");

    const incompleteScope = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/conversations",
      method: "POST",
      body: { projectId: "project-a" },
    });
    assert.equal(incompleteScope.response.status, 400);
    assert.equal(incompleteScope.payload.error.code, "project_scope_incomplete");
  } finally {
    await context.close();
  }
});

async function createRun(context, conversationId, key, owner = "user-a", extra = {}) {
  return signedRequest({
    baseUrl: context.baseUrl,
    config: context.config,
    pathname: "/v1/runs",
    method: "POST",
    body: {
      conversationId,
      goal: "生成一张角色图",
      idempotencyKey: key,
      ...extra,
    },
    owner,
  });
}

test("conversation and run APIs isolate owners and preserve idempotency", async () => {
  const context = await startTestService();
  try {
    const conversation = await createConversation(context);
    const first = await createRun(
      context,
      conversation.id,
      "run-idempotency-0001",
      "user-a",
      { attachmentAssetIds: ["asset-markdown-1"] },
    );
    const second = await createRun(
      context,
      conversation.id,
      "run-idempotency-0001",
      "user-a",
      { attachmentAssetIds: ["asset-markdown-1"] },
    );
    assert.equal(first.response.status, 202);
    assert.equal(second.response.status, 202);
    assert.equal(first.payload.run.id, second.payload.run.id);

    const failed = await waitForRun(
      context.service.store,
      "user-a",
      first.payload.run.id,
      ["failed_recoverable"],
    );
    assert.equal(failed.error.code, "model_not_configured");
    assert.deepEqual(failed.messages[0].attachments, [{ assetId: "asset-markdown-1" }]);

    const otherOwner = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: `/v1/runs?id=${first.payload.run.id}`,
      owner: "user-b",
    });
    assert.equal(otherOwner.response.status, 404);
    assert.equal(otherOwner.payload.error.code, "run_not_found");

    const list = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: `/v1/runs?conversationId=${conversation.id}`,
    });
    assert.equal(list.response.status, 200);
    assert.equal(list.payload.records.length, 1);
  } finally {
    await context.close();
  }
});

test("agent model catalog is allowlisted and selected model is bound to the run", async () => {
  const context = await startTestService();
  try {
    const catalog = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/models",
    });
    assert.equal(catalog.response.status, 200);
    assert.ok(catalog.payload.records.some((record) => record.id === "auto"));
    assert.ok(catalog.payload.records.some((record) => record.id === context.config.routineModel));
    assert.ok(catalog.payload.records.some((record) => record.id === context.config.complexModel));
    assert.ok(catalog.payload.records.every((record) => !Object.hasOwn(record, "baseUrl")));

    const conversation = await createConversation(context);
    const selected = await createRun(
      context,
      conversation.id,
      "agent-model-selection-0001",
      "user-a",
      { agentModelId: context.config.routineModel },
    );
    assert.equal(selected.response.status, 202);
    assert.equal(selected.payload.run.modelName, context.config.routineModel);

    const rejected = await createRun(
      context,
      conversation.id,
      "agent-model-selection-0002",
      "user-a",
      { agentModelId: "unknown-provider-model" },
    );
    assert.equal(rejected.response.status, 422);
    assert.equal(rejected.payload.error.code, "agent_model_not_allowed");
  } finally {
    await context.close();
  }
});

test("conversation messages, activity, read state, and path cancellation stay owner scoped", async () => {
  const context = await startTestService();
  try {
    const conversation = await createConversation(context);
    const created = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: `/v1/conversations/${conversation.id}/messages`,
      method: "POST",
      body: {
        content: "请先回答这个问题",
        intent: "answer",
        idempotencyKey: "message-idempotency-0001",
      },
    });
    assert.equal(created.response.status, 202);
    assert.equal(created.payload.run.intent, "answer");
    await waitForRun(
      context.service.store,
      "user-a",
      created.payload.run.id,
      ["failed_recoverable"],
    );

    const messages = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: `/v1/conversations/${conversation.id}/messages`,
    });
    assert.equal(messages.response.status, 200);
    assert.equal(messages.payload.messages.length, 1);
    assert.equal(messages.payload.latestRun.id, created.payload.run.id);

    context.service.store.addAssistantMessage({
      owner: "user-a",
      conversationId: conversation.id,
      runId: created.payload.run.id,
      content: "一条未读回复",
    });
    const unread = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/activity",
    });
    assert.equal(unread.payload.activity.unreadConversations, 1);
    const read = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: `/v1/conversations/${conversation.id}/read`,
      method: "POST",
      body: {},
    });
    assert.equal(read.response.status, 200);
    assert.equal(read.payload.record.unreadCount, 0);

    const queued = context.service.store.createRun({
      owner: "user-a",
      conversationId: conversation.id,
      goal: "等待取消",
      idempotencyKey: "cancel-path-idempotency-01",
      maxSteps: 4,
      maxToolCalls: 4,
      deadlineAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const cancelled = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: `/v1/runs/${queued.id}/cancel`,
      method: "POST",
      body: {},
    });
    assert.equal(cancelled.response.status, 200);
    assert.equal(cancelled.payload.run.status, "cancelled");

    const otherOwner = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: `/v1/conversations/${conversation.id}/messages`,
      owner: "user-b",
    });
    assert.equal(otherOwner.response.status, 404);
  } finally {
    await context.close();
  }
});

test("native tool calls map provider-safe names back to shared contract ids", () => {
  const toolRegistry = new ToolRegistry();
  const selected = toolRegistry.selectForGoal("帮我生成一张角色图片", "user");
  assert.ok(selected.some((tool) => tool.name === "image.generate"));
  assert.ok(!selected.some((tool) => tool.name === "requirement.list"));
  const provider = new ModelProvider({
    config: {
      ...loadConfig(),
      modelApiKey: "configured",
      modelMode: "tool_calling",
    },
    toolRegistry,
  });
  const providerName = provider.toProviderToolName("image.generate");
  assert.doesNotMatch(providerName, /\./);
  const plan = provider.parsePlan({
    choices: [
      {
        message: {
          tool_calls: [
            {
              function: {
                name: providerName,
                arguments: JSON.stringify({
                  model: "gpt-image-2",
                  prompt: "猫",
                  count: 1,
                  aspectRatio: "1024x1024",
                }),
              },
            },
          ],
        },
      },
    ],
  });
  assert.equal(plan.steps[0].toolName, "image.generate");
  assert.equal(plan.steps[0].arguments.prompt, "猫");
});

test("tool-calling response schema is strict without weakening tool argument schemas", () => {
  const toolRegistry = new ToolRegistry();
  const provider = new ModelProvider({
    config: {
      ...loadConfig(),
      modelApiKey: "configured",
      modelMode: "tool_calling",
    },
    toolRegistry,
  });
  const request = provider.buildRequest({
    goal: "帮我生成一张角色图片",
    role: "user",
    model: "gpt-5.6-terra",
    reasoningEffort: "medium",
  });
  const responseStep =
    request.response_format.json_schema.schema.properties.steps.items;
  assert.deepEqual(Object.keys(responseStep.properties), ["title"]);
  assert.equal(responseStep.additionalProperties, false);
  assert.equal(
    request.response_format.json_schema.schema.additionalProperties,
    false,
  );

  const imageTool = request.tools.find(
    (tool) =>
      provider.fromProviderToolName(tool.function.name) === "image.generate",
  );
  assert.ok(imageTool);
  assert.equal(imageTool.function.parameters.additionalProperties, false);
  assert.deepEqual(
    imageTool.function.parameters.required,
    ["model", "prompt", "count", "aspectRatio"],
  );
});

test("paid tool waits for immutable approval and forwards the canonical hash", async () => {
  const outbound = [];
  const argumentsValue = {
    model: "gpt-image-2",
    prompt: "蓝色短发的侦探猫",
    count: 1,
    aspectRatio: "1024x1024",
  };
  const fakeFetch = async (url, options) => {
    const pathname = new URL(url).pathname;
    if (pathname === "/v1/chat/completions") {
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                summary: "生成角色图",
                steps: [
                  {
                    title: "生成角色图",
                    toolName: "image.generate",
                    toolVersion: "1",
                    arguments: argumentsValue,
                    expectedState: { generated: true },
                  },
                ],
              }),
            },
          },
        ],
      });
    }
    if (pathname === "/internal/agent-tools/v1/execute") {
      outbound.push({
        pathname,
        headers: options.headers,
        body: JSON.parse(options.body),
      });
      return Response.json({
        ok: true,
        toolId: "image.generate",
        toolVersion: 1,
        result: {
          status: "succeeded",
          count: 1,
          historyIds: ["history-1"],
          results: [{ assetId: "asset-1" }],
        },
      });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };
  const context = await startTestService({
    modelApiKey: "test-model-key",
    isToolExecutionEnabled: true,
    isPaidEnabled: true,
    priceCatalog: {
      "gpt-image-2": { currency: "CNY", maximum: 1 },
    },
    fetchImplementation: fakeFetch,
  });
  try {
    const conversation = await createConversation(context);
    const created = await createRun(
      context,
      conversation.id,
      "paid-run-idempotency-01",
    );
    let run = await waitForRun(
      context.service.store,
      "user-a",
      created.payload.run.id,
      ["awaiting_confirmation"],
    );
    assert.equal(run.approvals.length, 1);
    assert.equal(outbound.length, 0);
    assert.equal(run.messages.filter((message) => message.role === "assistant").length, 1);
    assert.equal(run.messages.at(-1).content, "生成角色图");
    const approval = run.approvals[0];
    assert.equal(approval.parametersHash, hashCanonicalJson(argumentsValue));

    const confirmed = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/runs/confirm",
      method: "POST",
      body: {
        runId: run.id,
        approvalId: approval.id,
        decision: "approved",
      },
    });
    assert.equal(confirmed.response.status, 200);
    run = await waitForRun(
      context.service.store,
      "user-a",
      run.id,
      ["completed"],
    );
    assert.equal(run.result.verified, true);
    assert.equal(run.messages.filter((message) => message.role === "assistant").length, 1);
    assert.equal(outbound.length, 1);
    assert.deepEqual(outbound[0].body.approval, {
      decision: "approve",
      toolId: "image.generate",
      argumentsSha256: hashCanonicalJson(argumentsValue),
    });
    assert.equal(
      outbound[0].headers["x-agent-owner"],
      "user-a",
    );
  } finally {
    await context.close();
  }
});

test("paid batches require confirmation and stop at the per-run hard limit", async () => {
  let toolExecutions = 0;
  const steps = Array.from({ length: 4 }, (_, index) => ({
    title: `付费批次 ${index + 1}`,
    toolName: "image.generate",
    toolVersion: "1",
    arguments: {
      model: "gpt-image-2",
      prompt: `角色图 ${index + 1}`,
      count: 1,
      aspectRatio: "1024x1024",
    },
    expectedState: { generated: true },
  }));
  const fakeFetch = async (url) => {
    const pathname = new URL(url).pathname;
    if (pathname === "/v1/chat/completions") {
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({ summary: "四个批次", steps }),
            },
          },
        ],
      });
    }
    if (pathname === "/internal/agent-tools/v1/execute") {
      toolExecutions += 1;
      return Response.json({
        ok: true,
        toolId: "image.generate",
        toolVersion: 1,
        result: {
          status: "succeeded",
          count: 1,
          historyIds: [`history-${toolExecutions}`],
          results: [{ assetId: `asset-${toolExecutions}` }],
        },
      });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };
  const context = await startTestService({
    modelApiKey: "test-model-key",
    isToolExecutionEnabled: true,
    isPaidEnabled: true,
    priceCatalog: {
      "gpt-image-2": { currency: "CNY", maximum: 1 },
    },
    fetchImplementation: fakeFetch,
  });
  try {
    const conversation = await createConversation(context);
    const created = await createRun(
      context,
      conversation.id,
      "paid-run-limit-0000001",
    );
    for (let index = 0; index < 4; index += 1) {
      const run = await waitForRun(
        context.service.store,
        "user-a",
        created.payload.run.id,
        ["awaiting_confirmation"],
      );
      const approval = run.approvals.find((item) => item.status === "pending");
      assert.ok(approval);
      const confirmation = await signedRequest({
        baseUrl: context.baseUrl,
        config: context.config,
        pathname: "/v1/runs/confirm",
        method: "POST",
        body: {
          runId: run.id,
          approvalId: approval.id,
          decision: "approved",
        },
      });
      assert.equal(confirmation.response.status, 200);
      if (index < 3) {
        await waitForRun(
          context.service.store,
          "user-a",
          run.id,
          index === 2 ? ["awaiting_confirmation"] : ["awaiting_confirmation"],
        );
      }
    }
    const stopped = await waitForRun(
      context.service.store,
      "user-a",
      created.payload.run.id,
      ["failed_recoverable"],
    );
    assert.equal(stopped.error.code, "run_paid_batch_limit");
    assert.equal(toolExecutions, 3);
  } finally {
    await context.close();
  }
});
