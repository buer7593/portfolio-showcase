import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { loadConfig } from "../src/config.js";
import { AgentStore } from "../src/database.js";
import { RunEngine } from "../src/run-engine.js";
import { ToolRegistry } from "../src/tool-registry.js";

test("run engine continues the durable kernel loop after verified tools", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "grsai-loop-engine-"));
  const config = {
    ...loadConfig({
      AGENT_DB_PATH: path.join(directory, "agent.db"),
      AGENT_ENABLED: "1",
      AGENT_TOOL_EXECUTION_ENABLED: "1",
    }),
    modelApiKey: "configured",
  };
  const store = new AgentStore(config.databasePath);
  const conversation = store.createConversation({
    owner: "user-a",
    title: "循环测试",
    idempotencyKey: "conversation-loop-test",
  });
  const run = store.createRun({
    owner: "user-a",
    conversationId: conversation.id,
    goal: "查找主角资产并总结",
    idempotencyKey: "run-loop-test",
    maxSteps: 20,
    maxToolCalls: 30,
    deadlineAt: new Date(Date.now() + 60_000).toISOString(),
  });
  let continued = 0;
  const modelProvider = {
    async createPlan() {
      return {
        model: "gpt-test",
        mode: "tool_calling+python_loop",
        plan: {
          intent: "execute",
          summary: "先查询资产",
          steps: [
            {
              title: "执行 asset.search",
              toolName: "asset.search",
              toolVersion: "1",
              arguments: { query: "主角" },
              expectedState: {
                kernelCallId: "call-1",
                kernelIteration: 1,
                verifiedByToolResult: true,
              },
            },
          ],
        },
      };
    },
    async continueLoop({ results }) {
      continued += 1;
      assert.equal(results[0].callId, "call-1");
      assert.equal(results[0].result.verification.verified, true);
      return {
        model: "gpt-test",
        mode: "tool_calling+python_loop",
        finalText: "已找到主角资产。",
        plan: {
          intent: "answer",
          summary: "已找到主角资产。",
          steps: [
            {
              title: "整理并返回已验证结果",
              expectedState: {
                kernelLoopTerminal: true,
                finalText: "已找到主角资产。",
              },
            },
          ],
        },
      };
    },
    async storeToolResult() {
      return null;
    },
  };
  const engine = new RunEngine({
    config,
    store,
    modelProvider,
    toolRegistry: new ToolRegistry(),
    toolClient: {
      async execute() {
        return {
          ok: true,
          toolId: "asset.search",
          toolVersion: "1",
          result: { status: "succeeded", items: [{ id: "asset-1" }] },
        };
      },
    },
    cacheClient: null,
    logger: { error() {} },
  });
  try {
    await engine.start({
      owner: "user-a",
      role: "user",
      runId: run.id,
      signal: new AbortController().signal,
    });
    const completed = store.getRun("user-a", run.id);
    assert.equal(completed.status, "completed");
    assert.equal(completed.steps.length, 2);
    assert.equal(completed.result.finalText, "已找到主角资产。");
    assert.equal(continued, 1);
  } finally {
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("non-retryable duplicate tool failures short-circuit without downstream writes", async () => {
  let downstreamCalls = 0;
  const engine = new RunEngine({
    config: { isToolExecutionEnabled: true, isPaidEnabled: false, maxRunToolCalls: 30 },
    store: {
      getRunUsage: () => ({ tool_calls: 1, paid_batches_reserved: 0 }),
      createToolCall: () => ({ id: "call-a", isExisting: true }),
      getToolCallResult: () => ({ status: "failed", error: {
        code: "invalid_tool_arguments", message: "参数无效", statusCode: 400, retryable: false,
        whatHappened: "参数无效", legalValuesOrAccess: "使用合法参数", nextStep: "修正参数",
      } }),
    },
    modelProvider: {}, toolRegistry: {},
    toolClient: { async execute() { downstreamCalls += 1; } },
    cacheClient: {}, logger: { error() {} },
  });
  await assert.rejects(
    engine.executeTool({
      owner: "user-a", role: "user", run: { id: "run-a" }, step: { id: "step-a", arguments: {} },
      tool: { name: "inspect_image", version: "1", isPaid: false }, argumentsSha256: "hash", isApproved: false,
    }),
    (error) => error.code === "invalid_tool_arguments" && error.details.shortCircuited === true,
  );
  assert.equal(downstreamCalls, 0);
});
