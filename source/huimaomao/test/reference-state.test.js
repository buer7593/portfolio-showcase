import assert from "node:assert/strict";
import test from "node:test";

import {
  nextReferencesForPayload,
  referencePromptNeedsConfirmation
} from "../public/reference-state.js";

test("applying a payload with references replaces the current reference list", () => {
  const next = nextReferencesForPayload(["/api/stored-reference?file=old.jpg"], {
    images: ["/api/stored-reference?file=new.jpg"]
  });

  assert.deepEqual(next, ["/api/stored-reference?file=new.jpg"]);
});

test("applying a payload without references preserves existing references", () => {
  const next = nextReferencesForPayload(["/api/stored-reference?file=keep.jpg"], {
    images: []
  });

  assert.deepEqual(next, ["/api/stored-reference?file=keep.jpg"]);
});

test("reference prompt warning triggers for reference-dependent prompts with no images", () => {
  assert.equal(referencePromptNeedsConfirmation({
    prompt: "保持全身不要改变，把这个角色皮肤做的光滑一点",
    references: []
  }), true);
});

test("reference prompt warning does not trigger when references are present", () => {
  assert.equal(referencePromptNeedsConfirmation({
    prompt: "保持全身不要改变，把这个角色皮肤做的光滑一点",
    references: ["/api/stored-reference?file=ref.jpg"]
  }), false);
});
