import { createHash, randomBytes, randomUUID } from "node:crypto";

import { DatabaseSync } from "./sqlite.js";

const TASK_CENTER_ROLES = Object.freeze([
  "viewer",
  "collaborator",
  "maintainer",
  "release_manager",
  "owner"
]);

const ROLE_ACTIONS = Object.freeze({
  viewer: Object.freeze([
    "task.get", "task.list", "project.list", "client.release.get", "rules.release.get",
    "rules.sync.record", "command.get",
    "authorization.get", "release.preflight.get", "release.rehearsal.get", "claim.get", "claim.list",
    "branch.governance.get", "branch.governance.list", "branch.governance.policy.get"
  ]),
  collaborator: Object.freeze([
    "task.create", "task.update", "task.transition", "plan.submit", "handoff.append",
    "claim.start", "claim.heartbeat", "claim.release", "claim.takeover",
    "branch.governance.request", "branch.governance.lease.acquire",
    "branch.governance.lease.heartbeat", "branch.governance.lease.release",
    "branch.governance.observe", "branch.governance.complete", "branch.governance.endpoint.record"
  ]),
  maintainer: Object.freeze([
    "command.reconcile", "local-update.record", "release.preflight.record",
    "release.rehearsal.record", "release.recovery.record"
  ]),
  release_manager: Object.freeze([
    "authorization.record", "release.record", "release.closeout"
  ]),
  owner: Object.freeze(["*"])
});

const ROLE_ORDER = new Map(TASK_CENTER_ROLES.map((role, index) => [role, index]));

function roleAllowsTaskAction(role, action) {
  const roleIndex = ROLE_ORDER.get(String(role || ""));
  if (roleIndex === undefined) return false;
  for (let index = roleIndex; index >= 0; index -= 1) {
    const permissions = ROLE_ACTIONS[TASK_CENTER_ROLES[index]];
    if (permissions.includes("*") || permissions.includes(String(action || ""))) return true;
  }
  return false;
}

function createTaskCenterAuthStore({
  dbPath,
  now = () => new Date(),
  randomToken = () => randomBytes(32).toString("base64url"),
  idFactory = () => randomUUID(),
  accessTtlSeconds = 15 * 60,
  refreshTtlSeconds = 30 * 24 * 60 * 60,
  deviceCodeTtlSeconds = 10 * 60
} = {}) {
  if (!dbPath) throw new Error("dbPath is required");
  let db = null;

  async function init() {
    if (db) return;
    db = new DatabaseSync(dbPath);
    db.pragma("busy_timeout = 5000");
    db.pragma("foreign_keys = ON");
    db.exec(`
      CREATE TABLE IF NOT EXISTS admin_task_memberships (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        projectKey TEXT NOT NULL,
        role TEXT NOT NULL,
        status TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        UNIQUE(username, projectKey)
      );
      CREATE TABLE IF NOT EXISTS admin_task_membership_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        membershipId TEXT NOT NULL,
        eventType TEXT NOT NULL,
        actor TEXT NOT NULL,
        detailsJson TEXT NOT NULL,
        createdAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS admin_task_devices (
        id TEXT PRIMARY KEY,
        membershipId TEXT NOT NULL,
        installationId TEXT NOT NULL,
        deviceName TEXT NOT NULL,
        status TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        lastSeenAt TEXT,
        revokedAt TEXT,
        UNIQUE(membershipId, installationId)
      );
      CREATE TABLE IF NOT EXISTS admin_task_device_codes (
        id TEXT PRIMARY KEY,
        installationId TEXT NOT NULL,
        deviceName TEXT NOT NULL,
        projectKey TEXT NOT NULL,
        deviceCodeHash TEXT NOT NULL UNIQUE,
        userCodeHash TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        membershipId TEXT,
        deviceId TEXT,
        createdAt TEXT NOT NULL,
        expiresAt TEXT NOT NULL,
        approvedAt TEXT,
        consumedAt TEXT
      );
      CREATE TABLE IF NOT EXISTS admin_task_device_tokens (
        id TEXT PRIMARY KEY,
        deviceId TEXT NOT NULL,
        tokenType TEXT NOT NULL,
        tokenHash TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        familyId TEXT NOT NULL,
        parentTokenId TEXT,
        createdAt TEXT NOT NULL,
        expiresAt TEXT NOT NULL,
        usedAt TEXT,
        revokedAt TEXT
      );
      CREATE TABLE IF NOT EXISTS admin_task_device_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        deviceId TEXT,
        eventType TEXT NOT NULL,
        actor TEXT NOT NULL,
        detailsJson TEXT NOT NULL,
        createdAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_task_memberships_user ON admin_task_memberships(username, status);
      CREATE INDEX IF NOT EXISTS idx_task_device_tokens_device ON admin_task_device_tokens(deviceId, status, expiresAt);
      CREATE TRIGGER IF NOT EXISTS admin_task_membership_events_no_update BEFORE UPDATE ON admin_task_membership_events BEGIN SELECT RAISE(ABORT, 'membership events are append-only'); END;
      CREATE TRIGGER IF NOT EXISTS admin_task_membership_events_no_delete BEFORE DELETE ON admin_task_membership_events BEGIN SELECT RAISE(ABORT, 'membership events are append-only'); END;
      CREATE TRIGGER IF NOT EXISTS admin_task_device_events_no_update BEFORE UPDATE ON admin_task_device_events BEGIN SELECT RAISE(ABORT, 'device events are append-only'); END;
      CREATE TRIGGER IF NOT EXISTS admin_task_device_events_no_delete BEFORE DELETE ON admin_task_device_events BEGIN SELECT RAISE(ABORT, 'device events are append-only'); END;
    `);
  }

  function upsertMembership({ username, projectKey = "global", role, status = "active", actor }) {
    const database = requireDb();
    const normalizedUsername = required(username, "username", 120).toLowerCase();
    const normalizedProject = required(projectKey, "projectKey", 120);
    const normalizedRole = normalizeRole(role);
    if (!["active", "suspended", "revoked"].includes(status)) throw authError("TASK_MEMBERSHIP_INVALID", "Invalid membership status");
    const at = nowIso();
    return database.transaction(() => {
      const existing = database.prepare("SELECT * FROM admin_task_memberships WHERE username = ? AND projectKey = ?").get(normalizedUsername, normalizedProject);
      const id = existing?.id || idFactory();
      if (existing) {
        database.prepare("UPDATE admin_task_memberships SET role = ?, status = ?, updatedAt = ? WHERE id = ?").run(normalizedRole, status, at, id);
      } else {
        database.prepare("INSERT INTO admin_task_memberships (id, username, projectKey, role, status, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, normalizedUsername, normalizedProject, normalizedRole, status, at, at);
      }
      appendMembershipEvent(database, id, existing ? "membership.updated" : "membership.created", actor, { role: normalizedRole, status });
      return membershipFromRow(database.prepare("SELECT * FROM admin_task_memberships WHERE id = ?").get(id));
    })();
  }

  function bootstrapOwner({ username, projectKey = "global", actor = "system:bootstrap" }) {
    const database = requireDb();
    const count = Number(database.prepare("SELECT COUNT(*) AS count FROM admin_task_memberships").get()?.count || 0);
    if (count) throw authError("TASK_OWNER_ALREADY_BOOTSTRAPPED", "Task-center membership bootstrap is already complete");
    return upsertMembership({ username, projectKey, role: "owner", status: "active", actor });
  }

  function getMembership(username, projectKey = "global") {
    const row = requireDb().prepare("SELECT * FROM admin_task_memberships WHERE username = ? AND projectKey = ?").get(String(username || "").trim().toLowerCase(), projectKey);
    return membershipFromRow(row);
  }

  function listMemberships() {
    return requireDb().prepare("SELECT * FROM admin_task_memberships ORDER BY username, projectKey").all().map(membershipFromRow);
  }

  function startDeviceAuthorization({ installationId, deviceName, projectKey = "global" }) {
    const database = requireDb();
    const deviceCode = randomToken();
    const userCode = userCodeValue(randomToken());
    const createdAt = nowIso();
    const expiresAt = futureIso(deviceCodeTtlSeconds);
    const id = idFactory();
    database.prepare(`INSERT INTO admin_task_device_codes
      (id, installationId, deviceName, projectKey, deviceCodeHash, userCodeHash, status, createdAt, expiresAt)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`)
      .run(id, required(installationId, "installationId", 160), required(deviceName, "deviceName", 160), required(projectKey, "projectKey", 120), tokenHash(deviceCode), tokenHash(userCode), createdAt, expiresAt);
    appendDeviceEvent(database, null, "device.authorization_started", `installation:${installationId}`, { installationId, projectKey, codeId: id });
    return { deviceCode, userCode, expiresAt, intervalSeconds: 5 };
  }

  function approveDeviceAuthorization({ userCode, username, actor }) {
    const database = requireDb();
    const row = database.prepare("SELECT * FROM admin_task_device_codes WHERE userCodeHash = ?").get(tokenHash(normalizeUserCode(userCode)));
    ensureUsableCode(row);
    const membership = getMembership(username, row.projectKey);
    if (!membership || membership.status !== "active") throw authError("TASK_MEMBERSHIP_REQUIRED", "Active task-center membership required");
    const at = nowIso();
    return database.transaction(() => {
      const existing = database.prepare("SELECT * FROM admin_task_devices WHERE membershipId = ? AND installationId = ?").get(membership.id, row.installationId);
      const deviceId = existing?.id || idFactory();
      if (existing) database.prepare("UPDATE admin_task_devices SET deviceName = ?, status = 'active', revokedAt = NULL WHERE id = ?").run(row.deviceName, deviceId);
      else database.prepare("INSERT INTO admin_task_devices (id, membershipId, installationId, deviceName, status, createdAt) VALUES (?, ?, ?, ?, 'active', ?)").run(deviceId, membership.id, row.installationId, row.deviceName, at);
      database.prepare("UPDATE admin_task_device_codes SET status = 'approved', membershipId = ?, deviceId = ?, approvedAt = ? WHERE id = ? AND status = 'pending'").run(membership.id, deviceId, at, row.id);
      appendDeviceEvent(database, deviceId, "device.approved", actor || `user:${membership.username}`, { membershipId: membership.id, installationId: row.installationId });
      return { deviceId, membership };
    })();
  }

  function exchangeDeviceCode({ deviceCode }) {
    const database = requireDb();
    const row = database.prepare("SELECT * FROM admin_task_device_codes WHERE deviceCodeHash = ?").get(tokenHash(deviceCode));
    if (!row) throw authError("TASK_DEVICE_CODE_INVALID", "Device code is invalid");
    if (row.status === "pending" && Date.parse(row.expiresAt) > nowMs()) return { status: "authorization_pending" };
    if (row.status !== "approved" || Date.parse(row.expiresAt) <= nowMs()) throw authError("TASK_DEVICE_CODE_EXPIRED", "Device code is expired or already used");
    return database.transaction(() => {
      const changed = database.prepare("UPDATE admin_task_device_codes SET status = 'consumed', consumedAt = ? WHERE id = ? AND status = 'approved'").run(nowIso(), row.id);
      if (changed.changes !== 1) throw authError("TASK_DEVICE_CODE_REPLAY", "Device code was already consumed");
      return issueTokenPair(database, row.deviceId);
    })();
  }

  function authenticateAccessToken(token) {
    const database = requireDb();
    const row = database.prepare(`SELECT t.*, d.status AS deviceStatus, d.installationId, d.deviceName, m.username, m.projectKey, m.role, m.status AS membershipStatus
      FROM admin_task_device_tokens t JOIN admin_task_devices d ON d.id = t.deviceId
      JOIN admin_task_memberships m ON m.id = d.membershipId
      WHERE t.tokenHash = ? AND t.tokenType = 'access'`).get(tokenHash(token));
    if (!row || row.status !== "active" || row.deviceStatus !== "active" || row.membershipStatus !== "active" || Date.parse(row.expiresAt) <= nowMs()) return null;
    database.prepare("UPDATE admin_task_devices SET lastSeenAt = ? WHERE id = ?").run(nowIso(), row.deviceId);
    return { username: row.username, projectKey: row.projectKey, role: row.role, deviceId: row.deviceId, installationId: row.installationId, deviceName: row.deviceName };
  }

  function refreshDeviceToken(refreshToken) {
    const database = requireDb();
    const row = database.prepare("SELECT * FROM admin_task_device_tokens WHERE tokenHash = ? AND tokenType = 'refresh'").get(tokenHash(refreshToken));
    if (!row) throw authError("TASK_REFRESH_TOKEN_INVALID", "Refresh token is invalid");
    if (row.status !== "active") {
      revokeDevice(row.deviceId, "system:refresh-replay", "refresh_token_replay");
      throw authError("TASK_REFRESH_TOKEN_REPLAY", "Refresh token replay revoked this device");
    }
    if (Date.parse(row.expiresAt) <= nowMs()) throw authError("TASK_REFRESH_TOKEN_EXPIRED", "Refresh token expired");
    return database.transaction(() => {
      database.prepare("UPDATE admin_task_device_tokens SET status = 'used', usedAt = ? WHERE id = ? AND status = 'active'").run(nowIso(), row.id);
      database.prepare("UPDATE admin_task_device_tokens SET status = 'revoked', revokedAt = ? WHERE deviceId = ? AND tokenType = 'access' AND status = 'active'").run(nowIso(), row.deviceId);
      return issueTokenPair(database, row.deviceId, row.familyId, row.id);
    })();
  }

  function revokeDevice(deviceId, actor, reason = "manual") {
    const database = requireDb();
    const at = nowIso();
    return database.transaction(() => {
      const result = database.prepare("UPDATE admin_task_devices SET status = 'revoked', revokedAt = ? WHERE id = ? AND status <> 'revoked'").run(at, deviceId);
      database.prepare("UPDATE admin_task_device_tokens SET status = 'revoked', revokedAt = ? WHERE deviceId = ? AND status = 'active'").run(at, deviceId);
      if (result.changes) appendDeviceEvent(database, deviceId, "device.revoked", actor || "system", { reason });
      return result.changes === 1;
    })();
  }

  function listDevices(username) {
    return requireDb().prepare(`SELECT d.id, d.installationId, d.deviceName, d.status, d.createdAt, d.lastSeenAt, d.revokedAt, m.username, m.projectKey, m.role
      FROM admin_task_devices d JOIN admin_task_memberships m ON m.id = d.membershipId
      WHERE m.username = ? ORDER BY d.createdAt DESC`).all(String(username || "").trim().toLowerCase());
  }

  function issueTokenPair(database, deviceId, familyId = idFactory(), parentTokenId = null) {
    const accessToken = randomToken();
    const refreshToken = randomToken();
    const createdAt = nowIso();
    const accessExpiresAt = futureIso(accessTtlSeconds);
    const refreshExpiresAt = futureIso(refreshTtlSeconds);
    database.prepare("INSERT INTO admin_task_device_tokens (id, deviceId, tokenType, tokenHash, status, familyId, parentTokenId, createdAt, expiresAt) VALUES (?, ?, 'access', ?, 'active', ?, ?, ?, ?)")
      .run(idFactory(), deviceId, tokenHash(accessToken), familyId, parentTokenId, createdAt, accessExpiresAt);
    database.prepare("INSERT INTO admin_task_device_tokens (id, deviceId, tokenType, tokenHash, status, familyId, parentTokenId, createdAt, expiresAt) VALUES (?, ?, 'refresh', ?, 'active', ?, ?, ?, ?)")
      .run(idFactory(), deviceId, tokenHash(refreshToken), familyId, parentTokenId, createdAt, refreshExpiresAt);
    appendDeviceEvent(database, deviceId, "device.token_issued", `device:${deviceId}`, { familyId, accessExpiresAt, refreshExpiresAt });
    return { status: "authorized", tokenType: "Bearer", accessToken, accessExpiresAt, refreshToken, refreshExpiresAt };
  }

  function appendMembershipEvent(database, membershipId, eventType, actor, details) {
    database.prepare("INSERT INTO admin_task_membership_events (membershipId, eventType, actor, detailsJson, createdAt) VALUES (?, ?, ?, ?, ?)").run(membershipId, eventType, required(actor, "actor", 200), JSON.stringify(details), nowIso());
  }

  function appendDeviceEvent(database, deviceId, eventType, actor, details) {
    database.prepare("INSERT INTO admin_task_device_events (deviceId, eventType, actor, detailsJson, createdAt) VALUES (?, ?, ?, ?, ?)").run(deviceId, eventType, required(actor, "actor", 200), JSON.stringify(details), nowIso());
  }

  function ensureUsableCode(row) {
    if (!row || row.status !== "pending" || Date.parse(row.expiresAt) <= nowMs()) throw authError("TASK_USER_CODE_INVALID", "User code is invalid or expired");
  }

  function requireDb() {
    if (!db) throw new Error("Task-center auth store is not initialized");
    return db;
  }

  function nowMs() { const value = now(); return value instanceof Date ? value.getTime() : Number(value); }
  function nowIso() { return new Date(nowMs()).toISOString(); }
  function futureIso(seconds) { return new Date(nowMs() + seconds * 1000).toISOString(); }

  return {
    init,
    close() { db?.close(); db = null; },
    bootstrapOwner,
    upsertMembership,
    getMembership,
    listMemberships,
    startDeviceAuthorization,
    approveDeviceAuthorization,
    exchangeDeviceCode,
    authenticateAccessToken,
    refreshDeviceToken,
    revokeDevice,
    listDevices
  };
}

function membershipFromRow(row) {
  if (!row) return null;
  return { id: row.id, username: row.username, projectKey: row.projectKey, role: row.role, status: row.status, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

function normalizeRole(role) {
  const value = String(role || "").trim();
  if (!ROLE_ORDER.has(value)) throw authError("TASK_ROLE_INVALID", "Invalid task-center role");
  return value;
}

function required(value, name, maxLength) {
  const text = String(value || "").trim();
  if (!text || text.length > maxLength) throw authError("TASK_AUTH_INVALID", `${name} is invalid`);
  return text;
}

function tokenHash(token) { return createHash("sha256").update(required(token, "token", 1000)).digest("hex"); }
function userCodeValue(seed) { return seed.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase().replace(/(.{4})/, "$1-"); }
function normalizeUserCode(value) { return String(value || "").trim().toUpperCase(); }

function authError(code, message) { const error = new Error(message); error.code = code; return error; }

export { ROLE_ACTIONS, TASK_CENTER_ROLES, createTaskCenterAuthStore, roleAllowsTaskAction, tokenHash };
