import path from "node:path";
import { sha256Canonical } from "../fusion-contracts.js";

const GENERATION_MODES = Object.freeze(["T2I", "I2I", "T2V", "I2V", "R2V", "V2V"]);
const GENRES = Object.freeze(["advertising", "music", "horror", "animation", "action", "comedy", "documentary", "fashion", "scifi"]);

function createCreativeInterview(input = {}) {
  const short = input.short === true;
  const questions = short
    ? ["What must the audience feel?", "What changes by the end?", "What must remain visually fixed?"]
    : ["dramatic_function", "turn", "point_of_view", "power_shift", "subtext"];
  return hashed({
    schemaVersion: 1, kind: "creative_interview", short, questions: Object.freeze(questions),
    answers: Object.freeze(questions.map((question) => ({ question, answer: requiredText(input.answers?.[question], `answers.${question}`, 2_000) }))),
    complete: true
  });
}

function compileCreativePrompt(input = {}) {
  const mode = requiredEnum(input.mode, GENERATION_MODES, "mode");
  const allocations = plainObject(input.allocations, "allocations");
  const dimensions = ["identity", "composition", "motion", "style", "audio"];
  const normalizedAllocation = Object.fromEntries(dimensions.map((key) => [key, boundedInteger(allocations[key] || 0, 0, 100, `allocations.${key}`)]));
  if (Object.values(normalizedAllocation).reduce((sum, value) => sum + value, 0) !== 100) throw error("fidelity allocation must total 100");
  const layers = [
    requiredText(input.subject, "subject", 2_000),
    requiredText(input.action, "action", 2_000),
    requiredText(input.camera, "camera", 1_000),
    requiredText(input.lighting, "lighting", 1_000),
    requiredText(input.endpoint, "endpoint", 1_000),
    ...uniqueStrings(input.audio)
  ];
  const full = layers.join(". ");
  const compact = [layers[0], layers[1], layers[4]].join("; ");
  return hashed({
    schemaVersion: 1, kind: "creative_prompt", mode,
    modelMechanics: Object.freeze({ sourceCarriesState: mode !== "T2V", surfaceCapabilityCheck: ["I2I", "V2V"].includes(mode) }),
    allocations: Object.freeze(normalizedAllocation), full, compact,
    motion: Object.freeze({ physics: requiredText(input.motionPhysics, "motionPhysics", 1_000), endpoint: layers[4] }),
    genreRecipe: requiredEnum(input.genreRecipe, GENRES, "genreRecipe"),
    providerNeutral: true
  });
}

function createTreatmentPackage(input = {}) {
  if (!Array.isArray(input.shots) || !input.shots.length) throw error("shots are required");
  const shots = input.shots.map((shot, index) => Object.freeze({
    shotId: id(shot?.shotId, `shots[${index}].shotId`), purpose: requiredText(shot?.purpose, `shots[${index}].purpose`, 1_000),
    coverage: Object.freeze(uniqueStrings(shot?.coverage)), continuityIn: requiredText(shot?.continuityIn, `shots[${index}].continuityIn`, 1_000),
    continuityOut: requiredText(shot?.continuityOut, `shots[${index}].continuityOut`, 1_000)
  }));
  return hashed({ schemaVersion: 1, kind: "treatment_package", treatment: requiredText(input.treatment, "treatment", 20_000), shots, continuityLedger: Object.freeze(shots.map((shot) => ({ shotId: shot.shotId, in: shot.continuityIn, out: shot.continuityOut }))) });
}

function createClientDistribution(input = {}) {
  const clients = uniqueStrings(input.clients);
  if (!clients.length) throw error("at least one client is required");
  return hashed({ schemaVersion: 1, kind: "skill_distribution", skillId: id(input.skillId, "skillId"), version: requiredText(input.version, "version", 80), clients: Object.freeze(clients), filesSha256: requiredSha(input.filesSha256, "filesSha256"), installMode: "managed_read_only", shellExecutionAllowed: false });
}

function createWorkspaceBoundary(input = {}) {
  const workspace = requiredEnum(input.workspace, ["studio", "playground"], "workspace");
  return hashed({ schemaVersion: 1, kind: "workspace_boundary", workspace, mayWriteAuthoritativeGraphs: workspace === "studio", candidateOnly: workspace === "playground", requiresPromotion: workspace === "playground" });
}

function transitionAssetLibrary(input = {}) {
  const action = requiredEnum(input.action, ["promote", "reuse", "fork", "delete_request", "reconcile"], "action");
  const references = uniqueStrings(input.references);
  if (action === "delete_request" && references.length) throw error("asset deletion is blocked while references exist");
  if (action === "reconcile" && !["merge", "replace", "fork", "ignore"].includes(input.decision)) throw error("asset reconcile decision is required");
  return hashed({ schemaVersion: 1, kind: "asset_library_transition", assetId: id(input.assetId, "assetId"), action, references: Object.freeze(references), targetScope: requiredEnum(input.targetScope || "episode", ["global", "series", "episode", "shot"], "targetScope"), decision: input.decision || null, evidence: evidence(input.evidence) });
}

function createRichAsset(input = {}) {
  const type = requiredEnum(input.type, ["character", "scene", "prop"], "type");
  const variants = (input.variants || []).map((variant, index) => Object.freeze({
    id: id(variant?.id, `variants[${index}].id`), mediaType: requiredEnum(variant?.mediaType, ["image", "video", "audio"], `variants[${index}].mediaType`),
    source: requiredEnum(variant?.source, ["generated", "upload"], `variants[${index}].source`), createdAt: timestamp(variant?.createdAt, `variants[${index}].createdAt`),
    selected: variant?.selected === true, favorite: variant?.favorite === true, locked: variant?.locked === true
  }));
  const selectedCount = variants.filter((variant) => variant.selected).length;
  if (selectedCount > 1) throw error("only one asset variant may be selected");
  return hashed({
    schemaVersion: 1, kind: "rich_asset", assetId: id(input.assetId, "assetId"), type,
    attributes: Object.freeze(structuredClone(plainObject(input.attributes, "attributes"))),
    masterReference: input.masterReference == null ? null : Object.freeze({ sha256: requiredSha(input.masterReference.sha256, "masterReference.sha256"), legacyThreeViewCompatible: input.masterReference.legacyThreeViewCompatible === true }),
    media: Object.freeze((input.media || []).map((item) => Object.freeze({ kind: requiredEnum(item.kind, ["image", "video", "audio", "sfx", "bgm"], "media.kind"), sha256: requiredSha(item.sha256, "media.sha256") }))),
    variants: Object.freeze(variants), maxVariants: boundedInteger(input.maxVariants || 12, 1, 100, "maxVariants")
  });
}

function editStoryboard(input = {}) {
  const action = requiredEnum(input.action, ["add", "delete", "copy", "reorder", "lock", "polish_one", "polish_batch"], "action");
  const frames = (input.frames || []).map((frame, index) => Object.freeze({ ...structuredClone(frame), id: id(frame?.id, `frames[${index}].id`), order: positiveInt(frame?.order, `frames[${index}].order`) }));
  if (["delete", "copy", "lock", "polish_one"].includes(action) && !frames.some((frame) => frame.id === input.frameId)) throw error("target frame is missing");
  return hashed({ schemaVersion: 1, kind: "storyboard_edit", action, frames: Object.freeze(frames.sort((a, b) => a.order - b.order)), targetFrameId: input.frameId || null, locked: action === "lock", immutablePreviousRevision: requiredSha(input.previousRevisionSha256, "previousRevisionSha256") });
}

function createCanvasComposition(input = {}) {
  const nodes = (input.nodes || []).map((node, index) => Object.freeze({ id: id(node?.id, `nodes[${index}].id`), x: finite(node?.x, "x"), y: finite(node?.y, "y"), z: finite(node?.z || 0, "z"), rotation: finite(node?.rotation || 0, "rotation"), scale: boundedNumber(node?.scale || 1, 0.01, 100, "scale") }));
  return hashed({ schemaVersion: 1, kind: "creative_canvas", camera: Object.freeze(structuredClone(plainObject(input.camera, "camera"))), nodes: Object.freeze(nodes), format: "threejs_scene_graph" });
}

function routeShotGeneration(input = {}) {
  const strategy = requiredEnum(input.strategy, ["direct_r2v", "t2i_then_i2v"], "strategy");
  if (strategy === "direct_r2v" && !input.referenceVideoSha256) throw error("direct R2V requires a reference video");
  if (strategy === "t2i_then_i2v" && !input.firstFrameSha256) throw error("T2I to I2V requires a first frame");
  return hashed({ schemaVersion: 1, kind: "shot_generation_route", shotId: id(input.shotId, "shotId"), strategy, mode: strategy === "direct_r2v" ? "R2V" : "I2V", referenceVideoSha256: input.referenceVideoSha256 ? requiredSha(input.referenceVideoSha256, "referenceVideoSha256") : null, firstFrameSha256: input.firstFrameSha256 ? requiredSha(input.firstFrameSha256, "firstFrameSha256") : null, extractedLastFrameSha256: input.extractedLastFrameSha256 ? requiredSha(input.extractedLastFrameSha256, "extractedLastFrameSha256") : null, providerCallsAllowed: false });
}

function createProviderTaskRecord(input = {}) {
  return hashed({ schemaVersion: 1, kind: "provider_task_record", taskId: id(input.taskId, "taskId"), providerTaskId: id(input.providerTaskId, "providerTaskId"), requestId: id(input.requestId, "requestId"), workspace: requiredEnum(input.workspace, ["studio", "playground"], "workspace"), status: requiredEnum(input.status, ["pending", "processing", "completed", "failed", "cancelled"], "status"), createdAt: timestamp(input.createdAt, "createdAt") });
}

function createPlaygroundBatch(input = {}) {
  const jobs = (input.jobs || []).map((job, index) => Object.freeze({ id: id(job?.id, `jobs[${index}].id`), mode: requiredEnum(job?.mode, GENERATION_MODES, `jobs[${index}].mode`), templateId: job?.templateId == null ? null : id(job.templateId, "templateId"), retryOf: job?.retryOf == null ? null : id(job.retryOf, "retryOf"), favorite: job?.favorite === true }));
  return hashed({ schemaVersion: 1, kind: "playground_batch", jobs: Object.freeze(jobs), concurrency: boundedInteger(input.concurrency || 1, 1, 8, "concurrency"), candidateOnly: true, historyRetained: true, paidExecutionAuthorized: false });
}

function prepareImageGeneration(input = {}) {
  const role = requiredEnum(input.frameRole, ["first", "key", "last"], "frameRole");
  const roleGuidance = { first: "unfinished_opening_state", key: "peak_action_state", last: "continuity_handoff_state" }[role];
  const guidance = uniqueStrings(input.guidance).slice(0, boundedInteger(input.guidanceLimit || 4, 1, 12, "guidanceLimit"));
  return hashed({ schemaVersion: 1, kind: "image_generation_preparation", entityId: id(input.entityId, "entityId"), frameRole: role, roleGuidance, prompt: requiredText(input.prompt, "prompt", 12_000), guidance: Object.freeze(guidance), debugContext: Object.freeze({ selected: guidance, reason: requiredText(input.guidanceReason, "guidanceReason", 2_000) }), spec: deriveMediaSpec(input.spec), providerCallsAllowed: false });
}

function evaluateImageQuality(input = {}) {
  const prompt = requiredText(input.prompt, "prompt", 12_000);
  const outputDescription = requiredText(input.outputDescription, "outputDescription", 12_000);
  const blockers = [];
  if (outputDescription.includes(prompt.slice(0, Math.min(30, prompt.length)))) blockers.push("model_echo");
  if (/image\s*\d+|图\s*\d+/iu.test(outputDescription)) blockers.push("image_number_pollution");
  if (input.mainSubjectPresent !== true) blockers.push("main_subject_missing");
  if (input.isContentDescription === true) blockers.push("content_description_instead_of_image");
  return hashed({ schemaVersion: 1, kind: "image_quality_gate", passed: blockers.length === 0, blockers: Object.freeze(blockers), correctionAllowed: blockers.length > 0 && Number(input.attempt || 1) === 1, maxCorrections: 1 });
}

function deriveMediaSpec(input = {}) {
  const aspectRatio = requiredEnum(input.aspectRatio, ["16:9", "9:16", "1:1", "4:3"], "aspectRatio");
  const quality = requiredEnum(input.quality || "standard", ["draft", "standard", "high"], "quality");
  const map = { "16:9": "1792x1024", "9:16": "1024x1792", "1:1": "1024x1024", "4:3": "1365x1024" };
  return Object.freeze({ aspectRatio, quality, imageSize: map[aspectRatio], videoRatio: aspectRatio, format: requiredEnum(input.format || "png", ["png", "jpeg", "webp"], "format"), views: Object.freeze(uniqueStrings(input.views)), primaryView: requiredText(input.primaryView || "front", "primaryView", 80) });
}

function createGenerationTaskLink(input = {}) {
  return hashed({ schemaVersion: 1, kind: "generation_task_link", taskId: id(input.taskId, "taskId"), entityType: requiredEnum(input.entityType, ["asset", "shot", "frame", "file"], "entityType"), entityId: id(input.entityId, "entityId"), fileId: input.fileId == null ? null : id(input.fileId, "fileId"), status: requiredEnum(input.status, ["todo", "accepted", "rejected"], "status"), evidence: evidence(input.evidence) });
}

function buildTaskCenterView(input = {}) {
  const now = Date.parse(timestamp(input.now, "now"));
  const tasks = (input.tasks || []).map((task, index) => Object.freeze({ ...structuredClone(task), id: id(task?.id, `tasks[${index}].id`), durationMs: Math.max(0, now - Date.parse(timestamp(task?.createdAt, "createdAt"))), sourceRoute: requiredText(task?.sourceRoute, "sourceRoute", 1_000), contextHighlight: requiredText(task?.contextHighlight, "contextHighlight", 1_000) }));
  const status = input.status == null ? null : requiredEnum(input.status, ["pending", "processing", "completed", "failed", "cancelled"], "status");
  return Object.freeze(tasks.filter((task) => !status || task.status === status));
}

function createApiEnvelope(input = {}) {
  return hashed({ schemaVersion: 1, kind: "api_envelope", apiVersion: requiredText(input.apiVersion, "apiVersion", 80), cacheKey: requiredSha(input.cacheKey, "cacheKey"), generatedClientVersion: requiredText(input.generatedClientVersion, "generatedClientVersion", 80), ok: input.ok === true, data: structuredClone(input.data ?? null), error: input.ok === true ? null : requiredText(input.error, "error", 2_000) });
}

function hashed(value) { return deepFreeze({ ...value, sha256: sha256Canonical(value) }); }
function plainObject(value, label) { if (!value || typeof value !== "object" || Array.isArray(value)) throw error(`${label} must be an object`); return value; }
function id(value, label) { const text = String(value || "").trim(); if (!/^[A-Za-z0-9._:-]{1,160}$/u.test(text)) throw error(`${label} is invalid`); return text; }
function requiredText(value, label, max) { const text = String(value || "").trim(); if (!text || text.length > max) throw error(`${label} is invalid`); return text; }
function requiredEnum(value, allowed, label) { const text = String(value || "").trim(); if (!allowed.includes(text)) throw error(`${label} is invalid`); return text; }
function requiredSha(value, label) { const text = String(value || "").trim().toLowerCase(); if (!/^[a-f0-9]{64}$/u.test(text)) throw error(`${label} must be SHA-256`); return text; }
function evidence(value) { const items = uniqueStrings(value); if (!items.length) throw error("evidence is required"); return Object.freeze(items); }
function uniqueStrings(value) { if (value == null) return []; if (!Array.isArray(value)) throw error("expected an array"); return [...new Set(value.map((item) => String(item || "").trim()).filter(Boolean))]; }
function positiveInt(value, label) { const number = Number(value); if (!Number.isSafeInteger(number) || number < 1) throw error(`${label} must be positive`); return number; }
function boundedInteger(value, min, max, label) { const number = Number(value); if (!Number.isSafeInteger(number) || number < min || number > max) throw error(`${label} must be from ${min} to ${max}`); return number; }
function boundedNumber(value, min, max, label) { const number = Number(value); if (!Number.isFinite(number) || number < min || number > max) throw error(`${label} must be from ${min} to ${max}`); return number; }
function finite(value, label) { const number = Number(value); if (!Number.isFinite(number)) throw error(`${label} must be finite`); return number; }
function timestamp(value, label) { const date = new Date(value); if (!Number.isFinite(date.getTime())) throw error(`${label} is invalid`); return date.toISOString(); }
function deepFreeze(value) { if (!value || typeof value !== "object" || Object.isFrozen(value)) return value; Object.freeze(value); Object.values(value).forEach(deepFreeze); return value; }
function error(message) { const item = new Error(message); item.code = "MANDRAMA_CREATIVE_PRODUCTION_INVALID"; return item; }

export {
  GENERATION_MODES, GENRES, buildTaskCenterView, compileCreativePrompt, createApiEnvelope, createCanvasComposition,
  createClientDistribution, createCreativeInterview, createGenerationTaskLink, createPlaygroundBatch, createProviderTaskRecord,
  createRichAsset, createTreatmentPackage, createWorkspaceBoundary, deriveMediaSpec, editStoryboard, evaluateImageQuality,
  prepareImageGeneration, routeShotGeneration, transitionAssetLibrary
};
