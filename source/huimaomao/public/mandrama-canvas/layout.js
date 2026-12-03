import { MANDRAMA_CANVAS_STAGE_ORDER } from "./contracts.js";
import { projectMandramaCanvas } from "./projection.js";

const DEFAULT_VIEWPORT = Object.freeze({ x: 32, y: 40, zoom: 0.85 });

export function layoutMandramaCanvas(graph, options = {}) {
  const columnGap = positiveNumber(options.columnGap, 320);
  const rowGap = positiveNumber(options.rowGap, 148);
  const originX = finiteNumber(options.originX, 32);
  const originY = finiteNumber(options.originY, 40);
  const rowsByStage = new Map(MANDRAMA_CANVAS_STAGE_ORDER.map((stageId) => [stageId, []]));

  for (const node of graph.nodes || []) {
    const stageId = rowsByStage.has(node.data?.stageId) ? node.data.stageId : "unorganized";
    rowsByStage.get(stageId).push(node);
  }

  const positioned = [];
  MANDRAMA_CANVAS_STAGE_ORDER.forEach((stageId, columnIndex) => {
    rowsByStage.get(stageId).sort((a, b) => a.id.localeCompare(b.id)).forEach((node, rowIndex) => {
      positioned.push({
        ...node,
        position: {
          x: originX + (columnIndex * columnGap),
          y: originY + (rowIndex * rowGap)
        }
      });
    });
  });

  return {
    ...graph,
    nodes: positioned.sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...(graph.edges || [])].sort((a, b) => a.id.localeCompare(b.id)),
    viewport: { ...DEFAULT_VIEWPORT }
  };
}

export function createDefaultMandramaCanvas(project, options = {}) {
  return layoutMandramaCanvas(projectMandramaCanvas(project), options);
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}
