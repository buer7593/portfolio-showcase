import assert from "node:assert/strict";
import test from "node:test";

import {
  createMandramaOnboardingViewport,
  mergeMandramaCanvasView,
  normalizeMandramaCanvasView
} from "../src/mandrama-canvas/canvas-state.js";

test("saved canvas view can hide a visual node without deleting business data", () => {
  const graph = {
    nodes: [
      { id: "project:1", position: { x: 10, y: 20 } },
      { id: "series:1", position: { x: 30, y: 40 } }
    ],
    edges: [{ id: "edge:1", source: "project:1", target: "series:1" }],
    viewport: { x: 0, y: 0, zoom: 1 }
  };
  const view = normalizeMandramaCanvasView({ hiddenNodeIds: ["project:1", "project:1", ""], viewport: graph.viewport });
  assert.deepEqual(view.hiddenNodeIds, ["project:1"]);
  const merged = mergeMandramaCanvasView(graph, view);
  assert.deepEqual(merged.nodes.map((node) => node.id), ["series:1"]);
  assert.deepEqual(merged.edges, []);
  assert.equal(graph.nodes.length, 2, "business graph remains unchanged");
});

test("brand-new project centers its first intake card in the usable canvas", () => {
  const graph = {
    nodes: [{ id: "project:1", type: "project", position: { x: 32, y: 40 }, data: { stageId: "intake" } }],
    viewport: { x: 36, y: 44, zoom: 1 }
  };
  const viewport = createMandramaOnboardingViewport(graph, {
    sourceVersions: [], episodes: [], approvals: [], artifacts: []
  }, { width: 1600, height: 900 });
  const agentWidth = 380;
  assert.equal((32 + 160) + viewport.x, agentWidth + ((1600 - agentWidth) / 2));
  assert.equal((40 + 82) + viewport.y, 450);
});

test("existing project keeps the supplied viewport", () => {
  const viewport = { x: 77, y: 88, zoom: 0.9 };
  const graph = {
    nodes: [{ id: "project:1", type: "project", position: { x: 32, y: 40 }, data: { stageId: "intake" } }],
    viewport
  };
  assert.equal(createMandramaOnboardingViewport(graph, { sourceVersions: [{ id: "source:1" }] }, { width: 1600, height: 900 }), viewport);
});
