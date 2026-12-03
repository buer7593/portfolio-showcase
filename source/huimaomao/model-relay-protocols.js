import { isIP } from "node:net";
import { MODEL_RELAY_ROUTE_DEFINITIONS, MODEL_RELAY_ROUTE_IDS, modelRelayRouteOperation, banana21ConnectionIssue } from "./public/model-relay-route-definitions.js";
import { lookup as dnsLookup } from "node:dns/promises";

export const MODEL_RELAY_CAPABILITY_TYPES = Object.freeze(["llm", "image", "video", "audio"]);
export const MODEL_RELAY_SERVICE_MODALITIES = Object.freeze([...MODEL_RELAY_CAPABILITY_TYPES, "platform"]);
export const MODEL_RELAY_SERVICE_AVAILABILITY = Object.freeze(["offered", "conditional", "unconfirmed", "retired"]);

const SERVICE_CATALOG_KEYS = Object.freeze([
  "id", "modality", "displayName", "modelFamilies", "operations",
  "availability", "sourceUrl", "verifiedAt", "notes"
]);

function service(id, modality, displayName, modelFamilies, operations, availability, sourceUrl, notes = "") {
  return Object.freeze({
    id, modality, displayName, modelFamilies: Object.freeze(modelFamilies), operations: Object.freeze(operations),
    availability, sourceUrl, verifiedAt: "2026-09-01", notes
  });
}

export const DEFAULT_MODEL_RELAY_PROVIDER_SERVICE_CATALOGS = Object.freeze({
  apimart: Object.freeze([
    service("apimart-llm", "llm", "文本、推理与多模态理解", ["GPT", "Claude", "Gemini", "Qwen"], ["text_generation", "reasoning", "vision_understanding"], "offered", "https://docs.apimart.ai/cn"),
    service("apimart-image", "image", "图像生成与编辑", ["nano-banana-pro-ext", "nano-banana-2-ext", "gemini-nano-banana-2.1", "gemini-nano-banana-2.1-ext", "Imagen"], ["image_generation", "image_edit", "reference_image"], "offered", "https://apimart.ai/zh/model/nano-banana-2-1"),
    service("apimart-gpt-image-2", "image", "GPT Image 2", ["gpt-image-2-ext"], ["image_generation", "image_edit", "reference_image"], "offered", "https://docs.apimart.ai/cn"),
    service("apimart-video", "video", "视频生成", ["Veo", "Seedance", "Kling"], ["video_generation", "image_to_video"], "offered", "https://docs.apimart.ai/cn"),
    service("apimart-audio", "audio", "语音与音频", ["TTS", "STT"], ["speech_synthesis", "speech_recognition"], "offered", "https://docs.apimart.ai/cn")
  ]),
  grsai: Object.freeze([
    service("grsai-llm", "llm", "文本与多模态模型", ["LLM", "multimodal"], ["text_generation", "vision_understanding"], "offered", "https://example.invalid"),
    service("grsai-image", "image", "图像生成与编辑", ["image models"], ["image_generation", "image_edit"], "offered", "https://example.invalid"),
    service("grsai-video", "video", "视频生成", ["Veo"], ["video_generation", "image_to_video"], "conditional", "https://example.invalid/dashboard/documents/veo", "公开接口标记旧版；当前账号与协议仍须核验"),
    service("grsai-audio", "audio", "音频服务", [], [], "unconfirmed", "https://example.invalid", "公开资料尚未确认稳定音频产品线")
  ]),
  laozhang: Object.freeze([
    service("laozhang-llm", "llm", "文本、推理、代码与多模态理解", ["GPT", "Claude", "Gemini", "Qwen"], ["text_generation", "reasoning", "code_generation", "vision_understanding"], "offered", "https://docs.laozhang.ai"),
    service("laozhang-image", "image", "图像生成、编辑与融合", ["GPT Image", "Nano Banana", "Imagen"], ["image_generation", "image_edit", "reference_image"], "offered", "https://docs.laozhang.ai"),
    service("laozhang-video", "video", "视频生成与理解", ["video models"], ["video_generation", "video_understanding"], "offered", "https://docs.laozhang.ai"),
    service("laozhang-audio", "audio", "语音合成与识别", ["TTS", "STT"], ["speech_synthesis", "speech_recognition"], "conditional", "https://docs.laozhang.ai/en/api-capabilities/audio-transcription", "必须以账号控制台模型及对应音频接口为准，不能假定通用音频可用")
  ]),
  cliproxy: Object.freeze([
    service("cliproxy-llm", "llm", "账号代理、文本、推理、代码与工具", ["bound upstream LLM accounts"], ["text_generation", "reasoning", "code_generation", "tool_calling"], "offered", "https://github.com/router-for-me/CLIProxyAPI"),
    service("cliproxy-image", "image", "上游账号图像能力", ["bound upstream image accounts"], ["image_generation", "image_edit"], "conditional", "https://github.com/router-for-me/CLIProxyAPI", "取决于已绑定上游账号与适配器"),
    service("cliproxy-video", "video", "上游账号视频能力", ["bound upstream video accounts"], ["video_generation"], "conditional", "https://github.com/router-for-me/CLIProxyAPI", "取决于已绑定上游账号与适配器"),
    service("cliproxy-audio", "audio", "上游账号音频能力", ["bound upstream audio accounts"], ["speech_synthesis", "speech_recognition"], "conditional", "https://github.com/router-for-me/CLIProxyAPI", "取决于已绑定上游账号与适配器"),
    service("cliproxy-platform", "platform", "多账号协议代理", ["OpenAI compatible", "Gemini compatible"], ["account_proxy", "protocol_translation"], "offered", "https://github.com/router-for-me/CLIProxyAPI")
  ]),
  gemini: Object.freeze([
    service("gemini-llm", "llm", "文本、推理、代码与多模态理解", ["Gemini"], ["text_generation", "reasoning", "code_generation", "vision_understanding"], "offered", "https://ai.google.dev/gemini-api/docs"),
    service("gemini-image", "image", "图像生成与编辑", ["Gemini Image", "Imagen"], ["image_generation", "image_edit"], "offered", "https://ai.google.dev/gemini-api/docs/image-generation"),
    service("gemini-video", "video", "视频生成与编辑", ["Veo"], ["video_generation", "video_edit"], "offered", "https://ai.google.dev/gemini-api/docs/video"),
    service("gemini-audio", "audio", "语音、音频与实时交互", ["Gemini Live", "TTS"], ["speech_synthesis", "speech_recognition", "realtime"], "offered", "https://ai.google.dev/gemini-api/docs/audio"),
    service("gemini-platform", "platform", "搜索、代码执行与嵌入", ["Gemini tools", "Embeddings"], ["web_search", "code_execution", "embeddings"], "offered", "https://ai.google.dev/gemini-api/docs")
  ]),
  openai: Object.freeze([
    service("openai-llm", "llm", "文本、推理、代码与智能体", ["GPT", "o-series", "Codex"], ["text_generation", "reasoning", "code_generation", "tool_calling"], "offered", "https://platform.openai.com/docs/models"),
    service("openai-image", "image", "视觉理解、图像生成与编辑", ["GPT Image"], ["vision_understanding", "image_generation", "image_edit"], "offered", "https://platform.openai.com/docs/guides/image-generation"),
    service("openai-video", "video", "视频生成", ["Sora"], ["video_generation"], "offered", "https://platform.openai.com/docs/guides/video-generation"),
    service("openai-audio", "audio", "语音合成、识别、翻译与实时交互", ["TTS", "Whisper", "Realtime"], ["speech_synthesis", "speech_recognition", "speech_translation", "realtime"], "offered", "https://platform.openai.com/docs/guides/audio"),
    service("openai-platform", "platform", "嵌入、审核、批处理与微调", ["Embeddings", "Moderation", "Batch", "Fine-tuning"], ["embeddings", "moderation", "batch", "fine_tuning"], "offered", "https://platform.openai.com/docs/guides")
  ])
});

export function normalizeModelRelayServiceCatalog(items = []) {
  if (!Array.isArray(items)) throw catalogError("MODEL_RELAY_SERVICE_CATALOG_INVALID", "服务目录必须是数组");
  if (items.length > 100) throw catalogError("MODEL_RELAY_SERVICE_CATALOG_TOO_LARGE", "服务目录最多 100 项");
  const seen = new Set();
  return items.map((value, index) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw catalogError("MODEL_RELAY_SERVICE_INVALID", `服务目录第 ${index + 1} 项必须是对象`);
    }
    const extras = Object.keys(value).filter((key) => !SERVICE_CATALOG_KEYS.includes(key));
    if (extras.length) throw new TypeError(`服务目录 contains forbidden field: ${extras.join(", ")}`);
    const id = cleanCatalogId(value.id, 160);
    if (seen.has(id)) throw catalogError("MODEL_RELAY_SERVICE_ID_DUPLICATED", `服务目录 ID 重复: ${id}`);
    seen.add(id);
    const modality = cleanCatalogText(value.modality, 20).toLowerCase();
    if (!MODEL_RELAY_SERVICE_MODALITIES.includes(modality)) throw catalogError("MODEL_RELAY_SERVICE_MODALITY_INVALID", `不支持的服务模态: ${value.modality || "空"}`);
    const displayName = cleanCatalogText(value.displayName, 160);
    if (!displayName) throw catalogError("MODEL_RELAY_SERVICE_NAME_REQUIRED", "服务目录必须填写名称");
    const availability = cleanCatalogText(value.availability || "unconfirmed", 20).toLowerCase();
    if (!MODEL_RELAY_SERVICE_AVAILABILITY.includes(availability)) throw catalogError("MODEL_RELAY_SERVICE_AVAILABILITY_INVALID", `不支持的服务状态: ${availability}`);
    const modelFamilies = normalizeServiceStrings(value.modelFamilies, 40, 160);
    const operations = normalizeServiceStrings(value.operations, 40, 80);
    const sourceUrl = cleanCatalogText(value.sourceUrl, 2048);
    if (sourceUrl && !/^https:\/\//i.test(sourceUrl)) throw catalogError("MODEL_RELAY_SERVICE_SOURCE_INVALID", "服务来源网址必须是 HTTPS");
    const verifiedAt = cleanCatalogText(value.verifiedAt, 10);
    if (verifiedAt && !/^\d{4}-\d{2}-\d{2}$/.test(verifiedAt)) throw catalogError("MODEL_RELAY_SERVICE_VERIFIED_AT_INVALID", "核对日期必须是 YYYY-MM-DD");
    return { id, modality, displayName, modelFamilies, operations, availability, sourceUrl, verifiedAt, notes: cleanCatalogText(value.notes, 1000) };
  });
}

export function summarizeModelRelayServiceCatalog(items = []) {
  const catalog = normalizeModelRelayServiceCatalog(items);
  const visible = catalog.filter((item) => item.availability === "offered" || item.availability === "conditional");
  return {
    offeredCapabilityTypes: MODEL_RELAY_SERVICE_MODALITIES.filter((modality) => visible.some((item) => item.modality === modality)),
    offeredServiceCount: visible.length,
    serviceCount: catalog.length
  };
}

function normalizeServiceStrings(value, maxItems, maxLength) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw catalogError("MODEL_RELAY_SERVICE_LIST_INVALID", "服务模型族与操作必须是数组");
  return [...new Set(value.slice(0, maxItems).map((item) => cleanCatalogText(item, maxLength)).filter(Boolean))];
}

export const MODEL_RELAY_ADAPTER_CATALOG = Object.freeze({
  openai: Object.freeze({
    llm: Object.freeze(["text_generation"]),
    image: Object.freeze(["image_generation", "image_edit"])
  }),
  gemini: Object.freeze({
    llm: Object.freeze(["text_generation"]),
    image: Object.freeze(["image_generation", "image_edit"])
  }),
  async_task: Object.freeze({
    image: Object.freeze(["image_generation", "image_edit"])
  }),
  laozhang: Object.freeze({
    image: Object.freeze(["image_generation", "image_edit"]),
    video: Object.freeze(["video_generation"]),
    audio: Object.freeze(["speech_synthesis", "speech_recognition"])
  }),
  apimart: Object.freeze({
    image: Object.freeze(["image_generation", "image_edit"]),
    video: Object.freeze(["video_generation"]),
    audio: Object.freeze(["speech_synthesis", "speech_recognition"])
  })
});

const ROUTE_MODALITY = Object.freeze(Object.fromEntries(MODEL_RELAY_ROUTE_DEFINITIONS.filter(item => item.legacy).map(item => [item.routeId, item.modality])));

const LEGACY_OPERATION_MAP = Object.freeze({
  chat: "text_generation",
  responses: "text_generation",
  generation: "image_generation",
  edit: "image_edit",
  mask_edit: "image_edit"
});

export function listModelRelayAdapterCatalog() {
  return Object.entries(MODEL_RELAY_ADAPTER_CATALOG).map(([id, capabilities]) => ({
    id,
    capabilityTypes: Object.keys(capabilities),
    operations: structuredClone(capabilities)
  }));
}

export function normalizeModelRelayCatalog(models, {
  adapterId,
  legacyCapabilities = {},
  legacyModelMap = {},
  authoritative = false
} = {}) {
  const adapter = MODEL_RELAY_ADAPTER_CATALOG[String(adapterId || "")];
  if (!adapter) throw catalogError("MODEL_RELAY_ADAPTER_UNAVAILABLE", "未安装或未受管的模型中转适配器");
  const source = Array.isArray(models) ? models : [];
  const normalized = source.map((model, index) => normalizeCatalogModel(model, index, adapterId, adapter));
  if (!authoritative) {
    const seen = new Set(normalized.map((model) => `${model.modality}:${model.upstreamModel}`));
    for (const [routeId, upstreamModelValue] of Object.entries(legacyModelMap || {})) {
      const upstreamModel = cleanCatalogText(upstreamModelValue, 300);
      const modality = ROUTE_MODALITY[routeId];
      if (!upstreamModel || !modality || seen.has(`${modality}:${upstreamModel}`)) continue;
      const declared = Array.isArray(legacyCapabilities?.[routeId]) ? legacyCapabilities[routeId] : [];
      const operations = [...new Set(declared.map((item) => LEGACY_OPERATION_MAP[item]).filter(Boolean))];
      const fallbackOperation = modality === "llm" ? "text_generation" : "image_generation";
      normalized.push(normalizeCatalogModel({
        id: `${modality}:${routeId}`,
        modality,
        upstreamModel,
        operations: operations.length ? operations : [fallbackOperation],
        routeIds: [routeId],
        enabled: true
      }, normalized.length, adapterId, adapter));
      seen.add(`${modality}:${upstreamModel}`);
    }
  }
  if (!normalized.length && !authoritative) throw catalogError("MODEL_RELAY_MODEL_CATALOG_REQUIRED", "接入点至少需要一个模型目录条目或用途模型映射");
  return normalized;
}

export function summarizeModelRelayCatalog(models = []) {
  const capabilityTypes = [...new Set(models.map((model) => model.modality))]
    .filter((type) => MODEL_RELAY_CAPABILITY_TYPES.includes(type));
  return {
    capabilityTypes,
    modelCount: models.length,
    availableModelCount: models.filter((model) => model.available !== false && model.enabled !== false).length
  };
}

export const MODEL_RELAY_MODES = Object.freeze(["openai", "gemini", "async_task", "laozhang", "apimart"]);
export const MODEL_RELAY_PROTOCOL_FAMILIES = Object.freeze(["openai_compatible", "gemini_native", "async_task", "apimart_async", "unknown"]);
export { MODEL_RELAY_ROUTE_IDS };

const TEXT_ROUTE_IDS = new Set(MODEL_RELAY_ROUTE_DEFINITIONS.filter(item => item.modality === "llm").map(item => item.routeId));
const IMAGE_ROUTE_IDS = new Set(MODEL_RELAY_ROUTE_DEFINITIONS.filter(item => item.modality === "image").map(item => item.routeId));
const CONNECTION_KEYS = Object.freeze([
  "id",
  "displayName",
  "compatibilityMode",
  "baseUrl",
  "enabled",
  "capabilities",
  "modelMap",
  "models",
  "apiKeyConfigured"
]);
const CLIPROXY_BASE_URLS = new Set(["http://127.0.0.1:8317/v1", "http://127.0.0.1:8787/v1"]);

function normalizeCatalogModel(value, index, adapterId, adapter) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw catalogError("MODEL_RELAY_MODEL_INVALID", `模型目录第 ${index + 1} 项必须是对象`);
  }
  const modality = cleanCatalogText(value.modality, 20).toLowerCase();
  if (!MODEL_RELAY_CAPABILITY_TYPES.includes(modality)) {
    throw catalogError("MODEL_RELAY_MODEL_MODALITY_INVALID", `不支持的模型模态: ${value.modality || "空"}`);
  }
  const upstreamModel = cleanCatalogText(value.upstreamModel || value.model, 300);
  if (!upstreamModel) throw catalogError("MODEL_RELAY_MODEL_NAME_REQUIRED", "模型目录必须填写上游模型名");
  const connectionAdapterId = adapterId;
  adapterId = cleanCatalogText(value.adapterId || adapterId, 40);
  adapter = MODEL_RELAY_ADAPTER_CATALOG[adapterId];
  if (!adapter) throw catalogError("MODEL_RELAY_ADAPTER_UNAVAILABLE", "模型适配器未安装");
  const allowedOperations = new Set(adapter[modality] || []);
  const requested = Array.isArray(value.operations) ? value.operations : [];
  const operations = [...new Set(requested.map((item) => cleanCatalogText(item, 60)).filter(Boolean))];
  const issues = [];
  // A different image adapter would also change historical result polling.
  if (modality === "image" && adapterId !== connectionAdapterId) issues.push("图像协议需使用独立接入点，避免改变历史任务查询协议");
  if (/^gemini-nano-banana-2\.1-ext$/i.test(upstreamModel) && adapterId !== "apimart") issues.push("该扩展模型需要 ApiMart 图像协议");
  if (/^gemini-nano-banana-2\.1$/i.test(upstreamModel) && !["gemini", "apimart"].includes(adapterId)) issues.push("该上游模型需要 Gemini 官方或 ApiMart 图像协议");
  const constraints = normalizeModelConstraints(value.constraints);
  if (modality === "video" && !constraints.videoOperation) issues.push("请明确配置视频接口协议");
  if (modality === "video" && constraints.videoOperation) {
    if (!constraints.videoOperation.startsWith(`${adapterId}_`)) issues.push("视频接口协议与模型适配器不匹配");
    if (constraints.videoOperation === "laozhang_sora" && (!["Sora2Official", "GPTImage2 Enterprise"].includes(constraints.accountGroup)
      || !["pay-per-use", "pay-as-you-go", "pay-per-token"].includes(constraints.billingMode))) issues.push("Sora 需要确认官方分组及按量计费模式");
    if (constraints.videoOperation === "laozhang_seedance" && constraints.accountGroup !== "SeeDance2") issues.push("Seedance 需要确认 SeeDance2 分组");
  }
  if (modality === "audio" && adapterId === "laozhang" && !constraints.audioEndpointConfirmed) issues.push("LaoZhang 音频接口尚未由账号控制台确认");
  if (!allowedOperations.size) issues.push(`适配器 ${adapterId} 未安装 ${modality} 能力`);
  if (!operations.length) issues.push("未声明支持操作");
  for (const operation of operations) {
    if (!allowedOperations.has(operation)) issues.push(`适配器 ${adapterId} 不支持操作 ${operation}`);
  }
  const routeIds = [...new Set((Array.isArray(value.routeIds) ? value.routeIds : [])
    .map((item) => cleanCatalogText(item, 80)).filter(Boolean))];
  return {
    id: cleanCatalogId(value.id || `${modality}:${upstreamModel}`, 160),
    modality,
    upstreamModel,
    adapterId: String(adapterId),
    operations,
    routeIds,
    constraints,
    source: cleanCatalogText(value.source, 2048),
    verifiedAt: cleanCatalogText(value.verifiedAt, 40),
    enabled: value.enabled !== false,
    available: value.enabled !== false && issues.length === 0,
    unavailableReason: issues.join("；")
  };
}

function normalizeModelConstraints(value = {}) {
  assertPlainObject(value, "模型约束");
  assertExactKeys(value, ["accountGroup", "billingMode", "videoOperation", "audioEndpointConfirmed"], "模型约束");
  const result = {};
  for (const key of ["accountGroup", "billingMode", "videoOperation"]) {
    if (value[key]) result[key] = cleanCatalogText(value[key], 100);
  }
  if (result.videoOperation && !["apimart_video", "laozhang_sora", "laozhang_seedance"].includes(result.videoOperation)) {
    throw catalogError("MODEL_RELAY_VIDEO_PROTOCOL_INVALID", "视频接口协议不受支持");
  }
  if (value.audioEndpointConfirmed !== undefined) {
    if (typeof value.audioEndpointConfirmed !== "boolean") throw catalogError("MODEL_RELAY_CONSTRAINT_INVALID", "音频接口确认必须为布尔值");
    result.audioEndpointConfirmed = value.audioEndpointConfirmed;
  }
  return result;
}

export function selectModelRelayModel(connection, operation, upstreamModel) {
  const configured = (connection.models || []).find(item => item.upstreamModel === upstreamModel && item.operations?.includes(operation));
  if (configured && (configured.enabled === false || configured.available === false)) {
    throw catalogError("MODEL_RELAY_MODEL_UNAVAILABLE", configured.unavailableReason || "目标模型已停用，请选择已启用的兼容模型");
  }
  const model = (connection.models || []).find((item) => item.upstreamModel === upstreamModel
    && item.enabled !== false && item.available !== false && item.operations?.includes(operation));
  if (!model) {
    const configuredModel = (connection.models || []).find(item => item.upstreamModel === upstreamModel
      && item.enabled !== false && item.available !== false);
    if (configuredModel) {
      const labels = { image_generation: "图像生成", image_edit: "参考图编辑", text_generation: "文本生成", video_generation: "视频生成", speech_synthesis: "语音合成", speech_recognition: "语音识别" };
      const error = catalogError("MODEL_RELAY_MODEL_NOT_CONFIGURED", `模型 ${upstreamModel} 未配置“${labels[operation] || operation}”操作。请在“配置站点 → 管理模型”核对支持操作；本次未向上游提交。`);
      error.reasonCode = "MODEL_RELAY_MODEL_OPERATION_UNSUPPORTED";
      error.operation = operation;
      throw error;
    }
    throw catalogError("MODEL_RELAY_MODEL_NOT_CONFIGURED", "未配置可用的模型与操作");
  }
  const mode = model.adapterId || connection.compatibilityMode;
  if (model.modality === "image" && mode !== connection.compatibilityMode) {
    throw catalogError("MODEL_RELAY_PROTOCOL_INCOMPATIBLE", "图像模型协议与接入点不兼容，请使用独立兼容接入点");
  }
  assertBanana21ImageConnection({ ...connection, compatibilityMode: mode }, upstreamModel);
  let baseUrl = connection.baseUrl;
  if (operation === "text_generation" && mode === "openai" && new URL(baseUrl).pathname === "/") baseUrl = `${baseUrl.replace(/\/$/, "")}/v1`;
  return { ...connection, ...model.constraints, compatibilityMode: mode, baseUrl, model: model.upstreamModel, selectedModel: model };
}

export function assertBanana21ImageConnection(connection, upstreamModel) {
  const issue = banana21ConnectionIssue(connection, upstreamModel);
  if (issue) throw catalogError("MODEL_RELAY_APIMART_REQUIRED", issue);
}

function cleanCatalogId(value, limit) {
  const id = cleanCatalogText(value, limit);
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)) {
    throw catalogError("MODEL_RELAY_MODEL_ID_INVALID", "模型目录 ID 无效");
  }
  return id;
}

function cleanCatalogText(value, limit) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, limit);
}

function catalogError(code, message) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = 400;
  error.expose = true;
  return error;
}

const MODE_CAPABILITIES = Object.freeze(Object.fromEntries(Object.entries(MODEL_RELAY_ADAPTER_CATALOG).map(([adapterId, capabilities]) => [adapterId, Object.freeze(MODEL_RELAY_ROUTE_DEFINITIONS.filter(item => capabilities[item.modality]?.includes(item.operation)).map(item => item.routeId))])));

function clone(value) {
  return structuredClone(value);
}

export function listModelRelayAdapters() {
  const catalog = new Map(listModelRelayAdapterCatalog().map((adapter) => [adapter.id, adapter]));
  return MODEL_RELAY_MODES.map((id) => ({
    id,
    capabilities: clone(MODE_CAPABILITIES[id]),
    capabilityTypes: clone(catalog.get(id)?.capabilityTypes || []),
    operations: clone(catalog.get(id)?.operations || {})
  }));
}

function assertPlainObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(`${label} 必须是普通对象`);
  }
}

function assertExactKeys(value, allowed, label) {
  const extras = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extras.length) throw new TypeError(`${label} contains forbidden field: ${extras.join(", ")}`);
}

function isPrivateOrReservedIpv4(address) {
  const [a, b, c] = address.split(".").map(Number);
  return a === 0
    || a === 10
    || a === 127
    || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && c === 0)
    || (a === 192 && b === 0 && c === 2)
    || (a === 192 && b === 88 && c === 99)
    || (a === 198 && (b === 18 || b === 19))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113);
}

function expandedIpv6(address) {
  const lower = address.toLowerCase().split("%")[0];
  if (lower.includes(".")) {
    const ipv4 = lower.slice(lower.lastIndexOf(":") + 1);
    if (isIP(ipv4) === 4) return { embeddedIpv4: ipv4 };
  }
  const [head, tail = ""] = lower.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  if (left.length + right.length > 8) return null;
  return [...left, ...Array(8 - left.length - right.length).fill("0"), ...right]
    .map((part) => part.padStart(4, "0"));
}

function isPrivateOrReservedAddress(address) {
  const normalized = String(address || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  const family = isIP(normalized);
  if (family === 4) return isPrivateOrReservedIpv4(normalized);
  if (family !== 6) return true;
  const expanded = expandedIpv6(normalized);
  if (!expanded) return true;
  if (expanded.embeddedIpv4) return isPrivateOrReservedIpv4(expanded.embeddedIpv4);
  if (expanded.slice(0, 5).every((part) => part === "0000") && ["0000", "ffff"].includes(expanded[5])) {
    const high = Number.parseInt(expanded[6], 16);
    const low = Number.parseInt(expanded[7], 16);
    return isPrivateOrReservedIpv4([high >>> 8, high & 0xff, low >>> 8, low & 0xff].join("."));
  }
  const first = Number.parseInt(expanded[0], 16);
  return expanded.every((part) => part === "0000")
    || (expanded.slice(0, 7).every((part) => part === "0000") && expanded[7] === "0001")
    || (first & 0xfe00) === 0xfc00
    || (first & 0xffc0) === 0xfe80
    || (first & 0xff00) === 0xff00
    || expanded.slice(0, 2).join(":") === "2001:0db8";
}

function normalizeBaseUrlSyntax(value, compatibilityMode) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError("baseUrl 必填");
  const raw = value.trim();
  if (/[\\\u0000-\u001f\u007f]/.test(raw) || /%(?:2e|2f|5c)/i.test(raw)) {
    throw new TypeError("baseUrl 包含不安全路径编码");
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new TypeError("baseUrl 必须是绝对 URL");
  }
  if (parsed.username || parsed.password) throw new TypeError("baseUrl must not contain credentials");
  if (parsed.search) throw new TypeError("baseUrl must not contain a query string");
  if (parsed.hash) throw new TypeError("baseUrl must not contain a fragment");
  const baseUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "") || ""}`;
  if (compatibilityMode === "apimart") {
    if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== "api.apimart.ai" || parsed.port || parsed.pathname.replace(/\/+$/, "") !== "/v1") {
      throw new TypeError("ApiMart 连接地址必须是 https://api.apimart.ai/v1");
    }
    return { baseUrl, hostname: parsed.hostname, loopback: false };
  }
  if (CLIPROXY_BASE_URLS.has(baseUrl)) {
    if (compatibilityMode !== "openai") throw new TypeError("CLIProxy loopback is only allowed for OpenAI compatibility");
    return { baseUrl, hostname: parsed.hostname, loopback: true };
  }
  if (parsed.protocol !== "https:") throw new TypeError("baseUrl 必须使用公开 HTTPS");
  if (parsed.port && parsed.port !== "443") throw new TypeError("baseUrl uses a forbidden port");
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new TypeError("baseUrl 必须是公开主机名");
  }
  if (isIP(hostname) && isPrivateOrReservedAddress(hostname)) {
    throw new TypeError("baseUrl 不得指向私网或保留地址");
  }
  return { baseUrl, hostname, loopback: false };
}

async function assertPublicResolution(hostname, lookup) {
  let result;
  try {
    result = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new TypeError("baseUrl 主机名无法解析");
  }
  const entries = (Array.isArray(result) ? result : [result])
    .map((item) => typeof item === "string" ? item : item?.address)
    .filter(Boolean);
  if (!entries.length || entries.some(isPrivateOrReservedAddress)) {
    throw new TypeError("baseUrl 主机名解析为私网或保留地址");
  }
}

function normalizeText(value, label, maxLength) {
  if (typeof value !== "string" || !value.trim() || value.trim() !== value || value.length > maxLength || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TypeError(`${label} 必须是 1 到 ${maxLength} 个可打印字符`);
  }
  return value;
}

export async function validateModelRelayConnection(input, { lookup = dnsLookup } = {}) {
  assertPlainObject(input, "模型中转连接");
  assertExactKeys(input, CONNECTION_KEYS, "模型中转连接");
  const id = normalizeText(input.id, "id", 100);
  const displayName = normalizeText(input.displayName, "displayName", 80);
  const compatibilityMode = String(input.compatibilityMode || "").trim();
  if (!MODEL_RELAY_MODES.includes(compatibilityMode)) throw new TypeError("兼容模式不受支持");
  if (typeof input.enabled !== "boolean" || typeof input.apiKeyConfigured !== "boolean") {
    throw new TypeError("enabled 与 apiKeyConfigured 必须为布尔值");
  }
  if (!Array.isArray(input.capabilities)) {
    throw new TypeError("capabilities 必须是用途能力数组");
  }
  const capabilities = [...new Set(input.capabilities)];
  if (capabilities.length !== input.capabilities.length || capabilities.some((routeId) => !MODEL_RELAY_ROUTE_IDS.includes(routeId))) {
    throw new TypeError("capabilities 包含不受支持的能力");
  }
  assertPlainObject(input.modelMap, "modelMap");
  assertExactKeys(input.modelMap, capabilities, "modelMap");
  const modelMap = {};
  for (const routeId of capabilities) modelMap[routeId] = normalizeText(input.modelMap[routeId], `modelMap.${routeId}`, 120);
  const authoritative = Object.prototype.hasOwnProperty.call(input, "models") && Array.isArray(input.models);
  const models = normalizeModelRelayCatalog(input.models, {
    adapterId: compatibilityMode,
    legacyCapabilities: Object.fromEntries(capabilities.map((routeId) => [routeId, ["configured"]])),
    legacyModelMap: modelMap,
    authoritative
  });
  const target = normalizeBaseUrlSyntax(input.baseUrl, compatibilityMode);
  for (const routeId of capabilities) {
    const operation = modelRelayRouteOperation(routeId);
    const mapped = modelMap[routeId];
    const compatible = models.some(model => model.available && model.modality === MODEL_RELAY_ROUTE_DEFINITIONS.find(item => item.routeId === routeId).modality && model.operations.includes(operation)
      && (!mapped || model.upstreamModel === mapped));
    if (!compatible && !(authoritative && models.length === 0)) {
      throw new TypeError(`不支持声明能力 ${routeId}：请为对应模型配置匹配的操作协议`);
    }
  }
  for (const model of models) {
    const mode = model.adapterId || compatibilityMode;
    if (mode !== compatibilityMode) normalizeBaseUrlSyntax(input.baseUrl, mode);
  }
  // ApiMart is pinned above to one exact HTTPS origin, so proxy fake-IP DNS
  // responses cannot widen its SSRF surface and must not block configuration.
  if (!target.loopback && compatibilityMode !== "apimart" && !isIP(target.hostname)) {
    await assertPublicResolution(target.hostname, lookup);
  }
  return { id, displayName, compatibilityMode, baseUrl: target.baseUrl, enabled: input.enabled, capabilities, modelMap, models, modelCatalogAuthoritative: authoritative, apiKeyConfigured: input.apiKeyConfigured };
}

export const MODEL_RELAY_TEXT_ROUTE_IDS = Object.freeze([...TEXT_ROUTE_IDS]);
export const MODEL_RELAY_IMAGE_ROUTE_IDS = Object.freeze([...IMAGE_ROUTE_IDS]);
