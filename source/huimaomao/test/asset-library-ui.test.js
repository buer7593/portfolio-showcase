import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(path.join(root, "public", "index.html"), "utf8");
const css = readFileSync(path.join(root, "public", "asset-library.css"), "utf8");
const app = readFileSync(path.join(root, "public", "app-image-v3.js"), "utf8");
const lifecycle = readFileSync(path.join(root, "public", "request-lifecycle.js"), "utf8");
const view = readFileSync(path.join(root, "public", "asset-library-view.js"), "utf8");
const server = readFileSync(path.join(root, "server.js"), "utf8");

test("queued asset derivative processing resumes when the service starts", () => {
  const startup = server.slice(server.indexOf("if (isMainModule)"), server.indexOf("function assertProductionConfiguration"));
  assert.match(startup, /scheduleAssetLibraryTrashCleanup\(\);\s*scheduleAssetLibraryMediaProcessing\(\);/);
  assert.match(server, /nextDelayMs = delay/);
  assert.match(server, /return processed > 0 \? 30_000 : null/);
  assert.match(server, /readStoredBuffer\("references", referenceFile, filePath\)/);
});

test("asset library exposes project, group, full-media upload, search, and editing", () => {
  assert.match(html, /data-view="assetLibraryView">资产库<\/button>/);
  assert.match(html, /id="assetLibraryView"/);
  assert.match(html, /id="assetLibraryTrashView"/);
  assert.match(html, /id="assetLibraryKinds"/);
  assert.match(html, /id="assetLibraryCategories"/);
  assert.match(html, /id="assetLibraryUploadInput"[^>]*multiple/);
  assert.match(html, /id="assetLibrarySearch"/);
  assert.match(html, /id="assetLibraryEditor"/);
  assert.match(view, /\/api\/asset-library\/projects/);
  assert.match(view, /\/api\/asset-library\/groups/);
  assert.match(view, /parentGroupId: String\(group\.parentGroupId \|\| ""\)/);
  assert.match(view, /function flattenAssetGroups\(groups\)/);
  assert.match(view, /parentGroupId: state\.groupId \|\| ""/);
  assert.match(css, /\.asset-library-category-row\[data-depth\]/);
  assert.match(view, /\/api\/asset-library\/uploads/);
  assert.match(view, /\/api\/asset-library\/sync/);
  assert.match(view, /const uploadSession = response\.session \|\| response/);
  assert.match(view, /body: \{ id: uploadId, partNumber \}/);
  assert.match(view, /body: \{ id: uploadId, parts, kind: context\.kind \}/);
  assert.match(view, /method: "DELETE"/);
  assert.match(view, /\/api\/asset-library\/media/);
  assert.match(view, /assetMediaEndpoint\(asset\)/);
  assert.doesNotMatch(view, /\/api\/asset-library\/preview/);
  assert.match(view, /\/api\/reference-upload/);
  assert.match(view, /\/api\/asset-library\/categories/);
  assert.match(html, /id="assetLibraryTrashNavTrigger"/);
  assert.match(view, /assetLibraryTrashView/);
  assert.match(view, /hostViewId/);
  assert.match(view, /isRouteUnavailable\(error\)/);
  assert.doesNotMatch(view, /20 \* 1024 \* 1024|超过 20MB 限制/);
  assert.match(server, /pathname === "\/api\/asset-library"/);
});

test("completed AI images expose one-click asset library archival", () => {
  assert.match(app, /actionButton\("存入资产库"/);
  assert.match(app, /saveGeneratedImagesToAssetLibrary\(candidates\)/);
  assert.match(view, /sourceType: "generation"/);
  assert.match(view, /sourceHistoryId: item\.sourceHistoryId/);
});

test("asset library is a responsive production workbench with three remembered views", () => {
  assert.match(css, /\.asset-library-workspace[\s\S]*grid-template-columns: 286px minmax\(0, 1fr\)/);
  assert.match(css, /\.asset-library-grid[\s\S]*repeat\(auto-fill, minmax\(144px, 1fr\)\)/);
  assert.match(css, /\.asset-library-grid\[data-view="large"\]/);
  assert.match(css, /\.asset-library-grid\[data-view="details"\]/);
  assert.match(css, /\.asset-library-tree-open \.asset-library-tree/);
  assert.match(view, /ASSET_VIEW_STORAGE_KEY/);
  assert.match(view, /PRODUCTION_VIEW_STORAGE_KEY/);
  assert.match(view, /localStorage\.setItem\(viewStorageKey\(state\.module\), mode\.id\)/);
  assert.match(view, /MEDIA_TYPES/);
  assert.match(css, /@media \(max-width: 620px\)/);
  assert.match(css, /@media \(max-width: 414px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test("asset upload entry is the first reusable item across all asset views", () => {
  assert.match(html, /id="assetLibraryUploadButton"[^>]*hidden/);
  assert.match(css, /#assetLibraryUploadButton\s*\{[\s\S]*display:\s*none\s*!important/);
  assert.match(view, /uploading:\s*false/);
  assert.match(view, /canUpload:\s*true/);
  assert.match(view, /function shouldRenderAssetUploadEntry\(\)/);
  assert.match(view, /state\.module === "assets"[\s\S]*state\.scope === "active"[\s\S]*!state\.selectionMode[\s\S]*state\.canUpload/);
  assert.match(view, /response\.capabilities\?\.canUpload/);
  assert.match(view, /function createAssetUploadEntry\(\)/);
  assert.match(view, /className = "asset-library-upload-entry"/);
  assert.match(view, /dataset\.assetUploadEntry/);
  assert.match(view, /aria-busy/);
  assert.match(view, /prepareAssetUpload/);
  assert.match(view, /cards\.unshift\(createAssetUploadEntry\(\)\)/);
  assert.match(view, /elements\.grid\.replaceChildren\(\.\.\.cards\)/);
  assert.match(view, /elements\.empty\.hidden = Boolean\(state\.loadError\) \|\| shouldRenderAssetUploadEntry\(\) \|\| state\.assets\.length > 0/);
  assert.match(view, /function setAssetUploadBusy\(uploading\)/);
  assert.match(view, /setAssetUploadBusy\(true\)/);
  assert.match(view, /setAssetUploadBusy\(false\)/);
  assert.match(css, /\.asset-library-upload-entry\s*\{/);
  assert.match(css, /\.asset-library-grid\[data-view="large"\] \.asset-library-upload-entry/);
  assert.match(css, /\.asset-library-grid\[data-view="details"\] \.asset-library-upload-entry/);
  assert.match(css, /\.asset-library-upload-entry:hover/);
  assert.match(css, /\.asset-library-upload-entry:active/);
  assert.match(css, /\.asset-library-upload-entry:focus-visible/);
  assert.match(css, /\.asset-library-upload-entry:disabled/);
  assert.match(css, /\.asset-library-upload-entry\[aria-busy="true"\]/);
  assert.match(css, /@media \(max-width: 390px\)[\s\S]*\.asset-library-upload-entry/);
});

test("production resource history defaults to details, newest first, and filters by Shanghai dates", () => {
  assert.match(view, /module === "production" \? "details" : "medium"/);
  assert.match(view, /\/api\/production-history\?\$\{params\.toString\(\)\}/);
  assert.match(view, /asset\.sourceHistoryId/);
  assert.match(view, /\/api\/production-history\/media/);
  assert.match(view, /\/api\/production-history\/restore/);
  assert.match(view, /\/api\/production-history\/trash/);
  assert.match(view, /params\.set\("sort", "created"\)/);
  assert.match(view, /params\.set\("order", "desc"\)/);
  assert.match(view, /params\.set\("createdFrom", state\.createdFrom\)/);
  assert.match(view, /params\.set\("createdTo", state\.createdTo\)/);
  assert.match(view, /label\.textContent = "生成日期"/);
  assert.match(view, /label: "今天"[\s\S]*label: "近 7 天"[\s\S]*label: "近 30 天"/);
  assert.match(view, /timeZone: "Asia\/Shanghai"/);
  assert.match(view, /state\.module === "production" \? "生成时间" : "更新时间"/);
  assert.match(view, /state\.productionType = state\.module === "production" \? "image" : ""/);
  assert.match(view, /state\.module === "production" && state\.scope !== "trash"/);
  assert.match(view, /生产资源回收站的生成记录会保留 30 天/);
  assert.match(view, /new IntersectionObserver/);
  assert.match(view, /productionScrollSentinel/);
  assert.match(view, /loadAssetLibrary\(\{ append: true/);
  assert.match(view, /if \(!silent \|\| append\)/);
  assert.match(view, /state\.offset = state\.assets\.length/);
  assert.match(view, /elements\.pagination\.hidden = productionMode/);
  assert.match(view, /已加载全部/);
  assert.match(css, /\.asset-library-date-filter/);
});

test("resource center separates project assets, generated records, and production tools", () => {
  assert.match(html, /全站资源 \/ <strong id="assetLibraryModuleTitle">资产库<\/strong>/);
  assert.match(html, /data-resource-module="assets"[^>]*>资产库<\/button>/);
  assert.match(html, /data-resource-module="production"[^>]*>生产资源库<\/button>/);
  assert.match(html, /data-resource-module="tools"[^>]*>生产工具<\/button>/);
  assert.match(html, /id="assetLibraryNewProjectButton"[^>]*>新建项目<\/button>/);
  assert.doesNotMatch(html, /class="asset-library-hero"|导入资源|全部生产资源|漫剧项目/);
  assert.doesNotMatch(html, /assetLibraryUnfiled|未归档(?:的)?素材|>未归档</);
  assert.match(html, /id="assetLibraryTreeTitle">项目分类<\/h2>/);
  assert.match(html, /id="assetLibraryProductionTypes"/);
  assert.match(html, /id="assetLibraryKinds"[^>]*aria-label="用途筛选"/);
  assert.match(view, /ASSET_TYPE_FILTERS[\s\S]*角色[\s\S]*场景[\s\S]*道具[\s\S]*音频/);
  assert.match(view, /PRODUCTION_TYPE_FILTERS[\s\S]*图片[\s\S]*视频[\s\S]*剧本[\s\S]*音频/);
  assert.match(view, /module: "assets"/);
  assert.match(view, /productionType: "image"/);
  assert.match(view, /PRODUCTION_SOURCE_TYPES = Object\.freeze\(\["generation", "requirement", "story", "video"\]\)/);
  assert.match(view, /params\.set\("sourceTypes"/);
  assert.doesNotMatch(view, /params\.set\("projectAssigned"/);
  assert.doesNotMatch(view, /createAllAssetsRow|未归档的素材/);
  assert.match(view, /state\.projectId = nextProjects\[0\]\?\.id \|\| ""/);
  assert.match(view, /state\.projects\.map\(\(project\) => createProjectRow\(project\)\)/);
  assert.doesNotMatch(view, /state\.projectId === project\.id \? "" : project\.id/);
  assert.match(view, /renameProject\(project\)/);
  assert.match(view, /deleteProject\(project\)/);
  assert.match(css, /\.asset-library-production-types/);
  assert.match(css, /\.asset-library-tools-grid/);
});

test("resource center reserves the shared desktop toolbar instead of overlapping it", () => {
  assert.match(css, /@media \(min-width: 961px\)[\s\S]*\.asset-library-page > \.asset-library-resource-bar[\s\S]*position: absolute/);
  assert.match(css, /\.asset-library-page > \.asset-library-resource-bar[\s\S]*top: var\(--hm-workbench-secondary-viewport-top\)/);
  assert.match(css, /\.asset-library-page > \.asset-library-resource-bar[\s\S]*left: clamp\(/);
  assert.match(css, /\.asset-library-page > \.asset-library-resource-bar[\s\S]*right: calc\(clamp\(12px, 1\.2vw, 20px\) \+ var\(--hm-workbench-secondary-inner-gap, 12px\)\)/);
  assert.match(css, /\.asset-library-resource-bar \.asset-library-breadcrumb[\s\S]*display: none/);
  assert.match(css, /\.asset-library-page > \.asset-library-resource-bar[\s\S]*height: var\(--hm-workbench-secondary-control-height, 34px\)/);
  assert.match(css, /\.asset-library-resource-actions \.asset-library-primary-button[\s\S]*min-height: var\(--hm-workbench-secondary-control-height, 34px\)/);
  assert.match(css, /\.asset-library-resource-actions \.asset-library-primary-button[\s\S]*height: var\(--hm-workbench-secondary-control-height, 34px\)/);
  assert.match(css, /@media \(max-width: 820px\)[\s\S]*\.asset-library-resource-bar[\s\S]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /@media \(max-width: 820px\)[\s\S]*\.asset-library-module-nav[\s\S]*overflow-x: auto/);
  assert.match(css, /@media \(max-width: 820px\)[\s\S]*\.asset-library-module-nav button[\s\S]*flex: 0 0 auto/);
});

test("asset project navigation matches the production category rail", () => {
  assert.match(view, /document\.addEventListener\("click", closeProjectActionMenus\)/);
  assert.match(view, /function closeProjectActionMenus\(event\)/);
  assert.match(view, /\.asset-library-action-menu\[open\]/);
  assert.match(view, /details\.contains\(event\.target\)/);
  assert.match(view, /details\.removeAttribute\("open"\)/);
  assert.match(view, /className = "asset-library-project-actions"/);
  assert.match(view, /summary\.textContent = "•••"/);
  assert.match(view, /actionButton\("重命名"/);
  assert.match(view, /actionButton\("删除"/);
  assert.doesNotMatch(view, /asset-library-project-link|关联流程/);
  assert.match(css, /\.asset-library-project-row[\s\S]*grid-template-columns: minmax\(0, 1fr\) 36px/);
});

test("asset projects keep the content upload entry and owner-persisted right-button drag ordering", () => {
  assert.match(html, /id="assetLibraryUploadButton"[^>]*hidden[^>]*>上传素材<\/button>/);
  assert.match(css, /#assetLibraryUploadButton\s*\{[\s\S]*display:\s*none\s*!important/);
  assert.match(view, /const canUpload = state\.module === "assets" && state\.scope === "active" && state\.canUpload/);
  assert.match(view, /elements\.uploadButton\.hidden = true/);
  assert.match(view, /event\.button !== 2/);
  assert.match(view, /PROJECT_DRAG_THRESHOLD/);
  assert.match(view, /setPointerCapture\(event\.pointerId\)/);
  assert.match(view, /closest\("\.asset-library-project-row"\)/);
  assert.match(view, /action=reorder/);
  assert.match(view, /body: \{ projectIds:/);
  assert.match(view, /function cancelProjectDrag/);
  assert.match(view, /event\.preventDefault\(\)/);
  assert.match(css, /\.asset-library-project-row\.is-dragging/);
  assert.match(css, /\.asset-library-project-row\.is-drop-target/);
});

test("asset rename and move editor selects a real project instead of an internal category", () => {
  assert.match(html, /<span>所属项目<\/span>[\s\S]*id="assetLibraryEditorProject"/);
  assert.match(html, /id="assetLibraryEditorProject"><option value="">请选择项目<\/option>/);
  assert.doesNotMatch(html, /项目内分类|不设子分类/);
  assert.match(view, /editorProject: document\.querySelector\("#assetLibraryEditorProject"\)/);
  assert.match(view, /state\.projects[\s\S]*!project\.isDefault[\s\S]*!project\.legacy/);
  assert.match(view, /projectId: selectedProjectId/);
  assert.match(view, /selectedProjectId === currentAsset\.projectId/);
  assert.match(view, /请选择所属项目/);
  assert.match(view, /＋ 新建项目…/);
  assert.match(view, /selectAssetIngestProject/);
  assert.match(view, /生成图片必须归入一个项目/);
  assert.match(view, /上传素材必须归入一个项目/);
});

test("selected assets expose batch organization by project with optional type and appended tags", () => {
  assert.match(html, /data-action="batch-organize"[^>]*>批量整理<\/button>/);
  assert.doesNotMatch(html, /data-action="batch-organize"[^>]*hidden/);
  assert.match(html, /id="assetLibraryBatchEditor"/);
  assert.match(html, /id="assetLibraryBatchProject"/);
  assert.match(html, /id="assetLibraryBatchKind"[\s\S]*不修改资产类型/);
  assert.match(html, /id="assetLibraryBatchTags"[^>]*placeholder="追加标签/);
  assert.match(view, /const selectedIds = \[\.\.\.state\.selectedIds\]/);
  assert.match(view, /ids: selectedIds/);
  assert.match(view, /action: "organize"/);
  assert.match(view, /appendTags: normalizeAssetLibraryTags/);
  assert.match(view, /请选择至少一项资产/);
  assert.match(view, /请选择所属项目/);
  assert.match(view, /function handleBatchOrganizeAction\(\)/);
  assert.match(view, /if \(!state\.selectionMode\)[\s\S]*state\.selectionMode = true/);
  assert.match(view, /elements\.batchOrganizeButton\.hidden = !selectable \|\| state\.module !== "assets"/);
});

test("asset library paginates by 50 and selects only the visible current page", () => {
  assert.match(view, /const PAGE_SIZE = 50/);
  assert.match(view, /limit: String\(PAGE_SIZE\)/);
  assert.match(html, /data-action="select-all"[^>]*aria-label="全选当前页"/);
  assert.match(view, /toggleCurrentPageSelection\(state\.assets, state\.selectedIds\)/);
  assert.match(view, /summarizeCurrentPageSelection\(state\.assets, state\.selectedIds\)/);
  assert.match(view, /setAttribute\("aria-pressed", summary\.partiallySelected \? "mixed"/);
  assert.match(view, /clearAssetSelection\(\)/);
});

test("asset library image cards load thumbnail candidates and open the tiered viewer", () => {
  assert.match(view, /listImageUrls\(asset\)\[0\]/);
  assert.match(view, /openUnifiedImageViewer\(viewerImageRequest\(asset/);
  assert.match(view, /originalEndpoint: `\$\{mediaEndpoint\}&variant=original`/);
  assert.match(view, /img\.loading = "lazy"/);
  assert.match(view, /img\.decoding = "async"/);
  assert.match(view, /缩略预览不可用/);
  assert.match(view, /preview\.addEventListener\("click", \(\) => \{[\s\S]*if \(state\.selectionMode\)[\s\S]*toggleAssetSelection\(asset\)/);
  assert.match(view, /zoom\.className = "asset-library-zoom-button"/);
  assert.match(view, /zoom\.setAttribute\("aria-label", `查看大图 \$\{asset\.name\}`\)/);
  assert.match(view, /zoom\.addEventListener\("click", \(event\) => \{[\s\S]*event\.stopPropagation\(\)[\s\S]*openAssetPreview\(asset\)/);
  assert.match(css, /\.asset-library-zoom-button[\s\S]*top: 8px[\s\S]*left: 8px/);
  assert.match(css, /\.selection-mode \.asset-library-card-select[\s\S]*right: 50px/);
  assert.match(css, /\.selection-mode \.asset-library-preview[\s\S]*cursor: pointer/);
  const preview = view.slice(view.indexOf("async function openAssetPreview"), view.indexOf("function assetMediaEndpoint"));
  assert.doesNotMatch(preview, /打开原文件|下载原文件|elements\.previewOpen|elements\.previewDownload/);
});

test("resource cards expose download and soft delete while production classification stays in the overflow menu", () => {
  assert.match(view, /kind\.textContent = assetLibraryCardKindLabel\(asset\.kind\)/);
  assert.match(view, /article\.append\(kind\)/);
  assert.match(view, /article\.append\(createAssetActionMenu\(asset\)\)/);
  assert.match(view, /download\.href = `\$\{assetMediaEndpoint\(asset\)\}/);
  assert.match(view, /download\.textContent = "下载"/);
  assert.match(view, /remove\.textContent = "删除"/);
  assert.match(view, /label\.textContent = "添加到项目"/);
  assert.match(view, /addAssetToProject\(asset, project\)/);
  assert.match(view, /action: "add-to-project"/);
  assert.match(view, /classList\.toggle\("action-menu-open", details\.open\)/);
  assert.doesNotMatch(html, />归类<\/button>/);
  assert.doesNotMatch(view, /asset-library-source-tag|createAssetUseMenu|actionButton\("预览"/);
  assert.doesNotMatch(view, /summary\.textContent = "用于…"/);
  assert.match(css, /\.asset-library-card > \.asset-library-action-menu/);
  assert.match(css, /\.asset-library-card\.action-menu-open\s*\{[\s\S]*z-index:/);
  assert.match(css, /\.asset-library-grid\[data-view="details"\] \.asset-library-card-actions\s*\{[\s\S]*margin-right:/);
});

test("trash view is scoped to a minimal single-column recovery surface", () => {
  assert.match(html, /id="assetLibraryTrashButton"[^>]*>回收站<\/button>/);
  assert.match(html, /id="assetLibraryTrashExit"[\s\S]*id="assetLibraryBackButton"[^>]*>返回资产库<\/button>/);
  assert.match(html, /<kbd>ESC<\/kbd>退出回收站/);
  assert.match(view, /elements\.trashButton\?\.addEventListener\("click", \(\) => openAssetLibraryScope\("trash"\)\)/);
  assert.match(view, /elements\.backButton\?\.addEventListener\("click", \(\) => openAssetLibraryScope\("active"\)\)/);
  assert.match(view, /document\.addEventListener\("keydown", handleAssetLibraryEscape\)/);
  assert.match(view, /if \(event\.key !== "Escape"\) return;[\s\S]*if \(state\.projectDrag\)[\s\S]*cancelProjectDrag\(\)/);
  assert.match(view, /if \(state\.scope !== "trash"\) return;[\s\S]*openAssetLibraryScope\("active"\)/);
  assert.match(view, /document\.querySelector\("dialog\[open\]"\)/);
  assert.match(view, /elements\.trashButton\.hidden = trashMode \|\| state\.module === "tools"/);
  assert.match(view, /productionMode \? "生产资源回收站" : "资产回收站"/);
  assert.match(view, /elements\.backButton\.textContent = productionMode \? "返回生产资源库" : "返回资产库"/);
  assert.doesNotMatch(css, /data-resource-module="production"[^\n]*asset-library-trash-entry/);
  assert.match(css, /\.asset-library-trash-entry/);
  assert.match(css, /\.asset-library-trash-exit/);
  assert.match(css, /\.asset-library-trash-exit kbd/);
  assert.match(view, /asset-library-trash-mode/);
  assert.match(view, /自动清理期 30 天/);
  assert.match(css, /\.asset-library-page\.asset-library-trash-mode[\s\S]*\.asset-library-tree[\s\S]*display: none/);
  assert.match(css, /\.asset-library-page\.asset-library-trash-mode[\s\S]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /\.asset-library-page\.asset-library-trash-mode[\s\S]*\.asset-library-search[\s\S]*display: none/);
});

test("asset library release references keep the baseline modules and isolate the v3 entry", () => {
  assert.match(html, /asset-library\.css\?v=[A-Za-z0-9._-]+/);
  assert.match(html, /agent-workspace\.css\?v=[A-Za-z0-9._-]+/);
  assert.equal([...html.matchAll(/src="\/app-image-v3\.js\?v=[A-Za-z0-9._-]+"/g)].length, 1);
  assert.doesNotMatch(html, /src="\/app\.js(?:\?|\")/);
  assert.match(app, /request-lifecycle\.js\?v=[A-Za-z0-9._-]+/);
  assert.match(lifecycle, /asset-library-view\.js\?v=[A-Za-z0-9._-]+/);
  assert.match(lifecycle, /asset-library-picker\.js\?v=[A-Za-z0-9._-]+/);
  assert.match(app, /asset-library-state\.js\?v=[A-Za-z0-9._-]+/);
});

