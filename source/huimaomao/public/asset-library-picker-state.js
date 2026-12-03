const ASSET_LIBRARY_PICKER_CONTEXTS = Object.freeze({
  "image-studio": Object.freeze({ label: "AI 生图", max: 14 }),
  "character-source": Object.freeze({ label: "角色视觉资料", max: 4 }),
  "character-generation": Object.freeze({ label: "角色四方向参考", max: 4 }),
  "requirement-concept": Object.freeze({ label: "需求概念图", max: 12 }),
  "story-visual": Object.freeze({ label: "漫剧视觉参考", max: 4 }),
  "story-roughcut": Object.freeze({ label: "漫剧粗剪素材", max: 9, min: 1, dynamic: true }),
  "video-generation": Object.freeze({ label: "视频生成素材", max: 15 })
});

const ASSET_LIBRARY_USE_TARGETS = Object.freeze(
  Object.entries(ASSET_LIBRARY_PICKER_CONTEXTS).map(([id, config]) => Object.freeze({
    id,
    label: config.label
  }))
);

function normalizeAssetPickerContext(value, fallback = "image-studio") {
  const context = String(value || "").trim().toLowerCase();
  return Object.hasOwn(ASSET_LIBRARY_PICKER_CONTEXTS, context) ? context : fallback;
}

function assetPickerLimit(context, override) {
  const normalizedContext = normalizeAssetPickerContext(context);
  const config = ASSET_LIBRARY_PICKER_CONTEXTS[normalizedContext];
  const requested = Math.floor(Number(override));
  if (!Number.isFinite(requested)) return config.max;
  const minimum = config.dynamic ? config.min : 0;
  return Math.max(minimum, Math.min(config.max, requested));
}

function assetPickerRequiresExactCount(context) {
  return normalizeAssetPickerContext(context) === "story-roughcut";
}

function assetSelectionKey(asset = {}) {
  const referenceFile = String(asset.referenceFile || "").trim();
  if (referenceFile) return `file:${referenceFile}`;
  const referenceUrl = String(asset.referenceUrl || asset.url || "").trim();
  if (referenceUrl) return `url:${referenceUrl}`;
  const id = String(asset.id || "").trim();
  return id ? `id:${id}` : "";
}

function dedupeAssetSelection(items = []) {
  const seen = new Set();
  const result = [];
  for (const item of Array.isArray(items) ? items : []) {
    const key = assetSelectionKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

function normalizeAssetSelection(items = [], { max = Number.POSITIVE_INFINITY } = {}) {
  const limit = normalizeSelectionLimit(max);
  return dedupeAssetSelection(items).slice(0, limit);
}

function mergeAssetSelections(existing = [], incoming = [], { max = Number.POSITIVE_INFINITY } = {}) {
  const limit = normalizeSelectionLimit(max);
  const items = dedupeAssetSelection(existing);
  const keys = new Set(items.map(assetSelectionKey));
  const added = [];
  const duplicates = [];
  const rejected = [];
  for (const item of Array.isArray(incoming) ? incoming : []) {
    const key = assetSelectionKey(item);
    if (!key || keys.has(key)) {
      duplicates.push(item);
      continue;
    }
    if (items.length >= limit) {
      rejected.push(item);
      continue;
    }
    keys.add(key);
    items.push(item);
    added.push(item);
  }
  return {
    items,
    added,
    duplicates,
    rejected,
    remaining: Math.max(0, limit - items.length)
  };
}

function toggleAssetSelection(items = [], asset = {}, { max = Number.POSITIVE_INFINITY } = {}) {
  const normalized = dedupeAssetSelection(items);
  const key = assetSelectionKey(asset);
  const existingIndex = normalized.findIndex((item) => assetSelectionKey(item) === key);
  if (existingIndex >= 0) {
    return {
      items: normalized.filter((_item, index) => index !== existingIndex),
      selected: false,
      rejected: []
    };
  }
  const merged = mergeAssetSelections(normalized, [asset], { max });
  return {
    items: merged.items,
    selected: merged.added.length === 1,
    rejected: merged.rejected
  };
}

function moveAssetSelection(items = [], assetOrKey, direction) {
  const normalized = dedupeAssetSelection(items);
  const key = typeof assetOrKey === "string" ? assetOrKey : assetSelectionKey(assetOrKey);
  const index = normalized.findIndex((item) => assetSelectionKey(item) === key);
  const delta = direction === "up" || Number(direction) < 0 ? -1 : 1;
  const nextIndex = index + delta;
  if (index < 0 || nextIndex < 0 || nextIndex >= normalized.length) return normalized;
  const result = [...normalized];
  [result[index], result[nextIndex]] = [result[nextIndex], result[index]];
  return result;
}

function normalizeSelectionLimit(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : Number.POSITIVE_INFINITY;
}

export {
  ASSET_LIBRARY_PICKER_CONTEXTS,
  ASSET_LIBRARY_USE_TARGETS,
  assetPickerLimit,
  assetPickerRequiresExactCount,
  assetSelectionKey,
  dedupeAssetSelection,
  mergeAssetSelections,
  moveAssetSelection,
  normalizeAssetPickerContext,
  normalizeAssetSelection,
  toggleAssetSelection
};
