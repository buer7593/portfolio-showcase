import assert from "node:assert/strict";
import test from "node:test";
import { startTestService } from "../agent-service/test/helpers.js";
import { ToolRegistry } from "../agent-service/src/tool-registry.js";
import { verifyToolResult } from "../agent-service/src/result-validator.js";
import { hashCanonicalJson } from "../agent-service/src/security.js";

test("canvas write verification requires exact project, parameters, monotonic revision and receipt", () => {
  const tool = new ToolRegistry().get("mandrama.canvas.update"), args = { projectId: "p", expectedRevision: 4, operations: [{ type: "node.remove", id: "draft:old" }] };
  const result = { canvasView: { projectId: "p", revision: 5, view: { schemaVersion: 1 } }, receipt: { operationId: "run:step", revision: 5, operation: "update", argumentsSha256: hashCanonicalJson({ action: "update", expectedRevision: 4, operations: args.operations }) } };
  const response = { ok: true, toolId: tool.name, toolVersion: tool.version, result };
  assert.equal(verifyToolResult({ tool, argumentsValue: args, response }).verified, true);
  for (const change of [value => value.canvasView.projectId = "other", value => value.canvasView.revision = 4, value => value.receipt.argumentsSha256 = "0".repeat(64), value => delete value.receipt]) {
    const invalid = structuredClone(response); change(invalid.result);
    assert.throws(() => verifyToolResult({ tool, argumentsValue: args, response: invalid }), { code: "canvas_receipt_unverified" });
  }
});

test("Agent canvas tools refuse a project outside the current run before approving or dispatching", async t => {
  const context = await startTestService({ isAgentEnabled: true, isToolExecutionEnabled: true });
  t.after(() => context.close());
  const owner = "canvas-user", store = context.service.store;
  const conversation = store.createConversation({ owner, title: "当前项目", projectId: "own-project", projectVersion: "v1" });
  const run = store.createRun({ owner, conversationId: conversation.id, projectId: "own-project", projectVersion: "v1", goal: "修改画布", idempotencyKey: "scope-test", maxSteps: 5, maxToolCalls: 5, deadlineAt: new Date(Date.now() + 30000).toISOString() });
  store.transitionRun({ owner, runId: run.id, from: ["queued"], to: "planning" });
  store.replaceRunSteps({ owner, runId: run.id, modelName: "fixture", modelMode: "fixture", steps: [{ title: "越界写入", toolName: "mandrama.canvas.update", toolVersion: "1", arguments: { projectId: "other-project", expectedRevision: 0, operations: [{ type: "node.remove", id: "draft:old" }] } }] });
  const planned = store.getRun(owner, run.id); let calls = 0;
  context.service.engine.toolClient.execute = async () => { calls++; throw Error("must not dispatch"); };
  await assert.rejects(context.service.engine.executeStep({ owner, role: "user", run: planned, step: planned.steps[0] }), { code: "tool_project_scope_mismatch" });
  assert.equal(calls, 0); assert.equal(store.getRun(owner, run.id).approvals.length, 0);
});
