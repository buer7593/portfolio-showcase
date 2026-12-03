import { createCreativeId, normalizeCreativeOptions, safeMediaUrl } from "../../public/creative-workspace-state.js";

const LABELS = { text: "文本", image: "图片", video: "视频", audio: "音频", character: "角色", scene: "场景", prop: "道具", reference: "参考素材" };
const ASSET_KINDS = new Set(["character", "scene", "prop"]);
const clone = value => structuredClone(value);

export function toOriginalCanvasNode(node) {
  const raw = clone(node.data || {});
  const type = ASSET_KINDS.has(raw.assetKind) ? raw.assetKind : raw.mediaType === "audio" ? "audio" : raw.kind === "reference" ? (raw.mediaType === "video" ? "video" : "image") : raw.kind || "text";
  return {
    id: node.id, type, position: { ...node.position }, selected: Boolean(node.selected),
    data: {
      workspaceKind: "creative", creativeData: raw, label: raw.title || LABELS[type],
      stageId: type === "video" ? "dynamic" : type === "text" ? "unorganized" : "assets",
      status: raw.execution?.status || raw.status || "draft", userCreated: true,
      draftRevision: 1,
      presentation: {
        summary: raw.kind === "text" ? raw.content || "" : raw.prompt || raw.content || "",
        prompt: raw.prompt || "", previewUrl: safeMediaUrl(raw.url || raw.previewUrl),
        assetKind: ASSET_KINDS.has(type) ? type : "", mediaType: raw.mediaType || raw.kind
      }
    }
  };
}

export function fromOriginalCanvasNode(node) {
  const raw = clone(node.data?.creativeData || {});
  if (!raw.kind) throw new Error("画布节点缺少通用项目数据，已停止保存，避免丢失内容。");
  return { id: node.id, type: "creative", position: { x: node.position.x, y: node.position.y }, selected: Boolean(node.selected), data: raw };
}

export function toOriginalCanvasGraph(canvas) {
  return { nodes: (canvas.nodes || []).map(toOriginalCanvasNode), edges: clone(canvas.edges || []), viewport: { ...canvas.viewport }, preferences: { showMinimap: canvas.preferences?.showMinimap === true } };
}

export function fromOriginalCanvasGraph(graph) {
  const nodes = (graph.nodes || []).map(fromOriginalCanvasNode);
  const ids = new Set(nodes.map(node => node.id));
  return { nodes, edges: clone((graph.edges || []).filter(edge => ids.has(edge.source) && ids.has(edge.target))), viewport: { ...graph.viewport }, preferences: { showMinimap: graph.preferences?.showMinimap === true } };
}

export function createOriginalCreativeNode(type, position, capabilities = {}) {
  const assetKind = ASSET_KINDS.has(type) ? type : "";
  const kind = assetKind ? "image" : type === "audio" ? "reference" : type;
  if (!["text", "image", "video", "reference"].includes(kind)) throw new Error("不支持的节点类型");
  return toOriginalCanvasNode({ id: createCreativeId("node"), position,
    data: { kind, title: `未命名${LABELS[type] || LABELS[kind]}`, content: "", prompt: "", status: "draft",
      ...(assetKind ? { assetKind } : {}), ...(type === "audio" ? { mediaType: "audio" } : {}),
      ...(["image", "video"].includes(kind) ? { generationOptions: normalizeCreativeOptions({}, kind, capabilities) } : {}) }
  });
}

export function duplicateOriginalCreativeNode(node, position) {
  const copy = fromOriginalCanvasNode(node);
  copy.id = createCreativeId("node"); copy.position = { ...position }; copy.selected = false;
  copy.data.title = `${copy.data.title || "未命名节点"} · 副本`;
  delete copy.data.execution; delete copy.data.error; delete copy.data.messageId;
  copy.data.status = copy.data.url || copy.data.assetId ? "ready" : "draft";
  return toOriginalCanvasNode(copy);
}
