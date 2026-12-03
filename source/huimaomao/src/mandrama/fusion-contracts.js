import { createHash } from "node:crypto";

const FUSION_SCHEMA_VERSION = 1;

const MANDRAMA_GRAPH_ORDER = Object.freeze([
  "canon",
  "adaptation",
  "production",
  "delivery"
]);

const MANDRAMA_GRAPH_ENTITY_TYPES = Object.freeze({
  canon: Object.freeze([
    "source",
    "volume",
    "chapter",
    "setting",
    "character",
    "event",
    "scene",
    "rights_fact"
  ]),
  adaptation: Object.freeze([
    "adaptation_plan",
    "episode_source_map",
    "episode",
    "episode_script",
    "production_package"
  ]),
  production: Object.freeze([
    "scene",
    "shot",
    "storyboard",
    "asset_binding",
    "frame",
    "generation_task",
    "candidate",
    "final_take",
    "continuity_state"
  ]),
  delivery: Object.freeze([
    "assembly",
    "timeline",
    "audio_track",
    "subtitle_track",
    "grade",
    "master",
    "quality_check",
    "cost_record",
    "acceptance"
  ])
});

const MANDRAMA_GRAPH_RELATIONS = Object.freeze({
  canon: Object.freeze([
    "contains",
    "derived_from",
    "evidences",
    "features",
    "occurs_in",
    "precedes",
    "governs"
  ]),
  adaptation: Object.freeze([
    "adapts",
    "contains",
    "maps_source",
    "derived_from",
    "precedes",
    "packages"
  ]),
  production: Object.freeze([
    "contains",
    "derived_from",
    "binds",
    "depends_on",
    "generated_by",
    "candidate_for",
    "finalizes",
    "continues_from"
  ]),
  delivery: Object.freeze([
    "contains",
    "derived_from",
    "assembles",
    "mixes",
    "localizes",
    "grades",
    "checks",
    "costs",
    "accepts"
  ])
});

const MANDRAMA_CROSS_GRAPH_RELATIONS = Object.freeze([
  "canon_to_adaptation",
  "adaptation_to_production",
  "production_to_delivery"
]);

const SOURCE_PROJECTS = Object.freeze({
  seedance20: Object.freeze({
    prefix: "S20",
    repository: "https://github.com/Emily2040/seedance-2.0",
    commit: "44b514992963a2570beee71aaf2a8720785f7ec2",
    license: "MIT",
    included: 40,
    deferred: 0,
    excluded: 0,
    total: 40
  }),
  lumenx: Object.freeze({
    prefix: "LX",
    repository: "https://github.com/alibaba/lumenx",
    commit: "f2a02e23171447c939e7d8e1386b24d17049bbf1",
    license: "MIT",
    included: 44,
    deferred: 0,
    excluded: 4,
    total: 48
  }),
  jellyfish: Object.freeze({
    prefix: "JF",
    repository: "https://github.com/Forget-C/Jellyfish",
    commit: "a9678194ddf2d9be3ccbe78d4287d87d5089e123",
    license: "Apache-2.0",
    included: 43,
    deferred: 0,
    excluded: 7,
    total: 50
  }),
  vimax: Object.freeze({
    prefix: "VM",
    repository: "https://github.com/HKUDS/ViMax",
    commit: "05a48943878312d88fe5a016c12a9654940ecc43",
    license: "MIT",
    included: 39,
    deferred: 1,
    excluded: 5,
    total: 45
  })
});

const CAPABILITY_DISPOSITIONS = Object.freeze([
  "included",
  "deferred",
  "excluded"
]);

const CAPABILITY_IMPLEMENTATION_STATES = Object.freeze([
  "not_started",
  "source_locked",
  "adapted",
  "tested",
  "enabled",
  "production_verified"
]);

const CAPABILITY_STATE_ORDER = new Map(
  CAPABILITY_IMPLEMENTATION_STATES.map((state, index) => [state, index])
);

function createMandramaGraphNode(input = {}) {
  const graph = requiredEnum(input.graph, MANDRAMA_GRAPH_ORDER, "graph");
  const entityType = requiredEnum(
    input.entityType,
    MANDRAMA_GRAPH_ENTITY_TYPES[graph],
    "entityType"
  );
  const entityId = requiredIdentifier(input.entityId, "entityId");
  const revision = positiveInteger(input.revision, "revision");
  const payload = plainObject(input.payload);
  return Object.freeze({
    schemaVersion: FUSION_SCHEMA_VERSION,
    graph,
    entityType,
    entityId,
    revision,
    payload: structuredClone(payload),
    sha256: sha256Canonical({ graph, entityType, entityId, revision, payload })
  });
}

function createMandramaGraphEdge(input = {}) {
  const source = normalizeGraphRef(input.source, "source");
  const target = normalizeGraphRef(input.target, "target");
  const relation = String(input.relation || "").trim();
  if (!relation) throw contractError("relation is required");
  if (source.graph === target.graph) {
    if (!MANDRAMA_GRAPH_RELATIONS[source.graph].includes(relation)) {
      throw contractError(`relation ${relation} is not allowed inside ${source.graph}`);
    }
  } else {
    const sourceIndex = MANDRAMA_GRAPH_ORDER.indexOf(source.graph);
    const targetIndex = MANDRAMA_GRAPH_ORDER.indexOf(target.graph);
    if (targetIndex !== sourceIndex + 1) {
      throw contractError("cross-graph edges must move exactly one graph forward");
    }
    const expected = `${source.graph}_to_${target.graph}`;
    if (relation !== expected || !MANDRAMA_CROSS_GRAPH_RELATIONS.includes(relation)) {
      throw contractError(`cross-graph relation must be ${expected}`);
    }
  }
  const evidence = normalizeEvidenceRefs(input.evidence);
  return Object.freeze({
    schemaVersion: FUSION_SCHEMA_VERSION,
    source,
    target,
    relation,
    evidence,
    sha256: sha256Canonical({ source, target, relation, evidence })
  });
}

function validateCapabilityRegistry(records) {
  if (!Array.isArray(records)) throw contractError("capability registry must be an array");
  const seen = new Set();
  const normalized = records.map((record) => normalizeCapabilityRecord(record, seen));
  const totals = {
    included: normalized.filter((item) => item.disposition === "included").length,
    deferred: normalized.filter((item) => item.disposition === "deferred").length,
    excluded: normalized.filter((item) => item.disposition === "excluded").length,
    total: normalized.length
  };
  if (totals.included !== 166 || totals.deferred !== 1 || totals.excluded !== 16 || totals.total !== 183) {
    throw contractError(
      `capability invariant failed: ${totals.included}+${totals.deferred}+${totals.excluded}=${totals.total}`
    );
  }
  for (const [sourceProject, lock] of Object.entries(SOURCE_PROJECTS)) {
    const sourceRecords = normalized.filter((item) => item.sourceProject === sourceProject);
    const expectedIds = new Set(Array.from({ length: lock.total }, (_, index) => (
      `${lock.prefix}-${String(index + 1).padStart(3, "0")}`
    )));
    const unexpectedIds = sourceRecords.map((item) => item.id).filter((id) => !expectedIds.has(id));
    const missingIds = [...expectedIds].filter((id) => !sourceRecords.some((item) => item.id === id));
    if (unexpectedIds.length || missingIds.length) {
      throw contractError(
        `${sourceProject} capability ids drifted; missing=${missingIds.join(",") || "none"}; unexpected=${unexpectedIds.join(",") || "none"}`
      );
    }
    const sourceTotals = {
      included: sourceRecords.filter((item) => item.disposition === "included").length,
      deferred: sourceRecords.filter((item) => item.disposition === "deferred").length,
      excluded: sourceRecords.filter((item) => item.disposition === "excluded").length,
      total: sourceRecords.length
    };
    for (const key of ["included", "deferred", "excluded", "total"]) {
      if (sourceTotals[key] !== lock[key]) {
        throw contractError(`${sourceProject} ${key} count must be ${lock[key]}, received ${sourceTotals[key]}`);
      }
    }
  }
  return Object.freeze({
    schemaVersion: FUSION_SCHEMA_VERSION,
    totals: Object.freeze(totals),
    records: Object.freeze(normalized)
  });
}

function normalizeCapabilityRecord(record, seen = new Set()) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw contractError("capability record must be an object");
  }
  const id = String(record.id || "").trim().toUpperCase();
  if (!/^(S20|LX|JF|VM)-\d{3}$/.test(id)) throw contractError(`invalid capability id: ${id || "(empty)"}`);
  if (seen.has(id)) throw contractError(`duplicate capability id: ${id}`);
  seen.add(id);
  const sourceProject = requiredEnum(record.sourceProject, Object.keys(SOURCE_PROJECTS), "sourceProject");
  const lock = SOURCE_PROJECTS[sourceProject];
  if (!id.startsWith(`${lock.prefix}-`)) throw contractError(`${id} does not belong to ${sourceProject}`);
  if (record.repository !== lock.repository || record.commit !== lock.commit || record.license !== lock.license) {
    throw contractError(`${id} source lock does not match the confirmed plan`);
  }
  const disposition = requiredEnum(record.disposition, CAPABILITY_DISPOSITIONS, "disposition");
  const implementationState = requiredEnum(
    record.implementationState || "not_started",
    CAPABILITY_IMPLEMENTATION_STATES,
    "implementationState"
  );
  const sourceFiles = normalizePathList(record.sourceFiles, "sourceFiles");
  const localFiles = normalizePathList(record.localFiles, "localFiles");
  const tests = normalizePathList(record.tests, "tests");
  const evidence = normalizeEvidenceRefs(record.evidence);
  if (disposition === "included") {
    if (!sourceFiles.length) throw contractError(`${id} included capability requires upstream source files`);
    if (CAPABILITY_STATE_ORDER.get(implementationState) >= CAPABILITY_STATE_ORDER.get("adapted") && !localFiles.length) {
      throw contractError(`${id} adapted capability requires local integration files`);
    }
    if (CAPABILITY_STATE_ORDER.get(implementationState) >= CAPABILITY_STATE_ORDER.get("tested") && !tests.length) {
      throw contractError(`${id} tested capability requires test files`);
    }
  } else {
    if (implementationState !== "not_started") {
      throw contractError(`${id} ${disposition} capability cannot advance implementation state`);
    }
    if (!String(record.rationale || "").trim()) {
      throw contractError(`${id} ${disposition} capability requires a rationale`);
    }
  }
  return Object.freeze({
    id,
    title: boundedText(record.title, 240, "title"),
    sourceProject,
    repository: lock.repository,
    commit: lock.commit,
    license: lock.license,
    disposition,
    implementationState,
    graphTargets: Object.freeze(normalizeEnums(record.graphTargets, MANDRAMA_GRAPH_ORDER, "graphTargets")),
    sourceFiles: Object.freeze(sourceFiles),
    localFiles: Object.freeze(localFiles),
    tests: Object.freeze(tests),
    featureFlag: disposition === "included" ? requiredFeatureFlag(record.featureFlag, id) : null,
    evidence: Object.freeze(evidence),
    rationale: String(record.rationale || "").trim().slice(0, 1000)
  });
}

function advanceCapabilityState(record, nextState) {
  const current = requiredEnum(record?.implementationState, CAPABILITY_IMPLEMENTATION_STATES, "implementationState");
  const next = requiredEnum(nextState, CAPABILITY_IMPLEMENTATION_STATES, "nextState");
  if (CAPABILITY_STATE_ORDER.get(next) !== CAPABILITY_STATE_ORDER.get(current) + 1) {
    throw contractError(`capability state must advance one gate at a time: ${current} -> ${next}`);
  }
  return Object.freeze({ ...record, implementationState: next });
}

function normalizeGraphRef(value, label) {
  const graph = requiredEnum(value?.graph, MANDRAMA_GRAPH_ORDER, `${label}.graph`);
  const entityType = requiredEnum(
    value?.entityType,
    MANDRAMA_GRAPH_ENTITY_TYPES[graph],
    `${label}.entityType`
  );
  return Object.freeze({
    graph,
    entityType,
    entityId: requiredIdentifier(value?.entityId, `${label}.entityId`),
    revision: positiveInteger(value?.revision, `${label}.revision`)
  });
}

function normalizeEvidenceRefs(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw contractError("evidence must be an array");
  return [...new Set(value.map((item) => String(item || "").trim()).filter(Boolean))].map((item) => {
    if (!/^[A-Za-z0-9._/:@-]{1,240}$/.test(item)) throw contractError(`invalid evidence reference: ${item}`);
    return item;
  });
}

function normalizePathList(value, label) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw contractError(`${label} must be an array`);
  return [...new Set(value.map((item) => String(item || "").trim()).filter(Boolean))].map((item) => {
    if (item.startsWith("/") || item.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(item) || item.includes("..")) {
      throw contractError(`${label} must contain repository-relative paths`);
    }
    return item.replaceAll("\\", "/");
  });
}

function normalizeEnums(value, allowed, label) {
  if (!Array.isArray(value) || !value.length) throw contractError(`${label} must be a non-empty array`);
  return [...new Set(value.map((item) => requiredEnum(item, allowed, label)))];
}

function requiredFeatureFlag(value, capabilityId) {
  const expected = `mandrama.capability.${capabilityId.toLowerCase()}`;
  if (String(value || "").trim() !== expected) {
    throw contractError(`${capabilityId} feature flag must be ${expected}`);
  }
  return expected;
}

function requiredIdentifier(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(normalized)) throw contractError(`${label} is invalid`);
  return normalized;
}

function requiredEnum(value, allowed, label) {
  const normalized = String(value || "").trim();
  if (!allowed.includes(normalized)) throw contractError(`${label} is invalid: ${normalized || "(empty)"}`);
  return normalized;
}

function positiveInteger(value, label) {
  const normalized = Number(value);
  if (!Number.isSafeInteger(normalized) || normalized < 1) throw contractError(`${label} must be a positive integer`);
  return normalized;
}

function boundedText(value, maxLength, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw contractError(`${label} is required`);
  return normalized.slice(0, maxLength);
}

function plainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function sha256Canonical(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function contractError(message) {
  const error = new Error(message);
  error.code = "MANDRAMA_FUSION_CONTRACT_INVALID";
  return error;
}

export {
  CAPABILITY_DISPOSITIONS,
  CAPABILITY_IMPLEMENTATION_STATES,
  FUSION_SCHEMA_VERSION,
  MANDRAMA_CROSS_GRAPH_RELATIONS,
  MANDRAMA_GRAPH_ENTITY_TYPES,
  MANDRAMA_GRAPH_ORDER,
  MANDRAMA_GRAPH_RELATIONS,
  SOURCE_PROJECTS,
  advanceCapabilityState,
  canonicalJson,
  createMandramaGraphEdge,
  createMandramaGraphNode,
  normalizeCapabilityRecord,
  sha256Canonical,
  validateCapabilityRegistry
};
