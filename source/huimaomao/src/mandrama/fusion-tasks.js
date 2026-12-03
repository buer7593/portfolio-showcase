import { sha256Canonical } from "./fusion-contracts.js";

const FUSION_TASK_SCHEMA_VERSION = 1;
const GENERATION_KINDS = Object.freeze(["text", "image", "video", "audio"]);
const EXECUTION_STATUSES = Object.freeze([
  "queued",
  "running",
  "unknown",
  "succeeded",
  "failed",
  "cancelled"
]);
const CALLBACK_STATUSES = Object.freeze(["running", "unknown", "succeeded", "failed", "cancelled"]);

function createFusionTaskDomain() {
  return deepFreeze({
    schemaVersion: FUSION_TASK_SCHEMA_VERSION,
    revision: 0,
    tasks: [],
    callbacks: [],
    mediaArchives: [],
    candidates: [],
    shortlistFacts: [],
    finalTakeFacts: [],
    acceptanceFacts: [],
    continuityLedger: [],
    costs: [],
    metrics: { paidSubmissions: 0 },
    events: []
  });
}

function submitGenerationTask(domain, input = {}) {
  const current = normalizeDomain(domain);
  const taskId = requiredId(input.taskId, "taskId");
  const projectId = requiredId(input.projectId, "projectId");
  const shotId = requiredId(input.shotId, "shotId");
  const generationKind = requiredEnum(input.generationKind, GENERATION_KINDS, "generationKind");
  const idempotencyKey = requiredId(input.idempotencyKey, "idempotencyKey");
  const costMode = requiredEnum(input.costMode || "free", ["free", "paid"], "costMode");
  const request = requiredObject(input.request, "request");
  const requestSha256 = sha256Canonical({
    taskId,
    projectId,
    shotId,
    generationKind,
    request
  });
  const existing = current.tasks.find((task) => task.submission.idempotencyKey === idempotencyKey);
  if (existing) {
    if (existing.submission.requestSha256 !== requestSha256) {
      throw taskError("idempotency key was already used for a different submission", "MANDRAMA_TASK_IDEMPOTENCY_CONFLICT");
    }
    return transaction(current, { accepted: true, idempotent: true, task: existing });
  }
  if (current.tasks.some((task) => task.id === taskId)) throw taskError(`task already exists: ${taskId}`);

  if (costMode === "paid" && !optionalText(input.costAuthorizationId)) {
    const command = beginCommand(current, "generation.submission_rejected", input, {
      taskId,
      idempotencyKey,
      requestSha256,
      reason: "cost_authorization_required"
    });
    if (command.duplicate) return transaction(current, { accepted: false, idempotent: true, paidSubmissionDelta: 0 });
    return finishCommand(command, {
      accepted: false,
      reason: "cost_authorization_required",
      paidSubmissionDelta: 0
    });
  }

  const task = {
    id: taskId,
    projectId,
    shotId,
    generationKind,
    lifecycleStatus: "active",
    executionStatus: "queued",
    terminalOutcome: null,
    submission: {
      idempotencyKey,
      requestSha256,
      request: structuredClone(request),
      costMode,
      costAuthorizationId: costMode === "paid"
        ? requiredId(input.costAuthorizationId, "costAuthorizationId")
        : null
    },
    attempts: []
  };
  const command = beginCommand(current, "generation.task_submitted", input, {
    taskId,
    idempotencyKey,
    requestSha256,
    costMode
  });
  if (command.duplicate) return transaction(current, { accepted: true, idempotent: true });
  command.next.tasks.push(task);
  if (costMode === "paid") command.next.metrics.paidSubmissions += 1;
  return finishCommand(command, { accepted: true, idempotent: false, task });
}

function startExecutionAttempt(domain, input = {}) {
  const current = normalizeDomain(domain);
  const task = findTask(current, input.taskId);
  const attemptId = requiredId(input.attemptId, "attemptId");
  const idempotencyKey = requiredId(input.idempotencyKey, "idempotencyKey");
  const existing = task.attempts.find((attempt) => attempt.idempotencyKey === idempotencyKey);
  if (existing) {
    if (existing.id !== attemptId) throw taskError("attempt idempotency key conflict", "MANDRAMA_TASK_IDEMPOTENCY_CONFLICT");
    return transaction(current, { idempotent: true, attempt: existing });
  }
  if (task.attempts.some((attempt) => attempt.id === attemptId)) throw taskError(`attempt already exists: ${attemptId}`);
  if (task.lifecycleStatus !== "active" || !["queued", "failed"].includes(task.executionStatus)) {
    const suffix = task.executionStatus === "unknown" ? "; query, wait, or reconcile instead of replay" : "";
    throw taskError(`cannot start attempt while task is ${task.executionStatus}${suffix}`, "MANDRAMA_TASK_REPLAY_FORBIDDEN");
  }
  const command = beginCommand(current, "generation.attempt_started", input, {
    taskId: task.id,
    attemptId,
    idempotencyKey
  });
  if (command.duplicate) return transaction(current, { idempotent: true });
  const nextTask = findTask(command.next, task.id);
  const attempt = {
    id: attemptId,
    idempotencyKey,
    status: "running",
    lease: null,
    checkpoints: [],
    lastCallbackSequence: -1,
    successfulMedia: []
  };
  nextTask.attempts.push(attempt);
  nextTask.executionStatus = "running";
  return finishCommand(command, { idempotent: false, attempt });
}

function acquireExecutionLease(domain, input = {}) {
  const current = normalizeDomain(domain);
  const task = findTask(current, input.taskId);
  const attempt = findAttempt(task, input.attemptId);
  const nowMs = timestampMs(input.now, "now");
  const expiresAtMs = timestampMs(input.expiresAt, "expiresAt");
  if (expiresAtMs <= nowMs) throw taskError("lease expiry must be after now");
  const leaseId = requiredId(input.leaseId, "leaseId");
  const ownerId = requiredId(input.ownerId, "ownerId");
  const activeLease = attempt.lease && timestampMs(attempt.lease.expiresAt, "attempt.lease.expiresAt") > nowMs;
  if (activeLease && (attempt.lease.id !== leaseId || attempt.lease.ownerId !== ownerId)) {
    throw taskError("execution attempt already has an active lease", "MANDRAMA_TASK_LEASE_CONFLICT");
  }
  if (task.lifecycleStatus !== "active" || attempt.status !== "running") {
    throw taskError("execution lease is not allowed for this attempt state");
  }
  const eventType = activeLease ? "generation.lease_renewed" : "generation.lease_acquired";
  const command = beginCommand(current, eventType, input, { taskId: task.id, attemptId: attempt.id, leaseId, ownerId, expiresAt: input.expiresAt });
  if (command.duplicate) return transaction(current, { idempotent: true, lease: attempt.lease });
  const nextAttempt = findAttempt(findTask(command.next, task.id), attempt.id);
  nextAttempt.lease = { id: leaseId, ownerId, acquiredAt: input.now, expiresAt: input.expiresAt };
  return finishCommand(command, { idempotent: false, lease: nextAttempt.lease });
}

function checkpointExecutionAttempt(domain, input = {}) {
  const current = normalizeDomain(domain);
  const task = findTask(current, input.taskId);
  const attempt = findAttempt(task, input.attemptId);
  const checkpointId = requiredId(input.checkpointId, "checkpointId");
  const payload = requiredObject(input.payload, "payload");
  const payloadSha256 = sha256Canonical(payload);
  const existing = attempt.checkpoints.find((checkpoint) => checkpoint.id === checkpointId);
  if (existing) {
    if (existing.payloadSha256 !== payloadSha256) throw taskError("checkpoint id conflict", "MANDRAMA_TASK_IDEMPOTENCY_CONFLICT");
    return transaction(current, { idempotent: true, checkpoint: existing });
  }
  if (task.lifecycleStatus !== "active" || task.executionStatus !== "running" || attempt.status !== "running") {
    throw taskError("checkpoints are allowed only while the execution attempt is running");
  }
  assertLease(attempt, input.leaseId, input.now);
  const sequence = positiveInteger(input.sequence, "sequence");
  const previousSequence = attempt.checkpoints.at(-1)?.sequence || 0;
  if (sequence <= previousSequence) throw taskError("checkpoint sequence must increase");
  const command = beginCommand(current, "generation.checkpoint_appended", input, {
    taskId: task.id,
    attemptId: attempt.id,
    checkpointId,
    sequence,
    payloadSha256
  });
  if (command.duplicate) return transaction(current, { idempotent: true });
  const checkpoint = { id: checkpointId, sequence, payloadSha256, payload: structuredClone(payload), recordedAt: requiredTimestamp(input.at) };
  findAttempt(findTask(command.next, task.id), attempt.id).checkpoints.push(checkpoint);
  return finishCommand(command, { idempotent: false, checkpoint });
}

function recordExecutionCallback(domain, input = {}) {
  const current = normalizeDomain(domain);
  const task = findTask(current, input.taskId);
  const attempt = findAttempt(task, input.attemptId);
  const callbackId = requiredId(input.callbackId, "callbackId");
  const callbackPayload = {
    taskId: task.id,
    attemptId: attempt.id,
    callbackId,
    sequence: nonNegativeInteger(input.sequence, "sequence"),
    status: requiredEnum(input.status, CALLBACK_STATUSES, "status"),
    media: input.media || null,
    cost: input.cost || null
  };
  const callbackSha256 = sha256Canonical(callbackPayload);
  const duplicate = current.callbacks.find((callback) => callback.id === callbackId);
  if (duplicate) {
    if (duplicate.sha256 !== callbackSha256) throw taskError("callback id conflict", "MANDRAMA_TASK_IDEMPOTENCY_CONFLICT");
    return transaction(current, { idempotent: true, applied: duplicate.applied });
  }

  const terminalAttempt = ["succeeded", "failed", "cancelled"].includes(attempt.status);
  const outOfOrder = callbackPayload.sequence <= attempt.lastCallbackSequence;
  const applied = task.lifecycleStatus === "active" && !terminalAttempt && !outOfOrder;
  const eventType = applied ? "generation.callback_applied" : "generation.callback_ignored";
  const command = beginCommand(current, eventType, input, { ...callbackPayload, callbackSha256, applied });
  if (command.duplicate) return transaction(current, { idempotent: true, applied });
  command.next.callbacks.push({ id: callbackId, sha256: callbackSha256, applied, taskId: task.id, attemptId: attempt.id });
  if (!applied) return finishCommand(command, { idempotent: false, applied: false });

  const nextTask = findTask(command.next, task.id);
  const nextAttempt = findAttempt(nextTask, attempt.id);
  nextAttempt.lastCallbackSequence = callbackPayload.sequence;
  nextAttempt.status = callbackPayload.status;
  nextTask.executionStatus = callbackPayload.status;
  if (callbackPayload.status === "succeeded" && input.media) {
    nextAttempt.successfulMedia.push(normalizeMedia(input.media));
  }
  recordCost(command.next, nextTask, input.cost, callbackId);
  return finishCommand(command, { idempotent: false, applied: true, status: callbackPayload.status });
}

function planGenerationTaskRecovery(domain, taskId) {
  const task = findTask(normalizeDomain(domain), taskId);
  const actions = task.executionStatus === "unknown"
    ? ["query", "wait", "manual_reconcile", "cancel"]
    : task.executionStatus === "running"
      ? ["query", "wait", "cancel"]
      : task.executionStatus === "failed"
        ? ["retry", "cancel"]
        : task.executionStatus === "succeeded"
          ? ["archive_media", "cancel"]
          : task.executionStatus === "queued"
            ? ["start_attempt", "cancel"]
            : [];
  return deepFreeze({
    taskId: task.id,
    lifecycleStatus: task.lifecycleStatus,
    executionStatus: task.executionStatus,
    replayAllowed: actions.includes("retry") || actions.includes("start_attempt"),
    actions
  });
}

function planGenerationTaskWait(domain, input = {}) {
  const current = normalizeDomain(domain);
  const task = findTask(current, input.taskId);
  const afterRevision = nonNegativeInteger(input.afterRevision, "afterRevision");
  const changed = current.revision > afterRevision;
  return deepFreeze({
    taskId: task.id,
    afterRevision,
    currentRevision: current.revision,
    changed,
    shouldWait: !changed && task.terminalOutcome == null,
    terminalOutcome: task.terminalOutcome,
    executionStatus: task.executionStatus
  });
}

function reconcileExecutionAttempt(domain, input = {}) {
  const current = normalizeDomain(domain);
  const task = findTask(current, input.taskId);
  const attempt = findAttempt(task, input.attemptId);
  if (attempt.status !== "unknown" || task.executionStatus !== "unknown") {
    throw taskError("manual reconciliation requires an unknown execution state");
  }
  const status = requiredEnum(input.status, ["succeeded", "failed", "cancelled"], "status");
  const evidence = requiredEvidence(input.evidence);
  const command = beginCommand(current, "generation.attempt_reconciled", input, {
    taskId: task.id,
    attemptId: attempt.id,
    status,
    evidence
  });
  if (command.duplicate) return transaction(current, { idempotent: true });
  const nextTask = findTask(command.next, task.id);
  const nextAttempt = findAttempt(nextTask, attempt.id);
  nextAttempt.status = status;
  nextTask.executionStatus = status;
  if (status === "succeeded" && input.media) nextAttempt.successfulMedia.push(normalizeMedia(input.media));
  recordCost(command.next, nextTask, input.cost, requiredId(input.reconciliationId, "reconciliationId"));
  return finishCommand(command, { idempotent: false, status });
}

function cancelGenerationTask(domain, input = {}) {
  const current = normalizeDomain(domain);
  const task = findTask(current, input.taskId);
  if (task.lifecycleStatus === "accepted") throw taskError("an accepted task cannot be cancelled");
  if (task.lifecycleStatus === "cancelled") return transaction(current, { idempotent: true, cancelled: true });
  const command = beginCommand(current, "generation.task_cancelled", input, {
    taskId: task.id,
    reason: requiredText(input.reason, "reason", 1_000)
  });
  if (command.duplicate) return transaction(current, { idempotent: true, cancelled: true });
  const nextTask = findTask(command.next, task.id);
  nextTask.lifecycleStatus = "cancelled";
  nextTask.executionStatus = "cancelled";
  nextTask.terminalOutcome = "cancelled";
  const activeAttempt = nextTask.attempts.at(-1);
  if (activeAttempt && !["succeeded", "failed", "cancelled"].includes(activeAttempt.status)) activeAttempt.status = "cancelled";
  return finishCommand(command, { idempotent: false, cancelled: true });
}

function archiveSuccessfulMedia(domain, input = {}) {
  const current = normalizeDomain(domain);
  const task = findTask(current, input.taskId);
  const attempt = findAttempt(task, input.attemptId);
  if (task.lifecycleStatus !== "active" || task.executionStatus !== "succeeded" || attempt.status !== "succeeded") {
    throw taskError("media can be archived only from a successful active task");
  }
  const mediaId = requiredId(input.mediaId, "mediaId");
  const media = attempt.successfulMedia.find((item) => item.id === mediaId);
  if (!media) throw taskError("successful media receipt not found; candidate creation is forbidden");
  const archiveId = requiredId(input.archiveId, "archiveId");
  const candidateId = requiredId(input.candidateId, "candidateId");
  const mediaSha256 = requiredSha256(input.mediaSha256, "mediaSha256");
  if (media.sha256 !== mediaSha256) throw taskError("archived media hash does not match successful media receipt");
  const existingArchive = current.mediaArchives.find((archive) => archive.id === archiveId || (
    archive.taskId === task.id && archive.attemptId === attempt.id && archive.mediaId === mediaId
  ));
  if (existingArchive) {
    if (existingArchive.mediaSha256 !== mediaSha256 || existingArchive.candidateId !== candidateId) {
      throw taskError("media archive idempotency conflict", "MANDRAMA_TASK_IDEMPOTENCY_CONFLICT");
    }
    return transaction(current, {
      idempotent: true,
      archive: existingArchive,
      candidate: current.candidates.find((candidate) => candidate.id === candidateId)
    });
  }
  if (current.candidates.some((candidate) => candidate.id === candidateId)) throw taskError(`candidate already exists: ${candidateId}`);
  const command = beginCommand(current, "generation.media_archived", input, {
    taskId: task.id,
    attemptId: attempt.id,
    mediaId,
    mediaSha256,
    archiveId,
    candidateId
  });
  if (command.duplicate) return transaction(current, { idempotent: true });
  const archive = {
    id: archiveId,
    taskId: task.id,
    attemptId: attempt.id,
    mediaId,
    mediaSha256,
    archiveRef: requiredText(input.archiveRef, "archiveRef", 500),
    candidateId
  };
  const candidate = {
    id: candidateId,
    taskId: task.id,
    shotId: task.shotId,
    archiveId,
    mediaSha256,
    createdAt: requiredTimestamp(input.at)
  };
  command.next.mediaArchives.push(archive);
  command.next.candidates.push(candidate);
  return finishCommand(command, { idempotent: false, archive, candidate });
}

function setCandidateShortlisted(domain, input = {}) {
  const current = normalizeDomain(domain);
  const candidate = findCandidate(current, input.candidateId);
  assertHuman(input.actorType);
  const included = input.included !== false;
  const latest = latestFact(current.shortlistFacts, "candidateId", candidate.id);
  if (latest?.included === included) return transaction(current, { idempotent: true, shortlisted: included });
  const actorId = requiredId(input.actorId, "actorId");
  const command = beginCommand(current, "generation.shortlist_recorded", input, {
    candidateId: candidate.id,
    included,
    actorId,
    evidence: requiredEvidence(input.evidence)
  });
  if (command.duplicate) return transaction(current, { idempotent: true, shortlisted: included });
  const fact = { candidateId: candidate.id, shotId: candidate.shotId, included, actorId, recordedAt: requiredTimestamp(input.at) };
  command.next.shortlistFacts.push(fact);
  return finishCommand(command, { idempotent: false, shortlisted: included, fact });
}

function selectHumanFinalTake(domain, input = {}) {
  const current = normalizeDomain(domain);
  const candidate = findCandidate(current, input.candidateId);
  assertHuman(input.actorType);
  const shortlist = latestFact(current.shortlistFacts, "candidateId", candidate.id);
  if (!shortlist?.included) throw taskError("final take must first be shortlisted");
  const existing = current.finalTakeFacts.find((fact) => fact.shotId === candidate.shotId);
  if (existing) {
    if (existing.candidateId !== candidate.id) throw taskError("shot already has a different final take", "MANDRAMA_TASK_FINAL_TAKE_CONFLICT");
    return transaction(current, { idempotent: true, finalTake: existing });
  }
  const finalTakeId = requiredId(input.finalTakeId, "finalTakeId");
  if (current.finalTakeFacts.some((fact) => fact.id === finalTakeId)) throw taskError(`final take already exists: ${finalTakeId}`);
  const actorId = requiredId(input.actorId, "actorId");
  const command = beginCommand(current, "generation.final_take_selected", input, {
    candidateId: candidate.id,
    shotId: candidate.shotId,
    actorId,
    evidence: requiredEvidence(input.evidence)
  });
  if (command.duplicate) return transaction(current, { idempotent: true });
  const finalTake = {
    id: finalTakeId,
    candidateId: candidate.id,
    taskId: candidate.taskId,
    shotId: candidate.shotId,
    actorId,
    selectedAt: requiredTimestamp(input.at)
  };
  command.next.finalTakeFacts.push(finalTake);
  return finishCommand(command, { idempotent: false, finalTake });
}

function acceptHumanFinalTake(domain, input = {}) {
  const current = normalizeDomain(domain);
  assertHuman(input.actorType);
  const finalTake = current.finalTakeFacts.find((fact) => fact.id === requiredId(input.finalTakeId, "finalTakeId"));
  if (!finalTake) throw taskError("final take not found");
  const acceptanceId = requiredId(input.acceptanceId, "acceptanceId");
  const observedEndState = requiredObject(input.observedEndState, "observedEndState");
  const observedEndStateSha256 = sha256Canonical(observedEndState);
  const existing = current.acceptanceFacts.find((fact) => fact.finalTakeId === finalTake.id);
  if (existing) {
    if (existing.id !== acceptanceId || existing.observedEndStateSha256 !== observedEndStateSha256) {
      throw taskError("final take acceptance is append-only", "MANDRAMA_TASK_ACCEPTANCE_CONFLICT");
    }
    return transaction(current, { idempotent: true, acceptance: existing });
  }
  if (current.acceptanceFacts.some((fact) => fact.id === acceptanceId)) throw taskError(`acceptance already exists: ${acceptanceId}`);
  const actorId = requiredId(input.actorId, "actorId");
  const task = findTask(current, finalTake.taskId);
  if (task.lifecycleStatus !== "active" || task.executionStatus !== "succeeded") {
    throw taskError("only a successfully executed active task can be accepted");
  }
  const command = beginCommand(current, "generation.final_take_accepted", input, {
    finalTakeId: finalTake.id,
    actorId,
    observedEndStateSha256,
    evidence: requiredEvidence(input.evidence)
  });
  if (command.duplicate) return transaction(current, { idempotent: true });
  const acceptance = {
    id: acceptanceId,
    finalTakeId: finalTake.id,
    candidateId: finalTake.candidateId,
    taskId: finalTake.taskId,
    outcome: "accepted",
    actorId,
    observedEndState: structuredClone(observedEndState),
    observedEndStateSha256,
    acceptedAt: requiredTimestamp(input.at)
  };
  command.next.acceptanceFacts.push(acceptance);
  const nextTask = findTask(command.next, finalTake.taskId);
  nextTask.lifecycleStatus = "accepted";
  nextTask.terminalOutcome = "accepted";
  return finishCommand(command, { idempotent: false, acceptance });
}

function appendContinuityLedgerEntry(domain, input = {}) {
  const current = normalizeDomain(domain);
  const acceptance = current.acceptanceFacts.find((fact) => fact.id === requiredId(input.acceptanceId, "acceptanceId"));
  if (!acceptance) throw taskError("accepted final take is required before continuity can be recorded");
  const entryId = requiredId(input.entryId, "entryId");
  const existing = current.continuityLedger.find((entry) => entry.id === entryId || entry.acceptanceId === acceptance.id);
  const continuity = requiredObject(input.continuity, "continuity");
  const continuitySha256 = sha256Canonical(continuity);
  if (existing) {
    if (existing.continuitySha256 !== continuitySha256) throw taskError("continuity ledger is append-only", "MANDRAMA_TASK_CONTINUITY_CONFLICT");
    return transaction(current, { idempotent: true, entry: existing });
  }
  const command = beginCommand(current, "generation.continuity_appended", input, {
    entryId,
    acceptanceId: acceptance.id,
    continuitySha256
  });
  if (command.duplicate) return transaction(current, { idempotent: true });
  const entry = {
    id: entryId,
    acceptanceId: acceptance.id,
    finalTakeId: acceptance.finalTakeId,
    candidateId: acceptance.candidateId,
    acceptedObservedEndState: structuredClone(acceptance.observedEndState),
    acceptedObservedEndStateSha256: acceptance.observedEndStateSha256,
    continuity: structuredClone(continuity),
    continuitySha256,
    recordedAt: requiredTimestamp(input.at)
  };
  command.next.continuityLedger.push(entry);
  return finishCommand(command, { idempotent: false, entry });
}

function getGenerationTask(domain, taskId) {
  return findTask(normalizeDomain(domain), taskId);
}

function beginCommand(current, type, input, payload) {
  const eventId = requiredId(input.eventId, "eventId");
  const at = requiredTimestamp(input.at);
  const payloadSha256 = sha256Canonical(payload);
  const existing = current.events.find((event) => event.id === eventId);
  if (existing) {
    if (existing.type !== type || existing.payloadSha256 !== payloadSha256) {
      throw taskError("event id was already used for a different command", "MANDRAMA_TASK_IDEMPOTENCY_CONFLICT");
    }
    return { duplicate: true, current };
  }
  return { duplicate: false, current, next: structuredClone(current), event: { id: eventId, type, at, payloadSha256, payload } };
}

function finishCommand(command, result) {
  command.next.revision += 1;
  command.next.events.push({ sequence: command.next.events.length + 1, ...command.event });
  return transaction(deepFreeze(command.next), result);
}

function transaction(state, result) {
  return Object.freeze({ state, result: deepFreeze(structuredClone(result)) });
}

function recordCost(domain, task, value, sourceId) {
  if (value == null) return;
  const cost = requiredObject(value, "cost");
  const amount = Number(cost.amount);
  if (!Number.isFinite(amount) || amount < 0) throw taskError("cost amount must be non-negative");
  if (amount === 0) return;
  if (task.submission.costMode !== "paid" || !task.submission.costAuthorizationId) {
    throw taskError("cost cannot be recorded without paid authorization", "MANDRAMA_TASK_COST_UNAUTHORIZED");
  }
  const receiptId = requiredId(cost.receiptId, "cost.receiptId");
  const existing = domain.costs.find((item) => item.receiptId === receiptId);
  const normalized = {
    receiptId,
    taskId: task.id,
    sourceId,
    amount,
    currency: requiredText(cost.currency, "cost.currency", 12).toUpperCase(),
    authorizationId: task.submission.costAuthorizationId
  };
  if (existing) {
    const existingEconomicFact = { ...existing };
    const normalizedEconomicFact = { ...normalized };
    delete existingEconomicFact.sourceId;
    delete normalizedEconomicFact.sourceId;
    if (sha256Canonical(existingEconomicFact) !== sha256Canonical(normalizedEconomicFact)) {
      throw taskError("cost receipt conflict");
    }
    return;
  }
  domain.costs.push(normalized);
}

function normalizeMedia(value) {
  const media = requiredObject(value, "media");
  return {
    id: requiredId(media.id, "media.id"),
    sha256: requiredSha256(media.sha256, "media.sha256"),
    sourceRef: requiredText(media.sourceRef, "media.sourceRef", 500)
  };
}

function normalizeDomain(value) {
  const domain = value == null ? createFusionTaskDomain() : requiredObject(value, "domain");
  if (domain.schemaVersion !== FUSION_TASK_SCHEMA_VERSION) throw taskError("unsupported fusion task schema version");
  for (const key of [
    "tasks", "callbacks", "mediaArchives", "candidates", "shortlistFacts", "finalTakeFacts",
    "acceptanceFacts", "continuityLedger", "costs", "events"
  ]) {
    if (!Array.isArray(domain[key])) throw taskError(`domain.${key} must be an array`);
  }
  return domain;
}

function findTask(domain, taskId) {
  const id = requiredId(taskId, "taskId");
  const task = domain.tasks.find((item) => item.id === id);
  if (!task) throw taskError(`task not found: ${id}`);
  return task;
}

function findAttempt(task, attemptId) {
  const id = requiredId(attemptId, "attemptId");
  const attempt = task.attempts.find((item) => item.id === id);
  if (!attempt) throw taskError(`attempt not found: ${id}`);
  return attempt;
}

function findCandidate(domain, candidateId) {
  const id = requiredId(candidateId, "candidateId");
  const candidate = domain.candidates.find((item) => item.id === id);
  if (!candidate) throw taskError(`candidate not found: ${id}`);
  return candidate;
}

function latestFact(facts, key, value) {
  return [...facts].reverse().find((fact) => fact[key] === value) || null;
}

function assertLease(attempt, leaseId, now) {
  if (!attempt.lease || attempt.lease.id !== requiredId(leaseId, "leaseId")) {
    throw taskError("valid execution lease is required", "MANDRAMA_TASK_LEASE_INVALID");
  }
  if (timestampMs(attempt.lease.expiresAt, "attempt.lease.expiresAt") <= timestampMs(now, "now")) {
    throw taskError("execution lease has expired", "MANDRAMA_TASK_LEASE_EXPIRED");
  }
}

function assertHuman(actorType) {
  if (actorType !== "human") throw taskError("this decision requires a human actor", "MANDRAMA_TASK_HUMAN_DECISION_REQUIRED");
}

function requiredEvidence(value) {
  if (!Array.isArray(value)) throw taskError("evidence must be an array");
  const evidence = [...new Set(value.map((item) => optionalText(item)).filter(Boolean))];
  if (!evidence.length) throw taskError("evidence is required");
  return evidence;
}

function requiredSha256(value, label) {
  const normalized = optionalText(value).toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) throw taskError(`${label} must be SHA-256`);
  return normalized;
}

function requiredTimestamp(value) {
  timestampMs(value, "timestamp");
  return value;
}

function timestampMs(value, label) {
  const number = typeof value === "number" ? value : Date.parse(String(value || ""));
  if (!Number.isFinite(number)) throw taskError(`${label} is invalid`);
  return number;
}

function requiredObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw taskError(`${label} must be an object`);
  return value;
}

function requiredId(value, label) {
  const normalized = optionalText(value);
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(normalized)) throw taskError(`${label} is invalid`);
  return normalized;
}

function requiredText(value, label, maxLength) {
  const normalized = optionalText(value);
  if (!normalized) throw taskError(`${label} is required`);
  return normalized.slice(0, maxLength);
}

function optionalText(value) {
  return String(value ?? "").trim();
}

function requiredEnum(value, allowed, label) {
  const normalized = optionalText(value);
  if (!allowed.includes(normalized)) throw taskError(`${label} is invalid`);
  return normalized;
}

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw taskError(`${label} must be a positive integer`);
  return number;
}

function nonNegativeInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw taskError(`${label} must be a non-negative integer`);
  return number;
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  Object.values(value).forEach(deepFreeze);
  return value;
}

function taskError(message, code = "MANDRAMA_FUSION_TASK_INVALID") {
  const error = new Error(message);
  error.code = code;
  return error;
}

export {
  CALLBACK_STATUSES,
  EXECUTION_STATUSES,
  FUSION_TASK_SCHEMA_VERSION,
  GENERATION_KINDS,
  acceptHumanFinalTake,
  acquireExecutionLease,
  appendContinuityLedgerEntry,
  archiveSuccessfulMedia,
  cancelGenerationTask,
  checkpointExecutionAttempt,
  createFusionTaskDomain,
  getGenerationTask,
  planGenerationTaskRecovery,
  planGenerationTaskWait,
  reconcileExecutionAttempt,
  recordExecutionCallback,
  selectHumanFinalTake,
  setCandidateShortlisted,
  startExecutionAttempt,
  submitGenerationTask
};
