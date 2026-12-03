import assert from "node:assert/strict";
import test from "node:test";

import {
  ASSET_LIBRARY_USE_TARGETS,
  assetPickerLimit,
  assetPickerRequiresExactCount,
  assetSelectionKey,
  mergeAssetSelections,
  moveAssetSelection,
  normalizeAssetSelection,
  toggleAssetSelection
} from "../public/asset-library-picker-state.js";

function asset(id, referenceFile = `${id}.png`) {
  return {
    id,
    name: id,
    referenceFile,
    referenceUrl: `/api/stored-reference?file=${referenceFile}`
  };
}

test("asset picker keeps existing references first and appends unique assets in selection order", () => {
  const existing = [asset("existing")];
  const first = asset("first");
  const duplicateByFile = asset("duplicate-id", "existing.png");
  const second = asset("second");
  const merged = mergeAssetSelections(existing, [first, duplicateByFile, second], { max: 4 });
  assert.deepEqual(merged.items.map((item) => item.id), ["existing", "first", "second"]);
  assert.deepEqual(merged.added.map((item) => item.id), ["first", "second"]);
  assert.deepEqual(merged.duplicates.map((item) => item.id), ["duplicate-id"]);
  assert.equal(merged.remaining, 1);
  assert.equal(assetSelectionKey(existing[0]), "file:existing.png");
});

test("asset picker reports capacity rejection instead of silently truncating", () => {
  const merged = mergeAssetSelections(
    [asset("existing")],
    [asset("one"), asset("two")],
    { max: 2 }
  );
  assert.deepEqual(merged.items.map((item) => item.id), ["existing", "one"]);
  assert.deepEqual(merged.rejected.map((item) => item.id), ["two"]);
  const normalized = normalizeAssetSelection([asset("one"), asset("one-copy", "one.png")]);
  assert.deepEqual(normalized.map((item) => item.id), ["one"]);
});

test("asset picker toggles and reorders selected assets deterministically", () => {
  const one = asset("one");
  const two = asset("two");
  let selected = toggleAssetSelection([], one, { max: 2 }).items;
  selected = toggleAssetSelection(selected, two, { max: 2 }).items;
  selected = moveAssetSelection(selected, assetSelectionKey(two), "up");
  assert.deepEqual(selected.map((item) => item.id), ["two", "one"]);
  selected = toggleAssetSelection(selected, two, { max: 2 }).items;
  assert.deepEqual(selected.map((item) => item.id), ["one"]);
});

test("asset picker exposes every approved flow limit including dynamic roughcut count", () => {
  assert.equal(assetPickerLimit("image-studio"), 14);
  assert.equal(assetPickerLimit("character-source"), 4);
  assert.equal(assetPickerLimit("character-generation"), 4);
  assert.equal(assetPickerLimit("requirement-concept"), 12);
  assert.equal(assetPickerLimit("story-visual"), 4);
  assert.equal(assetPickerLimit("story-roughcut", 6), 6);
  assert.equal(assetPickerLimit("story-roughcut", 99), 9);
  assert.equal(assetPickerLimit("video-generation"), 15);
  assert.equal(assetPickerRequiresExactCount("story-roughcut"), true);
  assert.equal(assetPickerRequiresExactCount("story-visual"), false);
  assert.deepEqual(
    ASSET_LIBRARY_USE_TARGETS.map((item) => item.id),
    [
      "image-studio",
      "character-source",
      "character-generation",
      "requirement-concept",
      "story-visual",
      "story-roughcut",
      "video-generation"
    ]
  );
});
