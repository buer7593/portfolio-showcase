import { HttpError, actionableError } from "./errors.js";
import {resolveStudioInputs} from './database.js';
import { hashCanonicalJson } from "./security.js";
import { verifyToolResult } from "./result-validator.js";
import { executeMcpTool, inspectMcpTool, inspectProjectImageIntent, inspectProjectUpscaleIntent, inspectProjectSpeechIntent } from "./tool-client.js";
import { fileURLToPath } from "node:url";
import {
  CACHE_COLLECTIONS,
  hashNgramEmbedding,
} from "../../cache-semantic.js";
import {
  capabilityRegistrySummary,
  loadMandramaCapabilityRegistry,
} from "../../src/mandrama/capability-registry.js";
import {
  compileMandramaShot,
  prepareMandramaPlanningIntake,
} from "../../src/mandrama/fusion-orchestrator.js";
import { loadSeedanceRuleBundle } from "../../src/mandrama/vendor-adapters/seedance-rule-adapter.js";
import { buildRenderDependencyReport } from "../../src/mandrama/vendor-adapters/vimax-planning-adapter.js";

const STARTABLE_STATUSES = ["queued"];
const RESUMABLE_STATUSES = ["failed_recoverable"];
const RUNNABLE_STATUSES = ["running", "failed_recoverable"];
const REPOSITORY_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LOCAL_MANDRAMA_FUSION_TOOLS = new Set([
  "mandrama.fusion.capabilities.read",
  "mandrama.fusion.planning.intake",
  "mandrama.fusion.shot.compile_dry_run",
  "mandrama.fusion.render.preflight",
]);
const FORBIDDEN_LOCAL_TOOL_FIELDS = new Set([
  "provider", "providerid", "providerselection", "providercallsallowed",
  "modelid", "apikey", "credential", "credentials", "shell", "command",
  "execute", "execution", "executionauthority", "paid", "payment",
  "costauthorization", "costauthorizationid",
]);

let seedanceRuleBundlePromise = null;

function dateKey(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function errorDetails(error) {
  const statusCode = Number(error.statusCode || 500);
  const callLimitReached = error.code === "model_call_limit_reached";
  return {
    code: error.code || "agent_execution_failed",
    message: error.message || "Agent execution failed",
    statusCode,
    retryable: typeof error.retryable === "boolean" ? error.retryable : statusCode >= 500,
    ...(error.details?.receipt?.kind==='project-image-attempts'?{receipt:error.details.receipt,attempts:error.details.attempts,unresolvedAttemptIds:error.details.unresolvedAttemptIds}:{}),
    ...actionableError({
      whatHappened: error.message || "Agent execution failed",
      legalValuesOrAccess: error.details?.legalValuesOrAccess || (callLimitReached ? "本次运行的调用上限不会重置，已核验操作和项目写入保持。" : "请核对工具参数、资产权限和当前开关"),
      nextStep: error.details?.nextStep || (callLimitReached ? "查看已核验执行结果和项目当前内容，不要重复已完成写入；只针对未完成部分发送后续请求。" : statusCode >= 500 ? "稍后使用同一幂等键对账" : "修正输入后再试"),
      retryable: typeof error.retryable === "boolean" ? error.retryable : statusCode >= 500,
    }),
  };
}

async function executeMandramaFusionLocalTool({
  owner,
  run,
  toolName,
  argumentsValue = {},
  repositoryRoot = REPOSITORY_ROOT,
}) {
  if (!LOCAL_MANDRAMA_FUSION_TOOLS.has(toolName)) {
    throw new HttpError(400, "unknown_local_tool", `Unknown local fusion tool: ${toolName}`);
  }
  if (!argumentsValue || typeof argumentsValue !== "object" || Array.isArray(argumentsValue)) {
    throw new HttpError(400, "invalid_tool_arguments", "Local fusion tool arguments must be an object");
  }
  const requestedOwner = String(argumentsValue.ownerId || "").trim();
  const requestedProject = String(argumentsValue.projectId || "").trim();
  const runProject = String(run?.projectId || "").trim();
  if (!requestedOwner || requestedOwner !== String(owner || "").trim()) {
    throw new HttpError(403, "tool_owner_scope_mismatch", "Local fusion tool owner scope does not match the run");
  }
  if (!requestedProject || !runProject || requestedProject !== runProject) {
    throw new HttpError(403, "tool_project_scope_mismatch", "Local fusion tool project scope does not match the run");
  }
  assertNoExecutionFields(argumentsValue);

  const { ownerId: _ownerId, projectId, ...input } = argumentsValue;
  let data;
  if (toolName === "mandrama.fusion.capabilities.read") {
    const registry = await loadMandramaCapabilityRegistry({ rootDir: repositoryRoot });
    const requestedIds = new Set(input.capabilityIds || []);
    const records = registry.records.filter((record) => (
      (!requestedIds.size || requestedIds.has(record.id))
      && (!input.sourceProject || record.sourceProject === input.sourceProject)
      && (!input.disposition || record.disposition === input.disposition)
      && (!input.implementationState || record.implementationState === input.implementationState)
    ));
    data = Object.freeze({
      taskKey: registry.taskKey,
      planId: registry.planId,
      planRevision: registry.planRevision,
      planSha256: registry.planSha256,
      totals: registry.totals,
      filteredSummary: capabilityRegistrySummary(records),
      records: Object.freeze(records),
    });
  } else if (toolName === "mandrama.fusion.planning.intake") {
    data = prepareMandramaPlanningIntake({ ...input, projectId });
  } else if (toolName === "mandrama.fusion.shot.compile_dry_run") {
    if (input.seedanceClip?.project_id !== projectId) {
      throw new HttpError(403, "tool_project_scope_mismatch", "Seedance clip belongs to a different project");
    }
    if (!seedanceRuleBundlePromise) seedanceRuleBundlePromise = loadSeedanceRuleBundle();
    const seedanceBundle = await seedanceRuleBundlePromise;
    data = compileMandramaShot({ ...input, projectId, seedanceBundle });
  } else {
    data = buildRenderDependencyReport(input);
  }

  return Object.freeze({
    ok: true,
    toolId: toolName,
    toolVersion: 1,
    result: Object.freeze({
      status: "verified",
      scope: Object.freeze({ ownerId: requestedOwner, projectId: requestedProject }),
      readOnly: true,
      paid: false,
      executionAuthority: "none",
      shellAllowed: false,
      providerCallsAllowed: false,
      writesAuthoritativeState: false,
      data,
    }),
  });
}

function assertNoExecutionFields(value, path = "arguments") {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoExecutionFields(item, `${path}[${index}]`));
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    const normalizedKey = key.replaceAll(/[^a-z0-9]/giu, "").toLowerCase();
    if (FORBIDDEN_LOCAL_TOOL_FIELDS.has(normalizedKey)) {
      throw new HttpError(400, "local_tool_execution_field_forbidden", `${path}.${key} is forbidden for local fusion tools`);
    }
    assertNoExecutionFields(child, `${path}.${key}`);
  }
}

export class RunEngine {
  constructor({
    config,
    store,
    modelProvider,
    toolRegistry,
    toolClient,
    cacheClient,
    logger,
    pushNotifier = null,
    imBotNotifier = null,
  }) {
    this.config = config;
    this.store = store;
    this.modelProvider = modelProvider;
    this.toolRegistry = toolRegistry;
    this.toolClient = toolClient;
    this.cacheClient = cacheClient;
    this.logger = logger;
    this.pushNotifier = pushNotifier;
    this.imBotNotifier = imBotNotifier;
    this.activeRuns = new Set();
    this.abortControllers = new Map();
    this.activeOwners = new Map();
    this.queuedJobs = [];
    this.queuedRunIds = new Set();
  }

  enqueue({ owner, role, runId, isResume = false }) {
    this.schedule({ owner, role, runId, mode: isResume ? "resume" : "start" });
  }

  enqueueContinuation({ owner, role, runId }) {
    this.schedule({ owner, role, runId, mode: "continue" });
  }

  schedule(job) {
    if (this.activeRuns.has(job.runId) || this.queuedRunIds.has(job.runId)) return;
    this.queuedJobs.push(job);
    this.queuedRunIds.add(job.runId);
    this.drainQueue();
  }

  drainQueue() {
    while (this.activeRuns.size < this.config.maxConcurrentRuns) {
      const index = this.queuedJobs.findIndex(
        (job) => (this.activeOwners.get(job.owner) || 0) < this.config.maxConcurrentRunsPerUser,
      );
      if (index < 0) return;
      const [job] = this.queuedJobs.splice(index, 1);
      this.queuedRunIds.delete(job.runId);
      this.launch(job);
    }
  }

  launch({ owner, role, runId, mode }) {
    this.activeRuns.add(runId);
    this.activeOwners.set(owner, (this.activeOwners.get(owner) || 0) + 1);
    const controller = new AbortController();
    this.abortControllers.set(runId, controller);
    setImmediate(async () => {
      try {
        if (mode === "continue") {
          await this.executePendingSteps({ owner, role, runId, signal: controller.signal });
        } else if (mode === "resume") {
          await this.resume({ owner, role, runId, signal: controller.signal });
        } else {
          await this.start({ owner, role, runId, signal: controller.signal });
        }
      } catch (error) {
        this.logger.error("run.execution.unhandled", {
          runId,
          owner,
          error: errorDetails(error),
        });
        if (mode === "continue" && this.store.getRun(owner, runId).status !== "cancelled") {
          this.failRecoverably(owner, runId, error, ["running"]);
        }
      } finally {
        this.activeRuns.delete(runId);
        this.abortControllers.delete(runId);
        const remaining = Math.max(0, (this.activeOwners.get(owner) || 1) - 1);
        if (remaining) this.activeOwners.set(owner, remaining);
        else this.activeOwners.delete(owner);
        this.drainQueue();
      }
    });
  }

  queueStatus() {
    return {
      active: this.activeRuns.size,
      queued: this.queuedJobs.length,
      activeUsers: this.activeOwners.size,
      maxConcurrent: this.config.maxConcurrentRuns,
      maxPerUser: this.config.maxConcurrentRunsPerUser,
    };
  }

  async start({ owner, role, runId, signal }) {
    if (!this.config.isAgentEnabled) {
      throw new HttpError(503, "agent_disabled", "Agent is disabled");
    }
    this.store.transitionRun({
      owner,
      runId,
      from: STARTABLE_STATUSES,
      to: "planning",
    });
    try {
      const currentRun = this.store.getRun(owner, runId);
      const skill = await this.authorizeSkillContext(owner,role,currentRun,signal);
      const memorySummary = await this.memoryContext(owner, currentRun);
      const planned = await this.createPlanWithOneRetry(
        owner,
        currentRun.goal,
        role,
        skill,
        memorySummary,
        currentRun,
        signal,
      );
      this.validatePlan(planned.plan, skill);
      this.store.setRunModel({
        owner,
        runId,
        modelName: planned.model,
        modelMode: planned.mode,
      });
      this.store.setRunIntent({
        owner,
        runId,
        intent: planned.plan.intent,
      });
      this.store.replaceRunSteps({
        owner,
        runId,
        modelName: planned.model,
        modelMode: planned.mode,
        steps: planned.plan.steps,
      });
      this.store.addAssistantMessage({
        owner,
        conversationId: currentRun.conversationId,
        runId,
        content: planned.finalText || planned.plan.summary,
      });
      this.store.transitionRun({
        owner,
        runId,
        from: ["planning"],
        to: "running",
      });
      await this.executePendingSteps({ owner, role, runId, signal });
    } catch (error) {
      if (this.store.getRun(owner, runId).status !== "cancelled") {
        this.failRecoverably(owner, runId, error, ["planning", "running"]);
      }
    }
  }

  assertCanResume(owner, runId) {
    const run = this.store.getRun(owner, runId);
    if (run.error?.code === "model_result_unknown" || this.store.hasUnknownModelOutcome?.(owner, runId)) throw new HttpError(409, "model_result_unknown", "原模型请求结果尚未核对，不能继续运行并重复调用");
    if (!RESUMABLE_STATUSES.includes(run.status)) {
      throw new HttpError(409, "run_not_resumable", "Run cannot be resumed");
    }
    if (run.error?.code === "model_call_limit_reached" || (Number.isSafeInteger(run.modelLimits?.maxCalls) && run.modelLimits.callsStarted >= run.modelLimits.maxCalls)) {
      throw new HttpError(409, "model_call_limit_reached", "本次运行的模型调用次数已用尽，已核验结果保留；不能续跑或重复已完成写入");
    }
    return run;
  }

  async resume({ owner, role, runId, signal }) {
    const run = this.assertCanResume(owner, runId);
    this.store.transitionRun({
      owner,
      runId,
      from: RESUMABLE_STATUSES,
      to: "running",
    });
    try {
      if (run.steps.length === 0) {
        this.store.transitionRun({
          owner,
          runId,
          from: ["running"],
          to: "planning",
        });
        return this.startFromPlanning({ owner, role, runId, signal });
      }
      await this.executePendingSteps({ owner, role, runId, signal });
    } catch (error) {
      if (this.store.getRun(owner, runId).status !== "cancelled") {
        this.failRecoverably(owner, runId, error, ["running"]);
      }
    }
  }

  async startFromPlanning({ owner, role, runId, signal }) {
    try {
      const run = this.store.getRun(owner, runId);
      const skill = await this.authorizeSkillContext(owner,role,run,signal);
      const memorySummary = await this.memoryContext(owner, run);
      const planned = await this.createPlanWithOneRetry(
        owner,
        run.goal,
        role,
        skill,
        memorySummary,
        run,
        signal,
      );
      this.validatePlan(planned.plan, skill);
      this.store.setRunModel({
        owner,
        runId,
        modelName: planned.model,
        modelMode: planned.mode,
      });
      this.store.setRunIntent({
        owner,
        runId,
        intent: planned.plan.intent,
      });
      this.store.replaceRunSteps({
        owner,
        runId,
        modelName: planned.model,
        modelMode: planned.mode,
        steps: planned.plan.steps,
      });
      this.store.addAssistantMessage({
        owner,
        conversationId: run.conversationId,
        runId,
        content: planned.finalText || planned.plan.summary,
      });
      this.store.transitionRun({
        owner,
        runId,
        from: ["planning"],
        to: "running",
      });
      await this.executePendingSteps({ owner, role, runId, signal });
    } catch (error) {
      if (this.store.getRun(owner, runId).status !== "cancelled") {
        this.failRecoverably(owner, runId, error, ["planning", "running"]);
      }
    }
  }

  async createPlanWithOneRetry(
    owner,
    goal,
    role,
    skill = {},
    memorySummary = "",
    run = {},
    signal,
  ) {
    const isComplex = this.isComplexGoal(goal);
    let firstError;
    const callsBefore = this.store.getModelLimits?.(owner, run.id)?.callsStarted || 0;
    await this.authorizeSkillContext(owner,role,run,signal);
    try {
      return await this.modelProvider.createPlan({
        owner,
        goal,
        role,
        isComplex,
        allowedTools: skill.allowedTools,
        skillInstructions: skill.instructions,
        memorySummary,
        runId: run.id,
        conversationId: run.conversationId,
        projectId: run.projectId,
        projectVersion: run.projectVersion,
        agentModelId: run.modelName,
        signal,
      });
    } catch (error) {
      firstError = error;
      const callsAfter = this.store.getModelLimits?.(owner, run.id)?.callsStarted || 0;
      if (error.modelRequestAttempted || error.retryable === false || callsAfter > callsBefore) throw error;
    }
    await this.authorizeSkillContext(owner,role,run,signal);
    try {
      return await this.modelProvider.createPlan({
        owner,
        goal,
        role,
        isComplex,
        allowedTools: skill.allowedTools,
        skillInstructions: skill.instructions,
        memorySummary,
        runId: run.id,
        conversationId: run.conversationId,
        projectId: run.projectId,
        projectVersion: run.projectVersion,
        agentModelId: run.modelName,
        signal,
      });
    } catch (error) {
      error.cause = firstError;
      throw error;
    }
  }

  isComplexGoal(goal) {
    const text = String(goal);
    return (
      text.length > 200 ||
      /然后|接着|最后|完整流程|从.+到|全套|批量|workflow|end.?to.?end/iu.test(text)
    );
  }

  validatePlan(plan, skill = {}) {
    if (plan.steps.length > this.config.maxRunSteps) {
      throw new HttpError(400, "plan_step_limit", "Plan exceeds step limit");
    }
    for (const step of plan.steps) {
      if (!step.toolName) continue;
      if (skill.allowedTools && !skill.allowedTools.includes(step.toolName)) {
        throw new HttpError(
          403,
          "skill_tool_not_allowed",
          "Skill cannot use a tool outside its fixed allowlist",
        );
      }
      const tool = this.toolRegistry.validateArguments(step.toolName, step.arguments ?? {});
      if (skill.riskCeiling && riskRank(tool.riskLevel) > riskRank(skill.riskCeiling)) {
        throw new HttpError(403, "skill_risk_ceiling", "Skill plan exceeds its risk ceiling");
      }
    }
  }

  skillContext(owner, run) {
    if (!run.skillVersionId) {
      return { allowedTools: null, instructions: "", riskCeiling: null };
    }
    const studio=this.store.studioContextForRun?.(owner,run.id);
    const skill = this.store.getSkill(owner, run.skillVersionId,{teamId:studio?.teamId});
    if (!["active", "disabled"].includes(skill.status) || skill.scope === "global" && skill.status === "disabled") {
      throw new HttpError(409, "skill_not_active", "Skill version is not executable");
    }
    return {
      allowedTools: [...skill.definition.allowedTools],
      instructions: skill.manual?resolveStudioInputs(skill.definition,studio?.inputs||{}).instructions:skill.definition.instructions,
      riskCeiling: skill.definition.riskCeiling,
      ...(skill.manual?{teamId:studio?.teamId||null}:{}),
    };
  }

  async authorizeSkillContext(owner,role,run,signal){
    const skill=this.skillContext(owner,run);
    if(skill.teamId){
      if(!run.projectId)throw new HttpError(403,'skill_team_project_required','团队技能需要当前团队项目');
      const response=await this.toolClient.execute({owner,role,toolId:'mandrama.get',argumentsValue:{id:run.projectId},idempotencyKey:'skill-run-access-'+run.id+'-'+Date.now(),signal});
      const p=response?.result?.project;
      if(response?.ok!==true||p?.id!==run.projectId||p.workspace?.kind!=='team'||p.workspace.teamId!==skill.teamId)throw new HttpError(403,'skill_team_access_revoked','团队技能当前权限已失效');
    }
    return skill;
  }

  async memoryContext(owner, run) {
    const records =
      run.projectId && run.projectVersion
        ? this.store.listMemories(owner, run.projectId, run.projectVersion)
        : [];
    let knowledge = [];
    if (this.cacheClient && run.goal) {
      const result = await this.cacheClient.queryNas({
        owner,
        collection: CACHE_COLLECTIONS.knowledge,
        vector: hashNgramEmbedding(run.goal),
        must: run.projectId
          ? [{ key: "projectId", match: { value: run.projectId } }]
          : [],
        limit: 5,
      });
      knowledge = (Array.isArray(result?.points) ? result.points : [])
        .map((point) => ({
          sourceType: point.payload?.sourceType,
          sourceId: point.payload?.sourceId,
          summary: String(point.payload?.summary || "").slice(0, 1200),
          score: point.score,
        }))
        .filter((item) => item.summary);
    }
    if (!records.length && !knowledge.length) return "";
    return JSON.stringify({
      projectMemory: records.map((record) => ({
        type: record.memoryType,
        content: record.content,
      })),
      nasKnowledge: knowledge,
    }).slice(0, 20_000);
  }

  async executePendingSteps({ owner, role, runId, signal }) {
    while (true) {
      let run = this.store.getRun(owner, runId);
      await this.authorizeSkillContext(owner,role,run,signal);
      this.assertWithinDeadline(run);
      for (const step of run.steps) {
        if (step.status === "completed") continue;
        if (step.status === "cancelled") return;
        const shouldPause = await this.executeStep({ owner, role, run, step, signal });
        if (shouldPause) return;
        run = this.store.getRun(owner, runId);
        if (run.status !== "running") return;
        this.assertWithinDeadline(run);
      }

      run = this.store.getRun(owner, runId);
      await this.authorizeSkillContext(owner,role,run,signal);
      const terminal = run.steps.find(
        (step) =>
          step.status === "completed" && step.expectedState?.kernelLoopTerminal,
      );
      if (terminal) {
        this.store.transitionRun({
          owner,
          runId,
          from: ["running"],
          to: "completed",
          result: {
            verified: true,
            completedSteps: run.steps.length,
            finalText: terminal.expectedState.finalText || "",
          },
        });
        this.notify(owner, role, {
          title: "绘猫猫已完成任务",
          body: "任务结果已经准备好，点击返回对话查看。",
          tag: "agent-completed",
          runId,
        });
        this.notifyBot(owner, role, runId, "completed");
        return;
      }

      const kernelSteps = run.steps.filter(
        (step) => step.status === "completed" && step.expectedState?.kernelCallId,
      );
      if (!kernelSteps.length || typeof this.modelProvider.continueLoop !== "function") {
        this.store.transitionRun({
          owner,
          runId,
          from: ["running"],
          to: "completed",
          result: { verified: true, completedSteps: run.steps.length },
        });
        this.notify(owner, role, {
          title: "绘猫猫已完成任务",
          body: "任务结果已经准备好，点击返回对话查看。",
          tag: "agent-completed",
          runId,
        });
        this.notifyBot(owner, role, runId, "completed");
        return;
      }

      const latestIteration = Math.max(
        ...kernelSteps.map((step) => Number(step.expectedState.kernelIteration || 0)),
      );
      const results = kernelSteps
        .filter(
          (step) => Number(step.expectedState.kernelIteration || 0) === latestIteration,
        )
        .map((step) => ({
          callId: step.expectedState.kernelCallId,
          result: step.actualState,
        }));
      const next = await this.continueLoopWithOneRetry({
        owner,
        role,
        runId,
        results,
        signal,
      });
      if (!next) {
        throw new HttpError(502, "loop_unavailable", "Agent loop continuation is unavailable");
      }
      this.validatePlan(next.plan, await this.authorizeSkillContext(owner,role,run,signal));
      if (run.steps.length + next.plan.steps.length > this.config.maxRunSteps) {
        throw new HttpError(400, "plan_step_limit", "Agent loop exceeds step limit");
      }
      this.store.setRunModel({
        owner,
        runId,
        modelName: next.model,
        modelMode: next.mode,
      });
      this.store.setRunIntent({ owner, runId, intent: next.plan.intent });
      this.store.addAssistantMessage({
        owner,
        conversationId: run.conversationId,
        runId,
        messageId: `${runId}:assistant-loop:${latestIteration + 1}`,
        content: next.finalText || next.plan.summary,
      });
      this.store.appendRunSteps({
        owner,
        runId,
        modelName: next.model,
        modelMode: next.mode,
        steps: next.plan.steps,
      });
    }
  }

  async continueLoopWithOneRetry({ owner, role, runId, results, signal }) {
    let firstError;
    const callsBefore = this.store.getModelLimits?.(owner, runId)?.callsStarted || 0;
    await this.authorizeSkillContext(owner,role,this.store.getRun(owner,runId),signal);
    try {
      return await this.modelProvider.continueLoop({
        owner,
        role,
        runId,
        results,
        signal,
      });
    } catch (error) {
      firstError = error;
      const callsAfter = this.store.getModelLimits?.(owner, runId)?.callsStarted || 0;
      if (error.modelRequestAttempted || error.retryable === false || callsAfter > callsBefore) throw error;
    }
    await this.authorizeSkillContext(owner,role,this.store.getRun(owner,runId),signal);
    try {
      return await this.modelProvider.continueLoop({
        owner,
        role,
        runId,
        results,
        signal,
      });
    } catch (error) {
      error.cause = firstError;
      throw error;
    }
  }

  async executeStep({ owner, role, run, step, signal }) {
    const skill = await this.authorizeSkillContext(owner,role,run,signal);
    this.store.updateStep({ owner, stepId: step.id, status: "running" });
    this.store.addTrace({
      owner,
      conversationId: run.conversationId,
      runId: run.id,
      stepId: step.id,
      eventType: "step.started",
      payload: {
        id: step.id,
        stepId: step.id,
        ordinal: step.ordinal,
        index: step.ordinal - 1,
        title: step.title,
        status: "running",
        toolName: step.toolName,
      },
    });
    if (!step.toolName) {
      this.completeStep(owner, run, step, { verified: true, type: "reasoning" });
      return false;
    }
    const tool = this.toolRegistry.validateArguments(
      step.toolName,
      step.arguments ?? {},
    );
    if (skill.allowedTools && !skill.allowedTools.includes(tool.name)) {
      throw new HttpError(
        403,
        "skill_tool_not_allowed",
        "Skill cannot expand its tool permissions",
      );
    }
    if (skill.riskCeiling && riskRank(tool.riskLevel) > riskRank(skill.riskCeiling)) {
      throw new HttpError(403, "skill_risk_ceiling", "Skill cannot exceed its risk ceiling");
    }
    if (tool.adminOnly && role !== "admin") {
      throw new HttpError(403, "admin_tool_required", "Tool requires administrator role");
    }
    const argumentsSha256 = hashCanonicalJson(step.arguments ?? {});
    if ((tool.name.startsWith("mandrama.canvas.")||tool.name.startsWith('mandrama.image.')||tool.name.startsWith('mandrama.speech.')||tool.name.startsWith('mandrama.elements.views_')) && (!run.projectId || step.arguments.projectId !== run.projectId)) {
      throw new HttpError(403, "tool_project_scope_mismatch", "项目媒体及画布工具必须绑定当前对话项目");
    }
    if (run.projectId && tool.name.startsWith("mandrama.") && step.arguments.projectId
        && step.arguments.projectId !== run.projectId) {
      throw new HttpError(403, "tool_project_scope_mismatch", "项目工具必须绑定当前对话项目");
    }
    if(tool.name==='image.generate'&&run.projectId)throw new HttpError(403,'scoped_image_tool_required','当前项目生图须使用 mandrama.image 工具，不能写入个人历史');
    const approved = this.store.getApprovedStep(owner, step.id, argumentsSha256);
    if (tool.name === "mcp.call" && approved && !(Date.parse(approved.expiresAt) > Date.now())) {
      throw new HttpError(409, "mcp_approval_expired", "MCP 调用审批已过期，请重新准备调用");
    }
    const projectImagePaid=['mandrama.image.submit','mandrama.image.resume','mandrama.image.upscale_submit','mandrama.speech.submit'].includes(tool.name);
    if(projectImagePaid&&!this.config.isPaidEnabled)throw new HttpError(503,'paid_tools_disabled','Paid tools are disabled');
    if(projectImagePaid&&approved&&!(Date.parse(approved.expiresAt)>Date.now()))throw new HttpError(409,tool.name==='mandrama.speech.submit'?'speech_approval_expired':'image_approval_expired','项目媒体费用批准已过期');
    const imageIntent=projectImagePaid?await (tool.name==='mandrama.speech.submit'?inspectProjectSpeechIntent:tool.name==='mandrama.image.upscale_submit'?inspectProjectUpscaleIntent:inspectProjectImageIntent)({owner,role,run,toolName:tool.name,argumentsValue:step.arguments,toolClient:this.toolClient,signal}):null;
    if (tool.requiresConfirmation && !approved) {
      const connector = tool.name === "mcp.call" ? await inspectMcpTool({ owner, role, run, argumentsValue: step.arguments,
        toolClient: this.toolClient, core: this.modelProvider.agentCoreClient, signal }) : null;
      this.pauseForApproval({ owner, run, step, tool, argumentsSha256, connector, imageIntent });
      return true;
    }
    const actualState = await this.executeTool({
      owner,
      role,
      run,
      step,
      tool,
      argumentsSha256,
      isApproved: Boolean(approved),
      signal,
    });
    this.completeStep(owner, run, step, actualState);
    return false;
  }

  pauseForApproval({ owner, run, step, tool, argumentsSha256, connector = null, imageIntent = null }) {
    const costLimit = tool.isPaid
      ? (imageIntent ? imageIntent.costLimit : tool.name === "mandrama.video.submit" ? {
          currency: step.arguments.currency ?? "CNY", maximum: step.arguments.maximumCost ?? step.arguments.maximumCostCny, quantity: 1, batches: 1,
          basis: "per_shot", durationSeconds: step.arguments.durationSeconds,
          estimateId: step.arguments.estimateId, estimateSha256: step.arguments.estimateSha256
        } : this.getPaidCostLimit(step.arguments?.model, step.arguments?.count))
      : null;
    const approval = this.store.createApproval({
      owner,
      runId: run.id,
      stepId: step.id,
      toolName: tool.name,
      parametersHash: argumentsSha256,
      impact: {
        riskLevel: tool.riskLevel,
        toolId: tool.name,
        arguments: step.arguments,
        ...(connector ? { connector } : {}),
      },
      costLimit,
      revision:
        step.arguments?.expectedRevision ??
        step.arguments?.expectedUpdatedAt ??
        null,
      expiresAt: new Date(Math.min(Date.now()+30*60*1000,imageIntent?Date.parse(imageIntent.expiresAt):Infinity)).toISOString(),
    });
    this.store.updateStep({
      owner,
      stepId: step.id,
      status: "awaiting_confirmation",
    });
    this.store.transitionRun({
      owner,
      runId: run.id,
      from: ["running"],
      to: "awaiting_confirmation",
    });
    this.store.addTrace({
      owner,
      conversationId: run.conversationId,
      runId: run.id,
      stepId: step.id,
      eventType: "approval.required",
      payload: approval,
    });
    this.notify(owner, "user", {
      title: "绘猫猫等待你的确认",
      body: tool.isPaid ? "付费操作参数已准备好，请确认后继续。" : "受控操作等待确认。",
      tag: "agent-approval",
      runId: run.id,
      urgency: "high",
    });
    this.notifyBot(owner, "user", run.id, "awaiting_confirmation");
  }

  getPaidCostLimit(model, count = 1) {
    const configured = this.config.priceCatalog?.[model];
    if (configured == null) {
      throw new HttpError(
        503,
        "price_catalog_missing",
        `No active price catalog entry for ${model || "paid tool"}`,
      );
    }
    const quantity = Math.max(1, Math.min(4, Number(count) || 1));
    if (typeof configured === "number") {
      return {
        currency: "platform-credit",
        maximum: configured * quantity,
        quantity,
        batches: 1,
        basis: "per_image",
      };
    }
    const maximum = Number(configured.maximum);
    return {
      ...configured,
      maximum:
        configured.basis === "per_batch" || !Number.isFinite(maximum)
          ? configured.maximum
          : maximum * quantity,
      quantity,
      batches: 1,
    };
  }

  async executeTool({
    owner,
    role,
    run,
    step,
    tool,
    argumentsSha256,
    isApproved,
    signal,
  }) {
    if (!tool.localPure && !this.config.isToolExecutionEnabled) {
      throw new HttpError(503, "tool_execution_disabled", "Tool execution is disabled");
    }
    if (tool.localPure && (
      tool.riskLevel !== "read"
      || tool.isPaid
      || tool.executionAuthority !== "none"
      || tool.shellAllowed
      || tool.providerCallsAllowed
      || tool.writesAuthoritativeState
    )) {
      throw new HttpError(500, "unsafe_local_tool_contract", "Local fusion tool contract is not fail-closed");
    }
    if (tool.isPaid && !this.config.isPaidEnabled) {
      throw new HttpError(503, "paid_tools_disabled", "Paid tools are disabled");
    }
    this.assertToolLimits(owner, run.id, tool);
    const idempotencyKey = `${run.id}:${step.id}:${argumentsSha256}`;
    const call = this.store.createToolCall({
      owner,
      runId: run.id,
      stepId: step.id,
      tool,
      idempotencyKey,
      request: step.arguments,
    });
    if (call.isExisting) {
      const prior = this.store.getToolCallResult(owner, call.id);
      if (prior?.status === "completed") return prior.response;
      if (prior?.status === "failed" && prior.error?.retryable === false) {
        throw new HttpError(
          Number(prior.error.statusCode || 400),
          prior.error.code || "tool_failed",
          prior.error.message || "Tool call previously failed",
          { ...prior.error, shortCircuited: true },
        );
      }
      throw new HttpError(
        409,
        "tool_result_unknown",
        "Existing tool call is not safely repeatable",
      );
    }

    const usageDate = dateKey();
    this.store.recordUsage({ owner, isPaid: tool.isPaid, usageDate });
    this.store.addTrace({
      owner,
      conversationId: run.conversationId,
      runId: run.id,
      stepId: step.id,
      eventType: "tool.started",
      payload: {
        id: step.id,
        stepId: step.id,
        ordinal: step.ordinal,
        index: step.ordinal - 1,
        title: step.title,
        status: "running",
        toolName: tool.name,
        toolVersion: tool.version,
      },
    });
    try {
      await this.authorizeSkillContext(owner,role,this.store.getRun(owner,run.id),signal);
      const result = tool.executionAuthority === "kernel_mcp"
        ? await executeMcpTool({ owner, role, run, step, tool, toolClient: this.toolClient, core: this.modelProvider.agentCoreClient,
            argumentsSha256, isApproved, idempotencyKey, signal })
        : tool.localPure
        ? await executeMandramaFusionLocalTool({
            owner,
            run,
            toolName: tool.name,
            argumentsValue: step.arguments ?? {},
          })
        : await this.toolClient.execute({
            owner,
            role,
            toolId: tool.name,
            argumentsValue: step.arguments ?? {},
            idempotencyKey,
            approval:
              tool.requiresConfirmation || tool.isPaid
                ? {
                    decision: isApproved ? "approve" : "reject",
                    toolId: tool.name,
                    argumentsSha256,
                  }
                : null,
            signal,
          });
      const verification = verifyToolResult({
        owner,
        tool,
        argumentsValue: step.arguments ?? {},
        response: result,
      });
      this.store.completeToolCall({ owner, callId: call.id, response: result });
      try {
        if (tool.localPure) return { ...result, verification };
        const persisted = typeof this.modelProvider.storeToolResult === "function"
          ? await this.modelProvider.storeToolResult({
              owner,
              role,
              runId: run.id,
              toolCallId: call.id,
              value: result,
            })
          : null;
        if (persisted?.blob) {
          this.store.addTrace({
            owner,
            conversationId: run.conversationId,
            runId: run.id,
            stepId: step.id,
            eventType: "tool.result.persisted",
            payload: persisted.blob,
          });
        }
      } catch (error) {
        this.logger.error("tool.result.persistence_failed", {
          owner,
          runId: run.id,
          stepId: step.id,
          toolCallId: call.id,
          error: errorDetails(error),
        });
      }
      return { ...result, verification };
    } catch (error) {
      this.store.completeToolCall({
        owner,
        callId: call.id,
        error: errorDetails(error),
      });
      if (tool.isPaid && error instanceof HttpError && error.statusCode < 500) {
        this.store.releasePaidUsage({ owner, usageDate });
      }
      throw error;
    }
  }

  assertToolLimits(owner, runId, tool) {
    const runUsage = this.store.getRunUsage(owner, runId);
    if (runUsage.tool_calls >= this.config.maxRunToolCalls) {
      throw new HttpError(429, "run_tool_limit", "Run tool-call limit reached");
    }
    if (!tool.isPaid) return;
    if (runUsage.paid_batches_reserved >= this.config.maxPaidBatchesPerRun) {
      throw new HttpError(
        429,
        "run_paid_batch_limit",
        "Run paid-batch limit reached",
      );
    }
    const usage = this.store.getDailyUsage(owner, dateKey());
    if (usage.user.paid_batches >= this.config.maxPaidBatchesPerUserDay) {
      throw new HttpError(
        429,
        "user_paid_batch_limit",
        "User daily paid-batch limit reached",
      );
    }
    if (usage.global.paid_batches >= this.config.maxPaidBatchesGlobalDay) {
      throw new HttpError(
        429,
        "global_paid_batch_limit",
        "Global daily paid-batch limit reached",
      );
    }
  }

  cancel(owner, role, runId) {
    const queuedIndex = this.queuedJobs.findIndex((job) => job.runId === runId);
    if (queuedIndex >= 0) {
      this.queuedJobs.splice(queuedIndex, 1);
      this.queuedRunIds.delete(runId);
    }
    this.abortControllers.get(runId)?.abort(new Error("user_cancelled"));
    void this.modelProvider.cancelLoop?.({ owner, role, runId });
    this.drainQueue();
  }

  completeStep(owner, run, step, actualState) {
    this.store.updateStep({
      owner,
      stepId: step.id,
      status: "completed",
      actualState,
    });
    this.store.addTrace({
      owner,
      conversationId: run.conversationId,
      runId: run.id,
      stepId: step.id,
      eventType: "step.completed",
      payload: {
        id: step.id,
        stepId: step.id,
        ordinal: step.ordinal,
        index: step.ordinal - 1,
        title: step.title,
        status: "completed",
        toolName: step.toolName,
        verified: true,
        ...(step.toolName?.startsWith("mandrama.canvas.") ? { projectId: run.projectId, canvasRevision: actualState?.result?.receipt?.revision } : {}),
      },
    });
  }

  assertWithinDeadline(run) {
    if (Date.now() > Date.parse(run.deadlineAt)) {
      throw new HttpError(408, "run_deadline_exceeded", "Run deadline exceeded");
    }
  }

  failRecoverably(owner, runId, error, from) {
    try {
      this.store.transitionRun({
        owner,
        runId,
        from,
        to: "failed_recoverable",
        error: errorDetails(error),
      });
      this.notify(owner, "user", {
        title: "绘猫猫任务暂停",
        body: error.code === "model_call_limit_reached" ? "本次调用次数已用尽；已核验操作保留，请查看结果，不要重复写入。" : error.code === "model_result_unknown" ? "模型请求结果尚未核对，请查看原运行记录，不要重新提交。" : "任务遇到可恢复问题，可以返回对话安全续跑。",
        tag: "agent-recoverable",
        runId,
      });
      this.notifyBot(owner, "user", runId, "failed_recoverable");
    } catch (transitionError) {
      if (transitionError.code !== "invalid_run_transition") throw transitionError;
    }
  }

  notify(owner, role, message) {
    if (!this.pushNotifier) return;
    void this.pushNotifier.notify({ owner, role, ...message }).catch((error) => {
      this.logger.error("push.notification.unhandled", {
        owner,
        runId: message.runId,
        error: errorDetails(error),
      });
    });
  }

  notifyBot(owner, role, runId, status) {
    if (!this.imBotNotifier) return;
    void this.imBotNotifier.notify({ owner, role, runId, status }).catch((error) => {
      this.logger.error("im.bot.notification.unhandled", {
        owner,
        runId,
        status,
        error: errorDetails(error),
      });
    });
  }
}

function riskRank(value) {
  return { read: 0, local_write: 1, paid: 2 }[value] ?? 99;
}

export { executeMandramaFusionLocalTool };
