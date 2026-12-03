import { createHash } from "node:crypto";

const TASK_STAGES = Object.freeze([
  "backlog",
  "requirements",
  "execution",
  "local_acceptance",
  "release"
]);

const TASK_STAGE_LABELS = Object.freeze({
  backlog: "任务清单",
  requirements: "建立需求",
  execution: "执行",
  local_acceptance: "本地验收",
  release: "部署上线"
});

const TASK_RELEASE_STATUSES = new Set([
  "ready_to_deploy",
  "deploying",
  "production_acceptance",
  "deployed",
  "rolled_back"
]);

const TASK_TERMINAL_STATUSES = new Set([
  "local_completed",
  "completed_no_release",
  "deployed",
  "rolled_back",
  "cancelled"
]);

const TASK_PLAN_STATUSES = Object.freeze([
  "draft",
  "pending_confirmation",
  "confirmed"
]);

const TASK_PLAN_STATES = Object.freeze([
  "missing",
  "draft",
  "pending_confirmation",
  "confirmed",
  "legacy_required",
  "legacy_exempt"
]);

const TASK_NAMESPACES = Object.freeze(["HM", "TAPD", "LOCAL"]);
const TASK_BUSINESS_TIME_ZONE = "Asia/Shanghai";
const TASK_BUSINESS_DATE_FORMATTER = new Intl.DateTimeFormat("en", {
  timeZone: TASK_BUSINESS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});
const TASK_NAMESPACE_POLICIES = Object.freeze({
  HM: Object.freeze({
    namespace: "HM",
    localCompletion: false,
    productionRelease: true,
    deploymentGate: true,
    releaseCloseout: true
  }),
  TAPD: Object.freeze({
    namespace: "TAPD",
    localCompletion: false,
    productionRelease: false,
    deploymentGate: false,
    releaseCloseout: false
  }),
  LOCAL: Object.freeze({
    namespace: "LOCAL",
    localCompletion: true,
    productionRelease: false,
    deploymentGate: false,
    releaseCloseout: false
  })
});

function businessDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw validationError("business date must be a valid date");
  const parts = Object.fromEntries(
    TASK_BUSINESS_DATE_FORMATTER
      .formatToParts(date)
      .filter(({ type }) => ["year", "month", "day"].includes(type))
      .map(({ type, value: part }) => [type, part])
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const TASK_TRANSITIONS = Object.freeze({
  start_requirements: { fromStage: "backlog", toStage: "requirements", status: "open" },
  confirm_requirements: { fromStage: "requirements", toStage: "execution", status: "open" },
  submit_local_acceptance: { fromStage: "execution", toStage: "local_acceptance", status: "open" },
  approve_local_acceptance: {
    fromStage: "local_acceptance",
    toStage: "release",
    status: "ready_to_deploy"
  },
  complete_local_task: {
    fromStage: "local_acceptance",
    fromStatus: "open",
    toStage: "local_acceptance",
    status: "local_completed"
  },
  complete_no_release: {
    fromStage: "local_acceptance",
    fromStatus: "open",
    toStage: "local_acceptance",
    status: "completed_no_release"
  },
  start_deployment: {
    fromStage: "release",
    fromStatus: "ready_to_deploy",
    toStage: "release",
    status: "deploying"
  },
  start_production_acceptance: {
    fromStage: "release",
    fromStatus: "deploying",
    toStage: "release",
    status: "production_acceptance"
  }
});

function normalizeTaskCreateInput(input = {}) {
  const createdAt = normalizeIsoDate(input.createdAt || new Date().toISOString(), "createdAt");
  return {
    namespace: normalizeTaskNamespace(input.namespace),
    projectKey: normalizeTaskProjectKey(input.projectKey, { optional: true }),
    title: visibleText(requiredText(input.title, "title", 180), "title"),
    module: visibleText(requiredText(input.module, "module", 80), "module"),
    source: optionalSourceText(input.source) || "管理员创建",
    priority: enumValue(input.priority, ["low", "medium", "high", "urgent"], "medium"),
    riskLevel: enumValue(input.riskLevel, ["low", "medium", "high", "critical"], "medium"),
    dueAt: normalizeDateOnly(input.dueAt, "dueAt"),
    createdAt
  };
}

function normalizeTaskUpdateInput(input = {}) {
  const patch = {};
  if (Object.hasOwn(input, "projectKey")) {
    patch.projectKey = normalizeTaskProjectKey(input.projectKey);
  }
  if (Object.hasOwn(input, "source")) {
    patch.source = optionalSourceText(input.source);
  }
  const textFields = {
    title: 180,
    module: 80,
    requirement: 8000,
    scope: 8000,
    outOfScope: 8000,
    implementationSummary: 12000,
    rollbackPlan: 8000,
    productionValidation: 8000
  };
  for (const [field, maxLength] of Object.entries(textFields)) {
    if (Object.hasOwn(input, field)) {
      const value = optionalText(input[field], maxLength);
      patch[field] = ["title", "module"].includes(field) ? visibleText(value, field) : value;
    }
  }
  if (Object.hasOwn(input, "priority")) {
    patch.priority = enumValue(input.priority, ["low", "medium", "high", "urgent"], "medium");
  }
  if (Object.hasOwn(input, "riskLevel")) {
    patch.riskLevel = enumValue(input.riskLevel, ["low", "medium", "high", "critical"], "medium");
  }
  if (Object.hasOwn(input, "dueAt")) patch.dueAt = normalizeDateOnly(input.dueAt, "dueAt");
  if (Object.hasOwn(input, "plannedDeployAt")) {
    patch.plannedDeployAt = normalizeDateOnly(input.plannedDeployAt, "plannedDeployAt");
  }
  if (Object.hasOwn(input, "versionCode")) {
    const versionCode = optionalText(input.versionCode, 120);
    if (versionCode && !/^\d{8}-[a-z0-9]+(?:-[a-z0-9]+)*-v\d+$/i.test(versionCode)) {
      throw validationError("versionCode must use YYYYMMDD-module-vN");
    }
    patch.versionCode = versionCode;
  }
  if (Object.hasOwn(input, "acceptanceCriteria")) {
    patch.acceptanceCriteria = normalizeStringList(input.acceptanceCriteria, "acceptanceCriteria", 50, 1000);
  }
  if (Object.hasOwn(input, "localAcceptance")) {
    patch.localAcceptance = normalizeLocalAcceptance(input.localAcceptance);
  }
  return patch;
}

function normalizeTaskProjectInput(input = {}, { partial = false } = {}) {
  const project = {};
  if (!partial || Object.hasOwn(input, "projectKey")) {
    project.projectKey = normalizeTaskProjectKey(input.projectKey);
  }
  if (!partial || Object.hasOwn(input, "name")) {
    project.name = visibleText(requiredText(input.name, "name", 80), "name");
  }
  if (!partial || Object.hasOwn(input, "description")) {
    project.description = visibleText(optionalText(input.description, 500), "description");
  }
  if (!partial || Object.hasOwn(input, "color")) {
    project.color = normalizeTaskProjectColor(input.color);
  }
  if (!partial || Object.hasOwn(input, "owner")) {
    project.owner = visibleText(optionalText(input.owner, 120) || "未指定", "owner");
  }
  if (!partial || Object.hasOwn(input, "startAt")) {
    project.startAt = normalizeOptionalDateOnly(input.startAt, "startAt");
  }
  if (!partial || Object.hasOwn(input, "dueAt")) {
    project.dueAt = normalizeOptionalDateOnly(input.dueAt, "dueAt");
  }
  if (!partial || Object.hasOwn(input, "sortOrder")) {
    const sortOrder = Number(input.sortOrder ?? 0);
    if (!Number.isSafeInteger(sortOrder) || sortOrder < -10000 || sortOrder > 10000) {
      throw validationError("sortOrder must be an integer between -10000 and 10000");
    }
    project.sortOrder = sortOrder;
  }
  if (!partial || Object.hasOwn(input, "archived")) project.archived = Boolean(input.archived);
  return project;
}

function normalizeTaskPlanInput(input = {}) {
  const affected = input.affectedSurfaces && typeof input.affectedSurfaces === "object"
    && !Array.isArray(input.affectedSurfaces)
    ? input.affectedSurfaces
    : {};
  const planVersion = optionalText(input.planVersion, 120);
  if (planVersion && !/^\d{8}-[a-z0-9]+(?:-[a-z0-9]+)*-v\d+$/i.test(planVersion)) {
    throw planError("TASK_PLAN_INCOMPLETE", "planVersion must use YYYYMMDD-module-vN");
  }
  const sourceDocumentSha256 = optionalText(input.sourceDocumentSha256, 64).toLowerCase();
  if (sourceDocumentSha256 && !/^[a-f0-9]{64}$/.test(sourceDocumentSha256)) {
    throw planError("TASK_PLAN_SHA_INVALID", "sourceDocumentSha256 must be a 64-character SHA-256");
  }
  return {
    planVersion,
    objective: optionalText(input.objective, 12000),
    baselineEvidence: optionalText(input.baselineEvidence, 16000),
    rootCause: optionalText(input.rootCause, 12000),
    implementationSteps: normalizeStringList(input.implementationSteps, "implementationSteps", 100, 4000),
    affectedSurfaces: {
      files: normalizeAffectedSurfaceList(affected.files, "affectedSurfaces.files", 200, normalizeRepoPath),
      modules: normalizeStringList(affected.modules, "affectedSurfaces.modules", 100, 1000),
      apis: normalizeAffectedSurfaceList(affected.apis, "affectedSurfaces.apis", 100, normalizeApiSurface),
      database: normalizeAffectedSurfaceList(
        affected.database,
        "affectedSurfaces.database",
        100,
        normalizeDatabaseSurface
      ),
      infrastructure: normalizeStringList(
        affected.infrastructure,
        "affectedSurfaces.infrastructure",
        100,
        1000
      )
    },
    migrationPlan: optionalText(input.migrationPlan, 12000),
    compatibilityPlan: optionalText(input.compatibilityPlan, 12000),
    securityBoundaries: optionalText(input.securityBoundaries, 12000),
    testPlan: normalizeStringList(input.testPlan, "testPlan", 100, 4000),
    deploymentPlan: normalizeStringList(input.deploymentPlan, "deploymentPlan", 100, 4000),
    rollbackPlan: optionalText(input.rollbackPlan, 12000),
    stopConditions: normalizeStringList(input.stopConditions, "stopConditions", 100, 4000),
    dependsOnTaskKeys: normalizeDependencyTaskKeys(input.dependsOnTaskKeys),
    dependencies: normalizeStringList(input.dependencies, "dependencies", 100, 2000),
    risks: normalizeStringList(input.risks, "risks", 100, 4000),
    sourceDocumentPath: optionalText(input.sourceDocumentPath, 2000),
    sourceDocumentSha256
  };
}

function validateTaskPlanComplete(plan, task) {
  const normalized = normalizeTaskPlanInput(plan);
  planRequiredText(normalized.planVersion, "planVersion", 120);
  planRequiredText(normalized.objective, "objective", 12000);
  planRequiredText(normalized.baselineEvidence, "baselineEvidence", 16000);
  planRequiredText(normalized.rootCause, "rootCause", 12000);
  if (!normalized.implementationSteps.length) {
    throw planError("TASK_PLAN_INCOMPLETE", "implementationSteps is required");
  }
  if (!Object.values(normalized.affectedSurfaces).some((items) => items.length)) {
    throw planError("TASK_PLAN_INCOMPLETE", "affectedSurfaces is required");
  }
  planRequiredText(normalized.migrationPlan, "migrationPlan", 12000);
  planRequiredText(normalized.compatibilityPlan, "compatibilityPlan", 12000);
  planRequiredText(normalized.securityBoundaries, "securityBoundaries", 12000);
  if (!normalized.testPlan.length) throw planError("TASK_PLAN_INCOMPLETE", "testPlan is required");
  if (!normalized.deploymentPlan.length) {
    throw planError("TASK_PLAN_INCOMPLETE", "deploymentPlan is required");
  }
  planRequiredText(normalized.rollbackPlan, "rollbackPlan", 12000);
  if (!normalized.stopConditions.length) {
    throw planError("TASK_PLAN_INCOMPLETE", "stopConditions is required");
  }
  planRequiredText(normalized.sourceDocumentPath, "sourceDocumentPath", 2000);
  if (!normalized.sourceDocumentSha256) {
    throw planError("TASK_PLAN_SHA_INVALID", "sourceDocumentSha256 is required");
  }
  if (task) {
    requiredText(task.requirement, "requirement", 8000);
    requiredText(task.scope, "scope", 8000);
    requiredText(task.outOfScope, "outOfScope", 8000);
    requiredText(task.versionCode, "versionCode", 120);
    if (!isLocalTask(task)) normalizeDateOnly(task.plannedDeployAt, "plannedDeployAt");
    if (!normalizeStringList(task.acceptanceCriteria, "acceptanceCriteria", 50, 1000).length) {
      throw planError("TASK_PLAN_INCOMPLETE", "acceptanceCriteria is required");
    }
  }
  return normalized;
}

function planRequiredText(value, name, maxLength) {
  const text = String(value || "").trim();
  if (!text) throw planError("TASK_PLAN_INCOMPLETE", `${name} is required`);
  if (text.length > maxLength) {
    throw planError("TASK_PLAN_INCOMPLETE", `${name} exceeds ${maxLength} characters`);
  }
  return text;
}

function normalizeTaskHandoffInput(input = {}) {
  const currentStep = Number(input.currentStep ?? 0);
  if (!Number.isSafeInteger(currentStep) || currentStep < 0) {
    throw planError("TASK_HANDOFF_INVALID", "currentStep must be a non-negative integer");
  }
  return {
    executionStatus: enumValue(
      input.executionStatus,
      ["not_started", "in_progress", "blocked", "ready_for_acceptance", "ready_for_release"],
      "in_progress"
    ),
    currentStep,
    completedSteps: normalizeStringList(input.completedSteps, "completedSteps", 100, 4000),
    nextAction: requiredText(input.nextAction, "nextAction", 4000),
    blockers: normalizeStringList(input.blockers, "blockers", 100, 4000),
    changedFiles: normalizeHandoffChangedFiles(input.changedFiles),
    commits: normalizeStringList(input.commits, "commits", 100, 1000),
    evidence: normalizeStringList(input.evidence, "evidence", 500, 4000),
    candidate: optionalText(input.candidate, 8000),
    rollbackPoint: optionalText(input.rollbackPoint, 8000),
    baselineCommit: normalizeOptionalCommit(input.baselineCommit, "baselineCommit"),
    baselineCapturedAt: normalizeOptionalIsoDate(input.baselineCapturedAt, "baselineCapturedAt"),
    candidateCommit: normalizeOptionalCommit(input.candidateCommit, "candidateCommit"),
    candidateSha256: normalizeOptionalSha256(input.candidateSha256, "candidateSha256")
  };
}

function planTaskTransition(task, action, payload = {}, options = {}) {
  if (!task) throw notFoundError("Task not found");
  const name = String(action || "").trim();
  const auditOnlyTransition = ["start_deployment", "start_production_acceptance"].includes(name);
  if (TASK_TERMINAL_STATUSES.has(task.status)) {
    throw validationError(`Task in ${task.status} cannot transition`);
  }

  if (name === "block") {
    const reason = requiredText(payload.reason, "reason", 2000);
    if (task.blocked) throw validationError("Task is already blocked");
    return {
      patch: { blocked: true, blockedReason: reason },
      event: eventFor(task, name, task.stage, task.stage, reason)
    };
  }

  if (name === "resume") {
    if (!task.blocked) throw validationError("Task is not blocked");
    if (options.latestHandoffExecutionStatus === "blocked") {
      throw planError(
        "TASK_RESUME_HANDOFF_BLOCKED",
        "Latest handoff is still blocked; record a newer non-blocked recovery handoff before resuming"
      );
    }
    const restartExecution = options.restartExecutionOnResume === true
      && task.stage === "release"
      && task.status === "deploying";
    return {
      patch: restartExecution
        ? { blocked: false, blockedReason: null, stage: "execution", status: "open" }
        : { blocked: false, blockedReason: null },
      event: eventFor(
        task,
        name,
        task.stage,
        restartExecution ? "execution" : task.stage,
        optionalText(payload.comment, 2000)
          || (restartExecution ? "恢复新方案实施" : "恢复执行")
      )
    };
  }

  if (name === "cancel") {
    const reason = requiredText(payload.reason, "reason", 2000);
    return {
      patch: { status: "cancelled", blocked: false, blockedReason: null },
      event: eventFor(task, name, task.stage, task.stage, reason)
    };
  }

  if (task.blocked && !auditOnlyTransition) {
    throw validationError("Blocked task must be resumed before transition");
  }

  if (name === "mark_rolled_back") {
    if (!taskNamespacePolicy(task).productionRelease) {
      throw validationError("Only HM tasks can enter production rollback");
    }
    if (task.stage !== "release") throw validationError("Only release-stage tasks can be rolled back");
    const reason = requiredText(payload.reason, "reason", 4000);
    return {
      patch: { status: "rolled_back", productionValidation: reason },
      event: eventFor(task, name, task.stage, task.stage, reason)
    };
  }

  const transition = TASK_TRANSITIONS[name];
  if (!transition) throw validationError("Unsupported task transition");
  if (task.stage !== transition.fromStage) {
    throw validationError(`Transition ${name} requires stage ${transition.fromStage}`);
  }
  if (transition.fromStatus && task.status !== transition.fromStatus) {
    throw validationError(`Transition ${name} requires status ${transition.fromStatus}`);
  }
  if (name === "approve_local_acceptance" && taskNamespacePolicy(task).localCompletion) {
    throw validationError("LOCAL task must use complete_local_task");
  }
  if (name === "approve_local_acceptance" && !taskNamespacePolicy(task).productionRelease) {
    throw validationError("Only HM tasks can enter production deployment");
  }
  if (name === "complete_local_task" && !isLocalTask(task)) {
    throw validationError("Only LOCAL tasks can complete without production deployment");
  }
  if (name === "complete_no_release" && taskNamespacePolicy(task).namespace !== "HM") {
    throw validationError("Only HM tasks can use the no-release completion path");
  }

  if (name === "confirm_requirements") validateRequirementsGate(task);
  if (name === "submit_local_acceptance") validateImplementationGate(task);
  if (["approve_local_acceptance", "complete_local_task", "complete_no_release"].includes(name)) {
    validateLocalAcceptanceGate(task);
  }
  if (["start_deployment", "start_production_acceptance"].includes(name)
      && !taskNamespacePolicy(task).productionRelease) {
    throw validationError("Only HM tasks can enter production deployment");
  }
  const comment = optionalText(payload.comment, 2000);
  const summary = comment
    || (["complete_local_task", "complete_no_release"].includes(name)
      ? (name === "complete_local_task" ? "本地验收通过，任务本地完成" : "本地验收通过，任务完成且无需上线")
      : `${TASK_STAGE_LABELS[task.stage]} → ${TASK_STAGE_LABELS[transition.toStage]}`);
  const patch = {
    stage: transition.toStage,
    status: transition.status
  };
  if (name === "start_production_acceptance" && comment) {
    patch.productionValidation = comment;
  }
  return {
    patch,
    event: eventFor(task, name, task.stage, transition.toStage, summary)
  };
}

function validateRequirementsGate(task) {
  requiredText(task.requirement, "requirement", 8000);
  requiredText(task.scope, "scope", 8000);
  requiredText(task.outOfScope, "outOfScope", 8000);
  requiredText(task.versionCode, "versionCode", 120);
  if (taskNamespacePolicy(task).productionRelease) {
    normalizeDateOnly(task.plannedDeployAt, "plannedDeployAt");
  }
  const criteria = normalizeStringList(task.acceptanceCriteria, "acceptanceCriteria", 50, 1000);
  if (!criteria.length) throw validationError("acceptanceCriteria is required");
}

function validateImplementationGate(task) {
  requiredText(task.implementationSummary, "implementationSummary", 12000);
}

function validateLocalAcceptanceGate(task) {
  const acceptance = normalizeLocalAcceptance(task.localAcceptance);
  if (acceptance.status !== "passed") throw validationError("Local acceptance must pass");
  if (!acceptance.checks.length) throw validationError("Local acceptance checks are required");
  requiredText(task.rollbackPlan, "rollbackPlan", 8000);
}

function validateReleaseRegistration(task, releaseKey) {
  if (!task) throw notFoundError("Task not found");
  const namespacePolicy = taskNamespacePolicy(task);
  if (namespacePolicy.localCompletion) {
    throw validationError("LOCAL task cannot record a production release");
  }
  if (!namespacePolicy.productionRelease) {
    throw validationError("Only HM tasks can record a production release");
  }
  if (task.stage !== "release" || task.status !== "production_acceptance") {
    throw validationError("Task must be in production acceptance before recording a release");
  }
  if (task.blocked) throw validationError("Blocked task cannot record a release");
  requiredText(task.rollbackPlan, "rollbackPlan", 8000);
  requiredText(task.productionValidation, "productionValidation", 8000);
  return requiredText(releaseKey, "releaseKey", 160);
}

function taskAuthorizationScope(task, plan) {
  if (!task || !plan) {
    throw planError("TASK_AUTHORIZATION_BINDING_MISMATCH", "Task and plan are required");
  }
  return {
    task: {
      taskKey: String(task.taskKey || "").trim().toUpperCase(),
      title: String(task.title || "").trim(),
      namespace: String(task.namespace || "").trim().toUpperCase(),
      module: String(task.module || "").trim(),
      requirement: String(task.requirement || "").trim(),
      scope: String(task.scope || "").trim(),
      outOfScope: String(task.outOfScope || "").trim(),
      acceptanceCriteria: [...(task.acceptanceCriteria || [])],
      versionCode: String(task.versionCode || "").trim(),
      plannedDeployAt: String(task.plannedDeployAt || "").trim()
    },
    plan: {
      id: Number(plan.id),
      revision: Number(plan.revision),
      planVersion: String(plan.planVersion || "").trim(),
      sourceDocumentSha256: String(plan.sourceDocumentSha256 || "").trim().toLowerCase(),
      objective: String(plan.objective || "").trim(),
      baselineEvidence: String(plan.baselineEvidence || "").trim(),
      rootCause: String(plan.rootCause || "").trim(),
      implementationSteps: [...(plan.implementationSteps || [])],
      affectedSurfaces: plan.affectedSurfaces || {},
      migrationPlan: String(plan.migrationPlan || "").trim(),
      compatibilityPlan: String(plan.compatibilityPlan || "").trim(),
      securityBoundaries: String(plan.securityBoundaries || "").trim(),
      testPlan: [...(plan.testPlan || [])],
      deploymentPlan: [...(plan.deploymentPlan || [])],
      rollbackPlan: String(plan.rollbackPlan || "").trim(),
      stopConditions: [...(plan.stopConditions || [])],
      dependsOnTaskKeys: [...(plan.dependsOnTaskKeys || [])],
      dependencies: [...(plan.dependencies || [])],
      risks: [...(plan.risks || [])]
    }
  };
}

function taskAuthorizationScopeSha256(task, plan) {
  return createHash("sha256")
    .update(stableJson(taskAuthorizationScope(task, plan)), "utf8")
    .digest("hex");
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => (
      `${JSON.stringify(key)}:${stableJson(value[key])}`
    )).join(",")}}`;
  }
  return JSON.stringify(value);
}

function isLocalTask(task) {
  return taskNamespacePolicy(task).localCompletion;
}

function taskNamespacePolicy(value) {
  let namespace;
  if (value && typeof value === "object") {
    namespace = String(value.namespace || "").trim().toUpperCase();
    if (!namespace) {
      namespace = String(value.taskKey || value.key || "").trim().split("-", 1)[0].toUpperCase();
    }
  } else {
    namespace = String(value || "HM").trim().toUpperCase();
  }
  if (!namespace) namespace = "HM";
  const policy = TASK_NAMESPACE_POLICIES[namespace];
  if (!policy) throw validationError(`Unsupported task namespace: ${namespace}`);
  return { ...policy };
}

function normalizeLocalAcceptance(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { status: "pending", checks: [], summary: "" };
  }
  return {
    status: enumValue(value.status, ["pending", "passed", "failed", "blocked"], "pending"),
    checks: normalizeStringList(value.checks, "localAcceptance.checks", 100, 1000),
    summary: optionalText(value.summary, 4000)
  };
}

function eventFor(task, eventType, fromStage, toStage, summary) {
  return {
    eventType,
    fromStage,
    toStage,
    summary,
    details: {
      taskKey: task.taskKey,
      fromStatus: task.status
    }
  };
}

function normalizeStringList(value, name, maxItems, maxLength) {
  if (!Array.isArray(value)) {
    if (value == null || value === "") return [];
    throw validationError(`${name} must be an array`);
  }
  return value.slice(0, maxItems).map((item) => requiredText(item, name, maxLength));
}

function normalizeAffectedSurfaceList(value, name, maxItems, normalizer) {
  const items = normalizeStringList(value, name, maxItems, 1000);
  const normalized = [];
  const seen = new Set();
  for (const item of items) {
    const next = normalizer(item, name);
    if (seen.has(next)) continue;
    seen.add(next);
    normalized.push(next);
  }
  return normalized;
}

function normalizeHandoffChangedFiles(value) {
  const items = normalizeStringList(value, "changedFiles", 500, 2000);
  const normalized = [];
  const seen = new Set();
  for (const item of items) {
    // 历史交接中包含仓库相对路径、Windows/Linux 绝对路径，
    // 以及描述性审计条目。保留这些兼容形式，同时
    // 规范化路径分隔符，以便对新记录执行精确重叠检查。
    const next = String(item).trim().replace(/\\/g, "/");
    if (seen.has(next)) continue;
    seen.add(next);
    normalized.push(next);
  }
  return normalized;
}

function normalizeDependencyTaskKeys(value) {
  const items = normalizeStringList(value, "dependsOnTaskKeys", 100, 32);
  const normalized = [];
  const seen = new Set();
  for (const item of items) {
    const taskKey = String(item || "").trim().toUpperCase();
    if (!/^(?:HM|TAPD|LOCAL)-\d{8}-\d{3,6}$/.test(taskKey)) {
      throw planError("TASK_PLAN_DEPENDENCY_INVALID", `Invalid dependency task key: ${item}`);
    }
    if (seen.has(taskKey)) {
      throw planError("TASK_PLAN_DEPENDENCY_DUPLICATE", `Duplicate dependency task key: ${taskKey}`);
    }
    seen.add(taskKey);
    normalized.push(taskKey);
  }
  return normalized;
}

function normalizeRepoPath(value, name) {
  const text = String(value || "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!text || text.startsWith("/") || /^[a-z]:\//i.test(text)) {
    throw planError("TASK_PLAN_SURFACE_INVALID", `${name} must use repository-relative paths`);
  }
  const parts = text.split("/").filter((part) => part && part !== ".");
  if (!parts.length || parts.includes("..")) {
    throw planError("TASK_PLAN_SURFACE_INVALID", `${name} cannot escape the repository`);
  }
  return parts.join("/");
}

function normalizeApiSurface(value, name) {
  const text = String(value || "").trim().replace(/\s+/g, " ");
  const match = /^([a-z]+)\s+(\/\S+)$/i.exec(text);
  if (match) return `${match[1].toUpperCase()} ${match[2]}`;
  if (!text) throw planError("TASK_PLAN_SURFACE_INVALID", `${name} contains an empty API identifier`);
  return text;
}

function normalizeDatabaseSurface(value, name) {
  const text = String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
  if (!text) {
    throw planError("TASK_PLAN_SURFACE_INVALID", `${name} contains an empty database identifier`);
  }
  return text;
}

function normalizeOptionalCommit(value, name) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return "";
  if (!/^[a-f0-9]{7,64}$/.test(text)) {
    throw planError("TASK_HANDOFF_INVALID", `${name} must be a 7-64 character hexadecimal commit`);
  }
  return text;
}

function normalizeOptionalSha256(value, name) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return "";
  if (!/^[a-f0-9]{64}$/.test(text)) {
    throw planError("TASK_HANDOFF_INVALID", `${name} must be a 64-character SHA-256`);
  }
  return text;
}

function normalizeOptionalIsoDate(value, name) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  try {
    return normalizeIsoDate(text, name);
  } catch {
    throw planError("TASK_HANDOFF_INVALID", `${name} must be a valid ISO date`);
  }
}

function requiredText(value, name, maxLength) {
  const text = String(value || "").trim();
  if (!text) throw validationError(`${name} is required`);
  if (text.length > maxLength) throw validationError(`${name} exceeds ${maxLength} characters`);
  return text;
}

function optionalText(value, maxLength) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (text.length > maxLength) throw validationError(`text exceeds ${maxLength} characters`);
  return text;
}

function optionalSourceText(value) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw validationError("source must be a string");
  return value.trim();
}

function visibleText(value, name) {
  const text = String(value || "");
  if (text.includes("\uFFFD") || /\?{3,}/.test(text)) {
    throw validationError(`${name} contains damaged text encoding`);
  }
  return text;
}

function normalizeDateOnly(value, name) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(new Date(`${text}T00:00:00Z`).getTime())) {
    throw validationError(`${name} must use YYYY-MM-DD`);
  }
  return text;
}

function normalizeIsoDate(value, name) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw validationError(`${name} must be a valid date`);
  return date.toISOString();
}

function normalizeTaskNamespace(value) {
  const namespace = String(value || "HM").trim().toUpperCase();
  if (!TASK_NAMESPACES.includes(namespace)) {
    throw validationError(`Unsupported task namespace: ${namespace}`);
  }
  return namespace;
}

function normalizeTaskProjectKey(value, { optional = false } = {}) {
  const projectKey = String(value || "").trim().toLowerCase();
  if (!projectKey && optional) return "";
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(projectKey)) {
    throw validationError("projectKey must use 2-40 lowercase letters, numbers, or hyphens");
  }
  return projectKey;
}

function normalizeTaskProjectColor(value) {
  const color = String(value || "#52d6c4").trim();
  if (!/^#[0-9a-f]{6}$/i.test(color)) {
    throw validationError("color must use #RRGGBB");
  }
  return color.toLowerCase();
}

function normalizeOptionalDateOnly(value, name) {
  if (value === undefined || value === null || String(value).trim() === "") return "";
  return normalizeDateOnly(value, name);
}

function enumValue(value, values, fallback) {
  const normalized = String(value || fallback).trim().toLowerCase();
  if (!values.includes(normalized)) throw validationError(`Unsupported value: ${normalized}`);
  return normalized;
}

function validationError(message) {
  const error = new Error(message);
  error.code = "TASK_VALIDATION_FAILED";
  return error;
}

function planError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function notFoundError(message) {
  const error = new Error(message);
  error.code = "TASK_NOT_FOUND";
  return error;
}

export {
  TASK_BUSINESS_TIME_ZONE,
  TASK_NAMESPACES,
  TASK_NAMESPACE_POLICIES,
  TASK_RELEASE_STATUSES,
  TASK_TERMINAL_STATUSES,
  TASK_PLAN_STATUSES,
  TASK_PLAN_STATES,
  TASK_STAGES,
  TASK_STAGE_LABELS,
  businessDate,
  normalizeTaskHandoffInput,
  normalizeTaskPlanInput,
  normalizeTaskProjectInput,
  normalizeTaskCreateInput,
  normalizeTaskUpdateInput,
  planTaskTransition,
  taskAuthorizationScope,
  taskAuthorizationScopeSha256,
  taskNamespacePolicy,
  validateTaskPlanComplete,
  validateReleaseRegistration
};
