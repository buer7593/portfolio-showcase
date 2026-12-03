const EXPLICIT_REFERENCE_IMAGE_PATTERN = /(\u53c2\u8003\u56fe(?:\u7247|\u50cf)?|\u8fd9\u5f20\u56fe|\u8fd9\u4e2a\u89d2\u8272|\u56fe\u4e2d(?:\u7684)?(?:\u89d2\u8272|\u4eba\u7269|\u4e3b\u4f53)|\u4e0a\u4f20(?:\u7684)?(?:\u56fe|\u56fe\u7247|\u56fe\u50cf)|reference\s+image)/i;
const REFERENCE_RECREATION_PATTERN = /(\u6839\u636e|\u57fa\u4e8e|\u6309\u7167|\u4f9d\u7167|\u53c2\u7167|\u4f7f\u7528|\u91c7\u7528).{0,16}(\u53c2\u8003\u56fe|\u539f\u56fe|\u8fd9\u5f20\u56fe|\u4e0a\u4f20(?:\u7684)?(?:\u56fe|\u56fe\u7247|\u56fe\u50cf))|(\u590d\u523b|\u8fd8\u539f).{0,16}(\u53c2\u8003\u56fe|\u539f\u56fe|\u8fd9\u5f20\u56fe|\u89d2\u8272|\u4eba\u7269|\u4e3b\u4f53)/i;
const CONDITIONAL_REFERENCE_BOUNDARY_PATTERN = /\u53c2\u8003\u56fe\u4f7f\u7528\u8fb9\u754c\s*[\uff1a:]\s*\u82e5\u9644\u5e26\u53c2\u8003\u56fe(?:\u7247|\u50cf)?[\uff0c,][^\u3002\uff01\uff1f\r\n]*(?:[\u3002\uff01\uff1f]+|$)/gi;

async function normalizeReferenceImagesForRecord(record = {}, storeReferenceImage) {
  if (!record || typeof record !== "object" || !Array.isArray(record.payload?.images)) return record;
  if (typeof storeReferenceImage !== "function") throw new Error("storeReferenceImage is required");

  const images = [];
  const errors = [];
  for (let index = 0; index < record.payload.images.length; index += 1) {
    const image = record.payload.images[index];
    if (!image) continue;
    try {
      images.push(await storeReferenceImage(image));
    } catch (error) {
      images.push(image);
      errors.push({
        index,
        message: error.message || String(error)
      });
    }
  }

  const nextRecord = {
    ...record,
    payload: {
      ...record.payload,
      images
    }
  };
  if (errors.length) {
    nextRecord.referenceStoreError = errors.map((error) => error.message).join("; ");
    nextRecord.referenceStoreErrors = errors;
  }
  return nextRecord;
}

function auditReferenceIntegrity(records = [], options = {}) {
  const sinceMs = Date.parse(options.since || "");
  const hasSince = Number.isFinite(sinceMs);
  const sampleLimit = Math.max(1, Number(options.sampleLimit || 10));
  const scopedRecords = (Array.isArray(records) ? records : []).filter((record) => {
    if (!hasSince) return true;
    return recordTime(record) >= sinceMs;
  });
  const missing = scopedRecords.filter((record) => (
    referencePromptNeedsImages(record.payload?.prompt || record.payload?.originalPrompt || "")
    && referenceImages(record).length === 0
  ));
  const unarchived = scopedRecords.filter((record) => (
    referenceImages(record).some((image) => typeof image === "string" && image.startsWith("data:image/"))
  ));

  return {
    ok: missing.length === 0 && unarchived.length === 0,
    since: hasSince ? new Date(sinceMs).toISOString() : null,
    referenceMissingRecent: missing.length,
    referenceDataUrlsUnarchived: unarchived.length,
    referenceIntegritySamples: {
      missing: sampleRecords(missing, sampleLimit),
      unarchived: sampleRecords(unarchived, sampleLimit)
    }
  };
}

function referencePromptNeedsImages(prompt = "") {
  const text = String(prompt || "")
    .replace(CONDITIONAL_REFERENCE_BOUNDARY_PATTERN, "")
    .trim();
  return EXPLICIT_REFERENCE_IMAGE_PATTERN.test(text)
    || REFERENCE_RECREATION_PATTERN.test(text);
}

function imageStoreErrorState(record = {}) {
  if (!record?.imageStoreError) return "none";
  if (record.status !== "succeeded" || record.archiveStatus !== "archived") return "unresolved";

  const requiredStoredFields = [record.storedImage, record.storedPreview, record.storedThumbnail];
  const requiredCosFields = [record.cosImageKey, record.cosPreviewKey, record.cosThumbnailKey];
  const hasCompleteStorageMetadata = [...requiredStoredFields, ...requiredCosFields]
    .every((value) => typeof value === "string" && value.trim());
  const hasCompleteStoredUrls = [
    [record.url, /^\/api\/stored-image(?:\?|$)/],
    [record.previewUrl, /^\/api\/stored-preview(?:\?|$)/],
    [record.thumbnailUrl, /^\/api\/stored-thumbnail(?:\?|$)/]
  ].every(([value, pattern]) => typeof value === "string" && pattern.test(value));

  return hasCompleteStorageMetadata && hasCompleteStoredUrls ? "recovered-stale" : "unresolved";
}

function referenceImages(record = {}) {
  return Array.isArray(record.payload?.images) ? record.payload.images.filter(Boolean) : [];
}

function sampleRecords(records, limit) {
  return records.slice(0, limit).map((record) => ({
    localId: record.localId || null,
    createdAt: record.createdAt || null,
    updatedAt: record.updatedAt || null,
    status: record.status || null,
    prompt: record.payload?.prompt || record.payload?.originalPrompt || "",
    referenceCount: referenceImages(record).length
  }));
}

function recordTime(record = {}) {
  const timestamp = Date.parse(record.createdAt || record.updatedAt || "");
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export {
  auditReferenceIntegrity,
  imageStoreErrorState,
  normalizeReferenceImagesForRecord,
  referenceImages,
  referencePromptNeedsImages
};
