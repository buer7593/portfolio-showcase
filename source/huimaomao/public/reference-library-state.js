export const REFERENCE_LIBRARY_PAGE_SIZE = 30;
export const REFERENCE_LIBRARY_SCROLL_ATTEMPTS_REQUIRED = 3;

export function mergeReferenceLibraryItems(currentItems = [], incomingItems = []) {
  const merged = new Map();
  [...currentItems, ...incomingItems].forEach((item) => {
    const key = String(item?.key || item?.sourceUrl || "").trim();
    if (!key || merged.has(key)) return;
    merged.set(key, { ...item, key });
  });
  return [...merged.values()].sort((left, right) => {
    const existingOrder = Number(Boolean(right.isExisting)) - Number(Boolean(left.isExisting));
    if (existingOrder) return existingOrder;
    return Date.parse(right.createdAt || "") - Date.parse(left.createdAt || "");
  });
}

export function referencePreviewGrid(itemCount = 0) {
  const count = Math.max(0, Math.min(14, Number(itemCount || 0)));
  if (count <= 1) return { columns: 1, rows: 1 };
  if (count <= 4) return { columns: 2, rows: Math.ceil(count / 2) };
  if (count <= 9) return { columns: 3, rows: Math.ceil(count / 3) };
  return { columns: 4, rows: Math.ceil(count / 4) };
}

export function nextReferenceLibraryVisibleCount(currentCount, itemCount, pageSize = REFERENCE_LIBRARY_PAGE_SIZE) {
  const current = Math.max(0, Number(currentCount || 0));
  const total = Math.max(0, Number(itemCount || 0));
  return Math.min(total, current + Math.max(1, Number(pageSize || REFERENCE_LIBRARY_PAGE_SIZE)));
}

export function olderReferenceLibraryPage(offset, pageSize = REFERENCE_LIBRARY_PAGE_SIZE) {
  const currentOffset = Math.max(0, Number(offset || 0));
  const size = Math.max(1, Number(pageSize || REFERENCE_LIBRARY_PAGE_SIZE));
  const nextOffset = Math.max(0, currentOffset - size);
  return {
    offset: nextOffset,
    limit: currentOffset - nextOffset
  };
}

export function hasMoreReferenceLibraryItems({ visibleCount = 0, itemCount = 0, historyOffset = 0 } = {}) {
  return Number(visibleCount) < Number(itemCount) || Number(historyOffset) > 0;
}

export function shouldLoadMoreReferenceLibrary({
  scrollTop = 0,
  clientHeight = 0,
  scrollHeight = 0,
  threshold = 180
} = {}) {
  if (Number(scrollHeight) <= 0) return false;
  return Number(scrollTop) + Number(clientHeight) >= Number(scrollHeight) - Number(threshold);
}

export function advanceReferenceLibraryScrollGate({
  attempts = 0,
  deltaY = 0,
  nearBottom = false,
  required = REFERENCE_LIBRARY_SCROLL_ATTEMPTS_REQUIRED
} = {}) {
  const requiredAttempts = Math.max(1, Number(required || REFERENCE_LIBRARY_SCROLL_ATTEMPTS_REQUIRED));
  if (!nearBottom || Number(deltaY) <= 0) {
    return { attempts: 0, shouldLoad: false, remaining: requiredAttempts };
  }

  const nextAttempts = Math.min(requiredAttempts, Math.max(0, Number(attempts || 0)) + 1);
  const shouldLoad = nextAttempts >= requiredAttempts;
  return {
    attempts: shouldLoad ? 0 : nextAttempts,
    shouldLoad,
    remaining: shouldLoad ? requiredAttempts : requiredAttempts - nextAttempts
  };
}
