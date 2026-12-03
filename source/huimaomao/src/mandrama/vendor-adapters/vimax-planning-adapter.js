import { sha256Canonical } from "../fusion-contracts.js";

const PLANNING_TOOLS = Object.freeze(["narrative", "novel", "render"]);
const STALE_DEPENDENCIES = Object.freeze({
  story: Object.freeze(["characters", "script", "storyboard", "shots", "frames", "clips", "master"]),
  characters: Object.freeze(["storyboard", "shots", "frames", "clips", "master"]),
  script: Object.freeze(["storyboard", "shots", "frames", "clips", "master"]),
  storyboard: Object.freeze(["shots", "frames", "clips", "master"]),
  shots: Object.freeze(["frames", "clips", "master"]),
  frames: Object.freeze(["clips", "master"]),
  clips: Object.freeze(["master"]),
  master: Object.freeze([])
});

function chunkSourceText(text, options = {}) {
  const source = String(text || "");
  if (!source.length) throw adapterError("source text is required");
  const maxChars = boundedInteger(options.maxChars || 8_000, 100, 100_000, "maxChars");
  const overlapChars = boundedInteger(options.overlapChars || 0, 0, maxChars - 1, "overlapChars");
  const chunks = [];
  let start = 0;
  while (start < source.length) {
    let end = Math.min(source.length, start + maxChars);
    if (end < source.length) {
      const floor = Math.max(start + Math.floor(maxChars * 0.6), start + 1);
      const boundary = findBoundary(source, floor, end);
      if (boundary > start) end = boundary;
    }
    const content = source.slice(start, end);
    chunks.push(Object.freeze({
      index: chunks.length,
      start,
      end,
      content,
      sha256: sha256Canonical({ start, end, content })
    }));
    if (end === source.length) break;
    start = end - overlapChars;
  }
  return Object.freeze({
    sourceSha256: sha256Canonical(source),
    length: source.length,
    maxChars,
    overlapChars,
    chunks: Object.freeze(chunks)
  });
}

function planningSourceDecision(session = {}, requested = {}) {
  const requestedSource = Object.freeze({
    sourceId: requiredId(requested.sourceId, "sourceId"),
    sourceRevision: positiveInteger(requested.sourceRevision, "sourceRevision"),
    sourceSha256: requiredSha256(requested.sourceSha256, "sourceSha256"),
    mode: requiredEnum(requested.mode, ["idea", "script", "novel"], "mode")
  });
  const hasBusinessState = nonNegativeInteger(session.businessEntityCount || 0, "businessEntityCount") > 0;
  if (!session.sourceSha256) {
    return Object.freeze({ action: "bind_source", requestedSource });
  }
  const sameSource = session.sourceSha256 === requestedSource.sourceSha256
    && Number(session.sourceRevision) === requestedSource.sourceRevision;
  if (sameSource) return Object.freeze({ action: "reuse_session", requestedSource });
  return Object.freeze({
    action: hasBusinessState ? "create_new_session" : "replace_empty_session_source",
    requestedSource,
    reason: "planning_source_changed"
  });
}

function createPlanningToolContract(input = {}) {
  const tool = requiredEnum(input.tool, PLANNING_TOOLS, "tool");
  const projectId = requiredId(input.projectId, "projectId");
  const sessionId = requiredId(input.sessionId, "sessionId");
  const sourceRevision = positiveInteger(input.sourceRevision, "sourceRevision");
  const allowedOutputGraphs = tool === "render" ? ["production", "delivery"] : ["adaptation"];
  return Object.freeze({
    tool,
    projectId,
    sessionId,
    sourceRevision,
    sourceSha256: requiredSha256(input.sourceSha256, "sourceSha256"),
    allowedOutputGraphs: Object.freeze(allowedOutputGraphs),
    shellAllowed: false,
    providerCallsAllowed: false,
    persistence: "huimaomao_database",
    invocationId: sha256Canonical({ tool, projectId, sessionId, sourceRevision, sourceSha256: input.sourceSha256 })
  });
}

function compactPlanningContext(input = {}) {
  const revisions = normalizeRevisionMap(input.sourceRevisions);
  const messages = Array.isArray(input.messages) ? input.messages : [];
  const retainedMessages = messages.slice(-boundedInteger(input.retainLast || 6, 1, 50, "retainLast"))
    .map((item, index) => Object.freeze({
      role: requiredEnum(item?.role, ["user", "assistant", "tool"], `messages[${index}].role`),
      content: requiredText(item?.content, `messages[${index}].content`, 20_000)
    }));
  return Object.freeze({
    summary: requiredText(input.summary, "summary", 30_000),
    sourceRevisions: revisions,
    retainedMessages: Object.freeze(retainedMessages),
    summarySha256: sha256Canonical({ summary: input.summary, sourceRevisions: revisions, retainedMessages })
  });
}

function staleKeysForChanges(changedKeys) {
  if (!Array.isArray(changedKeys)) throw adapterError("changedKeys must be an array");
  const stale = new Set();
  for (const key of changedKeys) {
    const normalized = requiredEnum(key, Object.keys(STALE_DEPENDENCIES), "changedKey");
    for (const dependent of STALE_DEPENDENCIES[normalized]) stale.add(dependent);
  }
  return Object.freeze([...stale]);
}

function buildRenderDependencyReport(input = {}) {
  const requirements = [
    ["storyboard", input.storyboardRevision],
    ["shots", input.shotRevision],
    ["frames", input.frameRevision]
  ];
  const missing = requirements.filter(([, revision]) => !Number.isSafeInteger(Number(revision)) || Number(revision) < 1)
    .map(([key]) => key);
  if (!Array.isArray(input.shotIds) || input.shotIds.length === 0) missing.push("shot_ids");
  const stale = [...new Set((input.staleKeys || []).map((item) => String(item || "").trim()).filter(Boolean))]
    .filter((key) => ["storyboard", "shots", "frames", "clips", "master"].includes(key));
  const blockers = [...missing.map((key) => `missing:${key}`), ...stale.map((key) => `stale:${key}`)];
  return Object.freeze({
    ready: blockers.length === 0,
    missing: Object.freeze(missing),
    stale: Object.freeze(stale),
    blockers: Object.freeze(blockers),
    evidence: Object.freeze(normalizeEvidence(input.evidence))
  });
}

function buildProviderNeutralRenderContract(input = {}) {
  const report = buildRenderDependencyReport(input.dependencies);
  if (!report.ready) throw adapterError(`render dependencies are not ready: ${report.blockers.join(",")}`, "MANDRAMA_RENDER_NOT_READY");
  if (input.providerId || input.modelId || input.apiKey || input.credentials) {
    throw adapterError("render planning contract must remain provider-neutral");
  }
  const shots = (input.shots || []).map((shot, index) => Object.freeze({
    shotId: requiredId(shot?.shotId, `shots[${index}].shotId`),
    promptSnapshotSha256: requiredSha256(shot?.promptSnapshotSha256, `shots[${index}].promptSnapshotSha256`),
    frameIds: Object.freeze(uniqueIds(shot?.frameIds, `shots[${index}].frameIds`))
  }));
  if (!shots.length) throw adapterError("shots are required");
  const contract = {
    projectId: requiredId(input.projectId, "projectId"),
    productionRevision: positiveInteger(input.productionRevision, "productionRevision"),
    shots,
    providerSelection: "deferred_to_generation_gateway",
    paidExecutionAuthorized: false
  };
  return Object.freeze({ ...contract, sha256: sha256Canonical(contract) });
}

function findBoundary(source, floor, end) {
  const candidates = ["\n\n", "\n", "。", "！", "？", ". "];
  let best = -1;
  let width = 0;
  for (const token of candidates) {
    const index = source.lastIndexOf(token, end - 1);
    if (index >= floor && index + token.length > best) {
      best = index + token.length;
      width = token.length;
    }
  }
  return width ? best : end;
}

function normalizeRevisionMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw adapterError("sourceRevisions must be an object");
  const output = {};
  for (const [key, revision] of Object.entries(value)) output[requiredId(key, "sourceRevisions key")] = positiveInteger(revision, `sourceRevisions.${key}`);
  if (!Object.keys(output).length) throw adapterError("sourceRevisions cannot be empty");
  return Object.freeze(output);
}

function normalizeEvidence(value) {
  if (!Array.isArray(value) || !value.length) throw adapterError("dependency evidence is required");
  return [...new Set(value.map((item) => String(item || "").trim()).filter(Boolean))];
}

function uniqueIds(value, label) {
  if (!Array.isArray(value) || !value.length) throw adapterError(`${label} must be a non-empty array`);
  return [...new Set(value.map((item) => requiredId(item, label)))];
}

function requiredId(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(normalized)) throw adapterError(`${label} is invalid`);
  return normalized;
}

function requiredSha256(value, label) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) throw adapterError(`${label} must be a SHA-256`);
  return normalized;
}

function requiredText(value, label, maxLength) {
  const normalized = String(value || "").trim();
  if (!normalized) throw adapterError(`${label} is required`);
  return normalized.slice(0, maxLength);
}

function requiredEnum(value, allowed, label) {
  const normalized = String(value || "").trim();
  if (!allowed.includes(normalized)) throw adapterError(`${label} is invalid`);
  return normalized;
}

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw adapterError(`${label} must be a positive integer`);
  return number;
}

function nonNegativeInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw adapterError(`${label} must be a non-negative integer`);
  return number;
}

function boundedInteger(value, min, max, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) throw adapterError(`${label} must be between ${min} and ${max}`);
  return number;
}

function adapterError(message, code = "MANDRAMA_VIMAX_ADAPTER_INVALID") {
  const error = new Error(message);
  error.code = code;
  return error;
}

export {
  PLANNING_TOOLS,
  STALE_DEPENDENCIES,
  buildProviderNeutralRenderContract,
  buildRenderDependencyReport,
  chunkSourceText,
  compactPlanningContext,
  createPlanningToolContract,
  planningSourceDecision,
  staleKeysForChanges
};
