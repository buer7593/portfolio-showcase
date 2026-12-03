import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");

test("video generation workbench exposes Seedance modes, history and inline composer", () => {
  const html = readFileSync(path.join(root, "public", "index.html"), "utf8");
  const view = readFileSync(path.join(root, "public", "video-generation-view.js"), "utf8");
  const css = readFileSync(path.join(root, "public", "video-generation.css"), "utf8");

  assert.match(html, /id="videoGenerationView"/);
  assert.match(view, /doubao-seedance-2-0-260128/);
  assert.match(view, /doubao-seedance-2-0-fast-260128/);
  assert.match(view, /doubao-seedance-2-0-mini-260615/);
  assert.match(view, /first-frame/);
  assert.match(view, /first-last/);
  assert.match(view, /multimodal/);
  assert.match(view, /class="video-generation-history"/);
  assert.match(view, /data-video-generation-composer/);
  assert.match(view, /data-video-generation-web-search/);
  assert.match(view, /webSearch: Boolean\(elements\.webSearch\?\.checked\)/);
  assert.match(view, /imageCount !== 1 \|\| videoCount \|\| audioCount/);
  assert.match(view, /imageCount !== 2 \|\| videoCount \|\| audioCount/);
  assert.match(view, /MAX_MEDIA_COUNTS = Object\.freeze\(\{ image: 9, video: 3, audio: 3 \}\)/);
  assert.match(view, /MAX_TOTAL_MEDIA = 15/);
  assert.match(css, /\.video-generation-composer\s*\{[\s\S]*?position: relative/);
  assert.doesNotMatch(view, /<h1>视频生成<\/h1>/);
});

test("video generation UI uses authenticated task APIs and compensating polling", () => {
  const view = readFileSync(path.join(root, "public", "video-generation-view.js"), "utf8");

  assert.match(view, /apiJson\("\/api\/video-generations"/);
  assert.match(view, /\/api\/video-generations\/\$\{encodeURIComponent\(task\.id\)\}/);
  assert.match(view, /\/retry/);
  assert.match(view, /pollActiveVideoGenerations/);
  assert.match(view, /TERMINAL_STATUSES/);
  assert.doesNotMatch(view, /ARK_API_KEY|Authorization:\s*Bearer|ark\.cn-beijing/);
});

test("server owns Ark video lifecycle, callback verification and COS archival", () => {
  const server = readFileSync(path.join(root, "server.js"), "utf8");

  assert.match(server, /POST" && url\.pathname\.startsWith\("\/api\/ark\/video\/callback\/"\)/);
  assert.match(server, /constantTimeTokenEqual/);
  assert.match(server, /handleVideoGenerations/);
  assert.match(server, /archiveArkVideoTaskOutputs/);
  assert.match(server, /scheduleVideoGenerationPoll/);
  assert.match(server, /videoGenerationStore\.findByProviderTaskId/);
  assert.match(server, /生产中枢仅对管理员开放/);
});
