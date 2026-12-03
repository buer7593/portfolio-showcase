import {
  canvasEntityNodeId,
  createCanvasEntityRef,
  createMandramaCanvasEdge,
  createMandramaCanvasNode,
  createUnorganizedGroupNode,
  MANDRAMA_CANVAS_STAGE_ORDER
} from "./contracts.js";

const KNOWN_ARTIFACT_STAGES = new Set(MANDRAMA_CANVAS_STAGE_ORDER.slice(0, -1));

export function projectMandramaCanvas(project = {}) {
  const projectId = requiredId(project.id, "project.id");
  const projectRevision = positiveRevision(project.revision);
  const nodes = [];
  const edges = [];
  const nodeIds = new Set();
  let needsUnorganized = false;

  const addNode = (node) => {
    if (nodeIds.has(node.id)) return node.id;
    nodeIds.add(node.id);
    nodes.push(node);
    return node.id;
  };
  const addEdge = (source, target, relation) => {
    if (!source || !target || !nodeIds.has(source) || !nodeIds.has(target)) return;
    edges.push(createMandramaCanvasEdge(source, target, relation));
  };
  const ensureUnorganized = () => {
    needsUnorganized = true;
    return addNode(createUnorganizedGroupNode());
  };

  const projectNodeId = addNode(createMandramaCanvasNode({
    type: "project",
    entityId: projectId,
    revision: projectRevision,
    label: project.title || "未命名漫剧",
    stageId: "intake",
    status: project.status || "draft"
  }));

  const targetByEntityId = new Map([[projectId, projectNodeId]]);
  const sourceNodeIds = stableItems(project.sourceVersions).map((source, index) => {
    const id = requiredId(source.id || `source-${index + 1}`, "source.id");
    const nodeId = addNode(createMandramaCanvasNode({
      type: "source",
      entityId: id,
      revision: positiveRevision(source.version),
      label: sourceLabel(source.kind, index),
      stageId: "intake",
      status: source.immutable === false ? "mutable" : "immutable"
    }));
    targetByEntityId.set(id, nodeId);
    addEdge(projectNodeId, nodeId, "contains");
    return nodeId;
  });

  const seriesNodeId = addNode(createMandramaCanvasNode({
    type: "series",
    entityId: `${projectId}:series`,
    revision: positiveRevision(project.series?.version || projectRevision),
    label: "剧集总纲",
    stageId: "series",
    status: Number(project.series?.version || 0) > 0 ? "ready" : "draft"
  }));
  targetByEntityId.set(`${projectId}:series`, seriesNodeId);
  if (sourceNodeIds.length) sourceNodeIds.forEach((sourceId) => addEdge(sourceId, seriesNodeId, "feeds"));
  else addEdge(projectNodeId, seriesNodeId, "contains");

  // Assets returned by the unified project context are part of the same
  // project graph, even before an episode or shot references them.
  for (const asset of stableItems(project.libraryAssets)) {
    const assetId = requiredId(asset.libraryAssetId || asset.id, "libraryAsset.id");
    const assetNodeId = addNode(createMandramaCanvasNode({
      type: "asset",
      entityId: assetId,
      revision: positiveRevision(asset.revision || asset.version || projectRevision),
      label: asset.name || asset.title || "项目资产",
      stageId: "assets",
      status: asset.status || "linked"
    }));
    targetByEntityId.set(assetId, assetNodeId);
    addEdge(projectNodeId, assetNodeId, "contains");
  }

  for (const episode of stableItems(project.episodes)) {
    const episodeId = requiredId(episode.id, "episode.id");
    const episodeNodeId = addNode(createMandramaCanvasNode({
      type: "episode",
      entityId: episodeId,
      revision: positiveRevision(episode.script?.version || projectRevision),
      label: episode.title || `第 ${positiveNumber(episode.index, 1)} 集`,
      stageId: "episodes",
      status: episode.script?.status || "draft"
    }));
    targetByEntityId.set(episodeId, episodeNodeId);
    addEdge(seriesNodeId, episodeNodeId, "contains");

    const assetNodeById = new Map();
    for (const asset of stableItems(episode.assets)) {
      const assetId = requiredId(asset.id, "asset.id");
      const assetNodeId = addNode(createMandramaCanvasNode({
        type: "asset",
        entityId: assetId,
        revision: positiveRevision(asset.revision || asset.version || projectRevision),
        label: asset.name || asset.title || "视觉资产",
        stageId: "assets",
        status: asset.status || "linked"
      }));
      targetByEntityId.set(assetId, assetNodeId);
      assetNodeById.set(assetId, assetNodeId);
      addEdge(episodeNodeId, assetNodeId, "contains");
    }

    const shotNodeIds = [];
    for (const shot of stableItems(episode.shots)) {
      const shotId = requiredId(shot.id, "shot.id");
      const shotNodeId = addNode(createMandramaCanvasNode({
        type: "shot",
        entityId: shotId,
        revision: positiveRevision(shot.version || projectRevision),
        label: `镜头 ${String(positiveNumber(shot.number, shotNodeIds.length + 1)).padStart(2, "0")}`,
        stageId: "storyboard",
        status: "defined"
      }));
      targetByEntityId.set(shotId, shotNodeId);
      shotNodeIds.push(shotNodeId);
      addEdge(episodeNodeId, shotNodeId, "contains");
      stableStrings(shot.assetIds).forEach((assetId) => addEdge(assetNodeById.get(assetId), shotNodeId, "supplies"));
    }

    let roughcutNodeId = "";
    if (episode.roughcut && (episode.roughcut.id || episode.roughcut.artifactHash)) {
      const roughcutId = requiredId(episode.roughcut.id || `${episodeId}:roughcut`, "roughcut.id");
      roughcutNodeId = addNode(createMandramaCanvasNode({
        type: "roughcut",
        entityId: roughcutId,
        revision: positiveRevision(episode.roughcut.version || projectRevision),
        label: "静态粗剪",
        stageId: "roughcut",
        status: episode.roughcut.artifactHash ? "ready" : "draft"
      }));
      targetByEntityId.set(roughcutId, roughcutNodeId);
      shotNodeIds.forEach((shotId) => addEdge(shotId, roughcutNodeId, "renders"));
    }

    const selectedCandidateNodeIds = [];
    for (const candidate of stableItems(episode.dynamic?.candidates)) {
      const candidateId = requiredId(candidate.id, "candidate.id");
      const candidateNodeId = addNode(createMandramaCanvasNode({
        type: "candidate",
        entityId: candidateId,
        revision: positiveRevision(candidate.version || projectRevision),
        label: candidate.selected ? "已选视频候选" : "视频候选",
        stageId: "dynamic",
        status: candidate.selected ? "selected" : (candidate.status || "pending")
      }));
      targetByEntityId.set(candidateId, candidateNodeId);
      addEdge(canvasEntityNodeId("shot", candidate.shotId), candidateNodeId, "generates");
      if (candidate.selected) selectedCandidateNodeIds.push(candidateNodeId);
    }

    if (episode.delivery && (episode.delivery.id || episode.delivery.artifactHash)) {
      const deliveryId = requiredId(episode.delivery.id || `${episodeId}:delivery`, "delivery.id");
      const deliveryNodeId = addNode(createMandramaCanvasNode({
        type: "delivery",
        entityId: deliveryId,
        revision: positiveRevision(episode.delivery.version || projectRevision),
        label: "成片交付",
        stageId: "delivery",
        status: episode.delivery.status || "ready"
      }));
      targetByEntityId.set(deliveryId, deliveryNodeId);
      if (roughcutNodeId) addEdge(roughcutNodeId, deliveryNodeId, "previews");
      selectedCandidateNodeIds.forEach((candidateId) => addEdge(candidateId, deliveryNodeId, "selected-for"));
    }
  }

  for (const approval of stableItems(project.approvals)) {
    const approvalId = requiredId(approval.id, "approval.id");
    const targetNodeId = targetByEntityId.get(String(approval.scopeId || ""));
    const stageId = targetNodeId
      ? nodes.find((node) => node.id === targetNodeId)?.data?.stageId || "delivery"
      : "unorganized";
    const unorganizedNodeId = targetNodeId ? "" : ensureUnorganized();
    const approvalNodeId = addNode(createMandramaCanvasNode({
      type: "approval",
      entityId: approvalId,
      revision: positiveRevision(approval.revision || projectRevision),
      label: "人工确认",
      stageId,
      status: approval.status || "approved"
    }));
    if (targetNodeId) addEdge(targetNodeId, approvalNodeId, "approved-by");
    else addEdge(unorganizedNodeId, approvalNodeId, "contains");
  }

  for (const artifact of stableItems(project.artifacts)) {
    const artifactId = requiredId(artifact.id, "artifact.id");
    const stageId = KNOWN_ARTIFACT_STAGES.has(artifact.stage) ? artifact.stage : "unorganized";
    const unorganizedNodeId = stageId === "unorganized" ? ensureUnorganized() : "";
    const artifactNodeId = addNode(createMandramaCanvasNode({
      type: "artifact",
      entityId: artifactId,
      revision: positiveRevision(artifact.version || projectRevision),
      label: stageId === "unorganized" ? "待整理历史产物" : "阶段产物",
      stageId,
      status: artifact.approvalStatus || "historical"
    }));
    if (stageId === "unorganized") addEdge(unorganizedNodeId, artifactNodeId, "contains");
    else addEdge(projectNodeId, artifactNodeId, "contains");
  }

  if (needsUnorganized) ensureUnorganized();

  return {
    schemaVersion: 1,
    projectRef: createCanvasEntityRef("project", projectId, projectRevision),
    nodes: stableById(nodes),
    edges: stableById(dedupeById(edges))
  };
}

function stableItems(value) {
  return Array.isArray(value)
    ? [...value].filter((item) => item && typeof item === "object").sort((a, b) => itemKey(a).localeCompare(itemKey(b)))
    : [];
}

function stableStrings(value) {
  return Array.isArray(value) ? [...new Set(value.map(String))].sort() : [];
}

function stableById(items) {
  return [...items].sort((a, b) => a.id.localeCompare(b.id));
}

function dedupeById(items) {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

function itemKey(item) {
  return String(item.id || item.scopeId || item.index || "");
}

function requiredId(value, label) {
  const id = String(value || "").trim();
  if (!id) throw new Error(`${label} 不能为空`);
  return id;
}

function positiveRevision(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : 1;
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function sourceLabel(kind, index) {
  const labels = {
    idea: "创意原稿",
    novel: "小说原稿",
    outline: "故事大纲",
    complete_script: "完整剧本",
    episode_scripts: "分集剧本",
    storyboard_script: "分镜脚本"
  };
  return labels[kind] || `原稿版本 ${index + 1}`;
}
