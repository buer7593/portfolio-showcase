// Shared declarations keep configuration, compatibility checks and labels aligned.
const arkModels = [
  ["seedream_55", "Seedream 5.5", "image", "doubao-seedream-5-5-261028", "seedream-5-5", "seedream-5-5-261028"],
  ["seedream_50_pro", "Seedream 5.0 Pro", "image", "doubao-seedream-5-0-pro-260628", "seedream-5-0-pro", "seedream-5-0-pro-260628"],
  ["seedream_50_lite", "Seedream 5.0 Lite", "image", "doubao-seedream-5-0-260128", "seedream-5-0-lite", "seedream-5-0-260128"],
  ["seedream_45", "Seedream 4.5", "image", "doubao-seedream-4-5-251128", "seedream-4-5", "seedream-4-5-251128"],
  ["seedance_20", "Seedance 2.0", "video", "doubao-seedance-2-0-260128", "seedance-2.0"],
  ["seedance_20_fast", "Seedance 2.0 Fast", "video", "doubao-seedance-2-0-fast-260128", "seedance-2.0-fast"],
  ["seedance_20_mini", "Seedance 2.0 Mini", "video", "doubao-seedance-2-0-mini-260615", "seedance-2.0-mini"]
];

export const ARK_RELAY_ROUTES = Object.freeze(arkModels.map(([routeId, label, modality, model, apimart, laozhang]) => Object.freeze({
  routeId, label, modality, model, upstream: Object.freeze({ apimart, ...(laozhang ? { laozhang } : {}) })
})));
export const arkRelayRouteForModel = model => ARK_RELAY_ROUTES.find(route => route.model === model);

const definitions = [
  ["prompt_optimization", "提示词优化", "llm", "text_generation"],
  ["requirement_analysis", "需求分析", "llm", "text_generation"],
  ["character_design", "角色拆解", "llm", "text_generation"],
  ["character_reference", "角色参考", "llm", "text_generation"],
  ["story_workflow", "漫剧工作流", "llm", "text_generation"],
  ["nano_banana_pro", "Nano Banana Pro", "image", "image_generation"],
  ["nano_banana_2", "Nano Banana 2 / 2.1", "image", "image_generation"],
  ["gpt_image_2", "GPT Image 2", "image", "image_generation"],
  ["gpt_image_26_sunburst", "GPT Image 2.6 Sunburst", "image", "image_generation", "main"],
  ["gpt_image_26_flare", "GPT Image 2.6 Flare", "image", "image_generation", "main"],
  ["image_edit", "参考图编辑", "image", "image_edit", "configuration_only", "可保存独立编辑模型配置；主站参考图功能目前仍沿用原图像用途，此独立用途尚无消费入口。"],
  ["video_generation", "视频生成", "video", "video_generation", "project_default", "作为项目“镜头视频与成片”新打开时的默认模型，仍可人工选择。权限、有效报价及费用确认另行校验。"],
  ["speech_synthesis", "语音合成", "audio", "speech_synthesis", "project_default", "作为项目“文字配音”新打开时的默认模型。账户报价、预算、付费开关及音频入库未就绪时仍不可调用。"],
  ["speech_recognition", "语音识别", "audio", "speech_recognition", "configuration_only", "可保存语音识别模型配置；主站语音识别业务入口尚未接通，不会发起转写。"],
  ...ARK_RELAY_ROUTES.map(({ routeId, label, modality }) => [routeId, label, modality, `${modality}_generation`, "ark_model"])
];

export const MODEL_RELAY_ROUTE_DEFINITIONS = Object.freeze(definitions.map(([routeId, label, modality, operation, consumer = "main", configurationNote = ""]) => Object.freeze({
  routeId, label, modality, operation, consumer, configurationNote, legacy: consumer === "main"
})));
export const MODEL_RELAY_ROUTE_IDS = Object.freeze(MODEL_RELAY_ROUTE_DEFINITIONS.map(item => item.routeId));
const byId = Object.freeze(Object.fromEntries(MODEL_RELAY_ROUTE_DEFINITIONS.map(item => [item.routeId, item])));

export const modelRelayRouteDefinition = routeId => Object.hasOwn(byId, routeId) ? byId[routeId] : null;
export const modelRelayRouteOperation = routeId => modelRelayRouteDefinition(routeId)?.operation || "";
export const modelRelayRouteModality = routeId => modelRelayRouteDefinition(routeId)?.modality || "";

export function modelRelayArkRouteMatches(connection, routeId, upstreamModel) {
  const candidate = ARK_RELAY_ROUTES.find(route => route.routeId === routeId);
  const provider = connection?.providerId;
  if (!candidate) return !upstreamModel || !ARK_RELAY_ROUTES.some(route => route.upstream[provider] === upstreamModel);
  if (!upstreamModel || candidate.upstream[provider] !== upstreamModel || connection.compatibilityMode !== provider) return false;
  try {
    const url = new URL(connection.baseUrl);
    const origins = provider === "apimart" ? ["https://api.apimart.ai"] : ["https://api.laozhang.ai", "https://api2.laozhang.ai"];
    return origins.includes(url.origin) && !url.username && !url.password && !url.search && !url.hash
      && ["/", "/v1", "/v1/"].includes(url.pathname);
  } catch {
    return false;
  }
}
export const GEMINI_BANANA_21 = "gemini-nano-banana-2.1";
export const GEMINI_OFFICIAL_BANANA_21_ALIAS = "gemini-nano-banana-2.1-official";
export const GEMINI_OFFICIAL_IMAGE_MODELS = Object.freeze(["gemini-3-pro-image", "gemini-3.1-flash-image", GEMINI_BANANA_21]);

export function isOfficialGeminiImageEndpoint(connection) {
  try {
    const url = new URL(connection.baseUrl);
    return connection.compatibilityMode === "gemini"
      && url.origin === "https://generativelanguage.googleapis.com"
      && !url.username && !url.password && !url.search && !url.hash
      && ["/", "/v1", "/v1/", "/v1beta", "/v1beta/"].includes(url.pathname);
  } catch {
    return false;
  }
}

export function banana21ConnectionIssue(connection, upstreamModel) {
  const name = String(upstreamModel || "").trim().toLowerCase();
  if (name !== GEMINI_BANANA_21 && name !== GEMINI_BANANA_21 + "-ext") return "";
  if (connection.providerId === "apimart" && connection.compatibilityMode === "apimart") return "";
  if (name === GEMINI_BANANA_21 && isOfficialGeminiImageEndpoint(connection)) return "";
  return name.endsWith("-ext") ? "该扩展模型需要 ApiMart 图像接入点" : "该上游模型需要 Gemini 官方或 ApiMart 图像接入点";
}

export function modelRelayImageRouteMatches(connection, routeId, upstreamModel) {
  if (!isOfficialGeminiImageEndpoint(connection) || modelRelayRouteModality(routeId) !== "image") return true;
  if (!GEMINI_OFFICIAL_IMAGE_MODELS.includes(upstreamModel)) return false;
  if (routeId === "nano_banana_2") return upstreamModel !== "gemini-3-pro-image";
  if (routeId === "nano_banana_pro") return upstreamModel === "gemini-3-pro-image";
  return routeId === "image_edit";
}
export const modelRelayModelSupportsRoute = (model, routeId) => {
  const route = modelRelayRouteDefinition(routeId);
  return Boolean(route && model?.enabled !== false && model?.available !== false && model?.modality === route.modality && model?.operations?.includes(route.operation));
};

// A configured but stale default must not silently select another provider.
export function resolveModelRelayDefault(routes, routeId, models) {
  const route = routes?.find(item => item.routeId === routeId);
  if (!route?.connectionId) return { defaultConfigured: false, defaultBinding: null, defaultUnavailable: false };
  const defaultBinding = { routeId, routeRevision: route.revision, connectionId: route.connectionId, model: route.model || "" };
  const found = models.some(item => item.connectionId === defaultBinding.connectionId && item.model === defaultBinding.model);
  return { defaultConfigured: true, defaultBinding, defaultUnavailable: !found };
}

export function initialModelRelaySelection(capabilities) {
  const models = capabilities?.models || [];
  if (!capabilities?.defaultConfigured) return models[0] || null;
  const binding = capabilities.defaultBinding;
  if (!binding || capabilities.defaultUnavailable) return null;
  return models.find(item => item.connectionId === binding.connectionId && item.model === binding.model) || null;
}
