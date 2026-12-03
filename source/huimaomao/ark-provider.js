import { arkRelayRouteForModel } from "./public/model-relay-route-definitions.js";

const DEFAULT_BASE_URL = "https://ark.cn-beijing.volces.com/api/v3";
const DEFAULT_TIMEOUT_MS = 120_000;
const SEEDREAM_55_MODEL = "doubao-seedream-5-5-261028";
const SEEDREAM_55_BACKGROUND_MODES = Object.freeze(["auto", "transparent", "opaque"]);

const IMAGE_MODEL_CAPABILITIES = Object.freeze({
  [SEEDREAM_55_MODEL]: Object.freeze({
    family: "seedream",
    label: "Seedream 5.5",
    maxReferenceImages: 10,
    resolutions: Object.freeze(["1K", "1.5K", "2K"]),
    defaultResolution: "2K",
    backgroundModes: SEEDREAM_55_BACKGROUND_MODES,
    layerDecomposition: true,
    maxDecompositionImages: 100,
    textRecognition: true,
    pixelRange: Object.freeze([921600, 4624220]),
    maxAspectRatio: 16,
    sequentialImages: false,
    webSearch: false,
    stream: false,
    outputFormats: Object.freeze(["jpeg", "png"])
  }),
  "doubao-seedream-5-0-pro-260628": Object.freeze({
    family: "seedream",
    label: "Seedream 5.0 Pro",
    maxReferenceImages: 10,
    resolutions: Object.freeze(["1K", "2K"]),
    sequentialImages: false,
    webSearch: false,
    stream: false,
    outputFormats: Object.freeze(["jpeg", "png"])
  }),
  "doubao-seedream-5-0-260128": Object.freeze({
    family: "seedream",
    label: "Seedream 5.0 Lite",
    maxReferenceImages: 14,
    resolutions: Object.freeze(["2K", "3K", "4K"]),
    sequentialImages: true,
    webSearch: true,
    stream: true,
    outputFormats: Object.freeze(["jpeg", "png"])
  }),
  "doubao-seedream-4-5-251128": Object.freeze({
    family: "seedream",
    label: "Seedream 4.5",
    maxReferenceImages: 14,
    resolutions: Object.freeze(["2K", "4K"]),
    sequentialImages: true,
    webSearch: false,
    stream: true,
    outputFormats: Object.freeze([])
  })
});

const VIDEO_MODES = Object.freeze([
  "text",
  "first_frame",
  "first_last_frame",
  "reference",
  "edit",
  "extend"
]);

const VIDEO_MODEL_CAPABILITIES = Object.freeze({
  "doubao-seedance-2-0-260128": videoCapabilities({
    label: "Seedance 2.0",
    resolutions: ["480p", "720p", "1080p", "4k"]
  }),
  "doubao-seedance-2-0-fast-260128": videoCapabilities({
    label: "Seedance 2.0 Fast",
    resolutions: ["480p", "720p"]
  }),
  "doubao-seedance-2-0-mini-260615": videoCapabilities({
    label: "Seedance 2.0 Mini",
    resolutions: ["480p", "720p"]
  })
});

const VIDEO_STATUSES = new Set([
  "queued",
  "running",
  "succeeded",
  "failed",
  "expired",
  "cancelled"
]);
const LIST_STATUSES = new Set([
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled"
]);
const TASK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const SENSITIVE_ERROR_CODES = new Set([
  "InputImageSensitiveContentDetected",
  "InputTextSensitiveContentDetected",
  "InputVideoSensitiveContentDetected",
  "InputAudioSensitiveContentDetected",
  "OutputImageSensitiveContentDetected",
  "OutputVideoSensitiveContentDetected"
]);

export const ARK_IMAGE_MODELS = IMAGE_MODEL_CAPABILITIES;
export const ARK_VIDEO_MODELS = VIDEO_MODEL_CAPABILITIES;

const SEEDREAM_RELAY_ORIGINS = Object.freeze({
  apimart: new Set(["https://api.apimart.ai"]),
  laozhang: new Set(["https://api.laozhang.ai", "https://api2.laozhang.ai"])
});
const SEEDREAM_APIMART_RATIO_MODELS = new Set(["seedream-5-0-lite", "seedream-4-5"]);
const SEEDREAM_APIMART_RATIOS = Object.freeze(["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "2:1", "1:2", "21:9", "9:21"]);
const SEEDREAM_APIMART_TASK = /^task_[A-Za-z0-9_-]{1,240}$/;

export class ArkProviderError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "ArkProviderError";
    this.statusCode = Number(options.statusCode) || 502;
    this.reason = cleanReason(options.reason) || "ark_provider_error";
    this.retryable = Boolean(options.retryable);
    this.expose = true;
    if (options.cause !== undefined) this.cause = options.cause;
  }
}

export function getArkModelCapabilities(model) {
  if (Object.hasOwn(IMAGE_MODEL_CAPABILITIES, model)) {
    return { kind: "image", model, ...cloneCapabilities(IMAGE_MODEL_CAPABILITIES[model]) };
  }
  if (Object.hasOwn(VIDEO_MODEL_CAPABILITIES, model)) {
    return { kind: "video", model, ...cloneCapabilities(VIDEO_MODEL_CAPABILITIES[model]) };
  }
  return null;
}

export function buildArkImageRequest(input = {}) {
  const capabilities = requireModel(IMAGE_MODEL_CAPABILITIES, input.model, "图片");
  const image = normalizeUrlList(input.images ?? input.image, "参考图");
  if (input.layerDecomposition === true) return buildArkLayerRequest(input, capabilities, image);
  if (input.layerLimit !== undefined || input.textRecognition === true) {
    invalid("最大输出数和富文本 OCR 仅适用于图层拆分");
  }
  const prompt = requiredText(input.prompt, "请输入图片提示词");

  if (image.length > capabilities.maxReferenceImages) {
    invalid(`该模型最多支持 ${capabilities.maxReferenceImages} 张参考图`);
  }

  const size = String(input.size || capabilities.defaultResolution || capabilities.resolutions[0]).trim();
  const pixelSize = size.match(/^(\d{3,5})x(\d{3,5})$/i);
  if (pixelSize) {
    const resolution = String(input.resolution || "").toUpperCase();
    const width = Number(pixelSize[1]);
    const height = Number(pixelSize[2]);
    if (!capabilities.resolutions.includes(resolution)) {
      invalid(`该模型不支持 ${resolution || size} 分辨率`);
    }
    if (capabilities.pixelRange) {
      const pixels = width * height;
      if (pixels < capabilities.pixelRange[0] || pixels > capabilities.pixelRange[1]
        || width / height > capabilities.maxAspectRatio || height / width > capabilities.maxAspectRatio) {
        invalid("图片尺寸或比例无效");
      }
    } else if (
      width < 1024
      || height < 1024
      || width > 8192
      || height > 8192
      || width / height > 3
      || height / width > 3
    ) {
      invalid("图片尺寸或比例无效");
    }
  } else if (!capabilities.resolutions.includes(size)) {
    invalid(`该模型不支持 ${size} 分辨率`);
  }

  const sequential = Boolean(
    input.sequential === true
    || input.sequentialImageGeneration === "auto"
  );
  const requestedImages = optionalInteger(
    input.maxImages ?? input.outputCount,
    "输出图片数量"
  ) ?? 1;

  if (sequential && !capabilities.sequentialImages) {
    invalid("该模型不支持组图生成");
  }
  if (!sequential && requestedImages !== 1) {
    invalid("单图模式的输出图片数量必须为 1");
  }
  if (sequential) {
    const maximum = 15 - image.length;
    if (requestedImages < 1 || requestedImages > maximum) {
      invalid(`参考图和输出图合计不能超过 15 张，本次最多生成 ${maximum} 张`);
    }
  }

  const webSearch = input.webSearch === true;
  if (webSearch && !capabilities.webSearch) {
    invalid("该模型不支持联网搜索");
  }

  const stream = input.stream === true;
  if (stream && !capabilities.stream) {
    invalid("该模型不支持流式输出");
  }

  const background = input.background;
  if (background !== undefined && !capabilities.backgroundModes?.includes(background)) {
    invalid("该模型不支持所选背景模式");
  }
  const outputFormat = background === "transparent"
    ? "png"
    : String(input.outputFormat || "").toLowerCase();
  if (background === "transparent" && input.outputFormat && String(input.outputFormat).toLowerCase() !== "png") {
    invalid("透明背景仅支持 PNG");
  }
  if (outputFormat && !capabilities.outputFormats.includes(outputFormat)) {
    invalid("该模型不支持所选图片格式");
  }

  const responseFormat = input.responseFormat || "url";
  if (!["url", "b64_json"].includes(responseFormat)) {
    invalid("图片返回格式无效");
  }

  const request = {
    model: input.model,
    prompt,
    size,
    response_format: responseFormat,
    watermark: input.watermark === true
  };
  if (image.length) request.image = image;
  if (capabilities.sequentialImages) {
    request.sequential_image_generation = sequential ? "auto" : "disabled";
    if (sequential) {
      request.sequential_image_generation_options = { max_images: requestedImages };
    }
  }
  if (webSearch) request.tools = [{ type: "web_search" }];
  if (stream) request.stream = true;
  if (outputFormat) request.output_format = outputFormat;
  if (background !== undefined) request.background = background;
  if (input.seed !== undefined && input.seed !== null && input.seed !== "") {
    request.seed = safeInteger(input.seed, "随机种子");
  }
  return request;
}

function buildArkLayerRequest(input, capabilities, image) {
  if (!capabilities.layerDecomposition) invalid("该模型不支持图层拆分");
  if (image.length !== 1) invalid("图层拆分需要且仅支持一张待拆分图片");
  if (input.background !== undefined || input.sequential === true || input.sequentialImageGeneration === "auto"
    || input.webSearch === true || input.stream === true || input.maxImages !== undefined && input.maxImages !== 1
    || input.outputCount !== undefined && input.outputCount !== 1) {
    invalid("图层拆分不支持生图背景、组图、联网或流式参数");
  }
  const size = String(input.size || input.resolution || "auto");
  if (size !== "auto" && !capabilities.resolutions.includes(size)) invalid("图层拆分分辨率无效");
  const maxImages = optionalInteger(input.layerLimit, "最大输出图片数") ?? 8;
  if (maxImages < 2 || maxImages > capabilities.maxDecompositionImages) invalid("图层拆分最大输出图片数必须在 2 至 100 之间");
  const responseFormat = input.responseFormat || "url";
  if (!["url", "b64_json"].includes(responseFormat)) invalid("图片返回格式无效");
  const outputFormat = String(input.outputFormat || "png").toLowerCase();
  if (!capabilities.outputFormats.includes(outputFormat)) invalid("图层拆分底图格式无效");
  const prompt = String(input.prompt ?? "").trim();
  return {
    model: input.model,
    image: image[0],
    ...(prompt ? { prompt } : {}),
    size,
    output_format: outputFormat,
    response_format: responseFormat,
    watermark: input.watermark === true,
    layer_decomposition: true,
    layer_decomposition_options: { max_images: maxImages, text_recognition: input.textRecognition === true }
  };
}

export async function submitSeedreamRelay({ connection, arkBody, resolution, ratio, fetchImpl = globalThis.fetch, signal }) {
  const config = seedreamRelayConnection(connection, arkBody?.model);
  const request = seedreamRelayBody(config, arkBody, resolution, ratio);
  const result = await requestSeedreamRelay(config, "/images/generations", { request, fetchImpl, signal });
  if (config.providerId === "laozhang") {
    return { taskId: null, status: "succeeded", response: normalizeSeedreamRelayImages(config, result, request.layer_decomposition_options) };
  }
  const taskId = result?.data?.[0]?.task_id;
  if (typeof taskId !== "string" || !SEEDREAM_APIMART_TASK.test(taskId)) {
    throw seedreamRelayError(config, "提交状态待核对，未收到有效任务编号", 502, "submit_unconfirmed");
  }
  return { taskId, status: "running" };
}

export async function querySeedreamRelay({ connection, taskId, arkBody, fetchImpl = globalThis.fetch, signal }) {
  const config = seedreamRelayConnection(connection, arkBody?.model);
  if (config.providerId !== "apimart" || typeof taskId !== "string" || !SEEDREAM_APIMART_TASK.test(taskId)) {
    throw seedreamRelayError(config, "该任务不支持此处异步查询", 422, "task_invalid");
  }
  const layerOptions = seedreamRelayLayerOptions(config, arkBody);
  const result = await requestSeedreamRelay(config, "/tasks/" + encodeURIComponent(taskId), { fetchImpl, signal });
  const task = result?.data;
  if (!task || task.id !== taskId) {
    throw seedreamRelayError(config, "任务查询返回了不同的任务编号", 502, "task_mismatch");
  }
  if (["pending", "submitted", "processing"].includes(task.status)) return { taskId, status: "running" };
  if (["failed", "cancelled"].includes(task.status)) {
    return { taskId, status: "failed", error: "ApiMart Seedream 任务未成功，可在调用记录核对详情" };
  }
  if (task.status !== "completed") {
    throw seedreamRelayError(config, "任务状态无法识别", 502, "task_invalid_status");
  }
  const groups = task.result?.images;
  if (!Array.isArray(groups) || (layerOptions && groups.length !== 1)) {
    throw seedreamRelayError(config, "任务完成但没有可识别的图片结果", 502, "result_invalid");
  }
  const data = groups.flatMap(group => {
    const urls = Array.isArray(group?.url) ? group.url : [group?.url];
    const layers = Array.isArray(group?.layers) && group.layers.length === urls.length ? group.layers : [];
    return urls.map((url, index) => ({
      ...(layerOptions ? { ...layers[index], z_index: layers[index]?.z_index ?? index } : {}),
      url,
      size: layers[index]?.size ?? group?.sizes?.[index]
    }));
  });
  return {
    taskId,
    status: "succeeded",
    response: normalizeSeedreamRelayImages(config, { data, created: task.completed, usage: task.result.usage }, layerOptions)
  };
}

function seedreamRelayConnection(connection, logicalModel) {
  const providerId = connection?.providerId;
  const config = { providerId, model: connection?.model };
  const route = arkRelayRouteForModel(logicalModel);
  const origins = Object.hasOwn(SEEDREAM_RELAY_ORIGINS, providerId) ? SEEDREAM_RELAY_ORIGINS[providerId] : null;
  if (!origins || route?.modality !== "image" || route.upstream[providerId] !== config.model
    || (connection.compatibilityMode && connection.compatibilityMode !== providerId)) {
    throw seedreamRelayError(config, "接入点协议与所选即梦模型不匹配", 422, "binding_invalid");
  }
  const base = normalizeBaseUrl(connection.baseUrl);
  const url = new URL(base);
  if (!origins.has(url.origin) || !["/", "/v1"].includes(url.pathname)) {
    throw seedreamRelayError(config, "接入点不是已登记的官方 API 地址", 422, "origin_invalid");
  }
  const apiKey = typeof connection.apiKey === "string" ? connection.apiKey.trim().replace(/^Bearer\s+/i, "") : "";
  if (!apiKey || /[\u0000-\u0020\u007f]/.test(apiKey)) {
    throw seedreamRelayError(config, "接入点未配置有效密钥", 503, "key_missing");
  }
  return { ...config, baseUrl: url.origin + "/v1", apiKey };
}

function seedreamRelayBody(config, body, requestedResolution, requestedRatio) {
  const isApiMart = config.providerId === "apimart";
  const refs = normalizeUrlList(body.image, "参考图");
  const layerOptions = seedreamRelayLayerOptions(config, body);
  const size = String(body.size || "");
  const resolution = String(requestedResolution || "").toUpperCase();
  const prompt = optionalText(body.prompt);
  const groupCount = body.sequential_image_generation === "auto" ? body.sequential_image_generation_options?.max_images : undefined;
  if (body.tools !== undefined || body.stream === true || body.seed !== undefined) {
    throw seedreamRelayError(config, "当前接入点未验证联网、流式或随机种子，请关闭对应设置后提交", 422, "features_unsupported");
  }
  if (layerOptions) {
    if (refs.length !== 1 || !["auto", "1K", "1.5K", "2K"].includes(size) || body.background !== undefined) {
      throw seedreamRelayError(config, "图层拆分要求一张参考图和有效档位，且不能指定背景", 422, "layers_invalid");
    }
  } else if (!prompt) {
    throw seedreamRelayError(config, "请输入图片提示词", 422, "prompt_required");
  }
  if (!isApiMart && body.model === "doubao-seedream-5-0-260128" && (resolution === "4K" || size === "4K")) {
    throw seedreamRelayError(config, "Seedream 5.0 Lite 支持 2K 和 3K，请选其中一个档位", 422, "resolution_unsupported");
  }
  const maxRefs = isApiMart && SEEDREAM_APIMART_RATIO_MODELS.has(config.model) ? 14 : 10;
  if (refs.length > maxRefs) {
    throw seedreamRelayError(config, "此接入点最多接受 " + maxRefs + " 张参考图", 422, "references_limit");
  }
  const request = {
    model: config.model,
    size,
    watermark: body.watermark === true,
    ...(prompt ? { prompt } : {}),
    ...(body.background ? { background: body.background } : {}),
    ...(body.output_format ? { output_format: body.output_format } : {}),
    ...(layerOptions ? { layer_decomposition: true, layer_decomposition_options: layerOptions } : {})
  };
  if (!isApiMart) {
    return {
      ...request,
      response_format: "url",
      ...(refs.length ? { image: refs.length === 1 ? refs[0] : refs } : {}),
      ...(groupCount ? { sequential_image_generation: "auto", sequential_image_generation_options: { max_images: groupCount } } : {})
    };
  }
  if (refs.length) request.image_urls = refs;
  if (!SEEDREAM_APIMART_RATIO_MODELS.has(config.model)) return request;
  if (config.model === "seedream-4-5" && groupCount > 1 && !refs.length) {
    throw seedreamRelayError(config, "Seedream 4.5 组图需要至少一张参考图", 422, "group_reference_required");
  }
  const supportedResolutions = config.model === "seedream-4-5" ? ["2K", "4K"] : ["2K", "3K", "4K"];
  request.resolution = supportedResolutions.includes(size) ? size : resolution;
  if (!supportedResolutions.includes(request.resolution)) {
    throw seedreamRelayError(config, "当前接入点不支持所选分辨率", 422, "resolution_unsupported");
  }
  request.size = apiMartSeedreamRatio(config, size, requestedRatio);
  if (groupCount) request.n = groupCount;
  return request;
}

function seedreamRelayLayerOptions(config, body) {
  if (body.layer_decomposition !== true) return undefined;
  const options = body.layer_decomposition_options;
  const maxImages = options?.max_images;
  if (body.model !== SEEDREAM_55_MODEL || !Number.isSafeInteger(maxImages) || maxImages < 2 || maxImages > 100) {
    throw seedreamRelayError(config, "图层拆分需要 Seedream 5.5，输出张数上限须为 2–100", 422, "layers_invalid");
  }
  return { max_images: maxImages, text_recognition: options.text_recognition === true };
}

function normalizeSeedreamRelayImages(config, result, layerOptions) {
  try {
    return normalizeImageResult(result, config.model, layerOptions, {
      allowMissingLayerPlacement: config.providerId === "apimart"
    });
  } catch (error) {
    if (!(error instanceof ArkProviderError)) throw error;
    throw seedreamRelayError(config, "生成已返回，但图片或图层数据无法核对，请先查看供应商调用记录",
      502, "result_invalid");
  }
}

function apiMartSeedreamRatio(config, size, requestedRatio) {
  const ratios = config.model === "seedream-4-5" ? SEEDREAM_APIMART_RATIOS : SEEDREAM_APIMART_RATIOS.slice(0, -1);
  if (ratios.includes(requestedRatio)) return requestedRatio;
  const pixels = size.match(/^(\d+)x(\d+)$/i);
  if (!pixels && !requestedRatio) return "1:1";
  if (pixels && !requestedRatio) {
    const realRatio = Number(pixels[1]) / Number(pixels[2]);
    const preset = ratios.find(value => {
      const [width, height] = value.split(":").map(Number);
      return Math.abs((width / height) / realRatio - 1) < 0.01;
    });
    if (preset) return preset;
  }
  throw seedreamRelayError(config, "当前接入点只支持预设画幅，请选择兼容的比例", 422, "ratio_unsupported");
}

async function requestSeedreamRelay(config, path, { request, fetchImpl, signal }) {
  const timeout = AbortSignal.timeout(config.providerId === "apimart" ? 30_000 : request?.layer_decomposition ? 320_000 : 270_000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response;
  let result;
  try {
    response = await fetchImpl(config.baseUrl + path, {
      method: request ? "POST" : "GET",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + config.apiKey,
        Accept: "application/json",
        ...(request ? { "Content-Type": "application/json" } : {})
      },
      ...(request ? { body: JSON.stringify(request) } : {}),
      signal: requestSignal
    });
    if (response.ok) result = await response.json();
  } catch {
    const status = requestSignal.aborted ? 504 : 502;
    throw seedreamRelayError(config, request ? "结果待确认，请先核对供应商调用记录" : "任务暂不可查询，可继续查询",
      status, request ? "submit_unconfirmed" : "query_unavailable");
  }
  if (!response.ok) {
    const status = response.status;
    if ([400, 413, 422].includes(status)) throw seedreamRelayError(config, "参数或素材被上游拒绝，请检查模型设置", 422, "input_rejected");
    if (status === 402) throw seedreamRelayError(config, "账户额度不足", 402, "balance_required");
    if ([401, 403].includes(status)) throw seedreamRelayError(config, "账户鉴权或模型权限未通过", 503, "access_rejected");
    if (status === 429) throw seedreamRelayError(config, "上游限流，请稍后再试", 429, "limited");
    throw seedreamRelayError(config, request ? "结果待确认，请先核对供应商调用记录" : "任务暂不可查询，可继续查询",
      status === 504 ? 504 : 502, request ? "submit_unconfirmed" : "query_unavailable");
  }
  if (!result || typeof result !== "object" || Array.isArray(result) || result.error
    || (config.providerId === "apimart" && result.code !== 200)) {
    throw seedreamRelayError(config, request ? "提交结果无法确认，请核对供应商调用记录" : "任务查询结果无法识别",
      502, request ? "submit_unconfirmed" : "query_invalid");
  }
  return result;
}

function seedreamRelayError(config, message, statusCode, reason) {
  const provider = config.providerId === "apimart" ? "ApiMart" : config.providerId === "laozhang" ? "LaoZhang" : "";
  return new ArkProviderError([provider, "Seedream", message].filter(Boolean).join(" "), {
    statusCode,
    reason: (provider ? config.providerId + "_" : "") + "seedream_" + reason
  });
}

export function buildArkVideoRequest(input = {}) {
  const capabilities = requireModel(VIDEO_MODEL_CAPABILITIES, input.model, "视频");
  const mode = String(input.mode || "text");
  if (!VIDEO_MODES.includes(mode)) invalid("视频生成模式无效");

  const prompt = optionalText(input.prompt);
  const images = normalizeMedia(input.images, "image");
  const videos = normalizeMedia(input.videos, "video");
  const audios = normalizeMedia(input.audios, "audio");
  validateVideoMediaSpecifications(images, videos, audios);

  if (images.length > capabilities.maxReferenceImages) {
    invalid(`最多支持 ${capabilities.maxReferenceImages} 张参考图`);
  }
  if (videos.length > capabilities.maxReferenceVideos) {
    invalid(`最多支持 ${capabilities.maxReferenceVideos} 段参考视频`);
  }
  if (audios.length > capabilities.maxReferenceAudios) {
    invalid(`最多支持 ${capabilities.maxReferenceAudios} 段参考音频`);
  }
  if (audios.length && !images.length && !videos.length) {
    invalid("参考音频不能作为唯一媒体输入");
  }
  if (!prompt && !images.length && !videos.length) {
    invalid("请输入提示词，或至少添加一张图片或一段视频");
  }

  validateVideoMode(mode, images, videos, audios);

  const resolution = String(input.resolution || capabilities.defaultResolution);
  if (!capabilities.resolutions.includes(resolution)) {
    invalid(`该模型不支持 ${resolution} 分辨率`);
  }
  const duration = input.duration === -1 || input.duration === "-1"
    ? -1
    : safeInteger(input.duration ?? capabilities.defaultDuration, "视频时长");
  if (duration !== -1 && (duration < capabilities.minDuration || duration > capabilities.maxDuration)) {
    invalid(`视频时长必须为 ${capabilities.minDuration}-${capabilities.maxDuration} 秒，或使用智能时长`);
  }

  const ratio = String(input.ratio || "adaptive");
  if (!capabilities.ratios.includes(ratio)) invalid("视频比例无效");

  const content = [];
  if (prompt) content.push({ type: "text", text: prompt });
  for (const item of images) {
    content.push({
      type: "image_url",
      image_url: { url: item.url },
      role: item.role
    });
  }
  for (const item of videos) {
    content.push({
      type: "video_url",
      video_url: { url: item.url },
      role: item.role
    });
  }
  for (const item of audios) {
    content.push({
      type: "audio_url",
      audio_url: { url: item.url },
      role: item.role
    });
  }

  const request = {
    model: input.model,
    content,
    resolution,
    ratio,
    duration,
    generate_audio: input.generateAudio !== false,
    return_last_frame: input.returnLastFrame === true,
    watermark: input.watermark === true
  };
  if (input.webSearch === true) {
    if (!capabilities.webSearch) invalid("该模型不支持联网搜索");
    request.tools = [{ type: "web_search" }];
  }
  if (input.callbackUrl) request.callback_url = safeHttpsUrl(input.callbackUrl, "回调地址");
  if (input.executionExpiresAfter !== undefined) {
    const expires = safeInteger(input.executionExpiresAfter, "任务过期时间");
    if (expires < 3600 || expires > 259200) {
      invalid("任务过期时间必须在 3600-259200 秒之间");
    }
    request.execution_expires_after = expires;
  }
  return request;
}

export function createArkProvider(options = {}) {
  const apiKey = String(options.apiKey || "").trim();
  if (!apiKey) invalidConfiguration("方舟 API Key 未配置");
  const baseUrl = normalizeBaseUrl(options.baseUrl || DEFAULT_BASE_URL);
  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== "function") invalidConfiguration("当前运行环境不支持 fetch");
  const timeoutMs = positiveInteger(options.timeoutMs, DEFAULT_TIMEOUT_MS);

  async function request(path, init = {}) {
    const controller = new AbortController();
    const callerSignal = init.signal;
    const onAbort = () => controller.abort(callerSignal?.reason);
    if (callerSignal) {
      if (callerSignal.aborted) onAbort();
      else callerSignal.addEventListener("abort", onAbort, { once: true });
    }
    const timeout = setTimeout(
      () => controller.abort(new DOMException("Request timed out", "TimeoutError")),
      timeoutMs
    );
    timeout.unref?.();
    try {
      let response;
      try {
        response = await fetchImpl(`${baseUrl}${path}`, {
          ...init,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: "application/json",
            ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
            ...init.headers
          },
          signal: controller.signal
        });
      } catch (error) {
        if (controller.signal.aborted) {
          throw new ArkProviderError("方舟服务响应超时，请稍后重试", {
            statusCode: 504,
            reason: "ark_timeout",
            retryable: true,
            cause: error
          });
        }
        throw new ArkProviderError("方舟服务暂不可用，请稍后重试", {
          statusCode: 502,
          reason: "ark_network_error",
          retryable: true,
          cause: error
        });
      }
      const payload = await readJson(response);
      if (!response.ok) throw mapArkError(response.status, payload);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new ArkProviderError("方舟服务返回了无法识别的数据", {
          statusCode: 502,
          reason: "ark_invalid_response",
          retryable: true
        });
      }
      return payload;
    } finally {
      clearTimeout(timeout);
      callerSignal?.removeEventListener?.("abort", onAbort);
    }
  }

  return Object.freeze({
    async generateImage(input, requestOptions = {}) {
      const body = buildArkImageRequest(input);
      const payload = await request("/images/generations", {
        method: "POST",
        body: JSON.stringify(body),
        signal: requestOptions.signal
      });
      return normalizeImageResult(payload, body.model, body.layer_decomposition_options);
    },

    async createVideoTask(input, requestOptions = {}) {
      const body = buildArkVideoRequest(input);
      const payload = await request("/contents/generations/tasks", {
        method: "POST",
        body: JSON.stringify(body),
        signal: requestOptions.signal
      });
      return normalizeCreatedVideoTask(payload, body.model);
    },

    async getVideoTask(taskId, requestOptions = {}) {
      const id = safeTaskId(taskId);
      const payload = await request(`/contents/generations/tasks/${encodeURIComponent(id)}`, {
        method: "GET",
        signal: requestOptions.signal
      });
      return normalizeVideoTask(payload);
    },

    async cancelVideoTask(taskId, requestOptions = {}) {
      const id = safeTaskId(taskId);
      const payload = await request(`/contents/generations/tasks/${encodeURIComponent(id)}`, {
        method: "DELETE",
        signal: requestOptions.signal
      });
      return normalizeCancellation(payload, id);
    },

    async listVideoTasks(filters = {}, requestOptions = {}) {
      const query = buildVideoTaskListQuery(filters);
      const payload = await request(`/contents/generations/tasks${query}`, {
        method: "GET",
        signal: requestOptions.signal
      });
      const items = Array.isArray(payload.items) ? payload.items.map(normalizeVideoTask) : [];
      return {
        items,
        total: Number.isInteger(payload.total) && payload.total >= 0
          ? payload.total
          : items.length
      };
    }
  });
}

export function buildVideoTaskListQuery(filters = {}) {
  const params = new URLSearchParams();
  const pageNum = optionalInteger(filters.pageNum ?? filters.page_num, "页码");
  const pageSize = optionalInteger(filters.pageSize ?? filters.page_size, "每页数量");
  if (pageNum !== undefined) {
    if (pageNum < 1 || pageNum > 500) invalid("页码必须在 1-500 之间");
    params.set("page_num", String(pageNum));
  }
  if (pageSize !== undefined) {
    if (pageSize < 1 || pageSize > 500) invalid("每页数量必须在 1-500 之间");
    params.set("page_size", String(pageSize));
  }
  if (filters.status) {
    const status = String(filters.status);
    if (!LIST_STATUSES.has(status)) invalid("任务状态筛选值无效");
    params.set("filter.status", status);
  }
  if (filters.model) {
    requireModel(VIDEO_MODEL_CAPABILITIES, String(filters.model), "视频");
    params.set("filter.model", String(filters.model));
  }
  const taskIds = filters.taskIds ?? filters.task_ids;
  if (taskIds !== undefined) {
    if (!Array.isArray(taskIds) || taskIds.length > 100) invalid("任务 ID 筛选值无效");
    for (const id of taskIds) params.append("filter.task_ids", safeTaskId(id));
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function mapArkError(status, payload) {
  const upstreamCode = cleanReason(payload?.error?.code || payload?.code);
  const sensitive = SENSITIVE_ERROR_CODES.has(upstreamCode);
  if (sensitive) {
    return new ArkProviderError("提交内容未通过方舟安全检查，请调整素材或提示词后重试", {
      statusCode: 422,
      reason: `ark_${upstreamCode}`,
      retryable: false
    });
  }
  if (status === 400 || status === 422) {
    return new ArkProviderError("方舟拒绝了本次生成参数，请检查模型和素材设置", {
      statusCode: 422,
      reason: upstreamCode ? `ark_${upstreamCode}` : `ark_http_${status}`,
      retryable: false
    });
  }
  if (status === 401 || status === 403) {
    return new ArkProviderError("方舟服务鉴权暂不可用，请联系管理员", {
      statusCode: 503,
      reason: `ark_http_${status}`,
      retryable: false
    });
  }
  if (status === 408 || status === 504) {
    return new ArkProviderError("方舟服务响应超时，请稍后重试", {
      statusCode: 504,
      reason: `ark_http_${status}`,
      retryable: true
    });
  }
  if (status === 413) {
    return new ArkProviderError("提交的素材超出方舟限制，请调整后重试", {
      statusCode: 413,
      reason: "ark_http_413",
      retryable: false
    });
  }
  if (status === 429) {
    return new ArkProviderError("方舟服务繁忙，请稍后重试", {
      statusCode: 429,
      reason: upstreamCode ? `ark_${upstreamCode}` : "ark_http_429",
      retryable: true
    });
  }
  return new ArkProviderError("方舟服务暂不可用，请稍后重试", {
    statusCode: 502,
    reason: Number.isInteger(status) ? `ark_http_${status}` : "ark_unknown_error",
    retryable: true
  });
}

function videoCapabilities({ label, resolutions }) {
  return Object.freeze({
    family: "seedance",
    label,
    modes: VIDEO_MODES,
    resolutions: Object.freeze(resolutions),
    defaultResolution: "720p",
    ratios: Object.freeze(["adaptive", "16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]),
    defaultDuration: 5,
    minDuration: 4,
    maxDuration: 15,
    intelligentDuration: true,
    maxReferenceImages: 9,
    maxReferenceVideos: 3,
    maxReferenceAudios: 3,
    generateAudio: true,
    returnLastFrame: true,
    webSearch: true,
    supportsSeed: false,
    supportsCameraFixed: false
  });
}

function cloneCapabilities(capabilities) {
  return Object.fromEntries(
    Object.entries(capabilities).map(([key, value]) => [
      key,
      Array.isArray(value) ? [...value] : value
    ])
  );
}

function requireModel(table, model, kindLabel) {
  const id = String(model || "");
  if (!Object.hasOwn(table, id)) invalid(`不支持的方舟${kindLabel}模型`);
  return table[id];
}

function normalizeUrlList(value, label) {
  if (value === undefined || value === null || value === "") return [];
  const values = Array.isArray(value) ? value : [value];
  return values.map((item, index) => {
    const url = typeof item === "string" ? item : item?.url;
    return safeHttpsUrl(url, `${label} ${index + 1}`);
  });
}

function normalizeMedia(value, kind) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) invalid("参考素材格式无效");
  const defaultRole = {
    image: "reference_image",
    video: "reference_video",
    audio: "reference_audio"
  }[kind];
  const allowedRoles = {
    image: new Set(["reference_image", "first_frame", "last_frame"]),
    video: new Set(["reference_video"]),
    audio: new Set(["reference_audio"])
  }[kind];
  return value.map((item, index) => {
    const source = typeof item === "string" ? { url: item } : item;
    const role = String(source?.role || defaultRole);
    if (!allowedRoles.has(role)) invalid(`参考${kindLabel(kind)} ${index + 1} 的用途无效`);
    return {
      url: safeHttpsUrl(source?.url, `参考${kindLabel(kind)} ${index + 1}`),
      role,
      bytes: optionalNonNegativeNumber(source?.bytes),
      width: optionalNonNegativeNumber(source?.width),
      height: optionalNonNegativeNumber(source?.height),
      durationMs: optionalNonNegativeNumber(source?.durationMs),
      fps: optionalNonNegativeNumber(source?.fps),
      mime: String(optionalSafeText(source?.mime) || "").toLowerCase()
    };
  });
}

function validateVideoMediaSpecifications(images, videos, audios) {
  const imageLimit = 30 * 1024 * 1024;
  const videoLimit = 200 * 1024 * 1024;
  const audioLimit = 15 * 1024 * 1024;
  for (const item of images) {
    if (item.bytes !== null && item.bytes >= imageLimit) invalid("单张参考图片必须小于 30MB");
    if (item.width !== null && (item.width < 300 || item.width > 6000)) {
      invalid("参考图片边长必须在 300-6000 像素之间");
    }
    if (item.height !== null && (item.height < 300 || item.height > 6000)) {
      invalid("参考图片边长必须在 300-6000 像素之间");
    }
    if (item.width && item.height) {
      const ratio = item.width / item.height;
      if (ratio < 0.4 || ratio > 2.5) invalid("参考图片宽高比必须在 0.4-2.5 之间");
    }
  }
  for (const item of videos) {
    if (item.bytes !== null && item.bytes >= videoLimit) invalid("单段参考视频必须小于 200MB");
    if (item.mime && !["video/mp4", "video/quicktime"].includes(item.mime)) {
      invalid("参考视频仅支持 MP4 或 MOV");
    }
    if (item.durationMs !== null && (item.durationMs < 2_000 || item.durationMs > 15_000)) {
      invalid("单段参考视频时长必须在 2-15 秒之间");
    }
    if (item.fps !== null && (item.fps < 24 || item.fps > 60)) {
      invalid("参考视频帧率必须在 24-60 FPS 之间");
    }
  }
  for (const item of audios) {
    if (item.bytes !== null && item.bytes >= audioLimit) invalid("单段参考音频必须小于 15MB");
    if (item.mime && !["audio/wav", "audio/x-wav", "audio/mpeg", "audio/mp3"].includes(item.mime)) {
      invalid("参考音频仅支持 WAV 或 MP3");
    }
    if (item.durationMs !== null && (item.durationMs < 2_000 || item.durationMs > 15_000)) {
      invalid("单段参考音频时长必须在 2-15 秒之间");
    }
  }
  const totalVideoDuration = videos.reduce((sum, item) => sum + (item.durationMs || 0), 0);
  const totalAudioDuration = audios.reduce((sum, item) => sum + (item.durationMs || 0), 0);
  if (totalVideoDuration > 15_000) invalid("参考视频总时长不能超过 15 秒");
  if (totalAudioDuration > 15_000) invalid("参考音频总时长不能超过 15 秒");
}

function validateVideoMode(mode, images, videos, audios) {
  const firstFrames = images.filter((item) => item.role === "first_frame");
  const lastFrames = images.filter((item) => item.role === "last_frame");
  if (firstFrames.length > 1 || lastFrames.length > 1) {
    invalid("首帧和尾帧均只能选择一张图片");
  }
  if (mode === "text" && (images.length || videos.length || audios.length)) {
    invalid("文生视频模式不能包含参考素材");
  }
  if (mode === "first_frame") {
    if (firstFrames.length !== 1 || lastFrames.length || images.length !== 1 || videos.length || audios.length) {
      invalid("首帧模式必须且只能指定首帧图片");
    }
  }
  if (mode === "first_last_frame") {
    if (firstFrames.length !== 1 || lastFrames.length !== 1) {
      invalid("首尾帧模式必须同时指定一张首帧和一张尾帧");
    }
    if (images.length !== 2 || videos.length || audios.length) {
      invalid("首尾帧模式不能混用其他参考素材");
    }
  }
  if (["edit", "extend"].includes(mode) && videos.length !== 1) {
    invalid(`${mode === "edit" ? "视频编辑" : "视频延展"}模式必须指定一段参考视频`);
  }
  if (mode === "reference" && !images.length && !videos.length) {
    invalid("多模态参考模式至少需要一张图片或一段视频");
  }
}

function normalizeImageResult(payload, requestedModel, layerOptions, { allowMissingLayerPlacement = false } = {}) {
  if (!Array.isArray(payload.data) || payload.data.length === 0) {
    throw new ArkProviderError("方舟图片响应中没有可用结果", {
      statusCode: 502,
      reason: "ark_image_result_missing",
      retryable: true
    });
  }
  const images = payload.data.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new ArkProviderError("方舟图片响应中包含无效结果", {
        statusCode: 502,
        reason: "ark_image_result_invalid",
        retryable: true
      });
    }
    const url = item.url ? safeResultUrl(item.url) : null;
    const base64 = typeof item.b64_json === "string" && item.b64_json
      ? item.b64_json
      : null;
    if (!url && !base64) {
      throw new ArkProviderError(`方舟图片结果 ${index + 1} 缺少图像数据`, {
        statusCode: 502,
        reason: "ark_image_data_missing",
        retryable: true
      });
    }
    return {
      url,
      base64,
      size: optionalSafeText(item.size),
      ...(layerOptions ? normalizeImageLayerMetadata(item, layerOptions.text_recognition, allowMissingLayerPlacement) : {})
    };
  });
  if (layerOptions) {
    images.sort((left, right) => left.zIndex - right.zIndex);
    if (images.length < 2 || images.length > layerOptions.max_images
      || images.some((image, index) => image.zIndex !== index)) {
      invalidLayerResult("方舟返回的底图或图层顺序不完整");
    }
  }
  return {
    model: optionalSafeText(payload.model) || requestedModel,
    created: safeTimestamp(payload.created),
    images,
    usage: normalizeUsage(payload.usage)
  };
}

function invalidLayerResult(message) {
  throw new ArkProviderError(message, { statusCode: 502, reason: "ark_image_layer_result_invalid" });
}

function normalizeImageLayerMetadata(item, includeOcr, allowMissingLayerPlacement) {
  const zIndex = item.z_index;
  if (!Number.isSafeInteger(zIndex) || zIndex < 0 || zIndex >= 100) {
    invalidLayerResult("方舟返回的图层顺序无效");
  }
  const boundingBox = normalizeLayerBox(item.bounding_box);
  if (zIndex > 0 && !boundingBox && !allowMissingLayerPlacement) invalidLayerResult("方舟返回的图层缺少有效位置");
  const textRecognition = includeOcr && zIndex > 0 ? normalizeLayerOcr(item.text_recognition) : null;
  return {
    layerRole: zIndex === 0 ? "base" : "layer",
    zIndex,
    ...(boundingBox ? { boundingBox } : {}),
    ...(typeof item.name === "string" ? { name: item.name } : {}),
    ...(typeof item.description === "string" ? { description: item.description } : {}),
    ...(textRecognition ? { textRecognition } : {})
  };
}

function normalizeLayerBox(box) {
  if (!box || typeof box !== "object") return null;
  const absolute = validLayerCoordinates(box.absolute) ? box.absolute : null;
  const normalized = validLayerCoordinates(box.normalized) && box.normalized.every(value => value <= 1000)
    ? box.normalized : null;
  if (!absolute && !normalized) return null;
  return { ...(absolute ? { absolute } : {}), ...(normalized ? { normalized } : {}) };
}

function validLayerCoordinates(value) {
  return Array.isArray(value) && value.length === 4
    && value.every(coordinate => Number.isSafeInteger(coordinate) && coordinate >= 0)
    && value[0] < value[2] && value[1] < value[3];
}

function normalizeLayerOcr(value) {
  if (!value || typeof value.text !== "string" || !Array.isArray(value.lines)) return null;
  const lines = value.lines.filter(line => Array.isArray(line?.runs)).map(line => {
    const boundingBox = normalizeLayerBox(line.bounding_box);
    const runs = line.runs.filter(run => typeof run?.text === "string").map(run => ({
      text: run.text,
      style: normalizeLayerTextStyle(run.style)
    }));
    return { ...(boundingBox ? { bounding_box: boundingBox } : {}), runs };
  });
  return { text: value.text, lines };
}

function normalizeLayerTextStyle(value) {
  const style = {};
  if (typeof value?.similar_font_family === "string") style.similar_font_family = value.similar_font_family;
  if (typeof value?.foreground_color === "string") style.foreground_color = value.foreground_color;
  for (const key of ["bold", "italic", "underline", "strikethrough", "shadow", "translucent"]) {
    if (typeof value?.[key] === "boolean") style[key] = value[key];
  }
  return style;
}

function normalizeCreatedVideoTask(payload, requestedModel) {
  const id = safeTaskId(payload.id);
  return {
    id,
    model: optionalSafeText(payload.model) || requestedModel,
    status: normalizeStatus(payload.status || "queued"),
    createdAt: safeTimestamp(payload.created_at)
  };
}

function normalizeVideoTask(payload) {
  const content = payload?.content && typeof payload.content === "object"
    ? payload.content
    : {};
  const errorCode = cleanReason(payload?.error?.code);
  return {
    id: safeTaskId(payload?.id),
    model: optionalSafeText(payload?.model),
    status: normalizeStatus(payload?.status),
    videoUrl: content.video_url ? safeResultUrl(content.video_url) : null,
    lastFrameUrl: content.last_frame_url ? safeResultUrl(content.last_frame_url) : null,
    createdAt: safeTimestamp(payload?.created_at),
    updatedAt: safeTimestamp(payload?.updated_at),
    duration: safeOptionalNumber(payload?.duration),
    ratio: optionalSafeText(payload?.ratio),
    resolution: optionalSafeText(payload?.resolution),
    generateAudio: typeof payload?.generate_audio === "boolean"
      ? payload.generate_audio
      : null,
    usage: normalizeUsage(payload?.usage),
    error: payload?.status === "failed"
      ? {
          code: errorCode || "ark_task_failed",
          message: SENSITIVE_ERROR_CODES.has(errorCode)
            ? "提交内容未通过方舟安全检查，请调整素材或提示词后重试"
            : "视频生成失败，请调整设置后重试"
        }
      : null
  };
}

function normalizeCancellation(payload, taskId) {
  return {
    id: optionalSafeText(payload?.id) || taskId,
    status: payload?.status ? normalizeStatus(payload.status) : "cancelled",
    cancelled: payload?.cancelled !== false
  };
}

function normalizeUsage(usage) {
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) return null;
  const allowed = [
    "generated_images",
    "input_images",
    "completion_tokens",
    "output_tokens",
    "total_tokens"
  ];
  const result = {};
  for (const key of allowed) {
    if (Number.isFinite(usage[key]) && usage[key] >= 0) result[key] = usage[key];
  }
  if (Number.isFinite(usage?.tool_usage?.web_search) && usage.tool_usage.web_search >= 0) {
    result.web_search = usage.tool_usage.web_search;
  }
  return Object.keys(result).length ? result : null;
}

async function readJson(response) {
  let text;
  try {
    text = await response.text();
  } catch (error) {
    throw new ArkProviderError("方舟服务返回读取失败", {
      statusCode: 502,
      reason: "ark_response_read_error",
      retryable: true,
      cause: error
    });
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ArkProviderError("方舟服务返回了无法识别的数据", {
      statusCode: 502,
      reason: "ark_invalid_json",
      retryable: true,
      cause: error
    });
  }
}

function normalizeBaseUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value));
  } catch {
    invalidConfiguration("方舟 API 地址无效");
  }
  if (parsed.protocol !== "https:" && !isLoopback(parsed.hostname)) {
    invalidConfiguration("方舟 API 地址必须使用 HTTPS");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    invalidConfiguration("方舟 API 地址不能包含凭据、查询或片段");
  }
  return parsed.href.replace(/\/+$/, "");
}

function safeHttpsUrl(value, label) {
  let parsed;
  try {
    parsed = new URL(String(value || ""));
  } catch {
    invalid(`${label}地址无效`);
  }
  if (parsed.protocol !== "https:") invalid(`${label}必须使用 HTTPS 地址`);
  if (parsed.username || parsed.password) invalid(`${label}地址不能包含凭据`);
  return parsed.href;
}

function safeResultUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || ""));
  } catch {
    throw new ArkProviderError("方舟结果地址无效", {
      statusCode: 502,
      reason: "ark_result_url_invalid",
      retryable: true
    });
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new ArkProviderError("方舟结果地址不安全", {
      statusCode: 502,
      reason: "ark_result_url_unsafe",
      retryable: true
    });
  }
  return parsed.href;
}

function safeTaskId(value) {
  const id = String(value || "");
  if (!TASK_ID_PATTERN.test(id)) invalid("视频任务 ID 无效");
  return id;
}

function requiredText(value, message) {
  const text = optionalText(value);
  if (!text) invalid(message);
  return text;
}

function optionalText(value) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") invalid("提示词格式无效");
  return value.trim();
}

function optionalSafeText(value) {
  if (typeof value !== "string") return null;
  return value.slice(0, 512);
}

function safeInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) invalid(`${label}必须为整数`);
  return number;
}

function optionalInteger(value, label) {
  if (value === undefined || value === null || value === "") return undefined;
  return safeInteger(value, label);
}

function positiveInteger(value, fallback) {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) invalidConfiguration("请求超时配置无效");
  return number;
}

function safeTimestamp(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function safeOptionalNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function optionalNonNegativeNumber(value) {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function normalizeStatus(value) {
  const status = String(value || "");
  return VIDEO_STATUSES.has(status) ? status : "unknown";
}

function cleanReason(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 96);
}

function kindLabel(kind) {
  return { image: "图片", video: "视频", audio: "音频" }[kind] || "素材";
}

function invalid(message) {
  throw new ArkProviderError(message, {
    statusCode: 422,
    reason: "ark_validation_error",
    retryable: false
  });
}

function invalidConfiguration(message) {
  throw new ArkProviderError(message, {
    statusCode: 500,
    reason: "ark_configuration_error",
    retryable: false
  });
}
