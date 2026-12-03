import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "./sqlite.js";
import {
  TASK_NAMESPACES,
  TASK_RELEASE_STATUSES,
  TASK_STAGES,
  TASK_TERMINAL_STATUSES,
  businessDate,
  normalizeTaskHandoffInput,
  normalizeTaskPlanInput,
  normalizeTaskProjectInput,
  normalizeTaskCreateInput,
  normalizeTaskUpdateInput,
  planTaskTransition,
  taskAuthorizationScopeSha256,
  taskNamespacePolicy,
  validateTaskPlanComplete,
  validateReleaseRegistration
} from "./admin-task-flow.js";
import { applyTaskAuthorizationCloseoutMigration } from "./migrations/20260803-task-authorization-closeout.js";
import { applyReleasePreflightMigration } from "./migrations/20260804-release-preflight-evidence.js";
import { stableStringify as stableAuditJson, validateDeploymentAuditProof, historicalDeploymentAuditPlan, HM001_HISTORICAL_AUDIT_IMPLEMENTATIONS, isHistoricalImplementationTaskRevision } from "./release-executor/task-gate.js";

const STATUS_RANK = {
  ok: 0,
  info: 0,
  unknown: 1,
  warning: 2,
  critical: 3
};

function calculateCpuUsagePercent(first, second) {
  const idle = Number(second?.idle) - Number(first?.idle);
  const total = Number(second?.total) - Number(first?.total);
  if (!Number.isFinite(idle) || !Number.isFinite(total) || total <= 0) return null;
  const percent = ((total - idle) / total) * 100;
  return Math.max(0, Math.min(100, Math.round(percent * 10) / 10));
}

function summarizeRun(checks = []) {
  const summary = {
    status: "ok",
    total: 0,
    ok: 0,
    warning: 0,
    critical: 0,
    unknown: 0
  };
  for (const check of Array.isArray(checks) ? checks : []) {
    const status = normalizeStatus(check.status || check.severity);
    summary.total += 1;
    if (status === "critical") summary.critical += 1;
    else if (status === "warning") summary.warning += 1;
    else if (status === "unknown") summary.unknown += 1;
    else summary.ok += 1;
    if (STATUS_RANK[status] > STATUS_RANK[summary.status]) {
      summary.status = status;
    }
  }
  return summary;
}

function summarizeImageRelayState({ profiles = [], routes = [] } = {}) {
  const safeProfiles = Array.isArray(profiles) ? profiles : [];
  const safeRoutes = Array.isArray(routes) ? routes : [];
  const routeIds = ["nano_banana_pro", "nano_banana_2", "gpt_image_2", "gpt_image_26_sunburst", "gpt_image_26_flare"];
  const configuredRoutes = safeRoutes.filter((route) => {
    const modelId = String(route?.modelId || route?.logicalModel || "");
    const profileId = String(route?.profileId || route?.primaryProfileId || route?.currentProfileId || "");
    return routeIds.includes(modelId) && Boolean(profileId);
  });
  return {
    configured: safeProfiles.length > 0 && configuredRoutes.length === routeIds.length,
    profileCount: safeProfiles.length,
    enabledProfileCount: safeProfiles.filter((profile) => profile?.enabled !== false && !profile?.archivedAt).length,
    pendingDraftCount: safeProfiles.filter((profile) => profile?.hasDraft || profile?.draftRevision).length,
    configuredRouteCount: configuredRoutes.length,
    automaticFallback: false
  };
}

function buildAlertNotifications({
  previousOpenAlerts = new Map(),
  checks = [],
  minConsecutiveFailures = 2,
  now = new Date().toISOString()
} = {}) {
  const threshold = Math.max(1, Number(minConsecutiveFailures || 1));
  const nextOpenAlerts = new Map(previousOpenAlerts);
  const notifications = [];
  const seen = new Set();

  for (const check of Array.isArray(checks) ? checks : []) {
    const key = check.key || check.name;
    if (!key) continue;
    seen.add(key);
    const status = normalizeStatus(check.status || check.severity);
    const existing = nextOpenAlerts.get(key);
    if (status === "warning" || status === "critical") {
      const alert = {
        key,
        name: check.name || key,
        severity: status,
        status: "open",
        message: check.message || check.error || `${check.name || key} is ${status}`,
        details: check.details || null,
        openedAt: existing?.openedAt || now,
        lastSeenAt: now,
        failureCount: (existing?.failureCount || 0) + 1,
        notified: Boolean(existing?.notified),
        acknowledgedAt: existing?.acknowledgedAt || null
      };
      if (!alert.notified && alert.failureCount >= threshold) {
        alert.notified = true;
        notifications.push({ type: "opened", alert });
      }
      nextOpenAlerts.set(key, alert);
    } else if (existing) {
      const resolved = {
        ...existing,
        status: "resolved",
        resolvedAt: now,
        lastSeenAt: now
      };
      nextOpenAlerts.delete(key);
      if (existing.notified) notifications.push({ type: "resolved", alert: resolved });
    }
  }

  for (const [key, existing] of previousOpenAlerts.entries()) {
    if (seen.has(key)) continue;
    const resolved = {
      ...existing,
      status: "resolved",
      resolvedAt: now,
      lastSeenAt: now,
      message: `${existing.name || key} is no longer reported`
    };
    nextOpenAlerts.delete(key);
    if (existing.notified) notifications.push({ type: "resolved", alert: resolved });
  }

  return { nextOpenAlerts, notifications };
}

function createMonitorStore({ dbPath, logger = console, now: nowProvider = () => new Date() } = {}) {
  if (!dbPath) throw new Error("Monitor store requires dbPath");
  if (typeof nowProvider !== "function") throw new Error("Monitor store now must be a function");
  let db = null;

  function requireDb() {
    if (!db) throw new Error("Monitor store is not initialized");
    return db;
  }

  return {
    async init() {
      if (dbPath !== ":memory:") await mkdir(path.dirname(dbPath), { recursive: true });
      db = new DatabaseSync(dbPath);
      const localUpdateInstallAt = new Date().toISOString();
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA synchronous = NORMAL");
      db.exec("PRAGMA foreign_keys = ON");
      db.exec("PRAGMA busy_timeout = 5000");
      db.exec(`
        CREATE TABLE IF NOT EXISTS monitor_runs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          status TEXT NOT NULL,
          startedAt TEXT NOT NULL,
          finishedAt TEXT NOT NULL,
          summaryJson TEXT NOT NULL
        )
      `);
      db.exec(`
        CREATE TABLE IF NOT EXISTS monitor_checks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          runId INTEGER NOT NULL,
          name TEXT NOT NULL,
          status TEXT NOT NULL,
          severity TEXT,
          message TEXT,
          detailsJson TEXT,
          FOREIGN KEY(runId) REFERENCES monitor_runs(id) ON DELETE CASCADE
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_monitor_checks_runId ON monitor_checks(runId)");
      db.exec(`
        CREATE TABLE IF NOT EXISTS monitor_alerts (
          key TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          severity TEXT NOT NULL,
          status TEXT NOT NULL,
          message TEXT,
          detailsJson TEXT,
          openedAt TEXT NOT NULL,
          lastSeenAt TEXT NOT NULL,
          resolvedAt TEXT,
          acknowledgedAt TEXT,
          failureCount INTEGER NOT NULL DEFAULT 0,
          notified INTEGER NOT NULL DEFAULT 0
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_monitor_alerts_status ON monitor_alerts(status)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_monitor_runs_finishedAt ON monitor_runs(finishedAt)");
      db.exec(`
        CREATE TABLE IF NOT EXISTS release_log_entries (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          releaseKey TEXT NOT NULL UNIQUE,
          version TEXT NOT NULL,
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          detailsJson TEXT NOT NULL,
          commitSha TEXT,
          manifestSha256 TEXT,
          deployedAt TEXT NOT NULL,
          recordedAt TEXT NOT NULL,
          actor TEXT NOT NULL
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_release_log_deployedAt ON release_log_entries(deployedAt DESC, id DESC)");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS release_log_entries_no_update
        BEFORE UPDATE ON release_log_entries
        BEGIN
          SELECT RAISE(ABORT, 'release log entries are append-only');
        END
      `);
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS release_log_entries_no_delete
        BEFORE DELETE ON release_log_entries
        BEGIN
          SELECT RAISE(ABORT, 'release log entries are append-only');
        END
      `);
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS release_log_entries_chinese_insert
        BEFORE INSERT ON release_log_entries
        WHEN NEW.title NOT GLOB '*[一-龥]*'
          OR NEW.summary NOT GLOB '*[一-龥]*'
          OR EXISTS (
            SELECT 1
            FROM json_each(NEW.detailsJson)
            WHERE TRIM(CAST(value AS TEXT)) <> ''
              AND CAST(value AS TEXT) NOT GLOB '*[一-龥]*'
          )
        BEGIN
          SELECT RAISE(ABORT, '正式更新日志必须使用中文');
        END
      `);
      ensureColumn(db, "release_log_entries", "taskKey", "TEXT");
      db.exec("CREATE INDEX IF NOT EXISTS idx_release_log_taskKey ON release_log_entries(taskKey)");
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_tasks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          taskKey TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          module TEXT NOT NULL,
          stage TEXT NOT NULL,
          status TEXT NOT NULL,
          source TEXT NOT NULL,
          priority TEXT NOT NULL,
          riskLevel TEXT NOT NULL,
          versionCode TEXT,
          requirement TEXT,
          scope TEXT,
          outOfScope TEXT,
          acceptanceCriteriaJson TEXT NOT NULL DEFAULT '[]',
          implementationSummary TEXT,
          localAcceptanceJson TEXT,
          rollbackPlan TEXT,
          productionValidation TEXT,
          releaseKey TEXT,
          dueAt TEXT NOT NULL,
          plannedDeployAt TEXT,
          deployedAt TEXT,
          blocked INTEGER NOT NULL DEFAULT 0,
          blockedReason TEXT,
          revision INTEGER NOT NULL DEFAULT 1,
          createdBy TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_tasks_stage ON admin_tasks(stage, status)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_tasks_dueAt ON admin_tasks(dueAt)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_tasks_releaseKey ON admin_tasks(releaseKey)");
      ensureColumn(db, "admin_tasks", "activePlanId", "INTEGER");
      ensureColumn(db, "admin_tasks", "planState", "TEXT NOT NULL DEFAULT 'missing'");
      ensureColumn(db, "admin_tasks", "planBlocked", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "admin_tasks", "projectId", "INTEGER");
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_tasks_createdAt ON admin_tasks(createdAt DESC, id DESC)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_tasks_activePlanId ON admin_tasks(activePlanId)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_tasks_projectId ON admin_tasks(projectId, updatedAt DESC)");
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_task_projects (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          projectKey TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          color TEXT NOT NULL,
          owner TEXT NOT NULL,
          startAt TEXT,
          dueAt TEXT,
          sortOrder INTEGER NOT NULL DEFAULT 0,
          archived INTEGER NOT NULL DEFAULT 0,
          revision INTEGER NOT NULL DEFAULT 1,
          createdBy TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_task_projects_sort ON admin_task_projects(archived, sortOrder, id)");
      const projectSeededAt = new Date().toISOString();
      const seedTaskProject = db.prepare(`
        INSERT OR IGNORE INTO admin_task_projects (
          projectKey, name, description, color, owner, sortOrder, archived,
          revision, createdBy, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 1, 'system', ?, ?)
      `);
      [
        ["huimaomao", "绘猫猫", "绘猫猫产品研发、部署与运维任务", "#58d7c5", "绘猫猫团队", 10],
        ["tapd-rd", "研发需求协同平台", "TAPD 研发需求协同平台建设任务", "#6f9cff", "研发团队", 20],
        ["local-tools", "本地工具与规范", "不改变生产状态的本地工具与规范任务", "#c59cff", "Codex / 本地工具", 30],
        ["unassigned", "待归类", "未明确归属项目的历史任务", "#8393ad", "未指定", 90]
      ].forEach(([projectKey, name, description, color, owner, sortOrder]) => {
        seedTaskProject.run(
          projectKey,
          name,
          description,
          color,
          owner,
          sortOrder,
          projectSeededAt,
          projectSeededAt
        );
      });
      db.prepare(`
        UPDATE admin_tasks
        SET projectId = (
          SELECT id FROM admin_task_projects
          WHERE projectKey = CASE
            WHEN admin_tasks.taskKey LIKE 'HM-%' THEN 'huimaomao'
            WHEN admin_tasks.taskKey LIKE 'TAPD-%' THEN 'tapd-rd'
            WHEN admin_tasks.taskKey LIKE 'LOCAL-%' THEN 'local-tools'
            ELSE 'unassigned'
          END
        )
        WHERE projectId IS NULL
      `).run();
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_task_key_aliases (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          aliasKey TEXT NOT NULL UNIQUE,
          taskId INTEGER NOT NULL,
          reason TEXT NOT NULL,
          actor TEXT NOT NULL,
          recordedAt TEXT NOT NULL,
          FOREIGN KEY(taskId) REFERENCES admin_tasks(id) ON DELETE RESTRICT
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_task_key_aliases_taskId ON admin_task_key_aliases(taskId, id)");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_key_aliases_no_update
        BEFORE UPDATE ON admin_task_key_aliases
        BEGIN
          SELECT RAISE(ABORT, 'task key aliases are append-only');
        END
      `);
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_key_aliases_no_delete
        BEFORE DELETE ON admin_task_key_aliases
        BEGIN
          SELECT RAISE(ABORT, 'task key aliases are append-only');
        END
      `);
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_task_plans (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          taskId INTEGER NOT NULL,
          revision INTEGER NOT NULL,
          recordRevision INTEGER NOT NULL DEFAULT 1,
          planVersion TEXT NOT NULL,
          status TEXT NOT NULL,
          objective TEXT,
          baselineEvidence TEXT,
          rootCause TEXT,
          implementationStepsJson TEXT NOT NULL DEFAULT '[]',
          affectedSurfacesJson TEXT NOT NULL DEFAULT '{}',
          migrationPlan TEXT,
          compatibilityPlan TEXT,
          securityBoundaries TEXT,
          testPlanJson TEXT NOT NULL DEFAULT '[]',
          deploymentPlanJson TEXT NOT NULL DEFAULT '[]',
          rollbackPlan TEXT,
          stopConditionsJson TEXT NOT NULL DEFAULT '[]',
          dependencyTaskKeysJson TEXT NOT NULL DEFAULT '[]',
          dependenciesJson TEXT NOT NULL DEFAULT '[]',
          risksJson TEXT NOT NULL DEFAULT '[]',
          sourceDocumentPath TEXT,
          sourceDocumentSha256 TEXT,
          author TEXT NOT NULL,
          submittedBy TEXT,
          submittedAt TEXT,
          confirmedBy TEXT,
          confirmedAt TEXT,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          UNIQUE(taskId, revision),
          FOREIGN KEY(taskId) REFERENCES admin_tasks(id) ON DELETE RESTRICT
        )
      `);
      ensureColumn(db, "admin_task_plans", "dependencyTaskKeysJson", "TEXT NOT NULL DEFAULT '[]'");
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_task_plans_taskId ON admin_task_plans(taskId, revision DESC)");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_plans_confirmed_no_update
        BEFORE UPDATE ON admin_task_plans
        WHEN OLD.status = 'confirmed'
        BEGIN
          SELECT RAISE(ABORT, 'confirmed task plans are immutable');
        END
      `);
      db.exec("DROP TRIGGER IF EXISTS admin_task_plans_pending_content_no_update");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_plans_pending_content_no_update
        BEFORE UPDATE ON admin_task_plans
        WHEN OLD.status = 'pending_confirmation'
          AND (
            NEW.planVersion IS NOT OLD.planVersion
            OR NEW.objective IS NOT OLD.objective
            OR NEW.baselineEvidence IS NOT OLD.baselineEvidence
            OR NEW.rootCause IS NOT OLD.rootCause
            OR NEW.implementationStepsJson IS NOT OLD.implementationStepsJson
            OR NEW.affectedSurfacesJson IS NOT OLD.affectedSurfacesJson
            OR NEW.migrationPlan IS NOT OLD.migrationPlan
            OR NEW.compatibilityPlan IS NOT OLD.compatibilityPlan
            OR NEW.securityBoundaries IS NOT OLD.securityBoundaries
            OR NEW.testPlanJson IS NOT OLD.testPlanJson
            OR NEW.deploymentPlanJson IS NOT OLD.deploymentPlanJson
            OR NEW.rollbackPlan IS NOT OLD.rollbackPlan
            OR NEW.stopConditionsJson IS NOT OLD.stopConditionsJson
            OR NEW.dependencyTaskKeysJson IS NOT OLD.dependencyTaskKeysJson
            OR NEW.dependenciesJson IS NOT OLD.dependenciesJson
            OR NEW.risksJson IS NOT OLD.risksJson
            OR NEW.sourceDocumentPath IS NOT OLD.sourceDocumentPath
            OR NEW.sourceDocumentSha256 IS NOT OLD.sourceDocumentSha256
          )
        BEGIN
          SELECT RAISE(ABORT, 'submitted task plan content is immutable');
        END
      `);
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_plans_no_delete
        BEFORE DELETE ON admin_task_plans
        BEGIN
          SELECT RAISE(ABORT, 'task plans are append-only');
        END
      `);
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_task_handoffs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          taskId INTEGER NOT NULL,
          planId INTEGER NOT NULL,
          idempotencyKey TEXT NOT NULL,
          executionStatus TEXT NOT NULL,
          currentStep INTEGER NOT NULL DEFAULT 0,
          completedStepsJson TEXT NOT NULL DEFAULT '[]',
          nextAction TEXT NOT NULL,
          blockersJson TEXT NOT NULL DEFAULT '[]',
          changedFilesJson TEXT NOT NULL DEFAULT '[]',
          commitsJson TEXT NOT NULL DEFAULT '[]',
          evidenceJson TEXT NOT NULL DEFAULT '[]',
          candidate TEXT,
          rollbackPoint TEXT,
          baselineCommit TEXT,
          baselineCapturedAt TEXT,
          candidateCommit TEXT,
          candidateSha256 TEXT,
          lastExecutor TEXT NOT NULL,
          recordedAt TEXT NOT NULL,
          UNIQUE(taskId, idempotencyKey),
          FOREIGN KEY(taskId) REFERENCES admin_tasks(id) ON DELETE RESTRICT,
          FOREIGN KEY(planId) REFERENCES admin_task_plans(id) ON DELETE RESTRICT
        )
      `);
      ensureColumn(db, "admin_task_handoffs", "baselineCommit", "TEXT");
      ensureColumn(db, "admin_task_handoffs", "baselineCapturedAt", "TEXT");
      ensureColumn(db, "admin_task_handoffs", "candidateCommit", "TEXT");
      ensureColumn(db, "admin_task_handoffs", "candidateSha256", "TEXT");
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_task_handoffs_taskId ON admin_task_handoffs(taskId, id DESC)");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_handoffs_no_update
        BEFORE UPDATE ON admin_task_handoffs
        BEGIN
          SELECT RAISE(ABORT, 'task handoffs are append-only');
        END
      `);
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_handoffs_no_delete
        BEFORE DELETE ON admin_task_handoffs
        BEGIN
          SELECT RAISE(ABORT, 'task handoffs are append-only');
        END
      `);
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_task_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          taskId INTEGER NOT NULL,
          eventType TEXT NOT NULL,
          fromStage TEXT,
          toStage TEXT,
          summary TEXT NOT NULL,
          detailsJson TEXT NOT NULL,
          actor TEXT NOT NULL,
          recordedAt TEXT NOT NULL,
          FOREIGN KEY(taskId) REFERENCES admin_tasks(id) ON DELETE RESTRICT
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_task_events_taskId ON admin_task_events(taskId, id DESC)");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_events_no_update
        BEFORE UPDATE ON admin_task_events
        BEGIN
          SELECT RAISE(ABORT, 'task events are append-only');
        END
      `);
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_events_no_delete
        BEFORE DELETE ON admin_task_events
        BEGIN
          SELECT RAISE(ABORT, 'task events are append-only');
        END
      `);
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_task_claims (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          claimId TEXT NOT NULL UNIQUE,
          taskId INTEGER NOT NULL,
          taskRevision INTEGER NOT NULL,
          claimVersion INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL,
          phase TEXT NOT NULL,
          executorUsername TEXT NOT NULL,
          deviceId TEXT NOT NULL,
          installationId TEXT NOT NULL,
          deviceName TEXT NOT NULL,
          branch TEXT NOT NULL,
          filesJson TEXT NOT NULL,
          threadRef TEXT,
          startedAt TEXT NOT NULL,
          lastHeartbeatAt TEXT NOT NULL,
          leaseExpiresAt TEXT NOT NULL,
          lastReceipt TEXT,
          reconciliationRef TEXT,
          takeoverReason TEXT,
          releasedAt TEXT,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          FOREIGN KEY(taskId) REFERENCES admin_tasks(id) ON DELETE RESTRICT
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_task_claims_task ON admin_task_claims(taskId, updatedAt DESC, id DESC)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_task_claims_status ON admin_task_claims(status, leaseExpiresAt, id)");
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_task_claim_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          claimId TEXT NOT NULL,
          taskId INTEGER NOT NULL,
          eventType TEXT NOT NULL,
          claimVersion INTEGER NOT NULL,
          status TEXT NOT NULL,
          phase TEXT NOT NULL,
          detailsJson TEXT NOT NULL,
          actor TEXT NOT NULL,
          occurredAt TEXT NOT NULL,
          recordedAt TEXT NOT NULL,
          FOREIGN KEY(taskId) REFERENCES admin_tasks(id) ON DELETE RESTRICT
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_task_claim_events_cursor ON admin_task_claim_events(id)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_task_claim_events_task ON admin_task_claim_events(taskId, id DESC)");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_claim_events_no_update
        BEFORE UPDATE ON admin_task_claim_events
        BEGIN
          SELECT RAISE(ABORT, 'task claim events are append-only');
        END
      `);
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_claim_events_no_delete
        BEFORE DELETE ON admin_task_claim_events
        BEGIN
          SELECT RAISE(ABORT, 'task claim events are append-only');
        END
      `);
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_task_branch_lifecycles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          branchName TEXT NOT NULL UNIQUE,
          taskId INTEGER NOT NULL,
          taskRevision INTEGER NOT NULL,
          lifecycleVersion INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL,
          headSha TEXT NOT NULL,
          baseBranch TEXT NOT NULL,
          baseSha TEXT NOT NULL,
          integrationMode TEXT NOT NULL,
          worktreePath TEXT,
          dirty INTEGER NOT NULL DEFAULT 0,
          activeClaimIdsJson TEXT NOT NULL DEFAULT '[]',
          terminalTaskStatus TEXT,
          blockersJson TEXT NOT NULL DEFAULT '[]',
          archiveRef TEXT,
          authorizationSha256 TEXT,
          lastReceipt TEXT,
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          FOREIGN KEY(taskId) REFERENCES admin_tasks(id) ON DELETE RESTRICT
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_task_branch_lifecycle_task ON admin_task_branch_lifecycles(taskId, updatedAt DESC, id DESC)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_task_branch_lifecycle_status ON admin_task_branch_lifecycles(status, updatedAt DESC, id DESC)");
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_task_branch_lifecycle_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          branchName TEXT NOT NULL,
          taskId INTEGER NOT NULL,
          eventType TEXT NOT NULL,
          lifecycleVersion INTEGER NOT NULL,
          status TEXT NOT NULL,
          detailsJson TEXT NOT NULL,
          actor TEXT NOT NULL,
          occurredAt TEXT NOT NULL,
          recordedAt TEXT NOT NULL,
          FOREIGN KEY(taskId) REFERENCES admin_tasks(id) ON DELETE RESTRICT
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_task_branch_lifecycle_events_cursor ON admin_task_branch_lifecycle_events(id)");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_branch_lifecycle_events_no_update
        BEFORE UPDATE ON admin_task_branch_lifecycle_events
        BEGIN
          SELECT RAISE(ABORT, 'task branch lifecycle events are append-only');
        END
      `);
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_branch_lifecycle_events_no_delete
        BEFORE DELETE ON admin_task_branch_lifecycle_events
        BEGIN
          SELECT RAISE(ABORT, 'task branch lifecycle events are append-only');
        END
      `);
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_branch_governance_requests (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          eventKey TEXT NOT NULL UNIQUE,
          taskId INTEGER NOT NULL,
          taskRevision INTEGER NOT NULL,
          requestVersion INTEGER NOT NULL DEFAULT 1,
          repoKey TEXT NOT NULL,
          branchName TEXT NOT NULL,
          headSha TEXT NOT NULL,
          releaseKey TEXT,
          source TEXT NOT NULL,
          status TEXT NOT NULL,
          leaseId TEXT,
          leaseOwnerDeviceId TEXT,
          leaseOwnerInstallationId TEXT,
          leaseExpiresAt TEXT,
          outcomeJson TEXT NOT NULL DEFAULT '{}',
          createdAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL,
          completedAt TEXT,
          FOREIGN KEY(taskId) REFERENCES admin_tasks(id) ON DELETE RESTRICT
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_branch_governance_status ON admin_branch_governance_requests(status, leaseExpiresAt, id)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_branch_governance_repo_branch ON admin_branch_governance_requests(repoKey, branchName, id DESC)");
      ensureColumn(db, "admin_branch_governance_requests", "observationSha256", "TEXT");
      ensureColumn(db, "admin_branch_governance_requests", "observationStartedAt", "TEXT");
      ensureColumn(db, "admin_branch_governance_requests", "eligibleAt", "TEXT");
      ensureColumn(db, "admin_branch_governance_requests", "observationBlockersJson", "TEXT NOT NULL DEFAULT '[]'");
      ensureColumn(db, "admin_branch_governance_requests", "cleanupPaused", "INTEGER NOT NULL DEFAULT 0");
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_branch_governance_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          governanceRequestId INTEGER NOT NULL,
          eventKey TEXT NOT NULL,
          eventType TEXT NOT NULL,
          requestVersion INTEGER NOT NULL,
          status TEXT NOT NULL,
          detailsJson TEXT NOT NULL,
          actor TEXT NOT NULL,
          occurredAt TEXT NOT NULL,
          recordedAt TEXT NOT NULL,
          FOREIGN KEY(governanceRequestId) REFERENCES admin_branch_governance_requests(id) ON DELETE RESTRICT
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_branch_governance_events_cursor ON admin_branch_governance_events(id)");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_branch_governance_events_no_update
        BEFORE UPDATE ON admin_branch_governance_events
        BEGIN
          SELECT RAISE(ABORT, 'branch governance events are append-only');
        END
      `);
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_branch_governance_events_no_delete
        BEFORE DELETE ON admin_branch_governance_events
        BEGIN
          SELECT RAISE(ABORT, 'branch governance events are append-only');
        END
      `);
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_task_commands (
          commandId TEXT PRIMARY KEY,
          commandName TEXT NOT NULL,
          requestSha256 TEXT NOT NULL,
          executionMode TEXT NOT NULL DEFAULT 'legacy',
          clientProtocolVersion INTEGER,
          clientContentSha256 TEXT,
          clientManifestSha256 TEXT,
          clientInstallationId TEXT,
          clientManagedRulesProtocolVersion INTEGER,
          status TEXT NOT NULL,
          resultJson TEXT,
          errorJson TEXT,
          actor TEXT NOT NULL,
          actorUsername TEXT,
          actorDeviceId TEXT,
          actorRole TEXT,
          transport TEXT,
          createdAt TEXT NOT NULL,
          completedAt TEXT
        )
      `);
      ensureColumn(db, "admin_task_commands", "executionMode", "TEXT NOT NULL DEFAULT 'legacy'");
      ensureColumn(db, "admin_task_commands", "clientProtocolVersion", "INTEGER");
      ensureColumn(db, "admin_task_commands", "clientContentSha256", "TEXT");
      ensureColumn(db, "admin_task_commands", "clientManifestSha256", "TEXT");
      ensureColumn(db, "admin_task_commands", "clientInstallationId", "TEXT");
      ensureColumn(db, "admin_task_commands", "clientManagedRulesProtocolVersion", "INTEGER");
      ensureColumn(db, "admin_task_commands", "actorUsername", "TEXT");
      ensureColumn(db, "admin_task_commands", "actorDeviceId", "TEXT");
      ensureColumn(db, "admin_task_commands", "actorRole", "TEXT");
      ensureColumn(db, "admin_task_commands", "transport", "TEXT");
      db.exec("CREATE INDEX IF NOT EXISTS idx_admin_task_commands_createdAt ON admin_task_commands(createdAt DESC)");
      db.exec("DROP TRIGGER IF EXISTS admin_task_commands_update_guard");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_commands_update_guard
        BEFORE UPDATE ON admin_task_commands
        WHEN OLD.status <> 'pending'
          OR NEW.commandId IS NOT OLD.commandId
          OR NEW.commandName IS NOT OLD.commandName
          OR NEW.requestSha256 IS NOT OLD.requestSha256
          OR NEW.executionMode IS NOT OLD.executionMode
          OR NEW.clientProtocolVersion IS NOT OLD.clientProtocolVersion
          OR NEW.clientContentSha256 IS NOT OLD.clientContentSha256
          OR NEW.clientManifestSha256 IS NOT OLD.clientManifestSha256
          OR NEW.clientInstallationId IS NOT OLD.clientInstallationId
          OR NEW.clientManagedRulesProtocolVersion IS NOT OLD.clientManagedRulesProtocolVersion
          OR NEW.actor IS NOT OLD.actor
          OR NEW.actorUsername IS NOT OLD.actorUsername
          OR NEW.actorDeviceId IS NOT OLD.actorDeviceId
          OR NEW.actorRole IS NOT OLD.actorRole
          OR NEW.transport IS NOT OLD.transport
          OR NEW.createdAt IS NOT OLD.createdAt
          OR NEW.status NOT IN ('completed', 'failed')
        BEGIN
          SELECT RAISE(ABORT, 'task command identity and final results are immutable');
        END
      `);
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS admin_task_commands_no_delete
        BEFORE DELETE ON admin_task_commands
        BEGIN
          SELECT RAISE(ABORT, 'task commands are append-only');
        END
      `);
      db.exec(`
        CREATE TABLE IF NOT EXISTS local_update_entries (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          updateKey TEXT NOT NULL UNIQUE,
          taskId INTEGER NOT NULL UNIQUE,
          taskKey TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          detailsJson TEXT NOT NULL,
          planRevision INTEGER NOT NULL,
          planSha256 TEXT NOT NULL,
          acceptanceJson TEXT NOT NULL,
          changedFilesJson TEXT NOT NULL,
          verificationJson TEXT NOT NULL,
          completedAt TEXT NOT NULL,
          recordedAt TEXT NOT NULL,
          actor TEXT NOT NULL,
          FOREIGN KEY(taskId) REFERENCES admin_tasks(id) ON DELETE RESTRICT
        )
      `);
      db.exec(`
        CREATE TABLE IF NOT EXISTS nonrelease_completion_entries (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          completionKey TEXT NOT NULL UNIQUE,
          taskId INTEGER NOT NULL UNIQUE,
          taskKey TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          detailsJson TEXT NOT NULL,
          planRevision INTEGER NOT NULL,
          planSha256 TEXT NOT NULL,
          acceptanceJson TEXT NOT NULL,
          completedAt TEXT NOT NULL,
          recordedAt TEXT NOT NULL,
          actor TEXT NOT NULL,
          FOREIGN KEY(taskId) REFERENCES admin_tasks(id) ON DELETE RESTRICT
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_nonrelease_completion_completedAt ON nonrelease_completion_entries(completedAt DESC, id DESC)");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS nonrelease_completion_entries_no_update
        BEFORE UPDATE ON nonrelease_completion_entries
        BEGIN
          SELECT RAISE(ABORT, 'nonrelease completion entries are append-only');
        END
      `);
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS nonrelease_completion_entries_no_delete
        BEFORE DELETE ON nonrelease_completion_entries
        BEGIN
          SELECT RAISE(ABORT, 'nonrelease completion entries are append-only');
        END
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_local_update_completedAt ON local_update_entries(completedAt DESC, id DESC)");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS local_update_entries_no_update
        BEFORE UPDATE ON local_update_entries
        BEGIN
          SELECT RAISE(ABORT, 'local update entries are append-only');
        END
      `);
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS local_update_entries_no_delete
        BEFORE DELETE ON local_update_entries
        BEGIN
          SELECT RAISE(ABORT, 'local update entries are append-only');
        END
      `);
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS local_update_entries_chinese_insert
        BEFORE INSERT ON local_update_entries
        WHEN NEW.title NOT GLOB '*[一-龥]*'
          OR NEW.summary NOT GLOB '*[一-龥]*'
          OR EXISTS (
            SELECT 1
            FROM json_each(NEW.detailsJson)
            WHERE TRIM(CAST(value AS TEXT)) <> ''
              AND CAST(value AS TEXT) NOT GLOB '*[一-龥]*'
          )
        BEGIN
          SELECT RAISE(ABORT, '本地更新日志必须使用中文');
        END
      `);
      db.exec("DROP TRIGGER IF EXISTS local_update_entries_task_gate");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS local_update_entries_task_gate
        BEFORE INSERT ON local_update_entries
        BEGIN
          SELECT CASE
            WHEN NEW.taskKey NOT LIKE 'LOCAL-%'
            THEN RAISE(ABORT, 'local update requires a LOCAL task')
          END;
          SELECT CASE
            WHEN NOT EXISTS (
              SELECT 1
              FROM admin_tasks tasks
              JOIN admin_task_plans plans
                ON plans.id = tasks.activePlanId
               AND plans.taskId = tasks.id
              WHERE tasks.id = NEW.taskId
                AND tasks.taskKey = NEW.taskKey
                AND tasks.stage = 'local_acceptance'
                AND tasks.blocked = 0
                AND tasks.planBlocked = 0
                AND tasks.planState = 'confirmed'
                AND plans.status = 'confirmed'
                AND plans.revision = NEW.planRevision
                AND LOWER(plans.sourceDocumentSha256) = LOWER(NEW.planSha256)
                AND json_extract(tasks.localAcceptanceJson, '$.status') = 'passed'
                AND (
                  tasks.status = 'open'
                  OR (
                    tasks.status = 'local_completed'
                    AND NEW.updateKey LIKE 'legacy-local:%'
                    AND EXISTS (
                      SELECT 1
                      FROM admin_task_events events
                      WHERE events.taskId = tasks.id
                        AND events.eventType = 'complete_local_task'
                        AND events.recordedAt = NEW.completedAt
                    )
                    AND EXISTS (
                      SELECT 1
                      FROM admin_task_handoffs handoffs
                      WHERE handoffs.taskId = tasks.id
                        AND handoffs.planId = plans.id
                        AND json_array_length(handoffs.changedFilesJson) > 0
                    )
                  )
                )
            )
            THEN RAISE(ABORT, 'local update task has not passed the completion gate')
          END;
        END
      `);
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_task_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        )
      `);
      db.prepare(`
        INSERT OR IGNORE INTO admin_task_settings (key, value, updatedAt)
        VALUES ('releaseEnforcementEnabled', '0', ?)
      `).run(new Date().toISOString());
      db.prepare(`
        INSERT OR IGNORE INTO admin_task_settings (key, value, updatedAt)
        VALUES ('planEnforcementEnabled', '0', ?)
      `).run(new Date().toISOString());
      db.prepare(`
        INSERT OR IGNORE INTO admin_task_settings (key, value, updatedAt)
        VALUES ('localUpdateRequiredSince', ?, ?)
      `).run(localUpdateInstallAt, localUpdateInstallAt);
      db.prepare(`
        INSERT OR IGNORE INTO admin_task_settings (key, value, updatedAt)
        VALUES ('automaticBranchCleanupEnabled', '1', ?)
      `).run(new Date().toISOString());
      db.prepare(`
        INSERT OR IGNORE INTO admin_task_settings (key, value, updatedAt)
        VALUES ('automaticBranchCleanupKillSwitch', '0', ?)
      `).run(new Date().toISOString());
      applyTaskAuthorizationCloseoutMigration(db, { installedAt: localUpdateInstallAt });
      applyReleasePreflightMigration(db);
      db.prepare(`
        UPDATE admin_tasks
        SET planState = 'legacy_exempt'
        WHERE activePlanId IS NULL
          AND planState = 'missing'
          AND status IN ('local_completed', 'deployed', 'rolled_back', 'cancelled')
      `).run();
      db.prepare(`
        UPDATE admin_tasks
        SET planState = 'legacy_required'
        WHERE activePlanId IS NULL
          AND planState = 'missing'
          AND stage IN ('execution', 'local_acceptance', 'release')
          AND status NOT IN ('local_completed', 'completed_no_release', 'deployed', 'rolled_back', 'cancelled')
      `).run();
      db.exec("DROP TRIGGER IF EXISTS admin_tasks_plan_gate");
      db.exec("DROP TRIGGER IF EXISTS release_log_entries_local_task_gate");
      db.exec(`
        CREATE TRIGGER release_log_entries_local_task_gate
        BEFORE INSERT ON release_log_entries
        WHEN NEW.taskKey LIKE 'LOCAL-%'
          OR EXISTS (
            SELECT 1
            FROM admin_task_key_aliases aliases
            JOIN admin_tasks tasks ON tasks.id = aliases.taskId
            WHERE aliases.aliasKey = NEW.taskKey
              AND tasks.taskKey LIKE 'LOCAL-%'
          )
        BEGIN
          SELECT RAISE(ABORT, 'LOCAL task cannot record a production release');
        END
      `);
      db.exec("DROP TRIGGER IF EXISTS release_log_entries_task_gate");
      db.exec(`
        CREATE TRIGGER release_log_entries_task_gate
        BEFORE INSERT ON release_log_entries
        WHEN COALESCE(
          (SELECT value FROM admin_task_settings WHERE key = 'releaseEnforcementEnabled'),
          '0'
        ) = '1'
        BEGIN
          SELECT CASE
            WHEN NEW.taskKey IS NULL OR TRIM(NEW.taskKey) = ''
            THEN RAISE(ABORT, 'release taskKey is required')
          END;
          SELECT CASE
            WHEN NOT EXISTS (
              SELECT 1
              FROM admin_tasks
              WHERE taskKey = NEW.taskKey
                AND stage = 'release'
                AND status = 'production_acceptance'
                AND blocked = 0
                AND LENGTH(TRIM(COALESCE(rollbackPlan, ''))) > 0
                AND LENGTH(TRIM(COALESCE(productionValidation, ''))) > 0
            )
            AND NOT EXISTS (
              SELECT 1 FROM admin_tasks tasks
              JOIN admin_task_events events ON events.taskId = tasks.id
              JOIN admin_task_plans plans ON plans.taskId = tasks.id
              WHERE tasks.taskKey = NEW.taskKey
                AND tasks.taskKey IN ('HM-20261003-001', 'HM-20261003-002', 'HM-20260815-001', 'HM-20261103-003')
                AND (tasks.taskKey <> 'HM-20261103-003'
                  OR (NEW.releaseKey = 'image-recovery-20261104-20261104T021513Z'
                    AND json_extract(events.detailsJson, '$.sourceRequestSha256') = '0db0e0fa427d216e9c79740632bd6cec7e0eb83c6cccdf04ac9b6ad756bf595e')
                  OR NEW.releaseKey GLOB 'hm-20261103-003-audit-sync-*')
                AND events.eventType = 'release_audit_imported'
                AND (json_extract(events.detailsJson, '$.action') = 'release.closeout.workflow'
                  OR (tasks.taskKey = 'HM-20260815-001'
                    AND json_extract(events.detailsJson, '$.action') = 'release.runner.record'
                    AND json_extract(events.detailsJson, '$.sourceVerification.kind') = 'root_runner_installer_receipt'))
                AND json_extract(events.detailsJson, '$.status') = 'accepted'
                AND json_extract(events.detailsJson, '$.releaseLogWritten') = 1
                AND json_extract(events.detailsJson, '$.releaseKey') = NEW.releaseKey
                AND json_extract(events.detailsJson, '$.binding.candidateCommit') = NEW.commitSha
                AND json_extract(events.detailsJson, '$.binding.manifestSha256') = NEW.manifestSha256
                AND json_extract(events.detailsJson, '$.acceptedAt') = NEW.deployedAt
                AND LENGTH(json_extract(events.detailsJson, '$.attestationSha256')) = 64
                AND json_extract(events.detailsJson, '$.attestationSha256') NOT GLOB '*[^0-9a-f]*'
                AND plans.status = 'confirmed'
                AND (
                  (plans.revision = json_extract(events.detailsJson, '$.binding.planRevision')
                    AND LOWER(plans.sourceDocumentSha256) = json_extract(events.detailsJson, '$.binding.planSha256')
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding') IS NULL)
                  OR (tasks.taskKey = 'HM-20261103-003'
                    AND NEW.releaseKey = 'image-recovery-20261104-20261104T021513Z'
                    AND json_extract(events.detailsJson, '$.binding.planRevision') = 1
                    AND json_extract(events.detailsJson, '$.binding.planSha256') = '50a830fed23c6e6f08e7eabf19b797bb1e37e77f5ef7e4023f43718fd9e829d6'
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.kind') = 'repair_scope_misbound_as_plan'
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.declaredRevision') = 1
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.declaredSha256') = '50a830fed23c6e6f08e7eabf19b797bb1e37e77f5ef7e4023f43718fd9e829d6'
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.confirmedRevision') = 1
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.confirmedSha256') = '3386152332dcd6ef994273226a1cdc380439a463172dd15d45ad2447e1214d4f'
                    AND plans.revision = 1
                    AND LOWER(plans.sourceDocumentSha256) = '3386152332dcd6ef994273226a1cdc380439a463172dd15d45ad2447e1214d4f')
                  OR (tasks.taskKey = 'HM-20260815-001'
                    AND (json_extract(events.detailsJson, '$.binding.planRevision'),
                         json_extract(events.detailsJson, '$.binding.planSha256')) IN (
                           ${HM001_HISTORICAL_AUDIT_IMPLEMENTATIONS.map(entry =>
                             `(${entry.revision}, '${entry.sourceDocumentSha256}')`).join(', ')}
                         )
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.kind') = 'historical_implementation_revision'
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.declaredRevision') = json_extract(events.detailsJson, '$.binding.planRevision')
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.declaredSha256') = json_extract(events.detailsJson, '$.binding.planSha256')
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.confirmedRevision') = 2
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.confirmedSha256') = 'd3cfc5a5c64cc41bfe77f563f1b423549795c06ecf2465befeaf8d814169ec00'
                    AND plans.revision = 2
                    AND LOWER(plans.sourceDocumentSha256) = 'd3cfc5a5c64cc41bfe77f563f1b423549795c06ecf2465befeaf8d814169ec00')
                )
            )
            AND NOT EXISTS (
              SELECT 1 FROM admin_tasks tasks
              JOIN admin_task_events events ON events.taskId = tasks.id
              JOIN admin_task_plans plans ON plans.id = tasks.activePlanId
              JOIN release_log_entries original ON original.releaseKey = tasks.releaseKey AND original.taskKey = tasks.taskKey
              WHERE tasks.taskKey = NEW.taskKey AND tasks.taskKey GLOB 'HM-*'
                AND tasks.stage = 'release' AND tasks.status = 'deployed'
                AND tasks.blocked = 0 AND tasks.planBlocked = 0 AND tasks.planState = 'confirmed'
                AND tasks.releaseKey <> NEW.releaseKey
                AND events.eventType = 'release_audit_imported'
                AND json_extract(events.detailsJson, '$.proofSchemaVersion') = 4
                AND json_extract(events.detailsJson, '$.sourceVerification.kind') = 'root_accepted_followup'
                AND json_extract(events.detailsJson, '$.action') = 'release.closeout.workflow'
                AND json_extract(events.detailsJson, '$.status') = 'accepted'
                AND json_extract(events.detailsJson, '$.releaseLogWritten') = 1
                AND json_extract(events.detailsJson, '$.releaseKey') = NEW.releaseKey
                AND json_extract(events.detailsJson, '$.binding.taskKey') = tasks.taskKey
                AND json_extract(events.detailsJson, '$.binding.taskRevision') <= tasks.revision
                AND json_extract(events.detailsJson, '$.binding.candidateCommit') = NEW.commitSha
                AND json_extract(events.detailsJson, '$.binding.manifestSha256') = NEW.manifestSha256
                AND json_extract(events.detailsJson, '$.acceptedAt') = NEW.deployedAt
                AND NEW.deployedAt >= original.deployedAt
                AND LENGTH(json_extract(events.detailsJson, '$.attestationSha256')) = 64
                AND json_extract(events.detailsJson, '$.attestationSha256') NOT GLOB '*[^0-9a-f]*'
                AND plans.status = 'confirmed'
                AND plans.taskId = tasks.id
                AND (
                  (plans.revision = json_extract(events.detailsJson, '$.binding.planRevision')
                    AND LOWER(plans.sourceDocumentSha256) = json_extract(events.detailsJson, '$.binding.planSha256'))
                  OR (tasks.taskKey = 'HM-20261102-001'
                    AND NEW.releaseKey = 'hm-20261102-001-sg-quota-shield-20261113-v1'
                    AND json_extract(events.detailsJson, '$.sourceRequestSha256') = '625fded57a50a2a36d7da34115f5c51e0fdcf02822e1a2f391071e57514409e7'
                    AND json_extract(events.detailsJson, '$.binding.contractSha256') = 'b51a756fb65ca618cb1a41b18203cc56160b5ae1404f1921bd54896b4854908e'
                    AND json_extract(events.detailsJson, '$.binding.planRevision') = 3
                    AND json_extract(events.detailsJson, '$.binding.planSha256') = '76d3027e2ed07d2a2ab088b979d3ff65cac311e70a9c989d8b51f41414311b4f'
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.kind') = 'chat_authorized_component_preserving_confirmed_parent_plan'
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.declaredRevision') = 3
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.declaredSha256') = '76d3027e2ed07d2a2ab088b979d3ff65cac311e70a9c989d8b51f41414311b4f'
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.confirmedRevision') = 2
                    AND json_extract(events.detailsJson, '$.historicalPlanBinding.confirmedSha256') = '154031e0e08b16cfa3e1f13325b372bb33aea1c1e70edde4687b55d8d7609d81'
                    AND plans.revision = 2
                    AND LOWER(plans.sourceDocumentSha256) = '154031e0e08b16cfa3e1f13325b372bb33aea1c1e70edde4687b55d8d7609d81')
                )
            )
            THEN RAISE(ABORT, 'release task has not passed production acceptance')
          END;
        END
      `);
    },
    async saveRun(run) {
      const database = requireDb();
      const result = database.prepare(`
        INSERT INTO monitor_runs (status, startedAt, finishedAt, summaryJson)
        VALUES (?, ?, ?, ?)
      `).run(
        normalizeStatus(run.status),
        run.startedAt,
        run.finishedAt,
        JSON.stringify(run.summary || {})
      );
      const id = Number(result.lastInsertRowid);
      const statement = database.prepare(`
        INSERT INTO monitor_checks (runId, name, status, severity, message, detailsJson)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const check of Array.isArray(run.checks) ? run.checks : []) {
        statement.run(
          id,
          check.name || check.key || "unknown",
          normalizeStatus(check.status || check.severity),
          normalizeStatus(check.severity || check.status),
          check.message || null,
          JSON.stringify(check.details || null)
        );
      }
      return { ...run, id };
    },
    async latestRun() {
      const row = requireDb().prepare("SELECT * FROM monitor_runs ORDER BY id DESC LIMIT 1").get();
      return row ? runFromRow(requireDb(), row) : null;
    },
    async listRuns({ limit = 50, summaryOnly = false } = {}) {
      const rows = requireDb()
        .prepare("SELECT * FROM monitor_runs ORDER BY id DESC LIMIT ?")
        .all(Math.max(1, Math.min(200, Number(limit || 50))));
      return rows.map((row) => runFromRow(requireDb(), row, {summaryOnly}));
    },
    async getRun(id) {
      const row=requireDb().prepare("SELECT * FROM monitor_runs WHERE id = ?").get(id);
      return row?runFromRow(requireDb(),row):null;
    },
    async upsertAlert(alert) {
      requireDb().prepare(`
        INSERT INTO monitor_alerts (
          key, name, severity, status, message, detailsJson, openedAt, lastSeenAt,
          resolvedAt, acknowledgedAt, failureCount, notified
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          name = excluded.name,
          severity = excluded.severity,
          status = excluded.status,
          message = excluded.message,
          detailsJson = excluded.detailsJson,
          lastSeenAt = excluded.lastSeenAt,
          resolvedAt = excluded.resolvedAt,
          acknowledgedAt = COALESCE(monitor_alerts.acknowledgedAt, excluded.acknowledgedAt),
          failureCount = excluded.failureCount,
          notified = excluded.notified
      `).run(
        alert.key,
        alert.name || alert.key,
        normalizeStatus(alert.severity || alert.status),
        alert.status || "open",
        alert.message || null,
        JSON.stringify(alert.details || null),
        alert.openedAt,
        alert.lastSeenAt,
        alert.resolvedAt || null,
        alert.acknowledgedAt || null,
        Number(alert.failureCount || 0),
        alert.notified ? 1 : 0
      );
      return alert;
    },
    async listAlerts({ status = "open", limit = 100 } = {}) {
      const capped = Math.max(1, Math.min(500, Number(limit || 100)));
      const database = requireDb();
      const rows = status === "all"
        ? database.prepare("SELECT * FROM monitor_alerts ORDER BY lastSeenAt DESC LIMIT ?").all(capped)
        : database.prepare("SELECT * FROM monitor_alerts WHERE status = ? ORDER BY lastSeenAt DESC LIMIT ?").all(status, capped);
      return rows.map(alertFromRow);
    },
    async ackAlert(key, acknowledgedAt = new Date().toISOString()) {
      const result = requireDb()
        .prepare("UPDATE monitor_alerts SET acknowledgedAt = ? WHERE key = ? AND status = 'open'")
        .run(acknowledgedAt, key);
      return Number(result.changes || 0) > 0;
    },
    async getDeploymentAuditRecord(taskKey, attestationSha256) {
      const database = requireDb();
      const task = taskFromKey(database, taskKey);
      if (!task) return null;
      const row = database.prepare(`SELECT detailsJson FROM admin_task_events
        WHERE taskId = ? AND eventType = 'release_audit_imported'
          AND json_extract(detailsJson, '$.attestationSha256') = ? LIMIT 1
      `).get(task.id, attestationSha256);
      const audit = row ? JSON.parse(row.detailsJson) : null;
      if (audit?.releaseLogWritten) {
        const release = database.prepare("SELECT * FROM release_log_entries WHERE releaseKey = ?").get(audit.releaseKey);
        if (!release || release.taskKey !== taskKey || release.commitSha !== audit.binding.candidateCommit
            || release.manifestSha256 !== audit.binding.manifestSha256) {
          throw taskGateError("Deployment audit permanent log readback differs");
        }
      }
      return audit;
    },
    async recordDeploymentAudit(proof, attestationSha256, { actor = "deployment-audit" } = {}) {
      validateDeploymentAuditProof(proof);
      if (!/^[a-f0-9]{64}$/.test(attestationSha256 || "")) throw taskGateError("Invalid audit proof digest");
      if (createHash("sha256").update(stableAuditJson(proof) + "\n").digest("hex") !== attestationSha256) {
        throw taskGateError("Deployment audit proof digest differs");
      }
      const acceptedComponent = ["release.closeout.workflow", "release.runner.record"].includes(proof.action);
      const database = requireDb();
      // Only the taskctl root-proof route calls this method. It records component
      // facts without advancing task state or populating a live release gate.
      const save = () => {
        const task = taskFromKey(database, proof.taskKey);
        if (!task) throw taskNotFoundError();
        const binding = proof.payload.binding;
        let plan = database.prepare(`SELECT * FROM admin_task_plans
          WHERE taskId = ? AND revision = ? AND status = 'confirmed'
        `).get(task.id, binding.planRevision);
        let historicalPlanBinding = null;
        const historicalPlan = !plan || String(plan.sourceDocumentSha256 || "").toLowerCase() !== binding.planSha256
          ? historicalDeploymentAuditPlan(proof) : null;
        if (historicalPlan) {
          plan = database.prepare(`SELECT * FROM admin_task_plans
            WHERE taskId = ? AND revision = ? AND status = 'confirmed'
              AND sourceDocumentSha256 = ?
          `).get(task.id, historicalPlan.revision, historicalPlan.sourceDocumentSha256);
          if (plan) historicalPlanBinding = {
            kind: historicalPlan.kind || "historical_implementation_revision", declaredRevision: binding.planRevision,
            declaredSha256: binding.planSha256, confirmedRevision: Number(plan.revision),
            confirmedSha256: plan.sourceDocumentSha256
          };
        }
        const historicalTaskRevisionBinding = binding.taskRevision > task.revision
          && isHistoricalImplementationTaskRevision(proof)
          ? { kind: "historical_implementation_revision", declaredRevision: binding.taskRevision,
            currentTaskRevision: task.revision } : null;
        if (!plan || (!historicalPlanBinding
              && String(plan.sourceDocumentSha256 || "").toLowerCase() !== binding.planSha256)
            || (binding.taskRevision > task.revision && !historicalTaskRevisionBinding)) {
          throw taskGateError("Historical deployment plan binding is unavailable");
        }
        if ([4, 5].includes(proof.schemaVersion)) {
          const original = database.prepare("SELECT * FROM release_log_entries WHERE releaseKey = ? AND taskKey = ?")
            .get(task.releaseKey || "", proof.taskKey);
          if (task.namespace !== "HM" || task.stage !== "release" || task.status !== "deployed"
              || task.blocked || task.planBlocked || task.planState !== "confirmed"
              || Number(task.activePlanId) !== Number(plan.id)
              || !original || original.releaseKey === proof.releaseKey
              || Date.parse(proof.schemaVersion === 5 ? proof.failedAt : proof.acceptedAt) < Date.parse(original.deployedAt)) {
            throw taskGateError("Follow-up audit requires an already deployed parent and its preserved original release");
          }
        }
        const existing = database.prepare(`SELECT detailsJson FROM admin_task_events
          WHERE taskId = ? AND eventType = 'release_audit_imported'
            AND json_extract(detailsJson, '$.attestationSha256') = ? LIMIT 1
        `).get(task.id, attestationSha256);
        if (existing) return { audit: JSON.parse(existing.detailsJson), created: false };
        const recordedAt = new Date().toISOString();
        const audit = {
          attestationSha256, releaseKey: proof.releaseKey, action: proof.action,
          ...([4, 5].includes(proof.schemaVersion) ? { proofSchemaVersion: proof.schemaVersion } : {}),
          idempotencyKey: proof.idempotencyKey, sourceRequestSha256: proof.sourceRequestSha256,
          binding, ...(historicalPlanBinding ? { historicalPlanBinding } : {}),
          ...(historicalTaskRevisionBinding ? { historicalTaskRevisionBinding } : {}),
          ...(proof.sourceVerification ? { sourceVerification: proof.sourceVerification } : {}),
          status: proof.schemaVersion === 5 ? "deployment_rejected_before_mutation" : acceptedComponent ? "accepted" : proof.payload.status,
          ...(proof.schemaVersion === 5 ? { failedAt: proof.failedAt, failureCode: proof.failureCode } : {}),
          acceptedAt: proof.acceptedAt, acceptanceEventSha256: proof.acceptanceEventSha256,
          releaseLogWritten: acceptedComponent
        };
        const duplicate = database.prepare(`SELECT detailsJson FROM admin_task_events
          WHERE taskId = ? AND eventType = 'release_audit_imported'
            AND json_extract(detailsJson, '$.idempotencyKey') = ? LIMIT 1
        `).get(task.id, proof.idempotencyKey);
        if (duplicate) throw taskGateError("Deployment audit identity already has a different proof");
        // The permanent-log trigger accepts only this exact root-proof-bound
        // component fact. Both rows share the outer command transaction.
        insertTaskEvent(database, task.id, {
          eventType: "release_audit_imported", fromStage: task.stage, toStage: task.stage,
          summary: `补记发布审计 ${proof.releaseKey}（${proof.action}）`, details: audit
        }, actor, recordedAt);
        if (acceptedComponent) {
          const runnerInstall = proof.action === "release.runner.record";
          const contract = proof.payload.contract;
          const release = normalizeReleaseEntry({
            releaseKey: proof.releaseKey, taskKey: proof.taskKey,
            version: String(runnerInstall ? `runner-${binding.runnerSha256.slice(0, 16)}` : (contract.candidate.version || proof.releaseKey)).slice(0, 120),
            title: `${runnerInstall ? "Runner组件上线" : "生产组件发布验收"}：${proof.releaseKey}`,
            summary: runnerInstall ? "固定安装器历史收据已核实；登记Runner能力上线事实，父任务继续执行。"
              : proof.schemaVersion === 4 ? "固定发布器后续发行验收证明已核实；保留首次发行记录及任务终态，追加本次发行事实。"
                : "服务器固定发布器已完成部署与认证验收；本条补记组件发布事实，父任务继续执行剩余验收。",
            details: runnerInstall ? [`安装收据证明 ${attestationSha256}`, `原始安装收据 ${binding.contractSha256}`, "上线时间取原始安装器收据；目录和凭据操作参见独立验收记录。"] : [`发布验收证明 ${attestationSha256}`, `可回滚发布合同 ${binding.contractSha256}`],
            commitSha: binding.candidateCommit, manifestSha256: binding.manifestSha256,
            deployedAt: proof.acceptedAt, recordedAt, actor
          });
          const old = database.prepare("SELECT * FROM release_log_entries WHERE releaseKey = ?").get(proof.releaseKey);
          if (old) {
            if (old.taskKey !== proof.taskKey || old.commitSha !== binding.candidateCommit
                || old.manifestSha256 !== binding.manifestSha256) {
              throw taskGateError("Existing release record has a different deployment identity");
            }
          } else {
            database.prepare(`INSERT INTO release_log_entries (
              releaseKey, version, title, summary, detailsJson, commitSha,
              manifestSha256, deployedAt, recordedAt, actor, taskKey
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
              release.releaseKey, release.version, release.title, release.summary,
              JSON.stringify(release.details), release.commitSha, release.manifestSha256,
              release.deployedAt, release.recordedAt, release.actor, release.taskKey
            );
          }
        }
        return { audit, created: true };
      };
      return database.inTransaction ? save() : database.transaction(save)();
    },
    async appendRelease(entry, { revision } = {}) {
      const database = requireDb();
      const normalized = normalizeReleaseEntry(entry);
      const existingRow = database
        .prepare("SELECT * FROM release_log_entries WHERE releaseKey = ?")
        .get(normalized.releaseKey);
      if (existingRow) {
        const existing = releaseFromRow(existingRow);
        if (releaseFingerprint(existing) !== releaseFingerprint(normalized)) {
          throw new Error(`Release key already exists with different content: ${normalized.releaseKey}`);
        }
        return { entry: existing, created: false };
      }

      const enforcementEnabled = taskReleaseEnforcementEnabled(database);
      const strictRevision = revision === undefined || revision === null
        ? null
        : Number(revision);
      if (strictRevision !== null && !Number.isSafeInteger(strictRevision)) {
        throw taskConflictError();
      }
      if (strictRevision !== null && !normalized.taskKey) {
        throw taskGateError("taskKey is required for strict release recording");
      }
      if (!normalized.taskKey && enforcementEnabled) {
        throw taskGateError("taskKey is required while task release enforcement is enabled");
      }

      const save = database.transaction(() => {
        const task = normalized.taskKey
          ? taskFromKey(database, normalized.taskKey)
          : null;
        if (task) {
          validateReleaseRegistration(task, normalized.releaseKey);
          if (taskRecordRequiredSince(database, "releaseCloseoutRequiredSince", task)) {
            throw taskAuthorizationError(
              "TASK_RELEASE_CLOSEOUT_REQUIRED",
              "This task must use release.closeout instead of appendRelease"
            );
          }
          if (strictRevision !== null) {
            validateStrictReleaseRegistration(database, task, strictRevision);
          }
        }
        database.prepare(`
          INSERT INTO release_log_entries (
            releaseKey, version, title, summary, detailsJson, commitSha,
            manifestSha256, deployedAt, recordedAt, actor, taskKey
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          normalized.releaseKey,
          normalized.version,
          normalized.title,
          normalized.summary,
          JSON.stringify(normalized.details),
          normalized.commitSha,
          normalized.manifestSha256,
          normalized.deployedAt,
          normalized.recordedAt,
          normalized.actor,
          task?.taskKey || normalized.taskKey
        );
        if (task) {
          const updated = database.prepare(`
            UPDATE admin_tasks
            SET status = 'deployed', releaseKey = ?, deployedAt = ?, updatedAt = ?, revision = revision + 1
            WHERE id = ?${strictRevision === null ? "" : " AND revision = ?"}
          `).run(
            normalized.releaseKey,
            normalized.deployedAt,
            normalized.recordedAt,
            task.id,
            ...(strictRevision === null ? [] : [strictRevision])
          );
          if (strictRevision !== null && !Number(updated.changes || 0)) {
            throw taskConflictError();
          }
          insertTaskEvent(database, task.id, {
            eventType: "release_recorded",
            fromStage: task.stage,
            toStage: "release",
            summary: `生产上线并登记永久更新日志 ${normalized.releaseKey}`,
            details: {
              releaseKey: normalized.releaseKey,
              version: normalized.version,
              manifestSha256: normalized.manifestSha256
            }
          }, normalized.actor, normalized.recordedAt);
        }
      });
      save();
      const saved = releaseFromRow(database
        .prepare("SELECT * FROM release_log_entries WHERE releaseKey = ?")
        .get(normalized.releaseKey));
      if (!saved) {
        throw new Error(`Release key already exists with different content: ${normalized.releaseKey}`);
      }
      return { entry: saved, created: true };
    },
    async closeoutRelease(input, { actor = "deployment" } = {}) {
      const database = requireDb();
      const taskKey = normalizeTaskKey(input?.taskKey);
      const taskRevision = Number(input?.taskRevision);
      const requestedAuthorizationId = input?.authorizationId === undefined
        || input?.authorizationId === null
        ? null
        : Number(input.authorizationId);
      if (!Number.isSafeInteger(taskRevision) || taskRevision < 1) throw taskConflictError();
      if (requestedAuthorizationId !== null
          && (!Number.isSafeInteger(requestedAuthorizationId) || requestedAuthorizationId < 1)) {
        throw taskAuthorizationError("TASK_AUTHORIZATION_BINDING_MISMATCH", "authorizationId is invalid");
      }
      const fixedActor = String(actor || "deployment").slice(0, 120);
      const release = normalizeReleaseEntry({
        ...(input?.release || {}),
        taskKey,
        actor: fixedActor
      });
      const idempotencyKey = normalizeIdempotencyKey(input?.handoff?.idempotencyKey);
      const handoff = normalizeTaskHandoffInput(input?.handoff || {});
      validateFinalReleaseHandoff(handoff, release);
      const current = taskFromKey(database, taskKey);
      if (!current) throw taskNotFoundError();
      const plan = taskPlanFromRow(database.prepare(`
        SELECT * FROM admin_task_plans
        WHERE id = ? AND taskId = ? AND status = 'confirmed'
      `).get(current.activePlanId, current.id));
      if (!plan) throw taskGateError("The active confirmed release plan is missing or stale");
      const scopeSha256 = taskAuthorizationScopeSha256(current, plan);
      const authorization = taskAuthorizationFromRow(database.prepare(`
        SELECT grants.* FROM admin_task_authorizations grants
        WHERE grants.taskId = ?
          AND grants.planId = ?
          AND grants.planRevision = ?
          AND LOWER(grants.planSha256) = LOWER(?)
          AND LOWER(grants.scopeSha256) = LOWER(?)
          AND grants.factType IN ('deployment_preauthorization', 'plan_confirmation')
          AND grants.decision = 'granted'
          AND (? IS NULL OR grants.id = ?)
          AND NOT EXISTS (
            SELECT 1
            FROM admin_task_authorizations revocations
            JOIN admin_task_authorizations targets
              ON targets.id = revocations.targetAuthorizationId
            WHERE revocations.factType = 'revocation'
              AND revocations.decision = 'revoked'
              AND targets.taskId = grants.taskId
              AND targets.authorizationKey = grants.authorizationKey
          )
        ORDER BY CASE grants.factType
          WHEN 'deployment_preauthorization' THEN 0
          ELSE 1
        END, grants.id DESC
        LIMIT 1
      `).get(
        current.id,
        plan.id,
        plan.revision,
        plan.sourceDocumentSha256,
        scopeSha256,
        requestedAuthorizationId,
        requestedAuthorizationId
      ));
      if (!authorization) {
        throw taskAuthorizationError(
          "TASK_AUTHORIZATION_BINDING_MISMATCH",
          "Release closeout audit context is missing, revoked, or stale"
        );
      }
      const authorizationId = authorization.id;
      const fingerprintSha256 = releaseCloseoutFingerprint({
        taskKey,
        taskRevision,
        authorizationId,
        handoff: { ...handoff, idempotencyKey },
        release
      });

      const existingCloseout = database.prepare(`
        SELECT * FROM admin_task_release_closeouts WHERE releaseKey = ?
      `).get(release.releaseKey);
      if (existingCloseout) {
        if (existingCloseout.fingerprintSha256 !== fingerprintSha256) {
          throw taskGateError(`Release closeout already exists with different content: ${release.releaseKey}`);
        }
        return { ...readReleaseCloseoutAssociations(database, existingCloseout), created: false };
      }

      validateReleaseRegistration(current, release.releaseKey);
      validateStrictReleaseRegistration(database, current, taskRevision);
      const existingHandoff = taskHandoffFromRow(database.prepare(`
        SELECT * FROM admin_task_handoffs WHERE taskId = ? AND idempotencyKey = ?
      `).get(current.id, idempotencyKey));
      if (existingHandoff) {
        throw taskPlanError("TASK_HANDOFF_CONFLICT", "Final handoff idempotency key already exists");
      }

      const now = new Date().toISOString();
      let handoffId = null;
      let closeoutId = null;
      const closeoutKey = `closeout:${release.releaseKey}`;
      const save = database.transaction(() => {
        const handoffResult = database.prepare(`
          INSERT INTO admin_task_handoffs (
            taskId, planId, idempotencyKey, executionStatus, currentStep,
            completedStepsJson, nextAction, blockersJson, changedFilesJson,
            commitsJson, evidenceJson, candidate, rollbackPoint, baselineCommit,
            baselineCapturedAt, candidateCommit, candidateSha256, lastExecutor, recordedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          current.id,
          plan.id,
          idempotencyKey,
          handoff.executionStatus,
          handoff.currentStep,
          JSON.stringify(handoff.completedSteps),
          handoff.nextAction,
          JSON.stringify(handoff.blockers),
          JSON.stringify(handoff.changedFiles),
          JSON.stringify(handoff.commits),
          JSON.stringify(handoff.evidence),
          handoff.candidate || null,
          handoff.rollbackPoint || null,
          handoff.baselineCommit || null,
          handoff.baselineCapturedAt || null,
          handoff.candidateCommit,
          handoff.candidateSha256,
          fixedActor,
          now
        );
        handoffId = Number(handoffResult.lastInsertRowid);
        insertTaskEvent(database, current.id, {
          eventType: "final_handoff_recorded",
          fromStage: "release",
          toStage: "release",
          summary: `记录生产最终交接 ${idempotencyKey}`,
          details: { handoffId, planId: plan.id, authorizationId }
        }, fixedActor, now);

        database.prepare(`
          INSERT INTO release_log_entries (
            releaseKey, version, title, summary, detailsJson, commitSha,
            manifestSha256, deployedAt, recordedAt, actor, taskKey
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          release.releaseKey,
          release.version,
          release.title,
          release.summary,
          JSON.stringify(release.details),
          release.commitSha,
          release.manifestSha256,
          release.deployedAt,
          release.recordedAt,
          release.actor,
          current.taskKey
        );

        const closeoutResult = database.prepare(`
          INSERT INTO admin_task_release_closeouts (
            closeoutKey, taskId, taskKey, taskRevision, planId, planRevision,
            planSha256, scopeSha256, authorizationId, handoffId, releaseKey,
            fingerprintSha256, closedAt, actor
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          closeoutKey,
          current.id,
          current.taskKey,
          taskRevision,
          plan.id,
          plan.revision,
          plan.sourceDocumentSha256,
          scopeSha256,
          authorizationId,
          handoffId,
          release.releaseKey,
          fingerprintSha256,
          now,
          fixedActor
        );
        closeoutId = Number(closeoutResult.lastInsertRowid);
        const updated = database.prepare(`
          UPDATE admin_tasks
          SET status = 'deployed', releaseKey = ?, deployedAt = ?, updatedAt = ?, revision = revision + 1
          WHERE id = ? AND revision = ? AND status = 'production_acceptance'
        `).run(release.releaseKey, release.deployedAt, now, current.id, taskRevision);
        if (!Number(updated.changes || 0)) throw taskConflictError();
        insertTaskEvent(database, current.id, {
          eventType: "release_closeout_completed",
          fromStage: "release",
          toStage: "release",
          summary: `生产上线、永久日志与任务收口原子完成 ${release.releaseKey}`,
          details: {
            closeoutId,
            releaseKey: release.releaseKey,
            handoffId,
            authorizationId,
            manifestSha256: release.manifestSha256
          }
        }, fixedActor, now);
      });
      save();
      const saved = database.prepare(`
        SELECT * FROM admin_task_release_closeouts WHERE id = ?
      `).get(closeoutId);
      return { ...readReleaseCloseoutAssociations(database, saved), created: true };
    },
    async listReleases({ limit = 50, beforeId = null } = {}) {
      const database = requireDb();
      const capped = Math.max(1, Math.min(100, Number(limit || 50)));
      const cursor = Number(beforeId);
      const rows = Number.isSafeInteger(cursor) && cursor > 0
        ? database.prepare(`
            SELECT release_log_entries.*,
              (
                SELECT CASE WHEN COUNT(*) = 1 THEN MIN(admin_tasks.taskKey) ELSE NULL END
                FROM admin_tasks
                WHERE admin_tasks.releaseKey = release_log_entries.releaseKey
              ) AS inferredTaskKey
            FROM release_log_entries
            WHERE release_log_entries.id < ?
            ORDER BY release_log_entries.id DESC
            LIMIT ?
          `).all(cursor, capped + 1)
        : database.prepare(`
            SELECT release_log_entries.*,
              (
                SELECT CASE WHEN COUNT(*) = 1 THEN MIN(admin_tasks.taskKey) ELSE NULL END
                FROM admin_tasks
                WHERE admin_tasks.releaseKey = release_log_entries.releaseKey
              ) AS inferredTaskKey
            FROM release_log_entries
            ORDER BY release_log_entries.id DESC
            LIMIT ?
          `).all(capped + 1);
      const hasMore = rows.length > capped;
      const visibleRows = hasMore ? rows.slice(0, capped) : rows;
      const items = visibleRows.map(releaseFromRow);
      return {
        items,
        total: Number(database.prepare("SELECT COUNT(*) AS count FROM release_log_entries").get()?.count || 0),
        nextBeforeId: hasMore && items.length ? items.at(-1).id : null
      };
    },
    async appendLocalUpdate(entry, { actor = "admin", revision } = {}) {
      return recordLocalUpdate(requireDb(), entry, { actor, revision });
    },
    async completeTaskWithoutRelease(entry, { actor = "admin", revision } = {}) {
      return recordNonreleaseCompletion(requireDb(), entry, { actor, revision });
    },
    async migrateLegacyLocalUpdates({ apply = false, actor = "migration" } = {}) {
      return migrateLegacyLocalUpdateRecords(requireDb(), { apply, actor });
    },
    async listUpdateLog({ kind = "all", limit = 50, cursor = "" } = {}) {
      const database = requireDb();
      const normalizedKind = normalizeUpdateLogKind(kind);
      const capped = Math.max(1, Math.min(100, Number(limit || 50)));
      const decodedCursor = decodeUpdateLogCursor(cursor);
      const params = [];
      const where = [];
      if (normalizedKind !== "all") {
        where.push("kind = ?");
        params.push(normalizedKind);
      }
      if (decodedCursor) {
        where.push(`(
          occurredAt < ?
          OR (
            occurredAt = ?
            AND (kind < ? OR (kind = ? AND sourceId < ?))
          )
        )`);
        params.push(
          decodedCursor.occurredAt,
          decodedCursor.occurredAt,
          decodedCursor.kind,
          decodedCursor.kind,
          decodedCursor.sourceId
        );
      }
      const rows = database.prepare(`
        WITH update_log AS (
          SELECT
            'production' AS kind,
            id AS sourceId,
            deployedAt AS occurredAt,
            recordedAt,
            title,
            summary,
            detailsJson,
            actor,
            COALESCE(
              release.taskKey,
              (
                SELECT CASE WHEN COUNT(*) = 1 THEN MIN(admin_tasks.taskKey) ELSE NULL END
                FROM admin_tasks
                WHERE admin_tasks.releaseKey = release.releaseKey
              )
            ) AS taskKey,
            release.taskKey AS directTaskKey,
            release.releaseKey,
            release.version,
            release.commitSha,
            release.manifestSha256,
            NULL AS updateKey,
            NULL AS planRevision,
            NULL AS planSha256,
            NULL AS acceptanceJson,
            NULL AS changedFilesJson,
            NULL AS verificationJson
          FROM release_log_entries AS release
          UNION ALL
          SELECT
            'local' AS kind,
            id AS sourceId,
            completedAt AS occurredAt,
            recordedAt,
            title,
            summary,
            detailsJson,
            actor,
            taskKey,
            taskKey AS directTaskKey,
            NULL AS releaseKey,
            NULL AS version,
            NULL AS commitSha,
            NULL AS manifestSha256,
            updateKey,
            planRevision,
            planSha256,
            acceptanceJson,
            changedFilesJson,
            verificationJson
          FROM local_update_entries
          UNION ALL
          SELECT
            'task' AS kind,
            id AS sourceId,
            completedAt AS occurredAt,
            recordedAt,
            title,
            summary,
            detailsJson,
            actor,
            taskKey,
            taskKey AS directTaskKey,
            NULL AS releaseKey,
            NULL AS version,
            NULL AS commitSha,
            NULL AS manifestSha256,
            completionKey AS updateKey,
            planRevision,
            planSha256,
            acceptanceJson,
            '[]' AS changedFilesJson,
            acceptanceJson AS verificationJson
          FROM nonrelease_completion_entries
        )
        SELECT *
        FROM update_log
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY occurredAt DESC, kind DESC, sourceId DESC
        LIMIT ?
      `).all(...params, capped + 1);
      const hasMore = rows.length > capped;
      const visibleRows = hasMore ? rows.slice(0, capped) : rows;
      const items = visibleRows.map(updateLogFromRow);
      const totals = database.prepare(`
        SELECT
          (SELECT COUNT(*) FROM release_log_entries) AS production,
          (SELECT COUNT(*) FROM local_update_entries) AS local,
          (SELECT COUNT(*) FROM nonrelease_completion_entries) AS task
      `).get();
      const total = normalizedKind === "production"
        ? Number(totals.production || 0)
        : normalizedKind === "local"
          ? Number(totals.local || 0)
          : normalizedKind === "task"
            ? Number(totals.task || 0)
            : Number(totals.production || 0) + Number(totals.local || 0) + Number(totals.task || 0);
      return {
        items,
        total,
        totals: {
          all: Number(totals.production || 0) + Number(totals.local || 0) + Number(totals.task || 0),
          production: Number(totals.production || 0),
          local: Number(totals.local || 0),
          task: Number(totals.task || 0)
        },
        nextCursor: hasMore && visibleRows.length
          ? encodeUpdateLogCursor(visibleRows.at(-1))
          : null
      };
    },
    async createTask(input, { actor = "admin", expectedTaskKey = "", keyPolicy = "" } = {}) {
      const database = requireDb();
      const normalized = normalizeTaskCreateInput(input);
      const expectedKey = expectedTaskKey ? normalizeTaskKey(expectedTaskKey) : "";
      const normalizedKeyPolicy = normalizeTaskKeyPolicy(keyPolicy);
      if (normalizedKeyPolicy === "backend_beijing_v1" && expectedKey) {
        throw taskGateError("expectedTaskKey is only supported by the legacy key policy");
      }
      let taskKey = "";
      const save = database.transaction(() => {
        const serverNow = normalizeServerNow(nowProvider());
        const now = serverNow.toISOString();
        const keyTime = normalizedKeyPolicy === "backend_beijing_v1"
          ? serverNow
          : normalized.createdAt;
        taskKey = nextTaskKey(database, keyTime, normalized.namespace);
        if (expectedKey && taskKey !== expectedKey) {
          throw taskKeyConflictError(expectedKey, taskKey);
        }
        const project = resolveTaskProject(database, normalized.projectKey, normalized.namespace);
        const result = database.prepare(`
          INSERT INTO admin_tasks (
            taskKey, projectId, title, module, stage, status, source, priority, riskLevel,
            acceptanceCriteriaJson, dueAt, blocked, revision, createdBy, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, 'backlog', 'open', ?, ?, ?, '[]', ?, 0, 1, ?, ?, ?)
        `).run(
          taskKey,
          project.id,
          normalized.title,
          normalized.module,
          normalized.source,
          normalized.priority,
          normalized.riskLevel,
          normalized.dueAt,
          actor,
          normalized.createdAt,
          now
        );
        insertTaskEvent(database, Number(result.lastInsertRowid), {
          eventType: "created",
          fromStage: null,
          toStage: "backlog",
          summary: "任务已登记",
          details: { taskKey, projectKey: project.projectKey }
        }, actor, now);
      });
      save();
      return readTaskWithCompletion(database, taskKey);
    },
    async importTask(input, { actor = "migration" } = {}) {
      const database = requireDb();
      const normalized = normalizeTaskCreateInput(input);
      const taskKey = normalizeTaskKey(input.taskKey);
      const existing = taskFromKey(database, taskKey);
      if (existing) return { task: readTaskWithCompletion(database, taskKey), created: false };
      const stage = TASK_STAGES.includes(input.stage) ? input.stage : "backlog";
      const status = normalizeImportedTaskStatus(stage, input.status, taskKey);
      const now = new Date().toISOString();
      const update = normalizeTaskUpdateInput(input);
      const save = database.transaction(() => {
        const project = resolveTaskProject(
          database,
          normalized.projectKey || update.projectKey,
          normalized.namespace
        );
        const result = database.prepare(`
          INSERT INTO admin_tasks (
            taskKey, projectId, title, module, stage, status, source, priority, riskLevel,
            versionCode, requirement, scope, outOfScope, acceptanceCriteriaJson,
            implementationSummary, localAcceptanceJson, rollbackPlan,
            productionValidation, releaseKey, dueAt, plannedDeployAt, deployedAt,
            blocked, blockedReason, planState, revision, createdBy, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
        `).run(
          taskKey,
          project.id,
          normalized.title,
          normalized.module,
          stage,
          status,
          normalized.source,
          normalized.priority,
          normalized.riskLevel,
          update.versionCode || null,
          update.requirement || null,
          update.scope || null,
          update.outOfScope || null,
          JSON.stringify(update.acceptanceCriteria || []),
          update.implementationSummary || null,
          JSON.stringify(update.localAcceptance || null),
          update.rollbackPlan || null,
          update.productionValidation || null,
          optionalReleaseKey(input.releaseKey),
          normalized.dueAt,
          update.plannedDeployAt || null,
          input.deployedAt ? normalizeIsoDate(input.deployedAt, "deployedAt") : null,
          input.blocked ? 1 : 0,
          input.blocked ? String(input.blockedReason || "历史任务阻塞").slice(0, 2000) : null,
          importedTaskPlanState(stage, status),
          actor,
          normalized.createdAt,
          now
        );
        insertTaskEvent(database, Number(result.lastInsertRowid), {
          eventType: "legacy_imported",
          fromStage: null,
          toStage: stage,
          summary: String(input.importSummary || "既有任务导入").slice(0, 2000),
          details: { originalStatus: status, releaseKey: optionalReleaseKey(input.releaseKey) }
        }, actor, now);
      });
      save();
      return {
        task: readTaskWithCompletion(database, taskKey),
        created: true
      };
    },
    async correctTaskKey(taskKey, canonicalTaskKey, {
      actor = "migration",
      reason = "任务编号命名空间纠正",
      expectedTitle = ""
    } = {}) {
      const database = requireDb();
      const requestedKey = normalizeTaskKey(taskKey);
      const nextKey = normalizeTaskKey(canonicalTaskKey);
      const current = taskFromKey(database, requestedKey);
      if (!current) throw taskNotFoundError();
      if (expectedTitle && current.title !== String(expectedTitle).trim()) {
        throw taskGateError("Task title does not match migration precondition");
      }
      if (current.taskKey === nextKey) {
        return { task: readTaskWithCompletion(database, nextKey), corrected: false };
      }
      const conflicting = taskFromKey(database, nextKey);
      if (conflicting && conflicting.id !== current.id) {
        throw taskGateError("Canonical taskKey is already assigned to another task");
      }
      const now = new Date().toISOString();
      const normalizedReason = boundedText(reason, "reason", 2000);
      const normalizedActor = boundedText(actor || "migration", "actor", 120);
      const save = database.transaction(() => {
        database.prepare(`
          INSERT INTO admin_task_key_aliases (aliasKey, taskId, reason, actor, recordedAt)
          VALUES (?, ?, ?, ?, ?)
        `).run(current.taskKey, current.id, normalizedReason, normalizedActor, now);
        const updated = database.prepare(`
          UPDATE admin_tasks
          SET taskKey = ?, updatedAt = ?, revision = revision + 1
          WHERE id = ? AND taskKey = ?
        `).run(nextKey, now, current.id, current.taskKey);
        if (!Number(updated.changes || 0)) throw taskConflictError();
        insertTaskEvent(database, current.id, {
          eventType: "task_key_corrected",
          fromStage: current.stage,
          toStage: current.stage,
          summary: `任务编号由 ${current.taskKey} 规范为 ${nextKey}`,
          details: {
            previousTaskKey: current.taskKey,
            canonicalTaskKey: nextKey,
            reason: normalizedReason
          }
        }, normalizedActor, now);
      });
      try {
        save();
      } catch (error) {
        if (!String(error?.message || "").includes("UNIQUE constraint failed")) throw error;
        const concurrent = taskFromKey(database, requestedKey) || taskFromKey(database, nextKey);
        if (!concurrent || concurrent.taskKey !== nextKey || concurrent.id !== current.id) throw error;
        return { task: readTaskWithCompletion(database, nextKey), corrected: false };
      }
      return { task: readTaskWithCompletion(database, nextKey), corrected: true };
    },
    async listTasks({
      projectKey = "",
      namespace = "",
      stage = "",
      status = "",
      module = "",
      q = "",
      limit = 500
    } = {}) {
      const database = createTaskReadContext(requireDb());
      const rows = database
        .prepare("SELECT * FROM admin_tasks ORDER BY createdAt DESC, id DESC LIMIT ?")
        .all(Math.max(1, Math.min(2000, Number(limit || 500))));
      const query = String(q || "").trim().toLowerCase();
      const normalizedNamespace = String(namespace || "").trim().toUpperCase();
      return rows
        .map((row) => taskWithCompletion(database, row))
        .filter((task) => !projectKey || task.projectKey === String(projectKey).trim().toLowerCase())
        .filter((task) => !normalizedNamespace || task.namespace === normalizedNamespace)
        .filter((task) => !stage || task.stage === stage)
        .filter((task) => !status || task.status === status)
        .filter((task) => !module || task.module === module)
        .filter((task) => !query || [
          task.taskKey,
          task.title,
          task.module,
          task.versionCode,
          task.requirement,
          ...(task.aliases || [])
        ].some((value) => String(value || "").toLowerCase().includes(query)));
    },
    async listTaskPage({ projectKey = "", namespace = "", stage = "", status = "", module = "", q = "", completion = "", cursor = "", pageSize = 50 } = {}) {
      const database = createTaskReadContext(requireDb());
      const where = [], params = [];
      if (projectKey) { where.push("COALESCE(p.projectKey, 'unassigned') = ?"); params.push(String(projectKey).trim().toLowerCase()); }
      for (const [column, value] of [["stage", stage], ["status", status], ["module", module]]) {
        if (value) { where.push(`t.${column} = ?`); params.push(value); }
      }
      const rows = database.prepare(`SELECT t.* FROM (SELECT * FROM admin_tasks ORDER BY createdAt DESC, id DESC LIMIT 2000) t
        LEFT JOIN admin_task_projects p ON p.id = t.projectId
        ${where.length ? "WHERE " + where.join(" AND ") : ""}
        ORDER BY t.createdAt DESC, t.id DESC LIMIT 2000`).all(...params);
      const query = String(q || "").trim().toLowerCase(), selectedNamespace = String(namespace || "").trim().toUpperCase();
      const selected = rows.filter(row => {
        const task = taskFromRow(row);
        if (selectedNamespace && task.namespace !== selectedNamespace) return false;
        return !query || [task.taskKey, task.title, task.module, task.versionCode, task.requirement, ...taskAliases(database, task.id)]
          .some(value => String(value || "").toLowerCase().includes(query));
      });
      // Completion truth determines paging; expensive operational/candidate summaries
      // are computed only for returned rows, using the same business functions.
      const light = selected.map(row => taskWithCompletion(database, row, { operational: false }));
      const page = paginateTaskReadItems(light, { completion, cursor, pageSize });
      const byId = new Map(selected.map(row => [Number(row.id), row]));
      return { ...page, items: page.items.map(task => taskWithCompletion(database, byId.get(task.id))) };
    },
    async listTaskProjects({ includeArchived = false } = {}) {
      const database = requireDb();
      return database.prepare(`
        SELECT projects.*,
          COUNT(tasks.id) AS totalCount,
          SUM(CASE WHEN tasks.status IN ('local_completed', 'completed_no_release', 'deployed', 'rolled_back', 'cancelled') THEN 1 ELSE 0 END) AS completedCount,
          SUM(CASE WHEN tasks.id IS NOT NULL AND tasks.status NOT IN ('local_completed', 'completed_no_release', 'deployed', 'rolled_back', 'cancelled') THEN 1 ELSE 0 END) AS unfinishedCount,
          MAX(tasks.updatedAt) AS lastTaskUpdatedAt
        FROM admin_task_projects projects
        LEFT JOIN admin_tasks tasks ON tasks.projectId = projects.id
        WHERE (? = 1 OR projects.archived = 0)
        GROUP BY projects.id
        ORDER BY projects.archived, projects.sortOrder, projects.id
      `).all(includeArchived ? 1 : 0).map(taskProjectFromRow);
    },
    async createTaskProject(input, { actor = "admin" } = {}) {
      const database = requireDb();
      const project = normalizeTaskProjectInput(input);
      const now = new Date().toISOString();
      try {
        database.prepare(`
          INSERT INTO admin_task_projects (
            projectKey, name, description, color, owner, startAt, dueAt, sortOrder,
            archived, revision, createdBy, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
        `).run(
          project.projectKey,
          project.name,
          project.description,
          project.color,
          project.owner,
          project.startAt || null,
          project.dueAt || null,
          project.sortOrder,
          project.archived ? 1 : 0,
          actor,
          now,
          now
        );
      } catch (error) {
        if (String(error?.message || "").includes("UNIQUE constraint failed")) {
          throw taskProjectConflictError("Project key already exists");
        }
        throw error;
      }
      return taskProjectFromRow(database.prepare(`
        SELECT projects.*, 0 AS totalCount, 0 AS completedCount, 0 AS unfinishedCount,
          NULL AS lastTaskUpdatedAt
        FROM admin_task_projects projects WHERE projectKey = ?
      `).get(project.projectKey));
    },
    async updateTaskProject(projectKey, input, { actor = "admin", revision } = {}) {
      const database = requireDb();
      const current = database.prepare(`
        SELECT * FROM admin_task_projects WHERE projectKey = ?
      `).get(String(projectKey || "").trim().toLowerCase());
      if (!current) throw taskProjectNotFoundError();
      if (!Number.isSafeInteger(Number(revision)) || Number(revision) !== Number(current.revision)) {
        throw taskProjectConflictError("Project changed since it was loaded");
      }
      const patch = normalizeTaskProjectInput(input, { partial: true });
      delete patch.projectKey;
      const mapping = {
        name: "name",
        description: "description",
        color: "color",
        owner: "owner",
        startAt: "startAt",
        dueAt: "dueAt",
        sortOrder: "sortOrder",
        archived: "archived"
      };
      const fields = Object.entries(mapping)
        .filter(([field]) => Object.hasOwn(patch, field))
        .map(([field, column]) => ({
          field,
          column,
          value: field === "archived" ? (patch[field] ? 1 : 0) : (patch[field] || null)
        }));
      if (fields.length) {
        const now = new Date().toISOString();
        const updated = database.prepare(`
          UPDATE admin_task_projects
          SET ${fields.map(({ column }) => `${column} = ?`).join(", ")},
            updatedAt = ?, revision = revision + 1
          WHERE id = ? AND revision = ?
        `).run(...fields.map(({ value }) => value), now, current.id, Number(revision));
        if (!Number(updated.changes || 0)) {
          throw taskProjectConflictError("Project changed since it was loaded");
        }
      }
      return (await this.listTaskProjects({ includeArchived: true }))
        .find((project) => project.projectKey === current.projectKey);
    },
    async getTask(taskKey) {
      const database = requireDb();
      return readTaskWithCompletion(database, normalizeTaskKey(taskKey));
    },
    async correctTaskForCloseout(taskKey, contract, { actor = "system:closeout-correction" } = {}) {
      const database = requireDb();
      const normalizedKey = normalizeTaskKey(taskKey);
      const current = taskFromKey(database, normalizedKey);
      if (!current) throw taskNotFoundError();
      const expectedRevision = Number(contract?.expectedRevision);
      const confirmedPlanId = Number(contract?.confirmedPlanId);
      const erroneousPlanId = Number(contract?.erroneousPlanId);
      const correctionKey = normalizeIdempotencyKey(contract?.correctionKey);
      const confirmed = taskPlanFromRow(database.prepare(`
        SELECT * FROM admin_task_plans WHERE id = ? AND taskId = ?
      `).get(confirmedPlanId, current.id));
      const erroneous = taskPlanFromRow(database.prepare(`
        SELECT * FROM admin_task_plans WHERE id = ? AND taskId = ?
      `).get(erroneousPlanId, current.id));
      if (current.revision !== expectedRevision
          || current.stage !== "backlog" || current.status !== "open"
          || Number(current.activePlanId) !== confirmedPlanId
          || current.planState !== "pending_confirmation"
          || !confirmed || confirmed.status !== "confirmed" || confirmed.revision !== 1
          || !erroneous || erroneous.status !== "pending_confirmation" || erroneous.revision !== 2) {
        throw taskPlanError("TASK_CLOSEOUT_CORRECTION_PRECONDITION_FAILED", "Task does not match the exact closeout correction contract");
      }
      const existing = database.prepare(`
        SELECT detailsJson FROM admin_task_events
        WHERE taskId = ? AND eventType = 'system_correction'
        ORDER BY id DESC
      `).all(current.id).find((row) => parseJson(row.detailsJson)?.correctionKey === correctionKey);
      if (existing) return readTaskWithCompletion(database, normalizedKey);
      const now = new Date().toISOString();
      const save = database.transaction(() => {
        const updated = database.prepare(`
          UPDATE admin_tasks
          SET stage = 'release', status = 'production_acceptance',
              planState = 'confirmed', planBlocked = 0,
              updatedAt = ?, revision = revision + 1
          WHERE id = ? AND revision = ?
        `).run(now, current.id, expectedRevision);
        if (Number(updated.changes || 0) !== 1) throw taskConflictError();
        insertTaskEvent(database, current.id, {
          eventType: "system_correction",
          fromStage: current.stage,
          toStage: "release",
          summary: "纠正误登记待确认记录并恢复既有生产验收收口",
          details: {
            correctionKey,
            confirmedPlanId,
            confirmedPlanRevision: confirmed.revision,
            erroneousPlanId,
            erroneousPlanRevision: erroneous.revision,
            erroneousPlanDisposition: "voided_by_system_correction_event",
            correctedStatus: "production_acceptance"
          }
        }, actor, now);
      });
      save();
      return readTaskWithCompletion(database, normalizedKey);
    },
    async listTaskPlans(taskKey) {
      const database = requireDb();
      const task = taskFromKey(database, taskKey);
      if (!task) return null;
      return database.prepare(`
        SELECT * FROM admin_task_plans
        WHERE taskId = ?
        ORDER BY revision DESC
      `).all(task.id).map(taskPlanFromRow);
    },
    async getTaskPlan(taskKey, planRevision) {
      const database = requireDb();
      const task = taskFromKey(database, taskKey);
      if (!task) return null;
      return taskPlanFromRow(database.prepare(`
        SELECT * FROM admin_task_plans
        WHERE taskId = ? AND revision = ?
      `).get(task.id, normalizePlanRevision(planRevision)));
    },
    async createTaskPlan(taskKey, input, { actor = "admin", revision } = {}) {
      const database = requireDb();
      const normalizedKey = normalizeTaskKey(taskKey);
      const current = taskFromKey(database, normalizedKey);
      if (!current) throw taskNotFoundError();
      assertTaskRevision(current, revision);
      assertTaskPlanWritable(current);
      const plan = normalizeTaskPlanInput(input);
      assertTaskPlanDependencies(database, current, plan);
      const planRevision = Number(database.prepare(`
        SELECT COALESCE(MAX(revision), 0) + 1 AS revision
        FROM admin_task_plans WHERE taskId = ?
      `).get(current.id)?.revision || 1);
      const now = new Date().toISOString();
      const blocked = taskRequiresConfirmedPlan(current) ? 1 : 0;
      let planId = null;
      const save = database.transaction(() => {
        const result = database.prepare(`
          INSERT INTO admin_task_plans (
            taskId, revision, recordRevision, planVersion, status, objective,
            baselineEvidence, rootCause, implementationStepsJson, affectedSurfacesJson,
            migrationPlan, compatibilityPlan, securityBoundaries, testPlanJson,
            deploymentPlanJson, rollbackPlan, stopConditionsJson, dependenciesJson,
            dependencyTaskKeysJson, risksJson, sourceDocumentPath, sourceDocumentSha256,
            author, createdAt, updatedAt
          ) VALUES (?, ?, 1, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          current.id,
          planRevision,
          plan.planVersion || current.versionCode || "",
          plan.objective || null,
          plan.baselineEvidence || null,
          plan.rootCause || null,
          JSON.stringify(plan.implementationSteps),
          JSON.stringify(plan.affectedSurfaces),
          plan.migrationPlan || null,
          plan.compatibilityPlan || null,
          plan.securityBoundaries || null,
          JSON.stringify(plan.testPlan),
          JSON.stringify(plan.deploymentPlan),
          plan.rollbackPlan || null,
          JSON.stringify(plan.stopConditions),
          JSON.stringify(plan.dependencies),
          JSON.stringify(plan.dependsOnTaskKeys),
          JSON.stringify(plan.risks),
          plan.sourceDocumentPath || null,
          plan.sourceDocumentSha256 || null,
          String(actor || "admin").slice(0, 120),
          now,
          now
        );
        planId = Number(result.lastInsertRowid);
        const updated = database.prepare(`
          UPDATE admin_tasks
          SET planState = 'draft', planBlocked = ?, updatedAt = ?, revision = revision + 1
          WHERE taskKey = ? AND revision = ?
        `).run(blocked, now, current.taskKey, Number(revision));
        if (!Number(updated.changes || 0)) throw taskConflictError();
        insertTaskEvent(database, current.id, {
          eventType: "plan_draft_created",
          fromStage: current.stage,
          toStage: current.stage,
          summary: `创建实施方案修订 ${planRevision}`,
          details: { planId, planRevision, planVersion: plan.planVersion || current.versionCode || "" }
        }, actor, now);
      });
      save();
      return {
        task: readTaskWithCompletion(database, normalizedKey),
        plan: taskPlanFromRow(database.prepare("SELECT * FROM admin_task_plans WHERE id = ?").get(planId))
      };
    },
    async updateTaskPlan(taskKey, planRevision, input, {
      actor = "admin",
      revision,
      planRecordRevision
    } = {}) {
      const database = requireDb();
      const normalizedKey = normalizeTaskKey(taskKey);
      const current = taskFromKey(database, normalizedKey);
      if (!current) throw taskNotFoundError();
      assertTaskRevision(current, revision);
      assertTaskPlanWritable(current);
      const currentPlan = taskPlanFromRow(database.prepare(`
        SELECT * FROM admin_task_plans WHERE taskId = ? AND revision = ?
      `).get(current.id, normalizePlanRevision(planRevision)));
      if (!currentPlan) throw taskPlanNotFoundError();
      assertLatestTaskPlan(database, current.id, currentPlan.revision);
      if (currentPlan.status !== "draft") {
        throw taskPlanError("TASK_PLAN_IMMUTABLE", "Only draft task plans can be edited");
      }
      assertPlanRecordRevision(currentPlan, planRecordRevision);
      const merged = normalizeTaskPlanInput({
        ...currentPlan,
        ...input,
        affectedSurfaces: Object.hasOwn(input || {}, "affectedSurfaces")
          ? input.affectedSurfaces
          : currentPlan.affectedSurfaces
      });
      assertTaskPlanDependencies(database, current, merged);
      const now = new Date().toISOString();
      const save = database.transaction(() => {
        const updatedPlan = database.prepare(`
          UPDATE admin_task_plans SET
            planVersion = ?, objective = ?, baselineEvidence = ?, rootCause = ?,
            implementationStepsJson = ?, affectedSurfacesJson = ?, migrationPlan = ?,
            compatibilityPlan = ?, securityBoundaries = ?, testPlanJson = ?,
            deploymentPlanJson = ?, rollbackPlan = ?, stopConditionsJson = ?,
            dependenciesJson = ?, dependencyTaskKeysJson = ?, risksJson = ?, sourceDocumentPath = ?,
            sourceDocumentSha256 = ?, updatedAt = ?, recordRevision = recordRevision + 1
          WHERE id = ? AND recordRevision = ?
        `).run(
          merged.planVersion || current.versionCode || "",
          merged.objective || null,
          merged.baselineEvidence || null,
          merged.rootCause || null,
          JSON.stringify(merged.implementationSteps),
          JSON.stringify(merged.affectedSurfaces),
          merged.migrationPlan || null,
          merged.compatibilityPlan || null,
          merged.securityBoundaries || null,
          JSON.stringify(merged.testPlan),
          JSON.stringify(merged.deploymentPlan),
          merged.rollbackPlan || null,
          JSON.stringify(merged.stopConditions),
          JSON.stringify(merged.dependencies),
          JSON.stringify(merged.dependsOnTaskKeys),
          JSON.stringify(merged.risks),
          merged.sourceDocumentPath || null,
          merged.sourceDocumentSha256 || null,
          now,
          currentPlan.id,
          Number(planRecordRevision)
        );
        if (!Number(updatedPlan.changes || 0)) throw taskConflictError();
        const updatedTask = database.prepare(`
          UPDATE admin_tasks SET updatedAt = ?, revision = revision + 1
          WHERE taskKey = ? AND revision = ?
        `).run(now, current.taskKey, Number(revision));
        if (!Number(updatedTask.changes || 0)) throw taskConflictError();
        insertTaskEvent(database, current.id, {
          eventType: "plan_draft_updated",
          fromStage: current.stage,
          toStage: current.stage,
          summary: `更新实施方案修订 ${currentPlan.revision}`,
          details: { planId: currentPlan.id, planRevision: currentPlan.revision }
        }, actor, now);
      });
      save();
      return {
        task: readTaskWithCompletion(database, normalizedKey),
        plan: taskPlanFromRow(database.prepare("SELECT * FROM admin_task_plans WHERE id = ?").get(currentPlan.id))
      };
    },
    async submitTaskPlan(taskKey, planRevision, {
      actor = "admin",
      revision,
      planRecordRevision
    } = {}) {
      const database = requireDb();
      const normalizedKey = normalizeTaskKey(taskKey);
      const current = taskFromKey(database, normalizedKey);
      if (!current) throw taskNotFoundError();
      assertTaskPlanWritable(current);
      const currentPlan = taskPlanFromRow(database.prepare(`
        SELECT * FROM admin_task_plans WHERE taskId = ? AND revision = ?
      `).get(current.id, normalizePlanRevision(planRevision)));
      if (!currentPlan) throw taskPlanNotFoundError();
      assertLatestTaskPlan(database, current.id, currentPlan.revision);
      if (["pending_confirmation", "confirmed"].includes(currentPlan.status)) {
        return { task: readTaskWithCompletion(database, normalizedKey), plan: currentPlan };
      }
      assertTaskRevision(current, revision);
      if (currentPlan.status !== "draft") {
        throw taskPlanError("TASK_PLAN_IMMUTABLE", "Only draft task plans can be submitted");
      }
      assertPlanRecordRevision(currentPlan, planRecordRevision);
      validateTaskPlanComplete(currentPlan, current);
      assertTaskPlanDependencies(database, current, currentPlan, { includeSubmittedPlans: true });
      const now = new Date().toISOString();
      const blocked = taskRequiresConfirmedPlan(current) ? 1 : 0;
      const save = database.transaction(() => {
        const updatedPlan = database.prepare(`
          UPDATE admin_task_plans
          SET status = 'pending_confirmation', submittedBy = ?, submittedAt = ?,
              updatedAt = ?, recordRevision = recordRevision + 1
          WHERE id = ? AND recordRevision = ?
        `).run(
          String(actor || "admin").slice(0, 120),
          now,
          now,
          currentPlan.id,
          Number(planRecordRevision)
        );
        if (!Number(updatedPlan.changes || 0)) throw taskConflictError();
        const updatedTask = database.prepare(`
          UPDATE admin_tasks
          SET planState = 'pending_confirmation', planBlocked = ?,
              updatedAt = ?, revision = revision + 1
          WHERE taskKey = ? AND revision = ?
        `).run(blocked, now, current.taskKey, Number(revision));
        if (!Number(updatedTask.changes || 0)) throw taskConflictError();
        insertTaskEvent(database, current.id, {
          eventType: "plan_submitted",
          fromStage: current.stage,
          toStage: current.stage,
          summary: `实施方案修订 ${currentPlan.revision} 已提交确认`,
          details: {
            planId: currentPlan.id,
            planRevision: currentPlan.revision,
            sourceDocumentSha256: currentPlan.sourceDocumentSha256
          }
        }, actor, now);
      });
      save();
      return {
        task: readTaskWithCompletion(database, normalizedKey),
        plan: taskPlanFromRow(database.prepare("SELECT * FROM admin_task_plans WHERE id = ?").get(currentPlan.id))
      };
    },
    async confirmTaskPlan(taskKey, planRevision, {
      actor = "admin",
      revision,
      planRecordRevision,
      confirmation = ""
    } = {}) {
      const database = requireDb();
      const normalizedKey = normalizeTaskKey(taskKey);
      const current = taskFromKey(database, normalizedKey);
      if (!current) throw taskNotFoundError();
      assertTaskPlanWritable(current);
      const currentPlan = taskPlanFromRow(database.prepare(`
        SELECT * FROM admin_task_plans WHERE taskId = ? AND revision = ?
      `).get(current.id, normalizePlanRevision(planRevision)));
      if (!currentPlan) throw taskPlanNotFoundError();
      assertLatestTaskPlan(database, current.id, currentPlan.revision);
      if (String(confirmation || "").trim() !== "确认实施方案") {
        throw taskPlanError("TASK_PLAN_CONFIRMATION_REQUIRED", "Confirmation phrase must be 确认实施方案");
      }
      if (currentPlan.status === "confirmed") {
        return { task: readTaskWithCompletion(database, normalizedKey), plan: currentPlan };
      }
      assertTaskRevision(current, revision);
      if (currentPlan.status !== "pending_confirmation") {
        throw taskPlanError("TASK_PLAN_CONFIRMATION_REQUIRED", "Task plan must be submitted before confirmation");
      }
      assertPlanRecordRevision(currentPlan, planRecordRevision);
      validateTaskPlanComplete(currentPlan, current);
      assertTaskPlanDependencies(database, current, currentPlan, { includeSubmittedPlans: true });
      const now = new Date().toISOString();
      const nextStage = current.stage === "requirements" ? "execution" : current.stage;
      const nextStatus = current.stage === "requirements" ? "open" : current.status;
      const save = database.transaction(() => {
        const updatedPlan = database.prepare(`
          UPDATE admin_task_plans
          SET status = 'confirmed', confirmedBy = ?, confirmedAt = ?,
              updatedAt = ?, recordRevision = recordRevision + 1
          WHERE id = ? AND recordRevision = ?
        `).run(
          String(actor || "admin").slice(0, 120),
          now,
          now,
          currentPlan.id,
          Number(planRecordRevision)
        );
        if (!Number(updatedPlan.changes || 0)) throw taskConflictError();
        const updatedTask = database.prepare(`
          UPDATE admin_tasks
          SET activePlanId = ?, planState = 'confirmed', planBlocked = 0,
              stage = ?, status = ?, updatedAt = ?, revision = revision + 1
          WHERE taskKey = ? AND revision = ?
        `).run(currentPlan.id, nextStage, nextStatus, now, current.taskKey, Number(revision));
        if (!Number(updatedTask.changes || 0)) throw taskConflictError();
        insertTaskEvent(database, current.id, {
          eventType: "plan_confirmed",
          fromStage: current.stage,
          toStage: nextStage,
          summary: current.stage === "requirements"
            ? `确认实施方案修订 ${currentPlan.revision} 并进入执行`
            : `确认实施方案修订 ${currentPlan.revision}`,
          details: {
            planId: currentPlan.id,
            planRevision: currentPlan.revision,
            planVersion: currentPlan.planVersion,
            sourceDocumentSha256: currentPlan.sourceDocumentSha256
          }
        }, actor, now);
      });
      save();
      return {
        task: readTaskWithCompletion(database, normalizedKey),
        plan: taskPlanFromRow(database.prepare("SELECT * FROM admin_task_plans WHERE id = ?").get(currentPlan.id))
      };
    },
    async recordTaskAuthorization(input, { actor = "admin" } = {}) {
      const database = requireDb();
      const authorization = normalizeTaskAuthorizationRecord(input);
      const current = taskFromKey(database, authorization.taskKey);
      if (!current) throw taskNotFoundError();
      const existingRows = database.prepare(`
        SELECT * FROM admin_task_authorizations
        WHERE taskId = ? AND authorizationKey = ? ORDER BY id
      `).all(current.id, authorization.authorizationKey);
      if (existingRows.length) {
        const existing = taskAuthorizationGroup(database, current, authorization.authorizationKey, existingRows);
        if (taskAuthorizationRequestFingerprint(existing.facts[0]) !== taskAuthorizationRequestFingerprint({
          ...authorization,
          taskId: current.id,
          taskTitle: authorization.expectedTaskTitle
        })) {
          throw taskAuthorizationError(
            "TASK_AUTHORIZATION_CONFLICT",
            "authorizationKey already exists with different content"
          );
        }
        const existingPlan = taskPlanFromRow(database.prepare(`
          SELECT * FROM admin_task_plans WHERE id = ? AND taskId = ?
        `).get(existing.planId, current.id));
        if (!existingPlan) {
          throw taskAuthorizationError(
            "TASK_AUTHORIZATION_BINDING_MISMATCH",
            "Existing authorization plan association is missing"
          );
        }
        return {
          authorizationKey: authorization.authorizationKey,
          authorization: existing,
          task: readTaskWithCompletion(database, current.taskKey),
          plan: existingPlan,
          created: false
        };
      }
      assertTaskMutable(current);
      assertTaskRevision(current, authorization.taskRevision);
      if (current.title !== authorization.expectedTaskTitle) {
        throw taskAuthorizationError(
          "TASK_AUTHORIZATION_BINDING_MISMATCH",
          "Authorization task title does not match the current task"
        );
      }
      const plan = taskPlanFromRow(database.prepare(`
        SELECT * FROM admin_task_plans WHERE id = ? AND taskId = ? AND revision = ?
      `).get(authorization.planId, current.id, authorization.planRevision));
      if (!plan) {
        throw taskAuthorizationError(
          "TASK_AUTHORIZATION_BINDING_MISMATCH",
          "Authorization plan does not match the current task"
        );
      }
      assertLatestTaskPlan(database, current.id, plan.revision, {
        activePlanId: current.activePlanId,
        planId: plan.id
      });
      if (plan.sourceDocumentSha256.toLowerCase() !== authorization.planSha256) {
        throw taskAuthorizationError("TASK_AUTHORIZATION_BINDING_MISMATCH", "Authorization plan SHA-256 is stale");
      }
      const scopeSha256 = taskAuthorizationScopeSha256(current, plan);
      if (scopeSha256 !== authorization.scopeSha256) {
        throw taskAuthorizationError("TASK_AUTHORIZATION_BINDING_MISMATCH", "Authorization scope SHA-256 is stale");
      }
      if (authorization.decision === "revoked") {
        return recordTaskAuthorizationRevocation(database, current, plan, authorization, actor);
      }
      if (plan.status === "draft") {
        throw taskAuthorizationError(
          "TASK_PLAN_CONFIRMATION_REQUIRED",
          "Task plan must be submitted before authorization"
        );
      }
      if (plan.status === "pending_confirmation") {
        validateTaskPlanComplete(plan, current);
        assertTaskPlanDependencies(database, current, plan, { includeSubmittedPlans: true });
      } else if (plan.status !== "confirmed" || current.activePlanId !== plan.id) {
        throw taskAuthorizationError(
          "TASK_AUTHORIZATION_BINDING_MISMATCH",
          "Authorization must bind the current confirmed plan"
        );
      }

      const confirmsPlan = authorization.intents.includes("confirm_plan");
      const grantsConditionalDeployment = authorization.intents.includes("acceptance_condition")
        && authorization.intents.includes("direct_deploy");
      const factTypes = confirmsPlan ? ["plan_confirmation"] : [];
      if (grantsConditionalDeployment) factTypes.push("deployment_preauthorization");
      if (!factTypes.length || authorization.intents.includes("acceptance_condition") !== authorization.intents.includes("direct_deploy")) {
        throw taskAuthorizationError(
          "TASK_AUTHORIZATION_INTENT_INVALID",
          "Authorization must confirm the plan or grant acceptance-conditioned direct deployment"
        );
      }
      if (!confirmsPlan && (plan.status !== "confirmed" || current.activePlanId !== plan.id)) {
        throw taskAuthorizationError(
          "TASK_PLAN_CONFIRMATION_REQUIRED",
          "Split deployment authorization requires the current plan to be confirmed already"
        );
      }
      if (!confirmsPlan && !authorization.releaseBindingSha256) {
        throw taskAuthorizationError(
          "TASK_AUTHORIZATION_BINDING_MISMATCH",
          "Split deployment authorization must bind the frozen qualified release"
        );
      }
      if (!confirmsPlan) {
        const frozenRelease = latestQualifiedReleaseCandidate(database, current.taskKey);
        if (!frozenRelease
            || frozenRelease.bindingSha256 !== authorization.releaseBindingSha256) {
          throw taskAuthorizationError(
            "TASK_AUTHORIZATION_BINDING_MISMATCH",
            "Split deployment authorization does not match the frozen qualified release"
          );
        }
      }

      const now = new Date().toISOString();
      const fixedActor = String(actor || "admin").slice(0, 120);
      const save = database.transaction(() => {
        if (plan.status === "pending_confirmation") {
          const nextStage = current.stage === "requirements" ? "execution" : current.stage;
          const nextStatus = current.stage === "requirements" ? "open" : current.status;
          const updatedPlan = database.prepare(`
            UPDATE admin_task_plans
            SET status = 'confirmed', confirmedBy = ?, confirmedAt = ?,
                updatedAt = ?, recordRevision = recordRevision + 1
            WHERE id = ? AND recordRevision = ? AND status = 'pending_confirmation'
          `).run(fixedActor, now, now, plan.id, plan.recordRevision);
          if (!Number(updatedPlan.changes || 0)) throw taskConflictError();
          const updatedTask = database.prepare(`
            UPDATE admin_tasks
            SET activePlanId = ?, planState = 'confirmed', planBlocked = 0,
                stage = ?, status = ?, updatedAt = ?, revision = revision + 1
            WHERE id = ? AND revision = ?
          `).run(plan.id, nextStage, nextStatus, now, current.id, authorization.taskRevision);
          if (!Number(updatedTask.changes || 0)) throw taskConflictError();
          insertTaskEvent(database, current.id, {
            eventType: "plan_confirmed",
            fromStage: current.stage,
            toStage: nextStage,
            summary: `依据用户原始授权确认实施方案修订 ${plan.revision}`,
            details: {
              planId: plan.id,
              planRevision: plan.revision,
              authorizationKey: authorization.authorizationKey
            }
          }, fixedActor, now);
        }
        for (const factType of factTypes) {
          insertTaskAuthorizationFact(database, current, plan, authorization, {
            factType,
            decision: "granted",
            actor: fixedActor,
            recordedAt: now
          });
          insertTaskEvent(database, current.id, {
            eventType: factType === "plan_confirmation"
              ? "authorization_plan_confirmation_recorded"
              : "authorization_deployment_preauthorization_recorded",
            fromStage: current.stage,
            toStage: plan.status === "pending_confirmation" && current.stage === "requirements"
              ? "execution"
              : current.stage,
            summary: factType === "plan_confirmation"
              ? `登记方案确认授权 ${authorization.authorizationKey}`
              : confirmsPlan
                ? `登记同修订验收通过后直接部署预授权 ${authorization.authorizationKey}`
                : `登记已确认方案的独立部署授权 ${authorization.authorizationKey}`,
            details: {
              authorizationKey: authorization.authorizationKey,
              planId: plan.id,
              scopeSha256
            }
          }, fixedActor, now);
        }
      });
      save();
      const rows = database.prepare(`
        SELECT * FROM admin_task_authorizations
        WHERE taskId = ? AND authorizationKey = ? ORDER BY id
      `).all(current.id, authorization.authorizationKey);
      return {
        authorizationKey: authorization.authorizationKey,
        authorization: taskAuthorizationGroup(database, current, authorization.authorizationKey, rows),
        task: readTaskWithCompletion(database, current.taskKey),
        plan: taskPlanFromRow(database.prepare("SELECT * FROM admin_task_plans WHERE id = ?").get(plan.id)),
        created: true
      };
    },
    async listTaskAuthorizations(taskKey, { authorizationKey = "" } = {}) {
      const database = requireDb();
      const task = taskFromKey(database, taskKey);
      if (!task) return null;
      const normalizedKey = String(authorizationKey || "").trim();
      const rows = normalizedKey
        ? database.prepare(`
            SELECT * FROM admin_task_authorizations
            WHERE taskId = ? AND authorizationKey = ? ORDER BY id
          `).all(task.id, normalizedKey)
        : database.prepare(`
            SELECT * FROM admin_task_authorizations WHERE taskId = ? ORDER BY id
          `).all(task.id);
      return rows.map(taskAuthorizationFromRow);
    },
    async getTaskAuthorization(taskKey, authorizationKey) {
      const database = requireDb();
      const task = taskFromKey(database, taskKey);
      if (!task) return null;
      const key = normalizeAuthorizationKey(authorizationKey);
      const rows = database.prepare(`
        SELECT * FROM admin_task_authorizations
        WHERE taskId = ? AND authorizationKey = ? ORDER BY id
      `).all(task.id, key);
      return rows.length ? taskAuthorizationGroup(database, task, key, rows) : null;
    },
    async listTaskHandoffs(taskKey, { limit = 200 } = {}) {
      const database = requireDb();
      const task = taskFromKey(database, taskKey);
      if (!task) return null;
      return database.prepare(`
        SELECT * FROM admin_task_handoffs
        WHERE taskId = ?
        ORDER BY id DESC
        LIMIT ?
      `).all(task.id, Math.max(1, Math.min(1000, Number(limit || 200)))).map(taskHandoffFromRow);
    },
    async appendTaskHandoff(taskKey, input, { actor = "admin", terminalReconciliation = null } = {}) {
      const database = requireDb();
      const normalizedKey = normalizeTaskKey(taskKey);
      const task = taskFromKey(database, normalizedKey);
      if (!task) throw taskNotFoundError();
      const idempotencyKey = normalizeIdempotencyKey(input?.idempotencyKey);
      const handoff = normalizeTaskHandoffInput(input);
      let handoffPlanId = findTaskHandoffPlanId(database, task);
      const reconciliation = normalizeTerminalHandoffReconciliation(terminalReconciliation);
      const existing = taskHandoffFromRow(database.prepare(`
        SELECT * FROM admin_task_handoffs WHERE taskId = ? AND idempotencyKey = ?
      `).get(task.id, idempotencyKey));
      if (existing) {
        if (taskHandoffFingerprint(existing) !== taskHandoffFingerprint({
          ...handoff,
          idempotencyKey,
          planId: existing.planId
        })) {
          throw taskPlanError("TASK_HANDOFF_CONFLICT", "Idempotency key already has different content");
        }
        return { item: existing, created: false };
      }
      const latestHandoff = taskHandoffFromRow(database.prepare(`
        SELECT * FROM admin_task_handoffs WHERE taskId = ? ORDER BY id DESC LIMIT 1
      `).get(task.id));
      if (reconciliation) assertTerminalHandoffReconciliation(task, latestHandoff, handoff, reconciliation);
      else assertTaskMutable(task);
      const now = new Date().toISOString();
      let handoffId = null;
      const save = database.transaction(() => {
        if (!handoffPlanId) {
          handoffPlanId = createTaskHandoffPlanAnchor(database, task, actor, now);
        }
        if (reconciliation) {
          const currentTask = taskFromKey(database, normalizedKey);
          const currentLatestHandoff = taskHandoffFromRow(database.prepare(`
            SELECT * FROM admin_task_handoffs WHERE taskId = ? ORDER BY id DESC LIMIT 1
          `).get(task.id));
          assertTerminalHandoffReconciliation(
            currentTask,
            currentLatestHandoff,
            handoff,
            reconciliation
          );
        }
        const result = database.prepare(`
          INSERT INTO admin_task_handoffs (
            taskId, planId, idempotencyKey, executionStatus, currentStep,
            completedStepsJson, nextAction, blockersJson, changedFilesJson,
            commitsJson, evidenceJson, candidate, rollbackPoint, baselineCommit,
            baselineCapturedAt, candidateCommit, candidateSha256, lastExecutor, recordedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          task.id,
          handoffPlanId,
          idempotencyKey,
          handoff.executionStatus,
          handoff.currentStep,
          JSON.stringify(handoff.completedSteps),
          handoff.nextAction,
          JSON.stringify(handoff.blockers),
          JSON.stringify(handoff.changedFiles),
          JSON.stringify(handoff.commits),
          JSON.stringify(handoff.evidence),
          handoff.candidate || null,
          handoff.rollbackPoint || null,
          handoff.baselineCommit || null,
          handoff.baselineCapturedAt || null,
          handoff.candidateCommit || null,
          handoff.candidateSha256 || null,
          String(actor || "admin").slice(0, 120),
          now
        );
        handoffId = Number(result.lastInsertRowid);
        insertTaskEvent(database, task.id, {
          eventType: "handoff_recorded",
          fromStage: task.stage,
          toStage: task.stage,
          summary: `记录执行交接：${handoff.nextAction}`.slice(0, 2000),
          details: {
            handoffId,
            planId: handoffPlanId,
            currentStep: handoff.currentStep,
            ...(reconciliation ? { terminalReconciliation: reconciliation } : {})
          }
        }, actor, now);
      });
      try {
        save();
      } catch (error) {
        if (!String(error?.message || "").includes("UNIQUE constraint failed")) throw error;
        const concurrent = taskHandoffFromRow(database.prepare(`
          SELECT * FROM admin_task_handoffs WHERE taskId = ? AND idempotencyKey = ?
        `).get(task.id, idempotencyKey));
        if (!concurrent || taskHandoffFingerprint(concurrent) !== taskHandoffFingerprint({
          ...handoff,
          idempotencyKey,
          planId: concurrent?.planId ?? handoffPlanId
        })) {
          throw taskPlanError("TASK_HANDOFF_CONFLICT", "Idempotency key already has different content");
        }
        return { item: concurrent, created: false };
      }
      return {
        item: taskHandoffFromRow(database.prepare("SELECT * FROM admin_task_handoffs WHERE id = ?").get(handoffId)),
        created: true
      };
    },
    async startTaskClaim(taskKey, input, { actor = "admin", actorContext = null } = {}) {
      const database = requireDb();
      const task = taskFromKey(database, normalizeTaskKey(taskKey));
      if (!task) throw taskNotFoundError();
      assertClaimTaskRevision(task, input?.taskRevision);
      const identity = normalizeClaimActor(actor, actorContext, input);
      const claimId = normalizeClaimId(input?.claimId);
      const expectedClaimVersion = normalizeExpectedClaimVersion(input?.expectedClaimVersion, { initial: true });
      if (expectedClaimVersion !== 0) throw taskClaimConflictError("A new claim must expect claimVersion 0");
      const files = normalizeClaimFiles(input?.files);
      const phase = normalizeClaimPhase(input?.phase || "working");
      const occurredAt = normalizeClaimOccurredAt(input?.occurredAt, nowProvider);
      const leaseExpiresAt = normalizeClaimLeaseExpiry(input, occurredAt);
      const recordedAt = nowProvider().toISOString();
      const status = Date.parse(leaseExpiresAt) <= Date.parse(recordedAt) ? "recovery_needed" : phase;
      const operation = () => {
        expireTaskClaims(database, recordedAt, actor);
        if (database.prepare("SELECT 1 FROM admin_task_claims WHERE claimId = ?").get(claimId)) {
          throw taskClaimConflictError("claimId is already assigned");
        }
        const conflicts = findTaskClaimFileConflicts(database, task, files);
        if (conflicts.length) throw taskClaimFileConflictError(conflicts);
        database.prepare(`
          INSERT INTO admin_task_claims (
            claimId, taskId, taskRevision, claimVersion, status, phase,
            executorUsername, deviceId, installationId, deviceName, branch,
            filesJson, threadRef, startedAt, lastHeartbeatAt, leaseExpiresAt,
            lastReceipt, reconciliationRef, takeoverReason, releasedAt,
            createdAt, updatedAt
          ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)
        `).run(
          claimId, task.id, task.revision, status, phase,
          identity.username, identity.deviceId, identity.installationId, identity.deviceName,
          normalizeClaimBranch(input?.branch), JSON.stringify(files), optionalClaimText(input?.threadRef, "threadRef", 300),
          occurredAt, occurredAt, leaseExpiresAt, optionalClaimText(input?.lastReceipt, "lastReceipt", 500),
          recordedAt, recordedAt
        );
        const claim = taskClaimFromRow(database.prepare("SELECT * FROM admin_task_claims WHERE claimId = ?").get(claimId), task);
        insertTaskClaimEvent(database, claim, {
          eventType: status === "recovery_needed" ? "claim.started_expired" : "claim.started",
          actor,
          occurredAt,
          recordedAt,
          details: { files, branch: claim.branch, leaseExpiresAt, delayedRegistration: status === "recovery_needed" }
        });
        return claim;
      };
      const claim = database.inTransaction ? operation() : database.transaction(operation)();
      return { claim, created: true };
    },
    async heartbeatTaskClaim(taskKey, input, { actor = "admin", actorContext = null } = {}) {
      const database = requireDb();
      const task = taskFromKey(database, normalizeTaskKey(taskKey));
      if (!task) throw taskNotFoundError();
      assertClaimTaskRevision(task, input?.taskRevision);
      const identity = normalizeClaimActor(actor, actorContext, input);
      const claimId = normalizeClaimId(input?.claimId);
      const expectedVersion = normalizeExpectedClaimVersion(input?.expectedClaimVersion);
      const occurredAt = normalizeClaimOccurredAt(input?.occurredAt, nowProvider);
      const leaseExpiresAt = normalizeClaimLeaseExpiry(input, occurredAt);
      const recordedAt = nowProvider().toISOString();
      const operation = () => {
        const current = taskClaimFromRow(database.prepare("SELECT * FROM admin_task_claims WHERE claimId = ? AND taskId = ?").get(claimId, task.id), task);
        if (!current) throw taskClaimNotFoundError();
        assertClaimOwner(current, identity);
        assertClaimVersion(current, expectedVersion);
        if (!CLAIM_LIVE_STATUSES.has(current.status)) {
          throw taskClaimStateError("Only an active claim can receive a heartbeat");
        }
        const phase = normalizeClaimPhase(input?.phase || current.phase);
        const status = Date.parse(leaseExpiresAt) <= Date.parse(recordedAt) ? "recovery_needed" : phase;
        const changed = database.prepare(`
          UPDATE admin_task_claims
          SET claimVersion = claimVersion + 1, status = ?, phase = ?, lastHeartbeatAt = ?,
              leaseExpiresAt = ?, lastReceipt = ?, updatedAt = ?
          WHERE claimId = ? AND taskId = ? AND claimVersion = ? AND status IN ('working','testing','ready_for_integration')
        `).run(status, phase, occurredAt, leaseExpiresAt,
          Object.hasOwn(input || {}, "lastReceipt") ? optionalClaimText(input.lastReceipt, "lastReceipt", 500) : current.lastReceipt,
          recordedAt, claimId, task.id, expectedVersion);
        if (!Number(changed.changes || 0)) throw taskClaimConflictError();
        const claim = taskClaimFromRow(database.prepare("SELECT * FROM admin_task_claims WHERE claimId = ?").get(claimId), task);
        insertTaskClaimEvent(database, claim, {
          eventType: status === "recovery_needed" ? "claim.heartbeat_expired" : "claim.heartbeat",
          actor, occurredAt, recordedAt,
          details: { leaseExpiresAt, delayedRegistration: status === "recovery_needed" }
        });
        return claim;
      };
      return { claim: database.inTransaction ? operation() : database.transaction(operation)() };
    },
    async releaseTaskClaim(taskKey, input, { actor = "admin", actorContext = null } = {}) {
      const database = requireDb();
      const task = taskFromKey(database, normalizeTaskKey(taskKey));
      if (!task) throw taskNotFoundError();
      assertClaimTaskRevision(task, input?.taskRevision);
      const identity = normalizeClaimActor(actor, actorContext, input);
      const claimId = normalizeClaimId(input?.claimId);
      const expectedVersion = normalizeExpectedClaimVersion(input?.expectedClaimVersion);
      const occurredAt = normalizeClaimOccurredAt(input?.occurredAt, nowProvider);
      const recordedAt = nowProvider().toISOString();
      const operation = () => {
        expireTaskClaims(database, recordedAt, actor);
        const current = taskClaimFromRow(database.prepare("SELECT * FROM admin_task_claims WHERE claimId = ? AND taskId = ?").get(claimId, task.id), task);
        if (!current) throw taskClaimNotFoundError();
        assertClaimOwner(current, identity);
        assertClaimVersion(current, expectedVersion);
        if (!CLAIM_OPEN_STATUSES.has(current.status)) throw taskClaimStateError("Claim is already closed");
        const changed = database.prepare(`
          UPDATE admin_task_claims
          SET claimVersion = claimVersion + 1, status = 'released', phase = ?, releasedAt = ?,
              lastReceipt = ?, reconciliationRef = ?, updatedAt = ?
          WHERE claimId = ? AND taskId = ? AND claimVersion = ? AND status NOT IN ('released','taken_over')
        `).run(current.phase, occurredAt,
          Object.hasOwn(input || {}, "lastReceipt") ? optionalClaimText(input.lastReceipt, "lastReceipt", 500) : current.lastReceipt,
          optionalClaimText(input?.reconciliationRef, "reconciliationRef", 500), recordedAt,
          claimId, task.id, expectedVersion);
        if (!Number(changed.changes || 0)) throw taskClaimConflictError();
        const claim = taskClaimFromRow(database.prepare("SELECT * FROM admin_task_claims WHERE claimId = ?").get(claimId), task);
        insertTaskClaimEvent(database, claim, {
          eventType: "claim.released", actor, occurredAt, recordedAt,
          details: { reason: optionalClaimText(input?.reason, "reason", 1000), reconciliationRef: claim.reconciliationRef }
        });
        return claim;
      };
      return { claim: database.inTransaction ? operation() : database.transaction(operation)() };
    },
    async takeoverTaskClaim(taskKey, input, { actor = "admin", actorContext = null } = {}) {
      const database = requireDb();
      const task = taskFromKey(database, normalizeTaskKey(taskKey));
      if (!task) throw taskNotFoundError();
      assertClaimTaskRevision(task, input?.taskRevision);
      const identity = normalizeClaimActor(actor, actorContext, input);
      const originalClaimId = normalizeClaimId(input?.originalClaimId);
      const newClaimId = normalizeClaimId(input?.newClaimId);
      if (newClaimId === originalClaimId) throw taskClaimConflictError("Takeover requires a new claimId");
      const expectedVersion = normalizeExpectedClaimVersion(input?.expectedClaimVersion);
      if (input?.noActiveWriteConfirmed !== true) throw taskClaimStateError("Explicit no-active-write confirmation is required");
      const reconciliationRef = boundedText(input?.reconciliationRef, "reconciliationRef", 500);
      const takeoverReason = boundedText(input?.reason, "reason", 1000);
      const occurredAt = normalizeClaimOccurredAt(input?.occurredAt, nowProvider);
      const leaseExpiresAt = normalizeClaimLeaseExpiry(input, occurredAt);
      const recordedAt = nowProvider().toISOString();
      const operation = () => {
        expireTaskClaims(database, recordedAt, actor);
        const original = taskClaimFromRow(database.prepare("SELECT * FROM admin_task_claims WHERE claimId = ? AND taskId = ?").get(originalClaimId, task.id), task);
        if (!original) throw taskClaimNotFoundError();
        assertClaimVersion(original, expectedVersion);
        if (original.status !== "recovery_needed") throw taskClaimStateError("Only recovery_needed claims can be taken over");
        if (database.prepare("SELECT 1 FROM admin_task_claims WHERE claimId = ?").get(newClaimId)) throw taskClaimConflictError("newClaimId is already assigned");
        const files = Object.hasOwn(input || {}, "files") ? normalizeClaimFiles(input.files) : original.files;
        const conflicts = findTaskClaimFileConflicts(database, task, files, { excludeClaimId: originalClaimId });
        if (conflicts.length) throw taskClaimFileConflictError(conflicts);
        const retired = database.prepare(`
          UPDATE admin_task_claims
          SET claimVersion = claimVersion + 1, status = 'taken_over', takeoverReason = ?,
              reconciliationRef = ?, releasedAt = ?, updatedAt = ?
          WHERE claimId = ? AND taskId = ? AND claimVersion = ? AND status = 'recovery_needed'
        `).run(takeoverReason, reconciliationRef, occurredAt, recordedAt, originalClaimId, task.id, expectedVersion);
        if (!Number(retired.changes || 0)) throw taskClaimConflictError();
        const phase = normalizeClaimPhase(input?.phase || original.phase || "working");
        const status = Date.parse(leaseExpiresAt) <= Date.parse(recordedAt) ? "recovery_needed" : phase;
        database.prepare(`
          INSERT INTO admin_task_claims (
            claimId, taskId, taskRevision, claimVersion, status, phase,
            executorUsername, deviceId, installationId, deviceName, branch,
            filesJson, threadRef, startedAt, lastHeartbeatAt, leaseExpiresAt,
            lastReceipt, reconciliationRef, takeoverReason, releasedAt, createdAt, updatedAt
          ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
        `).run(newClaimId, task.id, task.revision, status, phase,
          identity.username, identity.deviceId, identity.installationId, identity.deviceName,
          normalizeClaimBranch(input?.branch || original.branch), JSON.stringify(files),
          optionalClaimText(input?.threadRef, "threadRef", 300) || original.threadRef,
          occurredAt, occurredAt, leaseExpiresAt,
          optionalClaimText(input?.lastReceipt, "lastReceipt", 500) || original.lastReceipt,
          reconciliationRef, takeoverReason, recordedAt, recordedAt);
        const retiredClaim = taskClaimFromRow(database.prepare("SELECT * FROM admin_task_claims WHERE claimId = ?").get(originalClaimId), task);
        const claim = taskClaimFromRow(database.prepare("SELECT * FROM admin_task_claims WHERE claimId = ?").get(newClaimId), task);
        insertTaskClaimEvent(database, retiredClaim, {
          eventType: "claim.taken_over", actor, occurredAt, recordedAt,
          details: { newClaimId, reconciliationRef, reason: takeoverReason }
        });
        insertTaskClaimEvent(database, claim, {
          eventType: status === "recovery_needed" ? "claim.takeover_registered_expired" : "claim.takeover_started",
          actor, occurredAt, recordedAt,
          details: { originalClaimId, originalClaimVersion: expectedVersion, reconciliationRef, noActiveWriteConfirmed: true }
        });
        return { claim, previousClaim: retiredClaim };
      };
      return database.inTransaction ? operation() : database.transaction(operation)();
    },
    async getTaskClaim(taskKey, claimId = "") {
      const database = requireDb();
      const task = taskFromKey(database, normalizeTaskKey(taskKey));
      if (!task) return null;
      const recordedAt = nowProvider().toISOString();
      if (claimId) {
        const row = database.prepare("SELECT * FROM admin_task_claims WHERE taskId = ? AND claimId = ?").get(task.id, normalizeClaimId(claimId));
        return taskClaimFromRow(projectExpiredClaimRow(row, recordedAt), task);
      }
      return database.prepare(`
          SELECT * FROM admin_task_claims WHERE taskId = ?
          ORDER BY CASE WHEN status IN ('working','testing','ready_for_integration','recovery_needed') THEN 0 ELSE 1 END, updatedAt DESC, id DESC
        `).all(task.id).map((row) => taskClaimFromRow(projectExpiredClaimRow(row, recordedAt), task));
    },
    async listTaskClaims({ taskKey = "", projectKey = "", status = "", limit = 500 } = {}) {
      const database = requireDb();
      const recordedAt = nowProvider().toISOString();
      const where = [];
      const params = [];
      if (taskKey) { where.push("t.taskKey = ?"); params.push(normalizeTaskKey(taskKey)); }
      if (projectKey) { where.push("p.projectKey = ?"); params.push(String(projectKey).trim().toLowerCase()); }
      const activeOnly = String(status).trim().toLowerCase() === "active";
      let normalizedStatus = "";
      try {
        normalizedStatus = status && !activeOnly ? normalizeClaimStatus(status) : "";
      } catch (error) {
        if (error.code === "TASK_CLAIM_INVALID") {
          error.statusCode = 400;
          error.expose = true;
        }
        throw error;
      }
      if (activeOnly) {
        // Filter before LIMIT so finished history cannot hide active/recovery claims.
        where.push(`c.status IN (${[...CLAIM_OPEN_STATUSES].map(() => "?").join(",")})`);
        params.push(...CLAIM_OPEN_STATUSES);
      }
      const cappedLimit = Math.max(1, Math.min(1000, Number(limit || 500)));
      const rows = database.prepare(`
          SELECT c.*, t.taskKey, t.title AS taskTitle, p.projectKey
          FROM admin_task_claims c
          JOIN admin_tasks t ON t.id = c.taskId
          LEFT JOIN admin_task_projects p ON p.id = t.projectId
          ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
          ORDER BY c.updatedAt DESC, c.id DESC LIMIT ?
        `).all(...params, normalizedStatus ? 1000 : cappedLimit);
      return rows
        .map((row) => taskClaimFromJoinedRow(projectExpiredClaimRow(row, recordedAt)))
        .filter((claim) => !normalizedStatus || claim.status === normalizedStatus)
        .slice(0, cappedLimit);
    },
    async sweepExpiredTaskClaims({ actor = "system:lease" } = {}) {
      const database = requireDb();
      const recordedAt = nowProvider().toISOString();
      const operation = () => expireTaskClaims(database, recordedAt, actor);
      return { changed: database.inTransaction ? operation() : database.transaction(operation)(), recordedAt };
    },
    async latestTaskClaimEventId({ taskKey = "", projectKey = "" } = {}) {
      const where = [], params = [];
      if (taskKey) { where.push("t.taskKey = ?"); params.push(normalizeTaskKey(taskKey)); }
      if (projectKey) { where.push("p.projectKey = ?"); params.push(String(projectKey).trim().toLowerCase()); }
      return Number(requireDb().prepare(`SELECT MAX(e.id) AS id FROM admin_task_claim_events e
        JOIN admin_tasks t ON t.id = e.taskId
        LEFT JOIN admin_task_projects p ON p.id = t.projectId
        ${where.length ? "WHERE " + where.join(" AND ") : ""}`).get(...params)?.id || 0);
    },
    async listTaskClaimEvents({ afterId = 0, taskKey = "", projectKey = "", limit = 200 } = {}) {
      const database = requireDb();
      const where = ["e.id > ?"];
      const params = [Math.max(0, Number(afterId || 0))];
      if (taskKey) { where.push("t.taskKey = ?"); params.push(normalizeTaskKey(taskKey)); }
      if (projectKey) { where.push("p.projectKey = ?"); params.push(String(projectKey).trim().toLowerCase()); }
      return database.prepare(`
        SELECT e.*, t.taskKey, t.title AS taskTitle, p.projectKey
        FROM admin_task_claim_events e
        JOIN admin_tasks t ON t.id = e.taskId
        LEFT JOIN admin_task_projects p ON p.id = t.projectId
        WHERE ${where.join(" AND ")}
        ORDER BY e.id ASC LIMIT ?
      `).all(...params, Math.max(1, Math.min(1000, Number(limit || 200)))).map(taskClaimEventFromRow);
    },
    async recordTaskBranchLifecycle(taskKey, input, { actor = "admin" } = {}) {
      const database = requireDb();
      const task = taskFromKey(database, normalizeTaskKey(taskKey));
      if (!task) throw taskNotFoundError();
      assertClaimTaskRevision(task, input?.taskRevision);
      const normalized = normalizeTaskBranchLifecycleInput(input);
      const recordedAt = nowProvider().toISOString();
      const operation = () => {
        const row = database.prepare("SELECT * FROM admin_task_branch_lifecycles WHERE branchName = ?").get(normalized.branchName);
        const current = taskBranchLifecycleFromRow(row, task);
        if (current && current.taskKey !== task.taskKey) {
          throw taskPlanError("TASK_BRANCH_CONFLICT", "Branch is already bound to another task");
        }
        const expectedVersion = Number(input?.expectedLifecycleVersion ?? 0);
        if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || expectedVersion !== Number(current?.lifecycleVersion || 0)) {
          throw taskPlanError("TASK_BRANCH_CONFLICT", "Branch lifecycle version changed");
        }
        assertCanonicalTaskBranch(database, task, current, normalized);
        assertTaskBranchLifecycleTransition(current, normalized);
        const lifecycleVersion = expectedVersion + 1;
        if (!current) {
          database.prepare(`
            INSERT INTO admin_task_branch_lifecycles (
              branchName, taskId, taskRevision, lifecycleVersion, status, headSha,
              baseBranch, baseSha, integrationMode, worktreePath, dirty,
              activeClaimIdsJson, terminalTaskStatus, blockersJson, archiveRef,
              authorizationSha256, lastReceipt, createdAt, updatedAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            normalized.branchName, task.id, task.revision, lifecycleVersion, normalized.status,
            normalized.headSha, normalized.baseBranch, normalized.baseSha, normalized.integrationMode,
            normalized.worktreePath, normalized.dirty ? 1 : 0, JSON.stringify(normalized.activeClaimIds),
            normalized.terminalTaskStatus, JSON.stringify(normalized.blockers), normalized.archiveRef,
            normalized.authorizationSha256, normalized.lastReceipt, recordedAt, recordedAt
          );
        } else {
          database.prepare(`
            UPDATE admin_task_branch_lifecycles SET
              taskRevision = ?, lifecycleVersion = ?, status = ?, headSha = ?, baseBranch = ?,
              baseSha = ?, integrationMode = ?, worktreePath = ?, dirty = ?, activeClaimIdsJson = ?,
              terminalTaskStatus = ?, blockersJson = ?, archiveRef = ?, authorizationSha256 = ?,
              lastReceipt = ?, updatedAt = ? WHERE branchName = ? AND lifecycleVersion = ?
          `).run(
            task.revision, lifecycleVersion, normalized.status, normalized.headSha, normalized.baseBranch,
            normalized.baseSha, normalized.integrationMode, normalized.worktreePath, normalized.dirty ? 1 : 0,
            JSON.stringify(normalized.activeClaimIds), normalized.terminalTaskStatus, JSON.stringify(normalized.blockers),
            normalized.archiveRef, normalized.authorizationSha256, normalized.lastReceipt, recordedAt,
            normalized.branchName, expectedVersion
          );
        }
        const lifecycle = taskBranchLifecycleFromRow(
          database.prepare("SELECT * FROM admin_task_branch_lifecycles WHERE branchName = ?").get(normalized.branchName),
          task
        );
        insertTaskBranchLifecycleEvent(database, task.id, lifecycle, {
          eventType: `branch.${normalized.status}`,
          actor,
          occurredAt: normalized.occurredAt,
          recordedAt,
          details: normalized
        });
        return lifecycle;
      };
      return { lifecycle: database.inTransaction ? operation() : database.transaction(operation)() };
    },
    async getTaskBranchLifecycle(taskKey, branchName = "") {
      const database = requireDb();
      const task = taskFromKey(database, normalizeTaskKey(taskKey));
      if (!task) return null;
      if (branchName) {
        return taskBranchLifecycleFromRow(database.prepare(`
          SELECT * FROM admin_task_branch_lifecycles WHERE taskId = ? AND branchName = ?
        `).get(task.id, normalizeClaimBranch(branchName)), task);
      }
      return database.prepare(`
        SELECT * FROM admin_task_branch_lifecycles WHERE taskId = ? ORDER BY updatedAt DESC, id DESC
      `).all(task.id).map((row) => taskBranchLifecycleFromRow(row, task));
    },
    async listTaskBranchLifecycles({ taskKey = "", status = "", limit = 500 } = {}) {
      const database = requireDb();
      const where = [];
      const params = [];
      if (taskKey) { where.push("t.taskKey = ?"); params.push(normalizeTaskKey(taskKey)); }
      if (status) { where.push("b.status = ?"); params.push(normalizeTaskBranchLifecycleStatus(status)); }
      return database.prepare(`
        SELECT b.*, t.taskKey, t.title AS taskTitle, p.projectKey
        FROM admin_task_branch_lifecycles b
        JOIN admin_tasks t ON t.id = b.taskId
        LEFT JOIN admin_task_projects p ON p.id = t.projectId
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY b.updatedAt DESC, b.id DESC LIMIT ?
      `).all(...params, Math.max(1, Math.min(1000, Number(limit || 500))))
        .map((row) => taskBranchLifecycleFromRow(row));
    },
    async planTaskBranchArchive(taskKey, branchName) {
      const lifecycle = await this.getTaskBranchLifecycle(taskKey, branchName);
      if (!lifecycle) return null;
      const blockers = taskBranchArchiveBlockers(lifecycle);
      return {
        branchName: lifecycle.branchName,
        headSha: lifecycle.headSha,
        status: blockers.length ? "blocked" : "archive_ready",
        blockers,
        lifecycleVersion: lifecycle.lifecycleVersion,
        destructiveActionsAuthorized: false
      };
    },
    async listTaskBranchLifecycleEvents({ afterId = 0, taskKey = "", limit = 200 } = {}) {
      const database = requireDb();
      const where = ["e.id > ?"];
      const params = [Math.max(0, Number(afterId || 0))];
      if (taskKey) { where.push("t.taskKey = ?"); params.push(normalizeTaskKey(taskKey)); }
      return database.prepare(`
        SELECT e.*, t.taskKey, t.title AS taskTitle
        FROM admin_task_branch_lifecycle_events e JOIN admin_tasks t ON t.id = e.taskId
        WHERE ${where.join(" AND ")} ORDER BY e.id ASC LIMIT ?
      `).all(...params, Math.max(1, Math.min(1000, Number(limit || 200)))).map(taskBranchLifecycleEventFromRow);
    },
    async requestBranchGovernance(input, { actor = "admin" } = {}) {
      const database = requireDb();
      const task = taskFromKey(database, normalizeTaskKey(input?.taskKey));
      if (!task) throw taskNotFoundError();
      assertClaimTaskRevision(task, input?.taskRevision);
      const normalized = normalizeBranchGovernanceRequest(input);
      const recordedAt = nowProvider().toISOString();
      const operation = () => {
        const row = database.prepare("SELECT * FROM admin_branch_governance_requests WHERE eventKey = ?").get(normalized.eventKey);
        if (row) {
          const existing = branchGovernanceRequestFromRow(row, task);
          const fingerprint = branchGovernanceRequestFingerprint(existing);
          if (fingerprint !== branchGovernanceRequestFingerprint({ ...normalized, taskKey: task.taskKey, taskRevision: task.revision })) {
            throw taskPlanError("TASK_BRANCH_GOVERNANCE_CONFLICT", "eventKey is already bound to different governance evidence");
          }
          return { request: existing, created: false };
        }
        database.prepare(`
          INSERT INTO admin_branch_governance_requests (
            eventKey, taskId, taskRevision, requestVersion, repoKey, branchName, headSha,
            releaseKey, source, status, outcomeJson, createdAt, updatedAt
          ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, 'pending', '{}', ?, ?)
        `).run(
          normalized.eventKey, task.id, task.revision, normalized.repoKey, normalized.branchName,
          normalized.headSha, normalized.releaseKey, normalized.source, recordedAt, recordedAt
        );
        const request = branchGovernanceRequestFromRow(
          database.prepare("SELECT * FROM admin_branch_governance_requests WHERE eventKey = ?").get(normalized.eventKey),
          task
        );
        insertBranchGovernanceEvent(database, request, {
          eventType: "branch.governance.requested", actor, occurredAt: normalized.occurredAt,
          recordedAt, details: { source: normalized.source, releaseKey: normalized.releaseKey }
        });
        return { request, created: true };
      };
      return database.inTransaction ? operation() : database.transaction(operation)();
    },
    async acquireBranchGovernanceLease(input, { actor = "admin", actorContext = null } = {}) {
      const database = requireDb();
      const identity = normalizeClaimActor(actor, actorContext, input);
      const eventKey = normalizeGovernanceSafeId(input?.eventKey, "eventKey");
      const leaseId = normalizeGovernanceSafeId(input?.leaseId, "leaseId");
      const expectedVersion = normalizeGovernanceVersion(input?.expectedVersion);
      const occurredAt = normalizeClaimOccurredAt(input?.occurredAt, nowProvider);
      const leaseExpiresAt = normalizeClaimLeaseExpiry(input, occurredAt);
      const recordedAt = nowProvider().toISOString();
      const operation = () => {
        const current = branchGovernanceRequestFromRow(database.prepare(`
          SELECT g.*, t.taskKey, t.title AS taskTitle FROM admin_branch_governance_requests g
          JOIN admin_tasks t ON t.id = g.taskId WHERE g.eventKey = ?
        `).get(eventKey));
        if (!current) throw taskPlanError("TASK_BRANCH_GOVERNANCE_NOT_FOUND", "Governance request not found");
        if (current.requestVersion !== expectedVersion) throw taskPlanError("TASK_BRANCH_GOVERNANCE_CONFLICT", "Governance request version changed");
        if (["completed", "blocked", "audit_pending"].includes(current.status)) {
          throw taskPlanError("TASK_BRANCH_GOVERNANCE_STATE_INVALID", "Governance request is already terminal");
        }
        const liveLease = current.status === "leased" && Date.parse(current.leaseExpiresAt) > Date.parse(recordedAt);
        if (liveLease) throw taskPlanError("TASK_BRANCH_GOVERNANCE_LEASE_CONFLICT", "Governance request already has a live global lease");
        const nextVersion = expectedVersion + 1;
        const changed = database.prepare(`
          UPDATE admin_branch_governance_requests SET requestVersion = ?, status = 'leased', leaseId = ?,
            leaseOwnerDeviceId = ?, leaseOwnerInstallationId = ?, leaseExpiresAt = ?, updatedAt = ?
          WHERE eventKey = ? AND requestVersion = ?
        `).run(nextVersion, leaseId, identity.deviceId, identity.installationId, leaseExpiresAt, recordedAt, eventKey, expectedVersion);
        if (!Number(changed.changes || 0)) throw taskPlanError("TASK_BRANCH_GOVERNANCE_CONFLICT", "Governance lease was acquired concurrently");
        const request = branchGovernanceRequestFromRow(database.prepare("SELECT * FROM admin_branch_governance_requests WHERE eventKey = ?").get(eventKey));
        insertBranchGovernanceEvent(database, request, {
          eventType: current.status === "leased" ? "branch.governance.lease_recovered" : "branch.governance.lease_acquired",
          actor, occurredAt, recordedAt, details: { leaseId, leaseExpiresAt, deviceId: identity.deviceId }
        });
        return { request };
      };
      return database.inTransaction ? operation() : database.transaction(operation)();
    },
    async heartbeatBranchGovernanceLease(input, { actor = "admin", actorContext = null } = {}) {
      return mutateBranchGovernanceLease(requireDb(), input, {
        actor, actorContext, nowProvider, mode: "heartbeat"
      });
    },
    async releaseBranchGovernanceLease(input, { actor = "admin", actorContext = null } = {}) {
      return mutateBranchGovernanceLease(requireDb(), input, {
        actor, actorContext, nowProvider, mode: "release"
      });
    },
    async observeBranchGovernance(input, { actor = "admin", actorContext = null } = {}) {
      return observeBranchGovernanceLease(requireDb(), input, {
        actor, actorContext, nowProvider
      });
    },
    async completeBranchGovernance(input, { actor = "admin", actorContext = null } = {}) {
      return mutateBranchGovernanceLease(requireDb(), input, {
        actor, actorContext, nowProvider, mode: "complete"
      });
    },
    async recordBranchGovernanceEndpoint(input, { actor = "admin", actorContext = null } = {}) {
      return recordBranchGovernanceEndpoint(requireDb(), input, { actor, actorContext, nowProvider });
    },
    async getBranchGovernanceRequest(eventKey) {
      const database = requireDb();
      return branchGovernanceRequestFromRow(database.prepare(`
        SELECT g.*, t.taskKey, t.title AS taskTitle FROM admin_branch_governance_requests g
        JOIN admin_tasks t ON t.id = g.taskId WHERE g.eventKey = ?
      `).get(normalizeGovernanceSafeId(eventKey, "eventKey")));
    },
    async listBranchGovernanceRequests({ status = "", repoKey = "", limit = 500 } = {}) {
      const database = requireDb();
      const where = [];
      const params = [];
      if (status) { where.push("g.status = ?"); params.push(normalizeGovernanceStatus(status)); }
      if (repoKey) { where.push("g.repoKey = ?"); params.push(normalizeGovernanceRepoKey(repoKey)); }
      return database.prepare(`
        SELECT g.*, t.taskKey, t.title AS taskTitle FROM admin_branch_governance_requests g
        JOIN admin_tasks t ON t.id = g.taskId
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY g.id ASC LIMIT ?
      `).all(...params, Math.max(1, Math.min(1000, Number(limit || 500)))).map(branchGovernanceRequestFromRow);
    },
    async listBranchGovernanceEvents({ afterId = 0, limit = 200 } = {}) {
      return requireDb().prepare(`
        SELECT * FROM admin_branch_governance_events WHERE id > ? ORDER BY id ASC LIMIT ?
      `).all(Math.max(0, Number(afterId || 0)), Math.max(1, Math.min(1000, Number(limit || 200))))
        .map(branchGovernanceEventFromRow);
    },
    async getBranchGovernancePolicy() {
      return readBranchGovernancePolicy(requireDb());
    },
    async updateBranchGovernancePolicy(input, { actor = "owner" } = {}) {
      const database = requireDb();
      if (typeof input?.enabled !== "boolean" || typeof input?.killSwitch !== "boolean") {
        throw taskPlanError("TASK_BRANCH_GOVERNANCE_INVALID", "enabled and killSwitch must be booleans");
      }
      const updatedAt = nowProvider().toISOString();
      const save = database.transaction(() => {
        for (const [key, value] of [
          ["automaticBranchCleanupEnabled", input.enabled ? "1" : "0"],
          ["automaticBranchCleanupKillSwitch", input.killSwitch ? "1" : "0"]
        ]) {
          database.prepare(`
            INSERT INTO admin_task_settings (key, value, updatedAt) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt
          `).run(key, value, updatedAt);
        }
      });
      save();
      return { policy: readBranchGovernancePolicy(database), actor };
    },
    async pauseBranchGovernance(input, { actor = "owner" } = {}) {
      const database = requireDb();
      const eventKey = normalizeGovernanceSafeId(input?.eventKey, "eventKey");
      const expectedVersion = normalizeGovernanceVersion(input?.expectedVersion);
      if (typeof input?.paused !== "boolean") {
        throw taskPlanError("TASK_BRANCH_GOVERNANCE_INVALID", "paused must be a boolean");
      }
      const recordedAt = nowProvider().toISOString();
      const operation = () => {
        const changed = database.prepare(`
          UPDATE admin_branch_governance_requests
          SET requestVersion = requestVersion + 1, cleanupPaused = ?, status = 'pending',
            leaseId = NULL, leaseOwnerDeviceId = NULL, leaseOwnerInstallationId = NULL, leaseExpiresAt = NULL,
            updatedAt = ?
          WHERE eventKey = ? AND requestVersion = ? AND status IN ('pending', 'leased')
        `).run(input.paused ? 1 : 0, recordedAt, eventKey, expectedVersion);
        if (!Number(changed.changes || 0)) throw taskPlanError("TASK_BRANCH_GOVERNANCE_CONFLICT", "Governance request changed before pause update");
        const request = branchGovernanceRequestFromRow(database.prepare(`
          SELECT g.*, t.taskKey, t.title AS taskTitle FROM admin_branch_governance_requests g
          JOIN admin_tasks t ON t.id = g.taskId WHERE g.eventKey = ?
        `).get(eventKey));
        insertBranchGovernanceEvent(database, request, {
          eventType: input.paused ? "branch.governance.paused" : "branch.governance.resumed",
          actor, occurredAt: recordedAt, recordedAt, details: { cleanupPaused: input.paused }
        });
        return { request, actor };
      };
      return database.inTransaction ? operation() : database.transaction(operation)();
    },
    async getTaskExecutionPackage(taskKey) {
      const database = requireDb();
      const task = taskFromKey(database, taskKey);
      if (!task) return null;
      const confirmedPlan = task.activePlanId
        ? taskPlanFromRow(database.prepare("SELECT * FROM admin_task_plans WHERE id = ?").get(task.activePlanId))
        : null;
      const latestHandoff = taskHandoffFromRow(database.prepare(`
        SELECT * FROM admin_task_handoffs WHERE taskId = ? ORDER BY id DESC LIMIT 1
      `).get(task.id));
      const progress = latestHandoff?.executionStatus === "ready_for_release"
        && !database.prepare(`
          SELECT 1 FROM admin_task_release_closeouts WHERE handoffId = ? LIMIT 1
        `).get(latestHandoff.id)
        ? { ...latestHandoff, executionStatus: "ready_for_acceptance" }
        : latestHandoff;
      const events = database.prepare(`
        SELECT * FROM admin_task_events WHERE taskId = ? ORDER BY id DESC LIMIT 100
      `).all(task.id).map(taskEventFromRow);
      const implementationAuthorized = Boolean(
        confirmedPlan?.status === "confirmed"
        && task.planState === "confirmed"
        && !task.planBlocked
        && !task.blocked
      );
      const authorizationScopeSha256 = confirmedPlan
        ? taskAuthorizationScopeSha256(task, confirmedPlan)
        : null;
      const deploymentAuthorization = confirmedPlan
        ? effectiveDeploymentAuthorization(
            database,
            task,
            confirmedPlan,
            authorizationScopeSha256,
            latestQualifiedReleaseCandidate(database, task.taskKey)?.bindingSha256 || ""
          )
        : null;
      return {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        task: {
          taskKey: task.taskKey,
          namespace: task.namespace,
          aliases: taskAliases(database, task.id),
          title: task.title,
          module: task.module,
          stage: task.stage,
          status: task.status,
          priority: task.priority,
          riskLevel: task.riskLevel,
          versionCode: task.versionCode,
          dueAt: task.dueAt,
          plannedDeployAt: task.plannedDeployAt
        },
        requirement: {
          statement: task.requirement,
          scope: task.scope,
          outOfScope: task.outOfScope,
          acceptanceCriteria: task.acceptanceCriteria
        },
        confirmedPlan,
        progress: progress || {
          executionStatus: "not_started",
          currentStep: 0,
          completedSteps: [],
          nextAction: implementationAuthorized ? "按已确认方案开始实施" : "补齐并确认实施方案",
          blockers: implementationAuthorized ? [] : ["实施方案尚未确认"]
        },
        guardrails: {
          implementationAuthorized,
          deploymentAuthorized: Boolean(deploymentAuthorization),
          deploymentAuthorizationId: deploymentAuthorization?.id || null,
          deploymentAuthorizationKey: deploymentAuthorization?.authorizationKey || null,
          authorizationScopeSha256,
          paidCallsAuthorized: false,
          forbiddenActions: [
            "不得从自由文本推断实施或部署授权",
            "不得泄露密钥、Cookie、令牌或完整环境配置",
            "不得使用旧SQLite覆盖上线后用户数据",
            "不得执行未单独授权的真实付费调用"
          ]
        },
        verification: {
          implementationSummary: task.implementationSummary,
          localAcceptance: task.localAcceptance,
          productionValidation: task.productionValidation
        },
        release: {
          releaseKey: task.releaseKey,
          rollbackPlan: task.rollbackPlan,
          deployedAt: task.deployedAt
        },
        events
      };
    },
    async listTaskEvents(taskKey, { limit = 200 } = {}) {
      const database = requireDb();
      const task = taskFromKey(database, taskKey);
      if (!task) return null;
      return database.prepare(`
        SELECT * FROM admin_task_events
        WHERE taskId = ?
        ORDER BY id DESC
        LIMIT ?
      `).all(task.id, Math.max(1, Math.min(1000, Number(limit || 200)))).map(taskEventFromRow);
    },
    async beginTaskCommand({
      commandId,
      commandName,
      requestSha256,
      executionMode = "legacy",
      clientBinding = null,
      actor = "codex-taskctl",
      actorContext = null
    } = {}) {
      const database = requireDb();
      const normalized = normalizeTaskCommandIdentity({
        commandId,
        commandName,
        requestSha256,
        executionMode,
        clientBinding,
        actor,
        actorContext
      });
      const existing = taskCommandFromRow(database.prepare(`
        SELECT * FROM admin_task_commands WHERE commandId = ?
      `).get(normalized.commandId));
      if (existing) return resolveExistingTaskCommand(existing, normalized);
      const now = new Date().toISOString();
      const reserve = database.transaction(() => {
        const concurrent = taskCommandFromRow(database.prepare(`
          SELECT * FROM admin_task_commands WHERE commandId = ?
        `).get(normalized.commandId));
        if (concurrent) return resolveExistingTaskCommand(concurrent, normalized);
        database.prepare(`
          INSERT INTO admin_task_commands (
            commandId, commandName, requestSha256, executionMode,
            clientProtocolVersion, clientContentSha256, clientManifestSha256,
            clientInstallationId, clientManagedRulesProtocolVersion,
            status, resultJson, errorJson, actor, createdAt, completedAt
            , actorUsername, actorDeviceId, actorRole, transport
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?, ?, NULL, ?, ?, ?, ?)
        `).run(
          normalized.commandId,
          normalized.commandName,
          normalized.requestSha256,
          normalized.executionMode,
          normalized.clientBinding?.protocolVersion ?? null,
          normalized.clientBinding?.contentSha256 ?? null,
          normalized.clientBinding?.manifestSha256 ?? null,
          normalized.clientBinding?.installationId ?? null,
          normalized.clientBinding?.managedRulesProtocolVersion ?? null,
          normalized.actor,
          now,
          normalized.actorContext?.username ?? null,
          normalized.actorContext?.deviceId ?? null,
          normalized.actorContext?.role ?? null,
          normalized.actorContext?.transport ?? null
        );
        return {
          state: "reserved",
          command: taskCommandFromRow(database.prepare(`
            SELECT * FROM admin_task_commands WHERE commandId = ?
          `).get(normalized.commandId))
        };
      });
      try {
        return reserve();
      } catch (error) {
        if (!String(error?.message || "").includes("UNIQUE constraint failed")) throw error;
        const concurrent = taskCommandFromRow(database.prepare(`
          SELECT * FROM admin_task_commands WHERE commandId = ?
        `).get(normalized.commandId));
        if (!concurrent) throw error;
        return resolveExistingTaskCommand(concurrent, normalized);
      }
    },
    async completeTaskCommand(commandId, requestSha256, result) {
      return settleTaskCommand(requireDb(), {
        commandId,
        requestSha256,
        status: "completed",
        payload: result
      });
    },
    async failTaskCommand(commandId, requestSha256, error) {
      return settleTaskCommand(requireDb(), {
        commandId,
        requestSha256,
        status: "failed",
        payload: error
      });
    },
    async getTaskCommand(commandId) {
      const normalizedId = normalizeTaskCommandId(commandId);
      return taskCommandFromRow(requireDb().prepare(`
        SELECT * FROM admin_task_commands WHERE commandId = ?
      `).get(normalizedId));
    },
    async listTaskCommands({ limit = 200 } = {}) {
      return requireDb().prepare(`
        SELECT * FROM admin_task_commands
        ORDER BY createdAt DESC, commandId DESC
        LIMIT ?
      `).all(Math.max(1, Math.min(1000, Number(limit || 200)))).map(taskCommandFromRow);
    },
    async getTaskReleaseEvidenceByIdempotencyKey(idempotencyKey) {
      const key = String(idempotencyKey || "").trim();
      if (!/^[A-Za-z0-9._:-]{8,160}$/.test(key)) {
        throw taskPlanError("TASK_COMMAND_INVALID", "release evidence idempotencyKey is invalid");
      }
      return taskReleaseEvidenceFromRow(requireDb().prepare(`
        SELECT * FROM admin_task_release_preflights WHERE idempotency_key = ?
      `).get(key));
    },
    async runTaskCommandTransaction({ commandId, requestSha256 } = {}, execute) {
      const database = requireDb();
      if (typeof execute !== "function") {
        throw taskPlanError("TASK_COMMAND_INVALID", "task command transaction requires an executor");
      }
      const normalizedId = normalizeTaskCommandId(commandId);
      const normalizedHash = normalizeTaskCommandSha256(requestSha256);
      if (database.inTransaction) {
        throw taskPlanError("TASK_COMMAND_CONFLICT", "task command transaction is already active");
      }
      database.exec("BEGIN IMMEDIATE");
      try {
        const command = taskCommandFromRow(database.prepare(`
          SELECT * FROM admin_task_commands WHERE commandId = ?
        `).get(normalizedId));
        if (!command || command.requestSha256 !== normalizedHash) {
          throw taskPlanError("TASK_COMMAND_CONFLICT", "commandId content changed");
        }
        if (command.status !== "pending" || command.executionMode !== "atomic_v1") {
          throw taskPlanError("TASK_COMMAND_CONFLICT", "command is not an atomic pending command");
        }
        const response = await execute();
        settleTaskCommand(database, {
          commandId: normalizedId,
          requestSha256: normalizedHash,
          status: "completed",
          payload: response
        });
        database.exec("COMMIT");
        return response;
      } catch (error) {
        if (database.inTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
    async updateTask(taskKey, input, { actor = "admin", revision } = {}) {
      const database = requireDb();
      const normalizedKey = normalizeTaskKey(taskKey);
      const current = taskFromKey(database, normalizedKey);
      if (!current) throw taskNotFoundError();
      assertTaskMutable(current);
      const expectedRevision = Number(revision);
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== current.revision) {
        throw taskConflictError();
      }
      const patch = normalizeTaskUpdateInput(input);
      const columns = taskUpdateColumns(patch);
      if (Object.hasOwn(patch, "projectKey")) {
        const project = resolveTaskProject(database, patch.projectKey, current.namespace);
        columns.push({ field: "projectKey", column: "projectId", value: project.id });
      }
      if (!columns.length) return readTaskWithCompletion(database, normalizedKey);
      const now = new Date().toISOString();
      const save = database.transaction(() => {
        const assignments = columns.map(({ column }) => `${column} = ?`).join(", ");
        const values = columns.map(({ value }) => value);
        const result = database.prepare(`
          UPDATE admin_tasks
          SET ${assignments}, updatedAt = ?, revision = revision + 1
          WHERE taskKey = ? AND revision = ?
        `).run(...values, now, current.taskKey, expectedRevision);
        if (!Number(result.changes || 0)) throw taskConflictError();
        insertTaskEvent(database, current.id, {
          eventType: "updated",
          fromStage: current.stage,
          toStage: current.stage,
          summary: `更新任务字段：${columns.map(({ field }) => field).join("、")}`,
          details: { fields: columns.map(({ field }) => field) }
        }, actor, now);
      });
      save();
      return readTaskWithCompletion(database, normalizedKey);
    },
    async transitionTask(taskKey, action, payload = {}, { actor = "admin", revision } = {}) {
      const database = requireDb();
      const normalizedKey = normalizeTaskKey(taskKey);
      const current = taskFromKey(database, normalizedKey);
      if (!current) throw taskNotFoundError();
      const expectedRevision = Number(revision);
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== current.revision) {
        throw taskConflictError();
      }
      const latestHandoff = latestTaskHandoffForActivePlan(database, current);
      const planned = planTaskTransition(current, action, payload, {
        planEnforcementEnabled: taskPlanEnforcementEnabled(database),
        latestHandoffExecutionStatus: latestHandoff?.executionStatus || "",
        restartExecutionOnResume: action === "resume"
          && current.stage === "release"
          && current.status === "deploying"
          && current.blocked
          && taskHasConfirmedPlanAfterLatestBlock(database, current.id)
          && !taskHasAcceptanceAfterLatestPlanConfirmation(database, current.id)
      });
      if (action === "complete_local_task") {
        return recordLocalUpdate(database, {
          taskKey: current.taskKey,
          ...(payload.localUpdate || {})
        }, { actor, revision: expectedRevision }).task;
      }
      if (action === "complete_no_release") {
        return recordNonreleaseCompletion(database, {
          taskKey: current.taskKey,
          ...(payload.completion || {})
        }, { actor, revision: expectedRevision }).task;
      }
      const columns = taskTransitionColumns(planned.patch);
      const now = new Date().toISOString();
      const save = database.transaction(() => {
        const assignments = columns.map(({ column }) => `${column} = ?`).join(", ");
        const values = columns.map(({ value }) => value);
        const result = database.prepare(`
          UPDATE admin_tasks
          SET ${assignments}, updatedAt = ?, revision = revision + 1
          WHERE taskKey = ? AND revision = ?
        `).run(...values, now, current.taskKey, expectedRevision);
        if (!Number(result.changes || 0)) throw taskConflictError();
        insertTaskEvent(database, current.id, planned.event, actor, now);
      });
      save();
      return readTaskWithCompletion(database, normalizedKey);
    },
    async taskPolicy() {
      return {
        releaseEnforcementEnabled: taskReleaseEnforcementEnabled(requireDb()),
        planEnforcementEnabled: taskPlanEnforcementEnabled(requireDb())
      };
    },
    async setTaskPlanEnforcement(enabled, { actor = "deployment" } = {}) {
      const database = requireDb();
      const now = new Date().toISOString();
      database.prepare(`
        INSERT INTO admin_task_settings (key, value, updatedAt)
        VALUES ('planEnforcementEnabled', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt
      `).run(enabled ? "1" : "0", now);
      return { enabled: Boolean(enabled), actor, updatedAt: now };
    },
    async setTaskReleaseEnforcement(enabled, { actor = "deployment" } = {}) {
      const database = requireDb();
      const now = new Date().toISOString();
      database.prepare(`
        INSERT INTO admin_task_settings (key, value, updatedAt)
        VALUES ('releaseEnforcementEnabled', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt
      `).run(enabled ? "1" : "0", now);
      return { enabled: Boolean(enabled), actor, updatedAt: now };
    },
    async cleanup({ retentionDays = 30 } = {}) {
      const cutoff = new Date(Date.now() - Math.max(1, Number(retentionDays || 30)) * 24 * 60 * 60 * 1000).toISOString();
      requireDb().prepare("DELETE FROM monitor_runs WHERE finishedAt < ?").run(cutoff);
      requireDb().prepare("DELETE FROM monitor_alerts WHERE status = 'resolved' AND lastSeenAt < ?").run(cutoff);
    },
    close() {
      try {
        db?.close();
      } catch (error) {
        logger.warn?.(`Failed to close monitor store: ${error.message}`);
      } finally {
        db = null;
      }
    }
  };
}

function runFromRow(db, row, {summaryOnly=false} = {}) {
  const checks = summaryOnly ? undefined : db.prepare("SELECT * FROM monitor_checks WHERE runId = ? ORDER BY id").all(row.id).map(checkFromRow);
  return {
    id: row.id,
    status: row.status,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    summary: parseJson(row.summaryJson) || {},
    ...(summaryOnly?{}:{checks})
  };
}

function checkFromRow(row) {
  return {
    id: row.id,
    runId: row.runId,
    name: row.name,
    status: row.status,
    severity: row.severity,
    message: row.message,
    details: parseJson(row.detailsJson)
  };
}

function alertFromRow(row) {
  return {
    key: row.key,
    name: row.name,
    severity: row.severity,
    status: row.status,
    message: row.message,
    details: parseJson(row.detailsJson),
    openedAt: row.openedAt,
    lastSeenAt: row.lastSeenAt,
    resolvedAt: row.resolvedAt,
    acknowledgedAt: row.acknowledgedAt,
    failureCount: Number(row.failureCount || 0),
    notified: Boolean(row.notified)
  };
}

function releaseFromRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    releaseKey: row.releaseKey,
    version: row.version,
    title: row.title,
    summary: row.summary,
    details: parseJson(row.detailsJson) || [],
    commitSha: row.commitSha || null,
    manifestSha256: row.manifestSha256 || null,
    deployedAt: row.deployedAt,
    recordedAt: row.recordedAt,
    actor: row.actor,
    taskKey: row.taskKey || row.inferredTaskKey || null,
    taskKeySource: row.taskKey ? "direct" : (row.inferredTaskKey ? "release_key" : "none")
  };
}

function normalizeReleaseEntry(entry = {}) {
  const releaseKey = boundedText(entry.releaseKey, "releaseKey", 160);
  if (!/^[A-Za-z0-9._:-]+$/.test(releaseKey)) {
    throw new Error("Release key contains unsupported characters");
  }
  const deployedAt = normalizeIsoDate(entry.deployedAt, "deployedAt");
  const recordedAt = normalizeIsoDate(entry.recordedAt || new Date().toISOString(), "recordedAt");
  const details = Array.isArray(entry.details)
    ? entry.details.slice(0, 100).map((item) => chineseReleaseText(
      visibleReleaseText(boundedText(item, "detail", 600), "detail"),
      "detail"
    ))
    : [];
  return {
    releaseKey,
    version: boundedText(entry.version, "version", 120),
    title: chineseReleaseText(
      visibleReleaseText(boundedText(entry.title, "title", 200), "title"),
      "title"
    ),
    summary: chineseReleaseText(
      visibleReleaseText(boundedText(entry.summary, "summary", 4000), "summary"),
      "summary"
    ),
    details,
    commitSha: optionalHash(entry.commitSha, "commitSha"),
    manifestSha256: optionalHash(entry.manifestSha256, "manifestSha256"),
    deployedAt,
    recordedAt,
    actor: boundedText(entry.actor || "deployment", "actor", 120),
    taskKey: optionalTaskKey(entry.taskKey)
  };
}

function visibleReleaseText(value, name) {
  const text = String(value || "");
  if (text.includes("\uFFFD") || /\?{3,}/.test(text)) {
    throw new Error(`${name} contains damaged text encoding`);
  }
  return text;
}

function chineseReleaseText(value, name) {
  const text = String(value || "");
  if (!/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u.test(text)) {
    throw new Error(`${name} 必须包含中文说明`);
  }
  return text;
}

function releaseFingerprint(entry) {
  return JSON.stringify({
    releaseKey: entry.releaseKey,
    version: entry.version,
    title: entry.title,
    summary: entry.summary,
    details: entry.details,
    commitSha: entry.commitSha || null,
    manifestSha256: entry.manifestSha256 || null,
    deployedAt: entry.deployedAt,
    actor: entry.actor,
    taskKey: entry.taskKey || null
  });
}

function recordLocalUpdate(database, entry = {}, { actor = "admin", revision } = {}) {
  const taskKey = normalizeTaskKey(entry.taskKey);
  const current = taskFromKey(database, taskKey);
  if (!current) throw taskNotFoundError();
  const expectedRevision = Number(revision);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== current.revision) {
    throw taskConflictError();
  }
  const existingRow = database
    .prepare("SELECT * FROM local_update_entries WHERE taskId = ? OR taskKey = ?")
    .get(current.id, current.taskKey);
  const existing = localUpdateFromRow(existingRow);
  const normalized = normalizeLocalUpdateEntry(database, current, entry, {
    actor,
    existing
  });
  if (existing) {
    if (localUpdateFingerprint(existing) !== localUpdateFingerprint(normalized)) {
      throw taskPlanError(
        "LOCAL_UPDATE_CONFLICT",
        `LOCAL task already has a different update record: ${current.taskKey}`
      );
    }
    return {
      entry: existing,
      task: readTaskWithCompletion(database, current.taskKey),
      created: false
    };
  }

  planTaskTransition(current, "complete_local_task", {
    comment: `本地验收通过并登记永久本地更新 ${normalized.updateKey}`
  }, {
    planEnforcementEnabled: true
  });

  const save = database.transaction(() => {
    insertLocalUpdateRecord(database, normalized);
    const updated = database.prepare(`
      UPDATE admin_tasks
      SET status = 'local_completed', updatedAt = ?, revision = revision + 1
      WHERE id = ? AND revision = ?
    `).run(normalized.recordedAt, current.id, expectedRevision);
    if (!Number(updated.changes || 0)) throw taskConflictError();
    insertTaskEvent(database, current.id, {
      eventType: "local_update_recorded",
      fromStage: current.stage,
      toStage: current.stage,
      summary: `本地验收通过并登记永久本地更新 ${normalized.updateKey}`,
      details: {
        updateKey: normalized.updateKey,
        planRevision: normalized.planRevision,
        planSha256: normalized.planSha256,
        changedFiles: normalized.changedFiles.length
      }
    }, normalized.actor, normalized.recordedAt);
  });
  try {
    save();
  } catch (error) {
    if (!String(error?.message || "").includes("UNIQUE constraint failed")) throw error;
    const concurrent = localUpdateFromRow(database
      .prepare("SELECT * FROM local_update_entries WHERE taskId = ? OR taskKey = ?")
      .get(current.id, current.taskKey));
    if (!concurrent || localUpdateFingerprint(concurrent) !== localUpdateFingerprint(normalized)) {
      throw error;
    }
    return {
      entry: concurrent,
      task: readTaskWithCompletion(database, current.taskKey),
      created: false
    };
  }
  return {
    entry: localUpdateFromRow(database
      .prepare("SELECT * FROM local_update_entries WHERE taskId = ?")
      .get(current.id)),
    task: readTaskWithCompletion(database, current.taskKey),
    created: true
  };
}

function recordNonreleaseCompletion(database, entry = {}, { actor = "admin", revision } = {}) {
  const taskKey = normalizeTaskKey(entry.taskKey);
  const current = taskFromKey(database, taskKey);
  if (!current) throw taskNotFoundError();
  const expectedRevision = Number(revision);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== current.revision) throw taskConflictError();
  const existing = nonreleaseCompletionFromRow(database.prepare(
    "SELECT * FROM nonrelease_completion_entries WHERE taskId = ? OR taskKey = ?"
  ).get(current.id, current.taskKey));
  const normalized = normalizeNonreleaseCompletion(database, current, entry, { actor, existing });
  if (existing) {
    if (nonreleaseCompletionFingerprint(existing) !== nonreleaseCompletionFingerprint(normalized)) {
      throw taskPlanError("TASK_NO_RELEASE_COMPLETION_CONFLICT", "Task already has a different no-release completion record");
    }
    return { entry: existing, task: readTaskWithCompletion(database, current.taskKey), created: false };
  }
  planTaskTransition(current, "complete_no_release", {}, { planEnforcementEnabled: true });
  const save = database.transaction(() => {
    database.prepare(`
      INSERT INTO nonrelease_completion_entries (
        completionKey, taskId, taskKey, title, summary, detailsJson,
        planRevision, planSha256, acceptanceJson, completedAt, recordedAt, actor
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      normalized.completionKey, normalized.taskId, normalized.taskKey,
      normalized.title, normalized.summary, JSON.stringify(normalized.details),
      normalized.planRevision, normalized.planSha256, JSON.stringify(normalized.acceptance),
      normalized.completedAt, normalized.recordedAt, normalized.actor
    );
    const updated = database.prepare(`
      UPDATE admin_tasks SET status = 'completed_no_release', updatedAt = ?, revision = revision + 1
      WHERE id = ? AND revision = ?
    `).run(normalized.recordedAt, current.id, expectedRevision);
    if (!Number(updated.changes || 0)) throw taskConflictError();
    insertTaskEvent(database, current.id, {
      eventType: "nonrelease_completion_recorded",
      fromStage: current.stage,
      toStage: current.stage,
      summary: `本地验收通过并登记无需上线任务完成 ${normalized.completionKey}`,
      details: { completionKey: normalized.completionKey, planRevision: normalized.planRevision, planSha256: normalized.planSha256 }
    }, normalized.actor, normalized.recordedAt);
  });
  save();
  return {
    entry: nonreleaseCompletionFromRow(database.prepare(
      "SELECT * FROM nonrelease_completion_entries WHERE taskId = ?"
    ).get(current.id)),
    task: readTaskWithCompletion(database, current.taskKey),
    created: true
  };
}

function normalizeNonreleaseCompletion(database, task, entry, { actor, existing = null } = {}) {
  if (task.namespace !== "HM") throw taskPlanError("TASK_NO_RELEASE_COMPLETION_INVALID", "Only HM tasks can complete without release");
  if (task.releaseKey || database.prepare("SELECT 1 FROM release_log_entries WHERE taskKey = ? LIMIT 1").get(task.taskKey)) {
    throw taskPlanError("TASK_NO_RELEASE_COMPLETION_INVALID", "Task already has production release evidence");
  }
  const openClaims = Number(database.prepare(`
    SELECT COUNT(*) AS count FROM admin_task_claims
    WHERE taskId = ? AND status IN ('working','testing','ready_for_integration','recovery_needed')
  `).get(task.id)?.count || 0);
  if (openClaims) throw taskPlanError("TASK_CLAIMS_ACTIVE", "All active and recovery-needed claims must be released before completion");
  const plan = task.activePlanId
    ? taskPlanFromRow(database.prepare("SELECT * FROM admin_task_plans WHERE id = ?").get(task.activePlanId))
    : null;
  if (!plan || plan.status !== "confirmed") throw taskPlanError("TASK_PLAN_REQUIRED", "Confirmed task plan is required");
  const planRevision = Number(entry.planRevision ?? existing?.planRevision);
  const planSha256 = String(entry.planSha256 || existing?.planSha256 || "").trim().toLowerCase();
  if (planRevision !== plan.revision || planSha256 !== String(plan.sourceDocumentSha256 || "").toLowerCase()) {
    throw taskPlanError("TASK_PLAN_SHA_MISMATCH", "Completion must bind the active confirmed plan revision and SHA-256");
  }
  const handoff = latestTaskHandoffForActivePlan(database, task);
  if (!handoff || handoff.executionStatus === "blocked" || handoff.blockers?.length) {
    throw taskPlanError("TASK_HANDOFF_BLOCKED", "Latest active-plan handoff must be present and unblocked");
  }
  const acceptance = task.localAcceptance || {};
  if (acceptance.status !== "passed" || !acceptance.checks?.length || !acceptance.summary) {
    throw taskPlanError("TASK_LOCAL_ACCEPTANCE_REQUIRED", "Passed local acceptance with checks and summary is required");
  }
  if (!task.implementationSummary || !task.rollbackPlan) {
    throw taskPlanError("TASK_NO_RELEASE_COMPLETION_INCOMPLETE", "Implementation summary and rollback plan are required");
  }
  const completionKey = boundedText(entry.completionKey || existing?.completionKey || `task:${task.taskKey}`, "completionKey", 180);
  if (!/^[A-Za-z0-9._:-]+$/.test(completionKey)) throw taskPlanError("TASK_NO_RELEASE_COMPLETION_INVALID", "completionKey contains unsupported characters");
  const completedAt = normalizeIsoDate(entry.completedAt || existing?.completedAt || new Date().toISOString(), "completedAt");
  if (plan.confirmedAt && Date.parse(completedAt) < Date.parse(plan.confirmedAt)) {
    throw taskPlanError("TASK_NO_RELEASE_COMPLETION_INVALID", "Completion cannot predate plan confirmation");
  }
  const details = normalizeUpdateStringArray(entry.details ?? existing?.details ?? acceptance.checks, "details", {
    maxItems: 100, maxLength: 1000, chinese: true
  });
  if (!details.length) throw taskPlanError("TASK_NO_RELEASE_COMPLETION_INCOMPLETE", "Completion details are required");
  return {
    completionKey, taskId: task.id, taskKey: task.taskKey,
    title: chineseReleaseText(visibleReleaseText(boundedText(entry.title || existing?.title || task.title, "title", 200), "title"), "title"),
    summary: chineseReleaseText(visibleReleaseText(boundedText(entry.summary || existing?.summary || task.implementationSummary, "summary", 4000), "summary"), "summary"),
    details, planRevision, planSha256,
    acceptance: { status: acceptance.status, checks: acceptance.checks, summary: acceptance.summary },
    completedAt,
    recordedAt: normalizeIsoDate(entry.recordedAt || existing?.recordedAt || new Date().toISOString(), "recordedAt"),
    actor: boundedText(entry.actor || existing?.actor || actor || "admin", "actor", 120)
  };
}

function nonreleaseCompletionFromRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id), completionKey: row.completionKey, taskId: Number(row.taskId), taskKey: row.taskKey,
    title: row.title, summary: row.summary, details: parseJson(row.detailsJson) || [],
    planRevision: Number(row.planRevision), planSha256: row.planSha256,
    acceptance: parseJson(row.acceptanceJson) || {}, completedAt: row.completedAt,
    recordedAt: row.recordedAt, actor: row.actor
  };
}

function nonreleaseCompletionFingerprint(entry) {
  return JSON.stringify({
    completionKey: entry.completionKey, taskKey: entry.taskKey, title: entry.title,
    summary: entry.summary, details: entry.details, planRevision: Number(entry.planRevision),
    planSha256: String(entry.planSha256 || "").toLowerCase(), acceptance: entry.acceptance,
    completedAt: entry.completedAt, actor: entry.actor
  });
}

function migrateLegacyLocalUpdateRecords(database, {
  apply = false,
  actor = "migration"
} = {}) {
  const rows = database.prepare(`
    SELECT tasks.*
    FROM admin_tasks tasks
    LEFT JOIN local_update_entries updates ON updates.taskId = tasks.id
    WHERE tasks.taskKey LIKE 'LOCAL-%'
      AND tasks.status = 'local_completed'
      AND updates.id IS NULL
    ORDER BY tasks.id ASC
  `).all();
  const inspectedAt = new Date().toISOString();
  const items = rows.map((row) => {
    const task = taskFromRow(row);
    const plan = task.activePlanId
      ? taskPlanFromRow(database.prepare(
        "SELECT * FROM admin_task_plans WHERE id = ? AND taskId = ?"
      ).get(task.activePlanId, task.id))
      : null;
    const handoff = taskHandoffFromRow(database.prepare(`
      SELECT * FROM admin_task_handoffs
      WHERE taskId = ? AND planId = ?
      ORDER BY id DESC LIMIT 1
    `).get(task.id, task.activePlanId || 0));
    const completion = database.prepare(`
      SELECT recordedAt
      FROM admin_task_events
      WHERE taskId = ? AND eventType = 'complete_local_task'
      ORDER BY id DESC LIMIT 1
    `).get(task.id);
    const reasons = [];
    if (!plan || plan.status !== "confirmed") reasons.push("confirmed_plan_missing");
    if (task.localAcceptance?.status !== "passed") reasons.push("local_acceptance_not_passed");
    if (!task.localAcceptance?.summary || !task.localAcceptance?.checks?.length) {
      reasons.push("local_acceptance_evidence_incomplete");
    }
    if (!task.implementationSummary) reasons.push("implementation_summary_missing");
    if (!handoff?.changedFiles?.length) reasons.push("changed_files_evidence_missing");
    if (!completion?.recordedAt) reasons.push("completion_event_missing");
    return {
      task,
      plan,
      handoff,
      completion,
      reasons,
      eligible: reasons.length === 0
    };
  });

  const applied = [];
  if (apply) {
    const save = database.transaction(() => {
      for (const item of items) {
        if (!item.eligible) continue;
        const normalized = normalizeLocalUpdateEntry(database, item.task, {
          taskKey: item.task.taskKey,
          updateKey: `legacy-local:${item.task.taskKey}`,
          completedAt: item.completion.recordedAt,
          recordedAt: inspectedAt,
          actor
        }, { actor });
        insertLocalUpdateRecord(database, normalized);
        insertTaskEvent(database, item.task.id, {
          eventType: "legacy_local_update_migrated",
          fromStage: item.task.stage,
          toStage: item.task.stage,
          summary: `依据完整历史证据补记永久本地更新 ${normalized.updateKey}`,
          details: {
            updateKey: normalized.updateKey,
            planRevision: normalized.planRevision,
            planSha256: normalized.planSha256
          }
        }, actor, inspectedAt);
        applied.push(normalized.updateKey);
      }
    });
    save();
  }

  return {
    ok: true,
    mode: apply ? "apply" : "dry_run",
    inspectedAt,
    inspected: items.length,
    eligible: items.filter((item) => item.eligible).length,
    excluded: items.filter((item) => !item.eligible).length,
    applied,
    items: items.map((item) => ({
      taskKey: item.task.taskKey,
      title: item.task.title,
      eligible: item.eligible,
      reasons: item.reasons,
      planRevision: item.plan?.revision || null,
      planSha256: item.plan?.sourceDocumentSha256 || null,
      completedAt: item.completion?.recordedAt || null,
      changedFiles: item.handoff?.changedFiles || []
    }))
  };
}

function insertLocalUpdateRecord(database, normalized) {
  database.prepare(`
    INSERT INTO local_update_entries (
      updateKey, taskId, taskKey, title, summary, detailsJson,
      planRevision, planSha256, acceptanceJson, changedFilesJson,
      verificationJson, completedAt, recordedAt, actor
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    normalized.updateKey,
    normalized.taskId,
    normalized.taskKey,
    normalized.title,
    normalized.summary,
    JSON.stringify(normalized.details),
    normalized.planRevision,
    normalized.planSha256,
    JSON.stringify(normalized.acceptance),
    JSON.stringify(normalized.changedFiles),
    JSON.stringify(normalized.verification),
    normalized.completedAt,
    normalized.recordedAt,
    normalized.actor
  );
}

function normalizeLocalUpdateEntry(database, task, entry, { actor, existing = null } = {}) {
  const plan = task.activePlanId
    ? taskPlanFromRow(database.prepare("SELECT * FROM admin_task_plans WHERE id = ?").get(task.activePlanId))
    : null;
  if (!plan || plan.status !== "confirmed") {
    throw taskPlanError("TASK_PLAN_REQUIRED", "Confirmed task plan is required");
  }
  if (!/^[a-f0-9]{64}$/i.test(String(plan.sourceDocumentSha256 || ""))) {
    throw taskPlanError("TASK_PLAN_SHA_INVALID", "Confirmed task plan requires a 64-character SHA-256");
  }
  const latestHandoff = taskHandoffFromRow(database.prepare(`
    SELECT * FROM admin_task_handoffs WHERE taskId = ? ORDER BY id DESC LIMIT 1
  `).get(task.id));
  const acceptance = task.localAcceptance || {};
  const details = normalizeUpdateStringArray(
    entry.details ?? existing?.details ?? acceptance.checks,
    "details",
    { maxItems: 100, maxLength: 600, chinese: true }
  );
  if (!details.length) {
    throw taskPlanError("LOCAL_UPDATE_INCOMPLETE", "Local update details are required");
  }
  const changedFiles = normalizeUpdateStringArray(
    entry.changedFiles ?? existing?.changedFiles ?? latestHandoff?.changedFiles,
    "changedFiles",
    { maxItems: 500, maxLength: 1000 }
  );
  if (!changedFiles.length) {
    throw taskPlanError("LOCAL_UPDATE_INCOMPLETE", "Local update changedFiles are required");
  }
  const requestedVerification = entry.verification ?? existing?.verification ?? {};
  const verification = {
    status: boundedText(
      requestedVerification.status || acceptance.status,
      "verification.status",
      40
    ),
    checks: normalizeUpdateStringArray(
      requestedVerification.checks ?? acceptance.checks,
      "verification.checks",
      { maxItems: 200, maxLength: 1000 }
    ),
    summary: boundedText(
      requestedVerification.summary || acceptance.summary,
      "verification.summary",
      4000
    )
  };
  if (
    verification.status !== "passed"
    || !verification.checks.length
    || !verification.summary
  ) {
    throw taskPlanError(
      "LOCAL_UPDATE_INCOMPLETE",
      "Local update verification must be passed and include checks and summary"
    );
  }
  const updateKey = boundedText(
    entry.updateKey || existing?.updateKey || `local:${task.taskKey}`,
    "updateKey",
    160
  );
  if (!/^[A-Za-z0-9._:-]+$/.test(updateKey)) {
    throw taskPlanError("LOCAL_UPDATE_INVALID", "updateKey contains unsupported characters");
  }
  const completedAt = normalizeIsoDate(
    entry.completedAt || existing?.completedAt || new Date().toISOString(),
    "completedAt"
  );
  if (
    plan.confirmedAt
    && Date.parse(completedAt) < Date.parse(plan.confirmedAt)
  ) {
    throw taskPlanError(
      "LOCAL_UPDATE_INVALID",
      "Local update completion cannot predate plan confirmation"
    );
  }
  if (Date.parse(completedAt) > Date.now() + 5 * 60 * 1000) {
    throw taskPlanError(
      "LOCAL_UPDATE_INVALID",
      "Local update completion cannot be in the future"
    );
  }
  return {
    updateKey,
    taskId: task.id,
    taskKey: task.taskKey,
    title: chineseReleaseText(
      visibleReleaseText(boundedText(entry.title || existing?.title || task.title, "title", 200), "title"),
      "title"
    ),
    summary: chineseReleaseText(
      visibleReleaseText(
        boundedText(
          entry.summary || existing?.summary || task.implementationSummary,
          "summary",
          4000
        ),
        "summary"
      ),
      "summary"
    ),
    details,
    planRevision: plan.revision,
    planSha256: String(plan.sourceDocumentSha256).toLowerCase(),
    acceptance: {
      status: acceptance.status,
      checks: Array.isArray(acceptance.checks) ? acceptance.checks : [],
      summary: acceptance.summary || ""
    },
    changedFiles,
    verification,
    completedAt,
    recordedAt: normalizeIsoDate(
      entry.recordedAt || existing?.recordedAt || new Date().toISOString(),
      "recordedAt"
    ),
    actor: boundedText(entry.actor || existing?.actor || actor || "admin", "actor", 120)
  };
}

function normalizeUpdateStringArray(value, name, {
  maxItems = 100,
  maxLength = 1000,
  chinese = false
} = {}) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, maxItems).map((item) => {
    const text = visibleReleaseText(boundedText(item, name, maxLength), name);
    return chinese ? chineseReleaseText(text, name) : text;
  });
}

function localUpdateFromRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    updateKey: row.updateKey,
    taskId: Number(row.taskId),
    taskKey: row.taskKey,
    title: row.title,
    summary: row.summary,
    details: parseJson(row.detailsJson) || [],
    planRevision: Number(row.planRevision),
    planSha256: row.planSha256,
    acceptance: parseJson(row.acceptanceJson) || {},
    changedFiles: parseJson(row.changedFilesJson) || [],
    verification: parseJson(row.verificationJson) || {},
    completedAt: row.completedAt,
    recordedAt: row.recordedAt,
    actor: row.actor
  };
}

function localUpdateFingerprint(entry) {
  return JSON.stringify({
    updateKey: entry.updateKey,
    taskKey: entry.taskKey,
    title: entry.title,
    summary: entry.summary,
    details: entry.details,
    planRevision: Number(entry.planRevision),
    planSha256: String(entry.planSha256 || "").toLowerCase(),
    acceptance: entry.acceptance,
    changedFiles: entry.changedFiles,
    verification: entry.verification,
    completedAt: entry.completedAt,
    actor: entry.actor
  });
}

function normalizeUpdateLogKind(value) {
  const kind = String(value || "all").trim().toLowerCase();
  if (!["all", "production", "local", "task"].includes(kind)) {
    throw taskPlanError("UPDATE_LOG_KIND_INVALID", "Invalid update log kind");
  }
  return kind;
}

function encodeUpdateLogCursor(row) {
  return Buffer.from(JSON.stringify({
    occurredAt: row.occurredAt,
    kind: row.kind,
    sourceId: Number(row.sourceId)
  }), "utf8").toString("base64url");
}

function decodeUpdateLogCursor(value) {
  const cursor = String(value || "").trim();
  if (!cursor) return null;
  try {
    const decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    const occurredAt = normalizeIsoDate(decoded.occurredAt, "cursor.occurredAt");
    const kind = normalizeUpdateLogKind(decoded.kind);
    const sourceId = Number(decoded.sourceId);
    if (kind === "all" || !Number.isSafeInteger(sourceId) || sourceId < 1) throw new Error("invalid");
    return { occurredAt, kind, sourceId };
  } catch {
    throw taskPlanError("UPDATE_LOG_CURSOR_INVALID", "Invalid update log cursor");
  }
}

function updateLogFromRow(row) {
  const common = {
    id: `${row.kind}:${Number(row.sourceId)}`,
    sourceId: Number(row.sourceId),
    kind: row.kind,
    title: row.title,
    summary: row.summary,
    details: parseJson(row.detailsJson) || [],
    occurredAt: row.occurredAt,
    recordedAt: row.recordedAt,
    actor: row.actor,
    taskKey: row.taskKey || null
  };
  if (row.kind === "production") {
    return {
      ...common,
      releaseKey: row.releaseKey,
      version: row.version,
      commitSha: row.commitSha || null,
      manifestSha256: row.manifestSha256 || null,
      deployedAt: row.occurredAt,
      taskKeySource: row.taskKey
        ? (row.directTaskKey ? "direct" : "release_key")
        : "none"
    };
  }
  return {
    ...common,
    updateKey: row.updateKey,
    planRevision: Number(row.planRevision),
    planSha256: row.planSha256,
    acceptance: parseJson(row.acceptanceJson) || {},
    changedFiles: parseJson(row.changedFilesJson) || [],
    verification: parseJson(row.verificationJson) || {},
    completedAt: row.occurredAt
  };
}

function ensureColumn(database, table, column, definition) {
  const columns = database.prepare(`PRAGMA table_info(${table})`).all();
  if (columns.some((item) => item.name === column)) return;
  database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function normalizeTaskAuthorizationRecord(input = {}) {
  const originalText = boundedText(input.originalText, "originalText", 12000);
  const originalTextSha256 = normalizeSha256(input.originalTextSha256, "originalTextSha256");
  const actualTextSha256 = sha256Text(originalText);
  if (originalTextSha256 !== actualTextSha256) {
    throw taskAuthorizationError(
      "TASK_AUTHORIZATION_TEXT_SHA_MISMATCH",
      "Authorization original text SHA-256 does not match"
    );
  }
  const rawIntents = Array.isArray(input.intents)
    ? input.intents.map((value) => String(value || "").trim())
    : [];
  const allowedIntents = ["confirm_plan", "acceptance_condition", "direct_deploy"];
  if (new Set(rawIntents).size !== rawIntents.length || rawIntents.some((intent) => !allowedIntents.includes(intent))) {
    throw taskAuthorizationError("TASK_AUTHORIZATION_INTENT_INVALID", "Authorization intents are invalid");
  }
  const intents = allowedIntents.filter((intent) => rawIntents.includes(intent));
  const decision = String(input.decision || "granted").trim().toLowerCase();
  if (!["granted", "revoked"].includes(decision)) {
    throw taskAuthorizationError("TASK_AUTHORIZATION_INTENT_INVALID", "Authorization decision is invalid");
  }
  const taskRevision = Number(input.taskRevision);
  const planId = Number(input.planId);
  const planRevision = Number(input.planRevision);
  const targetAuthorizationId = input.targetAuthorizationId == null
    ? null
    : Number(input.targetAuthorizationId);
  if (![taskRevision, planId, planRevision].every((value) => Number.isSafeInteger(value) && value >= 1)) {
    throw taskAuthorizationError("TASK_AUTHORIZATION_BINDING_MISMATCH", "Authorization revision binding is invalid");
  }
  if (decision === "revoked" && !(Number.isSafeInteger(targetAuthorizationId) && targetAuthorizationId >= 1)) {
    throw taskAuthorizationError("TASK_AUTHORIZATION_BINDING_MISMATCH", "Revocation target is required");
  }
  return {
    taskKey: normalizeTaskKey(input.taskKey),
    taskRevision,
    authorizationKey: normalizeAuthorizationKey(input.authorizationKey),
    expectedTaskTitle: boundedText(input.expectedTaskTitle, "expectedTaskTitle", 500),
    planId,
    planRevision,
    planSha256: normalizeSha256(input.planSha256, "planSha256"),
    scopeSha256: normalizeSha256(input.scopeSha256, "scopeSha256"),
    releaseBindingSha256: input.releaseBindingSha256
      ? normalizeSha256(input.releaseBindingSha256, "releaseBindingSha256")
      : "",
    originalText,
    originalTextSha256,
    intents,
    decision,
    targetAuthorizationId,
    sourceType: boundedText(input.sourceType, "sourceType", 120),
    sourceReference: boundedText(input.sourceReference, "sourceReference", 2000)
  };
}

function normalizeAuthorizationKey(value) {
  const key = String(value || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,159}$/.test(key)) {
    throw taskAuthorizationError(
      "TASK_AUTHORIZATION_KEY_INVALID",
      "authorizationKey must use 8-160 safe characters"
    );
  }
  return key;
}

function normalizeSha256(value, name) {
  const text = String(value || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(text)) throw taskAuthorizationError("TASK_AUTHORIZATION_BINDING_MISMATCH", `${name} must be SHA-256`);
  return text;
}

function sha256Text(value) {
  return createHash("sha256").update(String(value), "utf8").digest("hex");
}

function insertTaskAuthorizationFact(database, task, plan, authorization, {
  factType,
  decision,
  actor,
  recordedAt
}) {
  return database.prepare(`
    INSERT INTO admin_task_authorizations (
      authorizationKey, factType, decision, taskId, taskKey, taskTitle,
      taskRevision, planId, planRevision, planSha256, scopeSha256, releaseBindingSha256,
      originalText, originalTextSha256, intentsJson, targetAuthorizationId,
      sourceType, sourceReference, actor, recordedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    authorization.authorizationKey,
    factType,
    decision,
    task.id,
    task.taskKey,
    task.title,
    authorization.taskRevision,
    plan.id,
    plan.revision,
    authorization.planSha256,
    authorization.scopeSha256,
    authorization.releaseBindingSha256,
    authorization.originalText,
    authorization.originalTextSha256,
    JSON.stringify(authorization.intents),
    authorization.targetAuthorizationId,
    authorization.sourceType,
    authorization.sourceReference,
    actor,
    recordedAt
  );
}

function recordTaskAuthorizationRevocation(database, task, plan, authorization, actor) {
  const target = taskAuthorizationFromRow(database.prepare(`
    SELECT * FROM admin_task_authorizations WHERE id = ? AND taskId = ?
  `).get(authorization.targetAuthorizationId, task.id));
  if (
    !target
    || target.decision !== "granted"
    || target.planId !== plan.id
    || target.scopeSha256 !== authorization.scopeSha256
    || (target.releaseBindingSha256
      && target.releaseBindingSha256 !== authorization.releaseBindingSha256)
  ) {
    throw taskAuthorizationError(
      "TASK_AUTHORIZATION_BINDING_MISMATCH",
      "Revocation target does not match the current task, plan, and scope"
    );
  }
  const alreadyRevoked = database.prepare(`
    SELECT 1 FROM admin_task_authorizations
    WHERE factType = 'revocation' AND decision = 'revoked' AND targetAuthorizationId = ?
  `).get(target.id);
  if (alreadyRevoked) {
    throw taskAuthorizationError("TASK_AUTHORIZATION_REVOKED", "Authorization fact is already revoked");
  }
  const now = new Date().toISOString();
  const fixedActor = String(actor || "admin").slice(0, 120);
  const save = database.transaction(() => {
    insertTaskAuthorizationFact(database, task, plan, authorization, {
      factType: "revocation",
      decision: "revoked",
      actor: fixedActor,
      recordedAt: now
    });
    insertTaskEvent(database, task.id, {
      eventType: "authorization_revoked",
      fromStage: task.stage,
      toStage: task.stage,
      summary: `撤销授权事实 ${target.id}`,
      details: {
        authorizationKey: authorization.authorizationKey,
        targetAuthorizationId: target.id,
        targetAuthorizationKey: target.authorizationKey
      }
    }, fixedActor, now);
  });
  save();
  const rows = database.prepare(`
    SELECT * FROM admin_task_authorizations
    WHERE taskId = ? AND authorizationKey = ? ORDER BY id
  `).all(task.id, authorization.authorizationKey);
  return {
    authorizationKey: authorization.authorizationKey,
    authorization: taskAuthorizationGroup(database, task, authorization.authorizationKey, rows),
    task: readTaskWithCompletion(database, task.taskKey),
    plan,
    created: true
  };
}

function taskAuthorizationFromRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    authorizationKey: row.authorizationKey,
    factType: row.factType,
    decision: row.decision,
    taskId: Number(row.taskId),
    taskKey: row.taskKey,
    taskTitle: row.taskTitle,
    taskRevision: Number(row.taskRevision),
    planId: Number(row.planId),
    planRevision: Number(row.planRevision),
    planSha256: row.planSha256,
    scopeSha256: row.scopeSha256,
    releaseBindingSha256: row.releaseBindingSha256 || "",
    originalText: row.originalText,
    originalTextSha256: row.originalTextSha256,
    intents: parseJson(row.intentsJson) || [],
    targetAuthorizationId: row.targetAuthorizationId == null ? null : Number(row.targetAuthorizationId),
    sourceType: row.sourceType,
    sourceReference: row.sourceReference,
    actor: row.actor,
    recordedAt: row.recordedAt
  };
}

function taskAuthorizationGroup(database, task, authorizationKey, rows) {
  const facts = rows.map(taskAuthorizationFromRow);
  const grantFacts = facts.filter((fact) => fact.decision === "granted");
  const revokedIds = new Set(database.prepare(`
    SELECT targetAuthorizationId FROM admin_task_authorizations
    WHERE taskId = ? AND factType = 'revocation' AND decision = 'revoked'
      AND targetAuthorizationId IS NOT NULL
  `).all(task.id).map((row) => Number(row.targetAuthorizationId)));
  const groupRevoked = grantFacts.some((fact) => revokedIds.has(fact.id));
  const effectiveFacts = groupRevoked ? [] : grantFacts;
  const primary = facts[0] || {};
  return {
    authorizationKey,
    taskKey: task.taskKey,
    planId: primary.planId || null,
    planRevision: primary.planRevision || null,
    planSha256: primary.planSha256 || null,
    scopeSha256: primary.scopeSha256 || null,
    releaseBindingSha256: primary.releaseBindingSha256 || null,
    originalText: primary.originalText || "",
    originalTextSha256: primary.originalTextSha256 || null,
    intents: primary.intents || [],
    facts,
    effectiveFacts,
    effective: effectiveFacts.some((fact) => fact.factType === "deployment_preauthorization"),
    revoked: grantFacts.length > 0 && effectiveFacts.length === 0
  };
}

function taskAuthorizationRequestFingerprint(value) {
  return JSON.stringify({
    taskKey: value.taskKey,
    taskTitle: value.taskTitle || value.expectedTaskTitle,
    taskRevision: value.taskRevision,
    planId: value.planId,
    planRevision: value.planRevision,
    planSha256: value.planSha256,
    scopeSha256: value.scopeSha256,
    releaseBindingSha256: value.releaseBindingSha256 || "",
    originalText: value.originalText,
    originalTextSha256: value.originalTextSha256,
    intents: value.intents,
    sourceType: value.sourceType,
    sourceReference: value.sourceReference,
    decision: value.decision || "granted",
    targetAuthorizationId: value.targetAuthorizationId || null
  });
}

function validateFinalReleaseHandoff(handoff, release) {
  if (handoff.executionStatus !== "ready_for_release") {
    throw taskGateError("Final handoff must use ready_for_release");
  }
  if (handoff.blockers.length) throw taskGateError("Final handoff must not contain blockers");
  if (!handoff.changedFiles.length) throw taskGateError("Final handoff changedFiles are required");
  if (!handoff.evidence.length) throw taskGateError("Final handoff production evidence is required");
  if (!handoff.rollbackPoint) throw taskGateError("Final handoff rollbackPoint is required");
  if (!handoff.candidateCommit || !handoff.candidateSha256) {
    throw taskGateError("Final handoff candidate binding is required");
  }
  if (release.commitSha && release.commitSha !== handoff.candidateCommit) {
    throw taskGateError("Release commit does not match final handoff candidate");
  }
}

function releaseCloseoutFingerprint(input) {
  return sha256Text(JSON.stringify({
    taskKey: input.taskKey,
    taskRevision: input.taskRevision,
    authorizationId: input.authorizationId,
    handoff: input.handoff,
    release: releaseFingerprint(input.release)
  }));
}

function releaseCloseoutFromRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    closeoutKey: row.closeoutKey,
    taskId: Number(row.taskId),
    taskKey: row.taskKey,
    taskRevision: Number(row.taskRevision),
    planId: Number(row.planId),
    planRevision: Number(row.planRevision),
    planSha256: row.planSha256,
    scopeSha256: row.scopeSha256,
    authorizationId: Number(row.authorizationId),
    handoffId: Number(row.handoffId),
    releaseKey: row.releaseKey,
    fingerprintSha256: row.fingerprintSha256,
    closedAt: row.closedAt,
    actor: row.actor
  };
}

function readReleaseCloseoutAssociations(database, row) {
  const closeout = releaseCloseoutFromRow(row);
  if (!closeout) throw taskGateError("Release closeout was not persisted");
  const task = readTaskWithCompletion(database, closeout.taskKey);
  const release = releaseFromRow(database.prepare(`
    SELECT * FROM release_log_entries WHERE releaseKey = ?
  `).get(closeout.releaseKey));
  const handoff = taskHandoffFromRow(database.prepare(`
    SELECT * FROM admin_task_handoffs WHERE id = ?
  `).get(closeout.handoffId));
  const authorization = taskAuthorizationFromRow(database.prepare(`
    SELECT * FROM admin_task_authorizations WHERE id = ?
  `).get(closeout.authorizationId));
  if (!task || !release || !handoff || !authorization) {
    throw taskGateError("Release closeout associations are incomplete");
  }
  return { task, release, closeout, handoff, authorization };
}

function effectiveDeploymentAuthorization(
  database,
  task,
  plan,
  scopeSha256 = null,
  releaseBindingSha256 = ""
) {
  if (!task || !plan) return null;
  const scope = scopeSha256 || taskAuthorizationScopeSha256(task, plan);
  const releaseBinding = String(releaseBindingSha256 || "").trim().toLowerCase();
  return taskAuthorizationFromRow(database.prepare(`
    SELECT grants.*
    FROM admin_task_authorizations grants
    WHERE grants.taskId = ?
      AND grants.planId = ?
      AND grants.planRevision = ?
      AND LOWER(grants.planSha256) = LOWER(?)
      AND LOWER(grants.scopeSha256) = LOWER(?)
      AND (? = '' OR grants.releaseBindingSha256 = ''
        OR LOWER(grants.releaseBindingSha256) = LOWER(?))
      AND grants.factType = 'deployment_preauthorization'
      AND grants.decision = 'granted'
      AND NOT EXISTS (
        SELECT 1
        FROM admin_task_authorizations revocations
        JOIN admin_task_authorizations targets
          ON targets.id = revocations.targetAuthorizationId
        WHERE revocations.factType = 'revocation'
          AND revocations.decision = 'revoked'
          AND targets.taskId = grants.taskId
          AND targets.authorizationKey = grants.authorizationKey
      )
    ORDER BY grants.id DESC LIMIT 1
  `).get(
    task.id,
    plan.id,
    plan.revision,
    plan.sourceDocumentSha256,
    scope,
    releaseBinding,
    releaseBinding
  ));
}

function taskAuthorizationError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function taskReleaseEnforcementEnabled(database) {
  return database
    .prepare("SELECT value FROM admin_task_settings WHERE key = 'releaseEnforcementEnabled'")
    .get()?.value === "1";
}

function validateStrictReleaseRegistration(database, task, revision) {
  if (task.revision !== revision) throw taskConflictError();
  if (task.planBlocked || !task.activePlanId || task.planState !== "confirmed") {
    throw taskGateError("A confirmed task plan is required for strict release recording");
  }
  const plan = taskPlanFromRow(database.prepare(`
    SELECT * FROM admin_task_plans
    WHERE id = ? AND taskId = ? AND status = 'confirmed'
  `).get(task.activePlanId, task.id));
  if (!plan) {
    throw taskGateError("A confirmed task plan is required for strict release recording");
  }
  validateTaskPlanComplete(plan, task);
  if (!String(task.implementationSummary || "").trim()) {
    throw taskGateError("implementationSummary is required for strict release recording");
  }
  const acceptance = task.localAcceptance || {};
  if (
    acceptance.status !== "passed"
    || !Array.isArray(acceptance.checks)
    || !acceptance.checks.length
    || !String(acceptance.summary || "").trim()
  ) {
    throw taskGateError(
      "Local acceptance must be passed and include checks and summary for strict release recording"
    );
  }
  if (!String(task.rollbackPlan || "").trim()) {
    throw taskGateError("rollbackPlan is required for strict release recording");
  }
  if (!String(task.productionValidation || "").trim()) {
    throw taskGateError("productionValidation is required for strict release recording");
  }
}

function taskPlanEnforcementEnabled(database) {
  return database
    .prepare("SELECT value FROM admin_task_settings WHERE key = 'planEnforcementEnabled'")
    .get()?.value === "1";
}

function nextTaskKey(database, createdAt, namespace = "HM") {
  const datePart = businessDate(createdAt).replace(/-/g, "");
  const normalizedNamespace = String(namespace || "HM").trim().toUpperCase();
  if (!TASK_NAMESPACES.includes(normalizedNamespace)) {
    throw taskGateError("Invalid task namespace");
  }
  const prefix = `${normalizedNamespace}-${datePart}-`;
  const rows = database.prepare(`
    SELECT occupiedKey FROM (
      SELECT taskKey AS occupiedKey FROM admin_tasks WHERE taskKey LIKE ?
      UNION ALL
      SELECT aliasKey AS occupiedKey FROM admin_task_key_aliases WHERE aliasKey LIKE ?
    )
    ORDER BY occupiedKey DESC
  `).all(`${prefix}%`, `${prefix}%`);
  const highest = rows.reduce((max, row) => {
    const value = Number(String(row.occupiedKey || "").slice(prefix.length));
    return Number.isSafeInteger(value) ? Math.max(max, value) : max;
  }, 0);
  return `${prefix}${String(highest + 1).padStart(3, "0")}`;
}

function normalizeTaskKeyPolicy(value) {
  const policy = String(value || "").trim();
  if (!policy || policy === "backend_beijing_v1") return policy;
  throw taskGateError("Invalid task keyPolicy");
}

function normalizeServerNow(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) throw taskGateError("Monitor store now returned an invalid date");
  return date;
}

function normalizeTaskKey(value) {
  const text = String(value || "").trim().toUpperCase();
  if (!/^(?:HM|TAPD|LOCAL)-\d{8}-\d{3,6}$/.test(text)) throw taskGateError("Invalid taskKey");
  return text;
}

function optionalTaskKey(value) {
  const text = String(value || "").trim();
  return text ? normalizeTaskKey(text) : null;
}

function optionalReleaseKey(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  if (!/^[A-Za-z0-9._:-]+$/.test(text) || text.length > 160) {
    throw taskGateError("Invalid releaseKey");
  }
  return text;
}

function normalizeImportedTaskStatus(stage, status, taskKey) {
  const normalized = String(status || "open").trim().toLowerCase();
  if (stage === "release") {
    if (!TASK_RELEASE_STATUSES.has(normalized)) throw taskGateError("Invalid release task status");
    return normalized;
  }
  if (normalized === "local_completed") {
    if (stage !== "local_acceptance" || !String(taskKey || "").startsWith("LOCAL-")) {
      throw taskGateError("local_completed requires a LOCAL task in local_acceptance");
    }
    return normalized;
  }
  if (!["open", "cancelled"].includes(normalized)) throw taskGateError("Invalid task status");
  return normalized;
}

function importedTaskPlanState(stage, status) {
  if (TASK_TERMINAL_STATUSES.has(status)) return "legacy_exempt";
  if (["execution", "local_acceptance", "release"].includes(stage)) return "legacy_required";
  return "missing";
}

function taskRowByKey(database, taskKey) {
  const normalizedKey = normalizeTaskKey(taskKey);
  return database.prepare(`
    SELECT admin_tasks.*
    FROM admin_tasks
    WHERE admin_tasks.taskKey = ?
    UNION ALL
    SELECT admin_tasks.*
    FROM admin_task_key_aliases
    JOIN admin_tasks ON admin_tasks.id = admin_task_key_aliases.taskId
    WHERE admin_task_key_aliases.aliasKey = ?
    LIMIT 1
  `).get(normalizedKey, normalizedKey);
}

function taskHasConfirmedPlanAfterLatestBlock(database, taskId) {
  const events = database.prepare(`
    SELECT
      MAX(CASE WHEN eventType = 'block' THEN id END) AS blockedEventId,
      MAX(CASE WHEN eventType = 'plan_confirmed' THEN id END) AS confirmedEventId
    FROM admin_task_events
    WHERE taskId = ?
  `).get(Number(taskId));
  const blockedEventId = Number(events?.blockedEventId || 0);
  const confirmedEventId = Number(events?.confirmedEventId || 0);
  return blockedEventId > 0 && confirmedEventId > blockedEventId;
}

function taskHasAcceptanceAfterLatestPlanConfirmation(database, taskId) {
  const latestConfirmation = database.prepare(`
    SELECT MAX(id) AS eventId
    FROM admin_task_events
    WHERE taskId = ? AND eventType = 'plan_confirmed'
  `).get(Number(taskId));
  const confirmedEventId = Number(latestConfirmation?.eventId || 0);
  if (!confirmedEventId) return false;
  const acceptanceUpdate = database.prepare(`
    SELECT 1
    FROM admin_task_events
    WHERE taskId = ?
      AND id > ?
      AND eventType = 'updated'
      AND EXISTS (
        SELECT 1
        FROM json_each(admin_task_events.detailsJson, '$.fields')
        WHERE value = 'localAcceptance'
      )
    ORDER BY id DESC
    LIMIT 1
  `).get(Number(taskId), confirmedEventId);
  return Boolean(acceptanceUpdate);
}

function taskFromKey(database, taskKey) {
  return taskFromRow(taskRowByKey(database, taskKey));
}

function taskAliases(database, taskId) {
  return database.prepare(`
    SELECT aliasKey
    FROM admin_task_key_aliases
    WHERE taskId = ?
    ORDER BY id
  `).all(taskId).map((row) => row.aliasKey);
}

function taskFromRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    taskKey: row.taskKey,
    projectId: row.projectId ? Number(row.projectId) : null,
    namespace: String(row.taskKey || "").split("-", 1)[0] || "HM",
    title: row.title,
    module: row.module,
    stage: row.stage,
    status: row.status,
    source: row.source,
    priority: row.priority,
    riskLevel: row.riskLevel,
    versionCode: row.versionCode || "",
    requirement: row.requirement || "",
    scope: row.scope || "",
    outOfScope: row.outOfScope || "",
    acceptanceCriteria: parseJson(row.acceptanceCriteriaJson) || [],
    implementationSummary: row.implementationSummary || "",
    localAcceptance: parseJson(row.localAcceptanceJson) || {
      status: "pending",
      checks: [],
      summary: ""
    },
    rollbackPlan: row.rollbackPlan || "",
    productionValidation: row.productionValidation || "",
    releaseKey: row.releaseKey || null,
    dueAt: row.dueAt,
    plannedDeployAt: row.plannedDeployAt || null,
    deployedAt: row.deployedAt || null,
    blocked: Boolean(row.blocked),
    blockedReason: row.blockedReason || "",
    activePlanId: row.activePlanId ? Number(row.activePlanId) : null,
    planState: row.planState || "missing",
    planBlocked: Boolean(row.planBlocked),
    revision: Number(row.revision || 1),
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function readTaskWithCompletion(database, taskKey) {
  return taskWithCompletion(
    database,
    taskRowByKey(database, taskKey)
  );
}

// Read-local reuse only: no cached data survives a list call or enters a write gate.
function createTaskReadContext(database) {
  const statements = new Map();
  return {
    prepare(sql) {
      if (!/^\s*SELECT\b/i.test(sql)) throw new Error("Task read context only permits SELECT");
      if (statements.has(sql)) return statements.get(sql);
      const statement = database.prepare(sql), results = new Map();
      const execute = (kind, params) => {
        const key = kind + ":" + JSON.stringify(params);
        if (!results.has(key)) results.set(key, statement[kind](...params));
        const value = results.get(key);
        return kind === "all" ? value.map(row => ({ ...row })) : value ? { ...value } : value;
      };
      const reader = { get: (...params) => execute("get", params), all: (...params) => execute("all", params) };
      statements.set(sql, reader);
      return reader;
    }
  };
}

function paginateTaskReadItems(items, { completion = "", cursor = "", pageSize = 50 } = {}) {
  const invalid = message => Object.assign(new Error(message), { statusCode: 400, expose: true });
  const mode = String(completion || "").trim(), limit = pageSize === "" || pageSize === null || pageSize === undefined ? 50 : Number(pageSize);
  if (mode && mode !== "unfinished" && mode !== "terminal") throw invalid("completion must be unfinished or terminal");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw invalid("limit must be an integer between 1 and 200");
  const filtered = items.filter(task => {
    const terminal = ["completed", "archive_pending", "local_completed", "cancelled", "rolled_back"].includes(task.completionState)
      || ["local_completed", "cancelled", "rolled_back"].includes(task.status);
    return !mode || (mode === "terminal" ? terminal : !terminal);
  });
  let start = 0;
  if (cursor) {
    try {
      const parsed = JSON.parse(Buffer.from(String(cursor), "base64url").toString("utf8"));
      start = filtered.findIndex(task => Number(task.id) === Number(parsed.id) && String(task.updatedAt || "") === String(parsed.updatedAt || "")) + 1;
      if (start < 1) throw new Error("cursor target missing");
    } catch { throw invalid("cursor is invalid"); }
  }
  const page = filtered.slice(start, start + limit), last = page.at(-1);
  return {
    items: page,
    total: filtered.length,
    nextCursor: start + page.length < filtered.length && last
      ? Buffer.from(JSON.stringify({ id: last.id, updatedAt: last.updatedAt || "" }), "utf8").toString("base64url") : null
  };
}

function taskWithCompletion(database, row, { operational = true } = {}) {
  const task = taskFromRow(row);
  if (!task) return null;
  const namespacePolicy = taskNamespacePolicy(task);
  const project = taskProjectFromRow(database.prepare(`
    SELECT projects.*,
      (SELECT COUNT(*) FROM admin_tasks WHERE projectId = projects.id) AS totalCount,
      0 AS completedCount,
      0 AS unfinishedCount,
      NULL AS lastTaskUpdatedAt
    FROM admin_task_projects projects
    WHERE projects.id = ?
  `).get(task.projectId));
  const aliases = taskAliases(database, task.id);
  const release = database.prepare(`
    SELECT releaseKey
    FROM release_log_entries
    WHERE taskKey = ?
       OR taskKey IN (
         SELECT aliasKey FROM admin_task_key_aliases WHERE taskId = ?
       )
       OR (? IS NOT NULL AND releaseKey = ?)
    ORDER BY CASE WHEN taskKey = ? THEN 0 ELSE 1 END, id DESC
    LIMIT 1
  `).get(task.taskKey, task.id, task.releaseKey, task.releaseKey, task.taskKey);
  const releaseVerified = Boolean(release);
  const localUpdate = database.prepare(`
    SELECT updateKey
    FROM local_update_entries
    WHERE taskId = ? OR taskKey = ?
    ORDER BY id DESC
    LIMIT 1
  `).get(task.id, task.taskKey);
  const localUpdateVerified = Boolean(localUpdate);
  const noReleaseCompletionEntry = nonreleaseCompletionFromRow(database.prepare(`
    SELECT * FROM nonrelease_completion_entries
    WHERE taskId = ? OR taskKey = ?
    ORDER BY id DESC LIMIT 1
  `).get(task.id, task.taskKey));
  const noReleaseCompletionVerified = Boolean(noReleaseCompletionEntry);
  const noReleaseCompletionReceiptSha256 = noReleaseCompletionEntry
    ? createHash("sha256").update(nonreleaseCompletionFingerprint(noReleaseCompletionEntry), "utf8").digest("hex")
    : null;
  const closeout = database.prepare(`
    SELECT closeoutKey, releaseKey
    FROM admin_task_release_closeouts
    WHERE taskId = ? OR taskKey = ?
    ORDER BY id DESC LIMIT 1
  `).get(task.id, task.taskKey);
  const closeoutVerified = Boolean(closeout);
  const localUpdateRequired = taskRecordRequiredSince(database, "localUpdateRequiredSince", task);
  const releaseCloseoutRequired = namespacePolicy.releaseCloseout && (
    closeoutVerified || taskRecordRequiredSince(database, "releaseCloseoutRequiredSince", task)
  );
  const branchLifecycle = database.prepare(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN status <> 'archived' THEN 1 ELSE 0 END) AS pending
    FROM admin_task_branch_lifecycles
    WHERE taskId = ?
  `).get(task.id);
  const branchArchiveRequired = Number(branchLifecycle?.total || 0) > 0;
  const branchArchivePending = Number(branchLifecycle?.pending || 0) > 0;
  return {
    ...task,
    projectKey: project?.projectKey || "unassigned",
    projectName: project?.name || "待归类",
    projectColor: project?.color || "#8393ad",
    aliases,
    releaseVerified,
    verifiedReleaseKey: release?.releaseKey || null,
    localUpdateVerified,
    verifiedLocalUpdateKey: localUpdate?.updateKey || null,
    noReleaseCompletionVerified,
    verifiedNoReleaseCompletionKey: noReleaseCompletionEntry?.completionKey || null,
    noReleaseCompletionReceiptSha256,
    closeoutVerified,
    verifiedCloseoutKey: closeout?.closeoutKey || null,
    releaseCloseoutRequired,
    branchArchiveState: !branchArchiveRequired
      ? "not_required"
      : branchArchivePending
        ? "pending"
        : "archived",
    branchArchivePending,
    completionState: taskCompletionState(task, {
      releaseVerified,
      localUpdateVerified,
      noReleaseCompletionVerified,
      closeoutVerified,
      localUpdateRequired,
      releaseCloseoutRequired
    }),
    ...(operational ? buildTaskOperationalSummary(database, task) : {})
  };
}

function taskRecordRequiredSince(database, settingKey, task) {
  const installedAt = database.prepare(`
    SELECT value FROM admin_task_settings WHERE key = ?
  `).get(settingKey)?.value;
  const cutoff = Date.parse(installedAt || "");
  const createdAt = Date.parse(task?.createdAt || "");
  if (!Number.isFinite(cutoff) || !Number.isFinite(createdAt)) return false;
  const terminal = ["local_completed", "completed_no_release", "deployed", "rolled_back", "cancelled"].includes(task?.status);
  return createdAt >= cutoff || !terminal;
}

function taskCompletionState(task, evidence) {
  if (task.status === "local_completed") {
    return !evidence.localUpdateRequired || evidence.localUpdateVerified
      ? "completed"
      : "state_anomaly";
  }
  if (task.status === "completed_no_release") {
    return evidence.noReleaseCompletionVerified ? "completed" : "state_anomaly";
  }
  if (task.status === "deployed") {
    if (!evidence.releaseVerified
        || (evidence.releaseCloseoutRequired && !evidence.closeoutVerified)) {
      return "state_anomaly";
    }
    return "completed";
  }
  if (task.status === "rolled_back") return "rolled_back";
  if (task.status === "cancelled") return "cancelled";
  if (task.blocked) return "blocked";
  if (taskNamespacePolicy(task).productionRelease
      && task.stage === "release"
      && (task.planBlocked || ["draft", "pending_confirmation"].includes(task.planState))) {
    return "awaiting_plan";
  }
  return "in_progress";
}

function taskStateConsistency(task, latestHandoff) {
  const latestHandoffBlocked = latestHandoff?.executionStatus === "blocked";
  const status = latestHandoffBlocked
    ? (task.blocked ? "blocked_handoff" : "conflict")
    : "consistent";
  return {
    status,
    consistent: status === "consistent",
    latestHandoffBlocked,
    resumeAllowed: Boolean(task.blocked && !latestHandoffBlocked)
  };
}

function latestTaskHandoffForActivePlan(database, task) {
  const row = task.activePlanId
    ? database.prepare(`
        SELECT * FROM admin_task_handoffs
        WHERE taskId = ? AND planId = ?
        ORDER BY id DESC LIMIT 1
      `).get(task.id, task.activePlanId)
    : database.prepare(`
        SELECT * FROM admin_task_handoffs
        WHERE taskId = ?
        ORDER BY id DESC LIMIT 1
      `).get(task.id);
  return taskHandoffFromRow(row);
}

function buildTaskOperationalSummary(database, task) {
  const namespacePolicy = taskNamespacePolicy(task);
  const plan = task.activePlanId
    ? taskPlanFromRow(database.prepare("SELECT * FROM admin_task_plans WHERE id = ?").get(task.activePlanId))
    : taskPlanFromRow(database.prepare(`
      SELECT * FROM admin_task_plans WHERE taskId = ? ORDER BY revision DESC LIMIT 1
    `).get(task.id));
  const handoff = latestTaskHandoffForActivePlan(database, task);
  const candidateHandoff = taskHandoffFromRow(database.prepare(`
    SELECT * FROM admin_task_handoffs
    WHERE taskId = ?
      AND candidateCommit IS NOT NULL AND candidateCommit <> ''
      AND candidateSha256 IS NOT NULL AND candidateSha256 <> ''
    ORDER BY id DESC LIMIT 1
  `).get(task.id));
  const frozenCandidate = namespacePolicy.productionRelease
    ? latestQualifiedReleaseCandidate(database, task.taskKey)
    : null;
  const dependencyItems = (plan?.dependsOnTaskKeys || []).map((taskKey) => {
    const dependency = taskFromRow(database.prepare(`
      SELECT * FROM admin_tasks WHERE taskKey = ?
    `).get(taskKey));
    return dependencyCompletionSummary(database, dependency, taskKey);
  });
  const pendingTaskKeys = dependencyItems
    .filter((item) => !item.satisfied)
    .map((item) => item.taskKey);
  const dependencyState = {
    taskKeys: dependencyItems.map((item) => item.taskKey),
    items: dependencyItems,
    pendingTaskKeys,
    satisfied: pendingTaskKeys.length === 0
  };
  const conflictSummary = buildTaskConflictSummary(database, task, plan, candidateHandoff);
  const scopeSha256 = namespacePolicy.productionRelease && plan
    ? taskAuthorizationScopeSha256(task, plan)
    : null;
  const deploymentAuthorization = namespacePolicy.productionRelease && plan
    ? effectiveDeploymentAuthorization(
        database,
        task,
        plan,
        scopeSha256,
        frozenCandidate?.bindingSha256 || ""
      )
    : null;
  const metadata = frozenCandidate
    ? [
        frozenCandidate.candidateCommit,
        frozenCandidate.candidateSha256,
        frozenCandidate.manifestSha256,
        frozenCandidate.deploymentScopeFingerprint,
        frozenCandidate.qualificationSha256
      ]
    : [
        candidateHandoff?.baselineCommit,
        candidateHandoff?.baselineCapturedAt,
        candidateHandoff?.candidateCommit,
        candidateHandoff?.candidateSha256
      ];
  const candidateMetadataComplete = metadata.every(Boolean);
  const candidateMetadataPresent = metadata.some(Boolean)
    || Boolean(candidateHandoff?.candidate)
    || Boolean(frozenCandidate);
  const baselineTime = Date.parse(candidateHandoff?.baselineCapturedAt || "");
  const staleByDependency = !frozenCandidate && candidateMetadataComplete && dependencyItems.some((item) => (
    item.completedAt
    && Number.isFinite(baselineTime)
    && Date.parse(item.completedAt) > baselineTime
  ));
  const staleBecauseTaskKeys = !frozenCandidate && candidateMetadataComplete
    ? findStaleDeploymentTaskKeys(database, task, plan, candidateHandoff, baselineTime)
    : [];
  const needsRebase = staleByDependency || staleBecauseTaskKeys.length > 0;
  let candidateState = "missing";
  if (candidateMetadataPresent && !candidateMetadataComplete) candidateState = "incomplete";
  else if (candidateMetadataComplete && needsRebase) candidateState = "needs_rebase";
  else if (candidateMetadataComplete && conflictSummary.blockingTaskKeys.length) candidateState = "conflict";
  else if (candidateMetadataComplete) candidateState = "valid";
  const releaseEvidenceState = namespacePolicy.productionRelease
    ? { required: true, ...buildReleaseEvidenceState(database, task, plan, candidateHandoff) }
    : {
        required: false,
        preflight: null,
        rehearsal: null,
        frozenCandidate: null,
        passed: true,
        reasons: []
      };
  const releaseAuditComplete = task.status === "deployed"
    && Boolean(database.prepare(`
      SELECT 1 FROM release_log_entries
      WHERE taskKey = ? OR releaseKey = ?
      LIMIT 1
    `).get(task.taskKey, task.releaseKey))
    && Boolean(database.prepare(`
      SELECT 1 FROM admin_task_release_closeouts
      WHERE taskId = ? OR taskKey = ?
      LIMIT 1
    `).get(task.id, task.taskKey));
  const productionState = task.status === "deployed"
    ? "deployed"
    : task.status === "rolled_back"
      ? "rolled_back"
      : task.status === "production_acceptance"
        ? "deploying"
        : task.status === "deploying"
          ? "deploying"
          : "not_started";

  const reasons = [];
  if (namespacePolicy.productionRelease && !["deployed", "rolled_back", "cancelled"].includes(task.status)) {
    if (!["ready_to_deploy", "deploying", "production_acceptance"].includes(task.status)) {
      reasons.push("release_status_not_ready");
    }
    if (!plan || plan.status !== "confirmed" || task.planState !== "confirmed" || task.planBlocked) {
      reasons.push("confirmed_plan_required");
    }
    if (task.blocked) reasons.push("task_blocked");
    if (!deploymentAuthorization) reasons.push("deployment_authorization_required");
    if (!dependencyState.satisfied) reasons.push("dependencies_incomplete");
    if (!candidateMetadataComplete) reasons.push("candidate_metadata_incomplete");
    if (needsRebase) reasons.push("candidate_needs_rebase");
    if (conflictSummary.blockingTaskKeys.length) reasons.push("unresolved_surface_conflict");
    if (["ready_to_deploy", "deploying", "production_acceptance"].includes(task.status)) {
      reasons.push(...releaseEvidenceState.reasons);
    }
  }

  return {
    latestHandoff: handoff ? {
      id: handoff.id,
      executionStatus: handoff.executionStatus,
      currentStep: handoff.currentStep,
      nextAction: handoff.nextAction,
      blockerCount: handoff.blockers.length,
      baselineCommit: handoff.baselineCommit,
      baselineCapturedAt: handoff.baselineCapturedAt,
      candidateCommit: handoff.candidateCommit,
      candidateSha256: handoff.candidateSha256,
      recordedAt: handoff.recordedAt
    } : null,
    stateConsistency: taskStateConsistency(task, handoff),
    dependencyState,
    conflictSummary,
    authorizationState: {
      required: namespacePolicy.productionRelease,
      effective: Boolean(deploymentAuthorization),
      authorizationId: deploymentAuthorization?.id || null,
      authorizationKey: deploymentAuthorization?.authorizationKey || null,
      releaseBindingSha256: deploymentAuthorization?.releaseBindingSha256 || null,
      scopeSha256
    },
    releaseFreeze: namespacePolicy.productionRelease && frozenCandidate
      ? selectQualifiedReleaseCandidate(frozenCandidate)
      : null,
    candidateState: {
      status: namespacePolicy.productionRelease ? candidateState : "not_applicable",
      metadataComplete: namespacePolicy.productionRelease && candidateMetadataComplete,
      needsRebase: namespacePolicy.productionRelease && needsRebase,
      staleBecauseTaskKeys: namespacePolicy.productionRelease ? staleBecauseTaskKeys : [],
      source: namespacePolicy.productionRelease
        ? (frozenCandidate ? "qualified_binding" : candidateHandoff ? "legacy_handoff" : "missing")
        : "not_applicable"
    },
    releaseEvidenceState,
    productionState,
    serverDeployment: {
      authority: "server",
      status: productionState === "deployed"
        ? "production_deployed"
        : productionState === "rolled_back"
          ? "rolled_back"
          : productionState === "deploying"
            ? "deploying"
            : "not_reported"
    },
    auditState: {
      status: releaseAuditComplete
        ? "audit_synced"
        : ["deploying", "production_acceptance"].includes(task.status)
          ? "audit_pending"
          : "not_reported",
      complete: releaseAuditComplete,
      reasons
    },
    deploymentGate: {
      enforced: false,
      canDeploy: namespacePolicy.productionRelease,
      reasons: []
    }
  };
}

const RELEASE_EVIDENCE_BINDING_FIELDS = Object.freeze([
  "taskKey",
  "taskRevision",
  "planRevision",
  "planSha256",
  "candidateCommit",
  "candidateSha256",
  "manifestSha256",
  "baselineFingerprint",
  "runnerVersion",
  "runnerSha256",
  "contractSha256",
  "bindingSha256"
]);
const QUALIFIED_RELEASE_EVIDENCE_BINDING_FIELDS = Object.freeze([
  "taskKey",
  "taskRevision",
  "planRevision",
  "planSha256",
  "candidateCommit",
  "candidateSha256",
  "manifestSha256",
  "baselineFingerprint",
  "deploymentScopeFingerprint",
  "runnerVersion",
  "runnerSha256",
  "qualificationSha256",
  "contractSha256",
  "bindingSha256"
]);

function buildReleaseEvidenceState(database, task, plan, handoff) {
  const preflight = latestReleaseEvidence(database, "preflight", task.taskKey);
  const rehearsal = latestReleaseEvidence(database, "rehearsal", task.taskKey);
  const preflightStaleFields = releaseEvidenceTaskStaleFields(
    database,
    preflight,
    task,
    plan,
    handoff
  );
  const rehearsalStaleFields = releaseEvidenceTaskStaleFields(
    database,
    rehearsal,
    task,
    plan,
    handoff
  );
  if (preflight && rehearsal) {
    for (const field of compareReleaseEvidenceBindings(preflight, rehearsal)) {
      if (!rehearsalStaleFields.includes(field)) rehearsalStaleFields.push(field);
    }
  }
  const preflightState = summarizeReleaseEvidence(preflight, preflightStaleFields);
  const rehearsalState = summarizeReleaseEvidence(rehearsal, rehearsalStaleFields);
  const reasons = [];
  appendReleaseEvidenceReason(reasons, "release_preflight", preflightState);
  appendReleaseEvidenceReason(reasons, "release_rehearsal", rehearsalState);
  return {
    preflight: preflightState,
    rehearsal: rehearsalState,
    frozenCandidate: selectQualifiedReleaseCandidate(
      [preflight, rehearsal]
        .filter((record) => record?.qualificationSha256
          && record.bindingSha256 === releaseEvidenceBindingFingerprint(record))
        .sort((left, right) => right.id - left.id)[0] || null
    ),
    passed: preflightState.passed && rehearsalState.passed,
    reasons
  };
}

function latestReleaseEvidence(database, evidenceType, taskKey) {
  const phases = evidenceType === "preflight"
    ? ["production_preflight_passed", "preflight_failed", "rolled_back", "recovery_required"]
    : evidenceType === "rehearsal"
      ? ["rehearsal_verified", "rehearsal_failed"]
      : null;
  if (!phases) throw new TypeError("Unsupported release evidence type");
  const placeholders = phases.map(() => "?").join(", ");
  const row = database.prepare(`
    SELECT *
    FROM admin_task_release_preflights
    WHERE task_key = ?
      AND json_extract(result_json, '$.phase') IN (${placeholders})
    ORDER BY id DESC
    LIMIT 1
  `).get(taskKey, ...phases);
  if (!row) return null;
  const result = parseJson(row.result_json);
  const phase = result && typeof result === "object" && !Array.isArray(result)
    ? String(result.phase || "")
    : "";
  return {
    id: Number(row.id),
    taskKey: row.task_key,
    taskRevision: Number(row.task_revision),
    planRevision: Number(row.plan_revision),
    planSha256: String(row.plan_sha256 || "").toLowerCase(),
    candidateCommit: String(row.candidate_commit || "").toLowerCase(),
    candidateSha256: String(row.candidate_sha256 || "").toLowerCase(),
    manifestSha256: String(row.manifest_sha256 || "").toLowerCase(),
    baselineFingerprint: String(row.baseline_fingerprint || "").toLowerCase(),
    deploymentScopeFingerprint: String(row.deployment_scope_fingerprint || "").toLowerCase(),
    runnerVersion: row.runner_version || "",
    runnerSha256: String(row.runner_sha256 || "").toLowerCase(),
    qualificationSha256: String(row.qualification_sha256 || "").toLowerCase(),
    contractSha256: String(row.contract_sha256 || "").toLowerCase(),
    bindingSha256: String(row.binding_sha256 || "").toLowerCase(),
    status: row.status || "",
    phase,
    phaseValid: releaseEvidencePhaseMatchesStatus(phase, row.status),
    mutationStarted: Boolean(row.mutation_started),
    rollbackStatus: row.rollback_status || "",
    startedAt: row.started_at || "",
    finishedAt: row.finished_at || ""
  };
}

function releaseEvidenceTaskStaleFields(database, record, task, plan, handoff) {
  if (!record) return [];
  const historicalAudit = Boolean(
    record.qualificationSha256
    && ["deploying", "production_acceptance", "deployed"].includes(task.status)
    && Number(task.revision) >= Number(record.taskRevision)
  );
  const evidencePlan = historicalAudit
    ? taskPlanFromRow(database.prepare(`
        SELECT * FROM admin_task_plans
        WHERE taskId = ? AND revision = ? AND status = 'confirmed'
      `).get(task.id, record.planRevision))
    : plan;
  const expectedRevision = historicalAudit
    ? record.taskRevision
    : expectedReleaseEvidenceTaskRevision(task);
  const checks = [
    ["taskKey", record.taskKey, task.taskKey],
    ["taskRevision", record.taskRevision, expectedRevision],
    ["planRevision", record.planRevision, evidencePlan?.revision ?? null],
    [
      "planSha256",
      record.planSha256,
      String(evidencePlan?.sourceDocumentSha256 || "").toLowerCase()
    ]
  ];
  if (!record.qualificationSha256) {
    checks.push(
      ["candidateCommit", record.candidateCommit, String(handoff?.candidateCommit || "").toLowerCase()],
      ["candidateSha256", record.candidateSha256, String(handoff?.candidateSha256 || "").toLowerCase()]
    );
  }
  const staleFields = checks.filter(([, actual, expected]) => actual !== expected).map(([field]) => field);
  if (record.bindingSha256 !== releaseEvidenceBindingFingerprint(record)) {
    staleFields.push("bindingSha256");
  }
  return staleFields;
}

function releaseEvidenceBindingFingerprint(record) {
  const fields = releaseEvidenceBindingFields(record);
  const binding = Object.fromEntries(
    fields
      .filter((field) => field !== "bindingSha256")
      .map((field) => [field, record[field]])
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  );
  return createHash("sha256").update(JSON.stringify(binding), "utf8").digest("hex");
}

function latestQualifiedReleaseCandidate(database, taskKey) {
  const candidates = [
    latestReleaseEvidence(database, "preflight", taskKey),
    latestReleaseEvidence(database, "rehearsal", taskKey)
  ].filter((record) => record?.qualificationSha256);
  const latest = candidates.sort((left, right) => right.id - left.id)[0] || null;
  if (!latest || latest.bindingSha256 !== releaseEvidenceBindingFingerprint(latest)) return null;
  return latest;
}

function selectQualifiedReleaseCandidate(record) {
  if (!record?.qualificationSha256) return null;
  return {
    recordId: record.id,
    taskKey: record.taskKey,
    taskRevision: record.taskRevision,
    planRevision: record.planRevision,
    planSha256: record.planSha256,
    candidateCommit: record.candidateCommit,
    candidateSha256: record.candidateSha256,
    manifestSha256: record.manifestSha256,
    baselineFingerprint: record.baselineFingerprint,
    deploymentScopeFingerprint: record.deploymentScopeFingerprint,
    runnerVersion: record.runnerVersion,
    runnerSha256: record.runnerSha256,
    qualificationSha256: record.qualificationSha256,
    contractSha256: record.contractSha256,
    bindingSha256: record.bindingSha256,
    status: record.status,
    phase: record.phase,
    rollbackStatus: record.rollbackStatus
  };
}

function releaseEvidenceBindingFields(record) {
  return record?.qualificationSha256
    ? QUALIFIED_RELEASE_EVIDENCE_BINDING_FIELDS
    : RELEASE_EVIDENCE_BINDING_FIELDS;
}

function releaseEvidencePhaseMatchesStatus(phase, status) {
  return ({
    production_preflight_passed: "passed",
    preflight_failed: "failed",
    rehearsal_verified: "passed",
    rehearsal_failed: "failed",
    recovery_required: "recovery_required",
    rolled_back: "rolled_back"
  })[phase] === status;
}

function expectedReleaseEvidenceTaskRevision(task) {
  if (task.status === "ready_to_deploy") return Number(task.revision) + 1;
  if (task.status === "deploying") return Number(task.revision);
  if (task.status === "production_acceptance") return Number(task.revision) - 1;
  return null;
}

function compareReleaseEvidenceBindings(preflight, rehearsal) {
  const fields = new Set([
    ...releaseEvidenceBindingFields(preflight),
    ...releaseEvidenceBindingFields(rehearsal)
  ]);
  return [...fields].filter((field) => preflight[field] !== rehearsal[field]);
}

function summarizeReleaseEvidence(record, staleFields) {
  const normalizedStaleFields = [...new Set(staleFields)].sort();
  const matched = Boolean(record) && normalizedStaleFields.length === 0;
  return {
    recordId: record?.id || null,
    status: record?.status || "missing",
    bindingSha256: record?.bindingSha256 || null,
    matched,
    staleFields: normalizedStaleFields,
    mutationStarted: Boolean(record?.mutationStarted),
    phase: record?.phase || null,
    phaseValid: Boolean(record?.phaseValid),
    startedAt: record?.startedAt || null,
    finishedAt: record?.finishedAt || null,
    passed: Boolean(
      record
      && record.status === "passed"
      && record.phaseValid
      && !record.mutationStarted
      && matched
    )
  };
}

function appendReleaseEvidenceReason(reasons, prefix, state) {
  if (state.status === "missing") reasons.push(`${prefix}_missing`);
  else if (state.status !== "passed" || !state.phaseValid || state.mutationStarted) {
    reasons.push(`${prefix}_not_passed`);
  }
  else if (!state.matched) reasons.push(`${prefix}_stale`);
}

function findStaleDeploymentTaskKeys(database, task, plan, handoff, baselineTime) {
  if (!plan || !Number.isFinite(baselineTime)) return [];
  const surfaces = plan.affectedSurfaces || {};
  const rows = database.prepare(`
    SELECT * FROM admin_tasks
    WHERE id <> ? AND status = 'deployed' AND taskKey NOT LIKE 'LOCAL-%'
    ORDER BY deployedAt, id
  `).all(task.id);
  const taskKeys = [];
  for (const row of rows) {
    const deployed = taskFromRow(row);
    const completion = dependencyCompletionSummary(database, deployed, deployed.taskKey);
    if (!completion.satisfied || !completion.completedAt || Date.parse(completion.completedAt) <= baselineTime) {
      continue;
    }
    const deployedPlan = deployed.activePlanId
      ? taskPlanFromRow(database.prepare("SELECT * FROM admin_task_plans WHERE id = ?").get(deployed.activePlanId))
      : null;
    const deployedHandoff = taskHandoffFromRow(database.prepare(`
      SELECT * FROM admin_task_handoffs WHERE taskId = ? ORDER BY id DESC LIMIT 1
    `).get(deployed.id));
    const overlaps = deployedPlan && [
      intersectExact(surfaces.files, deployedPlan.affectedSurfaces?.files),
      intersectExact(surfaces.apis, deployedPlan.affectedSurfaces?.apis),
      intersectExact(surfaces.database, deployedPlan.affectedSurfaces?.database),
      intersectExact(handoff?.changedFiles, deployedHandoff?.changedFiles)
    ].some((items) => items.length > 0);
    if (overlaps) taskKeys.push(deployed.taskKey);
  }
  return taskKeys;
}

function dependencyCompletionSummary(database, dependency, requestedTaskKey) {
  if (!dependency) {
    return { taskKey: requestedTaskKey, status: "missing", satisfied: false, completedAt: null };
  }
  if (dependency.namespace === "LOCAL") {
    const update = database.prepare(`
      SELECT completedAt FROM local_update_entries
      WHERE taskId = ? OR taskKey = ? ORDER BY id DESC LIMIT 1
    `).get(dependency.id, dependency.taskKey);
    return {
      taskKey: dependency.taskKey,
      status: dependency.status,
      satisfied: dependency.status === "local_completed" && Boolean(update),
      completedAt: update?.completedAt || null
    };
  }
  if (dependency.status === "completed_no_release") {
    const completion = database.prepare(`
      SELECT completedAt FROM nonrelease_completion_entries
      WHERE taskId = ? OR taskKey = ? ORDER BY id DESC LIMIT 1
    `).get(dependency.id, dependency.taskKey);
    return {
      taskKey: dependency.taskKey,
      status: dependency.status,
      satisfied: Boolean(completion),
      completedAt: completion?.completedAt || null
    };
  }
  const release = database.prepare(`
    SELECT deployedAt FROM release_log_entries
    WHERE taskKey = ? OR taskKey IN (
      SELECT aliasKey FROM admin_task_key_aliases WHERE taskId = ?
    ) OR (? IS NOT NULL AND releaseKey = ?)
    ORDER BY id DESC LIMIT 1
  `).get(dependency.taskKey, dependency.id, dependency.releaseKey, dependency.releaseKey);
  const closeoutRequired = taskRecordRequiredSince(database, "releaseCloseoutRequiredSince", dependency);
  const closeout = closeoutRequired ? database.prepare(`
    SELECT closedAt FROM admin_task_release_closeouts
    WHERE taskId = ? OR taskKey = ? ORDER BY id DESC LIMIT 1
  `).get(dependency.id, dependency.taskKey) : null;
  return {
    taskKey: dependency.taskKey,
    status: dependency.status,
    satisfied: dependency.status === "deployed"
      && Boolean(release)
      && (!closeoutRequired || Boolean(closeout)),
    completedAt: closeout?.closedAt || release?.deployedAt || dependency.deployedAt || null
  };
}

function buildTaskConflictSummary(database, task, plan, handoff) {
  const summary = {
    planFiles: [],
    apis: [],
    database: [],
    candidateFiles: [],
    taskKeys: [],
    blockingTaskKeys: [],
    warningTaskKeys: [],
    hasConflict: false
  };
  if (!plan) return summary;
  const currentDependencies = new Set(plan.dependsOnTaskKeys || []);
  const currentSurfaces = plan.affectedSurfaces || {};
  const rows = database.prepare(`
    SELECT * FROM admin_tasks
    WHERE id <> ? AND status NOT IN ('local_completed', 'completed_no_release', 'deployed', 'rolled_back', 'cancelled')
    ORDER BY id
  `).all(task.id);
  const taskKeys = new Set();
  const blockingTaskKeys = new Set();
  for (const row of rows) {
    const other = taskFromRow(row);
    const otherPlan = other.activePlanId
      ? taskPlanFromRow(database.prepare("SELECT * FROM admin_task_plans WHERE id = ?").get(other.activePlanId))
      : taskPlanFromRow(database.prepare(`
        SELECT * FROM admin_task_plans WHERE taskId = ? ORDER BY revision DESC LIMIT 1
      `).get(other.id));
    if (!otherPlan) continue;
    const otherHandoff = taskHandoffFromRow(database.prepare(`
      SELECT * FROM admin_task_handoffs WHERE taskId = ? ORDER BY id DESC LIMIT 1
    `).get(other.id));
    const groups = [
      ["planFiles", intersectExact(currentSurfaces.files, otherPlan.affectedSurfaces?.files)],
      ["apis", intersectExact(currentSurfaces.apis, otherPlan.affectedSurfaces?.apis)],
      ["database", intersectExact(currentSurfaces.database, otherPlan.affectedSurfaces?.database)],
      ["candidateFiles", intersectExact(handoff?.changedFiles, otherHandoff?.changedFiles)]
    ];
    if (!groups.some(([, items]) => items.length)) continue;
    taskKeys.add(other.taskKey);
    for (const [field, items] of groups) {
      if (items.length) summary[field].push({ taskKey: other.taskKey, items });
    }
    const otherDependencies = new Set(otherPlan.dependsOnTaskKeys || []);
    const otherHasActiveCandidate = !other.blocked && (
      ["in_progress", "ready_for_acceptance"].includes(otherHandoff?.executionStatus)
      || ["ready_to_deploy", "deploying", "production_acceptance"].includes(other.status)
    );
    if (otherHasActiveCandidate && (
      currentDependencies.has(other.taskKey)
      || (!otherDependencies.has(task.taskKey) && compareConflictOrder(other, task) < 0)
    )) {
      blockingTaskKeys.add(other.taskKey);
    }
  }
  summary.taskKeys = [...taskKeys];
  summary.blockingTaskKeys = [...blockingTaskKeys];
  summary.warningTaskKeys = summary.taskKeys.filter((taskKey) => !blockingTaskKeys.has(taskKey));
  summary.hasConflict = summary.taskKeys.length > 0;
  return summary;
}

function intersectExact(left, right) {
  const rightSet = new Set(Array.isArray(right) ? right : []);
  return [...new Set(Array.isArray(left) ? left : [])].filter((item) => rightSet.has(item));
}

function compareConflictOrder(left, right) {
  const rank = { urgent: 0, high: 1, medium: 2, low: 3 };
  const priority = (rank[left.priority] ?? 9) - (rank[right.priority] ?? 9);
  if (priority) return priority;
  const due = String(left.dueAt || "9999-12-31").localeCompare(String(right.dueAt || "9999-12-31"));
  if (due) return due;
  const updated = String(left.updatedAt || "").localeCompare(String(right.updatedAt || ""));
  if (updated) return updated;
  return left.taskKey.localeCompare(right.taskKey);
}

function taskPlanFromRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    taskId: Number(row.taskId),
    revision: Number(row.revision),
    recordRevision: Number(row.recordRevision || 1),
    planVersion: row.planVersion || "",
    status: row.status,
    objective: row.objective || "",
    baselineEvidence: row.baselineEvidence || "",
    rootCause: row.rootCause || "",
    implementationSteps: parseJson(row.implementationStepsJson) || [],
    affectedSurfaces: parseJson(row.affectedSurfacesJson) || {
      files: [],
      modules: [],
      apis: [],
      database: [],
      infrastructure: []
    },
    migrationPlan: row.migrationPlan || "",
    compatibilityPlan: row.compatibilityPlan || "",
    securityBoundaries: row.securityBoundaries || "",
    testPlan: parseJson(row.testPlanJson) || [],
    deploymentPlan: parseJson(row.deploymentPlanJson) || [],
    rollbackPlan: row.rollbackPlan || "",
    stopConditions: parseJson(row.stopConditionsJson) || [],
    dependsOnTaskKeys: parseJson(row.dependencyTaskKeysJson) || [],
    dependencies: parseJson(row.dependenciesJson) || [],
    risks: parseJson(row.risksJson) || [],
    sourceDocumentPath: row.sourceDocumentPath || "",
    sourceDocumentSha256: row.sourceDocumentSha256 || "",
    author: row.author,
    submittedBy: row.submittedBy || null,
    submittedAt: row.submittedAt || null,
    confirmedBy: row.confirmedBy || null,
    confirmedAt: row.confirmedAt || null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function taskHandoffFromRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    taskId: Number(row.taskId),
    planId: Number(row.planId),
    idempotencyKey: row.idempotencyKey,
    executionStatus: row.executionStatus,
    currentStep: Number(row.currentStep || 0),
    completedSteps: parseJson(row.completedStepsJson) || [],
    nextAction: row.nextAction,
    blockers: parseJson(row.blockersJson) || [],
    changedFiles: parseJson(row.changedFilesJson) || [],
    commits: parseJson(row.commitsJson) || [],
    evidence: parseJson(row.evidenceJson) || [],
    candidate: row.candidate || "",
    rollbackPoint: row.rollbackPoint || "",
    baselineCommit: row.baselineCommit || "",
    baselineCapturedAt: row.baselineCapturedAt || "",
    candidateCommit: row.candidateCommit || "",
    candidateSha256: row.candidateSha256 || "",
    lastExecutor: row.lastExecutor,
    recordedAt: row.recordedAt
  };
}

function taskEventFromRow(row) {
  return {
    id: Number(row.id),
    taskId: Number(row.taskId),
    eventType: row.eventType,
    fromStage: row.fromStage || null,
    toStage: row.toStage || null,
    summary: row.summary,
    details: parseJson(row.detailsJson) || {},
    actor: row.actor,
    recordedAt: row.recordedAt
  };
}

function insertTaskEvent(database, taskId, event, actor, recordedAt) {
  database.prepare(`
    INSERT INTO admin_task_events (
      taskId, eventType, fromStage, toStage, summary, detailsJson, actor, recordedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    taskId,
    event.eventType,
    event.fromStage || null,
    event.toStage || null,
    String(event.summary || "任务更新").slice(0, 2000),
    JSON.stringify(event.details || {}),
    String(actor || "admin").slice(0, 120),
    recordedAt
  );
}

function taskUpdateColumns(patch) {
  const mapping = {
    title: "title",
    module: "module",
    source: "source",
    priority: "priority",
    riskLevel: "riskLevel",
    dueAt: "dueAt",
    plannedDeployAt: "plannedDeployAt",
    versionCode: "versionCode",
    requirement: "requirement",
    scope: "scope",
    outOfScope: "outOfScope",
    implementationSummary: "implementationSummary",
    rollbackPlan: "rollbackPlan",
    productionValidation: "productionValidation"
  };
  const columns = [];
  for (const [field, column] of Object.entries(mapping)) {
    if (Object.hasOwn(patch, field)) columns.push({ field, column, value: patch[field] || null });
  }
  if (Object.hasOwn(patch, "acceptanceCriteria")) {
    columns.push({
      field: "acceptanceCriteria",
      column: "acceptanceCriteriaJson",
      value: JSON.stringify(patch.acceptanceCriteria)
    });
  }
  if (Object.hasOwn(patch, "localAcceptance")) {
    columns.push({
      field: "localAcceptance",
      column: "localAcceptanceJson",
      value: JSON.stringify(patch.localAcceptance)
    });
  }
  return columns;
}

function taskTransitionColumns(patch) {
  const mapping = {
    stage: "stage",
    status: "status",
    blocked: "blocked",
    blockedReason: "blockedReason",
    productionValidation: "productionValidation"
  };
  return Object.entries(mapping)
    .filter(([field]) => Object.hasOwn(patch, field))
    .map(([field, column]) => ({
      field,
      column,
      value: field === "blocked" ? (patch[field] ? 1 : 0) : patch[field]
    }));
}

function taskNotFoundError() {
  const error = new Error("Task not found");
  error.code = "TASK_NOT_FOUND";
  return error;
}

function taskConflictError() {
  const error = new Error("Task changed since it was loaded");
  error.code = "TASK_REVISION_CONFLICT";
  return error;
}

function taskDeploymentGateError(reasons = []) {
  const error = new Error(`Deployment gate failed: ${reasons.join(", ") || "unknown"}`);
  error.code = "TASK_DEPLOYMENT_GATE_FAILED";
  error.reasons = [...reasons];
  return error;
}

function taskProjectNotFoundError() {
  const error = new Error("Task project not found");
  error.code = "TASK_PROJECT_NOT_FOUND";
  return error;
}

function taskProjectConflictError(message) {
  const error = new Error(message);
  error.code = "TASK_PROJECT_CONFLICT";
  return error;
}

function taskProjectFromRow(row) {
  if (!row) return null;
  const totalCount = Number(row.totalCount || 0);
  const completedCount = Number(row.completedCount || 0);
  return {
    id: Number(row.id),
    projectKey: row.projectKey,
    name: row.name,
    description: row.description || "",
    color: row.color,
    owner: row.owner,
    startAt: row.startAt || "",
    dueAt: row.dueAt || "",
    sortOrder: Number(row.sortOrder || 0),
    archived: Boolean(row.archived),
    revision: Number(row.revision || 1),
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    totalCount,
    completedCount,
    unfinishedCount: Number(row.unfinishedCount || 0),
    progressPercent: totalCount ? Math.round((completedCount / totalCount) * 100) : 0,
    lastTaskUpdatedAt: row.lastTaskUpdatedAt || null
  };
}

function defaultTaskProjectKey(namespace) {
  return {
    HM: "huimaomao",
    TAPD: "tapd-rd",
    LOCAL: "local-tools"
  }[String(namespace || "").toUpperCase()] || "unassigned";
}

function resolveTaskProject(database, projectKey, namespace) {
  const key = String(projectKey || defaultTaskProjectKey(namespace)).trim().toLowerCase();
  const project = database.prepare(`
    SELECT * FROM admin_task_projects WHERE projectKey = ?
  `).get(key);
  if (!project) throw taskProjectNotFoundError();
  if (project.archived) throw taskProjectConflictError("Archived project cannot receive tasks");
  return project;
}

function taskKeyConflictError(expectedTaskKey, actualTaskKey) {
  const error = new Error(`Expected task key ${expectedTaskKey}, next available key is ${actualTaskKey}`);
  error.code = "TASK_KEY_CONFLICT";
  error.expectedTaskKey = expectedTaskKey;
  error.actualTaskKey = actualTaskKey;
  return error;
}

function taskPlanNotFoundError() {
  const error = new Error("Task plan not found");
  error.code = "TASK_PLAN_NOT_FOUND";
  return error;
}

function taskPlanError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function assertTaskRevision(task, revision) {
  const expectedRevision = Number(revision);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== task.revision) {
    throw taskConflictError();
  }
}

function assertPlanRecordRevision(plan, revision) {
  const expectedRevision = Number(revision);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== plan.recordRevision) {
    throw taskConflictError();
  }
}

function assertLatestTaskPlan(database, taskId, revision, {
  activePlanId = null,
  planId = null
} = {}) {
  const latest = Number(database.prepare(`
    SELECT COALESCE(MAX(revision), 0) AS revision
    FROM admin_task_plans WHERE taskId = ?
  `).get(taskId)?.revision || 0);
  if (Number(revision) === latest) return;

  const correctedActivePlan = Number(activePlanId) === Number(planId)
    && Number(planId) > 0;
  if (correctedActivePlan) {
    const laterPlans = database.prepare(`
      SELECT id FROM admin_task_plans
      WHERE taskId = ? AND revision > ?
      ORDER BY revision ASC
    `).all(taskId, revision);
    const voidedPlanIds = new Set(database.prepare(`
      SELECT detailsJson FROM admin_task_events
      WHERE taskId = ? AND eventType = 'system_correction'
      ORDER BY id ASC
    `).all(taskId).map((row) => parseJson(row.detailsJson)).filter((details) => (
      details?.erroneousPlanDisposition === "voided_by_system_correction_event"
        && Number(details?.erroneousPlanId) > 0
    )).map((details) => Number(details.erroneousPlanId)));
    if (laterPlans.length && laterPlans.every((plan) => voidedPlanIds.has(Number(plan.id)))) return;
  }

  throw taskPlanError("TASK_PLAN_REVISION_CONFLICT", "Only the latest task plan revision can change");
}

function assertTaskPlanWritable(task) {
  if (TASK_TERMINAL_STATUSES.has(task.status)) {
    throw taskPlanError("TASK_PLAN_IMMUTABLE", `Task in ${task.status} cannot create a plan revision`);
  }
}

function assertTaskMutable(task) {
  if (TASK_TERMINAL_STATUSES.has(task.status)) {
    throw taskPlanError("TASK_IMMUTABLE", `Task in ${task.status} is read-only`);
  }
}

function normalizeTerminalHandoffReconciliation(value) {
  if (value === null || value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw taskPlanError("TASK_HANDOFF_RECONCILIATION_INVALID", "Terminal reconciliation must be an object");
  }
  const allowed = new Set([
    "kind", "expectedTaskRevision", "expectedTaskStatus", "priorHandoffId",
    "sourceReceiptSha256"
  ]);
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    throw taskPlanError("TASK_HANDOFF_RECONCILIATION_INVALID", "Terminal reconciliation contains unsupported fields");
  }
  const normalized = {
    kind: String(value.kind || "").trim(),
    expectedTaskRevision: Number(value.expectedTaskRevision),
    expectedTaskStatus: String(value.expectedTaskStatus || "").trim(),
    priorHandoffId: Number(value.priorHandoffId),
    sourceReceiptSha256: String(value.sourceReceiptSha256 || "").trim().toLowerCase()
  };
  if (normalized.kind !== "terminal_status_supersedes_blocked_handoff"
      || normalized.expectedTaskStatus !== "cancelled"
      || !Number.isSafeInteger(normalized.expectedTaskRevision)
      || normalized.expectedTaskRevision < 1
      || !Number.isSafeInteger(normalized.priorHandoffId)
      || normalized.priorHandoffId < 1
      || !/^[a-f0-9]{64}$/.test(normalized.sourceReceiptSha256)) {
    throw taskPlanError("TASK_HANDOFF_RECONCILIATION_INVALID", "Terminal reconciliation contract is invalid");
  }
  return Object.freeze(normalized);
}

function assertTerminalHandoffReconciliation(task, latestHandoff, handoff, reconciliation) {
  if (!task
      || task.status !== "cancelled"
      || task.status !== reconciliation.expectedTaskStatus
      || task.revision !== reconciliation.expectedTaskRevision
      || task.blocked
      || latestHandoff?.id !== reconciliation.priorHandoffId
      || latestHandoff?.executionStatus !== "blocked") {
    throw taskPlanError(
      "TASK_HANDOFF_RECONCILIATION_CONFLICT",
      "Cancelled task or exact prior blocked handoff changed"
    );
  }
  if (handoff.executionStatus !== "not_started"
      || handoff.currentStep !== 0
      || handoff.blockers.length
      || handoff.changedFiles.length
      || handoff.commits.length
      || handoff.candidateCommit
      || handoff.candidateSha256) {
    throw taskPlanError(
      "TASK_HANDOFF_RECONCILIATION_INVALID",
      "Cancelled terminal reconciliation must be non-blocked and cannot introduce changes or a candidate"
    );
  }
}

function findTaskHandoffPlanId(database, task) {
  const active = task.activePlanId
    ? database.prepare("SELECT id FROM admin_task_plans WHERE id = ? AND taskId = ?").get(task.activePlanId, task.id)
    : null;
  if (active) return Number(active.id);
  const latest = database.prepare("SELECT id FROM admin_task_plans WHERE taskId = ? ORDER BY revision DESC, id DESC LIMIT 1").get(task.id);
  return latest ? Number(latest.id) : null;
}

function createTaskHandoffPlanAnchor(database, task, actor, now) {
  const revision = Number(database.prepare("SELECT COALESCE(MAX(revision), 0) + 1 AS revision FROM admin_task_plans WHERE taskId = ?").get(task.id)?.revision || 1);
  const result = database.prepare("INSERT INTO admin_task_plans (taskId, revision, recordRevision, planVersion, status, objective, implementationStepsJson, affectedSurfacesJson, testPlanJson, deploymentPlanJson, stopConditionsJson, dependenciesJson, dependencyTaskKeysJson, risksJson, author, createdAt, updatedAt) VALUES (?, ?, 1, ?, 'draft', ?, '[]', '{}', '[]', '[]', '[]', '[]', '[]', '[]', ?, ?, ?)").run(
    task.id, revision, task.versionCode || ("registration-" + task.taskKey),
    "开发交接登记锚点，正式实施方案可后补。",
    String(actor || "admin").slice(0, 120), now, now
  );
  insertTaskEvent(database, task.id, {
    eventType: "plan_registration_anchor_created",
    fromStage: task.stage,
    toStage: task.stage,
    summary: "为开发交接创建登记锚点，未确认方案不阻塞开发",
    details: { planId: Number(result.lastInsertRowid), planRevision: revision }
  }, actor, now);
  return Number(result.lastInsertRowid);
}

function taskRequiresConfirmedPlan(task) {
  return ["execution", "local_acceptance", "release"].includes(task.stage)
    && !TASK_TERMINAL_STATUSES.has(task.status);
}

function assertTaskPlanDependencies(database, task, plan, { includeSubmittedPlans = false } = {}) {
  const dependencyKeys = Array.isArray(plan?.dependsOnTaskKeys) ? plan.dependsOnTaskKeys : [];
  for (const dependencyKey of dependencyKeys) {
    if (dependencyKey === task.taskKey) {
      throw taskPlanError("TASK_PLAN_DEPENDENCY_SELF", "A task cannot depend on itself");
    }
    const dependency = database.prepare("SELECT id FROM admin_tasks WHERE taskKey = ?").get(dependencyKey);
    if (!dependency) {
      throw taskPlanError(
        "TASK_PLAN_DEPENDENCY_UNKNOWN",
        `Dependency task does not exist: ${dependencyKey}`
      );
    }
  }

  const adjacency = new Map([[task.taskKey, dependencyKeys]]);
  const rows = database.prepare("SELECT id, taskKey, activePlanId FROM admin_tasks WHERE id <> ?").all(task.id);
  for (const row of rows) {
    const otherPlan = includeSubmittedPlans
      ? taskPlanFromRow(database.prepare(`
        SELECT * FROM admin_task_plans
        WHERE taskId = ? AND status IN ('pending_confirmation', 'confirmed')
        ORDER BY revision DESC LIMIT 1
      `).get(row.id))
      : taskPlanFromRow(database.prepare(`
        SELECT * FROM admin_task_plans WHERE id = ? AND taskId = ?
      `).get(row.activePlanId || 0, row.id));
    adjacency.set(row.taskKey, otherPlan?.dependsOnTaskKeys || []);
  }

  const visiting = new Set();
  const visited = new Set();
  const visit = (taskKey) => {
    if (visiting.has(taskKey)) {
      throw taskPlanError("TASK_PLAN_DEPENDENCY_CYCLE", `Task dependency cycle includes ${taskKey}`);
    }
    if (visited.has(taskKey)) return;
    visiting.add(taskKey);
    for (const dependencyKey of adjacency.get(taskKey) || []) visit(dependencyKey);
    visiting.delete(taskKey);
    visited.add(taskKey);
  };
  visit(task.taskKey);
}

function normalizePlanRevision(value) {
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw taskPlanError("TASK_PLAN_REVISION_INVALID", "Task plan revision must be a positive integer");
  }
  return revision;
}

function normalizeIdempotencyKey(value) {
  const key = String(value || "").trim();
  if (!/^[A-Za-z0-9._:-]{8,160}$/.test(key)) {
    throw taskPlanError("TASK_HANDOFF_INVALID", "idempotencyKey must use 8-160 safe characters");
  }
  return key;
}

function normalizeTaskCommandId(value) {
  const commandId = String(value || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(commandId)) {
    throw taskPlanError(
      "TASK_COMMAND_INVALID",
      "commandId must use 8-128 safe characters"
    );
  }
  return commandId;
}

function normalizeTaskCommandSha256(value) {
  const hash = String(value || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    throw taskPlanError("TASK_COMMAND_INVALID", "requestSha256 must be a SHA-256 hash");
  }
  return hash;
}

function normalizeTaskCommandIdentity({
  commandId,
  commandName,
  requestSha256,
  executionMode = "legacy",
  clientBinding = null,
  actor,
  actorContext = null
}) {
  const normalizedName = String(commandName || "").trim();
  const normalizedHash = normalizeTaskCommandSha256(requestSha256);
  const normalizedExecutionMode = String(executionMode || "legacy").trim();
  const normalizedActor = String(actor || "").trim();
  if (!/^[a-z][a-z0-9._-]{2,79}$/.test(normalizedName)) {
    throw taskPlanError("TASK_COMMAND_INVALID", "commandName is invalid");
  }
  if (!["legacy", "atomic_v1", "read_only_v1", "external_idempotent_v1"].includes(normalizedExecutionMode)) {
    throw taskPlanError("TASK_COMMAND_INVALID", "executionMode is invalid");
  }
  if (!normalizedActor || normalizedActor.length > 120) {
    throw taskPlanError("TASK_COMMAND_INVALID", "actor is invalid");
  }
  return {
    commandId: normalizeTaskCommandId(commandId),
    commandName: normalizedName,
    requestSha256: normalizedHash,
    executionMode: normalizedExecutionMode,
    clientBinding: normalizeTaskCommandClientBinding(clientBinding),
    actor: normalizedActor,
    actorContext: normalizeTaskCommandActorContext(actorContext)
  };
}

function normalizeTaskCommandActorContext(value) {
  if (value === null || value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw taskPlanError("TASK_COMMAND_INVALID", "actorContext must be an object");
  }
  const bounded = (item, name, max) => {
    const text = String(item || "").trim();
    if (!text || text.length > max) throw taskPlanError("TASK_COMMAND_INVALID", `${name} is invalid`);
    return text;
  };
  return {
    username: bounded(value.username, "actorContext username", 120),
    deviceId: bounded(value.deviceId, "actorContext deviceId", 160),
    role: bounded(value.role, "actorContext role", 40),
    transport: bounded(value.transport, "actorContext transport", 40)
  };
}

function normalizeTaskCommandClientBinding(value) {
  if (value === null || value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw taskPlanError("TASK_COMMAND_INVALID", "clientBinding must be an object");
  }
  const protocolVersion = Number(value.protocolVersion);
  const contentSha256 = String(value.contentSha256 || "").trim().toLowerCase();
  const manifestSha256 = String(value.manifestSha256 || "").trim().toLowerCase();
  const installationId = String(value.installationId || "").trim();
  const managedRulesProtocolVersion = Number(value.managedRulesProtocolVersion);
  if (!Number.isSafeInteger(protocolVersion) || protocolVersion < 1) {
    throw taskPlanError("TASK_COMMAND_INVALID", "clientBinding protocolVersion is invalid");
  }
  if (!/^[a-f0-9]{64}$/.test(contentSha256) || !/^[a-f0-9]{64}$/.test(manifestSha256)) {
    throw taskPlanError("TASK_COMMAND_INVALID", "clientBinding hashes must be SHA-256 values");
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(installationId)) {
    throw taskPlanError("TASK_COMMAND_INVALID", "clientBinding installationId is invalid");
  }
  if (!Number.isSafeInteger(managedRulesProtocolVersion) || managedRulesProtocolVersion < 1) {
    throw taskPlanError("TASK_COMMAND_INVALID", "clientBinding managedRulesProtocolVersion is invalid");
  }
  return { protocolVersion, contentSha256, manifestSha256, installationId, managedRulesProtocolVersion };
}

function taskCommandFromRow(row) {
  if (!row) return null;
  const clientBinding = row.clientProtocolVersion === null
    || row.clientProtocolVersion === undefined
    ? null
    : {
        protocolVersion: Number(row.clientProtocolVersion),
        contentSha256: row.clientContentSha256,
        manifestSha256: row.clientManifestSha256,
        installationId: row.clientInstallationId,
        ...(row.clientManagedRulesProtocolVersion === null || row.clientManagedRulesProtocolVersion === undefined
          ? {}
          : { managedRulesProtocolVersion: Number(row.clientManagedRulesProtocolVersion) })
      };
  return {
    commandId: row.commandId,
    commandName: row.commandName,
    requestSha256: row.requestSha256,
    executionMode: row.executionMode || "legacy",
    clientBinding,
    status: row.status,
    result: parseJson(row.resultJson),
    error: parseJson(row.errorJson),
    actor: row.actor,
    actorContext: row.actorUsername ? {
      username: row.actorUsername,
      deviceId: row.actorDeviceId,
      role: row.actorRole,
      transport: row.transport
    } : null,
    createdAt: row.createdAt,
    completedAt: row.completedAt
  };
}

function taskReleaseEvidenceFromRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    idempotencyKey: row.idempotency_key,
    taskKey: row.task_key,
    taskRevision: Number(row.task_revision),
    planRevision: Number(row.plan_revision),
    planSha256: row.plan_sha256,
    candidateCommit: row.candidate_commit,
    candidateSha256: row.candidate_sha256,
    manifestSha256: row.manifest_sha256,
    baselineFingerprint: row.baseline_fingerprint,
    deploymentScopeFingerprint: row.deployment_scope_fingerprint || "",
    runnerVersion: row.runner_version,
    runnerSha256: row.runner_sha256,
    qualificationSha256: row.qualification_sha256 || "",
    contractSha256: row.contract_sha256,
    bindingSha256: row.binding_sha256,
    status: row.status,
    failedPhase: row.failed_phase || "",
    result: parseJson(row.result_json) || {},
    mutationStarted: Boolean(row.mutation_started),
    rollbackStatus: row.rollback_status || "",
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    actor: row.actor,
    createdAt: row.created_at
  };
}

function resolveExistingTaskCommand(existing, expected) {
  if (
    existing.commandName !== expected.commandName
    || existing.requestSha256 !== expected.requestSha256
  ) {
    throw taskPlanError(
      "TASK_COMMAND_CONFLICT",
      "commandId is already bound to different content"
    );
  }
  if (existing.status === "completed") {
    return { state: "completed", command: existing };
  }
  if (existing.status === "failed") {
    return { state: "failed", command: existing };
  }
  throw taskPlanError(
    "TASK_COMMAND_IN_PROGRESS",
    "commandId is reserved but has no final result; inspect before retrying"
  );
}

function settleTaskCommand(database, {
  commandId,
  requestSha256,
  status,
  payload
}) {
  const normalizedId = normalizeTaskCommandId(commandId);
  const normalizedHash = String(requestSha256 || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedHash)) {
    throw taskPlanError("TASK_COMMAND_INVALID", "requestSha256 must be a SHA-256 hash");
  }
  if (!["completed", "failed"].includes(status)) {
    throw taskPlanError("TASK_COMMAND_INVALID", "command status is invalid");
  }
  const serialized = JSON.stringify(payload ?? null);
  if (Buffer.byteLength(serialized, "utf8") > 1024 * 1024) {
    throw taskPlanError("TASK_COMMAND_OUTPUT_TOO_LARGE", "command result exceeds 1 MiB");
  }
  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE admin_task_commands
    SET status = ?, resultJson = ?, errorJson = ?, completedAt = ?
    WHERE commandId = ? AND requestSha256 = ? AND status = 'pending'
  `).run(
    status,
    status === "completed" ? serialized : null,
    status === "failed" ? serialized : null,
    now,
    normalizedId,
    normalizedHash
  );
  if (!Number(result.changes || 0)) {
    const existing = taskCommandFromRow(database.prepare(`
      SELECT * FROM admin_task_commands WHERE commandId = ?
    `).get(normalizedId));
    if (!existing || existing.requestSha256 !== normalizedHash) {
      throw taskPlanError("TASK_COMMAND_CONFLICT", "commandId content changed");
    }
    return existing;
  }
  return taskCommandFromRow(database.prepare(`
    SELECT * FROM admin_task_commands WHERE commandId = ?
  `).get(normalizedId));
}

function taskHandoffFingerprint(handoff) {
  return JSON.stringify({
    planId: Number(handoff.planId),
    idempotencyKey: handoff.idempotencyKey,
    executionStatus: handoff.executionStatus,
    currentStep: Number(handoff.currentStep || 0),
    completedSteps: handoff.completedSteps || [],
    nextAction: handoff.nextAction,
    blockers: handoff.blockers || [],
    changedFiles: handoff.changedFiles || [],
    commits: handoff.commits || [],
    evidence: handoff.evidence || [],
    candidate: handoff.candidate || "",
    rollbackPoint: handoff.rollbackPoint || "",
    baselineCommit: handoff.baselineCommit || "",
    baselineCapturedAt: handoff.baselineCapturedAt || "",
    candidateCommit: handoff.candidateCommit || "",
    candidateSha256: handoff.candidateSha256 || ""
  });
}

const CLAIM_PHASES = new Set(["working", "testing", "ready_for_integration"]);
const CLAIM_LIVE_STATUSES = new Set(["working", "testing", "ready_for_integration"]);
const CLAIM_OPEN_STATUSES = new Set([...CLAIM_LIVE_STATUSES, "recovery_needed"]);
const CLAIM_STATUSES = new Set([...CLAIM_OPEN_STATUSES, "released", "taken_over"]);

function taskClaimFromRow(row, task = null) {
  if (!row) return null;
  return {
    id: Number(row.id),
    claimId: row.claimId,
    taskKey: row.taskKey || task?.taskKey || "",
    taskTitle: row.taskTitle || task?.title || "",
    projectKey: row.projectKey || task?.projectKey || "",
    taskRevision: Number(row.taskRevision),
    claimVersion: Number(row.claimVersion),
    status: row.status,
    phase: row.phase,
    executor: row.executorUsername,
    deviceId: row.deviceId,
    installationId: row.installationId,
    deviceName: row.deviceName,
    branch: row.branch,
    files: parseJson(row.filesJson) || [],
    threadRef: row.threadRef || "",
    startedAt: row.startedAt,
    lastHeartbeatAt: row.lastHeartbeatAt,
    leaseExpiresAt: row.leaseExpiresAt,
    lastReceipt: row.lastReceipt || "",
    reconciliationRef: row.reconciliationRef || "",
    takeoverReason: row.takeoverReason || "",
    releasedAt: row.releasedAt || null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function taskClaimFromJoinedRow(row) {
  return taskClaimFromRow(row, {
    taskKey: row.taskKey,
    title: row.taskTitle,
    projectKey: row.projectKey
  });
}

function projectExpiredClaimRow(row, recordedAt) {
  if (!row || !CLAIM_LIVE_STATUSES.has(row.status) || Date.parse(row.leaseExpiresAt) > Date.parse(recordedAt)) return row;
  return {
    ...row,
    status: "recovery_needed",
    claimVersion: Number(row.claimVersion) + 1,
    updatedAt: row.leaseExpiresAt
  };
}

function taskClaimEventFromRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    claimId: row.claimId,
    taskKey: row.taskKey || "",
    taskTitle: row.taskTitle || "",
    projectKey: row.projectKey || "",
    eventType: row.eventType,
    claimVersion: Number(row.claimVersion),
    status: row.status,
    phase: row.phase,
    details: parseJson(row.detailsJson) || {},
    actor: row.actor,
    occurredAt: row.occurredAt,
    recordedAt: row.recordedAt
  };
}

function insertTaskClaimEvent(database, claim, {
  eventType,
  actor,
  details = {},
  occurredAt,
  recordedAt
}) {
  database.prepare(`
    INSERT INTO admin_task_claim_events (
      claimId, taskId, eventType, claimVersion, status, phase,
      detailsJson, actor, occurredAt, recordedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    claim.claimId,
    Number(claim.taskId || database.prepare("SELECT taskId FROM admin_task_claims WHERE claimId = ?").get(claim.claimId)?.taskId),
    eventType,
    claim.claimVersion,
    claim.status,
    claim.phase,
    JSON.stringify(details || {}),
    String(actor || "system").slice(0, 120),
    occurredAt,
    recordedAt
  );
}

function expireTaskClaims(database, recordedAt, actor = "system:lease") {
  const rows = database.prepare(`
    SELECT c.*, t.taskKey, t.title AS taskTitle, p.projectKey
    FROM admin_task_claims c
    JOIN admin_tasks t ON t.id = c.taskId
    LEFT JOIN admin_task_projects p ON p.id = t.projectId
    WHERE c.status IN ('working','testing','ready_for_integration') AND c.leaseExpiresAt <= ?
    ORDER BY c.id
  `).all(recordedAt);
  for (const row of rows) {
    const changed = database.prepare(`
      UPDATE admin_task_claims
      SET status = 'recovery_needed', claimVersion = claimVersion + 1, updatedAt = ?
      WHERE id = ? AND claimVersion = ? AND status IN ('working','testing','ready_for_integration')
    `).run(recordedAt, row.id, row.claimVersion);
    if (!Number(changed.changes || 0)) continue;
    const claimRow = database.prepare("SELECT * FROM admin_task_claims WHERE id = ?").get(row.id);
    const claim = { ...taskClaimFromRow(claimRow, row), taskId: row.taskId };
    insertTaskClaimEvent(database, claim, {
      eventType: "claim.recovery_needed",
      actor,
      occurredAt: row.leaseExpiresAt,
      recordedAt,
      details: { reason: "lease_expired", previousStatus: row.status, leaseExpiresAt: row.leaseExpiresAt }
    });
  }
  return rows.length;
}

function normalizeClaimId(value) {
  const id = String(value || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(id)) {
    throw taskPlanError("TASK_CLAIM_INVALID", "claimId must use 8-128 safe characters");
  }
  return id;
}

function normalizeClaimPhase(value) {
  const phase = String(value || "").trim().toLowerCase();
  if (!CLAIM_PHASES.has(phase)) throw taskPlanError("TASK_CLAIM_INVALID", "Claim phase is invalid");
  return phase;
}

function normalizeClaimStatus(value) {
  const status = String(value || "").trim().toLowerCase();
  if (!CLAIM_STATUSES.has(status)) throw taskPlanError("TASK_CLAIM_INVALID", "Claim status is invalid");
  return status;
}

function normalizeClaimFiles(value) {
  if (!Array.isArray(value) || !value.length || value.length > 500) {
    throw taskPlanError("TASK_CLAIM_INVALID", "files must contain 1-500 repository-relative paths");
  }
  const seen = new Set();
  const files = [];
  for (const candidate of value) {
    const raw = String(candidate || "").trim().replace(/\\/g, "/");
    if (!raw || raw.startsWith("/") || /^[A-Za-z]:\//.test(raw) || raw.startsWith("//")) {
      throw taskPlanError("TASK_CLAIM_PATH_INVALID", "Claim files must be repository-relative paths");
    }
    const segments = raw.split("/");
    if (segments.some((segment) => !segment || segment === "." || segment === ".." || /[\u0000-\u001f\u007f]/.test(segment))) {
      throw taskPlanError("TASK_CLAIM_PATH_INVALID", "Claim files contain an unsafe path segment");
    }
    const normalized = segments.join("/").toLowerCase();
    if (normalized.length > 500) throw taskPlanError("TASK_CLAIM_PATH_INVALID", "Claim file path is too long");
    if (!seen.has(normalized)) { seen.add(normalized); files.push(normalized); }
  }
  return files.sort();
}

function normalizeClaimBranch(value) {
  const branch = boundedText(value, "branch", 300).replace(/\\/g, "/");
  if (branch.startsWith("/") || branch.endsWith("/") || branch.includes("..") || /[\s~^:?*\[\]\\]/.test(branch)) {
    throw taskPlanError("TASK_CLAIM_INVALID", "branch is not a safe Git branch name");
  }
  return branch;
}

function optionalClaimText(value, name, maxLength) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (text.length > maxLength || /[\u0000-\u001f\u007f]/.test(text)) {
    throw taskPlanError("TASK_CLAIM_INVALID", `${name} is invalid`);
  }
  return text;
}

function normalizeClaimOccurredAt(value, nowProvider) {
  const text = String(value || "").trim();
  if (!text) return nowProvider().toISOString();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(text) || Number.isNaN(Date.parse(text))) {
    throw taskPlanError("TASK_CLAIM_INVALID", "occurredAt must be a strict UTC ISO timestamp");
  }
  return new Date(text).toISOString();
}

function normalizeClaimLeaseExpiry(input, occurredAt) {
  const explicit = String(input?.leaseExpiresAt || "").trim();
  if (explicit) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(explicit) || Number.isNaN(Date.parse(explicit))) {
      throw taskPlanError("TASK_CLAIM_INVALID", "leaseExpiresAt must be a strict UTC ISO timestamp");
    }
    const normalized = new Date(explicit).toISOString();
    const duration = Date.parse(normalized) - Date.parse(occurredAt);
    if (duration <= 0 || duration > 2 * 60 * 60 * 1000) {
      throw taskPlanError("TASK_CLAIM_INVALID", "Lease duration must be greater than 0 and at most 120 minutes");
    }
    return normalized;
  }
  const minutesValue = input?.leaseMinutes ?? (input?.leaseSeconds === undefined ? 30 : Number(input.leaseSeconds) / 60);
  const minutes = Number(minutesValue);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 120) {
    throw taskPlanError("TASK_CLAIM_INVALID", "leaseMinutes must be between 1 and 120");
  }
  return new Date(Date.parse(occurredAt) + Math.round(minutes * 60 * 1000)).toISOString();
}

function normalizeExpectedClaimVersion(value, { initial = false } = {}) {
  const version = Number(value);
  if (!Number.isSafeInteger(version) || version < (initial ? 0 : 1)) {
    throw taskPlanError("TASK_CLAIM_INVALID", "expectedClaimVersion is invalid");
  }
  return version;
}

function normalizeClaimActor(actor, actorContext, input) {
  const username = optionalClaimText(actorContext?.username || input?.executor || actor, "executor", 120);
  const deviceId = optionalClaimText(actorContext?.deviceId || input?.deviceId, "deviceId", 160);
  const installationId = optionalClaimText(actorContext?.installationId || input?.installationId, "installationId", 160);
  const deviceName = optionalClaimText(actorContext?.deviceName || input?.deviceName || deviceId, "deviceName", 160);
  if (!username || !deviceId || !installationId || !deviceName) {
    throw taskPlanError("TASK_CLAIM_IDENTITY_REQUIRED", "Executor, deviceId, installationId and deviceName are required");
  }
  return { username, deviceId, installationId, deviceName, role: String(actorContext?.role || "") };
}

function assertClaimTaskRevision(task, value) {
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision !== Number(task.revision)) {
    const error = taskClaimConflictError("Task revision changed");
    error.code = "TASK_REVISION_CONFLICT";
    throw error;
  }
}

function assertClaimVersion(claim, expected) {
  if (Number(claim.claimVersion) !== Number(expected)) throw taskClaimConflictError("Claim version changed");
}

function assertClaimOwner(claim, identity) {
  if (identity.role === "owner") return;
  if (claim.executor !== identity.username || claim.deviceId !== identity.deviceId || claim.installationId !== identity.installationId) {
    throw taskPlanError("TASK_CLAIM_OWNER_MISMATCH", "Only the current claim writer can update or release it");
  }
}

function findTaskClaimFileConflicts(database, task, files, { excludeClaimId = "" } = {}) {
  const wanted = new Set(files);
  const rows = database.prepare(`
    SELECT c.*, t.taskKey, t.title AS taskTitle
    FROM admin_task_claims c JOIN admin_tasks t ON t.id = c.taskId
    WHERE t.projectId = ? AND c.status IN ('working','testing','ready_for_integration','recovery_needed')
      ${excludeClaimId ? "AND c.claimId <> ?" : ""}
    ORDER BY c.id
  `).all(task.projectId, ...(excludeClaimId ? [excludeClaimId] : []));
  const conflicts = [];
  for (const row of rows) {
    const overlap = (parseJson(row.filesJson) || []).filter((file) => wanted.has(String(file).toLowerCase()));
    if (!overlap.length) continue;
    conflicts.push({
      claimId: row.claimId,
      taskKey: row.taskKey,
      taskTitle: row.taskTitle,
      executor: row.executorUsername,
      device: row.deviceName,
      deviceId: row.deviceId,
      branch: row.branch,
      status: row.status,
      files: overlap,
      overlappingFiles: overlap
    });
  }
  return conflicts;
}

function taskClaimConflictError(message = "Claim version or state changed") {
  return taskPlanError("TASK_CLAIM_CONFLICT", message);
}

function taskClaimNotFoundError() {
  return taskPlanError("TASK_CLAIM_NOT_FOUND", "Task claim not found");
}

function taskClaimStateError(message) {
  return taskPlanError("TASK_CLAIM_STATE_INVALID", message);
}

function taskClaimFileConflictError(conflicts) {
  const error = taskPlanError("TASK_CLAIM_FILE_CONFLICT", "One or more files are already claimed");
  error.details = { conflicts };
  return error;
}

const TASK_BRANCH_LIFECYCLE_STATUSES = new Set(["active", "integrated", "archive_ready", "archived", "blocked"]);
const TASK_BRANCH_INTEGRATION_MODES = new Set(["unmerged", "merged_exact", "patch_equivalent_review", "manual"]);

function normalizeTaskBranchLifecycleStatus(value) {
  const status = String(value || "").trim().toLowerCase();
  if (!TASK_BRANCH_LIFECYCLE_STATUSES.has(status)) {
    throw taskPlanError("TASK_BRANCH_INVALID", "Branch lifecycle status is invalid");
  }
  return status;
}

function normalizeTaskBranchLifecycleInput(input) {
  const activeClaimIds = Array.isArray(input?.activeClaimIds)
    ? [...new Set(input.activeClaimIds.map((item) => normalizeClaimId(item)))].sort()
    : [];
  const blockers = Array.isArray(input?.blockers)
    ? [...new Set(input.blockers.map((item) => boundedText(item, "blocker", 500)))].sort()
    : [];
  const integrationMode = String(input?.integrationMode || "unmerged").trim().toLowerCase();
  if (!TASK_BRANCH_INTEGRATION_MODES.has(integrationMode)) {
    throw taskPlanError("TASK_BRANCH_INVALID", "integrationMode is invalid");
  }
  const status = normalizeTaskBranchLifecycleStatus(input?.status || "active");
  const authorizationSha256 = optionalTaskBranchSha256(input?.authorizationSha256, "authorizationSha256");
  const archiveRef = optionalClaimText(input?.archiveRef, "archiveRef", 500);
  if (status === "archived" && (!archiveRef || !authorizationSha256)) {
    throw taskPlanError("TASK_BRANCH_AUTHORIZATION_REQUIRED", "Archived state requires archiveRef and authorizationSha256");
  }
  if (status === "archived" && (
    input?.dirty === true
    || activeClaimIds.length
    || blockers.length
    || !String(input?.terminalTaskStatus || "").trim()
    || integrationMode !== "merged_exact"
    || !archiveRef.startsWith("refs/archive/branches/")
  )) {
    throw taskPlanError("TASK_BRANCH_ARCHIVE_UNSAFE", "Archived state requires clean, terminal, exactly integrated facts and a managed archive ref");
  }
  return {
    branchName: normalizeClaimBranch(input?.branchName),
    status,
    headSha: normalizeTaskBranchSha(input?.headSha, "headSha"),
    baseBranch: normalizeClaimBranch(input?.baseBranch || "main"),
    baseSha: normalizeTaskBranchSha(input?.baseSha, "baseSha"),
    integrationMode,
    worktreePath: optionalClaimText(input?.worktreePath, "worktreePath", 1000),
    dirty: input?.dirty === true,
    activeClaimIds,
    terminalTaskStatus: optionalClaimText(input?.terminalTaskStatus, "terminalTaskStatus", 100),
    blockers,
    archiveRef,
    authorizationSha256,
    lastReceipt: optionalClaimText(input?.lastReceipt, "lastReceipt", 500),
    occurredAt: normalizeClaimOccurredAt(input?.occurredAt, () => new Date())
  };
}

function normalizeTaskBranchSha(value, name) {
  const hash = String(value || "").trim().toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(hash)) throw taskPlanError("TASK_BRANCH_INVALID", `${name} must be a full Git SHA-1`);
  return hash;
}

function optionalTaskBranchSha256(value, name) {
  const hash = String(value || "").trim().toLowerCase();
  if (!hash) return "";
  if (!/^[a-f0-9]{64}$/.test(hash)) throw taskPlanError("TASK_BRANCH_INVALID", `${name} must be SHA-256`);
  return hash;
}

function taskBranchLifecycleFromRow(row, task = null) {
  if (!row) return null;
  return {
    id: Number(row.id),
    branchName: row.branchName,
    taskKey: row.taskKey || task?.taskKey || "",
    taskTitle: row.taskTitle || task?.title || "",
    projectKey: row.projectKey || task?.projectKey || "",
    taskRevision: Number(row.taskRevision),
    lifecycleVersion: Number(row.lifecycleVersion),
    status: row.status,
    headSha: row.headSha,
    baseBranch: row.baseBranch,
    baseSha: row.baseSha,
    integrationMode: row.integrationMode,
    worktreePath: row.worktreePath || "",
    dirty: Boolean(row.dirty),
    activeClaimIds: parseJson(row.activeClaimIdsJson) || [],
    terminalTaskStatus: row.terminalTaskStatus || "",
    blockers: parseJson(row.blockersJson) || [],
    archiveRef: row.archiveRef || "",
    authorizationSha256: row.authorizationSha256 || "",
    lastReceipt: row.lastReceipt || "",
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function taskBranchArchiveBlockers(lifecycle) {
  const blockers = [...(lifecycle.blockers || [])];
  if (lifecycle.dirty) blockers.push("dirty_worktree");
  if (lifecycle.activeClaimIds?.length) blockers.push("active_claim");
  if (!lifecycle.terminalTaskStatus) blockers.push("task_not_terminal");
  if (!["merged_exact", "patch_equivalent_review"].includes(lifecycle.integrationMode)) blockers.push("not_integrated");
  return [...new Set(blockers)].sort();
}

function assertCanonicalTaskBranch(database, task, current, next) {
  if (next.status === "archived") return;
  const competing = database.prepare(`
    SELECT branchName, worktreePath, status
    FROM admin_task_branch_lifecycles
    WHERE taskId = ? AND branchName <> ? AND status <> 'archived'
    ORDER BY id LIMIT 1
  `).get(task.id, next.branchName);
  if (competing) {
    throw taskPlanError(
      "TASK_BRANCH_CANONICAL_CONFLICT",
      `Task already has canonical branch ${competing.branchName}`
    );
  }
  if (current?.worktreePath && next.worktreePath && current.worktreePath !== next.worktreePath) {
    throw taskPlanError(
      "TASK_WORKTREE_CANONICAL_CONFLICT",
      "Canonical task worktree cannot change before the branch is archived"
    );
  }
  if (!next.worktreePath) return;
  const occupied = database.prepare(`
    SELECT b.branchName, t.taskKey
    FROM admin_task_branch_lifecycles b
    JOIN admin_tasks t ON t.id = b.taskId
    WHERE b.worktreePath = ? AND b.branchName <> ? AND b.status <> 'archived'
    ORDER BY b.id LIMIT 1
  `).get(next.worktreePath, next.branchName);
  if (occupied) {
    throw taskPlanError(
      "TASK_WORKTREE_CONFLICT",
      `Worktree is already bound to ${occupied.taskKey}/${occupied.branchName}`
    );
  }
}

function assertTaskBranchLifecycleTransition(current, next) {
  if (!current) return;
  if (current.status === "archived") {
    throw taskPlanError("TASK_BRANCH_STATE_INVALID", "Archived branch lifecycle is immutable");
  }
  if (current.headSha !== next.headSha && !["active", "blocked"].includes(next.status)) {
    throw taskPlanError("TASK_BRANCH_STATE_INVALID", "A changed branch OID must return to active or blocked");
  }
  const allowed = {
    active: new Set(["active", "integrated", "archive_ready", "blocked"]),
    integrated: new Set(["integrated", "archive_ready", "blocked"]),
    archive_ready: new Set(["archive_ready", "archived", "blocked"]),
    blocked: new Set(["blocked", "active", "integrated", "archive_ready"])
  };
  if (!allowed[current.status]?.has(next.status)) {
    throw taskPlanError("TASK_BRANCH_STATE_INVALID", `Branch lifecycle cannot move from ${current.status} to ${next.status}`);
  }
}

function insertTaskBranchLifecycleEvent(database, taskId, lifecycle, { eventType, actor, details, occurredAt, recordedAt }) {
  database.prepare(`
    INSERT INTO admin_task_branch_lifecycle_events (
      branchName, taskId, eventType, lifecycleVersion, status,
      detailsJson, actor, occurredAt, recordedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    lifecycle.branchName, taskId, eventType, lifecycle.lifecycleVersion, lifecycle.status,
    JSON.stringify(details || {}), String(actor || "system").slice(0, 120), occurredAt, recordedAt
  );
}

function taskBranchLifecycleEventFromRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    branchName: row.branchName,
    taskKey: row.taskKey || "",
    taskTitle: row.taskTitle || "",
    eventType: row.eventType,
    lifecycleVersion: Number(row.lifecycleVersion),
    status: row.status,
    details: parseJson(row.detailsJson) || {},
    actor: row.actor,
    occurredAt: row.occurredAt,
    recordedAt: row.recordedAt
  };
}

const BRANCH_GOVERNANCE_TERMINAL_STATUSES = new Set(["completed", "blocked", "audit_pending"]);

function normalizeBranchGovernanceRequest(input = {}) {
  return {
    eventKey: normalizeGovernanceSafeId(input.eventKey, "eventKey"),
    repoKey: normalizeGovernanceRepoKey(input.repoKey),
    branchName: normalizeClaimBranch(input.branchName),
    headSha: normalizeTaskBranchSha(input.headSha, "headSha"),
    releaseKey: optionalClaimText(input.releaseKey, "releaseKey", 180),
    source: boundedText(input.source, "source", 120),
    occurredAt: normalizeClaimOccurredAt(input.occurredAt, () => new Date())
  };
}

function normalizeGovernanceSafeId(value, name) {
  const text = String(value || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,179}$/.test(text)) {
    throw taskPlanError("TASK_BRANCH_GOVERNANCE_INVALID", `${name} must use 8-180 safe characters`);
  }
  return text;
}

function normalizeGovernanceRepoKey(value) {
  const text = String(value || "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._/-]{2,179}$/.test(text) || text.includes("..")) {
    throw taskPlanError("TASK_BRANCH_GOVERNANCE_INVALID", "repoKey is invalid");
  }
  return text;
}

function normalizeGovernanceVersion(value) {
  const version = Number(value);
  if (!Number.isSafeInteger(version) || version < 1) {
    throw taskPlanError("TASK_BRANCH_GOVERNANCE_INVALID", "expectedVersion must be a positive integer");
  }
  return version;
}

function normalizeGovernanceStatus(value) {
  const status = String(value || "").trim().toLowerCase();
  if (!["pending", "leased", ...BRANCH_GOVERNANCE_TERMINAL_STATUSES].includes(status)) {
    throw taskPlanError("TASK_BRANCH_GOVERNANCE_INVALID", "Governance status is invalid");
  }
  return status;
}

function branchGovernanceRequestFromRow(row, task = null) {
  if (!row) return null;
  return {
    id: Number(row.id),
    eventKey: row.eventKey,
    taskKey: row.taskKey || task?.taskKey || "",
    taskTitle: row.taskTitle || task?.title || "",
    taskRevision: Number(row.taskRevision),
    requestVersion: Number(row.requestVersion),
    repoKey: row.repoKey,
    branchName: row.branchName,
    headSha: row.headSha,
    releaseKey: row.releaseKey || "",
    source: row.source,
    status: row.status,
    leaseId: row.leaseId || "",
    leaseOwnerDeviceId: row.leaseOwnerDeviceId || "",
    leaseOwnerInstallationId: row.leaseOwnerInstallationId || "",
    leaseExpiresAt: row.leaseExpiresAt || "",
    outcome: parseJson(row.outcomeJson) || {},
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt || "",
    observationSha256: row.observationSha256 || "",
    observationStartedAt: row.observationStartedAt || "",
    eligibleAt: row.eligibleAt || "",
    observationBlockers: parseJson(row.observationBlockersJson) || [],
    cleanupPaused: Boolean(row.cleanupPaused)
  };
}

function readBranchGovernancePolicy(database) {
  const rows = new Map(database.prepare(`
    SELECT key, value, updatedAt FROM admin_task_settings
    WHERE key IN ('automaticBranchCleanupEnabled', 'automaticBranchCleanupKillSwitch')
  `).all().map((row) => [row.key, row]));
  const enabled = rows.get("automaticBranchCleanupEnabled");
  const killSwitch = rows.get("automaticBranchCleanupKillSwitch");
  return {
    schemaVersion: 1,
    mode: "automatic_24h",
    observationHours: 24,
    enabled: enabled?.value === "1",
    killSwitch: killSwitch?.value === "1",
    updatedAt: [enabled?.updatedAt, killSwitch?.updatedAt].filter(Boolean).sort().at(-1) || ""
  };
}

function branchGovernanceRequestFingerprint(request) {
  return JSON.stringify({
    taskKey: request.taskKey,
    taskRevision: request.taskRevision,
    repoKey: request.repoKey,
    branchName: request.branchName,
    headSha: request.headSha,
    releaseKey: request.releaseKey || "",
    source: request.source
  });
}

function assertBranchGovernanceLeaseOwner(current, input, identity, recordedAt) {
  if (current.status !== "leased" || Date.parse(current.leaseExpiresAt) <= Date.parse(recordedAt)) {
    throw taskPlanError("TASK_BRANCH_GOVERNANCE_LEASE_EXPIRED", "Global governance lease is not active");
  }
  if (current.leaseId !== normalizeGovernanceSafeId(input?.leaseId, "leaseId")
      || current.leaseOwnerDeviceId !== identity.deviceId
      || current.leaseOwnerInstallationId !== identity.installationId) {
    throw taskPlanError("TASK_BRANCH_GOVERNANCE_LEASE_OWNER_MISMATCH", "Only the global lease holder may mutate this request");
  }
}

function observeBranchGovernanceLease(database, input, { actor, actorContext, nowProvider }) {
  const identity = normalizeClaimActor(actor, actorContext, input);
  const eventKey = normalizeGovernanceSafeId(input?.eventKey, "eventKey");
  const expectedVersion = normalizeGovernanceVersion(input?.expectedVersion);
  const occurredAt = normalizeClaimOccurredAt(input?.occurredAt, nowProvider);
  const recordedAt = nowProvider().toISOString();
  if (typeof input?.safe !== "boolean") {
    throw taskPlanError("TASK_BRANCH_GOVERNANCE_INVALID", "safe must be a boolean");
  }
  const blockers = Array.isArray(input?.blockers)
    ? [...new Set(input.blockers.map((item) => String(item || "").trim()).filter(Boolean))].sort()
    : [];
  if (blockers.length > 50 || Buffer.byteLength(JSON.stringify(blockers), "utf8") > 4000) {
    throw taskPlanError("TASK_BRANCH_GOVERNANCE_INVALID", "observation blockers exceed the safe limit");
  }
  const observationSha256 = input.safe
    ? String(input?.observationSha256 || "").trim().toLowerCase()
    : "";
  if (input.safe && !/^[a-f0-9]{64}$/.test(observationSha256)) {
    throw taskPlanError("TASK_BRANCH_GOVERNANCE_INVALID", "safe observation requires a SHA-256 fingerprint");
  }
  const operation = () => {
    const current = branchGovernanceRequestFromRow(database.prepare(`
      SELECT g.*, t.taskKey, t.title AS taskTitle FROM admin_branch_governance_requests g
      JOIN admin_tasks t ON t.id = g.taskId WHERE g.eventKey = ?
    `).get(eventKey));
    if (!current) throw taskPlanError("TASK_BRANCH_GOVERNANCE_NOT_FOUND", "Governance request not found");
    if (current.requestVersion !== expectedVersion) throw taskPlanError("TASK_BRANCH_GOVERNANCE_CONFLICT", "Governance request version changed");
    assertBranchGovernanceLeaseOwner(current, input, identity, recordedAt);
    const unchanged = input.safe
      && current.observationSha256 === observationSha256
      && Boolean(current.observationStartedAt);
    const hadObservation = Boolean(current.observationStartedAt);
    const observationStartedAt = input.safe
      ? unchanged ? current.observationStartedAt : recordedAt
      : null;
    const eligibleAt = observationStartedAt
      ? new Date(Date.parse(observationStartedAt) + 24 * 60 * 60 * 1000).toISOString()
      : null;
    const nextVersion = expectedVersion + 1;
    const changed = database.prepare(`
      UPDATE admin_branch_governance_requests SET requestVersion = ?, status = 'pending',
        leaseId = NULL, leaseOwnerDeviceId = NULL, leaseOwnerInstallationId = NULL, leaseExpiresAt = NULL,
        observationSha256 = ?, observationStartedAt = ?, eligibleAt = ?, observationBlockersJson = ?, updatedAt = ?
      WHERE eventKey = ? AND requestVersion = ? AND status = 'leased'
    `).run(
      nextVersion, input.safe ? observationSha256 : null, observationStartedAt, eligibleAt,
      JSON.stringify(input.safe ? [] : blockers), recordedAt, eventKey, expectedVersion
    );
    if (!Number(changed.changes || 0)) throw taskPlanError("TASK_BRANCH_GOVERNANCE_CONFLICT", "Governance observation changed concurrently");
    const request = branchGovernanceRequestFromRow(database.prepare(`
      SELECT g.*, t.taskKey, t.title AS taskTitle FROM admin_branch_governance_requests g
      JOIN admin_tasks t ON t.id = g.taskId WHERE g.eventKey = ?
    `).get(eventKey));
    insertBranchGovernanceEvent(database, request, {
      eventType: input.safe
        ? unchanged
          ? "branch.governance.observation_confirmed"
          : hadObservation ? "branch.governance.observation_reset" : "branch.governance.observation_started"
        : "branch.governance.observation_reset",
      actor, occurredAt, recordedAt,
      details: { safe: input.safe, observationSha256: request.observationSha256, observationStartedAt, eligibleAt, blockers: request.observationBlockers }
    });
    return { request };
  };
  return database.inTransaction ? operation() : database.transaction(operation)();
}

function mutateBranchGovernanceLease(database, input, { actor, actorContext, nowProvider, mode }) {
  const identity = normalizeClaimActor(actor, actorContext, input);
  const eventKey = normalizeGovernanceSafeId(input?.eventKey, "eventKey");
  const expectedVersion = normalizeGovernanceVersion(input?.expectedVersion);
  const occurredAt = normalizeClaimOccurredAt(input?.occurredAt, nowProvider);
  const recordedAt = nowProvider().toISOString();
  const operation = () => {
    const current = branchGovernanceRequestFromRow(database.prepare(`
      SELECT g.*, t.taskKey, t.title AS taskTitle FROM admin_branch_governance_requests g
      JOIN admin_tasks t ON t.id = g.taskId WHERE g.eventKey = ?
    `).get(eventKey));
    if (!current) throw taskPlanError("TASK_BRANCH_GOVERNANCE_NOT_FOUND", "Governance request not found");
    if (current.requestVersion !== expectedVersion) throw taskPlanError("TASK_BRANCH_GOVERNANCE_CONFLICT", "Governance request version changed");
    assertBranchGovernanceLeaseOwner(current, input, identity, recordedAt);
    const nextVersion = expectedVersion + 1;
    let status = "leased";
    let leaseExpiresAt = current.leaseExpiresAt;
    let outcome = current.outcome;
    let completedAt = null;
    if (mode === "heartbeat") {
      leaseExpiresAt = normalizeClaimLeaseExpiry(input, occurredAt);
      if (Date.parse(leaseExpiresAt) <= Date.parse(recordedAt)) {
        throw taskPlanError("TASK_BRANCH_GOVERNANCE_LEASE_EXPIRED", "Heartbeat cannot register an expired lease");
      }
    } else if (mode === "release") {
      status = "pending";
      leaseExpiresAt = null;
    } else {
      status = normalizeGovernanceStatus(input?.status);
      if (!BRANCH_GOVERNANCE_TERMINAL_STATUSES.has(status)) {
        throw taskPlanError("TASK_BRANCH_GOVERNANCE_STATE_INVALID", "Completion status must be terminal");
      }
      outcome = input?.outcome && typeof input.outcome === "object" && !Array.isArray(input.outcome) ? input.outcome : {};
      const outcomeBytes = JSON.stringify(outcome);
      if (Buffer.byteLength(outcomeBytes, "utf8") > 16000) {
        throw taskPlanError("TASK_BRANCH_GOVERNANCE_INVALID", "outcome exceeds 16000 bytes");
      }
      completedAt = occurredAt;
      leaseExpiresAt = null;
    }
    const changed = database.prepare(`
      UPDATE admin_branch_governance_requests SET requestVersion = ?, status = ?,
        leaseId = ?, leaseOwnerDeviceId = ?, leaseOwnerInstallationId = ?, leaseExpiresAt = ?,
        outcomeJson = ?, updatedAt = ?, completedAt = ?
      WHERE eventKey = ? AND requestVersion = ? AND status = 'leased'
    `).run(
      nextVersion, status, mode === "heartbeat" ? current.leaseId : null,
      mode === "heartbeat" ? current.leaseOwnerDeviceId : null,
      mode === "heartbeat" ? current.leaseOwnerInstallationId : null,
      leaseExpiresAt, JSON.stringify(outcome), recordedAt, completedAt, eventKey, expectedVersion
    );
    if (!Number(changed.changes || 0)) throw taskPlanError("TASK_BRANCH_GOVERNANCE_CONFLICT", "Governance lease changed concurrently");
    const request = branchGovernanceRequestFromRow(database.prepare(`
      SELECT g.*, t.taskKey, t.title AS taskTitle FROM admin_branch_governance_requests g
      JOIN admin_tasks t ON t.id = g.taskId WHERE g.eventKey = ?
    `).get(eventKey));
    const eventType = mode === "complete"
      ? `branch.governance.${status}`
      : mode === "heartbeat" ? "branch.governance.lease_heartbeat" : "branch.governance.lease_released";
    insertBranchGovernanceEvent(database, request, {
      eventType, actor, occurredAt, recordedAt,
      details: mode === "complete" ? { outcome } : { leaseId: current.leaseId, leaseExpiresAt }
    });
    return { request };
  };
  return database.inTransaction ? operation() : database.transaction(operation)();
}

function recordBranchGovernanceEndpoint(database, input, { actor, actorContext, nowProvider }) {
  const identity = normalizeClaimActor(actor, actorContext, input);
  if (identity.deviceId !== String(input?.deviceId || "") || identity.installationId !== String(input?.installationId || "")) {
    throw taskPlanError("TASK_BRANCH_GOVERNANCE_ENDPOINT_IDENTITY_MISMATCH", "Endpoint receipt identity does not match the authenticated client");
  }
  const eventKey = normalizeGovernanceSafeId(input?.eventKey, "eventKey");
  const expectedVersion = normalizeGovernanceVersion(input?.expectedVersion);
  const occurredAt = normalizeClaimOccurredAt(input?.occurredAt, nowProvider);
  const recordedAt = nowProvider().toISOString();
  const endpointStatus = String(input?.status || "");
  if (!["endpoint_cleaned", "blocked", "audit_pending"].includes(endpointStatus)) {
    throw taskPlanError("TASK_BRANCH_GOVERNANCE_INVALID", "Endpoint status is invalid");
  }
  const operation = () => {
    const current = branchGovernanceRequestFromRow(database.prepare(`
      SELECT g.*, t.taskKey, t.title AS taskTitle FROM admin_branch_governance_requests g
      JOIN admin_tasks t ON t.id = g.taskId WHERE g.eventKey = ?
    `).get(eventKey));
    if (!current) throw taskPlanError("TASK_BRANCH_GOVERNANCE_NOT_FOUND", "Governance request not found");
    if (current.status !== "completed" || current.outcome?.remoteState !== "remote_archived") {
      throw taskPlanError("TASK_BRANCH_GOVERNANCE_STATE_INVALID", "Remote archive must complete before endpoint cleanup is recorded");
    }
    if (current.branchName !== String(input?.branchName || "") || current.headSha !== String(input?.headSha || "").toLowerCase()) {
      throw taskPlanError("TASK_BRANCH_GOVERNANCE_CONFLICT", "Endpoint receipt branch evidence changed");
    }
    const endpointRecord = {
      status: endpointStatus,
      installationId: identity.installationId,
      outcome: input?.outcome && typeof input.outcome === "object" && !Array.isArray(input.outcome) ? input.outcome : {},
      occurredAt
    };
    const endpointStates = current.outcome?.endpointStates && typeof current.outcome.endpointStates === "object"
      ? { ...current.outcome.endpointStates }
      : {};
    const existingEndpoint = endpointStates[identity.deviceId] || null;
    if (existingEndpoint
        && existingEndpoint.status === endpointRecord.status
        && existingEndpoint.installationId === endpointRecord.installationId
        && JSON.stringify(existingEndpoint.outcome || {}) === JSON.stringify(endpointRecord.outcome)) {
      return { request: current, endpoint: existingEndpoint, created: false };
    }
    if (current.requestVersion !== expectedVersion) throw taskPlanError("TASK_BRANCH_GOVERNANCE_CONFLICT", "Governance request version changed");
    endpointStates[identity.deviceId] = endpointRecord;
    const outcome = { ...current.outcome, endpointState: endpointStatus, endpointStates };
    if (Buffer.byteLength(JSON.stringify(outcome), "utf8") > 16000) {
      throw taskPlanError("TASK_BRANCH_GOVERNANCE_INVALID", "Endpoint outcome exceeds 16000 bytes");
    }
    const nextVersion = expectedVersion + 1;
    const changed = database.prepare(`
      UPDATE admin_branch_governance_requests SET requestVersion = ?, outcomeJson = ?, updatedAt = ?
      WHERE eventKey = ? AND requestVersion = ? AND status = 'completed'
    `).run(nextVersion, JSON.stringify(outcome), recordedAt, eventKey, expectedVersion);
    if (!Number(changed.changes || 0)) throw taskPlanError("TASK_BRANCH_GOVERNANCE_CONFLICT", "Endpoint receipt changed concurrently");
    const request = branchGovernanceRequestFromRow(database.prepare(`
      SELECT g.*, t.taskKey, t.title AS taskTitle FROM admin_branch_governance_requests g
      JOIN admin_tasks t ON t.id = g.taskId WHERE g.eventKey = ?
    `).get(eventKey));
    insertBranchGovernanceEvent(database, request, {
      eventType: `branch.governance.${endpointStatus}`,
      actor, occurredAt, recordedAt,
      details: { deviceId: identity.deviceId, installationId: identity.installationId, endpoint: endpointRecord }
    });
    return { request, endpoint: endpointRecord, created: true };
  };
  return database.inTransaction ? operation() : database.transaction(operation)();
}

function insertBranchGovernanceEvent(database, request, { eventType, actor, details, occurredAt, recordedAt }) {
  database.prepare(`
    INSERT INTO admin_branch_governance_events (
      governanceRequestId, eventKey, eventType, requestVersion, status,
      detailsJson, actor, occurredAt, recordedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    request.id, request.eventKey, eventType, request.requestVersion, request.status,
    JSON.stringify(details || {}), String(actor || "system").slice(0, 120), occurredAt, recordedAt
  );
}

function branchGovernanceEventFromRow(row) {
  return row ? {
    id: Number(row.id), eventKey: row.eventKey, eventType: row.eventType,
    requestVersion: Number(row.requestVersion), status: row.status,
    details: parseJson(row.detailsJson) || {}, actor: row.actor,
    occurredAt: row.occurredAt, recordedAt: row.recordedAt
  } : null;
}

function taskGateError(message) {
  const error = new Error(message);
  error.code = "TASK_RELEASE_GATE_FAILED";
  return error;
}

function boundedText(value, name, maxLength) {
  const text = String(value || "").trim();
  if (!text) throw new Error(`${name} is required`);
  if (text.length > maxLength) throw new Error(`${name} exceeds ${maxLength} characters`);
  return text;
}

function optionalHash(value, name) {
  const text = String(value || "").trim();
  if (!text) return null;
  if (!/^[a-f0-9]{7,64}$/i.test(text)) throw new Error(`${name} must be a hexadecimal hash`);
  return text.toLowerCase();
}

function normalizeIsoDate(value, name) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${name} must be a valid date`);
  return date.toISOString();
}

function normalizeStatus(value) {
  const status = String(value || "unknown").toLowerCase();
  return ["ok", "info", "unknown", "warning", "critical"].includes(status) ? status : "unknown";
}

function parseJson(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export {
  buildAlertNotifications,
  calculateCpuUsagePercent,
  createMonitorStore,
  summarizeImageRelayState,
  summarizeRun
};

export { createModelRelayCallLogStore } from "./model-relay-router.js";
