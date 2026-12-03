import { createHmac, createHash, randomBytes } from "node:crypto";
import {
  lstat,
  mkdir,
  open,
  realpath,
  rename,
  rm,
  stat
} from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const DEFAULT_INTERNAL_URL = "http://127.0.0.1:3012";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_TOOL_TIMEOUT_MS = 15 * 60_000;
const JSON_LIMIT_BYTES = 2 * 1024 * 1024;
const IMPORTABLE_STAGES = ["story", "storyboard", "visuals", "roughcut"];
const BROWSER_TOOL_IDS = new Set([
  "ffmpeg_render",
  "video_quality_check",
  "report_generate"
]);
const PRIVATE_RESPONSE_KEYS = new Set([
  "path",
  "assetPath",
  "sourcePath",
  "outputPath",
  "relativePath",
  "ownerRef",
  "owner_ref"
]);

function createVideoWorkflowProxy(options = {}) {
  const internalUrl = normalizeInternalUrl(
    options.internalUrl || process.env.VIDEO_WORKFLOW_INTERNAL_URL || DEFAULT_INTERNAL_URL
  );
  const token = String(options.token ?? process.env.VIDEO_WORKFLOW_INTERNAL_TOKEN ?? "").trim();
  const ownerSecret = String(
    options.ownerSecret
      ?? process.env.VIDEO_WORKFLOW_OWNER_SECRET
      ?? token
  ).trim();
  const exchangeDir = path.resolve(
    options.exchangeDir || process.env.VIDEO_WORKFLOW_EXCHANGE_DIR || path.join(process.cwd(), "data", "video-workflow-exchange")
  );
  const referencesDir = path.resolve(options.referencesDir || path.join(process.cwd(), "data", "references"));
  const timeoutMs = boundedNumber(
    options.timeoutMs || process.env.VIDEO_WORKFLOW_INTERNAL_TIMEOUT_MS,
    DEFAULT_TIMEOUT_MS,
    1_000,
    300_000
  );
  const toolTimeoutMs = boundedNumber(
    options.toolTimeoutMs || process.env.VIDEO_WORKFLOW_TOOL_TIMEOUT_MS,
    DEFAULT_TOOL_TIMEOUT_MS,
    30_000,
    30 * 60_000
  );
  const fetchImpl = options.fetch || fetch;
  const storyWorkflowStore = options.storyWorkflowStore;
  const assetLibraryStore = options.assetLibraryStore;
  const resolveAssetSource = options.resolveAssetSource;
  const resolveReferenceBuffer = options.resolveReferenceBuffer;

  return {
    async getProject(owner, projectId) {
      if (!token) throw statusError(503, "视频生产中枢尚未配置");
      const target = new URL("/v1/projects", `${internalUrl}/`);
      target.searchParams.set("id", normalizeProjectId(projectId));
      const response = await callInternal(target, {
        method: "GET",
        ownerRef: videoWorkflowOwnerRef(ownerSecret, owner)
      });
      let data = null;
      try {
        data = await response.json();
      } catch {
        throw statusError(502, "视频生产中枢返回了无效项目数据");
      }
      if (!response.ok) {
        throw statusError(response.status, publicErrorMessage({
          message: data?.message || data?.error || "视频项目读取失败"
        }));
      }
      return stripPrivateResponseFields(data?.project || data);
    },
    async openArtifact(owner, projectId, artifactId) {
      if (!token) throw statusError(503, "视频生产中枢尚未配置");
      const target = new URL("/v1/artifacts", `${internalUrl}/`);
      target.searchParams.set("projectId", normalizeProjectId(projectId));
      target.searchParams.set("artifactId", String(artifactId || "").trim().slice(0, 160));
      target.searchParams.set("download", "1");
      const response = await callInternal(target, {
        method: "GET",
        ownerRef: videoWorkflowOwnerRef(ownerSecret, owner),
        timeout: toolTimeoutMs
      });
      if (!response.ok || !response.body) {
        const message = await response.text().catch(() => "");
        throw statusError(response.status || 502, upstreamError(Buffer.from(message)) || "视频产物读取失败");
      }
      return {
        stream: normalizeAssetStream(response.body),
        contentType: response.headers.get("content-type") || "application/octet-stream",
        contentLength: Math.max(0, Number(response.headers.get("content-length")) || 0),
        sha256: String(response.headers.get("x-artifact-sha256") || "").trim().toLowerCase()
      };
    },
    async handle(req, res, url, owner) {
      const route = matchProxyRoute(req.method, url.pathname);
      if (!route) {
        sendJson(res, 404, { error: "视频工作流接口不存在" });
        return;
      }

      if (!token) {
        sendUnavailable(res, route.health, "视频生产中枢尚未配置");
        return;
      }

      const ownerRef = videoWorkflowOwnerRef(ownerSecret, owner);
      try {
        if (route.action === "import-story") {
          await proxyStoryImport({ req, res, route, owner, ownerRef });
          return;
        }
        if (route.action === "stage") {
          await proxyStage({ req, res, route, owner, ownerRef });
          return;
        }
        if (route.action === "approval") {
          await proxyApproval({ req, res, route, ownerRef });
          return;
        }
        if (route.action === "tool") {
          await proxyTool({ req, res, route, ownerRef });
          return;
        }
        if (route.action === "projects" && route.method === "POST") {
          await proxyProjectCreate({ req, res, route, ownerRef });
          return;
        }
        await proxyRequest({ req, res, url, route, ownerRef });
      } catch (error) {
        if (res.headersSent) {
          res.destroy?.(error);
          return;
        }
        if (error?.name === "AbortError" || isConnectionError(error)) {
          sendUnavailable(res, route.health, "视频生产中枢暂不可用");
          return;
        }
        sendJson(res, Number(error?.statusCode) || 500, {
          error: publicErrorMessage(error)
        });
      }
    }
  };

  async function proxyStoryImport({ req, res, route, owner, ownerRef }) {
    if (!storyWorkflowStore) throw statusError(503, "漫剧记录服务不可用");
    const body = sanitizeClientBody(await readJsonRequest(req));
    const recordId = String(body.recordId || body.sourceRecordId || "").trim();
    if (!recordId) throw statusError(400, "请选择要导入的漫剧记录");
    const record = await storyWorkflowStore.findById(owner, recordId);
    if (!record) throw statusError(404, "漫剧记录不存在或无权访问");

    const approved = new Set(Array.isArray(record.approvedStages) ? record.approvedStages : []);
    const artifacts = {};
    for (const stage of IMPORTABLE_STAGES) {
      if (approved.has(stage) && record.outputs?.[stage] != null) {
        artifacts[stage] = structuredClone(record.outputs[stage]);
      }
    }
    if (!Object.keys(artifacts).length) {
      throw statusError(409, "该漫剧记录没有可导入的已批准产物");
    }

    const importBody = {
      title: String(body.title || record.title || "漫剧视频项目").trim().slice(0, 120),
      sourceRecordId: record.id,
      sourceStory: String(record.sourceStory || ""),
      platform: String(record.platform || "generic"),
      approvedStages: IMPORTABLE_STAGES.filter((stage) => approved.has(stage)),
      artifacts,
      sourceUpdatedAt: record.updatedAt || null
    };
    await proxyJson({ res, route, ownerRef, body: importBody });
  }

  async function proxyStage({ req, res, route, owner, ownerRef }) {
    const body = sanitizeClientBody(await readJsonRequest(req));
    const stageId = String(body.stageId || body.stage || "").trim();
    if (stageId !== "assets" || !Array.isArray(body.assetIds)) {
      const content = stageId === "edit_plan"
        ? normalizeBrowserEditPlan(body.content ?? body.payload)
        : body.content ?? body.payload ?? {};
      await proxyJson({
        res,
        route,
        ownerRef,
        body: {
          projectId: String(body.projectId || ""),
          stageId,
          content,
          expectedRevision: Math.max(0, Number(body.expectedRevision) || 0)
        }
      });
      return;
    }
    if (!assetLibraryStore) throw statusError(503, "资产库服务不可用");
    const projectId = normalizeProjectId(body.projectId);
    const assets = [];
    for (const value of [...new Set(body.assetIds.map((item) => String(item || "").trim()).filter(Boolean))]) {
      const asset = await assetLibraryStore.findAssetById(owner, value, { scope: "active" });
      if (!asset) throw statusError(404, `资产不存在或无权访问：${value}`);
      assets.push(await copyAssetToExchange({
        asset,
        referencesDir,
        exchangeDir,
        ownerRef,
        projectId,
        resolveAssetSource,
        resolveReferenceBuffer
      }));
    }
    await proxyJson({
      res,
      route,
      ownerRef,
      body: {
        projectId,
        stageId: "assets",
        content: { assets },
        expectedRevision: Math.max(0, Number(body.expectedRevision) || 0)
      }
    });
  }

  async function proxyApproval({ req, res, route, ownerRef }) {
    const body = sanitizeClientBody(await readJsonRequest(req));
    await proxyJson({
      res,
      route,
      ownerRef,
      body: {
        projectId: String(body.projectId || ""),
        stageId: String(body.stageId || body.stage || ""),
        artifactSha256: String(body.artifactSha256 || ""),
        decision: String(body.decision || ""),
        comment: String(body.comment || ""),
        expectedRevision: Math.max(0, Number(body.expectedRevision) || 0)
      }
    });
  }

  async function proxyTool({ req, res, route, ownerRef }) {
    const body = sanitizeClientBody(await readJsonRequest(req));
    const toolId = String(body.toolId || "").trim();
    if (!BROWSER_TOOL_IDS.has(toolId)) {
      throw statusError(403, "该本地工具不允许从浏览器调用");
    }
    await proxyJson({
      res,
      route,
      ownerRef,
      body: {
        projectId: String(body.projectId || ""),
        toolId,
        expectedRevision: Math.max(0, Number(body.expectedRevision) || 0),
        arguments: sanitizeBrowserToolArguments(toolId, body.arguments)
      },
      timeout: toolTimeoutMs
    });
  }

  async function proxyProjectCreate({ req, res, route, ownerRef }) {
    const body = sanitizeClientBody(await readJsonRequest(req));
    const requirements = body.requirements && typeof body.requirements === "object"
      ? body.requirements
      : {};
    const ratio = String(requirements.aspectRatio || body.aspectRatio || "9:16");
    const landscape = ratio === "16:9";
    const createResponse = await callInternal(new URL(route.target, `${internalUrl}/`), {
      method: "POST",
      ownerRef,
      body: {
        name: String(body.name || body.title || "未命名视频项目").trim().slice(0, 120),
        target: {
          width: landscape ? 1920 : 1080,
          height: landscape ? 1080 : 1920,
          fps: Number(requirements.fps) === 30 ? 30 : 25,
          duration_seconds: boundedNumber(requirements.durationSeconds, 30, 1, 3600),
          audio_required: Boolean(requirements.audioRequired),
          subtitles_required: Boolean(requirements.subtitlesRequired),
          dynamic_motion_promised: Boolean(requirements.dynamicMotionPromised)
        }
      }
    });
    if (!createResponse.ok) {
      await forwardResponse(res, createResponse, false);
      return;
    }
    const created = await createResponse.clone().json();
    const project = created?.project || created;
    const description = String(requirements.description || "").trim();
    if (!project?.id || !description) {
      await forwardResponse(res, createResponse, false);
      return;
    }
    const stageResponse = await callInternal(new URL("/v1/stages", `${internalUrl}/`), {
      method: "POST",
      ownerRef,
      body: {
        projectId: project.id,
        stageId: "requirements",
        content: {
          description,
          aspectRatio: ratio,
          durationSeconds: Number(requirements.durationSeconds) || 30
        },
        expectedRevision: Math.max(0, Number(project.revision) || 0)
      }
    });
    if (!stageResponse.ok) {
      const failureResponse = stageResponse.clone();
      const rollback = new URL("/v1/projects", `${internalUrl}/`);
      rollback.searchParams.set("id", project.id);
      rollback.searchParams.set(
        "expectedRevision",
        String(Math.max(0, Number(project.revision) || 0))
      );
      await callInternal(rollback, {
        method: "DELETE",
        ownerRef
      }).catch(() => null);
      await forwardResponse(res, failureResponse, false);
      return;
    }
    await forwardResponse(res, stageResponse, false);
  }

  async function proxyRequest({ req, res, url, route, ownerRef }) {
    let body;
    if (!["GET", "HEAD"].includes(String(req.method || "GET").toUpperCase())) {
      body = sanitizeClientBody(await readJsonRequest(req));
    }
    const target = new URL(route.target, `${internalUrl}/`);
    for (const [key, value] of url.searchParams.entries()) {
      if (!/^owner(?:Ref)?$/i.test(key)) target.searchParams.append(key, value);
    }
    const response = await callInternal(target, {
      method: route.method,
      ownerRef,
      body
    });
    await forwardResponse(res, response, route.health, {
      request: req,
      timeoutMs: route.action === "artifact" ? toolTimeoutMs : timeoutMs
    });
  }

  async function proxyJson({ res, route, ownerRef, body, timeout }) {
    const response = await callInternal(new URL(route.target, `${internalUrl}/`), {
      method: route.method,
      ownerRef,
      body,
      timeout
    });
    await forwardResponse(res, response, route.health);
  }

  async function callInternal(target, { method, ownerRef, body, timeout = timeoutMs }) {
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), timeout);
    try {
      return await fetchImpl(target, {
        method,
        signal: controller.signal,
        redirect: "error",
        headers: {
          Accept: "application/json, video/mp4, application/octet-stream",
          "Content-Type": "application/json",
          "X-Video-Workflow-Token": token,
          "X-Video-Workflow-Owner": ownerRef
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } finally {
      clearTimeout(timeoutHandle);
    }
  }
}

function matchProxyRoute(method, pathname) {
  const normalizedMethod = String(method || "GET").toUpperCase();
  const routes = [
    ["GET", "/api/video-workflows/health", "/health", "health"],
    ["GET", "/api/video-workflows", "/v1/projects", "projects"],
    ["POST", "/api/video-workflows", "/v1/projects", "projects"],
    ["DELETE", "/api/video-workflows", "/v1/projects", "projects"],
    ["POST", "/api/video-workflows/import-story", "/v1/import-story", "import-story"],
    ["POST", "/api/video-workflows/stages", "/v1/stages", "stage"],
    ["POST", "/api/video-workflows/approvals", "/v1/approvals", "approval"],
    ["POST", "/api/video-workflows/tools/run", "/v1/tools/run", "tool"],
    ["GET", "/api/video-workflows/artifacts", "/v1/artifacts", "artifact"]
  ];
  const match = routes.find(([routeMethod, routePath]) => (
    routeMethod === normalizedMethod && routePath === pathname
  ));
  if (!match) return null;
  return {
    method: match[0],
    target: match[2],
    action: match[3],
    health: match[3] === "health"
  };
}

function videoWorkflowOwnerRef(token, owner) {
  const normalizedOwner = String(owner || "").trim();
  if (!normalizedOwner) throw statusError(401, "用户身份不可用");
  return createHmac("sha256", String(token)).update(normalizedOwner).digest("hex");
}

async function copyAssetToExchange({
  asset,
  referencesDir,
  exchangeDir,
  ownerRef,
  projectId,
  resolveAssetSource,
  resolveReferenceBuffer
}) {
  const file = asset.objectFile || asset.cosFile || asset.referenceFile || storedReferenceFile(asset.referenceUrl);
  const sourcePath = path.resolve(referencesDir, file);
  let resolvedSource = null;
  if (typeof resolveAssetSource === "function") {
    resolvedSource = await resolveAssetSource(asset);
  }
  if (!resolvedSource && typeof resolveReferenceBuffer === "function") {
    const resolved = await resolveReferenceBuffer(file, asset);
    const buffer = Buffer.isBuffer(resolved) ? resolved : resolved?.buffer;
    if (Buffer.isBuffer(buffer)) {
      resolvedSource = {
        stream: Readable.from(buffer),
        bytes: buffer.length
      };
    }
  }
  if (!resolvedSource) {
    if (!isPathInside(referencesDir, sourcePath)) throw statusError(422, "资产原图路径无效");
    let sourceInfo;
    try {
      const sourceRootInfo = await lstat(referencesDir);
      if (sourceRootInfo.isSymbolicLink() || !sourceRootInfo.isDirectory()) {
        throw statusError(422, "受控原图目录不安全");
      }
      sourceInfo = await lstat(sourcePath);
    } catch (error) {
      if (error?.code === "ENOENT") throw statusError(409, `资产“${asset.name}”的原图不可用`);
      throw error;
    }
    if (sourceInfo.isSymbolicLink() || !sourceInfo.isFile()) {
      throw statusError(422, `资产“${asset.name}”的原图无效`);
    }
    const resolvedRoot = await realpath(referencesDir).catch(() => "");
    const resolvedPath = await realpath(sourcePath).catch(() => "");
    if (!resolvedRoot || !resolvedPath || !isPathInside(resolvedRoot, resolvedPath)) {
      throw statusError(422, `资产“${asset.name}”的原图越过受控目录`);
    }
    resolvedSource = {
      stream: createReadStream(resolvedPath),
      bytes: sourceInfo.size
    };
  }
  const sourceStream = normalizeAssetStream(resolvedSource?.stream || resolvedSource?.body || resolvedSource);
  if (!sourceStream) {
    throw statusError(409, `资产“${asset.name}”的原文件不可用`);
  }
  const extension = safeExtension(path.extname(file));
  const destinationDir = path.resolve(exchangeDir, ownerRef, projectId);
  if (!isPathInside(exchangeDir, destinationDir)) throw statusError(422, "素材交换目录无效");
  await mkdir(exchangeDir, { recursive: true });
  const exchangeRootInfo = await lstat(exchangeDir);
  if (exchangeRootInfo.isSymbolicLink() || !exchangeRootInfo.isDirectory()) {
    throw statusError(422, "素材交换根目录不安全");
  }
  await mkdir(destinationDir, { recursive: true });
  await assertDirectoryChainHasNoSymlink(exchangeDir, destinationDir);
  const temporaryPath = path.join(destinationDir, `.media.${randomBytes(12).toString("hex")}.tmp`);
  const hash = createHash("sha256");
  let copiedBytes = 0;
  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      copiedBytes += chunk.length;
      hash.update(chunk);
      callback(null, chunk);
    }
  });
  try {
    await pipeline(sourceStream, meter, createWriteStream(temporaryPath, { mode: 0o600 }));
    if (!copiedBytes) throw statusError(422, `资产“${asset.name}”的原文件为空`);
    const declaredBytes = Number(resolvedSource?.bytes ?? asset.bytes);
    if (Number.isFinite(declaredBytes) && declaredBytes > 0 && copiedBytes !== declaredBytes) {
      throw statusError(409, `资产“${asset.name}”的原文件字节数校验失败`);
    }
    const sha256 = hash.digest("hex");
    if (asset.sha256 && String(asset.sha256).toLowerCase() !== sha256) {
      throw statusError(409, `资产“${asset.name}”的原文件哈希校验失败`);
    }
    const destinationPath = path.join(destinationDir, `${sha256}${extension}`);
    const handle = await open(temporaryPath, "r");
    try {
      const copiedInfo = await handle.stat();
      if (!copiedInfo.isFile() || copiedInfo.size !== copiedBytes) {
        throw statusError(500, "素材交换副本校验失败");
      }
    } finally {
      await handle.close();
    }
    await rename(temporaryPath, destinationPath).catch(async (error) => {
      if (error?.code !== "EEXIST" && error?.code !== "EPERM") throw error;
      const existing = await stat(destinationPath).catch(() => null);
      if (!existing?.isFile() || existing.size !== copiedBytes) throw error;
    });
    return {
      id: asset.id,
      name: asset.name,
      kind: asset.kind,
      mediaType: asset.mediaType || "image",
      groupId: asset.groupId || asset.categoryId || "",
      categoryId: asset.groupId || asset.categoryId || "",
      path: destinationPath,
      sha256,
      bytes: copiedBytes,
      mime: asset.mime || "",
      width: asset.width ?? null,
      height: asset.height ?? null,
      durationSeconds: asset.durationSeconds ?? asset.duration ?? null,
      tags: Array.isArray(asset.tags) ? [...asset.tags] : [],
      sourceType: asset.sourceType || "upload"
    };
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => {});
  }
}

function normalizeAssetStream(value) {
  if (!value) return null;
  if (value instanceof Readable) return value;
  if (Buffer.isBuffer(value)) return Readable.from(value);
  if (typeof value.getReader === "function") return Readable.fromWeb(value);
  if (typeof value[Symbol.asyncIterator] === "function") return Readable.from(value);
  return null;
}

function storedReferenceFile(referenceUrl) {
  let parsed;
  try {
    parsed = new URL(String(referenceUrl || ""), "http://local.invalid");
  } catch {
    throw statusError(422, "资产没有有效的受控原图引用");
  }
  const file = String(parsed.searchParams.get("file") || "");
  if (
    parsed.origin !== "http://local.invalid"
    || parsed.pathname !== "/api/stored-reference"
    || !file
    || path.basename(file) !== file
    || /[\\/:*?"<>|]/.test(file)
  ) {
    throw statusError(422, "资产没有有效的受控原图引用");
  }
  return file;
}

function normalizeProjectId(value) {
  const projectId = String(value || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(projectId) || projectId.includes("..")) {
    throw statusError(400, "视频项目编号无效");
  }
  return projectId;
}

function sanitizeClientBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  const next = { ...body };
  for (const key of Object.keys(next)) {
    if (/^owner(?:Ref)?$/i.test(key)) delete next[key];
  }
  return next;
}

async function readJsonRequest(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > JSON_LIMIT_BYTES) throw statusError(413, "视频工作流请求体过大");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw statusError(400, "请求内容不是有效JSON");
  }
}

async function forwardResponse(res, response, isHealth = false, options = {}) {
  const contentType = response.headers.get("content-type") || "application/octet-stream";
  if (contentType.includes("json")) {
    const body = Buffer.from(await response.arrayBuffer());
    if (isHealth && !response.ok) {
      sendJson(res, 200, {
        ok: false,
        degraded: true,
        error: upstreamError(body) || "视频生产中枢暂不可用"
      });
      return;
    }
    let publicBody = body;
    try {
      publicBody = Buffer.from(JSON.stringify(stripPrivateResponseFields(
        JSON.parse(body.toString("utf8"))
      )));
    } catch {
      if (response.ok) {
        sendJson(res, 502, { error: "视频生产中枢返回了无效JSON" });
        return;
      }
    }
    res.writeHead(response.status, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": publicBody.length,
      "Cache-Control": "no-store"
    });
    res.end(publicBody);
    return;
  }
  const headers = {
    "Content-Type": contentType,
    "Cache-Control": "no-store"
  };
  const contentLength = response.headers.get("content-length");
  if (/^\d+$/.test(String(contentLength || ""))) headers["Content-Length"] = contentLength;
  const disposition = safeContentDisposition(response.headers.get("content-disposition"));
  if (disposition) headers["Content-Disposition"] = disposition;
  res.writeHead(response.status, headers);
  if (!response.body) {
    res.end();
    return;
  }
  if (typeof res.write === "function" && typeof res.on === "function") {
    const source = Readable.fromWeb(response.body);
    const abortStream = () => source.destroy(statusError(499, "产物传输连接已关闭"));
    const deadline = setTimeout(
      () => source.destroy(statusError(504, "产物传输超时")),
      boundedNumber(options.timeoutMs, DEFAULT_TOOL_TIMEOUT_MS, 30_000, 30 * 60_000)
    );
    options.request?.once?.("aborted", abortStream);
    res.once?.("close", abortStream);
    try {
      await pipeline(source, res);
    } finally {
      clearTimeout(deadline);
      options.request?.removeListener?.("aborted", abortStream);
      res.removeListener?.("close", abortStream);
    }
    return;
  }
  res.end(Buffer.from(await response.arrayBuffer()));
}

function normalizeBrowserEditPlan(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw statusError(400, "剪辑计划必须是JSON对象");
  }
  const sourceShots = Array.isArray(value.shots) ? value.shots : [];
  if (!sourceShots.length || sourceShots.length > 300) {
    throw statusError(400, "剪辑计划必须包含1至300个镜头");
  }
  let totalDuration = 0;
  const shots = sourceShots.map((shot, index) => {
    const assetId = String(shot?.assetId || "").trim();
    const duration = Number(shot?.duration);
    if (!assetId || duration < 0.1 || duration > 600) {
      throw statusError(400, `第${index + 1}个镜头缺少有效资产编号或时长`);
    }
    totalDuration += duration;
    return {
      shotNumber: index + 1,
      assetId: assetId.slice(0, 160),
      duration,
      subtitle: String(shot?.subtitle || "").slice(0, 2000),
      motion: ["static", "zoom", "push", "zoom_in"].includes(String(shot?.motion || "").toLowerCase())
        ? String(shot.motion).toLowerCase()
        : "static"
    };
  });
  if (totalDuration > 3600) throw statusError(400, "剪辑计划总时长不能超过3600秒");
  const format = value.format && typeof value.format === "object" && !Array.isArray(value.format)
    ? value.format
    : {};
  const ratio = String(format.ratio || "9:16") === "16:9" ? "16:9" : "9:16";
  const defaultWidth = ratio === "16:9" ? 1920 : 1080;
  const defaultHeight = ratio === "16:9" ? 1080 : 1920;
  const width = boundedInteger(format.width, defaultWidth, 16, 4096);
  const height = boundedInteger(format.height, defaultHeight, 16, 4096);
  if (width * height > 8_847_360) throw statusError(400, "剪辑计划分辨率超过4K像素上限");
  return {
    format: {
      ratio,
      width,
      height,
      fps: Number(format.fps) === 30 ? 30 : 25
    },
    shots
  };
}

function sanitizeBrowserToolArguments(toolId, value) {
  if (toolId !== "ffmpeg_render") return {};
  const outputName = String(
    value && typeof value === "object" && !Array.isArray(value)
      ? value.outputName || ""
      : ""
  ).trim();
  return outputName ? { outputName: path.basename(outputName).slice(0, 120) } : {};
}

function stripPrivateResponseFields(value) {
  if (typeof value === "string") return sanitizePublicString(value);
  if (Array.isArray(value)) return value.map(stripPrivateResponseFields);
  if (!value || typeof value !== "object") return value;
  const result = {};
  for (const [key, child] of Object.entries(value)) {
    if (PRIVATE_RESPONSE_KEYS.has(key)) continue;
    result[key] = stripPrivateResponseFields(child);
  }
  return result;
}

function sendUnavailable(res, health, message) {
  sendJson(res, health ? 200 : 503, health
    ? { ok: false, degraded: true, error: message }
    : { error: message, degraded: true });
}

function sendJson(res, statusCode, value) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function upstreamError(buffer) {
  try {
    const parsed = JSON.parse(buffer.toString("utf8"));
    return String(parsed.message || parsed.error || "").slice(0, 240);
  } catch {
    return "";
  }
}

function publicErrorMessage(error) {
  return sanitizePublicString(String(error?.message || error || "视频工作流请求失败"))
    .slice(0, 300);
}

function sanitizePublicString(value) {
  return String(value || "")
    .replace(/X-Video-Workflow-Token[^\s,;]*/gi, "X-Video-Workflow-Token <redacted>")
    .replace(/\b[A-Za-z]:[\\/](?:[^\s<>:"|?*\r\n]+[\\/])*[^\s<>:"|?*\r\n]+/g, "<server-path>")
    .replace(/(^|[\s"'(])\/(?:opt|var|srv|home|tmp|run|etc)\/[^\s"',;)]+/g, "$1<server-path>");
}

function safeContentDisposition(value) {
  const text = String(value || "");
  if (!text) return "";
  const utf8Match = text.match(/filename\*=UTF-8''([^;\r\n]+)/i);
  const plainMatch = text.match(/filename="?([^";\r\n]+)"?/i);
  const rawName = utf8Match?.[1] || plainMatch?.[1] || "video-artifact.bin";
  let decoded = rawName;
  try {
    decoded = decodeURIComponent(rawName);
  } catch {
    decoded = rawName;
  }
  const basename = path.basename(decoded.replaceAll("\\", "/"))
    .replace(/[\r\n"]/g, "")
    .slice(0, 180) || "video-artifact.bin";
  return `attachment; filename*=UTF-8''${encodeURIComponent(basename)}`;
}

function isConnectionError(error) {
  const code = String(error?.cause?.code || error?.code || "");
  return ["ECONNREFUSED", "ECONNRESET", "EPIPE", "ENOTFOUND", "UND_ERR_CONNECT_TIMEOUT"].includes(code)
    || /fetch failed|connection|socket/i.test(String(error?.message || ""));
}

function normalizeInternalUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || DEFAULT_INTERNAL_URL));
  } catch {
    throw new Error("VIDEO_WORKFLOW_INTERNAL_URL 无效");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("VIDEO_WORKFLOW_INTERNAL_URL 必须使用HTTP或HTTPS");
  }
  if (!["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)) {
    throw new Error("视频生产中枢只允许使用本机回环地址");
  }
  parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  parsed.search = "";
  parsed.hash = "";
  return parsed.href.replace(/\/+$/, "");
}

async function assertDirectoryChainHasNoSymlink(root, target) {
  const resolvedRoot = path.resolve(root);
  const relative = path.relative(resolvedRoot, path.resolve(target));
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw statusError(422, "素材交换目录无效");
  }
  let current = resolvedRoot;
  for (const segment of relative.split(path.sep)) {
    current = path.join(current, segment);
    const info = await lstat(current);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw statusError(422, "素材交换目录包含不安全链接");
    }
  }
}

function isPathInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return Boolean(relative)
    && relative !== ".."
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative);
}

function safeExtension(value) {
  const extension = String(value || "").toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(extension) ? extension : ".bin";
}

function boundedNumber(value, fallback, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function boundedInteger(value, fallback, min, max) {
  const number = Number(value);
  return Number.isInteger(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function statusError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export {
  copyAssetToExchange,
  createVideoWorkflowProxy,
  matchProxyRoute,
  storedReferenceFile,
  videoWorkflowOwnerRef
};
