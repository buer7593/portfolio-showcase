import assert from "node:assert/strict";
import test from "node:test";

import {
  MANDRAMA_LEGACY_STAGE_MAP,
  MANDRAMA_STAGES,
  MANDRAMA_WORKFLOW_VERSION,
  createEpisode,
  createSourceVersion,
  invalidateEpisodeDownstream,
  normalizeProject,
  normalizeShot,
  recomputeStageStates
} from "../mandrama-store.js";
import { projectToFusionProjection } from "../src/mandrama/fusion-projection.js";

const APPROVED_AT = "2026-08-25T00:00:00.000Z";
const HASH = "a".repeat(64);

function approvedEpisode(overrides = {}) {
  return createEpisode({
    id: "episode-1",
    title: "第一集",
    script: { content: "第一集剧本", approvedAt: APPROVED_AT, approvedBy: "user" },
    ...overrides
  }, 0);
}

function workflowProject(episode) {
  return {
    id: "project-assets-first",
    owner: "owner-a",
    title: "资产优先",
    revision: 1,
    status: "active",
    sourceVersions: [createSourceVersion({ kind: "episode_scripts", mode: "original", content: "已批准剧本" })],
    workingDrafts: [],
    series: { episodeCount: 1, targetDurationSeconds: 60, version: 1, sha256: HASH },
    episodes: [episode],
    approvals: [],
    artifacts: [],
    videoAttempts: [],
    reports: [],
    stageStates: {},
    workflow: { schemaVersion: MANDRAMA_WORKFLOW_VERSION }
  };
}

test("formal workflow exposes the asset-first eight-stage order and legacy number mapping", () => {
  assert.deepEqual(MANDRAMA_STAGES.map(({ number, id, title }) => ({ number, id, title })), [
    { number: 1, id: "intake", title: "内容接入与正史体检" },
    { number: 2, id: "series", title: "总设定与卷章规划" },
    { number: 3, id: "episodes", title: "章节与分集剧本" },
    { number: 4, id: "assets", title: "角色、场景与道具资产" },
    { number: 5, id: "storyboard", title: "导演与分镜" },
    { number: 6, id: "roughcut", title: "静态分镜" },
    { number: 7, id: "dynamic", title: "动态镜头" },
    { number: 8, id: "delivery", title: "验收与交付" }
  ]);
  assert.deepEqual(
    MANDRAMA_LEGACY_STAGE_MAP.filter((item) => ["assets", "storyboard"].includes(item.legacyId)),
    [
      { legacyNumber: 4, legacyId: "storyboard", currentNumber: 5, currentId: "storyboard" },
      { legacyNumber: 5, legacyId: "assets", currentNumber: 4, currentId: "assets" }
    ]
  );
});

test("scripts unlock assets, assets unlock director storyboards, and the projection recommends one next step", () => {
  const project = workflowProject(approvedEpisode());
  recomputeStageStates(project);
  assert.equal(project.stageStates.episodes.status, "completed");
  assert.equal(project.stageStates.assets.status, "available");
  assert.equal(project.stageStates.storyboard.status, "locked");
  assert.equal(project.activeStage, "assets");
  assert.equal(project.nextStageId, "assets");
  assert.match(project.nextAction, /角色、场景与道具/u);
  assert.deepEqual(project.workflow.order, [
    "intake", "series", "episodes", "assets", "storyboard", "roughcut", "dynamic", "delivery"
  ]);

  project.episodes[0].assets = [{ id: "asset-1", kind: "character", version: 1 }];
  recomputeStageStates(project);
  assert.equal(project.stageStates.assets.status, "completed");
  assert.equal(project.stageStates.storyboard.status, "available");
  assert.equal(project.activeStage, "storyboard");

  project.episodes[0].shots = [normalizeShot({ id: "shot-1", assetIds: ["asset-1"] }, 0)];
  recomputeStageStates(project);
  assert.equal(project.stageStates.storyboard.status, "completed");
  assert.equal(project.stageStates.roughcut.status, "available");

  project.episodes[0].roughcut = { version: 1, artifactHash: HASH };
  project.episodes[0].dynamic = {
    estimates: [],
    confirmations: [],
    candidates: [{ id: "take-1", shotId: "shot-1", selected: true }]
  };
  recomputeStageStates(project);
  assert.equal(project.stageStates.dynamic.status, "completed");
  assert.equal(project.stageStates.delivery.status, "available");

  project.episodes[0].delivery = { version: 1, artifactHash: HASH };
  recomputeStageStates(project);
  assert.equal(project.status, "completed");
  assert.equal(project.nextStageId, null);
  assert.match(project.nextAction, /已完成/u);
});

test("episode invalidation follows exact asset-first dependencies", () => {
  const completeEpisode = approvedEpisode({
    assets: [{ id: "asset-1" }],
    shots: [normalizeShot({ id: "shot-1", assetIds: ["asset-1"] }, 0)],
    roughcut: { artifactHash: HASH },
    dynamic: { estimates: [{}], confirmations: [{}], candidates: [{ id: "take-1", shotId: "shot-1", selected: true }] },
    delivery: { artifactHash: HASH }
  });

  const fromStoryboard = structuredClone(completeEpisode);
  invalidateEpisodeDownstream(fromStoryboard, "storyboard");
  assert.equal(fromStoryboard.assets.length, 1);
  assert.deepEqual(fromStoryboard.shots, []);
  assert.equal(fromStoryboard.roughcut, null);
  assert.deepEqual(fromStoryboard.dynamic, { estimates: [], confirmations: [], candidates: [] });
  assert.equal(fromStoryboard.delivery, null);
  assert.equal(fromStoryboard.invalidationEvents.length, 1);
  assert.equal(fromStoryboard.invalidationEvents[0].fromStage, "storyboard");
  assert.deepEqual(fromStoryboard.invalidationEvents[0].invalidatedRefs.assetIds, ["asset-1"]);
  assert.deepEqual(fromStoryboard.invalidationEvents[0].invalidatedRefs.shotIds, ["shot-1"]);

  const fromAssets = structuredClone(completeEpisode);
  invalidateEpisodeDownstream(fromAssets, "assets");
  assert.deepEqual(fromAssets.assets, []);
  assert.deepEqual(fromAssets.shots, []);
  assert.equal(fromAssets.invalidationEvents.length, 1);

  const fromRoughcut = structuredClone(completeEpisode);
  invalidateEpisodeDownstream(fromRoughcut, "roughcut");
  assert.equal(fromRoughcut.assets.length, 1);
  assert.equal(fromRoughcut.shots.length, 1);
  assert.equal(fromRoughcut.roughcut, null);
  assert.throws(() => invalidateEpisodeDownstream(structuredClone(completeEpisode), "unknown"), /stage is invalid/u);
});

test("legacy projects retain their old status snapshot while projecting into workflow version two", () => {
  const project = normalizeProject({
    ...workflowProject(approvedEpisode()),
    activeStage: "storyboard",
    workflow: { schemaVersion: 1 },
    stageStates: {
      storyboard: { id: "storyboard", number: 4, title: "单集分镜", status: "available" },
      assets: { id: "assets", number: 5, title: "视觉资产", status: "locked" }
    }
  });
  assert.equal(project.workflow.schemaVersion, 2);
  assert.equal(project.workflow.migratedFromSchemaVersion, 1);
  assert.equal(project.workflow.legacyStageStates.storyboard.number, 4);
  assert.equal(project.activeStage, "assets");
  assert.equal(project.stageStates.assets.number, 4);
  assert.equal(project.stageStates.storyboard.number, 5);
});

test("four-graph projection places asset bindings before shots and records their dependency", () => {
  const episode = approvedEpisode({
    assets: [{ id: "asset-1", kind: "character", version: 2 }],
    shots: [normalizeShot({ id: "shot-1", assetIds: ["asset-1"] }, 0)]
  });
  const projection = projectToFusionProjection(workflowProject(episode));
  const assetIndex = projection.nodes.findIndex((node) => node.entityType === "asset_binding");
  const shotIndex = projection.nodes.findIndex((node) => node.entityType === "shot");
  assert.ok(assetIndex >= 0);
  assert.ok(shotIndex > assetIndex);
  assert.ok(projection.edges.some((edge) => (
    edge.relation === "binds"
      && edge.source.entityType === "asset_binding"
      && edge.target.entityType === "shot"
  )));
});
