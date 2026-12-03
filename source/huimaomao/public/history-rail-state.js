const DEFAULT_RAIL_LIMIT = 150;
const DEFAULT_EAGER_RAIL_IMAGE_COUNT = 32;

export function createInitialHistoryLoadPair({ loadHistory, loadRail } = {}) {
  return {
    history: Promise.resolve(loadHistory()),
    rail: Promise.resolve(loadRail())
  };
}

export function runInitialRailLoad(load, onError = () => {}) {
  try {
    const result = load();
    return Promise.resolve(result).catch((error) => {
      onError(error);
      return undefined;
    });
  } catch (error) {
    onError(error);
    return Promise.resolve(undefined);
  }
}

export function railImageLoadingAttributes(index = 0, { eagerCount = DEFAULT_EAGER_RAIL_IMAGE_COUNT } = {}) {
  const isEager = Number(index || 0) < Math.max(0, Number(eagerCount || 0));
  return {
    loading: isEager ? "eager" : "lazy",
    decoding: "async",
    fetchPriority: isEager ? "auto" : "low"
  };
}

export function railRenderRecords({
  railHistoryLoaded = false,
  railHistory = [],
  fallbackRecords = [],
  isInitialRailLoading = false
} = {}) {
  if (railHistoryLoaded || railHistory.length) return railHistory;
  if (isInitialRailLoading) return [];
  return fallbackRecords;
}

export function mergeRailHistoryPage({
  railHistory = [],
  history = [],
  pageItems = [],
  limit = DEFAULT_RAIL_LIMIT
} = {}) {
  const mergedById = new Map();
  const historyWithThumb = history.filter(historyRailThumb);

  [...railHistory, ...historyWithThumb, ...pageItems].forEach((record) => {
    if (!record?.localId) return;
    const existing = mergedById.get(record.localId);
    mergedById.set(record.localId, existing ? mergeHistoryRecordForDisplay(existing, record) : record);
  });

  const maxItems = Math.max(DEFAULT_RAIL_LIMIT, Number(limit || 0), railHistory.length, pageItems.length, historyWithThumb.length);
  return sortHistoryNewestFirst([...mergedById.values()]).slice(0, maxItems);
}

function mergeHistoryRecordForDisplay(existing = {}, incoming = {}) {
  const existingHasImage = hasDisplayImage(existing);
  const incomingHasImage = hasDisplayImage(incoming);
  const merged = {
    ...existing,
    ...incoming,
    createdAt: incoming.createdAt || existing.createdAt,
    estimatedSeconds: incoming.estimatedSeconds ?? existing.estimatedSeconds,
    payload: {
      ...(existing.payload || {}),
      ...(incoming.payload || {})
    }
  };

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
  }

  if (incomingHasImage) {
    merged.status = incoming.status === "failed" || incoming.status === "violation" ? incoming.status : "succeeded";
    merged.progress = 100;
  }

  return merged;
}

function hasDisplayImage(record = {}) {
  return Boolean(record.url || record.previewUrl || record.thumbnailUrl);
}

function historyRailThumb(record) {
  const batchItems = batchRecords(record).filter((item) => hasDisplayImage(item));
  return record.thumbnailUrl
    || batchItems.find((item) => item.thumbnailUrl)?.thumbnailUrl
    || record.previewUrl
    || batchItems.find((item) => item.previewUrl)?.previewUrl
    || record.url
    || batchItems.find((item) => item.url)?.url
    || "";
}

function batchRecords(record) {
  return flattenBatchRecords(Array.isArray(record.batchItems) && record.batchItems.length ? record.batchItems : [record]);
}

function flattenBatchRecords(items) {
  const flattened = [];
  const seen = new Set();
  const visit = (item) => {
    if (!item || typeof item !== "object") return;
    const children = Array.isArray(item.batchItems) ? item.batchItems : [];
    const key = item.localId || item.id || `${item.createdAt || ""}:${item.url || item.thumbnailUrl || ""}`;
    if (key && !seen.has(key)) {
      seen.add(key);
      flattened.push({ ...item, batchItems: undefined });
    }
    children.forEach(visit);
  };
  items.forEach(visit);
  return flattened;
}

function sortHistoryNewestFirst(records) {
  return records.sort((a, b) => recordTime(b) - recordTime(a));
}

function recordTime(record) {
  return new Date(record.createdAt || record.updatedAt || 0).getTime();
}
