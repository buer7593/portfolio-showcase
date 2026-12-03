import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const picker = readFileSync(path.join(root, "public", "asset-library-picker.js"), "utf8");
const pickerCss = readFileSync(path.join(root, "public", "asset-library-picker.css"), "utf8");
const view = readFileSync(path.join(root, "public", "asset-library-view.js"), "utf8");
const css = readFileSync(path.join(root, "public", "asset-library.css"), "utf8");
const app = readFileSync(path.join(root, "public", "app-image-v3.js"), "utf8");
const index = readFileSync(path.join(root, "public", "index.html"), "utf8");

test("shared asset picker creates its own accessible dialog and re-resolves selected ids", () => {
  assert.match(picker, /dialog\.id = "assetLibraryPickerDialog"/);
  assert.match(picker, /aria-labelledby", "assetLibraryPickerTitle"/);
  assert.match(picker, /\/api\/asset-library\/selection/);
  assert.match(picker, /ids: requestedIds/);
  assert.match(picker, /scope: "active"/);
  assert.match(picker, /params\.set\("projectId", projectId\)/);
  assert.match(picker, /params\.set\("groupId", groupId\)/);
  assert.match(picker, /params\.set\("categoryId", groupId\)/);
  assert.match(picker, /renderPickerGroups\(pickerSession\.groups\)/);
  assert.match(picker, /mediaTypes: \[\.\.\.session\.allowedMediaTypes\]/);
  assert.doesNotMatch(picker, /catch[\s\S]{0,180}session\.selected/);
  assert.match(picker, /ASSET_LIBRARY_PICKER_CONFIRM_EVENT/);
});

test("asset picker toggles the full selection, previews separately, filters media, and is responsive", () => {
  assert.match(picker, /selected: \[\.\.\.existing\]/);
  assert.match(picker, /mergeAssetSelections\(\[\], resolved/);
  assert.match(picker, /moveAssetSelection/);
  assert.match(picker, /previewPickerAsset/);
  assert.match(picker, /asset-library-picker-preview/);
  assert.match(picker, /\/api\/asset-library\/media\?id=/);
  assert.match(picker, /openUnifiedImageViewer\(viewerImageRequest\(asset/);
  assert.match(picker, /variant=original/);
  assert.doesNotMatch(picker, /variant=original&download=1/);
  assert.doesNotMatch(picker, /\/api\/asset-library\/preview/);
  assert.match(picker, /event\.stopPropagation\(\)/);
  assert.match(picker, /已取消选择/);
  assert.match(picker, /CONTEXT_MEDIA_TYPES/);
  assert.match(picker, /"story-roughcut": \["image", "audio"\]/);
  assert.match(picker, /"video-workflow": \["image", "video", "audio"\]/);
  assert.match(picker, /assetPickerRequiresExactCount\(pickerSession\.context\)/);
  assert.match(picker, /点击已勾选素材可取消/);
  assert.match(pickerCss, /\.asset-library-picker-layout[\s\S]*grid-template-columns: minmax\(0, 1fr\) 280px/);
  assert.match(pickerCss, /@media \(max-width: 840px\)/);
  assert.match(pickerCss, /@media \(max-width: 375px\)/);
  assert.match(pickerCss, /@media \(prefers-reduced-motion: reduce\)/);
});

test("asset library view aborts stale loads and sends uploads through normalized batch storage", () => {
  assert.match(view, /state\.loadController\?\.abort\(\)/);
  assert.match(view, /const sequence = \+\+state\.loadSequence/);
  assert.match(view, /if \(sequence !== state\.loadSequence\) return/);
  assert.doesNotMatch(view, /if \(state\.loading\) return/);
  assert.match(view, /normalizeSupportedImageFile\(file\)/);
  assert.match(view, /canvasToJpegBlob\(canvas, 0\.86\)/);
  assert.match(view, /uploadMultipartFile/);
  assert.match(view, /video\/\*/);
  assert.match(view, /audio\/\*/);
  assert.match(view, /\/api\/asset-library\/batch/);
  assert.match(view, /idempotencyKey: `generation:\$\{item\.sourceHistoryId\}`/);
});

test("asset library keeps shared pickers separate and preserves reversible trash controls", () => {
  assert.doesNotMatch(view, /ASSET_LIBRARY_USE_TARGETS|emitAssetLibraryUse/);
  assert.match(view, /initAssetLibraryPicker\(\)/);
  assert.match(view, /\/api\/asset-library\/restore/);
  assert.match(view, /\/api\/asset-library\/trash/);
  assert.match(view, /confirmation !== "永久删除"/);
  assert.match(view, /scope: state\.scope/);
  assert.match(css, /\.asset-library-scope-controls/);
  assert.match(css, /\.asset-library-card\.trashed/);
  assert.match(css, /\.asset-library-action-menu/);
  assert.match(picker, /openAssetLibraryPicker/);
});

test("all production flows expose ordered asset selections and roughcut mixes files by shot slot", () => {
  assert.doesNotMatch(index, /id="imageStudioAssetButton"/);
  assert.match(index, /id="referencePickerAssetTab"/);
  assert.match(index, /id="referencePickerAssetGallery"/);
  assert.match(app, /loadReferencePickerAssets/);
  assert.match(index, /id="characterSourceAssetButton"/);
  assert.match(index, /id="characterGenerationAssetButton"/);
  assert.match(index, /id="requirementsConceptAssetsButton"/);
  assert.match(index, /id="storyWorkflowVisualAssetButton"/);
  assert.match(index, /id="storyWorkflowRoughcutSlotList"/);
  assert.match(app, /function moveReference\(index, delta\)/);
  assert.match(app, /保持原图比例时将使用新的图一尺寸/);
  assert.match(app, /sourceAssetIds: characterSourceAssetSelections\.map/);
  assert.match(app, /generationAssetIds: characterGenerationAssetSelections\.map/);
  assert.match(app, /visualAssetIds: stage === "visuals"/);
  assert.match(app, /function moveStoryRoughcutSlot\(index, delta\)/);
  assert.match(app, /storyRoughcutSlots\.map\(async \(slot, index\)/);
  assert.match(app, /slot\.type === "asset"[\s\S]*assetId: slot\.asset\.id[\s\S]*dataUrl: await fileToDataUrl\(slot\.file\)/);
  assert.match(app, /referenceAssetIds:\s*references\.map/);
  assert.match(app, /payload\.referenceAssetIds\[imageIndex\]\s*\?\s*""\s*:\s*image/);
});
