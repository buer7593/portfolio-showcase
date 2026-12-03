import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import Ajv from "ajv";
import { DatabaseSync } from "./sqlite.js";
import { normalizeMandramaCanvasView } from "./src/mandrama-canvas/canvas-state.js";
import {stampCanvasComments,isCanvasMarkup,pruneCanvasGroups,moveCanvasGroup} from './src/mandrama-canvas/canvas-markup.js';
import { normalizeWorkflow } from "./public/canvas-workflows.js";
import { normalizePrevisScene } from "./src/mandrama-canvas/previs-state.js";
import { agentToolContract } from "./agent-tool-contracts.js";
import {MANDRAMA_LIMITS} from './public/mandrama-limits.js';
import { createMandramaFusionStore } from "./src/mandrama/fusion-store.js";
import {createComplianceCheck,assertComplianceAllowed,reviewComplianceCheck,hasPrivatePublicationReference} from './src/mandrama/compliance.js';
import {createGenerationComplianceRepository} from './src/mandrama/generation-compliance.js';

const MANDRAMA_STAGES = Object.freeze([
  Object.freeze({ id: "intake", number: 1, title: "内容接入与正史体检" }),
  Object.freeze({ id: "series", number: 2, title: "总设定与卷章规划" }),
  Object.freeze({ id: "episodes", number: 3, title: "章节与分集剧本" }),
  Object.freeze({ id: "assets", number: 4, title: "角色、场景与道具资产" }),
  Object.freeze({ id: "storyboard", number: 5, title: "导演与分镜" }),
  Object.freeze({ id: "roughcut", number: 6, title: "静态分镜" }),
  Object.freeze({ id: "dynamic", number: 7, title: "动态镜头" }),
  Object.freeze({ id: "delivery", number: 8, title: "验收与交付" })
]);

const MANDRAMA_WORKFLOW_VERSION = 2;
const canvasArgumentAjv = new Ajv({ strict: true, allErrors: true });
const canvasArgumentValidators = Object.fromEntries(["update", "restore"].map(action => [action,
  canvasArgumentAjv.compile(agentToolContract(`mandrama.canvas.${action}`).inputSchema)
]));
const MANDRAMA_LEGACY_STAGE_MAP = Object.freeze([
  Object.freeze({ legacyNumber: 1, legacyId: "intake", currentNumber: 1, currentId: "intake" }),
  Object.freeze({ legacyNumber: 2, legacyId: "series", currentNumber: 2, currentId: "series" }),
  Object.freeze({ legacyNumber: 3, legacyId: "episodes", currentNumber: 3, currentId: "episodes" }),
  Object.freeze({ legacyNumber: 4, legacyId: "storyboard", currentNumber: 5, currentId: "storyboard" }),
  Object.freeze({ legacyNumber: 5, legacyId: "assets", currentNumber: 4, currentId: "assets" }),
  Object.freeze({ legacyNumber: 6, legacyId: "roughcut", currentNumber: 6, currentId: "roughcut" }),
  Object.freeze({ legacyNumber: 7, legacyId: "dynamic", currentNumber: 7, currentId: "dynamic" }),
  Object.freeze({ legacyNumber: 8, legacyId: "delivery", currentNumber: 8, currentId: "delivery" })
]);

const STAGE_PREREQUISITES = Object.freeze({
  intake: Object.freeze([]),
  series: Object.freeze(["intake"]),
  episodes: Object.freeze(["series"]),
  assets: Object.freeze(["episodes"]),
  storyboard: Object.freeze(["assets"]),
  roughcut: Object.freeze(["storyboard"]),
  dynamic: Object.freeze(["roughcut"]),
  delivery: Object.freeze(["dynamic"])
});

const STAGE_NEXT_ACTIONS = Object.freeze({
  intake: "导入原始内容并完成正史体检",
  series: "确认总设定、卷结构和章节规划",
  episodes: "生成并人工批准章节与分集剧本",
  assets: "提取角色、场景与道具，并完成母版资产",
  storyboard: "完成导演设计、分镜和提示词方案",
  roughcut: "生成静态分镜并确认叙事与节奏",
  dynamic: "估价并人工授权后生成、确认动态镜头",
  delivery: "完成成片验收、输出和归档"
});

const EPISODE_INVALIDATION_TARGETS = Object.freeze({
  intake: Object.freeze(["assets", "storyboard", "roughcut", "dynamic", "delivery"]),
  series: Object.freeze(["assets", "storyboard", "roughcut", "dynamic", "delivery"]),
  episodes: Object.freeze(["assets", "storyboard", "roughcut", "dynamic", "delivery"]),
  assets: Object.freeze(["assets", "storyboard", "roughcut", "dynamic", "delivery"]),
  storyboard: Object.freeze(["storyboard", "roughcut", "dynamic", "delivery"]),
  roughcut: Object.freeze(["roughcut", "dynamic", "delivery"]),
  dynamic: Object.freeze(["dynamic", "delivery"]),
  delivery: Object.freeze(["delivery"])
});

const CONTENT_KINDS = new Set([
  "idea",
  "novel",
  "outline",
  "complete_script",
  "episode_scripts",
  "storyboard_script"
]);
const INTAKE_MODES = new Set(["original", "inspect", "complete_after_confirm", "optimized_copy"]);

// Arguments are validated against the shared Agent schema before this reducer runs.
// Only editable draft nodes are changed; generated business records stay authoritative.
function applyMandramaCanvasOperations(view, operations) {
  const next = normalizeMandramaCanvasView(structuredClone(view || {}));
  const nodes = new Map(next.freeNodes.map(node => [node.id, node]));
  const edges = new Map(next.freeEdges.map(edge => [edge.id, edge]));
  const conflict = message => { throw Object.assign(new Error(message), { statusCode: 409 }); };
  for (const operation of operations) {
    if (operation.type === "node.add") {
      const { id, kind, label, summary = "", prompt = "", position,markup } = operation.node;
      if(markup&&!['group','comment','overlay'].includes(kind))conflict('只有编组、评论或覆盖层可保存标注属性');
      if (nodes.has(id) || next.nodes.some(node => node.id === id)) conflict("画布节点已存在");
      nodes.set(id, { id, type: kind, position, data: { userCreated: true, label, stageId: "unorganized", status: "draft", draftRevision: 1,...(markup?{markup}:{}), presentation: { summary, prompt } } });
    } else if (operation.type === "node.update") {
      const node = nodes.get(operation.id);
      if (!node) conflict("找不到可编辑的画布节点");
      const { position, label, summary, prompt,markup } = operation.fields;
      if(position&&node.type==='group')for(const moved of moveCanvasGroup([...nodes.values()],node.id,position))nodes.set(moved.id,moved);
      if(markup&&!isCanvasMarkup(node))conflict('只有编组、评论或覆盖层可保存标注属性');
      if (prompt !== undefined && node.data.workflow) conflict("工作流生成参数请在专用编辑器中修改");
      nodes.set(node.id, { ...node, ...(position ? { position } : {}), data: { ...node.data,...(markup?{markup:{...node.data.markup,...markup}}:{}),
        ...(label !== undefined ? { label } : {}), draftRevision: node.data.draftRevision + 1,
        presentation: { ...node.data.presentation, ...(summary !== undefined ? { summary } : {}), ...(prompt !== undefined ? { prompt } : {}) }
      } });
    } else if (operation.type === "node.remove") {
      if (!nodes.delete(operation.id)) conflict("找不到可编辑的画布节点");
      for (const [id, edge] of edges) if (edge.source === operation.id || edge.target === operation.id) edges.delete(id);
      next.nodes = next.nodes.filter(node => node.id !== operation.id);
    } else if (operation.type === "edge.add") {
      if (edges.has(operation.id)) conflict("画布连线已存在");
      if (operation.source === operation.target || !nodes.has(operation.source) || !nodes.has(operation.target)||isCanvasMarkup(nodes.get(operation.source))||isCanvasMarkup(nodes.get(operation.target))) conflict("连线必须连接两个现有内容草稿节点");
      edges.set(operation.id, { id: operation.id, source: operation.source, target: operation.target });
    } else if (operation.type === "edge.remove") {
      if (!edges.delete(operation.id)) conflict("画布连线不存在");
    } else conflict("不支持的画布操作");
  }
  if (nodes.size > 300 || edges.size > 1000) conflict("画布节点或连线数量超出上限");
  next.freeNodes = pruneCanvasGroups([...nodes.values()]); next.freeEdges = [...edges.values()];
  // A moved draft must not be restored to an older layout position during hydration.
  const positions = new Map(next.freeNodes.map(node => [node.id, node.position]));
  next.nodes = next.nodes.map(node => positions.has(node.id) ? { ...node, position: positions.get(node.id) } : node);
  return normalizeMandramaCanvasView(next);
}
function createMandramaStore({ dbPath, logger = console, onChange = null } = {}) {
  if (!dbPath) throw new Error("Mandrama store requires dbPath");
  let db = null;
  let fusionStore = null;

  function requireDb() {
    if (!db) throw new Error("Mandrama store is not initialized");
    return db;
  }

  function notifyChange(project) {
    if (typeof onChange !== "function") return;
    Promise.resolve(onChange(structuredClone(project))).catch((error) => {
      logger.warn?.(`Mandrama cache notification skipped: ${error.message}`);
    });
  }

  function canvasTransaction(operation) {
    const database = requireDb();
    database.exec("BEGIN IMMEDIATE");
    try { const result = operation(database); database.exec("COMMIT"); return result; }
    catch (error) { database.exec("ROLLBACK"); throw error; }
  }

  function canvasState(owner, projectId) {
    const database = requireDb();
    const project = database.prepare("SELECT projectJson FROM mandrama_projects WHERE owner = ? AND id = ?").get(owner, projectId);
    if (!project) throw storeError(404, "漫剧项目不存在");
    const current = database.prepare("SELECT revision, updatedAt, viewJson FROM mandrama_canvas_views WHERE owner = ? AND projectId = ?").get(owner, projectId);
    const latest = database.prepare("SELECT MAX(revision) AS revision FROM mandrama_canvas_versions WHERE owner = ? AND projectId = ?").get(owner, projectId);
    return { project: safeJson(project.projectJson), current, revision: Math.max(Number(current?.revision || 0), Number(latest?.revision || 0)) };
  }

  function writeCanvasSnapshot(owner, projectId, state, view, operation, actor=owner) {
    const database = requireDb(), revision = state.revision + 1, updatedAt = new Date().toISOString();
    const normalizedView = stampCanvasComments(state.current?safeJson(state.current.viewJson):null,view === null ? null : normalizeMandramaCanvasView({ ...view, projectRevision: Number(state.project.revision) }),{actor,at:updatedAt,trustedRestore:operation==='restore'});
    const viewJson = JSON.stringify(normalizedView);
    database.prepare("INSERT INTO mandrama_canvas_versions(owner, projectId, revision, updatedAt, operation, viewJson) VALUES (?, ?, ?, ?, ?, ?)")
      .run(owner, projectId, revision, updatedAt, operation, viewJson);
    if (normalizedView === null) database.prepare("DELETE FROM mandrama_canvas_views WHERE owner = ? AND projectId = ?").run(owner, projectId);
    else database.prepare(`INSERT INTO mandrama_canvas_views(owner, projectId, revision, updatedAt, viewJson) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(owner, projectId) DO UPDATE SET revision = excluded.revision, updatedAt = excluded.updatedAt, viewJson = excluded.viewJson`)
      .run(owner, projectId, revision, updatedAt, viewJson);
    return normalizedView === null ? null : { projectId, revision, updatedAt, view: normalizedView };
  }

  function mutateCanvas(owner, projectId, action, args, operationId, actor=owner) {
    const normalizedOwner = normalizeOwner(owner), normalizedId = normalizeId(projectId);
    if (!canvasArgumentValidators[action]?.({ projectId: normalizedId, ...args })
        || typeof operationId !== "string" || !/^[A-Za-z0-9._:-]{1,200}$/.test(operationId)) throw storeError(400, "画布操作参数或操作编号无效");
    const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
    const argumentsSha256 = createHash("sha256").update(JSON.stringify(canonical({ action, ...args }))).digest("hex");
    return canvasTransaction(database => {
      const state = canvasState(normalizedOwner, normalizedId);
      if (state.project.canvasMode !== "free") throw storeError(409, "此操作只适用于自由画布，不能修改业务正史");
      const prior = database.prepare("SELECT argumentsSha256, responseJson FROM mandrama_canvas_operations WHERE owner = ? AND projectId = ? AND operationId = ?").get(normalizedOwner, normalizedId, operationId);
      if (prior) {
        if (prior.argumentsSha256 !== argumentsSha256) throw storeError(409, "操作编号已绑定其他画布参数");
        const response = JSON.parse(prior.responseJson);
        if(response.receipt.actor&&response.receipt.actor!==actor)throw storeError(403,'原画布操作属于另一账号');
        return { ...response, receipt: { ...response.receipt, reused: true } };
      }
      if (state.revision !== args.expectedRevision) throw storeError(409, "画布版本已更新，请重新读取并确认操作");
      let view;
      if (action === "update") view = applyMandramaCanvasOperations(state.current ? safeJson(state.current.viewJson) : {}, args.operations);
      else {
        const version = database.prepare("SELECT viewJson FROM mandrama_canvas_versions WHERE owner = ? AND projectId = ? AND revision = ?").get(normalizedOwner, normalizedId, args.targetRevision);
        if (!version || version.viewJson === "null") throw storeError(404, "可恢复的画布版本不存在");
        view = JSON.parse(version.viewJson);
      }
      const canvasView = writeCanvasSnapshot(normalizedOwner, normalizedId, state, view, action === "update" ? "patch" : "restore",actor);
      const response = { canvasView, receipt: { operationId, actor, argumentsSha256, revision: state.revision + 1, operation: action, reused: false } };
      database.prepare("INSERT INTO mandrama_canvas_operations(owner, projectId, operationId, argumentsSha256, responseJson) VALUES (?, ?, ?, ?, ?)")
        .run(normalizedOwner, normalizedId, operationId, argumentsSha256, JSON.stringify(response));
      return JSON.parse(JSON.stringify(response));
    });
  }

  const community=createWorkflowCommunityRepository({requireDb,transact:canvasTransaction,canvasState,writeCanvasSnapshot});
  const generationCompliance=createGenerationComplianceRepository({requireDb,transact:canvasTransaction});
  return {
    community,
    generationCompliance,
    async init() {
      if (dbPath !== ":memory:") await mkdir(path.dirname(dbPath), { recursive: true });
      db = new DatabaseSync(dbPath);
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA synchronous = NORMAL");
      db.exec("PRAGMA foreign_keys = ON");
      db.exec(`
        CREATE TABLE IF NOT EXISTS mandrama_projects (
          id TEXT NOT NULL,
          owner TEXT NOT NULL,
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          activeStage TEXT NOT NULL,
          revision INTEGER NOT NULL,
          sourceRecordId TEXT,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          projectJson TEXT NOT NULL,
          PRIMARY KEY (owner, id)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_mandrama_legacy_source
          ON mandrama_projects(owner, sourceRecordId)
          WHERE sourceRecordId IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_mandrama_owner_updated
          ON mandrama_projects(owner, updatedAt DESC, id DESC);
        CREATE TABLE IF NOT EXISTS mandrama_canvas_views (
          owner TEXT NOT NULL,
          projectId TEXT NOT NULL,
          revision INTEGER NOT NULL,
          updatedAt TEXT NOT NULL,
          viewJson TEXT NOT NULL,
          PRIMARY KEY (owner, projectId),
          FOREIGN KEY (owner, projectId) REFERENCES mandrama_projects(owner, id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS mandrama_canvas_versions (
          owner TEXT NOT NULL, projectId TEXT NOT NULL, revision INTEGER NOT NULL,
          updatedAt TEXT NOT NULL, operation TEXT NOT NULL, viewJson TEXT NOT NULL,
          PRIMARY KEY (owner, projectId, revision)
        );
        UPDATE mandrama_canvas_views AS current SET revision = (
          SELECT MAX(version.revision) + 1 FROM mandrama_canvas_versions version
          WHERE version.owner = current.owner AND version.projectId = current.projectId
        ) WHERE EXISTS (
          SELECT 1 FROM mandrama_canvas_versions version WHERE version.owner = current.owner AND version.projectId = current.projectId
          AND (version.revision > current.revision OR (version.revision = current.revision AND version.viewJson <> current.viewJson))
        );
        INSERT OR IGNORE INTO mandrama_canvas_versions(owner, projectId, revision, updatedAt, operation, viewJson)
          SELECT owner, projectId, revision, updatedAt, 'legacy', viewJson FROM mandrama_canvas_views;
        CREATE TABLE IF NOT EXISTS mandrama_canvas_operations (
          owner TEXT NOT NULL, projectId TEXT NOT NULL, operationId TEXT NOT NULL,
          argumentsSha256 TEXT NOT NULL, responseJson TEXT NOT NULL,
          PRIMARY KEY (owner, projectId, operationId)
        );
        CREATE TABLE IF NOT EXISTS mandrama_image_receipts (
          owner TEXT NOT NULL, projectId TEXT NOT NULL, attemptId TEXT NOT NULL,
          phase TEXT NOT NULL, resultJson TEXT NOT NULL, createdAt TEXT NOT NULL,
          PRIMARY KEY (owner, projectId, attemptId, phase)
        );
        CREATE TRIGGER IF NOT EXISTS mandrama_canvas_versions_no_update BEFORE UPDATE ON mandrama_canvas_versions
          BEGIN SELECT RAISE(ABORT, 'Canvas versions are immutable'); END;
        CREATE TRIGGER IF NOT EXISTS mandrama_canvas_versions_no_delete BEFORE DELETE ON mandrama_canvas_versions
          BEGIN SELECT RAISE(ABORT, 'Canvas versions are immutable'); END;
        CREATE TRIGGER IF NOT EXISTS mandrama_canvas_operations_no_update BEFORE UPDATE ON mandrama_canvas_operations
          BEGIN SELECT RAISE(ABORT, 'Canvas receipts are immutable'); END;
        CREATE TRIGGER IF NOT EXISTS mandrama_canvas_operations_no_delete BEFORE DELETE ON mandrama_canvas_operations
          BEGIN SELECT RAISE(ABORT, 'Canvas receipts are immutable'); END;
        CREATE TABLE IF NOT EXISTS mandrama_legacy_migrations (
          sourceType TEXT NOT NULL,
          owner TEXT NOT NULL,
          sourceId TEXT NOT NULL,
          projectId TEXT NOT NULL,
          status TEXT NOT NULL,
          migratedAt TEXT NOT NULL,
          detailsJson TEXT NOT NULL,
          PRIMARY KEY (sourceType, owner, sourceId)
        );
        CREATE TABLE IF NOT EXISTS mandrama_migration_runs (
          id TEXT PRIMARY KEY,
          startedAt TEXT NOT NULL,
          completedAt TEXT,
          status TEXT NOT NULL,
          reportJson TEXT NOT NULL
        );
      `);
      fusionStore = createMandramaFusionStore({ database: db });
      fusionStore.init();
      community.init();
      generationCompliance.init();
      return this.migrateLegacyRecords();
    },
    async listByOwner(owner, { limit = 50, includeArchived = false } = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const normalizedLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || 50)));
      const rows = requireDb().prepare(`
        SELECT projectJson
        FROM mandrama_projects
        WHERE owner = ? ${includeArchived ? "" : "AND status <> 'archived'"}
        ORDER BY updatedAt DESC, id DESC
        LIMIT ?
      `).all(normalizedOwner, normalizedLimit);
      return rows.map(rowToProject).filter(Boolean);
    },
    // Internal routing metadata only; never expose this unscoped lookup as an API.
    ownerOfProject(id) {
      return requireDb().prepare("SELECT owner FROM mandrama_projects WHERE id=? AND owner LIKE 'team:%' LIMIT 1").get(normalizeId(id))?.owner || null;
    },
    saveImageReceipt(owner, projectId, attemptId, phase, result) {
      if(!['submit','query'].includes(phase))throw storeError(422,'Invalid image receipt phase');
      const text=JSON.stringify(result);if(Buffer.byteLength(text)>16*1024*1024)throw storeError(502,'Image receipt is too large');
      const database=requireDb(),args=[normalizeOwner(owner),normalizeId(projectId),normalizeId(attemptId),phase];
      if(!database.prepare('SELECT 1 FROM mandrama_projects WHERE owner=? AND id=?').get(args[0],args[1]))throw storeError(404,'项目不存在');
      const previous=database.prepare('SELECT resultJson FROM mandrama_image_receipts WHERE owner=? AND projectId=? AND attemptId=? AND phase=?').get(...args);
      if(previous&&phase==='submit'){if(previous.resultJson!==text)throw storeError(409,'Image submission receipt changed');return;}
      if(previous&&phase==='query'&&['succeeded','failed','violation'].includes(JSON.parse(previous.resultJson).status))return;
      database.prepare('INSERT INTO mandrama_image_receipts VALUES(?,?,?,?,?,?) ON CONFLICT(owner,projectId,attemptId,phase) DO UPDATE SET resultJson=excluded.resultJson,createdAt=excluded.createdAt').run(...args,text,new Date().toISOString());
    },
    readImageReceipt(owner, projectId, attemptId, phase='submit') {
      const row=requireDb().prepare('SELECT resultJson FROM mandrama_image_receipts WHERE owner=? AND projectId=? AND attemptId=? AND phase=?').get(normalizeOwner(owner),normalizeId(projectId),normalizeId(attemptId),phase);
      return row?JSON.parse(row.resultJson):null;
    },
    async findById(owner, id) {
      const row = requireDb().prepare(`
        SELECT projectJson
        FROM mandrama_projects
        WHERE owner = ? AND id = ?
        LIMIT 1
      `).get(normalizeOwner(owner), normalizeId(id));
      return row ? rowToProject(row) : null;
    },
    async create(owner, input = {}, options = {}) {
      const now = new Date().toISOString();
      const project = normalizeProject({
        id: input.id || `mdp-${randomUUID()}`,
        owner,
        title: input.title || (input.canvasMode === "free" ? "未命名项目" : "未命名漫剧"),
        ...(input.canvasMode === "free" ? freeProjectFields(input) : {}),
        status: "draft",
        activeStage: "intake",
        revision: 1,
        createdAt: now,
        updatedAt: now,
        sourceRecordId: input.sourceRecordId || null,
        sourceVersions: [],
        workingDrafts: [],
        series: {
          episodeCount: 1,
          targetDurationSeconds: 60,
          world: "",
          characters: "",
          conflict: "",
          climax: "",
          ending: "",
          version: 0,
          sha256: null
        },
        episodes: [],
        approvals: [],
        artifacts: [],
        videoAttempts: [],
        reports: [],
        stageStates: {},
        workflow: { schemaVersion: MANDRAMA_WORKFLOW_VERSION },
        legacy: input.legacy || null
      });
      insertProject(options.transactionDatabase || requireDb(), project);
      if (options.notifyChange !== false) notifyChange(project);
      return project;
    },
    publishChange(project) {
      notifyChange(project);
    },
    async save(project, { expectedRevision = null, transactionDatabase = null, notifyChange: publish = true, allowIdentityLockWrite = false, allowStaticIdentityReview = false, allowElementViewWrite = false } = {}) {
      const normalized = normalizeProject(project);
      const database = transactionDatabase || requireDb();
      const existingRow = database.prepare(`
        SELECT revision, projectJson
        FROM mandrama_projects
        WHERE owner = ? AND id = ?
        LIMIT 1
      `).get(normalized.owner, normalized.id);
      if (!existingRow) throw storeError(404, "漫剧项目不存在");
      const existing = rowToProject(existingRow);
      if (expectedRevision != null && Number(existingRow.revision) !== Number(expectedRevision)) {
        throw storeError(409, "漫剧项目已被其他操作更新，请刷新后重试");
      }
      assertImmutableSources(existing, normalized);
      // Keep existing oversized historical projects readable/editable, but never
      // permit an import, episode append or canvas workflow to grow beyond the cap.
      if(normalized.episodes.length>MANDRAMA_LIMITS.seriesPlanning.maxEpisodes&&normalized.episodes.length>existing.episodes.length)throw storeError(422,'单项目新增分集不能超过500集，原内容保留');
      const previousViews=existing.elementViewOperations||[],nextViews=normalized.elementViewOperations||[];
      if(JSON.stringify(previousViews)!==JSON.stringify(nextViews.slice(0,previousViews.length))||!allowElementViewWrite&&JSON.stringify(previousViews)!==JSON.stringify(nextViews))throw storeError(422,'多视角原版引用只能由实际图片核验入口追加，历史不可覆盖');
      assertIdentityProvenance(existing, normalized, { allowIdentityLockWrite, allowStaticIdentityReview });
      normalized.revision = Number(existingRow.revision) + 1;
      normalized.createdAt = existing.createdAt;
      normalized.updatedAt = new Date().toISOString();
      recomputeStageStates(normalized);
      const result = database.prepare(`
        UPDATE mandrama_projects
        SET title = $title,
            status = $status,
            activeStage = $activeStage,
            revision = $revision,
            sourceRecordId = $sourceRecordId,
            createdAt = $createdAt,
            updatedAt = $updatedAt,
            projectJson = $projectJson
        WHERE owner = $owner AND id = $id AND revision = $expectedRevision
      `).run({
        ...projectRow(normalized),
        expectedRevision: Number(existingRow.revision)
      });
      if (Number(result.changes || 0) !== 1) {
        throw storeError(409, "漫剧项目已被其他操作更新，请刷新后重试");
      }
      if (publish) notifyChange(normalized);
      return normalized;
    },
    async archive(owner, id, expectedRevision = null) {
      const project = await this.findById(owner, id);
      if (!project) return null;
      return this.save({ ...project, status: "archived" }, { expectedRevision });
    },
    async readCanvasView(owner, projectId) {
      const row = requireDb().prepare(`
        SELECT revision, updatedAt, viewJson
        FROM mandrama_canvas_views
        WHERE owner = ? AND projectId = ?
        LIMIT 1
      `).get(normalizeOwner(owner), normalizeId(projectId));
      return row ? canvasViewRow(projectId, row) : null;
    },
    async readCanvasSnapshot(owner, projectId) {
      const row = requireDb().prepare(`SELECT view.revision, view.updatedAt, view.viewJson,
        COALESCE((SELECT MAX(version.revision) FROM mandrama_canvas_versions version WHERE version.owner = project.owner AND version.projectId = project.id), 0) AS latestRevision
        FROM mandrama_projects project LEFT JOIN mandrama_canvas_views view ON view.owner = project.owner AND view.projectId = project.id
        WHERE project.owner = ? AND project.id = ?`).get(normalizeOwner(owner), normalizeId(projectId));
      if (!row) throw storeError(404, "漫剧项目不存在");
      return { canvasView: row.viewJson == null ? null : canvasViewRow(projectId, row), revision: Math.max(Number(row.revision || 0), Number(row.latestRevision || 0)) };
    },
    async saveCanvasView(owner, projectId, view, { expectedRevision = 0, actor=owner } = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const normalizedProjectId = normalizeId(projectId);
      return canvasTransaction(() => {
        const state = canvasState(normalizedOwner, normalizedProjectId);
        if (!Number.isSafeInteger(expectedRevision) || state.revision !== expectedRevision) throw storeError(409, "画布布局已被其他操作更新，请刷新后重试");
        return writeCanvasSnapshot(normalizedOwner, normalizedProjectId, state, view, "save",actor);
      });
    },
    async resetCanvasView(owner, projectId, { expectedRevision = null, actor=owner } = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const normalizedProjectId = normalizeId(projectId);
      return canvasTransaction(() => {
        const state = canvasState(normalizedOwner, normalizedProjectId);
        if (expectedRevision != null && state.revision !== Number(expectedRevision)) throw storeError(409, "画布布局已被其他操作更新，请刷新后重试");
        if (!state.current) return false;
        writeCanvasSnapshot(normalizedOwner, normalizedProjectId, state, null, "reset",actor);
        return true;
      });
    },
    async readCanvasRevision(owner, projectId) {
      return canvasState(normalizeOwner(owner), normalizeId(projectId)).revision;
    },
    async readCanvasHistory(owner, projectId, { limit = 30 } = {}) {
      const normalizedOwner = normalizeOwner(owner), normalizedProjectId = normalizeId(projectId);
      const state = canvasState(normalizedOwner, normalizedProjectId);
      const records = requireDb().prepare(`SELECT revision, updatedAt, operation, viewJson FROM mandrama_canvas_versions
        WHERE owner = ? AND projectId = ? ORDER BY revision DESC LIMIT ?`).all(normalizedOwner, normalizedProjectId, Math.max(1, Math.min(100, Math.floor(Number(limit) || 30))))
        .map(row => { const view = safeJson(row.viewJson); return { revision: Number(row.revision), updatedAt: row.updatedAt, operation: row.operation,
          canRestore: Boolean(view), nodeCount: view?.freeNodes?.length || 0, edgeCount: view?.freeEdges?.length || 0 }; });
      return { projectId: normalizedProjectId, revision: state.revision, records };
    },
    async patchCanvasView(owner, projectId, { expectedRevision, operations, operationId } = {},{actor=owner}={}) {
      return mutateCanvas(owner, projectId, "update", { expectedRevision, operations }, operationId,actor);
    },
    async restoreCanvasView(owner, projectId, { expectedRevision, targetRevision, operationId } = {},{actor=owner}={}) {
      return mutateCanvas(owner, projectId, "restore", { expectedRevision, targetRevision }, operationId,actor);
    },
    async appendGraphNode(owner, projectId, node) {
      return requireFusionStore(fusionStore).appendNode(owner, projectId, node);
    },
    async appendGraphEdge(owner, projectId, edge) {
      return requireFusionStore(fusionStore).appendEdge(owner, projectId, edge);
    },
    async listGraphNodes(owner, projectId, options = {}) {
      return requireFusionStore(fusionStore).listNodes(owner, projectId, options);
    },
    async listGraphEdges(owner, projectId, options = {}) {
      return requireFusionStore(fusionStore).listEdges(owner, projectId, options);
    },
    async readGraphSnapshot(owner, projectId) {
      return requireFusionStore(fusionStore).readSnapshot(owner, projectId);
    },
    async migrationReport() {
      const database = requireDb();
      const latest = database.prepare(`
        SELECT reportJson FROM mandrama_migration_runs
        ORDER BY startedAt DESC LIMIT 1
      `).get();
      const summary = database.prepare(`
        SELECT status, COUNT(*) AS count
        FROM mandrama_legacy_migrations
        GROUP BY status
      `).all();
      return {
        latest: latest ? safeJson(latest.reportJson) : null,
        totals: Object.fromEntries(summary.map((row) => [row.status, Number(row.count || 0)]))
      };
    },
    async migrateLegacyRecords() {
      const database = requireDb();
      const runId = `mdm-${randomUUID()}`;
      const startedAt = new Date().toISOString();
      const report = {
        runId,
        startedAt,
        completedAt: null,
        scanned: 0,
        migrated: 0,
        existing: 0,
        failed: 0,
        failures: []
      };
      database.prepare(`
        INSERT INTO mandrama_migration_runs(id, startedAt, status, reportJson)
        VALUES (?, ?, 'running', ?)
      `).run(runId, startedAt, JSON.stringify(report));
      try {
        if (!tableExists(database, "story_workflow_records")) {
          report.completedAt = new Date().toISOString();
          finishMigrationRun(database, report, "completed");
          return report;
        }
        const rows = database.prepare(`
          SELECT id, owner, recordJson
          FROM story_workflow_records
          ORDER BY owner, createdAt, id
        `).all();
        report.scanned = rows.length;
        for (const row of rows) {
          try {
            const prior = database.prepare(`
              SELECT projectId FROM mandrama_legacy_migrations
              WHERE sourceType = 'story_workflow' AND owner = ? AND sourceId = ?
            `).get(row.owner, row.id);
            if (prior) {
              report.existing += 1;
              continue;
            }
            const legacy = safeJson(row.recordJson);
            if (!legacy) throw new Error("旧记录 JSON 无法解析");
            const project = legacyProject(row.owner, row.id, legacy);
            database.exec("BEGIN IMMEDIATE");
            try {
              insertProject(database, project, { ignoreExisting: true });
              database.prepare(`
                INSERT INTO mandrama_legacy_migrations(
                  sourceType, owner, sourceId, projectId, status, migratedAt, detailsJson
                ) VALUES ('story_workflow', ?, ?, ?, 'migrated', ?, ?)
              `).run(
                project.owner,
                row.id,
                project.id,
                new Date().toISOString(),
                JSON.stringify({
                  sourceRecordId: row.id,
                  sourceHash: project.sourceVersions[0]?.sha256 || null,
                  explicitVideoLinks: []
                })
              );
              database.exec("COMMIT");
              report.migrated += 1;
            } catch (error) {
              try { database.exec("ROLLBACK"); } catch {}
              throw error;
            }
          } catch (error) {
            report.failed += 1;
            report.failures.push({
              owner: String(row.owner || "").slice(0, 80),
              sourceId: String(row.id || "").slice(0, 120),
              reason: String(error.message || error).slice(0, 240)
            });
          }
        }
        report.completedAt = new Date().toISOString();
        finishMigrationRun(database, report, report.failed ? "completed_with_errors" : "completed");
        return report;
      } catch (error) {
        report.completedAt = new Date().toISOString();
        report.failures.push({ reason: String(error.message || error).slice(0, 240) });
        finishMigrationRun(database, report, "failed");
        logger.error?.(`Mandrama migration failed: ${error.message}`);
        throw error;
      }
    },
    close() {
      try {
        db?.close();
      } catch (error) {
        logger.warn?.(`Failed to close mandrama store: ${error.message}`);
      } finally {
        fusionStore = null;
        db = null;
      }
    }
  };
}

function requireFusionStore(store) {
  if (!store) throw new Error("Mandrama fusion store is not initialized");
  return store;
}

function createSourceVersion({ kind, mode, content, source = "user", createdBy = "user" }) {
  const normalizedKind = CONTENT_KINDS.has(kind) ? kind : "complete_script";
  const normalizedMode = INTAKE_MODES.has(mode)
    ? mode
    : (normalizedKind === "complete_script" || normalizedKind === "episode_scripts" ? "original" : "inspect");
  const text = String(content || "");
  const now = new Date().toISOString();
  return {
    id: `src-${randomUUID()}`,
    kind: normalizedKind,
    mode: normalizedMode,
    content: text,
    sha256: sha256(text),
    version: 1,
    source,
    immutable: true,
    createdBy: String(createdBy || "user").slice(0, 80),
    createdAt: now
  };
}

function createWorkingDraft(sourceVersion, content, createdBy = "ai") {
  const text = String(content || "");
  return {
    id: `draft-${randomUUID()}`,
    sourceVersionId: sourceVersion.id,
    content: text,
    sha256: sha256(text),
    version: 1,
    source: createdBy,
    approvalStatus: "pending",
    createdRevision: null,
    createdAt: new Date().toISOString()
  };
}

// Community exports are new, explicit content snapshots. Never copy source IDs,
// private media, execution receipts, fee approvals or completed output state.
export function prepareWorkflowBlueprint(project, input, {nodeIds, includeStory=false}={}) {
  const reject=message=>{throw Object.assign(new Error(message),{statusCode:422});};
  const text=(value,max)=>{if(value==null)return '';if(typeof value!=='string'||value.length>max)reject('分享内容超出允许长度，请减少内容后预览');return value;};
  const view=normalizeMandramaCanvasView(input||{}),available=new Map(view.freeNodes.map(n=>[n.id,n]));
  const selected=nodeIds===undefined?[...available.keys()]:nodeIds;
  if(!Array.isArray(selected)||selected.length>300||new Set(selected).size!==selected.length||selected.some(id=>!available.has(id)))reject('请选择当前画布中存在的草稿节点');
  const wanted=new Set(selected),nodes=view.freeNodes.filter(n=>wanted.has(n.id)),nodeMap=new Map(nodes.map((n,i)=>[n.id,'node-'+(i+1)])),groups=new Map();
  for(const node of nodes)if(node.data.workflow){const id=node.data.workflow.instanceId;if(!groups.has(id))groups.set(id,'workflow-'+(groups.size+1));
    const roles=nodes.filter(n=>n.data.workflow?.instanceId===id).map(n=>n.data.workflow.role);
    if(!['input','config','output'].every(role=>roles.includes(role))||new Set(roles).size!==roles.length)reject('请同时选择同一工作流的输入、设置和输出节点');}
  const episodeMap=new Map(),shotMap=new Map(),requiredInputs=[],story={series:{},episodes:[]};
  if(includeStory){
    const episodes=project.episodes||[];if(episodes.length>30||episodes.reduce((n,e)=>n+(e.shots||[]).length,0)>200)reject('一次最多分享 30 个分集和 200 个镜头');
    for(const key of ['world','characters','conflict','climax','ending'])story.series[key]=text(project.series?.[key],6000);
    for(const [index,e]of episodes.entries()){
      const templateId='episode-'+(index+1);episodeMap.set(e.id,templateId);
      const shots=(e.shots||[]).map((shot,i)=>{const id=templateId+'-shot-'+(i+1);shotMap.set(shot.id,id);const clean={templateId:id,number:i+1,durationSeconds:Number.isFinite(shot.durationSeconds)?shot.durationSeconds:5};
        for(const key of ['purpose','action','framing','camera','dialogue','voiceover','imagePrompt','motionPrompt'])clean[key]=text(shot[key],12000);
        const count=new Set([...(shot.assetIds||[]),shot.staticFrame?.id||shot.staticFrame?.assetId].filter(Boolean)).size;
        if(count)requiredInputs.push({target:'shot',templateId:id,count,label:'为镜头 '+(i+1)+' 添加你自己的参考素材'});return clean;});
      story.episodes.push({templateId,title:text(e.title,160),script:text(e.script?.content,30000),shots});
      if(e.assets?.length)requiredInputs.push({target:'episode',templateId,count:Math.min(200,e.assets.length),label:'为分集「'+text(e.title,160)+'」添加你自己的角色、场景和道具素材'});
    }
  }
  const exported=nodes.map(node=>{
    const id=nodeMap.get(node.id),w=node.data.workflow,p=node.data.presentation||{},references=(w?.assetIds||[]).length+(p.previewUrl?1:0);
    if(references)requiredInputs.push({target:'node',templateId:id,count:Math.min(20,references),label:'为节点「'+node.data.label+'」添加你自己的素材'});
    const data={label:text(node.data.label,160),summary:w?.role==='output'?'等待执行':text(p.summary,1200),prompt:text(p.prompt,2000),assetKind:p.assetKind||''};
    if(w)data.workflow={key:w.key,instanceId:groups.get(w.instanceId),role:w.role,content:w.role==='output'?'':text(w.content,12000),modelId:text(w.modelId,100),ratio:w.ratio,resolution:w.resolution,outputCount:w.outputCount,style:text(w.style,2000),
      episodeTemplateId:episodeMap.get(w.episodeId||project.canvasWorkflowBindings?.[w.instanceId])||null};
    if(node.data.previsScene){data.previsScene=normalizePrevisScene(node.data.previsScene);data.previsScene.objects=data.previsScene.objects.map((o,i)=>({...o,id:'object-'+(i+1)}));}
    return {templateId:id,type:node.type,position:node.position,data};
  });
  const edges=view.freeEdges.filter(e=>nodeMap.has(e.source)&&nodeMap.has(e.target)).map((e,i)=>({templateId:'edge-'+(i+1),source:nodeMap.get(e.source),target:nodeMap.get(e.target)}));
  if(!exported.length&&!story.episodes.length)reject('当前没有可分享内容；请选择草稿节点，或明确包含剧本和镜头结构');
  const blueprint={schemaVersion:1,nodes:exported,edges,story,requiredInputs};const serialized=JSON.stringify(blueprint);
  if(new TextEncoder().encode(serialized).length>512*1024)reject('分享快照超过 512 KiB，请减少内容');
  const scan=value=>{if(typeof value==='string')assertWorkflowShareText(value);else if(value&&typeof value==='object')Object.values(value).forEach(scan);};scan(blueprint);return blueprint;
}

export function assertWorkflowShareText(text){
  if(hasPrivatePublicationReference(text)){
    throw Object.assign(new Error('分享文字可能包含密钥、私有媒体地址或本机路径，请删除这些内容后重新预览'),{statusCode:422});
  }
}

export function materializeWorkflowBlueprint(blueprint, token){
  if(!/^[a-zA-Z0-9-]{8,100}$/.test(token))throw new Error('Invalid clone identity');
  const nodeIds=new Map(blueprint.nodes.map(n=>[n.templateId,'draft:'+token+':'+n.templateId]));
  const episodeIds=new Map(blueprint.story.episodes.map(e=>[e.templateId,token+'-'+e.templateId]));
  const workflowIds=new Map(),bindings={};
  const freeNodes=blueprint.nodes.map(node=>{const data=node.data,w=data.workflow;let workflow;
    if(w){if(!workflowIds.has(w.instanceId))workflowIds.set(w.instanceId,token+'-'+w.instanceId);const episodeId=episodeIds.get(w.episodeTemplateId)||'';
      workflow=normalizeWorkflow({...w,instanceId:workflowIds.get(w.instanceId),state:'draft',result:'',error:'',runId:'',episodeId,assetIds:[]});if(episodeId)bindings[workflow.instanceId]=episodeId;}
    return {id:nodeIds.get(node.templateId),type:node.type,position:node.position,data:{userCreated:true,label:data.label,status:'draft',stageId:'unorganized',draftRevision:1,workflow,...(data.previsScene?{previsScene:structuredClone(data.previsScene)}:{}),presentation:{summary:data.summary,prompt:data.prompt,assetKind:data.assetKind,previewUrl:''}}};
  });
  const freeEdges=blueprint.edges.map(e=>({id:token+'-'+e.templateId,source:nodeIds.get(e.source),target:nodeIds.get(e.target)}));
  const episodes=blueprint.story.episodes.map(e=>({id:episodeIds.get(e.templateId),title:e.title,script:{content:e.script,version:e.script?1:0},shots:e.shots.map(s=>{const {templateId,...fields}=s;return{...fields,id:token+'-'+templateId,assetIds:[],staticFrame:null};})}));
  const requiredInputs=blueprint.requiredInputs.map(i=>({...i,targetId:i.target==='node'?nodeIds.get(i.templateId):i.target==='episode'?episodeIds.get(i.templateId):token+'-'+i.templateId}));
  return {view:normalizeMandramaCanvasView({freeNodes,freeEdges}),episodes,series:structuredClone(blueprint.story.series),bindings,requiredInputs};
}

function createWorkflowCommunityRepository({requireDb,transact,canvasState,writeCanvasSnapshot}) {
  const fail=(status,message)=>{throw storeError(status,message);};
  const plain=value=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
  const strict=(body,keys)=>{if(!plain(body)||Object.keys(body).some(k=>!keys.includes(k)))fail(422,'工作流社区参数包含未支持的字段');};
  const canonical=value=>Array.isArray(value)?value.map(canonical):plain(value)?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
  const hash=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
  const text=(value,max,required=false)=>{if(typeof value!=='string'||value.length>max||(required&&!value.trim()))fail(422,'请填写允许长度内的分享文字');assertWorkflowShareText(value);return value.trim();};
  const context=ctx=>{if(!ctx?.actor?.username||!['user','admin'].includes(ctx.actor.role)||!['authorize','available','ownedScopes'].every(k=>typeof ctx[k]==='function'))fail(403,'无法确认工作流社区账号权限');return ctx;};
  const decode=record=>{let payload;try{payload=JSON.parse(record.payloadJson);}catch{fail(503,'工作流快照暂时无法核对');}if(hash(payload)!==record.sha256||payload?.blueprint?.schemaVersion!==1)fail(503,'工作流快照摘要校验失败');return payload;};
  const row=id=>{if(typeof id!=='string'||!/^share-[a-f0-9-]{36}$/.test(id))fail(404,'找不到这份工作流');const result=requireDb().prepare('SELECT * FROM mandrama_workflow_shares WHERE id=?').get(id);if(!result)fail(404,'找不到这份工作流');decode(result);return result;};
  const canManage=(ctx,record)=>{try{ctx.authorize(requireDb(),record.owner,record.projectId,'manage');return true;}catch(e){if(![403,404].includes(e.statusCode))throw e;return false;}};
  const available=(ctx,record)=>{const source=requireDb().prepare("SELECT 1 FROM mandrama_projects WHERE owner=? AND id=? AND status<>'archived'").get(record.owner,record.projectId);return Boolean(source&&ctx.available(requireDb(),record.owner));};
  function complianceInput(ctx,record,{rightsAt=record.rightsAt,actor=record.submittedBy}={}){
    if(typeof ctx.publicationAuthority!=='function')fail(503,'当前发布入口缺少提交者实时权限核对，未发布');
    const authority=ctx.publicationAuthority(requireDb(),record.owner,record.projectId,actor);
    return {actor,projectId:record.projectId,stage:'publication',subject:{type:'workflow-share',id:record.id,version:record.sha256,sha256:record.sha256},content:decode(record),
      permissionSnapshot:{...authority,allowed:authority?.allowed===true&&available(ctx,record)},
      rights:[{kind:'content',resourceId:record.id,status:rightsAt?'declared':'missing',...(rightsAt?{evidenceId:'author-declaration:'+rightsAt}:{})}],humanReviewRequired:true};
  }
  function savedCompliance(record){
    const saved=requireDb().prepare("SELECT detailsJson FROM mandrama_workflow_share_events WHERE shareId=? AND action IN ('submit','review') ORDER BY id DESC LIMIT 1").get(record.id);
    return saved?JSON.parse(saved.detailsJson).compliance||null:null;
  }
  function expose(ctx,record,detail=false){
    const manage=canManage(ctx,record),review=ctx.actor.role==='admin'&&record.status!=='draft',visible=record.status==='published'&&available(ctx,record);
    if(!manage&&!review&&!visible)fail(404,'找不到这份工作流');
    const payload=decode(record),result={id:record.id,revision:record.revision,status:record.status,title:payload.title,description:payload.description,displayName:payload.displayName,tags:payload.tags,license:payload.license,sha256:record.sha256,createdAt:record.createdAt,publishedAt:record.publishedAt,cloneCount:record.cloneCount,available:visible,canManage:manage,canReview:ctx.actor.role==='admin'&&record.status==='submitted'};
    if(detail)result.blueprint=payload.blueprint;
    if(manage)Object.assign(result,{sourceProjectId:record.projectId,sourceProjectRevision:record.projectRevision,sourceCanvasRevision:record.canvasRevision});
    if(manage||review){
      Object.assign(result,{author:record.author,submittedBy:record.submittedBy,reviewer:record.reviewer,reviewNote:record.reviewNote,rightsAt:record.rightsAt});
      const saved=savedCompliance(record);
      if(saved){const current=createComplianceCheck(complianceInput(ctx,record));result.compliance={...saved,currentCheck:current,stale:saved.check?.checkId!==current.checkId};}
    }
    return result;
  }
  function receipt(ctx,operationId,kind,args){
    if(typeof operationId!=='string'||!/^[A-Za-z0-9._:-]{8,160}$/.test(operationId))fail(422,'请提供有效的工作流操作编号');
    const digest=hash({kind,args}),saved=requireDb().prepare('SELECT * FROM mandrama_workflow_receipts WHERE actor=? AND operationId=?').get(ctx.actor.username,operationId);
    if(saved&&saved.argumentsSha256!==digest)fail(409,'工作流操作编号已用于不同参数');return {operationId,digest,saved:saved?JSON.parse(saved.resultJson):null};
  }
  function remember(ctx,prepared,result){requireDb().prepare('INSERT INTO mandrama_workflow_receipts VALUES(?,?,?,?,?)').run(ctx.actor.username,prepared.operationId,prepared.digest,JSON.stringify(result),new Date().toISOString());}
  function event(ctx,id,action,revision,details={}){requireDb().prepare('INSERT INTO mandrama_workflow_share_events(shareId,actor,action,revision,detailsJson,createdAt) VALUES(?,?,?,?,?,?)').run(id,ctx.actor.username,action,revision,JSON.stringify(details),new Date().toISOString());}
  function preview(ctx,owner,projectId,body){
    strict(body,['expectedProjectRevision','expectedCanvasRevision','nodeIds','includeStory','title','description','displayName','tags']);ctx.authorize(requireDb(),owner,projectId,'source');
    const state=canvasState(owner,projectId);if(state.project.status==='archived')fail(409,'请先恢复项目再分享');
    if(body.expectedProjectRevision!==state.project.revision||body.expectedCanvasRevision!==state.revision)fail(409,'项目或画布已更新，请重新预览分享内容');
    if(typeof body.includeStory!=='boolean')fail(422,'请明确选择是否包含项目剧本和镜头');
    if(!Array.isArray(body.tags)||body.tags.length>8||new Set(body.tags).size!==body.tags.length)fail(422,'分享标签最多八个且不能重复');
    const payload={title:text(body.title,100,true),description:text(body.description,1500,true),displayName:text(body.displayName,80,true),tags:body.tags.map(t=>text(t,30,true)),license:'site-workflow-reuse-v1',
      blueprint:prepareWorkflowBlueprint(state.project,state.current?JSON.parse(state.current.viewJson):{},body)};
    return {payload,sha256:hash(payload),projectRevision:state.project.revision,canvasRevision:state.revision};
  }
  return {
    init(){requireDb().exec(`CREATE TABLE IF NOT EXISTS mandrama_workflow_shares(
      id TEXT PRIMARY KEY,owner TEXT NOT NULL,projectId TEXT NOT NULL,author TEXT NOT NULL,revision INTEGER NOT NULL,status TEXT NOT NULL,
      payloadJson TEXT NOT NULL,sha256 TEXT NOT NULL,projectRevision INTEGER NOT NULL,canvasRevision INTEGER NOT NULL,
      submittedBy TEXT,rightsAt TEXT,reviewer TEXT,reviewNote TEXT,publishedAt TEXT,cloneCount INTEGER NOT NULL DEFAULT 0,createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS mandrama_workflow_shares_scope ON mandrama_workflow_shares(status,createdAt,id);
      CREATE UNIQUE INDEX IF NOT EXISTS mandrama_workflow_shares_content ON mandrama_workflow_shares(owner,projectId,sha256);
      CREATE INDEX IF NOT EXISTS mandrama_workflow_shares_owner ON mandrama_workflow_shares(owner,createdAt,id);
      CREATE TABLE IF NOT EXISTS mandrama_workflow_share_events(id INTEGER PRIMARY KEY AUTOINCREMENT,shareId TEXT NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,revision INTEGER NOT NULL,detailsJson TEXT NOT NULL,createdAt TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mandrama_workflow_receipts(actor TEXT NOT NULL,operationId TEXT NOT NULL,argumentsSha256 TEXT NOT NULL,resultJson TEXT NOT NULL,createdAt TEXT NOT NULL,PRIMARY KEY(actor,operationId));`);},
    preview(ctx,owner,projectId,body){context(ctx);return preview(ctx,owner,projectId,body);},
    create(ctx,owner,projectId,body){
      context(ctx);strict(body,['preview','previewSha256','operationId']);return transact(()=>{
        ctx.authorize(requireDb(),owner,projectId,'source');const prepared=receipt(ctx,body.operationId,'create',{owner,projectId,body});if(prepared.saved)return {...expose(ctx,row(prepared.saved.shareId),true),reused:true};
        const current=preview(ctx,owner,projectId,body.preview);if(current.sha256!==body.previewSha256)fail(409,'分享预览已变化，请重新核对');
        const same=requireDb().prepare('SELECT * FROM mandrama_workflow_shares WHERE owner=? AND projectId=? AND sha256=?').get(owner,projectId,current.sha256);if(same){remember(ctx,prepared,{shareId:same.id,operationKind:'share.create',summary:{shareId:same.id,revision:same.revision,status:same.status,sha256:same.sha256}});return{...expose(ctx,same,true),reused:true};}
        if(requireDb().prepare("SELECT COUNT(*) AS n FROM mandrama_workflow_shares WHERE owner=? AND status IN ('draft','submitted','published')").get(owner).n>=100)fail(409,'此工作区最多保留 100 份活跃分享');
        const id='share-'+randomUUID(),at=new Date().toISOString();requireDb().prepare("INSERT INTO mandrama_workflow_shares(id,owner,projectId,author,revision,status,payloadJson,sha256,projectRevision,canvasRevision,createdAt,updatedAt) VALUES(?,?,?,?,1,'draft',?,?,?,?,?,?)").run(id,owner,projectId,ctx.actor.username,JSON.stringify(current.payload),current.sha256,current.projectRevision,current.canvasRevision,at,at);
        event(ctx,id,'created',1);remember(ctx,prepared,{shareId:id,operationKind:'share.create',summary:{shareId:id,revision:1,status:'draft',sha256:current.sha256}});return expose(ctx,row(id),true);
      });
    },
    list(ctx,{scope='published',q='',cursor='',limit=20}={}){
      context(ctx);if(!['published','mine','review'].includes(scope)||!Number.isSafeInteger(limit)||limit<1||limit>50||typeof q!=='string'||q.length>100)fail(422,'工作流社区查询参数无效');
      const conditions=[],args=[];
      if(scope==='published')conditions.push("status='published'");
      else if(scope==='review'){if(ctx.actor.role!=='admin')fail(403,'仅站点管理员可审核社区工作流');conditions.push("status='submitted'");}
      else{const scopes=ctx.ownedScopes(requireDb());if(!Array.isArray(scopes)||!scopes.length)return{items:[],nextCursor:null};conditions.push('owner IN ('+scopes.map(()=>'?').join(',')+')');args.push(...scopes);}
      if(q.trim()){conditions.push("instr(lower(payloadJson),lower(?))>0");args.push(q.trim());}
      if(cursor){let value;try{value=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));}catch{fail(422,'社区分页游标无效');}if(!plain(value)||typeof value.at!=='string'||!Number.isFinite(Date.parse(value.at))||typeof value.id!=='string'||!/^share-[a-f0-9-]{36}$/.test(value.id))fail(422,'社区分页游标无效');conditions.push('(createdAt<? OR (createdAt=? AND id<?))');args.push(value.at,value.at,value.id);}
      const rows=requireDb().prepare('SELECT * FROM mandrama_workflow_shares WHERE '+conditions.join(' AND ')+' ORDER BY createdAt DESC,id DESC LIMIT ?').all(...args,limit+1),page=rows.slice(0,limit),items=[];
      for(const record of page){if(scope==='published'&&!available(ctx,record))continue;try{items.push(expose(ctx,record));}catch(e){if(e.statusCode!==404)throw e;}}
      const last=page.at(-1);return {items,nextCursor:rows.length>limit&&last?Buffer.from(JSON.stringify({at:last.createdAt,id:last.id})).toString('base64url'):null,canReview:ctx.actor.role==='admin'};
    },
    get(ctx,id){context(ctx);return expose(ctx,row(id),true);},
    operation(ctx,operationId){
      context(ctx);if(typeof operationId!=='string'||!/^[A-Za-z0-9._:-]{8,160}$/.test(operationId))fail(422,'请提供有效的工作流操作编号');
      const stored=requireDb().prepare('SELECT resultJson,createdAt FROM mandrama_workflow_receipts WHERE actor=? AND operationId=?').get(ctx.actor.username,operationId);
      if(!stored)fail(404,'未找到本人原操作收据；结果仍需核对，不会重新执行');
      let saved;try{saved=JSON.parse(stored.resultJson);}catch{fail(503,'原操作收据暂时无法核对');}
      if(!plain(saved)||typeof saved.shareId!=='string')fail(503,'原操作收据暂时无法核对');
      const result={operationId,status:'committed',recoveryOnly:true,createdAt:stored.createdAt,kind:saved.operationKind||(saved.projectId?'legacy.clone':'legacy.share'),legacy:!saved.operationKind,originalResult:saved.summary||null,currentState:true};
      if(saved.projectId){
        if(typeof saved.targetOwner!=='string')fail(503,'原操作收据暂时无法核对');
        ctx.authorize(requireDb(),saved.targetOwner,saved.projectId,'target');
        const project=requireDb().prepare('SELECT projectJson FROM mandrama_projects WHERE owner=? AND id=?').get(saved.targetOwner,saved.projectId);
        if(!project)fail(404,'原副本当前不可访问');
        return {...result,project:rowToProject(project),reused:true};
      }
      const record=row(saved.shareId),adminAction=['review','moderate.withdraw'].includes(saved.action);
      if(adminAction?ctx.actor.role!=='admin':!canManage(ctx,record)&&!(result.legacy&&ctx.actor.role==='admin'))fail(404,'未找到本人当前可访问的原操作收据');
      return {...result,item:expose(ctx,record,true)};
    },
    events(ctx,id){context(ctx);const record=row(id);if(!canManage(ctx,record)&&!(ctx.actor.role==='admin'&&record.status!=='draft'))fail(404,'找不到这份工作流');return requireDb().prepare('SELECT actor,action,revision,detailsJson,createdAt FROM mandrama_workflow_share_events WHERE shareId=? ORDER BY id DESC LIMIT 100').all(id).map(({detailsJson,...e})=>({...e,actor:e.action==='cloned'&&ctx.actor.role!=='admin'&&e.actor!==ctx.actor.username?'站内用户':e.actor,details:JSON.parse(detailsJson)}));},
    command(ctx,id,body){
      context(ctx);if(!plain(body)||!['submit','withdraw','review','moderate.withdraw'].includes(body.action))fail(422,'不支持的社区工作流操作');
      strict(body,['action','expectedRevision','sha256','operationId',...({'submit':['rightsConfirmed'],'withdraw':[],'review':['decision','note'],'moderate.withdraw':['note']})[body.action]]);
      return transact(()=>{
        const record=row(id),admin=['review','moderate.withdraw'].includes(body.action);if(admin){if(ctx.actor.role!=='admin')fail(403,'仅站点管理员可审核或下架社区工作流');}else ctx.authorize(requireDb(),record.owner,record.projectId,'manage');
        const prepared=receipt(ctx,body.operationId,'command',{id,body});if(prepared.saved)return {...expose(ctx,row(id),true),reused:true};
        if(body.expectedRevision!==record.revision||body.sha256!==record.sha256)fail(409,'工作流版本或内容已更新，请重新读取');
        let status,reviewer=record.reviewer,note=record.reviewNote,rightsAt=record.rightsAt,submittedBy=record.submittedBy,publishedAt=record.publishedAt,compliance=null;
        if(body.action==='submit'){
          if(!['draft','rejected','withdrawn'].includes(record.status)||body.rightsConfirmed!==true)fail(409,'请核对预览并明确同意站内复制和修改许可');
          if(!available(ctx,record))fail(409,'源项目当前不可分享');
          status='submitted';rightsAt=new Date().toISOString();submittedBy=ctx.actor.username;reviewer=null;note=null;publishedAt=null;
          const input=complianceInput(ctx,record,{rightsAt,actor:submittedBy}),check=createComplianceCheck(input);
          if(check.decision==='deny')assertComplianceAllowed(check,input);
          compliance={check};
        }
        else if(body.action==='review'){
          if(record.status!=='submitted'||!['approve','reject'].includes(body.decision))fail(409,'此工作流当前不在待审核状态');
          note=text(body.note,1000,true);reviewer=ctx.actor.username;status=body.decision==='approve'?'published':'rejected';
          const input=complianceInput(ctx,record),check=body.decision==='approve'?savedCompliance(record)?.check:createComplianceCheck(input);
          const reviewed=reviewComplianceCheck(check,input,{reviewer:ctx.actor,decision:body.decision,note});
          compliance={check,review:reviewed};
          if(status==='published'){
            assertComplianceAllowed(check,input,{review:reviewed,currentReviewer:ctx.actor});
            if(!rightsAt||!available(ctx,record))fail(409,'源项目已不可分享或没有许可确认');publishedAt=new Date().toISOString();
          }
        }
        else {if(record.status==='withdrawn')fail(409,'此工作流已撤回');if(admin&&record.status!=='published')fail(409,'只能下架已发布工作流');status='withdrawn';if(admin){note=text(body.note,1000,true);reviewer=ctx.actor.username;}}
        const revision=record.revision+1;requireDb().prepare('UPDATE mandrama_workflow_shares SET status=?,revision=?,submittedBy=?,rightsAt=?,reviewer=?,reviewNote=?,publishedAt=?,updatedAt=? WHERE id=?').run(status,revision,submittedBy,rightsAt,reviewer,note,publishedAt,new Date().toISOString(),id);
        event(ctx,id,body.action,revision,{status,...(note?{note}:{}),...(compliance?{compliance}:{})});remember(ctx,prepared,{shareId:id,operationKind:'share.command',action:body.action,summary:{shareId:id,action:body.action,revision,status,sha256:record.sha256}});return expose(ctx,row(id),true);
      });
    },
    clone(ctx,id,owner,body,hooks={}){
      context(ctx);strict(body,['expectedRevision','sha256','operationId','title','teamId','expectedTeamRevision']);return transact(()=>{
        ctx.authorize(requireDb(),owner,null,'target');const prepared=receipt(ctx,body.operationId,'clone',{id,owner,body});
        if(prepared.saved){ctx.authorize(requireDb(),owner,prepared.saved.projectId,'target');const saved=requireDb().prepare('SELECT projectJson FROM mandrama_projects WHERE owner=? AND id=?').get(owner,prepared.saved.projectId);if(!saved)fail(409,'原复制项目已不可用');return{project:rowToProject(saved),reused:true};}
        const record=row(id);if(record.status!=='published'||!available(ctx,record))fail(409,'此工作流已撤回或暂停复用');if(record.revision!==body.expectedRevision||record.sha256!==body.sha256)fail(409,'工作流版本已更新，请重新预览');
        const payload=JSON.parse(record.payloadJson),title=text(body.title,160,true),token=randomUUID(),materialized=materializeWorkflowBlueprint(payload.blueprint,token),database=requireDb();
        const reservation=hooks.beforeCreate?.(database),at=new Date().toISOString();
        const project=normalizeProject({id:'mdp-'+randomUUID(),owner,title,canvasMode:'free',entryIntent:'auto',status:'draft',activeStage:'intake',revision:1,createdAt:at,updatedAt:at,sourceVersions:[],workingDrafts:[],series:{episodeCount:materialized.episodes.length||1,targetDurationSeconds:60,...materialized.series},episodes:materialized.episodes.map(createEpisode),approvals:[],artifacts:[],videoAttempts:[],reports:[],stageStates:{},workflow:{schemaVersion:MANDRAMA_WORKFLOW_VERSION},canvasWorkflowBindings:materialized.bindings,
          communitySource:{shareId:id,revision:record.revision,sha256:record.sha256,title:payload.title,displayName:payload.displayName,license:payload.license},requiredWorkflowInputs:materialized.requiredInputs});
        recomputeStageStates(project);insertProject(database,project);writeCanvasSnapshot(owner,project.id,{project,revision:0},materialized.view,'community.clone');hooks.afterCreate?.(database,reservation,project);
        requireDb().prepare('UPDATE mandrama_workflow_shares SET cloneCount=cloneCount+1 WHERE id=?').run(id);event(ctx,id,'cloned',record.revision);remember(ctx,prepared,{projectId:project.id,shareId:id,targetOwner:owner,title,operationKind:'clone',summary:{projectId:project.id,shareId:id,projectRevision:project.revision,sourceRevision:record.revision,sourceSha256:record.sha256}});return{project,reused:false};
      });
    },
    clones(ctx){context(ctx);return requireDb().prepare('SELECT operationId,resultJson,createdAt FROM mandrama_workflow_receipts WHERE actor=? ORDER BY createdAt DESC LIMIT 100').all(ctx.actor.username).flatMap(r=>{const result=JSON.parse(r.resultJson);if(!result.projectId||!result.shareId)return[];try{ctx.authorize(requireDb(),result.targetOwner,result.projectId,'target');return[{operationId:r.operationId,shareId:result.shareId,projectId:result.projectId,title:result.title,createdAt:r.createdAt}];}catch(e){if(![403,404].includes(e.statusCode))throw e;return[];}}).slice(0,20);}
  };
}

function assertIdentityProvenance(existing, next, options) {
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  for (const episode of next.episodes || []) {
    const previous = (existing.episodes || []).find(item => item.id === episode.id);
    const history = previous?.assetLockOperations || [], operations = episode.assetLockOperations || [];
    if (!same(operations.slice(0, history.length), history) || (!options.allowIdentityLockWrite && !same(history, operations))) throw storeError(422, "主体锁定审计只能由核验入口追加");
    const reviews = previous?.staticIdentityReviews || [], nextReviews = episode.staticIdentityReviews || [];
    if (!same(nextReviews.slice(0, reviews.length), reviews) || (!options.allowStaticIdentityReview && !same(reviews, nextReviews))) throw storeError(422, "主体静态核对历史只能由人工确认入口追加");
    for (const asset of episode.assets || []) {
      const prior = previous?.assets?.find(item => item.id === asset.id);
      if (asset.identityLock && !same(asset.identityLock, prior?.identityLock) && !options.allowIdentityLockWrite) throw storeError(422, "主体身份锁只能由原图核验入口创建或修改");
      if (prior?.identityLock && !options.allowIdentityLockWrite && (!same(asset.identityLock, prior.identityLock) || asset.libraryAssetId !== prior.libraryAssetId || asset.sha256 !== prior.sha256)) throw storeError(422, "已锁主体不可绕过核验入口替换");
    }
    if (!options.allowIdentityLockWrite && (previous?.assets || []).some(asset => asset.identityLock && !(episode.assets || []).some(item => item.id === asset.id) && (episode.shots || []).some(shot => shot.assetIds?.includes(asset.id)))) throw storeError(422, "仍被镜头引用的身份锁不能从其他入口移除");
    for (const shot of episode.shots || []) {
      if (!shot.staticFrame?.identityReview) continue;
      const prior = previous?.shots?.find(item => item.id === shot.id);
      if (!options.allowStaticIdentityReview && (!same(shot.staticFrame, prior?.staticFrame) || shot.staticApprovedAt !== prior?.staticApprovedAt || shot.staticApprovedBy !== prior?.staticApprovedBy)) throw storeError(422, "主体静态核对只能由人工确认入口记录");
    }
  }
}

function createEpisode(input = {}, index = 0) {
  const now = new Date().toISOString();
  const content = String(input.script?.content ?? input.content ?? "");
  return {
    id: String(input.id || `ep-${randomUUID()}`).slice(0, 120),
    index: Math.max(1, Number(input.index) || index + 1),
    title: String(input.title || `第 ${index + 1} 集`).slice(0, 160),
    goal: String(input.goal || ""),
    conflict: String(input.conflict || ""),
    reversal: String(input.reversal || ""),
    hook: String(input.hook || ""),
    estimatedDurationSeconds: Math.max(1, Number(input.estimatedDurationSeconds) || 60),
    script: {
      content,
      version: Math.max(1, Number(input.script?.version) || 1),
      sha256: sha256(content),
      status: content ? "ready" : "draft",
      approvedAt: input.script?.approvedAt || null,
      approvedBy: input.script?.approvedBy || null
    },
    shots: Array.isArray(input.shots) ? input.shots.map((shot, shotIndex) => normalizeShot(shot, shotIndex)) : [],
    assets: Array.isArray(input.assets) ? structuredClone(input.assets) : [],
    assetLockOperations: Array.isArray(input.assetLockOperations) ? structuredClone(input.assetLockOperations) : [],
    staticIdentityReviews: Array.isArray(input.staticIdentityReviews) ? structuredClone(input.staticIdentityReviews) : [],
    roughcut: input.roughcut ? structuredClone(input.roughcut) : null,
    dynamic: input.dynamic ? structuredClone(input.dynamic) : { estimates: [], confirmations: [], candidates: [] },
    delivery: input.delivery ? structuredClone(input.delivery) : null,
    deliveryHistory: Array.isArray(input.deliveryHistory) ? structuredClone(input.deliveryHistory) : [],
    render: input.render ? structuredClone(input.render) : null,
    renderHistory: Array.isArray(input.renderHistory) ? structuredClone(input.renderHistory) : [],
    timelineHistory: Array.isArray(input.timelineHistory) ? structuredClone(input.timelineHistory) : [],
    invalidationEvents: Array.isArray(input.invalidationEvents) ? structuredClone(input.invalidationEvents) : [],
    downstreamRevision: Math.max(0, Number(input.downstreamRevision) || 0),
    createdAt: input.createdAt || now,
    updatedAt: input.updatedAt || now
  };
}

function normalizeShot(input = {}, index = 0) {
  const id = String(input.id || `shot-${randomUUID()}`).slice(0, 120);
  const assetIds = Array.isArray(input.assetIds) ? [...new Set(input.assetIds.map(String))] : [];
  const normalized = {
    id,
    number: Math.max(1, Number(input.number) || index + 1),
    framing: String(input.framing || ""),
    camera: String(input.camera || ""),
    composition: String(input.composition || ""),
    action: String(input.action || ""),
    sound: String(input.sound || ""),
    dialogue: String(input.dialogue || ""),
    transition: String(input.transition || ""),
    durationSeconds: Math.min(15, Math.max(0.5, Number(input.durationSeconds) || 3)),
    ...(input.timelineTrim ? { timelineTrim: structuredClone(input.timelineTrim) } : {}),
    entryState: String(input.entryState || ""),
    exitState: String(input.exitState || ""),
    purpose: String(input.purpose || ""),
    continuity: input.continuity && typeof input.continuity === "object" ? structuredClone(input.continuity) : null,
    imagePrompt: String(input.imagePrompt || input.storyboardPrompt || ""),
    storyboardPrompt: String(input.storyboardPrompt || input.imagePrompt || ""),
    motionPrompt: String(input.motionPrompt || input.videoPrompt || ""),
    videoPrompt: String(input.videoPrompt || input.motionPrompt || ""),
    assetIds,
    staticFrame: input.staticFrame && typeof input.staticFrame === "object" ? structuredClone(input.staticFrame) : null,
    staticCandidates: Array.isArray(input.staticCandidates) ? structuredClone(input.staticCandidates) : [],
    staticApprovedAt: input.staticApprovedAt || null,
    staticApprovedBy: input.staticApprovedBy || null,
    invalidatedAt: input.invalidatedAt || null,
    invalidationReason: String(input.invalidationReason || ""),
    version: Math.max(1, Number(input.version) || 1)
  };
  normalized.sha256 = sha256(JSON.stringify({
    framing: normalized.framing,
    camera: normalized.camera,
    composition: normalized.composition,
    action: normalized.action,
    sound: normalized.sound,
    dialogue: normalized.dialogue,
    transition: normalized.transition,
    durationSeconds: normalized.durationSeconds,
    entryState: normalized.entryState,
    exitState: normalized.exitState,
    purpose: normalized.purpose,
    continuity: normalized.continuity,
    imagePrompt: normalized.imagePrompt,
    motionPrompt: normalized.motionPrompt,
    assetIds: normalized.assetIds,
    staticFrame: normalized.staticFrame,
    staticApprovedAt: normalized.staticApprovedAt,
    invalidatedAt: normalized.invalidatedAt
  }));
  return normalized;
}

function invalidateEpisodeDownstream(episode, fromStage = "assets") {
  const normalizedStage = String(fromStage || "").trim();
  const targets = EPISODE_INVALIDATION_TARGETS[normalizedStage];
  if (!targets) throw new Error(`Mandrama invalidation stage is invalid: ${normalizedStage || "(empty)"}`);
  const revision = Number(episode.downstreamRevision || 0) + 1;
  const createdAt = new Date().toISOString();
  episode.invalidationEvents = [
    ...(Array.isArray(episode.invalidationEvents) ? episode.invalidationEvents : []),
    {
      id: `invalidation-${randomUUID()}`,
      revision,
      fromStage: normalizedStage,
      targets: [...targets],
      invalidatedRefs: {
        assetIds: (Array.isArray(episode.assets) ? episode.assets : []).map((asset) => String(asset?.id || asset)).filter(Boolean),
        shotIds: (Array.isArray(episode.shots) ? episode.shots : []).map((shot) => String(shot?.id || "")).filter(Boolean),
        roughcutHash: String(episode.roughcut?.artifactHash || ""),
        candidateIds: (Array.isArray(episode.dynamic?.candidates) ? episode.dynamic.candidates : [])
          .map((candidate) => String(candidate?.id || ""))
          .filter(Boolean),
        deliveryHash: String(episode.delivery?.artifactHash || "")
      },
      createdAt
    }
  ];
  if (targets.includes("assets")) episode.assets = [];
  if (targets.includes("storyboard")) episode.shots = [];
  if (targets.includes("roughcut")) episode.roughcut = null;
  if (targets.includes("dynamic")) episode.dynamic = { estimates: [], confirmations: [], candidates: [] };
  if (targets.includes("delivery")) episode.delivery = null;
  episode.downstreamRevision = revision;
  episode.updatedAt = createdAt;
  return episode;
}

function recomputeStageStates(project) {
  const intakeComplete = project.sourceVersions.length > 0;
  const seriesComplete = intakeComplete && Number(project.series?.version || 0) > 0;
  const allScriptsApproved = seriesComplete && project.episodes.length > 0
    && project.episodes.every((episode) => Boolean(episode.script?.content && episode.script?.approvedAt));
  const allAssets = allScriptsApproved && project.episodes.every((episode) => episode.assets.length > 0);
  const allStoryboards = allAssets && project.episodes.every((episode) => (
    episode.shots.length > 0 && episode.shots.every((shot) => !shot.invalidatedAt)
  ));
  const allRoughcuts = allStoryboards && project.episodes.every((episode) => Boolean(episode.roughcut?.artifactHash));
  const allDynamic = allRoughcuts && project.episodes.every((episode) => (
    episode.shots.every((shot) => episode.dynamic?.candidates?.some(
      (candidate) => candidate.shotId === shot.id && candidate.selected
    ))
  ));
  const completed = allDynamic && project.episodes.every((episode) => Boolean(episode.delivery?.artifactHash));
  const unlocked = {
    intake: true,
    series: intakeComplete,
    episodes: seriesComplete,
    assets: allScriptsApproved,
    storyboard: allAssets,
    roughcut: allStoryboards,
    dynamic: allRoughcuts,
    delivery: allDynamic
  };
  const complete = {
    intake: intakeComplete,
    series: seriesComplete,
    episodes: allScriptsApproved,
    assets: allAssets,
    storyboard: allStoryboards,
    roughcut: allRoughcuts,
    dynamic: allDynamic,
    delivery: completed
  };
  const priorWorkflow = project.workflow && typeof project.workflow === "object"
    ? structuredClone(project.workflow)
    : {};
  const priorWorkflowVersion = Math.max(1, Number(priorWorkflow.schemaVersion) || 1);
  const legacyStageStates = priorWorkflow.legacyStageStates
    || (priorWorkflowVersion < MANDRAMA_WORKFLOW_VERSION && hasStageStateEntries(project.stageStates)
      ? structuredClone(project.stageStates)
      : null);
  project.stageStates = Object.fromEntries(MANDRAMA_STAGES.map((stage) => [
    stage.id,
    {
      id: stage.id,
      number: stage.number,
      title: stage.title,
      status: complete[stage.id] ? "completed" : (unlocked[stage.id] ? "available" : "locked"),
      prerequisiteIds: [...STAGE_PREREQUISITES[stage.id]]
    }
  ]));
  const firstOpen = MANDRAMA_STAGES.find((stage) => unlocked[stage.id] && !complete[stage.id]);
  project.activeStage = completed ? "delivery" : (firstOpen?.id || "intake");
  project.nextStageId = completed ? null : project.activeStage;
  project.nextAction = completed ? "项目已完成，查看验收、交付和归档记录" : STAGE_NEXT_ACTIONS[project.activeStage];
  project.workflow = {
    ...priorWorkflow,
    schemaVersion: MANDRAMA_WORKFLOW_VERSION,
    order: MANDRAMA_STAGES.map((stage) => stage.id),
    assetFirst: true,
    nextStageId: project.nextStageId,
    nextAction: project.nextAction,
    legacyStageMap: MANDRAMA_LEGACY_STAGE_MAP.map((entry) => ({ ...entry })),
    ...(priorWorkflowVersion < MANDRAMA_WORKFLOW_VERSION
      ? { migratedFromSchemaVersion: priorWorkflowVersion }
      : {}),
    ...(legacyStageStates ? { legacyStageStates } : {})
  };
  project.status = project.status === "archived" ? "archived" : (completed ? "completed" : "active");
  return project;
}

function freeProjectFields(input) {
  const intents = ["auto", "image", "video", "character", "story", "assets", "script", "storyboard", "previs", "style", "prompt"];
  const entryIntent = intents.includes(input.entryIntent) ? input.entryIntent : "auto";
  const source = input.creationContext && typeof input.creationContext === "object" ? input.creationContext : {};
  const options = source.generationOptions && typeof source.generationOptions === "object" ? source.generationOptions : {};
  const generationOptions = {};
  for (const key of ["modelId", "ratio", "resolution"]) {
    if (typeof options[key] === "string") generationOptions[key] = options[key].slice(0, 100);
  }
  if (Number.isFinite(options.outputCount)) generationOptions.outputCount = Math.max(1, Math.min(8, Math.floor(options.outputCount)));
  if (Number.isFinite(options.duration)) generationOptions.duration = Math.max(-1, Math.min(120, options.duration));
  if (typeof options.webSearch === "boolean") generationOptions.webSearch = options.webSearch;
  return { canvasMode: "free", entryIntent, creationContext: {
    intent: entryIntent,
    mode: ["image", "video"].includes(source.mode) ? source.mode : "auto",
    content: typeof source.content === "string" ? source.content.slice(0, 12000) : "",
    generationOptions
  } };
}

function normalizeProject(project = {}) {
  const now = new Date().toISOString();
  const normalized = {
    ...structuredClone(project),
    ...(project.canvasMode === "free" ? freeProjectFields(project) : {}),
    id: normalizeId(project.id),
    owner: normalizeOwner(project.owner),
    title: String(project.title || "未命名漫剧").trim().slice(0, 160) || "未命名漫剧",
    status: String(project.status || "draft").slice(0, 40),
    activeStage: MANDRAMA_STAGES.some((stage) => stage.id === project.activeStage)
      ? project.activeStage
      : "intake",
    revision: Math.max(1, Number(project.revision) || 1),
    sourceRecordId: project.sourceRecordId ? String(project.sourceRecordId).slice(0, 120) : null,
    createdAt: project.createdAt || now,
    updatedAt: project.updatedAt || now,
    sourceVersions: Array.isArray(project.sourceVersions) ? structuredClone(project.sourceVersions) : [],
    workingDrafts: Array.isArray(project.workingDrafts) ? structuredClone(project.workingDrafts) : [],
    series: project.series && typeof project.series === "object" ? structuredClone(project.series) : {},
    episodes: Array.isArray(project.episodes)
      ? project.episodes.map((episode, index) => createEpisode(episode, index))
      : [],
    approvals: Array.isArray(project.approvals) ? structuredClone(project.approvals) : [],
    artifacts: Array.isArray(project.artifacts) ? structuredClone(project.artifacts) : [],
    videoAttempts: Array.isArray(project.videoAttempts) ? structuredClone(project.videoAttempts) : [],
    reports: Array.isArray(project.reports) ? structuredClone(project.reports) : [],
    stageStates: project.stageStates && typeof project.stageStates === "object"
      ? structuredClone(project.stageStates)
      : {},
    workflow: project.workflow && typeof project.workflow === "object"
      ? structuredClone(project.workflow)
      : {},
    legacy: project.legacy ? structuredClone(project.legacy) : null
  };
  normalized.series = {
    episodeCount: Math.max(1, Number(normalized.series.episodeCount) || normalized.episodes.length || 1),
    targetDurationSeconds: Math.max(1, Number(normalized.series.targetDurationSeconds) || 60),
    world: String(normalized.series.world || ""),
    characters: String(normalized.series.characters || ""),
    canon: String(normalized.series.canon || ""),
    volumePlan: String(normalized.series.volumePlan || ""),
    chapterPlan: String(normalized.series.chapterPlan || ""),
    conflict: String(normalized.series.conflict || ""),
    climax: String(normalized.series.climax || ""),
    ending: String(normalized.series.ending || ""),
    directorDna: String(normalized.series.directorDna || ""),
    artDna: String(normalized.series.artDna || ""),
    version: Math.max(0, Number(normalized.series.version) || 0),
    sha256: normalized.series.sha256 || null
  };
  return recomputeStageStates(normalized);
}

function legacyProject(owner, sourceId, legacy) {
  const now = new Date().toISOString();
  const sourceContent = String(legacy.source || legacy.sourceText || legacy.prompt || "");
  const source = createSourceVersion({
    kind: "complete_script",
    mode: "original",
    content: sourceContent,
    source: "legacy_story_workflow",
    createdBy: owner
  });
  source.createdAt = legacy.createdAt || now;
  const episode = createEpisode({
    title: legacy.title || "第 1 集",
    content: sourceContent,
    estimatedDurationSeconds: Number(legacy.outputs?.format?.durationSeconds) || 60,
    shots: legacy.outputs?.roughcut?.shots || []
  }, 0);
  const outputs = legacy.outputs && typeof legacy.outputs === "object" ? legacy.outputs : {};
  return normalizeProject({
    id: `mdp-legacy-${sha256(`${owner}\n${sourceId}`).slice(0, 24)}`,
    owner,
    title: legacy.title || "历史漫剧项目",
    status: "active",
    activeStage: "intake",
    revision: 1,
    sourceRecordId: sourceId,
    createdAt: legacy.createdAt || now,
    updatedAt: legacy.updatedAt || now,
    sourceVersions: [source],
    workingDrafts: [],
    series: {
      episodeCount: 1,
      targetDurationSeconds: Number(legacy.outputs?.format?.durationSeconds) || 60,
      world: "",
      characters: "",
      conflict: "",
      climax: "",
      ending: "",
      version: Object.keys(outputs).length ? 1 : 0,
      sha256: Object.keys(outputs).length ? sha256(JSON.stringify(outputs)) : null
    },
    episodes: [episode],
    approvals: (legacy.approvedStages || []).map((stage) => ({
      id: `approval-${randomUUID()}`,
      scope: "legacy-stage",
      scopeId: String(stage),
      approvedBy: owner,
      approvedAt: legacy.updatedAt || now,
      revision: 1
    })),
    artifacts: Object.entries(outputs).map(([stage, value], index) => ({
      id: `artifact-${randomUUID()}`,
      stage,
      version: 1,
      sha256: sha256(JSON.stringify(value)),
      source: "legacy_story_workflow",
      approvalStatus: (legacy.approvedStages || []).includes(stage) ? "approved" : "historical",
      createdRevision: index + 1,
      upstreamVersions: [],
      payload: value
    })),
    videoAttempts: [],
    reports: [],
    workflow: { schemaVersion: 1 },
    legacy: {
      sourceType: "story_workflow",
      sourceId,
      migratedAt: now,
      originalRecord: legacy,
      explicitVideoLinks: []
    }
  });
}

function assertImmutableSources(existing, next) {
  const existingSources = new Map((existing.sourceVersions || []).map((source) => [source.id, source]));
  for (const [id, source] of existingSources) {
    const candidate = (next.sourceVersions || []).find((item) => item.id === id);
    if (!candidate) throw storeError(409, "原稿版本不可删除");
    if (
      candidate.content !== source.content
      || candidate.sha256 !== source.sha256
      || candidate.kind !== source.kind
      || candidate.immutable !== true
    ) {
      throw storeError(409, "原稿版本不可覆盖");
    }
  }
}

function insertProject(database, project, { ignoreExisting = false } = {}) {
  const verb = ignoreExisting ? "INSERT OR IGNORE" : "INSERT";
  database.prepare(`
    ${verb} INTO mandrama_projects(
      id, owner, title, status, activeStage, revision, sourceRecordId,
      createdAt, updatedAt, projectJson
    ) VALUES (
      $id, $owner, $title, $status, $activeStage, $revision, $sourceRecordId,
      $createdAt, $updatedAt, $projectJson
    )
  `).run(projectRow(project));
}

function projectRow(project) {
  return {
    id: project.id,
    owner: project.owner,
    title: project.title,
    status: project.status,
    activeStage: project.activeStage,
    revision: project.revision,
    sourceRecordId: project.sourceRecordId,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    projectJson: JSON.stringify(project)
  };
}

function finishMigrationRun(database, report, status) {
  database.prepare(`
    UPDATE mandrama_migration_runs
    SET completedAt = ?, status = ?, reportJson = ?
    WHERE id = ?
  `).run(report.completedAt, status, JSON.stringify(report), report.runId);
}

function tableExists(database, name) {
  return Boolean(database.prepare(`
    SELECT 1 AS found FROM sqlite_master
    WHERE type = 'table' AND name = ?
  `).get(name));
}

function rowToProject(row) {
  return normalizeProject(safeJson(row.projectJson));
}

function canvasViewRow(projectId, row) {
  return {
    projectId,
    revision: Number(row.revision),
    updatedAt: row.updatedAt,
    view: normalizeMandramaCanvasView(safeJson(row.viewJson) || {})
  };
}

function safeJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function hasStageStateEntries(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length);
}

function normalizeOwner(value) {
  const owner = String(value || "").trim();
  if (!owner) throw new Error("Mandrama project requires owner");
  return owner.slice(0, 80);
}

function normalizeId(value) {
  const id = String(value || "").trim();
  if (!id || !/^[A-Za-z0-9._:-]+$/u.test(id)) throw new Error("Mandrama id is invalid");
  return id.slice(0, 120);
}

function sha256(value) {
  return createHash("sha256").update(String(value ?? "")).digest("hex");
}

function storeError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.expose = true;
  return error;
}

export {
  CONTENT_KINDS,
  INTAKE_MODES,
  MANDRAMA_LEGACY_STAGE_MAP,
  MANDRAMA_STAGES,
  MANDRAMA_WORKFLOW_VERSION,
  createEpisode,
  createMandramaStore,
  createSourceVersion,
  createWorkingDraft,
  invalidateEpisodeDownstream,
  normalizeProject,
  normalizeShot,
  recomputeStageStates,
  sha256
};
