import {
  MANDRAMA_GRAPH_ORDER,
  createMandramaGraphEdge,
  createMandramaGraphNode
} from "./fusion-contracts.js";

function createMandramaFusionStore({ database, now = () => new Date() } = {}) {
  if (!database || typeof database.prepare !== "function" || typeof database.exec !== "function") {
    throw new Error("Mandrama fusion store requires an initialized SQLite database");
  }

  return Object.freeze({
    init() {
      database.exec(`
        CREATE TABLE IF NOT EXISTS mandrama_graph_nodes (
          owner TEXT NOT NULL,
          projectId TEXT NOT NULL,
          graph TEXT NOT NULL,
          entityType TEXT NOT NULL,
          entityId TEXT NOT NULL,
          revision INTEGER NOT NULL,
          payloadJson TEXT NOT NULL,
          sha256 TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          PRIMARY KEY (owner, projectId, graph, entityType, entityId, revision),
          FOREIGN KEY (owner, projectId) REFERENCES mandrama_projects(owner, id) ON DELETE CASCADE,
          CHECK (graph IN ('canon', 'adaptation', 'production', 'delivery')),
          CHECK (revision > 0),
          CHECK (length(sha256) = 64)
        );
        CREATE INDEX IF NOT EXISTS idx_mandrama_graph_nodes_latest
          ON mandrama_graph_nodes(owner, projectId, graph, entityType, entityId, revision DESC);

        CREATE TABLE IF NOT EXISTS mandrama_graph_edges (
          owner TEXT NOT NULL,
          projectId TEXT NOT NULL,
          edgeSha256 TEXT NOT NULL,
          sourceGraph TEXT NOT NULL,
          sourceEntityType TEXT NOT NULL,
          sourceEntityId TEXT NOT NULL,
          sourceRevision INTEGER NOT NULL,
          targetGraph TEXT NOT NULL,
          targetEntityType TEXT NOT NULL,
          targetEntityId TEXT NOT NULL,
          targetRevision INTEGER NOT NULL,
          relation TEXT NOT NULL,
          evidenceJson TEXT NOT NULL,
          createdAt TEXT NOT NULL,
          PRIMARY KEY (owner, projectId, edgeSha256),
          FOREIGN KEY (
            owner, projectId, sourceGraph, sourceEntityType, sourceEntityId, sourceRevision
          ) REFERENCES mandrama_graph_nodes(
            owner, projectId, graph, entityType, entityId, revision
          ) ON DELETE CASCADE,
          FOREIGN KEY (
            owner, projectId, targetGraph, targetEntityType, targetEntityId, targetRevision
          ) REFERENCES mandrama_graph_nodes(
            owner, projectId, graph, entityType, entityId, revision
          ) ON DELETE CASCADE,
          CHECK (sourceRevision > 0),
          CHECK (targetRevision > 0),
          CHECK (length(edgeSha256) = 64)
        );
        CREATE INDEX IF NOT EXISTS idx_mandrama_graph_edges_source
          ON mandrama_graph_edges(owner, projectId, sourceGraph, sourceEntityType, sourceEntityId, sourceRevision);
        CREATE INDEX IF NOT EXISTS idx_mandrama_graph_edges_target
          ON mandrama_graph_edges(owner, projectId, targetGraph, targetEntityType, targetEntityId, targetRevision);
      `);
    },

    appendNode(owner, projectId, input) {
      const identity = normalizeProjectIdentity(owner, projectId);
      const node = createMandramaGraphNode(input);
      const existing = database.prepare(`
        SELECT sha256, payloadJson, createdAt
        FROM mandrama_graph_nodes
        WHERE owner = ? AND projectId = ? AND graph = ? AND entityType = ? AND entityId = ? AND revision = ?
        LIMIT 1
      `).get(
        identity.owner,
        identity.projectId,
        node.graph,
        node.entityType,
        node.entityId,
        node.revision
      );
      if (existing) {
        if (existing.sha256 !== node.sha256) {
          throw storeError(409, "四图实体版本不可覆盖", "MANDRAMA_GRAPH_NODE_IMMUTABLE");
        }
        return Object.freeze({ created: false, node, createdAt: existing.createdAt });
      }
      const createdAt = strictTimestamp(now());
      database.prepare(`
        INSERT INTO mandrama_graph_nodes(
          owner, projectId, graph, entityType, entityId, revision, payloadJson, sha256, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        identity.owner,
        identity.projectId,
        node.graph,
        node.entityType,
        node.entityId,
        node.revision,
        JSON.stringify(node.payload),
        node.sha256,
        createdAt
      );
      return Object.freeze({ created: true, node, createdAt });
    },

    appendEdge(owner, projectId, input) {
      const identity = normalizeProjectIdentity(owner, projectId);
      const edge = createMandramaGraphEdge(input);
      const existing = database.prepare(`
        SELECT createdAt
        FROM mandrama_graph_edges
        WHERE owner = ? AND projectId = ? AND edgeSha256 = ?
        LIMIT 1
      `).get(identity.owner, identity.projectId, edge.sha256);
      if (existing) return Object.freeze({ created: false, edge, createdAt: existing.createdAt });
      assertGraphNodeExists(database, identity, edge.source, "source");
      assertGraphNodeExists(database, identity, edge.target, "target");
      const createdAt = strictTimestamp(now());
      database.prepare(`
        INSERT INTO mandrama_graph_edges(
          owner, projectId, edgeSha256,
          sourceGraph, sourceEntityType, sourceEntityId, sourceRevision,
          targetGraph, targetEntityType, targetEntityId, targetRevision,
          relation, evidenceJson, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        identity.owner,
        identity.projectId,
        edge.sha256,
        edge.source.graph,
        edge.source.entityType,
        edge.source.entityId,
        edge.source.revision,
        edge.target.graph,
        edge.target.entityType,
        edge.target.entityId,
        edge.target.revision,
        edge.relation,
        JSON.stringify(edge.evidence),
        createdAt
      );
      return Object.freeze({ created: true, edge, createdAt });
    },

    listNodes(owner, projectId, { graph = null, includeHistory = false } = {}) {
      const identity = normalizeProjectIdentity(owner, projectId);
      const normalizedGraph = graph == null ? null : normalizeGraph(graph);
      const graphClause = normalizedGraph ? "AND node.graph = $graph" : "";
      const latestClause = includeHistory ? "" : `
        AND node.revision = (
          SELECT MAX(candidate.revision)
          FROM mandrama_graph_nodes candidate
          WHERE candidate.owner = node.owner
            AND candidate.projectId = node.projectId
            AND candidate.graph = node.graph
            AND candidate.entityType = node.entityType
            AND candidate.entityId = node.entityId
        )
      `;
      const rows = database.prepare(`
        SELECT node.graph, node.entityType, node.entityId, node.revision,
               node.payloadJson, node.sha256, node.createdAt
        FROM mandrama_graph_nodes node
        WHERE node.owner = $owner AND node.projectId = $projectId
          ${graphClause}
          ${latestClause}
        ORDER BY node.graph, node.entityType, node.entityId, node.revision
      `).all({ ...identity, graph: normalizedGraph });
      return rows.map(graphNodeFromRow);
    },

    listEdges(owner, projectId, { graph = null } = {}) {
      const identity = normalizeProjectIdentity(owner, projectId);
      const normalizedGraph = graph == null ? null : normalizeGraph(graph);
      const rows = database.prepare(`
        SELECT *
        FROM mandrama_graph_edges
        WHERE owner = $owner AND projectId = $projectId
          ${normalizedGraph ? "AND (sourceGraph = $graph OR targetGraph = $graph)" : ""}
        ORDER BY sourceGraph, sourceEntityType, sourceEntityId, targetGraph, targetEntityType, targetEntityId
      `).all({ ...identity, graph: normalizedGraph });
      return rows.map(graphEdgeFromRow);
    },

    readSnapshot(owner, projectId) {
      const identity = normalizeProjectIdentity(owner, projectId);
      assertProjectExists(database, identity);
      const nodes = this.listNodes(identity.owner, identity.projectId);
      const edges = this.listEdges(identity.owner, identity.projectId);
      return Object.freeze({
        projectId: identity.projectId,
        graphs: Object.freeze(Object.fromEntries(MANDRAMA_GRAPH_ORDER.map((graph) => [
          graph,
          Object.freeze({
            nodes: Object.freeze(nodes.filter((node) => node.graph === graph)),
            edges: Object.freeze(edges.filter((edge) => edge.source.graph === graph || edge.target.graph === graph))
          })
        ])))
      });
    }
  });
}

function assertGraphNodeExists(database, identity, ref, label) {
  const row = database.prepare(`
    SELECT 1
    FROM mandrama_graph_nodes
    WHERE owner = ? AND projectId = ? AND graph = ? AND entityType = ? AND entityId = ? AND revision = ?
    LIMIT 1
  `).get(identity.owner, identity.projectId, ref.graph, ref.entityType, ref.entityId, ref.revision);
  if (!row) throw storeError(409, `四图${label}实体版本不存在`, "MANDRAMA_GRAPH_NODE_MISSING");
}

function assertProjectExists(database, identity) {
  const row = database.prepare(`
    SELECT 1 FROM mandrama_projects WHERE owner = ? AND id = ? LIMIT 1
  `).get(identity.owner, identity.projectId);
  if (!row) throw storeError(404, "漫剧项目不存在或无权访问", "MANDRAMA_PROJECT_NOT_FOUND");
}

function graphNodeFromRow(row) {
  return Object.freeze({
    graph: row.graph,
    entityType: row.entityType,
    entityId: row.entityId,
    revision: Number(row.revision),
    payload: parseJson(row.payloadJson, {}),
    sha256: row.sha256,
    createdAt: row.createdAt
  });
}

function graphEdgeFromRow(row) {
  return Object.freeze({
    source: Object.freeze({
      graph: row.sourceGraph,
      entityType: row.sourceEntityType,
      entityId: row.sourceEntityId,
      revision: Number(row.sourceRevision)
    }),
    target: Object.freeze({
      graph: row.targetGraph,
      entityType: row.targetEntityType,
      entityId: row.targetEntityId,
      revision: Number(row.targetRevision)
    }),
    relation: row.relation,
    evidence: Object.freeze(parseJson(row.evidenceJson, [])),
    sha256: row.edgeSha256,
    createdAt: row.createdAt
  });
}

function normalizeProjectIdentity(owner, projectId) {
  const normalizedOwner = String(owner || "").trim();
  const normalizedProjectId = String(projectId || "").trim();
  if (!normalizedOwner || normalizedOwner.length > 160) throw storeError(400, "owner无效", "MANDRAMA_OWNER_INVALID");
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(normalizedProjectId)) {
    throw storeError(400, "项目编号无效", "MANDRAMA_PROJECT_ID_INVALID");
  }
  return { owner: normalizedOwner, projectId: normalizedProjectId };
}

function normalizeGraph(value) {
  const graph = String(value || "").trim();
  if (!MANDRAMA_GRAPH_ORDER.includes(graph)) throw storeError(400, "四图类型无效", "MANDRAMA_GRAPH_INVALID");
  return graph;
}

function strictTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Mandrama fusion store clock returned an invalid timestamp");
  return date.toISOString();
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function storeError(statusCode, message, code) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

export { createMandramaFusionStore };
