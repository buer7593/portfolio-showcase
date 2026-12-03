import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import Ajv2020 from "ajv/dist/2020.js";

const MODULE_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_VENDOR_ROOT = path.resolve(
  MODULE_DIRECTORY,
  "../../../vendor/mandrama/seedance-20"
);

const RULE_PATHS = Object.freeze({
  root: "SKILL.md",
  directorsRead: "references/directors-read.md",
  referenceTransfer: "references/reference-transfer-contract.md",
  promptCompiler: "references/prompt-compiler.md",
  continuationHandoff: "references/continuation-handoff.md",
  retakeProtocol: "references/retake-protocol.md",
  deliveryQc: "references/delivery-qc.md"
});

const SCHEMA_PATHS = Object.freeze({
  promptSpec: "schemas/prompt-spec.schema.json",
  clipContract: "schemas/clip-contract.schema.json",
  projectState: "schemas/project-state.schema.json",
  takeReview: "schemas/take-review.schema.json",
  generationRun: "schemas/generation-run.schema.json"
});

const REFERENCE_ROLES = new Set([
  "identity",
  "product",
  "pose",
  "costume",
  "environment",
  "first_frame",
  "last_frame",
  "source_clip",
  "motion",
  "camera",
  "timing",
  "blocking",
  "continuity_source",
  "tempo",
  "ambience",
  "music_phase",
  "rhythm",
  "delivery_tone",
  "dialogue_source",
  "observed_state",
  "target_endpoint",
  "audio",
  "style"
]);

const INTERNAL_PROMPT_LABEL = /(?:dramatic[\s._|-]*function|power[\s._|-]*shift|hidden[\s._|-]*(?:want|objective)|obstacle[\s._|-]*tactic|subtext[\s._|-]*contradiction|visible[\s._|-]*suppressed[\s._|-]*behavior|non[\s._|-]*transferable[\s._|-]*detail|stock[\s._|-]*solution[\s._|-]*refused|value[\s._|-]*(?:before|after)|prompt[\s._|-]*carriers|utility[\s._|-]*intent|non[\s._|-]*narrative[\s._|-]*refusal|\bP[\s.]*O[\s.]*V\b)/iu;

const validatorCache = new WeakMap();

export class SeedanceRuleAdapterError extends Error {
  constructor(message, details = undefined) {
    super(message);
    this.name = "SeedanceRuleAdapterError";
    this.code = "MANDRAMA_SEEDANCE_RULE_INVALID";
    if (details !== undefined) this.details = details;
  }
}

export async function loadSeedanceRuleBundle({ vendorRoot = DEFAULT_VENDOR_ROOT } = {}) {
  const resolvedVendorRoot = path.resolve(vendorRoot);
  const lock = await readJson(path.join(resolvedVendorRoot, "UPSTREAM.lock.json"), "Seedance lock");
  assertLock(lock);

  const upstreamRoot = path.join(resolvedVendorRoot, "upstream");
  const manifestPath = resolveInside(resolvedVendorRoot, lock.upstreamAllowlist);
  const manifestText = await readFile(manifestPath, "utf8");
  const allowlist = parseAllowlist(manifestText);
  if (allowlist.length !== lock.expectedUpstreamFiles) {
    fail(`Seedance allowlist has ${allowlist.length} files; lock requires ${lock.expectedUpstreamFiles}`);
  }

  const requiredPaths = [...Object.values(RULE_PATHS), ...Object.values(SCHEMA_PATHS), "LICENSE"];
  for (const relativePath of requiredPaths) {
    if (!allowlist.includes(relativePath)) {
      fail(`Locked Seedance allowlist does not include ${relativePath}`);
    }
  }

  const licenseText = await readFile(resolveInside(upstreamRoot, "LICENSE"), "utf8");
  const licenseSha256 = createHash("sha256").update(licenseText).digest("hex");
  if (licenseSha256 !== lock.licenseSha256) {
    fail("Locked Seedance license hash does not match the vendored LICENSE");
  }

  const ruleEntries = await Promise.all(Object.entries(RULE_PATHS).map(async ([name, relativePath]) => [
    name,
    await readFile(resolveInside(upstreamRoot, relativePath), "utf8")
  ]));
  const schemaEntries = await Promise.all(Object.entries(SCHEMA_PATHS).map(async ([name, relativePath]) => [
    name,
    await readJson(resolveInside(upstreamRoot, relativePath), `Seedance ${name} schema`)
  ]));

  return deepFreeze({
    metadata: {
      project: lock.project,
      repository: lock.repository,
      commit: lock.commit,
      license: lock.license,
      licenseSha256,
      closureType: lock.closureType,
      runtimePolicy: lock.runtimePolicy,
      allowlistFileCount: allowlist.length
    },
    rules: Object.fromEntries(ruleEntries),
    schemas: Object.fromEntries(schemaEntries)
  });
}

export function routeSeedanceInput(input = {}) {
  assertPlainObject(input, "Seedance input");
  const references = Array.isArray(input.references) ? input.references : [];
  const kinds = new Set(references.map((reference) => String(reference?.kind || "").toLowerCase()));
  const sequence = input.sequence === true || input.parentClipId != null || input.acceptedSource === true;

  let generationMode = "T2V";
  let sequenceRelation = sequence ? "sequence_first_clip" : "standalone";
  let openingStateSource = "planned_start_state";

  if (input.firstFrame != null && input.lastFrame != null) {
    generationMode = "FLF2V";
    sequenceRelation = sequence ? "bridge_between_known_states" : "standalone";
    openingStateSource = "user_supplied_final_frame";
  } else if (input.edit === true && (input.sourceVideo != null || kinds.has("video"))) {
    generationMode = "edit";
    openingStateSource = "source_clip";
  } else if (input.extend === true || input.acceptedSource === true) {
    generationMode = input.nativeExtend === true ? "native_extend" : "R2V";
    sequenceRelation = input.repairTail === true ? "repair_tail" : "seamless_continuation";
    openingStateSource = "observed_end_state";
  } else if (references.length > 1 || input.referenceToVideo === true) {
    generationMode = "R2V";
  } else if (input.sourceVideo != null || kinds.has("video")) {
    generationMode = "V2V";
    openingStateSource = "source_clip";
  } else if (input.sourceImage != null || kinds.has("image")) {
    generationMode = "I2V";
  }

  return deepFreeze({
    projectMode: sequence ? "sequence_project" : "standalone_clip",
    generationMode,
    sequenceRelation,
    openingStateSource,
    hasAudioReference: input.sourceAudio != null || kinds.has("audio"),
    requiresSurfaceCapabilityCheck: ["FLF2V", "edit", "native_extend"].includes(generationMode)
  });
}

export function createSeedanceDirectorIntentContract(bundle, {
  lane,
  projectId,
  clipId,
  authoringState,
  provenance
}) {
  const validators = validatorsFor(bundle);
  if (!projectId || !clipId) fail("Director intent requires projectId and clipId");
  if (!['narrative', 'non_narrative'].includes(lane)) {
    fail("Director intent lane must be narrative or non_narrative");
  }
  const validateState = lane === "narrative" ? validators.narrativeAuthoringState : validators.nonNarrativeAuthoringState;
  assertSchema(validateState, authoringState, `${lane} Director intent`);
  assertSchema(validators.authoringStateProvenance, provenance, "Director intent provenance");
  if (provenance.project_id !== projectId || provenance.clip_id !== clipId) {
    fail("Director intent provenance must match projectId and clipId");
  }
  const authoringStateSha256 = createHash("sha256").update(canonicalJsonText(authoringState)).digest("hex");
  if (provenance.authoring_state_sha256 !== authoringStateSha256) {
    fail("Director intent does not match its immutable provenance digest");
  }
  return deepFreeze({
    project_id: projectId,
    clip_id: clipId,
    directors_read_lane: lane,
    authoring_state: clone(authoringState),
    authoring_state_provenance: clone(provenance)
  });
}

export function validateSeedanceReferenceRoles(references) {
  if (!Array.isArray(references)) fail("Reference roles must be an array");
  const tags = new Set();
  const authorities = new Set();
  const normalized = references.map((reference, index) => {
    assertPlainObject(reference, `Reference ${index + 1}`);
    const { tag, primaryRole, target = "default" } = reference;
    if (typeof tag !== "string" || tag.trim().length === 0) fail(`Reference ${index + 1} requires an exact tag`);
    if (tags.has(tag)) fail(`Reference tag ${tag} is duplicated`);
    tags.add(tag);
    if (!REFERENCE_ROLES.has(primaryRole)) fail(`Reference ${tag} has unsupported primary role ${primaryRole}`);
    if (reference.authorized !== true) fail(`Reference ${tag} requires explicit rights authorization`);
    const transfers = stringArray(reference.transfers, `Reference ${tag} transfers`, { nonEmpty: true });
    const ignores = stringArray(reference.ignores, `Reference ${tag} ignores`, { nonEmpty: true });
    if (reference.multiSubject === true && !nonBlank(reference.selector)) {
      fail(`Multi-subject reference ${tag} requires an explicit selector`);
    }
    const authorityKey = `${target}\u0000${primaryRole}`;
    if (authorities.has(authorityKey)) {
      fail(`Target ${target} has more than one ${primaryRole} authority`);
    }
    authorities.add(authorityKey);
    return {
      tag,
      kind: nonBlank(reference.kind) ? reference.kind : "unspecified",
      primary_role: primaryRole,
      target,
      transfers,
      ignores,
      selector: reference.multiSubject === true ? reference.selector : null,
      authorized: true
    };
  });
  return deepFreeze(normalized);
}

export function validateSeedanceClipContract(bundle, clip) {
  assertSchema(validatorsFor(bundle).clipContract, clip, "Seedance clip contract");
  assertDisjointBeatScopes(clip);
  return deepFreeze(clone(clip));
}

export function validateSeedanceContinuity(bundle, clips) {
  if (!Array.isArray(clips) || clips.length === 0) fail("Continuity validation requires at least one clip");
  const validated = clips.map((clip) => validateSeedanceClipContract(bundle, clip));
  const byId = new Map();
  const byIndex = new Map();
  for (const clip of validated) {
    if (byId.has(clip.clip_id)) fail(`Duplicate clip_id ${clip.clip_id}`);
    if (byIndex.has(clip.sequence_index)) fail(`Duplicate sequence_index ${clip.sequence_index}`);
    byId.set(clip.clip_id, clip);
    byIndex.set(clip.sequence_index, clip);
  }

  const lineage = [];
  for (const clip of [...validated].sort((left, right) => left.sequence_index - right.sequence_index)) {
    if (clip.sequence_index === 1) {
      lineage.push({ clip_id: clip.clip_id, parent_clip_id: null, opening_state_source: "planned_start_state" });
      continue;
    }
    const parent = byId.get(clip.parent_clip_id);
    if (!parent) fail(`Clip ${clip.clip_id} references missing parent ${clip.parent_clip_id}`);
    if (parent.sequence_index >= clip.sequence_index) fail(`Clip ${clip.clip_id} parent must precede it`);
    if (!['accepted', 'accepted_with_deviation'].includes(parent.status)) {
      fail(`Clip ${clip.clip_id} cannot continue from non-accepted parent ${parent.clip_id}`);
    }
    if (!parent.observed_end_state || Object.keys(parent.observed_end_state).length === 0) {
      fail(`Accepted parent ${parent.clip_id} has no observed end state`);
    }
    assertAcyclicLineage(clip, byId);
    lineage.push({
      clip_id: clip.clip_id,
      parent_clip_id: parent.clip_id,
      opening_state_source: "observed_end_state",
      opening_state: clone(parent.observed_end_state)
    });
  }
  return deepFreeze({ clips: validated, lineage });
}

export function compileSeedancePrompt(bundle, {
  clip,
  references = [],
  sequenceRelation,
  openingStateSource,
  openingState,
  currentClipAction,
  endpoint,
  motion = [],
  camera = [],
  lighting = [],
  environment = [],
  style = [],
  audio = [],
  constraints = [],
  feltIntentCarriers = [],
  promptVersion = "v1"
}) {
  const validatedClip = validateSeedanceClipContract(bundle, clip);
  if (!validatedClip.directors_read_lane || !validatedClip.authoring_state || !validatedClip.authoring_state_provenance) {
    fail("Prompt compilation requires a complete persisted Director intent contract");
  }
  createSeedanceDirectorIntentContract(bundle, {
    lane: validatedClip.directors_read_lane,
    projectId: validatedClip.project_id,
    clipId: validatedClip.clip_id,
    authoringState: validatedClip.authoring_state,
    provenance: validatedClip.authoring_state_provenance
  });
  const validatedReferences = validateSeedanceReferenceRoles(references);
  const currentAction = currentClipAction || validatedClip.narrative_job;
  const resolvedEndpoint = endpoint || stateSummary(validatedClip.planned_end_state);
  const resolvedOpeningStateSource = openingStateSource
    || (validatedClip.sequence_index === 1 ? "planned_start_state" : "observed_end_state");
  if (!nonBlank(currentAction) || !nonBlank(resolvedEndpoint)) {
    fail("Prompt compilation requires a current action and endpoint");
  }

  const layers = [];
  pushLayer(layers, "source_roles", validatedReferences.map(referenceClause));
  if (validatedReferences.length === 0 || !['observed_end_state', 'source_clip'].includes(resolvedOpeningStateSource)) {
    pushLayer(layers, "opening_state", openingState ? [`Begin with ${stateSummary(openingState)}.`] : []);
  }
  pushLayer(layers, "current_action", [`This clip only: ${sentence(currentAction)}`]);
  const directorCarriers = validatedClip.directors_read_lane === "narrative"
    ? validatedClip.authoring_state?.prompt_carriers || []
    : [validatedClip.authoring_state?.utility_intent, validatedClip.authoring_state?.non_narrative_refusal].filter(nonBlank);
  pushLayer(layers, "director_carriers", directorCarriers);
  pushLayer(layers, "felt_intent_carriers", stringArray(feltIntentCarriers, "Felt-intent carriers"));
  pushLayer(layers, "motion", stringArray(motion, "Motion clauses"));
  pushLayer(layers, "camera", stringArray(camera, "Camera clauses"));
  pushLayer(layers, "lighting_environment_style", [
    ...stringArray(lighting, "Lighting clauses"),
    ...stringArray(environment, "Environment clauses"),
    ...stringArray(style, "Style clauses")
  ]);
  pushLayer(layers, "audio", stringArray(audio, "Audio clauses"));
  pushLayer(layers, "constraints", [
    ...validatedClip.continuity_locks.map((lock) => `Keep ${String(lock)}.`),
    ...stringArray(constraints, "Constraint clauses")
  ]);
  pushLayer(layers, "completed_beat_exclusions", validatedClip.already_happened.map((beat) => `Do not replay ${beat}.`));
  pushLayer(layers, "reserved_future_exclusions", validatedClip.reserved_for_later.map((beat) => `Do not yet ${beat}.`));
  pushLayer(layers, "endpoint", [`Stop when ${sentence(resolvedEndpoint)}`]);

  const naturalLanguagePrompt = layers.flatMap((layer) => layer.clauses).join(" ");
  if (INTERNAL_PROMPT_LABEL.test(naturalLanguagePrompt)) {
    fail("Compiled prompt exposes a Director's Read internal label");
  }

  const promptSpec = {
    project_id: validatedClip.project_id,
    clip_id: validatedClip.clip_id,
    prompt_version: promptVersion,
    sequence_relation: sequenceRelation || (validatedClip.sequence_index === 1 ? "sequence_first_clip" : "seamless_continuation"),
    generation_mode: validatedClip.generation_mode,
    reference_roles: validatedReferences,
    opening_state_source: resolvedOpeningStateSource,
    current_clip_action: currentAction,
    endpoint: resolvedEndpoint,
    completed_beat_exclusions: [...validatedClip.already_happened],
    reserved_future_exclusions: [...validatedClip.reserved_for_later],
    natural_language_prompt: naturalLanguagePrompt
  };
  assertSchema(validatorsFor(bundle).promptSpec, promptSpec, "Compiled Seedance prompt");
  return deepFreeze({ promptSpec, layers });
}

export function createSeedanceRetakeContract(bundle, {
  takeReview,
  decision,
  changedVariables = [],
  attemptNumber,
  attemptBudget,
  sameFlawCount = 0,
  evidence
}) {
  assertSchema(validatorsFor(bundle).takeReview, takeReview, "Seedance take review");
  const allowedDecisions = ['keep', 'fix_in_post', 'edit', 're_roll', 'rewrite'];
  if (!allowedDecisions.includes(decision)) fail(`Unsupported retake decision ${decision}`);
  const changes = stringArray(changedVariables, "Retake changed variables");
  if (changes.length > 1) fail("A Seedance retake may change only one variable");
  if (['edit', 're_roll', 'rewrite'].includes(decision) && changes.length !== 1) {
    fail(`${decision} requires exactly one changed variable`);
  }
  if (!Number.isInteger(attemptNumber) || attemptNumber < 1) fail("Retake attemptNumber must be a positive integer");
  if (!Number.isInteger(attemptBudget) || attemptBudget < 1) fail("Retake attemptBudget must be a positive integer");
  if (attemptNumber > attemptBudget) fail("Retake attempt budget is exhausted");
  if (sameFlawCount >= 2 && decision === "re_roll") {
    fail("The same flaw in two takes requires rewrite instead of another re-roll");
  }
  if (!nonBlank(evidence)) fail("Retake contract requires one-sentence evidence");

  const canonEligible = decision === "keep" && ['accept', 'accept_with_deviation'].includes(takeReview.verdict);
  return deepFreeze({
    project_id: takeReview.project_id,
    clip_id: takeReview.clip_id,
    take_id: takeReview.take_id,
    decision,
    changed_variable: changes[0] || null,
    attempt_number: attemptNumber,
    attempt_budget: attemptBudget,
    strategy_change_required: attemptNumber >= Math.ceil(attemptBudget / 2) && sameFlawCount > 0,
    evidence,
    canon_eligible: canonEligible,
    canon_observed_end_state: canonEligible ? clone(takeReview.observed_end_state) : null
  });
}

export function evaluateSeedanceDeliveryQc({ fileName, checks, done }) {
  const areas = ['picture', 'color', 'audio', 'text', 'continuity', 'rights', 'metadata', 'versioning', 'humanQc'];
  assertPlainObject(checks, "Delivery QC checks");
  assertPlainObject(done, "Delivery done definition");
  const blockers = [];
  for (const area of areas) {
    if (checks[area] !== true) blockers.push(`check:${area}`);
  }
  for (const field of ['creativeOwnerApproved', 'rightsClean', 'continuityTracked', 'postHandoffExplicit', 'humanQcPassed']) {
    if (done[field] !== true) blockers.push(`done:${field}`);
  }
  const fileStem = nonBlank(fileName) ? fileName.replace(/\.[A-Za-z0-9]+$/u, "") : "";
  if (!fileStem || !/^[A-Z0-9][A-Z0-9_x-]+$/u.test(fileStem)) blockers.push("filename:naming_pattern");
  if (/(?:^|_)ZH(?:_|$)/u.test(fileStem)) blockers.push("filename:chinese_script_variant");
  return deepFreeze({ ready: blockers.length === 0, blockers });
}

function validatorsFor(bundle) {
  assertPlainObject(bundle, "Seedance rule bundle");
  if (validatorCache.has(bundle)) return validatorCache.get(bundle);
  if (!bundle.schemas || !bundle.rules || bundle.metadata?.runtimePolicy !== "read-only-rule-assets-via-local-adapter") {
    fail("Seedance rule bundle is not a locked read-only adapter bundle");
  }
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  for (const schema of Object.values(bundle.schemas)) ajv.addSchema(schema);
  const clipId = bundle.schemas.clipContract.$id;
  const validators = {
    clipContract: ajv.getSchema(clipId),
    promptSpec: ajv.getSchema(bundle.schemas.promptSpec.$id),
    takeReview: ajv.getSchema(bundle.schemas.takeReview.$id),
    narrativeAuthoringState: ajv.compile({ $ref: `${clipId}#/$defs/narrative_authoring_state` }),
    nonNarrativeAuthoringState: ajv.compile({ $ref: `${clipId}#/$defs/non_narrative_authoring_state` }),
    authoringStateProvenance: ajv.compile({ $ref: `${clipId}#/$defs/authoring_state_provenance` })
  };
  if (Object.values(validators).some((validator) => typeof validator !== "function")) {
    fail("Seedance bundle is missing a required JSON schema validator");
  }
  validatorCache.set(bundle, validators);
  return validators;
}

function assertLock(lock) {
  const expected = {
    project: "seedance-20",
    closureType: "exact-install-payload",
    runtimePolicy: "read-only-rule-assets-via-local-adapter",
    upstreamAllowlist: "upstream/validation/install-payload.txt"
  };
  for (const [field, value] of Object.entries(expected)) {
    if (lock?.[field] !== value) fail(`Seedance lock ${field} must be ${value}`);
  }
  if (!/^[a-f0-9]{40}$/u.test(lock.commit || "")) fail("Seedance lock requires an exact commit SHA");
  if (!/^[a-f0-9]{64}$/u.test(lock.licenseSha256 || "")) fail("Seedance lock requires a license SHA-256");
  if (!Number.isInteger(lock.expectedUpstreamFiles) || lock.expectedUpstreamFiles < 1) {
    fail("Seedance lock requires expectedUpstreamFiles");
  }
}

function parseAllowlist(source) {
  const paths = [];
  const seen = new Set();
  for (const rawLine of source.split(/\r?\n/u)) {
    const entry = rawLine.trim();
    if (!entry || entry.startsWith("#")) continue;
    if (entry.includes("\\") || path.posix.isAbsolute(entry) || entry.split("/").includes("..")) {
      fail(`Unsafe Seedance allowlist entry ${entry}`);
    }
    if (seen.has(entry)) fail(`Duplicate Seedance allowlist entry ${entry}`);
    seen.add(entry);
    paths.push(entry);
  }
  return paths;
}

function resolveInside(root, relativePath) {
  const resolvedRoot = path.resolve(root);
  const resolvedPath = path.resolve(resolvedRoot, relativePath);
  const relative = path.relative(resolvedRoot, resolvedPath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) fail(`Path escapes Seedance vendor root: ${relativePath}`);
  return resolvedPath;
}

async function readJson(file, label) {
  let source;
  try {
    source = await readFile(file, "utf8");
  } catch (error) {
    fail(`${label} cannot be read`, { cause: error.message });
  }
  try {
    return JSON.parse(source);
  } catch (error) {
    fail(`${label} is not valid JSON`, { cause: error.message });
  }
}

function assertSchema(validate, value, label) {
  if (!validate(value)) {
    fail(`${label} failed locked Seedance schema validation`, clone(validate.errors || []));
  }
}

function assertDisjointBeatScopes(clip) {
  const scopes = [
    ["already_happened", clip.already_happened],
    ["this_clip_only", clip.this_clip_only],
    ["reserved_for_later", clip.reserved_for_later]
  ];
  const owners = new Map();
  for (const [scope, beats] of scopes) {
    for (const beat of beats) {
      if (owners.has(beat)) fail(`Beat ${beat} appears in both ${owners.get(beat)} and ${scope}`);
      owners.set(beat, scope);
    }
  }
}

function assertAcyclicLineage(start, byId) {
  const seen = new Set([start.clip_id]);
  let current = start;
  while (current.parent_clip_id) {
    if (seen.has(current.parent_clip_id)) fail(`Continuity cycle reaches ${current.parent_clip_id}`);
    seen.add(current.parent_clip_id);
    current = byId.get(current.parent_clip_id);
    if (!current) return;
  }
}

function referenceClause(reference) {
  const transfer = reference.transfers.join(", ");
  const ignore = reference.ignores.join(", ");
  const selector = reference.selector ? ` Select ${reference.selector}.` : "";
  return `${reference.tag} controls ${reference.primary_role} only; transfer ${transfer}; ignore ${ignore} from that reference.${selector}`;
}

function pushLayer(layers, name, clauses) {
  const cleaned = clauses.filter(nonBlank).map((clause) => sentence(clause));
  if (cleaned.length > 0) layers.push({ name, clauses: cleaned });
}

function stateSummary(state) {
  if (typeof state === "string") return state;
  if (nonBlank(state?.summary)) return state.summary;
  return Object.entries(state || {}).map(([key, value]) => `${key.replaceAll("_", " ")} ${String(value)}`).join(", ");
}

function sentence(value) {
  const text = String(value).trim();
  return /[.!?。！？]$/u.test(text) ? text : `${text}.`;
}

function stringArray(value, label, { nonEmpty = false } = {}) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.some((item) => !nonBlank(item))) fail(`${label} must contain only non-empty strings`);
  if (nonEmpty && value.length === 0) fail(`${label} must not be empty`);
  return [...value];
}

function assertPlainObject(value, label) {
  if (value == null || typeof value !== "object" || Array.isArray(value)) fail(`${label} must be an object`);
}

function nonBlank(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function clone(value) {
  return structuredClone(value);
}

function canonicalJsonText(value) {
  if (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string") {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) fail("Director intent provenance accepts strict JSON values only");
    return encoded;
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJsonText).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJsonText(value[key])}`).join(",")}}`;
  }
  fail("Director intent provenance accepts strict JSON values only");
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function fail(message, details) {
  throw new SeedanceRuleAdapterError(message, details);
}
