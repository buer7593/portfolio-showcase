import test from "node:test";
import assert from "node:assert/strict";

import {
  REFERENCE_LIBRARY_PAGE_SIZE,
  REFERENCE_LIBRARY_SCROLL_ATTEMPTS_REQUIRED,
  advanceReferenceLibraryScrollGate,
  hasMoreReferenceLibraryItems,
  mergeReferenceLibraryItems,
  nextReferenceLibraryVisibleCount,
  olderReferenceLibraryPage,
  referencePreviewGrid,
  shouldLoadMoreReferenceLibrary
} from "../public/reference-library-state.js";

test("reference library starts with a 30 image window", () => {
  assert.equal(REFERENCE_LIBRARY_PAGE_SIZE, 30);
  assert.equal(nextReferenceLibraryVisibleCount(0, 74), 30);
  assert.equal(nextReferenceLibraryVisibleCount(30, 74), 60);
  assert.equal(nextReferenceLibraryVisibleCount(60, 74), 74);
});

test("reference library requests older global history without skipping records", () => {
  assert.deepEqual(olderReferenceLibraryPage(92), { offset: 62, limit: 30 });
  assert.deepEqual(olderReferenceLibraryPage(12), { offset: 0, limit: 12 });
  assert.deepEqual(olderReferenceLibraryPage(0), { offset: 0, limit: 0 });
});

test("reference library merges global pages by image key and keeps newest first", () => {
  const merged = mergeReferenceLibraryItems(
    [{ key: "new", createdAt: "2026-07-20T01:00:00Z" }],
    [
      { key: "old", createdAt: "2026-07-18T01:00:00Z" },
      { key: "new", createdAt: "2026-07-19T01:00:00Z" }
    ]
  );
  assert.deepEqual(merged.map((item) => item.key), ["new", "old"]);
});

test("reference library keeps references already in the composer first", () => {
  const merged = mergeReferenceLibraryItems(
    [{ key: "selected", createdAt: "", isExisting: true }],
    [
      { key: "latest", createdAt: "2026-07-21T01:00:00Z" },
      { key: "selected", createdAt: "2026-07-20T01:00:00Z" }
    ]
  );
  assert.deepEqual(merged.map((item) => item.key), ["selected", "latest"]);
  assert.equal(merged[0].isExisting, true);
});

test("reference preview grid compacts one to fourteen images into one fixed mosaic", () => {
  assert.deepEqual(referencePreviewGrid(0), { columns: 1, rows: 1 });
  assert.deepEqual(referencePreviewGrid(1), { columns: 1, rows: 1 });
  assert.deepEqual(referencePreviewGrid(2), { columns: 2, rows: 1 });
  assert.deepEqual(referencePreviewGrid(3), { columns: 2, rows: 2 });
  assert.deepEqual(referencePreviewGrid(4), { columns: 2, rows: 2 });
  assert.deepEqual(referencePreviewGrid(5), { columns: 3, rows: 2 });
  assert.deepEqual(referencePreviewGrid(9), { columns: 3, rows: 3 });
  assert.deepEqual(referencePreviewGrid(10), { columns: 4, rows: 3 });
  assert.deepEqual(referencePreviewGrid(14), { columns: 4, rows: 4 });
});

test("reference library loads more near the bottom and while older history remains", () => {
  assert.equal(shouldLoadMoreReferenceLibrary({ scrollTop: 700, clientHeight: 320, scrollHeight: 1100 }), true);
  assert.equal(shouldLoadMoreReferenceLibrary({ scrollTop: 200, clientHeight: 320, scrollHeight: 1100 }), false);
  assert.equal(hasMoreReferenceLibraryItems({ visibleCount: 30, itemCount: 60, historyOffset: 0 }), true);
  assert.equal(hasMoreReferenceLibraryItems({ visibleCount: 60, itemCount: 60, historyOffset: 20 }), true);
  assert.equal(hasMoreReferenceLibraryItems({ visibleCount: 60, itemCount: 60, historyOffset: 0 }), false);
});

test("reference library requires three continuous downward events before auto loading", () => {
  assert.equal(REFERENCE_LIBRARY_SCROLL_ATTEMPTS_REQUIRED, 3);

  const first = advanceReferenceLibraryScrollGate({ attempts: 0, deltaY: 120, nearBottom: true });
  assert.deepEqual(first, { attempts: 1, shouldLoad: false, remaining: 2 });

  const second = advanceReferenceLibraryScrollGate({ attempts: first.attempts, deltaY: 120, nearBottom: true });
  assert.deepEqual(second, { attempts: 2, shouldLoad: false, remaining: 1 });

  const third = advanceReferenceLibraryScrollGate({ attempts: second.attempts, deltaY: 120, nearBottom: true });
  assert.deepEqual(third, { attempts: 0, shouldLoad: true, remaining: 3 });

  assert.deepEqual(
    advanceReferenceLibraryScrollGate({ attempts: 2, deltaY: -80, nearBottom: true }),
    { attempts: 0, shouldLoad: false, remaining: 3 }
  );
  assert.deepEqual(
    advanceReferenceLibraryScrollGate({ attempts: 2, deltaY: 80, nearBottom: false }),
    { attempts: 0, shouldLoad: false, remaining: 3 }
  );
});
