const LAYER_TYPES = new Set(["image", "text", "frame", "group"]);
const SOURCE_TYPES = new Set(["blank", "inspiration", "asset_project", "image_studio", "creative_project"]);
const BLEND_MODES = new Set(["source-over", "normal", "multiply", "screen", "overlay", "darken", "lighten", "difference", "soft-light", "hard-light", "color-dodge", "color-burn", "exclusion", "hue", "saturation", "color", "luminosity"]);
const DEFAULT_VIEWPORT = { x: 0, y: 0, zoom: 1 };
const GENERATION_SLOT_STATES = new Set([
  "awaiting_submission", "not_submitted", "submitting", "queued", "running", "archiving", "unknown",
  "pending", "ready", "succeeded", "cancelled", "failed"
]);
const CANVAS_OPERATION_TOOLS = new Set(["generation", "matting", "cleanup", "upscale"]);

function invalid(message) {
  throw Object.assign(new Error(message), { status: 400, code: "PIXEL_CANVAS_INVALID" });
}

function shape(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(`${label}无效`);
  return value;
}

function text(value, label, max = 200) {
  if (typeof value !== "string" || value.length > max) invalid(`${label}无效`);
  return value;
}

function id(value, label) {
  const normalized = text(value, label).trim();
  if (!normalized || /[\u0000-\u001f\u007f]/.test(normalized)) invalid(`${label}无效`);
  return normalized;
}

function number(value, min, max, label) {
  if (!Number.isFinite(value) || value < min || value > max) invalid(`${label}无效`);
  return value;
}

function color(value) {
  if (typeof value !== "string" || !/^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|transparent)$/i.test(value)) invalid("图层颜色无效");
  return value;
}

function scale(value) {
  if (Math.abs(number(value, -100, 100, "图层缩放")) < 0.001) invalid("图层缩放无效");
  return value;
}

export function pixelAssetUrl(assetId, variant = "preview") {
  return `/api/asset-library/media?id=${encodeURIComponent(assetId)}&variant=${variant}`;
}

export function normalizePixelCanvasOrigin(value) {
  const input = shape(value, "像素画布来源");
  const assetProjectId = input.assetProjectId == null || input.assetProjectId === "" ? null : id(input.assetProjectId, "归属项目ID");
  const source = shape(input.source ?? { type: "blank" }, "画布来源");
  if (!SOURCE_TYPES.has(source.type)) invalid("画布来源类型无效");
  return {
    assetProjectId,
    source: {
      type: source.type,
      ...(source.id != null ? { id: id(String(source.id), "来源ID") } : {}),
      ...(source.title != null ? { title: text(source.title, "来源标题") } : {}),
      ...(source.prompt != null ? { prompt: text(source.prompt, "来源提示词", 50000) } : {})
    }
  };
}

function normalizeLayer(value) {
  const layer = shape(value, "图层");
  if (!LAYER_TYPES.has(layer.type)) invalid("图层类型无效");
  const base = {
    id: id(layer.id, "图层ID"),
    type: layer.type,
    name: text(layer.name ?? "", "图层名称"),
    parentId: layer.parentId == null || layer.parentId === "" ? null : id(layer.parentId, "父图层ID"),
    x: number(layer.x, -1e7, 1e7, "图层横坐标"),
    y: number(layer.y, -1e7, 1e7, "图层纵坐标"),
    width: number(layer.width, 1, 16384, "图层宽度"),
    height: number(layer.height, 1, 16384, "图层高度"),
    rotation: number(layer.rotation ?? 0, -36000, 36000, "图层旋转"),
    scaleX: scale(layer.scaleX ?? 1),
    scaleY: scale(layer.scaleY ?? 1),
    opacity: number(layer.opacity ?? 1, 0, 1, "图层透明度"),
    hidden: layer.hidden === true,
    locked: layer.locked === true
  };
  if (layer.blendMode != null) {
    if (!BLEND_MODES.has(layer.blendMode)) invalid("混合模式无效");
    base.blendMode = layer.blendMode === "normal" ? "source-over" : layer.blendMode;
  }
  if (layer.type === "image") {
    base.assetId = id(layer.assetId, "图层素材ID");
    base.url = pixelAssetUrl(base.assetId);
    if (layer.assetVersionId != null) base.assetVersionId = id(layer.assetVersionId, "图层素材版本");
    if (layer.crop != null) {
      const crop = shape(layer.crop, "裁剪范围");
      base.crop = {
        x: number(crop.x, 0, 1, "裁剪横坐标"),
        y: number(crop.y, 0, 1, "裁剪纵坐标"),
        width: number(crop.width, 0.00001, 1, "裁剪宽度"),
        height: number(crop.height, 0.00001, 1, "裁剪高度")
      };
      if (base.crop.x + base.crop.width > 1.000001 || base.crop.y + base.crop.height > 1.000001) invalid("裁剪范围超出原图");
    }
    if (layer.sourceLayerIds != null) {
      if (!Array.isArray(layer.sourceLayerIds) || layer.sourceLayerIds.length > 32) invalid("图层来源引用过多");
      base.sourceLayerIds = [...new Set(layer.sourceLayerIds.map((sourceId) => id(sourceId, "来源图层ID")))];
    }
  }
  if (layer.type === "text") {
    base.text = text(layer.text ?? "", "图层文字", 4000);
    base.fontSize = number(layer.fontSize ?? 32, 1, 1024, "字号");
    base.fontFamily = text(layer.fontFamily ?? "sans-serif", "字体", 128);
    base.fill = color(layer.fill ?? "#ffffff");
  }
  if (layer.type === "frame") base.fill = color(layer.fill ?? "transparent");
  return base;
}

function normalizeGenerationJobs(value) {
  if (!Array.isArray(value) || value.length > 200) invalid("生图批次数量无效");
  const seen = new Set();
  return value.map(item => {
    const job = shape(item, "生图批次");
    const operationId = job.operationId == null ? null : id(job.operationId, "画布操作ID");
    const jobId = operationId || id(job.confirmationId, "生图确认ID");
    if (operationId && (job.confirmationId != null || !CANVAS_OPERATION_TOOLS.has(job.tool))) invalid("画布操作类型无效");
    if (jobId.length > 150 || seen.has(jobId)) invalid("生图批次ID无效或重复");
    seen.add(jobId);
    if (!Array.isArray(job.slots) || job.slots.length < 1 || job.slots.length > 4) invalid("生图占位数量无效");
    if (!Array.isArray(job.sourceLayerIds) || job.sourceLayerIds.length > 32) invalid("生图来源图层无效");
    return {
      ...(operationId ? { operationId, tool: job.tool, ...(job.actor ? { actor: text(job.actor, "画布操作人", 160) } : {}) } : { confirmationId: jobId }),
      title: text(job.title ?? "", "生图批次名称", 80),
      sourceLayerIds: [...new Set(job.sourceLayerIds.map(value => id(value, "生图来源图层ID")))],
      slots: job.slots.map((value, index) => {
        const slot = shape(value, "生图占位");
        if (slot.index !== index || !GENERATION_SLOT_STATES.has(slot.state)) invalid("生图占位位置或状态无效");
        if (slot.observedAt != null && !Number.isFinite(Date.parse(text(slot.observedAt, "生图状态更新时间", 40)))) invalid("生图状态更新时间无效");
        return {
          index, state: slot.state,
          x: number(slot.x, -1e7, 1e7, "生图占位横坐标"), y: number(slot.y, -1e7, 1e7, "生图占位纵坐标"),
          width: number(slot.width, 1, 16384, "生图占位宽度"), height: number(slot.height, 1, 16384, "生图占位高度"),
          ...(slot.attemptId != null ? { attemptId: id(slot.attemptId, "生图尝试ID") } : {}),
          ...(slot.observedAt != null ? { observedAt: slot.observedAt } : {}),
          ...(slot.error != null ? { error: text(slot.error, "生图结果说明", 500) } : {})
        };
      })
    };
  });
}

export function normalizePixelCanvasDocument(value) {
  const input = shape(value, "像素画布文档");
  if (!Array.isArray(input.layers) || input.layers.length > 500) invalid("图层数量无效");
  const layers = input.layers.map(normalizeLayer);
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  if (byId.size !== layers.length) invalid("图层ID重复");
  for (const layer of layers) {
    let parentId = layer.parentId;
    const visited = new Set([layer.id]);
    while (parentId) {
      const parent = byId.get(parentId);
      if (visited.has(parentId) || !parent || !["group", "frame"].includes(parent.type)) invalid("图层层级无效");
      if (visited.size > 40) invalid("图层层级过深");
      visited.add(parentId);
      parentId = parent.parentId;
    }
  }
  const viewport = shape(input.viewport ?? DEFAULT_VIEWPORT, "视口");
  return {
    layers,
    viewport: {
      x: number(viewport.x, -1e7, 1e7, "视口横坐标"),
      y: number(viewport.y, -1e7, 1e7, "视口纵坐标"),
      zoom: number(viewport.zoom, 0.05, 8, "视口缩放")
    },
    prompt: text(input.prompt ?? "", "画布提示词", 50000),
    ...(input.generationJobs != null ? { generationJobs: normalizeGenerationJobs(input.generationJobs) } : {})
  };
}

export function initialPixelCanvasDocument(origin, attachmentAssetIds = []) {
  return normalizePixelCanvasDocument({
    layers: attachmentAssetIds.map((assetId, index) => ({
      id: `reference-${index + 1}`, type: "image", assetId, name: `参考图 ${index + 1}`,
      x: 60 + (index % 4) * 275, y: 60 + Math.floor(index / 4) * 275,
      width: 240, height: 240
    })),
    viewport: DEFAULT_VIEWPORT,
    prompt: origin.source.prompt ?? ""
  });
}
