import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { attachHistoryMediaRetry } from "../public/result-image-refresh-state.js";
import { retryStoredImageUrl } from "../public/stored-image-retry-state.js";
import { historyVisualSignature, storedImageFallbackUrl } from "../public/result-delivery-state.js";

class ImageFixture extends EventEmitter {
  requests = [];
  loading = "lazy";
  addEventListener(type, callback) { this.on(type, callback); }
  removeEventListener(type, callback) { this.off(type, callback); }
  removeAttribute() {}
  set src(url) { this.requests.push(url); }
}

test("a failed URL gets one fallback, can recover and does not query a task", () => {
  const image = new ImageFixture();
  let loaded = 0; let failed = 0;
  attachHistoryMediaRetry(image, { candidates: ["cdn", "same-origin", "cdn"], onLoad: () => loaded++, onError: () => failed++ });
  image.emit("error"); image.emit("load"); image.emit("error");
  assert.deepEqual(image.requests, ["cdn", "same-origin"]);
  assert.equal(loaded, 1); assert.equal(failed, 0);
});

test("all failures stop, manual retry works for unchanged URLs, new elements have no sticky failure", () => {
  const image = new ImageFixture(); let failed = 0; let loaded = 0;
  const media = attachHistoryMediaRetry(image, { candidates: ["same-url"], onError: () => failed++, onLoad: () => loaded++ });
  for (let n = 0; n < 10; n++) image.emit("error");
  assert.deepEqual(image.requests, ["same-url"]); assert.equal(failed, 1);
  media.retry(); image.emit("load");
  assert.deepEqual(image.requests, ["same-url", "same-url"]); assert.equal(loaded, 1);
  const replacement = new ImageFixture(); attachHistoryMediaRetry(replacement, { candidates: ["new-url"] });
  assert.deepEqual(replacement.requests, ["new-url"]);
});

test("lazy media is not timed out before the browser starts its request", () => {
  const image = new ImageFixture(); let timers = 0;
  attachHistoryMediaRetry(image, { candidates: ["one", "two"], schedule: () => timers++ });
  assert.equal(timers, 0); assert.deepEqual(image.requests, ["one"]);
});

test("reference previews have a same-origin retry and all reference changes invalidate display", () => {
  const source = "https://example.invalid/grsai-image-studio/reference-previews/a.jpg";
  // A CDN derivative filename cannot recover the original reference filename.
  assert.equal(storedImageFallbackUrl(source), "");
  assert.equal(storedImageFallbackUrl("/api/stored-reference-preview?file=original.png"), "/api/stored-reference-preview?file=original.png&fallback=1");
  assert.match(retryStoredImageUrl("/api/stored-reference-preview?file=original.png", 123), /fallback=1&refresh=123/);
  const first = { payload: { images: ["first", "second"], referenceThumbnails: ["a", "b"] } };
  assert.notEqual(historyVisualSignature(first), historyVisualSignature({ payload: { ...first.payload, images: ["first", "changed"] } }));
  assert.notEqual(historyVisualSignature(first), historyVisualSignature({ payload: { ...first.payload, referenceThumbnails: ["a", "changed"] } }));
});
