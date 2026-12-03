import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { chmod, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

async function acquireRequirementOperationLock(options = {}) {
  const lockPath = normalizeLockPath(options.lockPath);
  const timeoutMs = boundedMilliseconds(options.timeoutMs, 15000, 0, 300000);
  const retryMs = boundedMilliseconds(options.retryMs, 100, 20, 5000);
  const staleMs = boundedMilliseconds(options.staleMs, 15 * 60 * 1000, 1000, 24 * 60 * 60 * 1000);
  const startedAt = Date.now();
  const token = randomUUID();
  const owner = {
    token,
    pid: process.pid,
    hostname: hostname(),
    operation: String(options.operation || "requirement-operation").slice(0, 160),
    createdAt: toIso(options.now),
    lockPath
  };

  while (true) {
    throwIfAborted(options.signal);
    try {
      await mkdir(lockPath, { recursive: false, mode: 0o700 });
      try {
        await chmod(lockPath, 0o700);
        await writeFile(path.join(lockPath, "owner.json"), JSON.stringify(owner, null, 2), {
          encoding: "utf8",
          flag: "wx",
          mode: 0o600
        });
        await chmod(path.join(lockPath, "owner.json"), 0o600);
      } catch (error) {
        await rm(lockPath, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
      let released = false;
      return {
        lockPath,
        owner: { ...owner },
        async release() {
          if (released) return false;
          released = true;
          const current = await readRequirementLockOwner(lockPath);
          if (!current || current.token !== token) return false;
          await rm(lockPath, { recursive: true, force: true });
          return true;
        }
      };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const cleaned = await cleanupStaleRequirementOperationLock({ lockPath, staleMs, now: options.now });
      if (cleaned) continue;
      if (Date.now() - startedAt >= timeoutMs) {
        const current = await readRequirementLockOwner(lockPath);
        const lockError = new Error(
          `Requirement operation lock is busy: ${current?.operation || "unknown"}`
        );
        lockError.code = "REQUIREMENT_OPERATION_LOCKED";
        lockError.lockOwner = current;
        throw lockError;
      }
      await abortableDelay(retryMs, options.signal);
    }
  }
}

async function withRequirementOperationLock(options, task) {
  if (typeof task !== "function") throw new TypeError("Requirement lock task must be a function");
  const lock = await acquireRequirementOperationLock(options);
  try {
    return await task(lock);
  } finally {
    await lock.release();
  }
}

async function cleanupStaleRequirementOperationLock(options = {}) {
  const lockPath = normalizeLockPath(options.lockPath);
  const staleMs = boundedMilliseconds(options.staleMs, 15 * 60 * 1000, 1000, 24 * 60 * 60 * 1000);
  let owner;
  let lockStat;
  try {
    [owner, lockStat] = await Promise.all([
      readRequirementLockOwner(lockPath),
      stat(lockPath)
    ]);
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
  const nowMs = dateMilliseconds(options.now);
  const createdMs = dateMilliseconds(owner?.createdAt, lockStat.mtimeMs);
  if (nowMs - createdMs < staleMs) return false;
  if (requirementLockOwnerIsAlive(owner, options)) return false;
  const beforeRemove = await readRequirementLockOwner(lockPath);
  if ((owner?.token || "") !== (beforeRemove?.token || "")) return false;
  await rm(lockPath, { recursive: true, force: true });
  return true;
}

function requirementLockOwnerIsAlive(owner, options = {}) {
  const ownerHostname = String(owner?.hostname || "").trim();
  const ownerPid = Math.floor(Number(owner?.pid));
  if (!ownerHostname || ownerHostname !== hostname() || !Number.isInteger(ownerPid) || ownerPid <= 0) {
    return false;
  }
  if (typeof options.isProcessAlive === "function") {
    return options.isProcessAlive(ownerPid, owner) !== false;
  }
  try {
    process.kill(ownerPid, 0);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    return true;
  }
}

async function readRequirementLockOwner(lockPath) {
  try {
    return JSON.parse(await readFile(path.join(lockPath, "owner.json"), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function normalizeLockPath(value) {
  const lockPath = path.resolve(String(value || ""));
  if (!String(value || "").trim()) throw new Error("Requirement operation lock requires lockPath");
  if (path.dirname(lockPath) === lockPath) throw new Error("Requirement operation lock path is too broad");
  return lockPath;
}

function boundedMilliseconds(value, fallback, minimum, maximum) {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.max(minimum, Math.min(maximum, number));
}

function toIso(value) {
  const date = value instanceof Date ? value : value ? new Date(value) : new Date();
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

function dateMilliseconds(value, fallback = Date.now()) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const date = value instanceof Date ? value : value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.getTime() : fallback;
}

function throwIfAborted(signal) {
  if (!signal?.aborted) return;
  const error = new Error("Requirement operation lock aborted");
  error.name = "AbortError";
  throw error;
}

function abortableDelay(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      const error = new Error("Requirement operation lock aborted");
      error.name = "AbortError";
      reject(error);
    }, { once: true });
  });
}

export {
  acquireRequirementOperationLock,
  cleanupStaleRequirementOperationLock,
  readRequirementLockOwner,
  withRequirementOperationLock
};
