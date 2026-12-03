import { normalizeWorkflow } from "../../public/canvas-workflows.js";
import { normalizePrevisScene } from "./previs-state.js";
import {MARKUP_TYPES,normalizeCanvasMarkup} from './canvas-markup.js';
const MAX_COORDINATE = 1_000_000;
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2;

export function normalizeMandramaCanvasView(input = {}) {
  const nodes = Array.isArray(input.nodes)
    ? input.nodes.map(normalizeNodePosition).filter(Boolean)
    : [];
  const uniqueNodes = [...new Map(nodes.map((node) => [node.id, node])).values()]
    .sort((a, b) => a.id.localeCompare(b.id));
  const hiddenNodeIds = [...new Set((Array.isArray(input.hiddenNodeIds) ? input.hiddenNodeIds : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return {
    schemaVersion: 1,
    freeNodes: normalizeFreeNodes(input.freeNodes),
    freeEdges: normalizeFreeEdges(input.freeEdges, [...normalizeFreeNodes(input.freeNodes), ...uniqueNodes]),
    projectRevision: positiveInteger(input.projectRevision, 1),
    nodes: uniqueNodes,
    hiddenNodeIds,
    viewport: normalizeViewport(input.viewport),
    preferences: {
      showMinimap: input.preferences?.showMinimap !== false,
      groupByStage: input.preferences?.groupByStage !== false
    }
  };
}

export function mergeMandramaCanvasView(graph, savedView) {
  const normalized = normalizeMandramaCanvasView(savedView);
  const savedPositions = new Map(normalized.nodes.map((node) => [node.id, node.position]));
  const hiddenNodeIds = new Set(normalized.hiddenNodeIds);
  const nodes = (graph.canvasMode === "free" ? [...(graph.nodes || []), ...normalized.freeNodes] : (graph.nodes || [])).filter((node) => !hiddenNodeIds.has(node.id)).map((node) => ({
    ...node,
    position: savedPositions.get(node.id) || node.position
  }));
  const visibleNodeIds = new Set(nodes.map((node) => node.id));
  return {
    ...graph,
    nodes,
    edges: (graph.canvasMode === "free" ? [...new Map([...(graph.edges || []), ...normalized.freeEdges].map(edge => [edge.id, edge])).values()] : (graph.edges || [])).filter((edge) => visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target)),
    viewport: normalized.viewport,
    preferences: normalized.preferences
  };
}

export function isNewMandramaProject(project = {}) {
  return (project.sourceVersions || []).length === 0
    && (project.episodes || []).length === 0
    && (project.approvals || []).length === 0
    && (project.artifacts || []).length === 0;
}

export function createMandramaOnboardingViewport(graph, project, bounds = {}) {
  if (!isNewMandramaProject(project)) return graph.viewport;
  const firstNode = (graph.nodes || []).find((node) => node.type === "project" && node.data?.stageId === "intake");
  if (!firstNode) return graph.viewport;
  const width = Math.max(320, finiteNumber(bounds.width, 1440));
  const height = Math.max(320, finiteNumber(bounds.height, 900));
  const agentWidth = width > 720 ? Math.min(416, Math.max(352, width * 0.2)) + 28 : 0;
  return {
    x: agentWidth + ((width - agentWidth) / 2) - (finiteNumber(firstNode.position?.x, 0) + 160),
    y: (height / 2) - (finiteNumber(firstNode.position?.y, 0) + 82),
    zoom: 1
  };
}

export function createMandramaCanvasStorageKey(projectId) {
  const normalizedId = String(projectId || "").trim();
  if (!normalizedId) throw new Error("projectId 不能为空");
  return `hm:mandrama-canvas:v1:${encodeURIComponent(normalizedId)}`;
}

export function readMandramaCanvasLocalView(storage, projectId) {
  if (!storage?.getItem) return null;
  try {
    const raw = storage.getItem(createMandramaCanvasStorageKey(projectId));
    return raw ? normalizeMandramaCanvasView(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writeMandramaCanvasLocalView(storage, projectId, view) {
  const normalized = normalizeMandramaCanvasView(view);
  storage?.setItem?.(createMandramaCanvasStorageKey(projectId), JSON.stringify(normalized));
  return normalized;
}

export function clearMandramaCanvasLocalView(storage, projectId) {
  storage?.removeItem?.(createMandramaCanvasStorageKey(projectId));
}

function normalizeNodePosition(node) {
  const id = String(node?.id || "").trim();
  if (!id) return null;
  return {
    id,
    position: {
      x: finiteCoordinate(node?.position?.x),
      y: finiteCoordinate(node?.position?.y)
    }
  };
}

function normalizeViewport(viewport = {}) {
  return {
    x: finiteCoordinate(viewport.x),
    y: finiteCoordinate(viewport.y),
    zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, finiteNumber(viewport.zoom, 0.85)))
  };
}

function finiteCoordinate(value) {
  return Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, finiteNumber(value, 0)));
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

// Only user-created node content belongs to the free canvas view. Business projects
// continue to derive their authoritative nodes from the project model.
export function createFreeCanvasGraph() {
  return { canvasMode: "free", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
}
function normalizeFreeNodes(input) {
  const types = new Set(["text", "image", "video", "audio", "character", "scene", "prop",...MARKUP_TYPES]);
  const nodes = (Array.isArray(input) ? input.slice(0, 300) : []).filter(node =>
    String(node?.id || "").startsWith("draft:") && types.has(node?.type) && node?.data?.userCreated === true
  ).map(node => ({
    ...normalizeNodePosition(node), id: String(node.id).slice(0, 200), type: node.type,
    data: {
      userCreated: true, ...(MARKUP_TYPES.includes(node.type)?{markup:normalizeCanvasMarkup(node.type,node.data.markup)}:{workflow:normalizeWorkflow(node.data.workflow),...(node.data.previsScene ? {previsScene: normalizePrevisScene(node.data.previsScene)} : {})}), status: !MARKUP_TYPES.includes(node.type)?normalizeWorkflow(node.data.workflow)?.state||'draft':'draft', stageId: String(node.data.stageId || "unorganized").slice(0, 40),
      label: String(node.data.label || "未命名节点").slice(0, 160),
      draftRevision: positiveInteger(node.data.draftRevision, 1),
      presentation: {
        assetKind: ["character", "scene", "prop"].includes(node.data.presentation?.assetKind) ? node.data.presentation.assetKind : "",
        summary: String(node.data.presentation?.summary || "").slice(0, 1200),
        prompt: String(node.data.presentation?.prompt || "").slice(0, 2000),
        previewUrl: safeFreePreview(node.data.presentation?.previewUrl)
      }
    }
  }));
  return [...new Map(nodes.map(node => [node.id, node])).values()];
}
function safeFreePreview(value) {
  const url = String(value || "").slice(0, 2048);
  return /^(https?:\/\/|\/(?!\/))/.test(url) ? url : "";
}
function normalizeFreeEdges(input, nodes) {
  const ids = new Set(nodes.map(node => node.id));
  const markupIds=new Set(nodes.filter(node=>MARKUP_TYPES.includes(node.type)).map(node=>node.id));
  const edges = (Array.isArray(input) ? input.slice(0, 1000) : [])
    .filter(edge => ids.has(edge?.source) && ids.has(edge?.target) && edge.source !== edge.target&&!markupIds.has(edge.source)&&!markupIds.has(edge.target))
    .map(edge => ({ id: String(edge.id || `${edge.source}->${edge.target}`).slice(0, 450), source: edge.source, target: edge.target }));
  return [...new Map(edges.map(edge => [edge.id, edge])).values()];
}

// A canonical project update refreshes business data while live draft content,
// user positions, selections and removed business nodes remain local edits.
export function mergeLiveCanvasProjection(previousGraph,nextGraph,liveNodes,liveEdges){
  const current=new Map(liveNodes.map(n=>[n.id,n])),previousIds=new Set(previousGraph.nodes.map(n=>n.id)),previousEdges=new Set(previousGraph.edges.map(e=>e.id)),currentEdges=new Set(liveEdges.map(e=>e.id));
  const drafts=liveNodes.filter(n=>n.data?.userCreated===true),draftIds=new Set(drafts.map(n=>n.id));
  const business=nextGraph.nodes.filter(n=>!draftIds.has(n.id)&&(!previousIds.has(n.id)||current.has(n.id))).map(n=>{const old=current.get(n.id);return old?{...n,position:old.position,selected:old.selected}:n;});
  const nodes=[...business,...drafts],ids=new Set(nodes.map(n=>n.id));
  const edges=[...nextGraph.edges.filter(e=>!previousEdges.has(e.id)||currentEdges.has(e.id)),...liveEdges.filter(e=>!previousEdges.has(e.id))].filter(e=>ids.has(e.source)&&ids.has(e.target));
  return {nodes,edges:[...new Map(edges.map(e=>[e.id,e])).values()]};
}
