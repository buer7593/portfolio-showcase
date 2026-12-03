import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { ModelProvider } from "../src/model-provider.js";
import { ToolRegistry } from "../src/tool-registry.js";

function configured(overrides = {}) {
  return {
    ...loadConfig({
      AGENT_INTERNAL_TOKEN: "test-service-token-1234567890",
      AGENT_OWNER_SECRET: "test-signing-secret-that-is-at-least-32-characters",
      AGENT_MODEL_API_KEY: "configured",
      AGENT_CORE_ENABLED: "1",
    }),
    ...overrides,
  };
}

test("model provider delegates plan preparation and finalization to Python core", async () => {
  const calls = [];
  const agentCoreClient = {
    async preparePlan(input) {
      calls.push(["prepare", input]);
      return {
        request: {
          model: input.model,
          messages: [{ role: "user", content: input.goal }],
        },
      };
    },
    async finalizePlan(input) {
      calls.push(["finalize", input]);
      return {
        plan: {
          intent: "answer",
          summary: "已通过绘猫猫 Python 内核规划",
          steps: [{ title: "回答用户" }],
        },
      };
    },
  };
  const provider = new ModelProvider({
    config: configured(),
    toolRegistry: new ToolRegistry(),
    agentCoreClient,
    fetchImplementation: async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "{\"ignored\":true}" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  const result = await provider.createPlan({
    owner: "user-a",
    role: "user",
    goal: "回答一个问题",
    isComplex: false,
  });
  assert.equal(result.plan.intent, "answer");
  assert.equal(result.mode, "tool_calling+python_core");
  assert.deepEqual(calls.map(([name]) => name), ["prepare", "finalize"]);
  assert.equal(calls[0][1].owner, "user-a");
  assert.ok(calls[0][1].tools.length > 0);
});

test("full kernel context is owner scoped and messages sync idempotently by run", async () => {
  const calls = [];
  const agentCoreClient = {
    async ensureConversation(input) {
      calls.push(["ensure", input]);
      return { conversation: { id: input.conversationId } };
    },
    async buildContext(input) {
      calls.push(["context", input]);
      return {
        context: {
          profile: { content_md: "偏好简洁回答" },
          memories: [{ scope: "project", content: "固定水墨画风" }],
          messages: [{ role: "user", content: "上一轮" }],
        },
      };
    },
    async appendMessage(input) {
      calls.push(["append", input]);
      return { message: { id: input.messageId } };
    },
    async preparePlan(input) {
      calls.push(["prepare", input]);
      return {
        request: {
          model: input.model,
          messages: [{ role: "user", content: input.goal }],
        },
      };
    },
    async finalizePlan(input) {
      calls.push(["finalize", input]);
      return {
        plan: {
          intent: "answer",
          summary: "沿用项目画风回答",
          steps: [{ title: "回答用户" }],
        },
      };
    },
  };
  const provider = new ModelProvider({
    config: configured(),
    toolRegistry: new ToolRegistry(),
    agentCoreClient,
    fetchImplementation: async () => Response.json({ choices: [{ message: {} }] }),
  });
  await provider.createPlan({
    owner: "user-a",
    role: "user",
    goal: "继续完善角色",
    isComplex: false,
    runId: "run-1",
    conversationId: "conv-1",
    projectId: "project-1",
    projectVersion: "v2",
    memorySummary: "旧项目记忆",
  });
  assert.deepEqual(
    calls.map(([name]) => name),
    ["ensure", "append", "context", "prepare", "finalize", "append"],
  );
  assert.equal(calls[1][1].messageId, "run:run-1:user");
  assert.equal(calls[1][1].messageRole, "user");
  assert.equal(calls[5][1].messageId, "run:run-1:assistant:plan");
  assert.equal(calls[5][1].messageRole, "assistant");
  const scoped = JSON.parse(calls[3][1].memorySummary);
  assert.equal(scoped.legacyProjectMemory, "旧项目记忆");
  assert.equal(scoped.kernel.memories[0].content, "固定水墨画风");
});

test("full kernel loop owns model-tool feedback while Node keeps tool authority", async () => {
  const calls = [];
  const loop = {
    id: "run-loop",
    status: "awaiting_model",
    iteration: 0,
    pendingCalls: [],
    finalText: "",
    modelRequest: {
      model: "gpt-test",
      messages: [{ role: "user", content: "查询资产" }],
      tools: [],
    },
  };
  const agentCoreClient = {
    async ensureConversation() {},
    async appendMessage() {},
    async buildContext() {
      return { context: { memories: [] } };
    },
    async startLoop(input) {
      calls.push(["start", input]);
      return { loop };
    },
    async advanceLoop(input) {
      calls.push(["advance", input]);
      return {
        loop: {
          ...loop,
          status: "awaiting_tools",
          iteration: 1,
          modelRequest: null,
          pendingCalls: [
            {
              id: "call-1",
              name: "asset.search",
              version: "1",
              arguments: { query: "主角" },
            },
          ],
        },
      };
    },
  };
  const provider = new ModelProvider({
    config: configured(),
    toolRegistry: new ToolRegistry(),
    agentCoreClient,
    fetchImplementation: async () =>
      Response.json({
        choices: [
          {
            message: {
              tool_calls: [
                {
                  id: "call-1",
                  function: { name: "grsai_asset_d_list", arguments: "{}" },
                },
              ],
            },
          },
        ],
      }),
  });
  const result = await provider.createPlan({
    owner: "user-a",
    role: "user",
    goal: "查询资产",
    runId: "run-loop",
    conversationId: "conv-loop",
  });
  assert.equal(result.mode, "tool_calling+python_loop");
  assert.equal(result.plan.steps[0].toolName, "asset.search");
  assert.equal(result.plan.steps[0].expectedState.kernelCallId, "call-1");
  assert.deepEqual(calls.map(([name]) => name), ["start", "advance"]);
});

test("core failure falls back only when the explicit fallback switch is enabled", async () => {
  const toolRegistry = new ToolRegistry();
  const fetchImplementation = async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                intent: "answer",
                summary: "回落结果",
                steps: [{ title: "回答" }],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  const fallbackProvider = new ModelProvider({
    config: configured({ agentCoreFallbackEnabled: true }),
    toolRegistry,
    agentCoreClient: {
      async preparePlan() {
        throw new Error("offline");
      },
    },
    fetchImplementation,
  });
  const result = await fallbackProvider.createPlan({
    owner: "user-a",
    role: "user",
    goal: "回答",
    isComplex: false,
  });
  assert.equal(result.plan.summary, "回落结果");
  assert.equal(result.mode, "tool_calling");
  assert.equal(fallbackProvider.lastCoreMode, "fallback");

  const strictProvider = new ModelProvider({
    config: configured({ agentCoreFallbackEnabled: false }),
    toolRegistry,
    agentCoreClient: {
      async preparePlan() {
        throw new Error("offline");
      },
    },
    fetchImplementation,
  });
  await assert.rejects(
    strictProvider.createPlan({
      owner: "user-a",
      role: "user",
      goal: "回答",
      isComplex: false,
    }),
    /offline/,
  );
});

test("agent core URL is locked to loopback port 3014", () => {
  assert.throws(
    () =>
      loadConfig({
        AGENT_CORE_URL: "https://example.com:3014",
        AGENT_INTERNAL_TOKEN: "test-service-token-1234567890",
        AGENT_OWNER_SECRET: "test-signing-secret-that-is-at-least-32-characters",
      }),
    /loopback port 3014/,
  );
});
