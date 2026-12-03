function referencePickerItemKey(item = {}) {
  const explicit = String(item.key || "").trim();
  if (explicit) return explicit;
  const source = String(item.sourceUrl || item.referenceUrl || item.url || "").trim();
  if (source) return source;
  const id = String(item.assetId || item.id || "").trim();
  return id ? `asset:${id}` : "";
}

function normalizeReferencePickerDraft(items = [], { max = 14 } = {}) {
  const limit = Math.max(0, Math.floor(Number(max) || 0));
  const seen = new Set();
  const result = [];
  for (const item of Array.isArray(items) ? items : []) {
    const key = referencePickerItemKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push({ ...item, key });
    if (result.length >= limit) break;
  }
  return result;
}

function toggleReferencePickerDraft(items = [], item = {}, { max = 14 } = {}) {
  const draft = normalizeReferencePickerDraft(items, { max });
  const key = referencePickerItemKey(item);
  const existingIndex = draft.findIndex((candidate) => referencePickerItemKey(candidate) === key);
  if (existingIndex >= 0) {
    return {
      items: draft.filter((_candidate, index) => index !== existingIndex),
      selected: false,
      rejected: false
    };
  }
  if (!key || draft.length >= max) {
    return { items: draft, selected: false, rejected: true };
  }
  return {
    items: [...draft, { ...item, key }],
    selected: true,
    rejected: false
  };
}

function sameReferencePickerDraft(left = [], right = []) {
  const leftKeys = normalizeReferencePickerDraft(left).map(referencePickerItemKey);
  const rightKeys = normalizeReferencePickerDraft(right).map(referencePickerItemKey);
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key, index) => key === rightKeys[index]);
}

export {
  normalizeReferencePickerDraft,
  referencePickerItemKey,
  sameReferencePickerDraft,
  toggleReferencePickerDraft
};
