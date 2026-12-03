export const AGENT_EVENT_TYPES = Object.freeze([
  "run.created",
  "plan.updated",
  "step.started",
  "tool.started",
  "approval.required",
  "step.completed",
  "run.failed",
  "run.completed"
]);

export const TERMINAL_RUN_STATES = Object.freeze([
  "completed",
  "cancelled",
  "failed_terminal"
]);

const STATUS_LABELS = Object.freeze({
  queued: "等待开始",
  planning: "正在理解目标",
  running: "正在执行",
  awaiting_confirmation: "等待确认",
  completed: "已完成",
  cancelled: "已取消",
  failed_recoverable: "未完成",
  failed_terminal: "执行失败"
});

const STEP_STATUS_LABELS = Object.freeze({
  pending: "等待",
  queued: "排队",
  running: "进行中",
  awaiting_confirmation: "待确认",
  completed: "完成",
  failed: "失败",
  skipped: "跳过",
  cancelled: "取消"
});

function record(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function text(value, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function idOf(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function timestamp(value) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function agentStatusLabel(status) {
  return STATUS_LABELS[status] || "状态未知";
}

export function agentStepStatusLabel(status) {
  return STEP_STATUS_LABELS[status] || "等待";
}

export function normalizeAgentConversation(value) {
  const source = record(value);
  return {
    id: idOf(source.id || source.conversationId),
    title: text(source.title, "新的创作任务"),
    createdAt: timestamp(source.createdAt || source.created_at),
    updatedAt: timestamp(source.updatedAt || source.updated_at),
    lastReadAt: timestamp(source.lastReadAt || source.last_read_at),
    unreadCount: Math.max(0, Number(source.unreadCount || source.unread_count || 0)),
    latestRunStatus: text(source.latestRunStatus || source.latest_run_status, "idle"),
    projectId: idOf(source.projectId || source.project_id || source.context?.projectId),
    projectVersion: text(source.projectVersion || source.project_version || source.context?.projectVersion),
    projectName: text(source.projectName || source.project_name || source.context?.projectName)
  };
}

function normalizeStep(value, index) {
  const source = record(value);
  const tool = record(source.tool);
  return {
    id: idOf(source.id || source.stepId, `step-${index + 1}`),
    index: Number.isFinite(Number(source.index)) ? Number(source.index) : index,
    title: text(source.title || source.name, `步骤 ${index + 1}`),
    summary: text(source.summary || source.description || source.message),
    status: text(source.status, "pending"),
    toolName: text(source.toolName || source.tool_name || tool.name),
    actualState: record(source.actualState || source.actual_state),
    startedAt: timestamp(source.startedAt || source.started_at),
    completedAt: timestamp(source.completedAt || source.completed_at)
  };
}

function normalizeApproval(value, index) {
  const source = record(value);
  const details = record(source.details);
  const impact = record(source.impact || details.impact);
  const cost = record(source.costLimit || source.cost_limit || details.costLimit);
  const maximum = Number(cost.maximum);
  const quantity = cost.basis === "per_shot" ? `${Number(cost.quantity || 1)} 镜头 · ${Number(cost.durationSeconds || 0)} 秒` : `${Number(cost.quantity || cost.batches || 1)} 张/次`;
  const costLimit = Number.isFinite(maximum)
    ? `${text(cost.currency, "平台额度")} ${maximum}（${quantity}）`
    : text((typeof source.costLimit === "string" ? source.costLimit : "") || source.costLimitLabel || source.cost_limit_label || details.costLimitLabel);
  return {
    id: idOf(source.id || source.approvalId, `approval-${index + 1}`),
    stepId: idOf(source.stepId || source.step_id),
    status: text(source.status, "pending"),
    toolName: text(source.toolName || source.tool_name, "受控操作"),
    summary: text(
      source.summary || source.reason,
      impact.riskLevel ? `风险等级：${impact.riskLevel}` : "请确认是否继续执行这项操作。"
    ),
    impact: text(impact.description || impact.scope || details.impact),
    connector: record(source.connector || impact.connector),
    costLimit,
    revision: text(source.revision || details.revision),
    parameters: record(source.parameters || impact.arguments || details.parameters)
  };
}

function normalizeAsset(value, index) {
  const source = record(value);
  return {
    id: idOf(source.id || source.assetId, `asset-${index + 1}`),
    name: text(source.name || source.title, `结果 ${index + 1}`),
    kind: text(source.kind || source.type, "资产"),
    status: text(source.status, "ready"),
    url: text(source.url || source.previewUrl || source.preview_url)
  };
}

function normalizeMessage(value, index) {
  const source = record(value);
  const role = ["user", "assistant", "system"].includes(source.role)
    ? source.role
    : "assistant";
  return {
    id: idOf(source.id || source.messageId, `message-${index + 1}`),
    role,
    content: text(source.content || source.text),
    attachments: list(source.attachments).map((attachment, attachmentIndex) => {
      const item = record(attachment);
      return { assetId: idOf(item.assetId || item.id, `attachment-${attachmentIndex + 1}`) };
    }),
    createdAt: timestamp(source.createdAt || source.created_at)
  };
}

function deliveryDownloadIdentity(value) {
  try {
    const url = new URL(value, "https://workspace.invalid");
    if (!/^\/api\/mandrama\/projects\/[^/]+\/episodes\/[^/]+\/media$/.test(url.pathname)) return "";
    const entries = [...url.searchParams];
    if (entries.length !== 2 || url.searchParams.getAll("file").length !== 1
      || url.searchParams.getAll("download").length !== 1 || url.searchParams.get("download") !== "1") return "";
    return `${url.pathname}?file=${encodeURIComponent(url.searchParams.get("file"))}&download=1`;
  } catch {
    return "";
  }
}

// Display verified tool URLs without altering the persisted model message.
export function agentMessageParts(run, message) {
  const content = String(message?.content || "");
  if (message?.role !== "assistant") return [{ text: content }];
  const downloads = new Map();
  for (const step of list(run?.steps)) {
    if (step.status !== "completed" || step.actualState?.verification?.verified !== true
      || !["mandrama.delivery.status", "mandrama.delivery.render"].includes(step.toolName)) continue;
    const delivery = step.actualState?.result?.delivery;
    if (delivery?.status !== "succeeded" || !/^[a-f0-9]{64}$/i.test(delivery.artifactHash || "")) continue;
    for (const [field, extension] of [["downloadUrl", "mp4"], ["subtitleUrl", "srt"]]) {
      const href = delivery[field];
      if (typeof href !== "string" || !href.startsWith("/") || href.startsWith("//")) continue;
      const identity = deliveryDownloadIdentity(href);
      if (!identity || new URL(href, "https://workspace.invalid").searchParams.get("file") !== `${delivery.id}.${extension}`) continue;
      downloads.set(identity, href);
    }
  }
  const parts = [];
  let cursor = 0;
  for (const match of content.matchAll(/\[([^\]\r\n]{1,500})\]\(([^)\s]{1,2000})\)/gu)) {
    const href = downloads.get(deliveryDownloadIdentity(match[2]));
    if (!href) continue;
    parts.push({ text: content.slice(cursor, match.index) }, { text: match[1], href });
    cursor = match.index + match[0].length;
  }
  parts.push({ text: content.slice(cursor) });
  return parts;
}

export function normalizeAgentRun(value) {
  const source = record(value);
  const plan = record(source.plan);
  const result = record(source.result);
  const rawSteps = list(source.steps).length ? source.steps : plan.steps;
  const rawAssets = list(source.assets).length
    ? source.assets
    : list(source.artifacts).length
      ? source.artifacts
      : result.assets;

  return {
    id: idOf(source.id || source.runId),
    conversationId: idOf(source.conversationId || source.conversation_id),
    status: text(source.status, "queued"),
    goal: text(source.goal || source.objective),
    skillVersionId: idOf(source.skillVersionId),
    skill: source.skill ? {
      id: idOf(source.skill.id), name: text(source.skill.name), version: Number(source.skill.version) || 1,
      scope: text(source.skill.scope), status: text(source.skill.status)
    } : null,
    planTitle: text(plan.title || source.planTitle, "执行计划"),
    planSummary: text(plan.summary || source.planSummary),
    steps: list(rawSteps).map(normalizeStep),
    approvals: list(source.approvals).map(normalizeApproval),
    assets: list(rawAssets).map(normalizeAsset),
    messages: list(source.messages).map(normalizeMessage),
    error: text(source.error?.message || source.error || source.failureReason),
    errorCode: text(source.errorCode || source.error?.code),
    errorNextStep: text(source.errorNextStep || source.error?.nextStep),
    modelLimits: record(source.modelLimits),
    createdAt: timestamp(source.createdAt || source.created_at),
    updatedAt: timestamp(source.updatedAt || source.updated_at)
  };
}

export function createAgentWorkspaceState() {
  return {
    conversations: [],
    activeConversationId: "",
    activeRun: null,
    eventIds: [],
    connection: "idle",
    notice: "",
    activity: {
      activeRuns: 0,
      waitingApprovals: 0,
      failedRuns: 0,
      unreadConversations: 0
    }
  };
}

function mergeById(current, incoming) {
  const merged = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) {
    merged.set(item.id, { ...(merged.get(item.id) || {}), ...item });
  }
  return [...merged.values()];
}

function eventRunPayload(event) {
  const data = record(event?.data);
  return record(data.run || data.snapshot || data);
}

export function reduceAgentWorkspaceState(current, event) {
  const state = current || createAgentWorkspaceState();
  const eventId = idOf(event?.id);
  if (eventId && state.eventIds.includes(eventId)) return state;

  const type = text(event?.type);
  const payload = eventRunPayload(event);
  const isChildEvent = [
    "step.started",
    "step.completed",
    "tool.started",
    "approval.required"
  ].includes(type);
  const previous = state.activeRun;
  const incomingRunId = idOf(event?.runId || payload.runId || (!isChildEvent ? payload.id : ""));
  if (type !== "snapshot" && previous?.id) {
    if (incomingRunId && incomingRunId !== previous.id) {
      if (type !== "run.created") return state;
      const incomingCreated = Date.parse(payload.createdAt || event?.createdAt);
      const previousCreated = Date.parse(previous.createdAt);
      if (Number.isFinite(incomingCreated) && Number.isFinite(previousCreated) && incomingCreated < previousCreated) return state;
    } else {
      if (TERMINAL_RUN_STATES.includes(previous.status)) return state;
      const eventTime = Date.parse(event?.createdAt);
      const snapshotTime = Date.parse(state.snapshotAt);
      if (incomingRunId === state.snapshotRunId && Number.isFinite(eventTime) && Number.isFinite(snapshotTime) && eventTime <= snapshotTime) return state;
    }
  }
  const active = isChildEvent
    ? normalizeAgentRun(state.activeRun || {})
    : normalizeAgentRun({ ...(state.activeRun || {}), ...payload });
  const next = {
    ...state,
    eventIds: eventId ? [...state.eventIds.slice(-99), eventId] : state.eventIds
  };

  if (type === "snapshot") {
    const run = normalizeAgentRun(payload);
    if (previous?.id === run.id) {
      if (TERMINAL_RUN_STATES.includes(previous.status) && !TERMINAL_RUN_STATES.includes(run.status)) return state;
      const currentTime = Date.parse(previous.updatedAt), incomingTime = Date.parse(run.updatedAt);
      if (Number.isFinite(currentTime) && Number.isFinite(incomingTime) && incomingTime < currentTime) return state;
    }
    next.activeRun = run;
    next.snapshotRunId = run.id;
    next.snapshotAt = run.updatedAt;
    return next;
  }

  if (!AGENT_EVENT_TYPES.includes(type)) return next;

  if (type === "run.created") {
    next.activeRun = normalizeAgentRun(payload);
    next.snapshotRunId = "";
    next.snapshotAt = null;
  } else if (type === "plan.updated") {
    next.activeRun = active;
  } else if (type === "step.started" || type === "step.completed" || type === "tool.started") {
    const stepPayload = record(event?.data?.step || event?.data);
    const step = normalizeStep(stepPayload, active.steps.length);
    next.activeRun = {
      ...active,
      steps: mergeById(active.steps, [step]),
      status: type === "step.started" || type === "tool.started" ? "running" : active.status
    };
  } else if (type === "approval.required") {
    const approvalPayload = record(event?.data?.approval || event?.data);
    const approval = normalizeApproval(approvalPayload, active.approvals.length);
    next.activeRun = {
      ...active,
      approvals: mergeById(active.approvals, [approval]),
      status: "awaiting_confirmation"
    };
  } else if (type === "run.completed") {
    next.activeRun = { ...active, status: "completed", error: "" };
  } else if (type === "run.failed") {
    next.activeRun = {
      ...active,
      status: text(payload.status, "failed_recoverable"),
      error: text(payload.error?.message || payload.error || event?.data?.message),
      errorCode: text(payload.error?.code),
      errorNextStep: text(payload.error?.nextStep)
    };
  }

  return next;
}

export function agentRunActions(run) {
  const status = text(run?.status);
  const code = text(run?.errorCode || run?.error?.code);
  const capped = Number.isSafeInteger(run?.modelLimits?.maxCalls) && run.modelLimits.callsStarted >= run.modelLimits.maxCalls;
  return {
    canCancel: ["queued", "planning", "running", "awaiting_confirmation"].includes(status),
    canResume: status === "failed_recoverable" && !capped && !["model_call_limit_reached", "model_result_unknown"].includes(code),
    isTerminal: TERMINAL_RUN_STATES.includes(status)
  };
}

export function agentEventFromMessage(type, message) {
  let data = {};
  try {
    data = JSON.parse(message?.data || "{}");
  } catch {
    data = { message: "Agent 返回了无法解析的进度信息。" };
  }
  return {
    id: idOf(message?.lastEventId),
    type: text(type || data.type, "message"),
    runId: idOf(data.runId || data.run_id),
    createdAt: timestamp(data.createdAt || data.created_at),
    data: record(data.payload || data)
  };
}
