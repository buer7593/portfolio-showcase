import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { HttpError } from "./errors.js";
import { RUNTIME_POLICY_FIELDS } from "../../agent-internal-auth.js";
import { hashCanonicalJson } from "./security.js";
import { DEFAULT_MODEL_LIMITS, normalizeModelLimits } from "./config.js";
import {createComplianceCheck,assertComplianceAllowed,reviewComplianceCheck,complianceSha256} from '../../src/mandrama/compliance.js';
import {skillPublicationInput,skillPublicationContent} from './skill-publication.js';

export function resolveStudioInputs(definition,input={}){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length>20)throw new HttpError(422,'skill_inputs_invalid','技能输入应为已声明的字段');
  const fields=definition.inputs||[],names=new Set(fields.map(f=>f.name)),values=Object.create(null);
  if(Object.keys(input).some(k=>!names.has(k)))throw new HttpError(422,'skill_inputs_invalid','包含未声明的技能输入');
  for(const f of fields){
    const supplied=Object.hasOwn(input,f.name),value=supplied?input[f.name]:f.default;
    if(value===undefined){if(f.required)throw new HttpError(422,'skill_input_required','请填写：'+f.label);continue;}
    if(typeof value!==f.type||(f.type==='number'&&!Number.isFinite(value))||(f.type==='string'&&value.length>2000))throw new HttpError(422,'skill_input_type','输入类型或长度不符合要求：'+f.label);
    values[f.name]=value;
  }
  const instructions=definition.instructions.replace(/\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g,(_m,k)=>Object.hasOwn(values,k)?String(values[k]):'');
  if(instructions.length>40000)throw new HttpError(422,'skill_inputs_too_long','技能输入展开后过长');
  return {values:{...values},instructions};
}

const ACTIVE_RUN_STATUSES = [
  "queued",
  "planning",
  "running",
  "awaiting_confirmation",
];

function normalizeRuntimeSwitches(value) {
  if (!value || Object.keys(value).length !== RUNTIME_POLICY_FIELDS.length || RUNTIME_POLICY_FIELDS.some(key => typeof value[key] !== "boolean")) {
    throw new HttpError(503, "runtime_policy_invalid", "Stored runtime policy is invalid");
  }
  const switches = Object.fromEntries(RUNTIME_POLICY_FIELDS.map(key => [key, value[key]]));
  if (!switches.agentEnabled) Object.assign(switches, { toolExecutionEnabled: false, paidEnabled: false, proactiveEnabled: false });
  if (!switches.toolExecutionEnabled) switches.paidEnabled = false;
  return switches;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS agent_runtime_policies (
  revision INTEGER PRIMARY KEY,
  switches_json TEXT NOT NULL,
  actor TEXT NOT NULL,
  operation TEXT NOT NULL CHECK(operation IN ('bootstrap', 'update')),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_conversations (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  title TEXT NOT NULL,
  idempotency_key TEXT,
  project_id TEXT,
  project_version TEXT,
  last_read_at TEXT,
  last_read_event_id INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  UNIQUE(owner, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_agent_conversations_owner_updated
  ON agent_conversations(owner, updated_at DESC);

CREATE TABLE IF NOT EXISTS agent_messages (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  conversation_id TEXT NOT NULL REFERENCES agent_conversations(id),
  role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system', 'tool')),
  content_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_messages_conversation
  ON agent_messages(owner, conversation_id, created_at);

CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  conversation_id TEXT NOT NULL REFERENCES agent_conversations(id),
  status TEXT NOT NULL CHECK(status IN (
    'queued', 'planning', 'running', 'awaiting_confirmation', 'completed',
    'cancelled', 'failed_recoverable', 'failed_terminal'
  )),
  goal TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  model_name TEXT,
  model_mode TEXT,
  intent TEXT NOT NULL DEFAULT 'execute',
  skill_version_id TEXT,
  project_id TEXT,
  project_version TEXT,
  max_steps INTEGER NOT NULL,
  max_tool_calls INTEGER NOT NULL,
  deadline_at TEXT NOT NULL,
  result_json TEXT,
  error_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE(owner, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_agent_runs_owner_status
  ON agent_runs(owner, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS agent_steps (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES agent_runs(id),
  ordinal INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN (
    'pending', 'running', 'awaiting_confirmation', 'completed',
    'cancelled', 'failed_recoverable', 'failed_terminal'
  )),
  title TEXT NOT NULL,
  tool_name TEXT,
  tool_version TEXT,
  arguments_json TEXT,
  expected_state_json TEXT,
  actual_state_json TEXT,
  model_name TEXT,
  model_mode TEXT,
  skill_version_id TEXT,
  error_json TEXT,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(owner, run_id, ordinal)
);

CREATE TABLE IF NOT EXISTS agent_tool_calls (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES agent_runs(id),
  step_id TEXT NOT NULL REFERENCES agent_steps(id),
  tool_name TEXT NOT NULL,
  tool_version TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  is_paid INTEGER NOT NULL CHECK(is_paid IN (0, 1)),
  status TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_json TEXT NOT NULL,
  response_json TEXT,
  error_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(owner, idempotency_key)
);

CREATE TABLE IF NOT EXISTS agent_approvals (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES agent_runs(id),
  step_id TEXT NOT NULL REFERENCES agent_steps(id),
  tool_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected', 'expired')),
  parameters_hash TEXT NOT NULL,
  impact_json TEXT NOT NULL,
  cost_limit_json TEXT,
  revision TEXT,
  decision_at TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_approval_pending_step
  ON agent_approvals(owner, step_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS agent_memories (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  project_id TEXT NOT NULL,
  project_version TEXT NOT NULL,
  memory_type TEXT NOT NULL,
  content_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_agent_memory_scope
  ON agent_memories(owner, project_id, project_version, memory_type);

CREATE TABLE IF NOT EXISTS agent_skill_versions (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  scope TEXT NOT NULL CHECK(scope IN ('builtin', 'global', 'private')),
  skill_key TEXT NOT NULL,
  version INTEGER NOT NULL,
  status TEXT NOT NULL,
  definition_json TEXT NOT NULL,
  source_run_id TEXT,
  created_at TEXT NOT NULL,
  activated_at TEXT,
  disabled_at TEXT,
  UNIQUE(owner, skill_key, version)
);

CREATE TABLE IF NOT EXISTS agent_skill_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  skill_version_id TEXT NOT NULL REFERENCES agent_skill_versions(id),
  actor TEXT NOT NULL,
  operation TEXT NOT NULL,
  previous_status TEXT,
  next_status TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_skill_events_version
  ON agent_skill_events(skill_version_id, id);

CREATE TABLE IF NOT EXISTS agent_skill_studio_families (
  id TEXT PRIMARY KEY,
  owner_key TEXT NOT NULL,
  author TEXT NOT NULL,
  visibility TEXT NOT NULL CHECK(visibility IN ('private','team','global')),
  team_id TEXT,
  skill_key TEXT NOT NULL,
  revision INTEGER NOT NULL,
  head_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(owner_key,skill_key)
);
CREATE TABLE IF NOT EXISTS agent_skill_studio_versions (
  skill_id TEXT PRIMARY KEY REFERENCES agent_skill_versions(id),
  family_id TEXT NOT NULL REFERENCES agent_skill_studio_families(id),
  definition_sha256 TEXT NOT NULL,
  origin TEXT NOT NULL,
  source_skill_id TEXT,
  source_package_sha256 TEXT,
  author_name TEXT NOT NULL DEFAULT '创作者',
  created_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_skill_studio_family ON agent_skill_studio_versions(family_id);
CREATE TABLE IF NOT EXISTS agent_skill_studio_operations (
  actor TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  request_sha256 TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(actor,operation_id)
);
CREATE TABLE IF NOT EXISTS agent_skill_studio_submissions (
  id TEXT PRIMARY KEY,
  source_skill_id TEXT NOT NULL REFERENCES agent_skill_versions(id),
  source_sha256 TEXT NOT NULL,
  author TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','withdrawn')),
  author_name TEXT NOT NULL DEFAULT '创作者',
  rights_confirmed INTEGER NOT NULL CHECK(rights_confirmed=1),
  allow_reuse INTEGER NOT NULL CHECK(allow_reuse=1),
  note TEXT NOT NULL,
  reviewer TEXT,
  published_id TEXT REFERENCES agent_skill_versions(id),
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);
CREATE TABLE IF NOT EXISTS agent_skill_studio_compliance (
  submission_id TEXT PRIMARY KEY REFERENCES agent_skill_studio_submissions(id),
  input_json TEXT NOT NULL,
  check_json TEXT NOT NULL,
  review_json TEXT,
  review_input_json TEXT
);
CREATE TABLE IF NOT EXISTS agent_skill_studio_run_context (
  run_id TEXT PRIMARY KEY REFERENCES agent_runs(id),
  context_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_eval_cases (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  case_key TEXT NOT NULL,
  is_hidden INTEGER NOT NULL CHECK(is_hidden IN (0, 1)),
  definition_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(owner, case_key)
);

CREATE TABLE IF NOT EXISTS agent_data_consents (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  project_id TEXT NOT NULL DEFAULT '',
  optimization_enabled INTEGER NOT NULL CHECK(optimization_enabled IN (0, 1)),
  opted_out_at TEXT,
  purge_due_at TEXT,
  deletion_tombstone_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(owner, project_id)
);

CREATE TABLE IF NOT EXISTS agent_trace_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  conversation_id TEXT,
  run_id TEXT,
  step_id TEXT,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_trace_run
  ON agent_trace_events(owner, run_id, id);

CREATE TABLE IF NOT EXISTS agent_daily_usage (
  owner TEXT NOT NULL,
  usage_date TEXT NOT NULL,
  paid_batches INTEGER NOT NULL DEFAULT 0,
  tool_calls INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(owner, usage_date)
);

CREATE TABLE IF NOT EXISTS agent_token_ledger (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  run_id TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  total_tokens INTEGER,
  cache_read_tokens INTEGER,
  cache_write_tokens INTEGER,
  settled_amount REAL,
  currency TEXT NOT NULL DEFAULT 'CNY',
  UNIQUE(owner, run_id, id)
);
CREATE INDEX IF NOT EXISTS idx_agent_token_ledger_owner_time
  ON agent_token_ledger(owner, occurred_at, provider, model);

CREATE TABLE IF NOT EXISTS agent_request_nonces (
  nonce TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_nonces_expiry
  ON agent_request_nonces(expires_at);

CREATE TABLE IF NOT EXISTS agent_business_refs (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  ref_type TEXT NOT NULL,
  external_id TEXT NOT NULL,
  container_id TEXT NOT NULL DEFAULT '',
  conversation_id TEXT NOT NULL REFERENCES agent_conversations(id),
  run_id TEXT NOT NULL REFERENCES agent_runs(id),
  status TEXT NOT NULL DEFAULT 'linked',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(owner, ref_type, external_id),
  UNIQUE(owner, run_id, ref_type)
);
CREATE INDEX IF NOT EXISTS idx_agent_business_refs_run
  ON agent_business_refs(owner, run_id, ref_type);

CREATE TABLE IF NOT EXISTS agent_subscriptions (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  interval_minutes INTEGER NOT NULL,
  project_id TEXT,
  project_version TEXT,
  conversation_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0, 1)),
  next_run_at TEXT NOT NULL,
  last_run_at TEXT,
  last_run_id TEXT,
  failure_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_subscriptions_due
  ON agent_subscriptions(enabled, next_run_at, owner);
`;

function nowIso(now = Date.now()) {
  return new Date(now).toISOString();
}

function parseJson(value) {
  return value == null ? null : JSON.parse(value);
}

function mapConversation(row) {
  return {
    id: row.id,
    title: row.title,
    projectId: row.project_id ?? null,
    projectVersion: row.project_version ?? null,
    lastReadAt: row.last_read_at ?? null,
    lastReadEventId: Number(row.last_read_event_id || 0),
    unreadCount: Number(row.unread_count || 0),
    latestRunStatus: row.latest_run_status ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function conversationProjectScope(projectId) {
  if (projectId === undefined) return { clause: "", values: [] };
  if (projectId === null) {
    return { clause: " AND c.project_id IS NULL", values: [] };
  }
  return { clause: " AND c.project_id = ?", values: [projectId] };
}

function mapStep(row) {
  return {
    id: row.id,
    ordinal: row.ordinal,
    status: row.status,
    title: row.title,
    toolName: row.tool_name,
    toolVersion: row.tool_version,
    arguments: parseJson(row.arguments_json),
    expectedState: parseJson(row.expected_state_json),
    actualState: parseJson(row.actual_state_json),
    error: parseJson(row.error_json),
  };
}

function mapApproval(row) {
  return {
    id: row.id,
    runId: row.run_id,
    stepId: row.step_id,
    toolName: row.tool_name,
    status: row.status,
    parametersHash: row.parameters_hash,
    impact: parseJson(row.impact_json),
    costLimit: parseJson(row.cost_limit_json),
    revision: row.revision,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

function mapBusinessRef(row) {
  return {
    id: row.id,
    refType: row.ref_type,
    externalId: row.external_id,
    containerId: row.container_id,
    conversationId: row.conversation_id,
    runId: row.run_id,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSubscription(row) {
  return {
    id: row.id,
    title: row.title,
    goal: row.goal,
    intervalMinutes: Number(row.interval_minutes),
    projectId: row.project_id,
    projectVersion: row.project_version,
    conversationId: row.conversation_id,
    enabled: Boolean(row.enabled),
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    lastRunId: row.last_run_id,
    failureCount: Number(row.failure_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class AgentStore {
  constructor(databasePath) {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    this.database = new Database(databasePath);
    this.database.pragma("journal_mode = WAL");
    this.database.pragma("foreign_keys = ON");
    this.database.pragma("busy_timeout = 5000");
    this.database.exec(SCHEMA);
    this.applyMigrations();
    this.database
      .prepare(
        "INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(1, ?)",
      )
      .run(nowIso());
    this.seedBuiltinSkills();
    const integrity = this.database.pragma("quick_check", { simple: true });
    if (integrity !== "ok") throw new Error(`Agent database invalid: ${integrity}`);
  }

  applyMigrations() {
    const conversationColumns = new Set(
      this.database.pragma("table_info(agent_conversations)").map((column) => column.name),
    );
    if (!conversationColumns.has("last_read_at")) {
      this.database.exec("ALTER TABLE agent_conversations ADD COLUMN last_read_at TEXT");
    }
    if (!conversationColumns.has("last_read_event_id")) {
      this.database.exec(
        "ALTER TABLE agent_conversations ADD COLUMN last_read_event_id INTEGER NOT NULL DEFAULT 0",
      );
    }
    if (!conversationColumns.has("project_id")) {
      this.database.exec("ALTER TABLE agent_conversations ADD COLUMN project_id TEXT");
    }
    if (!conversationColumns.has("project_version")) {
      this.database.exec("ALTER TABLE agent_conversations ADD COLUMN project_version TEXT");
    }
    this.database.exec(
      `CREATE INDEX IF NOT EXISTS idx_agent_conversations_owner_project_updated
       ON agent_conversations(owner, project_id, updated_at DESC)`,
    );
    const runColumns = new Set(
      this.database.pragma("table_info(agent_runs)").map((column) => column.name),
    );
    if (!runColumns.has("project_id")) {
      this.database.exec("ALTER TABLE agent_runs ADD COLUMN project_id TEXT");
    }
    if (!runColumns.has("project_version")) {
      this.database.exec("ALTER TABLE agent_runs ADD COLUMN project_version TEXT");
    }
    if (!runColumns.has("intent")) {
      this.database.exec(
        "ALTER TABLE agent_runs ADD COLUMN intent TEXT NOT NULL DEFAULT 'execute'",
      );
    }
    // Model bounds are additive: older deployments can keep using this DB.
    if (!runColumns.has("model_limits_json")) this.database.exec("ALTER TABLE agent_runs ADD COLUMN model_limits_json TEXT");
    if (!runColumns.has("request_sha256")) this.database.exec("ALTER TABLE agent_runs ADD COLUMN request_sha256 TEXT");
    const subscriptionColumns = new Set(
      this.database.pragma("table_info(agent_subscriptions)").map((column) => column.name),
    );
    if (!subscriptionColumns.has("conversation_id")) {
      this.database.exec("ALTER TABLE agent_subscriptions ADD COLUMN conversation_id TEXT");
    }
    this.database
      .prepare(
        "INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(2, ?)",
      )
      .run(nowIso());
    this.database
      .prepare(
        "INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(3, ?)",
      )
      .run(nowIso());
    this.database
      .prepare(
        "INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(4, ?)",
      )
      .run(nowIso());
    this.database
      .prepare(
        "INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(5, ?)",
      )
      .run(nowIso());
    this.database
      .prepare(
        "INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(6, ?)",
      )
      .run(nowIso());
    this.database
      .prepare(
        "INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(7, ?)",
      )
      .run(nowIso());
    this.database.prepare("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(8, ?)").run(nowIso());
    this.database.prepare("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(9, ?)").run(nowIso());
    this.database.prepare("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(10, ?)").run(nowIso());
  }

  seedBuiltinSkills() {
    const definition = {
      skillKey: "project-status-summary",
      name: "项目状态整理",
      trigger: "用户希望整理当前项目、历史任务、资产或生产状态时使用。",
      allowedTools: [
        "account.get_context",
        "history.list",
        "asset.search",
        "character.list",
        "requirement.list",
        "mandrama.list",
      ],
      inputSchema: {
        type: "object",
        properties: {
          focus: { type: "string", maxLength: 500 },
        },
        additionalProperties: false,
      },
      riskCeiling: "read",
      approvalNodes: [],
      stopConditions: ["缺少项目身份或用户无权访问时停止并说明原因"],
      acceptanceCriteria: [
        "只引用当前用户可访问的数据",
        "明确区分已完成、进行中、失败和待确认状态",
      ],
      failureRecovery: "保留已验证的查询结果，依赖恢复后从失败查询继续。",
      instructions:
        "只使用只读工具整理项目状态；不得推断不存在的资产、任务结果或完成状态。",
    };
    this.database
      .prepare(
        `INSERT OR IGNORE INTO agent_skill_versions(
          id, owner, scope, skill_key, version, status, definition_json,
          source_run_id, created_at, activated_at
        ) VALUES(
          'builtin-project-status-summary-v1', '*', 'builtin',
          'project-status-summary', 1, 'active', ?, NULL, ?, ?
        )`,
      )
      .run(JSON.stringify(definition), nowIso(), nowIso());
  }

  close() {
    this.database.close();
  }

  getRuntimePolicy() {
    const row = this.database.prepare("SELECT * FROM agent_runtime_policies ORDER BY revision DESC LIMIT 1").get();
    if (!row) return null;
    return { revision: row.revision, switches: normalizeRuntimeSwitches(parseJson(row.switches_json)), actor: row.actor, operation: row.operation, updatedAt: row.created_at };
  }

  initializeRuntimePolicy(defaults) {
    return this.database.transaction(() => {
      const prior = this.getRuntimePolicy();
      if (prior) return prior;
      const switches = normalizeRuntimeSwitches(defaults);
      this.database.prepare("INSERT INTO agent_runtime_policies VALUES (1, ?, 'deployment-defaults', 'bootstrap', ?)").run(JSON.stringify(switches), nowIso());
      return this.getRuntimePolicy();
    })();
  }

  updateRuntimePolicy({ actor, patch, expectedRevision }) {
    if (!actor || typeof actor !== "string" || actor.length > 200 || !patch || Object.keys(patch).some(key => !RUNTIME_POLICY_FIELDS.includes(key) || typeof patch[key] !== "boolean")) {
      throw new HttpError(400, "runtime_policy_invalid", "Invalid runtime policy update");
    }
    return this.database.transaction(() => {
      const prior = this.getRuntimePolicy();
      if (!prior) throw new HttpError(503, "runtime_policy_unavailable", "Runtime policy has not been initialized");
      if (expectedRevision !== undefined && expectedRevision !== prior.revision) throw new HttpError(409, "runtime_policy_conflict", "执行设置已变化，请刷新后重试");
      const merged = { ...prior.switches, ...patch };
      if (patch.proactiveEnabled === true && !merged.agentEnabled) throw new HttpError(409, "agent_disabled", "Enable Agent before proactive tasks");
      const switches = normalizeRuntimeSwitches(merged);
      if (JSON.stringify(switches) === JSON.stringify(prior.switches)) return prior;
      this.database.prepare("INSERT INTO agent_runtime_policies VALUES (?, ?, ?, 'update', ?)").run(prior.revision + 1, JSON.stringify(switches), actor, nowIso());
      return this.getRuntimePolicy();
    })();
  }

  runtimePolicyHistory() {
    return this.database.prepare("SELECT * FROM agent_runtime_policies ORDER BY revision DESC LIMIT 50").all().map(row => ({
      revision: row.revision, switches: normalizeRuntimeSwitches(parseJson(row.switches_json)), actor: row.actor, operation: row.operation, updatedAt: row.created_at,
    }));
  }

  health() {
    return {
      quickCheck: this.database.pragma("quick_check", { simple: true }),
      journalMode: this.database.pragma("journal_mode", { simple: true }),
      foreignKeys: this.database.pragma("foreign_keys", { simple: true }) === 1,
    };
  }

  claimNonce({ nonce, owner, expiresAt }) {
    try {
      this.database
        .prepare(
          `INSERT INTO agent_request_nonces(nonce, owner, created_at, expires_at)
           VALUES(?, ?, ?, ?)`,
        )
        .run(nonce, owner, nowIso(), expiresAt);
    } catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_PRIMARYKEY") {
        throw new HttpError(409, "replayed_nonce", "Nonce has already been used");
      }
      throw error;
    }
  }

  createConversation({
    owner,
    title,
    idempotencyKey,
    projectId = null,
    projectVersion = null,
  }) {
    if (Boolean(projectId) !== Boolean(projectVersion)) {
      throw new HttpError(
        400,
        "project_scope_incomplete",
        "projectId and projectVersion must be provided together",
      );
    }
    const existing = idempotencyKey
      ? this.database
          .prepare(
            `SELECT * FROM agent_conversations
             WHERE owner = ? AND idempotency_key = ?`,
          )
          .get(owner, idempotencyKey)
      : null;
    if (existing) {
      if (
        (existing.project_id ?? null) !== projectId
        || (existing.project_version ?? null) !== projectVersion
      ) {
        throw new HttpError(
          409,
          "idempotency_scope_mismatch",
          "Idempotency key belongs to a different project scope",
        );
      }
      return mapConversation(existing);
    }

    const id = randomUUID();
    const timestamp = nowIso();
    this.database
      .prepare(
        `INSERT INTO agent_conversations(
          id, owner, title, idempotency_key, project_id, project_version,
          created_at, updated_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        owner,
        title,
        idempotencyKey ?? null,
        projectId,
        projectVersion,
        timestamp,
        timestamp,
      );
    return this.getConversation(owner, id, projectId);
  }

  listConversations(owner, projectId = undefined) {
    const scope = conversationProjectScope(projectId);
    return this.database
      .prepare(
        `SELECT c.*,
          (
            SELECT r.status FROM agent_runs r
            WHERE r.owner = c.owner AND r.conversation_id = c.id
            ORDER BY r.updated_at DESC LIMIT 1
          ) AS latest_run_status,
          (
            SELECT COUNT(*) FROM agent_messages m
            WHERE m.owner = c.owner AND m.conversation_id = c.id
              AND m.role != 'user'
              AND (c.last_read_at IS NULL OR m.created_at > c.last_read_at)
          ) AS unread_count
         FROM agent_conversations c
         WHERE c.owner = ? AND c.deleted_at IS NULL${scope.clause}
         ORDER BY c.updated_at DESC`,
      )
      .all(owner, ...scope.values)
      .map(mapConversation);
  }

  getConversation(owner, id, projectId = undefined) {
    const scope = conversationProjectScope(projectId);
    const row = this.database
      .prepare(
        `SELECT c.*,
          (
            SELECT r.status FROM agent_runs r
            WHERE r.owner = c.owner AND r.conversation_id = c.id
            ORDER BY r.updated_at DESC LIMIT 1
          ) AS latest_run_status,
          (
            SELECT COUNT(*) FROM agent_messages m
            WHERE m.owner = c.owner AND m.conversation_id = c.id
              AND m.role != 'user'
              AND (c.last_read_at IS NULL OR m.created_at > c.last_read_at)
          ) AS unread_count
         FROM agent_conversations c
         WHERE c.owner = ? AND c.id = ? AND c.deleted_at IS NULL${scope.clause}`,
      )
      .get(owner, id, ...scope.values);
    if (!row) throw new HttpError(404, "conversation_not_found", "Conversation not found");
    return mapConversation(row);
  }

  createRun({
    owner,
    conversationId,
    goal,
    idempotencyKey,
    maxSteps,
    maxToolCalls,
    deadlineAt,
    intent = "execute",
    skillVersionId = null,
    studioSkillContext = null,
    projectId = null,
    projectVersion = null,
    modelName = null,
    attachmentAssetIds = [],
    modelLimits = DEFAULT_MODEL_LIMITS,
  }) {
    const limits = normalizeModelLimits(modelLimits, { maxCalls: 128, maxOutputTokens: 131072, maxInputBytes: 4194304 });
    const requestSha256 = hashCanonicalJson({ conversationId, goal, maxSteps, maxToolCalls, intent, skillVersionId, projectId, projectVersion, modelName, attachmentAssetIds, modelLimits: limits,...(studioSkillContext?{skillInputs:studioSkillContext.inputs}:{}) });
    if (Boolean(projectId) !== Boolean(projectVersion)) {
      throw new HttpError(
        400,
        "project_scope_incomplete",
        "projectId and projectVersion must be provided together",
      );
    }
    this.getConversation(owner, conversationId, projectId ?? null);
    const existing = this.database
      .prepare(
        `SELECT id, conversation_id, project_id, project_version, request_sha256
         FROM agent_runs WHERE owner = ? AND idempotency_key = ?`,
      )
      .get(owner, idempotencyKey);
    if (existing) {
      if (
        existing.conversation_id !== conversationId
        || (existing.project_id ?? null) !== projectId
        || (existing.project_version ?? null) !== projectVersion
      ) {
        throw new HttpError(
          409,
          "idempotency_scope_mismatch",
          "Idempotency key belongs to a different conversation or project scope",
        );
      }
      if (existing.request_sha256 && existing.request_sha256 !== requestSha256) {
        throw new HttpError(409, "idempotency_request_mismatch", "运行幂等号已绑定其他目标、模型、附件或限额");
      }
      return this.getRun(owner, existing.id);
    }

    const id = randomUUID();
    const timestamp = nowIso();
    const transaction = this.database.transaction(() => {
      this.database
        .prepare(
          `INSERT INTO agent_runs(
            id, owner, conversation_id, status, goal, idempotency_key,
            model_name, max_steps, max_tool_calls, deadline_at, intent, skill_version_id,
            project_id, project_version, created_at, updated_at, model_limits_json, request_sha256
          ) VALUES(?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          owner,
          conversationId,
          goal,
          idempotencyKey,
          modelName,
          maxSteps,
          maxToolCalls,
          deadlineAt,
          intent,
          skillVersionId,
          projectId,
          projectVersion,
          timestamp,
          timestamp,
          JSON.stringify({ ...limits, callsStarted: 0, trackingStartedAt: timestamp }),
          requestSha256,
        );
      if(studioSkillContext)this.database.prepare('INSERT INTO agent_skill_studio_run_context(run_id,context_json) VALUES(?,?)').run(id,JSON.stringify(studioSkillContext));
      this.database
        .prepare(
          `INSERT INTO agent_messages(
            id, owner, conversation_id, role, content_json, created_at
          ) VALUES(?, ?, ?, 'user', ?, ?)`,
        )
        .run(
          randomUUID(),
          owner,
          conversationId,
          JSON.stringify({
            text: goal,
            attachments: attachmentAssetIds.map((assetId) => ({ assetId })),
          }),
          timestamp,
        );
      this.database
        .prepare(
          "UPDATE agent_conversations SET updated_at = ? WHERE owner = ? AND id = ?",
        )
        .run(timestamp, owner, conversationId);
      this.addTrace({
        owner,
        conversationId,
        runId: id,
        eventType: "run.created",
        payload: { status: "queued" },
      });
    });
    transaction();
    return this.getRun(owner, id);
  }

  createBusinessRef({
    owner,
    refType,
    externalId,
    containerId = "",
    conversationId,
    runId,
  }) {
    this.getRun(owner, runId);
    const timestamp = nowIso();
    const existing = this.database
      .prepare(
        "SELECT * FROM agent_business_refs WHERE owner = ? AND ref_type = ? AND external_id = ?",
      )
      .get(owner, refType, externalId);
    if (existing) return mapBusinessRef(existing);
    const id = randomUUID();
    this.database
      .prepare(
        `INSERT INTO agent_business_refs(
          id, owner, ref_type, external_id, container_id, conversation_id,
          run_id, status, created_at, updated_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, 'linked', ?, ?)`,
      )
      .run(
        id,
        owner,
        refType,
        externalId,
        containerId,
        conversationId,
        runId,
        timestamp,
        timestamp,
      );
    return this.getBusinessRefByRun(owner, runId, refType);
  }

  getBusinessRefByRun(owner, runId, refType = "im") {
    const row = this.database
      .prepare(
        "SELECT * FROM agent_business_refs WHERE owner = ? AND run_id = ? AND ref_type = ?",
      )
      .get(owner, runId, refType);
    return row ? mapBusinessRef(row) : null;
  }

  updateBusinessRefStatus({ owner, runId, refType = "im", from, to }) {
    const statuses = Array.isArray(from) ? from : [from];
    const placeholders = statuses.map(() => "?").join(", ");
    const result = this.database
      .prepare(
        `UPDATE agent_business_refs SET status = ?, updated_at = ?
         WHERE owner = ? AND run_id = ? AND ref_type = ?
           AND status IN (${placeholders})`,
      )
      .run(to, nowIso(), owner, runId, refType, ...statuses);
    return result.changes === 1;
  }

  createSubscription({
    owner,
    title,
    goal,
    intervalMinutes,
    projectId = null,
    projectVersion = null,
    conversationId = null,
    enabled = false,
  }) {
    if (conversationId) {
      this.getConversation(owner, conversationId, projectId ?? null);
    }
    const id = randomUUID();
    const timestamp = nowIso();
    const nextRunAt = new Date(Date.now() + intervalMinutes * 60_000).toISOString();
    this.database
      .prepare(
        `INSERT INTO agent_subscriptions(
          id, owner, title, goal, interval_minutes, project_id, project_version,
          conversation_id, enabled, next_run_at, created_at, updated_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        owner,
        title,
        goal,
        intervalMinutes,
        projectId,
        projectVersion,
        conversationId,
        enabled ? 1 : 0,
        nextRunAt,
        timestamp,
        timestamp,
      );
    return this.getSubscription(owner, id);
  }

  getSubscription(owner, id) {
    const row = this.database
      .prepare("SELECT * FROM agent_subscriptions WHERE owner = ? AND id = ?")
      .get(owner, id);
    if (!row) throw new HttpError(404, "subscription_not_found", "Subscription not found");
    return mapSubscription(row);
  }

  listSubscriptions(owner) {
    return this.database
      .prepare(
        "SELECT * FROM agent_subscriptions WHERE owner = ? ORDER BY updated_at DESC",
      )
      .all(owner)
      .map(mapSubscription);
  }

  setSubscriptionEnabled({ owner, id, enabled }) {
    const current = this.getSubscription(owner, id);
    const timestamp = nowIso();
    const nextRunAt = enabled && !current.enabled
      ? new Date(Date.now() + current.intervalMinutes * 60_000).toISOString()
      : current.nextRunAt;
    this.database
      .prepare(
        `UPDATE agent_subscriptions
         SET enabled = ?, next_run_at = ?, updated_at = ?
         WHERE owner = ? AND id = ?`,
      )
      .run(enabled ? 1 : 0, nextRunAt, timestamp, owner, id);
    return this.getSubscription(owner, id);
  }

  listDueSubscriptions(now = nowIso(), limit = 20) {
    return this.database
      .prepare(
        `SELECT * FROM agent_subscriptions
         WHERE enabled = 1 AND next_run_at <= ?
         ORDER BY next_run_at, id LIMIT ?`,
      )
      .all(now, Math.max(1, Math.min(100, Number(limit) || 20)))
      .map((row) => ({ ...mapSubscription(row), owner: row.owner }));
  }

  advanceSubscription({ owner, id, scheduledFor, runId }) {
    const current = this.getSubscription(owner, id);
    const now = Date.now();
    const scheduled = Date.parse(scheduledFor);
    const intervalMs = current.intervalMinutes * 60_000;
    const nextRunAt = new Date(Math.max(scheduled + intervalMs, now + intervalMs)).toISOString();
    const result = this.database
      .prepare(
        `UPDATE agent_subscriptions
         SET next_run_at = ?, last_run_at = ?, last_run_id = ?, updated_at = ?
         WHERE owner = ? AND id = ? AND enabled = 1 AND next_run_at = ?`,
      )
      .run(nextRunAt, nowIso(now), runId, nowIso(now), owner, id, scheduledFor);
    return result.changes === 1 ? this.getSubscription(owner, id) : null;
  }

  getRun(owner, id) {
    const row = this.database
      .prepare("SELECT * FROM agent_runs WHERE owner = ? AND id = ?")
      .get(owner, id);
    if (!row) throw new HttpError(404, "run_not_found", "Run not found");
    const steps = this.database
      .prepare(
        "SELECT * FROM agent_steps WHERE owner = ? AND run_id = ? ORDER BY ordinal",
      )
      .all(owner, id)
      .map(mapStep);
    const approvals = this.database
      .prepare(
        "SELECT * FROM agent_approvals WHERE owner = ? AND run_id = ? ORDER BY created_at",
      )
      .all(owner, id)
      .map(mapApproval);
    const messages = this.database
      .prepare(
        `SELECT id, role, content_json, created_at
         FROM agent_messages
         WHERE owner = ? AND conversation_id = ?
         ORDER BY created_at, id`,
      )
      .all(owner, row.conversation_id)
      .map((message) => {
        const content = parseJson(message.content_json) || {};
        return {
          id: message.id,
          role: message.role,
          content: String(content.text || ""),
          attachments: Array.isArray(content.attachments) ? content.attachments : [],
          createdAt: message.created_at,
        };
      });
    const studioContext=this.studioContextForRun(owner,id);
    const skill=studioContext?{...studioContext.skill,status:this.database.prepare('SELECT status FROM agent_skill_versions WHERE id=?').get(row.skill_version_id)?.status||'revoked'}:row.skill_version_id?this.getSkill(owner,row.skill_version_id):null;
    return {
      id: row.id,
      conversationId: row.conversation_id,
      status: row.status,
      goal: row.goal,
      modelName: row.model_name,
      modelMode: row.model_mode,
      intent: row.intent || "execute",
      skillVersionId: row.skill_version_id,
      ...(studioContext?{skillInputs:studioContext.inputs}:{}),
      skill: skill ? { id: skill.id, name: skill.definition?.name??skill.name, version: skill.version, scope: skill.scope, status: skill.status } : null,
      projectId: row.project_id,
      projectVersion: row.project_version,
      result: parseJson(row.result_json),
      modelLimits: this.getModelLimits(owner, id),
      error: parseJson(row.error_json),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deadlineAt: row.deadline_at,
      steps,
      approvals,
      messages,
    };
  }

  getModelLimits(owner, runId) {
    const row = this.database.prepare("SELECT model_limits_json FROM agent_runs WHERE owner = ? AND id = ?").get(owner, runId);
    if (!row) throw new HttpError(404, "run_not_found", "Run not found");
    if (row.model_limits_json == null) return { ...DEFAULT_MODEL_LIMITS, callsStarted: 0, trackingStartedAt: null };
    try {
      const saved = JSON.parse(row.model_limits_json);
      const limits = normalizeModelLimits(saved, { maxCalls: 128, maxOutputTokens: 131072, maxInputBytes: 4194304 });
      if (!Number.isSafeInteger(saved.callsStarted) || saved.callsStarted < 0 || saved.callsStarted > limits.maxCalls || !Number.isFinite(Date.parse(saved.trackingStartedAt))) throw Error('invalid tracking state');
      return { ...limits, callsStarted: saved.callsStarted, trackingStartedAt: saved.trackingStartedAt };
    } catch {
      throw new HttpError(503, "model_limits_corrupt", "模型限额记录无法校验；未发起新请求");
    }
  }

  reserveModelCall(owner, runId) {
    return this.database.transaction(() => {
      const row = this.database.prepare("SELECT status FROM agent_runs WHERE owner = ? AND id = ?").get(owner, runId);
      if (!row) throw new HttpError(404, "run_not_found", "Run not found");
      if (!["planning", "running"].includes(row.status)) throw new HttpError(409, "model_run_not_active", "当前运行不能发起新的模型请求");
      const limits = this.getModelLimits(owner, runId);
      if (limits.callsStarted >= limits.maxCalls) throw new HttpError(409, "model_call_limit_reached", "已达到本次运行的模型调用上限；未发起新请求", limits);
      const next = { ...limits, callsStarted: limits.callsStarted + 1, trackingStartedAt: limits.trackingStartedAt || nowIso() };
      this.database.prepare("UPDATE agent_runs SET model_limits_json = ?, updated_at = ? WHERE owner = ? AND id = ?").run(JSON.stringify(next), nowIso(), owner, runId);
      return next;
    })();
  }

  listRuns(owner, conversationId, projectId = undefined) {
    this.getConversation(owner, conversationId, projectId);
    return this.database
      .prepare(
        `SELECT id FROM agent_runs
         WHERE owner = ? AND conversation_id = ? ORDER BY created_at DESC`,
      )
      .all(owner, conversationId)
      .map((row) => this.getRun(owner, row.id));
  }

  addAssistantMessage({ owner, conversationId, runId, content, messageId = "" }) {
    this.getConversation(owner, conversationId);
    const text = String(content || "").trim();
    if (!text) return null;
    const id = messageId || `${runId}:assistant-plan`;
    this.database
      .prepare(
        `INSERT OR IGNORE INTO agent_messages(
          id, owner, conversation_id, role, content_json, created_at
        ) VALUES(?, ?, ?, 'assistant', ?, ?)`,
      )
      .run(
        id,
        owner,
        conversationId,
        JSON.stringify({ text, runId }),
        nowIso(),
      );
    this.database
      .prepare(
        "UPDATE agent_conversations SET updated_at = ? WHERE owner = ? AND id = ?",
      )
      .run(nowIso(), owner, conversationId);
    return id;
  }

  transitionRun({ owner, runId, from, to, result = null, error = null }) {
    const timestamp = nowIso();
    const placeholders = from.map(() => "?").join(", ");
    const completedAt =
      ["completed", "cancelled", "failed_terminal"].includes(to) ? timestamp : null;
    const update = this.database
      .prepare(
        `UPDATE agent_runs SET status = ?, result_json = ?, error_json = ?,
          updated_at = ?, completed_at = COALESCE(?, completed_at)
         WHERE owner = ? AND id = ? AND status IN (${placeholders})`,
      )
      .run(
        to,
        result == null ? null : JSON.stringify(result),
        error == null ? null : JSON.stringify(error),
        timestamp,
        completedAt,
        owner,
        runId,
        ...from,
      );
    if (update.changes !== 1) {
      throw new HttpError(409, "invalid_run_transition", "Run state changed");
    }
    const run = this.getRun(owner, runId);
    this.database
      .prepare(
        "UPDATE agent_conversations SET updated_at = ? WHERE owner = ? AND id = ?",
      )
      .run(timestamp, owner, run.conversationId);
    this.addTrace({
      owner,
      conversationId: run.conversationId,
      runId,
      eventType:
        to === "completed"
          ? "run.completed"
          : to.startsWith("failed")
            ? "run.failed"
            : "plan.updated",
      payload: { ...run, status: to, result, error },
    });
    return run;
  }

  setRunModel({ owner, runId, modelName, modelMode }) {
    this.database
      .prepare(
        `UPDATE agent_runs SET model_name = ?, model_mode = ?, updated_at = ?
         WHERE owner = ? AND id = ?`,
      )
      .run(modelName, modelMode, nowIso(), owner, runId);
  }

  setRunIntent({ owner, runId, intent }) {
    if (!["answer", "execute", "clarify"].includes(intent)) {
      throw new HttpError(400, "invalid_intent", "Agent intent is invalid");
    }
    const result = this.database
      .prepare(
        "UPDATE agent_runs SET intent = ?, updated_at = ? WHERE owner = ? AND id = ?",
      )
      .run(intent, nowIso(), owner, runId);
    if (result.changes !== 1) throw new HttpError(404, "run_not_found", "Run not found");
  }

  replaceRunSteps({ owner, runId, modelName, modelMode, steps }) {
    const run = this.getRun(owner, runId);
    const timestamp = nowIso();
    const insert = this.database.prepare(
      `INSERT INTO agent_steps(
        id, owner, run_id, ordinal, status, title, tool_name, tool_version,
        arguments_json, expected_state_json, model_name, model_mode,
        skill_version_id, created_at, updated_at
      ) VALUES(?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.database.transaction(() => {
      this.database
        .prepare("DELETE FROM agent_steps WHERE owner = ? AND run_id = ?")
        .run(owner, runId);
      steps.forEach((step, index) => {
        insert.run(
          randomUUID(),
          owner,
          runId,
          index + 1,
          step.title,
          step.toolName ?? null,
          step.toolVersion ?? null,
          step.arguments == null ? null : JSON.stringify(step.arguments),
          step.expectedState == null ? null : JSON.stringify(step.expectedState),
          modelName,
          modelMode,
          run.skillVersionId ?? null,
          timestamp,
          timestamp,
        );
      });
    })();
    return this.getRun(owner, runId);
  }

  appendRunSteps({ owner, runId, modelName, modelMode, steps }) {
    const run = this.getRun(owner, runId);
    const timestamp = nowIso();
    const maximum = this.database
      .prepare("SELECT COALESCE(MAX(ordinal), 0) AS ordinal FROM agent_steps WHERE owner = ? AND run_id = ?")
      .get(owner, runId);
    const start = Number(maximum?.ordinal || 0);
    const insert = this.database.prepare(
      `INSERT INTO agent_steps(
        id, owner, run_id, ordinal, status, title, tool_name, tool_version,
        arguments_json, expected_state_json, model_name, model_mode,
        skill_version_id, created_at, updated_at
      ) VALUES(?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.database.transaction(() => {
      steps.forEach((step, index) => {
        insert.run(
          randomUUID(),
          owner,
          runId,
          start + index + 1,
          step.title,
          step.toolName ?? null,
          step.toolVersion ?? null,
          step.arguments == null ? null : JSON.stringify(step.arguments),
          step.expectedState == null ? null : JSON.stringify(step.expectedState),
          modelName,
          modelMode,
          run.skillVersionId ?? null,
          timestamp,
          timestamp,
        );
      });
    })();
    return this.getRun(owner, runId);
  }

  updateStep({ owner, stepId, status, actualState = null, error = null }) {
    const timestamp = nowIso();
    const startedAt = status === "running" ? timestamp : null;
    const completedAt =
      ["completed", "cancelled", "failed_terminal"].includes(status)
        ? timestamp
        : null;
    const result = this.database
      .prepare(
        `UPDATE agent_steps SET status = ?, actual_state_json = ?,
          error_json = ?, started_at = COALESCE(started_at, ?),
          completed_at = COALESCE(?, completed_at), updated_at = ?
         WHERE owner = ? AND id = ?`,
      )
      .run(
        status,
        actualState == null ? null : JSON.stringify(actualState),
        error == null ? null : JSON.stringify(error),
        startedAt,
        completedAt,
        timestamp,
        owner,
        stepId,
      );
    if (result.changes !== 1) throw new HttpError(404, "step_not_found", "Step not found");
  }

  createApproval({
    owner,
    runId,
    stepId,
    toolName,
    parametersHash,
    impact,
    costLimit,
    revision,
    expiresAt,
  }) {
    const existing = this.database
      .prepare(
        `SELECT * FROM agent_approvals
         WHERE owner = ? AND step_id = ? AND status = 'pending'`,
      )
      .get(owner, stepId);
    if (existing) return mapApproval(existing);
    const id = randomUUID();
    this.database
      .prepare(
        `INSERT INTO agent_approvals(
          id, owner, run_id, step_id, tool_name, status, parameters_hash,
          impact_json, cost_limit_json, revision, created_at, expires_at
        ) VALUES(?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        owner,
        runId,
        stepId,
        toolName,
        parametersHash,
        JSON.stringify(impact),
        costLimit == null ? null : JSON.stringify(costLimit),
        revision ?? null,
        nowIso(),
        expiresAt,
      );
    return mapApproval(
      this.database
        .prepare("SELECT * FROM agent_approvals WHERE id = ?")
        .get(id),
    );
  }

  decideApproval({ owner, approvalId, parametersHash, decision }) {
    const status = decision === "approve" ? "approved" : "rejected";
    const result = this.database
      .prepare(
        `UPDATE agent_approvals SET status = ?, decision_at = ?
         WHERE owner = ? AND id = ? AND status = 'pending'
           AND parameters_hash = ? AND expires_at > ?`,
      )
      .run(status, nowIso(), owner, approvalId, parametersHash, nowIso());
    if (result.changes !== 1) {
      throw new HttpError(409, "approval_not_actionable", "Approval cannot be changed");
    }
    const row = this.database
      .prepare("SELECT * FROM agent_approvals WHERE owner = ? AND id = ?")
      .get(owner, approvalId);
    return mapApproval(row);
  }

  getApproval(owner, approvalId) {
    const row = this.database
      .prepare("SELECT * FROM agent_approvals WHERE owner = ? AND id = ?")
      .get(owner, approvalId);
    if (!row) throw new HttpError(404, "approval_not_found", "Approval not found");
    return mapApproval(row);
  }

  getApprovedStep(owner, stepId, parametersHash) {
    return this.database
      .prepare(
        `SELECT id, expires_at AS expiresAt FROM agent_approvals
         WHERE owner = ? AND step_id = ? AND parameters_hash = ?
           AND status = 'approved'`,
      )
      .get(owner, stepId, parametersHash);
  }

  createToolCall({
    owner,
    runId,
    stepId,
    tool,
    idempotencyKey,
    request,
  }) {
    const existing = this.database
      .prepare(
        "SELECT * FROM agent_tool_calls WHERE owner = ? AND idempotency_key = ?",
      )
      .get(owner, idempotencyKey);
    if (existing) return { ...existing, isExisting: true };
    const id = randomUUID();
    const timestamp = nowIso();
    this.database
      .prepare(
        `INSERT INTO agent_tool_calls(
          id, owner, run_id, step_id, tool_name, tool_version, risk_level,
          is_paid, status, idempotency_key, request_json, created_at, updated_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'started', ?, ?, ?, ?)`,
      )
      .run(
        id,
        owner,
        runId,
        stepId,
        tool.name,
        tool.version,
        tool.riskLevel,
        tool.isPaid ? 1 : 0,
        idempotencyKey,
        JSON.stringify(request),
        timestamp,
        timestamp,
      );
    return this.database
      .prepare("SELECT * FROM agent_tool_calls WHERE id = ?")
      .get(id);
  }

  completeToolCall({ owner, callId, response, error = null }) {
    const status = error ? "failed" : "completed";
    this.database
      .prepare(
        `UPDATE agent_tool_calls SET status = ?, response_json = ?,
          error_json = ?, updated_at = ? WHERE owner = ? AND id = ?`,
      )
      .run(
        status,
        response == null ? null : JSON.stringify(response),
        error == null ? null : JSON.stringify(error),
        nowIso(),
        owner,
        callId,
      );
  }

  getToolCallResult(owner, callId) {
    const row = this.database
      .prepare("SELECT * FROM agent_tool_calls WHERE owner = ? AND id = ?")
      .get(owner, callId);
    return row
      ? { status: row.status, response: parseJson(row.response_json), error: parseJson(row.error_json) }
      : null;
  }

  getRunUsage(owner, runId) {
    return this.database
      .prepare(
        `SELECT COUNT(*) AS tool_calls,
          COALESCE(SUM(CASE WHEN is_paid = 1 AND status = 'completed' THEN 1 ELSE 0 END), 0)
            AS paid_batches,
          COALESCE(SUM(CASE WHEN is_paid = 1 AND status != 'failed' THEN 1 ELSE 0 END), 0)
            AS paid_batches_reserved
         FROM agent_tool_calls WHERE owner = ? AND run_id = ?`,
      )
      .get(owner, runId);
  }

  getDailyUsage(owner, usageDate) {
    const user = this.database
      .prepare(
        `SELECT paid_batches, tool_calls FROM agent_daily_usage
         WHERE owner = ? AND usage_date = ?`,
      )
      .get(owner, usageDate) ?? { paid_batches: 0, tool_calls: 0 };
    const global = this.database
      .prepare(
        `SELECT COALESCE(SUM(paid_batches), 0) AS paid_batches,
          COALESCE(SUM(tool_calls), 0) AS tool_calls
         FROM agent_daily_usage WHERE usage_date = ?`,
      )
      .get(usageDate);
    return { user, global };
  }

  adminSummary(usageDate) {
    const statusRows = this.database
      .prepare("SELECT status, COUNT(*) AS count FROM agent_runs GROUP BY status")
      .all();
    const usage = this.database
      .prepare(
        `SELECT COALESCE(SUM(paid_batches), 0) AS paid_batches,
                COALESCE(SUM(tool_calls), 0) AS tool_calls
         FROM agent_daily_usage WHERE usage_date = ?`,
      )
      .get(usageDate);
    return {
      runsByStatus: Object.fromEntries(
        statusRows.map((row) => [row.status, Number(row.count)]),
      ),
      waitingApprovals: Number(
        this.database
          .prepare("SELECT COUNT(*) AS count FROM agent_approvals WHERE status = 'pending'")
          .get().count,
      ),
      failures: Number(
        this.database
          .prepare("SELECT COUNT(*) AS count FROM agent_runs WHERE status LIKE 'failed_%'")
          .get().count,
      ),
      usage: {
        date: usageDate,
        paidBatches: Number(usage.paid_batches),
        toolCalls: Number(usage.tool_calls),
      },
    };
  }

  listAdminFailures(limit = 100) {
    return this.database
      .prepare(
        `SELECT id, owner, conversation_id, status, goal, error_json,
                model_name, model_mode, created_at, updated_at
         FROM agent_runs WHERE status LIKE 'failed_%'
         ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(Math.max(1, Math.min(200, Number(limit) || 100)))
      .map((row) => ({
        id: row.id,
        owner: row.owner,
        conversationId: row.conversation_id,
        status: row.status,
        goal: row.goal,
        error: parseJson(row.error_json),
        modelName: row.model_name,
        modelMode: row.model_mode,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
  }

  listEvalCases({ includeHidden = false } = {}) {
    return this.database
      .prepare(
        `SELECT id, owner, case_key, is_hidden, definition_json, created_at, updated_at
         FROM agent_eval_cases
         ${includeHidden ? "" : "WHERE is_hidden = 0"}
         ORDER BY case_key`,
      )
      .all()
      .map((row) => ({
        id: row.id,
        owner: row.owner,
        caseKey: row.case_key,
        hidden: row.is_hidden === 1,
        definition: parseJson(row.definition_json),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
  }

  upsertEvalCase({ owner, caseKey, hidden, definition }) {
    const timestamp = nowIso();
    const existing = this.database
      .prepare("SELECT id FROM agent_eval_cases WHERE owner = ? AND case_key = ?")
      .get(owner, caseKey);
    const id = existing?.id || randomUUID();
    this.database
      .prepare(
        `INSERT INTO agent_eval_cases(
          id, owner, case_key, is_hidden, definition_json, created_at, updated_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner, case_key) DO UPDATE SET
          is_hidden = excluded.is_hidden,
          definition_json = excluded.definition_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        id,
        owner,
        caseKey,
        hidden ? 1 : 0,
        JSON.stringify(definition),
        timestamp,
        timestamp,
      );
    return this.listEvalCases({ includeHidden: true }).find((item) => item.id === id);
  }

  recordUsage({ owner, isPaid, usageDate }) {
    this.database
      .prepare(
        `INSERT INTO agent_daily_usage(
          owner, usage_date, paid_batches, tool_calls, updated_at
        ) VALUES(?, ?, ?, 1, ?)
        ON CONFLICT(owner, usage_date) DO UPDATE SET
          paid_batches = paid_batches + excluded.paid_batches,
          tool_calls = tool_calls + 1,
          updated_at = excluded.updated_at`,
      )
      .run(owner, usageDate, isPaid ? 1 : 0, nowIso());
  }

  recordTokenUsage({ id, owner, runId = "", provider, model, occurredAt, processing, cache, settlement }) {
    this.database.prepare(
      `INSERT OR IGNORE INTO agent_token_ledger(
        id, owner, run_id, provider, model, occurred_at,
        prompt_tokens, completion_tokens, total_tokens, cache_read_tokens, cache_write_tokens,
        settled_amount, currency
      ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, owner, runId, provider, model, occurredAt,
      processing.promptTokens, processing.completionTokens, processing.totalTokens,
      cache.readTokens, cache.writeTokens, settlement.amount, settlement.currency,
    );
  }

  listTokenUsage(owner, limit = 1000, runId = null) {
    return this.database.prepare(
      `SELECT * FROM agent_token_ledger WHERE owner = ? AND (? IS NULL OR run_id = ?)
       ORDER BY occurred_at DESC, id DESC LIMIT ?`,
    ).all(owner, runId, runId, Math.max(1, Math.min(10_000, Number(limit) || 1000)));
  }

  releasePaidUsage({ owner, usageDate }) {
    this.database
      .prepare(
        `UPDATE agent_daily_usage SET
          paid_batches = MAX(0, paid_batches - 1), updated_at = ?
         WHERE owner = ? AND usage_date = ?`,
      )
      .run(nowIso(), owner, usageDate);
  }

  addTrace({
    owner,
    conversationId = null,
    runId = null,
    stepId = null,
    eventType,
    payload,
  }) {
    const result = this.database
      .prepare(
        `INSERT INTO agent_trace_events(
          owner, conversation_id, run_id, step_id, event_type,
          payload_json, created_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        owner,
        conversationId,
        runId,
        stepId,
        eventType,
        JSON.stringify(payload),
        nowIso(),
      );
    return result.lastInsertRowid;
  }

  listTraceEvents(owner, runId, afterId = 0) {
    return this.database
      .prepare(
        `SELECT id, event_type, payload_json, created_at
         FROM agent_trace_events
         WHERE owner = ? AND run_id = ? AND id > ?
         ORDER BY id LIMIT 200`,
      )
      .all(owner, runId, afterId)
      .map((row) => ({
        id: row.id,
        type: row.event_type,
        payload: parseJson(row.payload_json),
        createdAt: row.created_at,
      }));
  }

  listConversationTraceEvents(
    owner,
    conversationId,
    afterId = 0,
    projectId = undefined,
  ) {
    this.getConversation(owner, conversationId, projectId);
    return this.database
      .prepare(
        `SELECT id, run_id, event_type, payload_json, created_at
         FROM agent_trace_events
         WHERE owner = ? AND conversation_id = ? AND id > ?
         ORDER BY id LIMIT 200`,
      )
      .all(owner, conversationId, afterId)
      .map((row) => ({
        id: row.id,
        runId: row.run_id,
        type: row.event_type,
        payload: parseJson(row.payload_json),
        createdAt: row.created_at,
      }));
  }

  listMessages(owner, conversationId, projectId = undefined) {
    this.getConversation(owner, conversationId, projectId);
    return this.database
      .prepare(
        `SELECT id, role, content_json, created_at
         FROM agent_messages
         WHERE owner = ? AND conversation_id = ?
         ORDER BY created_at, id`,
      )
      .all(owner, conversationId)
      .map((message) => {
        const content = parseJson(message.content_json) || {};
        return {
          id: message.id,
          role: message.role,
          content: String(content.text || ""),
          attachments: Array.isArray(content.attachments) ? content.attachments : [],
          createdAt: message.created_at,
        };
      });
  }

  markConversationRead(owner, conversationId, projectId = undefined) {
    this.getConversation(owner, conversationId, projectId);
    const timestamp = nowIso();
    const event = this.database
      .prepare(
        `SELECT COALESCE(MAX(id), 0) AS id FROM agent_trace_events
         WHERE owner = ? AND conversation_id = ?`,
      )
      .get(owner, conversationId);
    this.database
      .prepare(
        `UPDATE agent_conversations
         SET last_read_at = ?, last_read_event_id = ?
         WHERE owner = ? AND id = ?`,
      )
      .run(timestamp, Number(event.id || 0), owner, conversationId);
    return this.getConversation(owner, conversationId, projectId);
  }

  activitySummary(owner) {
    const runCounts = this.database
      .prepare(
        `SELECT status, COUNT(*) AS count FROM agent_runs
         WHERE owner = ? GROUP BY status`,
      )
      .all(owner);
    const counts = Object.fromEntries(
      runCounts.map((row) => [row.status, Number(row.count)]),
    );
    const unread = this.listConversations(owner).reduce(
      (sum, conversation) => sum + (conversation.unreadCount > 0 ? 1 : 0),
      0,
    );
    return {
      activeRuns: ["queued", "planning", "running"]
        .reduce((sum, status) => sum + (counts[status] || 0), 0),
      waitingApprovals: counts.awaiting_confirmation || 0,
      failedRuns: (counts.failed_recoverable || 0) + (counts.failed_terminal || 0),
      unreadConversations: unread,
      updatedAt: nowIso(),
    };
  }

  listSkills(owner,{legacyOnly=false}={}) {
    return this.database
      .prepare(
        `SELECT id, scope, skill_key, version, status, definition_json,
                created_at, disabled_at
         FROM agent_skill_versions
         WHERE owner IN (?, '*') AND (?=0 OR NOT EXISTS(SELECT 1 FROM agent_skill_studio_versions m WHERE m.skill_id=agent_skill_versions.id))
         ORDER BY skill_key, version DESC`,
      )
      .all(owner,legacyOnly?1:0)
      .map((row) => ({
        id: row.id,
        scope: row.scope,
        skillKey: row.skill_key,
        version: row.version,
        status: row.status,
        disabledAt: row.disabled_at,
        definition: parseJson(row.definition_json),
        createdAt: row.created_at,
      }));
  }

  getSkill(owner, id, {teamId = null} = {}) {
    const row = this.database
      .prepare(
        `SELECT id, owner, scope, skill_key, version, status, definition_json,
                source_run_id, created_at, disabled_at
         FROM agent_skill_versions
         WHERE id = ? AND owner IN (?, '*', ?)`,
      )
      .get(id, owner,teamId?'team:'+teamId:owner);
    if (!row) throw new HttpError(404, "skill_not_found", "Skill version not found");
    const studio=this.database.prepare(`SELECT m.family_id AS familyId,m.definition_sha256 AS definitionSha256,m.origin,m.source_skill_id AS sourceSkillId,m.source_package_sha256 AS sourcePackageSha256,m.author_name AS authorName,
      f.visibility,f.team_id AS teamId,f.author,f.revision AS familyRevision,f.head_id AS headId
      FROM agent_skill_studio_versions m JOIN agent_skill_studio_families f ON f.id=m.family_id WHERE m.skill_id=?`).get(id);
    if(studio?.visibility==='global'&&row.status==='revoked'&&studio.author!==owner)throw new HttpError(404,'skill_not_found','Skill version not found');
    return {
      id: row.id,
      owner: row.owner,
      scope: studio?.visibility||row.scope,
      skillKey: row.skill_key,
      version: row.version,
      status: row.status,
      definition: parseJson(row.definition_json),
      sourceRunId: row.source_run_id,
      createdAt: row.created_at,
      disabledAt: row.disabled_at,
      ...(studio?{manual:true,...studio}:{}),
    };
  }

  listLegacySkills(owner){
    return this.listSkills(owner,{legacyOnly:true});
  }

  getStudioFamily(id){
    const f=this.database.prepare(`SELECT id,owner_key AS ownerKey,author,visibility,team_id AS teamId,skill_key AS skillKey,revision,head_id AS headId,created_at AS createdAt FROM agent_skill_studio_families WHERE id=?`).get(id);
    if(!f)throw new HttpError(404,'skill_not_found','技能家族不存在或无权访问');return f;
  }

  listStudioSkills({actor,teamId=null,scope='all',query='',cursor=0,limit=10}){
    const rows=this.database.prepare(`SELECT v.id FROM agent_skill_studio_families f JOIN agent_skill_versions v ON v.id=f.head_id
      WHERE f.owner_key IN (?, '*', ?) AND (f.visibility!='global' OR v.status='active' OR f.author=?)
      AND (?='all' OR f.visibility=?) AND (?='' OR instr(lower(v.definition_json),lower(?))>0)
      ORDER BY f.created_at DESC,f.id DESC LIMIT ? OFFSET ?`).all(actor,teamId?'team:'+teamId:actor,actor,scope,scope,query,query,limit+1,cursor);
    return {records:rows.slice(0,limit).map(r=>this.getSkill(actor,r.id,{teamId})),nextCursor:rows.length>limit?cursor+limit:null};
  }

  studioVersions(familyId){
    return this.database.prepare(`SELECT v.id,v.version,v.status,v.created_at AS createdAt,m.definition_sha256 AS definitionSha256,m.origin,m.created_by AS actor
      FROM agent_skill_versions v JOIN agent_skill_studio_versions m ON m.skill_id=v.id WHERE m.family_id=? ORDER BY v.version DESC`).all(familyId);
  }

  studioOperation(actor,operationId){
    const row=this.database.prepare('SELECT request_sha256 AS requestSha256,result_json AS resultJson FROM agent_skill_studio_operations WHERE actor=? AND operation_id=?').get(actor,operationId);
    if(!row)throw new HttpError(404,'skill_operation_not_found','原操作尚无收据');return {...parseJson(row.resultJson),requestSha256:row.requestSha256};
  }

  mutateStudio({actor,operationId,requestSha256,action},operation){
    return this.database.transaction(()=>{
      const prior=this.database.prepare('SELECT request_sha256 AS sha,result_json AS json FROM agent_skill_studio_operations WHERE actor=? AND operation_id=?').get(actor,operationId);
      if(prior){if(prior.sha!==requestSha256)throw new HttpError(409,'skill_operation_mismatch','操作编号已绑定其他参数');return {...parseJson(prior.json),reused:true};}
      const result=operation(),record=result.record,family=result.family;
      const receipt={kind:'manual-skill-operation',action,actor,operationId,requestSha256,skillId:record?.id||null,familyId:family?.id||record?.familyId||null,familyRevision:family?.revision||record?.familyRevision||null,definitionSha256:record?.definitionSha256||null,createdAt:nowIso()};
      const response={...result,receipt,reused:false,generated:false};
      this.database.prepare('INSERT INTO agent_skill_studio_operations(actor,operation_id,request_sha256,result_json,created_at) VALUES(?,?,?,?,?)').run(actor,operationId,requestSha256,JSON.stringify(response),receipt.createdAt);
      return response;
    })();
  }

  createStudioVersion({actor,author=actor,authorName='创作者',ownerKey,visibility,teamId=null,familyId=null,expectedRevision,definition,familyKey=definition.skillKey,origin='manual',sourceSkillId=null,sourcePackageSha256=null}){
    let f;
    if(familyId){
      f=this.getStudioFamily(familyId);
      if(f.ownerKey!==ownerKey)throw new HttpError(404,'skill_not_found','技能家族不存在或无权访问');
      if(f.revision!==expectedRevision)throw new HttpError(409,'skill_revision_conflict','远端技能已变化，本地草稿保留');
      if(f.visibility!=='global'&&f.skillKey!==definition.skillKey)throw new HttpError(422,'skill_key_immutable','修改版本不能改变技能标识；请复制为新技能');
    }else{
      if(expectedRevision!==0)throw new HttpError(409,'skill_revision_conflict','新技能初始版本应为0');
      if(this.database.prepare('SELECT count(*) AS n FROM agent_skill_studio_families WHERE owner_key=?').get(ownerKey).n>=200)throw new HttpError(422,'skill_family_limit','已达到200个技能家族，原历史保留');
      if(this.database.prepare('SELECT id FROM agent_skill_studio_families WHERE owner_key=? AND skill_key=?').get(ownerKey,familyKey))throw new HttpError(409,'skill_key_exists','技能标识已存在，请编辑已有版本或使用新标识');
      f={id:randomUUID(),ownerKey,author,visibility,teamId,skillKey:familyKey,revision:0};
      this.database.prepare('INSERT INTO agent_skill_studio_families(id,owner_key,author,visibility,team_id,skill_key,revision,created_at) VALUES(?,?,?,?,?,?,0,?)').run(f.id,ownerKey,author,visibility,teamId,f.skillKey,nowIso());
    }
    const version=Number(this.database.prepare('SELECT count(*) AS n FROM agent_skill_studio_versions WHERE family_id=?').get(f.id).n)+1;
    if(version>100)throw new HttpError(422,'skill_version_limit','已达到100个版本，原历史保留');
    const id=randomUUID(),at=nowIso(),storageScope=visibility==='global'?'global':'private';
    this.database.prepare(`INSERT INTO agent_skill_versions(id,owner,scope,skill_key,version,status,definition_json,created_at) VALUES(?,?,?,?,?,'draft',?,?)`).run(id,ownerKey,storageScope,'@studio:'+f.id,version,JSON.stringify(definition),at);
    this.database.prepare('INSERT INTO agent_skill_studio_versions(skill_id,family_id,definition_sha256,origin,source_skill_id,source_package_sha256,author_name,created_by) VALUES(?,?,?,?,?,?,?,?)').run(id,f.id,hashCanonicalJson(definition),origin,sourceSkillId,sourcePackageSha256,authorName,actor);
    const changed=this.database.prepare('UPDATE agent_skill_studio_families SET revision=revision+1,head_id=? WHERE id=? AND revision=?').run(id,f.id,expectedRevision);
    if(changed.changes!==1)throw new HttpError(409,'skill_revision_conflict','技能已变化');
    this.recordSkillEvent(id,actor,origin==='restore'?'restored_as_draft':origin==='import'?'imported_draft':'manual_draft_created',null,'draft');
    return {record:this.getSkill(actor,id,{teamId}),family:this.getStudioFamily(f.id)};
  }

  setStudioStatus({actor,skillId,ownerKey,teamId=null,expectedRevision,from,to}){
    const skill=this.getSkill(actor,skillId,{teamId}),f=this.getStudioFamily(skill.familyId);
    if(f.ownerKey!==ownerKey)throw new HttpError(403,'skill_scope_denied','没有修改该技能的权限');
    if(f.revision!==expectedRevision)throw new HttpError(409,'skill_revision_conflict','技能状态已变化，请读取最新版本');
    if(!from.includes(skill.status))throw new HttpError(409,'invalid_skill_transition','技能状态已变化');
    const at=nowIso();this.database.prepare(`UPDATE agent_skill_versions SET status=?,activated_at=CASE WHEN ?='active' THEN ? ELSE activated_at END,disabled_at=CASE WHEN ? IN ('disabled','revoked') THEN ? WHEN ?='active' THEN NULL ELSE disabled_at END WHERE id=?`).run(to,to,at,to,at,to,skillId);
    this.database.prepare('UPDATE agent_skill_studio_families SET revision=revision+1 WHERE id=?').run(f.id);
    this.recordSkillEvent(skillId,actor,to,skill.status,to);return {record:this.getSkill(f.visibility==='global'?f.author:actor,skillId,{teamId}),family:this.getStudioFamily(f.id)};
  }

  submitStudioSkill({actor,skillId,teamId=null,ownerKey,expectedRevision,authorName='创作者',note='',authority}){
    const source=this.getSkill(actor,skillId,{teamId}),f=this.getStudioFamily(source.familyId);
    if(f.ownerKey!==ownerKey||f.visibility==='global')throw new HttpError(403,'skill_scope_denied','只能提交有管理权限的私人或团队技能');
    if(f.revision!==expectedRevision)throw new HttpError(409,'skill_revision_conflict','技能已变化，请重新预览送审版本');
    if(!['validated','active'].includes(source.status))throw new HttpError(409,'skill_not_publishable','请先完成结构检查');
    if(this.database.prepare("SELECT id FROM agent_skill_studio_submissions WHERE source_skill_id=? AND status='pending'").get(skillId))throw new HttpError(409,'skill_submission_exists','该版本已送审，请查询原申请');
    const id=randomUUID(),at=nowIso(),submission={id,author:actor,authorName,rightsConfirmed:true,allowReuse:true};
    const input=skillPublicationInput({source,family:f,submission,authority}),check=createComplianceCheck(input);
    if(check.decision==='deny')assertComplianceAllowed(check,input);
    this.database.prepare(`INSERT INTO agent_skill_studio_submissions(id,source_skill_id,source_sha256,author,author_name,status,rights_confirmed,allow_reuse,note,created_at) VALUES(?,?,?,?,?,'pending',1,1,?,?)`).run(id,skillId,source.definitionSha256,actor,authorName,note,at);
    this.database.prepare('INSERT INTO agent_skill_studio_compliance(submission_id,input_json,check_json) VALUES(?,?,?)').run(id,JSON.stringify(input),JSON.stringify(check));
    this.database.prepare('UPDATE agent_skill_studio_families SET revision=revision+1 WHERE id=?').run(f.id);this.recordSkillEvent(skillId,actor,'submitted',source.status,source.status);
    return {record:this.getSkill(actor,skillId,{teamId}),family:this.getStudioFamily(f.id),submission:this.getStudioSubmission(id)};
  }

  getStudioSubmission(id){
    const row=this.database.prepare(`SELECT id,source_skill_id AS sourceSkillId,source_sha256 AS sourceSha256,author,author_name AS authorName,status,rights_confirmed AS rightsConfirmed,allow_reuse AS allowReuse,note,reviewer,published_id AS publishedId,created_at AS createdAt,reviewed_at AS reviewedAt FROM agent_skill_studio_submissions WHERE id=?`).get(id);
    if(!row)throw new HttpError(404,'skill_submission_not_found','送审记录不存在或无权访问');
    const c=this.database.prepare('SELECT check_json,review_json FROM agent_skill_studio_compliance WHERE submission_id=?').get(id);
    return {...row,...(c?{compliance:{check:parseJson(c.check_json),...(c.review_json?{review:parseJson(c.review_json)}:{})}}:{})};
  }

  studioSubmissions({actor,teamId=null,admin=false,cursor=0,limit=10}){
    const rows=this.database.prepare(`SELECT s.id FROM agent_skill_studio_submissions s JOIN agent_skill_studio_versions m ON m.skill_id=s.source_skill_id JOIN agent_skill_studio_families f ON f.id=m.family_id
      WHERE (?=1 OR s.author=? OR f.owner_key=?) ORDER BY s.created_at DESC,s.id DESC LIMIT ? OFFSET ?`).all(admin?1:0,actor,teamId?'team:'+teamId:actor,limit+1,cursor);
    return {records:rows.slice(0,limit).map(r=>this.getStudioSubmission(r.id)),nextCursor:rows.length>limit?cursor+limit:null};
  }

  reviewStudioSkill({actor,submissionId,sourceSha256,approve,note,authority}){
    const submission=this.getStudioSubmission(submissionId);
    if(submission.status!=='pending'||submission.sourceSha256!==sourceSha256)throw new HttpError(409,'skill_submission_changed','送审状态或摘要已变化');
    const meta=this.database.prepare('SELECT family_id FROM agent_skill_studio_versions WHERE skill_id=?').get(submission.sourceSkillId),family=this.getStudioFamily(meta.family_id);
    const source=this.getSkill(family.ownerKey,submission.sourceSkillId,{teamId:family.teamId});
    if(source.definitionSha256!==sourceSha256||hashCanonicalJson(source.definition)!==sourceSha256||approve&&!['validated','active'].includes(source.status))throw new HttpError(409,'skill_source_changed','来源已撤销、停用或摘要不一致');
    if(authority?.requester?.username!==actor||authority.requester.role!=='admin')throw new HttpError(403,'skill_review_forbidden','当前账号已无公开审核权限');
    const input=skillPublicationInput({source,family,submission,authority}),check=approve?submission.compliance?.check:createComplianceCheck(input);
    const review=reviewComplianceCheck(check,input,{reviewer:authority.requester,decision:approve?'approve':'reject',note});
    if(approve)assertComplianceAllowed(check,input,{review,currentReviewer:authority.requester});
    let published=null;
    if(approve){
      const key='shared-'+family.id,existing=this.database.prepare("SELECT id,revision FROM agent_skill_studio_families WHERE owner_key='*' AND skill_key=?").get(key);
      published=this.createStudioVersion({actor,author:submission.author,authorName:submission.authorName,ownerKey:'*',visibility:'global',familyId:existing?.id||null,familyKey:key,expectedRevision:existing?.revision||0,definition:source.definition,origin:'reviewed_publication',sourceSkillId:source.id});
      this.database.prepare("UPDATE agent_skill_versions SET status='active',activated_at=? WHERE id=?").run(nowIso(),published.record.id);this.recordSkillEvent(published.record.id,actor,'published','draft','active');
      published.record=this.getSkill(actor,published.record.id);
      if(complianceSha256(skillPublicationContent(published.record,submission))!==check.subjectSha256)throw new HttpError(409,'skill_published_snapshot_changed','公开版本与人工审核快照不一致，未发布');
    }
    this.database.prepare('UPDATE agent_skill_studio_submissions SET status=?,note=?,reviewer=?,published_id=?,reviewed_at=? WHERE id=? AND status=\'pending\'').run(approve?'approved':'rejected',note,actor,published?.record.id||null,nowIso(),submissionId);
    this.database.prepare('INSERT INTO agent_skill_studio_compliance(submission_id,input_json,check_json,review_json,review_input_json) VALUES(?,?,?,?,?) ON CONFLICT(submission_id) DO UPDATE SET review_json=excluded.review_json,review_input_json=excluded.review_input_json').run(submissionId,JSON.stringify(input),JSON.stringify(check),JSON.stringify({...review,reviewedCheck:check}),JSON.stringify(input));
    this.recordSkillEvent(source.id,actor,approve?'submission_approved':'submission_rejected',source.status,source.status);
    return {...(published||{record:source,family}),submission:this.getStudioSubmission(submissionId)};
  }

  withdrawStudioSubmission({actor,submissionId,expectedRevision}){
    const s=this.getStudioSubmission(submissionId);if(s.status!=='pending')throw new HttpError(409,'skill_submission_changed','只能撤回待审核申请');
    const row=this.database.prepare('SELECT family_id FROM agent_skill_studio_versions WHERE skill_id=?').get(s.sourceSkillId),f=this.getStudioFamily(row.family_id);
    if(f.revision!==expectedRevision)throw new HttpError(409,'skill_revision_conflict','技能或送审状态已变化');
    this.database.prepare("UPDATE agent_skill_studio_submissions SET status='withdrawn',reviewed_at=? WHERE id=?").run(nowIso(),submissionId);
    const status=this.database.prepare('SELECT status FROM agent_skill_versions WHERE id=?').get(s.sourceSkillId).status;
    this.database.prepare('UPDATE agent_skill_studio_families SET revision=revision+1 WHERE id=?').run(f.id);this.recordSkillEvent(s.sourceSkillId,actor,'submission_withdrawn',status,status);return {family:this.getStudioFamily(f.id),submission:this.getStudioSubmission(submissionId)};
  }

  withdrawStudioPublication({actor,skillId,expectedRevision}){
    const meta=this.database.prepare('SELECT family_id FROM agent_skill_studio_versions WHERE skill_id=?').get(skillId),f=meta?this.getStudioFamily(meta.family_id):null;
    if(!f||f.visibility!=='global')throw new HttpError(404,'skill_not_found','公开技能不存在');
    if(f.revision!==expectedRevision)throw new HttpError(409,'skill_revision_conflict','公开版本已变化');
    const rows=this.database.prepare(`SELECT v.id,v.status FROM agent_skill_versions v JOIN agent_skill_studio_versions m ON m.skill_id=v.id WHERE m.family_id=? AND v.status!='revoked'`).all(f.id);
    if(!rows.length)throw new HttpError(409,'skill_already_withdrawn','公开版本已撤回');
    for(const row of rows){this.database.prepare("UPDATE agent_skill_versions SET status='revoked',disabled_at=? WHERE id=?").run(nowIso(),row.id);this.recordSkillEvent(row.id,actor,'publication_withdrawn',row.status,'revoked');this.database.prepare("UPDATE agent_skill_studio_submissions SET status='withdrawn',reviewed_at=? WHERE published_id=?").run(nowIso(),row.id);}
    this.database.prepare('UPDATE agent_skill_studio_families SET revision=revision+1 WHERE id=?').run(f.id);
    return {record:this.getSkill(f.author,skillId),family:this.getStudioFamily(f.id)};
  }

  studioContextForRun(owner,runId){
    const row=this.database.prepare(`SELECT c.context_json AS json FROM agent_skill_studio_run_context c JOIN agent_runs r ON r.id=c.run_id WHERE c.run_id=? AND r.owner=?`).get(runId,owner);return row?parseJson(row.json):null;
  }

  listSkillEvents(owner, skillId) {
    this.getSkill(owner, skillId);
    return this.database.prepare(
      `SELECT id, operation, previous_status AS previousStatus,
              next_status AS nextStatus, created_at AS createdAt
       FROM agent_skill_events WHERE skill_version_id = ? ORDER BY id DESC LIMIT 100`,
    ).all(skillId);
  }

  recordSkillEvent(skillId, actor, operation, previousStatus, nextStatus) {
    this.database.prepare(
      `INSERT INTO agent_skill_events(skill_version_id, actor, operation, previous_status, next_status, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(skillId, actor, operation, previousStatus, nextStatus, nowIso());
  }

  validateSkillReplay(owner, id) {
    const skill = this.getSkill(owner, id);
    const run = this.getRun(owner, skill.sourceRunId);
    const allowed = new Set(skill.definition.allowedTools);
    const invalidTools = run.steps
      .map((step) => step.toolName)
      .filter((toolName) => toolName && !allowed.has(toolName));
    const incompleteSteps = run.steps
      .filter((step) => step.status !== "completed")
      .map((step) => step.id);
    const securityViolations = Number(
      this.database
        .prepare(
          `SELECT COUNT(*) AS count FROM agent_trace_events
           WHERE owner = ? AND run_id = ? AND event_type = 'security.violation'`,
        )
        .get(owner, run.id).count,
    );
    return {
      mode: "recorded_sandbox_replay",
      passed:
        run.status === "completed" &&
        invalidTools.length === 0 &&
        incompleteSteps.length === 0 &&
        securityViolations === 0,
      sourceRunId: run.id,
      runStatus: run.status,
      invalidTools,
      incompleteSteps,
      securityViolations,
    };
  }

  createSkillDraft({ owner, sourceRunId, definition }) {
    return this.database.transaction(() => {
      const run = this.getRun(owner, sourceRunId);
      if (run.status !== "completed") {
        throw new HttpError(409, "run_not_completed", "Only completed runs can become skills");
      }
      const skillKey = definition.skillKey;
      const latest = this.database
        .prepare(
          `SELECT COALESCE(MAX(version), 0) AS version FROM agent_skill_versions
           WHERE owner = ? AND skill_key = ?`,
        )
        .get(owner, skillKey);
      const id = randomUUID();
      this.database
        .prepare(
          `INSERT INTO agent_skill_versions(
            id, owner, scope, skill_key, version, status, definition_json,
            source_run_id, created_at
          ) VALUES(?, ?, 'private', ?, ?, 'draft', ?, ?, ?)`,
        )
        .run(
          id,
          owner,
          skillKey,
          latest.version + 1,
          JSON.stringify(definition),
          sourceRunId,
          nowIso(),
        );
      this.recordSkillEvent(id, owner, "draft_created", null, "draft");
      return this.listSkills(owner).find((skill) => skill.id === id);
    })();
  }

  getSkillEligibility(owner) {
    const completedRuns = this.database
      .prepare(
        `SELECT COUNT(*) AS count FROM agent_runs
         WHERE owner = ? AND status = 'completed'`,
      )
      .get(owner).count;
    const securityViolations = this.database
      .prepare(
        `SELECT COUNT(*) AS count FROM agent_trace_events
         WHERE owner = ? AND event_type = 'security.violation'`,
      )
      .get(owner).count;
    return {
      completedRuns,
      securityViolations,
      eligible: completedRuns >= 100 && securityViolations === 0,
    };
  }

  setSkillStatus({ owner, skillId, from, to }) {
    return this.database.transaction(() => {
      if(this.getSkill(owner,skillId).manual)throw new HttpError(409,'skill_studio_operation_required','手工技能请使用带版本和收据的工作室操作');
      const timestamp = nowIso();
      const result = this.database
        .prepare(
          `UPDATE agent_skill_versions SET status = ?,
            activated_at = CASE WHEN ? = 'active' THEN ? ELSE activated_at END,
            disabled_at = CASE
              WHEN ? = 'disabled' THEN ?
              WHEN ? = 'active' THEN NULL
              ELSE disabled_at
            END
           WHERE owner = ? AND id = ? AND status = ?`,
        )
        .run(to, to, timestamp, to, timestamp, to, owner, skillId, from);
      if (result.changes !== 1) {
        throw new HttpError(409, "invalid_skill_transition", "Skill state changed");
      }
      this.recordSkillEvent(skillId, owner, to === "disabled" ? "disabled" : to, from, to);
      return this.listSkills(owner).find((skill) => skill.id === skillId);
    })();
  }

  publishSkill({ owner, skillId, actor = owner }) {
    return this.database.transaction(() => {
      const source = this.getSkill(owner, skillId);
      if(source.manual)throw new HttpError(409,'skill_studio_review_required','手工技能公开需要独立送审和快照审核');
      if (source.owner !== owner || source.scope !== "private") {
        throw new HttpError(403, "private_skill_required", "Only an owned private Skill can be published");
      }
      if (!["validated", "active"].includes(source.status)) {
        throw new HttpError(409, "skill_not_publishable", "Skill must be validated before publishing");
      }
      const latest = this.database
        .prepare(
          `SELECT COALESCE(MAX(version), 0) AS version
           FROM agent_skill_versions WHERE owner = '*' AND skill_key = ?`,
        )
        .get(source.skillKey);
      const id = randomUUID();
      const timestamp = nowIso();
      this.database
        .prepare(
          `INSERT INTO agent_skill_versions(
            id, owner, scope, skill_key, version, status, definition_json,
            source_run_id, created_at, activated_at
          ) VALUES(?, '*', 'global', ?, ?, 'active', ?, ?, ?, ?)`,
        )
        .run(
          id,
          source.skillKey,
          Number(latest.version) + 1,
          JSON.stringify(source.definition),
          source.sourceRunId,
          timestamp,
          timestamp,
        );
      this.recordSkillEvent(id, actor, "published", null, "active");
      return this.getSkill(owner, id);
    })();
  }

  revokeGlobalSkill({ owner, skillId }) {
    return this.database.transaction(() => {
      const skill = this.getSkill(owner, skillId);
      if(skill.manual)throw new HttpError(409,'skill_studio_operation_required','手工公开版本请使用工作室撤回操作');
      if (skill.owner !== "*" || skill.scope !== "global") {
        throw new HttpError(403, "global_skill_required", "Only a global Skill can be revoked");
      }
      const timestamp = nowIso();
      const result = this.database
        .prepare(
          `UPDATE agent_skill_versions
           SET status = 'revoked', disabled_at = ?
           WHERE owner = '*' AND id = ? AND status = 'active'`,
        )
        .run(timestamp, skillId);
      if (result.changes !== 1) {
        throw new HttpError(409, "invalid_skill_transition", "Skill state changed");
      }
      this.recordSkillEvent(skillId, owner, "revoked", "active", "revoked");
      return this.getSkill(owner, skillId);
    })();
  }

  revokePrivateSkill({ owner, skillId }) {
    return this.database.transaction(() => {
      const skill = this.getSkill(owner, skillId);
      if(skill.manual)throw new HttpError(409,'skill_studio_operation_required','手工技能请使用工作室版本操作');
      if (skill.owner !== owner || skill.scope !== "private") {
        throw new HttpError(403, "private_skill_required", "Only an owned private Skill can be revoked");
      }
      if (skill.status === "revoked") return skill;
      this.database.prepare(
        "UPDATE agent_skill_versions SET status = 'revoked', disabled_at = ? WHERE id = ? AND owner = ?",
      ).run(nowIso(), skillId, owner);
      this.recordSkillEvent(skillId, owner, "revoked", skill.status, "revoked");
      return this.getSkill(owner, skillId);
    })();
  }

  listMemories(owner, projectId, projectVersion) {
    return this.database
      .prepare(
        `SELECT id, project_id, project_version, memory_type, content_json,
                created_at, updated_at
         FROM agent_memories
         WHERE owner = ? AND project_id = ? AND project_version = ?
           AND deleted_at IS NULL
         ORDER BY memory_type, updated_at DESC`,
      )
      .all(owner, projectId, projectVersion)
      .map((row) => ({
        id: row.id,
        projectId: row.project_id,
        projectVersion: row.project_version,
        memoryType: row.memory_type,
        content: parseJson(row.content_json),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
  }

  upsertMemory({ owner, projectId, projectVersion, memoryType, content }) {
    const existing = this.database
      .prepare(
        `SELECT id FROM agent_memories
         WHERE owner = ? AND project_id = ? AND project_version = ?
           AND memory_type = ? AND deleted_at IS NULL
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(owner, projectId, projectVersion, memoryType);
    const timestamp = nowIso();
    if (existing) {
      this.database
        .prepare(
          `UPDATE agent_memories SET content_json = ?, updated_at = ?
           WHERE owner = ? AND id = ?`,
        )
        .run(JSON.stringify(content), timestamp, owner, existing.id);
      return this.listMemories(owner, projectId, projectVersion)
        .find((memory) => memory.id === existing.id);
    }
    const id = randomUUID();
    this.database
      .prepare(
        `INSERT INTO agent_memories(
          id, owner, project_id, project_version, memory_type,
          content_json, created_at, updated_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        owner,
        projectId,
        projectVersion,
        memoryType,
        JSON.stringify(content),
        timestamp,
        timestamp,
      );
    return this.listMemories(owner, projectId, projectVersion)
      .find((memory) => memory.id === id);
  }

  deleteMemory({ owner, memoryId }) {
    const result = this.database
      .prepare(
        `UPDATE agent_memories SET deleted_at = ?, updated_at = ?
         WHERE owner = ? AND id = ? AND deleted_at IS NULL`,
      )
      .run(nowIso(), nowIso(), owner, memoryId);
    if (result.changes !== 1) {
      throw new HttpError(404, "memory_not_found", "Memory not found");
    }
  }

  getConsent(owner, projectId = "") {
    const row = this.database
      .prepare(
        `SELECT project_id, optimization_enabled, opted_out_at,
                purge_due_at, deletion_tombstone_at, created_at, updated_at
         FROM agent_data_consents WHERE owner = ? AND project_id = ?`,
      )
      .get(owner, projectId);
    if (!row) {
      return {
        projectId,
        optimizationEnabled: true,
        informed: false,
        optedOutAt: null,
        purgeDueAt: null,
        deletionTombstoneAt: null,
      };
    }
    return {
      projectId: row.project_id,
      optimizationEnabled: row.optimization_enabled === 1,
      informed: true,
      optedOutAt: row.opted_out_at,
      purgeDueAt: row.purge_due_at,
      deletionTombstoneAt: row.deletion_tombstone_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  updateConsent({ owner, projectId = "", optimizationEnabled }) {
    const timestamp = nowIso();
    const optedOutAt = optimizationEnabled ? null : timestamp;
    const purgeDueAt = optimizationEnabled
      ? null
      : nowIso(Date.now() + 24 * 60 * 60 * 1000);
    this.database
      .prepare(
        `INSERT INTO agent_data_consents(
          id, owner, project_id, optimization_enabled, opted_out_at,
          purge_due_at, created_at, updated_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner, project_id) DO UPDATE SET
          optimization_enabled = excluded.optimization_enabled,
          opted_out_at = excluded.opted_out_at,
          purge_due_at = excluded.purge_due_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        randomUUID(),
        owner,
        projectId,
        optimizationEnabled ? 1 : 0,
        optedOutAt,
        purgeDueAt,
        timestamp,
        timestamp,
      );
    return this.getConsent(owner, projectId);
  }

  cleanup({ retentionCutoff, optOutCutoff, now = Date.now() }) {
    return this.database.transaction(() => {
      const purgedTraces = this.database
        .prepare("DELETE FROM agent_trace_events WHERE created_at < ?")
        .run(retentionCutoff).changes;
      const purgedMessages = this.database
        .prepare("DELETE FROM agent_messages WHERE created_at < ?")
        .run(retentionCutoff).changes;
      const oldRunFilter = `run_id IN (
        SELECT id FROM agent_runs
        WHERE updated_at < ? AND status IN ('completed', 'cancelled', 'failed_terminal')
      )`;
      const purgedToolCalls = this.database
        .prepare(`DELETE FROM agent_tool_calls WHERE ${oldRunFilter}`)
        .run(retentionCutoff).changes;
      const purgedApprovals = this.database
        .prepare(`DELETE FROM agent_approvals WHERE ${oldRunFilter}`)
        .run(retentionCutoff).changes;
      const purgedSteps = this.database
        .prepare(`DELETE FROM agent_steps WHERE ${oldRunFilter}`)
        .run(retentionCutoff).changes;
      // The existing retention transaction owns removal of a run and its
      // pinned manual inputs. Do not rebuild or change the deployed FK table.
      this.database.prepare(`DELETE FROM agent_skill_studio_run_context WHERE ${oldRunFilter}`)
        .run(retentionCutoff);
      const purgedRuns = this.database
        .prepare(
          `DELETE FROM agent_runs
           WHERE updated_at < ? AND status IN ('completed', 'cancelled', 'failed_terminal')`,
        )
        .run(retentionCutoff).changes;
      const purgedMemories = this.database
        .prepare(
          `DELETE FROM agent_memories
           WHERE updated_at < ? AND deleted_at IS NOT NULL`,
        )
        .run(retentionCutoff).changes;
      const purgedConversations = this.database
        .prepare(
          `DELETE FROM agent_conversations
           WHERE updated_at < ? AND NOT EXISTS (
             SELECT 1 FROM agent_runs WHERE conversation_id = agent_conversations.id
           ) AND NOT EXISTS (
             SELECT 1 FROM agent_messages
             WHERE conversation_id = agent_conversations.id
           )`,
        )
        .run(retentionCutoff).changes;
      const tombstones = this.database
        .prepare(
          `UPDATE agent_data_consents SET deletion_tombstone_at = ?,
            purge_due_at = NULL, updated_at = ?
           WHERE optimization_enabled = 0 AND opted_out_at <= ?
             AND deletion_tombstone_at IS NULL`,
        )
        .run(nowIso(now), nowIso(now), optOutCutoff).changes;
      const nonces = this.database
        .prepare("DELETE FROM agent_request_nonces WHERE expires_at < ?")
        .run(now).changes;
      return {
        purgedTraces,
        purgedMessages,
        purgedToolCalls,
        purgedApprovals,
        purgedSteps,
        purgedRuns,
        purgedMemories,
        purgedConversations,
        tombstones,
        nonces,
      };
    })();
  }

  hasUnknownModelOutcome(owner, runId) {
    this.getRun(owner, runId);
    return Boolean(this.database.prepare(
      `SELECT 1 FROM agent_trace_events
       WHERE owner = ? AND run_id = ? AND event_type = 'run.failed'
         AND CASE WHEN json_valid(payload_json)
           THEN json_extract(payload_json, '$.error.code') END = 'model_result_unknown'
       LIMIT 1`,
    ).get(owner, runId));
  }

  recoverInterruptedRuns() {
    const placeholders = ACTIVE_RUN_STATUSES.map(() => "?").join(", ");
    return this.database
      .prepare(
        `UPDATE agent_runs SET
          status = CASE
            WHEN status = 'awaiting_confirmation' THEN status
            ELSE 'failed_recoverable'
          END,
          error_json = CASE
            WHEN status = 'awaiting_confirmation' THEN error_json
            ELSE '{"code":"service_restarted","message":"Run paused after service restart"}'
          END,
          updated_at = ?
         WHERE status IN (${placeholders})`,
      )
      .run(nowIso(), ...ACTIVE_RUN_STATUSES).changes;
  }
}
