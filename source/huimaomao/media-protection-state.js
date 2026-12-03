const MEDIA_TARGET_STATES = new Set(["pending", "verified", "failed", "missing"]);
const MEDIA_ONLINE_STATES = new Set(["uploaded_unverified", "online_ready", "quarantined", "missing"]);

function normalizeMediaProtection(input = {}) {
  const onlineStatus = normalizeState(input.onlineStatus, MEDIA_ONLINE_STATES, "uploaded_unverified");
  const chengduStatus = normalizeState(input.chengduStatus, MEDIA_TARGET_STATES, "pending");
  const nasStatus = normalizeState(input.nasStatus, MEDIA_TARGET_STATES, "pending");
  const objectKey = normalizeObjectKey(input.objectKey || input.cosObject);
  const objectVersion = normalizeText(input.objectVersion, 500);
  const etag = normalizeEtag(input.etag || input.objectEtag);
  const sha256 = normalizeSha256(input.sha256);
  const bytes = positiveInteger(input.bytes);
  const lastModified = normalizeTimestamp(input.lastModified || input.objectLastModified);
  const protectionStatus = deriveProtectionStatus({
    onlineStatus,
    chengduStatus,
    nasStatus
  });
  return {
    objectKey,
    objectVersion,
    etag,
    sha256,
    bytes,
    lastModified,
    onlineStatus,
    chengduStatus,
    nasStatus,
    protectionStatus
  };
}

function deriveProtectionStatus(input = {}) {
  const online = normalizeState(input.onlineStatus, MEDIA_ONLINE_STATES, "uploaded_unverified");
  const chengdu = normalizeState(input.chengduStatus, MEDIA_TARGET_STATES, "pending");
  const nas = normalizeState(input.nasStatus, MEDIA_TARGET_STATES, "pending");
  if (online === "quarantined" || online === "missing" || chengdu === "missing" || nas === "missing") {
    return "missing_or_inconsistent";
  }
  if (online !== "online_ready") return "uploaded_unverified";
  if (chengdu !== "verified") return chengdu === "failed" ? "replication_failed" : "replicating";
  if (nas !== "verified") return nas === "failed" ? "nas_failed" : "protected_chengdu";
  return "fully_protected";
}

function canCleanupLocalMedia(input = {}) {
  const manifest = normalizeMediaProtection(input);
  const hasIntegrityEvidence = Boolean(manifest.etag || manifest.sha256);
  return manifest.protectionStatus === "fully_protected"
    && Boolean(manifest.objectKey)
    && manifest.bytes > 0
    && hasIntegrityEvidence;
}

function mediaProtectionManifest(asset = {}) {
  const protection = normalizeMediaProtection({
    objectKey: asset.cosObject || asset.objectKey,
    objectVersion: asset.objectVersion,
    etag: asset.objectEtag || asset.etag,
    sha256: asset.sha256,
    bytes: asset.bytes,
    lastModified: asset.objectLastModified || asset.lastModified,
    onlineStatus: asset.onlineStatus,
    chengduStatus: asset.chengduStatus,
    nasStatus: asset.nasStatus
  });
  return {
    mediaId: normalizeText(asset.id || asset.mediaId, 200),
    owner: normalizeText(asset.owner, 200),
    sourceType: normalizeText(asset.sourceType, 80),
    sourceRecordId: normalizeText(asset.sourceRecordId, 200),
    sourceArtifactId: normalizeText(asset.sourceArtifactId, 500),
    mediaType: normalizeText(asset.mediaType, 40),
    mime: normalizeText(asset.mime, 120),
    deletedAt: normalizeTimestamp(asset.deletedAt),
    purgeAt: normalizeTimestamp(asset.purgeAt),
    ...protection,
    localCleanupEligible: canCleanupLocalMedia(protection)
  };
}

function normalizeState(value, allowed, fallback) {
  const normalized = String(value || "").trim().toLowerCase();
  return allowed.has(normalized) ? normalized : fallback;
}

function normalizeObjectKey(value) {
  const normalized = String(value || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("\0") || normalized.split("/").includes("..")) return "";
  return normalized.slice(0, 1000);
}

function normalizeEtag(value) {
  return String(value || "").trim().replace(/^"|"$/g, "").slice(0, 256);
}

function normalizeSha256(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(normalized) ? normalized : "";
}

function normalizeTimestamp(value) {
  if (!value) return "";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
}

function normalizeText(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function positiveInteger(value) {
  const normalized = Math.floor(Number(value));
  return Number.isFinite(normalized) && normalized > 0 ? normalized : 0;
}

export {
  canCleanupLocalMedia,
  deriveProtectionStatus,
  mediaProtectionManifest,
  normalizeMediaProtection
};
