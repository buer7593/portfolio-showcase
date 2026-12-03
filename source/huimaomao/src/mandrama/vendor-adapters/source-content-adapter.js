import { sha256Canonical } from "../fusion-contracts.js";

const CONTENT_MODES = Object.freeze(["idea", "script", "novel"]);
const ENTITY_TYPES = Object.freeze(["actor", "character", "scene", "prop", "costume", "voice", "dialogue"]);
const SHOT_FRAME_ROLES = Object.freeze(["first", "key", "last"]);

function createSourceProject(input = {}) {
  const projectId = requiredId(input.projectId, "projectId");
  const mode = requiredEnum(input.mode, CONTENT_MODES, "mode");
  const sourceText = requiredText(input.sourceText, "sourceText", 20_000_000);
  const sourceRevision = positiveInteger(input.sourceRevision, "sourceRevision");
  const chapters = normalizeChapters(input.chapters, sourceText.length);
  const source = Object.freeze({
    id: requiredId(input.sourceId, "sourceId"),
    revision: sourceRevision,
    kind: requiredEnum(input.sourceKind || "text", ["text", "txt", "md"], "sourceKind"),
    text: sourceText,
    sha256: sha256Canonical({ sourceText, sourceRevision })
  });
  const project = {
    schemaVersion: 1,
    projectId,
    title: requiredText(input.title, "title", 240),
    genre: optionalText(input.genre, 120),
    visualMode: requiredEnum(input.visualMode || "live_action", ["live_action", "animation"], "visualMode"),
    seed: nonNegativeInteger(input.seed || 0, "seed"),
    defaultAspectRatio: requiredEnum(input.defaultAspectRatio || "16:9", ["16:9", "9:16", "1:1", "4:3"], "defaultAspectRatio"),
    crossChapterStyle: optionalText(input.crossChapterStyle, 2_000),
    mode,
    source,
    chapters,
    stage: "source_ingested",
    progress: Object.freeze({ completed: 1, total: 8 }),
    authoritativeGraph: "canon",
    originalImmutable: true
  };
  return freezeHashed(project);
}

function buildSourcePlanningPipeline(project, input = {}) {
  assertHashed(project, "source project");
  const modeStages = {
    idea: ["concept", "story", "characters", "script", "storyboard", "shots", "master"],
    script: ["script_audit", "scenes", "characters", "storyboard", "shots", "master"],
    novel: ["chunk", "compress", "events", "global_information", "scenes", "characters", "script", "storyboard", "shots", "master"]
  };
  const stages = modeStages[project.mode].map((stage, index) => Object.freeze({
    order: index + 1,
    stage,
    outputGraph: ["storyboard", "shots", "master"].includes(stage) ? "production" : "adaptation",
    status: "pending",
    providerCallsAllowed: false
  }));
  return freezeHashed({
    schemaVersion: 1,
    kind: "source_planning_pipeline",
    projectId: project.projectId,
    sourceSha256: project.source.sha256,
    mode: project.mode,
    stages,
    proposedEpisodeCount: positiveInteger(input.proposedEpisodeCount || 1, "proposedEpisodeCount"),
    candidateOnly: true,
    requiresHumanApproval: true
  });
}

function createConfirmedEpisodeBatch(project, input = {}) {
  assertHashed(project, "source project");
  if (input.confirmed !== true) throw adapterError("episode batch requires explicit human confirmation");
  if (!Array.isArray(input.episodes) || input.episodes.length === 0) throw adapterError("episodes are required");
  const seenIds = new Set();
  const seenNumbers = new Set();
  const episodes = input.episodes.map((item, index) => {
    const id = requiredId(item?.id, `episodes[${index}].id`);
    const number = positiveInteger(item?.number, `episodes[${index}].number`);
    if (seenIds.has(id) || seenNumbers.has(number)) throw adapterError("episode ids and numbers must be unique");
    seenIds.add(id);
    seenNumbers.add(number);
    const sourceChapterIds = uniqueIds(item?.sourceChapterIds, `episodes[${index}].sourceChapterIds`);
    for (const chapterId of sourceChapterIds) {
      if (!project.chapters.some((chapter) => chapter.id === chapterId)) throw adapterError(`unknown source chapter: ${chapterId}`);
    }
    return Object.freeze({
      id,
      number,
      title: requiredText(item?.title, `episodes[${index}].title`, 240),
      contentMode: requiredEnum(item?.contentMode || "scripted", ["scripted", "freeform"], `episodes[${index}].contentMode`),
      sourceChapterIds,
      adaptationStatus: "approved_for_drafting"
    });
  }).sort((left, right) => left.number - right.number);
  return freezeHashed({
    schemaVersion: 1,
    kind: "series_episode_batch",
    projectId: project.projectId,
    seriesId: requiredId(input.seriesId, "seriesId"),
    seriesTitle: requiredText(input.seriesTitle, "seriesTitle", 240),
    sourceSha256: project.source.sha256,
    episodes,
    confirmedBy: requiredId(input.confirmedBy, "confirmedBy"),
    confirmationEvidence: requiredEvidence(input.confirmationEvidence),
    authoritativeGraph: "adaptation"
  });
}

function normalizeExtractionCandidates(input = {}) {
  const projectId = requiredId(input.projectId, "projectId");
  const sourceRevision = positiveInteger(input.sourceRevision, "sourceRevision");
  if (!Array.isArray(input.candidates)) throw adapterError("candidates must be an array");
  const candidates = input.candidates.map((item, index) => {
    const type = requiredEnum(item?.type, ENTITY_TYPES, `candidates[${index}].type`);
    const name = requiredText(item?.name, `candidates[${index}].name`, 240);
    const aliases = uniqueStrings(item?.aliases);
    const attributes = plainObject(item?.attributes || {}, `candidates[${index}].attributes`);
    const missingFields = uniqueStrings(item?.requiredFields).filter((field) => !hasValue(attributes[field]));
    return Object.freeze({
      id: requiredId(item?.id, `candidates[${index}].id`),
      type,
      name,
      nameKey: normalizeName(name),
      aliases,
      attributes: Object.freeze(structuredClone(attributes)),
      missingFields: Object.freeze(missingFields),
      evidence: requiredEvidence(item?.evidence),
      confidence: boundedNumber(item?.confidence, 0, 1, `candidates[${index}].confidence`),
      state: "pending",
      timeline: Object.freeze(normalizeTimeline(item?.timeline))
    });
  });
  const conflicts = [];
  for (let left = 0; left < candidates.length; left += 1) {
    for (let right = left + 1; right < candidates.length; right += 1) {
      const a = candidates[left];
      const b = candidates[right];
      const aliasMatch = [a.nameKey, ...a.aliases.map(normalizeName)].some((name) => (
        [b.nameKey, ...b.aliases.map(normalizeName)].includes(name)
      ));
      if (a.type === b.type && aliasMatch) {
        conflicts.push(Object.freeze({
          candidateIds: Object.freeze([a.id, b.id]),
          reason: "name_or_alias_overlap",
          resolutionRequired: true
        }));
      }
    }
  }
  return freezeHashed({
    schemaVersion: 1,
    kind: "extraction_candidate_set",
    projectId,
    sourceRevision,
    candidates,
    conflicts: Object.freeze(conflicts),
    reparseAllowed: true,
    requiresHumanDecision: true
  });
}

function createShotSemanticRecord(input = {}) {
  const dialogue = (input.dialogue || []).map((line, index) => Object.freeze({
    kind: requiredEnum(line?.kind, ["dialogue", "narration", "voice_over", "phone"], `dialogue[${index}].kind`),
    speakerId: line?.speakerId == null ? null : requiredId(line.speakerId, `dialogue[${index}].speakerId`),
    listenerIds: Object.freeze(uniqueIds(line?.listenerIds || [], `dialogue[${index}].listenerIds`)),
    text: requiredText(line?.text, `dialogue[${index}].text`, 4_000)
  }));
  const record = {
    schemaVersion: 1,
    kind: "shot_semantic_record",
    shotId: requiredId(input.shotId, "shotId"),
    detailId: requiredId(input.detailId, "detailId"),
    excerpt: requiredText(input.excerpt, "excerpt", 8_000),
    shotSize: requiredText(input.shotSize, "shotSize", 120),
    cameraAngle: requiredText(input.cameraAngle, "cameraAngle", 120),
    cameraMovement: requiredText(input.cameraMovement, "cameraMovement", 240),
    durationSeconds: positiveNumber(input.durationSeconds, "durationSeconds"),
    aspectRatio: requiredEnum(input.aspectRatio, ["16:9", "9:16", "1:1", "4:3"], "aspectRatio"),
    emotion: optionalText(input.emotion, 240),
    atmosphere: optionalText(input.atmosphere, 500),
    bgm: optionalText(input.bgm, 500),
    vfx: Object.freeze(uniqueStrings(input.vfx)),
    actionBeats: Object.freeze(uniqueStrings(input.actionBeats)),
    framePrompts: Object.freeze(Object.fromEntries(SHOT_FRAME_ROLES.map((role) => [
      role,
      requiredText(input.framePrompts?.[role], `framePrompts.${role}`, 8_000)
    ]))),
    dialogue,
    authoritativeGraph: "production"
  };
  return freezeHashed(record);
}

function createAutoCameoReference(input = {}) {
  const subjectKind = requiredEnum(input.subjectKind, ["person", "pet"], "subjectKind");
  const views = uniqueStrings(input.views);
  if (views.length < 2) throw adapterError("AutoCameo requires at least two reference views");
  if (input.rightsAuthorized !== true) throw adapterError("AutoCameo requires explicit likeness rights authorization");
  return freezeHashed({
    schemaVersion: 1,
    kind: "autocameo_reference",
    assetId: requiredId(input.assetId, "assetId"),
    subjectKind,
    views,
    identityResponsibility: "likeness",
    transfer: Object.freeze(uniqueStrings(input.transfer || ["identity", "appearance"])),
    ignore: Object.freeze(uniqueStrings(input.ignore || ["environment", "camera", "motion"])),
    rightsAuthorizationId: requiredId(input.rightsAuthorizationId, "rightsAuthorizationId")
  });
}

function planFrameVideoDependencies(input = {}) {
  if (!Array.isArray(input.shots) || input.shots.length === 0) throw adapterError("shots are required");
  const shots = input.shots.map((shot, index) => Object.freeze({
    shotId: requiredId(shot?.shotId, `shots[${index}].shotId`),
    priority: shot?.priority === true,
    parentCameraId: shot?.parentCameraId == null ? null : requiredId(shot.parentCameraId, `shots[${index}].parentCameraId`),
    cameraId: requiredId(shot?.cameraId, `shots[${index}].cameraId`),
    requiredFrames: Object.freeze(uniqueStrings(shot?.requiredFrames).map((role) => requiredEnum(role, SHOT_FRAME_ROLES, "requiredFrames"))),
    existingArtifacts: Object.freeze(uniqueStrings(shot?.existingArtifacts))
  }));
  const frameBatches = [true, false].map((priority) => Object.freeze({
    priority,
    shotIds: Object.freeze(shots.filter((shot) => shot.priority === priority).map((shot) => shot.shotId)),
    concurrency: "parallel_within_batch"
  }));
  const videoJobs = shots.map((shot) => Object.freeze({
    shotId: shot.shotId,
    waitFor: Object.freeze(shot.requiredFrames.map((role) => `frame:${shot.shotId}:${role}`)),
    transitionFromParentCamera: shot.parentCameraId != null,
    skipIfPresent: shot.existingArtifacts.includes("video"),
    status: shot.existingArtifacts.includes("video") ? "skipped_existing" : "blocked_on_frames"
  }));
  return freezeHashed({
    schemaVersion: 1,
    kind: "frame_video_dependency_plan",
    projectId: requiredId(input.projectId, "projectId"),
    frameBatches: Object.freeze(frameBatches),
    videoJobs: Object.freeze(videoJobs),
    checkpointResume: true,
    providerCallsAllowed: false
  });
}

function normalizeChapters(value, sourceLength) {
  if (!Array.isArray(value) || value.length === 0) throw adapterError("chapters are required");
  let previousEnd = 0;
  return Object.freeze(value.map((chapter, index) => {
    const start = nonNegativeInteger(chapter?.start, `chapters[${index}].start`);
    const end = positiveInteger(chapter?.end, `chapters[${index}].end`);
    if (start < previousEnd || end <= start || end > sourceLength) throw adapterError("chapter source ranges must be ordered, non-overlapping, and in bounds");
    previousEnd = end;
    return Object.freeze({
      id: requiredId(chapter?.id, `chapters[${index}].id`),
      title: requiredText(chapter?.title, `chapters[${index}].title`, 240),
      start,
      end,
      originalSha256: sha256Canonical({ start, end })
    });
  }));
}

function normalizeTimeline(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw adapterError("timeline must be an array");
  return value.map((item, index) => Object.freeze({
    at: requiredText(item?.at, `timeline[${index}].at`, 240),
    variant: requiredText(item?.variant, `timeline[${index}].variant`, 1_000),
    evidence: requiredEvidence(item?.evidence)
  }));
}

function freezeHashed(value) {
  return deepFreeze({ ...value, sha256: sha256Canonical(value) });
}

function assertHashed(value, label) {
  if (!value || typeof value !== "object" || value.sha256 !== sha256Canonical(Object.fromEntries(Object.entries(value).filter(([key]) => key !== "sha256")))) {
    throw adapterError(`${label} hash is invalid`);
  }
}

function plainObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw adapterError(`${label} must be an object`);
  return value;
}

function requiredId(value, label) {
  const text = String(value || "").trim();
  if (!/^[A-Za-z0-9._:-]{1,160}$/u.test(text)) throw adapterError(`${label} is invalid`);
  return text;
}

function requiredText(value, label, maxLength) {
  const text = String(value || "").trim();
  if (!text || text.length > maxLength) throw adapterError(`${label} is invalid`);
  return text;
}

function optionalText(value, maxLength) {
  const text = String(value || "").trim();
  if (text.length > maxLength) throw adapterError("optional text exceeds its limit");
  return text;
}

function requiredEnum(value, allowed, label) {
  const text = String(value || "").trim();
  if (!allowed.includes(text)) throw adapterError(`${label} is invalid`);
  return text;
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

function boundedNumber(value, min, max, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) throw adapterError(`${label} must be from ${min} to ${max}`);
  return number;
}

function uniqueStrings(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw adapterError("expected an array");
  return [...new Set(value.map((item) => String(item || "").trim()).filter(Boolean))];
}

function uniqueIds(value, label) {
  if (!Array.isArray(value)) throw adapterError(`${label} must be an array`);
  return Object.freeze([...new Set(value.map((item, index) => requiredId(item, `${label}[${index}]`)))]);
}

function requiredEvidence(value) {
  const evidence = uniqueStrings(value);
  if (!evidence.length) throw adapterError("evidence is required");
  return Object.freeze(evidence);
}

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== "";
}

function normalizeName(value) {
  return String(value || "").normalize("NFKC").trim().toLocaleLowerCase("zh-CN").replaceAll(/\s+/gu, "");
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  Object.values(value).forEach(deepFreeze);
  return value;
}

function adapterError(message) {
  const error = new Error(message);
  error.code = "MANDRAMA_SOURCE_CONTENT_INVALID";
  return error;
}

export {
  CONTENT_MODES,
  ENTITY_TYPES,
  SHOT_FRAME_ROLES,
  buildSourcePlanningPipeline,
  createAutoCameoReference,
  createConfirmedEpisodeBatch,
  createShotSemanticRecord,
  createSourceProject,
  normalizeExtractionCandidates,
  planFrameVideoDependencies
};
