import { createHash } from "node:crypto";
import { lstat, open, readdir, readFile, rmdir, stat, unlink } from "node:fs/promises";
import path from "node:path";

const HOUR_MS = 60 * 60 * 1000;

export const DEFAULT_LIFECYCLE_POLICY = Object.freeze({
  homeArchiveMinAgeMs: 24 * HOUR_MS,
  incomingMinAgeMs: 24 * HOUR_MS,
  candidateMinAgeMs: 72 * HOUR_MS,
  tempMinAgeMs: 72 * HOUR_MS,
  keepLatestCandidatesPerTask: 2,
  securityBackupMinAgeMs: 72 * HOUR_MS,
  keepLatestSecurityBackupsPerTask: 2
});

const TEMP_NAME_PATTERN = /^(?:hm|hmm|grsai)[-_]/i;
const TASK_KEY_PATTERN = /^(hm-\d{8}-\d{3})/i;

function normalizeRoot(root) {
  return path.resolve(String(root || ""));
}

function isDirectChild(root, target) {
  const relative = path.relative(root, target);
  return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative) && !relative.includes(path.sep);
}

async function pathBytes(target) {
  const info = await lstat(target);
  if (!info.isDirectory()) return info.size;
  let total = 0;
  for (const item of await readdir(target, { withFileTypes: true })) {
    total += await pathBytes(path.join(target, item.name));
  }
  return total;
}

async function directChildren(root) {
  try {
    return await readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

async function entryFor(root, name, reason) {
  const target = path.join(root, name);
  const info = await lstat(target);
  return {
    path: target,
    root,
    name,
    kind: info.isDirectory() ? "directory" : info.isSymbolicLink() ? "symlink" : "file",
    bytes: await pathBytes(target),
    mtimeMs: info.mtimeMs,
    reason
  };
}

function oldEnough(info, now, minAgeMs) {
  return now - info.mtimeMs >= minAgeMs;
}

export async function scanLifecycleCandidates({
  now = Date.now(),
  roots = {},
  policy = DEFAULT_LIFECYCLE_POLICY,
  securityArchiveReceipt = null,
  protectedSecurityPaths = []
} = {}) {
  const normalized = {
    home: normalizeRoot(roots.home || "/home/ubuntu"),
    incoming: normalizeRoot(roots.incoming || "/opt/grsai-deploy/incoming"),
    candidates: normalizeRoot(roots.candidates || "/opt/grsai-deploy/candidates"),
    tmp: normalizeRoot(roots.tmp || "/tmp"),
    varTmp: normalizeRoot(roots.varTmp || "/var/tmp"),
    securityBackups: normalizeRoot(roots.securityBackups || "./workspace")
  };
  const entries = [];
  const preserved = [];

  for (const item of await directChildren(normalized.home)) {
    if (!item.isFile() || !item.name.endsWith(".tar.gz")) continue;
    const target = path.join(normalized.home, item.name);
    const info = await lstat(target);
    if (oldEnough(info, now, policy.homeArchiveMinAgeMs)) entries.push(await entryFor(normalized.home, item.name, "completed-upload-archive"));
    else preserved.push({ path: target, reason: "recent-upload-archive" });
  }

  for (const item of await directChildren(normalized.incoming)) {
    const target = path.join(normalized.incoming, item.name);
    const info = await lstat(target);
    if (oldEnough(info, now, policy.incomingMinAgeMs)) entries.push(await entryFor(normalized.incoming, item.name, "expired-incoming-stage"));
    else preserved.push({ path: target, reason: "recent-incoming-stage" });
  }

  const candidateGroups = new Map();
  for (const item of await directChildren(normalized.candidates)) {
    if (!item.isDirectory()) {
      preserved.push({ path: path.join(normalized.candidates, item.name), reason: "unexpected-candidate-entry" });
      continue;
    }
    const match = item.name.match(TASK_KEY_PATTERN);
    if (!match) {
      preserved.push({ path: path.join(normalized.candidates, item.name), reason: "unclassified-candidate" });
      continue;
    }
    const candidate = await entryFor(normalized.candidates, item.name, "superseded-candidate");
    const key = match[1].toLowerCase();
    if (!candidateGroups.has(key)) candidateGroups.set(key, []);
    candidateGroups.get(key).push(candidate);
  }
  for (const group of candidateGroups.values()) {
    group.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
    group.forEach((candidate, index) => {
      if (index < policy.keepLatestCandidatesPerTask) preserved.push({ path: candidate.path, reason: "latest-task-candidate" });
      else if (oldEnough(candidate, now, policy.candidateMinAgeMs)) entries.push(candidate);
      else preserved.push({ path: candidate.path, reason: "recent-superseded-candidate" });
    });
  }

  for (const root of [normalized.tmp, normalized.varTmp]) {
    for (const item of await directChildren(root)) {
      const target = path.join(root, item.name);
      if (!TEMP_NAME_PATTERN.test(item.name)) {
        preserved.push({ path: target, reason: "unclassified-temp" });
        continue;
      }
      const info = await lstat(target);
      if (oldEnough(info, now, policy.tempMinAgeMs)) entries.push(await entryFor(root, item.name, "expired-release-temp"));
      else preserved.push({ path: target, reason: "recent-release-temp" });
    }
  }

  const archiveStartedAt = Date.parse(securityArchiveReceipt?.startedAt || "");
  const archivedTargets = new Set((securityArchiveReceipt?.targets || []).filter((target) => target?.ok && target?.snapshotId).map((target) => target.id));
  const archiveVerified = securityArchiveReceipt?.status === "succeeded"
    && (securityArchiveReceipt?.schemaVersion !== 2 || securityArchiveReceipt.cleanupAuthorized === true)
    && securityArchiveReceipt?.sourceRoot === normalized.securityBackups
    && Number.isFinite(archiveStartedAt)
    && archivedTargets.has("shanghai-cos")
    && archivedTargets.has("nas-rest");
  const protectedSet = new Set(protectedSecurityPaths.map((target) => path.resolve(target)));
  const securityGroups = new Map();
  for (const item of await directChildren(normalized.securityBackups)) {
    const candidate = await entryFor(normalized.securityBackups, item.name, "archived-superseded-security-backup");
    if (!archiveVerified) {
      preserved.push({ path: candidate.path, reason: "security-archive-unverified" });
      continue;
    }
    if ([...protectedSet].some((protectedPath) => protectedPath === candidate.path || protectedPath.startsWith(`${candidate.path}${path.sep}`))) {
      preserved.push({ path: candidate.path, reason: "referenced-security-backup" });
      continue;
    }
    if (candidate.mtimeMs > archiveStartedAt) {
      preserved.push({ path: candidate.path, reason: "not-covered-by-security-archive" });
      continue;
    }
    const taskMatch = item.name.match(/(hm-\d{8}-\d{3})/i);
    const group = taskMatch ? taskMatch[1].toLowerCase() : "unclassified";
    if (!securityGroups.has(group)) securityGroups.set(group, []);
    securityGroups.get(group).push(candidate);
  }
  for (const group of securityGroups.values()) {
    group.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
    group.forEach((candidate, index) => {
      if (index < policy.keepLatestSecurityBackupsPerTask) preserved.push({ path: candidate.path, reason: "latest-security-backup" });
      else if (oldEnough(candidate, now, policy.securityBackupMinAgeMs)) entries.push(candidate);
      else preserved.push({ path: candidate.path, reason: "recent-security-backup" });
    });
  }

  entries.sort((a, b) => a.path.localeCompare(b.path));
  const manifestBody = JSON.stringify(entries);
  return {
    schemaVersion: 1,
    generatedAt: new Date(now).toISOString(),
    policy: { ...policy },
    entries,
    preserved,
    totals: {
      entries: entries.length,
      bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0)
    },
    entriesSha256: createHash("sha256").update(manifestBody).digest("hex")
  };
}

async function deleteTreeWithoutRecursiveRemove(target) {
  const info = await lstat(target);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    await unlink(target);
    return;
  }
  for (const item of await readdir(target, { withFileTypes: true })) {
    await deleteTreeWithoutRecursiveRemove(path.join(target, item.name));
  }
  await rmdir(target);
}

export async function applyLifecycleManifest(manifest, { expectedSha256 } = {}) {
  if (!manifest || manifest.schemaVersion !== 1 || !Array.isArray(manifest.entries)) throw new Error("invalid lifecycle manifest");
  const actualSha256 = createHash("sha256").update(JSON.stringify(manifest.entries)).digest("hex");
  if (!expectedSha256 || actualSha256 !== expectedSha256 || manifest.entriesSha256 !== expectedSha256) {
    throw new Error("lifecycle manifest SHA-256 mismatch");
  }
  const result = { deletedEntries: 0, deletedBytes: 0, changedEntries: 0, missingEntries: 0, errors: [] };
  for (const entry of manifest.entries) {
    const root = normalizeRoot(entry.root);
    const target = path.resolve(entry.path);
    if (!isDirectChild(root, target) || path.basename(target) !== entry.name) {
      result.errors.push({ path: entry.path, error: "unsafe lifecycle target" });
      continue;
    }
    try {
      const before = await lstat(target);
      const currentKind = before.isDirectory() ? "directory" : before.isSymbolicLink() ? "symlink" : "file";
      if (currentKind !== entry.kind || before.mtimeMs !== entry.mtimeMs || await pathBytes(target) !== entry.bytes) {
        result.changedEntries += 1;
        continue;
      }
      await deleteTreeWithoutRecursiveRemove(target);
      result.deletedEntries += 1;
      result.deletedBytes += entry.bytes;
    } catch (error) {
      if (error?.code === "ENOENT") result.missingEntries += 1;
      else result.errors.push({ path: entry.path, error: error?.message || String(error) });
    }
  }
  return result;
}

export async function readLifecycleManifest(file) {
  const handle = await open(file, "r");
  try {
    return JSON.parse(await handle.readFile("utf8"));
  } finally {
    await handle.close();
  }
}
