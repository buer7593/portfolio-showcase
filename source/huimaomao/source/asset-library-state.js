const ASSET_LIBRARY_KINDS = Object.freeze([
  { id: "character", label: "角色", short: "角" },
  { id: "scene", label: "场景", short: "景" },
  { id: "prop", label: "道具", short: "物" },
  { id: "storyboard", label: "分镜", short: "镜" },
  { id: "other", label: "其他", short: "藏" }
]);

const ASSET_LIBRARY_SCOPES = Object.freeze([
  { id: "active", label: "使用中" },
  { id: "trash", label: "回收站" }
]);

function normalizeAssetLibraryKind(value, fallback = "other") {
  const kind = String(value || "").trim().toLowerCase();
  return ASSET_LIBRARY_KINDS.some((item) => item.id === kind) ? kind : fallback;
}

function assetLibraryKindLabel(value) {
  const kind = normalizeAssetLibraryKind(value);
  return ASSET_LIBRARY_KINDS.find((item) => item.id === kind)?.label || "其他";
}

function assetLibraryCardKindLabel(value) {
  const kind = normalizeAssetLibraryKind(value, "");
  return kind ? assetLibraryKindLabel(kind) : "未分类";
}

function assetLibraryKindShort(value) {
  const kind = normalizeAssetLibraryKind(value);
  return ASSET_LIBRARY_KINDS.find((item) => item.id === kind)?.short || "藏";
}

function normalizeAssetLibraryQuery(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 120);
}

function recoverLegacyAssetProjectId(projectId, visibleProjects) {
  if (!/^asset-project-\d{13}-[\da-f]{6}$/.test(projectId)) return "";
  const matches = visibleProjects.filter(({ id }) =>
    /^asset-project-\d{13}-[\da-f]{13}$/.test(id) && id.startsWith(projectId)
  );
  return matches.length === 1 ? matches[0].id : "";
}

function normalizeAssetLibraryTags(value) {
  const tags = Array.isArray(value) ? value : String(value || "").split(/[，,\s]+/);
  return [...new Set(tags
    .map((item) => String(item || "").replace(/\s+/g, " ").trim().slice(0, 30))
    .filter(Boolean))].slice(0, 20);
}

function assetLibraryFilterLabel({ kind = "", categoryId = "", categories = [] } = {}) {
  if (categoryId) {
    return categories.find((item) => item.id === categoryId)?.name || "自定义分类";
  }
  return kind ? assetLibraryKindLabel(kind) : "资产库";
}

function buildAssetLibraryDestinations(projects = [], groups = [], kind = "") {
  const normalizedKind = normalizeAssetLibraryKind(kind, "");
  const activeProjects = (Array.isArray(projects) ? projects : [])
    .filter((project) => project && !project.isDefault && !project.legacy)
    .map((project) => ({
      ...project,
      id: String(project.id || ""),
      name: String(project.name || "未命名项目")
    }))
    .filter((project) => project.id);
  const activeGroups = (Array.isArray(groups) ? groups : [])
    .map((group) => ({
      ...group,
      id: String(group?.id || group?.categoryId || ""),
      projectId: String(group?.projectId || ""),
      name: String(group?.name || "未命名文件夹")
    }))
    .filter((group) => group.id && group.projectId);
  return activeProjects.map((project) => ({
    ...project,
    groups: activeGroups
      .filter((group) => group.projectId === project.id)
      .map((group) => ({
        ...group,
        compatible: !normalizedKind || group.kind === normalizedKind
      }))
  }));
}

function generatedAssetName(record = {}, index = 0) {
  const prompt = String(record.payload?.prompt || record.prompt || "").replace(/\s+/g, " ").trim();
  const base = prompt.slice(0, 42) || "AI生成资产";
  return index > 0 ? `${base} ${index + 1}` : base;
}

function normalizeAssetLibraryScope(value, fallback = "active") {
  const scope = String(value || "").trim().toLowerCase();
  return ASSET_LIBRARY_SCOPES.some((item) => item.id === scope) ? scope : fallback;
}

function assetLibraryTrashRemainingDays(asset = {}, now = new Date()) {
  const purgeAt = new Date(asset.purgeAt || "");
  const current = new Date(now);
  if (!Number.isFinite(purgeAt.getTime()) || !Number.isFinite(current.getTime())) return null;
  return Math.max(0, Math.ceil((purgeAt.getTime() - current.getTime()) / 86_400_000));
}

function assetLibraryTrashLabel(asset = {}, now = new Date()) {
  const days = assetLibraryTrashRemainingDays(asset, now);
  if (days == null) return "等待清理";
  if (days === 0) return "今天到期";
  return `${days} 天后清理`;
}

function currentPageAssetIds(assets = []) {
  const ids = (Array.isArray(assets) ? assets : [])
    .map((asset) => String(asset?.id || "").trim())
    .filter(Boolean);
  return [...new Set(ids)];
}

function summarizeCurrentPageSelection(assets = [], selectedIds = []) {
  const visibleIds = currentPageAssetIds(assets);
  const selected = new Set([...selectedIds].map((id) => String(id)));
  const selectedCount = visibleIds.filter((id) => selected.has(id)).length;
  return {
    visibleIds,
    selectedCount,
    allSelected: visibleIds.length > 0 && selectedCount === visibleIds.length,
    partiallySelected: selectedCount > 0 && selectedCount < visibleIds.length
  };
}

function toggleCurrentPageSelection(assets = [], selectedIds = []) {
  const summary = summarizeCurrentPageSelection(assets, selectedIds);
  const selected = new Set([...selectedIds].map((id) => String(id)));
  for (const id of summary.visibleIds) {
    if (summary.allSelected) selected.delete(id);
    else selected.add(id);
  }
  return [...selected];
}

function assetFolderRows(groups = [], collapsed = new Set()) {
  const items = Array.isArray(groups) ? groups : [], byParent = new Map(), seen = new Set(), rows = [];
  for (const group of items) {
    const parent = String(group.parentGroupId || "");
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(group);
  }
  function visit(group, depth, path, visible) {
    if (seen.has(group.id)) return;
    seen.add(group.id);
    const names = [...path, group.name || "未命名文件夹"], children = byParent.get(group.id) || [];
    if (visible) rows.push({ category: group, depth, path: names.join(" / "), hasChildren: children.length > 0 });
    for (const child of children) visit(child, depth + 1, names, visible && !collapsed.has(group.id));
  }
  for (const group of byParent.get("") || []) visit(group, 0, [], true);
  for (const group of items) if (!seen.has(group.id)) visit(group, 0, [], true);
  return rows;
}

function assetFolderMoveTargets(groups, group) {
  const blocked = new Set([group.id]);
  let changed;
  do {
    changed = false;
    for (const item of groups) if (blocked.has(item.parentGroupId) && !blocked.has(item.id)) { blocked.add(item.id); changed = true; }
  } while (changed);
  return assetFolderRows(groups.filter(item => item.projectId === group.projectId && !item.deletedAt))
    .filter(row => !blocked.has(row.category.id));
}

export {
  assetFolderRows,
  assetFolderMoveTargets,
  ASSET_LIBRARY_KINDS,
  ASSET_LIBRARY_SCOPES,
  buildAssetLibraryDestinations,
  assetLibraryCardKindLabel,
  assetLibraryFilterLabel,
  assetLibraryKindLabel,
  assetLibraryKindShort,
  assetLibraryTrashLabel,
  assetLibraryTrashRemainingDays,
  currentPageAssetIds,
  generatedAssetName,
  normalizeAssetLibraryKind,
  normalizeAssetLibraryQuery,
  normalizeAssetLibraryScope,
  normalizeAssetLibraryTags,
  recoverLegacyAssetProjectId,
  summarizeCurrentPageSelection,
  toggleCurrentPageSelection
};
