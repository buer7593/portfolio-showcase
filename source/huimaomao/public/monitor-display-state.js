const HEALTHY_STATUSES = new Set(["ok", "info"]);
const TERMINAL_TASK_STATUSES = new Set(["local_completed", "completed_no_release", "deployed", "rolled_back", "cancelled"]);
const PRODUCTION_CLOSEOUT_STATUSES = new Set(["ready_to_deploy", "deploying", "production_acceptance"]);

const TASK_WORK_QUEUE_META = Object.freeze({
  production_closeout: Object.freeze({ label: "生产收口", description: "候选部署、部署中与生产验收", rank: 0 }),
  attention: Object.freeze({ label: "需确认或解阻", description: "方案、依赖、冲突或候选安全门待处理", rank: 1 }),
  execution: Object.freeze({ label: "执行中", description: "无硬阻塞且已有可继续动作", rank: 2 }),
  scheduled: Object.freeze({ label: "待启动或排期", description: "尚未开始、主动暂停或等待排期", rank: 3 })
});

const TASK_PRIORITY_RANK = Object.freeze({ urgent: 0, high: 1, medium: 2, low: 3 });

const TASK_COMPLETION_LABELS = Object.freeze({
  completed: "已完成",
  archive_pending: "已完成（分支待归档）",
  state_anomaly: "状态异常",
  rolled_back: "已回滚",
  cancelled: "已取消",
  blocked: "阻塞",
  awaiting_plan: "待方案",
  in_progress: "未完成"
});

function permissionHintForCheck(check, permissionHints = {}) {
  const status = String(check?.status || check?.severity || "unknown").toLowerCase();
  if (HEALTHY_STATUSES.has(status)) return null;
  return permissionHints[check?.name] || null;
}

function displayMessageForCheck(check, permissionHints = {}) {
  return permissionHintForCheck(check, permissionHints)?.message || check?.message || "";
}

function enrichCheckForDisplay(check, permissionHints = {}, note = "") {
  const hint = permissionHintForCheck(check, permissionHints);
  if (!hint) return check;
  return {
    ...check,
    displayMessage: hint.message,
    requiredActions: hint.requiredActions,
    note
  };
}

function isTerminalTask(task) {
  return TERMINAL_TASK_STATUSES.has(String(task?.status || ""));
}

function isTaskHistoryTerminal(task) {
  return isTerminalTask(task) && ["completed", "archive_pending", "rolled_back", "cancelled"].includes(task?.completionState);
}

function taskPlanDisplayState(task) {
  if (task?.status === "cancelled") return null;
  return String(task?.planState || "missing");
}

function taskMatchesPlanFilter(task, filter) {
  const value = String(filter || "");
  if (!value) return true;
  return taskPlanDisplayState(task) === value;
}

function taskPlanStatusText(task, plan, labels = {}) {
  if (task?.status === "cancelled") {
    return plan
      ? `修订 ${plan.revision} · 历史方案（任务已取消）`
      : "任务已取消 · 无历史方案";
  }
  return plan
    ? `修订 ${plan.revision} · ${labels[plan.status] || plan.status}`
    : "尚未建立方案";
}

function taskDefaultDetailTab(task) {
  if (task?.status === "cancelled") return "timeline";
  if (["local_completed", "completed_no_release", "deployed", "rolled_back"].includes(task?.status)) return "acceptance";
  if (["draft", "pending_confirmation"].includes(task?.planState) || task?.planBlocked) return "plan";
  if (["execution"].includes(task?.stage)) return "handoff";
  if (["local_acceptance", "release"].includes(task?.stage)) return "acceptance";
  return "requirement";
}

function taskCompletionLabel(task) {
  return TASK_COMPLETION_LABELS[task?.completionState] || "未完成";
}

function taskMatchesResultFilter(task, filter) {
  const value = String(filter || "");
  if (!value || value === "all") return true;
  if (value === "unfinished") {
    return ["blocked", "awaiting_plan", "in_progress", "state_anomaly"].includes(task?.completionState);
  }
  if (value === "completed") return ["completed", "archive_pending"].includes(task?.completionState);
  if (value === "anomaly") return task?.completionState === "state_anomaly";
  return task?.completionState === value;
}

function summaryValueList(value) {
  if (!value) return [];
  const values = Array.isArray(value) ? value : [value];
  return [...new Set(values.flatMap((item) => {
    if (typeof item === "string") return item.trim() ? [item.trim()] : [];
    if (!item || typeof item !== "object") return [];
    const text = item.taskKey || item.path || item.identifier || item.name || item.key;
    return String(text || "").trim() ? [String(text).trim()] : [];
  }))];
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null);
}

function taskSummarySources(task) {
  const productionState = String(task?.productionState || "");
  const serverDeployment = productionState
    ? {
        ...(task?.serverDeployment || {}),
        status: productionState === "deployed"
          ? "production_deployed"
          : productionState
      }
    : task?.serverDeployment || {};
  return {
    dependency: task?.dependencyState || task?.dependencySummary || {},
    conflict: task?.conflictSummary || {},
    candidate: task?.candidateState || task?.candidateValidity || {},
    deployment: task?.deploymentGate || {},
    serverDeployment,
    audit: task?.auditState || {},
    handoff: task?.latestHandoff || task?.latestHandoffSummary || {}
  };
}

function taskDependencyKeys(task) {
  const dependency = taskSummarySources(task).dependency;
  return summaryValueList(firstDefined(
    dependency.dependsOnTaskKeys,
    dependency.dependencyTaskKeys,
    dependency.taskKeys,
    task?.dependsOnTaskKeys,
    task?.plan?.dependsOnTaskKeys
  ));
}

function taskOperationalState(task, taskByKey = new Map()) {
  const { dependency, conflict, candidate, deployment, serverDeployment, audit, handoff } = taskSummarySources(task);
  const dependencyKeys = taskDependencyKeys(task);
  const explicitWaitingKeys = summaryValueList(firstDefined(
    dependency.waitingOnTaskKeys,
    dependency.unresolvedTaskKeys,
    dependency.blockedByTaskKeys,
    dependency.pendingTaskKeys
  ));
  const inferredWaitingKeys = dependencyKeys.filter((taskKey) => {
    const prerequisite = taskByKey.get(taskKey);
    return prerequisite && !isTerminalTask(prerequisite);
  });
  const waitingOnTaskKeys = [...new Set([...explicitWaitingKeys, ...inferredWaitingKeys])];
  const dependencyCycle = Boolean(dependency.hasCycle || dependency.cycleDetected);

  const fileConflicts = summaryValueList(firstDefined(
    conflict.files,
    conflict.planFiles,
    conflict.fileConflicts,
    conflict.planFileConflicts,
    conflict.plannedFileConflicts
  ));
  const apiConflicts = summaryValueList(firstDefined(conflict.apis, conflict.apiConflicts));
  const databaseConflicts = summaryValueList(firstDefined(
    conflict.database,
    conflict.databaseConflicts,
    conflict.dbConflicts
  ));
  const candidateFileConflicts = summaryValueList(firstDefined(
    conflict.candidateFiles,
    conflict.candidateFileConflicts,
    conflict.changedFileConflicts
  ));
  const hasFileConflict = fileConflicts.length > 0 || Boolean(conflict.hasFileConflict);
  const hasApiConflict = apiConflicts.length > 0 || Boolean(conflict.hasApiConflict);
  const hasDatabaseConflict = databaseConflicts.length > 0 || Boolean(conflict.hasDatabaseConflict);
  const hasCandidateConflict = candidateFileConflicts.length > 0 || Boolean(conflict.hasCandidateConflict);
  const hasUnclassifiedConflict = Boolean(conflict.hasConflict) && !(
    hasFileConflict || hasApiConflict || hasDatabaseConflict || hasCandidateConflict
  );
  const hasBlockingConflict = hasCandidateConflict;

  const candidateState = String(candidate.state || candidate.status || "").toLowerCase();
  const candidateReasons = [
    ...summaryValueList(candidate.reasons),
    ...summaryValueList(deployment.reasons)
  ].map((reason) => reason.toLowerCase());
  const needsRebuild = Boolean(candidate.needsRebase || candidate.needsRebuild) ||
    ["needs_rebase", "needs_rebuild", "stale"].includes(candidateState) ||
    candidateReasons.some((reason) => ["needs_rebase", "needs_rebuild", "stale_baseline"].includes(reason));
  const productionDrift = Boolean(candidate.productionDrift || deployment.productionDrift) ||
    ["production_drift", "baseline_drift"].includes(candidateState) ||
    candidateReasons.some((reason) => ["production_drift", "baseline_drift"].includes(reason));
  const productionIntent = PRODUCTION_CLOSEOUT_STATUSES.has(String(task?.status || "")) ||
    task?.completionState === "state_anomaly";
  const deploymentBlocked = productionIntent && (
    firstDefined(deployment.canDeploy, deployment.allowed, deployment.deployable) === false ||
    ["blocked", "failed"].includes(String(deployment.state || deployment.status || "").toLowerCase())
  );

  const hasHardGate = waitingOnTaskKeys.length > 0 || dependencyCycle || hasBlockingConflict ||
    needsRebuild || productionDrift || deploymentBlocked;
  const executionStatus = String(handoff.executionStatus || "").toLowerCase();
  const planBlocked = productionIntent && task?.stage === "release" && [
    "missing", "draft", "pending_confirmation", "legacy_required"
  ].includes(String(task?.planState || "missing"));
  const taskBlocked = Boolean(task?.blocked) || task?.completionState === "blocked" ||
    handoff.blockerCount > 0 || (Array.isArray(handoff.blockers) && handoff.blockers.length > 0) ||
    executionStatus === "blocked";
  const paused = Boolean(task?.paused || handoff.paused) || ["paused", "on_hold"].includes(executionStatus);

  let queue = "scheduled";
  if (productionIntent && !hasHardGate && !taskBlocked) {
    queue = "production_closeout";
  } else if (hasHardGate || taskBlocked || planBlocked || task?.completionState === "awaiting_plan") {
    queue = "attention";
  } else if (paused || executionStatus === "not_started") {
    queue = "scheduled";
  } else if (["in_progress", "ready_for_acceptance"].includes(executionStatus) ||
    task?.stage === "execution" || task?.stage === "local_acceptance") {
    queue = "execution";
  }

  const explicitlyExecutable = firstDefined(
    dependency.executable,
    candidate.executable,
    deployment.executable,
    task?.executable
  );
  const actionable = explicitlyExecutable === true || (
    explicitlyExecutable !== false && !hasHardGate && !taskBlocked && !paused &&
    (queue === "production_closeout" || queue === "execution")
  );
  const explicitlyDeployable = firstDefined(
    candidate.deployable,
    deployment.canDeploy,
    deployment.deployable,
    deployment.allowed
  );
  const deployable = !hasHardGate && !taskBlocked && (
    explicitlyDeployable === true || (explicitlyDeployable !== false && task?.status === "ready_to_deploy")
  );

  return {
    queue,
    dependencyKeys,
    waitingOnTaskKeys,
    dependencyCycle,
    hasFileConflict,
    hasApiConflict,
    hasDatabaseConflict,
    hasCandidateConflict,
    hasUnclassifiedConflict,
    needsRebuild,
    productionDrift,
    hasHardGate,
    taskBlocked,
    paused,
    actionable,
    deployable,
    serverDeploymentStatus: String(serverDeployment.status || "not_reported"),
    auditStatus: String(audit.status || "not_reported")
  };
}

function taskOperationLabels(task, tasks = []) {
  const taskByKey = new Map(tasks.map((item) => [item.taskKey, item]));
  const state = taskOperationalState(task, taskByKey);
  const labels = [];
  if (state.waitingOnTaskKeys.length) labels.push(`等待依赖：${state.waitingOnTaskKeys.join("、")}`);
  if (state.dependencyCycle) labels.push("依赖循环");
  if (state.hasFileConflict || state.hasUnclassifiedConflict) labels.push("计划文件重叠（仅提示）");
  if (state.hasApiConflict) labels.push("计划 API 重叠（仅提示）");
  if (state.hasDatabaseConflict) labels.push("计划数据库范围重叠（仅提示）");
  if (state.hasCandidateConflict) labels.push("候选文件冲突");
  if (state.needsRebuild) labels.push("候选需重建");
  if (state.productionDrift) labels.push("生产基线漂移");
  if (state.serverDeploymentStatus === "production_deployed") labels.push("服务器已部署");
  if (state.auditStatus === "audit_pending") labels.push("审计待同步");
  if (state.auditStatus === "audit_synced") labels.push("审计已同步");
  if (state.deployable) labels.push("可部署");
  else if (state.actionable) labels.push("可执行");
  return labels;
}

function taskWorkStateRank(task) {
  if (isTaskHistoryTerminal(task)) return 9;
  return TASK_WORK_QUEUE_META[taskOperationalState(task).queue].rank;
}

function compareTaskWorkPriority(left, right) {
  const byPriority = (TASK_PRIORITY_RANK[left.priority] ?? 99) - (TASK_PRIORITY_RANK[right.priority] ?? 99);
  if (byPriority) return byPriority;
  const byDue = String(left.dueAt || "9999-12-31").localeCompare(String(right.dueAt || "9999-12-31"));
  if (byDue) return byDue;
  const byAge = String(left.updatedAt || "9999-12-31T23:59:59.999Z")
    .localeCompare(String(right.updatedAt || "9999-12-31T23:59:59.999Z"));
  if (byAge) return byAge;
  return String(left.taskKey || "").localeCompare(String(right.taskKey || ""));
}

function sortTaskWorkQueue(tasks = []) {
  const active = tasks.filter((task) => !isTaskHistoryTerminal(task)).sort(compareTaskWorkPriority);
  const history = tasks.filter(isTaskHistoryTerminal).sort((left, right) => {
    const byUpdated = String(right.updatedAt || "").localeCompare(String(left.updatedAt || ""));
    return byUpdated || String(left.taskKey || "").localeCompare(String(right.taskKey || ""));
  });
  return [...active, ...history];
}

function partitionTaskHistory(tasks = []) {
  const sorted = sortTaskWorkQueue(tasks);
  return {
    unfinished: sorted.filter((task) => !isTaskHistoryTerminal(task)),
    history: sorted.filter(isTaskHistoryTerminal)
  };
}

function taskPlanActionState(task, plan, latestRevision = 0) {
  if (isTerminalTask(task)) {
    return { readOnly: true, create: false, save: false, submit: false, confirm: false };
  }
  if (!plan) {
    return {
      readOnly: true,
      create: true,
      createLabel: "创建实施方案",
      save: false,
      submit: false,
      confirm: false
    };
  }
  const latest = Number(plan.revision) === Number(latestRevision);
  if (!latest) {
    return { readOnly: true, create: false, save: false, submit: false, confirm: false };
  }
  if (plan.status === "draft") {
    return {
      readOnly: false,
      create: false,
      save: true,
      saveLabel: "保存草稿",
      submit: true,
      submitLabel: "提交给我确认",
      confirm: false
    };
  }
  if (plan.status === "pending_confirmation") {
    return {
      readOnly: true,
      create: true,
      createLabel: "退回修改",
      save: false,
      submit: false,
      confirm: true,
      confirmLabel: task?.stage === "requirements" ? "确认并进入执行" : "确认方案并继续执行"
    };
  }
  return {
    readOnly: true,
    create: true,
    createLabel: "修改方案",
    save: false,
    submit: false,
    confirm: false
  };
}

export {
  displayMessageForCheck,
  enrichCheckForDisplay,
  isTerminalTask,
  isTaskHistoryTerminal,
  taskCompletionLabel,
  taskDefaultDetailTab,
  taskMatchesResultFilter,
  taskMatchesPlanFilter,
  taskPlanDisplayState,
  taskPlanActionState,
  taskPlanStatusText,
  taskOperationalState,
  taskOperationLabels,
  taskWorkStateRank,
  sortTaskWorkQueue,
  partitionTaskHistory,
  TASK_WORK_QUEUE_META
};
