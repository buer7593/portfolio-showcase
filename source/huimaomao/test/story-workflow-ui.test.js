import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");

test("main site exposes the unified eight-stage mandrama workspace", () => {
  const html = readFileSync(path.join(root, "public", "index.html"), "utf8");
  assert.match(html, /data-view="mandramaView"[^>]*>\s*项目/);
  assert.match(html, /data-open-view="mandramaView"[^>]*data-tool-key="mandramaView"/);
  assert.match(html, /id="mandramaView"/);
  assert.match(html, /id="storyWorkflowView" class="tool-view" hidden aria-hidden="true"/);
  assert.doesNotMatch(html, /data-view="storyWorkflowView"/);
  assert.doesNotMatch(html, /data-open-view="storyWorkflowView"/);
  assert.match(html, /data-story-stage="story"/);
  assert.match(html, /data-story-stage="storyboard"[^>]*disabled/);
  assert.match(html, /data-story-stage="visuals"[^>]*disabled/);
  assert.match(html, /data-story-stage="roughcut"[^>]*disabled/);
  assert.match(html, /data-story-stage="prompts"[^>]*disabled/);
  assert.match(html, /data-story-stage="acceptance"[^>]*disabled/);
  assert.match(html, /六个确认关卡从剧情证据推进到视觉设定、静态粗剪和正式动态化/);
  assert.match(html, /id="storyWorkflowRoughcutImages"[^>]*multiple/);
  assert.match(html, /id="storyWorkflowRoughcutAudio"/);
  assert.match(html, /id="storyWorkflowRoughcutSubtitles"[^>]*checked/);
  assert.doesNotMatch(html, /id="videoSoon"/);
});

test("workflow UI calls planning, roughcut rendering, records and approval endpoints", () => {
  const app = readFileSync(path.join(root, "public", "app.js"), "utf8");
  assert.match(app, /postJson\("\/api\/story-workflow\/stages"/);
  assert.match(app, /postJson\("\/api\/story-workflow\/approve"/);
  assert.match(app, /postJson\("\/api\/story-workflow\/roughcut\/render"/);
  assert.match(app, /getJson\("\/api\/story-workflow\/records\?limit=30"\)/);
  assert.match(app, /storyWorkflowMarkdown\(activeStoryWorkflowRecord/);
  assert.match(app, /storyWorkflowCanRun\(activeStoryWorkflowRecord, stage\)/);
  assert.match(app, /sourceStory: stage === "story"/);
});

test("workflow has a responsive clapperboard surface and dedicated icon", () => {
  const css = readFileSync(path.join(root, "public", "styles.css"), "utf8");
  const theme = readFileSync(path.join(root, "public", "soft-workspace-theme.css"), "utf8");
  const icon = readFileSync(path.join(root, "public", "ui-icons", "story.svg"), "utf8");
  assert.match(css, /\.story-workflow-stages\s*\{[\s\S]*?repeat\(6, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.story-workflow-layout\s*\{[\s\S]*?minmax\(320px, 390px\)/);
  assert.match(css, /\.story-roughcut-player video/);
  assert.match(css, /@media \(max-width: 760px\)[\s\S]*?\.story-workflow-review/);
  assert.doesNotMatch(theme, /REC  00:00:00/);
  assert.match(theme, /data-view="storyWorkflowView"/);
  assert.match(icon, /<svg/);
});
