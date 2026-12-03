import { creativeError } from "./creative-project-store.js";
import { pixelCanvasToolAction } from "./creative-pixel-canvas-tools.js";

async function readJson(req, limit = 2 * 1024 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw creativeError("请求内容过大", 413, "PAYLOAD_TOO_LARGE");
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("object required");
    return value;
  } catch { throw creativeError("请求必须为有效JSON", 400, "INVALID_JSON"); }
}
function send(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(payload));
}

export function createCreativeProjectRoutes({ store, capabilities = {}, resolveWorkspace, launchProject, dispatchMessage, validateAssets, validateAssetProject, prepareProject, resolveAgentScope, runPixelCanvasTool, generateNode, readGeneration, cancelGeneration } = {}) {
  if (!store) throw new Error("Creative routes require store");
  const background = new Set();
  async function getCapabilities(user) {
    return typeof capabilities === "function" ? await capabilities(user) : capabilities;
  }
  async function checkAssets(owner, input, projectId, user, pixelCanvas = false) {
    if (!Array.isArray(input.attachmentAssetIds || [])) throw creativeError("引用素材必须为数组");
    if (!(input.attachmentAssetIds || []).length) return;
    if (!validateAssets) throw creativeError("当前无法验证素材归属，请先使用文字创建项目", 503, "ASSET_VALIDATION_UNAVAILABLE");
    const result = await validateAssets({ owner, assetIds: input.attachmentAssetIds, projectId, user, pixelCanvas });
    if (result === false) throw creativeError("引用素材不存在或不属于当前用户", 403, "ASSET_FORBIDDEN");
    if (Array.isArray(result)) input.attachmentAssetIds = result;
  }
  async function checkPixelDestination(owner, assetProjectId, user) {
    if (assetProjectId == null || assetProjectId === "") return;
    if (typeof assetProjectId !== "string" || !/^[A-Za-z0-9._:-]{1,160}$/.test(assetProjectId.trim())) {
      throw creativeError("资产项目编号无效", 422, "INVALID_ASSET_PROJECT");
    }
    if (!validateAssetProject) throw creativeError("当前无法验证资产项目归属", 503, "ASSET_PROJECT_VALIDATION_UNAVAILABLE");
    if (!await validateAssetProject({ owner, assetProjectId: assetProjectId.trim(), user })) {
      throw creativeError("资产项目不存在或无权使用", 404, "ASSET_PROJECT_NOT_FOUND");
    }
  }
  function dispatch(owner, result, messageId, user) {
    const message = result.conversation?.messages.find((m) => m.id === messageId && m.role === "user");
    if (!message || !store.claimDispatch(owner, result.project.id, messageId)) return store.get(owner, result.project.id, result.conversation?.id);
    if (!dispatchMessage) return store.applyDispatch(owner, result.project.id, message.id, { execution: { status: "unavailable", message: "Agent尚未配置。创作需求已保存，你可以继续编辑画布。" } });
    const task = Promise.resolve().then(async () => {
      try {
        const response = await dispatchMessage({ owner, project: result.project, canvas: result.canvas, conversation: result.conversation, message, creationMode: message.creationMode, generationOptions: message.generationOptions, selectedNodeIds: message.selectedNodeIds, attachmentAssetIds: message.attachmentAssetIds, idempotencyKey: `creative:${result.project.id}:${message.id}`, user });
        store.applyDispatch(owner, result.project.id, message.id, response);
      } catch (error) {
        const status = error.status || error.statusCode;
        store.applyDispatch(owner, result.project.id, message.id, { execution: { status: "failed", message: status && status < 500 ? error.message : "Agent处理失败，输入已保留。请查看任务状态后继续。", code: error.code || "AGENT_DISPATCH_FAILED" } });
      }
    });
    background.add(task);
    task.finally(() => background.delete(task)).catch(() => {});
    return store.get(owner, result.project.id, result.conversation?.id);
  }
  async function handle(req, res, url, user) {
    if (!url.pathname.startsWith("/api/creative/")) return false;
    try {
      if (!user?.username) throw creativeError("请先登录", 401, "UNAUTHENTICATED");
      const parts = url.pathname.slice("/api/creative/".length).split("/").filter(Boolean).map(decodeURIComponent);
      const method = req.method;
      const projectsRoute = parts[0] === "projects";
      const projectId = projectsRoute ? parts[1] : undefined;
      const write = method !== "GET" && method !== "HEAD";
      const pixelCanvas = projectsRoute && (
        (parts.length === 1 && (method === "POST" || (method === "GET" && url.searchParams.get("surface") === "pixel-canvas"))) ||
        (parts.length === 2 && method === "GET") ||
        (Boolean(projectId) && parts[2] === "pixel-canvas")
      );
      const authenticatedUser = user;
      const getScope = () => resolveWorkspace({ user: authenticatedUser, req, url, projectId, write, pixelCanvas });
      const scope = resolveWorkspace ? await getScope() : { user, owner: user.username };
      const { owner } = scope;
      user = scope.user;
      const teamScoped = Boolean(resolveWorkspace && user.workspace?.kind === "team");
      const withWorkspace = (result) => teamScoped ? { ...result, workspace: user.workspace } : result;
      async function refreshTeamWriteAccess() {
        if (!teamScoped || !write) return;
        const current = await getScope();
        if (current.owner !== owner) throw creativeError("项目与团队作用域不一致", 403, "WORKSPACE_SCOPE_CHANGED");
        user = current.user;
      }
      if (parts.length === 1 && parts[0] === "capabilities" && method === "GET") {
        send(res, 200, await getCapabilities(user));
      } else if (parts.length === 1 && parts[0] === "projects" && method === "GET") {
        const pixelOnly = url.searchParams.get("surface") === "pixel-canvas";
        const destination = url.searchParams.get("assetProjectId");
        const listOptions = { pixelOnly };
        if (pixelOnly && destination !== null) {
          listOptions.assetProjectId = destination.trim() || null;
          await checkPixelDestination(owner, listOptions.assetProjectId, user);
        }
        const projects = pixelOnly ? store.list(owner, listOptions) : store.list(owner);
        send(res, 200, withWorkspace({ projects }));
      } else if (parts.length === 1 && (parts[0] === "launch" || parts[0] === "projects") && method === "POST") {
        const input = await readJson(req);
        if (parts[0] === "projects") {
          if (!input.pixelCanvas || typeof input.pixelCanvas !== "object" || Array.isArray(input.pixelCanvas)) {
            throw creativeError("请选择自由画布项目类型", 422, "PIXEL_CANVAS_REQUIRED");
          }
          input.blank = true;
        }
        if (input.pixelCanvas) await checkPixelDestination(owner, input.pixelCanvas.assetProjectId, user);
        await checkAssets(owner, input, null, user, Boolean(input.pixelCanvas));
        await refreshTeamWriteAccess();
        let result;
        if (teamScoped) {
          if (!launchProject) throw creativeError("团队画布创建尚未接通", 503, "TEAM_CANVAS_LAUNCH_UNAVAILABLE");
          result = await launchProject({ owner, input, user });
        } else {
          result = store.launch(owner, input);
          if (prepareProject) await prepareProject({ owner, project: result.project, attachmentAssetIds: input.attachmentAssetIds || [], user });
          if (!input.blank) result = dispatch(owner, result, input.launchId, user);
        }
        send(res, 200, withWorkspace(result));
      } else if (projectId) {
        if (parts.length === 2 && method === "GET") {
          send(res, 200, withWorkspace(store.get(owner, projectId, url.searchParams.get("conversationId"))));
        } else if (parts.length === 3 && parts[2] === "tasks" && method === "GET") {
          send(res, 200, { projectId, tasks: store.listTasks(owner, projectId) });
        } else if (parts.length === 3 && parts[2] === "canvas" && method === "PUT") {
          const input = await readJson(req);
          const current = store.get(owner, projectId);
          const priorAssetIds = new Set(current.canvas.nodes.map((node) => node.data.assetId).filter(Boolean));
          const attachmentAssetIds = (Array.isArray(input.nodes) ? input.nodes : []).map((node) => node.data?.assetId).filter((id) => id && !priorAssetIds.has(id));
          await checkAssets(owner, { attachmentAssetIds }, projectId, user);
          send(res, 200, store.updateCanvas(owner, projectId, input));
        } else if (parts.length === 3 && parts[2] === "pixel-canvas" && method === "PATCH") {
          const input = await readJson(req);
          const current = store.get(owner, projectId);
          if (Object.hasOwn(input, "assetProjectId") && input.assetProjectId != null && input.assetProjectId !== "") {
            await checkPixelDestination(owner, input.assetProjectId, user);
          }
          const previous = new Set(current.pixelCanvas?.document.layers.map((layer) => layer.assetId) || []);
          const layers = Array.isArray(input.document?.layers) ? input.document.layers : [];
          const attachmentAssetIds = [...new Set(layers.map((layer) =>
            typeof layer?.assetId === "string" ? layer.assetId.trim() : "").filter((id) => id && !previous.has(id)))];
          await checkAssets(owner, { attachmentAssetIds }, projectId, user, true);
          await refreshTeamWriteAccess();
          send(res, 200, withWorkspace(store.updatePixelCanvas(owner, projectId, input)));
        } else if (parts.length === 4 && parts[2] === "pixel-canvas" && parts[3] === "agent-scope" && ["GET", "POST"].includes(method)) {
          const snapshot = store.get(owner, projectId);
          if (!snapshot.pixelCanvas || !resolveAgentScope) throw creativeError("画布会话不可用", 404, "CANVAS_AGENT_SCOPE_NOT_FOUND");
          await refreshTeamWriteAccess();
          send(res, 200, withWorkspace(await resolveAgentScope({ owner, user, project: snapshot.project, write })));
        } else if (parts.length === 6 && parts[2] === "pixel-canvas" && parts[3] === "tools") {
          const [, , , , tool, action] = parts;
          const operation = pixelCanvasToolAction(tool, action);
          if (!operation) throw creativeError("画布工具操作不存在", 404, "CANVAS_TOOL_NOT_FOUND");
          if (method !== operation.method) throw creativeError("画布工具不支持此请求方法", 405, "METHOD_NOT_ALLOWED");
          const snapshot = store.get(owner, projectId);
          if (!runPixelCanvasTool) throw creativeError("画布图像处理尚未接通", 503, "CANVAS_TOOL_UNAVAILABLE");
          const body = operation.maxBody ? await readJson(req, operation.maxBody) : {};
          await refreshTeamWriteAccess();
          send(res, 200, await runPixelCanvasTool({ owner, user, snapshot, tool, action, body, searchParams: url.searchParams }));
        } else if (parts.length === 3 && parts[2] === "messages" && method === "POST") {
          const input = await readJson(req);
          store.get(owner, projectId);
          await checkAssets(owner, input, projectId, user);
          const result = store.appendMessage(owner, projectId, input);
          if (prepareProject) await prepareProject({ owner, project: result.project, attachmentAssetIds: input.attachmentAssetIds || [], user });
          send(res, 200, dispatch(owner, result, input.messageId, user));
        } else if (parts.length === 3 && parts[2] === "conversations" && method === "POST") {
          send(res, 200, store.createConversation(owner, projectId, await readJson(req)));
        } else if (parts.length === 5 && parts[2] === "nodes" && ["generate", "generation", "cancel"].includes(parts[4])) {
          const result = store.get(owner, projectId);
          const node = result.canvas.nodes.find((item) => item.id === parts[3]);
          if (!node) throw creativeError("节点不存在", 404, "NODE_NOT_FOUND");
          const context = { owner, ...result, node, user };
          if (parts[4] === "generate" && method === "POST") {
            const available = await getCapabilities(user);
            if (!generateNode || available.paidEnabled === false) throw creativeError(available.generationDisabledReason || "当前环境未开启真实生成，画布编辑和保存可正常使用。", 503, "GENERATION_DISABLED");
            const input = await readJson(req);
            const claimed = store.claimNodeGeneration(owner, projectId, node.id, input.generationId);
            if (!claimed.claimed) send(res, 200, claimed);
            else {
              let generation;
              try {
                generation = await generateNode({ ...context, ...claimed, node: claimed.canvas.nodes.find((n) => n.id === node.id), idempotencyKey: input.generationId });
              } catch (error) {
                // A failed HTTP call can hide a successful provider submit. Keep it locked until reconciled.
                const status = error.status || error.statusCode;
                generation = { status: error.definitive ? "failed" : "unknown", message: status && status < 500 ? error.message : "生成提交结果待核实，请刷新任务状态，避免重复提交。" };
              }
              send(res, 200, store.applyNodeGeneration(owner, projectId, node.id, input.generationId, generation));
            }
          } else if (parts[4] === "generation" && method === "GET") {
            if (!node.data.execution?.generationId) send(res, 200, { ...result, generation: null });
            else if (!readGeneration || ["succeeded", "failed", "cancelled", "unavailable", "expired"].includes(node.data.execution.status)) send(res, 200, { ...result, generation: node.data.execution });
            else {
              const generation = await readGeneration({ ...context, idempotencyKey: node.data.execution.generationId });
              send(res, 200, store.applyNodeGeneration(owner, projectId, node.id, node.data.execution.generationId, generation));
            }
          } else if (parts[4] === "cancel" && method === "POST") {
            if (!cancelGeneration) throw creativeError("当前执行器不支持取消", 503, "CANCEL_UNAVAILABLE");
            if (!node.data.execution?.generationId) throw creativeError("节点没有活动生成任务", 409, "GENERATION_NOT_FOUND");
            if (["succeeded", "failed", "cancelled", "unavailable", "expired"].includes(node.data.execution.status)) send(res, 200, { ...result, generation: node.data.execution });
            else {
              const generation = await cancelGeneration({ ...context, idempotencyKey: node.data.execution.generationId });
              send(res, 200, store.applyNodeGeneration(owner, projectId, node.id, node.data.execution.generationId, generation));
            }
          } else throw creativeError("请求方法不支持", 405, "METHOD_NOT_ALLOWED");
        } else throw creativeError("接口不存在", 404, "NOT_FOUND");
      } else throw creativeError("接口不存在", 404, "NOT_FOUND");
    } catch (error) {
      const status = error.status || error.statusCode || 500;
      send(res, status, { error: { code: error.code || "CREATIVE_REQUEST_FAILED", message: error.expose || error.status || status < 500 ? error.message : "创作服务暂时不可用，请稍后重试。" } });
    }
    return true;
  }
  return { handle, async drain() { await Promise.allSettled([...background]); } };
}
