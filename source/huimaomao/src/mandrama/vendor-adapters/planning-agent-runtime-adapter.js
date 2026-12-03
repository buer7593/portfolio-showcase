import path from "node:path";
import { sha256Canonical } from "../fusion-contracts.js";

const AGENT_ROLES = Object.freeze([
  "global_information_planner", "novel_compressor", "event_extractor", "scene_extractor",
  "character_extractor", "screenwriter", "storyboard_artist", "reference_image_selector", "camera_image_generator"
]);
const RENDER_STATUSES = Object.freeze(["pending", "planning", "frames", "videos", "assembling", "completed", "failed", "cancelled"]);

function createNarrativePlanningBundle(input = {}) {
  const sourceFragments = (input.sourceFragments || []).map((fragment, index) => Object.freeze({
    id: id(fragment?.id, `sourceFragments[${index}].id`),
    text: text(fragment?.text, `sourceFragments[${index}].text`, 20_000),
    sha256: sha256Canonical(fragment?.text)
  }));
  if (!sourceFragments.length) throw runtimeError("source fragments are required");
  const events = (input.events || []).map((event, index) => Object.freeze({
    id: id(event?.id, `events[${index}].id`),
    summary: text(event?.summary, `events[${index}].summary`, 2_000),
    fragmentIds: Object.freeze(ids(event?.fragmentIds, `events[${index}].fragmentIds`)),
    sceneIds: Object.freeze(ids(event?.sceneIds || [], `events[${index}].sceneIds`)),
    characterIds: Object.freeze(ids(event?.characterIds || [], `events[${index}].characterIds`))
  }));
  const knownFragments = new Set(sourceFragments.map((fragment) => fragment.id));
  for (const event of events) for (const fragmentId of event.fragmentIds) if (!knownFragments.has(fragmentId)) throw runtimeError(`event references unknown fragment ${fragmentId}`);
  return hashed({
    schemaVersion: 1,
    kind: "narrative_planning_bundle",
    projectId: id(input.projectId, "projectId"),
    sourceFragments,
    compressedNarrative: text(input.compressedNarrative, "compressedNarrative", 30_000),
    globalInformation: Object.freeze(structuredClone(object(input.globalInformation, "globalInformation"))),
    events,
    scenes: Object.freeze(normalizedEntities(input.scenes, "scenes")),
    characters: Object.freeze(normalizedEntities(input.characters, "characters")),
    script: Object.freeze(structuredClone(object(input.script, "script"))),
    storyboard: Object.freeze(structuredClone(object(input.storyboard, "storyboard"))),
    candidateOnly: true,
    outputGraph: "adaptation"
  });
}

function createPlanningAgentContract(input = {}) {
  const role = requiredEnum(input.role, AGENT_ROLES, "role");
  return hashed({
    schemaVersion: 1,
    kind: "planning_agent_contract",
    role,
    projectId: id(input.projectId, "projectId"),
    sourceRevision: positiveInt(input.sourceRevision, "sourceRevision"),
    inputSha256: requiredSha(input.inputSha256, "inputSha256"),
    requiredOutputs: Object.freeze(uniqueStrings(input.requiredOutputs)),
    allowedGraph: role === "camera_image_generator" ? "production" : "adaptation",
    tools: Object.freeze(uniqueStrings(input.tools)),
    shellAllowed: false,
    providerCallsAllowed: false,
    maxTurns: boundedInt(input.maxTurns || 50, 1, 50, "maxTurns")
  });
}

function selectReferenceImage(input = {}) {
  if (!Array.isArray(input.candidates) || !input.candidates.length) throw runtimeError("reference candidates are required");
  const weights = { identity: 0.4, pose: 0.2, view: 0.15, quality: 0.15, continuity: 0.1 };
  const ranked = input.candidates.map((candidate, index) => {
    const scores = Object.fromEntries(Object.keys(weights).map((key) => [key, boundedNumber(candidate?.scores?.[key] || 0, 0, 1, `candidates[${index}].scores.${key}`)]));
    const total = Object.entries(weights).reduce((sum, [key, weight]) => sum + scores[key] * weight, 0);
    return Object.freeze({ id: id(candidate?.id, `candidates[${index}].id`), sha256: requiredSha(candidate?.sha256, `candidates[${index}].sha256`), scores: Object.freeze(scores), total });
  }).sort((left, right) => right.total - left.total);
  return hashed({ schemaVersion: 1, kind: "reference_selection", selected: ranked[0], ranked: Object.freeze(ranked), explainable: true });
}

function createCameraFrameRequest(input = {}) {
  const parentCameraId = input.parentCameraId == null ? null : id(input.parentCameraId, "parentCameraId");
  const magnitude = requiredEnum(input.changeMagnitude || "medium", ["small", "medium", "large"], "changeMagnitude");
  return hashed({
    schemaVersion: 1, kind: "camera_frame_request", shotId: id(input.shotId, "shotId"), cameraId: id(input.cameraId, "cameraId"), parentCameraId,
    frameRole: requiredEnum(input.frameRole, ["first", "last", "reference"], "frameRole"), changeMagnitude: magnitude,
    referenceImageIds: Object.freeze(ids(input.referenceImageIds, "referenceImageIds")),
    transitionVideoRequired: parentCameraId != null && magnitude !== "small",
    extractNewCameraImage: parentCameraId != null,
    providerCallsAllowed: false
  });
}

function validateProductionInterfaces(input = {}) {
  const requiredCollections = ["characters", "environments", "events", "scenes", "shots", "cameras", "frames", "images", "videos"];
  const collections = {};
  for (const key of requiredCollections) collections[key] = normalizedEntities(input[key], key);
  const allIds = new Set(Object.values(collections).flat().map((item) => item.id));
  const dangling = [];
  for (const [key, items] of Object.entries(collections)) {
    for (const item of items) for (const reference of item.references) if (!allIds.has(reference)) dangling.push(`${key}:${item.id}->${reference}`);
  }
  return hashed({ schemaVersion: 1, kind: "production_interfaces", collections: Object.freeze(Object.fromEntries(Object.entries(collections).map(([key, items]) => [key, Object.freeze(items)]))), valid: dangling.length === 0, dangling: Object.freeze(dangling) });
}

function appendRenderEvent(state = {}, input = {}) {
  const previousEvents = Array.isArray(state.events) ? state.events : [];
  const revision = nonNegativeInt(state.revision || 0, "revision");
  if (previousEvents.length !== revision) throw runtimeError("render event revision does not match event count");
  const previousStatus = state.status || "pending";
  const status = requiredEnum(input.status, RENDER_STATUSES, "status");
  if (["completed", "failed", "cancelled"].includes(previousStatus)) throw runtimeError("terminal render status is immutable");
  const event = Object.freeze({ sequence: revision + 1, id: id(input.eventId, "eventId"), type: text(input.type, "type", 200), status, at: timestamp(input.at, "at"), payload: Object.freeze(structuredClone(object(input.payload || {}, "payload"))), payloadSha256: sha256Canonical(input.payload || {}) });
  if (previousEvents.some((item) => item.id === event.id)) throw runtimeError("render event id already exists");
  return hashed({ schemaVersion: 1, kind: "render_runtime_state", projectId: id(input.projectId || state.projectId, "projectId"), revision: revision + 1, status, events: Object.freeze([...previousEvents, event]), statusFile: "render_status.json", eventFile: "render_events.jsonl" });
}

function createNamedSession(input = {}) {
  return hashed({ schemaVersion: 1, kind: "named_agent_session", projectId: id(input.projectId, "projectId"), sessionId: id(input.sessionId, "sessionId"), name: text(input.name, "name", 240), sourceSha256: requiredSha(input.sourceSha256, "sourceSha256"), resumeToken: sha256Canonical({ projectId: input.projectId, sessionId: input.sessionId, sourceSha256: input.sourceSha256 }), persistence: "huimaomao_database", reusable: true });
}

function createToolTelemetry(input = {}) {
  const status = requiredEnum(input.status, ["started", "progress", "completed", "failed", "cancelled"], "status");
  return hashed({ schemaVersion: 1, kind: "tool_telemetry", toolCallId: id(input.toolCallId, "toolCallId"), status, progress: boundedNumber(input.progress ?? 0, 0, 1, "progress"), terminal: ["completed", "failed", "cancelled"].includes(status), cancelled: status === "cancelled", parametersPreview: redact(object(input.parameters || {}, "parameters")), resultPreview: input.result == null ? null : redact(object(input.result, "result")), at: timestamp(input.at, "at") });
}

function guardWorkspaceResource(input = {}) {
  const root = path.resolve(text(input.workspaceRoot, "workspaceRoot", 2_000));
  const target = path.resolve(root, text(input.relativePath, "relativePath", 2_000));
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw runtimeError("resource must stay inside the workspace");
  const extension = path.extname(target).toLowerCase();
  return hashed({ schemaVersion: 1, kind: "workspace_resource", relativePath: relative.replaceAll("\\", "/"), multimodalType: [".png", ".jpg", ".jpeg", ".webp"].includes(extension) ? "image" : "file", readOnly: true });
}

function createAgentContext(input = {}) {
  const todos = (input.todos || []).map((todo, index) => Object.freeze({ id: id(todo?.id, `todos[${index}].id`), text: text(todo?.text, `todos[${index}].text`, 1_000), status: requiredEnum(todo?.status, ["pending", "in_progress", "completed"], `todos[${index}].status`) }));
  return hashed({ schemaVersion: 1, kind: "agent_context", todos: Object.freeze(todos), preferences: Object.freeze(structuredClone(object(input.preferences || {}, "preferences"))), summary: text(input.summary, "summary", 30_000), sourceRevisions: Object.freeze(structuredClone(object(input.sourceRevisions, "sourceRevisions"))), retainedMessages: Object.freeze((input.retainedMessages || []).slice(-6).map((message) => Object.freeze({ role: requiredEnum(message.role, ["user", "assistant", "tool"], "role"), content: text(message.content, "content", 20_000) }))) });
}

function createSharedAgentSurface(input = {}) {
  const surface = requiredEnum(input.surface, ["tui", "web"], "surface");
  const artifacts = (input.artifacts || []).map((artifact, index) => Object.freeze({ id: id(artifact?.id, `artifacts[${index}].id`), kind: requiredEnum(artifact?.kind, ["upload", "storyboard", "render_preview", "file"], `artifacts[${index}].kind`), sha256: requiredSha(artifact?.sha256, `artifacts[${index}].sha256`) }));
  return hashed({ schemaVersion: 1, kind: "shared_agent_surface", surface, projectId: id(input.projectId, "projectId"), sessionId: id(input.sessionId, "sessionId"), agentLoopId: "mandrama-agent-loop-v1", eventFormat: "jsonl", toolConfigSha256: requiredSha(input.toolConfigSha256, "toolConfigSha256"), chatEnabled: true, artifacts: Object.freeze(artifacts), sameLoopAcrossSurfaces: true });
}

function normalizedEntities(value, label) {
  if (!Array.isArray(value)) throw runtimeError(`${label} must be an array`);
  return value.map((item, index) => Object.freeze({ id: id(item?.id, `${label}[${index}].id`), references: Object.freeze(ids(item?.references || [], `${label}[${index}].references`)), data: Object.freeze(structuredClone(object(item?.data || {}, `${label}[${index}].data`))) }));
}

function redact(value) {
  const output = {};
  for (const [key, child] of Object.entries(value)) output[key] = /key|secret|token|credential/iu.test(key) ? "[REDACTED]" : child;
  return Object.freeze(output);
}

function hashed(value) { return deepFreeze({ ...value, sha256: sha256Canonical(value) }); }
function object(value, label) { if (!value || typeof value !== "object" || Array.isArray(value)) throw runtimeError(`${label} must be an object`); return value; }
function id(value, label) { const item = String(value || "").trim(); if (!/^[A-Za-z0-9._:-]{1,160}$/u.test(item)) throw runtimeError(`${label} is invalid`); return item; }
function text(value, label, max) { const item = String(value || "").trim(); if (!item || item.length > max) throw runtimeError(`${label} is invalid`); return item; }
function requiredEnum(value, allowed, label) { const item = String(value || "").trim(); if (!allowed.includes(item)) throw runtimeError(`${label} is invalid`); return item; }
function requiredSha(value, label) { const item = String(value || "").trim().toLowerCase(); if (!/^[a-f0-9]{64}$/u.test(item)) throw runtimeError(`${label} must be SHA-256`); return item; }
function ids(value, label) { if (!Array.isArray(value)) throw runtimeError(`${label} must be an array`); return [...new Set(value.map((item, index) => id(item, `${label}[${index}]`)))]; }
function uniqueStrings(value) { if (value == null) return []; if (!Array.isArray(value)) throw runtimeError("expected an array"); return [...new Set(value.map((item) => String(item || "").trim()).filter(Boolean))]; }
function positiveInt(value, label) { const number = Number(value); if (!Number.isSafeInteger(number) || number < 1) throw runtimeError(`${label} must be positive`); return number; }
function nonNegativeInt(value, label) { const number = Number(value); if (!Number.isSafeInteger(number) || number < 0) throw runtimeError(`${label} must be non-negative`); return number; }
function boundedInt(value, min, max, label) { const number = Number(value); if (!Number.isSafeInteger(number) || number < min || number > max) throw runtimeError(`${label} must be from ${min} to ${max}`); return number; }
function boundedNumber(value, min, max, label) { const number = Number(value); if (!Number.isFinite(number) || number < min || number > max) throw runtimeError(`${label} must be from ${min} to ${max}`); return number; }
function timestamp(value, label) { const date = new Date(value); if (!Number.isFinite(date.getTime())) throw runtimeError(`${label} is invalid`); return date.toISOString(); }
function deepFreeze(value) { if (!value || typeof value !== "object" || Object.isFrozen(value)) return value; Object.freeze(value); Object.values(value).forEach(deepFreeze); return value; }
function runtimeError(message) { const item = new Error(message); item.code = "MANDRAMA_PLANNING_RUNTIME_INVALID"; return item; }

export {
  AGENT_ROLES, RENDER_STATUSES, appendRenderEvent, createAgentContext, createCameraFrameRequest,
  createNamedSession, createNarrativePlanningBundle, createPlanningAgentContract, createSharedAgentSurface,
  createToolTelemetry, guardWorkspaceResource, selectReferenceImage, validateProductionInterfaces
};
