import crypto from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { DatabaseSync } from "./sqlite.js";

const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;

function createSessionStore({
  dbPath,
  ttlSeconds = DEFAULT_TTL_SECONDS,
  logger = console,
  now = () => Date.now(),
  randomBytes = crypto.randomBytes,
  resolveIdentity = null
} = {}) {
  if (!dbPath) throw new Error("Session store requires dbPath");
  const maxAgeSeconds = Math.max(60, Number(ttlSeconds || DEFAULT_TTL_SECONDS));
  let db = null;

  function requireDb() {
    if (!db) throw new Error("Session store is not initialized");
    return db;
  }

  return {
    async init() {
      if (dbPath !== ":memory:") await mkdir(path.dirname(dbPath), { recursive: true });
      db = new DatabaseSync(dbPath);
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA synchronous = NORMAL");
      db.exec(`
        CREATE TABLE IF NOT EXISTS app_sessions (
          tokenHash TEXT PRIMARY KEY,
          username TEXT NOT NULL,
          role TEXT NOT NULL,
          source TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          expiresAt TEXT NOT NULL,
          revokedAt TEXT
        )
      `);
      db.exec("CREATE INDEX IF NOT EXISTS idx_app_sessions_expiresAt ON app_sessions(expiresAt)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_app_sessions_username ON app_sessions(username)");
      return this;
    },
    create(user = {}) {
      const normalizedUser = normalizeSessionUser(user);
      const identity = resolveIdentity ? resolveIdentity(normalizedUser) : null;
      if (resolveIdentity && !validIdentity(identity, normalizedUser)) {
        throw new Error("Session identity is unavailable");
      }
      const createdAtMs = now();
      const createdAt = new Date(createdAtMs).toISOString();
      const expiresAt = new Date(createdAtMs + maxAgeSeconds * 1000).toISOString();
      this.cleanup();

      for (let attempt = 0; attempt < 3; attempt += 1) {
        const nonce = randomBytes(32).toString("base64url");
        const token = identity ? nonce + identityTag(nonce, identity) : nonce;
        const tokenHash = hashSessionToken(token);
        try {
          requireDb().prepare(`
            INSERT INTO app_sessions (
              tokenHash, username, role, source, createdAt, expiresAt, revokedAt
            ) VALUES (?, ?, ?, ?, ?, ?, NULL)
          `).run(
            tokenHash,
            normalizedUser.username,
            normalizedUser.role,
            normalizedUser.source,
            createdAt,
            expiresAt
          );
          return { token, user: normalizedUser, createdAt, expiresAt, maxAgeSeconds };
        } catch (error) {
          if (!String(error?.message || "").includes("UNIQUE")) throw error;
        }
      }
      throw new Error("Unable to create a unique session token");
    },
    find(token) {
      const tokenHash = hashSessionToken(token);
      if (!tokenHash) return null;
      const row = requireDb().prepare(`
        SELECT username, role, source, createdAt, expiresAt
        FROM app_sessions
        WHERE tokenHash = ? AND revokedAt IS NULL
        LIMIT 1
      `).get(tokenHash);
      if (!row) return null;
      if (Date.parse(row.expiresAt) <= now()) return null;
      if (resolveIdentity) {
        const identity = resolveIdentity(normalizeSessionUser(row));
        const value = String(token || "").trim();
        // Legacy tokens have no identity binding and must log in again after upgrade.
        if (value.length !== 86 || !validIdentity(identity, row)
          || !crypto.timingSafeEqual(Buffer.from(value.slice(43)), Buffer.from(identityTag(value.slice(0, 43), identity)))) {
          this.revoke(value);
          return null;
        }
      }
      return {
        user: normalizeSessionUser(row),
        createdAt: row.createdAt,
        expiresAt: row.expiresAt
      };
    },
    revoke(token) {
      const tokenHash = hashSessionToken(token);
      if (!tokenHash) return false;
      const result = requireDb().prepare(`
        UPDATE app_sessions
        SET revokedAt = ?
        WHERE tokenHash = ? AND revokedAt IS NULL
      `).run(new Date(now()).toISOString(), tokenHash);
      return result.changes > 0;
    },
    cleanup() {
      const cutoff = new Date(now()).toISOString();
      return requireDb().prepare(`
        DELETE FROM app_sessions
        WHERE expiresAt <= ? OR (revokedAt IS NOT NULL AND revokedAt <= ?)
      `).run(cutoff, cutoff).changes;
    },
    close() {
      try {
        db?.close();
      } catch (error) {
        logger.warn?.(`Failed to close session store: ${error.message}`);
      } finally {
        db = null;
      }
    }
  };
}

function validIdentity(identity, user) {
  return identity && typeof identity.credentialVersion === "string" && identity.credentialVersion.length >= 32
    && identity.username === user.username && identity.role === user.role && identity.source === user.source;
}

function identityTag(nonce, identity) {
  return crypto.createHmac("sha256", identity.credentialVersion)
    .update(JSON.stringify(["hmm-session-v1", nonce, identity.username, identity.role, identity.source]))
    .digest("base64url");
}

function normalizeSessionUser(user = {}) {
  const username = String(user.username || "").trim();
  if (!username) throw new Error("Session user requires username");
  return {
    username,
    role: user.role === "admin" ? "admin" : "user",
    source: user.source === "env" ? "env" : "user"
  };
}

function hashSessionToken(token) {
  const value = String(token || "").trim();
  if (!/^[A-Za-z0-9_-]{40,128}$/.test(value)) return "";
  return crypto.createHash("sha256").update(value).digest("hex");
}

function sessionCookieHeader(name, token, maxAgeSeconds = DEFAULT_TTL_SECONDS) {
  return `${name}=${token}; Path=/; Max-Age=${Math.max(0, Number(maxAgeSeconds || 0))}; Secure; HttpOnly; SameSite=Lax`;
}

function clearedSessionCookieHeader(name) {
  return `${name}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;
}

function isTrustedApiWriteRequest(req, pathname, {
  allowedOrigins = []
} = {}) {
  const method = String(req?.method || "GET").toUpperCase();
  if (!(pathname === "/api" || String(pathname || "").startsWith("/api/"))) return true;
  if (method === "GET" || method === "HEAD") return true;

  const origin = String(req?.headers?.origin || "").trim();
  if (origin) return allowedOrigins.includes(origin);
  return isDirectLoopbackRequest(req);
}

function isDirectLoopbackRequest(req) {
  const headers = req?.headers || {};
  if (["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip"]
    .some((name) => String(headers[name] || "").trim())) {
    return false;
  }

  const remoteAddress = normalizeAddress(req?.socket?.remoteAddress);
  if (remoteAddress !== "127.0.0.1" && remoteAddress !== "::1") return false;

  const host = String(headers.host || "").trim().toLowerCase();
  try {
    const hostname = new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, "");
    return hostname === "127.0.0.1" || hostname === "::1" || hostname === "localhost";
  } catch {
    return false;
  }
}

function normalizeAddress(value) {
  const address = String(value || "").trim().replace(/^\[|\]$/g, "");
  return address.startsWith("::ffff:") ? address.slice("::ffff:".length) : address;
}

export {
  clearedSessionCookieHeader,
  createSessionStore,
  hashSessionToken,
  isTrustedApiWriteRequest,
  sessionCookieHeader
};
