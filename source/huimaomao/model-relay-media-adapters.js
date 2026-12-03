// Protocol adapters only: callers own applied-connection selection and task ownership.
// No POST retries, polling loops, media downloads, or credentials in returned errors.
import { isIP } from "node:net";
import { FormData, fetch as relayFetch } from "undici";
import { selectModelRelayModel } from "./model-relay-protocols.js";

const JSON_LIMIT = 2 * 1024 * 1024;
const AUDIO_LIMIT = 25 * 1024 * 1024;
const VIDEO_PATHS = Object.freeze({
  apimart_video: "/v1/videos/generations",
  laozhang_sora: "/v1/videos",
  laozhang_seedance: "/seedance/api/v3/contents/generations/tasks"
});
const SEEDANCE_STANDARD = "doubao-seedance-2-0-260128";
const SEEDANCE_FAST = "doubao-seedance-2-0-fast-260128";
const SEEDANCE_MINI = "doubao-seedance-2-0-mini-260615";
const SEEDANCE_APIMART_MODELS = new Map([
  ["doubao-seedance-2.0", SEEDANCE_STANDARD], ["seedance-2.0", SEEDANCE_STANDARD],
  ["doubao-seedance-2.0-fast", SEEDANCE_FAST], ["seedance-2.0-fast", SEEDANCE_FAST],
  ["doubao-seedance-2.0-mini", SEEDANCE_MINI], ["seedance-2.0-mini", SEEDANCE_MINI]
]);
const SEEDANCE_MODELS = [SEEDANCE_STANDARD, SEEDANCE_FAST, SEEDANCE_MINI];

const APIMART_SEEDANCE_15_PROFILE = Object.freeze({
  durations: Object.freeze([4,5,6,7,8,9,10,11,12]),
  modes: Object.freeze(["text", "first_frame", "first_last_frame"]),
  resolutions: Object.freeze(["480p", "720p", "1080p"]),
  ratios: Object.freeze(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]),
  supportsAudio: true, defaultAudio: true, supportsReturnLastFrame: false, supportsWebSearch: false,
  sourceUrl: "https://apimart.ai/model/doubao-seedance-1-5-pro"
});
export function relayVideoInputProfile(operation, model) {
  return operation === "apimart_video" && ["seedance-1-5-pro", "doubao-seedance-1-5-pro"].includes(model)
    ? APIMART_SEEDANCE_15_PROFILE : null;
}

function fail(code, message, submissionUncertain = false) {
  const error = new Error(message);
  error.code = code;
  error.submissionUncertain = submissionUncertain;
  return error;
}

function text(value, name, max = 16000) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) {
    throw fail("RELAY_INVALID_INPUT", `${name} 无效`);
  }
  return value;
}

function oneOf(value, values, name) {
  if (!values.includes(value)) throw fail("RELAY_INVALID_INPUT", `${name} 不受支持`);
  return value;
}

function connectionOrigin(connection) {
  let url;
  try { url = new URL(connection?.baseUrl); } catch { throw fail("RELAY_INVALID_ENDPOINT", "媒体接入地址无效"); }
  const hosts = connection.compatibilityMode === "apimart" ? ["api.apimart.ai"]
    : connection.compatibilityMode === "laozhang" ? ["api.laozhang.ai", "api2.laozhang.ai"] : [];
  if (url.protocol !== "https:" || !hosts.includes(url.hostname) || url.port || url.username || url.password || url.search || url.hash || !["/", "/v1", "/v1/"].includes(url.pathname)) {
    throw fail("RELAY_INVALID_ENDPOINT", "媒体接入仅允许已登记的官方 HTTPS 地址");
  }
  if (typeof connection.apiKey !== "string" || !connection.apiKey.trim() || /[\r\n]/.test(connection.apiKey)) {
    throw fail("RELAY_KEY_REQUIRED", "接入点缺少有效凭据");
  }
  return url.origin;
}

function modelFor(connection, input) {
  const model = text(input?.model, "模型", 160);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(model)) throw fail("RELAY_INVALID_MODEL", "模型 ID 无效");
  const configured = connection.allowedModels ?? connection.models;
  if (!Array.isArray(configured) || !configured.some(item => (typeof item === "string" ? item : item?.upstreamModel) === model)) {
    throw fail("RELAY_MODEL_NOT_CONFIGURED", "模型尚未配置到该接入点");
  }
  return model;
}

function paid(options) {
  if (options.feeConfirmed !== true) throw fail("RELAY_FEE_CONFIRMATION_REQUIRED", "真实付费调用需要单独确认");
}

function videoOperation(connection, operation) {
  oneOf(operation, Object.keys(VIDEO_PATHS), "视频协议");
  if (!operation.startsWith(`${connection.compatibilityMode}_`)) throw fail("RELAY_INVALID_OPERATION", "视频协议与接入点不匹配");
  return operation;
}

function taskId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(value)) {
    throw fail("RELAY_INVALID_TASK", "上游任务 ID 无效");
  }
  return value;
}

// URLs are returned to the caller, never fetched here. Reject local/IP/credential URLs.
function mediaUrl(value, secret = "") {
  if (typeof value !== "string" || value.length > 8192 || (secret && value.includes(secret))) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port || isIP(url.hostname.replace(/^\[|\]$/g, "")) || !url.hostname.includes(".") || /\.(localhost|local|internal|test|invalid)$/i.test(url.hostname) || url.hostname.endsWith(".")) return undefined;
    if ([...url.searchParams.keys()].some(key => /^(authorization|api[_-]?key|access[_-]?token)$/i.test(key))) return undefined;
    return url.href;
  } catch { return undefined; }
}

function referenceFile(file, kind) {
  const bytes = file?.bytes;
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > AUDIO_LIMIT) throw fail("RELAY_INVALID_FILE", "上传文件为空或超过 25 MiB");
  const types = kind === "image" ? ["image/png", "image/jpeg", "image/webp"]
    : ["audio/mpeg", "audio/mp3", "audio/mp4", "audio/m4a", "audio/wav", "audio/x-wav", "audio/webm", "audio/ogg", "audio/flac", "video/mp4", "video/webm"];
  oneOf(file.contentType, types, "文件类型");
  const filename = file.filename || (kind === "image" ? "reference.png" : "audio.wav");
  if (!/^[\p{L}\p{N}_. -]{1,160}$/u.test(filename) || filename.startsWith(".")) throw fail("RELAY_INVALID_FILE", "上传文件名无效");
  return { blob: new Blob([bytes], { type: file.contentType }), filename };
}

async function readLimited(response, limit) {
  const announced = Number(response.headers.get("content-length"));
  if (announced > limit) { await response.body?.cancel(); throw fail("RELAY_RESPONSE_TOO_LARGE", "上游响应超过大小限制"); }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw fail("RELAY_RESPONSE_TOO_LARGE", "上游响应超过大小限制"); }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, size);
  } finally { reader.releaseLock(); }
}

async function request(connection, path, { method = "GET", body, binary = false, options = {} } = {}) {
  const origin = connectionOrigin(connection);
  const headers = { Authorization: `Bearer ${connection.apiKey}`, Accept: binary ? "audio/*, application/octet-stream" : "application/json" };
  if (body && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
    if (Buffer.byteLength(body) > JSON_LIMIT) throw fail("RELAY_INVALID_INPUT", "请求内容超过大小限制");
  }
  const timeoutMs = Math.min(120000, Math.max(1, Number(options.timeoutMs) || 60000));
  const controller = new AbortController();
  let timer;
  const onAbort = () => controller.abort();
  if (options.signal?.aborted) throw fail("RELAY_ABORTED", "请求已取消");
  options.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([
      (async () => {
        const response = await (options.fetch || relayFetch)(origin + path, { method, headers, body, signal: controller.signal, redirect: "error" });
        if (!response.ok) {
          await response.body?.cancel();
          const error = fail("RELAY_UPSTREAM_HTTP", `上游请求失败（HTTP ${Number(response.status) || 0}）`, method === "POST" && response.status >= 500);
          error.status = Number(response.status) || 502;
          throw error;
        }
        const bytes = await readLimited(response, binary ? AUDIO_LIMIT : JSON_LIMIT);
        const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        if (binary) {
          if (!bytes.length || !["audio/mpeg", "audio/mp3", "audio/ogg", "audio/opus", "audio/wav", "audio/x-wav", "audio/flac", "audio/aac", "audio/mp4", "audio/pcm", "application/octet-stream"].includes(contentType)) {
            throw fail("RELAY_INVALID_RESPONSE", "上游没有返回有效音频");
          }
          return { bytes, contentType };
        }
        try { return JSON.parse(bytes.toString("utf8")); } catch { throw fail("RELAY_INVALID_RESPONSE", "上游返回了无效 JSON"); }
      })(),
      new Promise((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(fail("RELAY_TIMEOUT", method === "POST" ? "提交超时，结果不确定；请核查上游记录，勿重复提交" : "任务查询超时", method === "POST")); }, timeoutMs);
      })
    ]);
  } catch (error) {
    if (error?.code?.startsWith("RELAY_")) {
      if (method === "POST" && !["RELAY_UPSTREAM_HTTP"].includes(error.code)) error.submissionUncertain = true;
      throw error;
    }
    throw fail("RELAY_NETWORK_ERROR", method === "POST" ? "提交连接中断，结果不确定；请核查上游记录，勿重复提交" : "上游任务查询失败", method === "POST");
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

function normalizeVideo(raw, connection, expectedId) {
  if (raw?.code !== undefined && ![0, 200].includes(raw.code)) throw fail("RELAY_INVALID_RESPONSE", "上游视频请求未成功");
  const data = Array.isArray(raw?.data) ? raw.data[0] : raw?.data || raw;
  const id = taskId(data?.task_id || data?.id || expectedId);
  if (expectedId && id !== expectedId) throw fail("RELAY_TASK_MISMATCH", "上游返回任务与查询不一致");
  const statuses = { pending: "queued", submitted: "queued", queued: "queued", processing: "running", in_progress: "running", running: "running", completed: "succeeded", succeeded: "succeeded", failed: "failed", error: "failed", cancelled: "cancelled", canceled: "cancelled", expired: "expired" };
  const status = statuses[data?.status] || (expectedId ? "unknown" : "queued");
  const result = { taskId: id, status };
  if (Number.isFinite(data?.progress)) result.progress = Math.max(0, Math.min(100, data.progress));
  const video = data?.result?.videos?.[0];
  const candidate = data?.content?.video_url || data?.result_url || data?.url || (Array.isArray(video?.url) ? video.url[0] : video?.url);
  if (candidate) {
    result.url = mediaUrl(candidate, connection.apiKey);
    if (!result.url) throw fail("RELAY_UNSAFE_MEDIA_URL", "上游返回了不安全的媒体地址");
  }
  return result;
}

function seedanceContent(input, secret) {
  const content = input.content ?? [{ type: "text", text: text(input.prompt, "提示词") }];
  if (!Array.isArray(content) || !content.length || content.length > 16) throw fail("RELAY_INVALID_INPUT", "Seedance 内容无效");
  const normalized = content.map(item => {
    if (item?.type === "text") return { type: "text", text: text(item.text, "提示词") };
    oneOf(item?.type, ["image_url", "video_url", "audio_url"], "素材类型");
    const url = mediaUrl(item[item.type]?.url, secret);
    if (!url) throw fail("RELAY_INVALID_INPUT", "参考素材地址无效");
    const entry = { type: item.type, [item.type]: { url } };
    if (item.role !== undefined) entry.role = oneOf(item.role, ["first_frame", "last_frame", "reference_image", "reference_video", "reference_audio"], "素材用途");
    return entry;
  });
  if (normalized.some(item => item.type === "audio_url") && !normalized.some(item => ["image_url", "video_url"].includes(item.type))) throw fail("RELAY_INVALID_INPUT", "音频参考需同时提供图片或视频");
  return normalized;
}

function seedanceRelayTarget(connection = {}) {
  const { providerId, model, apiKey } = connection;
  const isApiMart = providerId === "apimart";
  const logicalModel = isApiMart
    ? SEEDANCE_APIMART_MODELS.get(model)
    : providerId === "laozhang" && SEEDANCE_MODELS.includes(model) ? model : null;
  if (!logicalModel) throw fail("RELAY_MODEL_NOT_CONFIGURED", "该接入点未登记对应的 Seedance 型号");
  let url;
  try { url = new URL(connection.baseUrl); } catch { throw fail("RELAY_INVALID_ENDPOINT", "视频接入地址无效"); }
  if (!isApiMart && ["/seedance/api/v3", "/seedance/api/v3/"].includes(url.pathname)) url.pathname = "/";
  if (typeof apiKey !== "string" || /\s|[\u0000-\u001f\u007f]/u.test(apiKey)) throw fail("RELAY_KEY_REQUIRED", "视频接入点缺少有效凭据");
  const endpoint = { ...connection, baseUrl: url.href, compatibilityMode: providerId };
  connectionOrigin(endpoint);
  return { endpoint, logicalModel, isApiMart, path: VIDEO_PATHS[isApiMart ? "apimart_video" : "laozhang_seedance"] };
}

function seedanceRelayBody(arkBody, { endpoint, logicalModel, isApiMart }, mode) {
  if (arkBody?.model !== logicalModel) throw fail("RELAY_INVALID_MODEL", "中转型号与所选 Seedance 用途不一致");
  if (isApiMart && ["edit", "extend"].includes(mode)) {
    throw fail("RELAY_INVALID_INPUT", "ApiMart Seedance 2.0 暂不支持当前视频编辑或延展模式");
  }
  const resolutions = logicalModel === SEEDANCE_STANDARD ? ["480p", "720p", "1080p", "4k"] : ["480p", "720p"];
  const resolution = oneOf(arkBody.resolution, resolutions, "视频分辨率");
  const ratio = oneOf(arkBody.ratio, ["adaptive", "16:9", "9:16", "1:1", "4:3", "3:4", "21:9"], "视频比例");
  const duration = arkBody.duration;
  if (!Number.isInteger(duration) || ((duration < 4 || duration > 15) && (isApiMart || duration !== -1))) {
    throw fail("RELAY_INVALID_INPUT", isApiMart ? "ApiMart Seedance 视频时长需为 4–15 秒" : "老张 Seedance 视频时长需为 4–15 秒或自动");
  }
  const content = seedanceContent(arkBody, endpoint.apiKey);
  const generateAudio = oneOf(arkBody.generate_audio, [true, false], "生成音频");
  const returnLastFrame = oneOf(arkBody.return_last_frame, [true, false], "返回尾帧");
  const model = endpoint.model;
  const shared = { model, duration, resolution, generate_audio: generateAudio, return_last_frame: returnLastFrame };
  const tools = arkBody.tools;
  if (tools !== undefined && (!isApiMart || !Array.isArray(tools) || tools.length !== 1 || tools[0]?.type !== "web_search")) {
    throw fail("RELAY_INVALID_INPUT", "当前 Seedance 接入点不支持所选联网工具");
  }
  if (!isApiMart) return { ...shared, content, ratio, watermark: arkBody.watermark === true };
  if (arkBody.watermark === true) throw fail("RELAY_INVALID_INPUT", "ApiMart Seedance 不支持设置水印");
  const prompts = [];
  const images = [];
  const videoUrls = [];
  const audioUrls = [];
  for (const item of content) {
    if (item.type === "text") {
      prompts.push(item.text);
      continue;
    }
    const url = item[item.type].url;
    if (item.type === "image_url") images.push({ url, role: oneOf(item.role, ["first_frame", "last_frame", "reference_image"], "参考图片用途") });
    if (item.type === "video_url") {
      oneOf(item.role, ["reference_video"], "参考视频用途");
      videoUrls.push(url);
    }
    if (item.type === "audio_url") {
      oneOf(item.role, ["reference_audio"], "参考音频用途");
      audioUrls.push(url);
    }
  }
  if (prompts.length > 1 || images.length > 9 || videoUrls.length > 3 || audioUrls.length > 3) {
    throw fail("RELAY_INVALID_INPUT", "ApiMart Seedance 的提示词或参考素材数量超出限制");
  }
  const prompt = prompts.length ? text(prompts[0], "提示词", logicalModel === SEEDANCE_MINI ? 12000 : 4000) : "";
  const frames = images.filter(({ role }) => role !== "reference_image");
  const validFrames = frames.length === 1 ? frames[0].role === "first_frame"
    : frames.length === 2 && new Set(frames.map(({ role }) => role)).size === 2;
  if (frames.length && (!validFrames || frames.length !== images.length || videoUrls.length || audioUrls.length)) {
    throw fail("RELAY_INVALID_INPUT", "ApiMart Seedance 首尾帧模式不能混用其他参考素材");
  }
  return {
    ...shared,
    size: ratio,
    ...(prompt ? { prompt } : {}),
    ...(frames.length ? { image_with_roles: frames } : images.length ? { image_urls: images.map(({ url }) => url) } : {}),
    ...(videoUrls.length ? { video_urls: videoUrls } : {}),
    ...(audioUrls.length ? { audio_urls: audioUrls } : {}),
    ...(tools ? { tools: [{ type: "web_search" }] } : {})
  };
}

function seedanceRelayFailure(error, submission, responseReceived) {
  const code = error?.code;
  const status = Number(error?.status);
  const upstreamHttp = code === "RELAY_UPSTREAM_HTTP" && Number.isInteger(status) && status >= 400 && status <= 599;
  const uncertain = submission && (error?.submissionUncertain === true || responseReceived);
  const inputError = ["RELAY_INVALID_INPUT", "RELAY_INVALID_MODEL", "RELAY_INVALID_TASK"].includes(code);
  const retryable = submission ? uncertain : upstreamHttp ? status === 429 || status >= 500 : ["RELAY_TIMEOUT", "RELAY_NETWORK_ERROR"].includes(code);
  const localStatus = ["RELAY_INVALID_ENDPOINT", "RELAY_KEY_REQUIRED", "RELAY_MODEL_NOT_CONFIGURED"].includes(code) ? 409 : 502;
  return Object.assign(error, {
    statusCode: upstreamHttp ? status : inputError && !responseReceived ? 422 : localStatus,
    reason: code,
    retryable,
    submissionUncertain: uncertain
  });
}

/** Uses an applied/pinned connection; the business entry point owns the generation authorization. */
export async function submitSeedanceRelay({ connection, arkBody, mode, fetchImpl = globalThis.fetch, signal }) {
  let responseReceived = false;
  try {
    const target = seedanceRelayTarget(connection);
    const body = seedanceRelayBody(arkBody, target, mode);
    const raw = await request(target.endpoint, target.path, { method: "POST", body, options: { fetch: fetchImpl, signal } });
    responseReceived = true;
    const { taskId: id, status } = normalizeVideo(raw, target.endpoint);
    if (id.length > 180 || id.includes(target.endpoint.apiKey)) throw fail("RELAY_INVALID_RESPONSE", "上游返回了无效的任务标识");
    return { id, status: status === "succeeded" ? "running" : status };
  } catch (error) {
    throw seedanceRelayFailure(error, true, responseReceived);
  }
}

/** Polls only. No cancellation contract is published for these relay endpoints. */
export async function querySeedanceRelay({ connection, taskId: id, fetchImpl = globalThis.fetch, signal }) {
  try {
    const { endpoint, isApiMart, path } = seedanceRelayTarget(connection);
    const safeId = taskId(id);
    if (safeId.length > 180 || safeId.includes(endpoint.apiKey)) throw fail("RELAY_INVALID_TASK", "上游任务 ID 无效");
    const raw = await request(endpoint, `${isApiMart ? "/v1/tasks" : path}/${safeId}`, { options: { fetch: fetchImpl, signal } });
    const data = isApiMart ? raw?.data : raw;
    if (data?.id !== safeId && data?.task_id !== safeId) throw fail("RELAY_TASK_MISMATCH", "上游返回任务与查询不一致");
    const { status, url } = normalizeVideo(raw, endpoint, safeId);
    const frame = isApiMart ? data?.result?.last_frame_url : data?.content?.last_frame_url;
    const usage = Object.fromEntries(["completion_tokens", "total_tokens"]
      .filter(key => Number.isSafeInteger(data?.usage?.[key]) && data.usage[key] >= 0)
      .map(key => [key, data.usage[key]]));
    return {
      id: safeId,
      status,
      videoUrl: url || null,
      lastFrameUrl: mediaUrl(frame, endpoint.apiKey) || null,
      usage: Object.keys(usage).length ? usage : null,
      error: status === "failed" ? { code: "relay_video_failed", message: "视频生成失败，请调整设置后重试" } : null
    };
  } catch (error) {
    throw seedanceRelayFailure(error, false, false);
  }
}

/** operation must be explicitly persisted per model; never infer it from model names. */
export function buildRelayVideoRequest(connection, input) {
  connectionOrigin(connection);
  const model = modelFor(connection, input);
  const operation = videoOperation(connection, input.operation);
  const profile = relayVideoInputProfile(operation, model);
  let body;
  if (operation === "laozhang_sora") {
    if (input.duration !== undefined || input.content !== undefined || input.image_urls !== undefined) throw fail("RELAY_INVALID_INPUT", "Sora 官方协议请使用 seconds 和 input_reference 字段");
    if (!["Sora2Official", "GPTImage2 Enterprise"].includes(connection.accountGroup) || !["pay-per-use", "pay-as-you-go", "pay-per-token"].includes(connection.billingMode)) throw fail("RELAY_GROUP_REQUIRED", "Sora 需要已配置的官方分组与按量计费模式");
    oneOf(model, ["sora-2", "sora-2-pro"], "Sora 模型");
    body = new FormData();
    body.set("model", model);
    body.set("prompt", text(input.prompt, "提示词"));
    if (input.seconds !== undefined) body.set("seconds", String(oneOf(Number(input.seconds), [4, 8, 12], "视频时长")));
    if (input.size !== undefined) body.set("size", oneOf(input.size, model === "sora-2" ? ["720x1280", "1280x720"] : ["720x1280", "1280x720", "1024x1792", "1792x1024"], "视频尺寸"));
    if (input.input_reference) { const file = referenceFile(input.input_reference, "image"); body.set("input_reference", file.blob, file.filename); }
  } else if (operation === "laozhang_seedance") {
    if (connection.accountGroup !== "SeeDance2") throw fail("RELAY_GROUP_REQUIRED", "Seedance 需要已配置的 SeeDance2 分组");
    oneOf(model, ["doubao-seedance-2-0-fast-260128", "doubao-seedance-2-0-260128"], "Seedance 模型");
    body = { model, content: seedanceContent(input) };
    if (input.ratio !== undefined) body.ratio = oneOf(input.ratio, ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9", "adaptive"], "视频比例");
    if (input.duration !== undefined) body.duration = oneOf(input.duration, [-1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], "视频时长");
    if (input.resolution !== undefined) body.resolution = oneOf(input.resolution, model.includes("fast") ? ["480p", "720p"] : ["480p", "720p", "1080p"], "视频分辨率");
    for (const key of ["watermark", "generate_audio", "return_last_frame"]) if (input[key] !== undefined) body[key] = oneOf(input[key], [true, false], key);
  } else {
    if (input.content !== undefined || input.input_reference !== undefined || input.seconds !== undefined) throw fail("RELAY_INVALID_INPUT", "ApiMart 视频协议请使用 duration 和 image_urls 字段");
    body = { model, prompt: text(input.prompt, "提示词") };
    if (input.duration !== undefined) {
      if (!Number.isInteger(input.duration) || (profile ? !profile.durations.includes(input.duration) : input.duration < 1 || input.duration > 120)) throw fail("RELAY_INVALID_INPUT", profile ? "Seedance 1.5 Pro 时长需为 4–12 秒的整数" : "视频时长无效");
      body.duration = input.duration;
    }
    if (input.aspect_ratio !== undefined) body.aspect_ratio = oneOf(input.aspect_ratio, ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"], "视频比例");
    if (input.resolution !== undefined) body.resolution = oneOf(input.resolution, profile?.resolutions || ["480p", "720p", "1080p", "4k"], "视频分辨率");
    if (profile && ["generate_audio", "return_last_frame", "web_search"].some(key => input[key] !== undefined)) throw fail("RELAY_INVALID_INPUT", "当前模型不支持该视频字段，请使用已登记的音频与参考图参数");
    if (profile?.supportsAudio) body.audio = input.audio === undefined ? profile.defaultAudio : oneOf(input.audio, [true, false], "视频音频");
    else if (input.audio !== undefined) throw fail("RELAY_INVALID_INPUT", "当前视频模型没有登记音频开关");
    if (input.image_urls !== undefined) {
      if (!Array.isArray(input.image_urls) || input.image_urls.length < 1 || input.image_urls.length > (profile ? 2 : 1)) throw fail("RELAY_INVALID_INPUT", profile ? "视频参考图需提供一张首帧，或按首帧、尾帧顺序提供两张图片" : "视频参考图需提供一个 HTTPS 图片地址");
      body.image_urls = input.image_urls.map(value => {
        const url = mediaUrl(value, connection.apiKey);
        if (!url) throw fail("RELAY_INVALID_INPUT", "视频参考图地址无效");
        return url;
      });
    }
  }
  return { path: VIDEO_PATHS[operation], body };
}

export async function submitRelayVideo(connection, input, options = {}) {
  paid(options);
  const prepared = buildRelayVideoRequest(connection, input);
  const response = await request(connection, prepared.path, { method: "POST", body: prepared.body, options });
  try { return normalizeVideo(response, connection); } catch (error) { error.submissionUncertain = true; throw error; }
}

/** Caller must bind taskId to this exact connection and operation before invoking. */
export async function queryRelayVideo(connection, id, options = {}) {
  const operation = videoOperation(connection, options.operation);
  const safeId = taskId(id);
  const path = operation === "apimart_video" ? "/v1/tasks" : VIDEO_PATHS[operation];
  return normalizeVideo(await request(connection, `${path}/${safeId}`, { options }), connection, safeId);
}

function audioModel(connection, input) {
  connectionOrigin(connection);
  if (connection.compatibilityMode === "laozhang" && connection.audioEndpointConfirmed !== true) throw fail("RELAY_AUDIO_ENDPOINT_UNCONFIRMED", "该账号的音频模型接口尚未确认");
  return modelFor(connection, input);
}

export function buildRelaySpeechRequest(connection, input) {
  const body = { model: audioModel(connection, input), input: text(input.input, "语音文本", 4096), voice: text(input.voice, "音色", 100) };
  if (input.response_format !== undefined) body.response_format = oneOf(input.response_format, ["mp3", "opus", "aac", "flac", "wav", "pcm"], "音频格式");
  if (input.speed !== undefined) {
    if (typeof input.speed !== "number" || !Number.isFinite(input.speed) || input.speed < 0.25 || input.speed > 4) throw fail("RELAY_INVALID_INPUT", "语速无效");
    body.speed = input.speed;
  }
  return {path:"/v1/audio/speech",body};
}

export async function synthesizeRelaySpeech(connection, input, options = {}) {
  paid(options);
  const prepared=buildRelaySpeechRequest(connection,input);
  return request(connection, prepared.path, { method: "POST", body:prepared.body, binary: true, options });
}

export async function transcribeRelaySpeech(connection, input, options = {}) {
  paid(options);
  const model = audioModel(connection, input);
  const file = referenceFile(input.file, "audio");
  const body = new FormData();
  body.set("model", model);
  body.set("file", file.blob, file.filename);
  body.set("response_format", "json");
  if (input.response_format !== undefined) oneOf(input.response_format, ["json"], "转录格式");
  if (input.language !== undefined) {
    if (!/^[a-z]{2}$/.test(input.language)) throw fail("RELAY_INVALID_INPUT", "转录语言无效");
    body.set("language", input.language);
  }
  if (input.prompt !== undefined) body.set("prompt", text(input.prompt, "转录提示词", 4096));
  const result = await request(connection, "/v1/audio/transcriptions", { method: "POST", body, options });
  if (typeof result?.text !== "string" || result.text.includes(connection.apiKey)) throw fail("RELAY_INVALID_RESPONSE", "上游转录响应无效", true);
  return { text: result.text };
}

/** Shared HTTP contract for admin and opt-in video workflow calls. */
export function prepareRelayMediaRequest(connectionId, body = {}, expectedOperation = "") {
  if (body.feeConfirmed !== true || body.confirmation !== `${connectionId}/${body.model}/${body.operation}/1`) {
    throw fail("RELAY_FEE_CONFIRMATION_REQUIRED", "单次真实调用需要明确确认接入点、模型、操作与费用");
  }
  if (expectedOperation && body.operation !== expectedOperation) throw fail("RELAY_INVALID_OPERATION", "此业务入口不支持该操作");
  if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 1) throw fail("RELAY_INVALID_INPUT", "必须选择已应用的接入点修订");
  const input = body.input && typeof body.input === "object" && !Array.isArray(body.input) ? {...body.input} : {};
  for (const name of ["file", "input_reference"]) if (input[name]) {
    const file = input[name];
    if (typeof file.base64 !== "string" || file.base64.length > 34*1024*1024 || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.base64)) throw fail("RELAY_INVALID_FILE", "上传文件编码无效或过大");
    const bytes = Buffer.from(file.base64, "base64");
    if (bytes.toString("base64") !== file.base64 || !bytes.length || bytes.length > AUDIO_LIMIT) throw fail("RELAY_INVALID_FILE", "上传文件编码无效或超过25 MiB");
    input[name] = {bytes,filename:file.filename,contentType:file.contentType};
  }
  return {requestId:body.requestId,connectionId,expectedRevision:body.expectedRevision,operation:body.operation,model:body.model,input};
}

/** Shared operation entry point. Snapshot and request ID are bound before any POST. */
export async function executeRelayMediaOperation(store, request, {actor = "system", fetch, feeConfirmed = false, callLogger = null, persistResult = null} = {}) {
  paid({feeConfirmed});
  const binding = await store.beginMediaOperation(request, {actor});
  let result;
  try {
    const connection = await store.resolveConnectionRevision(binding.providerId, binding.providerRevision, binding.connectionId);
    const selected = selectModelRelayModel(connection, binding.operation, binding.model);
    const input = {...request.input, model:binding.model};
    const options = {fetch, feeConfirmed:true};
    const perform = async () => {
    if (binding.operation === "video_generation") {
      return await submitRelayVideo(selected, {...input, operation:selected.selectedModel.constraints.videoOperation}, options);
    } else if (binding.operation === "speech_synthesis") return await synthesizeRelaySpeech(selected, input, options);
    else return await transcribeRelaySpeech(selected, input, options);
    };
    result = await (callLogger ? callLogger.call({...connection,model:binding.model},{phase:binding.operation==='video_generation'?'submit':'invoke',taskId:binding.taskId,operation:binding.operation},perform) : perform());
    // Synchronous audio bytes must survive a later local receipt failure.
    if (persistResult) await persistResult({...result,operationTaskId:binding.taskId});
    await store.finishMediaOperation(binding.taskId, {status:result.status || "succeeded",upstreamTaskId:result.taskId || ""}, {actor});
    return {...result, operationTaskId:binding.taskId};
  } catch(error) {
    // Once the paid call returned, a local receipt failure cannot authorize a new POST.
    if (result) error.submissionUncertain = true;
    await store.finishMediaOperation(binding.taskId, {status:error.submissionUncertain ? "submission_uncertain" : "failed",code:error.code,submissionUncertain:error.submissionUncertain,
      ...(result?.taskId ? {upstreamTaskId:result.taskId} : {})}, {actor});
    error.operationTaskId = binding.taskId;
    throw error;
  }
}

export async function queryRelayMediaOperation(store, taskId, options = {}) {
  const operation = await store.getMediaOperation(taskId);
  if (!operation) throw fail("RELAY_TASK_NOT_FOUND", "媒体操作记录不存在");
  if (operation.operation !== "video_generation" || !operation.upstreamTaskId) return operation;
  const connection = await store.resolveConnectionRevision(operation.providerId, operation.providerRevision, operation.connectionId);
  if (!connection) throw fail("RELAY_TASK_CONNECTION_MISSING", "历史任务接入点不存在");
  const selected = selectModelRelayModel(connection, operation.operation, operation.model);
  const perform = () => queryRelayVideo(selected, operation.upstreamTaskId, {...options,operation:selected.selectedModel.constraints.videoOperation});
  const result = await (options.callLogger ? options.callLogger.call({...connection,model:operation.model},{phase:"poll",taskId,operation:operation.operation},perform) : perform());
  return {...result,operationTaskId:taskId,providerId:operation.providerId,providerRevision:operation.providerRevision,connectionId:operation.connectionId,model:operation.model};
}
