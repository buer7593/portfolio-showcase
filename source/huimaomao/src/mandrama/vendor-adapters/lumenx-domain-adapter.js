import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

const LUMENX_UPSTREAM_LOCK = Object.freeze({
  project: "lumenx",
  repository: "https://github.com/alibaba/lumenx",
  commit: "f2a02e23171447c939e7d8e1386b24d17049bbf1",
  license: "MIT",
  runtimePolicy: "contracts-and-catalog-via-local-adapter"
});

const LUMENX_MODEL_CATALOG_PATH = "vendor/mandrama/lumenx/upstream/config/model_catalog/generated/model_catalog.json";
const LUMENX_LOCK_PATH = "vendor/mandrama/lumenx/UPSTREAM.lock.json";
const LUMENX_CATALOG_VERSION = 1;
const LUMENX_ASSET_TYPES = Object.freeze(["characters", "scenes", "props"]);
const LUMENX_PROMPT_TYPES = Object.freeze([
  "storyboard_polish",
  "video_polish",
  "r2v_polish",
  "storyboard_extraction"
]);

const MOVEMENT_MAP = Object.freeze({
  static: "固定机位",
  push_in: "推镜头(Dolly In)",
  pull_out: "拉镜头(Dolly Out)",
  pan_left: "左摇(Pan Left)",
  pan_right: "右摇(Pan Right)",
  tilt_up: "上摇(Tilt Up)",
  tilt_down: "下摇(Tilt Down)",
  orbit: "环绕(Orbit)",
  follow: "跟随(Follow)",
  crane_up: "升镜(Crane Up)",
  crane_down: "降镜(Crane Down)",
  handheld: "手持(Handheld)",
  zoom_in: "变焦推(Zoom In)",
  zoom_out: "变焦拉(Zoom Out)"
});

const SPEED_MAP = Object.freeze({ slow: "缓慢", normal: "", fast: "快速" });

function resolveLumenxEpisodeAssets(input = {}) {
  const episode = plainObject(input.episode, "episode");
  const series = input.series == null ? null : plainObject(input.series, "series");
  const globalLibrary = input.globalLibrary == null
    ? {}
    : plainObject(input.globalLibrary, "globalLibrary");
  const episodeSeriesId = optionalText(episode.seriesId ?? episode.series_id);
  const seriesId = series ? optionalText(series.id) : null;
  if (series && episodeSeriesId && seriesId !== episodeSeriesId) {
    throw adapterError("episode series id does not match the supplied series");
  }

  const result = {};
  const scopeByType = {};
  for (const type of LUMENX_ASSET_TYPES) {
    const layers = [
      ["episode", normalizeAssetList(episode[type], `episode.${type}`)],
      ["series", series ? normalizeAssetList(series[type], `series.${type}`) : []],
      ["global", normalizeAssetList(globalLibrary[type], `globalLibrary.${type}`)]
    ];
    const merged = [];
    const scopes = {};
    const seen = new Set();
    for (const [scope, assets] of layers) {
      for (const asset of assets) {
        if (seen.has(asset.id)) continue;
        seen.add(asset.id);
        merged.push(asset);
        scopes[asset.id] = scope;
      }
    }
    result[type] = Object.freeze(merged);
    scopeByType[type] = Object.freeze(scopes);
  }
  return Object.freeze({
    seriesId: episodeSeriesId || seriesId,
    episodeId: requiredId(episode.id, "episode.id"),
    characters: result.characters,
    scenes: result.scenes,
    props: result.props,
    scopeByType: Object.freeze(scopeByType)
  });
}

function resolveLumenxEffectivePrompt(input = {}) {
  const promptType = requiredEnum(input.promptType, LUMENX_PROMPT_TYPES, "promptType");
  const episodeConfig = input.episode?.promptConfig ?? input.episode?.prompt_config ?? {};
  const seriesConfig = input.series?.promptConfig ?? input.series?.prompt_config ?? {};
  const defaults = input.systemDefaults ?? {};
  for (const [scope, config] of [
    ["episode", episodeConfig],
    ["series", seriesConfig],
    ["system", defaults]
  ]) {
    const value = optionalText(config?.[promptType]);
    if (value) return Object.freeze({ promptType, scope, value });
  }
  throw adapterError(`no effective prompt configured for ${promptType}`);
}

function assembleLumenxPrompt(frame = {}, characters = []) {
  const parts = [];
  const visualDescription = optionalText(frame.visualDescription ?? frame.visual_description);
  if (visualDescription) parts.push(visualDescription);

  const lighting = frame.lighting ?? {};
  const lightingDescription = optionalText(lighting.description);
  if (lightingDescription && !visualDescription.includes(lightingDescription)) {
    parts.push(lightingDescription);
  }

  const camera = frame.cameraMovementStructured ?? frame.camera_movement_structured;
  if (camera) {
    const description = optionalText(camera.description);
    parts.push(description || movementTypeToText(camera));
  }

  const joined = parts.join(" ");
  const shotAndAngle = [];
  const shotSize = optionalText(frame.shotSize ?? frame.shot_size);
  const cameraAngle = optionalText(frame.cameraAngle ?? frame.camera_angle);
  if (shotSize && !joined.includes(shotSize)) shotAndAngle.push(shotSize);
  if (cameraAngle && !joined.includes(cameraAngle)) shotAndAngle.push(cameraAngle);
  if (shotAndAngle.length) parts.push(shotAndAngle.join("，"));

  const appearance = characterAppearance(frame.characterIds ?? frame.character_ids, characters);
  if (appearance) parts.push(`角色：${appearance}`);
  if (!parts.length) return optionalText(frame.actionDescription ?? frame.action_description);
  return `${parts.map((part) => part.replace(/[。，.]+$/u, "")).filter(Boolean).join("。")}。`;
}

function injectLumenxReferenceTags(text, frame = {}, assets = {}) {
  let tagged = optionalText(text);
  if (!tagged || /\[character\d+:/u.test(tagged)) return tagged;
  const characters = normalizeAssetList(assets.characters, "characters");
  const scenes = normalizeAssetList(assets.scenes, "scenes");
  let slot = 1;
  for (const characterId of normalizeIdList(frame.characterIds ?? frame.character_ids, "frame.characterIds")) {
    const character = characters.find((item) => item.id === characterId);
    const name = optionalText(character?.name);
    const position = name ? tagged.indexOf(name) : -1;
    if (position < 0) continue;
    tagged = replaceAt(tagged, position, name, `${name}[character${slot}:${name}]`);
    slot += 1;
  }
  const sceneId = optionalText(frame.sceneId ?? frame.scene_id);
  const scene = scenes.find((item) => item.id === sceneId);
  const sceneName = optionalText(scene?.name);
  const scenePosition = sceneName ? tagged.indexOf(sceneName) : -1;
  if (scenePosition >= 0) {
    tagged = replaceAt(tagged, scenePosition, sceneName, `${sceneName}[character${slot}:${sceneName}]`);
  }
  return tagged;
}

function createLumenxShotContract(input = {}) {
  const frame = plainObject(input.frame, "frame");
  const characters = normalizeAssetList(input.characters, "characters");
  const scenes = normalizeAssetList(input.scenes, "scenes");
  const durationSeconds = Number(frame.durationSeconds ?? frame.duration);
  if (!Number.isSafeInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 3600) {
    throw adapterError("frame duration must be an integer from 1 to 3600 seconds");
  }
  const imagePromptCn = requiredText(
    frame.imagePromptCn ?? frame.image_prompt_cn,
    "frame.imagePromptCn"
  );
  const imagePromptEn = requiredText(
    frame.imagePromptEn ?? frame.image_prompt_en,
    "frame.imagePromptEn"
  );
  const assembledPrompt = assembleLumenxPrompt(frame, characters);
  if (!assembledPrompt) throw adapterError("frame structured prompt fields are empty");
  const referencedAssembledPrompt = injectLumenxReferenceTags(assembledPrompt, frame, { characters, scenes });
  const referencedGenerationPrompt = injectLumenxReferenceTags(imagePromptEn, frame, { characters, scenes });
  return deepFreeze({
    schemaVersion: 1,
    id: requiredId(frame.id, "frame.id"),
    sceneId: requiredId(frame.sceneId ?? frame.scene_id, "frame.sceneId"),
    characterIds: normalizeIdList(frame.characterIds ?? frame.character_ids, "frame.characterIds"),
    propIds: normalizeIdList(frame.propIds ?? frame.prop_ids, "frame.propIds"),
    durationSeconds,
    visualDescription: requiredText(
      frame.visualDescription ?? frame.visual_description,
      "frame.visualDescription"
    ),
    dialogue: normalizeDialogue(frame.dialogueStructured ?? frame.dialogue_structured),
    cameraMovement: normalizeOptionalObject(
      frame.cameraMovementStructured ?? frame.camera_movement_structured,
      "frame.cameraMovement"
    ),
    blocking: normalizeOptionalObject(frame.blocking, "frame.blocking"),
    audioNote: normalizeOptionalObject(frame.audioNote ?? frame.audio_note, "frame.audioNote"),
    lighting: normalizeOptionalObject(frame.lighting, "frame.lighting"),
    transitionHint: optionalText(frame.transitionHint ?? frame.transition_hint),
    imagePromptCn,
    imagePromptEn,
    assembledPrompt,
    referencedAssembledPrompt,
    referencedGenerationPrompt
  });
}

function transitionLumenxTakeState(state = {}, action = {}) {
  const normalized = normalizeTakeState(state);
  const type = requiredEnum(
    action.type,
    ["shortlist", "pin", "unpin", "auto_select_latest", "finalize", "clear_final"],
    "action.type"
  );
  const candidates = normalized.candidates.map((candidate) => ({ ...candidate }));
  const candidateId = optionalText(action.candidateId);
  const candidate = candidateId ? candidates.find((item) => item.id === candidateId) : null;
  if (["shortlist", "pin", "finalize"].includes(type) && !candidate) {
    throw adapterError(`candidate not found: ${candidateId || "(empty)"}`);
  }

  let selectedCandidateId = normalized.selectedCandidateId;
  let isPinned = normalized.isPinned;
  let finalTakeId = normalized.finalTakeId;
  if (type === "shortlist") {
    candidate.isShortlisted = action.value == null ? true : Boolean(action.value);
    candidate.label = action.clearLabel
      ? null
      : action.label == null
        ? candidate.label
        : optionalText(action.label)?.slice(0, 20) || null;
  } else if (type === "pin") {
    assertCompletedTake(candidate, "pinned");
    selectedCandidateId = candidate.id;
    isPinned = true;
  } else if (type === "unpin") {
    isPinned = false;
  } else if (type === "auto_select_latest" && !isPinned) {
    const latest = candidates
      .filter((item) => item.status === "completed" && item.videoUrl)
      .sort((left, right) => right.createdAt - left.createdAt)[0];
    if (latest) selectedCandidateId = latest.id;
  } else if (type === "finalize") {
    assertCompletedTake(candidate, "final");
    finalTakeId = candidate.id;
  } else if (type === "clear_final") {
    finalTakeId = null;
  }
  return normalizeTakeState({ candidates, selectedCandidateId, isPinned, finalTakeId });
}

function computeLumenxDialogueAudioHash(input = {}) {
  const text = optionalText(input.text);
  const voiceId = optionalText(input.voiceId);
  const instructions = optionalText(input.instructions);
  return createHash("md5").update(`${text}|${voiceId}|${instructions}`, "utf8").digest("hex");
}

function isLumenxDialogueAudioStale(input = {}) {
  if (!optionalText(input.audioUrl)) return false;
  const storedHash = optionalText(input.storedHash ?? input.dialogueTextHash);
  if (!storedHash) return true;
  return storedHash !== computeLumenxDialogueAudioHash({
    text: input.structuredDialogue?.line ?? input.text ?? input.dialogue,
    voiceId: input.characterVoiceId ?? input.voiceId ?? input.dialogueVoiceId,
    instructions: input.instructions ?? effectiveDialogueInstructions(input.structuredDialogue)
  });
}

async function loadLumenxModelCatalog(input = {}) {
  const repositoryRoot = path.resolve(requiredText(input.repositoryRoot, "repositoryRoot"));
  const catalogPath = path.resolve(repositoryRoot, LUMENX_MODEL_CATALOG_PATH);
  const lockPath = path.resolve(repositoryRoot, LUMENX_LOCK_PATH);
  assertInsideRoot(repositoryRoot, catalogPath);
  assertInsideRoot(repositoryRoot, lockPath);
  const [catalogText, lockText] = await Promise.all([
    readFile(catalogPath, "utf8"),
    readFile(lockPath, "utf8")
  ]);
  return normalizeLumenxModelCatalog({
    catalog: parseJson(catalogText, "model catalog"),
    lock: parseJson(lockText, "upstream lock"),
    observedAt: input.observedAt,
    maxAgeMs: input.maxAgeMs,
    now: input.now
  });
}

function normalizeLumenxModelCatalog(input = {}) {
  const lock = plainObject(input.lock, "lock");
  for (const [key, expected] of Object.entries(LUMENX_UPSTREAM_LOCK)) {
    if (lock[key] !== expected) throw adapterError(`LumenX upstream lock ${key} drifted`);
  }
  const observedAtMs = Date.parse(requiredText(input.observedAt, "observedAt"));
  const maxAgeMs = Number(input.maxAgeMs);
  const nowMs = input.now == null ? Date.now() : Number(input.now);
  if (!Number.isFinite(observedAtMs) || !Number.isFinite(nowMs)) {
    throw adapterError("catalog freshness timestamps are invalid");
  }
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1) {
    throw adapterError("maxAgeMs must be a positive integer");
  }
  if (observedAtMs > nowMs + 300_000 || nowMs - observedAtMs > maxAgeMs) {
    throw adapterError("LumenX model catalog evidence is stale");
  }

  const catalog = plainObject(input.catalog, "catalog");
  if (catalog.version !== LUMENX_CATALOG_VERSION) {
    throw adapterError(`unsupported LumenX model catalog version: ${catalog.version}`);
  }
  const models = plainObject(catalog.models, "catalog.models");
  const legacyModelIds = plainObject(catalog.compat?.legacy_model_ids, "catalog.compat.legacy_model_ids");
  const canonicalDefaults = plainObject(
    catalog.defaults?.canonical_model_settings,
    "catalog.defaults.canonical_model_settings"
  );
  const flatDefaults = plainObject(catalog.defaults?.model_settings, "catalog.defaults.model_settings");
  if (!Object.keys(models).length) throw adapterError("LumenX model catalog has no models");
  for (const [setting, flatId] of Object.entries(flatDefaults)) {
    if (!models[flatId]) throw adapterError(`catalog default ${setting} references unknown model ${flatId}`);
    if (legacyModelIds[flatId] !== canonicalDefaults[setting]) {
      throw adapterError(`catalog default ${setting} canonical mapping drifted`);
    }
  }
  return deepFreeze({
    source: { ...LUMENX_UPSTREAM_LOCK },
    observedAt: new Date(observedAtMs).toISOString(),
    expiresAt: new Date(observedAtMs + maxAgeMs).toISOString(),
    version: catalog.version,
    modelCount: Object.keys(models).length,
    models: structuredClone(models),
    defaults: structuredClone(catalog.defaults),
    compat: structuredClone(catalog.compat)
  });
}

function normalizeTakeState(state) {
  const rawCandidates = Array.isArray(state.candidates) ? state.candidates : [];
  const ids = new Set();
  const candidates = rawCandidates.map((item, index) => {
    const candidate = plainObject(item, `candidates[${index}]`);
    const id = requiredId(candidate.id, `candidates[${index}].id`);
    if (ids.has(id)) throw adapterError(`duplicate candidate id: ${id}`);
    ids.add(id);
    const createdAt = Number(candidate.createdAt ?? candidate.created_at ?? 0);
    if (!Number.isFinite(createdAt) || createdAt < 0) throw adapterError(`${id} createdAt is invalid`);
    return {
      id,
      status: requiredEnum(candidate.status, ["pending", "processing", "completed", "failed"], `${id}.status`),
      videoUrl: optionalText(candidate.videoUrl ?? candidate.video_url),
      createdAt,
      isShortlisted: Boolean(candidate.isShortlisted ?? candidate.is_starred),
      label: optionalText(candidate.label)?.slice(0, 20) || null
    };
  });
  const selectedCandidateId = optionalText(state.selectedCandidateId ?? state.selected_video_id);
  const finalTakeId = optionalText(state.finalTakeId ?? state.final_take_id);
  const isPinned = Boolean(state.isPinned ?? state.is_video_pinned);
  if (selectedCandidateId && !ids.has(selectedCandidateId)) throw adapterError("selected candidate is missing");
  if (isPinned && !selectedCandidateId) throw adapterError("pinned state requires a selected candidate");
  if (finalTakeId && !ids.has(finalTakeId)) throw adapterError("final take is missing");
  return deepFreeze({ candidates, selectedCandidateId, isPinned, finalTakeId });
}

function normalizeAssetList(value, label) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw adapterError(`${label} must be an array`);
  const ids = new Set();
  return value.map((asset, index) => {
    const normalized = structuredClone(plainObject(asset, `${label}[${index}]`));
    normalized.id = requiredId(normalized.id, `${label}[${index}].id`);
    if (ids.has(normalized.id)) throw adapterError(`${label} contains duplicate id ${normalized.id}`);
    ids.add(normalized.id);
    return deepFreeze(normalized);
  });
}

function normalizeDialogue(value) {
  if (value == null) return null;
  const dialogue = plainObject(value, "frame.dialogue");
  return {
    speaker: optionalText(dialogue.speaker),
    line: requiredText(dialogue.line, "frame.dialogue.line"),
    emotion: optionalText(dialogue.emotion),
    delivery: optionalText(dialogue.delivery)
  };
}

function normalizeOptionalObject(value, label) {
  return value == null ? null : structuredClone(plainObject(value, label));
}

function characterAppearance(characterIds, characters) {
  return normalizeIdList(characterIds, "frame.characterIds").map((id) => {
    const character = characters.find((item) => item.id === id);
    if (!character) return null;
    const fields = [character.name, character.age, character.gender];
    fields.push(character.clothing || optionalText(character.description).slice(0, 60));
    return fields.map(optionalText).filter(Boolean).join("，");
  }).filter(Boolean).join("；");
}

function movementTypeToText(camera) {
  const primary = requiredText(camera.primary, "cameraMovement.primary");
  const speed = optionalText(camera.speed) || "normal";
  const primaryText = `${SPEED_MAP[speed] ?? ""}${MOVEMENT_MAP[primary] ?? primary}`;
  const secondary = optionalText(camera.secondary);
  return secondary ? `${primaryText}，同时${MOVEMENT_MAP[secondary] ?? secondary}` : primaryText;
}

function effectiveDialogueInstructions(dialogue) {
  if (!dialogue) return "";
  return [
    optionalText(dialogue.emotion) ? `情绪：${optionalText(dialogue.emotion)}` : "",
    optionalText(dialogue.delivery) ? `演绎：${optionalText(dialogue.delivery)}` : ""
  ].filter(Boolean).join("；");
}

function assertCompletedTake(candidate, label) {
  if (candidate.status !== "completed" || !candidate.videoUrl) {
    throw adapterError(`${label} take must be completed and have a video URL`);
  }
}

function assertInsideRoot(root, target) {
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    if (!relative) return;
    throw adapterError("vendored catalog path escapes repository root");
  }
}

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw adapterError(`${label} is invalid JSON`, { cause: error });
  }
}

function replaceAt(text, position, value, replacement) {
  return `${text.slice(0, position)}${replacement}${text.slice(position + value.length)}`;
}

function normalizeIdList(value, label) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw adapterError(`${label} must be an array`);
  return Object.freeze([...new Set(value.map((item, index) => requiredId(item, `${label}[${index}]`)))]);
}

function requiredId(value, label) {
  const normalized = optionalText(value);
  if (!/^[A-Za-z0-9._:-]{1,160}$/u.test(normalized)) throw adapterError(`${label} is invalid`);
  return normalized;
}

function requiredText(value, label) {
  const normalized = optionalText(value);
  if (!normalized) throw adapterError(`${label} is required`);
  return normalized;
}

function requiredEnum(value, allowed, label) {
  const normalized = optionalText(value);
  if (!allowed.includes(normalized)) throw adapterError(`${label} is invalid: ${normalized || "(empty)"}`);
  return normalized;
}

function optionalText(value) {
  return String(value ?? "").trim();
}

function plainObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw adapterError(`${label} must be an object`);
  }
  return value;
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  Object.values(value).forEach(deepFreeze);
  return value;
}

function adapterError(message, options) {
  const error = new Error(message, options);
  error.code = "MANDRAMA_LUMENX_ADAPTER_INVALID";
  return error;
}

export {
  LUMENX_ASSET_TYPES,
  LUMENX_CATALOG_VERSION,
  LUMENX_MODEL_CATALOG_PATH,
  LUMENX_PROMPT_TYPES,
  LUMENX_UPSTREAM_LOCK,
  assembleLumenxPrompt,
  computeLumenxDialogueAudioHash,
  createLumenxShotContract,
  injectLumenxReferenceTags,
  isLumenxDialogueAudioStale,
  loadLumenxModelCatalog,
  normalizeLumenxModelCatalog,
  resolveLumenxEffectivePrompt,
  resolveLumenxEpisodeAssets,
  transitionLumenxTakeState
};
