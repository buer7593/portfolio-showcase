import { createHash } from "node:crypto";

import { FUSION_SCHEMA_VERSION, canonicalJson, sha256Canonical } from "./fusion-contracts.js";

const MANDRAMA_ASSET_TYPES = Object.freeze([
  "actor",
  "character",
  "scene",
  "prop",
  "costume",
  "voice"
]);

const MANDRAMA_ASSET_SCOPES = Object.freeze([
  "global",
  "series",
  "episode",
  "shot"
]);

const MANDRAMA_MEDIA_ROLES = Object.freeze([
  "source",
  "identity_reference",
  "appearance_reference",
  "environment_reference",
  "prop_reference",
  "costume_reference",
  "voice_reference",
  "motion_reference",
  "style_reference",
  "first_frame",
  "key_frame",
  "last_frame"
]);

const MANDRAMA_REFERENCE_RESPONSIBILITIES = Object.freeze([
  "identity",
  "likeness",
  "character_design",
  "environment",
  "prop_geometry",
  "costume",
  "voice",
  "motion",
  "style",
  "opening_state",
  "key_state",
  "endpoint_state"
]);

const MANDRAMA_CONFLICT_DECISIONS = Object.freeze([
  "merge",
  "fork",
  "replace",
  "ignore"
]);

const RIGHTS_FACT_TYPES = Object.freeze([
  "ownership",
  "license",
  "permission",
  "public_domain",
  "stock_license",
  "self_recorded"
]);

const FRAME_RESPONSIBILITY_BY_ROLE = Object.freeze({
  first_frame: "opening_state",
  key_frame: "key_state",
  last_frame: "endpoint_state"
});

function createMandramaAssetEntity(input = {}) {
  const entity = {
    schemaVersion: FUSION_SCHEMA_VERSION,
    kind: "asset_entity",
    assetId: requiredIdentifier(input.assetId, "assetId"),
    assetType: requiredEnum(input.assetType, MANDRAMA_ASSET_TYPES, "assetType"),
    displayName: requiredText(input.displayName, "displayName"),
    nameKey: normalizeNameKey(input.displayName),
    scope: normalizeScope(input.scope),
    evidence: normalizeEvidence(input.evidence, "asset evidence")
  };
  return freezeHashed(entity);
}

function createMandramaAssetRevision(input = {}) {
  const entity = validateAssetEntity(input.entity);
  const revision = positiveInteger(input.revision, "revision");
  const previousRevision = input.previousRevision == null
    ? null
    : validateAssetRevision(input.previousRevision);
  if (revision === 1 && previousRevision !== null) {
    throw assetError("revision 1 cannot have a previous revision");
  }
  if (revision > 1) {
    if (!previousRevision) throw assetError("revision greater than 1 requires the immutable previous revision");
    if (previousRevision.assetId !== entity.assetId || previousRevision.entitySha256 !== entity.sha256) {
      throw assetError("previous revision belongs to a different asset entity");
    }
    if (previousRevision.revision !== revision - 1) {
      throw assetError("asset revisions must advance exactly one revision at a time");
    }
  }
  const record = {
    schemaVersion: FUSION_SCHEMA_VERSION,
    kind: "asset_revision",
    assetId: entity.assetId,
    assetType: entity.assetType,
    entitySha256: entity.sha256,
    revision,
    previousRevisionSha256: previousRevision?.sha256 || null,
    attributes: normalizeAttributes(input.attributes),
    rights: normalizeRights(input.rights),
    evidence: normalizeEvidence(input.evidence, "revision evidence")
  };
  return freezeHashed(record);
}

function createMandramaAssetMediaFile(input = {}) {
  const revision = validateAssetRevision(input.revision);
  const mediaRole = requiredEnum(input.mediaRole, MANDRAMA_MEDIA_ROLES, "mediaRole");
  const mimeType = normalizeMimeType(input.mimeType);
  if (Object.hasOwn(FRAME_RESPONSIBILITY_BY_ROLE, mediaRole) && !mimeType.startsWith("image/")) {
    throw assetError(`${mediaRole} must use an image media file`);
  }
  if (mediaRole === "voice_reference" && !mimeType.startsWith("audio/")) {
    throw assetError("voice_reference must use an audio media file");
  }
  const checksumSha256 = requiredSha256(input.checksumSha256, "checksumSha256");
  const byteLength = positiveInteger(input.byteLength, "byteLength");
  if (input.contentBytes != null) {
    const contentBytes = normalizeBytes(input.contentBytes);
    if (contentBytes.byteLength !== byteLength) throw assetError("media byteLength does not match contentBytes");
    const actual = createHash("sha256").update(contentBytes).digest("hex");
    if (actual !== checksumSha256) throw assetError("media checksum does not match contentBytes");
  }
  const media = {
    schemaVersion: FUSION_SCHEMA_VERSION,
    kind: "asset_media_file",
    mediaId: requiredIdentifier(input.mediaId, "mediaId"),
    assetId: revision.assetId,
    assetRevision: revision.revision,
    assetRevisionSha256: revision.sha256,
    mediaRole,
    mimeType,
    byteLength,
    storageRef: requiredText(input.storageRef, "storageRef"),
    checksum: {
      algorithm: "sha256",
      value: checksumSha256
    },
    evidence: normalizeEvidence(input.evidence, "media evidence")
  };
  return freezeHashed(media);
}

function verifyMandramaAssetMediaChecksum(mediaFile, contentBytes) {
  const media = validateAssetMediaFile(mediaFile);
  const bytes = normalizeBytes(contentBytes);
  const actual = createHash("sha256").update(bytes).digest("hex");
  return deepFreeze({
    matches: bytes.byteLength === media.byteLength && actual === media.checksum.value,
    expectedSha256: media.checksum.value,
    actualSha256: actual,
    expectedByteLength: media.byteLength,
    actualByteLength: bytes.byteLength
  });
}

function createMandramaShotAssetBinding(input = {}) {
  const revision = validateAssetRevision(input.revision);
  const mediaFile = validateAssetMediaFile(input.mediaFile);
  if (mediaFile.assetId !== revision.assetId || mediaFile.assetRevisionSha256 !== revision.sha256) {
    throw assetError("shot binding media file does not belong to the supplied asset revision");
  }
  if (revision.rights.authorization.status !== "authorized") {
    throw assetError("shot binding requires an authorized asset revision");
  }
  const rightsCheckedAt = strictTimestamp(input.rightsCheckedAt, "rightsCheckedAt");
  const rightsExpiresAt = revision.rights.authorization.expiresAt;
  if (rightsExpiresAt && Date.parse(rightsCheckedAt) >= Date.parse(rightsExpiresAt)) {
    throw assetError("shot binding rights authorization is expired");
  }
  const referenceResponsibility = requiredEnum(
    input.referenceResponsibility,
    MANDRAMA_REFERENCE_RESPONSIBILITIES,
    "referenceResponsibility"
  );
  const requiredFrameResponsibility = FRAME_RESPONSIBILITY_BY_ROLE[mediaFile.mediaRole];
  if (requiredFrameResponsibility && requiredFrameResponsibility !== referenceResponsibility) {
    throw assetError(`${mediaFile.mediaRole} may only own ${requiredFrameResponsibility}`);
  }
  if (referenceResponsibility === "voice" && mediaFile.mediaRole !== "voice_reference") {
    throw assetError("voice responsibility requires voice_reference media");
  }
  if (["identity", "likeness", "character_design"].includes(referenceResponsibility)
    && !["actor", "character"].includes(revision.assetType)) {
    throw assetError(`${referenceResponsibility} requires an actor or character asset`);
  }
  const requiredAssetType = {
    environment: "scene",
    prop_geometry: "prop",
    costume: "costume",
    voice: "voice"
  }[referenceResponsibility];
  if (requiredAssetType && revision.assetType !== requiredAssetType) {
    throw assetError(`${referenceResponsibility} requires a ${requiredAssetType} asset`);
  }
  const binding = {
    schemaVersion: FUSION_SCHEMA_VERSION,
    kind: "shot_asset_binding",
    bindingId: requiredIdentifier(input.bindingId, "bindingId"),
    shotId: requiredIdentifier(input.shotId, "shotId"),
    targetId: requiredIdentifier(input.targetId, "targetId"),
    assetId: revision.assetId,
    assetRevision: revision.revision,
    assetRevisionSha256: revision.sha256,
    mediaId: mediaFile.mediaId,
    mediaFileSha256: mediaFile.sha256,
    mediaRole: mediaFile.mediaRole,
    referenceResponsibility,
    rightsCheckedAt,
    transfer: normalizeTextArray(input.transfer, "transfer", true),
    ignore: normalizeTextArray(input.ignore, "ignore", true),
    evidence: normalizeEvidence(input.evidence, "binding evidence")
  };
  return freezeHashed(binding);
}

function validateMandramaShotAssetBindings(bindings) {
  if (!Array.isArray(bindings) || bindings.length === 0) {
    throw assetError("shot asset bindings must be a non-empty array");
  }
  const bindingIds = new Set();
  const responsibilityOwners = new Map();
  const frameRoleOwners = new Map();
  const normalized = bindings.map((binding) => validateShotAssetBinding(binding));
  for (const binding of normalized) {
    if (bindingIds.has(binding.bindingId)) throw assetError(`duplicate bindingId ${binding.bindingId}`);
    bindingIds.add(binding.bindingId);
    const responsibilityKey = `${binding.shotId}\u0000${binding.targetId}\u0000${binding.referenceResponsibility}`;
    if (responsibilityOwners.has(responsibilityKey)) {
      throw assetError(
        `shot ${binding.shotId} target ${binding.targetId} has more than one ${binding.referenceResponsibility} authority`
      );
    }
    responsibilityOwners.set(responsibilityKey, binding.bindingId);
    if (Object.hasOwn(FRAME_RESPONSIBILITY_BY_ROLE, binding.mediaRole)) {
      const frameKey = `${binding.shotId}\u0000${binding.targetId}\u0000${binding.mediaRole}`;
      if (frameRoleOwners.has(frameKey)) {
        throw assetError(`shot ${binding.shotId} target ${binding.targetId} has more than one ${binding.mediaRole}`);
      }
      frameRoleOwners.set(frameKey, binding.bindingId);
    }
  }
  return Object.freeze(normalized);
}

function createMandramaAssetConflictResolution(input = {}) {
  const existing = validateAssetEntity(input.existing);
  const incoming = validateAssetEntity(input.incoming);
  if (existing.assetId === incoming.assetId) {
    throw assetError("assetId reuse is a revision operation, not a name-conflict resolution");
  }
  if (existing.nameKey !== incoming.nameKey) {
    throw assetError("asset conflict resolution requires the same normalized name");
  }
  const decision = requiredEnum(input.decision, MANDRAMA_CONFLICT_DECISIONS, "decision");
  const evidence = normalizeEvidence(input.evidence, "conflict evidence");
  let retainedAssetIds;
  if (decision === "merge") {
    if (existing.assetType !== incoming.assetType || canonicalJson(existing.scope) !== canonicalJson(incoming.scope)) {
      throw assetError("merge requires the same asset type and scope; use fork, replace, or ignore");
    }
    const canonicalAssetId = requiredIdentifier(input.canonicalAssetId, "canonicalAssetId");
    if (![existing.assetId, incoming.assetId].includes(canonicalAssetId)) {
      throw assetError("canonicalAssetId must identify one side of the merge");
    }
    retainedAssetIds = [canonicalAssetId];
  } else if (decision === "fork") {
    retainedAssetIds = [existing.assetId, incoming.assetId];
  } else if (decision === "replace") {
    retainedAssetIds = [incoming.assetId];
  } else {
    retainedAssetIds = [existing.assetId];
  }
  return freezeHashed({
    schemaVersion: FUSION_SCHEMA_VERSION,
    kind: "asset_conflict_resolution",
    conflictKey: sha256Canonical({
      nameKey: existing.nameKey,
      assetIds: [existing.assetId, incoming.assetId].sort()
    }),
    nameKey: existing.nameKey,
    existingAssetId: existing.assetId,
    incomingAssetId: incoming.assetId,
    decision,
    retainedAssetIds,
    evidence
  });
}

function validateMandramaAssetCatalog(entities, conflictResolutions = []) {
  if (!Array.isArray(entities)) throw assetError("asset catalog must be an array");
  if (!Array.isArray(conflictResolutions)) throw assetError("conflict resolutions must be an array");
  const normalized = entities.map((entity) => validateAssetEntity(entity));
  const ids = new Set();
  for (const entity of normalized) {
    if (ids.has(entity.assetId)) throw assetError(`duplicate assetId ${entity.assetId}`);
    ids.add(entity.assetId);
  }
  const resolutions = conflictResolutions.map((resolution) => validateConflictResolution(resolution));
  for (const resolution of resolutions) {
    if (!ids.has(resolution.existingAssetId) || !ids.has(resolution.incomingAssetId)) {
      throw assetError("conflict resolution references an asset outside the catalog");
    }
  }
  const resolutionKeys = new Set(resolutions.map((resolution) => resolution.conflictKey));
  for (let leftIndex = 0; leftIndex < normalized.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < normalized.length; rightIndex += 1) {
      const left = normalized[leftIndex];
      const right = normalized[rightIndex];
      if (left.nameKey !== right.nameKey) continue;
      const conflictKey = sha256Canonical({
        nameKey: left.nameKey,
        assetIds: [left.assetId, right.assetId].sort()
      });
      if (!resolutionKeys.has(conflictKey)) {
        throw assetError(
          `same-name assets ${left.assetId} and ${right.assetId} require explicit merge, fork, replace, or ignore evidence`
        );
      }
    }
  }
  return deepFreeze({ entities: normalized, conflictResolutions: resolutions });
}

function normalizeScope(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw assetError("scope must be an object");
  const level = requiredEnum(value.level, MANDRAMA_ASSET_SCOPES, "scope.level");
  if (level === "global") {
    if (value.seriesId != null || value.episodeId != null || value.shotId != null) {
      throw assetError("global scope cannot contain series, episode, or shot ids");
    }
    return Object.freeze({ level });
  }
  const seriesId = requiredIdentifier(value.seriesId, "scope.seriesId");
  if (level === "series") {
    if (value.episodeId != null || value.shotId != null) throw assetError("series scope cannot contain episode or shot ids");
    return Object.freeze({ level, seriesId });
  }
  const episodeId = requiredIdentifier(value.episodeId, "scope.episodeId");
  if (level === "episode") {
    if (value.shotId != null) throw assetError("episode scope cannot contain a shot id");
    return Object.freeze({ level, seriesId, episodeId });
  }
  return Object.freeze({
    level,
    seriesId,
    episodeId,
    shotId: requiredIdentifier(value.shotId, "scope.shotId")
  });
}

function normalizeRights(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw assetError("rights facts and authorization are required");
  }
  if (!Array.isArray(value.facts) || value.facts.length === 0) throw assetError("rights facts are required");
  const facts = value.facts.map((fact, index) => {
    if (!fact || typeof fact !== "object" || Array.isArray(fact)) throw assetError(`rights fact ${index + 1} is invalid`);
    return {
      factType: requiredEnum(fact.factType, RIGHTS_FACT_TYPES, `rights fact ${index + 1}.factType`),
      statement: requiredText(fact.statement, `rights fact ${index + 1}.statement`),
      evidence: normalizeEvidence(fact.evidence, `rights fact ${index + 1}.evidence`)
    };
  });
  const authorization = value.authorization;
  if (!authorization || typeof authorization !== "object" || Array.isArray(authorization)) {
    throw assetError("rights authorization is required");
  }
  if (authorization.status !== "authorized") throw assetError("rights authorization must be authorized");
  return deepFreeze({
    facts,
    authorization: {
      status: "authorized",
      holder: requiredText(authorization.holder, "rights authorization holder"),
      allowedUses: normalizeTextArray(authorization.allowedUses, "rights allowedUses", true),
      territories: normalizeTextArray(authorization.territories, "rights territories", true),
      expiresAt: authorization.expiresAt == null ? null : strictTimestamp(authorization.expiresAt, "rights expiresAt"),
      evidence: normalizeEvidence(authorization.evidence, "rights authorization evidence")
    }
  });
}

function normalizeAttributes(value) {
  if (!isPlainObject(value)) throw assetError("revision attributes must be an object");
  assertJsonValue(value, "revision attributes");
  return structuredClone(value);
}

function validateAssetEntity(value) {
  assertKindAndHash(value, "asset_entity", [
    "schemaVersion", "kind", "assetId", "assetType", "displayName", "nameKey", "scope", "evidence"
  ]);
  assertSchemaVersion(value.schemaVersion);
  requiredIdentifier(value.assetId, "assetId");
  requiredEnum(value.assetType, MANDRAMA_ASSET_TYPES, "assetType");
  if (value.nameKey !== normalizeNameKey(value.displayName)) throw assetError("asset entity nameKey is not canonical");
  if (canonicalJson(value.scope) !== canonicalJson(normalizeScope(value.scope))) {
    throw assetError("asset entity scope is not canonical");
  }
  normalizeEvidence(value.evidence, "asset evidence");
  return value;
}

function validateAssetRevision(value) {
  assertKindAndHash(value, "asset_revision", [
    "schemaVersion", "kind", "assetId", "assetType", "entitySha256", "revision",
    "previousRevisionSha256", "attributes", "rights", "evidence"
  ]);
  assertSchemaVersion(value.schemaVersion);
  requiredIdentifier(value.assetId, "assetId");
  requiredEnum(value.assetType, MANDRAMA_ASSET_TYPES, "assetType");
  requiredSha256(value.entitySha256, "entitySha256");
  const revision = positiveInteger(value.revision, "revision");
  if (revision === 1 && value.previousRevisionSha256 !== null) {
    throw assetError("revision 1 must not reference a previous revision");
  }
  if (revision > 1) requiredSha256(value.previousRevisionSha256, "previousRevisionSha256");
  normalizeAttributes(value.attributes);
  normalizeRights(value.rights);
  normalizeEvidence(value.evidence, "revision evidence");
  if (value.rights?.authorization?.status !== "authorized") throw assetError("asset revision rights are not authorized");
  return value;
}

function validateAssetMediaFile(value) {
  assertKindAndHash(value, "asset_media_file", [
    "schemaVersion", "kind", "mediaId", "assetId", "assetRevision", "assetRevisionSha256",
    "mediaRole", "mimeType", "byteLength", "storageRef", "checksum", "evidence"
  ]);
  assertSchemaVersion(value.schemaVersion);
  requiredIdentifier(value.mediaId, "mediaId");
  requiredIdentifier(value.assetId, "assetId");
  positiveInteger(value.assetRevision, "assetRevision");
  requiredSha256(value.assetRevisionSha256, "assetRevisionSha256");
  const mediaRole = requiredEnum(value.mediaRole, MANDRAMA_MEDIA_ROLES, "mediaRole");
  const mimeType = normalizeMimeType(value.mimeType);
  if (Object.hasOwn(FRAME_RESPONSIBILITY_BY_ROLE, mediaRole) && !mimeType.startsWith("image/")) {
    throw assetError(`${mediaRole} must use an image media file`);
  }
  if (mediaRole === "voice_reference" && !mimeType.startsWith("audio/")) {
    throw assetError("voice_reference must use an audio media file");
  }
  positiveInteger(value.byteLength, "byteLength");
  requiredText(value.storageRef, "storageRef");
  if (value.checksum?.algorithm !== "sha256") throw assetError("media checksum algorithm must be sha256");
  requiredSha256(value.checksum?.value, "media checksum value");
  normalizeEvidence(value.evidence, "media evidence");
  return value;
}

function validateShotAssetBinding(value) {
  assertKindAndHash(value, "shot_asset_binding", [
    "schemaVersion", "kind", "bindingId", "shotId", "targetId", "assetId", "assetRevision",
    "assetRevisionSha256", "mediaId", "mediaFileSha256", "mediaRole", "referenceResponsibility",
    "rightsCheckedAt", "transfer", "ignore", "evidence"
  ]);
  assertSchemaVersion(value.schemaVersion);
  for (const field of ["bindingId", "shotId", "targetId", "assetId", "mediaId"]) {
    requiredIdentifier(value[field], field);
  }
  positiveInteger(value.assetRevision, "assetRevision");
  requiredSha256(value.assetRevisionSha256, "assetRevisionSha256");
  requiredSha256(value.mediaFileSha256, "mediaFileSha256");
  const mediaRole = requiredEnum(value.mediaRole, MANDRAMA_MEDIA_ROLES, "mediaRole");
  const responsibility = requiredEnum(
    value.referenceResponsibility,
    MANDRAMA_REFERENCE_RESPONSIBILITIES,
    "referenceResponsibility"
  );
  strictTimestamp(value.rightsCheckedAt, "rightsCheckedAt");
  if (FRAME_RESPONSIBILITY_BY_ROLE[mediaRole]
    && FRAME_RESPONSIBILITY_BY_ROLE[mediaRole] !== responsibility) {
    throw assetError(`${mediaRole} may only own ${FRAME_RESPONSIBILITY_BY_ROLE[mediaRole]}`);
  }
  normalizeTextArray(value.transfer, "transfer", true);
  normalizeTextArray(value.ignore, "ignore", true);
  normalizeEvidence(value.evidence, "binding evidence");
  return value;
}

function validateConflictResolution(value) {
  assertKindAndHash(value, "asset_conflict_resolution", [
    "schemaVersion", "kind", "conflictKey", "nameKey", "existingAssetId", "incomingAssetId",
    "decision", "retainedAssetIds", "evidence"
  ]);
  assertSchemaVersion(value.schemaVersion);
  requiredSha256(value.conflictKey, "conflictKey");
  requiredText(value.nameKey, "nameKey");
  requiredIdentifier(value.existingAssetId, "existingAssetId");
  requiredIdentifier(value.incomingAssetId, "incomingAssetId");
  requiredEnum(value.decision, MANDRAMA_CONFLICT_DECISIONS, "decision");
  normalizeTextArray(value.retainedAssetIds, "retainedAssetIds", true)
    .forEach((assetId) => requiredIdentifier(assetId, "retainedAssetId"));
  normalizeEvidence(value.evidence, "conflict evidence");
  return value;
}

function assertKindAndHash(value, expectedKind, payloadKeys) {
  if (!value || typeof value !== "object" || value.kind !== expectedKind) {
    throw assetError(`expected immutable ${expectedKind} contract`);
  }
  const payload = Object.fromEntries(payloadKeys.map((key) => [key, value[key]]));
  if (value.sha256 !== sha256Canonical(payload)) throw assetError(`${expectedKind} canonical hash is invalid`);
}

function freezeHashed(payload) {
  const cloned = structuredClone(payload);
  return deepFreeze({ ...cloned, sha256: sha256Canonical(cloned) });
}

function normalizeNameKey(value) {
  return requiredText(value, "displayName").normalize("NFKC").toLocaleLowerCase("zh-CN");
}

function normalizeEvidence(value, label) {
  return normalizeTextArray(value, label, true);
}

function normalizeTextArray(value, label, required) {
  if (!Array.isArray(value) || (required && value.length === 0)) {
    throw assetError(`${label} must be a non-empty array`);
  }
  const normalized = value.map((item) => requiredText(item, label));
  if (new Set(normalized).size !== normalized.length) throw assetError(`${label} contains duplicates`);
  return normalized;
}

function normalizeMimeType(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/u.test(normalized)) throw assetError("mimeType is invalid");
  return normalized;
}

function normalizeBytes(value) {
  if (!(value instanceof Uint8Array)) throw assetError("contentBytes must be a Uint8Array");
  return value;
}

function assertSchemaVersion(value) {
  if (value !== FUSION_SCHEMA_VERSION) throw assetError(`schemaVersion must be ${FUSION_SCHEMA_VERSION}`);
}

function assertJsonValue(value, label) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (Array.isArray(value)) {
    value.forEach((item) => assertJsonValue(item, label));
    return;
  }
  if (isPlainObject(value)) {
    Object.values(value).forEach((item) => assertJsonValue(item, label));
    return;
  }
  throw assetError(`${label} must contain strict JSON values only`);
}

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function requiredIdentifier(value, label) {
  if (typeof value !== "string") throw assetError(`${label} is invalid`);
  const normalized = value.trim();
  if (!/^[A-Za-z0-9._:-]{1,160}$/u.test(normalized)) throw assetError(`${label} is invalid`);
  return normalized;
}

function requiredSha256(value, label) {
  if (typeof value !== "string") throw assetError(`${label} must be lowercase SHA-256`);
  const normalized = value.trim();
  if (!/^[a-f0-9]{64}$/u.test(normalized)) throw assetError(`${label} must be lowercase SHA-256`);
  return normalized;
}

function requiredText(value, label) {
  if (typeof value !== "string") throw assetError(`${label} is required`);
  const normalized = value.trim();
  if (!normalized) throw assetError(`${label} is required`);
  return normalized;
}

function strictTimestamp(value, label) {
  const normalized = requiredText(value, label);
  const timestamp = Date.parse(normalized);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== normalized) {
    throw assetError(`${label} must be an ISO-8601 UTC timestamp`);
  }
  return normalized;
}

function requiredEnum(value, allowed, label) {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!allowed.includes(normalized)) throw assetError(`${label} is invalid: ${normalized || "(empty)"}`);
  return normalized;
}

function positiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) throw assetError(`${label} must be a positive integer`);
  return value;
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function assetError(message) {
  const error = new Error(message);
  error.code = "MANDRAMA_FUSION_ASSET_INVALID";
  return error;
}

// Product identity locks use physical, immutable library versions. They describe
// reference responsibility, not a claim that a generated face passed visual QA.
export function identityConstraints(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !["preserve", "allow"].includes(key))) throw identityError(422, "主体约束格式无效");
  const preserve = typeof value.preserve === "string" ? value.preserve.trim() : "";
  const allow = value.allow === undefined ? "" : typeof value.allow === "string" ? value.allow.trim() : null;
  if (!preserve || preserve.length > 1200 || allow === null || allow.length > 1200 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(preserve + allow)) throw identityError(422, "请填写主体保留特征，单项最多1200字");
  return { preserve, allow };
}

export function createIdentityLock({ pin, constraints, actor, revision, lockedAt }) {
  const lock = { schemaVersion: 1, ...pin, constraints: identityConstraints(constraints), actor, revision, lockedAt };
  return { ...lock, sha256OfLock: sha256Canonical(lock) };
}

export function shotIdentitySnapshot(episode, shot) {
  const selected = (shot.assetIds || []).map(id => (episode.assets || []).find(asset => asset.id === id));
  if (!selected.some(asset => asset?.identityLock)) return null;
  const subjects = selected.map(asset => {
    const lock = asset?.identityLock;
    if (!lock) throw identityError(409, "本镜头部分母版尚未锁定主体，请先完成全部引用母版的身份锁");
    const { sha256OfLock, ...payload } = lock;
    if (sha256OfLock !== sha256Canonical(payload) || lock.assetId !== asset.libraryAssetId || lock.sha256 !== asset.sha256 || !/^av-/.test(lock.assetVersionId || "") || !/^[a-f0-9]{64}$/.test(lock.sha256 || "")) throw identityError(409, "主体身份锁与原文件不一致，请重新锁定");
    return { id: asset.id, name: asset.name, kind: asset.kind, ...structuredClone(lock) };
  });
  return { subjects, sha256: sha256Canonical(subjects) };
}

export function identityPrompt(snapshot) {
  if (!snapshot) return "";
  return "\n主体一致性约束（按参考图身份，动作与构图以镜头要求为准）：\n" + snapshot.subjects.map((subject, index) =>
    `${index + 1}. ${subject.name}：保留 ${subject.constraints.preserve}。允许变化：${subject.constraints.allow || "仅镜头要求的动作、视角和光照，不改变身份特征"}。`).join("\n");
}

function identityError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode, code: "MANDRAMA_IDENTITY_LOCK_INVALID" });
}

export {
  MANDRAMA_ASSET_SCOPES,
  MANDRAMA_ASSET_TYPES,
  MANDRAMA_CONFLICT_DECISIONS,
  MANDRAMA_MEDIA_ROLES,
  MANDRAMA_REFERENCE_RESPONSIBILITIES,
  createMandramaAssetConflictResolution,
  createMandramaAssetEntity,
  createMandramaAssetMediaFile,
  createMandramaAssetRevision,
  createMandramaShotAssetBinding,
  validateMandramaAssetCatalog,
  validateMandramaShotAssetBindings,
  verifyMandramaAssetMediaChecksum
};
