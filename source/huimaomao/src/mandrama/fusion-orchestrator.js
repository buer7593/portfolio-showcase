import { createMandramaGraphNode, sha256Canonical } from "./fusion-contracts.js";
import {
  buildPromptSnapshot,
  buildSubmissionPayload,
  normalizeShotPlan
} from "./vendor-adapters/jellyfish-domain-adapter.js";
import { createLumenxShotContract } from "./vendor-adapters/lumenx-domain-adapter.js";
import {
  compileSeedancePrompt,
  routeSeedanceInput
} from "./vendor-adapters/seedance-rule-adapter.js";
import {
  chunkSourceText,
  createPlanningToolContract,
  planningSourceDecision
} from "./vendor-adapters/vimax-planning-adapter.js";

function prepareMandramaPlanningIntake(input = {}) {
  const source = requiredObject(input.source, "source");
  const sourceText = requiredText(source.text, "source.text", 20_000_000);
  const chunks = chunkSourceText(sourceText, input.chunking);
  const sourceIdentity = Object.freeze({
    sourceId: requiredId(source.id, "source.id"),
    sourceRevision: positiveInteger(source.revision, "source.revision"),
    sourceSha256: chunks.sourceSha256,
    mode: requiredEnum(input.mode, ["idea", "script", "novel"], "mode")
  });
  const sessionDecision = planningSourceDecision(input.session, sourceIdentity);
  const tool = input.mode === "novel" ? "novel" : "narrative";
  const toolContract = createPlanningToolContract({
    tool,
    projectId: input.projectId,
    sessionId: input.sessionId,
    sourceRevision: sourceIdentity.sourceRevision,
    sourceSha256: sourceIdentity.sourceSha256
  });
  return Object.freeze({
    source: sourceIdentity,
    chunks,
    sessionDecision,
    toolContract,
    executionPolicy: Object.freeze({
      providerCallsAllowed: false,
      paidExecutionAuthorized: false,
      authoritativePersistence: "huimaomao_database"
    })
  });
}

function compileMandramaShot(input = {}) {
  const projectId = requiredId(input.projectId, "projectId");
  const productionRevision = positiveInteger(input.productionRevision, "productionRevision");
  const generationRoute = routeSeedanceInput(input.generationInput);
  if (generationRoute.requiresSurfaceCapabilityCheck) {
    assertSurfaceCapability(input.surfaceCapabilityEvidence, generationRoute.generationMode, input.now);
  }
  const lumenxContract = createLumenxShotContract({
    frame: input.frame,
    characters: input.characters,
    scenes: input.scenes
  });
  const jellyfishPlan = normalizeShotPlan({
    shotId: lumenxContract.id,
    excerpt: input.shotPlan?.excerpt || lumenxContract.visualDescription,
    shotSize: input.shotPlan?.shotSize,
    cameraAngle: input.shotPlan?.cameraAngle,
    cameraMovement: input.shotPlan?.cameraMovement,
    durationSeconds: lumenxContract.durationSeconds,
    actionBeats: input.shotPlan?.actionBeats,
    frames: input.shotPlan?.frames,
    continuity: input.shotPlan?.continuity
  });
  const seedanceCompilation = compileSeedancePrompt(input.seedanceBundle, {
    clip: input.seedanceClip,
    references: input.references,
    sequenceRelation: generationRoute.sequenceRelation,
    openingStateSource: generationRoute.openingStateSource,
    openingState: input.openingState,
    currentClipAction: input.currentClipAction,
    endpoint: input.endpoint,
    motion: input.promptLayers?.motion,
    camera: input.promptLayers?.camera,
    lighting: input.promptLayers?.lighting,
    environment: input.promptLayers?.environment,
    style: input.promptLayers?.style,
    audio: input.promptLayers?.audio,
    constraints: input.promptLayers?.constraints,
    feltIntentCarriers: input.promptLayers?.feltIntentCarriers,
    promptVersion: input.promptVersion
  });
  const context = Object.freeze({
    generationRoute,
    seedancePromptSpec: seedanceCompilation.promptSpec,
    sourceRevisions: normalizeRevisionMap(input.sourceRevisions),
    assetRevisionIds: uniqueIds(input.assetRevisionIds, "assetRevisionIds")
  });
  const derivedPrompt = [
    seedanceCompilation.promptSpec.natural_language_prompt,
    `Generation language contract: ${lumenxContract.imagePromptEn}`
  ].join(" ");
  const snapshot = buildPromptSnapshot({
    base: { lumenxContract, jellyfishPlan },
    context,
    contextRevision: productionRevision,
    derived: {
      prompt: derivedPrompt,
      negativePrompt: input.negativePrompt,
      guidance: seedanceCompilation.layers.map((layer) => layer.name),
      frameRole: input.frameRole
    }
  });
  const submission = buildSubmissionPayload(snapshot, {
    projectId,
    shotId: lumenxContract.id,
    generationKind: "video",
    currentContext: { context, contextRevision: productionRevision }
  });
  const graphNode = createMandramaGraphNode({
    graph: "production",
    entityType: "shot",
    entityId: lumenxContract.id,
    revision: productionRevision,
    payload: {
      lumenxContract,
      jellyfishPlan,
      generationRoute,
      promptSnapshotSha256: snapshot.derivedSha256,
      submissionIdempotencyKey: submission.idempotencyKey,
      providerSelection: "deferred_to_generation_gateway",
      paidExecutionAuthorized: false
    }
  });
  return Object.freeze({
    generationRoute,
    lumenxContract,
    jellyfishPlan,
    seedanceCompilation,
    snapshot,
    submission,
    graphNode,
    storyboardDraft:Object.freeze({id:lumenxContract.id,framing:jellyfishPlan.shotSize,camera:[jellyfishPlan.cameraAngle,jellyfishPlan.cameraMovement].join(' · '),composition:lumenxContract.visualDescription,action:jellyfishPlan.excerpt,durationSeconds:lumenxContract.durationSeconds,imagePrompt:lumenxContract.referencedGenerationPrompt,videoPrompt:derivedPrompt}),
    handoff:Object.freeze({tool:'mandrama.storyboard.update',patchMode:'merge',expectedRevision:productionRevision,requiresOwnerConfirmation:true,preserveUnrelatedShots:true,preserveExistingAssetIds:true}),
    executionPolicy: Object.freeze({
      providerSelection: "deferred_to_generation_gateway",
      providerCallsAllowed: false,
      paidExecutionAuthorized: false
    }),
    sha256: sha256Canonical({ graphNode, submission, executionPolicy: "fail_closed" })
  });
}

function assertSurfaceCapability(value, mode, now = Date.now()) {
  const evidence = requiredObject(value, "surfaceCapabilityEvidence");
  if (evidence.mode !== mode || evidence.supported !== true) {
    throw orchestratorError(`surface capability ${mode} is not confirmed`);
  }
  const observedAt = Date.parse(requiredText(evidence.observedAt, "surfaceCapabilityEvidence.observedAt", 80));
  const expiresAt = Date.parse(requiredText(evidence.expiresAt, "surfaceCapabilityEvidence.expiresAt", 80));
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(observedAt) || !Number.isFinite(expiresAt) || !Number.isFinite(nowMs)
      || observedAt > nowMs + 300_000 || expiresAt <= nowMs || expiresAt <= observedAt) {
    throw orchestratorError(`surface capability ${mode} evidence is stale`);
  }
}

function normalizeRevisionMap(value) {
  const input = requiredObject(value, "sourceRevisions");
  const output = {};
  for (const [key, revision] of Object.entries(input)) {
    output[requiredId(key, "sourceRevisions key")] = positiveInteger(revision, `sourceRevisions.${key}`);
  }
  if (!Object.keys(output).length) throw orchestratorError("sourceRevisions cannot be empty");
  return Object.freeze(output);
}

function uniqueIds(value, label) {
  if (!Array.isArray(value) || !value.length) throw orchestratorError(`${label} must be a non-empty array`);
  return Object.freeze([...new Set(value.map((item) => requiredId(item, label)))]);
}

function requiredObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw orchestratorError(`${label} must be an object`);
  return value;
}

function requiredId(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(normalized)) throw orchestratorError(`${label} is invalid`);
  return normalized;
}

function requiredText(value, label, maxLength) {
  const normalized = String(value || "").trim();
  if (!normalized) throw orchestratorError(`${label} is required`);
  if (normalized.length > maxLength) throw orchestratorError(`${label} exceeds ${maxLength} characters`);
  return normalized;
}

function requiredEnum(value, allowed, label) {
  const normalized = String(value || "").trim();
  if (!allowed.includes(normalized)) throw orchestratorError(`${label} is invalid`);
  return normalized;
}

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw orchestratorError(`${label} must be a positive integer`);
  return number;
}

function orchestratorError(message) {
  const error = new Error(message);
  error.code = "MANDRAMA_FUSION_ORCHESTRATOR_INVALID";
  return error;
}

export { compileMandramaShot, prepareMandramaPlanningIntake };
