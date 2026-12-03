import { historyVisualSignature } from "./result-delivery-state.js";

export function mergeHistorySyncPage({
  history = [],
  pageItems = [],
  total = history.length,
  offset = 0,
  isNearLatest = false
} = {}) {
  const mergedById = new Map();
  history.forEach((record) => {
    if (record?.localId) mergedById.set(record.localId, record);
  });

  let changed = false;
  let hasNewRecords = false;
  pageItems.forEach((record) => {
    if (!record?.localId) return;
    const existing = mergedById.get(record.localId);
    if (!existing) {
      mergedById.set(record.localId, record);
      changed = true;
      hasNewRecords = true;
      return;
    }

    const merged = mergeHistoryRecordForDisplay(existing, record);
    if (!historyRecordsEqual(existing, merged)) {
      mergedById.set(record.localId, merged);
      changed = true;
    }
  });

  if (!changed) {
    return {
      history,
      historyTotal: Math.max(Number(total || 0), history.length),
      historyOffset: Number(offset || 0),
      changed: false,
      hasNewRecords: false,
      shouldScrollToLatest: false
    };
  }

  const nextHistory = sortHistoryOldestFirst([...mergedById.values()]);
  return {
    history: nextHistory,
    historyTotal: Math.max(Number(total || 0), nextHistory.length),
    historyOffset: Number(offset || 0),
    changed: true,
    hasNewRecords,
    shouldScrollToLatest: Boolean(hasNewRecords && isNearLatest)
  };
}

function mergeHistoryRecordForDisplay(existing = {}, incoming = {}) {
  const existingHasImage = hasDisplayImage(existing);
  const incomingHasImage = hasDisplayImage(incoming);
  const merged = {
    ...existing,
    ...incoming,
    createdAt: incoming.createdAt || existing.createdAt,
    payload: {
      ...(existing.payload || {}),
      ...(incoming.payload || {})
    }
  };
  const estimatedSeconds = incoming.estimatedSeconds ?? existing.estimatedSeconds;
  if (estimatedSeconds !== undefined) merged.estimatedSeconds = estimatedSeconds;

  if (existingHasImage && !incomingHasImage) {
    merged.status = existing.status === "succeeded" || existing.url ? "succeeded" : existing.status;
    merged.progress = existing.progress ?? merged.progress;
    merged.raw = existing.raw || merged.raw;
    merged.error = existing.error || "";
    merged.url = existing.url || merged.url;
    merged.previewUrl = existing.previewUrl || merged.previewUrl;
    merged.thumbnailUrl = existing.thumbnailUrl || merged.thumbnailUrl;
    merged.originalUrl = existing.originalUrl || merged.originalUrl;
    merged.storedImage = existing.storedImage || merged.storedImage;
    merged.storedPreview = existing.storedPreview || merged.storedPreview;
    merged.storedThumbnail = existing.storedThumbnail || merged.storedThumbnail;
    merged.cosImageKey = existing.cosImageKey || merged.cosImageKey;
    merged.cosPreviewKey = existing.cosPreviewKey || merged.cosPreviewKey;
    merged.cosThumbnailKey = existing.cosThumbnailKey || merged.cosThumbnailKey;
  }

  if (incomingHasImage && (!existingHasImage || incoming.status === "failed" || incoming.status === "violation")) {
    merged.status = incoming.status === "failed" || incoming.status === "violation" ? incoming.status : "succeeded";
    merged.progress = 100;
  }

  return merged;
}

function hasDisplayImage(record = {}) {
  return Boolean(record.url || record.previewUrl || record.thumbnailUrl);
}

function historyRecordsEqual(left, right) {
  return historyVisualSignature(left) === historyVisualSignature(right);
}

function sortHistoryOldestFirst(records) {
  return records.sort((a, b) => recordTime(a) - recordTime(b));
}

function recordTime(record) {
  return new Date(record?.createdAt || record?.updatedAt || 0).getTime();
}
