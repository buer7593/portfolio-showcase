import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  MANDRAMA_ASSET_SCOPES,
  MANDRAMA_ASSET_TYPES,
  MANDRAMA_MEDIA_ROLES,
  createMandramaAssetConflictResolution,
  createMandramaAssetEntity,
  createMandramaAssetMediaFile,
  createMandramaAssetRevision,
  createMandramaShotAssetBinding,
  validateMandramaAssetCatalog,
  validateMandramaShotAssetBindings,
  verifyMandramaAssetMediaChecksum
} from "../src/mandrama/fusion-assets.js";
import { sha256Canonical } from "../src/mandrama/fusion-contracts.js";

test("asset identity, immutable revisions, checksummed media, and shot binding form one canonical chain", () => {
  const entity = characterEntity();
  const revisionOne = characterRevision(entity);
  const revisionTwo = createMandramaAssetRevision({
    entity,
    revision: 2,
    previousRevision: revisionOne,
    attributes: { hair: "short black", costume: "charcoal coat", canonState: "episode-02" },
    rights: authorizedRights(),
    evidence: ["approval:character-design-v2"]
  });
  const bytes = Buffer.from("immutable-first-frame", "utf8");
  const firstFrame = mediaFile(revisionTwo, "media-first", "first_frame", bytes);
  const binding = createMandramaShotAssetBinding({
    bindingId: "binding-opening",
    shotId: "shot-0201",
    targetId: "hero",
    revision: revisionTwo,
    mediaFile: firstFrame,
    referenceResponsibility: "opening_state",
    rightsCheckedAt: "2026-08-23T00:00:00.000Z",
    transfer: ["accepted pose", "wardrobe state"],
    ignore: ["background", "camera motion"],
    evidence: ["shot-plan:shot-0201"]
  });

  assert.equal(revisionTwo.previousRevisionSha256, revisionOne.sha256);
  assert.equal(firstFrame.assetRevisionSha256, revisionTwo.sha256);
  assert.equal(binding.mediaFileSha256, firstFrame.sha256);
  assert.match(binding.sha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual(verifyMandramaAssetMediaChecksum(firstFrame, bytes), {
    matches: true,
    expectedSha256: firstFrame.checksum.value,
    actualSha256: firstFrame.checksum.value,
    expectedByteLength: bytes.byteLength,
    actualByteLength: bytes.byteLength
  });
  assert.equal(verifyMandramaAssetMediaChecksum(firstFrame, Buffer.from("changed", "utf8")).matches, false);
  assert.throws(() => {
    revisionTwo.attributes.hair = "mutated";
  }, TypeError);
  assert.throws(
    () => createMandramaAssetRevision({
      entity,
      revision: 3,
      previousRevision: revisionOne,
      attributes: {},
      rights: authorizedRights(),
      evidence: ["approval:invalid-skip"]
    }),
    /advance exactly one revision/u
  );
});

test("global, series, episode, and shot scope are explicit and cannot leak parent ids", () => {
  assert.deepEqual(MANDRAMA_ASSET_SCOPES, ["global", "series", "episode", "shot"]);
  assert.deepEqual(MANDRAMA_ASSET_TYPES, ["actor", "character", "scene", "prop", "costume", "voice"]);
  const global = createMandramaAssetEntity({
    assetId: "prop-global-lamp",
    assetType: "prop",
    displayName: "黄铜台灯",
    scope: { level: "global" },
    evidence: ["catalog:global-props"]
  });
  const episode = createMandramaAssetEntity({
    assetId: "scene-ep02-roof",
    assetType: "scene",
    displayName: "雨夜天台",
    scope: { level: "episode", seriesId: "series-01", episodeId: "episode-02" },
    evidence: ["episode-bible:02"]
  });
  const shot = createMandramaAssetEntity({
    assetId: "costume-shot0201-damage",
    assetType: "costume",
    displayName: "破损风衣",
    scope: { level: "shot", seriesId: "series-01", episodeId: "episode-02", shotId: "shot-0201" },
    evidence: ["continuity:shot-0201"]
  });
  assert.equal(global.scope.level, "global");
  assert.equal(episode.scope.episodeId, "episode-02");
  assert.equal(shot.scope.shotId, "shot-0201");
  assert.throws(
    () => createMandramaAssetEntity({
      assetId: "bad-global",
      assetType: "prop",
      displayName: "错误资产",
      scope: { level: "global", seriesId: "series-01" },
      evidence: ["test:invalid"]
    }),
    /global scope cannot contain/u
  );
  assert.throws(
    () => createMandramaAssetEntity({
      assetId: "bad-episode",
      assetType: "scene",
      displayName: "缺少集号",
      scope: { level: "episode", seriesId: "series-01" },
      evidence: ["test:invalid"]
    }),
    /scope.episodeId is invalid/u
  );
});

test("same-name assets never merge implicitly and every conflict decision retains evidence", () => {
  const existing = characterEntity();
  const incoming = createMandramaAssetEntity({
    assetId: "character-hero-imported",
    assetType: "character",
    displayName: "林夏",
    scope: { level: "series", seriesId: "series-01" },
    evidence: ["import:casting-sheet"]
  });
  assert.throws(
    () => validateMandramaAssetCatalog([existing, incoming]),
    /require explicit merge, fork, replace, or ignore evidence/u
  );

  const decisions = new Map();
  for (const decision of ["merge", "fork", "replace", "ignore"]) {
    const resolution = createMandramaAssetConflictResolution({
      existing,
      incoming,
      decision,
      canonicalAssetId: decision === "merge" ? existing.assetId : undefined,
      evidence: [`review:asset-conflict-${decision}`]
    });
    decisions.set(decision, resolution);
    assert.equal(resolution.decision, decision);
    assert.deepEqual(resolution.evidence, [`review:asset-conflict-${decision}`]);
  }
  assert.deepEqual(decisions.get("merge").retainedAssetIds, [existing.assetId]);
  assert.deepEqual(decisions.get("fork").retainedAssetIds, [existing.assetId, incoming.assetId]);
  assert.deepEqual(decisions.get("replace").retainedAssetIds, [incoming.assetId]);
  assert.deepEqual(decisions.get("ignore").retainedAssetIds, [existing.assetId]);
  assert.equal(
    validateMandramaAssetCatalog([existing, incoming], [decisions.get("fork")]).conflictResolutions.length,
    1
  );
  assert.throws(
    () => createMandramaAssetConflictResolution({ existing, incoming, decision: "fork", evidence: [] }),
    /conflict evidence must be a non-empty array/u
  );
});

test("first, key, and last frame roles are singular authorities for each shot target", () => {
  assert.ok(MANDRAMA_MEDIA_ROLES.includes("first_frame"));
  assert.ok(MANDRAMA_MEDIA_ROLES.includes("key_frame"));
  assert.ok(MANDRAMA_MEDIA_ROLES.includes("last_frame"));
  const revision = characterRevision(characterEntity());
  const specifications = [
    ["first_frame", "opening_state"],
    ["key_frame", "key_state"],
    ["last_frame", "endpoint_state"]
  ];
  const bindings = specifications.map(([mediaRole, responsibility], index) => {
    const bytes = Buffer.from(`${mediaRole}-bytes`, "utf8");
    return createMandramaShotAssetBinding({
      bindingId: `binding-${index + 1}`,
      shotId: "shot-0101",
      targetId: "hero",
      revision,
      mediaFile: mediaFile(revision, `media-${index + 1}`, mediaRole, bytes),
      referenceResponsibility: responsibility,
      rightsCheckedAt: "2026-08-23T00:00:00.000Z",
      transfer: [`${responsibility} only`],
      ignore: ["all other dimensions"],
      evidence: [`shot-ref:${mediaRole}`]
    });
  });
  assert.equal(validateMandramaShotAssetBindings(bindings).length, 3);

  const duplicateBytes = Buffer.from("duplicate-opening", "utf8");
  const duplicateOpening = createMandramaShotAssetBinding({
    bindingId: "binding-duplicate-opening",
    shotId: "shot-0101",
    targetId: "hero",
    revision,
    mediaFile: mediaFile(revision, "media-duplicate", "first_frame", duplicateBytes),
    referenceResponsibility: "opening_state",
    rightsCheckedAt: "2026-08-23T00:00:00.000Z",
    transfer: ["opening state only"],
    ignore: ["all other dimensions"],
    evidence: ["shot-ref:duplicate-test"]
  });
  assert.throws(
    () => validateMandramaShotAssetBindings([...bindings, duplicateOpening]),
    /more than one opening_state authority/u
  );
  assert.throws(
    () => createMandramaShotAssetBinding({
      bindingId: "binding-wrong-role",
      shotId: "shot-0101",
      targetId: "hero",
      revision,
      mediaFile: mediaFile(revision, "media-wrong-role", "last_frame", Buffer.from("last", "utf8")),
      referenceResponsibility: "opening_state",
      rightsCheckedAt: "2026-08-23T00:00:00.000Z",
      transfer: ["opening"],
      ignore: ["endpoint"],
      evidence: ["shot-ref:wrong-role-test"]
    }),
    /last_frame may only own endpoint_state/u
  );
});

test("rights facts and explicit authorization fail closed before revision or binding", () => {
  const entity = characterEntity();
  assert.throws(
    () => createMandramaAssetRevision({
      entity,
      revision: 1,
      attributes: { hair: "black" },
      evidence: ["design:hero-v1"]
    }),
    /rights facts and authorization are required/u
  );
  assert.throws(
    () => createMandramaAssetRevision({
      entity,
      revision: 1,
      attributes: { hair: "black" },
      rights: {
        ...authorizedRights(),
        authorization: { ...authorizedRights().authorization, status: "pending" }
      },
      evidence: ["design:hero-v1"]
    }),
    /authorization must be authorized/u
  );

  const revision = characterRevision(entity);
  const bytes = Buffer.from("identity", "utf8");
  const identityMedia = mediaFile(revision, "media-identity", "identity_reference", bytes);
  const tamperedRevision = {
    ...revision,
    rights: {
      ...revision.rights,
      authorization: { ...revision.rights.authorization, status: "revoked" }
    }
  };
  assert.throws(
    () => createMandramaShotAssetBinding({
      bindingId: "binding-tampered-rights",
      shotId: "shot-0101",
      targetId: "hero",
      revision: tamperedRevision,
      mediaFile: identityMedia,
      referenceResponsibility: "identity",
      rightsCheckedAt: "2026-08-23T00:00:00.000Z",
      transfer: ["identity"],
      ignore: ["motion"],
      evidence: ["test:tampered-rights"]
    }),
    /canonical hash is invalid/u
  );

  const expiringRevision = createMandramaAssetRevision({
    entity,
    revision: 1,
    attributes: { hair: "black" },
    rights: {
      ...authorizedRights(),
      authorization: {
        ...authorizedRights().authorization,
        expiresAt: "2026-08-23T01:00:00.000Z"
      }
    },
    evidence: ["design:expiring-rights"]
  });
  const expiringMedia = mediaFile(expiringRevision, "media-expiring", "identity_reference", bytes);
  assert.throws(() => createMandramaShotAssetBinding({
    bindingId: "binding-expired-rights",
    shotId: "shot-0101",
    targetId: "hero",
    revision: expiringRevision,
    mediaFile: expiringMedia,
    referenceResponsibility: "identity",
    rightsCheckedAt: "2026-08-23T01:00:00.000Z",
    transfer: ["identity"],
    ignore: ["motion"],
    evidence: ["test:expired-rights"]
  }), /authorization is expired/u);

  const forgedPayload = {
    schemaVersion: 1,
    kind: "asset_entity",
    assetId: "forged-asset",
    assetType: "vehicle",
    displayName: "伪造资产",
    nameKey: "伪造资产",
    scope: { level: "global" },
    evidence: ["test:forged"]
  };
  const forgedEntity = Object.freeze({
    ...forgedPayload,
    sha256: sha256Canonical(forgedPayload)
  });
  assert.throws(
    () => validateMandramaAssetCatalog([forgedEntity]),
    /assetType is invalid/u
  );
});

function characterEntity() {
  return createMandramaAssetEntity({
    assetId: "character-hero",
    assetType: "character",
    displayName: "林夏",
    scope: { level: "series", seriesId: "series-01" },
    evidence: ["series-bible:character-hero"]
  });
}

function characterRevision(entity) {
  return createMandramaAssetRevision({
    entity,
    revision: 1,
    attributes: { hair: "long black", costume: "charcoal coat" },
    rights: authorizedRights(),
    evidence: ["approval:character-design-v1"]
  });
}

function authorizedRights() {
  return {
    facts: [{
      factType: "ownership",
      statement: "Original fictional character owned by the project.",
      evidence: ["rights-ledger:character-hero"]
    }],
    authorization: {
      status: "authorized",
      holder: "project-owner",
      allowedUses: ["development", "generation", "distribution"],
      territories: ["worldwide"],
      expiresAt: null,
      evidence: ["approval:rights-20260823"]
    }
  };
}

function mediaFile(revision, mediaId, mediaRole, bytes) {
  return createMandramaAssetMediaFile({
    mediaId,
    revision,
    mediaRole,
    mimeType: "image/png",
    byteLength: bytes.byteLength,
    checksumSha256: createHash("sha256").update(bytes).digest("hex"),
    contentBytes: bytes,
    storageRef: `asset://${mediaId}.png`,
    evidence: [`ingest:${mediaId}`]
  });
}
