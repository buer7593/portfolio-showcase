import assert from "node:assert/strict";
import test from "node:test";
import {
  createCanvasEntityRef,
  MANDRAMA_CANVAS_NODE_TYPES
} from "../public/mandrama-canvas/contracts.js";
import { createDefaultMandramaCanvas } from "../public/mandrama-canvas/layout.js";
import { projectMandramaCanvas } from "../public/mandrama-canvas/projection.js";

function fixture() {
  return {
    id: "project-1",
    title: "第一部",
    revision: 7,
    activeStage: "dynamic",
    sourceVersions: [{
      id: "source-1",
      kind: "complete_script",
      version: 2,
      content: "不得进入画布投影的原稿正文"
    }],
    series: { version: 3 },
    episodes: [{
      id: "episode-1",
      index: 1,
      title: "第一集",
      script: { version: 4, content: "不得进入节点的分集正文" },
      shots: [{
        id: "shot-1",
        number: 1,
        version: 5,
        action: "不得进入节点的动作正文",
        assetIds: ["asset-1"]
      }],
      assets: [{ id: "asset-1", name: "主角立绘", revision: 6 }],
      roughcut: { id: "roughcut-1", artifactHash: "a".repeat(64), version: 2 },
      dynamic: {
        candidates: [
          { id: "candidate-a", shotId: "shot-1", status: "ready", selected: false, version: 1 },
          { id: "candidate-b", shotId: "shot-1", status: "approved", selected: true, version: 2 }
        ]
      },
      delivery: { id: "delivery-1", artifactHash: "b".repeat(64), version: 1 }
    }],
    approvals: [
      { id: "approval-1", scope: "shot", scopeId: "shot-1", revision: 2 },
      { id: "approval-unknown", scope: "legacy-stage", scopeId: "old-stage", revision: 1 }
    ],
    artifacts: [{ id: "artifact-unknown", stage: "legacy-output", version: 1 }]
  };
}

test("画布实体引用失败关闭且不接受未知节点类型", () => {
  assert.deepEqual(createCanvasEntityRef("shot", "shot-1", 3), {
    entityType: "shot",
    entityId: "shot-1",
    revision: 3
  });
  assert.throws(() => createCanvasEntityRef("unknown", "x", 1), /未知画布实体类型/);
  assert.throws(() => createCanvasEntityRef("shot", "", 1), /entityId/);
  assert.ok(MANDRAMA_CANVAS_NODE_TYPES.includes("unorganized"));
});

test("真实业务对象投影为 React Flow 兼容节点和真实血缘边，不复制业务正文", () => {
  const graph = projectMandramaCanvas(fixture());
  const nodeIds = new Set(graph.nodes.map((node) => node.id));

  assert.equal(nodeIds.size, graph.nodes.length);
  assert.equal(graph.projectRef.entityId, "project-1");
  assert.ok(graph.nodes.every((node) => (
    node.type === "unorganized"
      || Object.keys(node.data.entityRef).sort().join(",") === "entityId,entityType,revision"
  )));
  assert.doesNotMatch(JSON.stringify(graph), /不得进入画布投影|不得进入节点/);
  assert.ok(graph.edges.some((edge) => edge.source === "asset:asset-1" && edge.target === "shot:shot-1"));
  assert.ok(graph.edges.some((edge) => edge.source === "shot:shot-1" && edge.target === "candidate:candidate-b"));
  assert.ok(graph.edges.some((edge) => edge.source === "candidate:candidate-b" && edge.target === "delivery:delivery-1"));
  assert.ok(!graph.edges.some((edge) => edge.source === "candidate:candidate-a" && edge.target === "delivery:delivery-1"));
  assert.ok(graph.nodes.some((node) => node.id === "group:unorganized"));
  assert.equal(graph.nodes.find((node) => node.id === "artifact:artifact-unknown").data.stageId, "unorganized");
  assert.ok(graph.edges.some((edge) => (
    edge.source === "group:unorganized" && edge.target === "artifact:artifact-unknown"
  )));
});

test("默认布局按八阶段稳定排布，输入数组顺序不改变结果", () => {
  const project = fixture();
  const first = createDefaultMandramaCanvas(project);
  const second = createDefaultMandramaCanvas({
    ...project,
    approvals: [...project.approvals].reverse(),
    artifacts: [...project.artifacts].reverse(),
    episodes: [...project.episodes].reverse()
  });

  assert.deepEqual(second, first);
  assert.ok(first.nodes.every((node) => Number.isFinite(node.position.x) && Number.isFinite(node.position.y)));
  const source = first.nodes.find((node) => node.id === "source:source-1");
  const shot = first.nodes.find((node) => node.id === "shot:shot-1");
  const delivery = first.nodes.find((node) => node.id === "delivery:delivery-1");
  assert.ok(source.position.x < shot.position.x);
  assert.ok(shot.position.x < delivery.position.x);
  assert.deepEqual(first.viewport, { x: 32, y: 40, zoom: 0.85 });
});

test("统一项目上下文资产进入资产阶段并保持项目血缘", () => {
  const graph = projectMandramaCanvas({
    ...fixture(),
    episodes: [],
    libraryAssets: [{ id: "library-asset-1", name: "雨夜参考图", revision: 3 }]
  });
  const asset = graph.nodes.find((node) => node.id === "asset:library-asset-1");
  assert.equal(asset.data.stageId, "assets");
  assert.equal(asset.data.entityRef.revision, 3);
  assert.ok(graph.edges.some((edge) => (
    edge.source === "project:project-1"
      && edge.target === "asset:library-asset-1"
      && edge.data.relation === "contains"
  )));
});
