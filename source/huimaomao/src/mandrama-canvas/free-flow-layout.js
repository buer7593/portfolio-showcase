const COLUMN_GAP = 120;
const ROW_GAP = 64;
const COMPONENT_GAP = 120;

function dimension(node, axis, fallback) {
  const measured = node.measured?.[axis];
  if (Number.isFinite(measured) && measured > 0) return measured;
  const explicit = node[axis];
  return Number.isFinite(explicit) && explicit > 0 ? explicit : fallback;
}

// Collapse cycles before ranking. A cycle stays in one column; its feedback
// edges remain intact, while every edge between components points rightward.
function stronglyConnected(ids, outgoing) {
  const indices = new Map();
  const low = new Map();
  const stack = [];
  const active = new Set();
  const groups = [];
  let next = 0;
  function visit(id) {
    indices.set(id, next);
    low.set(id, next++);
    stack.push(id);
    active.add(id);
    for (const target of outgoing.get(id)) {
      if (!indices.has(target)) {
        visit(target);
        low.set(id, Math.min(low.get(id), low.get(target)));
      } else if (active.has(target)) {
        low.set(id, Math.min(low.get(id), indices.get(target)));
      }
    }
    if (low.get(id) !== indices.get(id)) return;
    const group = [];
    let member;
    do {
      member = stack.pop();
      active.delete(member);
      group.push(member);
    } while (member !== id);
    groups.push(group);
  }
  for (const id of ids) if (!indices.has(id)) visit(id);
  return groups;
}

/** Arrange original nodes by actual connections without changing their data. */
export function layoutFreeFlowNodes(nodes, edges = []) {
  if (!nodes.length) return [];
  const byId = new Map(nodes.map((node, index) => [node.id, { node, index }]));
  const ids = [...byId.keys()];
  const outgoing = new Map(ids.map((id) => [id, new Set()]));
  const neighbors = new Map(ids.map((id) => [id, new Set()]));
  for (const { source, target } of edges) {
    if (!byId.has(source) || !byId.has(target)) continue;
    outgoing.get(source).add(target);
    neighbors.get(source).add(target);
    neighbors.get(target).add(source);
  }

  const groups = stronglyConnected(ids, outgoing);
  const groupFor = new Map();
  groups.forEach((members, index) => members.forEach((id) => groupFor.set(id, index)));
  const groupEdges = groups.map(() => new Set());
  const indegrees = groups.map(() => 0);
  const ranks = groups.map(() => 0);
  for (const source of ids) for (const target of outgoing.get(source)) {
    const from = groupFor.get(source);
    const to = groupFor.get(target);
    if (from === to || groupEdges[from].has(to)) continue;
    groupEdges[from].add(to);
    indegrees[to]++;
  }
  const queue = groups.map((_, index) => index).filter((index) => !indegrees[index]);
  for (let i = 0; i < queue.length; i++) {
    const from = queue[i];
    for (const to of groupEdges[from]) {
      ranks[to] = Math.max(ranks[to], ranks[from] + 1);
      if (--indegrees[to] === 0) queue.push(to);
    }
  }

  // Disconnected graphs get separate vertical bands. Input order is stable
  // across layout runs, so isolated nodes cannot reshuffle existing branches.
  const components = [];
  const seen = new Set();
  for (const id of ids) {
    if (seen.has(id)) continue;
    const component = [id];
    seen.add(id);
    for (let i = 0; i < component.length; i++) {
      for (const adjacent of neighbors.get(component[i])) {
        if (seen.has(adjacent)) continue;
        seen.add(adjacent);
        component.push(adjacent);
      }
    }
    components.push(component);
  }
  const positions = new Map();
  const originalY = (id) => {
    const y = byId.get(id).node.position?.y;
    return Number.isFinite(y) ? y : 0;
  };
  let top = 40;
  for (const component of components) {
    const layers = new Map();
    for (const id of component) {
      const rank = ranks[groupFor.get(id)];
      if (!layers.has(rank)) layers.set(rank, []);
      layers.get(rank).push(id);
    }
    let x = 40;
    let bottom = top;
    for (const rank of [...layers.keys()].sort((a, b) => a - b)) {
      const layer = layers.get(rank).sort((a, b) => originalY(a) - originalY(b) || byId.get(a).index - byId.get(b).index);
      let y = top;
      let width = 0;
      for (const id of layer) {
        const { node } = byId.get(id);
        positions.set(id, { x, y });
        width = Math.max(width, dimension(node, "width", 320));
        bottom = Math.max(bottom, y + dimension(node, "height", 220));
        y += dimension(node, "height", 220) + ROW_GAP;
      }
      x += width + COLUMN_GAP;
    }
    top = bottom + COMPONENT_GAP;
  }
  return nodes.map((node) => ({ ...node, position: { ...node.position, ...positions.get(node.id) } }));
}

/** Restore positions only: new nodes and edits made since the snapshot survive. */
export function restoreLayoutPositions(currentNodes, snapshotNodes = []) {
  const positions = new Map(snapshotNodes
    .filter((node) => Number.isFinite(node.position?.x) && Number.isFinite(node.position?.y))
    .map((node) => [node.id, node.position]));
  return currentNodes.map((node) => {
    const saved = positions.get(node.id);
    return saved ? { ...node, position: { ...node.position, x: saved.x, y: saved.y } } : node;
  });
}
