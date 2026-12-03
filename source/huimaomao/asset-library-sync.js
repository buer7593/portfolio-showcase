import { createHash } from "node:crypto";
import path from "node:path";

const APPROVED_STATES = new Set(["approved", "confirmed", "accepted", "completed", "final", "published"]);

function collectRequirementSyncArtifacts(record = {}, link = {}) {
  const recordApproved = Boolean(record.confirmed === true || record.approved === true)
    || APPROVED_STATES.has(String(record.status || "").toLowerCase());
  const roots = [
    ["confirmedOutputs", record.confirmedOutputs],
    ["deliverables", record.deliverables],
    ["outputs", record.outputs],
    ["conceptHandoff", record.conceptHandoff]
  ];
  return roots.flatMap(([name, value]) => collectApprovedMediaArtifacts(value, {
    forceApproved: recordApproved || name === "confirmedOutputs",
    sourceType: "requirement",
    sourceRecordId: link.linkId || record.id,
    pathPrefix: name
  }));
}

function collectStorySyncArtifacts(record = {}, link = {}) {
  const approvedStages = new Set(Array.isArray(record.approvedStages) ? record.approvedStages : []);
  const sourceRecordId = link.linkId || record.id;
  const artifacts = [];
  for (const stage of ["visuals", "roughcut", "acceptance"]) {
    if (!approvedStages.has(stage)) continue;
    artifacts.push(...collectApprovedMediaArtifacts(record.outputs?.[stage], {
      forceApproved: true,
      sourceType: "story",
      sourceRecordId,
      pathPrefix: stage
    }));
  }
  return artifacts;
}

function collectVideoSyncArtifacts(record = {}, link = {}) {
  const sourceRecordId = String(link.linkId || record.id || "").trim();
  if (!sourceRecordId) return [];
  const approvedArtifactIds = new Set((Array.isArray(record.approvals) ? record.approvals : [])
    .filter((approval) => ["approve", "approved", "accepted"].includes(
      String(approval?.decision || approval?.status || "").trim().toLowerCase()
    ))
    .map((approval) => String(approval.artifactId || "").trim())
    .filter(Boolean));
  const finalProject = APPROVED_STATES.has(String(record.status || "").trim().toLowerCase());
  return (Array.isArray(record.artifacts) ? record.artifacts : [])
    .filter((artifact) => artifact?.valid !== false)
    .filter((artifact) => finalProject || approvedArtifactIds.has(String(artifact.id || "").trim()))
    .map((artifact) => {
      const mime = String(artifact.mediaType || artifact.mime || "").trim().toLowerCase();
      const mediaType = mediaTypeFromMime(mime) || mediaTypeFromUrl(artifact.filename);
      if (!mediaType) return null;
      const artifactId = String(artifact.id || "").trim();
      const metadata = artifact.metadata && typeof artifact.metadata === "object"
        ? artifact.metadata
        : {};
      const url = `/api/video-workflows/artifacts?projectId=${encodeURIComponent(sourceRecordId)}&artifactId=${encodeURIComponent(artifactId)}&download=1`;
      return {
        sourceType: "video",
        sourceRecordId,
        sourceArtifactId: artifactId,
        name: String(artifact.filename || artifact.name || `${mediaLabel(mediaType)}产物`).trim(),
        mediaType,
        kind: String(metadata.kind || metadata.usage || "other").toLowerCase(),
        url,
        referenceFile: "",
        cosObject: "",
        previewObject: "",
        thumbnailUrl: "",
        mime: mime || mimeFromMediaType(mediaType),
        width: finiteNumber(metadata.width),
        height: finiteNumber(metadata.height),
        durationMs: finiteNumber(metadata.durationMs ?? (Number(metadata.durationSeconds) * 1000)),
        bytes: finiteNumber(metadata.bytes || metadata.size),
        sha256: String(artifact.sha256 || metadata.sha256 || "").trim().toLowerCase()
      };
    })
    .filter(Boolean);
}

function collectApprovedMediaArtifacts(value, options = {}, pathParts = [], inheritedApproval = false, seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return [];
  seen.add(value);
  const approved = Boolean(options.forceApproved || inheritedApproval || value.confirmed === true || value.approved === true)
    || APPROVED_STATES.has(String(value.status || value.state || "").toLowerCase());
  const currentPath = [options.pathPrefix, ...pathParts].filter(Boolean);
  const artifacts = [];
  if (approved) {
    const artifact = mediaArtifact(value, currentPath, options);
    if (artifact) artifacts.push(artifact);
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      artifacts.push(...collectApprovedMediaArtifacts(
        item,
        options,
        [...pathParts, String(index)],
        approved,
        seen
      ));
    });
  } else {
    for (const [key, item] of Object.entries(value)) {
      if (item && typeof item === "object") {
        artifacts.push(...collectApprovedMediaArtifacts(
          item,
          options,
          [...pathParts, key],
          approved,
          seen
        ));
      }
    }
  }
  return artifacts;
}

function mediaArtifact(node, pathParts, options) {
  const candidates = [
    ["image", node.imageUrl || node.referenceUrl || node.originalUrl],
    ["video", node.videoUrl],
    ["audio", node.audioUrl || node.voiceUrl],
    [mediaTypeFromMime(node.mime || node.contentType), node.url]
  ].filter(([, url]) => typeof url === "string" && url.trim());
  const [declaredType, rawUrl] = candidates[0] || [];
  const cosObject = String(node.cosObject || node.cosKey || node.objectKey || "").trim();
  const url = String(rawUrl || node.url || "").trim();
  const mediaType = declaredType || mediaTypeFromMime(node.mime || node.contentType) || mediaTypeFromUrl(url);
  if (!mediaType || (!url && !cosObject)) return null;
  const sourceArtifactId = String(node.artifactId || node.id || stableArtifactId([
    options.sourceType,
    options.sourceRecordId,
    pathParts.join("."),
    url,
    cosObject
  ])).trim();
  return {
    sourceType: options.sourceType || "sync",
    sourceRecordId: String(options.sourceRecordId || "").trim(),
    sourceArtifactId,
    name: String(node.name || node.title || node.filename || `${mediaLabel(mediaType)} ${pathParts.at(-1) || ""}`).trim(),
    mediaType,
    kind: String(node.kind || node.usage || "other").toLowerCase(),
    url,
    referenceFile: referenceFileFromUrl(url),
    cosObject,
    previewObject: String(node.previewObject || node.previewKey || "").trim(),
    thumbnailUrl: String(node.thumbnailUrl || node.posterUrl || node.waveformUrl || "").trim(),
    mime: String(node.mime || node.contentType || mimeFromMediaType(mediaType)).trim(),
    width: finiteNumber(node.width),
    height: finiteNumber(node.height),
    durationMs: finiteNumber(node.durationMs ?? (Number(node.durationSeconds) * 1000)),
    bytes: finiteNumber(node.bytes || node.size),
    sha256: String(node.sha256 || node.hash || "").trim().toLowerCase()
  };
}

function deduplicateSyncArtifacts(artifacts) {
  const byKey = new Map();
  for (const artifact of Array.isArray(artifacts) ? artifacts : []) {
    const key = [
      artifact.sourceType,
      artifact.sourceRecordId,
      artifact.sourceArtifactId
    ].join("\u0000");
    if (!byKey.has(key)) byKey.set(key, artifact);
  }
  return [...byKey.values()];
}

function referenceFileFromUrl(value) {
  try {
    const parsed = new URL(String(value || ""), "http://local.invalid");
    const queryFile = parsed.searchParams.get("file");
    const candidate = queryFile || path.posix.basename(parsed.pathname);
    return /^[^\\/:*?"<>|]{1,255}$/.test(candidate || "") ? candidate : "";
  } catch {
    return "";
  }
}

function mediaTypeFromMime(value) {
  const mime = String(value || "").toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "";
}

function mediaTypeFromUrl(value) {
  let extension = "";
  try {
    extension = path.posix.extname(new URL(String(value || ""), "http://local.invalid").pathname).toLowerCase();
  } catch {}
  if ([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"].includes(extension)) return "image";
  if ([".mp4", ".mov", ".webm", ".m4v"].includes(extension)) return "video";
  if ([".mp3", ".wav", ".m4a", ".ogg", ".aac", ".flac"].includes(extension)) return "audio";
  return "";
}

function mimeFromMediaType(value) {
  if (value === "image") return "image/jpeg";
  if (value === "video") return "video/mp4";
  if (value === "audio") return "audio/mpeg";
  return "";
}

function mediaLabel(value) {
  if (value === "video") return "视频";
  if (value === "audio") return "音频";
  return "图片";
}

function stableArtifactId(parts) {
  return `artifact-${createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 24)}`;
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : null;
}

export {
  collectApprovedMediaArtifacts,
  collectRequirementSyncArtifacts,
  collectStorySyncArtifacts,
  collectVideoSyncArtifacts,
  deduplicateSyncArtifacts
};
