import { access, readFile } from "node:fs/promises";
import path from "node:path";

import { applyCapabilityImplementationEvidence } from "./capability-evidence.js";
import { validateCapabilityRegistry } from "./fusion-contracts.js";

const CONFIRMED_PLAN = Object.freeze({
  taskKey: "HM-20260814-001",
  planId: 222,
  planRevision: 1,
  planSha256: "71303e4e43fceb7c464133b482ae26b1d3e98c647db300b4fef0e2d5814712ee"
});

async function loadMandramaCapabilityRegistry({ rootDir } = {}) {
  const repositoryRoot = path.resolve(String(rootDir || ""));
  const registryPath = path.join(repositoryRoot, "vendor", "mandrama", "capability-registry.json");
  const allowlistPath = path.join(repositoryRoot, "vendor", "mandrama", "allowlist.json");
  const evidencePath = path.join(repositoryRoot, "vendor", "mandrama", "implementation-evidence.json");
  const registryDocument = await readJson(registryPath, "capability registry");
  for (const [key, value] of Object.entries(CONFIRMED_PLAN)) {
    if (registryDocument[key] !== value) throw registryError(`capability registry ${key} does not match the confirmed plan`);
  }
  const sourceRegistry = validateCapabilityRegistry(registryDocument.records);
  const allowlist = await readJson(allowlistPath, "vendor allowlist");
  const allowedFiles = new Set(
    (allowlist.projects || []).flatMap((project) => (project.files || []).map((file) => file.path))
  );
  for (const capability of sourceRegistry.records) {
    if (capability.disposition !== "included") continue;
    for (const sourceFile of capability.sourceFiles) {
      if (!allowedFiles.has(sourceFile)) {
        throw registryError(`${capability.id} source file is outside the locked vendor allowlist: ${sourceFile}`);
      }
    }
  }
  const evidenceDocument = await readJson(evidencePath, "implementation evidence");
  for (const [key, value] of Object.entries(CONFIRMED_PLAN)) {
    if (evidenceDocument[key] !== value) throw registryError(`implementation evidence ${key} does not match the confirmed plan`);
  }
  const claims = Array.isArray(evidenceDocument.claims) ? evidenceDocument.claims : [];
  const claimIds = new Set();
  const recordsById = new Map(sourceRegistry.records.map((record) => [record.id, record]));
  for (const claim of claims) {
    const capabilityId = String(claim?.capabilityId || "").trim().toUpperCase();
    if (claimIds.has(capabilityId)) throw registryError(`duplicate implementation evidence: ${capabilityId}`);
    if (!recordsById.has(capabilityId)) throw registryError(`implementation evidence references unknown capability: ${capabilityId}`);
    claimIds.add(capabilityId);
    await assertEvidenceFiles(repositoryRoot, claim.localFiles, "localFiles");
    await assertEvidenceFiles(repositoryRoot, claim.tests, "tests");
    recordsById.set(capabilityId, applyCapabilityImplementationEvidence(recordsById.get(capabilityId), claim));
  }
  const registry = validateCapabilityRegistry([...recordsById.values()]);
  return Object.freeze({
    ...CONFIRMED_PLAN,
    totals: registry.totals,
    records: registry.records,
    summary: capabilityRegistrySummary(registry.records)
  });
}

async function assertEvidenceFiles(repositoryRoot, files, label) {
  if (!Array.isArray(files) || !files.length) throw registryError(`implementation evidence ${label} cannot be empty`);
  for (const file of files) {
    const resolved = path.resolve(repositoryRoot, String(file || ""));
    const relative = path.relative(repositoryRoot, resolved);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
      throw registryError(`implementation evidence ${label} path escapes repository root`);
    }
    await access(resolved).catch(() => {
      throw registryError(`implementation evidence file is missing: ${file}`);
    });
  }
}

function capabilityRegistrySummary(records) {
  const states = {};
  const dispositions = {};
  const sources = {};
  for (const record of records || []) {
    states[record.implementationState] = Number(states[record.implementationState] || 0) + 1;
    dispositions[record.disposition] = Number(dispositions[record.disposition] || 0) + 1;
    sources[record.sourceProject] = Number(sources[record.sourceProject] || 0) + 1;
  }
  return Object.freeze({
    states: Object.freeze(states),
    dispositions: Object.freeze(dispositions),
    sources: Object.freeze(sources)
  });
}

function capabilityIsAvailable(record, featureFlags = {}) {
  if (!record || record.disposition !== "included") return false;
  if (!["enabled", "production_verified"].includes(record.implementationState)) return false;
  return featureFlags[record.featureFlag] === true;
}

async function readJson(file, label) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw registryError(`${label} is not valid JSON: ${error.message}`);
  }
}

function registryError(message) {
  const error = new Error(message);
  error.code = "MANDRAMA_CAPABILITY_REGISTRY_INVALID";
  return error;
}

export {
  CONFIRMED_PLAN,
  capabilityIsAvailable,
  capabilityRegistrySummary,
  loadMandramaCapabilityRegistry
};
