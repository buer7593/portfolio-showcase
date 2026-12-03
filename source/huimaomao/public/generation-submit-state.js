// Supplier assets and the user-requested banana pictogram; provenance is recorded in task evidence.
const GENERATION_MODEL_SUPPLIERS = Object.freeze({
  "google": {
    "iconSource": "https://raw.githubusercontent.com/twitter/twemoji/master/assets/svg/1f34c.svg",
    "icon": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzNiAzNiI+PHBhdGggZmlsbD0iI0ZGRThCNiIgZD0iTTI4IDJjMi42ODQtMS4zNDIgNSA0IDMgMTMtMS4xMDYgNC45NzctNSA5LTkgMTJzLTExLTEtNy01IDgtNyAxMC0xM2MxLjMwNC0zLjkxMiAxLTYgMy03eiIvPjxwYXRoIGZpbGw9IiNGRkQ5ODMiIGQ9Ik0zMSA4YzAgMy0xIDktNCAxM3MtNyA1LTQgMSA1LTcgNi0xMSAyLTcgMi0zeiIvPjxwYXRoIGZpbGw9IiNGRkNDNEQiIGQ9Ik0yMiAyMGMtLjI5Ni41OTIgMS4xNjctMy44MzMtMy02LTEuOTg0LTEuMDMyLTEwIDEtNCAxIDMgMCA0IDIgMiA0LS4yOTEuMjkyLS40ODkuNjAzLS42MjIuOTEyLS40MTcuMzQ2LS44NzMuNzA5LTEuMzc4IDEuMDg4LTIuMjYzIDEuNjk3LTUuODQgNC4yMjctMTAgNy0zIDItNCAzLTQgNCAwIDMgOSAzIDE0IDFzMTAtNyAxMC03bDQtNGMtMy00LTctMi03LTJ6Ii8+PHBhdGggZmlsbD0iI0ZGRThCNiIgZD0iTTIyIDIwczEuNzkyLTQuNzI5LTMtN2MtNC4wNDItMS45MTYtOC0xLTExIDFzLTIgNC0zIDUgMSAyIDMgMCA4LjMxNi00Ljg5NSAxMS00YzMgMSAyIDIuOTk5IDMgNXoiLz48cGF0aCBmaWxsPSIjQTZEMzg4IiBkPSJNMjYgMzVoLTRjLTIgMC0zIDEtNCAxcy0yLTIgMC0yIDQgMCA1LTEgNSAyIDMgMnoiLz48Y2lyY2xlIGZpbGw9IiMzRTcyMUQiIGN4PSIxOCIgY3k9IjM1IiByPSIxIi8+PHBhdGggZmlsbD0iI0ZGQ0M0RCIgZD0iTTMyLjIwOCAyOFMyOCAzNSAyNiAzNWgtNGMtMiAwIDAtMSAxLTJzNSAwIDUtNmMwLTMgNC4yMDggMSA0LjIwOCAxeiIvPjxwYXRoIGZpbGw9IiNGRkU4QjYiIGQ9Ik0yNiAxOWMzIDAgOCAzIDcgOXMtNSA3LTcgN2gtMmMtMiAwLTEtMSAwLTJzNCAwIDQtNmMwLTMtNC03LTYtNyAwIDAgMi0xIDQtMXoiLz48cGF0aCBmaWxsPSIjRkZEOTgzIiBkPSJNMTcgMjFjMyAwIDUgMSAzIDMtMS41ODEgMS41ODEtNiA1LTEwIDZzLTggMS01LTEgOS43NjQtOCAxMi04eiIvPjxwYXRoIGZpbGw9IiNDMTY5NEYiIGQ9Ik0yIDMxYzEgMCAxIDAgMSAuNjY3QzMgMzIuMzMzIDMgMzMgMiAzM3MtMS0xLjMzMy0xLTEuMzMzUzEgMzEgMiAzMXoiLz48L3N2Zz4=",
    "supplier": "Google Gemini",
    "supplierUrl": "https://deepmind.google/models/gemini-image/",
    "iconAlt": "大香蕉图标",
    "iconVariant": "banana",
    "iconAttribution": "Twemoji graphics © Twitter, Inc. and other contributors; CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); https://github.com/twitter/twemoji; original artwork unchanged."
  },
  "bytedance": {
    "iconSource": "https://lf3-static.bytednsdoc.com/obj/eden-cn/shjpmmv_ljuhklafi/ljhwZthlaukjlkulzlp/images/Pn04bTfD5oKbB3x1NFLcQ3Bxn1b-20261029135132-20261029150506.png",
    "icon": "data:image/png;base64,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",
    "supplier": "字节跳动 Seed",
    "supplierUrl": "https://seed.bytedance.com/zh/"
  },
  "openai": {
    "iconSource": "https://developers.openai.com/favicon.png",
    "icon": "data:image/png;base64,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",
    "supplier": "OpenAI",
    "supplierUrl": "https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst"
  }
});
export const DEFAULT_GENERATION_MODEL = "gpt-image-2.6-sunburst";
export const GPT_IMAGE_26_MODELS = Object.freeze([DEFAULT_GENERATION_MODEL, "gpt-image-2.6-flare"]);
export const SEEDREAM_55_MODEL = "doubao-seedream-5-5-261028";
export const isSeedream55 = model => String(model || "").trim() === SEEDREAM_55_MODEL;

// Common presets follow Ark's image-generation tutorial; 4:5 and 5:4 use legal explicit pixels.
const SEEDREAM_55_SIZES = Object.freeze({
  "1K": Object.freeze({ "1:1": "1024x1024", "4:3": "1152x864", "3:4": "864x1152", "16:9": "1424x800", "9:16": "800x1424", "3:2": "1248x832", "2:3": "832x1248", "21:9": "1568x672", "4:5": "896x1120", "5:4": "1120x896" }),
  "1.5K": Object.freeze({ "1:1": "1536x1536", "4:3": "1792x1344", "3:4": "1344x1792", "16:9": "2048x1152", "9:16": "1152x2048", "3:2": "1872x1248", "2:3": "1248x1872", "21:9": "2352x1008", "4:5": "1344x1680", "5:4": "1680x1344" }),
  "2K": Object.freeze({ "1:1": "2048x2048", "4:3": "2368x1776", "3:4": "1776x2368", "16:9": "2816x1584", "9:16": "1584x2816", "3:2": "2496x1664", "2:3": "1664x2496", "21:9": "3136x1344", "4:5": "1792x2240", "5:4": "2240x1792" })
});
export const seedream55Size = (resolution = "2K", ratio = "1:1") => SEEDREAM_55_SIZES[String(resolution).toUpperCase()]?.[ratio] || "";

export const GENERATION_MODEL_CATALOG = Object.freeze([
  { id: DEFAULT_GENERATION_MODEL, name: "GPT Image 2.6 Sunburst", ...GENERATION_MODEL_SUPPLIERS.openai, description: "适合精细图像编辑与创作。支持参考图，默认使用最高质量。", tags: ["精细编辑", "最高质量 high"] },
  { id: "gpt-image-2.6-flare", name: "GPT Image 2.6 Flare", ...GENERATION_MODEL_SUPPLIERS.openai, description: "适合快速生成高质量图片。支持参考图，默认使用最高质量。", tags: ["快速生成", "最高质量 high"] },
  { id: "nano-banana-pro-4k-vip", name: "Nano Banana Pro", ...GENERATION_MODEL_SUPPLIERS.google, description: "理解复杂创作要求，适合精细画面与多图参考。", tags: ["多图参考", "细节创作"] },
  { id: "nano-banana-2-4k-cl", name: "Nano Banana 2", ...GENERATION_MODEL_SUPPLIERS.google, description: "适合日常创作，支持参考图与多种画幅。", tags: ["日常创作", "多图参考"] },
  { id: "gemini-nano-banana-2.1", name: "Nano Banana 2.1", ...GENERATION_MODEL_SUPPLIERS.google, description: "适合人物与场景创作，兼顾细节表现与出图效率。", tags: ["人物场景", "多图参考"] },
  { id: SEEDREAM_55_MODEL, name: "即梦 5.5", ...GENERATION_MODEL_SUPPLIERS.bytedance, description: "适合图像创作与多轮参考图编辑，支持最多 10 张参考图。", tags: ["多图参考", "1K / 1.5K / 2K"] },
  { id: "doubao-seedream-5-0-pro-260628", name: "即梦 5.0 Pro", ...GENERATION_MODEL_SUPPLIERS.bytedance, description: "适合复杂指令与精细创作，支持多图参考。", tags: ["多图参考"] },
  { id: "doubao-seedream-5-0-260128", name: "即梦 5.0 Lite", ...GENERATION_MODEL_SUPPLIERS.bytedance, description: "适合日常图像创作，支持多图参考。", tags: ["多图参考"] },
  { id: "doubao-seedream-4-5-251128", name: "即梦 4.5", ...GENERATION_MODEL_SUPPLIERS.bytedance, description: "支持多张参考图融合，适合角色与场景创作。", tags: ["多图融合"] }
].map(model => Object.freeze({ ...model, tags: Object.freeze(model.tags) })));

const GPT26_SIZES = Object.freeze({
  "1K": { "1:1": "1024x1024", "3:2": "1536x1024", "2:3": "1024x1536", "3:4": "864x1152", "4:3": "1152x864", "4:5": "896x1120", "5:4": "1120x896", "9:16": "720x1280", "16:9": "1280x720", "21:9": "1456x624" },
  "2K": { "1:1": "2048x2048", "3:2": "2048x1360", "2:3": "1360x2048", "3:4": "1728x2304", "4:3": "2304x1728", "4:5": "1792x2240", "5:4": "2240x1792", "9:16": "1152x2048", "16:9": "2048x1152", "21:9": "2912x1248" },
  "4K": { "1:1": "2880x2880", "3:2": "3504x2336", "2:3": "2336x3504", "3:4": "2448x3264", "4:3": "3264x2448", "4:5": "2560x3200", "5:4": "3200x2560", "9:16": "2160x3840", "16:9": "3840x2160", "21:9": "3840x1648" }
});

export const isGptImage26 = model => GPT_IMAGE_26_MODELS.includes(String(model || "").trim());
export const isRetiredGenerationModel = model => ["gpt-2", "gpt-image-2", "gpt-image-2-vip", "gpt-image-2-official"].includes(String(model || "").trim().toLowerCase());
export const activeGenerationModel = model => isRetiredGenerationModel(model) ? DEFAULT_GENERATION_MODEL : normalizeGenerationModel(model);
export const gptImage26Size = (resolution = "4K", ratio = "1:1") => GPT26_SIZES[String(resolution).toUpperCase()]?.[ratio] || "";

export function gptImage26Payload(payload) {
  if (!isGptImage26(payload.model)) return payload;
  const quality = String(payload.quality || "high").toLowerCase();
  if (!["auto", "low", "medium", "high"].includes(quality)) throw Object.assign(new Error("GPT Image 2.6 最高支持 high 质量"), { statusCode: 422 });
  const requested = String(payload.aspectRatio || "");
  const ratio = payload.ratio || (requested.includes(":") ? requested : "");
  const aspectRatio = ratio && ratio !== "original"
    ? gptImage26Size(payload.resolution || "4K", ratio)
    : requested || gptImage26Size(payload.resolution || "4K", "1:1");
  if (!/^\d+x\d+$/.test(aspectRatio)) throw Object.assign(new Error("GPT Image 2.6 需要文档支持的像素尺寸"), { statusCode: 422 });
  const [width, height] = aspectRatio.split("x").map(Number);
  if (Math.max(width, height) > 3840 || width % 16 || height % 16 || width * height < 655360 || width * height > 8294400 || Math.max(width, height) / Math.min(width, height) > 3) throw Object.assign(new Error("GPT Image 2.6 像素尺寸超出支持范围"), { statusCode: 422 });
  return { ...payload, quality, aspectRatio };
}

export function buildGenerationPayloads(basePayload = {}, count = 1, createId = defaultCreateId) {
  const normalizedPayload = gptImage26Payload({
    ...basePayload,
    model: activeGenerationModel(basePayload.model)
  });
  const total = Math.max(1, Math.min(4, Number(count || 1)));
  if (total === 1) return [normalizedPayload];

  const batchGroupId = createId();
  return Array.from({ length: total }, (_, index) => ({
    ...normalizedPayload,
    batchGroupId,
    batchIndex: index + 1,
    batchTotal: total
  }));
}

export function normalizeGenerationModel(model) {
  const normalized = String(model || "").trim();
  if (normalized === "gemini-nano-banana-2.1-official") return "gemini-nano-banana-2.1";
  if (!normalized) return DEFAULT_GENERATION_MODEL;
  if (normalized === "gpt-image-2-vip") return "gpt-image-2";
  if (normalized === "nano-banana-pro") return "nano-banana-pro-4k-vip";
  if (normalized === "nano-banana-2") return "nano-banana-2-4k-cl";
  return normalized;
}

export function migrateStoredGenerationModel(storage, keys = ["grsai-image-model", "grsai-image-model-v1"]) {
  let selected = "";
  for (const key of keys) {
    try {
      const value = storage?.getItem?.(key);
      if (!value) continue;
      const normalized = activeGenerationModel(value);
      storage.setItem(key, normalized);
      selected ||= normalized;
    } catch {
      // Model persistence is optional and must not block app startup.
    }
  }
  return selected;
}

function defaultCreateId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export const DEFAULT_SEEDREAM_LAYER_LIMIT = 8;
export const FALLBACK_SEEDREAM_LAYER_CAP = 15;

const BACKGROUNDS = new Set(["auto", "transparent", "opaque"]);
const SIZE_MODES = new Set(["fixed", "original", "adaptive"]);
const LAYER_RESOLUTIONS = new Set(["auto", "1K", "1.5K", "2K"]);

export const SEEDREAM_BACKGROUND_LABELS = { auto: "自动背景", transparent: "透明背景", opaque: "不透明背景" };

export function seedream55OptionsFromPayload(payload = {}, layerCap = FALLBACK_SEEDREAM_LAYER_CAP) {
  const mode = payload.seedreamMode === "decompose" ? "decompose" : "generate";
  const limit = Number(payload.seedreamLayerLimit);
  return {
    mode,
    sizeMode: SIZE_MODES.has(payload.seedreamSizeMode) ? payload.seedreamSizeMode : "fixed",
    background: BACKGROUNDS.has(payload.seedreamBackground) ? payload.seedreamBackground : "auto",
    layerResolution: mode === "decompose" && LAYER_RESOLUTIONS.has(payload.resolution) ? payload.resolution : "auto",
    layerLimit: Math.min(layerCap, Number.isInteger(limit) && limit >= 2 ? limit : DEFAULT_SEEDREAM_LAYER_LIMIT),
    textRecognition: payload.seedreamTextRecognition === true
  };
}

export function seedream55SizeModeAfterClick(currentMode, option) {
  if (!SIZE_MODES.has(option) || option === currentMode) return "fixed";
  return option;
}

export function seedream55PayloadOptions(settings, firstReferenceSize) {
  if (settings.mode === "decompose") {
    return {
      seedreamMode: "decompose",
      seedreamLayerLimit: settings.layerLimit,
      seedreamTextRecognition: settings.textRecognition,
      resolution: settings.layerResolution,
      ratio: "",
      aspectRatio: "",
      optimizePrompt: false
    };
  }

  return {
    seedreamMode: "generate",
    seedreamSizeMode: settings.sizeMode,
    seedreamBackground: settings.background,
    ...(settings.sizeMode === "adaptive" ? { ratio: "", aspectRatio: "", optimizePrompt: false } : {}),
    ...(settings.sizeMode === "original" ? {
      ratio: "original",
      aspectRatio: firstReferenceSize ? `${firstReferenceSize.width}x${firstReferenceSize.height}` : "",
      referenceSize: firstReferenceSize ?? undefined
    } : {})
  };
}

export function seedream55LayerFileIsKnownUnsupported(value) {
  const source = String(value || "");
  const mediaType = source.match(/^data:image\/([^;,]+)/i)?.[1];
  if (mediaType) return !["png", "jpeg", "jpg"].includes(mediaType.toLowerCase());
  try {
    const url = new URL(source, "https://localhost");
    const file = url.searchParams.get("file") || url.pathname;
    const extension = file.match(/\.([a-z0-9]+)$/i)?.[1];
    return Boolean(extension && !["png", "jpeg", "jpg"].includes(extension.toLowerCase()));
  } catch {
    return false;
  }
}

export function seedream55DraftError(payload, layerCap = FALLBACK_SEEDREAM_LAYER_CAP) {
  if (payload.seedreamMode === "decompose") {
    if (payload.images.length !== 1) return "图层拆分需要且仅支持一张 PNG 或 JPEG 图片。";
    if (seedream55LayerFileIsKnownUnsupported(payload.images[0])) return "待拆图片须为 PNG 或 JPEG。";
    if (!LAYER_RESOLUTIONS.has(payload.resolution)) return "请选择可用的拆分分辨率。";
    const limit = payload.seedreamLayerLimit;
    if (layerCap < 2) return "当前方舟额度暂不支持图层拆分。";
    if (!Number.isInteger(limit) || limit < 2 || limit > layerCap) return `最大输出数须为 2–${layerCap} 之间的整数，包含底图。`;
    return "";
  }

  if (payload.seedreamSizeMode === "original") {
    if (!payload.images.length) return "保持原图尺寸需要先添加参考图。";
    const { width, height } = payload.referenceSize || {};
    if (!width || !height) return "暂未读取到第 1 张参考图的原图尺寸，请重新选择图片。";
    if (width * height < 921600 || width * height > 4624220 || width / height > 16 || height / width > 16) {
      return "第 1 张参考图尺寸超出方舟范围，请改选自适应尺寸或固定比例。";
    }
  }
  return "";
}

export function seedream55LayerLayout(layer, baseSize) {
  const position = layer.boundingBox || {};
  const absolute = position.absolute;
  const normalized = position.normalized;
  const explicit = Boolean(baseSize?.width && baseSize?.height && validBox(absolute));
  const values = explicit ? absolute : normalized;
  if (!validBox(values)) return null;
  const [left, top, right, bottom] = values;
  const width = explicit ? baseSize.width : 1000;
  const height = explicit ? baseSize.height : 1000;
  return {
    left: 100 * left / width,
    top: 100 * top / height,
    width: 100 * (right - left) / width,
    height: 100 * (bottom - top) / height
  };
}

function validBox(box) {
  return Array.isArray(box) && box.length === 4 && box.every(Number.isFinite)
    && box[2] > box[0] && box[3] > box[1];
}
