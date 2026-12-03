export function createMandramaAgentContext({ project, node = null } = {}) {
  const projectId = String(project?.id || "").trim();
  const projectRevision = positiveRevision(project?.revision);
  if (!projectId) throw new Error("漫剧 Agent 上下文缺少 project.id");
  const entityRef = node?.data?.entityRef
    ? normalizeEntityRef(node.data.entityRef)
    : { entityType: "project", entityId: projectId, revision: projectRevision };
  return {
    schemaVersion: 1,
    projectRef: {
      entityType: "project",
      entityId: projectId,
      revision: projectRevision
    },
    projectLabel: boundedText(project?.title || "未命名漫剧", 80),
    entityRef,
    entityLabel: boundedText(node?.data?.label || project?.title || "未命名漫剧", 80),
    stageId: boundedText(node?.data?.stageId || project?.activeStage || "intake", 32),
    status: boundedText(node?.data?.status || project?.status || "draft", 32),
    readOnly: true,
    allowedActions: ["query", "explain", "locate", "filter", "focus", "suggest", "preview"]
  };
}

export function createMandramaAgentPrompt(intent, context) {
  const safeIntent = boundedText(intent, 600);
  const safeContext = context || {};
  return [
    "[漫剧自由画布上下文]",
    `项目：${safeContext.projectLabel || "未命名漫剧"}`,
    `projectId：${safeContext.projectRef?.entityId || ""}`,
    `projectRevision：${safeContext.projectRef?.revision || 1}`,
    `entityType：${safeContext.entityRef?.entityType || "project"}`,
    `entityId：${safeContext.entityRef?.entityId || safeContext.projectRef?.entityId || ""}`,
    `entityRevision：${safeContext.entityRef?.revision || 1}`,
    `阶段：${safeContext.stageId || "intake"}`,
    `状态：${safeContext.status || "draft"}`,
    "",
    `用户意图：${safeIntent || "解释当前节点"}`,
    "只允许查询、解释、定位、筛选、聚焦、建议步骤和显示动作预览。",
    "禁止执行写入、付费、发布、删除和外发。"
  ].join("\n");
}

function normalizeEntityRef(ref) {
  const entityType = boundedText(ref?.entityType, 40);
  const entityId = boundedText(ref?.entityId, 160);
  if (!entityType || !entityId) throw new Error("漫剧 Agent 上下文实体引用无效");
  return {
    entityType,
    entityId,
    revision: positiveRevision(ref?.revision)
  };
}

function boundedText(value, maxLength) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function positiveRevision(value) {
  const revision = Number(value);
  return Number.isSafeInteger(revision) && revision > 0 ? revision : 1;
}
