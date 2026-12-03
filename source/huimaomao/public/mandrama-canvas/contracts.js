export const MANDRAMA_CANVAS_STAGE_ORDER = Object.freeze([
  "intake",
  "series",
  "episodes",
  "assets",
  "storyboard",
  "roughcut",
  "dynamic",
  "delivery",
  "unorganized"
]);

export const MANDRAMA_CANVAS_NODE_TYPES = Object.freeze([
  "project",
  "source",
  "series",
  "episode",
  "shot",
  "asset",
  "roughcut",
  "candidate",
  "delivery",
  "approval",
  "artifact",
  "unorganized"
]);

const ENTITY_TYPES = new Set(MANDRAMA_CANVAS_NODE_TYPES.filter((type) => type !== "unorganized"));
const NODE_TYPES = new Set(MANDRAMA_CANVAS_NODE_TYPES);
const STAGE_IDS = new Set(MANDRAMA_CANVAS_STAGE_ORDER);

export function createCanvasEntityRef(entityType, entityId, revision) {
  const normalizedType = String(entityType || "").trim();
  if (!ENTITY_TYPES.has(normalizedType)) {
    throw new Error(`未知画布实体类型：${normalizedType || "(empty)"}`);
  }
  const normalizedId = String(entityId || "").trim();
  if (!normalizedId) throw new Error("entityId 不能为空");
  const normalizedRevision = Number(revision);
  if (!Number.isSafeInteger(normalizedRevision) || normalizedRevision < 1) {
    throw new Error("revision 必须是正整数");
  }
  return {
    entityType: normalizedType,
    entityId: normalizedId,
    revision: normalizedRevision
  };
}

export function createMandramaCanvasNode({
  type,
  entityId,
  revision,
  label,
  stageId,
  status = ""
}) {
  const normalizedType = String(type || "").trim();
  if (!NODE_TYPES.has(normalizedType) || normalizedType === "unorganized") {
    throw new Error(`未知画布节点类型：${normalizedType || "(empty)"}`);
  }
  const normalizedStage = String(stageId || "").trim();
  if (!STAGE_IDS.has(normalizedStage)) throw new Error(`未知画布阶段：${normalizedStage || "(empty)"}`);
  const entityRef = createCanvasEntityRef(normalizedType, entityId, revision);
  return {
    id: canvasEntityNodeId(normalizedType, entityRef.entityId),
    type: normalizedType,
    data: {
      label: boundedText(label, 160) || entityRef.entityId,
      stageId: normalizedStage,
      status: boundedText(status, 40),
      entityRef
    }
  };
}

export function createUnorganizedGroupNode() {
  return {
    id: "group:unorganized",
    type: "unorganized",
    data: {
      label: "待整理",
      stageId: "unorganized",
      status: "requires_review"
    }
  };
}

export function createMandramaCanvasEdge(source, target, relation) {
  const normalizedSource = String(source || "").trim();
  const normalizedTarget = String(target || "").trim();
  const normalizedRelation = String(relation || "").trim();
  if (!normalizedSource || !normalizedTarget || !normalizedRelation) {
    throw new Error("画布边必须包含 source、target 和 relation");
  }
  return {
    id: `edge:${normalizedSource}->${normalizedTarget}:${normalizedRelation}`,
    source: normalizedSource,
    target: normalizedTarget,
    type: "lineage",
    data: { relation: normalizedRelation }
  };
}

export function canvasEntityNodeId(entityType, entityId) {
  return `${String(entityType)}:${encodeURIComponent(String(entityId))}`;
}

function boundedText(value, maxLength) {
  return String(value ?? "").trim().slice(0, maxLength);
}
