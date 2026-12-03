import { sha256Canonical } from "../fusion-contracts.js";

const CANDIDATE_STATES = Object.freeze({
  asset: Object.freeze(["pending", "linked", "ignored"]),
  dialogue: Object.freeze(["pending", "accepted", "ignored"])
});

const FRAME_ROLES = Object.freeze(["first", "key", "last"]);

function buildPromptSnapshot(input = {}) {
  const base = requiredObject(input.base, "base");
  const context = requiredObject(input.context, "context");
  const contextRevision = positiveInteger(input.contextRevision, "contextRevision");
  const derived = Object.freeze({
    prompt: requiredText(input.derived?.prompt, "derived.prompt", 12_000),
    negativePrompt: optionalText(input.derived?.negativePrompt, 4_000),
    guidance: uniqueStrings(input.derived?.guidance),
    frameRole: optionalEnum(input.derived?.frameRole, FRAME_ROLES, "derived.frameRole")
  });
  const baseSha256 = sha256Canonical(base);
  const contextSha256 = sha256Canonical({ context, contextRevision });
  const derivedSha256 = sha256Canonical({ baseSha256, contextSha256, derived });
  return Object.freeze({
    base: Object.freeze(structuredClone(base)),
    baseSha256,
    context: Object.freeze(structuredClone(context)),
    contextRevision,
    contextSha256,
    derived,
    derivedSha256
  });
}

function promptSnapshotIsStale(snapshot, current = {}) {
  if (!snapshot || typeof snapshot !== "object") return true;
  const context = requiredObject(current.context, "context");
  const contextRevision = positiveInteger(current.contextRevision, "contextRevision");
  return snapshot.contextSha256 !== sha256Canonical({ context, contextRevision });
}

function buildSubmissionPayload(snapshot, input = {}) {
  if (!snapshot || typeof snapshot !== "object" || !snapshot.derivedSha256) {
    throw adapterError("a derived prompt snapshot is required");
  }
  if (promptSnapshotIsStale(snapshot, input.currentContext)) {
    throw adapterError("derived prompt snapshot is stale; re-derive before submission", "MANDRAMA_DERIVATION_STALE");
  }
  return Object.freeze({
    projectId: requiredId(input.projectId, "projectId"),
    shotId: requiredId(input.shotId, "shotId"),
    generationKind: requiredEnum(input.generationKind, ["image", "video"], "generationKind"),
    prompt: snapshot.derived.prompt,
    negativePrompt: snapshot.derived.negativePrompt,
    derivedSha256: snapshot.derivedSha256,
    contextRevision: snapshot.contextRevision,
    idempotencyKey: sha256Canonical({
      projectId: input.projectId,
      shotId: input.shotId,
      generationKind: input.generationKind,
      derivedSha256: snapshot.derivedSha256
    })
  });
}

function transitionExtractedCandidate(candidate = {}, nextState, input = {}) {
  const kind = requiredEnum(candidate.kind, Object.keys(CANDIDATE_STATES), "kind");
  const currentState = requiredEnum(candidate.state || "pending", CANDIDATE_STATES[kind], "state");
  const targetState = requiredEnum(nextState, CANDIDATE_STATES[kind], "nextState");
  if (currentState !== "pending" || targetState === "pending") {
    throw adapterError(`candidate transition is not allowed: ${currentState} -> ${targetState}`);
  }
  const targetId = targetState === "linked" || targetState === "accepted"
    ? requiredId(input.targetId, "targetId")
    : null;
  return Object.freeze({
    ...structuredClone(candidate),
    kind,
    state: targetState,
    targetId,
    decisionRevision: positiveInteger(input.decisionRevision, "decisionRevision"),
    decisionEvidence: requiredEvidence(input.decisionEvidence)
  });
}

function aggregateShotReadiness(input = {}) {
  const informationConfirmed = input.informationConfirmed === true;
  const requiredAssets = normalizeChecks(input.requiredAssets, "requiredAssets");
  const requiredFrames = normalizeChecks(input.requiredFrames, "requiredFrames");
  const unresolvedCandidates = nonNegativeInteger(input.unresolvedCandidates || 0, "unresolvedCandidates");
  const blockers = [];
  if (!informationConfirmed) blockers.push("information_unconfirmed");
  blockers.push(...requiredAssets.filter((item) => !item.ready).map((item) => `asset:${item.id}`));
  blockers.push(...requiredFrames.filter((item) => !item.ready).map((item) => `frame:${item.id}`));
  if (unresolvedCandidates > 0) blockers.push("candidate_decisions_pending");
  const videoReady = blockers.length === 0;
  return Object.freeze({
    informationState: informationConfirmed ? "confirmed" : "draft",
    preparationState: videoReady ? "ready" : "blocked",
    videoReady,
    blockers: Object.freeze(blockers),
    runtimeTaskState: normalizeRuntimeTaskState(input.runtimeTaskState)
  });
}

function normalizeShotPlan(input = {}) {
  const frames = uniqueStrings(input.frames);
  for (const frame of frames) requiredEnum(frame, FRAME_ROLES, "frames");
  return Object.freeze({
    shotId: requiredId(input.shotId, "shotId"),
    excerpt: requiredText(input.excerpt, "excerpt", 8_000),
    shotSize: requiredText(input.shotSize, "shotSize", 120),
    cameraAngle: requiredText(input.cameraAngle, "cameraAngle", 120),
    cameraMovement: requiredText(input.cameraMovement, "cameraMovement", 240),
    durationSeconds: positiveNumber(input.durationSeconds, "durationSeconds"),
    actionBeats: Object.freeze((input.actionBeats || []).map((beat, index) => Object.freeze({
      order: index + 1,
      description: requiredText(beat?.description, `actionBeats[${index}].description`, 1_000),
      subjectIds: Object.freeze(uniqueStrings(beat?.subjectIds))
    }))),
    frames: Object.freeze(frames),
    continuity: Object.freeze({
      previousSummary: optionalText(input.continuity?.previousSummary, 2_000),
      nextGoal: optionalText(input.continuity?.nextGoal, 2_000),
      screenDirection: optionalText(input.continuity?.screenDirection, 500),
      composition: optionalText(input.continuity?.composition, 1_000)
    })
  });
}

function createFileUsage(input = {}) {
  const sourceRef = requiredText(input.sourceRef, "sourceRef", 240);
  const usageSlot = requiredText(input.usageSlot, "usageSlot", 160);
  const businessEntity = Object.freeze({
    type: requiredEnum(input.businessEntity?.type, ["asset", "shot", "frame", "task"], "businessEntity.type"),
    id: requiredId(input.businessEntity?.id, "businessEntity.id")
  });
  return Object.freeze({
    fileId: requiredId(input.fileId, "fileId"),
    projectId: requiredId(input.projectId, "projectId"),
    businessEntity,
    sourceRef,
    usageSlot,
    lineage: Object.freeze(uniqueStrings(input.lineage)),
    idempotencyKey: sha256Canonical({ projectId: input.projectId, businessEntity, usageSlot, sourceRef })
  });
}

function providerCapabilityView(input = {}) {
  if (input.apiKey || input.secret || input.credentials) {
    throw adapterError("provider capability views must never contain credentials");
  }
  return Object.freeze({
    providerId: requiredId(input.providerId, "providerId"),
    category: requiredEnum(input.category, ["text", "image", "video", "audio"], "category"),
    modelId: requiredId(input.modelId, "modelId"),
    enabled: input.enabled === true,
    capabilities: Object.freeze(uniqueStrings(input.capabilities)),
    sizes: Object.freeze(uniqueStrings(input.sizes)),
    freshness: Object.freeze({
      checkedAt: requiredText(input.freshness?.checkedAt, "freshness.checkedAt", 80),
      expiresAt: requiredText(input.freshness?.expiresAt, "freshness.expiresAt", 80)
    })
  });
}

function requiredObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw adapterError(`${label} must be an object`);
  return value;
}

function normalizeChecks(value, label) {
  if (!Array.isArray(value)) throw adapterError(`${label} must be an array`);
  return value.map((item, index) => Object.freeze({
    id: requiredId(item?.id, `${label}[${index}].id`),
    ready: item?.ready === true
  }));
}

function normalizeRuntimeTaskState(value) {
  return requiredEnum(value || "idle", ["idle", "queued", "running", "succeeded", "failed", "cancelled"], "runtimeTaskState");
}

function requiredEvidence(value) {
  const evidence = uniqueStrings(value);
  if (!evidence.length) throw adapterError("decisionEvidence is required");
  return Object.freeze(evidence);
}

function uniqueStrings(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw adapterError("expected an array");
  return [...new Set(value.map((item) => String(item || "").trim()).filter(Boolean))];
}

function requiredId(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(normalized)) throw adapterError(`${label} is invalid`);
  return normalized;
}

function requiredText(value, label, maxLength) {
  const normalized = String(value || "").trim();
  if (!normalized) throw adapterError(`${label} is required`);
  return normalized.slice(0, maxLength);
}

function optionalText(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function requiredEnum(value, allowed, label) {
  const normalized = String(value || "").trim();
  if (!allowed.includes(normalized)) throw adapterError(`${label} is invalid`);
  return normalized;
}

function optionalEnum(value, allowed, label) {
  if (value == null || value === "") return null;
  return requiredEnum(value, allowed, label);
}

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw adapterError(`${label} must be a positive integer`);
  return number;
}

function nonNegativeInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw adapterError(`${label} must be a non-negative integer`);
  return number;
}

function positiveNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw adapterError(`${label} must be positive`);
  return number;
}

function adapterError(message, code = "MANDRAMA_JELLYFISH_ADAPTER_INVALID") {
  const error = new Error(message);
  error.code = code;
  return error;
}

export {
  CANDIDATE_STATES,
  FRAME_ROLES,
  aggregateShotReadiness,
  buildPromptSnapshot,
  buildSubmissionPayload,
  createFileUsage,
  normalizeShotPlan,
  promptSnapshotIsStale,
  providerCapabilityView,
  transitionExtractedCandidate
};
