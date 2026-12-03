import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeReferencePickerDraft,
  sameReferencePickerDraft,
  toggleReferencePickerDraft
} from "../public/reference-picker-state.js";

test("reference picker draft deduplicates and preserves order", () => {
  assert.deepEqual(
    normalizeReferencePickerDraft([
      { key: "a" },
      { key: "b" },
      { key: "a" }
    ]).map((item) => item.key),
    ["a", "b"]
  );
});

test("clicking an existing reference removes it and clicking again restores it", () => {
  const existing = { key: "existing", sourceUrl: "/stored/existing" };
  const removed = toggleReferencePickerDraft([existing], existing);
  assert.equal(removed.selected, false);
  assert.deepEqual(removed.items, []);

  const restored = toggleReferencePickerDraft(removed.items, existing);
  assert.equal(restored.selected, true);
  assert.deepEqual(restored.items.map((item) => item.key), ["existing"]);
});

test("reference picker enforces fourteen items without corrupting the draft", () => {
  const full = Array.from({ length: 14 }, (_value, index) => ({ key: `item-${index}` }));
  const result = toggleReferencePickerDraft(full, { key: "overflow" });
  assert.equal(result.rejected, true);
  assert.equal(result.items.length, 14);
  assert.equal(result.items.some((item) => item.key === "overflow"), false);
});

test("draft comparison includes selection order", () => {
  assert.equal(sameReferencePickerDraft([{ key: "a" }, { key: "b" }], [{ key: "a" }, { key: "b" }]), true);
  assert.equal(sameReferencePickerDraft([{ key: "a" }, { key: "b" }], [{ key: "b" }, { key: "a" }]), false);
});
