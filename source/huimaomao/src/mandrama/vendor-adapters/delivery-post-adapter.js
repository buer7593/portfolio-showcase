import { sha256Canonical } from "../fusion-contracts.js";

const FAILURE_CATEGORIES = Object.freeze([
  "camera", "lighting", "motion", "reference_role", "duration", "composition", "audio", "safety_wording"
]);
const LANGUAGES = Object.freeze(["en", "zh", "ja", "ko", "es", "ru"]);
const AUDIO_STEMS = Object.freeze(["dialogue", "ambience", "sfx", "music", "vocals", "m_and_e"]);

function abstractProtectedStyle(input = {}) {
  const requestedStyle = requiredText(input.requestedStyle, "requestedStyle", 500);
  const protectedTarget = input.protectedTarget === true;
  const traits = uniqueStrings(input.traits);
  if (protectedTarget && traits.length < 3) throw adapterError("protected style requests require at least three abstract visual traits");
  return freezeHashed({
    schemaVersion: 1,
    kind: "safe_style_abstraction",
    requestedStyle,
    protectedTarget,
    safePrompt: protectedTarget
      ? `Use ${traits.join(", ")} without copying a named studio, franchise, living artist, logo, or protected character.`
      : requestedStyle,
    traits: Object.freeze(traits),
    directImitationAllowed: false
  });
}

function createRightsSafeRewrite(input = {}) {
  const risks = uniqueStrings(input.risks).map((risk) => requiredEnum(risk, [
    "celebrity", "private_portrait", "protected_ip", "brand", "logo", "song", "voice"
  ], "risk"));
  const context = requiredText(input.context, "context", 4_000);
  if (!risks.length) {
    return freezeHashed({ schemaVersion: 1, kind: "rights_safe_rewrite", action: "clarify_context", context, risks, rewrite: null });
  }
  const replacements = plainObject(input.replacements, "replacements");
  for (const risk of risks) {
    if (!requiredText(replacements[risk], `replacements.${risk}`, 1_000)) throw adapterError(`missing safe replacement for ${risk}`);
  }
  return freezeHashed({
    schemaVersion: 1,
    kind: "rights_safe_rewrite",
    action: "rewrite",
    context,
    risks: Object.freeze(risks),
    rewrite: Object.freeze(structuredClone(replacements)),
    preservesDramaticFunction: input.preservesDramaticFunction === true
  });
}

function diagnoseGenerationFailure(input = {}) {
  const observations = uniqueStrings(input.observations);
  if (!observations.length) throw adapterError("failure observations are required");
  const scores = Object.fromEntries(FAILURE_CATEGORIES.map((category) => [category, 0]));
  const lexicon = {
    camera: /camera|framing|shot|镜头|机位|景别/iu,
    lighting: /light|shadow|exposure|灯|光|曝光/iu,
    motion: /motion|movement|physics|动作|运动|物理/iu,
    reference_role: /reference|identity|likeness|参考|身份|一致/iu,
    duration: /duration|timing|tempo|时长|节奏/iu,
    composition: /composition|position|occlusion|构图|站位|遮挡/iu,
    audio: /audio|voice|lip|sound|音频|声音|口型/iu,
    safety_wording: /filter|policy|blocked|safety|误拦|安全|合规/iu
  };
  for (const observation of observations) {
    for (const [category, pattern] of Object.entries(lexicon)) if (pattern.test(observation)) scores[category] += 1;
  }
  const category = Object.entries(scores).sort((left, right) => right[1] - left[1])[0][1] > 0
    ? Object.entries(scores).sort((left, right) => right[1] - left[1])[0][0]
    : "composition";
  return freezeHashed({
    schemaVersion: 1,
    kind: "generation_failure_diagnosis",
    category,
    observations: Object.freeze(observations),
    changeBudget: 1,
    recommendation: `Change only the ${category} variable and keep all accepted dimensions fixed.`
  });
}

function createVoiceBinding(input = {}) {
  const mode = requiredEnum(input.mode, ["system_voice", "voice_clone", "voice_design"], "mode");
  if (mode !== "system_voice" && input.rightsAuthorized !== true) throw adapterError("voice clone or design requires explicit rights authorization");
  if (mode === "voice_clone" && !input.sourceMediaSha256) throw adapterError("voice clone requires the original reference checksum");
  const binding = {
    schemaVersion: 1,
    kind: "voice_binding",
    characterId: requiredId(input.characterId, "characterId"),
    mode,
    engine: requiredEnum(input.engine, ["cosyvoice", "qwen3_tts"], "engine"),
    voiceId: requiredId(input.voiceId, "voiceId"),
    sourceMediaSha256: input.sourceMediaSha256 == null ? null : requiredSha256(input.sourceMediaSha256, "sourceMediaSha256"),
    sourceEvidence: Object.freeze(uniqueStrings(input.sourceEvidence)),
    rightsAuthorizationId: mode === "system_voice" ? null : requiredId(input.rightsAuthorizationId, "rightsAuthorizationId"),
    parameters: Object.freeze({
      speed: boundedNumber(input.parameters?.speed ?? 1, 0.5, 2, "speed"),
      pitch: boundedNumber(input.parameters?.pitch ?? 0, -12, 12, "pitch"),
      volumeDb: boundedNumber(input.parameters?.volumeDb ?? 0, -30, 12, "volumeDb"),
      offsetMs: boundedNumber(input.parameters?.offsetMs ?? 0, -60_000, 60_000, "offsetMs")
    }),
    previewRequired: true,
    fallbackVoiceId: requiredId(input.fallbackVoiceId, "fallbackVoiceId")
  };
  return freezeHashed(binding);
}

function createAudioPostPlan(input = {}) {
  const sourceAudioSha256 = requiredSha256(input.sourceAudioSha256, "sourceAudioSha256");
  const gains = {};
  for (const stem of AUDIO_STEMS) gains[stem] = boundedNumber(input.gains?.[stem] ?? 0, -60, 12, `gains.${stem}`);
  const separation = input.separateVocals === true
    ? Object.freeze({ engine: "demucs", preserveBackground: true, outputs: Object.freeze(["vocals", "ambience"]) })
    : null;
  return freezeHashed({
    schemaVersion: 1,
    kind: "audio_post_plan",
    sourceAudioSha256,
    separation,
    gains: Object.freeze(gains),
    mux: Object.freeze({ engine: "ffmpeg", videoSha256: requiredSha256(input.videoSha256, "videoSha256"), stems: Object.freeze(AUDIO_STEMS) }),
    loudness: Object.freeze({ integratedLufs: boundedNumber(input.integratedLufs ?? -16, -30, -8, "integratedLufs"), truePeakDb: boundedNumber(input.truePeakDb ?? -1, -6, 0, "truePeakDb") }),
    execute: false,
    paid: false
  });
}

function createDeliveryPackage(input = {}) {
  const shots = normalizeOrderedShots(input.shots);
  const subtitleTracks = (input.subtitleTracks || []).map((track, index) => Object.freeze({
    language: requiredEnum(track?.language, LANGUAGES, `subtitleTracks[${index}].language`),
    scriptVariant: requiredEnum(track?.scriptVariant || "default", ["default", "simplified", "traditional"], `subtitleTracks[${index}].scriptVariant`),
    kind: requiredEnum(track?.kind, ["subtitle", "sdh", "forced"], `subtitleTracks[${index}].kind`),
    sha256: requiredSha256(track?.sha256, `subtitleTracks[${index}].sha256`)
  }));
  const localizedAudio = (input.localizedAudio || []).map((track, index) => Object.freeze({
    language: requiredEnum(track?.language, LANGUAGES, `localizedAudio[${index}].language`),
    kind: requiredEnum(track?.kind, ["dub", "m_and_e", "original"], `localizedAudio[${index}].kind`),
    sha256: requiredSha256(track?.sha256, `localizedAudio[${index}].sha256`)
  }));
  const aspectVariants = uniqueStrings(input.aspectVariants).map((ratio) => requiredEnum(ratio, ["16:9", "9:16", "1:1", "4:3"], "aspectVariant"));
  if (!aspectVariants.length) throw adapterError("at least one aspect variant is required");
  const blockers = [];
  if (input.pictureApproved !== true) blockers.push("picture_not_approved");
  if (input.rightsClean !== true) blockers.push("rights_not_clean");
  if (subtitleTracks.some((track) => track.language === "zh" && track.scriptVariant === "default")) blockers.push("chinese_script_variant_unspecified");
  return freezeHashed({
    schemaVersion: 1,
    kind: "delivery_package",
    projectId: requiredId(input.projectId, "projectId"),
    shots,
    technicalTimeline: Object.freeze(shots.map((shot) => Object.freeze({ shotId: shot.shotId, durationMs: shot.durationMs, finalTakeId: shot.finalTakeId }))),
    concat: Object.freeze({ engine: "ffmpeg", demuxer: "concat", preserveAcceptedOrderAndDuration: true }),
    color: Object.freeze({ pipeline: "ACES", showLook: requiredText(input.color?.showLook, "color.showLook", 1_000), hdrMaster: input.color?.hdrMaster === true, sdrTrim: input.color?.sdrTrim === true }),
    subtitleTracks: Object.freeze(subtitleTracks),
    localizedAudio: Object.freeze(localizedAudio),
    textlessMaster: input.textlessMaster === true,
    dubGuide: input.dubGuide === true,
    aspectVariants: Object.freeze(aspectVariants),
    campaignCutdowns: Object.freeze(uniqueStrings(input.campaignCutdowns)),
    reviewPackage: Object.freeze({ watermark: true, manifest: true, frameAccurateNotes: true }),
    blockers: Object.freeze(blockers),
    ready: blockers.length === 0,
    execute: false
  });
}

function createMediaStorageRecord(input = {}) {
  const operations = uniqueStrings(input.operations).map((operation) => requiredEnum(operation, ["upload", "download", "preview", "link", "reuse", "delete_request"], "operation"));
  const localRef = requiredText(input.localRef, "localRef", 1_000);
  if (!localRef.startsWith("media-library:")) throw adapterError("local media library must remain the persistent source");
  const mirror = input.mirror == null ? null : Object.freeze({
    provider: requiredId(input.mirror.provider, "mirror.provider"),
    objectKey: requiredText(input.mirror.objectKey, "mirror.objectKey", 1_000),
    signedUrlExpiresAt: requiredTimestamp(input.mirror.signedUrlExpiresAt, "mirror.signedUrlExpiresAt")
  });
  return freezeHashed({
    schemaVersion: 1,
    kind: "media_storage_record",
    fileId: requiredId(input.fileId, "fileId"),
    checksumSha256: requiredSha256(input.checksumSha256, "checksumSha256"),
    localRef,
    mirror,
    operations: Object.freeze(operations),
    deleteRequiresReferenceScan: operations.includes("delete_request"),
    localIsAuthoritative: true
  });
}

function createProviderDiagnostic(input = {}) {
  const health = requiredEnum(input.health, ["healthy", "degraded", "down", "unknown"], "health");
  const checkedAt = requiredTimestamp(input.checkedAt, "checkedAt");
  const expiresAt = requiredTimestamp(input.expiresAt, "expiresAt");
  if (Date.parse(expiresAt) <= Date.parse(checkedAt)) throw adapterError("diagnostic expiry must follow its check time");
  return freezeHashed({
    schemaVersion: 1,
    kind: "provider_diagnostic",
    providerId: requiredId(input.providerId, "providerId"),
    health,
    checkedAt,
    expiresAt,
    systemChecks: Object.freeze(uniqueStrings(input.systemChecks)),
    logTail: Object.freeze(uniqueStrings(input.logTail).slice(-100)),
    errorClass: input.errorClass == null ? null : requiredText(input.errorClass, "errorClass", 240),
    credentialsIncluded: false
  });
}

function normalizeOrderedShots(value) {
  if (!Array.isArray(value) || !value.length) throw adapterError("accepted shots are required");
  return Object.freeze(value.map((shot, index) => Object.freeze({
    order: positiveInteger(shot?.order, `shots[${index}].order`),
    shotId: requiredId(shot?.shotId, `shots[${index}].shotId`),
    finalTakeId: requiredId(shot?.finalTakeId, `shots[${index}].finalTakeId`),
    durationMs: positiveInteger(shot?.durationMs, `shots[${index}].durationMs`)
  })).sort((left, right) => left.order - right.order));
}

function freezeHashed(value) {
  return deepFreeze({ ...value, sha256: sha256Canonical(value) });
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

function requiredEnum(value, allowed, label) {
  const text = String(value || "").trim();
  if (!allowed.includes(text)) throw adapterError(`${label} is invalid`);
  return text;
}

function requiredSha256(value, label) {
  const text = String(value || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/u.test(text)) throw adapterError(`${label} must be SHA-256`);
  return text;
}

function requiredTimestamp(value, label) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw adapterError(`${label} is invalid`);
  return date.toISOString();
}

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw adapterError(`${label} must be positive`);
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

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  Object.values(value).forEach(deepFreeze);
  return value;
}

function adapterError(message) {
  const error = new Error(message);
  error.code = "MANDRAMA_DELIVERY_POST_INVALID";
  return error;
}

export {
  AUDIO_STEMS,
  FAILURE_CATEGORIES,
  LANGUAGES,
  abstractProtectedStyle,
  createAudioPostPlan,
  createDeliveryPackage,
  createMediaStorageRecord,
  createProviderDiagnostic,
  createRightsSafeRewrite,
  createVoiceBinding,
  diagnoseGenerationFailure
};
