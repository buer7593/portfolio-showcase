import { createHash } from "node:crypto";
import { creativeError } from "./creative-project-store.js";

const actionLimits = new Map([
  ["generation", { capabilities: 0, status: 0, submit: 64, reconcile: 16 }],
  ["source", { prepare: 16 }],
  ["mask", { prepare: 16 }],
  ["upscale", { capabilities: 0, preview: 16, estimate: 16, confirm: 16, submit: 16, status: 0, cancel: 16 }],
  ["matting", { capabilities: 0, submit: 16, status: 0 }],
  ["cleanup", { capabilities: 0, submit: 16, status: 0 }],
  ["archive", { save: 16 }]
]);

export function pixelCanvasToolAction(tool, action) {
  const limits = actionLimits.get(tool);
  if (!limits || !Object.hasOwn(limits, action)) return null;
  const kibibytes = limits[action];
  return { method: kibibytes ? "POST" : "GET", maxBody: kibibytes * 1024 };
}

export function validateCleanupMaskPixels(pixels, width, height) {
  if (pixels.length !== width * height * 4) {
    throw creativeError("消除蒙版像素尺寸与原图不一致", 422, "CANVAS_CLEANUP_MASK");
  }
  let hasWhite = false;
  for (let index = 0; index < pixels.length; index += 4) {
    const color = pixels[index];
    if ((color !== 0 && color !== 255) || pixels[index + 1] !== color || pixels[index + 2] !== color || pixels[index + 3] !== 255) {
      throw creativeError("消除蒙版只接受不透明的纯黑与纯白像素", 422, "CANVAS_CLEANUP_MASK");
    }
    if (color === 255) hasWhite = true;
  }
  if (!hasWhite) throw creativeError("请用白色标记要消除的区域", 422, "CANVAS_CLEANUP_MASK");
}

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const assetIdPattern = /^[A-Za-z0-9._:-]{1,160}$/;

export function requirePixelCanvasOperationId(value) {
  if (typeof value !== "string" || !assetIdPattern.test(value)) {
    throw creativeError("画布操作 ID 无效", 422, "INVALID_CANVAS_OPERATION");
  }
  return value;
}

export function normalizePixelCanvasGeneration(input, { normalizeModel, normalizeMaskEdit, maxReferences }) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw creativeError("缺少画布生图输入", 422);
  const { model, prompt, ratio, resolution, name, kind, count = 1, referenceAssetIds = [], maskEdit, editMode } = input;
  if (typeof model !== "string" || !model.trim() || typeof prompt !== "string" || !prompt.trim() || prompt.length > 8000 || !Number.isInteger(count) || count < 1 || count > 4) {
    throw creativeError("请选择生图模型、输入提示词并指定 1 到 4 张图片", 422);
  }
  if (!Array.isArray(referenceAssetIds) || referenceAssetIds.length > maxReferences || new Set(referenceAssetIds).size !== referenceAssetIds.length ||
      referenceAssetIds.some(id => typeof id !== "string" || !assetIdPattern.test(id))) {
    throw creativeError("参考图素材 ID 无效、重复或超出数量上限", 422);
  }
  if ((editMode !== undefined && editMode !== "mask") || (editMode === "mask" && !maskEdit)) throw creativeError("遮罩编辑需要已准备的原图与遮罩", 422);
  const mask = maskEdit ? normalizeMaskEdit(maskEdit) : null;
  if (mask && referenceAssetIds.length && (referenceAssetIds.length !== 1 || referenceAssetIds[0] !== mask.source.assetId)) {
    throw creativeError("遮罩编辑只接受已绑定的单张原图", 422);
  }
  if ((ratio !== undefined && (typeof ratio !== "string" || !/^\d{1,2}:\d{1,2}$/.test(ratio))) ||
      (resolution !== undefined && (typeof resolution !== "string" || !/^\d(?:\.\d)?K$/i.test(resolution)))) {
    throw creativeError("画布生图画幅或清晰度格式无效", 422);
  }
  return {
    model: normalizeModel(model), prompt: prompt.trim(), name: typeof name === "string" && name.trim() ? name.trim().slice(0, 120) : "画布生图",
    kind: ["character", "scene", "prop", "other"].includes(kind) ? kind : "other", count,
    ratio: ratio ?? "", resolution: resolution?.toUpperCase() ?? "", referenceAssetIds: mask ? [] : referenceAssetIds,
    ...(mask ? { editMode: "mask", maskEdit: mask } : {})
  };
}

export function publicPixelCanvasGeneration(batch) {
  const { operationId, request, items, createdAt } = batch;
  const succeeded = items.filter(item => item.status === "succeeded").length;
  const active = items.some(item => ["pending", "submitting", "queued", "running", "archiving"].includes(item.status));
  const status = succeeded === items.length ? "succeeded" : items.some(item => item.status === "unknown") ? "unknown" : active ? "running" : succeeded ? "partial" : "failed";
  return { operationId, status, model: request.model, count: request.count, createdAt, items };
}

/** Pin a canvas image in the private workflow project when an operation requires
 * project-owned input. The mirror identifies the exact source asset and version. */
export function createPixelCanvasSourceBinder({ assets, readSource, persistMirror, pinSource, authorizeWrite = async () => {} }) {
  return async function bindSource({ owner, actor, projectId, canvasAssetIds, body }) {
    if (Object.keys(body).length !== 1 || typeof body.assetId !== "string" || !assetIdPattern.test(body.assetId)) {
      throw creativeError("请选择画布中的一张原图", 422, "INVALID_CANVAS_SOURCE");
    }
    const current = await assets.findAssetById(owner, body.assetId, { scope: "active" });
    if (!current || current.mediaType !== "image" || (current.projectId !== projectId && !canvasAssetIds.has(current.id))) {
      throw creativeError("原图不存在或不属于当前画布", 404, "CANVAS_SOURCE_NOT_FOUND");
    }
    if (current.projectId === projectId) {
      return { source: await pinSource(current.id), originalSource: null };
    }

    const buffer = await readSource(current, owner, 25 * 1024 * 1024);
    const digest = sha256(buffer);
    await authorizeWrite();
    const original = await assets.pinAssetVersion(owner, current.id, { actor, proof: { ...current, verifiedSha256: digest } });
    if (original.sha256 !== digest) {
      throw creativeError("原图版本已变化，请重新选择原图", 409, "CANVAS_SOURCE_CHANGED");
    }
    const id = `pixel-source-${sha256(JSON.stringify([owner, projectId, current.id, original.assetVersionId, digest])).slice(0, 40)}`;
    const provenance = { id, owner, projectId, sourceType: "derived", sourceRecordId: current.id, sourceHistoryId: original.assetVersionId, sourceArtifactId: digest, sha256: digest };
    let mirror = await assets.findAssetById(owner, id, { scope: "all" });
    if (!mirror) mirror = await persistMirror({ current, buffer, provenance });
    if (!mirror || mirror.deletedAt || Object.entries(provenance).some(([key, value]) => mirror[key] !== value)) {
      throw creativeError("画布工作原图版本无法核对", 409, "CANVAS_SOURCE_CHANGED");
    }
    const source = await pinSource(mirror.id);
    if (source.sha256 !== digest) throw creativeError("画布工作原图版本无法核对", 409, "CANVAS_SOURCE_CHANGED");
    return { source, originalSource: original };
  };
}
