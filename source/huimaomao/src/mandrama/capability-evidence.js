import {
  advanceCapabilityState,
  normalizeCapabilityRecord
} from "./fusion-contracts.js";

function applyCapabilityImplementationEvidence(record, input = {}) {
  const normalized = normalizeCapabilityRecord(record);
  if (normalized.disposition !== "included") {
    throw evidenceError(`${normalized.id} is not an included capability`);
  }
  if (!input || input.capabilityId !== normalized.id) {
    throw evidenceError(`implementation evidence must bind ${normalized.id}`);
  }
  const targetState = requiredEnum(input.targetState, ["adapted", "tested"], "targetState");
  const localFiles = mergePaths(normalized.localFiles, input.localFiles, "localFiles");
  const tests = mergePaths(normalized.tests, input.tests, "tests");
  const evidence = mergeEvidence(normalized.evidence, input.evidence);
  if (!localFiles.length) throw evidenceError(`${normalized.id} requires an adapter file`);
  if (targetState === "tested" && !tests.length) throw evidenceError(`${normalized.id} tested evidence requires a test file`);
  let next = { ...normalized, localFiles, tests, evidence };
  if (next.implementationState === "source_locked") {
    next = advanceCapabilityState(normalizeCapabilityRecord(next), "adapted");
  }
  if (targetState === "tested" && next.implementationState === "adapted") {
    next = advanceCapabilityState(normalizeCapabilityRecord(next), "tested");
  }
  if (next.implementationState !== targetState) {
    throw evidenceError(`${normalized.id} cannot apply ${targetState} evidence from ${normalized.implementationState}`);
  }
  return normalizeCapabilityRecord(next);
}

function enableCapabilityAfterLocalAcceptance(record, input = {}) {
  const normalized = normalizeCapabilityRecord(record);
  if (normalized.implementationState !== "tested") {
    throw evidenceError(`${normalized.id} must be tested before enablement`);
  }
  if (input.featureFlags?.[normalized.featureFlag] !== true) {
    throw evidenceError(`${normalized.id} feature flag is not explicitly enabled`);
  }
  const acceptanceSha256 = requiredSha256(input.localAcceptanceSha256, "localAcceptanceSha256");
  const candidateOid = requiredGitOid(input.candidateOid, "candidateOid");
  const next = advanceCapabilityState({
    ...normalized,
    evidence: mergeEvidence(normalized.evidence, [
      `local-acceptance:${acceptanceSha256}`,
      `candidate:${candidateOid}`
    ])
  }, "enabled");
  return normalizeCapabilityRecord(next);
}

function markCapabilityProductionVerified(record, input = {}) {
  const normalized = normalizeCapabilityRecord(record);
  if (normalized.implementationState !== "enabled") {
    throw evidenceError(`${normalized.id} must be enabled before production verification`);
  }
  const productionReceiptSha256 = requiredSha256(input.productionReceiptSha256, "productionReceiptSha256");
  const deployedCommitOid = requiredGitOid(input.deployedCommitOid, "deployedCommitOid");
  if (input.productionAvailable !== true) {
    throw evidenceError(`${normalized.id} production availability is not confirmed`);
  }
  const next = advanceCapabilityState({
    ...normalized,
    evidence: mergeEvidence(normalized.evidence, [
      `production-receipt:${productionReceiptSha256}`,
      `deployed-commit:${deployedCommitOid}`
    ])
  }, "production_verified");
  return normalizeCapabilityRecord(next);
}

function capabilityGateReport(records, featureFlags = {}) {
  const report = {
    total: 0,
    sourceLocked: 0,
    adapted: 0,
    tested: 0,
    enabled: 0,
    productionVerified: 0,
    available: 0,
    blocked: []
  };
  for (const raw of records || []) {
    const record = normalizeCapabilityRecord(raw);
    if (record.disposition !== "included") continue;
    report.total += 1;
    const key = ({
      source_locked: "sourceLocked",
      adapted: "adapted",
      tested: "tested",
      enabled: "enabled",
      production_verified: "productionVerified"
    })[record.implementationState];
    if (key) report[key] += 1;
    const available = ["enabled", "production_verified"].includes(record.implementationState)
      && featureFlags[record.featureFlag] === true;
    if (available) report.available += 1;
    else report.blocked.push(Object.freeze({
      id: record.id,
      state: record.implementationState,
      reason: featureFlags[record.featureFlag] === true ? "evidence_gate" : "feature_flag_disabled"
    }));
  }
  return Object.freeze({
    ...report,
    blocked: Object.freeze(report.blocked),
    allProductionVerified: report.total === 166 && report.productionVerified === 166,
    allAvailable: report.total === 166 && report.available === 166
  });
}

function mergePaths(current, added, label) {
  const merged = [...(current || []), ...(added || [])];
  return [...new Set(merged.map((item) => {
    const normalized = String(item || "").trim().replaceAll("\\", "/");
    if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized) || normalized.split("/").includes("..")) {
      throw evidenceError(`${label} must contain repository-relative paths`);
    }
    return normalized;
  }))];
}

function mergeEvidence(current, added) {
  return [...new Set([...(current || []), ...(added || [])].map((item) => {
    const normalized = String(item || "").trim();
    if (!/^[A-Za-z0-9._/:@-]{1,240}$/.test(normalized)) throw evidenceError(`invalid evidence reference: ${normalized}`);
    return normalized;
  }))];
}

function requiredEnum(value, allowed, label) {
  const normalized = String(value || "").trim();
  if (!allowed.includes(normalized)) throw evidenceError(`${label} is invalid`);
  return normalized;
}

function requiredSha256(value, label) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) throw evidenceError(`${label} must be a SHA-256`);
  return normalized;
}

function requiredGitOid(value, label) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(normalized)) throw evidenceError(`${label} must be a full Git OID`);
  return normalized;
}

function evidenceError(message) {
  const error = new Error(message);
  error.code = "MANDRAMA_CAPABILITY_EVIDENCE_INVALID";
  return error;
}

export {
  applyCapabilityImplementationEvidence,
  capabilityGateReport,
  enableCapabilityAfterLocalAcceptance,
  markCapabilityProductionVerified
};
