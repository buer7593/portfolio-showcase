import assert from "node:assert/strict";
import test from "node:test";
import { signedRequest, startTestService } from "./helpers.js";

const definition = {
  skillKey: "project-review", name: "项目检查", trigger: "检查当前项目",
  allowedTools: ["account.get_context"], inputSchema: { type: "object", properties: {}, additionalProperties: false },
  riskCeiling: "read", approvalNodes: [], stopConditions: ["无权访问时停止"], acceptanceCriteria: ["返回真实状态"],
  failureRecovery: "查询原任务状态", instructions: "只读取当前项目的状态，不生成媒体。"
};

function completedSource(context, owner, count = 1) {
  const store = context.service.store, conversation = store.createConversation({ owner, title: "技能来源", projectId: "project-a", projectVersion: "v1" });
  let run;
  for (let i = 0; i < count; i++) {
    run = store.createRun({ owner, conversationId: conversation.id, goal: "检查项目", idempotencyKey: `skill-source-${i}-${owner}`, maxSteps: 10, maxToolCalls: 10,
      deadlineAt: new Date(Date.now() + 60000).toISOString(), projectId: "project-a", projectVersion: "v1" });
    for (const [from, to] of [["queued", "planning"], ["planning", "running"], ["running", "completed"]]) store.transitionRun({ owner, runId: run.id, from: [from], to });
  }
  return { conversation, run };
}

test("owned skill lifecycle is audited atomically, and revocation stops pinned runs without deleting history", async () => {
  const context = await startTestService({ isSkillLearningEnabled: true });
  try {
    const owner = "skill-author", source = completedSource(context, owner, 100);
    const api = (pathname, body, extra = {}) => signedRequest({ baseUrl: context.baseUrl, config: context.config, pathname, owner, ...(body ? { method: "POST", body } : {}), ...extra });
    const draft = await api("/v1/skills/drafts", { sourceRunId: source.run.id, definition });
    assert.equal(draft.response.status, 201); const id = draft.payload.record.id;
    assert.equal((await api("/v1/skills/validate", { skillId: id })).payload.record.status, "validated");
    assert.equal((await api("/v1/skills/activate", { skillId: id })).payload.record.status, "active");
    let enqueued = 0; context.service.engine.enqueue = () => { enqueued++; };
    const request = { content: "使用已验证版本", idempotencyKey: "skill-pinned-message-01", skillVersionId: id, projectId: "project-a", projectVersion: "v1" };
    const started = await api(`/v1/conversations/${source.conversation.id}/messages`, request);
    assert.equal(started.response.status, 202); assert.equal(started.payload.run.skillVersionId, id);
    assert.deepEqual(started.payload.run.skill, { id, name: definition.name, scope: "private", version: 1, status: "active" });
    assert.equal(enqueued, 1);
    context.config.isSkillLearningEnabled = false;
    const disabled = await api("/v1/skills/activate", { skillId: id, active: false });
    assert.equal(disabled.response.status, 200, "stopping a skill must remain possible with learning switched off");
    const denied = await api("/v1/skills/activate", { skillId: id, active: true }); assert.equal(denied.response.status, 503);
    const revoked = await api("/v1/skills/revoke", { skillId: id }); assert.equal(revoked.payload.record.status, "revoked");
    const history = await api(`/v1/skills/events?skillId=${id}`);
    assert.deepEqual(history.payload.records.map(e => e.operation), ["revoked", "disabled", "active", "validated", "draft_created"]);
    assert.ok(history.payload.records.every(e => !Object.hasOwn(e, "actor")));
    assert.equal((await api(`/v1/skills/events?skillId=${id}`, null, { owner: "other-user" })).response.status, 404);
    assert.equal((await api("/v1/skills/revoke", { skillId: id }, { owner: "other-user" })).response.status, 404);
    await api("/v1/skills/revoke", { skillId: id });
    assert.equal((await api(`/v1/skills/events?skillId=${id}`)).payload.records.length, history.payload.records.length);
    const rejected = await api(`/v1/conversations/${source.conversation.id}/messages`, { ...request, idempotencyKey: "revoked-new-message-01" });
    assert.equal(rejected.response.status, 409); assert.equal(enqueued, 1);
    assert.throws(() => context.service.engine.skillContext(owner, started.payload.run), { code: "skill_not_active" });
    const historicalRun = context.service.store.getRun(owner, started.payload.run.id);
    assert.equal(historicalRun.skill.status, "revoked"); assert.equal(historicalRun.skill.version, 1);
  } finally { await context.close(); }
});

test("a failed skill audit write rolls back the lifecycle state", async () => {
  const context = await startTestService({ isSkillLearningEnabled: true });
  try {
    const owner = "atomic-author", { run } = completedSource(context, owner);
    const store = context.service.store, draft = store.createSkillDraft({ owner, sourceRunId: run.id, definition });
    store.database.exec("CREATE TEMP TRIGGER refuse_skill_audit BEFORE INSERT ON agent_skill_events BEGIN SELECT RAISE(ABORT, 'fixture audit failure'); END");
    assert.throws(() => store.setSkillStatus({ owner, skillId: draft.id, from: "draft", to: "validated" }), /fixture audit failure/);
    assert.equal(store.getSkill(owner, draft.id).status, "draft");
    assert.deepEqual(store.listSkillEvents(owner, draft.id).map(e => e.operation), ["draft_created"]);
    assert.throws(() => store.revokePrivateSkill({ owner, skillId: draft.id }), /fixture audit failure/);
    assert.equal(store.getSkill(owner, draft.id).status, "draft");
  } finally { await context.close(); }
});

test("shared skills retain immutable versions and require admin publication and revocation", async () => {
  const context = await startTestService({ isSkillLearningEnabled: true });
  try {
    const owner = "private-publisher", source = completedSource(context, owner), store = context.service.store;
    const draft = store.createSkillDraft({ owner, sourceRunId: source.run.id, definition });
    store.setSkillStatus({ owner, skillId: draft.id, from: "draft", to: "validated" });
    const api = (pathname, body, role = "user", actor = owner) => signedRequest({ baseUrl: context.baseUrl, config: context.config, pathname, method: body ? "POST" : "GET", body, role, owner: actor });
    assert.equal((await api("/v1/admin/skills/publish", { skillId: draft.id })).response.status, 403);
    const published = await api("/v1/admin/skills/publish", { skillId: draft.id, sourceOwner: owner }, "admin", "admin");
    assert.equal(published.response.status, 201); const shared = published.payload.record;
    const reader = completedSource(context, "reader"), pinned = store.createRun({ owner: "reader", conversationId: reader.conversation.id,
      goal: "使用共享方法", idempotencyKey: "shared-skill-reader-01", maxSteps: 5, maxToolCalls: 5, deadlineAt: new Date(Date.now() + 60000).toISOString(), skillVersionId: shared.id, projectId: "project-a", projectVersion: "v1" });
    const next = store.createSkillDraft({ owner, sourceRunId: source.run.id, definition: { ...definition, name: "项目检查第二版", instructions: "新步骤" } });
    assert.equal(next.version, 2); assert.equal(store.getRun("reader", pinned.id).skill.version, 1);
    assert.equal(store.getSkill("reader", shared.id).definition.instructions, definition.instructions);
    assert.equal((await api("/v1/admin/skills/revoke", { skillId: shared.id }, "user", "reader")).response.status, 403);
    assert.equal((await api("/v1/skills/revoke", { skillId: shared.id }, "user", "reader")).response.status, 403);
    const revoked = await api("/v1/admin/skills/revoke", { skillId: shared.id }, "admin", "admin");
    assert.equal(revoked.payload.record.status, "revoked");
    assert.throws(() => context.service.engine.skillContext("reader", pinned), { code: "skill_not_active" });
    const events = await api(`/v1/skills/events?skillId=${shared.id}`, null, "user", "reader");
    assert.deepEqual(events.payload.records.map(e => e.operation), ["revoked", "published"]);
    assert.equal((await api(`/v1/skills/events?skillId=${draft.id}`, null, "user", "reader")).response.status, 404);
  } finally { await context.close(); }
});

test("revocation during a tool call stops model continuation and recovery dispatch", async () => {
  const context = await startTestService({ isAgentEnabled: true, isToolExecutionEnabled: true,
    fetchImplementation: async () => { throw new Error("fixture prohibits provider network"); } });
  try {
    const owner = "revoked-in-flight", source = completedSource(context, owner), store = context.service.store, engine = context.service.engine;
    const draft = store.createSkillDraft({ owner, sourceRunId: source.run.id,
      definition: { ...definition, allowedTools: ["asset.search"] } });
    store.setSkillStatus({ owner, skillId: draft.id, from: "draft", to: "validated" });
    store.setSkillStatus({ owner, skillId: draft.id, from: "validated", to: "active" });
    const run = store.createRun({ owner, conversationId: source.conversation.id, goal: "检查资产", idempotencyKey: "revoke-during-tool-01",
      maxSteps: 10, maxToolCalls: 10, deadlineAt: new Date(Date.now() + 60000).toISOString(), skillVersionId: draft.id, projectId: "project-a", projectVersion: "v1" });
    let plans = 0, tools = 0, continuations = 0;
    engine.modelProvider = {
      async createPlan() { plans++; return { model: "fixture-model", mode: "fixture", plan: { intent: "execute", summary: "先查资产", steps: [
        { title: "查找资产", toolName: "asset.search", toolVersion: "1", arguments: { query: "主角" },
          expectedState: { kernelCallId: "call-1", kernelIteration: 1 } }
      ] } }; },
      async continueLoop() { continuations++; throw new Error("revoked method must not continue"); }
    };
    engine.toolClient = { async execute() {
      tools++;
      store.revokePrivateSkill({ owner, skillId: draft.id });
      return { ok: true, toolId: "asset.search", toolVersion: "1", result: { status: "succeeded", items: [] } };
    } };
    await engine.start({ owner, role: "user", runId: run.id, signal: new AbortController().signal });
    assert.equal(store.getRun(owner, run.id).status, "failed_recoverable");
    assert.equal(store.getRun(owner, run.id).error.code, "skill_not_active");
    await engine.resume({ owner, role: "user", runId: run.id, signal: new AbortController().signal });
    assert.deepEqual({ plans, tools, continuations }, { plans: 1, tools: 1, continuations: 0 });
    assert.equal(store.getRun(owner, run.id).steps[0].status, "completed", "already dispatched result remains preserved");
  } finally { await context.close(); }
});

test("revocation after a model failure blocks the automatic retry", async () => {
  const context = await startTestService({ fetchImplementation: async () => { throw new Error("fixture prohibits provider network"); } });
  try {
    const owner = "revoked-before-retry", source = completedSource(context, owner), store = context.service.store, engine = context.service.engine;
    const draft = store.createSkillDraft({ owner, sourceRunId: source.run.id, definition });
    store.setSkillStatus({ owner, skillId: draft.id, from: "draft", to: "validated" });
    store.setSkillStatus({ owner, skillId: draft.id, from: "validated", to: "active" });
    const run = { id: source.run.id, skillVersionId: draft.id };
    let calls = 0;
    engine.modelProvider = { async createPlan() { calls++; store.revokePrivateSkill({ owner, skillId: draft.id }); throw new Error("fixture first model failure"); } };
    await assert.rejects(engine.createPlanWithOneRetry(owner, "检查项目", "user", engine.skillContext(owner, run), "", run), { code: "skill_not_active" });
    assert.equal(calls, 1);
  } finally { await context.close(); }
});
