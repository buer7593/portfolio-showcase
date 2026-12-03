import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

async function source(pathname) {
  return readFile(new URL(pathname, root), "utf8");
}

test("项目画布把01至08投进同一条从左到右的生产线", async () => {
  const [jsx, contracts] = await Promise.all([
    source("src/mandrama-canvas/workbench.jsx"),
    source("public/mandrama-canvas/contracts.js")
  ]);

  assert.match(jsx, /STAGES[\s\S]*\["intake", "01", "内容接入"\][\s\S]*\["series", "02", "总设定与卷章"\][\s\S]*\["episodes", "03", "章节与分集剧本"\][\s\S]*\["assets", "04", "角色、场景与道具资产"\][\s\S]*\["storyboard", "05", "导演与分镜"\][\s\S]*\["roughcut", "06", "静态分镜"\][\s\S]*\["dynamic", "07", "动态镜头"\][\s\S]*\["delivery", "08", "验收与交付"\]/);
  assert.doesNotMatch(jsx, /FRONT_MODULES|CANVAS_STAGE_SET|base\.nodes\.filter/);
  assert.match(jsx, /const visibleNodes = base\.nodes\.map/);
  assert.match(jsx, /mw-floating-tools/);
  assert.match(jsx, /mw-stage-panel/);
  assert.doesNotMatch(jsx, /mw-stage-rail|mw-receipt-bar/);
  assert.ok(contracts.indexOf('"assets"') < contracts.indexOf('"storyboard"'));
  assert.match(jsx, /appendPerShotProductionLayers/);
  assert.match(jsx, /activeEpisodeId/);
  assert.match(jsx, /onSelectEpisode/);
  assert.match(jsx, /type:\s*"roughcut"/);
  assert.match(jsx, /type:\s*"dynamic"/);
  assert.match(jsx, /function ProductionPromptDialog/);
  assert.match(jsx, /保存镜头提示词/);
  assert.match(jsx, /确认为静态分镜/);
  assert.match(jsx, /计算费用/);
  assert.match(jsx, /费用未授权时不会提交付费视频任务/);
});

test("资产卡点击只准备真实主站生图请求并提供完整模型参数", async () => {
  const [jsx, css] = await Promise.all([
    source("src/mandrama-canvas/workbench.jsx"),
    source("src/mandrama-canvas/workbench.css")
  ]);

  assert.match(jsx, /onUploadAsset/);
  assert.match(jsx, /onPickAsset/);
  assert.match(jsx, /onPrepareImageGeneration/);
  assert.match(jsx, /onLockAsset/);
  assert.match(jsx, /mandrama:prepare-image-generation/);
  assert.match(jsx, /点击卡片自动准备提示词/);
  assert.match(jsx, /createMotherboardTemplate/);
  assert.match(jsx, /\["character", "scene", "prop"\]\.forEach/);
  assert.match(jsx, /上传参考/);
  assert.match(jsx, /绘猫猫资产库/);
  assert.match(jsx, /data-asset-action="upload"/);
  assert.match(jsx, /data-asset-action="library"/);
  assert.match(jsx, /锁定为资产母版/);
  assert.match(jsx, /优化提示词/);
  assert.match(jsx, /event\.nativeEvent\?\.data === "@"/);
  assert.match(jsx, /角色三视图/);
  assert.match(jsx, /表情九宫格/);
  assert.match(jsx, /候选不会自动成为母版/);
  assert.match(jsx, /function AssetGenerationPanel/);
  assert.match(jsx, /className="mw-generation-panel/);
  assert.match(jsx, /ViewportPortal/);
  assert.match(jsx, /<ViewportPortal>[\s\S]*?<AssetGenerationPanel[\s\S]*?<\/ViewportPortal>/);
  assert.match(jsx, /resolveCanvasEditorAnchor/);
  const generationAnchor = jsx.slice(jsx.indexOf("function resolveCanvasEditorAnchor"), jsx.indexOf("function cloneWorkbenchNodes"));
  assert.match(generationAnchor, /node\?\.measured\?\.height/);
  assert.match(generationAnchor, /node\?\.measured\?\.width/);
  assert.match(generationAnchor, /left:\s*x\s*\+\s*\(nodeWidth\s*-\s*width\)\s*\/\s*2/);
  assert.match(generationAnchor, /top:\s*y\s*\+\s*nodeHeight\s*\+\s*gap/);
  assert.match(generationAnchor, /estimateWorkbenchNodeWidth/);
  const generationPanel = jsx.slice(jsx.indexOf("function AssetGenerationPanel"), jsx.indexOf("function createWorkbenchGraph"));
  assert.doesNotMatch(generationPanel, /mw-dialog-backdrop|aria-modal/);
  assert.match(css, /\.mw-generation-panel\s*\{[\s\S]*?position:\s*absolute/);
  assert.match(css, /\.mw-generation-panel\s*\{[\s\S]*?border-radius:\s*12px;[\s\S]*?background:\s*var\(--mw-surface\);[\s\S]*?box-shadow:\s*none;[\s\S]*?backdrop-filter:\s*none;/);
  assert.match(css, /\.mw-generation-panel > textarea\s*\{[\s\S]*?border-radius:\s*8px;[\s\S]*?outline:\s*2px solid transparent;[\s\S]*?background:\s*var\(--mw-control\);/);
  assert.doesNotMatch(jsx, /<p>\{presentation\.prompt/);
  for (const model of [
    "gpt-image-2",
    "nano-banana-pro-4k-vip",
    "nano-banana-2-4k-cl",
    "doubao-seedream-5-0-pro-260628",
    "doubao-seedream-5-0-260128",
    "doubao-seedream-4-5-251128"
  ]) assert.match(jsx, new RegExp(model));
  assert.match(jsx, /\["original", "保持原图"\]/);
  assert.match(jsx, /IMAGE_RESOLUTIONS = Object\.freeze\(\["1K", "2K", "3K", "4K"\]\)/);
  assert.match(jsx, /IMAGE_COUNTS = Object\.freeze\(\[1, 2, 3, 4\]\)/);
  assert.doesNotMatch(jsx, /fetch\("\/api\/generate|apiJson\("\/api\/generate/);
});

test("画布右键、节点右键和临时追溯替代长期右侧检查器", async () => {
  const [jsx, css] = await Promise.all([
    source("src/mandrama-canvas/workbench.jsx"),
    source("src/mandrama-canvas/workbench.css")
  ]);

  assert.match(jsx, /onPaneContextMenu/);
  assert.match(jsx, /onNodeContextMenu/);
  assert.match(jsx, /onPaneClick=\{\(\) => \{[\s\S]*?setContextMenu\(null\);[\s\S]*?setToolPanel\(""\);[\s\S]*?setGenerationNode\(null\);[\s\S]*?setProductionNode\(null\);[\s\S]*?onCloseStage\?\.\(\);[\s\S]*?\}\}/);
  for (const label of ["角色", "场景", "道具", "文本", "图片", "视频", "音频"]) assert.match(jsx, new RegExp(`"${label}"`));
  assert.match(jsx, /复制图片/);
  assert.match(jsx, /建立资产母版/);
  assert.match(jsx, /修改或继续生图/);
  assert.match(jsx, /本节点引用了谁/);
  assert.match(jsx, /谁引用了本节点/);
  assert.match(jsx, /编辑导演便签/);
  assert.match(jsx, /event\.key !== "Escape"/);
  assert.doesNotMatch(jsx, /function InspectorPanel|mw-detail-rail|rightTab/);
  assert.match(css, /\.mw-context-menu[\s\S]*position:\s*fixed/);
});

test("项目页不展示全项目记录栏并继续复用主站项目Agent", async () => {
  const jsx = await source("src/mandrama-canvas/workbench.jsx");

  assert.doesNotMatch(jsx, /<aside className="mw-project-rail">|mw-project-list|projects\.map/);
  assert.match(jsx, /mw-project-float/);
  assert.match(jsx, /aria-label=\{generic \? "当前创作项目" : "当前漫剧项目"\}/);
  assert.doesNotMatch(jsx, /mw-project-context|01至08统一生产画布/);
  assert.match(jsx, /onReturnToEntry/);
  assert.doesNotMatch(jsx, /onSelectProject|onCreateProject|onOpenClassic/);
  assert.doesNotMatch(jsx, /<aside className="mw-agent-rail"/);
  assert.doesNotMatch(jsx, /function AgentPanel/);
  assert.match(jsx, /onOpenAgent/);
  assert.match(jsx, /已在主站绘猫猫 Agent 中打开当前节点上下文/);
  assert.doesNotMatch(jsx, /<aside className="mw-detail-rail"/);
});

test("画布保持稳定连线、避免误选文字并允许至少两倍放大", async () => {
  const [jsx, css] = await Promise.all([
    source("src/mandrama-canvas/workbench.jsx"),
    source("src/mandrama-canvas/workbench.css")
  ]);

  assert.match(jsx, /maxZoom=\{2\.25\}/);
  assert.match(jsx, /selectionOnDrag=\{false\}/);
  assert.match(jsx, /panOnDrag=\{\[0, 1, 2\]\}/);
  assert.match(jsx, /nodesConnectable=\{false\}/);
  assert.match(jsx, /edgesFocusable=\{false\}/);
  assert.match(jsx, /deleteKeyCode=\{null\}/);
  assert.match(css, /\.mw-flow-surface[\s\S]*user-select:\s*none/);
  assert.match(css, /\.mw-note-node/);
  assert.match(jsx, /hm:mandrama-canvas:r2-drafts/);
  assert.match(jsx, /FLOATING_CONVERSATION_VIEWPORT_OFFSET_X = 426/);
  assert.match(jsx, /applyFloatingConversationViewport\(/);
  assert.match(jsx, /viewport: removeFloatingConversationViewportOffset\(viewport\)/);
  assert.match(jsx, /entityRef/);
  assert.match(jsx, /expectedRevision/);
});

test("01至03编辑器与资产生图面板复用同一画布锚点并在来源节点下方居中", async () => {
  const [jsx, view, css, pageCss] = await Promise.all([
    source("src/mandrama-canvas/workbench.jsx"),
    source("public/mandrama-view.js"),
    source("src/mandrama-canvas/workbench.css"),
    source("public/mandrama.css")
  ]);

  assert.match(jsx, /stagePanelElement/);
  assert.match(jsx, /stagePanelNodeId/);
  assert.match(jsx, /function CanvasStagePanelHost/);
  assert.match(jsx, /<ViewportPortal>[\s\S]*?<CanvasStagePanelHost[\s\S]*?resolveCanvasEditorAnchor\(activeStageNode\)[\s\S]*?<\/ViewportPortal>/);
  assert.match(jsx, /<AssetGenerationPanel[\s\S]*?resolveCanvasEditorAnchor\(activeGenerationNode\)/);
  assert.match(view, /stagePanelElement:\s*stageDialogOpen\s*\?\s*renderCanvasStagePanel\(\)\s*:\s*null/);
  assert.match(view, /stagePanelNodeId/);
  assert.doesNotMatch(view, /stagePanelAnchor|window\.innerWidth\s*-\s*panelWidth/);
  assert.match(css, /\.mw-stage-editor-host\s*\{[\s\S]*?position:\s*absolute/);
  assert.match(pageCss, /\.mw-stage-editor-host\s*>\s*\.mandrama-stage-sheet/);
});

test("画布卡片扩展面板互斥且切换时不重挂整个画布", async () => {
  const [jsx, view] = await Promise.all([
    source("src/mandrama-canvas/workbench.jsx"),
    source("public/mandrama-view.js")
  ]);

  const mountController = jsx.slice(
    jsx.indexOf("export function mountMandramaWorkbench"),
    jsx.indexOf("function MandramaWorkbench")
  );
  assert.match(mountController, /let currentOptions = options/);
  assert.match(mountController, /update\(nextOptions = \{\}\)/);
  assert.match(mountController, /root\.render\(<MandramaWorkbench \{\.\.\.currentOptions\} \/>\)/);

  assert.match(jsx, /const \[stagePanelSuppressed, setStagePanelSuppressed\] = useState\(false\)/);
  assert.match(jsx, /const dismissStagePanel = useCallback\(\(\) => \{[\s\S]*?setStagePanelSuppressed\(true\);[\s\S]*?onCloseStage\?\.\(\{ render: false \}\);[\s\S]*?\}, \[onCloseStage\]\)/);
  const openGeneration = jsx.slice(jsx.indexOf("const openGeneration"), jsx.indexOf("const createDraftNode"));
  assert.match(openGeneration, /dismissStagePanel\(\)/);
  assert.match(openGeneration, /setGenerationNode\(node\)/);
  assert.match(jsx, /const stagePanelVisible = Boolean\(stagePanelElement\) && !stagePanelSuppressed/);
  assert.match(jsx, /\{stagePanelVisible && activeStageNode && \(/);
  const openStageBridge = view.slice(view.indexOf("onOpenStage:"), view.indexOf("onCloseStage:"));
  const closeStageBridge = view.slice(view.indexOf("onCloseStage:"), view.indexOf("stagePanelElement:"));
  assert.match(openStageBridge, /workbenchController\?\.update\?\.\(canvasStagePanelProps\(\)\)/);
  assert.doesNotMatch(openStageBridge, /\brender\(\)/);
  assert.match(closeStageBridge, /workbenchController\?\.update\?\.\(canvasStagePanelProps\(\)\)/);
  assert.doesNotMatch(closeStageBridge, /\brender\(\)/);
});

test("画布为所有可变节点操作提供撤回重做并修复旧坐标重叠", async () => {
  const [jsx, css] = await Promise.all([
    source("src/mandrama-canvas/workbench.jsx"),
    source("src/mandrama-canvas/workbench.css")
  ]);

  assert.match(jsx, /aria-label="撤回上一步"/);
  assert.match(jsx, /aria-label="重做上一步"/);
  assert.match(jsx, /function WorkbenchIcon/);
  for (const icon of ["back", "more", "plus", "undo", "redo", "search", "stages", "layout"]) {
    assert.match(jsx, new RegExp(`WorkbenchIcon name="${icon}"`));
  }
  assert.doesNotMatch(jsx, />↶<\/button>|>↷<\/button>|>•••<\/button>|>⑧<\/button>/);
  assert.match(jsx, /MAX_CANVAS_HISTORY = 50/);
  assert.match(jsx, /restoreCanvasHistory\("undo"\)/);
  assert.match(jsx, /restoreCanvasHistory\("redo"\)/);
  assert.match(jsx, /event\.ctrlKey \|\| event\.metaKey/);
  assert.match(jsx, /repairWorkbenchNodeOverlaps\(appendDraftNodes/);
  assert.match(jsx, /function repairWorkbenchNodeOverlaps/);
  assert.match(jsx, /if \(isAssetNode\(node\)\) return 468/);
  assert.doesNotMatch(jsx, /const rowHeight = 300/);
  assert.match(css, /\.mw-floating-tools button:disabled/);
  assert.match(css, /\.mw-floating-tool-divider/);
  assert.match(css, /Canvas chrome · visual refinement/);
  assert.doesNotMatch(css, /\.mw-asset-direct-actions\s*\{[^}]*margin-top:\s*-/);
  assert.match(css, /\.mw-asset-direct-actions\s*\{[\s\S]*?margin:\s*0;/);
  assert.match(css, /\.mw-floating-tools button:disabled\s*\{[\s\S]*?opacity:\s*\.72;/);
  assert.match(css, /Hallmark · genre: modern-minimal · macrostructure: workbench · design-system: DESIGN\.md/);
  assert.match(css, /\.mw-project-float\s*\{[\s\S]*?border-radius:\s*18px;[\s\S]*?background:\s*color-mix/);
  assert.match(css, /\.mw-floating-tools\s*\{[\s\S]*?border-radius:\s*16px;[\s\S]*?background:\s*color-mix/);
  assert.match(css, /\.mw-floating-tools button\.is-primary \.mw-interface-icon\s*\{[\s\S]*?width:\s*20px;[\s\S]*?stroke:\s*var\(--hm-color-brand-ink\);[\s\S]*?opacity:\s*1;[\s\S]*?visibility:\s*visible/);
  assert.match(css, /\.mw-floating-tools button:focus-visible\s*\{[\s\S]*?outline:\s*2px solid var\(--mw-text\)/);
  assert.match(css, /\.mw-floating-tools button:active\s*\{[\s\S]*?transform:\s*translateY\(1px\)/);
  assert.match(css, /\.mw-floating-tools button:disabled,[\s\S]*?cursor:\s*not-allowed/);
  assert.match(css, /Main-site reading scale:[\s\S]*?\.mw-node > p\s*\{\s*font-size:\s*13px;/);
});
