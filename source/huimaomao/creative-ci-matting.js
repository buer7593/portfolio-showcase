import { createHash } from "node:crypto";
import { buildCiPicOperations } from "./cos-storage.js";

const TOOL_CONFIG = {
  matting: { operation: "image_matting", rule: "AIPicMatting", label: "抠图", needsMask: false },
  cleanup: { operation: "image_cleanup", rule: "ImageRepair", label: "智能消除", needsMask: true }
};
const SHA256 = /^[a-f0-9]{64}$/;
const IDENTIFIER = /^[a-z\d._:-]{1,160}$/i;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const EXTENSIONS = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" };
const MAX_BYTES = 25 * 1024 * 1024;
const hash = (input) => createHash("sha256").update(input).digest("hex");
const hashJson = (input) => hash(JSON.stringify(input));
const isTeam = (owner) => typeof owner === "string" && owner.startsWith("team:");

function fail(status, code, message) {
  throw Object.assign(new Error(message), { status, statusCode: status, code, expose: true });
}

function parsePrice(value, now, owner) {
  let price;
  try { price = typeof value === "string" ? JSON.parse(value) : value; } catch { return null; }
  if (!price || !IDENTIFIER.test(price.quoteId ?? "") || !IDENTIFIER.test(price.scope ?? "")) return null;
  if ((isTeam(owner) || price.owner !== undefined) && price.owner !== owner) return null;
  if (price.currency !== "CNY" || !Number.isSafeInteger(price.unitMicros) || price.unitMicros < 1 || !Number.isSafeInteger(price.maximumMicros) || price.maximumMicros < price.unitMicros) return null;
  if (typeof price.sourceReference !== "string" || !price.sourceReference.trim() || price.sourceReference.length > 300) return null;
  const verified = Date.parse(price.verifiedAt), expires = Date.parse(price.expiresAt);
  if (!Number.isFinite(verified) || !Number.isFinite(expires) || verified > now || expires <= now) return null;
  return { quoteId: price.quoteId, scope: price.scope, ...(price.owner === undefined ? {} : { owner: price.owner }), currency: price.currency, unitMicros: price.unitMicros, maximumMicros: price.maximumMicros, sourceReference: price.sourceReference, verifiedAt: new Date(verified).toISOString(), expiresAt: new Date(expires).toISOString() };
}

function hasPngAlpha(bytes) {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE) || bytes.toString("ascii", 12, 16) !== "IHDR") return false;
  if ([4, 6].includes(bytes[25])) return true;
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    if (size > bytes.length - offset - 12) return false;
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    if (type === "tRNS") return size > 0;
    if (type === "IDAT" || type === "IEND") return false;
    offset += 12 + size;
  }
  return false;
}

/** Tencent CI general matting: https://cloud.tencent.com/document/product/460/106750 */
export function createCreativeCiMattingWorkflow({ tool = "matting", storage, store, enabled, pricing, prepareSource, inspectImage, inspectMask, archiveOutput, authorizeWrite, direct = false, fixture = false, now = Date.now }) {
  const config = TOOL_CONFIG[tool];
  if (!config) throw new Error("Unsupported CI refinement tool");
  const category = `creative-ci-${tool}`;
  const executorId = () => hashJson([storage.bucket, storage.region, storage.prefix, config.rule, 1]);
  const priceFor = (owner) => parsePrice(typeof pricing === "function" ? pricing(owner) : pricing, now(), owner);
  const synthetic = direct && fixture;

  function readiness(owner, price = synthetic ? null : priceFor(owner)) {
    const bucketReady = storage?.enabled && [storage.bucket, storage.region, storage.prefix].every((part) => typeof part === "string" && part.length > 0);
    const configured = synthetic || (typeof enabled === "function" ? enabled() : enabled) === true;
    const supported = Boolean(configured && bucketReady && (synthetic || price) && prepareSource && inspectImage && archiveOutput && (!isTeam(owner) || typeof authorizeWrite === "function") && (!config.needsMask || storage.getSignedUrl));
    let reason = `数据万象${config.label}尚未配置有效执行权限、对象存储或核实后的额度报价。`;
    if (direct && !bucketReady) reason = "当前站点对象存储不可用。";
    return { operation: config.operation, supported, provider: "tencent-ci", ...(direct ? {} : { priceConfigured: Boolean(price) }), reason: supported ? "" : reason };
  }

  function binding(owner) {
    const price = synthetic ? null : priceFor(owner);
    const capability = readiness(owner, price);
    if (!capability.supported) fail(503, "CANVAS_MATTING_UNAVAILABLE", capability.reason);
    return { price, executor: executorId() };
  }

  function operationActor(owner, actor) {
    const name = actor ?? (isTeam(owner) ? undefined : owner);
    if (typeof name !== "string" || !IDENTIFIER.test(name) || (!isTeam(owner) && name !== owner)) {
      fail(403, "CANVAS_MATTING_ACTOR", "无法核对图像处理操作人");
    }
    return name;
  }

  async function checkWrite({ owner, actor, projectId, canWrite }) {
    if (canWrite === false || (isTeam(owner) && typeof authorizeWrite !== "function")) {
      fail(403, "CANVAS_MATTING_FORBIDDEN", "当前成员无权写入图像处理操作");
    }
    await authorizeWrite?.({ owner, actor, projectId });
  }

  function readJob(owner, actor, projectId, operationId) {
    if (!IDENTIFIER.test(operationId ?? "")) fail(422, "CANVAS_MATTING_OPERATION", "抠图操作 ID 无效");
    const job = store.getPixelMattingJob(owner, projectId, operationId);
    if (job && (job.actor ?? (isTeam(owner) ? undefined : owner)) !== actor) {
      fail(403, "CANVAS_MATTING_ACTOR", "只有原操作人可查看或执行该图像处理任务");
    }
    if (job && job.operation !== config.operation) fail(409, "CANVAS_MATTING_OPERATION", "操作 ID 已绑定另一项图像处理");
    return job;
  }

  function publicJob(job) {
    return {
      operation: config.operation, operationId: job.operationId, estimateSha256: job.estimateSha256,
      status: job.status, source: job.source, ...(job.mask ? { mask: job.mask } : {}), ...(job.quote ? { quote: job.quote } : {}), output: job.output ?? null, reason: job.reason ?? ""
    };
  }

  function requireEstimate(owner, actor, projectId, body) {
    const job = readJob(owner, actor, projectId, body.operationId);
    if (!job || !SHA256.test(body.estimateSha256 ?? "") || body.estimateSha256 !== job.estimateSha256) fail(409, "CANVAS_MATTING_ESTIMATE", "抠图报价或操作记录不匹配");
    return job;
  }

  async function readSource(owner, projectId, assetId, version) {
    const source = await prepareSource({ owner, projectId, assetId, version });
    const { buffer, mime, binding: sourceBinding } = source ?? {};
    if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_BYTES || !Object.hasOwn(EXTENSIONS, mime)) fail(422, "CANVAS_MATTING_SOURCE", "抠图需要 25 MB 以内的 PNG、JPEG 或 WebP 原图");
    const { assetVersionId, sha256, width, height } = sourceBinding ?? {};
    if (!IDENTIFIER.test(assetVersionId ?? "") || !SHA256.test(sha256 ?? "") || sha256 !== hash(buffer) || !Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) fail(409, "CANVAS_MATTING_SOURCE", "原图版本、尺寸或摘要无法核对");
    return { buffer, mime, source: { assetId, assetVersionId, sha256, width, height } };
  }

  async function readMask(owner, projectId, maskAssetId, imageSource, version) {
    if (!config.needsMask) return null;
    if (!IDENTIFIER.test(maskAssetId ?? "") || maskAssetId === imageSource.assetId) fail(422, "CANVAS_CLEANUP_MASK", "请选择不同于原图的消除蒙版");
    const mask = await readSource(owner, projectId, maskAssetId, version);
    if (mask.mime !== "image/png" || mask.source.width !== imageSource.width || mask.source.height !== imageSource.height) fail(422, "CANVAS_CLEANUP_MASK", "消除蒙版必须是与原图等尺寸的 PNG");
    if (inspectMask) await inspectMask(mask.buffer, imageSource);
    return mask;
  }

  function files(owner, projectId, job) {
    const key = hashJson([owner, projectId, job.operationId, job.estimateSha256]);
    return { sourceFile: `${key}${EXTENSIONS[job.mime]}`, resultFile: `${key}.result.png`, maskFile: `${key}.mask.png` };
  }

  async function retrieve({ owner, projectId, canWrite, ...context }, job) {
    if (canWrite === false || !["submitting", "unknown"].includes(job.status)) return publicJob(job);
    await checkWrite({ owner, projectId, canWrite, ...context });
    if (!storage?.enabled || executorId() !== job.executor) return publicJob(job);
    const { resultFile } = files(owner, projectId, job);
    if (!await storage.objectExists(category, resultFile)) return publicJob(job);
    const metadata = await storage.objectMetadata(category, resultFile);
    if (!metadata?.etag || !Number.isSafeInteger(metadata.contentLength) || metadata.contentLength < 1 || metadata.contentLength > MAX_BYTES) fail(502, "CANVAS_MATTING_OUTPUT", "抠图结果为空、超限或缺少对象版本");
    const response = await storage.getObjectRangeBuffer(category, resultFile, 0, metadata.contentLength - 1);
    const bytes = response?.buffer;
    if (!Buffer.isBuffer(bytes) || bytes.length !== metadata.contentLength || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) fail(502, "CANVAS_MATTING_OUTPUT", "数据万象返回结果不是有效 PNG");
    if (tool === "matting" && !hasPngAlpha(bytes)) fail(502, "CANVAS_MATTING_OUTPUT", "数据万象返回结果缺少有效 PNG 透明通道");
    const after = await storage.objectMetadata(category, resultFile);
    if (after?.etag !== metadata.etag || after.contentLength !== metadata.contentLength) fail(409, "CANVAS_MATTING_OUTPUT", "读取期间抠图结果发生变化");
    const decoded = await inspectImage({ buffer: bytes, mime: "image/png" });
    if (decoded.width !== job.source.width || decoded.height !== job.source.height) fail(502, "CANVAS_MATTING_OUTPUT", "图像处理结果与目标像素尺寸不一致");
    await checkWrite({ owner, projectId, canWrite, ...context });
    const output = await archiveOutput({ owner, projectId, operationId: job.operationId, source: job.source, output: { buffer: bytes, sha256: hash(bytes), mime: "image/png", ...decoded } });
    const assetId = output?.assetId || output?.id;
    if (!IDENTIFIER.test(assetId ?? "")) fail(502, "CANVAS_MATTING_OUTPUT", "抠图成果未能登记为素材");
    if (job.direct && !IDENTIFIER.test(output.assetVersionId ?? "")) fail(502, "CANVAS_MATTING_OUTPUT", "图像处理成果版本未入库");
    const normalized = { assetId, ...(job.direct ? { assetVersionId: output.assetVersionId } : {}), width: decoded.width, height: decoded.height, url: `/api/asset-library/media?id=${encodeURIComponent(assetId)}&variant=${job.direct ? "original" : "preview"}` };
    await checkWrite({ owner, projectId, canWrite, ...context });
    return publicJob(store.advancePixelMattingJob(owner, projectId, job.operationId, ["submitting", "unknown"], { status: "succeeded", output: normalized, reason: "" }).job);
  }

  function requestedAssetId(id, version) {
    if (id !== undefined && (typeof id !== "string" || !IDENTIFIER.test(id))) fail(422, "CANVAS_MATTING_SOURCE", "图像处理素材 ID 无效");
    if (version === undefined) return id;
    if (!version || typeof version.assetId !== "string" || !IDENTIFIER.test(version.assetId) || (id && id !== version.assetId) ||
        typeof version.assetVersionId !== "string" || !IDENTIFIER.test(version.assetVersionId) ||
        typeof version.sha256 !== "string" || !SHA256.test(version.sha256)) fail(422, "CANVAS_MATTING_SOURCE", "图像处理素材版本无效");
    return version.assetId;
  }

  function matchesVersion(current, requested) {
    return !requested || (current?.assetVersionId === requested.assetVersionId && current?.sha256 === requested.sha256);
  }

  async function submitDirect(context, body) {
    const { owner, actor, projectId } = context;
    const assetId = requestedAssetId(body.assetId, body.source);
    const maskId = config.needsMask ? requestedAssetId(body.maskAssetId, body.mask) : undefined;
    if (typeof body.operationId !== "string" || !IDENTIFIER.test(body.operationId) || !assetId || (config.needsMask && !maskId)) fail(422, "CANVAS_MATTING_SOURCE", "请选择图像处理原图与所需蒙版");
    const prior = readJob(owner, actor, projectId, body.operationId);
    if (prior) {
      if (prior.source.assetId !== assetId || prior.mask?.assetId !== maskId ||
          !matchesVersion(prior.source, body.source) || !matchesVersion(prior.mask, body.mask)) fail(409, "IDEMPOTENCY_CONFLICT", "操作 ID 已绑定其他图像处理输入");
      if (!prior.direct || prior.status !== "ready") return retrieve(context, prior);
    }
    binding(owner);
    const { source, buffer, mime } = await readSource(owner, projectId, assetId, prior?.source ?? body.source);
    const mask = await readMask(owner, projectId, maskId, source, prior?.mask ?? body.mask);
    if (!matchesVersion(source, body.source) || !matchesVersion(mask?.source, body.mask)) fail(409, "CANVAS_MATTING_SOURCE", "原图或蒙版版本已变化");
    await checkWrite(context);
    const { price, executor } = binding(owner);
    const estimateSha256 = hashJson([owner, actor, projectId, body.operationId, config.operation, source, mask?.source, null, executor, ...(price ? [price] : [])]);
    if (prior && (prior.estimateSha256 !== estimateSha256 || prior.mime !== mime)) {
      fail(409, "CANVAS_MATTING_ESTIMATE", "原图版本、执行通道或额度报价已变化，请创建新操作");
    }
    const job = store.createPixelMattingJob(owner, projectId, { actor, operation: config.operation, operationId: body.operationId, status: "ready", direct: true,
      source, ...(mask ? { mask: mask.source } : {}), ...(price ? { quote: price } : {}), executor, mime, estimateSha256 });
    return dispatch(context, job, { buffer, mime, mask }, "ready", price);
  }

  async function dispatch(context, job, { buffer, mime, mask }, expectedStatus, price) {
    const { owner, projectId } = context;
    const claim = store.advancePixelMattingJob(owner, projectId, job.operationId, [expectedStatus], { status: "submitting" }, { budget: price });
    if (!claim.changed) return retrieve(context, claim.job);
    const { sourceFile, resultFile, maskFile } = files(owner, projectId, claim.job);
    let mayHaveDispatched = false;
    let settledJob;
    try {
      mayHaveDispatched = await storage.objectExists(category, sourceFile) || await storage.objectExists(category, resultFile);
      if (!mayHaveDispatched) {
        let rule = `ci-process=${config.rule}`;
        if (mask) {
          await checkWrite(context);
          await storage.uploadBuffer({ category, file: maskFile, buffer: mask.buffer, contentType: "image/png" });
          const signedMask = await storage.getSignedUrl(category, maskFile, { expires: 300 });
          if (typeof signedMask !== "string" || !signedMask.startsWith("https://")) fail(503, "CANVAS_CLEANUP_MASK", "消除蒙版的私有读取签名不可用");
          rule += `&MaskPic=${Buffer.from(signedMask).toString("base64url")}`;
        }
        const picOperations = buildCiPicOperations([{ key: storage.keyFor(category, resultFile), rule }]);
        await checkWrite(context);
        if (job.direct) {
          const current = binding(owner);
          if (current.executor !== job.executor || hashJson(current.price) !== hashJson(price)) {
            fail(409, "CANVAS_MATTING_ESTIMATE", "执行通道或额度报价已变化，图像处理未提交");
          }
        }
        // Only the source upload carries the CI processing rule.
        mayHaveDispatched = true;
        await storage.uploadBuffer({ category, file: sourceFile, buffer, contentType: mime, picOperations });
      }
      return await retrieve(context, claim.job);
    } catch (error) {
      const status = mayHaveDispatched ? "unknown" : "failed";
      const fallbackReason = mayHaveDispatched ? "图像处理结果尚无法核对，请查询同一操作。" : "图像处理未提交，已释放预占额度。";
      const reason = error?.expose ? error.message : fallbackReason;
      settledJob = store.advancePixelMattingJob(owner, projectId, job.operationId, ["submitting"], { status, reason }, {
        releaseReservation: !mayHaveDispatched
      }).job;
    }
    await checkWrite(context);
    return publicJob(settledJob);
  }

  return {
    capabilities: async ({ owner } = {}) => readiness(owner),
    async estimate({ owner, actor: requestedActor, projectId, body, canWrite }) {
      const actor = operationActor(owner, requestedActor);
      const context = { owner, actor, projectId, canWrite };
      await checkWrite(context);
      if (!IDENTIFIER.test(body.assetId ?? "") || !IDENTIFIER.test(body.operationId ?? "")) fail(422, "CANVAS_MATTING_SOURCE", "请选择一张画布原图");
      const prior = readJob(owner, actor, projectId, body.operationId);
      if (prior) {
        if (prior.source.assetId !== body.assetId || (config.needsMask && prior.mask.assetId !== body.maskAssetId)) fail(409, "CANVAS_MATTING_OPERATION", "该操作 ID 已绑定其他原图或蒙版");
        return publicJob(prior);
      }
      const { price, executor } = binding(owner);
      const { source, mime } = await readSource(owner, projectId, body.assetId);
      const mask = await readMask(owner, projectId, body.maskAssetId, source);
      const estimateSha256 = hashJson([owner, actor, projectId, body.operationId, config.operation, source, mask?.source ?? null, executor, price]);
      await checkWrite(context);
      return publicJob(store.createPixelMattingJob(owner, projectId, { actor, operation: config.operation, operationId: body.operationId, status: "estimated", source, ...(mask ? { mask: mask.source } : {}), executor, quote: price, mime, estimateSha256 }));
    },
    async confirm({ owner, actor: requestedActor, projectId, body, canWrite }) {
      const actor = operationActor(owner, requestedActor);
      await checkWrite({ owner, actor, projectId, canWrite });
      const job = requireEstimate(owner, actor, projectId, body);
      if (job.status !== "estimated") return publicJob(job);
      const { price, executor } = binding(owner);
      if (executor !== job.executor || hashJson(price) !== hashJson(job.quote)) fail(409, "CANVAS_MATTING_ESTIMATE", "抠图报价已变化，请重新估价");
      return publicJob(store.advancePixelMattingJob(owner, projectId, job.operationId, ["estimated"], { status: "confirmed" }).job);
    },
    async submit({ owner, actor: requestedActor, projectId, body, canWrite }) {
      const actor = operationActor(owner, requestedActor);
      const context = { owner, actor, projectId, canWrite };
      await checkWrite(context);
      if (direct) return submitDirect(context, body);
      const job = requireEstimate(owner, actor, projectId, body);
      if (job.status === "estimated") fail(409, "CANVAS_MATTING_CONFIRMATION", "请先确认抠图报价");
      if (job.status !== "confirmed") return retrieve(context, job);
      const { price, executor } = binding(owner);
      if (executor !== job.executor || hashJson(price) !== hashJson(job.quote)) fail(409, "CANVAS_MATTING_ESTIMATE", "抠图报价已变化，请重新估价");
      const { buffer, mime, source } = await readSource(owner, projectId, job.source.assetId);
      if (hashJson(source) !== hashJson(job.source) || mime !== job.mime) fail(409, "CANVAS_MATTING_SOURCE", "确认后原图已变化，请重新估价");
      const mask = await readMask(owner, projectId, job.mask?.assetId, source);
      if (mask && hashJson(mask.source) !== hashJson(job.mask)) fail(409, "CANVAS_CLEANUP_MASK", "确认后消除蒙版已变化，请重新估价");
      await checkWrite(context);
      const current = binding(owner);
      if (current.executor !== job.executor || hashJson(current.price) !== hashJson(job.quote)) fail(409, "CANVAS_MATTING_ESTIMATE", "抠图报价已变化，请重新估价");
      return dispatch(context, job, { buffer, mime, mask }, "confirmed", current.price);
    },
    async status({ owner, actor: requestedActor, projectId, query, canWrite }) {
      const actor = operationActor(owner, requestedActor);
      const job = readJob(owner, actor, projectId, query?.get ? query.get("operationId") : query?.operationId);
      if (!job) fail(404, "CANVAS_MATTING_OPERATION", "抠图操作不存在");
      return retrieve({ owner, actor, projectId, canWrite }, job);
    }
  };
}
