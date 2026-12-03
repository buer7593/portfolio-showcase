import { createHash } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

import { SOURCE_PROJECTS } from "./fusion-contracts.js";

const PROJECT_NAMES = Object.freeze(["seedance-20", "lumenx", "jellyfish", "vimax"]);

const SOURCE_PROJECT_BY_VENDOR = Object.freeze({
  "seedance-20": "seedance20",
  lumenx: "lumenx",
  jellyfish: "jellyfish",
  vimax: "vimax"
});

const FORBIDDEN_UPSTREAM_PATHS = Object.freeze([
  /^vendor\/mandrama\/lumenx\/upstream\/src\/apps\/comic_gen\/(?:api|audio|export|pipeline)\.py$/u,
  /^vendor\/mandrama\/lumenx\/upstream\/src\/apps\/playground\/(?:service|storage)\.py$/u,
  /^vendor\/mandrama\/lumenx\/upstream\/src\/audio\/tts\.py$/u,
  /^vendor\/mandrama\/lumenx\/upstream\/(?:frontend|src-tauri|docker)(?:\/|$)/u,
  /^vendor\/mandrama\/jellyfish\/upstream\/(?:deploy\/compose|front\/src\/pages\/aiStudio\/editor)(?:\/|$)/u,
  /^vendor\/mandrama\/jellyfish\/upstream\/backend\/app\/(?:main\.py|models\/llm\.py)$/u,
  /^vendor\/mandrama\/vimax\/upstream\/(?:configs|tools\/image_generator_|tools\/video_generator_)/u,
  /^vendor\/mandrama\/vimax\/upstream\/agent_runtime\/(?:session_index|tools|vimax_adapters)\.py$/u,
  /^vendor\/mandrama\/vimax\/upstream\/web\/config-store\.mjs$/u,
  /(?:^|\/)docker-compose\.ya?ml$/u
]);

async function verifyMandramaVendor({ rootDir } = {}) {
  const repositoryRoot = path.resolve(String(rootDir || ""));
  if (!repositoryRoot) throw integrityError("repository root is required");
  const vendorRoot = path.join(repositoryRoot, "vendor", "mandrama");
  const allowlist = await readJson(path.join(vendorRoot, "allowlist.json"), "vendor allowlist");
  if (allowlist.schemaVersion !== 1 || allowlist.taskKey !== "HM-20260814-001") {
    throw integrityError("vendor allowlist identity is invalid");
  }
  if (!Array.isArray(allowlist.projects) || allowlist.projects.length !== PROJECT_NAMES.length) {
    throw integrityError("vendor allowlist must contain exactly four projects");
  }
  const allowedPaths = new Set();
  let totalBytes = 0;
  const projects = [];
  for (const project of allowlist.projects) {
    if (!PROJECT_NAMES.includes(project.project)) throw integrityError(`unknown vendor project: ${project.project}`);
    const expectedSource = SOURCE_PROJECTS[SOURCE_PROJECT_BY_VENDOR[project.project]];
    if (
      project.repository !== expectedSource.repository
      || project.commit !== expectedSource.commit
      || project.license !== expectedSource.license
    ) {
      throw integrityError(`${project.project} lock does not match the confirmed plan`);
    }
    const lockPath = path.join(vendorRoot, project.project, "UPSTREAM.lock.json");
    const lock = await readJson(lockPath, `${project.project} upstream lock`);
    if (
      lock.repository !== project.repository
      || lock.commit !== project.commit
      || lock.license !== project.license
      || !/^[a-f0-9]{64}$/.test(String(lock.licenseSha256 || ""))
    ) {
      throw integrityError(`${project.project} upstream lock metadata is invalid`);
    }
    const licensePath = path.join(vendorRoot, project.project, "upstream", "LICENSE");
    const licenseHash = sha256(await readFile(licensePath));
    if (licenseHash !== lock.licenseSha256) throw integrityError(`${project.project} license hash drifted`);
    if (!Array.isArray(project.files) || !project.files.length) {
      throw integrityError(`${project.project} allowlist is empty`);
    }
    for (const file of project.files) {
      const relative = normalizeAllowedPath(file.path);
      if (!relative.startsWith(`vendor/mandrama/${project.project}/`)) {
        throw integrityError(`${project.project} allowlist path escaped its project`);
      }
      if (allowedPaths.has(relative)) throw integrityError(`duplicate vendor allowlist path: ${relative}`);
      if (FORBIDDEN_UPSTREAM_PATHS.some((pattern) => pattern.test(relative))) {
        throw integrityError(`forbidden upstream path entered allowlist: ${relative}`);
      }
      const absolute = containedPath(repositoryRoot, relative);
      const bytes = await readFile(absolute);
      const info = await stat(absolute);
      if (!info.isFile()) throw integrityError(`allowlisted path is not a file: ${relative}`);
      if (bytes.length !== file.bytes || sha256(bytes) !== file.sha256) {
        throw integrityError(`vendor file hash drifted: ${relative}`);
      }
      allowedPaths.add(relative);
      totalBytes += bytes.length;
    }
    projects.push(Object.freeze({ project: project.project, files: project.files.length }));
  }
  const actualProjectFiles = [];
  for (const project of PROJECT_NAMES) {
    const projectRoot = path.join(vendorRoot, project);
    for (const absolute of await listFiles(projectRoot)) {
      actualProjectFiles.push(toPosix(path.relative(repositoryRoot, absolute)));
    }
  }
  const extras = actualProjectFiles.filter((file) => !allowedPaths.has(file));
  const missing = [...allowedPaths].filter((file) => !actualProjectFiles.includes(file));
  if (extras.length || missing.length) {
    throw integrityError(
      `vendor closure mismatch; extras=${extras.join(",") || "none"}; missing=${missing.join(",") || "none"}`
    );
  }
  const declaredTotals = allowlist.totals || {};
  if (
    declaredTotals.projects !== projects.length
    || declaredTotals.files !== allowedPaths.size
    || declaredTotals.bytes !== totalBytes
  ) {
    throw integrityError("vendor allowlist totals drifted");
  }
  await verifySeedancePayload(vendorRoot, allowedPaths);
  await verifyExcerptMaps(vendorRoot, allowlist.projects);
  return Object.freeze({
    taskKey: allowlist.taskKey,
    projects: Object.freeze(projects),
    files: allowedPaths.size,
    bytes: totalBytes,
    allowlistSha256: sha256(await readFile(path.join(vendorRoot, "allowlist.json")))
  });
}

async function verifySeedancePayload(vendorRoot, allowedPaths) {
  const payloadPath = path.join(vendorRoot, "seedance-20", "upstream", "validation", "install-payload.txt");
  const payload = (await readFile(payloadPath, "utf8"))
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  if (payload.length !== 185 || new Set(payload).size !== 185) {
    throw integrityError("Seedance install payload must contain exactly 185 unique files");
  }
  if (payload.some((file) => file.includes("references/migrated/"))) {
    throw integrityError("Seedance migrated references entered the runtime payload");
  }
  const expected = new Set(payload.map((file) => `vendor/mandrama/seedance-20/upstream/${file}`));
  const actual = new Set([...allowedPaths].filter((file) => file.startsWith("vendor/mandrama/seedance-20/upstream/")));
  const missing = [...expected].filter((file) => !actual.has(file));
  const extras = [...actual].filter((file) => !expected.has(file));
  if (missing.length || extras.length) {
    throw integrityError(`Seedance payload drifted; missing=${missing.length}; extras=${extras.length}`);
  }
}

async function verifyExcerptMaps(vendorRoot, projects) {
  for (const name of ["lumenx", "vimax"]) {
    const project = projects.find((item) => item.project === name);
    const map = await readJson(path.join(vendorRoot, name, "EXCERPT-MAP.json"), `${name} excerpt map`);
    if (map.schemaVersion !== 1 || map.project !== name || map.commit !== project.commit) {
      throw integrityError(`${name} excerpt map identity is invalid`);
    }
    for (const record of map.records || []) {
      const relative = normalizeAllowedPath(`vendor/mandrama/${record.excerptPath}`);
      const bytes = await readFile(containedPath(path.dirname(path.dirname(vendorRoot)), relative));
      if (sha256(bytes) !== record.excerptSha256) {
        throw integrityError(`${name} excerpt hash drifted: ${record.excerptPath}`);
      }
      if (!Array.isArray(record.symbols) || !record.symbols.length) {
        throw integrityError(`${name} excerpt has no source symbols: ${record.sourcePath}`);
      }
      for (const symbol of record.symbols) {
        if (!symbol.symbol || !Number.isInteger(symbol.startLine) || !Number.isInteger(symbol.endLine)) {
          throw integrityError(`${name} excerpt symbol provenance is invalid`);
        }
      }
    }
  }
}

function verifyNoDirectVendorImports(entries) {
  if (!Array.isArray(entries)) throw integrityError("source entries must be an array");
  const violations = [];
  for (const entry of entries) {
    const file = toPosix(String(entry?.file || ""));
    const source = String(entry?.source || "");
    if (/\b(?:import|export)\b[^\n]*vendor\/mandrama|\brequire\([^\n]*vendor\/mandrama/u.test(source.replaceAll("\\", "/"))) {
      violations.push(file || "(unknown)");
    }
  }
  if (violations.length) throw integrityError(`production code imports vendor directly: ${violations.join(",")}`);
  return true;
}

async function listFiles(root) {
  const files = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const absolute = path.join(root, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(absolute));
    else if (entry.isFile()) files.push(absolute);
  }
  return files;
}

async function readJson(file, label) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw integrityError(`${label} is not valid JSON: ${error.message}`);
  }
}

function normalizeAllowedPath(value) {
  const normalized = toPosix(String(value || "").trim());
  if (!normalized || normalized.startsWith("/") || normalized.includes("../") || /^[A-Za-z]:\//u.test(normalized)) {
    throw integrityError(`unsafe vendor allowlist path: ${value}`);
  }
  return normalized;
}

function containedPath(root, relative) {
  const absoluteRoot = path.resolve(root);
  const absolute = path.resolve(absoluteRoot, relative);
  if (!absolute.startsWith(`${absoluteRoot}${path.sep}`)) throw integrityError(`vendor path escaped repository: ${relative}`);
  return absolute;
}

function toPosix(value) {
  return value.replaceAll("\\", "/");
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function integrityError(message) {
  const error = new Error(message);
  error.code = "MANDRAMA_VENDOR_INTEGRITY_FAILED";
  return error;
}

export {
  FORBIDDEN_UPSTREAM_PATHS,
  verifyMandramaVendor,
  verifyNoDirectVendorImports
};
