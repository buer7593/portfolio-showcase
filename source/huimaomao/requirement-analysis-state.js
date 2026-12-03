import { createHash, randomUUID } from "node:crypto";

import {
  REQUIREMENT_ANALYSIS_VERSION,
  normalizeRequirementAuthorizationView,
  planRequirementAnalysisChunks
} from "./public/requirement-state.js";

const REQUIREMENT_AUTHORIZATION_POLICY_VERSION = 1;
const REQUIREMENT_ANALYSIS_POLICY_VERSION = 1;
const RUN_STATUSES = new Set([
  "pending",
  "running",
  "merging",
  "completed",
  "failed",
  "stale",
  "requires_scope"
]);
const CHUNK_STATUSES = new Set(["pending", "running", "completed", "failed"]);
const DIGEST_STATUSES = new Set(["pending", "running", "completed", "failed"]);

function createRequirementReferenceSetHash(assets = []) {
  const normalized = (Array.isArray(assets) ? assets : [])
    .map((asset, index) => ({
      imageNumber: index + 1,
      id: clean(asset?.id).slice(0, 160),
      sha256: clean(asset?.sha256).toLowerCase().slice(0, 128),
      storageKey: clean(asset?.storageKey || asset?.key || asset?.url).slice(0, 1000),
      name: clean(asset?.originalName || asset?.name).slice(0, 260),
      size: Math.max(0, Math.floor(Number(asset?.size) || 0)),
      width: Math.max(0, Math.floor(Number(asset?.width) || 0)),
      height: Math.max(0, Math.floor(Number(asset?.height) || 0))
    }));
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

function normalizeRequirementRiskAuthorization(value = {}) {
  const view = normalizeRequirementAuthorizationView(value);
  return {
    ...view,
    policyVersion: positiveInteger(value.policyVersion) || REQUIREMENT_AUTHORIZATION_POLICY_VERSION,
    recordId: clean(value.recordId).slice(0, 120),
    riskIds: uniqueStrings(value.riskIds, 80),
    sourceSha256AtAuthorization: clean(value.sourceSha256AtAuthorization).toLowerCase().slice(0, 128),
    latestSourceSha256: clean(value.latestSourceSha256).toLowerCase().slice(0, 128),
    latestReferenceSetHash: clean(value.latestReferenceSetHash).toLowerCase().slice(0, 128),
    changeCount: Math.max(0, Math.floor(Number(value.changeCount) || 0))
  };
}

function authorizeRequirementProject(options = {}) {
  const now = isoDate(options.now);
  return normalizeRequirementRiskAuthorization({
    status: "authorized",
    authorizationId: options.authorizationId || randomUUID(),
    recordId: options.recordId,
    authorizedAt: now,
    authorizedBy: options.actor,
    riskIds: (Array.isArray(options.risks) ? options.risks : []).map((item) => item?.id || item),
    sourceSha256AtAuthorization: options.sourceSha256,
    latestSourceSha256: options.sourceSha256,
    latestReferenceSetHash: options.referenceSetHash,
    contentChangedAfterAuthorization: false,
    changeCount: 0,
    policyVersion: REQUIREMENT_AUTHORIZATION_POLICY_VERSION
  });
}

function revokeRequirementProject(value, options = {}) {
  const authorization = normalizeRequirementRiskAuthorization(value);
  return normalizeRequirementRiskAuthorization({
    ...authorization,
    status: "revoked",
    revokedAt: isoDate(options.now),
    revokedBy: options.actor
  });
}

function markRequirementAuthorizedContentChanged(value, options = {}) {
  const authorization = normalizeRequirementRiskAuthorization(value);
  if (!authorization.authorized) return authorization;
  const sourceSha256 = clean(options.sourceSha256).toLowerCase().slice(0, 128);
  const referenceSetHash = clean(options.referenceSetHash).toLowerCase().slice(0, 128);
  const changed = Boolean(
    sourceSha256 !== authorization.latestSourceSha256
    || referenceSetHash !== authorization.latestReferenceSetHash
  );
  if (!changed) return authorization;
  return normalizeRequirementRiskAuthorization({
    ...authorization,
    status: "authorized",
    contentChangedAfterAuthorization: true,
    latestSourceSha256: sourceSha256,
    latestReferenceSetHash: referenceSetHash,
    changeCount: authorization.changeCount + 1
  });
}

function requirementProjectAuthorizationAllowsAnalysis(value, risks = []) {
  const highRisk = (Array.isArray(risks) ? risks : []).some((item) => item?.severity === "high");
  return !highRisk || normalizeRequirementRiskAuthorization(value).authorized;
}

function createRequirementAuthorizationEvent(type, authorization, options = {}) {
  const normalized = normalizeRequirementRiskAuthorization(authorization);
  return {
    id: clean(options.id).slice(0, 120) || randomUUID(),
    recordId: normalized.recordId || clean(options.recordId).slice(0, 120),
    authorizationId: normalized.authorizationId,
    type: ["authorized", "revoked", "content_changed"].includes(type) ? type : "content_changed",
    actor: clean(options.actor || normalized.authorizedBy || normalized.revokedBy).slice(0, 120),
    createdAt: isoDate(options.now),
    details: {
      status: normalized.status,
      sourceSha256: normalized.latestSourceSha256,
      referenceSetHash: normalized.latestReferenceSetHash,
      authorizationRemainsValid: normalized.authorized
    }
  };
}

function createRequirementReferenceDigestState(options = {}) {
  return normalizeRequirementReferenceDigestState({
    recordId: options.recordId,
    referenceSetHash: options.referenceSetHash || createRequirementReferenceSetHash(options.assets),
    sourceVersion: options.sourceVersion,
    status: options.status || "pending",
    digest: options.digest,
    imageCount: Math.min(12, Math.max(0, Math.floor(Number(options.imageCount ?? options.assets?.length) || 0))),
    attempts: options.attempts,
    error: options.error,
    createdAt: options.createdAt || isoDate(options.now),
    updatedAt: options.updatedAt || isoDate(options.now)
  });
}

function normalizeRequirementReferenceDigestState(value = {}) {
  const status = DIGEST_STATUSES.has(value.status) ? value.status : "pending";
  return {
    recordId: clean(value.recordId).slice(0, 120),
    referenceSetHash: clean(value.referenceSetHash).toLowerCase().slice(0, 128),
    sourceVersion: clean(value.sourceVersion).slice(0, 160),
    status,
    digest: status === "completed" ? clean(value.digest).slice(0, 100000) : "",
    imageCount: Math.min(12, Math.max(0, Math.floor(Number(value.imageCount) || 0))),
    attempts: Math.max(0, Math.floor(Number(value.attempts) || 0)),
    error: status === "failed" ? clean(value.error).slice(0, 2000) : "",
    createdAt: isoDate(value.createdAt),
    updatedAt: isoDate(value.updatedAt)
  };
}

function createRequirementAnalysisRun(options = {}) {
  const plan = options.plan || planRequirementAnalysisChunks(options.paragraphs, {
    referenceCount: options.referenceCount
  });
  const now = isoDate(options.now);
  const status = plan.status === "requires_scope" ? "requires_scope" : "pending";
  return normalizeRequirementAnalysisRun({
    id: options.id || randomUUID(),
    recordId: options.recordId,
    sourceVersion: options.sourceVersion,
    referenceSetHash: options.referenceSetHash,
    status,
    policyVersion: REQUIREMENT_ANALYSIS_POLICY_VERSION,
    analysisVersion: REQUIREMENT_ANALYSIS_VERSION,
    estimatedRequestCount: plan.estimatedRequestCount,
    totalChunks: plan.chunkCount,
    completedChunks: 0,
    mergeAttempts: 0,
    createdAt: now,
    updatedAt: now,
    error: status === "requires_scope" ? "requires_scope" : ""
  });
}

function normalizeRequirementAnalysisRun(value = {}) {
  const totalChunks = Math.max(0, Math.floor(Number(value.totalChunks) || 0));
  return {
    id: clean(value.id).slice(0, 120),
    recordId: clean(value.recordId).slice(0, 120),
    sourceVersion: clean(value.sourceVersion).slice(0, 160),
    referenceSetHash: clean(value.referenceSetHash).toLowerCase().slice(0, 128),
    status: RUN_STATUSES.has(value.status) ? value.status : "pending",
    policyVersion: positiveInteger(value.policyVersion) || REQUIREMENT_ANALYSIS_POLICY_VERSION,
    analysisVersion: positiveInteger(value.analysisVersion) || REQUIREMENT_ANALYSIS_VERSION,
    estimatedRequestCount: Math.max(0, Math.floor(Number(value.estimatedRequestCount) || 0)),
    totalChunks,
    completedChunks: Math.min(totalChunks, Math.max(0, Math.floor(Number(value.completedChunks) || 0))),
    mergeAttempts: Math.max(0, Math.floor(Number(value.mergeAttempts) || 0)),
    result: value.result ?? null,
    error: clean(value.error).slice(0, 2000),
    createdAt: isoDate(value.createdAt),
    updatedAt: isoDate(value.updatedAt)
  };
}

function createRequirementAnalysisChunk(run, descriptor = {}, options = {}) {
  return normalizeRequirementAnalysisChunk({
    runId: run?.id,
    recordId: run?.recordId,
    sourceVersion: run?.sourceVersion,
    chunkId: descriptor.id,
    chunkIndex: descriptor.index,
    startParagraph: descriptor.startParagraph,
    endParagraph: descriptor.endParagraph,
    paragraphCount: descriptor.paragraphCount,
    charCount: descriptor.charCount,
    status: options.status || "pending",
    attempts: options.attempts,
    result: options.result,
    error: options.error,
    updatedAt: options.updatedAt || isoDate(options.now)
  });
}

function normalizeRequirementAnalysisChunk(value = {}) {
  const status = CHUNK_STATUSES.has(value.status) ? value.status : "pending";
  return {
    runId: clean(value.runId).slice(0, 120),
    recordId: clean(value.recordId).slice(0, 120),
    sourceVersion: clean(value.sourceVersion).slice(0, 160),
    chunkId: clean(value.chunkId).slice(0, 120),
    chunkIndex: Math.max(0, Math.floor(Number(value.chunkIndex) || 0)),
    startParagraph: positiveInteger(value.startParagraph),
    endParagraph: positiveInteger(value.endParagraph),
    paragraphCount: Math.max(0, Math.floor(Number(value.paragraphCount) || 0)),
    charCount: Math.max(0, Math.floor(Number(value.charCount) || 0)),
    status,
    attempts: Math.max(0, Math.floor(Number(value.attempts) || 0)),
    result: status === "completed" ? value.result ?? null : null,
    error: status === "failed" ? clean(value.error).slice(0, 2000) : "",
    updatedAt: isoDate(value.updatedAt)
  };
}

function resumeRequirementAnalysisRun(runValue, chunkValues = [], options = {}) {
  const run = normalizeRequirementAnalysisRun(runValue);
  const chunks = (Array.isArray(chunkValues) ? chunkValues : [])
    .map(normalizeRequirementAnalysisChunk)
    .sort((left, right) => left.chunkIndex - right.chunkIndex);
  if (options.sourceVersion && clean(options.sourceVersion) !== run.sourceVersion) {
    return { phase: "stale", run: { ...run, status: "stale" }, retryChunkIndexes: [] };
  }
  const digest = options.referenceDigest
    ? normalizeRequirementReferenceDigestState(options.referenceDigest)
    : null;
  if (run.referenceSetHash && (!digest || digest.status !== "completed")) {
    return { phase: "reference_digest", run, retryChunkIndexes: [] };
  }
  const failed = chunks.filter((item) => item.status === "failed").map((item) => item.chunkIndex);
  const pending = chunks.filter((item) => item.status === "pending").map((item) => item.chunkIndex);
  const running = chunks.filter((item) => item.status === "running").map((item) => item.chunkIndex);
  if (failed.length) return { phase: "chunks", run, retryChunkIndexes: failed };
  if (pending.length || running.length) {
    return { phase: "chunks", run, retryChunkIndexes: pending.length ? pending : running };
  }
  if (chunks.length && chunks.every((item) => item.status === "completed")) {
    return {
      phase: run.status === "completed" ? "completed" : "merge",
      run: { ...run, status: run.status === "completed" ? "completed" : "merging" },
      retryChunkIndexes: []
    };
  }
  return { phase: run.status === "requires_scope" ? "requires_scope" : "chunks", run, retryChunkIndexes: [] };
}

function requirementAnalysisProgress(runValue, chunkValues = []) {
  const run = normalizeRequirementAnalysisRun(runValue);
  const chunks = (Array.isArray(chunkValues) ? chunkValues : []).map(normalizeRequirementAnalysisChunk);
  const completedChunks = chunks.filter((item) => item.status === "completed").length;
  const failedChunks = chunks.filter((item) => item.status === "failed").length;
  const totalChunks = Math.max(run.totalChunks, chunks.length);
  return {
    status: run.status,
    totalChunks,
    completedChunks,
    failedChunks,
    percent: totalChunks ? Math.round((completedChunks / totalChunks) * 100) : 0,
    estimatedRequestCount: run.estimatedRequestCount
  };
}

function uniqueStrings(value, maxLength) {
  return [...new Set((Array.isArray(value) ? value : []).map((item) => clean(item).slice(0, maxLength)).filter(Boolean))];
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function positiveInteger(value) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function isoDate(value) {
  const date = value instanceof Date ? value : value ? new Date(value) : new Date();
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

export {
  REQUIREMENT_ANALYSIS_POLICY_VERSION,
  REQUIREMENT_AUTHORIZATION_POLICY_VERSION,
  authorizeRequirementProject,
  createRequirementAnalysisChunk,
  createRequirementAnalysisRun,
  createRequirementAuthorizationEvent,
  createRequirementReferenceDigestState,
  createRequirementReferenceSetHash,
  markRequirementAuthorizedContentChanged,
  normalizeRequirementAnalysisChunk,
  normalizeRequirementAnalysisRun,
  normalizeRequirementReferenceDigestState,
  normalizeRequirementRiskAuthorization,
  requirementAnalysisProgress,
  requirementProjectAuthorizationAllowsAnalysis,
  resumeRequirementAnalysisRun,
  revokeRequirementProject
};
