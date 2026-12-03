export function shouldSynthesizeMissingBatchItems({
  record = {},
  sourceItems = [],
  total = 1,
  presentCount = sourceItems.length
} = {}) {
  const normalizedTotal = normalizeBatchTotal(total);
  if (normalizedTotal <= 1 || presentCount >= normalizedTotal) return false;
  if (isActiveWithoutImage(record)) return true;
  return sourceItems.some((item) => isActiveWithoutImage(item));
}

export function editableBatchCount(record = {}) {
  const total = normalizeBatchTotal(record.payload?.batchTotal);
  if (total <= 1) return 1;

  const items = realBatchItems(record);
  const indexes = new Set(items
    .map((item) => Number(item.payload?.batchIndex || 0))
    .filter((index) => index >= 1 && index <= total));

  if (indexes.size >= total) return total;
  if (items.length >= total && !indexes.size) return total;
  if (items.some((item) => isActiveWithoutImage(item))) return total;
  return 1;
}

function realBatchItems(record = {}) {
  const source = Array.isArray(record.batchItems) && record.batchItems.length
    ? record.batchItems
    : [record];
  return flattenBatchRecords(source).filter((item) => (
    item?.localId && !String(item.localId).includes("-pending-")
  ));
}

function flattenBatchRecords(items = []) {
  const flattened = [];
  items.forEach((item) => {
    if (!item) return;
    if (Array.isArray(item.batchItems) && item.batchItems.length) {
      flattened.push(...flattenBatchRecords(item.batchItems));
      return;
    }
    flattened.push(item);
  });
  return flattened;
}

function isActiveWithoutImage(record = {}) {
  return isPendingStatus(record.status) && !hasDisplayImage(record);
}

function isPendingStatus(status) {
  return status === "running" || status === "submitting" || status === "created";
}

function hasDisplayImage(record = {}) {
  return Boolean(record.url || record.previewUrl || record.thumbnailUrl);
}

function normalizeBatchTotal(value) {
  return Math.max(1, Math.min(4, Number(value || 1)));
}
