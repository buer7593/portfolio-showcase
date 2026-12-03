export const CREATION_MODES = Object.freeze([
  { id: "auto", label: "Agent 自动", icon: "spark" },
  { id: "image", label: "生图", icon: "image" },
  { id: "video", label: "生视频", icon: "video" }
]);

export function createCreativeId(prefix = "creative") {
  return `${prefix}-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

export function modelOptionsForMode(capabilities = {}, mode = "auto") {
  const source = mode === "image" ? capabilities.imageModels : mode === "video" ? capabilities.videoModels : [];
  return (Array.isArray(source) ? source : []).map(item => ({ ...item, id: String(item.id || item.model || ""), label: String(item.label || item.name || item.id || item.model || ""), available: item.available !== false && item.enabled !== false })).filter(item => item.id);
}

export function normalizeCreativeOptions(options = {}, mode = "auto", capabilities = {}) {
  if (mode === "auto") return {};
  const models = modelOptionsForMode(capabilities, mode);
  const model = models.find(item => item.id === options.modelId) || models.find(item => item.available) || models[0];
  if (!model) return {};
  const result = { modelId: model.id };
  for (const [field, choices] of [["ratio", model.ratios], ["resolution", model.resolutions]]) {
    if (Array.isArray(choices) && choices.length) result[field] = choices.includes(options[field]) ? options[field] : model[`default${field[0].toUpperCase()}${field.slice(1)}`] || choices[0];
  }
  if (mode === "image") result.outputCount = Math.max(1, Math.min(Number(model.maxOutputs) || 1, Number(options.outputCount) || 1));
  if (mode === "video") {
    const durations = model.durations;
    if (Array.isArray(durations) && durations.length) result.duration = durations.includes(Number(options.duration)) ? Number(options.duration) : durations[0];
    else if (model.minDuration || model.maxDuration || model.defaultDuration) result.duration = Math.max(Number(model.minDuration) || 1, Math.min(Number(model.maxDuration) || 30, Number(options.duration) || Number(model.defaultDuration) || 5));
  }
  return result;
}

export function serializableCanvas({ nodes = [], edges = [], viewport = { x: 0, y: 0, zoom: 1 } } = {}) {
  return {
    nodes: nodes.map(({ id, type, position, data, width, height }) => ({ id, type: type || "creative", position, data: Object.fromEntries(Object.entries(data || {}).filter(([, value]) => typeof value !== "function")), ...(width ? { width } : {}), ...(height ? { height } : {}) })),
    edges: edges.map(({ id, source, target, sourceHandle, targetHandle, label }) => ({ id, source, target, ...(sourceHandle ? { sourceHandle } : {}), ...(targetHandle ? { targetHandle } : {}), ...(label ? { label } : {}) })),
    viewport
  };
}

export function assetItems(value) {
  const items = Array.isArray(value) ? value : value?.assets || value?.items || value?.selectedAssets || [];
  return items.map(item => typeof item === "string" ? { id: item, title: "参考素材" } : { ...item, id: item.id || item.assetId, title: item.title || item.name || item.filename || "参考素材" }).filter(item => item.id);
}

export function safeMediaUrl(value) {
  const url = String(value || "").trim();
  return /^(https?:\/\/|\/(?!\/)|blob:)/i.test(url) ? url : "";
}
