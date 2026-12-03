import assert from "node:assert/strict";
import test from "node:test";

import {
  buildAssetLibraryDestinations,
  assetLibraryFilterLabel,
  assetLibraryCardKindLabel,
  assetLibraryKindLabel,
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
} from "../public/asset-library-state.js";

test("a truncated asset-library link resolves only to a unique visible legacy project", () => {
  const truncated = "asset-project-1780000000000-abcdef";
  const canonical = `${truncated}0123456`;
  const projects = [{ id: "mdp-current-project" }, { id: canonical }];
  assert.equal(recoverLegacyAssetProjectId(truncated, projects), canonical);
  assert.equal(recoverLegacyAssetProjectId(truncated, projects.slice(0, 1)), "");
  assert.equal(recoverLegacyAssetProjectId(truncated, [...projects, { id: `${truncated}9876543` }]), "");
  assert.equal(recoverLegacyAssetProjectId("mdp-current", projects), "");
  assert.equal(recoverLegacyAssetProjectId(canonical, projects), "");
});

test("asset library destinations keep projects visible and mark incompatible folders", () => {
  const destinations = buildAssetLibraryDestinations([
    { id: "default", name: "未归档", isDefault: true },
    { id: "project-a", name: "项目 A" },
    { id: "project-b", name: "项目 B" }
  ], [
    { id: "character-a", projectId: "project-a", name: "人物", kind: "character" },
    { id: "scene-a", projectId: "project-a", name: "场景", kind: "scene" },
    { id: "prop-b", projectId: "project-b", name: "道具", kind: "prop" }
  ], "character");

  assert.deepEqual(destinations.map((project) => project.id), ["project-a", "project-b"]);
  assert.deepEqual(
    destinations[0].groups.map((group) => [group.id, group.compatible]),
    [["character-a", true], ["scene-a", false]]
  );
  assert.equal(destinations[1].groups[0].compatible, false);
});

test("asset library state normalizes kinds, search, and tags", () => {
  assert.equal(normalizeAssetLibraryKind("SCENE"), "scene");
  assert.equal(normalizeAssetLibraryKind("invalid"), "other");
  assert.equal(assetLibraryKindLabel("storyboard"), "分镜");
  assert.equal(normalizeAssetLibraryQuery("  女主   冬装  "), "女主 冬装");
  assert.deepEqual(normalizeAssetLibraryTags("女主，冬装 女主,正面"), ["女主", "冬装", "正面"]);
});

test("asset library state normalizes active and trash views with deterministic expiry labels", () => {
  const now = "2026-07-25T00:00:00.000Z";
  assert.equal(normalizeAssetLibraryScope("TRASH"), "trash");
  assert.equal(normalizeAssetLibraryScope("unknown"), "active");
  assert.equal(
    assetLibraryTrashRemainingDays({ purgeAt: "2026-07-27T00:00:00.000Z" }, now),
    2
  );
  assert.equal(assetLibraryTrashLabel({ purgeAt: "2026-07-25T00:00:00.000Z" }, now), "今天到期");
  assert.equal(assetLibraryTrashLabel({}, now), "等待清理");
});

test("asset library labels custom collections and generated images", () => {
  const categories = [{ id: "hero", name: "女主定稿", kind: "character" }];
  assert.equal(assetLibraryFilterLabel({ categories }), "资产库");
  assert.equal(assetLibraryFilterLabel({ categoryId: "hero", categories }), "女主定稿");
  assert.equal(assetLibraryFilterLabel({ kind: "prop", categories }), "道具");
  assert.equal(assetLibraryCardKindLabel("scene"), "场景");
  assert.equal(assetLibraryCardKindLabel(""), "未分类");
  assert.equal(assetLibraryCardKindLabel("legacy"), "未分类");
  assert.equal(generatedAssetName({ payload: { prompt: "红衣女主站在雪地中" } }, 1), "红衣女主站在雪地中 2");
});

test("asset library selection is limited to unique assets on the current page", () => {
  const assets = [{ id: "a" }, { id: "b" }, { id: "b" }, { id: "" }];
  assert.deepEqual(currentPageAssetIds(assets), ["a", "b"]);
  assert.deepEqual(
    summarizeCurrentPageSelection(assets, ["a"]),
    { visibleIds: ["a", "b"], selectedCount: 1, allSelected: false, partiallySelected: true }
  );
  assert.deepEqual(toggleCurrentPageSelection(assets, ["outside"]), ["outside", "a", "b"]);
  assert.deepEqual(toggleCurrentPageSelection(assets, ["outside", "a", "b"]), ["outside"]);
});

