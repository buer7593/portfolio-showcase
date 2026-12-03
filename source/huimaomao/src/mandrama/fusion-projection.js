import {
  createMandramaGraphEdge,
  createMandramaGraphNode,
  sha256Canonical
} from "./fusion-contracts.js";

function projectToFusionProjection(project = {}) {
  const projectId = requiredId(project.id, "project.id");
  const projectRevision = positiveInteger(project.revision, "project.revision");
  const nodes = [];
  const edges = [];
  const sourceNodes = [];

  for (const [index, source] of list(project.sourceVersions).entries()) {
    const node = createMandramaGraphNode({
      graph: "canon",
      entityType: "source",
      entityId: requiredId(source?.id, `sourceVersions[${index}].id`),
      revision: positiveInteger(source?.version || 1, `sourceVersions[${index}].version`),
      payload: {
        kind: requiredText(source?.kind, `sourceVersions[${index}].kind`, 120),
        mode: requiredText(source?.mode, `sourceVersions[${index}].mode`, 120),
        content: String(source?.content || ""),
        sha256: requiredSha256(source?.sha256, `sourceVersions[${index}].sha256`),
        immutable: source?.immutable === true,
        createdAt: optionalText(source?.createdAt, 80),
        source: optionalText(source?.source, 160)
      }
    });
    if (source?.immutable !== true) throw projectionError(`${node.entityId} is not immutable`);
    nodes.push(node);
    sourceNodes.push(node);
  }

  const seriesVersion = Number(project.series?.version || 0);
  if (seriesVersion > 0) {
    nodes.push(createMandramaGraphNode({
      graph: "adaptation",
      entityType: "adaptation_plan",
      entityId: `plan:${projectId}`,
      revision: positiveInteger(seriesVersion, "series.version"),
      payload: {
        episodeCount: Number(project.series?.episodeCount || 0),
        targetDurationSeconds: Number(project.series?.targetDurationSeconds || 0),
        world: String(project.series?.world || ""),
        characters: String(project.series?.characters || ""),
        conflict: String(project.series?.conflict || ""),
        climax: String(project.series?.climax || ""),
        ending: String(project.series?.ending || ""),
        sha256: project.series?.sha256 || sha256Canonical(project.series || {})
      }
    }));
  }

  for (const [episodeIndex, episode] of list(project.episodes).entries()) {
    const episodeId = requiredId(episode?.id, `episodes[${episodeIndex}].id`);
    const scriptRevision = positiveInteger(episode?.script?.version || 1, `${episodeId}.script.version`);
    const mapNode = createMandramaGraphNode({
      graph: "adaptation",
      entityType: "episode_source_map",
      entityId: `map:${episodeId}`,
      revision: scriptRevision,
      payload: {
        episodeId,
        sourceVersionIds: sourceNodes.map((node) => node.entityId),
        projectRevision
      }
    });
    const episodeNode = createMandramaGraphNode({
      graph: "adaptation",
      entityType: "episode",
      entityId: episodeId,
      revision: scriptRevision,
      payload: {
        index: Number(episode?.index || episodeIndex + 1),
        title: String(episode?.title || ""),
        goal: String(episode?.goal || ""),
        conflict: String(episode?.conflict || ""),
        reversal: String(episode?.reversal || ""),
        hook: String(episode?.hook || ""),
        estimatedDurationSeconds: Number(episode?.estimatedDurationSeconds || 0),
        script: {
          content: String(episode?.script?.content || ""),
          sha256: requiredSha256(episode?.script?.sha256, `${episodeId}.script.sha256`),
          status: String(episode?.script?.status || "draft"),
          approvedAt: episode?.script?.approvedAt || null,
          approvedBy: episode?.script?.approvedBy || null
        }
      }
    });
    nodes.push(mapNode, episodeNode);
    for (const sourceNode of sourceNodes) {
      edges.push(createMandramaGraphEdge({
        source: sourceNode,
        target: mapNode,
        relation: "canon_to_adaptation",
        evidence: [`source:${sourceNode.entityId}@${sourceNode.revision}`]
      }));
    }
    edges.push(createMandramaGraphEdge({
      source: mapNode,
      target: episodeNode,
      relation: "maps_source",
      evidence: [`adaptation:${mapNode.entityId}@${mapNode.revision}`]
    }));

    const assetNodesById = new Map();
    for (const [assetIndex, asset] of list(episode?.assets).entries()) {
      const assetId = requiredId(asset?.id || asset, `${episodeId}.assets[${assetIndex}].id`);
      if (assetNodesById.has(assetId)) throw projectionError(`duplicate episode asset: ${assetId}`);
      const assetNode = createMandramaGraphNode({
        graph: "production",
        entityType: "asset_binding",
        entityId: `asset:${episodeId}:${assetId}`,
        revision: positiveInteger(asset?.version || asset?.revision || 1, `${episodeId}.assets[${assetIndex}].version`),
        payload: {
          episodeId,
          assetId,
          asset: typeof asset === "object" && asset !== null ? structuredClone(asset) : { id: assetId }
        }
      });
      nodes.push(assetNode);
      assetNodesById.set(assetId, assetNode);
      edges.push(createMandramaGraphEdge({
        source: episodeNode,
        target: assetNode,
        relation: "adaptation_to_production",
        evidence: [`adaptation:${episodeId}@${scriptRevision}`]
      }));
    }

    const shotsById = new Map();
    for (const [shotIndex, shot] of list(episode?.shots).entries()) {
      const shotNode = createMandramaGraphNode({
        graph: "production",
        entityType: "shot",
        entityId: requiredId(shot?.id, `${episodeId}.shots[${shotIndex}].id`),
        revision: positiveInteger(shot?.version || shot?.revision || 1, `${episodeId}.shots[${shotIndex}].version`),
        payload: {
          episodeId,
          number: Number(shot?.number || shotIndex + 1),
          framing: String(shot?.framing || ""),
          camera: String(shot?.camera || ""),
          composition: String(shot?.composition || ""),
          action: String(shot?.action || ""),
          sound: String(shot?.sound || ""),
          dialogue: String(shot?.dialogue || ""),
          transition: String(shot?.transition || ""),
          durationSeconds: Number(shot?.durationSeconds || 0),
          entryState: String(shot?.entryState || ""),
          exitState: String(shot?.exitState || ""),
          purpose: String(shot?.purpose || ""),
          continuity: shot?.continuity && typeof shot.continuity === "object" ? structuredClone(shot.continuity) : null,
          imagePrompt: String(shot?.imagePrompt || shot?.storyboardPrompt || ""),
          storyboardPrompt: String(shot?.storyboardPrompt || shot?.imagePrompt || ""),
          motionPrompt: String(shot?.motionPrompt || shot?.videoPrompt || ""),
          videoPrompt: String(shot?.videoPrompt || shot?.motionPrompt || ""),
          assetIds: list(shot?.assetIds).map(String),
          staticFrame: shot?.staticFrame && typeof shot.staticFrame === "object" ? structuredClone(shot.staticFrame) : null,
          staticCandidates: Array.isArray(shot?.staticCandidates) ? structuredClone(shot.staticCandidates) : [],
          staticApprovedAt: shot?.staticApprovedAt || null,
          staticApprovedBy: shot?.staticApprovedBy || null,
          invalidatedAt: shot?.invalidatedAt || null,
          invalidationReason: String(shot?.invalidationReason || ""),
          sha256: requiredSha256(shot?.sha256, `${shot?.id}.sha256`)
        }
      });
      nodes.push(shotNode);
      shotsById.set(shotNode.entityId, shotNode);
      edges.push(createMandramaGraphEdge({
        source: episodeNode,
        target: shotNode,
        relation: "adaptation_to_production",
        evidence: [`adaptation:${episodeId}@${scriptRevision}`]
      }));
      for (const assetId of list(shot?.assetIds).map(String)) {
        const assetNode = assetNodesById.get(assetId);
        if (!assetNode) continue;
        edges.push(createMandramaGraphEdge({
          source: assetNode,
          target: shotNode,
          relation: "binds",
          evidence: [`production:${assetNode.entityId}@${assetNode.revision}`]
        }));
      }
    }

    const finalTakes = [];
    for (const [candidateIndex, candidate] of list(episode?.dynamic?.candidates).entries()) {
      const shotNode = shotsById.get(String(candidate?.shotId || ""));
      if (!shotNode) throw projectionError(`candidate ${candidateIndex} references an unknown shot`);
      const candidateId = requiredId(candidate?.id || `candidate:${shotNode.entityId}:${candidateIndex + 1}`, "candidate.id");
      const candidateNode = createMandramaGraphNode({
        graph: "production",
        entityType: "candidate",
        entityId: candidateId,
        revision: positiveInteger(candidate?.version || 1, `${candidateId}.version`),
        payload: structuredClone(candidate)
      });
      nodes.push(candidateNode);
      edges.push(createMandramaGraphEdge({
        source: candidateNode,
        target: shotNode,
        relation: "candidate_for",
        evidence: [`production:${shotNode.entityId}@${shotNode.revision}`]
      }));
      if (candidate?.selected === true) {
        const finalNode = createMandramaGraphNode({
          graph: "production",
          entityType: "final_take",
          entityId: `final:${shotNode.entityId}`,
          revision: positiveInteger(candidate?.selectionRevision || 1, `${candidateId}.selectionRevision`),
          payload: {
            shotId: shotNode.entityId,
            candidateId,
            selected: true,
            acceptedObservedEndState: candidate?.acceptedObservedEndState || null
          }
        });
        nodes.push(finalNode);
        finalTakes.push(finalNode);
        edges.push(createMandramaGraphEdge({
          source: candidateNode,
          target: finalNode,
          relation: "finalizes",
          evidence: [`production:${candidateId}@${candidateNode.revision}`]
        }));
      }
    }

    if (episode?.roughcut?.artifactHash) {
      const assemblyNode = createMandramaGraphNode({
        graph: "delivery",
        entityType: "assembly",
        entityId: `roughcut:${episodeId}`,
        revision: positiveInteger(episode.roughcut.version || 1, `${episodeId}.roughcut.version`),
        payload: structuredClone(episode.roughcut)
      });
      nodes.push(assemblyNode);
      for (const finalTake of finalTakes) {
        edges.push(createMandramaGraphEdge({
          source: finalTake,
          target: assemblyNode,
          relation: "production_to_delivery",
          evidence: [`production:${finalTake.entityId}@${finalTake.revision}`]
        }));
      }
    }

    if (episode?.delivery?.artifactHash) {
      const masterNode = createMandramaGraphNode({
        graph: "delivery",
        entityType: "master",
        entityId: `master:${episodeId}`,
        revision: positiveInteger(episode.delivery.version || 1, `${episodeId}.delivery.version`),
        payload: structuredClone(episode.delivery)
      });
      nodes.push(masterNode);
      for (const finalTake of finalTakes) {
        edges.push(createMandramaGraphEdge({
          source: finalTake,
          target: masterNode,
          relation: "production_to_delivery",
          evidence: [`production:${finalTake.entityId}@${finalTake.revision}`]
        }));
      }
    }
  }

  assertUniqueNodeVersions(nodes);
  return Object.freeze({
    projectId,
    projectRevision,
    nodes: Object.freeze(nodes),
    edges: Object.freeze(edges),
    sha256: sha256Canonical({ projectId, projectRevision, nodes, edges })
  });
}

function assertUniqueNodeVersions(nodes) {
  const seen = new Set();
  for (const node of nodes) {
    const key = `${node.graph}:${node.entityType}:${node.entityId}:${node.revision}`;
    if (seen.has(key)) throw projectionError(`duplicate graph node version: ${key}`);
    seen.add(key);
  }
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function requiredId(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(normalized)) throw projectionError(`${label} is invalid`);
  return normalized;
}

function requiredText(value, label, maxLength) {
  const normalized = String(value || "").trim();
  if (!normalized) throw projectionError(`${label} is required`);
  return normalized.slice(0, maxLength);
}

function optionalText(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function requiredSha256(value, label) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) throw projectionError(`${label} must be a SHA-256`);
  return normalized;
}

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw projectionError(`${label} must be a positive integer`);
  return number;
}

function projectionError(message) {
  const error = new Error(message);
  error.code = "MANDRAMA_FUSION_PROJECTION_INVALID";
  return error;
}

export { projectToFusionProjection };
