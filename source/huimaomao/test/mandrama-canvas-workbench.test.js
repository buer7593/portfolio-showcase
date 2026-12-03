import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

async function optionalSource(pathname) {
  try {
    return await readFile(new URL(pathname, root), "utf8");
  } catch {
    return "";
  }
}

test("漫剧先进入项目入口，进入项目后01至08全部挂载同一自由画布", async () => {
  const [view, source, css] = await Promise.all([
    optionalSource("public/mandrama-view.js"),
    optionalSource("src/mandrama-canvas/workbench.jsx"),
    optionalSource("src/mandrama-canvas/workbench.css")
  ]);

  assert.match(view, /mountMandramaWorkbench/);
  assert.match(view, /workspaceMode\s*=\s*"entry"/);
  assert.match(view, /onOpenStage:/);
  assert.doesNotMatch(view, /PREPRODUCTION_STAGE_IDS|workspaceMode\s*=\s*"classic"|onOpenClassic/);
  assert.match(source, /ReactFlow/);
  assert.match(source, /MiniMap/);
  assert.match(source, /Controls/);
  assert.match(source, /Background/);
  assert.match(source, /\["intake", "01", "内容接入"\]/);
  assert.match(source, /\["delivery", "08", "验收与交付"\]/);
  assert.doesNotMatch(source, /经典视图|onOpenClassic|mw-project-list|projects\.map/);
  assert.match(css, /\.mandrama-workbench\.is-r2\s*\{[\s\S]*grid-template-columns:\s*minmax\(0, 1fr\)/);
});

test("画布把搜索筛选、布局保存和任务状态收进固定浮层", async () => {
  const source = await optionalSource("src/mandrama-canvas/workbench.jsx");

  assert.match(source, /搜索节点/);
  assert.match(source, /自动排布/);
  assert.match(source, /保存布局/);
  assert.match(source, /恢复默认/);
  assert.match(source, /\/canvas-view/);
  assert.match(source, /expectedRevision/);
  assert.match(source, /可跨设备恢复/);
  assert.match(source, /selectionOnDrag/);
  assert.match(source, /onNodeDragStop/);
  assert.match(source, /mw-project-float/);
  assert.match(source, /mw-floating-tools/);
  assert.match(source, /mw-layout-panel/);
  assert.match(source, /position="bottom-right"/);
  assert.match(source, /失败/);
  assert.match(source, /费用/);
});

test("迟到的布局同步不能覆盖用户已经移动的画布位置", async () => {
  const source = await optionalSource("src/mandrama-canvas/workbench.jsx");

  assert.match(source, /viewportInteractionRevisionRef/);
  assert.match(source, /viewportInteractionRevisionAtRequest/);
  assert.match(source, /preserveUserViewport/);
  assert.match(source, /onMoveStart=\{\(event\)/);
  assert.match(source, /已保留你刚刚移动的画布位置/);
});

test("节点追溯复用主站完整项目Agent而不复制简化对话实现", async () => {
  const [source, view, app] = await Promise.all([
    optionalSource("src/mandrama-canvas/workbench.jsx"),
    optionalSource("public/mandrama-view.js"),
    optionalSource("public/app-image-v3.js")
  ]);

  assert.match(source, /节点检查/);
  assert.match(source, /添加到项目对话/);
  assert.match(source, /onOpenAgent/);
  assert.doesNotMatch(source, /function AgentPanel|\/api\/agent\/conversations/);
  assert.match(view, /onOpenAgent:\s*\(context/);
  assert.match(view, /解释其上下游关系并建议下一步/);
  assert.match(app, /initAgentWorkspace/);
  assert.match(app, /openMandramaAgent/);
  assert.match(app, /projectVersion:\s*"current"/);
  assert.doesNotMatch(source, /innerHTML|dangerouslySetInnerHTML/);
});

test("新建漫剧项目使用站内表单而不是浏览器原生 prompt", async () => {
  const view = await optionalSource("public/mandrama-view.js");

  assert.doesNotMatch(view, /window\.prompt/);
  assert.match(view, /role", "dialog"/);
  assert.match(view, /dataset\.form\s*=\s*"create-project"/);
  assert.match(view, /aria-modal", "true"/);
  assert.match(view, /取消/);
});

test("自由画布取消主站占位页头并铺满可用视口", async () => {
  const css = await optionalSource("public/mandrama.css");

  assert.match(css, /\.mandrama-page\.is-canvas\s*\{\s*margin-top:\s*0/);
  assert.match(css, /--mandrama-agent-width:\s*400px/);
  assert.match(css, /#mandramaView\s*\{[\s\S]*?padding:\s*0/);
});
