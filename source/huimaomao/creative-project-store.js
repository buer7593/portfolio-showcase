import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "./sqlite.js";
import { initialPixelCanvasDocument, normalizePixelCanvasDocument, normalizePixelCanvasOrigin } from "./pixel-canvas-document.js";

const MODES = new Set(["auto", "image", "video"]);
const KINDS = new Set(["text", "image", "video", "reference"]);
const TERMINAL = new Set(["succeeded", "failed", "cancelled", "unavailable", "expired"]);
export function creativeError(message, status = 400, code = "INVALID_INPUT") {
  return Object.assign(new Error(message), { status, code });
}
function required(value, label, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw creativeError(`${label}无效`);
  return value.trim();
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
function hash(value) { return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex"); }
function mode(value = "auto") {
  if (!MODES.has(value)) throw creativeError("创作模式无效");
  return value;
}
function options(value = {}, max = 20000) {
  if (!value || Array.isArray(value) || typeof value !== "object" || JSON.stringify(value).length > max) throw creativeError("生成参数无效");
  return structuredClone(value);
}
function ids(value = []) {
  if (!Array.isArray(value) || value.length > 100) throw creativeError("引用数量无效");
  return [...new Set(value.map((id) => required(id, "引用ID")))];
}
function safeUrl(value) {
  return typeof value === "string" && (/^https?:\/\//i.test(value) || /^\/(?!\/)/.test(value)) && !/[\s\\]/.test(value);
}
function normalizeCanvas(input) {
  if (!Array.isArray(input.nodes) || input.nodes.length > 500 || !Array.isArray(input.edges) || input.edges.length > 1500) throw creativeError("画布节点或连线数量无效");
  const seen = new Set();
  const nodes = input.nodes.map((node) => {
    const id = required(node.id, "节点ID");
    if (seen.has(id)) throw creativeError("节点ID重复");
    seen.add(id);
    if (!node.position || !Number.isFinite(node.position.x) || !Number.isFinite(node.position.y) || !KINDS.has(node.data?.kind)) throw creativeError("节点类型或位置无效");
    const data = options(node.data, 150000);
    if (data.url && !safeUrl(data.url)) throw creativeError("素材地址无效");
    return { ...structuredClone(node), id, type: "creative", data, position: { x: node.position.x, y: node.position.y } };
  });
  const edgeIds = new Set();
  const edges = input.edges.map((edge) => {
    const id = required(edge.id, "连线ID");
    if (edgeIds.has(id) || !seen.has(edge.source) || !seen.has(edge.target)) throw creativeError("连线引用无效");
    edgeIds.add(id);
    return structuredClone(edge);
  });
  const viewport = input.viewport || { x: 0, y: 0, zoom: 1 };
  if (![viewport.x, viewport.y, viewport.zoom].every(Number.isFinite) || viewport.zoom < 0.05 || viewport.zoom > 8) throw creativeError("画布视口无效");
  return { nodes, edges, viewport: { x: viewport.x, y: viewport.y, zoom: viewport.zoom }, ...(input.preferences ? { preferences: { showMinimap: input.preferences.showMinimap === true } } : {}) };
}

export function createCreativeProjectStore({ dbPath } = {}) {
  if (!dbPath) throw new Error("Creative project store requires dbPath");
  let db;
  function load(owner, projectId, database = db) {
    const row = database.prepare("SELECT documentJson FROM creative_projects WHERE owner = ? AND id = ?").get(required(owner, "用户"), required(projectId, "项目ID"));
    if (!row) throw creativeError("项目不存在", 404, "PROJECT_NOT_FOUND");
    return JSON.parse(row.documentJson);
  }
  function snapshot(doc, conversationId) {
    const conversation = doc.conversations.find((item) => item.id === (conversationId || doc.currentConversationId)) || doc.conversations.at(-1);
    const execution = conversation?.messages.find((message) => message.execution?.status === "dispatching")?.execution || conversation?.messages.at(-1)?.execution || null;
    return structuredClone({ project: doc.project, canvas: doc.canvas, conversations: doc.conversations, conversation, execution, ...(doc.pixelCanvas ? { pixelCanvas: doc.pixelCanvas } : {}) });
  }
  function persist(doc, increment = true, database = db) {
    if (increment) doc.project.revision += 1;
    doc.project.updatedAt = new Date().toISOString();
    const previous = database.prepare("SELECT documentJson FROM creative_projects WHERE owner = ? AND id = ?").get(doc.project.owner, doc.project.id);
    const previousCanvas = previous ? JSON.parse(previous.documentJson).canvas : null;
    const canvasContent = ({ nodes, edges, viewport }) => ({ nodes, edges, viewport });
    // Conversation progress must not invalidate an unrelated in-flight canvas save.
    const canvasChanged = !previousCanvas || hash(canvasContent(previousCanvas)) !== hash(canvasContent(doc.canvas));
    doc.canvas.revision = (previousCanvas?.revision || 0) + (canvasChanged ? 1 : 0);
    doc.project.nodeCount = doc.canvas.nodes.length;
    doc.project.thumbnailUrl = doc.pixelCanvas?.document.layers.find((layer) => layer.type === "image" && !layer.hidden)?.url
      || doc.canvas.nodes.find((node) => ["image", "reference"].includes(node.data.kind) && node.data.url)?.data.url || null;
    const json = JSON.stringify(doc);
    if (Buffer.byteLength(json) > 8 * 1024 * 1024) throw creativeError("项目内容超过保存上限", 413, "PROJECT_TOO_LARGE");
    database.prepare("UPDATE creative_projects SET documentJson = ?, updatedAt = ? WHERE owner = ? AND id = ?").run(json, doc.project.updatedAt, doc.project.owner, doc.project.id);
  }
  function newConversation(title = "新对话", conversationId = randomUUID()) {
    return { id: required(conversationId, "会话ID"), title: String(title || "新对话").slice(0, 100), messages: [], createdAt: new Date().toISOString() };
  }
  function addInputNodes(doc, message) {
    const canvas = doc.canvas;
    const position = { x: canvas.nodes.length ? Math.max(...canvas.nodes.map((n) => n.position.x)) + 360 : 120, y: 160 };
    const input = { id: randomUUID(), type: "creative", position, data: { kind: "text", title: "创作目标", content: message.content, prompt: message.content, status: "ready", messageId: message.id } };
    const targets = [...message.selectedNodeIds];
    if (!targets.length) canvas.nodes.push(input);
    if (!targets.length && message.creationMode !== "auto") {
      const output = { id: randomUUID(), type: "creative", position: { x: position.x + 370, y: position.y }, data: { kind: message.creationMode, title: message.creationMode === "image" ? "图像创作" : "视频创作", content: "", prompt: message.content, status: "draft", generationOptions: message.generationOptions, messageId: message.id } };
      canvas.nodes.push(output);
      canvas.edges.push({ id: randomUUID(), source: input.id, target: output.id });
      targets.push(output.id);
    }
    if (!targets.length) targets.push(input.id);
    message.attachmentAssetIds.forEach((assetId, index) => {
      const reference = { id: randomUUID(), type: "creative", position: { x: position.x, y: position.y + 300 + index * 250 }, data: { kind: "reference", title: "参考素材", content: "", assetId, url: `/api/asset-library/media?id=${encodeURIComponent(assetId)}&variant=preview`, status: "ready" } };
      canvas.nodes.push(reference);
      targets.forEach((target) => canvas.edges.push({ id: randomUUID(), source: reference.id, target }));
    });
  }
  function normalizedMessage(input) {
    return { id: required(input.messageId, "消息ID"), content: required(input.content, "消息", 50000), creationMode: mode(input.creationMode), generationOptions: options(input.generationOptions), selectedNodeIds: ids(input.selectedNodeIds), attachmentAssetIds: ids(input.attachmentAssetIds) };
  }
  function readPixelMattingJob(owner, projectId, operationId) {
    const row = db.prepare("SELECT resultJson FROM creative_pixel_matting_jobs WHERE owner = ? AND projectId = ? AND operationId = ?").get(owner, projectId, operationId);
    return row ? JSON.parse(row.resultJson) : null;
  }
  return {
    async init() {
      if (dbPath !== ":memory:") await mkdir(path.dirname(dbPath), { recursive: true });
      db = new DatabaseSync(dbPath);
      db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
      db.exec(`CREATE TABLE IF NOT EXISTS creative_projects (id TEXT PRIMARY KEY, owner TEXT NOT NULL, launchId TEXT NOT NULL, launchHash TEXT NOT NULL, updatedAt TEXT NOT NULL, documentJson TEXT NOT NULL, UNIQUE(owner, launchId));
        CREATE INDEX IF NOT EXISTS idx_creative_owner_updated ON creative_projects(owner, updatedAt DESC);
        CREATE TABLE IF NOT EXISTS creative_dispatches (owner TEXT NOT NULL, projectId TEXT NOT NULL, messageId TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(owner, projectId, messageId));
        CREATE TABLE IF NOT EXISTS creative_generations (owner TEXT NOT NULL, projectId TEXT NOT NULL, nodeId TEXT NOT NULL, generationId TEXT NOT NULL, requestHash TEXT NOT NULL, resultJson TEXT NOT NULL, PRIMARY KEY(owner, projectId, generationId));
        CREATE TABLE IF NOT EXISTS creative_pixel_matting_jobs (owner TEXT NOT NULL, projectId TEXT NOT NULL, operationId TEXT NOT NULL, billingScope TEXT NOT NULL, reservedMicros INTEGER NOT NULL DEFAULT 0, resultJson TEXT NOT NULL, PRIMARY KEY(owner, projectId, operationId));
        CREATE INDEX IF NOT EXISTS idx_creative_matting_scope ON creative_pixel_matting_jobs(billingScope);
        CREATE TABLE IF NOT EXISTS creative_pixel_generation_batches (owner TEXT NOT NULL, projectId TEXT NOT NULL, operationId TEXT NOT NULL, actor TEXT NOT NULL, resultJson TEXT NOT NULL, PRIMARY KEY(owner, projectId, operationId));
        CREATE INDEX IF NOT EXISTS idx_pixel_generation_actor ON creative_pixel_generation_batches(owner, projectId, actor);`);
    },
    close() { db?.close(); db = null; },
    list(owner, { pixelOnly = false, assetProjectId } = {}) {
      required(owner, "用户");
      const scoped = assetProjectId !== undefined;
      const destination = assetProjectId == null ? null : required(assetProjectId, "归属项目ID");
      return db.prepare(`SELECT documentJson FROM creative_projects WHERE owner = ?
        AND (? = 0 OR json_type(documentJson, '$.project.pixelCanvas') = 'object')
        AND (? = 0 OR json_extract(documentJson, '$.project.pixelCanvas.assetProjectId') IS ?)
        ORDER BY updatedAt DESC LIMIT 200`).all(owner, (pixelOnly || scoped) ? 1 : 0, scoped ? 1 : 0, destination).map((row) => JSON.parse(row.documentJson).project);
    },
    get(owner, projectId, conversationId) { return snapshot(load(owner, projectId), conversationId); },
    listTasks(owner, projectId) {
      const doc = load(owner, projectId);
      const normalizedOwner = required(owner, "用户");
      const normalizedProjectId = required(projectId, "项目ID");
      const dispatches = db.prepare(`
        SELECT messageId, status
        FROM creative_dispatches
        WHERE owner = ? AND projectId = ?
      `).all(normalizedOwner, normalizedProjectId);
      const tasks = dispatches.map((dispatch) => {
        const conversation = doc.conversations.find((item) => item.messages.some((message) => message.id === dispatch.messageId));
        const message = conversation?.messages.find((item) => item.id === dispatch.messageId);
        return {
          id: `run:${dispatch.messageId}`,
          kind: "agent_run",
          projectId: doc.project.id,
          runId: message?.execution?.runId || `creative-run:${dispatch.messageId}`,
          threadId: message?.execution?.threadId || conversation?.id || doc.currentConversationId,
          messageId: dispatch.messageId,
          status: message?.execution?.status || dispatch.status,
          updatedAt: message?.execution?.updatedAt || message?.createdAt || doc.project.updatedAt
        };
      });
      const generations = db.prepare(`
        SELECT nodeId, generationId, resultJson
        FROM creative_generations
        WHERE owner = ? AND projectId = ?
      `).all(normalizedOwner, normalizedProjectId);
      for (const generation of generations) {
        const execution = JSON.parse(generation.resultJson);
        const node = doc.canvas.nodes.find((item) => item.id === generation.nodeId);
        const threadId = doc.conversations.find((conversation) => conversation.messages.some((message) => message.id === node?.data?.messageId))?.id || doc.currentConversationId;
        tasks.push({
          id: `generation:${generation.generationId}`,
          kind: "creative_generation",
          projectId: doc.project.id,
          runId: execution.runId || `creative-generation:${generation.generationId}`,
          threadId,
          nodeId: generation.nodeId,
          generationId: generation.generationId,
          mediaKind: node?.data?.kind || execution.kind || null,
          status: execution.status || "unknown",
          taskId: execution.taskId || null,
          updatedAt: execution.updatedAt || doc.project.updatedAt
        });
      }
      return tasks.sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
    },
    updatePixelCanvas(owner, projectId, input) {
      const document = normalizePixelCanvasDocument(input.document);
      if (!Number.isSafeInteger(input.revision) || input.revision < 0) throw creativeError("像素画布版本无效");
      return db.transaction(() => {
        const doc = load(owner, projectId);
        const previous = doc.pixelCanvas;
        const revision = previous?.revision ?? 0;
        const currentOrigin = doc.project.pixelCanvas ?? normalizePixelCanvasOrigin({ source: { type: "creative_project", id: projectId } });
        const origin = Object.hasOwn(input, "assetProjectId")
          ? normalizePixelCanvasOrigin({ ...currentOrigin, assetProjectId: input.assetProjectId }) : currentOrigin;
        if (previous && input.revision <= revision && origin.assetProjectId === previous.assetProjectId && hash(previous.document) === hash(document)) return snapshot(doc);
        if (input.revision !== revision) throw creativeError("像素画布已在另一处更新，请重新载入服务器版本", 409, "PIXEL_CANVAS_REVISION_CONFLICT");
        doc.project.pixelCanvas = origin;
        doc.pixelCanvas = { ...origin, revision: revision + 1, document };
        persist(doc);
        return snapshot(doc);
      }).immediate();
    },
    getPixelMattingJob(owner, projectId, operationId) {
      load(owner, projectId);
      return readPixelMattingJob(owner, projectId, operationId);
    },
    createPixelMattingJob(owner, projectId, job) {
      return db.transaction(() => {
        load(owner, projectId);
        const existing = readPixelMattingJob(owner, projectId, job.operationId);
        if (existing) {
          if (existing.estimateSha256 !== job.estimateSha256) throw creativeError("抠图操作ID已被使用", 409, "IDEMPOTENCY_CONFLICT");
          return existing;
        }
        db.prepare("INSERT INTO creative_pixel_matting_jobs(owner, projectId, operationId, billingScope, resultJson) VALUES (?, ?, ?, ?, ?)").run(owner, projectId, job.operationId, job.quote?.scope ?? "", JSON.stringify(job));
        return job;
      }).immediate();
    },
    advancePixelMattingJob(owner, projectId, operationId, expected, patch, { budget, releaseReservation = false } = {}) {
      return db.transaction(() => {
        load(owner, projectId);
        const job = readPixelMattingJob(owner, projectId, operationId);
        if (!job) throw creativeError("抠图操作不存在", 404, "CANVAS_MATTING_OPERATION");
        if (!expected.includes(job.status)) return { job, changed: false };
        if (budget) {
          if (budget.scope !== job.quote.scope || budget.unitMicros !== job.quote.unitMicros || budget.maximumMicros !== job.quote.maximumMicros) throw creativeError("抠图额度与报价不符", 409, "CANVAS_MATTING_ESTIMATE");
          const { total } = db.prepare("SELECT COALESCE(SUM(reservedMicros), 0) AS total FROM creative_pixel_matting_jobs WHERE billingScope = ?").get(budget.scope);
          if (!Number.isSafeInteger(total) || budget.unitMicros > budget.maximumMicros - total) throw creativeError("抠图操作超出已核定额度", 409, "CANVAS_MATTING_BUDGET");
        }
        const updated = { ...job, ...patch };
        db.prepare(`UPDATE creative_pixel_matting_jobs SET resultJson = ?,
          reservedMicros = CASE WHEN ? THEN 0 ELSE reservedMicros + ? END
          WHERE owner = ? AND projectId = ? AND operationId = ?`)
          .run(JSON.stringify(updated), Number(releaseReservation), budget?.unitMicros ?? 0, owner, projectId, operationId);
        return { job: updated, changed: true };
      }).immediate();
    },
    getPixelGeneration(owner, projectId, operationId) {
      const row = db.prepare("SELECT resultJson FROM creative_pixel_generation_batches WHERE owner=? AND projectId=? AND operationId=?").get(owner, projectId, operationId);
      return row ? JSON.parse(row.resultJson) : null;
    },
    listPixelGenerations(owner, projectId, actor) {
      return db.prepare("SELECT resultJson FROM creative_pixel_generation_batches WHERE owner=? AND projectId=? AND actor=? ORDER BY rowid DESC LIMIT 50")
        .all(owner, projectId, actor).map(row => JSON.parse(row.resultJson));
    },
    createPixelGeneration(owner, projectId, batch) {
      return db.transaction(() => {
        const existing = this.getPixelGeneration(owner, projectId, batch.operationId);
        if (existing) {
          if (existing.actor !== batch.actor) throw creativeError("只有原操作人可访问该批次", 403, "CANVAS_GENERATION_ACTOR");
          if (existing.requestSha256 !== batch.requestSha256) throw creativeError("操作 ID 已绑定其他生图输入", 409, "IDEMPOTENCY_CONFLICT");
          return existing;
        }
        db.prepare("INSERT INTO creative_pixel_generation_batches VALUES (?,?,?,?,?)").run(owner, projectId, batch.operationId, batch.actor, JSON.stringify(batch));
        return batch;
      }).immediate();
    },
    advancePixelGenerationItem(owner, projectId, operationId, index, expectedStatus, patch) {
      return db.transaction(() => {
        const batch = this.getPixelGeneration(owner, projectId, operationId);
        const item = batch.items[index];
        if (item.status !== expectedStatus) return null;
        batch.items[index] = { ...item, ...patch };
        db.prepare("UPDATE creative_pixel_generation_batches SET resultJson=? WHERE owner=? AND projectId=? AND operationId=?")
          .run(JSON.stringify(batch), owner, projectId, operationId);
        return batch.items[index];
      }).immediate();
    },
    launch(owner, input, { transactionDatabase } = {}) {
      const database = transactionDatabase ?? db;
      required(owner, "用户");
      const launchId = required(input.launchId, "启动ID");
      const normalized = { goal: input.blank ? "" : required(input.goal, "创作目标", 50000), blank: Boolean(input.blank), creationMode: mode(input.creationMode), generationOptions: options(input.generationOptions), attachmentAssetIds: ids(input.attachmentAssetIds) };
      if (input.pixelCanvas !== undefined) {
        normalized.pixelCanvas = normalizePixelCanvasOrigin(input.pixelCanvas);
        normalized.title = typeof input.title === "string" && input.title.trim() ? required(input.title, "画布标题", 120) : "未命名画布";
      }
      const launchHash = hash(normalized);
      const launch = () => {
        const row = database.prepare("SELECT id, launchHash FROM creative_projects WHERE owner = ? AND launchId = ?").get(owner, launchId);
        if (row) {
          if (row.launchHash !== launchHash) throw creativeError("此启动ID已用于另一条需求", 409, "IDEMPOTENCY_CONFLICT");
          return snapshot(load(owner, row.id, database));
        }
        const id = randomUUID();
        const now = new Date().toISOString();
        const conversation = newConversation(normalized.goal.slice(0, 32) || "新对话");
        const doc = { project: { id, owner, unifiedProjectId: id, assetProjectId: id, title: normalized.goal.slice(0, 32) || "未命名项目", creationMode: normalized.creationMode, generationOptions: normalized.generationOptions, attachmentAssetIds: normalized.attachmentAssetIds, revision: 1, createdAt: now, updatedAt: now, type: "creative", launchId }, canvas: { revision: 1, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }, conversations: [conversation], currentConversationId: conversation.id };
        if (normalized.pixelCanvas) {
          doc.project.title = normalized.title;
          doc.project.pixelCanvas = normalized.pixelCanvas;
          doc.pixelCanvas = {
            ...normalized.pixelCanvas,
            revision: 1,
            document: initialPixelCanvasDocument(normalized.pixelCanvas, normalized.attachmentAssetIds)
          };
        }
        if (!normalized.blank) {
          const message = { ...normalizedMessage({ messageId: launchId, content: normalized.goal, ...normalized }), role: "user", createdAt: now };
          message.requestHash = hash({ ...normalizedMessage({ messageId: launchId, content: normalized.goal, ...normalized }), conversationId: conversation.id });
          conversation.messages.push(message);
          addInputNodes(doc, message);
        }
        database.prepare("INSERT INTO creative_projects(id,owner,launchId,launchHash,updatedAt,documentJson) VALUES(?,?,?,?,?,?)").run(id, owner, launchId, launchHash, now, JSON.stringify(doc));
        persist(doc, false, database);
        return snapshot(doc);
      };
      return transactionDatabase ? launch() : db.transaction(launch)();
    },
    updateCanvas(owner, projectId, input) {
      const canvas = normalizeCanvas(input);
      return db.transaction(() => {
        const doc = load(owner, projectId);
        if (input.expectedRevision !== doc.canvas.revision) throw creativeError("画布已在另一处更新，请重新载入服务器版本", 409, "REVISION_CONFLICT");
        for (const previous of doc.canvas.nodes) {
          if (previous.data.execution?.generationId && !TERMINAL.has(previous.data.execution.status) && !canvas.nodes.some((node) => node.id === previous.id)) throw creativeError("请先取消活动生成任务，再删除节点", 409, "GENERATION_ACTIVE");
        }
        for (const node of canvas.nodes) {
          const previous = doc.canvas.nodes.find((item) => item.id === node.id);
          // Task state and generated asset bindings are server owned, even when a client sends them back.
          for (const key of ["execution", "taskId", "runId", "providerTaskId", "generationId"]) {
            delete node.data[key];
            if (previous?.data[key] !== undefined) node.data[key] = previous.data[key];
          }
          if (previous?.data.execution) {
            for (const key of ["assetId", "url", "status", "kind"]) {
              delete node.data[key];
              if (previous.data[key] !== undefined) node.data[key] = previous.data[key];
            }
          } else if (["submitting", "queued", "running", "succeeded"].includes(node.data.status)) node.data.status = "draft";
        }
        doc.canvas = { ...canvas, revision: doc.project.revision };
        persist(doc);
        return snapshot(doc);
      })();
    },
    appendMessage(owner, projectId, input) {
      const message = normalizedMessage(input);
      return db.transaction(() => {
        const doc = load(owner, projectId);
        const conversationId = input.conversationId || doc.currentConversationId;
        const requestHash = hash({ ...message, conversationId });
        for (const conversation of doc.conversations) {
          const prior = conversation.messages.find((item) => item.id === message.id);
          if (prior) {
            if (prior.requestHash !== requestHash) throw creativeError("此消息ID已用于另一条消息", 409, "IDEMPOTENCY_CONFLICT");
            return snapshot(doc, conversation.id);
          }
        }
        const conversation = doc.conversations.find((item) => item.id === conversationId);
        if (!conversation) throw creativeError("会话不属于此项目", 404, "CONVERSATION_NOT_FOUND");
        if (message.selectedNodeIds.some((id) => !doc.canvas.nodes.some((node) => node.id === id))) throw creativeError("引用节点不属于此项目");
        conversation.messages.push({ ...message, requestHash, role: "user", createdAt: new Date().toISOString() });
        doc.currentConversationId = conversationId;
        doc.project.creationMode = message.creationMode;
        doc.project.generationOptions = message.generationOptions;
        doc.project.attachmentAssetIds = [...new Set([...(doc.project.attachmentAssetIds || []), ...message.attachmentAssetIds])];
        if (doc.project.title === "未命名项目") doc.project.title = message.content.slice(0, 32);
        addInputNodes(doc, message);
        persist(doc);
        return snapshot(doc, conversationId);
      })();
    },
    createConversation(owner, projectId, input = {}) {
      return db.transaction(() => {
        const doc = load(owner, projectId);
        const conversation = newConversation(input.title, input.conversationId);
        const prior = doc.conversations.find((item) => item.id === conversation.id);
        if (prior) return snapshot(doc, prior.id);
        doc.conversations.push(conversation);
        doc.currentConversationId = conversation.id;
        persist(doc);
        return snapshot(doc);
      })();
    },
    claimDispatch(owner, projectId, messageId) {
      return db.transaction(() => {
        const doc = load(owner, projectId);
        const message = doc.conversations.flatMap((c) => c.messages).find((m) => m.id === messageId && m.role === "user");
        if (!message) throw creativeError("消息不存在", 404);
        const claimed = db.prepare("INSERT OR IGNORE INTO creative_dispatches(owner,projectId,messageId,status) VALUES(?,?,?,'dispatching')").run(owner, projectId, messageId).changes === 1;
        if (claimed) {
          message.execution = { status: "dispatching", message: "Agent正在处理创作需求。" };
          persist(doc);
        }
        return claimed;
      })();
    },
    applyDispatch(owner, projectId, messageId, result = {}) {
      return db.transaction(() => {
        const doc = load(owner, projectId);
        const conversation = doc.conversations.find((c) => c.messages.some((m) => m.id === messageId));
        if (!conversation) throw creativeError("消息不存在", 404);
        const message = conversation.messages.find((m) => m.id === messageId);
        if (conversation.messages.some((m) => m.id === `assistant_${messageId}`)) return snapshot(doc, conversation.id);
        const execution = { ...options(result.execution || { status: "unavailable", message: "Agent未配置，需求已保存，可继续编辑画布。" }), projectId: doc.project.id, runId: result.execution?.runId || `creative-run:${messageId}`, threadId: conversation.id, updatedAt: new Date().toISOString() };
        const nodes = [...doc.canvas.nodes];
        for (const node of result.nodes || []) {
          if (message.creationMode === "image" && node.data?.kind === "video") throw creativeError("生图模式不允许Agent生成视频", 409, "CREATION_MODE_CONFLICT");
          if (nodes.some((n) => n.id === node.id)) throw creativeError("Agent新增节点ID重复");
          nodes.push(node);
        }
        for (const update of result.nodeUpdates || []) {
          const index = nodes.findIndex((n) => n.id === update.id);
          if (index < 0) throw creativeError("Agent引用节点不存在");
          if (message.creationMode === "image" && (update.data?.kind === "video" || nodes[index].data.kind === "video")) throw creativeError("生图模式不允许Agent生成视频", 409, "CREATION_MODE_CONFLICT");
          nodes[index] = { ...nodes[index], data: { ...nodes[index].data, ...update.data } };
        }
        doc.canvas = { ...normalizeCanvas({ ...doc.canvas, nodes, edges: [...doc.canvas.edges, ...(result.edges || [])] }), revision: doc.project.revision };
        message.execution = execution;
        conversation.messages.push({ id: `assistant_${messageId}`, role: "assistant", content: String(result.content || execution.message || "需求已保存。"), createdAt: new Date().toISOString(), execution });
        persist(doc);
        db.prepare("UPDATE creative_dispatches SET status = ? WHERE owner = ? AND projectId = ? AND messageId = ?").run(execution.status || "completed", owner, projectId, messageId);
        return snapshot(doc, conversation.id);
      })();
    },
    claimNodeGeneration(owner, projectId, nodeId, generationId) {
      required(generationId, "生成ID");
      return db.transaction(() => {
        const doc = load(owner, projectId);
        const node = doc.canvas.nodes.find((n) => n.id === nodeId);
        if (!node || !["image", "video"].includes(node.data.kind)) throw creativeError("请选择图片或视频节点", 404, "NODE_NOT_FOUND");
        if (doc.project.creationMode === "image" && node.data.kind === "video") throw creativeError("请先切换为生视频模式", 409, "CREATION_MODE_CONFLICT");
        const requestHash = hash({ nodeId, kind: node.data.kind, prompt: node.data.prompt, generationOptions: node.data.generationOptions });
        const prior = db.prepare("SELECT nodeId,requestHash,resultJson FROM creative_generations WHERE owner=? AND projectId=? AND generationId=?").get(owner, projectId, generationId);
        if (prior) {
          if (prior.nodeId !== nodeId || prior.requestHash !== requestHash) throw creativeError("生成ID已用于另一项生成", 409, "IDEMPOTENCY_CONFLICT");
          return { claimed: false, ...snapshot(doc), generation: JSON.parse(prior.resultJson) };
        }
        if (node.data.execution?.generationId && !TERMINAL.has(node.data.execution.status)) throw creativeError("此节点已有生成任务", 409, "GENERATION_ACTIVE");
        const execution = { projectId: doc.project.id, runId: `creative-generation:${generationId}`, generationId, status: "submitting", updatedAt: new Date().toISOString() };
        db.prepare("INSERT INTO creative_generations VALUES(?,?,?,?,?,?)").run(owner, projectId, nodeId, generationId, requestHash, JSON.stringify(execution));
        node.data.execution = execution;
        node.data.status = "submitting";
        persist(doc);
        return { claimed: true, ...snapshot(doc), generation: execution };
      })();
    },
    applyNodeGeneration(owner, projectId, nodeId, generationId, result) {
      return db.transaction(() => {
        const doc = load(owner, projectId);
        const node = doc.canvas.nodes.find((n) => n.id === nodeId);
        const row = db.prepare("SELECT resultJson FROM creative_generations WHERE owner=? AND projectId=? AND nodeId=? AND generationId=?").get(owner, projectId, nodeId, generationId);
        if (!row || !node) throw creativeError("生成任务不存在", 404);
        const execution = { ...JSON.parse(row.resultJson), ...options(result), generationId, updatedAt: new Date().toISOString() };
        if (execution.url && !safeUrl(execution.url)) throw creativeError("生成素材地址无效");
        db.prepare("UPDATE creative_generations SET resultJson=? WHERE owner=? AND projectId=? AND generationId=?").run(JSON.stringify(execution), owner, projectId, generationId);
        if (node.data.execution?.generationId === generationId) {
          node.data = { ...node.data, status: execution.status, execution, ...(execution.url ? { url: execution.url } : {}), ...(execution.assetId ? { assetId: execution.assetId } : {}) };
          persist(doc);
        }
        return { ...snapshot(doc), generation: execution };
      })();
    }
  };
}
