import assert from "node:assert/strict";
import test from "node:test";

import { startTestService, signedRequest } from "./helpers.js";

async function createConversation(context, owner) {
  const result = await signedRequest({
    baseUrl: context.baseUrl,
    config: context.config,
    pathname: "/v1/conversations",
    method: "POST",
    owner,
    body: {},
  });
  assert.equal(result.response.status, 201);
  return result.payload.record;
}

const PRIVATE_SKILL = {
  skillKey: "safe-status-summary",
  name: "安全状态整理",
  trigger: "整理项目状态",
  allowedTools: ["account.get_context", "history.list"],
  inputSchema: {
    type: "object",
    properties: {},
    additionalProperties: false,
  },
  riskCeiling: "read",
  approvalNodes: [],
  stopConditions: ["无权限时停止"],
  acceptanceCriteria: ["只报告已验证状态"],
  failureRecovery: "依赖恢复后续跑。",
  instructions: "只读整理，不得写入或推断完成。",
};

test("project memory and consent stay isolated by owner and project version", async () => {
  const context = await startTestService();
  try {
    const initial = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/consent",
      owner: "memory-owner",
    });
    assert.equal(initial.response.status, 200);
    assert.equal(initial.payload.record.informed, false);
    assert.equal(initial.payload.record.optimizationEnabled, true);

    const optedOut = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/consent",
      method: "PUT",
      owner: "memory-owner",
      body: { projectId: "project-a", optimizationEnabled: false },
    });
    assert.equal(optedOut.payload.record.optimizationEnabled, false);
    assert.ok(optedOut.payload.record.purgeDueAt);

    const saved = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/memories",
      method: "PUT",
      owner: "memory-owner",
      body: {
        projectId: "project-a",
        projectVersion: "v3",
        memoryType: "visual_style",
        content: { palette: "ink-and-mint" },
      },
    });
    assert.equal(saved.response.status, 200);

    const own = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/memories?projectId=project-a&projectVersion=v3",
      owner: "memory-owner",
    });
    assert.equal(own.payload.records.length, 1);
    assert.equal(own.payload.records[0].content.palette, "ink-and-mint");

    const wrongVersion = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/memories?projectId=project-a&projectVersion=v2",
      owner: "memory-owner",
    });
    assert.equal(wrongVersion.payload.records.length, 0);

    const otherOwner = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/memories?projectId=project-a&projectVersion=v3",
      owner: "other-owner",
    });
    assert.equal(otherOwner.payload.records.length, 0);
  } finally {
    await context.close();
  }
});

test("disabled Skill versions remain fixed for existing runs but cannot start new runs", async () => {
  const context = await startTestService({ isSkillLearningEnabled: true });
  try {
    const owner = "skill-owner";
    const conversation = await createConversation(context, owner);
    const source = context.service.store.createRun({
      owner,
      conversationId: conversation.id,
      goal: "整理项目状态",
      idempotencyKey: "source-skill-run-0001",
      maxSteps: 20,
      maxToolCalls: 30,
      deadlineAt: new Date(Date.now() + 60_000).toISOString(),
    });
    for (const [from, to] of [
      [["queued"], "planning"],
      [["planning"], "running"],
      [["running"], "completed"],
    ]) {
      context.service.store.transitionRun({ owner, runId: source.id, from, to });
    }
    const draft = context.service.store.createSkillDraft({
      owner,
      sourceRunId: source.id,
      definition: PRIVATE_SKILL,
    });
    context.service.store.setSkillStatus({
      owner,
      skillId: draft.id,
      from: "draft",
      to: "validated",
    });
    const active = context.service.store.setSkillStatus({
      owner,
      skillId: draft.id,
      from: "validated",
      to: "active",
    });
    const existingRun = context.service.store.createRun({
      owner,
      conversationId: conversation.id,
      goal: "继续整理",
      idempotencyKey: "fixed-skill-run-0001",
      maxSteps: 20,
      maxToolCalls: 30,
      deadlineAt: new Date(Date.now() + 60_000).toISOString(),
      skillVersionId: active.id,
    });
    context.service.store.setSkillStatus({
      owner,
      skillId: active.id,
      from: "active",
      to: "disabled",
    });

    const fixed = context.service.engine.skillContext(owner, existingRun);
    assert.deepEqual(fixed.allowedTools, PRIVATE_SKILL.allowedTools);

    const denied = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/runs",
      method: "POST",
      owner,
      body: {
        conversationId: conversation.id,
        goal: "新任务不得使用停用版本",
        idempotencyKey: "disabled-skill-run-0001",
        skillVersionId: active.id,
      },
    });
    assert.equal(denied.response.status, 409);
    assert.equal(denied.payload.error.code, "skill_not_active");
  } finally {
    await context.close();
  }
});

test("builtin Skills ship with code and admin publishing creates an immutable global version", async () => {
  const context = await startTestService({ isSkillLearningEnabled: true });
  try {
    const builtins = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/skills",
      owner: "reader",
    });
    assert.ok(
      builtins.payload.records.some(
        (skill) => skill.id === "builtin-project-status-summary-v1",
      ),
    );

    const owner = "publisher";
    const conversation = await createConversation(context, owner);
    const source = context.service.store.createRun({
      owner,
      conversationId: conversation.id,
      goal: "发布 Skill 来源",
      idempotencyKey: "publish-source-run-0001",
      maxSteps: 20,
      maxToolCalls: 30,
      deadlineAt: new Date(Date.now() + 60_000).toISOString(),
    });
    for (const [from, to] of [
      [["queued"], "planning"],
      [["planning"], "running"],
      [["running"], "completed"],
    ]) {
      context.service.store.transitionRun({ owner, runId: source.id, from, to });
    }
    const draft = context.service.store.createSkillDraft({
      owner,
      sourceRunId: source.id,
      definition: PRIVATE_SKILL,
    });
    const validated = context.service.store.setSkillStatus({
      owner,
      skillId: draft.id,
      from: "draft",
      to: "validated",
    });
    const published = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/admin/skills/publish",
      method: "POST",
      owner: "admin",
      role: "admin",
      body: { skillId: validated.id, sourceOwner: owner },
    });
    assert.equal(published.response.status, 201);
    assert.equal(published.payload.record.scope, "global");
    assert.equal(published.payload.record.version, 1);

    const revoked = await signedRequest({
      baseUrl: context.baseUrl,
      config: context.config,
      pathname: "/v1/admin/skills/revoke",
      method: "POST",
      owner: "admin",
      role: "admin",
      body: { skillId: published.payload.record.id },
    });
    assert.equal(revoked.response.status, 200);
    assert.equal(revoked.payload.record.status, "revoked");
  } finally {
    await context.close();
  }
});
