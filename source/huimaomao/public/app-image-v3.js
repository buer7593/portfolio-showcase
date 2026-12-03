import { mountMainSiteFeatures } from "./main-site-features.js?v=20261109-local-features";
import {
  addAssetsToExistingFreeCanvas, createFreeCanvas, freeCanvasCanWrite, mountFreeCanvasHub, requestFreeCanvas,
  scopedFreeCanvasRequest
} from "./free-canvas-hub.js?v=20261202-jimeng-visual-v3";
import { prepareLosslessUploadFile } from './image-upload-lossless.js?v=20261108-lossless';
import { withRequestDeadline, isAuthenticationFailure, createSingleFlightPoller, consumeBootstrappedAuthSession, initRequirementManagement, recordRequirementGenerationHistoryId, setRequirementAdminAccess, initAssetLibrary, saveGeneratedImagesToAssetLibrary, showAssetLibrary, uploadAssetFiles, openAssetLibraryPicker } from "./request-lifecycle.js?v=20261130-team-pixel-canvas";
const HISTORY_KEY = "grsai-image-history-v1";
let scriptWorkbenchController = null;
let scriptNavigationRevision = 0;
async function openScriptWorkbench(projectId = "") {
  const navigation = ++scriptNavigationRevision;
  scriptWorkbenchController?.destroy?.();
  scriptWorkbenchController = null;
  const host = document.querySelector("#scriptWorkbenchHost");
  host.textContent = "正在打开编剧工作台…";
  try {
    const { mountScriptWorkbench } = await import("./script-workbench/workbench.js?v=20261029-script-readonly-v1");
    if (navigation !== scriptNavigationRevision || activeViewId !== "scriptWorkbenchView") return;
    scriptWorkbenchController = mountScriptWorkbench(host, {
      projectId,
      onNavigate: switchView,
      onProjectChange: id => updateCanvasLocation("scriptWorkbenchView", id)
    });
  } catch {
    if (navigation === scriptNavigationRevision) host.textContent = "编剧工作台加载失败，请刷新重试。";
  }
}
window.addEventListener("open-script-workbench", event => switchView("scriptWorkbenchView", { projectId: event.detail?.projectId || "" }));
import { createResultImageRefreshTracker, attachHistoryMediaRetry } from "./result-image-refresh-state.js?v=20261113-main-recheck-v1";
import {
  createInitialHistoryLoadPair,
  mergeRailHistoryPage,
  railImageLoadingAttributes,
  railRenderRecords
} from "./history-rail-state.js?v=20260730-cos-shanghai-primary-v1";
import { mergeHistorySyncPage } from "./history-sync-state.js?v=20260730-cos-shanghai-primary-v1";
import { retryStoredImageUrl } from "./stored-image-retry-state.js?v=20261113-history-display-v1";
import {
  buildGenerationPayloads,
  migrateStoredGenerationModel,
  normalizeGenerationModel, activeGenerationModel, isGptImage26, gptImage26Size, isSeedream55, seedream55Size,
  DEFAULT_GENERATION_MODEL, GENERATION_MODEL_CATALOG,
  FALLBACK_SEEDREAM_LAYER_CAP, SEEDREAM_BACKGROUND_LABELS, seedream55DraftError,
  seedream55OptionsFromPayload, seedream55PayloadOptions, seedream55SizeModeAfterClick, seedream55LayerLayout,
  seedream55LayerFileIsKnownUnsupported
} from "./generation-submit-state.js?v=20261129-model-routing";
import {
  gptImage2NativeSize,
  inferGptImage2Ratio,
  inferGptImage2Resolution
} from "./gpt-image-2-size-policy.js?v=20260730-cos-shanghai-primary-v1";
import { editableBatchCount, shouldSynthesizeMissingBatchItems } from "./history-batch-state.js?v=20260730-cos-shanghai-primary-v1";
import { resultImageUrls } from "./result-image-state.js?v=20260730-cos-shanghai-primary-v1";
import {
  archiveStatusText,
  fastImageCandidates,
  historyImageFallbackUrls,
  historyVisualSignature,
  isDirectDisplayImageUrl,
  resultRequestPath,
  storedImageFallbackUrl
} from "./result-delivery-v3-state.js?v=20260805-image-three-tier-safe-relaunch-v1";
import {
  displayImageCandidates,
  listImageUrls,
  viewerImageRequest
} from "./image-delivery-v3-state.js?v=20260805-image-three-tier-safe-relaunch-v1";
import {
  closeUnifiedImageViewer,
  openUnifiedImageViewer
} from "./image-viewer-v3.js?v=20260811-image-gallery-mask-consolidated-v1";
import { nextReferencesForPayload, referencePromptNeedsConfirmation } from "./reference-state.js?v=20260730-cos-shanghai-primary-v1";
import {
  canvasToJpegBlob,
  normalizeSupportedImageFile
} from "./reference-upload-state.js?v=20260730-cos-shanghai-primary-v1";
import {
  isPngMaskFile,
  maskEditDraftError,
  maskEditPayload,
  supportsMaskEditModel
} from "./mask-edit-state.js?v=20260730-cos-shanghai-primary-v1";
import {
  createMaskCanvasState,
  maskCanvasPoint,
  recordMaskCanvasSnapshot,
  redoMaskCanvas,
  resizeMaskCanvasState,
  setMaskCanvasBrushSize,
  setMaskCanvasTool,
  setMaskCanvasZoom,
  undoMaskCanvas
} from "./mask-canvas-state.js?v=20260811-image-gallery-mask-consolidated-v1";
import {
  historyRailDisplaySignature,
  historyRecordForBackgroundSave,
  preserveCdnDisplayUrls
} from "./history-display-state.js?v=20260730-cos-shanghai-primary-v1";
import {
  CHARACTER_DESIGN_FACETS,
  buildCharacterDirectionGenerationPayloads,
  characterAssetFromResult,
  characterDesignCompleteness,
  characterDesignFailureMessage,
  characterDesignRetryRecordId,
  characterDesignSourceError,
  normalizeCharacterGenerationModel,
  selectCharacterDesignFailureRecord
} from "./character-design-state.js?v=20261130-character-saved-asset";
import {
  initHomeCreationOrchestrator,
  nextRecentHomeViews,
  normalizeRecentHomeViews
} from "./home-navigation-state.js?v=20260730-cos-shanghai-primary-v1";
import {
  STORY_WORKFLOW_STAGES,
  storyWorkflowCanRun,
  storyWorkflowMarkdown,
  storyWorkflowPlatformLabel,
  storyWorkflowSourceError
} from "./story-workflow-state.js?v=20260730-cos-shanghai-primary-v1";
import {
  chatMessageListSignature,
  isScrollNearLatest,
  mergeHistoryRenderOptions
} from "./scroll-follow-state.js?v=20260730-cos-shanghai-primary-v1";
import {
  REFERENCE_LIBRARY_PAGE_SIZE,
  advanceReferenceLibraryScrollGate,
  hasMoreReferenceLibraryItems,
  mergeReferenceLibraryItems,
  nextReferenceLibraryVisibleCount,
  olderReferenceLibraryPage,
  referencePreviewGrid,
  shouldLoadMoreReferenceLibrary
} from "./reference-library-state.js?v=20260730-cos-shanghai-primary-v1";
import { generatedAssetName } from "./asset-library-state.js?v=20261029-asset-folders-v1";
import {
  mergeAssetSelections
} from "./asset-library-picker-state.js?v=20260730-cos-shanghai-primary-v1";
import {
  normalizeReferencePickerDraft,
  referencePickerItemKey,
  sameReferencePickerDraft,
  toggleReferencePickerDraft
} from "./reference-picker-state.js?v=20260730-cos-shanghai-primary-v1";
// The project canvas is optional; its megabyte workbench must not block history.
let mandramaModule = null;
let mandramaLoad = null;
let mandramaOptions = null;
let mandramaViewEpoch = 0;
function loadMandramaModule() {
  return mandramaLoad ||= import("./mandrama-view.js?v=20261130-team-pixel-canvas").then((module) => {
    mandramaModule = module;
    module.initMandrama(mandramaOptions || {});
    return module;
  }).catch((error) => { mandramaLoad = null; throw error; });
}
function initMandrama(options) { mandramaOptions = options; }
function hideMandrama() { mandramaViewEpoch++; mandramaModule?.hideMandrama(); }
async function showMandrama(options) {
  const epoch = ++mandramaViewEpoch;
  const module = await loadMandramaModule();
  if (epoch === mandramaViewEpoch) return module.showMandrama(options);
}
async function showMandramaEntry() {
  const epoch = ++mandramaViewEpoch;
  const module = await loadMandramaModule();
  if (epoch === mandramaViewEpoch) return module.showMandramaEntry();
}
async function openTeamsWorkspace(options) { return (await loadMandramaModule()).openTeamsWorkspace(options); }
async function openDeveloperConsole() { return (await loadMandramaModule()).openDeveloperConsole(); }

import { initAgentWorkspace, chooseAgentSkill } from "./agent-workspace.js?v=20261202-jimeng-canvas-v1";
import { createHistoryCacheStore, restoreHistoryCachePage, historyCachePageNeedsRefresh, sanitizeHistorySummary, HISTORY_CACHE_CONTENT_VERSION } from "./history-cache-store.js?v=20261113-history-display-v2";
import {
  cacheSafeThumbnail,
  referenceCardThumbnailUrl
} from "./thumbnail-cache-policy.js?v=20261113-main-recheck-v1";
import { historyViewportWindow, historyNavigationWindow } from "./history-viewport-controller.js?v=20261113-main-recheck-v1";
const HISTORY_CACHE_KEY = "grsai-image-history-page-v7";
const LEGACY_HISTORY_CACHE_KEYS = ["grsai-image-history-page-v1", "grsai-image-history-page-v2", "grsai-image-history-page-v3", "grsai-image-history-page-v4", "grsai-image-history-page-v5", "grsai-image-history-page-v6"];
const HISTORY_SCROLL_KEY = "grsai-image-scroll-y-v1";
const HISTORY_LIST_SCROLL_KEY = "grsai-image-history-list-scroll-v1";
const VIEW_SCROLL_KEY = "grsai-view-scroll-v1";
const ACTIVE_VIEW_KEY = "grsai-active-view-v1";
const HOME_RECENT_TOOLS_KEY = "grsai-home-recent-tools-v1";
const HOME_TOOL_VIEW_IDS = ["freeCanvasView", "requirementsView", "assetLibraryView", "imageStudio", "characterDesignView"];
const HISTORY_PAGE_SIZE = 20;
const HISTORY_LOAD_MORE_SIZE = 10;
const HISTORY_CACHE_MAX_ITEMS = 220;
const HISTORY_RAIL_PAGE_SIZE = 60;
const HISTORY_RAIL_LOAD_MORE_SIZE = 50;
const HISTORY_RENDER_DEBOUNCE_MS = 80;
const HISTORY_USER_SCROLL_GRACE_MS = 900;
const API_RETRY_ATTEMPTS = 4;
const API_RETRY_BASE_DELAY_MS = 300;
const API_TIMEOUT_MS = 5000;
const API_WRITE_TIMEOUT_MS = 60000;
const API_GENERATE_TIMEOUT_MS = 180000;
const CLIPROXY_GENERATE_TIMEOUT_MS = 330000;
const CHARACTER_DESIGN_REQUEST_TIMEOUT_MS = 390000;
const STORY_WORKFLOW_REQUEST_TIMEOUT_MS = 390000;
const GENERATION_MODEL_STORAGE_KEY = "grsai-image-model-v1";
const PRIVACY_LOCK_HASH_KEY = "grsai-privacy-lock-hash-v1";
const POLL_INTERVAL_MS = 3000;
const PENDING_SYNC_INTERVAL_MS = 5000;
const HISTORY_LIVE_SYNC_INTERVAL_MS = 7000;
const HISTORY_LIVE_SYNC_PAGE_SIZE = 20;
const HISTORY_RAIL_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const HISTORY_RAIL_ERROR_REFRESH_COOLDOWN_MS = 30 * 1000;
const HISTORY_RAIL_REFRESH_DEBOUNCE_MS = 500;
const CHAT_NOTIFY_POLL_MS = 8000;
const CHAT_ACTIVE_POLL_MS = 3000;
const MAX_POLL_ATTEMPTS = 180;
const MAX_TRANSIENT_POLL_ERRORS = 60;
const REFERENCE_IMAGE_LIMIT = 14;
const CHARACTER_SOURCE_IMAGE_LIMIT = 4;
const CHARACTER_SOURCE_FILE_LIMIT_BYTES = 12 * 1024 * 1024;
const CHARACTER_SOURCE_IMAGE_LIMIT_BYTES = 4 * 1024 * 1024;
const THUMBNAIL_MAX_EDGE = 420;
const THUMBNAIL_JPEG_QUALITY = 0.78;
const DEFAULT_RESOLUTION = "4K";
const SIZE_MAP = {
  "1K": {
    "1:1": "1024x1024",
    "3:2": "1536x1024",
    "2:3": "1024x1536",
    "3:4": "864x1152",
    "4:3": "1152x864",
    "4:5": "896x1120",
    "5:4": "1120x896",
    "9:16": "720x1280",
    "16:9": "1280x720",
    "21:9": "1456x624"
  },
  "2K": {
    "1:1": "2048x2048",
    "3:2": "2048x1360",
    "2:3": "1360x2048",
    "3:4": "1728x2304",
    "4:3": "2304x1728",
    "4:5": "1792x2240",
    "5:4": "2240x1792",
    "9:16": "1152x2048",
    "16:9": "2048x1152",
    "21:9": "2912x1248"
  },
  "4K": {
    "1:1": "2880x2880",
    "3:2": "3504x2336",
    "2:3": "2336x3504",
    "3:4": "2448x3264",
    "4:3": "3264x2448",
    "4:5": "2560x3200",
    "5:4": "3200x2560",
    "9:16": "2160x3840",
    "16:9": "3840x2160",
    "21:9": "3840x1648"
  }
};

const form = {
  prompt: document.querySelector("#prompt"),
  model: document.querySelector("#model"),
  replyType: document.querySelector("#replyType"),
  optimizePrompt: document.querySelector("#optimizePrompt"),
  webSearch: document.querySelector("#seedreamWebSearch"),
  webSearchControl: document.querySelector("#seedreamWebSearchControl"),
  resolution: document.querySelector("#resolution"),
  sizeTrigger: document.querySelector("#sizeTrigger"),
  sizePopover: document.querySelector("#sizePopover"),
  imageResolutionGroup: document.querySelector("#imageResolutionGroup"),
  imageRatioGroup: document.querySelector("#imageRatioGroup"),
  imageCountGroup: document.querySelector("#imageCountGroup"),
  imageOptimizePromptGroup: document.querySelector("#imageOptimizePromptGroup"),
  seedreamOperation: document.querySelector("#seedreamOperation"),
  imageGenerationOptions: document.querySelector("#imageGenerationOptions"),
  seedreamSizeGroup: document.querySelector("#seedreamSizeGroup"),
  seedreamSizeModes: document.querySelector("#seedreamSizeModes"),
  seedreamSizeHint: document.querySelector("#seedreamSizeHint"),
  seedreamBackgroundGroup: document.querySelector("#seedreamBackgroundGroup"),
  seedreamBackground: document.querySelector("#seedreamBackground"),
  seedreamLayerOptions: document.querySelector("#seedreamLayerOptions"),
  seedreamLayerResolution: document.querySelector("#seedreamLayerResolution"),
  seedreamLayerLimit: document.querySelector("#seedreamLayerLimit"),
  seedreamLayerLimitHint: document.querySelector("#seedreamLayerLimitHint"),
  seedreamTextRecognition: document.querySelector("#seedreamTextRecognition"),
  ratioOptions: document.querySelector("#ratioOptions"),
  countOptions: document.querySelector("#countOptions"),
  generate: document.querySelector("#generate"),
  referenceFile: document.querySelector("#referenceFile"),
  addReference: document.querySelector("#addReference"),
  maskEdit: document.querySelector("#maskEdit"),
  maskEditControl: document.querySelector("#maskEditControl"),
  maskEditPanel: document.querySelector("#maskEditPanel"),
  maskFile: document.querySelector("#maskFile"),
  maskCanvasWorkspace: document.querySelector("#maskCanvasWorkspace"),
  maskCanvasStage: document.querySelector("#maskCanvasStage"),
  maskSourceImage: document.querySelector("#maskSourceImage"),
  maskCanvas: document.querySelector("#maskCanvas"),
  maskDrawTool: document.querySelector("#maskDrawTool"),
  maskProtectTool: document.querySelector("#maskProtectTool"),
  maskBrushSize: document.querySelector("#maskBrushSize"),
  maskZoom: document.querySelector("#maskZoom"),
  maskUndo: document.querySelector("#maskUndo"),
  maskRedo: document.querySelector("#maskRedo"),
  maskClear: document.querySelector("#maskClear"),
  maskImport: document.querySelector("#maskImport"),
  maskExport: document.querySelector("#maskExport")
};

const statusBox = document.querySelector("#status");
const taskId = document.querySelector("#taskId");
const canvas = document.querySelector("#canvas");
const raw = document.querySelector("#raw");
const download = document.querySelector("#download");
const historyList = document.querySelector("#historyList");
const historyCount = document.querySelector("#historyCount");
const historyHead = document.querySelector(".history-head");
const historyRail = document.querySelector("#historyRail");
const historySearch = document.querySelector("#historySearch");
const historyDateSearch = document.querySelector("#historyDateSearch");
const referenceDropzone = document.querySelector("#referenceDropzone");
const referencePreview = document.querySelector("#referencePreview");
const referencePicker = document.querySelector("#referencePicker");
const referencePickerBackdrop = document.querySelector("#referencePickerBackdrop");
const referencePickerClose = document.querySelector("#referencePickerClose");
const referencePickerCancel = document.querySelector("#referencePickerCancel");
const referencePickerConfirm = document.querySelector("#referencePickerConfirm");
const referencePickerGallery = document.querySelector("#referencePickerGallery");
const referencePickerCount = document.querySelector("#referencePickerCount");
const referencePickerStatus = document.querySelector("#referencePickerStatus");
const referencePickerHistoryTab = document.querySelector("#referencePickerHistoryTab");
const referencePickerAssetTab = document.querySelector("#referencePickerAssetTab");
const referencePickerManageAssets = document.querySelector("#referencePickerManageAssets");
const referencePickerHistoryPanel = document.querySelector("#referencePickerHistoryPanel");
const referencePickerAssetPanel = document.querySelector("#referencePickerAssetPanel");
const referencePickerAssetCategory = document.querySelector("#referencePickerAssetCategory");
const referencePickerAssetSearch = document.querySelector("#referencePickerAssetSearch");
const referencePickerAssetSearchButton = document.querySelector("#referencePickerAssetSearchButton");
const referencePickerAssetGallery = document.querySelector("#referencePickerAssetGallery");
const navItems = document.querySelectorAll(".nav-item[data-view]");
const toolViews = document.querySelectorAll(".tool-view");
const homeToolButtons = document.querySelectorAll("#homeView [data-open-view]");
const homeRecentTools = document.querySelector("#homeRecentTools");
const homeCategoryButtons = document.querySelectorAll("[data-home-category]");
const homeCapabilityCards = document.querySelectorAll("[data-home-capability]");
const homeSectionButtons = document.querySelectorAll("[data-home-section]");
const projectConversationDock = document.querySelector("#projectConversationDock");
const projectConversationOpenButton = document.querySelector("#projectConversationOpen");
const projectConversationCloseButton = document.querySelector("#projectConversationClose");
const projectConversationMenuButton = document.querySelector("#projectConversationMenuButton");
const projectConversationMenu = document.querySelector("#projectConversationMenu");
const projectConversationHistoryButton = document.querySelector("#projectConversationHistoryButton");
const viewTitle = document.querySelector("#viewTitle");
const viewSubtitle = document.querySelector("#viewSubtitle");
const currentUser = document.querySelector("#currentUser");
const accountMenu = document.querySelector(".account-menu");
const logoutButton = document.querySelector("#logoutButton");
const chatMessages = document.querySelector("#chatMessages");
const chatForm = document.querySelector("#chatForm");
const chatInput = document.querySelector("#chatInput");
const chatName = document.querySelector("#chatName");
const chatStatus = document.querySelector("#chatStatus");
const chatRefresh = document.querySelector("#chatRefresh");
const chatImageButton = document.querySelector("#chatImageButton");
const chatSendButton = document.querySelector("#chatSendButton");
const chatImageFile = document.querySelector("#chatImageFile");
const chatImagePreview = document.querySelector("#chatImagePreview");
const chatNotify = document.querySelector("#chatNotify");
const chatNotifyBadge = document.querySelector("#chatNotifyBadge");
const chatDialog = document.querySelector("#chatDialog");
const chatDialogClose = document.querySelector("#chatDialogClose");
const privacyLock = document.querySelector("#privacyLock");
const privacyLockHint = document.querySelector("#privacyLockHint");
const privacyLockStatus = document.querySelector("#privacyLockStatus");
const characterDesign = {
  recordSelect: document.querySelector("#characterRecordSelect"),
  taskList: document.querySelector("#characterTaskList"),
  newTaskButton: document.querySelector("#characterNewTaskButton"),
  renameButton: document.querySelector("#characterRenameButton"),
  sourceText: document.querySelector("#characterSourceText"),
  sourceCount: document.querySelector("#characterSourceCount"),
  sourceImageDropzone: document.querySelector("#characterSourceImageDropzone"),
  sourceImageInput: document.querySelector("#characterSourceImageInput"),
  sourceImageButton: document.querySelector("#characterSourceImageButton"),
  sourceAssetButton: document.querySelector("#characterSourceAssetButton"),
  sourceImagePreview: document.querySelector("#characterSourceImagePreview"),
  sourceImageCount: document.querySelector("#characterSourceImageCount"),
  exampleButton: document.querySelector("#characterExampleButton"),
  analyzeButton: document.querySelector("#characterAnalyzeButton"),
  status: document.querySelector("#characterDesignStatus"),
  empty: document.querySelector("#characterDesignEmpty"),
  loading: document.querySelector("#characterDesignLoading"),
  result: document.querySelector("#characterDesignResult"),
  completeness: document.querySelector("#characterCompleteness"),
  name: document.querySelector("#characterName"),
  oneLine: document.querySelector("#characterOneLine"),
  model: document.querySelector("#characterModel"),
  dna: document.querySelector("#characterDna"),
  immutableCore: document.querySelector("#characterImmutableCore"),
  questionsSection: document.querySelector("#characterQuestionsSection"),
  questions: document.querySelector("#characterQuestions"),
  feedbackStatus: document.querySelector("#characterFeedbackStatus"),
  feedbackButton: document.querySelector("#characterFeedbackButton"),
  searchPlan: document.querySelector("#characterSearchPlan"),
  referenceSearchButton: document.querySelector("#characterReferenceSearchButton"),
  referenceStatus: document.querySelector("#characterReferenceStatus"),
  referenceCount: document.querySelector("#characterReferenceCount"),
  referenceLoading: document.querySelector("#characterReferenceLoading"),
  referenceGallery: document.querySelector("#characterReferenceGallery"),
  customReferenceDropzone: document.querySelector("#characterCustomReferenceDropzone"),
  customReferenceInput: document.querySelector("#characterCustomReferenceInput"),
  customReferenceButton: document.querySelector("#characterCustomReferenceButton"),
  generationAssetButton: document.querySelector("#characterGenerationAssetButton"),
  customReferencePreview: document.querySelector("#characterCustomReferencePreview"),
  directions: document.querySelector("#characterDirections"),
  generationStatus: document.querySelector("#characterGenerationStatus"),
  generationModelButtons: [...document.querySelectorAll("[data-character-generation-model]")],
  generateButton: document.querySelector("#characterGenerateButton")
};
const storyWorkflow = {
  recordSelect: document.querySelector("#storyWorkflowRecordSelect"),
  taskList: document.querySelector("#storyWorkflowTaskList"),
  newButton: document.querySelector("#storyWorkflowNewButton"),
  stages: document.querySelector("#storyWorkflowStages"),
  stageButtons: [...document.querySelectorAll("[data-story-stage]")],
  stageEyebrow: document.querySelector("#storyWorkflowStageEyebrow"),
  stageTitle: document.querySelector("#storyWorkflowStageTitle"),
  stageHint: document.querySelector("#storyWorkflowStageHint"),
  source: document.querySelector("#storyWorkflowSource"),
  sourceCount: document.querySelector("#storyWorkflowSourceCount"),
  platform: document.querySelector("#storyWorkflowPlatform"),
  feedback: document.querySelector("#storyWorkflowFeedback"),
  runButton: document.querySelector("#storyWorkflowRunButton"),
  status: document.querySelector("#storyWorkflowStatus"),
  empty: document.querySelector("#storyWorkflowEmpty"),
  loading: document.querySelector("#storyWorkflowLoading"),
  result: document.querySelector("#storyWorkflowResult"),
  resultContent: document.querySelector("#storyWorkflowResultContent"),
  directionField: document.querySelector(".story-workflow-direction-field"),
  directionSelect: document.querySelector("#storyWorkflowDirectionSelect"),
  visualAssetControls: document.querySelector("#storyWorkflowVisualAssetControls"),
  visualAssetButton: document.querySelector("#storyWorkflowVisualAssetButton"),
  visualAssetStatus: document.querySelector("#storyWorkflowVisualAssetStatus"),
  roughcutControls: document.querySelector("#storyWorkflowRoughcutControls"),
  roughcutImages: document.querySelector("#storyWorkflowRoughcutImages"),
  roughcutAssetButton: document.querySelector("#storyWorkflowRoughcutAssetButton"),
  roughcutSlotList: document.querySelector("#storyWorkflowRoughcutSlotList"),
  roughcutImageStatus: document.querySelector("#storyWorkflowRoughcutImageStatus"),
  roughcutAudio: document.querySelector("#storyWorkflowRoughcutAudio"),
  roughcutSubtitles: document.querySelector("#storyWorkflowRoughcutSubtitles"),
  roughcutRenderButton: document.querySelector("#storyWorkflowRoughcutRenderButton"),
  roughcutRenderStatus: document.querySelector("#storyWorkflowRoughcutRenderStatus"),
  approveButton: document.querySelector("#storyWorkflowApproveButton"),
  copyButton: document.querySelector("#storyWorkflowCopyButton")
};

const VIEW_LABELS = {
  agentWorkspaceView: ["绘猫猫 Agent", "AI 协作 / 对话 / 执行 / 确认"],
  chatView: ["飞鸽", "飞鸽 / 实时聊天"],
  scriptWorkbenchView: ["编剧工作台", "故事设定 / 分集大纲 / 剧本正文"],
  homeView: ["灵感", "创作入口 / 能力导航"],
  imageStudio: ["AI 生图", "图像处理 / AI 生图"],
  characterDesignView: ["角色设计", "提交文字与图片后，由 Sol High 拆解角色、Terra Medium 检索设计参考，再按四个方向分别生成设定图。"],
  assetLibraryView: ["资产库", "图像处理 / 分类资产 / 生产复用"],
  freeCanvasView: ["画布", "图片编辑 / 图层合成"],
  assetLibraryTrashView: ["回收站", "图像处理 / 资产库 / 30天恢复"],
  tripoView: ["Tripo 3D", "3D模型 / Tripo 3D"],
  threeDSoon: ["3D 工具", "3D模型 / 预留入口"],
  storyWorkflowView: ["漫剧工作流", "导演 / 分镜 / 视觉 / 粗剪 / 动态化 / 验收"],
  videoGenerationView: ["视频生成", "视频生成 / 文生视频 / 多媒体参考"],
  videoWorkflowView: ["生产中枢", "生产管理 / 检查点 / 审批 / 质检"],
  mandramaView: ["项目", "项目 / 剧本 / 分镜 / 制作"],
  requirementsView: ["需求管理工具", "生产管理 / 原文证据 / 美术交付"]
};

let history = [];
let historyTotal = 0;
let historyOffset = 0;
let historyRenderLimit = HISTORY_PAGE_SIZE;
let historyNavigationId = "";
let historyNavigationEpoch = 0;
let historyRailRenderLimit = HISTORY_PAGE_SIZE;
let railHistory = [];
let railHistoryTotal = 0;
let railHistoryOffset = 0;
let railHistoryLoaded = false;
let isInitialRailLoading = false;
let isLoadingMoreRail = false;
let isLoadingMoreHistory = false;
let references = [];
let referencePreviews = [];
let referenceSourceKeys = [];
let referenceDimensions = [];
let savedSeedreamGenerationReferences = null;
let seedreamLayerCap = FALLBACK_SEEDREAM_LAYER_CAP;
let seedreamOptions = seedream55OptionsFromPayload();
let seedreamReferenceSizeRead = null;
let seedreamLayerCapRead = null;
let seedreamComposerBeforeDecompose = null;
let maskImage = "";
let maskCanvasState = createMaskCanvasState();
let maskCanvasDrawing = false;
let maskCanvasLastPoint = null;
let maskCanvasSource = "";
let referencePickerItems = [];
let referencePickerVisibleCount = REFERENCE_LIBRARY_PAGE_SIZE;
let referencePickerHistoryOffset = 0;
let referencePickerHistoryTotal = 0;
let referencePickerHistoryError = "";
let isLoadingReferencePickerHistory = false;
let referencePickerRequestId = 0;
let referencePickerBottomScrollAttempts = 0;
let referenceInteractionEpoch = 0;
let referencePickerInitialItems = [];
let referencePickerDraftItems = [];
let referencePickerActiveTab = "history";
let referencePickerAssetItems = [];
let referencePickerAssetCategories = [];
let referencePickerAssetError = "";
let isLoadingReferencePickerAssets = false;
let referencePickerAssetRequestId = 0;
const referencePickerObjectUrls = new Set();
let imageStudioAssetSelections = [];
let activeHistoryId = null;
let selectedRatio = "1:1";
let selectedCount = 1;
let activeViewId = "homeView";
let uiPreferences={locale:'zh-CN',revision:0};
const interfaceText=(value,params)=>window.HmmI18n?.t(value,params)||String(value);
function bindInterfaceText(node,key,params){if(!node)return;return window.HmmI18n?.bindText(node,key,params)||(node.textContent=String(key));}
function setupInterfaceLanguage(){
  const select=document.querySelector('#interfaceLanguage'),status=document.querySelector('#interfaceLanguageStatus');
  const bindSelector=(selector)=>document.querySelectorAll(selector).forEach(node=>{const source=[...node.childNodes].find(n=>n.nodeType===3&&n.nodeValue.trim())?.nodeValue.trim();if(source&&window.HmmI18n?.messages[source])bindInterfaceText(node,source);});
  bindSelector('.sidebar .nav-item,.sidebar .nav-title,.account-summary-copy small,.account-profile-copy strong,.account-profile-copy small,.account-status,.account-fact-list small,.account-fact-list strong,#teamsWorkspaceButton,#developerConsoleButton,#logoutButton,#interfaceLanguageLabel');
  const menu=document.querySelector('.account-menu-trigger');if(menu)window.HmmI18n?.bindAttribute(menu,'aria-label','打开账号菜单');
  select?.addEventListener('change',async()=>{
    const requested=select.value;select.disabled=true;status.textContent='';
    try{const response=await fetch('/api/preferences/ui',{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({locale:requested,expectedRevision:uiPreferences.revision})}),data=await response.json();
      if(!response.ok){if(response.status===409){const fresh=await getJson('/api/preferences/ui');uiPreferences=fresh.preferences;window.HmmI18n?.setLocale(uiPreferences.locale);}throw Error(response.status===409?'语言设置已在其他页面更新，请刷新后重试':'语言设置未保存，请重试');}
      uiPreferences=data.preferences;window.HmmI18n?.setLocale(uiPreferences.locale);bindInterfaceText(status,'语言设置已保存');
    }catch(error){bindInterfaceText(status,window.HmmI18n?.messages[error.message]?error.message:'语言设置未保存，请重试');}
    finally{select.value=uiPreferences.locale;select.disabled=false;}
  });
}
let projectConversationAvailable = false;
let projectConversationOpen = false;
let currentMandramaWorkspaceContext = {
  projectActive: false,
  projectId: "",
  projectVersion: "",
  projectName: ""
};
let viewScrollPositions = readViewScrollPositions();
let chatEvents = null;
let chatLoaded = false;
let pendingChatImage = "";
let topLoadWheelCount = 0;
let appInitialized = false;
let agentWorkspaceController = null;
let projectScopeReady = Promise.resolve();
let projectAgentReady = Promise.resolve();
let projectNavigationReady = Promise.resolve();
let lastChatMessageId = "";
let renderedChatSignature = "";
let hasRenderedChatMessages = false;
let chatShouldFollowLatest = true;
let pendingSyncTimer = 0;
let historyLiveSyncTimer = 0;
let historyRailRefreshTimer = 0;
let isRefreshingHistoryRail = false;
let lastHistoryRailRefreshAt = 0;
let lastHistoryRailErrorRefreshAt = 0;
let isSyncingPendingHistory = false;
let isSyncingLatestHistory = false;
let historyNewRecordsButton = null;
let lastHistoryUserScrollAt = 0;
let pendingHistoryRender = null;
let pendingHistoryRenderTimer = 0;
let pendingNoReferenceConfirmation = null;
let latestCharacterDesignAnalysis = null;
let latestCharacterReferenceResult = null;
const selectedCharacterReferenceIds = new Set();
let characterSourceImages = [];
let characterCustomReferenceImages = [];
let characterSourceAssetSelections = [];
let characterGenerationAssetSelections = [];
let characterDesignRecords = [];
let activeCharacterDesignRecord = null;
let characterGenerationModel = DEFAULT_GENERATION_MODEL;
let storyWorkflowRecords = [];
let activeStoryWorkflowRecord = null;
let activeStoryWorkflowStage = "story";
let storyWorkflowRecordsLoaded = false;
let storyVisualAssetSelections = [];
let storyRoughcutAssetSelections = [];
let storyRoughcutAudioAsset = null;
let storyRoughcutSlots = [];
let requirementImageHandoffPrompt = "";
const activeResultPolls = new Set();
const resultImageRefreshTracker = createResultImageRefreshTracker({ maxAttempts: 1 });
let historyCacheStore = null;
let authenticatedAccount = "";
let authRequest = null;
let authSessionPromise = Promise.resolve(null);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) chatPoller.pause();
  else chatPoller.start();
  if (document.hidden) {
    lockPrivacy("页面已切到后台，内容已自动隐藏。");
  } else {
    unlockPrivacy();
    requestLatestHistorySync();
  }
});
setupPrivacyLock();
window.addEventListener("blur", () => lockPrivacy("窗口已失焦，内容已自动隐藏。"));
window.addEventListener("focus", () => {
  unlockPrivacy();
  requestLatestHistorySync();
});
window.addEventListener("pageshow", () => {
  unlockPrivacy();
  requestLatestHistorySync();
});
function setupAuthControls() {
  refreshAuthSession();
  const openTeams=teamId=>{if(accountMenu)accountMenu.open=false;return openTeamsWorkspace({teamId,openProject:async projectId=>{switchView('mandramaView',{projectId});await projectNavigationReady;},openAssets:async projectId=>switchView('assetLibraryView',{assetProjectId:projectId})});};
  document.querySelector('#teamsWorkspaceButton')?.addEventListener('click',()=>openTeams(''));
  document.querySelector('#developerConsoleButton')?.addEventListener('click',()=>{accountMenu?.removeAttribute('open');void openDeveloperConsole();});
  window.addEventListener('teams-workspace-open',event=>openTeams(event.detail?.teamId||''));
  document.querySelector("#retryAuthSession")?.addEventListener("click", async () => {
    const session = await refreshAuthSession();
    if (session) initHistory().catch(error => setStatus(`历史记录加载失败：${error.message}`, true));
  });

  logoutButton?.addEventListener("click", async () => {
    logoutButton.disabled = true;
    try {
      await postJson("/api/auth/logout", {});
    } finally {
      await historyCacheStore?.clear();
      window.location.assign("/login?stay=1");
    }
  });
}

function refreshAuthSession() {
  if (authRequest) return authRequest;
  const banner = document.querySelector("#authConnectionStatus");
  const retry = document.querySelector("#retryAuthSession");
  if (retry) retry.disabled = true;
  const bootstrappedAuth = consumeBootstrappedAuthSession();
  authRequest = (bootstrappedAuth ? bootstrappedAuth.then(session => session || getJson("/api/auth/session")) : getJson("/api/auth/session"))
    .then((session) => {
      if (!session.user?.username) {
        throw new Error("登录状态响应不完整，请重试连接。");
      }
      if (authenticatedAccount && authenticatedAccount !== session.user.username) {
        window.location.reload();
        return null;
      }
      authenticatedAccount = session.user.username;
      uiPreferences=session.uiPreferences||{locale:'zh-CN',revision:0};window.HmmI18n?.setLocale(uiPreferences.locale);
      const languageSelect=document.querySelector('#interfaceLanguage');if(languageSelect){languageSelect.value=uiPreferences.locale;languageSelect.disabled=!window.HmmI18n;}
      if (currentUser && session.user?.username) {
        currentUser.textContent = session.user.username;
      }
      setRequirementAdminAccess(session.user?.role === "admin");
      historyCacheStore = createHistoryCacheStore({
        accountId: authenticatedAccount,
        schemaVersion: 1,
        permissionVersion: `${session.user?.role || "member"}-v1`
      });
      if (banner) banner.hidden = true;
      chatPoller.start();
      return session;
    })
    .catch((error) => {
      authenticatedAccount = "";
      historyCacheStore = null;
      chatPoller.stop();
      setRequirementAdminAccess(false);
      if (isAuthenticationFailure(error)) {
        window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      } else if (banner) {
        banner.hidden = false;
        banner.querySelector("span").textContent = "暂时无法确认登录状态，当前页面已保留。请检查网络后重试。";
      }
      return null;
    }).finally(() => {
      authRequest = null;
      if (retry) retry.disabled = false;
    });
  authSessionPromise = authRequest;
  return authRequest;
}

function closeAccountMenuOnOutsideClick(event) {
  if (!accountMenu?.open) return;
  const target = event.target;
  if (target instanceof Node && accountMenu.contains(target)) return;
  accountMenu.open = false;
}

document.addEventListener("click", closeAccountMenuOnOutsideClick);

async function prepareRequirementImageHandoff({ prompt, referenceAssets = [], record } = {}) {
  requirementImageHandoffPrompt = String(prompt || "").trim();
  if (!requirementImageHandoffPrompt) throw new Error("当前工作项没有可用的生图提示词");

  if (isSeedream55(form.model.value)) seedreamOptions = seedream55OptionsFromPayload({}, seedreamLayerCap);
  form.prompt.value = requirementImageHandoffPrompt;
  form.prompt.dispatchEvent(new Event("input", { bubbles: true }));
  switchView("imageStudio");

  for (const reference of references) releaseUnusedReferenceAsset(reference);
  references = [];
  referencePreviews = [];
  referenceSourceKeys = [];
  referenceDimensions = [];
  imageStudioAssetSelections = [];
  renderReferencePreview();

  if (!referenceAssets.length) {
    setStatus(`已从“${record?.title || "需求项目"}”载入当前工作项，可直接调整后生成。`);
    form.prompt.focus();
    return;
  }

  setStatus(`正在载入 ${referenceAssets.length} 张需求参考图…`);
  const prepared = await Promise.allSettled(referenceAssets.map(async (asset) => {
    const response = await fetch(asset.url, {
      credentials: "same-origin",
      cache: "no-store"
    });
    if (!response.ok) throw new Error(`${asset.originalName || "参考图"}读取失败`);
    const blob = await response.blob();
    return new File([blob], asset.originalName || "requirement-reference", {
      type: blob.type || asset.mime || "image/jpeg"
    });
  }));
  const files = prepared.filter((item) => item.status === "fulfilled").map((item) => item.value);
  if (files.length) await addReferenceFiles(files);
  const failed = prepared.length - files.length;
  setStatus(failed
    ? `需求提示词已载入，参考图添加 ${files.length} 张、失败 ${failed} 张。`
    : `需求提示词与 ${files.length} 张参考图已载入，可以直接生成。`,
  failed > 0 && files.length === 0);
  form.prompt.focus();
}

async function openMandramaAgent({ prompt = "", projectId = "", autoStart = false } = {}) {
  setProjectConversationOpen(true);
  const text = String(prompt || "").trim();
  if (!text || !agentWorkspaceController) return false;
  if (autoStart) {
    return agentWorkspaceController.start(text, {
      projectId: String(projectId || ""),
      projectVersion: "current"
    });
  }
  agentWorkspaceController.prefill(text, {
    projectId: String(projectId || ""),
    projectVersion: "current"
  });
  return true;
}

async function prepareMandramaImageGeneration(options = {}) {
  const style = String(options.style || "").trim();
  const basePrompt = String(options.prompt || "").trim();
  const prompt = style && style !== "跟随项目美术DNA" ? `${basePrompt}\n画面风格：${style}` : basePrompt;
  if (!prompt) throw new Error("当前资产节点没有可用的生图提示词");
  const model = availableGenerationModel(options.model || form.model.value || DEFAULT_GENERATION_MODEL);
  const ratio = String(options.ratio || "1:1");
  const resolution = String(options.resolution || "2K");
  const outputCount = Math.max(1, Math.min(4, Number(options.count) || 1));
  const assetProjectId = String(options.assetProjectId || "").trim();
  if (!assetProjectId) throw new Error("当前漫剧还没有可用的资产库项目");

  form.prompt.value = prompt;
  form.prompt.dispatchEvent(new Event("input", { bubbles: true }));
  form.model.value = model;
  if (isSeedream55(model)) seedreamOptions = seedream55OptionsFromPayload({}, seedreamLayerCap);
  selectedRatio = ratio;
  selectedCount = outputCount;
  form.resolution.value = resolution;
  form.optimizePrompt.checked = options.optimizePrompt !== false;

  for (const reference of references) releaseUnusedReferenceAsset(reference);
  references = [];
  referencePreviews = [];
  referenceSourceKeys = [];
  referenceDimensions = [];
  imageStudioAssetSelections = [];
  const referenceAssets = (Array.isArray(options.references) ? options.references : [])
    .map((asset) => ({
      ...asset,
      referenceUrl: asset?.referenceUrl || asset?.imageUrl || asset?.url || "",
      thumbnailUrl: asset?.thumbnailUrl || asset?.previewUrl || ""
    }))
    .filter((asset) => asset.id && asset.referenceUrl);
  if (referenceAssets.length) applyImageStudioAssetSelection(referenceAssets);
  else renderReferencePreview();
  updateModelControls();
  updateSizeControls();

  const result = await generate({
    awaitCompletion: true,
    assetProjectId,
    assetKind: String(options.kind || "other"),
    assetName: String(options.name || options.node?.label || "AI 生成资产")
  });
  if (!result?.submitted) throw new Error(result?.message || "生图任务没有提交");
  if (!result.assets?.length) throw new Error("生成已结束，但没有取得可绑定的图片资产");
  return {
    assets: result.assets,
    generation: {
      model: form.model.value,
      style: style || "跟随项目美术DNA",
      ratio: selectedRatio,
      resolution: form.resolution.value,
      count: selectedCount,
      optimizePrompt: form.optimizePrompt.checked
    }
  };
}

function addImageStudioAssets(assets) {
  const available = Math.max(0, currentReferenceLimit() - references.length);
  const merged = mergeAssetSelections(imageStudioAssetSelections, assets, {
    max: imageStudioAssetSelections.length + available
  });
  applyImageStudioAssetSelection(merged.items);
  setStatus(
    merged.rejected.length
      ? `参考图最多 ${currentReferenceLimit()} 张，超出部分未加入。`
      : `已从资产库加入 ${merged.added.length} 张参考图。`,
    merged.rejected.length > 0
  );
}

function applyImageStudioAssetSelection(assets) {
  const previousAssetUrls = new Set(imageStudioAssetSelections.map((asset) => asset.referenceUrl));
  const retained = references.map((reference, index) => ({
    reference,
    preview: referencePreviews[index],
    sourceKey: referenceSourceKeys[index],
    size: referenceDimensions[index]
  })).filter((item) => !previousAssetUrls.has(item.reference));
  const maxAssets = Math.max(0, currentReferenceLimit() - retained.length);
  imageStudioAssetSelections = (Array.isArray(assets) ? assets : [])
    .filter((asset) => asset?.referenceUrl)
    .slice(0, maxAssets);
  const selected = imageStudioAssetSelections.map((asset) => ({
    reference: asset.referenceUrl,
    preview: asset.thumbnailUrl || asset.referenceUrl,
    sourceKey: asset.referenceUrl,
    size: normalizeReferenceSize({ width: asset.width, height: asset.height })
  }));
  const next = [...retained, ...selected];
  references = next.map((item) => item.reference);
  referencePreviews = next.map((item) => item.preview || item.reference);
  referenceSourceKeys = next.map((item) => item.sourceKey || item.reference);
  referenceDimensions = next.map((item) => normalizeReferenceSize(item.size));
  referenceInteractionEpoch += 1;
  renderReferencePreview();
  setStatus(`已应用 ${imageStudioAssetSelections.length} 张资产库参考；可用箭头调整图一与比例基准。`);
}

async function openCharacterSourceAssetPicker() {
  const max = Math.max(0, CHARACTER_SOURCE_IMAGE_LIMIT - characterSourceImages.filter((item) => !item.assetId).length);
  if (!max) {
    setCharacterDesignStatus("角色视觉资料已经达到 4 张上限。", true);
    return;
  }
  await openAssetLibraryPicker({
    context: "character-source",
    max,
    existing: characterSourceAssetSelections,
    allowedKinds: ["character", "prop", "scene", "other"],
    title: "选择角色视觉资料",
    onConfirm: ({ merged }) => applyCharacterSourceAssetSelection(merged)
  });
}

function addCharacterSourceAssets(assets) {
  const available = Math.max(0, CHARACTER_SOURCE_IMAGE_LIMIT - characterSourceImages.length);
  const merged = mergeAssetSelections(characterSourceAssetSelections, assets, {
    max: characterSourceAssetSelections.length + available
  });
  applyCharacterSourceAssetSelection(merged.items);
  setCharacterDesignStatus(`已从资产库加入 ${merged.added.length} 张视觉资料。`, merged.rejected.length > 0);
}

function applyCharacterSourceAssetSelection(assets) {
  const localImages = characterSourceImages.filter((item) => !item.assetId);
  const maxAssets = Math.max(0, CHARACTER_SOURCE_IMAGE_LIMIT - localImages.length);
  characterSourceAssetSelections = (Array.isArray(assets) ? assets : []).slice(0, maxAssets);
  characterSourceImages = [
    ...localImages,
    ...characterSourceAssetSelections.map((asset) => ({
      id: `asset-source-${asset.id}`,
      assetId: asset.id,
      name: asset.name || "资产库视觉资料",
      dataUrl: asset.referenceUrl,
      previewUrl: asset.previewUrl || asset.thumbnailUrl || ""
    }))
  ];
  renderCharacterSourceImages();
  setCharacterDesignStatus(`已应用 ${characterSourceAssetSelections.length} 张资产库视觉资料。`);
}

async function openCharacterGenerationAssetPicker() {
  const usedByWeb = selectedCharacterReferenceIds.size;
  const localCount = characterCustomReferenceImages.filter((item) => !item.assetId).length;
  const max = Math.max(0, 4 - usedByWeb - localCount);
  if (!max) {
    setCharacterDesignStatus("角色四方向参考已经达到 4 张上限。", true);
    return;
  }
  await openAssetLibraryPicker({
    context: "character-generation",
    max,
    existing: characterGenerationAssetSelections,
    allowedKinds: ["character", "prop", "other"],
    title: "选择角色四方向生图参考",
    onConfirm: async ({ merged }) => {
      applyCharacterGenerationAssetSelection(merged);
      await persistCharacterRecordState();
    }
  });
}

function addCharacterGenerationAssets(assets) {
  const available = Math.max(0, 4 - selectedCharacterReferenceIds.size - characterCustomReferenceImages.length);
  const merged = mergeAssetSelections(characterGenerationAssetSelections, assets, {
    max: characterGenerationAssetSelections.length + available
  });
  applyCharacterGenerationAssetSelection(merged.items);
  setCharacterDesignStatus(`已从资产库加入 ${merged.added.length} 张四方向参考。`, merged.rejected.length > 0);
}

function applyCharacterGenerationAssetSelection(assets) {
  const localImages = characterCustomReferenceImages.filter((item) => !item.assetId);
  const maxAssets = Math.max(0, 4 - selectedCharacterReferenceIds.size - localImages.length);
  characterGenerationAssetSelections = (Array.isArray(assets) ? assets : []).slice(0, maxAssets);
  characterCustomReferenceImages = [
    ...localImages,
    ...characterGenerationAssetSelections.map((asset) => ({
      id: `asset-generation-${asset.id}`,
      assetId: asset.id,
      name: asset.name || "资产库参考",
      dataUrl: asset.referenceUrl,
      previewUrl: asset.previewUrl || asset.thumbnailUrl || ""
    }))
  ];
  renderCharacterCustomReferences();
  updateCharacterGenerationState();
  setCharacterDesignStatus(`已应用 ${characterGenerationAssetSelections.length} 张资产库四方向参考。`);
}

async function openStoryVisualAssetPicker() {
  await openAssetLibraryPicker({
    context: "story-visual",
    max: 4,
    existing: storyVisualAssetSelections,
    title: "选择漫剧视觉参考",
    onConfirm: ({ merged }) => {
      storyVisualAssetSelections = merged.slice(0, 4);
      renderStoryAssetSelectionStatus();
    }
  });
}

async function openStoryRoughcutAssetPicker() {
  const expected = activeStoryWorkflowRecord?.outputs?.roughcut?.shots?.length || 0;
  const localCount = storyRoughcutSlots.filter((slot) => slot.type === "local").length;
  const imageMax = Math.max(0, expected - localCount);
  const max = imageMax + 1;
  if (!expected) {
    setStoryWorkflowStatus("请先生成静态粗剪时间轴。", true);
    return;
  }
  await openAssetLibraryPicker({
    context: "story-roughcut",
    max,
    existing: [...storyRoughcutAssetSelections.slice(0, imageMax), storyRoughcutAudioAsset].filter(Boolean),
    title: "选择剩余关键帧和一条临时音频",
    expectedImageCount: imageMax,
    expectedCount: expected,
    localCount,
    onConfirm: ({ merged }) => {
      const imageAssets = merged.filter((asset) => (asset.mediaType || "image") === "image").slice(0, imageMax);
      storyRoughcutAudioAsset = merged.find((asset) => asset.mediaType === "audio") || null;
      replaceStoryRoughcutSlotType("asset", imageAssets.map(storyRoughcutAssetSlot));
      updateStoryRoughcutInputs();
    }
  });
}

function handleAssetLibraryUse(event) {
  const context = event.detail?.context;
  const assets = event.detail?.assets || [];
  if (context === "image-studio") addImageStudioAssets(assets);
  else if (context === "character-source") addCharacterSourceAssets(assets);
  else if (context === "character-generation") {
    addCharacterGenerationAssets(assets);
    if (activeCharacterRecord) {
      void persistCharacterRecordState().catch((error) => {
        setCharacterDesignStatus(error.message || "角色参考保存失败，请重试。", true);
      });
    }
  }
  else if (context === "story-visual") {
    storyVisualAssetSelections = mergeAssetSelections(storyVisualAssetSelections, assets, { max: 4 }).items;
    renderStoryAssetSelectionStatus();
  } else if (context === "story-roughcut") {
    const expected = activeStoryWorkflowRecord?.outputs?.roughcut?.shots?.length || 0;
    const localCount = storyRoughcutSlots.filter((slot) => slot.type === "local").length;
    const imageMax = Math.max(0, expected - localCount);
    const merged = mergeAssetSelections(
      [...storyRoughcutAssetSelections, storyRoughcutAudioAsset].filter(Boolean),
      assets,
      {
        max: imageMax + 1
      }
    ).items;
    storyRoughcutAudioAsset = merged.find((asset) => asset.mediaType === "audio") || null;
    replaceStoryRoughcutSlotType("asset", merged.filter((asset) => (
      (asset.mediaType || "image") === "image"
    )).slice(0, imageMax).map(storyRoughcutAssetSlot));
    updateStoryRoughcutInputs();
  }
}

function renderStoryAssetSelectionStatus() {
  if (storyWorkflow.visualAssetStatus) {
    storyWorkflow.visualAssetStatus.textContent = `${storyVisualAssetSelections.length} / 4 张`;
  }
}

function normalizeSidebarNavigation() {
  const sidebar = document.querySelector(".sidebar-nav");
  if (!sidebar) return;

  const primaryVideoGroup = sidebar
    .querySelector('.nav-item[data-view="videoGenerationView"]')
    ?.closest(".nav-group");
  if (primaryVideoGroup) {
    sidebar
      .querySelectorAll('.nav-group:not(.admin-only) .nav-item[data-view="videoWorkflowView"]')
      .forEach((item) => {
        const legacyGroup = item.closest(".nav-group");
        if (legacyGroup && legacyGroup !== primaryVideoGroup) legacyGroup.remove();
      });
  }

  const seenViews = new Set();
  sidebar.querySelectorAll(".nav-item[data-view]").forEach((item) => {
    const viewId = item.dataset.view;
    if (!viewId || !seenViews.has(viewId)) {
      if (viewId) seenViews.add(viewId);
      return;
    }
    item.remove();
  });

  const trashTrigger = sidebar.querySelector("#assetLibraryTrashNavTrigger");
  if (trashTrigger) {
    trashTrigger.hidden = true;
    trashTrigger.setAttribute("aria-hidden", "true");
    trashTrigger.tabIndex = -1;
    trashTrigger.style.setProperty("display", "none", "important");
  }
}

function showCreativeWorkspaceLoadFailure(error) {
  console.error("Creative workspace loading failed", error);
  const container = document.querySelector("#homeView");
  if (!container) return;
  const shell = document.createElement("div");
  shell.className = "creative-workspace cw-home cw-embedded cw-home-load-failure";
  shell.innerHTML = '<main class="cw-home-main"><section class="cw-home-hero"><h1>首页暂时没有加载完成</h1><div class="cw-inline-error" role="alert"><span>请检查网络后重试，项目和画布内容不会丢失。</span></div></section></main>';
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "cw-load-retry";
  retry.textContent = "重新加载";
  retry.addEventListener("click", () => window.location.reload());
  shell.querySelector(".cw-inline-error")?.append(retry);
  container.replaceChildren(shell);
}

async function startApp() {
  if (appInitialized) return;
  appInitialized = true;
  normalizeSidebarNavigation();
  setupInterfaceLanguage();
  document.body.classList.remove("privacy-locked");
  privacyLock?.setAttribute("hidden", "");
  setupAuthControls();
  window.addEventListener("create-free-canvas", event => {
    const { complete, additionalAssets, teamId, assetProjectName, ...input } = event.detail || {};
    if (typeof complete !== "function") return;
    event.preventDefault();
    const originView = activeViewId;
    const originUrl = location.href;
    const assetProjectId = input.assetProjectId;
    const pending = additionalAssets ? addAssetsToExistingFreeCanvas({
      assetProjectId, teamId, loadAssets: () => additionalAssets
    }) : createFreeCanvas(input, scopedFreeCanvasRequest(teamId));
    void pending.then(snapshot => {
      if (snapshot && activeViewId === originView && location.href === originUrl) {
        openFreeCanvasProject(snapshot.project.id, snapshot, { assetProjectId, assetProjectName, teamId });
      }
      complete();
    }, complete);
  });
  window.addEventListener("open-free-canvas-list", event => {
    const { assetProjectId, assetProjectName, teamId } = event.detail || {};
    if (activeViewId === "assetLibraryView" && assetProjectId) {
      switchView("freeCanvasView", { assetProjectId, assetProjectName, teamId });
    }
  });
  window.addEventListener("popstate", () => {
    const query = new URLSearchParams(location.search);
    const view = query.get("view") || "homeView";
    if (view === "freeCanvasView" || activeViewId === "freeCanvasView") {
      switchView(view, {
        fromHistory: true, projectId: query.get("projectId"),
        assetProjectId: query.get("assetProjectId"), teamId: query.get("teamId")
      });
    }
  });
  initMandrama({
    container: document.querySelector("#projectProductionHost"),
    openAssetLibrary: () => {
      switchView("assetLibraryView");
      showAssetLibrary().catch((error) => console.error("Asset library loading failed", error));
    },
    openAssetLibraryPicker,
    uploadAssetFiles,
    prepareImageGeneration: prepareMandramaImageGeneration,
    openAgent: openMandramaAgent,
    onWorkspaceContextChange: setProjectConversationContext
  });
  agentWorkspaceController = initAgentWorkspace({
    container: document.querySelector("#projectConversationHost"),
    activityBadge: document.querySelector("#agentActivityBadge"),
    embedded: true,
    onCanvasImage: (asset, projectId) => insertAgentCanvasImage(asset, projectId),
    canInsertCanvasImage: projectId => activeViewId === "freeCanvasView"
      && projectId === currentMandramaWorkspaceContext.projectId && Boolean(freeCanvasMount?.insertAgentImage),
    draftOwner: authenticatedAccount,
    resolveDraftOwner: async () => (await refreshAuthSession())?.user?.username || ""
  });
  projectScopeReady = Promise.resolve(agentWorkspaceController?.setProjectScope(currentMandramaWorkspaceContext));
  void import("./creative-workspace.js?v=20261202-jimeng-canvas-v1").then(({ mountCreativeWorkspace, createHomeProjectLauncher }) => {
    const request = async (url, options = {}) => {
      const response = await fetch(url, {
        ...options, credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        ...(options.body ? { body: JSON.stringify(options.body) } : {})
      });
      try { return await readResponse(response); }
      catch (error) { error.status = response.status; throw error; }
    };
    const enterProject = async (projectId, { snapshot } = {}) => {
      switchView("freeCanvasView", { projectId, canvasSnapshot: snapshot });
      const loaded = await projectNavigationReady;
      await projectScopeReady;
      await projectAgentReady;
      if (!loaded || activeViewId !== "freeCanvasView" || currentMandramaWorkspaceContext.projectId !== projectId) {
        throw new Error("画布或 Agent 对话尚未打开，请重试。输入内容已保留。");
      }
    };
    let storage;
    try { storage = window.sessionStorage; } catch { /* Optional retry persistence. */ }
    const launcher = createHomeProjectLauncher({
      request, enterProject, storage,
      enterScriptProject: projectId => switchView("scriptWorkbenchView", { projectId }),
      prepareTask: async ({ projectId, intent, content, generationPreference, skillOptions = {}, attachmentAssets = [], attachmentAssetIds = [] }) => {
        if (currentMandramaWorkspaceContext.projectId !== projectId) throw new Error("项目已经切换，请在目标项目中继续。");
        let assets = attachmentAssets;
        if (intent === "assets") {
          const result = await openAssetLibraryPicker({ context: "mandrama", title: "引用项目素材", max: 8, projectId });
          assets = result?.merged || result?.selected || result?.assets || attachmentAssets;
        }
        if (currentMandramaWorkspaceContext.projectId !== projectId) throw new Error("项目已经切换，素材未写入其他项目。");
        const prompts = { image: "请帮我创作一张图片：", video: "请帮我创作一段视频：", character: "请帮我设计角色：", story: "请帮我创作故事与分镜：", assets: "请参考这些素材：" };
        agentWorkspaceController?.prefill(content || prompts[intent] || "", {
          projectId, projectVersion: "current", generationPreference, ...skillOptions,
          attachmentAssets: assets,
          attachmentAssetIds: [...new Set([...attachmentAssetIds, ...assets.map(item => item.id).filter(Boolean)])]
        });
      },
      sendMessage: (content, options) => agentWorkspaceController?.start(content, options),
      uploadFiles: async (files, projectId) => {
        const payload = await request(
          "/api/mandrama/projects/" + encodeURIComponent(projectId) + "/asset-project",
          { method: "POST", body: {} }
        );
        if (!payload.project?.id) throw new Error("没有取得原项目的资产库。");
        return uploadAssetFiles(files, { projectId: payload.project.id });
      }
    });
    mountCreativeWorkspace(document.querySelector("#homeView"), {
      pickSkill: selected => chooseAgentSkill({selected, request:(url, options = {}) => request(url, {...options, ...(options.body ? {body:JSON.parse(options.body)} : {})})}),
      onNavigate: switchView,
      loadProjects: () => request("/api/creative/projects?surface=pixel-canvas"),
      onOpenProject: projectId => enterProject(projectId),
      onStartCreation: async (input) => {
        if (input.intent === "script" && input.blank) {
          switchView("scriptWorkbenchView");
          return { accepted: true };
        }
        return launcher.start(input);
      },
      pickAssets: async () => {
        const result = await openAssetLibraryPicker({ context: "image-studio", title: "引用创作素材", max: 8, allowedMediaTypes: ["image"] });
        return result?.merged || result?.selected || result?.assets || [];
      }
    });
  }).catch(showCreativeWorkspaceLoadFailure);
  setupInteractionMotion();
  ensureHistoryNewRecordsButton();

  const storedModel = migrateStoredGenerationModel(localStorage);
  form.model.value = availableGenerationModel(storedModel || form.model.value);
  try {
    localStorage.setItem(GENERATION_MODEL_STORAGE_KEY, form.model.value);
  } catch {
    // Model persistence is optional.
  }
  form.generate.addEventListener("click", generate);
  initializeGenerationModelPicker();
  setupSeedream55Controls();
  form.model.addEventListener("change", () => {
    if (!isSeedream55(form.model.value) && savedSeedreamGenerationReferences) {
      restoreSeedreamGenerationReferences();
      seedreamOptions.mode = "generate";
    }
    updateModelControls();
    renderReferencePreview();
    try {
      localStorage.setItem(GENERATION_MODEL_STORAGE_KEY, normalizeGenerationModel(form.model.value));
    } catch {
      // Model persistence is optional.
    }
  });
  form.sizeTrigger.addEventListener("click", () => toggleSizePopover());
  setupFixedSizeControls();
  form.countOptions.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-value]");
  if (!button) return;
  selectedCount = Number(button.dataset.value);
  updateSizeControls();
  });
  form.addReference.addEventListener("click", openReferencePicker);
  form.referenceFile.addEventListener("change", async () => {
  const files = [...form.referenceFile.files];
  try {
    if (!files.length) {
      setStatus("未选择参考图。");
      return;
    }
    if (referencePicker && !referencePicker.hidden) {
      addReferenceFilesToPickerDraft(files);
    } else {
      await addReferenceFiles(files);
    }
  } catch (error) {
    setStatus(`参考图处理失败：${error?.message || "请重新选择图片"}`, true);
  } finally {
    form.referenceFile.value = "";
  }
  });
  form.maskEdit?.addEventListener("change", updateMaskEditControls);
  form.maskImport?.addEventListener("click", () => form.maskFile?.click());
  form.maskFile?.addEventListener("change", async () => {
    const [file] = [...(form.maskFile.files || [])];
    try {
      if (file) await importMaskCanvasFile(file);
    } catch (error) {
      setStatus(error?.message || "遮罩处理失败，请重新选择透明 PNG。", true);
    } finally {
      form.maskFile.value = "";
    }
  });
  form.maskDrawTool?.addEventListener("click", () => selectMaskCanvasTool("redraw"));
  form.maskProtectTool?.addEventListener("click", () => selectMaskCanvasTool("protect"));
  form.maskBrushSize?.addEventListener("input", () => setMaskCanvasBrushSize(maskCanvasState, form.maskBrushSize.value));
  form.maskZoom?.addEventListener("input", updateMaskCanvasZoom);
  form.maskUndo?.addEventListener("click", () => restoreMaskCanvasHistory("undo"));
  form.maskRedo?.addEventListener("click", () => restoreMaskCanvasHistory("redo"));
  form.maskClear?.addEventListener("click", clearMaskCanvas);
  form.maskExport?.addEventListener("click", downloadMaskCanvas);
  form.maskCanvas?.addEventListener("pointerdown", beginMaskCanvasStroke);
  form.maskCanvas?.addEventListener("pointermove", continueMaskCanvasStroke);
  form.maskCanvas?.addEventListener("pointerup", finishMaskCanvasStroke);
  form.maskCanvas?.addEventListener("pointercancel", cancelMaskCanvasStroke);
  observeImageComposerClearance();
  referencePickerBackdrop?.addEventListener("click", closeReferencePicker);
  referencePickerClose?.addEventListener("click", closeReferencePicker);
  referencePickerCancel?.addEventListener("click", closeReferencePicker);
  referencePickerConfirm?.addEventListener("click", addSelectedReferencePickerItems);
  referencePickerGallery?.addEventListener("scroll", handleReferencePickerGalleryScroll, { passive: true });
  referencePickerGallery?.addEventListener("wheel", handleReferencePickerGalleryWheel, { passive: true });
  referencePickerHistoryTab?.addEventListener("click", () => setReferencePickerTab("history"));
  referencePickerAssetTab?.addEventListener("click", () => setReferencePickerTab("assets"));
  referencePickerManageAssets?.addEventListener("click", () => {
  closeReferencePicker();
  switchView("assetLibraryView");
  showAssetLibrary();
  });
  referencePickerAssetCategory?.addEventListener("change", loadReferencePickerAssets);
  referencePickerAssetSearchButton?.addEventListener("click", loadReferencePickerAssets);
  referencePickerAssetSearch?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    void loadReferencePickerAssets();
  }
  });
  document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && referencePicker && !referencePicker.hidden) closeReferencePicker();
  });
  document.addEventListener("paste", handlePaste);
  referenceDropzone.addEventListener("dragover", (event) => {
  event.preventDefault();
  referenceDropzone.classList.add("dragging");
  });
  referenceDropzone.addEventListener("dragleave", () => {
  referenceDropzone.classList.remove("dragging");
  });
  referenceDropzone.addEventListener("drop", handleDrop);
  document.addEventListener("click", (event) => {
  if (!event.target.closest(".size-menu") && !form.sizePopover.hidden) {
    toggleSizePopover();
  }
  });
  navItems.forEach((item) => {
  item.addEventListener("click", () => switchView(item.dataset.view));
  });
  homeToolButtons.forEach((button) => {
  button.addEventListener("click", () => switchView(button.dataset.openView, {
    projectConversation: button.dataset.projectConversation === "open" || undefined
  }));
  });
  homeCategoryButtons.forEach((button) => button.addEventListener("click", () => selectHomeCategory(button.dataset.homeCategory)));
  homeSectionButtons.forEach((button) => button.addEventListener("click", () => {
    document.getElementById(button.dataset.homeSection)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  projectConversationOpenButton?.addEventListener("click", () => setProjectConversationOpen(true));
  projectConversationCloseButton?.addEventListener("click", () => setProjectConversationOpen(false));
  projectConversationMenuButton?.addEventListener("click", () => {
    setProjectConversationMenuOpen(projectConversationMenu?.hidden !== false);
  });
  projectConversationHistoryButton?.addEventListener("click", () => agentWorkspaceController?.showConversationList?.());
  projectConversationMenu?.addEventListener("click", (event) => {
    const action = event.target.closest?.("[data-project-conversation-action]")?.dataset?.projectConversationAction;
    if (!action) return;
    setProjectConversationMenuOpen(false);
    if (action === "home") switchView("homeView");
    else if (action === "history") agentWorkspaceController?.showConversationList?.();
    else if (action === "projects") switchView("freeCanvasView");
    else if (action === "assets") switchView("assetLibraryView");
  });
  document.addEventListener("pointerdown", (event) => {
    if (!event.target.closest?.("#projectConversationMenu,#projectConversationMenuButton")) {
      setProjectConversationMenuOpen(false);
    }
  });
  chatNotify?.addEventListener("click", openChatDialog);
  chatDialogClose?.addEventListener("click", closeChatDialog);
  chatDialog?.addEventListener("close", handleChatDialogClosed);
  chatDialog?.addEventListener("click", handleChatDialogBackdropClick);
  chatForm?.addEventListener("submit", sendChatMessage);
  chatRefresh?.addEventListener("click", loadChatMessages);
  chatMessages?.addEventListener("scroll", handleChatScroll, { passive: true });
  chatImageButton?.addEventListener("click", openChatImagePicker);
  chatImageFile?.addEventListener("change", handleChatImageSelect);
  characterDesign.sourceText?.addEventListener("input", updateCharacterSourceCount);
  characterDesign.sourceImageButton?.addEventListener("click", (event) => {
    event.stopPropagation();
    openImageFilePicker(characterDesign.sourceImageInput);
  });
  characterDesign.sourceAssetButton?.addEventListener("click", (event) => {
    event.stopPropagation();
    openCharacterSourceAssetPicker();
  });
  characterDesign.sourceImageInput?.addEventListener("change", handleCharacterSourceImageSelect);
  characterDesign.sourceImageDropzone?.addEventListener("click", (event) => {
    if (event.target.closest("button, [role=\"button\"]")) return;
    openImageFilePicker(characterDesign.sourceImageInput);
  });
  characterDesign.sourceImageDropzone?.addEventListener("keydown", (event) => {
    if (event.target.closest("button, [role=\"button\"]")) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openImageFilePicker(characterDesign.sourceImageInput);
  });
  characterDesign.sourceImageDropzone?.addEventListener("dragover", handleCharacterSourceImageDragOver);
  characterDesign.sourceImageDropzone?.addEventListener("dragleave", handleCharacterSourceImageDragLeave);
  characterDesign.sourceImageDropzone?.addEventListener("drop", handleCharacterSourceImageDrop);
  characterDesign.recordSelect?.addEventListener("change", () => {
    const record = characterDesignRecords.find((item) => item.id === characterDesign.recordSelect.value);
    if (record) restoreCharacterDesignRecord(record);
  });
  characterDesign.renameButton?.addEventListener("click", renameCharacterDesignRecord);
  characterDesign.exampleButton?.addEventListener("click", fillCharacterDesignExample);
  characterDesign.analyzeButton?.addEventListener("click", analyzeCharacterDesign);
  characterDesign.feedbackButton?.addEventListener("click", submitCharacterClarifications);
  characterDesign.referenceSearchButton?.addEventListener("click", () => searchCharacterReferences());
  characterDesign.customReferenceButton?.addEventListener("click", (event) => {
    event.stopPropagation();
    openImageFilePicker(characterDesign.customReferenceInput);
  });
  characterDesign.generationAssetButton?.addEventListener("click", (event) => {
    event.stopPropagation();
    openCharacterGenerationAssetPicker();
  });
  characterDesign.customReferenceInput?.addEventListener("change", async (event) => {
    await addCharacterCustomReferenceFiles([...(event.target.files || [])]);
    event.target.value = "";
  });
  characterDesign.customReferenceDropzone?.addEventListener("click", (event) => {
    if (event.target.closest("button")) return;
    openImageFilePicker(characterDesign.customReferenceInput);
  });
  characterDesign.customReferenceDropzone?.addEventListener("dragover", (event) => event.preventDefault());
  characterDesign.customReferenceDropzone?.addEventListener("drop", async (event) => {
    event.preventDefault();
    await addCharacterCustomReferenceFiles([...(event.dataTransfer?.files || [])]);
  });
  characterDesign.generateButton?.addEventListener("click", generateCharacterDirectionSet);
  characterDesign.generationModelButtons.forEach((button) => {
    button.addEventListener("click", async () => {
      characterGenerationModel = normalizeCharacterGenerationModel(button.dataset.characterGenerationModel);
      renderCharacterGenerationModelButtons();
      updateCharacterGenerationState();
      try {
        await persistCharacterRecordState();
      } catch (error) {
        setCharacterDesignStatus(`生成模型保存失败：${error.message}`, true);
      }
    });
  });
  storyWorkflow.source?.addEventListener("input", updateStoryWorkflowSourceCount);
  storyWorkflow.newButton?.addEventListener("click", resetStoryWorkflow);
  storyWorkflow.recordSelect?.addEventListener("change", () => {
    const record = storyWorkflowRecords.find((item) => item.id === storyWorkflow.recordSelect.value);
    if (record) restoreStoryWorkflowRecord(record);
  });
  storyWorkflow.stageButtons.forEach((button) => {
    button.addEventListener("click", () => selectStoryWorkflowStage(button.dataset.storyStage));
  });
  storyWorkflow.runButton?.addEventListener("click", runStoryWorkflowStage);
  storyWorkflow.approveButton?.addEventListener("click", approveStoryWorkflowStage);
  storyWorkflow.copyButton?.addEventListener("click", copyStoryWorkflowDocument);
  storyWorkflow.roughcutImages?.addEventListener("change", handleStoryRoughcutLocalImages);
  storyWorkflow.visualAssetButton?.addEventListener("click", openStoryVisualAssetPicker);
  storyWorkflow.roughcutAssetButton?.addEventListener("click", openStoryRoughcutAssetPicker);
  storyWorkflow.roughcutAudio?.addEventListener("change", () => {
    if (storyWorkflow.roughcutAudio?.files?.length) storyRoughcutAudioAsset = null;
    updateStoryRoughcutInputs();
  });
  characterDesign.newTaskButton?.addEventListener("click", resetCharacterDesignTask);
  storyWorkflow.roughcutRenderButton?.addEventListener("click", renderStoryWorkflowRoughcut);
  historySearch?.addEventListener("input", () => renderHistory());
  historyDateSearch?.addEventListener("input", () => renderHistory());
  historyList?.addEventListener("scroll", handleHistoryScroll, { passive: true });
  historyList?.addEventListener("wheel", handleHistoryWheel, { passive: true });
  document.addEventListener("asset-library:use", handleAssetLibraryUse);
  window.history.scrollRestoration = "manual";
  window.addEventListener("scroll", rememberWindowScroll, { passive: true });
  window.addEventListener("beforeunload", () => {
  rememberWindowScroll();
  rememberHistoryListScroll();
  });
  restoreSavedView();
  const historyStatusEpoch = referenceInteractionEpoch;
  initHistory().catch(async (error) => {
  console.error("History initialization failed", error);
  if (historyStatusEpoch === referenceInteractionEpoch) {
    setStatus(`历史记录加载失败：${error.message}`, true);
  }
  const cachedPage = await readCachedHistoryPage();
  if (cachedPage.items.length) {
    history = cachedPage.items;
    historyTotal = cachedPage.total;
    historyOffset = cachedPage.offset;
    renderHistory(false, { scrollToBottom: true });
    renderCurrentHistoryRail();
  } else {
    renderHistory(false);
    renderCurrentHistoryRail([]);
  }
  });
  renderReferencePreview();
  updateModelControls();
  updateCharacterSourceCount();
  updateStoryWorkflowSourceCount();
  loadCharacterDesignRecords().catch((error) => {
    setCharacterDesignRecordSelectMessage("拆解记录加载失败");
    setCharacterDesignStatus(`拆解记录加载失败：${error.message}`, true);
  });
  renderRecentHomeTools();
  selectHomeCategory("skill");
}

function setupPrivacyLock() {
  if (!privacyLock) return;
  try {
    localStorage.removeItem(PRIVACY_LOCK_HASH_KEY);
  } catch {
    // Best effort cleanup for the old manual privacy-code setting.
  }
  privacyLockHint.textContent = "页面切到后台时会自动隐藏，切回来自动恢复。";
  showPrivacyStatus("");
}

function unlockPrivacy() {
  document.body.classList.remove("privacy-locked");
  privacyLock?.setAttribute("hidden", "");
}

function lockPrivacy(message = "页面已锁定。") {
  document.body.classList.add("privacy-locked");
  privacyLock?.removeAttribute("hidden");
  showPrivacyStatus(message);
}

function showPrivacyStatus(message, isError = false) {
  if (!privacyLockStatus) return;
  privacyLockStatus.textContent = message;
  privacyLockStatus.classList.toggle("error", Boolean(isError));
}

function setProjectConversationAvailable(available) {
  projectConversationAvailable = Boolean(available);
  if (projectConversationOpenButton) projectConversationOpenButton.hidden = activeViewId !== "mandramaView" || !projectConversationAvailable;
  if (!projectConversationAvailable) setProjectConversationOpen(false);
}

let freeCanvasMount = null;
let freeCanvasNavigation = null;

async function openFreeCanvasProject(projectId, snapshot, scope = {}, { goal, files = [] } = {}) {
  switchView("freeCanvasView", { ...scope, projectId, canvasSnapshot: snapshot });
  if (!goal) return;
  const loaded = await projectNavigationReady;
  const isCurrentProject = () => activeViewId === "freeCanvasView"
    && currentMandramaWorkspaceContext.projectId === projectId && projectConversationOpen;
  if (!loaded || !isCurrentProject()) return;
  const agentOptions = { projectId, projectVersion: "current" };
  agentWorkspaceController?.prefill(goal, agentOptions);
  try {
    const attachmentAssets = files.length
      ? await uploadAssetFiles(files, { projectId: snapshot.project.assetProjectId })
      : [];
    if (!isCurrentProject()) return;
    await agentWorkspaceController?.start(goal, {
      ...agentOptions, attachmentAssets, attachmentAssetIds: attachmentAssets.map(asset => asset.id)
    });
  } catch (error) {
    if (isCurrentProject()) freeCanvasMount?.showAgentError(error);
  }
}

function closeFreeCanvasView() {
  freeCanvasNavigation?.abort();
  freeCanvasNavigation = null;
  if (projectConversationDock?.closest("#freeCanvasView")) {
    setProjectConversationContext();
    document.querySelector("#mandramaView").append(projectConversationDock);
  }
  freeCanvasMount?.destroy?.();
  freeCanvasMount = null;
}

async function showFreeCanvasView(projectId, snapshot, scope = {}, openAgent = true) {
  closeFreeCanvasView();
  const host = document.querySelector("#freeCanvasHost");
  const onBack = () => switchView("freeCanvasView", { ...scope, replaceHistory: true });
  if (!projectId) {
    freeCanvasMount = mountFreeCanvasHub(host, {
      ...scope, onOpen: (id, initial, launch) => openFreeCanvasProject(id, initial, scope, launch),
      onOpenLegacy: id => switchView("mandramaView", { projectId: id }),
      onSpace: teamId => switchView("freeCanvasView", { teamId }),
      onAll: () => switchView("freeCanvasView", { teamId: scope.teamId })
    });
    return;
  }
  const navigation = new AbortController();
  freeCanvasNavigation = navigation;
  const request = scopedFreeCanvasRequest(scope.teamId);
  host.textContent = "正在打开画布…";
  try {
    const [project, { mountFreeCanvasEditor }, { createFreeCanvasOperations }] = await Promise.all([
      snapshot || request(`/api/creative/projects/${encodeURIComponent(projectId)}`, { signal: navigation.signal }),
      import("./free-canvas-editor.js?v=20261202-jimeng-visual-v3"),
      import("./free-canvas-operations.js?v=20261130-team-pixel-canvas")
    ]);
    if (navigation.signal.aborted) return;
    if (!project.pixelCanvas) throw new Error("此项目使用项目画布。请从项目页面打开。");
    const { workspace } = project;
    if (scope.teamId && (workspace?.kind !== "team" || workspace.teamId !== scope.teamId)) {
      throw new Error("未取得此团队的画布工作区。");
    }
    const readOnly = !freeCanvasCanWrite(workspace, scope.teamId);
    const frame = document.createElement("div");
    frame.className = "free-canvas-workspace";
    const editorHost = document.createElement("div");
    editorHost.className = "free-canvas-editor-host";
    frame.append(editorHost, projectConversationDock);
    host.replaceChildren(frame);
    let pendingScope;
    const showAgent = async (open = true) => {
      if (navigation.signal.aborted) return false;
      if (!open) { setProjectConversationOpen(false); return true; }
      const path = `/api/creative/projects/${encodeURIComponent(projectId)}/pixel-canvas/agent-scope`;
      pendingScope ||= (async () => {
        const context = await request(path, { method: readOnly ? "GET" : "POST", signal: navigation.signal });
        if (navigation.signal.aborted) return;
        await setProjectConversationContext({ ...context, projectActive: true });
      })().catch(error => { pendingScope = null; throw error; });
      await pendingScope;
      if (navigation.signal.aborted) return false;
      setProjectConversationOpen(true);
      await projectAgentReady;
      return projectConversationOpen && !navigation.signal.aborted;
    };
    const editor = await mountFreeCanvasEditor(editorHost, {
      project, request, onBack, workspace, readOnly,
      onAgentToggle: showAgent,
      onAgentReference: readOnly ? undefined : async asset => {
        if (await showAgent()) agentWorkspaceController?.addCanvasReference(asset);
      },
      ...createFreeCanvasOperations({ project, request, workspace, readOnly, signal: navigation.signal }),
      uploadReferences: readOnly ? undefined : files => uploadAssetFiles(files, { projectId: project.project.assetProjectId }),
      pickAssets: readOnly ? undefined : async () => {
        const result = await openAssetLibraryPicker({
          context: "mandrama", title: "导入素材", max: 8,
          projectId: project.pixelCanvas.assetProjectId || undefined,
          teamId: scope.teamId,
          allowedMediaTypes: ["image"]
        });
        return result?.merged || result?.selected || result?.assets || [];
      }
    });
    if (navigation.signal.aborted) { editor.destroy(); return false; }
    freeCanvasMount = editor;
    if (openAgent) {
      try { return await showAgent(); }
      catch (error) { editor.showAgentError(error); return false; }
    }
    return true;
  } catch (error) {
    if (navigation.signal.aborted) return;
    closeFreeCanvasView();
    const panel = document.createElement("div");
    panel.className = "free-canvas-hub";
    const message = document.createElement("p");
    message.className = "free-canvas-hub-status is-error";
    message.setAttribute("role", "alert");
    message.textContent = `${error.message || "画布加载失败。"} `;
    message.append(actionButton("重试", () => showFreeCanvasView(projectId, undefined, scope, openAgent)), actionButton("返回画布列表", onBack));
    panel.append(message);
    host.replaceChildren(panel);
  }
}

function insertAgentCanvasImage(asset, projectId) {
  if (activeViewId !== "freeCanvasView" || currentMandramaWorkspaceContext.projectId !== projectId) return false;
  return freeCanvasMount?.insertAgentImage?.(asset);
}

function updateCanvasLocation(viewId, projectId = "", { push = false, assetProjectId, teamId } = {}) {
  const url = new URL(window.location.href);
  url.searchParams.set("view", viewId);
  if (["mandramaView", "scriptWorkbenchView", "freeCanvasView"].includes(viewId) && projectId) url.searchParams.set("projectId", projectId);
  else url.searchParams.delete("projectId");
  if (["assetLibraryView", "freeCanvasView"].includes(viewId) && assetProjectId) url.searchParams.set("assetProjectId", assetProjectId);
  else if (viewId === "freeCanvasView") url.searchParams.delete("assetProjectId");
  if (viewId === "freeCanvasView" && teamId) url.searchParams.set("teamId", teamId);
  else url.searchParams.delete("teamId");
  if (url.href !== window.location.href) window.history[push ? "pushState" : "replaceState"](window.history.state, "", url);
}

function setProjectConversationContext(context = {}) {
  const projectId = String(context.projectId || "").trim();
  const sameProject = Boolean(context.projectActive && currentMandramaWorkspaceContext.projectActive
    && projectId && projectId === currentMandramaWorkspaceContext.projectId);
  if (activeViewId === "mandramaView") {
    try {
      if (context.projectActive && projectId) sessionStorage.setItem("hmm-active-canvas-project", projectId);
      else if (currentMandramaWorkspaceContext.projectId) sessionStorage.removeItem("hmm-active-canvas-project");
    } catch { /* Optional project navigation persistence. */ }
  }
  const metadata = {
    projectActive: Boolean(context.projectActive && projectId),
    projectId,
    projectVersion: projectId ? String(context.projectVersion || "current") : "",
    projectName: projectId ? String(context.projectName || "当前项目") : "",
    canWrite: context.canWrite !== false
  };
  currentMandramaWorkspaceContext = sameProject
    ? Object.assign(currentMandramaWorkspaceContext, metadata) : metadata;
  syncMandramaBodyMode(currentMandramaWorkspaceContext);
  if (activeViewId === "mandramaView") updateCanvasLocation(activeViewId, currentMandramaWorkspaceContext.projectActive ? projectId : "");
  const nextContext = currentMandramaWorkspaceContext;
  if (sameProject) {
    const previousReady = projectScopeReady;
    projectScopeReady = Promise.all([previousReady, agentWorkspaceController?.setProjectScope(nextContext)]).then(() => {});
    return projectScopeReady;
  }
  setProjectConversationAvailable(false);
  projectScopeReady = Promise.resolve(agentWorkspaceController?.setProjectScope(nextContext)).then(() => {
    if (currentMandramaWorkspaceContext !== nextContext) return;
    setProjectConversationAvailable(nextContext.projectActive);
    if (nextContext.projectActive && activeViewId === "mandramaView") setProjectConversationOpen(true);
  });
  return projectScopeReady;
}

function syncMandramaBodyMode(context = currentMandramaWorkspaceContext) {
  const inProjectView = activeViewId === "mandramaView";
  const projectActive = Boolean(context?.projectActive);
  document.body.classList.toggle("mandrama-workbench-active", inProjectView && projectActive);
  document.body.classList.toggle("mandrama-project-entry-active", inProjectView && !projectActive);
}

function setProjectConversationOpen(open) {
  projectConversationOpen = projectConversationAvailable && Boolean(open);
  if (projectConversationDock) projectConversationDock.hidden = !projectConversationOpen;
  projectConversationOpenButton?.setAttribute("aria-expanded", String(projectConversationOpen));
  freeCanvasMount?.setAgentOpen?.(projectConversationOpen);
  document.body.classList.toggle("project-conversation-open", projectConversationOpen);
  if (!projectConversationOpen) setProjectConversationMenuOpen(false);
  projectAgentReady = Promise.resolve(agentWorkspaceController?.setActive(
    ["mandramaView", "freeCanvasView"].includes(activeViewId) && projectConversationOpen
  ));
}

function setProjectConversationMenuOpen(open) {
  const nextOpen = Boolean(open && projectConversationOpen);
  if (projectConversationMenu) projectConversationMenu.hidden = !nextOpen;
  projectConversationMenuButton?.setAttribute("aria-expanded", String(nextOpen));
}

function switchView(viewId, options = {}) {
  const previousViewId = activeViewId;
  rememberViewScroll(activeViewId);
  const normalizedViewId = ["storyWorkflowView", "videoWorkflowView", "videoGenerationView", "agentWorkspaceView"].includes(viewId)
    ? "mandramaView"
    : viewId;
  const targetViewId = document.getElementById(normalizedViewId) ? normalizedViewId : "homeView";
  if (targetViewId !== "freeCanvasView" && previousViewId === "freeCanvasView") closeFreeCanvasView();
  if (targetViewId !== "scriptWorkbenchView") {
    ++scriptNavigationRevision;
    scriptWorkbenchController?.destroy?.();
    scriptWorkbenchController = null;
  }
  document.documentElement.classList.remove("script-view-pending");
  document.body.classList.toggle("script-workbench-active", targetViewId === "scriptWorkbenchView");
  toolViews.forEach((view) => {
    view.classList.toggle("active", view.id === targetViewId);
  });

  navItems.forEach((item) => {
    item.classList.toggle(
      "active",
      item.dataset.view === targetViewId
        || (targetViewId === "mandramaView" && item.dataset.view === "freeCanvasView")
        || (targetViewId === "assetLibraryTrashView" && item.dataset.view === "assetLibraryView")
    );
  });

  const [title, subtitle] = targetViewId === "scriptWorkbenchView" ? ["编剧工作台", "故事设定 / 分集大纲 / 剧本正文"] : (VIEW_LABELS[targetViewId] || VIEW_LABELS.homeView);
  bindInterfaceText(viewTitle,title);
  bindInterfaceText(viewSubtitle,subtitle);
  activeViewId = targetViewId;
  const archive = document.querySelector("#inspirationArchiveLink");
  if (archive) archive.hidden = targetViewId !== "homeView";
  const canvasNavigation = targetViewId === "freeCanvasView" || previousViewId === "freeCanvasView";
  if (!options.fromHistory) updateCanvasLocation(targetViewId, options.projectId || "", {
    push: canvasNavigation && options.persist !== false && !options.replaceHistory,
    assetProjectId: options.assetProjectId, teamId: options.teamId
  });
  syncMandramaBodyMode();
  if (targetViewId === "scriptWorkbenchView") void openScriptWorkbench(options.projectId || "");
  if (targetViewId === "characterDesignView") void refreshCharacterAssetResults();
  if (targetViewId === "mandramaView") {
    if (!options.projectId) showMandramaEntry();
    setProjectConversationOpen(false);
    projectNavigationReady = showMandrama({
      refresh: previousViewId !== targetViewId,
      projectId: options.projectId || ""
    }).then(async () => {
      await projectScopeReady;
      if (activeViewId !== "mandramaView") return false;
      if (options.projectId && currentMandramaWorkspaceContext.projectId !== options.projectId) return false;
      setProjectConversationOpen(options.projectConversation !== false);
      await projectAgentReady;
      return true;
    }).catch((error) => { console.error("Project loading failed", error); return false; });
  } else {
    setProjectConversationMenuOpen(false);
    setProjectConversationOpen(false);
    hideMandrama();
    if (previousViewId === "mandramaView") void setProjectConversationContext();
    if (targetViewId === "freeCanvasView") {
      projectNavigationReady = showFreeCanvasView(options.projectId, options.canvasSnapshot, {
        assetProjectId: options.assetProjectId, assetProjectName: options.assetProjectName, teamId: options.teamId
      }, options.projectConversation ?? true);
    }
  }
  if (options.persist !== false) {
    rememberActiveView(targetViewId);
  }
  if (HOME_TOOL_VIEW_IDS.includes(targetViewId)) {
    rememberRecentHomeTool(targetViewId);
  }
  restoreViewScrollSoon(targetViewId);
  if (targetViewId === "imageStudio" && previousViewId !== targetViewId) {
    hideHistoryNewRecordsNotice();
    restoreHistoryListToBottomSoon({ onlyWhenActive: true });
  }
  if (targetViewId === "assetLibraryView") {
    showAssetLibrary({
      scope: "active",
      projectId: options.assetProjectId,
      hostViewId: "assetLibraryView",
      refresh: previousViewId !== targetViewId
    }).catch((error) => {
      console.error("Asset library loading failed", error);
    });
  }
  if (targetViewId === "requirementsView") {
    void initRequirementManagement({ onHandoff: prepareRequirementImageHandoff });
  }
  if (targetViewId === "assetLibraryTrashView") {
    showAssetLibrary({
      scope: "trash",
      hostViewId: "assetLibraryTrashView",
      refresh: previousViewId !== targetViewId
    }).catch((error) => {
      console.error("Asset library trash loading failed", error);
    });
  }
}

function availableGenerationModel(model) {
  const normalized = activeGenerationModel(model);
  return [...form.model.options].some((option) => option.value === normalized)
    ? normalized
    : DEFAULT_GENERATION_MODEL;
}

function restoreSavedView() {
  let savedViewId = "homeView";
  try {
    const requestedViewId = new URLSearchParams(window.location.search).get("view");
    savedViewId = document.getElementById(requestedViewId)
      ? requestedViewId
      : sessionStorage.getItem(ACTIVE_VIEW_KEY) || "homeView";
  } catch {
    // View persistence is optional when session storage is unavailable.
  }
  try {
    let projectId = "";
    if (["mandramaView", "scriptWorkbenchView", "freeCanvasView"].includes(savedViewId)) {
      try { projectId = new URLSearchParams(window.location.search).get("projectId") || (savedViewId === "mandramaView" ? sessionStorage.getItem("hmm-active-canvas-project") : "") || ""; } catch {}
    }
    const query = new URLSearchParams(window.location.search);
    const assetProjectId = query.get("assetProjectId") || undefined;
    switchView(savedViewId, { persist: false, projectId, assetProjectId, teamId: query.get("teamId") });
  } finally {
    document.documentElement.classList.remove("view-restore-pending");
  }
}

function rememberActiveView(viewId) {
  try {
    sessionStorage.setItem(ACTIVE_VIEW_KEY, viewId);
  } catch {
    // Refreshing may return to home in browsers that block session storage.
  }
}

function readRecentHomeTools() {
  try {
    return normalizeRecentHomeViews(JSON.parse(localStorage.getItem(HOME_RECENT_TOOLS_KEY) || "[]"), HOME_TOOL_VIEW_IDS);
  } catch {
    return normalizeRecentHomeViews([], HOME_TOOL_VIEW_IDS);
  }
}

function rememberRecentHomeTool(viewId) {
  const recent = nextRecentHomeViews(readRecentHomeTools(), viewId, HOME_TOOL_VIEW_IDS);
  try {
    localStorage.setItem(HOME_RECENT_TOOLS_KEY, JSON.stringify(recent));
  } catch {
    // Recent tools remain available with their default order.
  }
  renderRecentHomeTools(recent);
}

function renderRecentHomeTools(recent = readRecentHomeTools()) {
  if (!homeRecentTools) return;
  const order = new Map(recent.map((viewId, index) => [viewId, index]));
  homeRecentTools.querySelectorAll(".studio-tool-card[data-tool-key]").forEach((card) => {
    card.style.order = String(order.get(card.dataset.toolKey) ?? HOME_TOOL_VIEW_IDS.length);
  });
}

function selectHomeCategory(category) {
  const selected = String(category || "skill");
  homeCategoryButtons.forEach((button) => {
    const active = button.dataset.homeCategory === selected;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  homeCapabilityCards.forEach((card) => {
    const categories = String(card.dataset.homeCapability || "").split(/\s+/).filter(Boolean);
    const hiddenByCategory = !categories.includes(selected);
    card.classList.toggle("is-category-hidden", hiddenByCategory);
    if (!card.hasAttribute("data-requirement-admin")) card.hidden = hiddenByCategory;
    if (hiddenByCategory) card.setAttribute("aria-hidden", "true");
    else card.removeAttribute("aria-hidden");
  });
}

const STORY_WORKFLOW_STAGE_META = {
  story: {
    eyebrow: "阶段 01",
    title: "故事诊断",
    hint: "提取人物、空间、道具和状态变化，并给出三种导演处理方案。",
    run: "生成故事诊断",
    rerun: "按意见重做故事诊断",
    approve: "确认故事与导演方案"
  },
  storyboard: {
    eyebrow: "阶段 02",
    title: "分镜与状态",
    hint: "把已确认方案拆成 6—8 个连续镜头，并锁定道具状态与不可违反条件。",
    run: "生成逐秒分镜与状态表",
    rerun: "按意见重做分镜与状态表",
    approve: "确认分镜与状态表"
  },
  visuals: {
    eyebrow: "阶段 03",
    title: "视觉设定",
    hint: "锁定角色、场景、道具与全片风格，并输出每个镜头的静态关键帧提示词。",
    run: "生成视觉设定与关键帧提示词",
    rerun: "按意见重做视觉设定",
    approve: "确认视觉设定"
  },
  roughcut: {
    eyebrow: "阶段 04",
    title: "静态粗剪",
    hint: "先生成时间轴，再上传逐镜关键帧；服务器用 FFmpeg 合成可播放的竖屏 MP4。",
    run: "生成粗剪时间轴",
    rerun: "按意见重做粗剪时间轴",
    approve: "确认静态粗剪"
  },
  prompts: {
    eyebrow: "阶段 05",
    title: "平台提示词与动态化",
    hint: "以已验证粗剪为唯一剧情基线，转换成目标平台可直接使用的视频提示词。",
    run: "生成逐镜平台提示词",
    rerun: "按意见重做平台提示词",
    approve: "确认全部平台提示词"
  },
  acceptance: {
    eyebrow: "阶段 06",
    title: "验收交付",
    hint: "为每个镜头生成可观察的通过与退回条件，并把失败原因压缩成规则库。",
    run: "生成逐镜验收表",
    rerun: "按意见重做验收表",
    approve: "确认并完成工作流"
  }
};

function updateStoryWorkflowSourceCount() {
  if (!storyWorkflow.source || !storyWorkflow.sourceCount) return;
  storyWorkflow.sourceCount.textContent = `${storyWorkflow.source.value.length} / 12000`;
}

async function loadStoryWorkflowRecords(options = {}) {
  const data = await getJson("/api/story-workflow/records?limit=30");
  storyWorkflowRecords = Array.isArray(data.records) ? data.records : [];
  storyWorkflowRecordsLoaded = true;
  renderStoryWorkflowRecordSelect();
  if (options.keepCurrent && activeStoryWorkflowRecord) return;
  const target = storyWorkflowRecords.find((record) => record.id === activeStoryWorkflowRecord?.id)
    || storyWorkflowRecords[0];
  if (target) restoreStoryWorkflowRecord(target);
  else resetStoryWorkflow({ preserveStatus: true });
}

function renderStoryWorkflowRecordSelect() {
  if (!storyWorkflow.recordSelect) return;
  const options = storyWorkflowRecords.length
    ? storyWorkflowRecords.map((record) => {
        const option = document.createElement("option");
        option.value = record.id;
        const date = new Date(record.updatedAt || record.createdAt || Date.now());
        option.textContent = `${record.title || "未命名漫剧"} · ${date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}`;
        return option;
      })
    : [Object.assign(document.createElement("option"), { value: "", textContent: "暂无记录" })];
  storyWorkflow.recordSelect.replaceChildren(...options);
  storyWorkflow.recordSelect.value = activeStoryWorkflowRecord?.id || storyWorkflowRecords[0]?.id || "";
  renderWorkflowTaskList(storyWorkflow.taskList, storyWorkflowRecords, activeStoryWorkflowRecord?.id, {
    title: (record) => record.title || "未命名漫剧",
    select: restoreStoryWorkflowRecord,
    remove: deleteStoryWorkflowTask
  });
}

function restoreStoryWorkflowRecord(record) {
  activeStoryWorkflowRecord = record;
  storyVisualAssetSelections = [...(record.visualReferenceAssets || [])];
  const roughcutReferences = [...(record.roughcutReferenceAssets || [])];
  storyRoughcutAssetSelections = roughcutReferences.filter((asset) => (asset.mediaType || "image") === "image");
  storyRoughcutAudioAsset = roughcutReferences.find((asset) => asset.mediaType === "audio") || null;
  storyRoughcutSlots = storyRoughcutAssetSelections.map(storyRoughcutAssetSlot);
  if (storyWorkflow.roughcutImages) storyWorkflow.roughcutImages.value = "";
  storyWorkflow.source.value = record.sourceStory || "";
  storyWorkflow.platform.value = record.platform || "generic";
  storyWorkflow.feedback.value = "";
  updateStoryWorkflowSourceCount();
  const approvals = new Set(record.approvedStages || []);
  const fullyComplete = STORY_WORKFLOW_STAGES.every((item) => approvals.has(item.id));
  const firstRunnableIncomplete = STORY_WORKFLOW_STAGES.find((item) => !approvals.has(item.id) && storyWorkflowCanRun(record, item.id));
  const requestedStage = fullyComplete ? "acceptance" : firstRunnableIncomplete?.id || record.currentStage;
  const availableStage = STORY_WORKFLOW_STAGES.find((item) => item.id === requestedStage)?.id
    || [...STORY_WORKFLOW_STAGES].reverse().find((item) => record.outputs?.[item.id])?.id
    || "story";
  activeStoryWorkflowStage = availableStage;
  renderStoryWorkflowRecordSelect();
  renderStoryWorkflowStage();
  setStoryWorkflowStatus(fullyComplete
    ? "工作流已完成，可以复制完整策划文档。"
    : record.error
      ? `上次执行失败：${record.error}`
      : "已恢复工作记录。", Boolean(record.error));
}

function resetStoryWorkflow(options = {}) {
  activeStoryWorkflowRecord = null;
  storyVisualAssetSelections = [];
  storyRoughcutAssetSelections = [];
  storyRoughcutAudioAsset = null;
  storyRoughcutSlots = [];
  activeStoryWorkflowStage = "story";
  if (storyWorkflow.source) storyWorkflow.source.value = "";
  if (storyWorkflow.platform) storyWorkflow.platform.value = "generic";
  if (storyWorkflow.feedback) storyWorkflow.feedback.value = "";
  if (storyWorkflow.roughcutImages) storyWorkflow.roughcutImages.value = "";
  if (storyWorkflow.roughcutAudio) storyWorkflow.roughcutAudio.value = "";
  if (storyWorkflow.roughcutSubtitles) storyWorkflow.roughcutSubtitles.checked = true;
  updateStoryWorkflowSourceCount();
  renderStoryWorkflowRecordSelect();
  renderStoryWorkflowStage();
  if (!options.preserveStatus) setStoryWorkflowStatus("输入完成后，从故事诊断开始。", false);
}

function selectStoryWorkflowStage(stage) {
  const button = storyWorkflow.stageButtons.find((item) => item.dataset.storyStage === stage);
  if (!button || button.disabled) return;
  activeStoryWorkflowStage = stage;
  storyWorkflow.feedback.value = "";
  renderStoryWorkflowStage();
}

function renderStoryWorkflowStage() {
  const stage = activeStoryWorkflowStage;
  const meta = STORY_WORKFLOW_STAGE_META[stage];
  const record = activeStoryWorkflowRecord;
  const output = record?.outputs?.[stage];
  storyWorkflow.stageEyebrow.textContent = meta.eyebrow;
  storyWorkflow.stageTitle.textContent = meta.title;
  storyWorkflow.stageHint.textContent = meta.hint;
  storyWorkflow.source.disabled = stage !== "story";
  storyWorkflow.runButton.textContent = output ? meta.rerun : meta.run;
  storyWorkflow.runButton.disabled = stage !== "story" && !storyWorkflowCanRun(record, stage);
  storyWorkflow.approveButton.textContent = meta.approve;
  storyWorkflow.directionField.hidden = stage !== "story";
  storyWorkflow.visualAssetControls.hidden = stage !== "visuals";
  renderStoryAssetSelectionStatus();
  storyWorkflow.roughcutControls.hidden = stage !== "roughcut";
  storyWorkflow.copyButton.hidden = true;
  if (stage === "roughcut") updateStoryRoughcutInputs();

  const approvals = new Set(record?.approvedStages || []);
  storyWorkflow.copyButton.hidden = !STORY_WORKFLOW_STAGES.every((item) => approvals.has(item.id));
  storyWorkflow.stageButtons.forEach((button) => {
    const id = button.dataset.storyStage;
    const hasOutput = Boolean(record?.outputs?.[id]);
    button.disabled = id !== "story" && !hasOutput && !storyWorkflowCanRun(record, id);
    button.classList.toggle("active", id === stage);
    button.classList.toggle("completed", approvals.has(id));
  });

  if (!output) {
    setStoryWorkflowViewState("empty");
    storyWorkflow.resultContent.replaceChildren();
    return;
  }
  setStoryWorkflowViewState("result");
  renderStoryWorkflowOutput(stage, output);
  storyWorkflow.approveButton.hidden = approvals.has(stage);
  storyWorkflow.approveButton.disabled = stage === "roughcut" && !output.media?.videoUrl;
  if (stage === "story") renderStoryDirectionSelect(output);
}

function setStoryWorkflowViewState(state) {
  storyWorkflow.empty.hidden = state !== "empty";
  storyWorkflow.loading.hidden = state !== "loading";
  storyWorkflow.result.hidden = state !== "result";
}

function setStoryWorkflowStatus(message, isError = false) {
  if (!storyWorkflow.status) return;
  storyWorkflow.status.textContent = message;
  storyWorkflow.status.classList.toggle("error", Boolean(isError));
}

async function runStoryWorkflowStage() {
  const stage = activeStoryWorkflowStage;
  if (stage === "story") {
    const inputError = storyWorkflowSourceError(storyWorkflow.source.value);
    if (inputError) {
      setStoryWorkflowStatus(inputError, true);
      storyWorkflow.source.focus();
      return;
    }
  } else if (!storyWorkflowCanRun(activeStoryWorkflowRecord, stage)) {
    setStoryWorkflowStatus("请先确认上一阶段。", true);
    return;
  }
  storyWorkflow.runButton.disabled = true;
  storyWorkflow.approveButton.hidden = true;
  setStoryWorkflowViewState("loading");
  setStoryWorkflowStatus("Sol High 正在生成当前阶段，失败时只重试一次……", false);
  try {
    const data = await postJson("/api/story-workflow/stages", {
      recordId: activeStoryWorkflowRecord?.id || undefined,
      stage,
      sourceStory: stage === "story" ? storyWorkflow.source.value : undefined,
      platform: storyWorkflow.platform.value,
      feedback: storyWorkflow.feedback.value,
      visualAssetIds: stage === "visuals"
        ? storyVisualAssetSelections.map((asset) => asset.id)
        : undefined
    }, { timeoutMs: STORY_WORKFLOW_REQUEST_TIMEOUT_MS });
    activeStoryWorkflowRecord = data.record;
    upsertStoryWorkflowRecord(data.record);
    storyWorkflow.feedback.value = "";
    renderStoryWorkflowRecordSelect();
    renderStoryWorkflowStage();
    setStoryWorkflowStatus(`${STORY_WORKFLOW_STAGE_META[stage].title}已生成，请核对后确认。`, false);
  } catch (error) {
    setStoryWorkflowViewState(activeStoryWorkflowRecord?.outputs?.[stage] ? "result" : "empty");
    setStoryWorkflowStatus(`当前阶段生成失败：${error.message}`, true);
    if (activeStoryWorkflowRecord?.outputs?.[stage]) renderStoryWorkflowStage();
  } finally {
    storyWorkflow.runButton.disabled = stage !== "story" && !storyWorkflowCanRun(activeStoryWorkflowRecord, stage);
  }
}

async function approveStoryWorkflowStage() {
  const stage = activeStoryWorkflowStage;
  if (!activeStoryWorkflowRecord?.outputs?.[stage]) return;
  const selectedDirectionId = stage === "story" ? storyWorkflow.directionSelect.value : undefined;
  if (stage === "story" && !selectedDirectionId) {
    setStoryWorkflowStatus("请先选择一个导演方案。", true);
    return;
  }
  storyWorkflow.approveButton.disabled = true;
  try {
    const data = await postJson("/api/story-workflow/approve", {
      recordId: activeStoryWorkflowRecord.id,
      stage,
      selectedDirectionId
    });
    activeStoryWorkflowRecord = data.record;
    upsertStoryWorkflowRecord(data.record);
    const next = STORY_WORKFLOW_STAGES.find((item) => item.id === stage)?.next;
    activeStoryWorkflowStage = next || "acceptance";
    renderStoryWorkflowRecordSelect();
    renderStoryWorkflowStage();
    setStoryWorkflowStatus(next
      ? `${STORY_WORKFLOW_STAGE_META[stage].title}已锁定，可以继续下一阶段。`
      : "工作流已完成，可以复制完整策划文档。", false);
  } catch (error) {
    setStoryWorkflowStatus(`确认失败：${error.message}`, true);
  } finally {
    storyWorkflow.approveButton.disabled = false;
  }
}

function updateStoryRoughcutInputs() {
  if (!storyWorkflow.roughcutImages || !storyWorkflow.roughcutRenderButton) return;
  const expected = activeStoryWorkflowRecord?.outputs?.roughcut?.shots?.length || 0;
  if (expected && storyRoughcutSlots.length > expected) {
    storyRoughcutSlots = storyRoughcutSlots.slice(0, expected);
    syncStoryRoughcutAssetSelections();
  }
  const files = storyRoughcutSlots
    .filter((slot) => slot.type === "local")
    .map((slot) => slot.file);
  const totalImages = storyRoughcutSlots.length;
  const audio = storyWorkflow.roughcutAudio?.files?.[0] || null;
  const audioReady = audio || storyRoughcutAudioAsset;
  const allowedImages = new Set(["image/jpeg", "image/png", "image/webp"]);
  const allowedAudio = new Set(["audio/mpeg", "audio/wav", "audio/x-wav", "audio/mp4", "audio/x-m4a", "audio/ogg", "audio/aac"]);
  let problem = "";
  if (!expected) problem = "先生成粗剪时间轴，再上传全部关键帧。";
  else if (totalImages !== expected) problem = `需要按镜头顺序准备 ${expected} 张关键帧，当前 ${totalImages} 张。`;
  else if (files.some((file) => !allowedImages.has(file.type))) problem = "关键帧只支持 JPG、PNG 或 WebP。";
  else if (files.some((file) => file.size > 4 * 1024 * 1024)) problem = "单张关键帧不能超过 4 MB。";
  else if (files.reduce((sum, file) => sum + file.size, 0) > 24 * 1024 * 1024) problem = "全部关键帧合计不能超过 24 MB。";
  else if (audio && !allowedAudio.has(audio.type)) problem = "临时声音格式不受支持。";
  else if (audio?.size > 16 * 1024 * 1024) problem = "临时声音不能超过 16 MB。";

  storyWorkflow.roughcutImageStatus.textContent = expected
    ? `${totalImages} / ${expected} 张（本地 ${files.length}，资产库 ${storyRoughcutAssetSelections.length}）${storyRoughcutAudioAsset ? " · 资产库音频 1 条" : ""}`
    : "尚无时间轴";
  storyWorkflow.roughcutAssetButton.disabled = !expected
    || (totalImages >= expected && storyRoughcutAssetSelections.length === 0);
  storyWorkflow.roughcutRenderButton.disabled = Boolean(problem);
  const existing = activeStoryWorkflowRecord?.outputs?.roughcut?.media;
  storyWorkflow.roughcutRenderStatus.textContent = problem || (existing
    ? "素材已就绪；再次合成会替换当前粗剪。"
    : `素材已就绪，将生成${audioReady ? "带临时声音的" : "静音"}粗剪。`);
  storyWorkflow.roughcutRenderStatus.classList.toggle("error", Boolean(problem && totalImages));
  renderStoryRoughcutSlots();
}

async function handleStoryRoughcutLocalImages(event) {
  const files = await Promise.all([...(event.target.files || [])].map(file => prepareLosslessUploadFile(file)));
  event.target.value = "";
  const localSlots = files.map((file, index) => ({
    type: "local",
    key: `local-${Date.now()}-${index}-${file.name}-${file.size}`,
    name: file.name || `本地关键帧 ${index + 1}`,
    file
  }));
  replaceStoryRoughcutSlotType("local", localSlots);
  updateStoryRoughcutInputs();
}

function storyRoughcutAssetSlot(asset) {
  return {
    type: "asset",
    key: `asset-${asset.id}`,
    name: asset.name || "资产库关键帧",
    asset
  };
}

function replaceStoryRoughcutSlotType(type, replacements) {
  const queue = [...replacements];
  const next = [];
  for (const slot of storyRoughcutSlots) {
    if (slot.type !== type) {
      next.push(slot);
      continue;
    }
    if (queue.length) next.push(queue.shift());
  }
  storyRoughcutSlots = [...next, ...queue];
  syncStoryRoughcutAssetSelections();
}

function syncStoryRoughcutAssetSelections() {
  storyRoughcutAssetSelections = storyRoughcutSlots
    .filter((slot) => slot.type === "asset")
    .map((slot) => slot.asset);
}

function renderStoryRoughcutSlots() {
  if (!storyWorkflow.roughcutSlotList) return;
  storyWorkflow.roughcutSlotList.replaceChildren(...storyRoughcutSlots.map((slot, index) => {
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = `镜头 ${index + 1} · ${slot.type === "asset" ? "资产库" : "本地"} · ${slot.name}`;
    const controls = document.createElement("span");
    const previous = document.createElement("button");
    previous.type = "button";
    previous.textContent = "↑";
    previous.title = "前移一个镜头";
    previous.disabled = index === 0;
    previous.addEventListener("click", () => moveStoryRoughcutSlot(index, -1));
    const next = document.createElement("button");
    next.type = "button";
    next.textContent = "↓";
    next.title = "后移一个镜头";
    next.disabled = index === storyRoughcutSlots.length - 1;
    next.addEventListener("click", () => moveStoryRoughcutSlot(index, 1));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.title = "移除这个镜头素材";
    remove.addEventListener("click", () => removeStoryRoughcutSlot(index));
    controls.append(previous, next, remove);
    item.append(label, controls);
    return item;
  }));
}

function moveStoryRoughcutSlot(index, delta) {
  const nextIndex = index + delta;
  if (index < 0 || nextIndex < 0 || nextIndex >= storyRoughcutSlots.length) return;
  [storyRoughcutSlots[index], storyRoughcutSlots[nextIndex]] = [
    storyRoughcutSlots[nextIndex],
    storyRoughcutSlots[index]
  ];
  syncStoryRoughcutAssetSelections();
  updateStoryRoughcutInputs();
}

function removeStoryRoughcutSlot(index) {
  if (index < 0 || index >= storyRoughcutSlots.length) return;
  storyRoughcutSlots.splice(index, 1);
  syncStoryRoughcutAssetSelections();
  updateStoryRoughcutInputs();
}

async function renderStoryWorkflowRoughcut() {
  const record = activeStoryWorkflowRecord;
  if (!record?.outputs?.roughcut) return;
  updateStoryRoughcutInputs();
  if (storyWorkflow.roughcutRenderButton.disabled) return;
  const audioFile = storyWorkflow.roughcutAudio?.files?.[0] || null;
  storyWorkflow.roughcutRenderButton.disabled = true;
  storyWorkflow.roughcutRenderButton.textContent = "正在合成 MP4…";
  storyWorkflow.roughcutRenderStatus.textContent = "正在上传素材并调用 FFmpeg，通常需要几十秒。";
  storyWorkflow.roughcutRenderStatus.classList.remove("error");
  let failed = false;
  try {
    const images = await Promise.all(storyRoughcutSlots.map(async (slot, index) => (
      slot.type === "asset"
        ? {
            shotNumber: index + 1,
            assetId: slot.asset.id,
            name: slot.asset.name || `资产关键帧 ${index + 1}`
          }
        : {
            shotNumber: index + 1,
            name: slot.file.name,
            dataUrl: await fileToDataUrl(slot.file)
          }
    )));
    const audio = audioFile
      ? { name: audioFile.name, dataUrl: await fileToDataUrl(audioFile) }
      : storyRoughcutAudioAsset
        ? { assetId: storyRoughcutAudioAsset.id, name: storyRoughcutAudioAsset.name }
        : undefined;
    const data = await postJson("/api/story-workflow/roughcut/render", {
      recordId: record.id,
      images,
      audio,
      subtitlesEnabled: storyWorkflow.roughcutSubtitles.checked
    }, { timeoutMs: STORY_WORKFLOW_REQUEST_TIMEOUT_MS });
    activeStoryWorkflowRecord = data.record;
    upsertStoryWorkflowRecord(data.record);
    renderStoryWorkflowRecordSelect();
    renderStoryWorkflowStage();
    setStoryWorkflowStatus("静态粗剪已合成，请完整观看一次后再确认。", false);
    storyWorkflow.roughcutRenderStatus.textContent = "粗剪已生成；重新选择素材可以替换当前版本。";
  } catch (error) {
    failed = true;
    storyWorkflow.roughcutRenderStatus.textContent = `合成失败：${error.message}`;
    storyWorkflow.roughcutRenderStatus.classList.add("error");
    setStoryWorkflowStatus(`静态粗剪合成失败：${error.message}`, true);
  } finally {
    storyWorkflow.roughcutRenderButton.textContent = "合成可播放粗剪";
    if (failed) storyWorkflow.roughcutRenderButton.disabled = false;
    else updateStoryRoughcutInputs();
  }
}

async function copyStoryWorkflowDocument() {
  const markdown = storyWorkflowMarkdown(activeStoryWorkflowRecord || {});
  if (!markdown) return;
  try {
    await navigator.clipboard.writeText(markdown);
    storyWorkflow.copyButton.textContent = "已复制完整文档";
    window.setTimeout(() => { storyWorkflow.copyButton.textContent = "复制完整工作流文档"; }, 1600);
  } catch {
    setStoryWorkflowStatus("浏览器不允许自动复制，请使用页面内容手动复制。", true);
  }
}

function upsertStoryWorkflowRecord(record) {
  const index = storyWorkflowRecords.findIndex((item) => item.id === record.id);
  if (index >= 0) storyWorkflowRecords[index] = record;
  else storyWorkflowRecords.unshift(record);
  storyWorkflowRecords.sort((left, right) => String(right.updatedAt || "").localeCompare(String(left.updatedAt || "")));
}

function renderStoryDirectionSelect(output) {
  const options = (output.directorOptions || []).map((direction) => {
    const option = document.createElement("option");
    option.value = direction.id;
    option.textContent = `${direction.id} · ${direction.name}`;
    return option;
  });
  storyWorkflow.directionSelect.replaceChildren(...options);
  storyWorkflow.directionSelect.value = activeStoryWorkflowRecord?.selectedDirectionId || options[0]?.value || "";
}

function renderStoryWorkflowOutput(stage, output) {
  const root = document.createDocumentFragment();
  if (stage === "story") renderStoryDiagnosisOutput(root, output);
  if (stage === "storyboard") renderStoryboardOutput(root, output);
  if (stage === "visuals") renderVisualsOutput(root, output);
  if (stage === "roughcut") renderRoughcutOutput(root, output);
  if (stage === "prompts") renderPromptOutput(root, output);
  if (stage === "acceptance") renderAcceptanceOutput(root, output);
  storyWorkflow.resultContent.replaceChildren(root);
}

function renderVisualsOutput(root, output) {
  root.append(workflowResultHeading("视觉设定与关键帧", `${(output.shotKeyframes || []).length} 个镜头`, "这里只生成视觉规范和提示词，不会自动提交付费生图任务。"));
  root.append(workflowSection("全片视觉圣经", "VISUAL BIBLE", [
    workflowFactCard("风格锁定", output.styleBible || ""),
    workflowFactCard("色彩与光线", output.colorAndLighting || "")
  ]));
  const assetCards = [
    ...(output.characters || []).map((item) => workflowFactCard(`角色｜${item.name || "未命名"}`, `${item.appearanceLock || ""}；${item.costumeLock || ""}`, (item.forbiddenChanges || []).join("；"))),
    ...(output.locations || []).map((item) => workflowFactCard(`场景｜${item.name || "未命名"}`, item.layoutLock || "", (item.anchorObjects || []).join("；"))),
    ...(output.props || []).map((item) => workflowFactCard(`道具｜${item.name || "未命名"}`, item.appearanceLock || "", (item.stateVariants || []).join("；")))
  ];
  if (assetCards.length) root.append(workflowSection("角色、场景与道具锁定", "ASSET LOCKS", assetCards));
  root.append(workflowSection("逐镜静态关键帧提示词", "KEYFRAMES", (output.shotKeyframes || []).map((shot) => {
    const card = workflowNode("article", "story-prompt-card");
    card.append(
      workflowNode("span", "story-shot-number", String(shot.shotNumber).padStart(2, "0")),
      workflowDefinition("关键帧", shot.imagePrompt),
      workflowDefinition("参考要求", (shot.referenceRequirements || []).join("；")),
      workflowDefinition("连续性锁定", (shot.continuityLocks || []).join("；")),
      workflowDefinition("负面约束", shot.negativePrompt)
    );
    const copy = workflowNode("button", "story-inline-copy", "复制本镜头关键帧提示词");
    copy.type = "button";
    copy.addEventListener("click", () => copyWorkflowText(shot.imagePrompt || "", copy));
    card.append(copy);
    return card;
  })));
}

function renderRoughcutOutput(root, output) {
  const media = output.media || {};
  root.append(workflowResultHeading("静态粗剪时间轴", `${output.durationSeconds || 0} 秒 · 1080×1920`, "每张关键帧按镜头时长停留，允许轻微推近或平移，并可叠加临时声音与字幕。"));
  if (media.videoUrl) {
    const playerCard = workflowNode("section", "story-roughcut-player");
    const video = workflowNode("video", "");
    video.controls = true;
    video.preload = "metadata";
    video.playsInline = true;
    video.src = `${media.videoUrl}&v=${encodeURIComponent(media.renderedAt || Date.now())}`;
    const meta = workflowNode("div", "story-roughcut-player-meta");
    meta.append(
      workflowNode("strong", "", `${media.imageCount || 0} 张关键帧 · ${media.audioMode || "静音粗剪"}`),
      workflowNode("span", "", media.subtitlesEnabled ? "已烧录字幕" : "未烧录字幕")
    );
    const download = workflowNode("a", "story-roughcut-download", "下载 MP4");
    download.href = media.downloadUrl || `${media.videoUrl}&download=1`;
    meta.append(download);
    playerCard.append(video, meta);
    root.append(playerCard);
  } else {
    root.append(workflowSection("合成说明", "RENDER READY", [
      workflowFactCard("1. 上传关键帧", `按顺序选择 ${(output.shots || []).length} 张 JPG、PNG 或 WebP`),
      workflowFactCard("2. 可选临时声音", "支持 MP3、WAV、M4A、OGG 或 AAC；留空生成静音粗剪"),
      workflowFactCard("3. FFmpeg 合成", "服务器输出 1080×1920、25fps 的 H.264 MP4"),
      workflowFactCard("4. 看一次复述", "确认剧情看得懂后，才能进入正式动态化")
    ]));
  }
  const timeline = workflowNode("div", "story-shot-timeline");
  for (const shot of output.shots || []) {
    const card = workflowNode("article", "story-shot-card");
    const header = workflowNode("header", "");
    header.append(workflowNode("span", "story-shot-number", String(shot.shotNumber).padStart(2, "0")), workflowNode("strong", "", `${shot.duration || 0} 秒`), workflowNode("em", "", shot.transition || "硬切"));
    card.append(header, workflowDefinition("静态运动", shot.motion), workflowDefinition("字幕", shot.subtitle || "无"), workflowDefinition("声音提示", shot.audioCue || "无"));
    timeline.append(card);
  }
  root.append(workflowSection("粗剪镜头时间轴", "ANIMATIC", [timeline]));
  if (output.storyQuestions?.length) root.append(workflowSection("一次观看复述题", "STORY TEST", output.storyQuestions.map((item) => workflowFactCard(item.question, item.expectedAnswer))));
  if (output.renderNotes?.length) root.append(workflowTextSection("观看检查重点", "REVIEW NOTES", output.renderNotes));
}

function renderStoryDiagnosisOutput(root, output) {
  const heading = workflowNode("header", "story-workflow-result-heading");
  heading.append(
    workflowNode("span", "story-workflow-timecode", `${output.format?.durationSeconds || 36}s · ${output.format?.ratio || "9:16"}`),
    workflowNode("h2", "", output.title || "未命名漫剧"),
    workflowNode("p", "", output.logline || "")
  );
  root.append(heading);
  root.append(workflowSection("故事证据链", "STORY BEATS", (output.storyBeats || []).map((item) => (
    workflowFactCard(item.beat || "剧情节点", item.event || "", item.visualEvidence || "")
  ))));
  const extracted = output.extracted || {};
  const inventory = [
    ["人物", (extracted.characters || []).map((item) => `${item.name || "人物"}：${item.role || ""}`).join("；")],
    ["空间", (extracted.locations || []).map((item) => item.name).filter(Boolean).join("；")],
    ["关键道具", (extracted.props || []).map((item) => `${item.name || "道具"}：${item.initialState || ""} → ${item.finalState || ""}`).join("；")]
  ];
  root.append(workflowSection("人物、空间与状态", "CONTINUITY", inventory.map(([label, value]) => workflowFactCard(label, value || "未提取"))));
  root.append(workflowSection("三个导演方案", "DIRECTOR OPTIONS", (output.directorOptions || []).map((option) => {
    const card = workflowNode("article", "story-direction-card");
    card.append(
      workflowNode("span", "story-direction-id", option.id),
      workflowNode("h3", "", option.name),
      workflowNode("p", "", option.summary),
      workflowDefinition("观众信息", option.audienceKnowledge),
      workflowDefinition("角色信息", option.characterKnowledge),
      workflowDefinition("视觉策略", option.visualStrategy),
      workflowDefinition("声音策略", option.soundStrategy),
      workflowDefinition("结尾效果", option.endingEffect)
    );
    return card;
  })));
  if (output.risks?.length) root.append(workflowTextSection("当前风险", "RISK CHECK", output.risks));
}

function renderStoryboardOutput(root, output) {
  const heading = workflowResultHeading("逐秒分镜表", `${output.durationSeconds || 0} 秒 · ${(output.shots || []).length} 个镜头`, "每个镜头只承担一个主要剧情信息。");
  root.append(heading);
  const timeline = workflowNode("div", "story-shot-timeline");
  for (const shot of output.shots || []) {
    const card = workflowNode("article", "story-shot-card");
    const header = workflowNode("header", "");
    header.append(
      workflowNode("span", "story-shot-number", String(shot.shotNumber).padStart(2, "0")),
      workflowNode("strong", "", `${shot.startSecond}–${shot.endSecond} 秒`),
      workflowNode("em", "", shot.shotSize || "镜头")
    );
    card.append(
      header,
      workflowDefinition("画面", shot.visual),
      workflowDefinition("动作", shot.action),
      workflowDefinition("声音", shot.audio),
      workflowDefinition("剧情证据", shot.evidence),
      workflowDefinition("唯一任务", shot.storyPurpose)
    );
    timeline.append(card);
  }
  root.append(timeline);
  root.append(workflowSection("道具状态时间线", "PROP STATE", (output.propTimeline || []).map((item) => {
    const card = workflowNode("article", "story-prop-card");
    card.append(workflowNode("h3", "", item.object || "关键道具"));
    card.append(workflowTextList((item.states || []).map((state) => `${state.time || "时间"}｜${state.state || "状态"}｜证据：${state.evidence || ""}`)));
    if (item.irreversibleRules?.length) card.append(workflowTextList(item.irreversibleRules, "danger"));
    return card;
  })));
  if (output.continuityRules?.length) root.append(workflowTextSection("全片连续性锁定", "CONTINUITY LOCKS", output.continuityRules));
}

function renderPromptOutput(root, output) {
  root.append(workflowResultHeading("逐镜平台提示词", storyWorkflowPlatformLabel(activeStoryWorkflowRecord?.platform), "提示词严格继承已确认分镜，不新增剧情。"));
  root.append(workflowSection("全局锁定", "GLOBAL PROMPT", [
    workflowFactCard("全局提示词", output.globalPrompt || ""),
    workflowFactCard("全局负面约束", output.negativePrompt || "", "", "danger")
  ]));
  const cards = (output.shots || []).map((shot) => {
    const card = workflowNode("article", "story-prompt-card");
    card.append(
      workflowNode("span", "story-shot-number", String(shot.shotNumber).padStart(2, "0")),
      workflowDefinition("关键帧", shot.imagePrompt),
      workflowDefinition("视频提示词", shot.videoPrompt),
      workflowDefinition("运镜", shot.cameraMotion),
      workflowDefinition("连续性锁定", (shot.continuityLocks || []).join("；")),
      workflowDefinition("禁止运动", (shot.motionLimits || []).join("；"))
    );
    const copy = workflowNode("button", "story-inline-copy", "复制本镜头提示词");
    copy.type = "button";
    copy.addEventListener("click", () => copyWorkflowText(shot.videoPrompt || "", copy));
    card.append(copy);
    return card;
  });
  root.append(workflowSection("逐镜提示词", "SHOT PROMPTS", cards));
}

function renderAcceptanceOutput(root, output) {
  root.append(workflowResultHeading("逐镜验收与失败规则库", "FINAL CHECK", "只记录可观察的失败原因，不把整段聊天塞回工作流。"));
  if (output.storyQuestions?.length) {
    root.append(workflowSection("一次观看复述题", "STORY TEST", output.storyQuestions.map((item) => workflowFactCard(item.question, item.expectedAnswer))));
  }
  if (output.globalChecks?.length) root.append(workflowTextSection("全片通过条件", "GLOBAL CHECKS", output.globalChecks));
  root.append(workflowSection("逐镜验收", "SHOT ACCEPTANCE", (output.shots || []).map((shot) => {
    const card = workflowNode("article", "story-acceptance-card");
    card.append(workflowNode("h3", "", `镜头 ${String(shot.shotNumber).padStart(2, "0")}`));
    card.append(workflowTextList(shot.passConditions || [], "pass"));
    card.append(workflowTextList(shot.rejectConditions || [], "danger"));
    return card;
  })));
  root.append(workflowSection("失败原因写回规则", "WORKFLOW MEMORY", (output.failureWriteback || []).map((item) => {
    const card = workflowNode("article", "story-failure-card");
    card.append(
      workflowNode("strong", "", item.tag || "未分类"),
      workflowDefinition("症状", item.symptom),
      workflowDefinition("可能原因", item.likelyCause),
      workflowDefinition("写回规则", item.correctionRule)
    );
    return card;
  })));
}

function workflowResultHeading(title, badge, description) {
  const heading = workflowNode("header", "story-workflow-result-heading");
  heading.append(workflowNode("span", "story-workflow-timecode", badge), workflowNode("h2", "", title), workflowNode("p", "", description));
  return heading;
}

function workflowSection(title, eyebrow, children = []) {
  const section = workflowNode("section", "story-workflow-output-section");
  const header = workflowNode("header", "");
  header.append(workflowNode("span", "", eyebrow), workflowNode("h3", "", title));
  const grid = workflowNode("div", "story-workflow-output-grid");
  grid.append(...children.filter(Boolean));
  section.append(header, grid);
  return section;
}

function workflowTextSection(title, eyebrow, values) {
  return workflowSection(title, eyebrow, [workflowTextList(values)]);
}

function workflowFactCard(title, value, note = "", tone = "") {
  const card = workflowNode("article", `story-fact-card${tone ? ` ${tone}` : ""}`);
  card.append(workflowNode("h4", "", title || "信息"), workflowNode("p", "", value || "未提供"));
  if (note) card.append(workflowNode("small", "", note));
  return card;
}

function workflowDefinition(label, value) {
  const row = workflowNode("div", "story-workflow-definition");
  row.append(workflowNode("dt", "", label), workflowNode("dd", "", value || "未提供"));
  return row;
}

function workflowTextList(values, tone = "") {
  const list = workflowNode("ul", `story-workflow-list${tone ? ` ${tone}` : ""}`);
  for (const value of values || []) list.append(workflowNode("li", "", value));
  return list;
}

function workflowNode(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

async function copyWorkflowText(value, button) {
  try {
    await navigator.clipboard.writeText(String(value || ""));
    const original = button.textContent;
    button.textContent = "已复制";
    window.setTimeout(() => { button.textContent = original; }, 1400);
  } catch {
    setStoryWorkflowStatus("浏览器不允许自动复制，请手动选择提示词。", true);
  }
}

function updateCharacterSourceCount() {
  if (!characterDesign.sourceText || !characterDesign.sourceCount) return;
  characterDesign.sourceCount.textContent = `${characterDesign.sourceText.value.length} / 12000`;
}

async function loadCharacterDesignRecords(options = {}) {
  if (!characterDesignRecords.length && !activeCharacterDesignRecord) {
    setCharacterDesignRecordSelectMessage("正在加载拆解记录…");
  }
  const data = await getJson("/api/character-design/records?limit=30");
  characterDesignRecords = Array.isArray(data.records) ? data.records : [];
  renderCharacterDesignRecordSelect();
  if (options.failedRequest) {
    const failedRecord = selectCharacterDesignFailureRecord(characterDesignRecords, options.failedRequest);
    if (failedRecord) {
      restoreCharacterDesignRecord(failedRecord);
      renderCharacterDesignRecordSelect();
      return failedRecord;
    }
  }
  if (options.keepCurrent && activeCharacterDesignRecord) return activeCharacterDesignRecord;
  const target = characterDesignRecords.find((record) => record.id === activeCharacterDesignRecord?.id)
    || characterDesignRecords[0];
  if (target) restoreCharacterDesignRecord(target);
  return target || null;
}

function renderCharacterDesignRecordSelect() {
  if (!characterDesign.recordSelect) return;
  const options = characterDesignRecords.length
    ? characterDesignRecords.map((record) => {
        const option = document.createElement("option");
        option.value = record.id;
        const name = record.title || record.analysis?.characterName || "未命名角色";
        const date = new Date(record.updatedAt || record.createdAt || Date.now());
        option.textContent = `${name} · ${date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}`;
        return option;
      })
    : [Object.assign(document.createElement("option"), { value: "", textContent: "暂无拆解记录" })];
  characterDesign.recordSelect.replaceChildren(...options);
  characterDesign.recordSelect.value = activeCharacterDesignRecord?.id || characterDesignRecords[0]?.id || "";
  characterDesign.recordSelect.disabled = !characterDesignRecords.length;
  if (characterDesign.renameButton) characterDesign.renameButton.disabled = !activeCharacterDesignRecord?.id;
  renderWorkflowTaskList(characterDesign.taskList, characterDesignRecords, activeCharacterDesignRecord?.id, {
    title: (record) => record.title || record.analysis?.characterName || "未命名角色",
    select: restoreCharacterDesignRecord,
    remove: deleteCharacterDesignTask
  });
}

function renderWorkflowTaskList(container, records, activeId, handlers = {}) {
  if (!container) return;
  if (!records.length) {
    const empty = document.createElement("p");
    empty.className = "workflow-task-empty";
    empty.textContent = "还没有任务记录";
    container.replaceChildren(empty);
    return;
  }
  container.replaceChildren(...records.map((record) => {
    const item = document.createElement("div");
    item.className = "workflow-task-item";
    item.classList.toggle("active", record.id === activeId);
    const open = document.createElement("button");
    open.type = "button";
    open.className = "workflow-task-open";
    const title = document.createElement("strong");
    title.textContent = handlers.title?.(record) || "未命名任务";
    const time = document.createElement("small");
    const date = new Date(record.updatedAt || record.createdAt || Date.now());
    time.textContent = date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    open.append(title, time);
    open.addEventListener("click", () => handlers.select?.(record));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "workflow-task-delete";
    remove.textContent = "🗑";
    remove.title = `删除任务：${title.textContent}`;
    remove.setAttribute("aria-label", `删除任务：${title.textContent}`);
    remove.addEventListener("click", () => handlers.remove?.(record));
    item.append(open, remove);
    return item;
  }));
}

function resetCharacterDesignTask() {
  activeCharacterDesignRecord = null;
  latestCharacterDesignAnalysis = null;
  latestCharacterReferenceResult = null;
  selectedCharacterReferenceIds.clear();
  characterSourceImages = [];
  characterCustomReferenceImages = [];
  characterSourceAssetSelections = [];
  characterGenerationAssetSelections = [];
  if (characterDesign.sourceText) characterDesign.sourceText.value = "";
  updateCharacterSourceCount();
  renderCharacterSourceImages();
  renderCharacterCustomReferences();
  resetCharacterReferences();
  setCharacterDesignViewState("empty");
  renderCharacterDesignRecordSelect();
  setCharacterDesignStatus("新任务已准备好，输入资料后开始拆解。", false);
  void refreshCharacterAssetResults();
}

async function deleteCharacterDesignTask(record) {
  if (!record?.id || !window.confirm(`确定删除角色设计任务“${record.title || record.analysis?.characterName || "未命名角色"}”吗？`)) return;
  await apiJson(`/api/character-design/records?id=${encodeURIComponent(record.id)}`, { method: "DELETE" });
  characterDesignRecords = characterDesignRecords.filter((item) => item.id !== record.id);
  if (activeCharacterDesignRecord?.id === record.id) {
    const next = characterDesignRecords[0];
    if (next) restoreCharacterDesignRecord(next);
    else resetCharacterDesignTask();
  }
  renderCharacterDesignRecordSelect();
}

async function deleteStoryWorkflowTask(record) {
  if (!record?.id || !window.confirm(`确定删除漫剧任务“${record.title || "未命名漫剧"}”吗？`)) return;
  await apiJson(`/api/story-workflow/records?id=${encodeURIComponent(record.id)}`, { method: "DELETE" });
  storyWorkflowRecords = storyWorkflowRecords.filter((item) => item.id !== record.id);
  if (activeStoryWorkflowRecord?.id === record.id) {
    const next = storyWorkflowRecords[0];
    if (next) restoreStoryWorkflowRecord(next);
    else resetStoryWorkflow();
  }
  renderStoryWorkflowRecordSelect();
}

function setCharacterDesignRecordSelectMessage(message) {
  if (!characterDesign.recordSelect) return;
  const option = document.createElement("option");
  option.value = "";
  option.textContent = message;
  characterDesign.recordSelect.replaceChildren(option);
  characterDesign.recordSelect.value = "";
  characterDesign.recordSelect.disabled = true;
  if (characterDesign.renameButton) characterDesign.renameButton.disabled = true;
}

function restoreCharacterDesignRecord(record) {
  if (!record) return;
  activeCharacterDesignRecord = record;
  characterGenerationModel = normalizeCharacterGenerationModel(record.generationModel);
  latestCharacterDesignAnalysis = record.analysis || null;
  latestCharacterReferenceResult = record.references || null;
  selectedCharacterReferenceIds.clear();
  for (const id of record.selectedReferenceIds || []) selectedCharacterReferenceIds.add(id);
  characterGenerationAssetSelections = [...(record.generationAssetReferences || [])];
  const generationAssetUrls = new Set(characterGenerationAssetSelections.map((asset) => asset.referenceUrl));
  const localCustomReferences = (record.customReferenceImages || [])
    .filter((dataUrl) => !generationAssetUrls.has(dataUrl));
  characterCustomReferenceImages = localCustomReferences.map((dataUrl, index) => ({
    id: `custom-${index}-${record.id}`,
    name: `自定义参考 ${index + 1}`,
    dataUrl,
    previewUrl: record.customReferenceThumbnails?.[index] || dataUrl
  })).concat(characterGenerationAssetSelections.map((asset) => ({
    id: `asset-generation-${asset.id}`,
    assetId: asset.id,
    name: asset.name || "资产库参考",
    dataUrl: asset.referenceUrl,
    previewUrl: asset.previewUrl || asset.thumbnailUrl || ""
  })));
  characterSourceAssetSelections = [...(record.sourceAssetReferences || [])];
  const sourceAssetUrls = new Set(characterSourceAssetSelections.map((asset) => asset.referenceUrl));
  const localSourceReferences = (record.sourceImages || []).filter((dataUrl) => !sourceAssetUrls.has(dataUrl));
  characterSourceImages = localSourceReferences.map((dataUrl, index) => ({
    id: `source-${index}-${record.id}`,
    name: `原始资料 ${index + 1}`,
    dataUrl
  })).concat(characterSourceAssetSelections.map((asset) => ({
    id: `asset-source-${asset.id}`,
    assetId: asset.id,
    name: asset.name || "资产库视觉资料",
    dataUrl: asset.referenceUrl,
    previewUrl: asset.previewUrl || asset.thumbnailUrl || ""
  })));
  if (characterDesign.sourceText) characterDesign.sourceText.value = record.sourceText || "";
  updateCharacterSourceCount();
  renderCharacterSourceImages();
  renderCharacterCustomReferences();
  renderCharacterGenerationModelButtons();
  if (latestCharacterDesignAnalysis) {
    renderCharacterDesignAnalysis(latestCharacterDesignAnalysis, {
      provider: record.analysisProvider,
      model: record.analysisModel,
      clarifications: record.clarifications
    });
    setCharacterDesignViewState("result");
    if (latestCharacterReferenceResult) renderCharacterReferences(latestCharacterReferenceResult);
    else resetCharacterReferences();
    setCharacterDesignStatus("已恢复最近一次拆解记录。", false);
  } else {
    setCharacterDesignViewState(record.status === "analyzing" ? "loading" : "empty");
    setCharacterDesignStatus(record.error || "记录尚未完成拆解。", Boolean(record.error));
  }
  if (characterDesign.recordSelect) characterDesign.recordSelect.value = record.id;
  if (characterDesign.renameButton) characterDesign.renameButton.disabled = false;
  updateCharacterGenerationState();
}

async function renameCharacterDesignRecord() {
  if (!activeCharacterDesignRecord?.id || !characterDesign.renameButton) return;
  const currentTitle = activeCharacterDesignRecord.title
    || activeCharacterDesignRecord.analysis?.characterName
    || "未命名角色";
  const requested = window.prompt("输入新的拆解记录名称", currentTitle);
  if (requested === null) return;
  const title = requested.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!title) {
    setCharacterDesignStatus("记录名称不能为空。", true);
    return;
  }

  characterDesign.renameButton.disabled = true;
  characterDesign.renameButton.textContent = "保存中…";
  try {
    const data = await postJson("/api/character-design/records", {
      recordId: activeCharacterDesignRecord.id,
      title
    });
    activeCharacterDesignRecord = data.record;
    const index = characterDesignRecords.findIndex((record) => record.id === data.record.id);
    if (index >= 0) characterDesignRecords[index] = data.record;
    renderCharacterDesignRecordSelect();
    setCharacterDesignStatus(`拆解记录已重命名为“${title}”。`, false);
  } catch (error) {
    setCharacterDesignStatus(`重新命名失败：${error.message}`, true);
  } finally {
    characterDesign.renameButton.disabled = !activeCharacterDesignRecord?.id;
    characterDesign.renameButton.textContent = "重新命名";
  }
}

async function storedCharacterImageAsDataUrl(value) {
  if (!String(value || "").startsWith("/api/stored-reference?")) return value;
  const response = await fetch(value, { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error(`原始资料图片读取失败（HTTP ${response.status}）`);
  const blob = await response.blob();
  return readFileAsDataUrl(new File([blob], "stored-reference", { type: blob.type || "image/png" }));
}

async function characterSourceImagesForRequest() {
  return Promise.all(
    characterSourceImages
      .filter((item) => !item.assetId)
      .map((item) => storedCharacterImageAsDataUrl(item.dataUrl))
  );
}

async function handleCharacterSourceImageSelect(event) {
  await addCharacterSourceImageFiles([...(event.target.files || [])]);
  event.target.value = "";
}

function handleCharacterSourceImageDragOver(event) {
  event.preventDefault();
  characterDesign.sourceImageDropzone?.classList.add("is-dragging");
}

function handleCharacterSourceImageDragLeave(event) {
  if (event.currentTarget.contains(event.relatedTarget)) return;
  characterDesign.sourceImageDropzone?.classList.remove("is-dragging");
}

async function handleCharacterSourceImageDrop(event) {
  event.preventDefault();
  characterDesign.sourceImageDropzone?.classList.remove("is-dragging");
  await addCharacterSourceImageFiles([...(event.dataTransfer?.files || [])]);
}

async function addCharacterSourceImageFiles(files) {
  const acceptedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
  const candidates = files.filter((file) => acceptedTypes.has(file.type));
  if (!candidates.length) {
    setCharacterDesignStatus("请选择 JPG、PNG 或 WebP 图片。", true);
    return;
  }

  const remaining = CHARACTER_SOURCE_IMAGE_LIMIT - characterSourceImages.length;
  if (remaining <= 0) {
    setCharacterDesignStatus(`最多上传 ${CHARACTER_SOURCE_IMAGE_LIMIT} 张视觉资料。`, true);
    return;
  }

  const selected = await Promise.all(candidates.slice(0, remaining).map(file => prepareLosslessUploadFile(file)));
  const oversized = selected.find((file) => file.size > CHARACTER_SOURCE_FILE_LIMIT_BYTES);
  if (oversized) {
    setCharacterDesignStatus(`图片“${oversized.name}”超过 12 MB，请先压缩后再上传。`, true);
    return;
  }

  setCharacterDesignStatus(`正在处理 ${selected.length} 张视觉资料……`, false);
  const prepared = await Promise.all(selected.map(async (file) => {
    const compressed = await compressReferenceFile(file);
    return {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      name: file.name || "未命名图片",
      dataUrl: compressed.dataUrl
    };
  }));
  const tooLarge = prepared.find((item) => dataUrlByteLength(item.dataUrl) > CHARACTER_SOURCE_IMAGE_LIMIT_BYTES);
  if (tooLarge) {
    setCharacterDesignStatus(`图片“${tooLarge.name}”处理后仍超过 4 MB，请换一张尺寸更小的图片。`, true);
    return;
  }

  characterSourceImages = [...characterSourceImages, ...prepared];
  renderCharacterSourceImages();
  const ignoredCount = files.length - selected.length;
  setCharacterDesignStatus(
    ignoredCount > 0
      ? `已添加 ${selected.length} 张图片，其余图片因格式或 4 张上限未加入。`
      : `已添加 ${selected.length} 张图片，将与人物内容一并分析。`,
    false
  );
}

function renderCharacterSourceImages() {
  if (!characterDesign.sourceImagePreview) return;
  characterDesign.sourceImagePreview.replaceChildren(...characterSourceImages.map((item, index) => {
    const card = document.createElement("figure");
    card.className = "character-source-image-card";

    const image = document.createElement("img");
    image.src = item.previewUrl || item.dataUrl;
    image.alt = `视觉资料 ${index + 1}：${item.name}`;
    image.title = "点击查看大图";
    image.tabIndex = 0;
    image.setAttribute("role", "button");
    image.setAttribute("aria-label", `查看视觉资料 ${index + 1} 大图`);
    image.addEventListener("click", (event) => {
      event.stopPropagation();
      openReferenceImageViewer(item.dataUrl, item.previewUrl || "");
    });
    image.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      openReferenceImageViewer(item.dataUrl, item.previewUrl || "");
    });
    card.append(image);

    const caption = document.createElement("figcaption");
    caption.textContent = item.name;
    card.append(caption);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.title = `移除 ${item.name}`;
    remove.setAttribute("aria-label", `移除视觉资料 ${index + 1}`);
    remove.textContent = "×";
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      removeCharacterSourceImage(item.id);
    });
    card.append(remove);
    return card;
  }));
  if (characterDesign.sourceImageCount) {
    characterDesign.sourceImageCount.textContent = `${characterSourceImages.length} / ${CHARACTER_SOURCE_IMAGE_LIMIT} 张`;
  }
}

function removeCharacterSourceImage(id) {
  const removed = characterSourceImages.find((item) => item.id === id);
  characterSourceImages = characterSourceImages.filter((item) => item.id !== id);
  if (removed?.assetId) {
    characterSourceAssetSelections = characterSourceAssetSelections.filter((asset) => asset.id !== removed.assetId);
  }
  renderCharacterSourceImages();
  setCharacterDesignStatus("已移除视觉资料。", false);
}

function dataUrlByteLength(value) {
  const base64 = String(value || "").split(",", 2)[1] || "";
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(base64.length * 3 / 4) - padding);
}

function fillCharacterDesignExample() {
  if (!characterDesign.sourceText) return;
  characterDesign.sourceText.value = [
    "岚，19 岁，边境城市的机关师学徒。她负责修复城墙下的古代防御装置，平时话少，但遇到机械问题会变得异常专注。",
    "三年前的爆炸让她的左臂留下旧伤，因此不会穿沉重的整臂护甲。她随身携带祖父留下的折叠工具箱，工具箱必须是角色最醒目的道具。",
    "服装需要适合沙尘、攀爬和长时间维修，不要礼服、魔法长袍或现代电子屏幕。整体气质克制、可靠，配色可以使用沙金、靛蓝和少量警示橙。"
  ].join("\n");
  updateCharacterSourceCount();
  characterDesign.sourceText.focus();
  setCharacterDesignStatus("示例已填入，可以直接开始拆解。", false);
}

async function analyzeCharacterDesign(options = {}) {
  if (!characterDesign.sourceText || !characterDesign.analyzeButton) return;
  const sourceText = characterDesign.sourceText.value.trim();
  const inputError = characterDesignSourceError(sourceText, { imageCount: characterSourceImages.length });
  if (inputError) {
    setCharacterDesignStatus(inputError, true);
    characterDesign.sourceText.focus();
    return;
  }

  setCharacterDesignViewState("loading");
  setCharacterDesignStatus(
    characterSourceImages.length
      ? `Sol High 正在结合文字与 ${characterSourceImages.length} 张图片拆解角色；失败时会自动重试一次……`
      : "Sol High 正在拆解角色；失败时会自动重试一次……",
    false
  );
  characterDesign.analyzeButton.disabled = true;
  characterDesign.analyzeButton.textContent = "拆解中…";
  if (characterDesign.feedbackButton) {
    characterDesign.feedbackButton.disabled = true;
    characterDesign.feedbackButton.textContent = options.clarifications?.length ? "正在提交反馈…" : "提交反馈并重新拆解";
  }
  const previousRecordIds = characterDesignRecords.map((record) => record.id);
  const submittedRecordId = characterDesignRetryRecordId(activeCharacterDesignRecord, sourceText, options);
  let requestSubmitted = false;
  try {
    const sourceImages = await characterSourceImagesForRequest();
    const shouldUpdateExistingRecord = Array.isArray(options.clarifications);
    const clarifications = shouldUpdateExistingRecord ? options.clarifications : undefined;
    requestSubmitted = true;
    const data = await postJson("/api/character-design/analyze", {
      recordId: submittedRecordId,
      sourceText,
      sourceImages,
      sourceAssetIds: characterSourceAssetSelections.map((asset) => asset.id),
      clarifications
    }, { timeoutMs: CHARACTER_DESIGN_REQUEST_TIMEOUT_MS });
    activeCharacterDesignRecord = data.record || activeCharacterDesignRecord;
    characterCustomReferenceImages = [];
    characterGenerationAssetSelections = [];
    renderCharacterCustomReferences();
    latestCharacterDesignAnalysis = data.analysis;
    resetCharacterReferences();
    renderCharacterDesignAnalysis(data.analysis, {
      provider: data.provider,
      model: data.model,
      clarifications: data.record?.clarifications
    });
    setCharacterDesignViewState("result");
    setCharacterDesignStatus("Sol High 拆解完成。参考图正在由 Terra Medium 自动检索。", false);
    await loadCharacterDesignRecords({ keepCurrent: true });
    searchCharacterReferences(data.analysis);
  } catch (error) {
    let savedRecord = null;
    if (requestSubmitted) {
      try {
        savedRecord = await loadCharacterDesignRecords({
          failedRequest: { submittedRecordId, previousRecordIds, sourceText }
        });
      } catch {
        savedRecord = null;
      }
    }
    setCharacterDesignViewState(latestCharacterDesignAnalysis ? "result" : "empty");
    setCharacterDesignStatus(characterDesignFailureMessage(error, {
      recordSaved: Boolean(savedRecord)
    }), true);
  } finally {
    characterDesign.analyzeButton.disabled = false;
    characterDesign.analyzeButton.textContent = "拆解角色";
    if (characterDesign.feedbackButton) characterDesign.feedbackButton.textContent = "提交反馈并重新拆解";
    updateCharacterFeedbackState();
  }
}

function setCharacterDesignViewState(state) {
  if (!characterDesign.empty) return;
  characterDesign.empty.hidden = state !== "empty";
  characterDesign.loading.hidden = state !== "loading";
  characterDesign.result.hidden = state !== "result";
}

function setCharacterDesignStatus(message, isError) {
  if (!characterDesign.status) return;
  characterDesign.status.textContent = message;
  characterDesign.status.classList.toggle("error", Boolean(isError));
}

function renderCharacterDesignAnalysis(analysis, metadata = {}) {
  if (!analysis || !characterDesign.result) return;
  characterDesign.completeness.textContent = `资料完整度 ${characterDesignCompleteness(analysis)}%`;
  characterDesign.name.textContent = analysis.characterName || "未命名角色";
  characterDesign.oneLine.textContent = analysis.oneLine || "等待补充角色定位";
  characterDesign.model.textContent = [metadata.provider, metadata.model].filter(Boolean).join(" · ");
  renderCharacterDna(analysis.facets || {});
  renderTextChips(characterDesign.immutableCore, analysis.immutableCore, "暂无已锁定内容");
  renderCharacterQuestions(analysis.questions || [], metadata.clarifications || []);
  renderCharacterSearchPlan(analysis.searchGroups || []);
  renderCharacterDirections(analysis.directions || []);
  if (activeViewId === "characterDesignView") void refreshCharacterAssetResults();
}

function renderCharacterDna(facets) {
  characterDesign.dna.replaceChildren(...CHARACTER_DESIGN_FACETS.map((definition) => {
    const facet = facets[definition.id] || { value: "需要确认", status: "missing" };
    const item = document.createElement("article");
    item.className = `character-dna-item is-${facet.status}`;
    const node = document.createElement("span");
    node.className = "character-dna-node";
    node.setAttribute("aria-hidden", "true");
    const label = document.createElement("strong");
    label.textContent = definition.label;
    const value = document.createElement("p");
    value.textContent = facet.value;
    const status = document.createElement("small");
    status.textContent = characterFacetStatusLabel(facet.status);
    item.append(node, label, value, status);
    return item;
  }));
}

function characterFacetStatusLabel(status) {
  if (status === "confirmed") return "原文确认";
  if (status === "inferred") return "合理推断";
  return "需要确认";
}

function renderTextChips(container, values, emptyText) {
  if (!container) return;
  const items = Array.isArray(values) && values.length ? values : [emptyText];
  container.replaceChildren(...items.map((value) => {
    const chip = document.createElement("span");
    chip.textContent = value;
    return chip;
  }));
}

function renderCharacterQuestions(questions, clarifications = []) {
  characterDesign.questionsSection.hidden = questions.length === 0;
  const previousAnswers = new Map(clarifications.map((item) => [item.question, item.answer]));
  characterDesign.questions.replaceChildren(...questions.map((question, index) => {
    const item = document.createElement("li");
    const label = document.createElement("label");
    const prompt = document.createElement("span");
    prompt.textContent = question;
    const input = document.createElement("textarea");
    input.rows = 2;
    input.maxLength = 1000;
    input.placeholder = "输入你的确认、修正或补充……";
    input.dataset.question = question;
    input.value = previousAnswers.get(question) || "";
    input.setAttribute("aria-label", `问题 ${index + 1} 的反馈`);
    input.addEventListener("input", () => updateCharacterFeedbackState());
    input.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") submitCharacterClarifications();
    });
    label.append(prompt, input);
    item.append(label);
    return item;
  }));
  updateCharacterFeedbackState(clarifications.length);
}

function characterClarificationsFromForm() {
  return [...(characterDesign.questions?.querySelectorAll("textarea[data-question]") || [])]
    .map((input) => ({ question: input.dataset.question || "", answer: input.value.trim() }))
    .filter((item) => item.question && item.answer);
}

function updateCharacterFeedbackState(previousCount = activeCharacterDesignRecord?.clarifications?.length || 0) {
  if (!characterDesign.feedbackButton || !characterDesign.feedbackStatus) return;
  const answers = characterClarificationsFromForm();
  characterDesign.feedbackButton.disabled = answers.length === 0;
  characterDesign.feedbackStatus.textContent = answers.length
    ? `已填写 ${answers.length} 项，提交后会重新拆解并更新参考图。`
    : previousCount
      ? `此前已纳入 ${previousCount} 项反馈；可继续回答当前问题。`
      : "请至少回答一项。";
}

async function submitCharacterClarifications() {
  const answers = characterClarificationsFromForm();
  if (!answers.length) {
    updateCharacterFeedbackState();
    return;
  }
  const answeredQuestions = new Set(answers.map((item) => item.question));
  const clarifications = [
    ...answers,
    ...(activeCharacterDesignRecord?.clarifications || []).filter((item) => !answeredQuestions.has(item.question))
  ].slice(0, 5);
  setCharacterDesignStatus(`正在提交 ${answers.length} 项确认反馈……`, false);
  await analyzeCharacterDesign({ clarifications });
}

function renderCharacterSearchPlan(groups) {
  const entries = groups.length ? groups : [{
    category: "待补充",
    intent: "当前资料还没有形成有效检索计划。",
    queries: []
  }];
  characterDesign.searchPlan.replaceChildren(...entries.map((group) => {
    const card = document.createElement("article");
    card.className = "character-search-card";
    const heading = document.createElement("strong");
    heading.textContent = group.category;
    const intent = document.createElement("p");
    intent.textContent = group.intent;
    const queries = document.createElement("div");
    queries.className = "character-query-list";
    queries.replaceChildren(...group.queries.map((query) => {
      const item = document.createElement("span");
      item.textContent = query;
      return item;
    }));
    card.append(heading, intent, queries);
    return card;
  }));
}

function resetCharacterReferences() {
  latestCharacterReferenceResult = null;
  selectedCharacterReferenceIds.clear();
  if (characterDesign.referenceGallery) characterDesign.referenceGallery.replaceChildren();
  if (characterDesign.referenceCount) characterDesign.referenceCount.textContent = "0 张已选";
  if (characterDesign.referenceStatus) {
    characterDesign.referenceStatus.textContent = "准备通过 CPA GPT-5.6 Terra Medium 检索角色设计参考图。";
    characterDesign.referenceStatus.classList.remove("error");
  }
  if (characterDesign.referenceLoading) characterDesign.referenceLoading.hidden = true;
  updateCharacterGenerationState();
}

async function searchCharacterReferences(analysis = latestCharacterDesignAnalysis) {
  if (!analysis || !characterDesign.referenceSearchButton) {
    setCharacterReferenceStatus("请先完成角色需求拆解。", true);
    return;
  }

  characterDesign.referenceSearchButton.disabled = true;
  characterDesign.referenceSearchButton.textContent = "检索中…";
  characterDesign.referenceLoading.hidden = false;
  setCharacterReferenceStatus("Terra Medium 正在检索游戏、动漫与影视角色设计参考图……", false);
  try {
    const data = await postJson("/api/character-design/references", {
      recordId: activeCharacterDesignRecord?.id || undefined,
      analysis
    }, { timeoutMs: CLIPROXY_GENERATE_TIMEOUT_MS });
    activeCharacterDesignRecord = data.record || activeCharacterDesignRecord;
    latestCharacterReferenceResult = data.references;
    selectedCharacterReferenceIds.clear();
    renderCharacterReferences(data.references);
    const sourceCount = Number(data.sourceCount || 0);
    const sourceSummary = characterReferenceSourceSummary(data.references?.items || []);
    setCharacterReferenceStatus(
      `已汇总 ${data.references?.items?.length || 0} 张角色设计参考图（${sourceSummary}），核对 ${sourceCount} 条网页来源 · ${data.model || "gpt-5.6-terra"} · medium，请自行选择`,
      false
    );
    await loadCharacterDesignRecords({ keepCurrent: true });
  } catch (error) {
    setCharacterReferenceStatus(`参考图检索失败：${error.message}`, true);
  } finally {
    characterDesign.referenceLoading.hidden = true;
    characterDesign.referenceSearchButton.disabled = false;
    characterDesign.referenceSearchButton.textContent = "重新检索";
  }
}

function characterReferenceSourceSummary(items) {
  const counts = { huaban: 0, pinterest: 0, artstation: 0 };
  for (const item of Array.isArray(items) ? items : []) {
    const domain = String(item.sourceDomain || "").toLowerCase();
    if (domain === "huaban.com" || domain.endsWith(".huaban.com")) counts.huaban += 1;
    else if (domain === "pinterest.com" || domain.endsWith(".pinterest.com")) counts.pinterest += 1;
    else if (domain === "artstation.com" || domain.endsWith(".artstation.com")) counts.artstation += 1;
  }
  return `花瓣 ${counts.huaban} · Pinterest ${counts.pinterest} · ArtStation ${counts.artstation}`;
}

function setCharacterReferenceStatus(message, isError) {
  if (!characterDesign.referenceStatus) return;
  characterDesign.referenceStatus.textContent = message;
  characterDesign.referenceStatus.classList.toggle("error", Boolean(isError));
}

function renderCharacterReferences(result) {
  const items = Array.isArray(result?.items) ? result.items : [];
  characterDesign.referenceGallery.replaceChildren(...items.map((item) => {
    const card = document.createElement("article");
    card.className = "character-reference-card";
    card.classList.toggle("is-selected", selectedCharacterReferenceIds.has(item.id));

    const imageWrap = document.createElement("div");
    imageWrap.className = "character-reference-image";
    const image = document.createElement("img");
    const remoteImageUrl = item.thumbnailUrl || item.imageUrl;
    const proxyImageUrl = `/api/character-reference-image?url=${encodeURIComponent(remoteImageUrl)}`;
    image.src = remoteImageUrl;
    image.alt = item.title || "角色设计参考图";
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    image.title = "点击查看大图";
    image.addEventListener("click", () => openReferenceImageViewer(
      item.imageUrl || remoteImageUrl,
      proxyImageUrl,
      remoteImageUrl
    ));
    let proxyFallbackAttempted = false;
    image.addEventListener("error", () => {
      if (!proxyFallbackAttempted) {
        proxyFallbackAttempted = true;
        image.src = proxyImageUrl;
        return;
      }
      image.remove();
      imageWrap.classList.add("is-error");
      const errorText = document.createElement("span");
      errorText.textContent = "图片暂时无法加载";
      imageWrap.append(errorText);
    });
    const category = document.createElement("span");
    category.className = "character-reference-category";
    category.textContent = item.category || "综合参考";
    imageWrap.append(image, category);

    const body = document.createElement("div");
    body.className = "character-reference-body";
    const title = document.createElement("h4");
    title.textContent = item.title;
    const relevance = document.createElement("p");
    relevance.textContent = item.whyRelevant;
    const source = document.createElement("a");
    source.href = item.sourcePageUrl;
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    source.textContent = `${item.sourceVerified ? "已核对来源" : "查看来源"} · ${item.sourceDomain}`;
    const license = document.createElement("small");
    license.textContent = `使用说明：${item.licenseNote || "需自行核对"}`;

    const select = document.createElement("button");
    select.type = "button";
    select.className = "character-reference-select";
    select.setAttribute("aria-pressed", String(selectedCharacterReferenceIds.has(item.id)));
    select.textContent = selectedCharacterReferenceIds.has(item.id) ? "已选作参考" : "选作参考";
    select.addEventListener("click", () => {
      if (selectedCharacterReferenceIds.has(item.id)) {
        selectedCharacterReferenceIds.delete(item.id);
      } else {
        if (selectedCharacterReferenceIds.size + characterCustomReferenceImages.length >= 4) {
          setCharacterReferenceStatus("联网参考与自定义参考合计最多选择 4 张。", true);
          return;
        }
        selectedCharacterReferenceIds.add(item.id);
      }
      card.classList.toggle("is-selected", selectedCharacterReferenceIds.has(item.id));
      select.setAttribute("aria-pressed", String(selectedCharacterReferenceIds.has(item.id)));
      select.textContent = selectedCharacterReferenceIds.has(item.id) ? "已选作参考" : "选作参考";
      updateCharacterReferenceCount(items.length);
      persistCharacterRecordState().catch((error) => setCharacterReferenceStatus(`选择保存失败：${error.message}`, true));
    });

    body.append(title, relevance, source, license, select);
    card.append(imageWrap, body);
    return card;
  }));
  updateCharacterReferenceCount(items.length);
}

function updateCharacterReferenceCount(total) {
  if (!characterDesign.referenceCount) return;
  const totalSelected = selectedCharacterReferenceIds.size + characterCustomReferenceImages.length;
  characterDesign.referenceCount.textContent = `${totalSelected} / 4 张已选 · 图库共 ${total} 张`;
  updateCharacterGenerationState();
}

async function addCharacterCustomReferenceFiles(files) {
  if (!latestCharacterDesignAnalysis) {
    setCharacterDesignStatus("请先完成角色拆解，再补充最终生图参考。", true);
    return;
  }
  const accepted = files.filter((file) => ["image/jpeg", "image/png", "image/webp"].includes(file.type));
  if (!accepted.length) {
    setCharacterReferenceStatus("请选择 JPG、PNG 或 WebP 图片。", true);
    return;
  }
  const remaining = 4 - selectedCharacterReferenceIds.size - characterCustomReferenceImages.length;
  if (remaining <= 0) {
    setCharacterReferenceStatus("联网参考与自定义参考合计最多 4 张。", true);
    return;
  }
  const selected = accepted.slice(0, remaining);
  const prepared = await Promise.all(selected.map(async (file) => {
    const uploaded = await prepareGenerationReferenceFile(file);
    return {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      name: file.name || "粘贴的参考图",
      dataUrl: uploaded.dataUrl,
      previewUrl: uploaded.previewUrl
    };
  }));
  characterCustomReferenceImages = [...characterCustomReferenceImages, ...prepared];
  renderCharacterCustomReferences();
  await persistCharacterRecordState();
  setCharacterReferenceStatus(`已加入 ${prepared.length} 张自定义参考。`, false);
}

function renderCharacterCustomReferences() {
  if (!characterDesign.customReferencePreview) return;
  characterDesign.customReferencePreview.replaceChildren(...characterCustomReferenceImages.map((item, index) => {
    const card = document.createElement("figure");
    card.className = "character-source-image-card";
    const image = document.createElement("img");
    image.src = item.previewUrl || item.dataUrl;
    image.alt = `自定义生图参考 ${index + 1}`;
    image.title = "点击查看大图";
    image.addEventListener("click", () => openReferenceImageViewer(
      item.dataUrl,
      item.previewUrl || item.dataUrl
    ));
    const caption = document.createElement("figcaption");
    caption.textContent = item.name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `移除自定义参考 ${index + 1}`);
    remove.addEventListener("click", async (event) => {
      event.stopPropagation();
      characterCustomReferenceImages = characterCustomReferenceImages.filter((candidate) => candidate.id !== item.id);
      if (item.assetId) {
        characterGenerationAssetSelections = characterGenerationAssetSelections.filter((asset) => asset.id !== item.assetId);
      }
      renderCharacterCustomReferences();
      await persistCharacterRecordState();
    });
    card.append(image, caption, remove);
    return card;
  }));
  updateCharacterReferenceCount(latestCharacterReferenceResult?.items?.length || 0);
}

async function persistCharacterRecordState(options = {}) {
  if (!activeCharacterDesignRecord?.id) return null;
  const data = await postJson("/api/character-design/records", {
    recordId: activeCharacterDesignRecord.id,
    selectedReferenceIds: [...selectedCharacterReferenceIds],
    customReferenceImages: characterCustomReferenceImages.filter((item) => !item.assetId).map((item) => item.dataUrl),
    customReferenceThumbnails: characterCustomReferenceImages.filter((item) => !item.assetId).map((item) => item.previewUrl || ""),
    generationAssetIds: characterGenerationAssetSelections.map((asset) => asset.id),
    generationModel: characterGenerationModel,
    generationHistoryIds: options.generationHistoryIds
  });
  activeCharacterDesignRecord = data.record;
  characterGenerationAssetSelections = [...(data.record.generationAssetReferences || [])];
  const assetUrls = new Set(characterGenerationAssetSelections.map((asset) => asset.referenceUrl));
  characterCustomReferenceImages = (data.record.customReferenceImages || [])
    .filter((dataUrl) => !assetUrls.has(dataUrl))
    .map((dataUrl, index) => ({
    id: `custom-${index}-${data.record.id}`,
    name: `自定义参考 ${index + 1}`,
    dataUrl,
    previewUrl: data.record.customReferenceThumbnails?.[index] || dataUrl
  })).concat(characterGenerationAssetSelections.map((asset) => ({
    id: `asset-generation-${asset.id}`,
    assetId: asset.id,
    name: asset.name || "资产库参考",
    dataUrl: asset.referenceUrl,
    previewUrl: asset.previewUrl || asset.thumbnailUrl || ""
  })));
  const index = characterDesignRecords.findIndex((record) => record.id === data.record.id);
  if (index >= 0) characterDesignRecords[index] = data.record;
  else characterDesignRecords.unshift(data.record);
  renderCharacterDesignRecordSelect();
  renderCharacterCustomReferences();
  return data.record;
}

function selectedCharacterGenerationReferences() {
  const webReferences = (latestCharacterReferenceResult?.items || [])
    .filter((item) => selectedCharacterReferenceIds.has(item.id))
    .map((item) => item.imageUrl);
  return [...webReferences, ...characterCustomReferenceImages.map((item) => item.dataUrl)].slice(0, 4);
}

function updateCharacterGenerationState() {
  if (!characterDesign.generateButton || !characterDesign.generationStatus) return;
  const directionCount = latestCharacterDesignAnalysis?.directions?.length || 0;
  const referenceCount = selectedCharacterReferenceIds.size + characterCustomReferenceImages.length;
  const ready = directionCount === 4;
  const modelLabel = characterGenerationModelLabel(characterGenerationModel);
  characterDesign.generateButton.disabled = !ready;
  characterDesign.generationStatus.textContent = ready
    ? referenceCount
      ? `已准备 ${referenceCount} 张参考，将按 4 个方向分别提交 4 个 ${modelLabel} · 2K · 3:4 任务。`
      : `当前不使用参考图，将按 4 个方向直接提交 4 个 ${modelLabel} · 2K · 3:4 文生图任务。`
    : "完成四个设计方向后即可直接文生图；参考图为可选项。";
}

function renderCharacterGenerationModelButtons() {
  characterDesign.generationModelButtons.forEach((button) => {
    const selected = normalizeCharacterGenerationModel(button.dataset.characterGenerationModel) === characterGenerationModel;
    button.setAttribute("aria-pressed", selected ? "true" : "false");
  });
}

function characterGenerationModelLabel(model) {
  return ({
    "gpt-image-2.6-sunburst": "GPT Image 2.6 Sunburst",
    "gpt-image-2.6-flare": "GPT Image 2.6 Flare",
    "nano-banana-pro-4k-vip": "Nano Banana Pro",
    "nano-banana-2-4k-cl": "Nano Banana 2",
    "gemini-nano-banana-2.1": "Nano Banana 2.1",
    "gemini-nano-banana-2.1-official": "Nano Banana 2.1（Gemini 官方）"
  })[normalizeCharacterGenerationModel(model)] || "GPT Image 2.6 Sunburst";
}

async function generateCharacterDirectionSet() {
  const directions = latestCharacterDesignAnalysis?.directions || [];
  const generationReferences = selectedCharacterGenerationReferences();
  if (directions.length !== 4 || !characterDesign.generateButton) {
    updateCharacterGenerationState();
    return;
  }
  characterDesign.generateButton.disabled = true;
  characterDesign.generateButton.textContent = "正在提交 4 个方向…";
  try {
    const localIds = directions.map(() => createLocalId());
    const payloads = buildCharacterDirectionGenerationPayloads(
      latestCharacterDesignAnalysis,
      generationReferences,
      { aspectRatio: imageSizeForModel(characterGenerationModel, "2K", "3:4"), model: characterGenerationModel }
    );
    await persistCharacterRecordState({ generationHistoryIds: localIds });
    setCharacterDesignStatus("四个方向已提交到 AI 生图，正在生成角色设定图。", false);
    switchView("imageStudio");
    setStatus("角色设计的 4 个方向已分别提交，可以在生成记录中查看进度。");
    const tasks = payloads.map((payload, index) => generateOne(payload, index, {
      background: true,
      localId: localIds[index]
    }));
    Promise.allSettled(tasks).then(() => {
      setStatus("角色四方向任务均已处理，可在生成记录查看，或回到角色设计存为角色资产。");
      if (activeViewId === "characterDesignView") void refreshCharacterAssetResults();
      characterDesign.generateButton.textContent = "再次生成 4 张人物设定图";
      updateCharacterGenerationState();
    });
  } catch (error) {
    characterDesign.generateButton.textContent = "生成 4 张人物设定图";
    updateCharacterGenerationState();
    setCharacterDesignStatus(`四方向任务提交失败：${error.message}`, true);
  }
}

function renderCharacterDirections(directions) {
  characterDesign.directions.replaceChildren(...directions.map((direction, index) => {
    const card = document.createElement("article");
    card.className = "character-direction-card";
    const heading = document.createElement("header");
    const number = document.createElement("span");
    number.textContent = String(index + 1).padStart(2, "0");
    const titleWrap = document.createElement("div");
    const title = document.createElement("h4");
    title.textContent = direction.title;
    const concept = document.createElement("p");
    concept.textContent = direction.concept;
    titleWrap.append(title, concept);
    heading.append(number, titleWrap);

    const facts = document.createElement("dl");
    facts.append(
      characterDirectionFact("轮廓", direction.silhouette),
      characterDirectionFact("配色", direction.palette.join(" / ")),
      characterDirectionFact("材质", direction.materials.join(" / "))
    );

    const promptLabel = document.createElement("label");
    promptLabel.className = "character-prompt-label";
    const promptHeading = document.createElement("span");
    promptHeading.textContent = "生图提示词";
    const prompt = document.createElement("textarea");
    prompt.readOnly = true;
    prompt.rows = 5;
    prompt.value = direction.generationPrompt;
    promptLabel.append(promptHeading, prompt);

    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "character-copy-action";
    copy.textContent = "复制提示词";
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(direction.generationPrompt);
        copy.textContent = "已复制";
        window.setTimeout(() => { copy.textContent = "复制提示词"; }, 1400);
      } catch {
        prompt.select();
        setCharacterDesignStatus("浏览器不允许自动复制，提示词已选中。", true);
      }
    });

    card.append(heading, facts, promptLabel, copy);
    return card;
  }));
}

async function refreshCharacterAssetResults() {
  const generation = characterDesign.generationStatus?.closest(".character-generation-section");
  if (!generation) return;
  const record = activeCharacterDesignRecord;
  const historyIds = record?.analysis && Array.isArray(record.generationHistoryIds)
    ? record.generationHistoryIds.slice(-4) : [];
  let section = document.querySelector("#characterAssetResults");
  if (!historyIds.length) {
    if (section) section.hidden = true;
    return;
  }
  if (!section) {
    section = document.createElement("section");
    section.id = "characterAssetResults";
    section.className = "character-result-section";
    section.setAttribute("aria-labelledby", "characterAssetResultsTitle");
    const title = document.createElement("h3");
    title.id = "characterAssetResultsTitle";
    title.textContent = "角色设定图";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const refresh = actionButton("刷新设定图", () => void refreshCharacterAssetResults());
    const results = document.createElement("div");
    results.className = "character-directions";
    section.append(title, status, refresh, results);
    generation.after(section);
  }
  const status = section.querySelector("[role=status]");
  const results = section.querySelector(".character-directions");
  const requestId = String(Number(section.dataset.requestId || 0) + 1);
  section.dataset.requestId = requestId;
  section.hidden = false;
  if (section.dataset.recordId !== record.id) {
    section.dataset.recordId = record.id;
    results.replaceChildren();
  }
  status.textContent = "正在查看最近一组设定图…";
  const loaded = await Promise.allSettled(historyIds.map(readHistoryRecord));
  if (section.dataset.requestId !== requestId || activeCharacterDesignRecord !== record) return;
  const cards = loaded.flatMap((result) => {
    const candidate = result.status === "fulfilled" ? result.value : null;
    const asset = characterAssetFromResult(record, candidate);
    return asset ? [renderCharacterAssetResult(record, candidate, asset)] : [];
  });
  results.replaceChildren(...cards);
  const missing = historyIds.length - cards.length;
  status.textContent = missing
    ? "还有 " + missing + " 张未就绪，可刷新或到 AI 生图查看任务状态。"
    : "选一张图存入项目的角色分类。";
}

function renderCharacterAssetResult(designRecord, generationRecord, asset) {
  const article = document.createElement("article");
  article.className = "character-direction-card";
  const title = document.createElement("h4");
  title.textContent = asset.name;
  const contextLabel = document.createElement("label");
  const includeContext = document.createElement("input");
  includeContext.type = "checkbox";
  includeContext.checked = true;
  includeContext.disabled = !asset.notes;
  contextLabel.append(includeContext, " 同步此图的设计说明");
  const state = document.createElement("p");
  state.setAttribute("role", "status");
  if (!asset.notes) state.textContent = "这张设定图没有可带入的设计说明。";
  const save = actionButton("存为角色资产", async () => {
    if (save.disabled) return;
    save.disabled = true;
    save.textContent = "正在入库…";
    state.textContent = "";
    try {
      const item = characterAssetFromResult(designRecord, generationRecord, { includeContext: includeContext.checked });
      const preferredProjectId = new URLSearchParams(window.location.search).get("assetProjectId");
      const [saved] = await saveGeneratedImagesToAssetLibrary([item], { kind: "character", preferredProjectId });
      if (saved) {
        state.textContent = "可在「资产库 → " + (saved.projectName || "所选项目") + " → 角色」找到这张图。";
        save.textContent = "已入库";
        includeContext.disabled = true;
        return;
      }
    } catch (error) {
      state.textContent = "入库失败：" + error.message;
    }
    save.disabled = false;
    save.textContent = "存为角色资产";
  });
  article.append(title, renderResultLink(generationRecord), contextLabel, save, state);
  return article;
}

function characterDirectionFact(label, value) {
  const wrap = document.createElement("div");
  const term = document.createElement("dt");
  term.textContent = label;
  const description = document.createElement("dd");
  description.textContent = value || "待补充";
  wrap.append(term, description);
  return wrap;
}

async function startChat() {
  if (!chatMessages || chatLoaded) return;
  chatLoaded = true;
  const ok = await loadChatMessages();
  if (!ok) chatLoaded = false;
}

async function loadChatMessages() {
  return chatPoller.refresh();
}

const chatPoller = createSingleFlightPoller({
  read: () => getJson("/api/chat"),
  visible: () => !document.hidden && Boolean(authenticatedAccount),
  interval: () => isChatDialogOpen() ? CHAT_ACTIVE_POLL_MS : CHAT_NOTIFY_POLL_MS,
  onData(data) {
    const messages = Array.isArray(data.messages) ? data.messages : [];
    const latest = messages.at(-1);
    if (latest?.id && lastChatMessageId && latest.id !== lastChatMessageId) handleIncomingChatMessage(latest);
    if (latest?.id) lastChatMessageId = latest.id;
    if (isChatDialogOpen()) renderChatMessages(messages);
    if (chatStatus) chatStatus.textContent = "已连接";
  },
  onError(error) {
    if (chatStatus) chatStatus.textContent = `连接失败：${error.message}`;
  }
});

function startChatActivePolling() {
  return chatPoller.start();
}

function stopChatActivePolling() {
  chatPoller.reschedule();
}

async function sendChatMessage(event) {
  event.preventDefault();
  const text = chatInput?.value.trim();
  if (!text && !pendingChatImage) return;
  const name = chatName?.value.trim() || "访客";
  chatInput.value = "";
  const image = pendingChatImage;
  clearChatImagePreview();
  setChatComposerBusy(true);
  try {
    await postJson("/api/chat", { name, text, image });
  } catch (error) {
    if (chatStatus) chatStatus.textContent = `发送失败：${error.message}`;
    chatInput.value = text;
    pendingChatImage = image;
    renderChatImagePreview();
  } finally {
    setChatComposerBusy(false);
  }
}

function setChatComposerBusy(isBusy) {
  chatForm?.classList.toggle("is-loading", isBusy);
  chatForm?.setAttribute("aria-busy", isBusy ? "true" : "false");
  if (chatSendButton) chatSendButton.disabled = isBusy;
  if (chatImageButton) chatImageButton.disabled = isBusy;
}

async function handleChatImageSelect() {
  const file = chatImageFile?.files?.[0];
  if (!file) {
    if (chatStatus) chatStatus.textContent = "未选择图片。";
    return;
  }
  try {
    await addChatImageFile(file);
  } catch (error) {
    if (chatStatus) chatStatus.textContent = `图片读取失败：${error?.message || "请重新选择图片"}`;
  } finally {
    chatImageFile.value = "";
  }
}

function openChatImagePicker() {
  if (!chatImageFile) return;
  if (chatStatus) chatStatus.textContent = "请选择要发送的图片。";
  openImageFilePicker(chatImageFile);
}

function openImageFilePicker(input) {
  if (!input) return;
  input.value = "";
  input.click();
}

async function addChatImageFile(file) {
  const imageFile = normalizeSupportedImageFile(file);
  if (!imageFile) {
    if (chatStatus) chatStatus.textContent = "只能发送 PNG、JPG、JPEG 或 WebP 图片";
    return;
  }
  if (imageFile.size > 8 * 1024 * 1024) {
    if (chatStatus) chatStatus.textContent = "图片不能超过 8MB";
    return;
  }
  pendingChatImage = await fileToDataUrl(imageFile);
  renderChatImagePreview();
  if (chatStatus) chatStatus.textContent = "图片已添加，输入消息后发送。";
}

function renderChatImagePreview() {
  if (!chatImagePreview) return;
  chatImagePreview.hidden = !pendingChatImage;
  chatImagePreview.replaceChildren();
  if (!pendingChatImage) return;

  const image = document.createElement("img");
  image.src = pendingChatImage;
  image.alt = "";
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "移除图片";
  remove.addEventListener("click", clearChatImagePreview);
  chatImagePreview.append(image, remove);
}

function clearChatImagePreview() {
  pendingChatImage = "";
  if (chatImagePreview) {
    chatImagePreview.hidden = true;
    chatImagePreview.replaceChildren();
  }
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsDataURL(file);
  });
}

function setupInteractionMotion() {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

  document.addEventListener("pointerdown", (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    const button = event.target.closest("button");
    if (!button || button.disabled || button.matches(".viewer-backdrop, .result-preview-button, .history-thumb")) return;
    if (window.getComputedStyle(button).position === "absolute") return;

    const bounds = button.getBoundingClientRect();
    const feedback = document.createElement("span");
    const diameter = Math.max(bounds.width, bounds.height) * 1.8;
    feedback.className = "tap-feedback";
    feedback.style.left = `${event.clientX - bounds.left}px`;
    feedback.style.top = `${event.clientY - bounds.top}px`;
    feedback.style.width = `${diameter}px`;
    feedback.style.height = `${diameter}px`;

    button.querySelectorAll(":scope > .tap-feedback").forEach((item) => item.remove());
    button.classList.add("tap-target");
    button.append(feedback);

    const cleanup = () => {
      feedback.remove();
      if (!button.querySelector(":scope > .tap-feedback")) button.classList.remove("tap-target");
    };
    feedback.addEventListener("animationend", cleanup, { once: true });
    setTimeout(cleanup, 520);
  }, { passive: true });
}

function renderChatMessages(messages) {
  const signature = chatMessageListSignature(messages);
  if (hasRenderedChatMessages && signature === renderedChatSignature) return;
  const shouldFollowLatest = !hasRenderedChatMessages || chatShouldFollowLatest || isChatNearLatest();
  chatShouldFollowLatest = shouldFollowLatest;
  const previousScrollTop = chatMessages.scrollTop;
  chatMessages.replaceChildren();
  messages.forEach((message) => appendChatMessage(message, { notify: false, followLatest: false }));
  const latest = messages[messages.length - 1];
  if (latest?.id) lastChatMessageId = latest.id;
  renderedChatSignature = signature;
  hasRenderedChatMessages = true;
  if (shouldFollowLatest) {
    restoreChatMessagesToBottomSoon();
  } else {
    chatMessages.scrollTop = Math.min(previousScrollTop, Math.max(0, chatMessages.scrollHeight - chatMessages.clientHeight));
  }
}

function handleIncomingChatMessage(message) {
  const isNewMessage = Boolean(message?.id && message.id !== lastChatMessageId);
  if (isNewMessage && !isChatDialogOpen()) {
    showChatNotification();
  }
  appendChatMessage(message, {
    notify: isNewMessage,
    followLatest: isChatDialogOpen() && isChatNearLatest()
  });
  if (message?.id) lastChatMessageId = message.id;
}

function appendChatMessage(message, options = {}) {
  if (!chatMessages || !message?.id) return;
  const escapedId = window.CSS?.escape ? CSS.escape(message.id) : message.id.replace(/"/g, "\\\"");
  if (chatMessages.querySelector(`[data-id="${escapedId}"]`)) return;
  const item = document.createElement("article");
  item.className = "chat-message";
  item.dataset.id = message.id;

  const meta = document.createElement("div");
  meta.className = "chat-message-meta";
  meta.textContent = `${message.name || "访客"} · ${formatTime(message.createdAt)}`;

  const text = document.createElement("p");
  text.textContent = message.text || "";

  item.append(meta);
  if (message.text) item.appendChild(text);
  if (message.image) {
    const imageUrl = message.imageThumbnailUrl || message.image;
    const originalUrl = message.imageOriginalUrl || message.image || imageUrl;
    const imageWrap = document.createElement("div");
    imageWrap.className = "chat-image";
    const image = document.createElement("img");
    image.src = imageUrl;
    image.alt = "";
    image.loading = "lazy";
    image.addEventListener("load", () => {
      if (chatShouldFollowLatest) restoreChatMessagesToBottomSoon();
    }, { once: true });
    image.addEventListener("click", () => openImageViewer(message.imagePreviewUrl || imageUrl, originalUrl, {
      thumbnailUrl: imageUrl,
      fallbackPreviewUrl: imageUrl
    }));
    const save = document.createElement("a");
    save.textContent = "保存图片";
    configureImageDownloadLink(save, originalUrl);
    imageWrap.append(image, save);
    item.appendChild(imageWrap);
  }
  chatMessages.appendChild(item);
  if (options.followLatest !== false) restoreChatMessagesToBottomSoon();
  if (options.notify && !isChatDialogOpen()) {
    showChatNotification();
  }
}

function showChatNotification() {
  if (!chatNotify) return;
  chatNotify.classList.add("has-new-message");
  chatNotify.setAttribute("aria-label", "打开飞鸽消息，有新消息");
  if (chatNotifyBadge) chatNotifyBadge.hidden = false;
}

function clearChatNotification() {
  if (!chatNotify) return;
  chatNotify.classList.remove("has-new-message");
  chatNotify.setAttribute("aria-label", "打开飞鸽消息");
  if (chatNotifyBadge) chatNotifyBadge.hidden = true;
}

function isChatDialogOpen() {
  return Boolean(chatDialog?.open);
}

async function openChatDialog() {
  if (!chatDialog) return;
  clearChatNotification();
  if (!chatDialog.open) chatDialog.showModal();
  document.body.classList.add("chat-dialog-open");
  chatShouldFollowLatest = true;
  startChatActivePolling();
  await startChat();
  restoreChatMessagesToBottomSoon();
  window.setTimeout(() => chatInput?.focus(), 0);
}

function closeChatDialog() {
  if (chatDialog?.open) chatDialog.close();
}

function handleChatDialogClosed() {
  stopChatActivePolling();
  document.body.classList.remove("chat-dialog-open");
  chatNotify?.focus();
}

function handleChatDialogBackdropClick(event) {
  if (event.target !== chatDialog) return;
  const shell = chatDialog.querySelector(".chat-dialog-shell");
  if (!shell) return;
  const rect = shell.getBoundingClientRect();
  const isOutside = event.clientX < rect.left
    || event.clientX > rect.right
    || event.clientY < rect.top
    || event.clientY > rect.bottom;
  if (isOutside) closeChatDialog();
}

async function initHistory() {
  const statusEpoch = referenceInteractionEpoch;
  clearLegacyHistoryCaches();
  const session = await authSessionPromise;
  if (!session?.user?.username) throw new Error("登录状态尚未确认，请先重试连接。");
  const cachedPage = await readCachedHistoryPage();
  const hasCachedHistory = cachedPage.items.length > 0;
  isInitialRailLoading = true;
  if (hasCachedHistory) {
    history = cachedPage.items;
    historyTotal = cachedPage.total;
    historyOffset = cachedPage.offset;
    renderHistory(false, { scrollToBottom: true });
  } else {
    renderHistory(true);
  }
  restoreHistoryListToBottomSoon();

  try {
    migrateLocalStorageHistory().catch((error) => console.warn("Failed to migrate local history", error));
    const initialLoads = createInitialHistoryLoadPair({
      loadHistory: () => hasCachedHistory && !cachedPage.requiresFullRefresh && cachedPage.dataVersion
        ? readIncrementalHistoryPage(cachedPage.dataVersion)
        : readHistoryPage("tail"),
      loadRail: loadInitialHistoryRail
    });
    const loadedPage = await initialLoads.history;
    const page = hasCachedHistory && !cachedPage.requiresFullRefresh && cachedPage.dataVersion && (loadedPage.deleted || loadedPage.dataVersion)
      ? incrementalHistorySnapshot(cachedPage, loadedPage)
      : loadedPage;
    if (hasCachedHistory && page.items.length === 0 && page.total === 0) {
      if (statusEpoch === referenceInteractionEpoch) {
        setStatus("服务端暂时没有读到历史记录，已保留本机缓存显示。", true);
      }
      restoreHistoryListToBottomSoon();
      return;
    }

    const shouldRenderServerPage = !hasCachedHistory || !historyPagesEquivalent(cachedPage, page);
    history = page.items;
    historyTotal = page.total;
    historyOffset = page.offset;
    writeCachedHistoryPage(page);
    if (shouldRenderServerPage) renderHistory(false, { scrollToBottom: true, forceScrollToBottom: true });
    startPendingHistorySync();
    startLatestHistorySync();
  } catch (error) {
    console.warn("Failed to load history from server", error);
    if (hasCachedHistory) {
      if (statusEpoch === referenceInteractionEpoch) {
        setStatus("历史接口暂时连接失败，已保留本机缓存显示。", true);
      }
      renderHistory(false, { scrollToBottom: true });
      renderCurrentHistoryRail();
    } else {
      throw error;
    }
  }
  resumePendingHistory();
  startPendingHistorySync();
  startLatestHistorySync();
}

function historyPagesEquivalent(left, right) {
  if (!left || !right) return false;
  if (Number(left.total || 0) !== Number(right.total || 0)) return false;
  if (Number(left.offset || 0) !== Number(right.offset || 0)) return false;
  const leftItems = Array.isArray(left.items) ? left.items : [];
  const rightItems = Array.isArray(right.items) ? right.items : [];
  if (leftItems.length !== rightItems.length) return false;
  return leftItems.every((item, index) => historyDisplaySignature(item) === historyDisplaySignature(rightItems[index]));
}

function historyDisplaySignature(record = {}) {
  return historyVisualSignature(record);
}

function clearLegacyHistoryCaches() {
  [HISTORY_KEY, ...LEGACY_HISTORY_CACHE_KEYS].forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore storage failures; cache cleanup is only for display freshness.
    }
  });
}

async function generate(options = {}) {
  const generationOptions = options && options.awaitCompletion === true ? options : {};
  const basePayload = readPayload();
  const decompose = basePayload.seedreamMode === "decompose";
  if (!decompose && !basePayload.prompt) {
    setStatus("请先输入提示词", true);
    return { submitted: false, message: "请先输入提示词" };
  }
  const maskError = maskEditDraftError({
    enabled: basePayload.editMode === "mask",
    model: basePayload.model,
    images: basePayload.images,
    maskImage: basePayload.maskImage
  });
  if (maskError) {
    setStatus(maskError, true);
    return { submitted: false, message: maskError };
  }
  if (basePayload.ratio === "original" && !basePayload.seedreamSizeMode && !basePayload.images.length) {
    setStatus("“保持原图”需要先添加至少一张参考图", true);
    return { submitted: false, message: "“保持原图”需要先添加至少一张参考图" };
  }
  if (!decompose && shouldConfirmNoReferenceGeneration(basePayload)) {
    pendingNoReferenceConfirmation = {
      key: noReferenceConfirmationKey(basePayload),
      expiresAt: Date.now() + 10000
    };
    setStatus("这条提示词像是需要参考图，但当前参考图为空；如果确认不需要参考图，请 10 秒内再次点击生成。", true);
    return { submitted: false, message: "当前提示词可能需要参考图；确认不需要后请再次生成" };
  }
  pendingNoReferenceConfirmation = null;
  const capabilityError = validateSelectedImageModelDraft(basePayload, selectedCount);
  if (capabilityError) {
    setStatus(capabilityError, true);
    return { submitted: false, message: capabilityError };
  }

  const statusEpoch = referenceInteractionEpoch;
  const payloads = isArkImageModel(basePayload.model)
    ? [{
        ...basePayload,
        sequential: !decompose && selectedCount > 1,
        outputCount: decompose ? 1 : selectedCount
      }]
    : buildGenerationPayloads(basePayload, selectedCount, createLocalId);
  const count = payloads.length;
  const taskEntries = payloads.map((payload) => ({ payload, localId: payload.localId || createLocalId() }));
  const tasks = taskEntries.map(({ payload, localId }, index) => generateOne(payload, index, {
    background: true,
    statusEpoch,
    localId
  }));

  setStatus(decompose ? "正在拆分图层…" : `已提交 ${count} 个生成任务，可以继续提交新任务。`);
  if (generationOptions.awaitCompletion) {
    await Promise.allSettled(tasks);
    const succeeded = taskEntries
      .map(({ localId }) => history.find((record) => record.localId === localId))
      .filter((record) => record?.status === "succeeded" && hasDisplayImage(record));
    if (!succeeded.length) {
      return { submitted: true, assets: [], message: "生成任务已结束，但没有成功图片" };
    }
    const projectId = String(generationOptions.assetProjectId || "").trim();
    if (!projectId) return { submitted: true, assets: [], message: "图片已生成，但没有指定入库项目" };
    const kind = ["character", "scene", "prop"].includes(String(generationOptions.assetKind || "").trim())
      ? String(generationOptions.assetKind).trim()
      : "other";
    const response = await postJson("/api/asset-library/batch", {
      operationId: `mandrama-generation:${projectId}:${createLocalId()}`,
      items: succeeded.slice(0, 4).map((record, index) => ({
        sourceType: "generation",
        sourceHistoryId: record.localId,
        idempotencyKey: `mandrama-generation:${record.localId}`,
        name: `${generationOptions.assetName || "AI 生成资产"}${succeeded.length > 1 ? ` ${index + 1}` : ""}`,
        kind,
        projectId,
        tags: ["AI生图", "漫剧资产"]
      }))
    });
    const assets = Array.isArray(response.assets) ? response.assets : [];
    setStatus(`生成完成，${assets.length} 张图片已存入漫剧资产库。`);
    return { submitted: true, assets };
  }
  if (!decompose) {
    Promise.allSettled(tasks).then(() => {
      if (statusEpoch === referenceInteractionEpoch) {
        setStatus(`${count} 个生成任务已处理完成，结果已写入生成记录。`);
      }
    });
  }
  return { submitted: true, assets: [] };
}

async function generateOne(payload, index, options = {}) {
  const statusEpoch = Number.isFinite(options.statusEpoch) ? options.statusEpoch : referenceInteractionEpoch;
  const localId = options.localId || createLocalId();
  payload = { ...payload, localId };
  if (requirementImageHandoffPrompt && payload.prompt === requirementImageHandoffPrompt) {
    recordRequirementGenerationHistoryId(localId);
  }
  activeHistoryId = localId;
  await upsertHistory({
    localId,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: "submitting",
    payload,
    estimatedSeconds: estimateSeconds(payload),
    raw: {}
  }, { render: false, persist: false });
  scheduleHistoryRender(false, { scrollToBottom: true });

  const batchLabel = payload.batchTotal > 1 ? `${payload.batchTotal} 张图片` : "图片";
  setStatus(payload.seedreamMode === "decompose" ? "正在拆分图层…" : `正在提交${batchLabel}生成任务...`);
  setRaw({});
  setImage(null);
  taskId.textContent = "任务创建中";

  try {
    const timeoutMs = isGptImage26(payload.model) || payload.model === "gpt-image-2"
      || payload.model.startsWith("nano-banana")
      || isArkImageModel(payload.model)
      ? CLIPROXY_GENERATE_TIMEOUT_MS
      : API_GENERATE_TIMEOUT_MS;
    const requestPayload = Array.isArray(payload.referenceAssetIds)
      ? {
          ...payload,
          images: payload.images.map((image, imageIndex) => (
            payload.referenceAssetIds[imageIndex] ? "" : image
          ))
        }
      : payload;
    const created = await postJson("/api/generate", requestPayload, { timeoutMs });
    setRaw(created);

    await upsertHistory({
      localId,
      id: created.id,
      updatedAt: new Date().toISOString(),
      status: created.status || "created",
      progress: created.progress,
      estimatedSeconds: estimateSeconds(payload),
      raw: created,
      optimizedPrompt: created.optimizedPrompt
    }, { render: false, persist: false });
    if (!updateHistoryRecordCard(localId)) scheduleHistoryRender(false, { restoreListScroll: true });

    if (created.id) taskId.textContent = `任务 ID：${created.id}`;

    if (created.status === "succeeded") {
      await finish(created, localId, { persist: "background" });
      return;
    }

    if (created.status === "failed" || created.status === "violation") {
      throw new Error(created.error || `任务${created.status}`);
    }

    if (payload.replyType === "json") {
      if (statusEpoch === referenceInteractionEpoch) {
        setStatus(`当前状态：${created.status || "未知"}。如果接口返回 running，请改用异步轮询。`);
      }
      return;
    }

    const result = await pollResult(created.id, localId, { silent: options.background });
    if (result) {
      await finish(result, localId, { silent: options.background, persist: "background" });
    }
  } catch (error) {
    console.error(error);
    await upsertHistory({
      localId,
      updatedAt: new Date().toISOString(),
      status: "failed",
      error: error.message || "生成失败"
    }, { render: false, persist: "background" });
    if (!updateHistoryRecordCard(localId)) scheduleHistoryRender(false, { restoreListScroll: true });
    if ((!options.background || activeHistoryId === localId) && statusEpoch === referenceInteractionEpoch) {
      setStatus(localizedErrorText(error.message || "生成失败"), true);
    }
  }
}

async function pollResult(id, localId, options = {}) {
  if (!id) throw new Error("接口没有返回任务 ID");
  const pollKey = `${localId || ""}:${id}`;
  if (activeResultPolls.has(pollKey)) return null;
  activeResultPolls.add(pollKey);

  try {
    let transientErrors = 0;
    const seedreamLayers = history.find(item => item.localId === localId)?.payload?.seedreamMode === "decompose";
    const maxAttempts = seedreamLayers ? Math.max(MAX_POLL_ATTEMPTS, 300) : MAX_POLL_ATTEMPTS;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      await wait(POLL_INTERVAL_MS);

      try {
        const result = await getJson(resultRequestPath(id, localId));
        transientErrors = 0;
        if (!options.silent) setRaw(result);

        await upsertHistory({
          localId,
          id,
          updatedAt: new Date().toISOString(),
          status: result.status || "running",
          progress: result.progress,
          estimatedSeconds: estimateSeconds(history.find((item) => item.localId === localId)?.payload || {}),
          raw: result,
          url: resultImageUrls(result)[0],
          optimizedPrompt: result.optimizedPrompt,
          error: result.error || ""
        }, { render: false, persist: false });
        if (!updateHistoryRecordCard(localId)) scheduleHistoryRender(false, { restoreListScroll: true });

        if (result.status === "succeeded") return result;
        if (result.status === "failed" || result.status === "violation") {
          const failure = new Error(result.error || `任务${result.status}`);
          failure.fatal = true;
          throw failure;
        }

        const progress = Number.isFinite(result.progress) ? `${result.progress}%` : "处理中";
        if (!options.silent) setStatus(`正在生成... ${progress}`);
      } catch (error) {
        if (isFatalPollError(error)) throw error;

        const synced = await syncRecordFromServerHistory(localId, { silent: true });
        if (synced?.status === "succeeded") return historyRecordToResult(synced);

        transientErrors += 1;
        await upsertHistory({
          localId,
          id,
          updatedAt: new Date().toISOString(),
          status: "running",
          error: "",
          estimatedSeconds: estimateSeconds(history.find((item) => item.localId === localId)?.payload || {})
        }, { render: false, persist: false });
        if (!updateHistoryRecordCard(localId)) scheduleHistoryRender(false, { restoreListScroll: true });

        if (!options.silent) {
          setStatus(`结果查询暂时失败，正在重试（${transientErrors}/${MAX_TRANSIENT_POLL_ERRORS}）：${error.message}`);
        }

        if (transientErrors >= MAX_TRANSIENT_POLL_ERRORS) {
          throw new Error(`结果查询连续失败：${error.message}`);
        }
      }
    }

    await upsertHistory({
      localId,
      id,
      updatedAt: new Date().toISOString(),
      status: "running",
      error: ""
    }, { render: false, persist: false });
    if (!updateHistoryRecordCard(localId)) scheduleHistoryRender(false, { restoreListScroll: true });
    await syncRecordFromServerHistory(localId, { silent: true });
    if (!options.silent) setStatus("轮询已暂停，任务可能仍在后台生成；刷新页面后会继续查询。");
    return null;
  } finally {
    activeResultPolls.delete(pollKey);
  }
}

function isFatalPollError(error) {
  return Boolean(error?.fatal);
}

function resumePendingHistory() {
  const pendingRecords = history.filter((record) => shouldResumeRecord(record));
  pendingRecords.forEach((record) => {
    pollResult(record.id, record.localId, { silent: true })
      .then((result) => completePolledResult(result, record.localId, { silent: true }))
      .then(() => refreshHistoryRecordDisplay(record.localId, { restoreListScroll: true }))
      .catch((error) => {
        console.warn("Resume polling failed", error);
      });
  });
  history
    .filter((record) => isPendingStatus(record.status) && !record.id)
    .forEach((record) => {
      syncRecordFromServerHistory(record.localId, { silent: true }).catch((error) => {
        console.warn("Resume history sync failed", error);
      });
    });
}

function startPendingHistorySync() {
  if (pendingSyncTimer) return;
  pendingSyncTimer = window.setInterval(syncPendingHistoryFromServer, PENDING_SYNC_INTERVAL_MS);
  syncPendingHistoryFromServer().catch((error) => {
    console.warn("Initial pending history sync failed", error);
  });
}

function startLatestHistorySync() {
  if (historyLiveSyncTimer) return;
  historyLiveSyncTimer = window.setInterval(requestLatestHistorySync, HISTORY_LIVE_SYNC_INTERVAL_MS);
  window.setTimeout(requestLatestHistorySync, 1200);
}

function requestLatestHistorySync() {
  if (document.hidden || !appInitialized) return;
  syncLatestHistoryFromServer().catch((error) => {
    console.warn("Latest history sync failed", error);
  });
}

async function syncLatestHistoryFromServer() {
  if (isSyncingLatestHistory || document.hidden) return;
  isSyncingLatestHistory = true;
  try {
    const wasNearLatest = isHistoryListNearLatest();
    const listScrollTop = currentHistoryListScrollTop();
    const page = await readHistoryPage("tail", HISTORY_LIVE_SYNC_PAGE_SIZE);
    const previousById = new Map(history.map((record) => [record.localId, record]));
    const merged = mergeHistorySyncPage({
      history,
      pageItems: page.items,
      total: page.total,
      offset: historyOffset,
      isNearLatest: wasNearLatest
    });

    if (!merged.changed) {
      historyTotal = Math.max(historyTotal || 0, merged.historyTotal || 0);
      return;
    }

    history = merged.history;
    historyTotal = merged.historyTotal;
    historyOffset = Math.min(historyOffset, Math.max(0, historyTotal - history.length));
    writeCachedHistoryPage({ items: history, total: historyTotal, offset: historyOffset });
    mergeRecordsIntoRailHistory(page.items);

    if (merged.shouldScrollToLatest) {
      hideHistoryNewRecordsNotice();
      scheduleHistoryRender(false, { scrollToBottom: true });
    } else {
      const changedIds = latestSyncChangedIds(page.items, previousById);
      const canPatchInPlace = !merged.hasNewRecords && changedIds.length > 0
        && changedIds.every((localId) => updateHistoryRecordCard(localId));
      if (!canPatchInPlace) scheduleHistoryRender(false, { listScrollTop });
      if (merged.hasNewRecords) showHistoryNewRecordsNotice();
    }

    resumePendingHistory();
    startPendingHistorySync();
  } finally {
    isSyncingLatestHistory = false;
    requestHistoryRailRefresh();
  }
}

function isChatNearLatest() {
  if (!chatMessages) return true;
  return isScrollNearLatest(chatMessages);
}

function handleChatScroll() {
  chatShouldFollowLatest = isChatNearLatest();
}

function restoreChatMessagesToBottomSoon() {
  if (!chatMessages) return;
  const restoreOnce = () => {
    if (!isChatDialogOpen()) return;
    chatMessages.scrollTop = Math.max(0, chatMessages.scrollHeight - chatMessages.clientHeight);
  };
  restoreOnce();
  requestAnimationFrame(restoreOnce);
  setTimeout(restoreOnce, 80);
  setTimeout(restoreOnce, 240);
}

function latestSyncChangedIds(pageItems, previousById) {
  const changedIds = [];
  const currentById = new Map(history.map((record) => [record.localId, record]));
  pageItems.forEach((record) => {
    if (!record?.localId) return;
    const previous = previousById.get(record.localId);
    const current = currentById.get(record.localId);
    if (!previous || !current) {
      changedIds.push(record.localId);
      return;
    }
    if (historyVisualSignature(previous) !== historyVisualSignature(current)) changedIds.push(record.localId);
  });
  return [...new Set(changedIds)];
}

function isHistoryListNearLatest() {
  if (!historyList) return true;
  const remaining = historyList.scrollHeight - historyList.scrollTop - historyList.clientHeight;
  return remaining <= 180;
}

async function syncPendingHistoryFromServer() {
  if (isSyncingPendingHistory) return;
  const pendingRecords = history.filter(shouldSyncPendingHistoryRecord);
  if (!pendingRecords.length) return;

  isSyncingPendingHistory = true;
  try {
    const syncedBatchGroups = new Set();
    for (const record of pendingRecords) {
      if (record.payload?.batchGroupId && Number(record.payload?.batchTotal || 1) > 1) {
        if (syncedBatchGroups.has(record.payload.batchGroupId)) continue;
        syncedBatchGroups.add(record.payload.batchGroupId);
        await syncBatchRecordStatuses(record);
      } else {
        await syncSinglePendingRecord(record);
      }
    }
  } finally {
    isSyncingPendingHistory = false;
  }
}

function shouldSyncPendingHistoryRecord(record) {
  if (isStalePendingRecord(record)) return false;
  if (record.payload?.batchGroupId && Number(record.payload?.batchTotal || 1) > 1) {
    return batchRecords(record).some((item) => isPendingStatus(item.status) && !hasDisplayImage(item));
  }
  return isPendingStatus(record.status) && !hasDisplayImage(record);
}

async function syncSinglePendingRecord(record) {
  const listScrollTop = currentHistoryListScrollTop();
  const synced = await syncRecordFromServerHistory(record.localId, { silent: true, render: false });
  if (!synced) return;
  if (synced.status === "succeeded") {
    await finish(historyRecordToResult(synced), synced.localId, { silent: true, render: false });
    refreshHistoryRecordDisplay(synced.localId, { listScrollTop });
    return;
  }
  if (synced.id && shouldResumeRecord(synced)) {
    pollResult(synced.id, synced.localId, { silent: true })
      .then((result) => completePolledResult(result, synced.localId, { silent: true }))
      .then(() => refreshHistoryRecordDisplay(synced.localId, { listScrollTop }))
      .catch((error) => {
        console.warn("Pending synced polling failed", error);
      });
  }
}

async function syncBatchRecordStatuses(record) {
  const listScrollTop = currentHistoryListScrollTop();
  const before = stableBatchGroupSignature(record);
  const related = await syncRelatedRecordsFromServer(record, { render: false });
  let changed = stableBatchGroupSignature(record) !== before;
  const changedIds = new Set();

  for (const item of related) {
    if (!item?.id || !isPendingStatus(item.status) || hasDisplayImage(item)) continue;
    const result = await getJson(resultRequestPath(item.id, item.localId)).catch(() => null);
    if (!result) continue;
    const urls = resultImageUrls(result);
    if (result.status === "succeeded" && urls.length) {
      await finish(result, item.localId, { silent: true, render: false });
      changed = true;
      changedIds.add(item.localId);
    } else if (result.status === "failed" || result.status === "violation") {
      await upsertHistory({
        localId: item.localId,
        id: item.id,
        updatedAt: new Date().toISOString(),
        status: result.status,
        error: result.error || item.error || "生成失败",
        raw: result
      }, { render: false });
      changed = true;
      changedIds.add(item.localId);
    }
  }

  if (changed) {
    sortHistoryOldestFirst(history);
    writeCachedHistoryPage({ items: history, total: historyTotal || history.length, offset: historyOffset });
    let locallyUpdated = false;
    changedIds.forEach((localId) => {
      locallyUpdated = updateHistoryRecordCard(localId) || locallyUpdated;
    });
    if (!locallyUpdated) scheduleHistoryRender(false, { listScrollTop });
  }
}

async function completePolledResult(result, localId, options = {}) {
  if (!result || result.status !== "succeeded") return null;
  await finish(result, localId, options);
  return result;
}

function shouldResumeRecord(record) {
  if (!record?.id || record.url) return false;
  if (isStalePendingRecord(record)) return false;
  if (isPendingStatus(record.status)) return true;
  return record.status === "failed" && /bad gateway|timeout|超时|查询|轮询/i.test(record.error || "");
}

function isPendingStatus(status) {
  return status === "running" || status === "submitting" || status === "created";
}

function isStalePendingRecord(record) {
  if (!isPendingStatus(record?.status)) return false;
  const timestamp = recordTime({ createdAt: record.updatedAt || record.createdAt });
  return timestamp > 0 && Date.now() - timestamp > 24 * 60 * 60 * 1000;
}

function canApplyResultData(record) {
  return record?.status === "failed" && /enqueueHistorySave|history|generate/i.test(record.error || "");
}

async function refreshRecordResult(localId, options = {}) {
  if (!options.silent) resultImageRefreshTracker.reset(localId);
  const index = history.findIndex((item) => item.localId === localId);
  if (index === -1) return null;

  const record = history[index];
  if (!record.id) {
    if (!options.silent) setStatus("这条记录没有任务 ID，无法重新查询结果", true);
    return null;
  }

  if (!options.silent) setStatus("正在重新查询这条记录的后台结果...");
  let result;
  try {
    result = await getJson(resultRequestPath(record.id, record.localId));
  } catch (error) {
    const synced = await syncRecordFromServerHistory(localId, { silent: true });
    if (synced?.status === "succeeded") {
      if (!options.silent) setStatus("已从服务器历史同步到生成结果。");
      return historyRecordToResult(synced);
    }
    throw error;
  }
  const url = resultImageUrls(result)[0];
  if (result.status === "succeeded" && url) {
    await finish(result, localId, { silent: options.silent, render: options.render });
    if (!options.silent) setStatus("结果已刷新，图片已保存到生成记录。");
    return result;
  }
  const resultImage = result.status === "succeeded" && url
    ? await loadImageFromUrl(imageDisplayUrl(url)).catch((error) => {
      console.warn("Failed to inspect refreshed image", error);
      return null;
    })
    : null;
  const thumbnailUrl = resultImage
    ? await createThumbnailDataUrlFromImage(resultImage).catch((error) => {
      console.warn("Failed to create refreshed thumbnail", error);
      return "";
    })
    : "";
  const measuredSize = resultImage ? `${resultImage.naturalWidth || resultImage.width}x${resultImage.naturalHeight || resultImage.height}` : "";
  const measuredResolution = inferResolution(measuredSize);

  await upsertHistory({
    localId,
    id: record.id,
    updatedAt: new Date().toISOString(),
    status: result.status || record.status || "running",
    progress: result.progress,
    raw: result,
    url: url || record.url,
    previewUrl: record.previewUrl,
    thumbnailUrl: thumbnailUrl || record.thumbnailUrl,
    payload: {
      ...(record.payload || {}),
      aspectRatio: record.payload?.aspectRatio || measuredSize,
      resolution: record.payload?.resolution || measuredResolution
    },
    error: result.error || ""
  }, { render: options.render !== false });

  if (result.status === "succeeded" && url) {
    if (!options.silent) setStatus("结果已刷新，图片地址已更新。");
  } else if (result.status === "failed" || result.status === "violation") {
    if (!options.silent) setStatus(result.error || `任务${result.status}`, true);
  } else if (!options.silent) {
    setStatus(`后台当前状态：${result.status || "未知"}，稍后会继续刷新。`);
  }

  return result;
}

async function refreshHistoryResult(record) {
  if (isPendingStatus(record.status)) {
    return refetchBackendHistory(record);
  }

  const items = batchRecords(record).filter((item) => item.id);
  if (items.length <= 1) {
    return refreshRecordResult(record.localId);
  }
  await Promise.allSettled(items.map((item) => refreshRecordResult(item.localId, { silent: true })));
  setStatus("这一组结果已刷新。");
  renderHistory();
}

async function refetchBackendHistory(record) {
  setStatus("正在重新获取后台记录...");
  const restoreScroll = rememberScrollPosition();
  const related = await syncRelatedRecordsFromServer(record, { render: false });
  if (!related.length) {
    setStatus("后台暂时没有找到这组记录的更新。");
    return null;
  }

  let completed = 0;
  for (const item of related) {
    const result = item.id
      ? await getJson(resultRequestPath(item.id, item.localId)).catch(() => historyRecordToResult(item))
      : historyRecordToResult(item);
    if (result?.status === "succeeded" || item.status === "succeeded") {
      await finish(resultImageUrls(result).length ? result : historyRecordToResult(item), item.localId, { silent: true, render: false });
      completed += 1;
    } else if (result?.status === "failed" || result?.status === "violation") {
      await upsertHistory({
        localId: item.localId,
        id: item.id,
        updatedAt: new Date().toISOString(),
        status: result.status,
        error: result.error || item.error || "生成失败",
        raw: result
      }, { render: false });
    }
  }

  renderHistory(false, { restoreListScroll: true });
  restoreScroll();
  renderCurrentHistoryRail();
  setStatus(completed > 0
    ? `已重新获取后台记录，${completed} 条结果已同步。`
    : `已重新获取后台记录，当前状态：${statusLabel(related[0].status)}。`);
  return related[0];
}

async function syncRelatedRecordsFromServer(record, options = {}) {
  const batchGroupId = record.payload?.batchGroupId;
  let candidates = [];

  if (batchGroupId) {
    const rawPage = await getJson(`/api/history?raw=1&batchGroupId=${encodeURIComponent(batchGroupId)}`);
    candidates = Array.isArray(rawPage.items) ? rawPage.items : [];
  }

  if (!candidates.length) {
    const localIds = new Set(batchRecords(record).map((item) => item.localId).filter(Boolean));
    const tailPage = await readHistoryPage("tail", 150);
    candidates = tailPage.items.filter((item) => (
      localIds.has(item.localId)
      || (batchGroupId && item.payload?.batchGroupId === batchGroupId)
    ));
    if (!candidates.length) {
      candidates = findLikelyBackendRecords(record, tailPage.items);
    }
  }

  if (!candidates.length && record.localId) {
    const single = await syncRecordFromServerHistory(record.localId, { silent: true });
    if (single) candidates = [single];
  }

  if (batchGroupId && candidates.length) {
    const total = Math.max(
      batchTotal(record),
      ...candidates.map((item) => Number(item.payload?.batchTotal || 1))
    );
    candidates = mergeBatchItems(candidates, total);
  }

  candidates.forEach(mergeServerHistoryRecord);
  sortHistoryOldestFirst(history);
  writeCachedHistoryPage({ items: history, total: historyTotal || history.length, offset: historyOffset });
  mergeRecordsIntoRailHistory(candidates);
  if (options.render !== false) renderHistory(false, { restoreListScroll: true });
  return candidates;
}

function findLikelyBackendRecords(record, records) {
  const createdAt = recordTime(record);
  const prompt = normalizeMatchText(record.payload?.prompt || "");
  const model = record.payload?.model || "";
  const ratio = displayRatio(record.payload || {});
  const total = batchTotal(record);
  return records
    .filter((item) => {
      const payload = item.payload || {};
      const timeDelta = Math.abs(recordTime(item) - createdAt);
      return timeDelta <= 12 * 60 * 1000
        && (!model || payload.model === model)
        && (!ratio || displayRatio(payload) === ratio)
        && normalizeMatchText(payload.prompt || "").includes(prompt.slice(0, 24))
        && Number(payload.batchTotal || total || 1) === total;
    })
    .sort((a, b) => batchOrderValue(a) - batchOrderValue(b))
    .slice(0, total);
}

function normalizeMatchText(value) {
  return String(value || "").replace(/\s+/g, "").toLowerCase();
}

function mergeServerHistoryRecord(record) {
  if (!record?.localId) return;
  const index = history.findIndex((item) => item.localId === record.localId);
  if (index >= 0) {
    history[index] = mergeHistoryRecordForDisplay(history[index], record);
  } else {
    history.push(record);
    historyTotal += 1;
  }
}

async function syncPendingHistoryRecord(localId) {
  const synced = await syncRecordFromServerHistory(localId);
  if (!synced) {
    const rawResult = readRawResult();
    if (activeHistoryId === localId && rawResult?.status === "succeeded") {
      await finish(rawResult, localId);
      setStatus("已用当前结果数据同步到生成记录。");
      return rawResult;
    }
    setStatus("服务器暂时还没有这条记录的更新。");
    return null;
  }
  if (synced.status === "succeeded") {
    await finish(historyRecordToResult(synced), synced.localId);
    setStatus("已同步到生成结果。");
    return synced;
  }
  if (synced.id) {
    setStatus("已同步到任务 ID，正在刷新结果...");
    await refreshRecordResult(synced.localId).catch((error) => setStatus(error.message, true));
  } else {
    setStatus(`服务器记录当前状态：${statusLabel(synced.status)}。`);
  }
  return synced;
}

async function applyRawResultToHistoryRecord(localId) {
  const record = history.find((item) => item.localId === localId);
  if (!record) return null;

  let result = readRawResult();
  const canUseCurrentRaw = result?.status === "succeeded"
    && result.results?.[0]?.url
    && (!record.id || !result.id || String(result.id) === String(record.id));
  if (!canUseCurrentRaw) {
    result = readManualResultInput();
  }
  if (result?.status !== "succeeded" || !result.results?.[0]?.url) {
    setStatus("没有可应用的成功图片。请粘贴结果 JSON 或图片 URL。", true);
    return null;
  }
  if (record.id && result.id && String(result.id) !== String(record.id)) {
    setStatus("结果任务 ID 和这条历史记录不一致，已拒绝应用。", true);
    return null;
  }
  await finish(result, localId);
  setStatus("已把当前结果数据应用到这条记录。");
  return result;
}

function readManualResultInput() {
  const input = window.prompt("粘贴结果 JSON 或图片 URL");
  if (!input) return null;
  const value = input.trim();
  if (/^https?:\/\//i.test(value)) {
    return {
      id: `manual-${Date.now()}`,
      status: "succeeded",
      progress: 100,
      results: [{ url: value }]
    };
  }

  try {
    const parsed = JSON.parse(value);
    const url = parsed.results?.[0]?.url || parsed.data?.[0]?.url || parsed.url;
    if (!url) return parsed;
    return {
      ...parsed,
      status: parsed.status || "succeeded",
      progress: parsed.progress ?? 100,
      results: parsed.results || [{ url }]
    };
  } catch {
    return null;
  }
}

async function syncRecordFromServerHistory(localId, options = {}) {
  try {
    const record = await readHistoryRecord(localId);
    if (!record?.localId) return null;

    const index = history.findIndex((item) => item.localId === record.localId);
    if (index >= 0) {
      history[index] = mergeHistoryRecordForDisplay(history[index], record);
    } else {
      history.push(record);
      historyTotal += 1;
    }
    sortHistoryOldestFirst(history);
    writeCachedHistoryPage({ items: history, total: historyTotal || history.length, offset: historyOffset });
    mergeRecordsIntoRailHistory([record]);
    if (options.render !== false) renderHistory();

    if (!options.silent && record.status === "succeeded") {
      setStatus("已从服务器同步到生成结果。");
    }
    return record;
  } catch (error) {
    if (!options.silent) setStatus(`同步服务器记录失败：${error.message}`, true);
    return null;
  }
}

function historyRecordToResult(record) {
  const rawResults = Array.isArray(record.raw?.results) && record.raw.results.length
    ? record.raw.results
    : (record.url ? [{ url: record.url }] : []);
  return {
    ...(record.raw || {}),
    id: record.id,
    status: record.status,
    progress: record.progress,
    results: rawResults,
    url: record.url || record.raw?.url || "",
    previewUrl: record.previewUrl,
    thumbnailUrl: record.thumbnailUrl,
    storedImage: record.storedImage,
    storedPreview: record.storedPreview,
    storedThumbnail: record.storedThumbnail,
    cosImageKey: record.cosImageKey,
    cosPreviewKey: record.cosPreviewKey,
    cosThumbnailKey: record.cosThumbnailKey,
    archiveStatus: record.archiveStatus,
    archiveError: record.archiveError,
    optimizedPrompt: record.optimizedPrompt,
    error: record.error || ""
  };
}

async function finish(result, localId, options = {}) {
  const resultUrls = resultImageUrls(result);
  const url = resultUrls[0];
  const persistMode = options.persist ?? "background";
  if (!url) {
    await upsertHistory({
      localId,
      updatedAt: new Date().toISOString(),
      status: "succeeded",
      raw: result
    }, { render: false, persist: persistMode });
    if (options.render !== false) refreshHistoryRecordDisplay(localId, { restoreListScroll: true });
    if (!options.silent || activeHistoryId === localId) setStatus("任务成功，但返回里没有图片 URL", true);
    return;
  }

  const baseRecord = history.find((item) => item.localId === localId) || {};
  const basePayload = baseRecord.payload || {};
  const effectiveBaseBatchTotal = editableBatchCount(baseRecord);
  const baseBatchIndex = effectiveBaseBatchTotal > 1 ? Number(basePayload.batchIndex || 0) : 0;
  const isSingleBatchItem = resultUrls.length === 1 && effectiveBaseBatchTotal > 1;
  const batchTotal = Math.max(effectiveBaseBatchTotal, resultUrls.length);
  const batchGroupId = batchTotal > 1 ? (basePayload.batchGroupId || localId) : undefined;
  const savedRecords = [];

  for (let index = 0; index < resultUrls.length; index += 1) {
    const itemUrl = resultUrls[index];
    const itemBatchIndex = isSingleBatchItem ? Math.max(1, baseBatchIndex || 1) : index + 1;
    const itemLocalId = index === 0 ? localId : `${localId}-result-${itemBatchIndex}`;
    const existingItem = history.find((item) => item.localId === itemLocalId) || {};
    const itemRecord = await upsertHistory({
      localId: itemLocalId,
      id: index === 0 ? (result.id || baseRecord.id) : `${result.id || baseRecord.id || localId}-${itemBatchIndex}`,
      createdAt: index === 0 ? baseRecord.createdAt : (baseRecord.createdAt || new Date().toISOString()),
      updatedAt: new Date().toISOString(),
      status: "succeeded",
      progress: 100,
      raw: {
        ...result,
        results: [{ url: itemUrl }],
        allResults: resultUrls.map((resultUrl) => ({ url: resultUrl }))
      },
      url: itemUrl,
      previewUrl: index === 0 ? (result.previewUrl || baseRecord.previewUrl || "") : "",
      thumbnailUrl: index === 0 ? (result.thumbnailUrl || existingItem.thumbnailUrl || "") : "",
      storedImage: index === 0 ? (result.storedImage || existingItem.storedImage) : undefined,
      storedPreview: index === 0 ? (result.storedPreview || existingItem.storedPreview) : undefined,
      storedThumbnail: index === 0 ? (result.storedThumbnail || existingItem.storedThumbnail) : undefined,
      cosImageKey: index === 0 ? (result.cosImageKey || existingItem.cosImageKey) : undefined,
      cosPreviewKey: index === 0 ? (result.cosPreviewKey || existingItem.cosPreviewKey) : undefined,
      cosThumbnailKey: index === 0 ? (result.cosThumbnailKey || existingItem.cosThumbnailKey) : undefined,
      archiveStatus: index === 0 ? (result.archiveStatus || existingItem.archiveStatus) : undefined,
      archiveError: index === 0 ? (result.archiveError || "") : undefined,
      outputSize: result.outputSize || existingItem.outputSize || baseRecord.outputSize || "",
      ...(result.requestedOutputSize ? { requestedOutputSize: result.requestedOutputSize } : {}),
      ...(result.preservesTransparency === true ? { preservesTransparency: true } : {}),
      optimizedPrompt: result.optimizedPrompt || baseRecord.optimizedPrompt,
      payload: {
        ...payloadWithoutBatchFields(basePayload),
        ...(batchTotal > 1 ? {
          batchGroupId,
          batchIndex: itemBatchIndex,
          batchTotal
        } : {})
      }
    }, { render: false, persist: persistMode });
    savedRecords.push(itemRecord);
  }
  if (options.render !== false) {
    const updated = savedRecords.some((record) => updateHistoryRecordCard(record?.localId));
    if (!updated) scheduleHistoryRender(false, { scrollToBottom: true });
  }
  if (!options.silent || activeHistoryId === localId) {
    const savedRecord = savedRecords[0];
    setImage((usesTransparentOriginal(savedRecord) ? savedRecord?.url : savedRecord?.previewUrl) || url);
    if (result.layerDecomposition) {
      setStatus("拆分完成，选择历史记录中的「查看图层」查看结果。");
    } else {
      setStatus(savedRecord?.url?.startsWith("/api/stored-image")
        ? (archiveStatusText(savedRecord) || "生成成功，图片已保存到服务器。")
        : `生成成功，${resultUrls.length} 张结果已保存到生成记录。`);
    }
  }
}

function payloadWithoutBatchFields(payload = {}) {
  const {
    batchGroupId,
    batchIndex,
    batchTotal,
    ...rest
  } = payload;
  return rest;
}

function readPayload() {
  const prompt = form.prompt.value.trim();
  const model = activeGenerationModel(form.model.value);
  const isBanana = model.startsWith("nano-banana") || model.startsWith("gemini-nano-banana-2.1");
  const aspectRatio = isBanana ? selectedRatio : currentAspectRatio();
  const maskEnabled = Boolean(form.maskEdit?.checked && supportsMaskEditModel(model));
  const maskDraft = maskEditPayload({
    enabled: maskEnabled,
    model,
    images: references,
    maskImage
  });
  const maskFields = maskDraft.error
    ? { editMode: maskEnabled ? "mask" : "", maskImage }
    : maskDraft.fields;

  return {
    model,
    ...(isGptImage26(model) ? { quality: "high" } : {}),
    prompt,
    originalPrompt: "",
    images: [...references],
    referenceAssetIds: references.map((reference) => (
      imageStudioAssetSelections.find((asset) => asset.referenceUrl === reference)?.id || ""
    )),
    referenceThumbnails: [...referencePreviews],
    referenceSourceKeys: [...referenceSourceKeys],
    referenceDimensions: referenceDimensions.map((size) => normalizeReferenceSize(size)),
    referenceSize: selectedRatio === "original" ? normalizeReferenceSize(referenceDimensions[0]) : undefined,
    aspectRatio,
    imageSize: isBanana ? form.resolution.value : undefined,
    ratio: selectedRatio,
    resolution: form.resolution.value,
    optimizePrompt: form.optimizePrompt.checked,
    webSearch: Boolean(form.webSearch?.checked),
    replyType: form.replyType.value,
    ...maskFields,
    ...(isSeedream55(model) ? seedream55PayloadOptions(seedreamOptions, normalizeReferenceSize(referenceDimensions[0])) : {})
  };
}

const ARK_IMAGE_UI_CAPABILITIES = Object.freeze({
  "doubao-seedream-5-5-261028": Object.freeze({
    label: "即梦 5.5",
    maxReferences: 10,
    resolutions: Object.freeze(["1K", "1.5K", "2K"]),
    defaultResolution: "2K",
    maxOutputs: 1,
    webSearch: false
  }),
  "doubao-seedream-5-0-pro-260628": Object.freeze({
    label: "Seedream 5 Pro",
    maxReferences: 10,
    resolutions: Object.freeze(["1K", "2K"]),
    maxOutputs: 1,
    webSearch: false
  }),
  "doubao-seedream-5-0-260128": Object.freeze({
    label: "Seedream 5 Lite",
    maxReferences: 14,
    resolutions: Object.freeze(["2K", "3K", "4K"]),
    maxOutputs: 4,
    webSearch: true
  }),
  "doubao-seedream-4-5-251128": Object.freeze({
    label: "Seedream 4.5",
    maxReferences: 14,
    resolutions: Object.freeze(["2K", "4K"]),
    maxOutputs: 4,
    webSearch: false
  })
});

function isArkImageModel(model) {
  return Object.hasOwn(ARK_IMAGE_UI_CAPABILITIES, normalizeGenerationModel(model));
}

function referenceLimitForMode(model, mode) {
  if (isSeedream55(model) && mode === "decompose") return 1;
  return ARK_IMAGE_UI_CAPABILITIES[model]?.maxReferences || REFERENCE_IMAGE_LIMIT;
}

function currentReferenceLimit() {
  return referenceLimitForMode(normalizeGenerationModel(form.model.value), seedreamOptions.mode);
}

function isSeedreamDecompose() {
  return isSeedream55(form.model.value) && seedreamOptions.mode === "decompose";
}

function eligibleComposerReferenceFile(file) {
  const normalized = normalizeSupportedImageFile(file);
  return normalized && (!isSeedreamDecompose() || ["image/png", "image/jpeg"].includes(normalized.type))
    ? normalized : null;
}

function composerReferenceFormatMessage() {
  return isSeedreamDecompose()
    ? "请选择一张 PNG 或 JPEG 原图用于拆分。"
    : "请选择 PNG、JPG、JPEG 或 WebP 图片。";
}

function validateSelectedImageModelDraft(payload, outputCount) {
  const capability = ARK_IMAGE_UI_CAPABILITIES[payload.model];
  if (!capability) return "";
  if (payload.seedreamMode) {
    const issue = seedream55DraftError(payload, seedreamLayerCap);
    if (issue || payload.seedreamMode === "decompose") return issue;
  }
  if (payload.images.length > referenceLimitForMode(payload.model, payload.seedreamMode)) {
    return `${capability.label} 最多支持 ${capability.maxReferences} 张参考图。`;
  }
  if (!capability.resolutions.includes(payload.resolution)) {
    return `${capability.label} 不支持 ${payload.resolution}，请重新选择分辨率。`;
  }
  if (outputCount > capability.maxOutputs) {
    return `${capability.label} 本次最多生成 ${capability.maxOutputs} 张图片。`;
  }
  if (capability.maxOutputs > 1 && payload.images.length + outputCount > 15) {
    return `组图模式要求参考图与输出图合计不超过 15 张，本次最多还能生成 ${Math.max(0, 15 - payload.images.length)} 张。`;
  }
  if (payload.webSearch && !capability.webSearch) {
    return `${capability.label} 不支持联网参考。`;
  }
  return "";
}

function shouldConfirmNoReferenceGeneration(payload) {
  const key = noReferenceConfirmationKey(payload);
  if (pendingNoReferenceConfirmation?.key === key && pendingNoReferenceConfirmation.expiresAt > Date.now()) {
    return false;
  }
  return referencePromptNeedsConfirmation({
    prompt: payload.prompt,
    references: payload.images
  });
}

function noReferenceConfirmationKey(payload) {
  return [
    payload.prompt || "",
    payload.model || "",
    payload.ratio || "",
    payload.resolution || "",
    payload.imageSize || ""
  ].join("|");
}

function currentAspectRatio() {
  if (selectedRatio === "original") return "original";
  return imageSizeForModel(form.model.value, form.resolution.value, selectedRatio);
}

function imageSizeForModel(model, resolution, ratio) {
  if (isSeedream55(model)) return seedream55Size(resolution, ratio) || seedream55Size("2K", "1:1");
  if (isGptImage26(model)) return gptImage26Size(resolution, ratio) || gptImage26Size("4K", "1:1");
  if (normalizeGenerationModel(model) === "gpt-image-2") {
    return gptImage2NativeSize(resolution, ratio) || "1280x1280";
  }
  return SIZE_MAP[resolution]?.[ratio] || "1024x1024";
}

function estimateSeconds(payload) {
  const resolution = payload.resolution || "1K";
  const estimates = {
    "1K": 45,
    "2K": 60,
    "4K": 90
  };
  return estimates[resolution] || 60;
}


function initializeGenerationModelPicker() {
  const dialog = document.querySelector('#generationModelDialog');
  const trigger = document.querySelector('#generationModelTrigger');
  if (!dialog || !trigger) return;
  const grid = dialog.querySelector('.generation-model-grid');
  let draft = form.model.value;
  let pointerStartedOutside = false;
  const isOutsideDialog = event => {
    if (event.target !== dialog) return false;
    const bounds = dialog.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom;
  };
  const selectDraft = id => {
    draft = id;
    grid.querySelectorAll('[data-model-id]').forEach(card => {
      const selected = card.dataset.modelId === draft;
      card.setAttribute('aria-checked', String(selected));
      card.tabIndex = selected ? 0 : -1;
    });
  };
  const applyGenerationModel = id => {
    if (!dialog.open) return false;
    const next = activeGenerationModel(id);
    const option = [...form.model.options].find(item => item.value === next);
    if (!option || option.disabled) return false;
    selectDraft(next);
    if (form.model.value !== next) {
      form.model.value = next;
      form.model.dispatchEvent(new Event('change', { bubbles: true }));
    }
    pointerStartedOutside = false;
    dialog.close();
    return true;
  };
  for (const model of GENERATION_MODEL_CATALOG) {
    if (![...form.model.options].some(option => option.value === model.id)) continue;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'generation-model-card';
    card.dataset.modelId = model.id;
    card.setAttribute('role', 'radio');
    const icon = document.createElement('img');
    icon.className = 'generation-model-icon' + (model.iconVariant === 'banana' ? ' generation-model-icon-banana' : '');
    icon.src = model.icon;
    icon.alt = model.iconAlt || `${model.supplier} 官方标志`;
    icon.title = model.iconAttribution || model.supplier;
    icon.width = 36;
    icon.height = 36;
    const name = document.createElement('strong');
    name.textContent = model.name;
    const description = document.createElement('span');
    description.className = 'generation-model-description';
    description.textContent = model.description;
    const tags = document.createElement('span');
    tags.className = 'generation-model-tags';
    for (const label of model.tags) {
      const tag = document.createElement('span');
      tag.textContent = label;
      tags.append(tag);
    }
    card.append(icon, name, description, tags);
    card.addEventListener('click', () => applyGenerationModel(model.id));
    grid.append(card);
  }
  document.querySelector('#generationModelCount').textContent = `${grid.children.length} 个模型`;
  trigger.addEventListener('click', () => {
    form.sizePopover.hidden = true;
    pointerStartedOutside = false;
    selectDraft(activeGenerationModel(form.model.value));
    dialog.showModal();
    grid.querySelector('[aria-checked="true"]')?.focus();
    trigger.setAttribute('aria-expanded', 'true');
  });
  dialog.addEventListener('pointerdown', event => {
    pointerStartedOutside = event.button === 0 && isOutsideDialog(event);
  });
  dialog.addEventListener('pointercancel', () => {
    pointerStartedOutside = false;
  });
  dialog.addEventListener('click', event => {
    const shouldClose = pointerStartedOutside && isOutsideDialog(event);
    pointerStartedOutside = false;
    if (shouldClose) dialog.close();
  });
  dialog.querySelectorAll('[data-model-dismiss]').forEach(button => button.addEventListener('click', () => dialog.close()));
  grid.addEventListener('keydown', event => {
    const cards = [...grid.querySelectorAll('[data-model-id]')];
    const index = cards.indexOf(document.activeElement);
    let next;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % cards.length;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + cards.length) % cards.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = cards.length - 1;
    if (next === undefined) return;
    event.preventDefault();
    selectDraft(cards[next].dataset.modelId);
    cards[next].focus();
  });
  dialog.addEventListener('close', () => {
    trigger.setAttribute('aria-expanded', 'false');
    trigger.focus();
  });
}

function updateGenerationModelTrigger() {
  const model = GENERATION_MODEL_CATALOG.find(item => item.id === form.model.value);
  const trigger = document.querySelector('#generationModelTrigger');
  if (trigger) {
    trigger.replaceChildren();
    if (model) {
      const icon = document.createElement('img');
      icon.className = 'generation-model-icon' + (model.iconVariant === 'banana' ? ' generation-model-icon-banana' : '');
      icon.src = model.icon;
      icon.alt = model.iconAlt || `${model.supplier} 官方标志`;
      icon.title = model.iconAttribution || model.supplier;
      icon.width = 24;
      icon.height = 24;
      const label = document.createElement('span');
      label.textContent = model.name;
      const caret = document.createElement('span');
      caret.textContent = '▾';
      caret.setAttribute('aria-hidden', 'true');
      trigger.append(icon, label, caret);
    } else {
      trigger.textContent = '选择模型';
    }
  }
  const quality = document.querySelector('#generationQuality');
  if (quality) quality.hidden = !isGptImage26(form.model.value);
}

function toggleSizePopover() {
  form.sizePopover.hidden = !form.sizePopover.hidden;
  form.sizeTrigger.setAttribute("aria-expanded", String(!form.sizePopover.hidden));
}

function updateModelControls() {
  updateGenerationModelTrigger();
  const model = normalizeGenerationModel(form.model.value);
  const arkCapability = ARK_IMAGE_UI_CAPABILITIES[model] || null;
  const supportsOriginalRatio = model === "gpt-image-2" || model.startsWith("nano-banana") || model.startsWith("gemini-nano-banana-2.1");
  const originalSizeButton = form.ratioOptions.querySelector('[data-value="original"]');
  if (originalSizeButton) {
    originalSizeButton.hidden = !supportsOriginalRatio;
    originalSizeButton.disabled = !supportsOriginalRatio;
  }
  if (!supportsOriginalRatio && selectedRatio === "original") {
    selectedRatio = "1:1";
  }
  form.resolution.querySelectorAll("option").forEach((option) => {
    const supported = isGptImage26(model) ? ["1K", "2K", "4K"].includes(option.value) : arkCapability ? arkCapability.resolutions.includes(option.value) : option.value !== "1.5K";
    option.hidden = !supported;
    option.disabled = !supported;
  });
  if (!form.resolution.value || form.resolution.selectedOptions[0]?.disabled || (arkCapability && !arkCapability.resolutions.includes(form.resolution.value))) {
    form.resolution.value = arkCapability?.defaultResolution || arkCapability?.resolutions[0] || DEFAULT_RESOLUTION;
  }
  form.countOptions.querySelectorAll("button").forEach((button) => {
    const enabled = !arkCapability || Number(button.dataset.value) <= arkCapability.maxOutputs;
    button.hidden = !enabled;
    button.disabled = !enabled;
  });
  if (arkCapability && selectedCount > arkCapability.maxOutputs) selectedCount = arkCapability.maxOutputs;
  if (form.webSearchControl) form.webSearchControl.hidden = !arkCapability?.webSearch;
  if (form.webSearch && !arkCapability?.webSearch) form.webSearch.checked = false;
  if (form.maskEditControl) form.maskEditControl.hidden = !supportsMaskEditModel(model);
  if (!supportsMaskEditModel(model) && form.maskEdit) form.maskEdit.checked = false;
  updateMaskEditControls();
  updateSizeControls();
  if (form.seedreamOperation) void readSeedreamFirstReferenceSize();
}

function updateMaskEditControls() {
  const model = normalizeGenerationModel(form.model.value);
  const enabled = Boolean(form.maskEdit?.checked && supportsMaskEditModel(model));
  if (form.maskEditPanel) form.maskEditPanel.hidden = !enabled;
  referenceDropzone?.classList.toggle("mask-source-mode", enabled);
  if (enabled) {
    void initializeMaskCanvasFromReference().catch((error) => setStatus(error?.message || "遮罩原图加载失败。", true));
    setStatus("遮罩模式：只保留一张原图，可直接绘制重绘区或导入同尺寸透明 PNG。");
  }
}

function updateSizeControls() {
  const showFixedRatio = !form.seedreamOperation || !isSeedream55(form.model.value) || seedreamOptions.sizeMode === "fixed";
  form.ratioOptions.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("selected", showFixedRatio && button.dataset.value === selectedRatio);
  });
  form.countOptions.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("selected", Number(button.dataset.value) === selectedCount);
  });
  const ratioLabel = selectedRatio === "original" ? "保持原图" : selectedRatio;
  form.sizeTrigger.textContent = `${ratioLabel} · ${selectedCount}张 · ${form.resolution.value}`;
  if (form.seedreamOperation) renderSeedream55Controls();
}

function setupFixedSizeControls() {
  const selectFixedSize = () => {
    if (isSeedream55(form.model.value)) {
      seedreamOptions.sizeMode = "fixed";
      pendingNoReferenceConfirmation = null;
    }
    updateSizeControls();
  };
  form.resolution.addEventListener("change", selectFixedSize);
  form.ratioOptions.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-value]");
    if (!button) return;
    selectedRatio = button.dataset.value;
    selectFixedSize();
  });
}

function setupSeedream55Controls() {
  if (!form.seedreamOperation) return;
  form.seedreamOperation.addEventListener("click", (event) => {
    selectSeedream55Tab(event.target.closest("button[data-value]")?.dataset.value);
  });
  form.seedreamOperation.addEventListener("keydown", (event) => {
    const current = event.target.closest("button[data-value]");
    if (!current || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const tabs = [...form.seedreamOperation.querySelectorAll("button[data-value]")];
    const index = tabs.indexOf(current);
    const targetIndex = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    event.preventDefault();
    const next = tabs[targetIndex];
    selectSeedream55Tab(next.dataset.value);
    next.focus();
  });
  form.seedreamSizeModes.addEventListener("click", (event) => {
    const value = event.target.closest("button[data-value]")?.dataset.value;
    if (!value) return;
    seedreamOptions.sizeMode = seedream55SizeModeAfterClick(seedreamOptions.sizeMode, value);
    pendingNoReferenceConfirmation = null;
    updateSizeControls();
    void readSeedreamFirstReferenceSize();
  });
  form.seedreamBackground.addEventListener("click", (event) => {
    const value = event.target.closest("button[data-value]")?.dataset.value;
    if (!value) return;
    seedreamOptions.background = value;
    updateSizeControls();
  });
  form.seedreamLayerResolution.addEventListener("change", () => {
    seedreamOptions.layerResolution = form.seedreamLayerResolution.value;
    updateSizeControls();
  });
  form.seedreamLayerLimit.addEventListener("input", () => {
    seedreamOptions.layerLimit = form.seedreamLayerLimit.valueAsNumber;
  });
  form.seedreamTextRecognition.addEventListener("change", () => {
    seedreamOptions.textRecognition = form.seedreamTextRecognition.checked;
  });
}

function selectSeedream55Tab(value) {
  if (!value || value === seedreamOptions.mode) return;
  beginReferenceInteraction();
  if (value === "decompose") {
    savedSeedreamGenerationReferences = currentReferencePickerItems();
    if (references.length > 1 || references.some(seedream55LayerFileIsKnownUnsupported)) {
      applyComposerReferenceItems([]);
      setStatus("拆分只接收一张 PNG 或 JPEG。请选择待拆原图；切回生图可恢复原参考图。");
    }
  } else if (savedSeedreamGenerationReferences) {
    restoreSeedreamGenerationReferences();
  }
  seedreamOptions.mode = value;
  pendingNoReferenceConfirmation = null;
  updateSizeControls();
  renderReferencePreview();
  void readSeedreamFirstReferenceSize();
}

function renderSeedream55Controls() {
  const isSeedream = isSeedream55(form.model.value);
  const decompose = isSeedream && seedreamOptions.mode === "decompose";
  const generate = isSeedream && !decompose;
  const original = generate && seedreamOptions.sizeMode === "original";
  const adaptive = generate && seedreamOptions.sizeMode === "adaptive";
  form.seedreamOperation.hidden = !isSeedream;
  form.imageGenerationOptions.hidden = decompose;
  if (isSeedream) {
    form.imageGenerationOptions.setAttribute("role", "tabpanel");
    form.imageGenerationOptions.setAttribute("aria-labelledby", "seedreamGenerateTab");
  } else {
    form.imageGenerationOptions.removeAttribute("role");
    form.imageGenerationOptions.removeAttribute("aria-labelledby");
  }
  form.imageResolutionGroup.hidden = decompose;
  form.imageRatioGroup.hidden = decompose;
  form.imageCountGroup.hidden = decompose;
  form.imageOptimizePromptGroup.hidden = decompose || adaptive;
  form.seedreamSizeGroup.hidden = !generate;
  form.seedreamLayerOptions.hidden = !decompose;
  form.seedreamBackgroundGroup.hidden = !generate;
  updateSeedreamComposerCopy(decompose);

  form.seedreamOperation.querySelectorAll("button[data-value]").forEach((tab) => {
    const active = tab.dataset.value === seedreamOptions.mode;
    tab.classList.toggle("selected", active);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });

  for (const [group, value] of [
    [form.seedreamSizeModes, seedreamOptions.sizeMode],
    [form.seedreamBackground, seedreamOptions.background]
  ]) {
    group.querySelectorAll("button[data-value]").forEach((button) => {
      const active = button.dataset.value === value;
      button.classList.toggle("selected", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  const firstSize = normalizeReferenceSize(referenceDimensions[0]);
  const baseSizeLabel = firstSize ? `${firstSize.width}×${firstSize.height}` : "";
  form.seedreamSizeHint.hidden = !original && !adaptive;
  if (original) {
    form.seedreamSizeHint.textContent = baseSizeLabel
      ? `用第 1 张参考图的原始宽高 ${baseSizeLabel}`
      : seedreamReferenceSizeRead?.failed
        ? "无法读取第 1 张参考图的原图尺寸，请重新选择图片。"
        : (references.length ? "正在核对第 1 张参考图的原图尺寸。" : "先添加第 1 张参考图。");
    form.sizeTrigger.textContent = [baseSizeLabel || "原图尺寸", "1张"].join(" · ");
  } else if (adaptive) {
    form.seedreamSizeHint.textContent = "直接按原提示词匹配画幅，例如「9:16 手机壁纸」。";
    form.sizeTrigger.textContent = `自适应 · 1张 · ${form.resolution.value}`;
  }

  if (generate && seedreamOptions.background !== "auto") {
    form.sizeTrigger.textContent += ` · ${SEEDREAM_BACKGROUND_LABELS[seedreamOptions.background]}`;
  }
  if (decompose) {
    form.seedreamLayerResolution.value = seedreamOptions.layerResolution;
    form.seedreamLayerLimit.value = Number.isFinite(seedreamOptions.layerLimit) ? seedreamOptions.layerLimit : "";
    form.seedreamLayerLimit.max = String(seedreamLayerCap);
    form.seedreamLayerLimit.disabled = seedreamLayerCap < 2;
    form.seedreamTextRecognition.checked = seedreamOptions.textRecognition;
    form.seedreamLayerLimitHint.textContent = seedreamLayerCap < 2
      ? "当前方舟额度暂不支持图层拆分。"
      : `可设 2–${seedreamLayerCap} 张，单次只接收一张 PNG 或 JPEG 原图。`;
    form.sizeTrigger.textContent = `拆分 · ${seedreamOptions.layerResolution === "auto" ? "自动" : seedreamOptions.layerResolution}`;
    void readSeedreamLayerCap();
  }
}

function updateSeedreamComposerCopy(decompose) {
  if (decompose === Boolean(seedreamComposerBeforeDecompose)) return;
  const referenceLabel = form.addReference.querySelector("small");
  if (decompose) {
    seedreamComposerBeforeDecompose = {
      placeholder: form.prompt.placeholder,
      accept: form.referenceFile.accept,
      referenceLabel: referenceLabel?.textContent,
      submit: form.generate.textContent
    };
    form.prompt.placeholder = "拆分说明（选填），例如：把人物、道具和文字分别拆开";
    form.referenceFile.accept = "image/png,image/jpeg,.png,.jpg,.jpeg";
    if (referenceLabel) referenceLabel.textContent = "添加待拆图片";
    form.generate.textContent = "拆分图层";
  } else {
    form.prompt.placeholder = seedreamComposerBeforeDecompose.placeholder;
    form.referenceFile.accept = seedreamComposerBeforeDecompose.accept;
    if (referenceLabel) referenceLabel.textContent = seedreamComposerBeforeDecompose.referenceLabel;
    form.generate.textContent = seedreamComposerBeforeDecompose.submit;
    seedreamComposerBeforeDecompose = null;
  }
}

function readSeedreamLayerCap() {
  if (seedreamLayerCapRead) return seedreamLayerCapRead;
  seedreamLayerCapRead = getJson("/api/ark/capabilities").then((capabilities) => {
    const available = capabilities.seedream55LayerLimit;
    if (!Number.isInteger(available)) return;
    seedreamLayerCap = Math.max(0, Math.min(100, available));
    if (Number.isFinite(seedreamOptions.layerLimit) && seedreamOptions.layerLimit > seedreamLayerCap) {
      seedreamOptions.layerLimit = seedreamLayerCap;
    }
    updateSizeControls();
  }).catch(() => {
    // Older deployments use the default local cap. The server validates the submitted limit.
  });
  return seedreamLayerCapRead;
}

function readSeedreamFirstReferenceSize() {
  const source = references[0];
  if (!isSeedream55(form.model.value) || seedreamOptions.mode !== "generate" || seedreamOptions.sizeMode !== "original"
    || !source || normalizeReferenceSize(referenceDimensions[0])) return null;
  if (seedreamReferenceSizeRead?.source === source) return seedreamReferenceSizeRead.promise;

  const image = new Image();
  const read = new Promise((resolve) => {
    image.addEventListener("load", () => {
      if (references[0] === source) {
        referenceDimensions[0] = normalizeReferenceSize({ width: image.naturalWidth, height: image.naturalHeight });
        updateSizeControls();
      }
      resolve();
    }, { once: true });
    image.addEventListener("error", () => {
      if (references[0] === source && seedreamOptions.sizeMode === "original" && seedreamOptions.mode === "generate") {
        seedreamReferenceSizeRead.failed = true;
        updateSizeControls();
      }
      resolve();
    }, { once: true });
  });
  seedreamReferenceSizeRead = { source, promise: read };
  image.src = imageDisplayUrl(canonicalReferenceSourceUrl(source));
  return read;
}

async function handlePaste(event) {
  if (event.defaultPrevented) return;
  const files = clipboardImageFiles(event.clipboardData);
  if (!files.length) return;
  if (document.querySelector("#homeView")?.classList.contains("active")) return;
  event.preventDefault();
  if (shouldPasteIntoChat(event)) {
    await addChatImageFile(files[0]);
    return;
  }
  if (shouldPasteIntoCharacterDesign(event)) {
    const target = event.target;
    const pasteIntoSource = target === characterDesign.sourceText
      || characterDesign.sourceImageDropzone?.contains(target)
      || !latestCharacterDesignAnalysis;
    if (pasteIntoSource) await addCharacterSourceImageFiles(files);
    else await addCharacterCustomReferenceFiles(files);
    return;
  }
  if (shouldPasteIntoMaskEdit(event)) {
    try {
      await setMaskImageFile(files[0]);
    } catch (error) {
      setStatus(error?.message || "遮罩粘贴失败，请使用透明 PNG。", true);
    }
    return;
  }
  if (referencePicker && !referencePicker.hidden) {
    addReferenceFilesToPickerDraft(files);
    return;
  }
  await addReferenceFiles(files);
}

function clipboardImageFiles(clipboardData) {
  const files = [...(clipboardData?.files || [])]
    .map((file) => normalizeSupportedImageFile(file))
    .filter(Boolean);
  if (files.length) return files;
  return [...(clipboardData?.items || [])]
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .map((file) => normalizeSupportedImageFile(file))
    .filter(Boolean);
}

function shouldPasteIntoChat(event) {
  const target = event.target;
  return Boolean(
    isChatDialogOpen()
      || target === chatInput
      || chatForm?.contains(target),
  );
}

function shouldPasteIntoCharacterDesign(event) {
  const target = event.target;
  return Boolean(
    document.querySelector("#characterDesignView")?.classList.contains("active")
      || target === characterDesign.sourceText
      || characterDesign.sourceImageDropzone?.contains(target),
  );
}

function shouldPasteIntoMaskEdit(event) {
  const target = event.target;
  const focused = document.activeElement;
  return Boolean(
    form.maskEdit?.checked
      && document.querySelector("#imageStudio")?.classList.contains("active")
      && (form.maskEditPanel?.contains(target) || form.maskEditPanel?.contains(focused))
  );
}

async function setMaskImageFile(file) {
  if (!isPngMaskFile(file)) {
    throw new Error("遮罩必须是带透明区域的 PNG 图片。");
  }
  maskImage = await readFileAsDataUrl(file);
  await renderMaskImageOnCanvas(maskImage, { requireSameSize: true });
  setStatus("遮罩已添加：透明区域会被重绘，不透明区域会被保护。");
}

function clearMaskImage() {
  maskImage = "";
  clearMaskCanvas({ record: false });
  setStatus("遮罩已移除。");
}

function renderMaskPreview() {
  if (!form.maskEdit?.checked) return;
  void initializeMaskCanvasFromReference({ force: true })
    .catch((error) => setStatus(error?.message || "遮罩原图加载失败。", true));
}

async function initializeMaskCanvasFromReference({ force = false } = {}) {
  if (!form.maskCanvas || !form.maskCanvasStage || references.length !== 1) {
    form.maskCanvasStage?.classList.remove("is-ready");
    return;
  }
  const source = references[0];
  if (!source || (!force && source === maskCanvasSource && maskCanvasState.width)) return;
  const image = await loadMaskCanvasImage(source);
  maskCanvasSource = source;
  form.maskSourceImage.src = source;
  form.maskCanvas.width = image.naturalWidth;
  form.maskCanvas.height = image.naturalHeight;
  resizeMaskCanvasState(maskCanvasState, { width: image.naturalWidth, height: image.naturalHeight });
  form.maskCanvasStage.style.setProperty("--mask-aspect", String(image.naturalWidth / image.naturalHeight));
  form.maskCanvasStage.classList.add("is-ready");
  if (maskImage) await renderMaskImageOnCanvas(maskImage, { requireSameSize: true });
  else clearMaskCanvas({ record: false });
  updateMaskCanvasHistoryButtons();
}

function loadMaskCanvasImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("遮罩原图加载失败，请重新选择原图。"));
    image.src = src;
  });
}

function maskCanvasSnapshot() {
  return form.maskCanvas?.width ? form.maskCanvas.toDataURL("image/png") : "";
}

function selectMaskCanvasTool(tool) {
  setMaskCanvasTool(maskCanvasState, tool);
  form.maskDrawTool?.setAttribute("aria-pressed", String(maskCanvasState.tool === "redraw"));
  form.maskProtectTool?.setAttribute("aria-pressed", String(maskCanvasState.tool === "protect"));
}

function updateMaskCanvasZoom() {
  setMaskCanvasZoom(maskCanvasState, Number(form.maskZoom?.value || 100) / 100);
  form.maskCanvasStage?.style.setProperty("--mask-zoom", String(maskCanvasState.zoom));
}

function beginMaskCanvasStroke(event) {
  if (!maskCanvasState.width || event.button !== 0) return;
  recordMaskCanvasSnapshot(maskCanvasState, maskCanvasSnapshot());
  updateMaskCanvasHistoryButtons();
  maskCanvasDrawing = true;
  maskCanvasLastPoint = maskCanvasPoint(event, form.maskCanvas.getBoundingClientRect(), maskCanvasState);
  form.maskCanvas.setPointerCapture?.(event.pointerId);
  drawMaskCanvasStroke(maskCanvasLastPoint, maskCanvasLastPoint);
}

function continueMaskCanvasStroke(event) {
  if (!maskCanvasDrawing) return;
  const point = maskCanvasPoint(event, form.maskCanvas.getBoundingClientRect(), maskCanvasState);
  drawMaskCanvasStroke(maskCanvasLastPoint, point);
  maskCanvasLastPoint = point;
}

function drawMaskCanvasStroke(from, to) {
  if (!from || !to) return;
  const context = form.maskCanvas.getContext("2d");
  context.save();
  context.globalCompositeOperation = maskCanvasState.tool === "redraw" ? "destination-out" : "source-over";
  context.strokeStyle = "rgba(255,255,255,1)";
  context.lineWidth = maskCanvasState.brushSize;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.beginPath();
  context.moveTo(from.x, from.y);
  context.lineTo(to.x, to.y);
  context.stroke();
  context.restore();
}

function finishMaskCanvasStroke() {
  if (!maskCanvasDrawing) return;
  maskCanvasDrawing = false;
  maskCanvasLastPoint = null;
  maskImage = maskCanvasSnapshot();
  updateMaskCanvasHistoryButtons();
}

function cancelMaskCanvasStroke() {
  maskCanvasDrawing = false;
  maskCanvasLastPoint = null;
}

function clearMaskCanvas({ record = true } = {}) {
  if (!form.maskCanvas?.width) return;
  if (record) recordMaskCanvasSnapshot(maskCanvasState, maskCanvasSnapshot());
  const context = form.maskCanvas.getContext("2d");
  context.clearRect(0, 0, form.maskCanvas.width, form.maskCanvas.height);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, form.maskCanvas.width, form.maskCanvas.height);
  maskImage = maskCanvasSnapshot();
  updateMaskCanvasHistoryButtons();
}

async function restoreMaskCanvasHistory(direction) {
  const result = direction === "undo"
    ? undoMaskCanvas(maskCanvasState, maskCanvasSnapshot())
    : redoMaskCanvas(maskCanvasState, maskCanvasSnapshot());
  if (!result.snapshot) return;
  await renderMaskImageOnCanvas(result.snapshot);
  maskImage = maskCanvasSnapshot();
  updateMaskCanvasHistoryButtons();
}

function updateMaskCanvasHistoryButtons() {
  if (form.maskUndo) form.maskUndo.disabled = !maskCanvasState.undoStack.length;
  if (form.maskRedo) form.maskRedo.disabled = !maskCanvasState.redoStack.length;
}

async function importMaskCanvasFile(file) {
  if (!isPngMaskFile(file)) throw new Error("遮罩必须是带透明区域的 PNG 图片。");
  if (!maskCanvasState.width) throw new Error("请先保留一张原图，再导入遮罩。");
  recordMaskCanvasSnapshot(maskCanvasState, maskCanvasSnapshot());
  await setMaskImageFile(file);
  updateMaskCanvasHistoryButtons();
}

async function renderMaskImageOnCanvas(src, { requireSameSize = false } = {}) {
  if (!form.maskCanvas?.width) return;
  const image = await loadMaskCanvasImage(src);
  if (requireSameSize && (image.naturalWidth !== form.maskCanvas.width || image.naturalHeight !== form.maskCanvas.height)) {
    throw new Error(`遮罩尺寸必须与原图一致（${form.maskCanvas.width}×${form.maskCanvas.height}）。`);
  }
  const context = form.maskCanvas.getContext("2d");
  context.clearRect(0, 0, form.maskCanvas.width, form.maskCanvas.height);
  context.drawImage(image, 0, 0, form.maskCanvas.width, form.maskCanvas.height);
  maskImage = maskCanvasSnapshot();
}

function downloadMaskCanvas() {
  if (!form.maskCanvas?.width) return;
  const anchor = document.createElement("a");
  anchor.href = maskCanvasSnapshot();
  anchor.download = `huimaomao-mask-${form.maskCanvas.width}x${form.maskCanvas.height}.png`;
  anchor.click();
}

function observeImageComposerClearance() {
  const composer = document.querySelector("#imageStudio .composer");
  const studio = document.querySelector("#imageStudio");
  if (!composer || !studio || typeof ResizeObserver === "undefined") return;
  const update = () => studio.style.setProperty("--image-composer-clearance", `${Math.ceil(composer.getBoundingClientRect().height + 48)}px`);
  new ResizeObserver(update).observe(composer);
  update();
}

async function openReferencePicker() {
  beginReferenceInteraction();
  if (!referencePicker) {
    setStatus("参考图库暂时不可用，请刷新页面后重试。", true);
    return;
  }
  setStatus("请选择历史参考图、资产库素材或本地图片。");
  referencePickerRequestId += 1;
  referencePickerAssetRequestId += 1;
  referencePickerActiveTab = "history";
  referencePickerAssetItems = [];
  referencePickerAssetCategories = [];
  referencePickerAssetError = "";
  if (referencePickerStatus) {
    referencePickerStatus.dataset.error = "";
    referencePickerStatus.classList.remove("is-error");
  }
  referencePickerInitialItems = currentReferencePickerItems();
  referencePickerDraftItems = normalizeReferencePickerDraft(referencePickerInitialItems, {
    max: Math.max(currentReferenceLimit(), referencePickerInitialItems.length)
  });
  referencePickerItems = mergeReferenceLibraryItems(
    referencePickerInitialItems,
    referencePickerItemsFromRecords(history)
  );
  referencePickerVisibleCount = REFERENCE_LIBRARY_PAGE_SIZE;
  referencePickerHistoryOffset = 0;
  referencePickerHistoryTotal = historyTotal;
  referencePickerHistoryError = "";
  resetReferencePickerScrollGate();
  setReferencePickerTab("history", { load: false });
  renderReferencePicker();
  referencePicker.hidden = false;
  document.body.classList.add("reference-picker-open");
  requestAnimationFrame(() => referencePickerClose?.focus());
  await loadInitialReferencePickerHistory(referencePickerRequestId);
}

function applyComposerReferenceItems(items) {
  references = items.map(item => item.prepared.dataUrl);
  referencePreviews = items.map(item => item.prepared.previewUrl || "");
  referenceSourceKeys = items.map(item => item.prepared.sourceKey || item.prepared.dataUrl);
  referenceDimensions = items.map(item => normalizeReferenceSize(item.prepared.size));
  imageStudioAssetSelections = items.map(item => item.asset).filter(Boolean);
}

function restoreSeedreamGenerationReferences() {
  const discarded = references;
  applyComposerReferenceItems(savedSeedreamGenerationReferences);
  savedSeedreamGenerationReferences = null;
  for (const url of discarded) releaseUnusedReferenceAsset(url);
  setStatus("已恢复切换前的生图参考图草稿。");
}

function currentReferencePickerItems() {
  const assetsByUrl = new Map(imageStudioAssetSelections.map((asset) => [
    canonicalReferenceSourceUrl(asset.referenceUrl),
    asset
  ]));
  return references.map((sourceUrl, index) => {
    const previewUrl = referenceViewerPreviewUrl(sourceUrl, referencePreviews[index]);
    const canonicalSource = canonicalReferenceSourceUrl(sourceUrl);
    const asset = assetsByUrl.get(canonicalSource);
    return {
      key: canonicalReferenceSourceUrl(referenceSourceKeys[index] || sourceUrl),
      sourceUrl: canonicalSource,
      thumbnailUrl: referencePreviews[index] || previewUrl,
      previewUrl,
      prompt: `已添加参考图 ${index + 1}`,
      createdAt: "",
      assetId: asset?.id || "",
      asset,
      prepared: {
        dataUrl: canonicalSource,
        previewUrl: referencePreviews[index] || previewUrl,
        sourceKey: canonicalReferenceSourceUrl(referenceSourceKeys[index] || sourceUrl),
        size: normalizeReferenceSize(referenceDimensions[index])
      }
    };
  }).filter((item) => item.key);
}

function closeReferencePicker() {
  if (!referencePicker || referencePicker.hidden) return;
  referencePicker.hidden = true;
  document.body.classList.remove("reference-picker-open");
  referencePickerRequestId += 1;
  referencePickerAssetRequestId += 1;
  resetReferencePickerScrollGate();
  referencePickerDraftItems = [];
  referencePickerInitialItems = [];
  revokeReferencePickerObjectUrls();
  form.addReference?.focus();
}

function openReferencePickerThumbnailOriginal(item) {
  const originalUrl = item?.sourceUrl || "";
  const previewUrl = item?.previewUrl || item?.thumbnailUrl || "";
  openReferenceImageViewer(
    originalUrl,
    previewUrl,
    referencePreviewFallbackUrl(originalUrl, item?.thumbnailUrl)
  );
}

function openReferenceImageViewer(originalUrl, previewUrl = "", fallbackPreviewUrl = "") {
  const original = String(originalUrl || "").trim();
  const preview = String(previewUrl || "").trim();
  if (!original && !preview) return;
  openImageViewer(preview || original, original || preview, {
    fallbackPreviewUrl
  });
}

function referencePickerItemsFromRecords(records) {
  const items = [];
  const seen = new Set();
  sortHistoryNewestFirst([...records]).forEach((record) => {
    [...batchRecords(record)].reverse().forEach((item) => {
      historyReferenceItems(item).forEach((reference, index) => {
        const sourceUrl = canonicalReferenceSourceUrl(reference.originalUrl);
        const key = canonicalReferenceSourceUrl(sourceUrl);
        if (!sourceUrl || seen.has(key)) return;
        seen.add(key);
        items.push({
          key,
          sourceUrl,
          thumbnailUrl: reference.thumbnailUrl || "",
          previewUrl: reference.previewUrl || reference.thumbnailUrl || "",
          prompt: `${record.payload?.prompt || "历史参考图"} · 参考图 ${index + 1}`,
          createdAt: record.createdAt || item.createdAt || ""
        });
      });
    });
  });
  return items;
}

function setReferencePickerTab(tab, { load = true } = {}) {
  referencePickerActiveTab = tab === "assets" ? "assets" : "history";
  const showAssets = referencePickerActiveTab === "assets";
  referencePickerHistoryTab?.setAttribute("aria-selected", String(!showAssets));
  referencePickerAssetTab?.setAttribute("aria-selected", String(showAssets));
  if (referencePickerHistoryPanel) referencePickerHistoryPanel.hidden = showAssets;
  if (referencePickerAssetPanel) referencePickerAssetPanel.hidden = !showAssets;
  if (showAssets && load && !referencePickerAssetItems.length && !isLoadingReferencePickerAssets) {
    void loadReferencePickerAssets();
  }
  updateReferencePickerControls();
}

async function loadReferencePickerAssets() {
  if (!referencePicker || referencePicker.hidden) return;
  const requestId = ++referencePickerAssetRequestId;
  isLoadingReferencePickerAssets = true;
  referencePickerAssetError = "";
  renderReferencePickerAssets();
  const params = new URLSearchParams({ scope: "active", limit: "200", offset: "0" });
  const query = String(referencePickerAssetSearch?.value || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const categoryId = String(referencePickerAssetCategory?.value || "").trim();
  if (query) params.set("query", query);
  if (categoryId) params.set("categoryId", categoryId);
  try {
    const response = await apiJson(`/api/asset-library?${params.toString()}`);
    if (requestId !== referencePickerAssetRequestId || referencePicker.hidden) return;
    referencePickerAssetItems = (Array.isArray(response.assets) ? response.assets : [])
      .filter((asset) => asset?.id && asset?.referenceUrl)
      .map((asset) => ({
        key: canonicalReferenceSourceUrl(asset.referenceUrl),
        sourceUrl: canonicalReferenceSourceUrl(asset.referenceUrl),
        thumbnailUrl: asset.thumbnailUrl || "",
        previewUrl: asset.previewUrl || asset.thumbnailUrl || "",
        prompt: asset.name || "未命名资产",
        createdAt: asset.createdAt || "",
        assetId: String(asset.id),
        asset
      }));
    referencePickerAssetCategories = Array.isArray(response.categories) ? response.categories : [];
    renderReferencePickerAssetCategories();
  } catch (error) {
    if (requestId !== referencePickerAssetRequestId || referencePicker.hidden) return;
    referencePickerAssetError = `资产读取失败：${error?.message || "请稍后重试"}`;
  } finally {
    if (requestId === referencePickerAssetRequestId && !referencePicker.hidden) {
      isLoadingReferencePickerAssets = false;
      renderReferencePickerAssets();
    }
  }
}

function renderReferencePickerAssetCategories() {
  if (!referencePickerAssetCategory) return;
  const selected = referencePickerAssetCategory.value;
  const options = [Object.assign(document.createElement("option"), {
    value: "",
    textContent: "全部分类"
  })];
  for (const category of referencePickerAssetCategories) {
    const option = document.createElement("option");
    option.value = String(category.id || "");
    option.textContent = `${category.name || "未命名分类"} (${Number(category.assetCount || 0)})`;
    options.push(option);
  }
  referencePickerAssetCategory.replaceChildren(...options);
  if (options.some((option) => option.value === selected)) referencePickerAssetCategory.value = selected;
}

function renderReferencePickerAssets() {
  if (!referencePickerAssetGallery) return;
  if (isLoadingReferencePickerAssets) {
    const loading = document.createElement("p");
    loading.className = "reference-picker-empty";
    loading.textContent = "正在读取资产库…";
    referencePickerAssetGallery.replaceChildren(loading);
    return;
  }
  if (referencePickerAssetError) {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "reference-picker-more";
    retry.textContent = `${referencePickerAssetError}，点击重试`;
    retry.addEventListener("click", loadReferencePickerAssets);
    referencePickerAssetGallery.replaceChildren(retry);
    return;
  }
  const nodes = referencePickerAssetItems.map((item) => {
    const selected = referencePickerDraftItems.some((candidate) => referencePickerItemKey(candidate) === item.key);
    const card = document.createElement("article");
    card.className = "reference-picker-item reference-picker-asset-item";
    card.classList.toggle("is-selected", selected);
    card.dataset.referenceKey = item.key;
    card.title = item.prompt;
    const select = document.createElement("button");
    select.type = "button";
    select.className = "reference-picker-select";
    select.setAttribute("aria-pressed", String(selected));
    select.setAttribute("aria-label", selected ? `取消选择${item.prompt}` : `选择${item.prompt}`);
    const image = document.createElement("img");
    image.src = imageDisplayUrl(item.thumbnailUrl);
    image.alt = item.prompt;
    image.loading = "lazy";
    const check = document.createElement("span");
    check.className = "reference-picker-check";
    check.textContent = "✓";
    const caption = document.createElement("small");
    caption.textContent = selected ? "已选择" : item.prompt;
    select.append(image, check, caption);
    select.addEventListener("click", () => toggleReferencePickerAssetItem(item));
    const preview = document.createElement("button");
    preview.type = "button";
    preview.className = "reference-picker-preview";
    preview.title = "查看大图";
    preview.setAttribute("aria-label", `查看${item.prompt}大图`);
    preview.textContent = "↗";
    preview.addEventListener("click", () => openReferencePickerThumbnailOriginal(item));
    card.append(select, preview);
    return card;
  });
  if (!nodes.length) {
    const empty = document.createElement("p");
    empty.className = "reference-picker-empty";
    empty.textContent = "资产库中没有符合条件的素材。";
    nodes.push(empty);
  }
  referencePickerAssetGallery.replaceChildren(...nodes);
}

function selectComposerReferencePickerItem(item) {
  if (referencePickerStatus) referencePickerStatus.dataset.error = "";
  const selectionKey = referencePickerItemKey(item);
  const selected = referencePickerDraftItems.some(candidate => referencePickerItemKey(candidate) === selectionKey);
  if (!selected && isSeedreamDecompose() && seedream55LayerFileIsKnownUnsupported(item.sourceUrl || item.referenceUrl)) {
    referencePickerStatus.textContent = composerReferenceFormatMessage();
    return null;
  }
  const result = toggleReferencePickerDraft(referencePickerDraftItems, item, {
    max: selected ? Math.max(currentReferenceLimit(), referencePickerDraftItems.length) : currentReferenceLimit()
  });
  if (result.rejected) {
    referencePickerStatus.textContent = `最多选择 ${currentReferenceLimit()} 张参考图，请先取消一张。`;
    return null;
  }
  return result;
}

function toggleReferencePickerAssetItem(item) {
  const result = selectComposerReferencePickerItem(item);
  if (!result) return;
  referencePickerDraftItems = result.items;
  renderReferencePickerAssets();
  renderReferencePicker();
}

function addReferenceFilesToPickerDraft(files) {
  const imageFiles = files.map(eligibleComposerReferenceFile).filter(Boolean);
  if (!imageFiles.length) {
    referencePickerStatus.dataset.error = composerReferenceFormatMessage();
    updateReferencePickerControls();
    return;
  }
  if (isSeedreamDecompose() && imageFiles.length > 1) {
    referencePickerStatus.dataset.error = "拆分一次只处理一张原图，请明确选择一张。";
    updateReferencePickerControls();
    return;
  }
  referencePickerStatus.dataset.error = "";
  let rejected = 0;
  for (const file of imageFiles) {
    const key = `local:${file.name}:${file.size}:${file.lastModified}`;
    if (referencePickerDraftItems.some((item) => item.key === key)) continue;
    if (referencePickerDraftItems.length >= currentReferenceLimit()) {
      rejected += 1;
      continue;
    }
    const objectUrl = URL.createObjectURL(file);
    referencePickerObjectUrls.add(objectUrl);
    const item = {
      key,
      sourceUrl: objectUrl,
      thumbnailUrl: objectUrl,
      previewUrl: objectUrl,
      prompt: file.name || "本地参考图",
      createdAt: "",
      file
    };
    referencePickerDraftItems.push(item);
    referencePickerItems = mergeReferenceLibraryItems([item], referencePickerItems);
  }
  referencePickerDraftItems = normalizeReferencePickerDraft(referencePickerDraftItems, {
    max: Math.max(currentReferenceLimit(), referencePickerDraftItems.length)
  });
  referencePickerStatus.classList.toggle("is-error", rejected > 0);
  referencePickerStatus.textContent = rejected
    ? `最多选择 ${currentReferenceLimit()} 张，超出部分未加入。`
    : `已加入 ${imageFiles.length} 张本地图片，应用后才会上传。`;
  renderReferencePicker();
}

function revokeReferencePickerObjectUrls() {
  for (const url of referencePickerObjectUrls) URL.revokeObjectURL(url);
  referencePickerObjectUrls.clear();
}

async function loadInitialReferencePickerHistory(requestId) {
  isLoadingReferencePickerHistory = true;
  referencePickerHistoryError = "";
  renderReferencePicker();
  try {
    const page = await readHistoryRailPage("tail", REFERENCE_LIBRARY_PAGE_SIZE);
    if (requestId !== referencePickerRequestId || referencePicker?.hidden) return;
    referencePickerHistoryOffset = page.offset;
    referencePickerHistoryTotal = page.total;
    referencePickerItems = mergeReferenceLibraryItems(
      referencePickerItems,
      referencePickerItemsFromRecords(page.items)
    );
  } catch (error) {
    if (requestId !== referencePickerRequestId || referencePicker?.hidden) return;
    referencePickerHistoryError = `全局历史加载失败：${error.message}`;
  } finally {
    if (requestId === referencePickerRequestId && !referencePicker?.hidden) {
      isLoadingReferencePickerHistory = false;
      renderReferencePicker();
    }
  }
}

async function loadMoreReferencePickerHistory() {
  if (isLoadingReferencePickerHistory || referencePicker?.hidden) return;
  referencePickerBottomScrollAttempts = 0;
  const nextVisibleCount = nextReferenceLibraryVisibleCount(
    referencePickerVisibleCount,
    referencePickerItems.length
  );
  if (nextVisibleCount > referencePickerVisibleCount) {
    referencePickerVisibleCount = nextVisibleCount;
    renderReferencePicker();
    return;
  }

  const nextPage = olderReferenceLibraryPage(referencePickerHistoryOffset);
  if (!nextPage.limit) return;

  const requestId = referencePickerRequestId;
  isLoadingReferencePickerHistory = true;
  referencePickerHistoryError = "";
  renderReferencePicker();
  try {
    const page = await readHistoryRailPage(nextPage.offset, nextPage.limit);
    if (requestId !== referencePickerRequestId || referencePicker?.hidden) return;
    referencePickerHistoryOffset = page.offset;
    referencePickerHistoryTotal = page.total;
    referencePickerItems = mergeReferenceLibraryItems(
      referencePickerItems,
      referencePickerItemsFromRecords(page.items)
    );
    referencePickerVisibleCount = nextReferenceLibraryVisibleCount(
      referencePickerVisibleCount,
      referencePickerItems.length
    );
  } catch (error) {
    if (requestId !== referencePickerRequestId || referencePicker?.hidden) return;
    referencePickerHistoryError = `继续加载失败：${error.message}`;
  } finally {
    if (requestId === referencePickerRequestId && !referencePicker?.hidden) {
      isLoadingReferencePickerHistory = false;
      renderReferencePicker();
    }
  }
}

function handleReferencePickerGalleryScroll() {
  if (!referencePickerGallery || isLoadingReferencePickerHistory) return;
  if (!shouldLoadMoreReferenceLibrary(referencePickerGallery) && referencePickerBottomScrollAttempts) {
    referencePickerBottomScrollAttempts = 0;
  }
}

function handleReferencePickerGalleryWheel(event) {
  if (!referencePickerGallery || isLoadingReferencePickerHistory) return;
  if (Number(event.deltaY) <= 0) {
    if (Number(event.deltaY) < 0) resetReferencePickerScrollGate();
    return;
  }

  const gate = advanceReferenceLibraryScrollGate({
    attempts: referencePickerBottomScrollAttempts,
    deltaY: event.deltaY,
    nearBottom: shouldLoadMoreReferenceLibrary(referencePickerGallery)
  });
  referencePickerBottomScrollAttempts = gate.attempts;
  if (gate.shouldLoad) void loadMoreReferencePickerHistory();
}

function resetReferencePickerScrollGate() {
  referencePickerBottomScrollAttempts = 0;
}

function renderReferencePicker() {
  if (!referencePickerGallery) return;
  const previousScrollTop = referencePickerGallery.scrollTop;
  const upload = document.createElement("label");
  upload.className = "reference-picker-upload";
  upload.htmlFor = "referenceFile";
  const uploadDisabled = referencePickerDraftItems.length >= currentReferenceLimit();
  upload.classList.toggle("is-disabled", uploadDisabled);
  upload.setAttribute("aria-disabled", uploadDisabled ? "true" : "false");
  upload.tabIndex = uploadDisabled ? -1 : 0;
  if (uploadDisabled) upload.removeAttribute("for");
  upload.innerHTML = '<span aria-hidden="true">+</span><strong>上传本地</strong><small>支持拖入与粘贴</small>';
  upload.addEventListener("click", (event) => {
    if (uploadDisabled) {
      event.preventDefault();
      setStatus(`最多添加 ${currentReferenceLimit()} 张参考图，请先移除已有图片。`, true);
      return;
    }
    openReferenceFilePicker();
  });
  upload.addEventListener("keydown", (event) => {
    if (!uploadDisabled && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      openReferenceFilePicker();
      form.referenceFile.click();
    }
  });
  upload.addEventListener("dragover", (event) => {
    event.preventDefault();
    upload.classList.add("dragging");
  });
  upload.addEventListener("dragleave", () => upload.classList.remove("dragging"));
  upload.addEventListener("drop", async (event) => {
    event.preventDefault();
    upload.classList.remove("dragging");
    const files = [...(event.dataTransfer?.files || [])];
    addReferenceFilesToPickerDraft(files);
  });

  const nodes = [upload];
  referencePickerItems.slice(0, referencePickerVisibleCount).forEach((item) => {
    const isSelected = referencePickerDraftItems.some((candidate) => referencePickerItemKey(candidate) === item.key);
    const card = document.createElement("article");
    card.className = "reference-picker-item";
    card.classList.toggle("is-selected", isSelected);
    card.dataset.referenceKey = item.key;
    card.title = item.prompt;

    const selectButton = document.createElement("button");
    selectButton.type = "button";
    selectButton.className = "reference-picker-select";
    selectButton.setAttribute("aria-pressed", isSelected ? "true" : "false");
    selectButton.setAttribute("aria-label", isSelected ? "取消选择参考图" : "选择参考图");

    const image = document.createElement("img");
    image.src = imageDisplayUrl(item.thumbnailUrl);
    image.alt = item.prompt;
    image.loading = "lazy";
    image.decoding = "async";
    attachStoredImageRetry(image, item.thumbnailUrl);

    const check = document.createElement("span");
    check.className = "reference-picker-check";
    check.textContent = "✓";

    const caption = document.createElement("small");
    caption.textContent = isSelected ? "已选择" : item.createdAt ? formatTime(item.createdAt) : "历史参考";
    selectButton.append(image, check, caption);
    selectButton.addEventListener("click", () => toggleReferencePickerItem(item.key));

    const previewButton = document.createElement("button");
    previewButton.type = "button";
    previewButton.className = "reference-picker-preview";
    previewButton.title = "查看大图";
    previewButton.setAttribute("aria-label", "查看参考图大图");
    previewButton.textContent = "↗";
    previewButton.addEventListener("click", () => openReferencePickerThumbnailOriginal(item));
    card.append(selectButton, previewButton);
    nodes.push(card);
  });

  if (!referencePickerItems.length && !isLoadingReferencePickerHistory) {
    const empty = document.createElement("p");
    empty.className = "reference-picker-empty";
    empty.textContent = "还没有可复用的历史参考图，可先上传本地图片。";
    nodes.push(empty);
  }

  const hasMore = hasMoreReferenceLibraryItems({
    visibleCount: referencePickerVisibleCount,
    itemCount: referencePickerItems.length,
    historyOffset: referencePickerHistoryOffset
  });
  if (hasMore || isLoadingReferencePickerHistory || referencePickerHistoryError) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "reference-picker-more";
    more.disabled = isLoadingReferencePickerHistory;
    more.textContent = isLoadingReferencePickerHistory
      ? "正在加载全局历史…"
      : referencePickerHistoryError || "加载更多";
    more.addEventListener("click", loadMoreReferencePickerHistory);
    nodes.push(more);
  }

  referencePickerGallery.replaceChildren(...nodes);
  referencePickerGallery.scrollTop = previousScrollTop;
  updateReferencePickerControls();
}

function openReferenceFilePicker() {
  beginReferenceInteraction();
  form.referenceFile.value = "";
  setStatus("等待选择本地参考图...");
}

function beginReferenceInteraction() {
  referenceInteractionEpoch += 1;
  return referenceInteractionEpoch;
}

function toggleReferencePickerItem(key) {
  const item = referencePickerItems.find((candidate) => candidate.key === key);
  if (!item) return;
  const result = selectComposerReferencePickerItem(item);
  if (!result) return;
  referencePickerDraftItems = result.items;
  const card = referencePickerGallery?.querySelector(`[data-reference-key="${CSS.escape(key)}"]`);
  const selected = result.selected;
  card?.classList.toggle("is-selected", selected);
  card?.querySelector(".reference-picker-select")?.setAttribute("aria-pressed", selected ? "true" : "false");
  const caption = card?.querySelector(".reference-picker-select small");
  if (caption) caption.textContent = selected ? "已选择" : item.createdAt ? formatTime(item.createdAt) : "历史参考";
  renderReferencePickerAssets();
  updateReferencePickerControls();
}

function updateReferencePickerControls() {
  if (!referencePickerCount || !referencePickerConfirm || !referencePickerStatus) return;
  const available = Math.max(0, currentReferenceLimit() - referencePickerDraftItems.length);
  const historySummary = referencePickerHistoryTotal > 0 ? ` · 全局 ${referencePickerHistoryTotal} 条记录` : "";
  referencePickerCount.textContent = `已选 ${referencePickerDraftItems.length}/${currentReferenceLimit()}${historySummary}`;
  const dirty = !sameReferencePickerDraft(referencePickerInitialItems, referencePickerDraftItems);
  const overLimit = referencePickerDraftItems.length > currentReferenceLimit();
  referencePickerConfirm.disabled = !dirty || overLimit || referencePickerConfirm.dataset.busy === "true";
  referencePickerConfirm.textContent = "应用选择";
  if (referencePickerStatus.dataset.error) {
    referencePickerStatus.textContent = referencePickerStatus.dataset.error;
    referencePickerStatus.classList.add("is-error");
    return;
  }
  referencePickerStatus.classList.remove("is-error");
  referencePickerStatus.textContent = overLimit
    ? "请先取消多余参考图，再应用选择。"
    : available
    ? `还可选择 ${available} 张；取消或关闭不会改动编辑区。`
    : `已达到 ${currentReferenceLimit()} 张上限，可取消任意已选图片。`;
}

async function addSelectedReferencePickerItems() {
  if (referencePickerDraftItems.length > currentReferenceLimit()
    || sameReferencePickerDraft(referencePickerInitialItems, referencePickerDraftItems)) return;
  const selectedItems = normalizeReferencePickerDraft(referencePickerDraftItems, {
    max: currentReferenceLimit()
  });
  const preparedDuringApply = [];
  const requestId = referencePickerRequestId;
  referencePickerConfirm.dataset.busy = "true";
  referencePickerConfirm.disabled = true;
  referencePickerStatus.textContent = selectedItems.length
    ? `正在准备 ${selectedItems.length} 张参考图…`
    : "正在清空参考图…";
  try {
    const assetItems = selectedItems.filter((item) => item.assetId);
    let resolvedAssets = new Map();
    if (assetItems.length) {
      const response = await postJson("/api/asset-library/selection", {
        context: "image-studio",
        ids: assetItems.map((item) => String(item.assetId))
      });
      const assets = Array.isArray(response.assets) ? response.assets : [];
      resolvedAssets = new Map(assets.map((asset) => [String(asset.id || ""), asset]));
      if (resolvedAssets.size !== new Set(assetItems.map((item) => String(item.assetId))).size) {
        throw new Error("部分资产已失效，请刷新资产库后重新选择。");
      }
    }

    const nextItems = [];
    for (const item of selectedItems) {
      if (item.prepared) {
        nextItems.push({ prepared: item.prepared, asset: item.asset || null });
        continue;
      }
      if (item.assetId) {
        const asset = resolvedAssets.get(String(item.assetId));
        if (!asset?.referenceUrl) throw new Error(`资产“${item.prompt || item.assetId}”没有可用原图。`);
        nextItems.push({
          prepared: {
            dataUrl: asset.referenceUrl,
            previewUrl: asset.previewUrl || asset.thumbnailUrl || "",
            sourceKey: canonicalReferenceSourceUrl(asset.referenceUrl),
            size: normalizeReferenceSize({ width: asset.width, height: asset.height })
          },
          asset
        });
        continue;
      }
      const prepared = item.file
        ? await prepareGenerationReferenceFile(item.file)
        : await prepareReferencePickerItem(item);
      preparedDuringApply.push(prepared.dataUrl);
      nextItems.push({
        prepared: {
          ...prepared,
          sourceKey: canonicalReferenceSourceUrl(prepared.sourceKey || prepared.dataUrl || item.key)
        },
        asset: null
      });
    }

    if (requestId !== referencePickerRequestId || nextItems.length > currentReferenceLimit()) {
      for (const prepared of preparedDuringApply) releaseUnusedReferenceAsset(prepared);
      return;
    }
    const previousReferences = [...references];
    applyComposerReferenceItems(nextItems);
    const nextReferences = references;
    pendingNoReferenceConfirmation = null;
    renderReferencePreview();
    for (const previous of previousReferences) {
      if (!nextReferences.includes(previous)) releaseUnusedReferenceAsset(previous);
    }
    closeReferencePicker();
    setStatus(selectedItems.length
      ? `已应用 ${selectedItems.length} 张参考图。`
      : "已清空参考图。");
  } catch (error) {
    for (const prepared of preparedDuringApply) releaseUnusedReferenceAsset(prepared);
    referencePickerStatus.dataset.error = `应用失败：${error?.message || "请重新选择参考图后重试"}`;
  } finally {
    referencePickerConfirm.dataset.busy = "false";
    if (referencePicker && !referencePicker.hidden) updateReferencePickerControls();
  }
}

async function prepareReferencePickerItem(item) {
  const source = canonicalReferenceSourceUrl(item.sourceUrl);
  const storedSource = source.startsWith("/api/stored-image?") || source.startsWith("/api/stored-reference?")
    ? source
    : retryStoredImageUrl(source);
  if (storedSource?.startsWith("/api/stored-image?") || storedSource?.startsWith("/api/stored-reference?")) {
    const selected = await postJson("/api/reference-select", {
      sourceUrl: storedSource,
      thumbnailUrl: item.thumbnailUrl || ""
    }, { timeoutMs: 120000 });
    return {
      dataUrl: selected.url,
      previewUrl: selected.thumbnailUrl || item.thumbnailUrl || "",
      sourceKey: canonicalReferenceSourceUrl(selected.url || item.key),
      size: normalizeReferenceSize({ width: selected.width, height: selected.height })
    };
  }
  const requestUrl = source.startsWith("data:") || source.startsWith("/")
    ? source
    : `/api/image?url=${encodeURIComponent(source)}`;
  const response = await fetch(requestUrl, { credentials: "same-origin" });
  if (!response.ok) throw new Error(`参考图读取失败：HTTP ${response.status}`);
  const blob = await response.blob();
  const type = blob.type.startsWith("image/") ? blob.type : "image/png";
  const extension = type.split("/")[1]?.replace("jpeg", "jpg") || "png";
  const prepared = await prepareGenerationReferenceFile(new File([blob], `recent-reference.${extension}`, { type }));
  return { ...prepared, sourceKey: item.key };
}

async function handleDrop(event) {
  event.preventDefault();
  referenceDropzone.classList.remove("dragging");
  const files = [...(event.dataTransfer?.files || [])];
  if (!files.length) {
    setStatus("拖入的文件里没有图片", true);
    return;
  }
  await addReferenceFiles(files);
}

async function addReferenceFiles(files) {
  beginReferenceInteraction();
  const imageFiles = files.map(eligibleComposerReferenceFile).filter(Boolean);
  if (!imageFiles.length) {
    setStatus(composerReferenceFormatMessage(), true);
    return;
  }
  if (isSeedreamDecompose() && imageFiles.length > 1) {
    setStatus("拆分一次只处理一张原图，请明确选择一张。", true);
    return;
  }

  const available = Math.max(0, currentReferenceLimit() - references.length);
  if (!available) {
    setStatus(`最多添加 ${currentReferenceLimit()} 张参考图，请先移除已有图片。`, true);
    return;
  }
  const acceptedFiles = imageFiles.slice(0, available);
  const epoch = referenceInteractionEpoch;
  setStatus(`正在上传 ${acceptedFiles.length} 张原始参考图...`);
  const results = await settleWithConcurrency(acceptedFiles, prepareGenerationReferenceFile, 3);
  const prepared = results.filter((item) => item.status === "fulfilled").map((item) => item.value);
  const failed = results.filter((item) => item.status === "rejected");
  if (epoch !== referenceInteractionEpoch) {
    for (const item of prepared) releaseUnusedReferenceAsset(item.dataUrl);
    return;
  }
  references = [...references, ...prepared.map((item) => item.dataUrl)].slice(0, currentReferenceLimit());
  referencePreviews = [...referencePreviews, ...prepared.map((item) => item.previewUrl)].slice(0, currentReferenceLimit());
  referenceSourceKeys = [...referenceSourceKeys, ...prepared.map((item) => item.dataUrl)].slice(0, currentReferenceLimit());
  referenceDimensions = [...referenceDimensions, ...prepared.map((item) => item.size)].slice(0, currentReferenceLimit());
  pendingNoReferenceConfirmation = null;
  renderReferencePreview();
  if (failed.length && !prepared.length) {
    setStatus(failed[0].reason?.message || "参考图上传失败。", true);
    return;
  }
  setStatus(
    failed.length
      ? `已上传 ${prepared.length} 张原始参考图，${failed.length} 张失败。`
      : imageFiles.length > acceptedFiles.length
      ? `已添加 ${acceptedFiles.length} 张参考图，最多保留 ${currentReferenceLimit()} 张。`
      : `已添加 ${prepared.length} 张原始参考图。`
  );
}

async function settleWithConcurrency(items, worker, concurrency = 3) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        results[index] = { status: "fulfilled", value: await worker(items[index], index) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  });
  await Promise.all(workers);
  return results;
}

function renderReferencePreview() {
  const grid = referencePreviewGrid(references.length);
  referencePreview.dataset.count = String(references.length);
  referencePreview.style.setProperty("--reference-columns", String(grid.columns));
  referencePreview.style.setProperty("--reference-rows", String(grid.rows));
  referencePreview.replaceChildren(
    ...references.map((item, index) => {
      const card = document.createElement("div");
      card.className = "reference-card";
      card.title = `参考图 ${index + 1}`;

      const preview = document.createElement("button");
      preview.type = "button";
      preview.className = "reference-card-preview";
      preview.title = `查看参考图 ${index + 1} 大图`;
      preview.setAttribute("aria-label", `查看参考图 ${index + 1} 大图`);
      const listUrl = referenceViewerPreviewUrl(item, referencePreviews[index]);
      const visual = listUrl ? document.createElement("img") : createImageListPlaceholder("暂无缩略预览");
      if (listUrl) {
        visual.src = listUrl;
        visual.alt = `参考图 ${index + 1}`;
        visual.addEventListener("load", () => cacheSafeThumbnail(listUrl), { once: true });
      }
      preview.appendChild(visual);
      preview.addEventListener("click", () => openReferenceImageViewer(
        item,
        referenceViewerPreviewUrl(item, referencePreviews[index]),
        referencePreviewFallbackUrl(item, referencePreviews[index])
      ));
      card.appendChild(preview);

      if (references.length > 1) {
        const order = document.createElement("span");
        order.className = "reference-card-order";
        const previous = document.createElement("button");
        previous.type = "button";
        previous.textContent = "←";
        previous.disabled = index === 0;
        previous.title = `将参考图 ${index + 1} 前移`;
        previous.setAttribute("aria-label", `将参考图 ${index + 1} 前移`);
        previous.addEventListener("click", () => moveReference(index, -1));
        const next = document.createElement("button");
        next.type = "button";
        next.textContent = "→";
        next.disabled = index === references.length - 1;
        next.title = `将参考图 ${index + 1} 后移`;
        next.setAttribute("aria-label", `将参考图 ${index + 1} 后移`);
        next.addEventListener("click", () => moveReference(index, 1));
        order.append(previous, next);
        card.appendChild(order);
      }

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "reference-card-remove";
      remove.title = `移除参考图 ${index + 1}`;
      remove.setAttribute("aria-label", `移除参考图 ${index + 1}`);
      remove.textContent = "×";
      remove.addEventListener("click", () => removeReference(index));
      card.appendChild(remove);
      return card;
    })
  );
  form.addReference.hidden = references.length >= currentReferenceLimit();
  form.addReference.title = (isSeedreamDecompose() ? "待拆原图 " : "参考图 ") + references.length + "/" + currentReferenceLimit();
  updateReferencePickerControls();
  if (form.seedreamOperation) {
    if (seedreamReferenceSizeRead?.source !== references[0]) seedreamReferenceSizeRead = null;
    renderSeedream55Controls();
    void readSeedreamFirstReferenceSize();
  }
  const label = form.addReference.querySelector("small");
  if (label) {
    label.textContent = isSeedream55(form.model.value)
      ? (isSeedreamDecompose() ? "待拆原图 " : "参考图 ") + references.length + "/" + currentReferenceLimit()
      : "添加参考";
  }
  if (form.maskEdit?.checked) {
    void initializeMaskCanvasFromReference({ force: true })
      .catch((error) => setStatus(error?.message || "遮罩原图加载失败。", true));
  }
}

function moveReference(index, delta) {
  const nextIndex = index + delta;
  if (index < 0 || nextIndex < 0 || nextIndex >= references.length) return;
  for (const values of [references, referencePreviews, referenceSourceKeys, referenceDimensions]) {
    [values[index], values[nextIndex]] = [values[nextIndex], values[index]];
  }
  const assetByUrl = new Map(imageStudioAssetSelections.map((asset) => [asset.referenceUrl, asset]));
  imageStudioAssetSelections = references.map((url) => assetByUrl.get(url)).filter(Boolean);
  referenceInteractionEpoch += 1;
  pendingNoReferenceConfirmation = null;
  renderReferencePreview();
  setStatus(
    nextIndex === 0
      ? "图一已更新；保持原图比例时将使用新的图一尺寸。"
      : "参考图顺序已更新。"
  );
}

function removeReference(index) {
  const removed = references[index];
  references.splice(index, 1);
  referencePreviews.splice(index, 1);
  referenceSourceKeys.splice(index, 1);
  referenceDimensions.splice(index, 1);
  imageStudioAssetSelections = imageStudioAssetSelections.filter((asset) => asset.referenceUrl !== removed);
  pendingNoReferenceConfirmation = null;
  renderReferencePreview();
  releaseUnusedReferenceAsset(removed);
}

function releaseUnusedReferenceAsset(value) {
  if (typeof value !== "string" || !value.startsWith("/api/stored-reference?")
    || references.includes(value) || savedSeedreamGenerationReferences?.some(item => item.prepared.dataUrl === value)) return;
  try {
    const file = new URL(value, window.location.origin).searchParams.get("file");
    if (!file) return;
    apiJson(`/api/reference-asset?file=${encodeURIComponent(file)}`, { method: "DELETE" })
      .catch((error) => console.warn(`Reference release failed: ${error.message}`));
  } catch {}
}

async function readFileAsDataUrl(file) {
  file = await prepareLosslessUploadFile(file);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsDataURL(file);
  });
}

function dataUrlToBlob(value) {
  const match = String(value || "").match(/^data:([^;,]+);base64,(.+)$/s);
  if (!match) throw new Error("压缩图片数据无效。");
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: match[1] || "application/octet-stream" });
}

async function compressReferenceFile(file) {
  let size = null;
  try { const image = await loadImageFromFile(file); size = normalizeReferenceSize({ width: image.naturalWidth, height: image.naturalHeight }); URL.revokeObjectURL(image.src); } catch {}
  return { dataUrl: await readFileAsDataUrl(file), size };
}

async function prepareGenerationReferenceFile(file) {
  if (!file?.type?.startsWith("image/")) throw new Error("请选择图片文件。");

  const image = await loadImageFromFile(file);
  let uploadSessionId = "";
  try {
    const originalSize = normalizeReferenceSize({
      width: image.naturalWidth,
      height: image.naturalHeight
    });
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    const sha256 = [...new Uint8Array(digest)]
      .map((value) => value.toString(16).padStart(2, "0"))
      .join("");
    const response = await postJson("/api/asset-library/uploads", {
      name: file.name || "reference-image",
      filename: file.name || "reference-image",
      bytes: file.size,
      mime: file.type,
      mediaType: "image",
      purpose: "reference"
    });
    const session = response.session || response;
    const upload = response.upload || response;
    uploadSessionId = String(session.id || "");
    if (!uploadSessionId || !["direct", "multipart"].includes(upload.mode)) {
      throw new Error("当前存储未启用参考图直传");
    }
    const parts = upload.mode === "multipart"
      ? await uploadReferenceMultipart(file, uploadSessionId, upload)
      : await uploadReferenceDirect(file, upload);
    const stored = await postJson("/api/asset-library/uploads/complete", {
      id: uploadSessionId,
      parts,
      sha256,
      width: originalSize?.width,
      height: originalSize?.height
    }, { timeoutMs: 120000 });
    return {
      dataUrl: stored.url,
      previewUrl: stored.thumbnailUrl || stored.previewUrl || "",
      size: normalizeReferenceSize({ width: stored.width, height: stored.height }) || originalSize
    };
  } catch (error) {
    if (uploadSessionId) {
      await apiJson(`/api/asset-library/uploads?id=${encodeURIComponent(uploadSessionId)}`, {
        method: "DELETE"
      }).catch(() => null);
    }
    throw error;
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

async function uploadReferenceDirect(file, upload) {
  if (!upload.url) throw new Error("参考图上传会话没有返回对象存储地址");
  const response = await fetch(upload.url, {
    method: upload.method || "PUT",
    headers: upload.headers || { "Content-Type": file.type },
    body: file
  });
  if (!response.ok) throw new Error(`参考图上传对象存储失败（${response.status}）`);
  return [];
}

async function uploadReferenceMultipart(file, uploadSessionId, upload) {
  const partSize = Math.max(1, Number(upload.partSize) || 8 * 1024 * 1024);
  const partCount = Math.max(1, Number(upload.partCount) || Math.ceil(file.size / partSize));
  const completed = [];
  for (let partNumber = 1; partNumber <= partCount; partNumber += 1) {
    const descriptor = await postJson(upload.signPartEndpoint || "/api/asset-library/uploads/parts", {
      id: uploadSessionId,
      partNumber
    });
    const start = (partNumber - 1) * partSize;
    const body = file.slice(start, Math.min(file.size, start + partSize));
    const response = await fetch(descriptor.url || descriptor.uploadUrl, {
      method: descriptor.method || "PUT",
      headers: descriptor.headers || {},
      body
    });
    if (!response.ok) throw new Error(`参考图第 ${partNumber} 个分片上传失败（${response.status}）`);
    const etag = response.headers.get("etag") || "";
    if (!etag) throw new Error(`参考图第 ${partNumber} 个分片没有返回 ETag`);
    completed.push({ partNumber, etag });
  }
  return completed;
}

function normalizeReferenceSize(value) {
  const width = Math.round(Number(value?.width));
  const height = Math.round(Number(value?.height));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return null;
  return { width, height };
}

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener("load", () => resolve(image), { once: true });
    image.addEventListener("error", reject, { once: true });
    image.src = URL.createObjectURL(file);
  });
}

async function postJson(url, body, options = {}) {
  return apiJson(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    timeoutMs: options.timeoutMs || API_WRITE_TIMEOUT_MS
  });
}

async function getJson(url) {
  return apiJson(url);
}

async function apiJson(url, options = {}) {
  let lastError = null;
  const timeoutMs = Number(options.timeoutMs || API_TIMEOUT_MS);
  const fetchOptions = { ...options };
  delete fetchOptions.timeoutMs;
  const method = String(fetchOptions.method || "GET").toUpperCase();
  for (let attempt = 1; attempt <= API_RETRY_ATTEMPTS; attempt += 1) {
    try {
      return await withRequestDeadline(async (signal) => {
        const res = await fetch(url, {
          credentials: "same-origin",
          cache: "no-store",
          ...fetchOptions,
          signal
        });
        return await readResponse(res);
      }, { signal: fetchOptions.signal, timeoutMs, method });
    } catch (error) {
      lastError = normalizeApiError(error, timeoutMs);
      if (fetchOptions.signal?.aborted || !shouldRetryApiError(error, method) || attempt >= API_RETRY_ATTEMPTS) break;
      await wait(API_RETRY_BASE_DELAY_MS * attempt);
    }
  }
  throw lastError || new Error("请求失败");
}

function normalizeApiError(error, timeoutMs) {
  if (error?.name === "AbortError") {
    return new Error(`请求超时（${Math.round(timeoutMs / 1000)}秒），请稍后刷新结果。`);
  }
  return error;
}

function shouldRetryApiError(error, method = "GET") {
  if (!["GET", "HEAD"].includes(String(method || "GET").toUpperCase())) return false;
  const message = String(error?.message || "");
  return error instanceof TypeError
    || /failed to fetch|network|load failed|connection|aborted/i.test(message);
}

async function readResponse(res) {
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || res.statusText };
  }
  if (!res.ok) {
    const error = data.error;
    const message = typeof error === "string" ? error : error?.message || data.message || res.statusText;
    const responseError = new Error(message);
    responseError.statusCode = res.status;
    throw responseError;
  }
  return data;
}

async function readHistoryPage(offset = 0, limit = HISTORY_PAGE_SIZE) {
  if (offset === "tail") {
    return normalizeHistoryPage(await getJson(`/api/history?tail=1&limit=${limit}`));
  }

  const query = `offset=${Math.max(0, Number(offset || 0))}&limit=${limit}`;
  return normalizeHistoryPage(await getJson(`/api/history?${query}`));
}

async function readIncrementalHistoryPage(updatedSince, cursor = "") {
  const combined = { items: [], deleted: [], dataVersion: updatedSince, nextCursor: cursor || null };
  do {
    const params = new URLSearchParams({ updatedSince, limit: "200" });
    if (combined.nextCursor) params.set("cursor", combined.nextCursor);
    const page = await getJson(`/api/history?${params}`);
    combined.items.push(...(page.items || []));
    combined.deleted.push(...(page.deleted || []));
    combined.dataVersion = page.dataVersion || combined.dataVersion;
    combined.nextCursor = page.nextCursor || null;
  } while (combined.nextCursor);
  return combined;
}

function mergeIncrementalHistoryPage(current, page = {}) {
  const deleted = new Set((page.deleted || []).map((item) => item.localId));
  const byId = new Map(current.filter((item) => !deleted.has(item.localId)).map((item) => [item.localId, item]));
  for (const item of page.items || []) byId.set(item.localId, mergeHistoryRecordForDisplay(byId.get(item.localId), item));
  return sortHistoryOldestFirst([...byId.values()]);
}

function incrementalHistorySnapshot(cachedPage, page) {
  return {
    items: mergeIncrementalHistoryPage(cachedPage.items, page),
    total: Math.max(0, Number(cachedPage.total || 0) + Number((page.items || []).length) - Number((page.deleted || []).length)),
    offset: cachedPage.offset || 0,
    dataVersion: page.dataVersion || cachedPage.dataVersion
  };
}

async function readHistoryRailPage(offset = "tail", limit = HISTORY_RAIL_PAGE_SIZE) {
  if (offset === "tail") {
    return normalizeHistoryPage(await getJson(`/api/history?rail=1&tail=1&limit=${limit}`));
  }

  const query = `rail=1&offset=${Math.max(0, Number(offset || 0))}&limit=${limit}`;
  return normalizeHistoryPage(await getJson(`/api/history?${query}`));
}

function normalizeHistoryPage(page) {
  const items = (Array.isArray(page.items) ? page.items : []).filter(isDisplayableHistoryRecord);
  sortHistoryOldestFirst(items);
  return {
    items,
    total: Number(page.total || items.length),
    offset: Number(page.offset || 0),
    requiresFullRefresh: page.requiresFullRefresh === true,
    dataVersion: page.requiresFullRefresh ? "" : page.dataVersion || items.reduce((latest, item) => {
      const value = String(item.updatedAt || item.createdAt || "");
      return value > latest ? value : latest;
    }, "")
  };
}

function mergeHistoryRecordForDisplay(existing = {}, incoming = {}) {
  const existingHasImage = hasDisplayImage(existing);
  const incomingHasImage = hasDisplayImage(incoming);
  const merged = {
    ...existing,
    ...incoming,
    createdAt: incoming.createdAt || existing.createdAt,
    estimatedSeconds: incoming.estimatedSeconds ?? existing.estimatedSeconds,
    payload: {
      ...(existing.payload || {}),
      ...(incoming.payload || {})
    }
  };

  if (existingHasImage && !incomingHasImage) {
    merged.status = existing.status === "succeeded" || existing.url ? "succeeded" : existing.status;
    merged.progress = existing.progress ?? merged.progress;
    merged.raw = existing.raw || merged.raw;
    merged.error = existing.error || "";
    merged.url = existing.url || merged.url;
    merged.previewUrl = existing.previewUrl || merged.previewUrl;
    merged.thumbnailUrl = existing.thumbnailUrl || merged.thumbnailUrl;
    merged.originalUrl = existing.originalUrl || merged.originalUrl;
    merged.storedImage = existing.storedImage || merged.storedImage;
    merged.storedPreview = existing.storedPreview || merged.storedPreview;
    merged.storedThumbnail = existing.storedThumbnail || merged.storedThumbnail;
  }

  if (incomingHasImage) {
    merged.status = incoming.status === "failed" || incoming.status === "violation" ? incoming.status : "succeeded";
    merged.progress = 100;
  }

  return preserveCdnDisplayUrls({ existing, incoming: merged });
}

function hasDisplayImage(record = {}) {
  return Boolean(record.url || record.previewUrl || record.thumbnailUrl);
}

function hasMeaningfulPayload(record = {}) {
  const payload = record.payload || {};
  return Boolean(payload.prompt || payload.model || payload.aspectRatio || payload.resolution || payload.imageSize || payload.images?.length);
}

function isDisplayableHistoryRecord(record = {}) {
  return Boolean(record.localId && (hasMeaningfulPayload(record) || hasDisplayImage(record) || record.error));
}

function stableHistoryRecordSignature(record = {}) {
  return JSON.stringify(batchRecords(record).map((item) => ({
    localId: item.localId || "",
    id: item.id || "",
    status: item.status || "",
    url: item.url || "",
    previewUrl: item.previewUrl || "",
    thumbnailUrl: item.thumbnailUrl || "",
    error: item.error || "",
    batchIndex: Number(item.payload?.batchIndex || 0)
  })));
}

function stableBatchGroupSignature(record = {}) {
  const groupId = record.payload?.batchGroupId;
  const records = groupId
    ? history.filter((item) => item.payload?.batchGroupId === groupId)
    : [record];
  return stableHistoryRecordSignature({
    ...record,
    batchItems: records.length ? records : record.batchItems
  });
}

async function readHistoryRecord(localId) {
  return getJson(`/api/history?localId=${encodeURIComponent(localId)}`);
}

async function readCachedHistoryPage() {
  if (!authenticatedAccount) return { items: [], total: 0, offset: 0 };
  const persistentPage = await historyCacheStore?.readPage();
  if (persistentPage?.items?.length) return normalizeHistoryPage(persistentPage);
  try {
    const cached = JSON.parse(sessionStorage.getItem(HISTORY_CACHE_KEY) || "{}");
    if (cached.accountId !== authenticatedAccount) return { items: [], total: 0, offset: 0 };
    const items = (Array.isArray(cached.items) ? cached.items : []).filter(isDisplayableHistoryRecord);
    sortHistoryOldestFirst(items);
    return normalizeHistoryPage(restoreHistoryCachePage({ ...cached, items }));
  } catch {
    return { items: [], total: 0 };
  }
}

function writeCachedHistoryPage(page) {
  if (!authenticatedAccount) return;
  historyCacheStore?.writePage(page);
  page.items.slice(-HISTORY_PAGE_SIZE).forEach((record) => {
    if (record.thumbnailUrl) cacheSafeThumbnail(record.thumbnailUrl);
  });
  try {
    sessionStorage.setItem(HISTORY_CACHE_KEY, JSON.stringify({
      accountId: authenticatedAccount,
      cacheVersion: historyCachePageNeedsRefresh(page) ? 1 : HISTORY_CACHE_CONTENT_VERSION,
      items: page.items.slice(-HISTORY_CACHE_MAX_ITEMS).map(sanitizeHistorySummary),
      total: page.total,
      offset: page.offset || 0,
      dataVersion: page.dataVersion || ""
    }));
  } catch {
    // Cache is only for perceived speed; ignore quota/private-mode failures.
  }
}

async function saveRecord(record) {
  return postJson("/api/history", record);
}

async function clearRecords() {
  await apiJson("/api/history", { method: "DELETE" });
}

async function deleteRecord(id) {
  await apiJson(`/api/history?id=${encodeURIComponent(id)}`, { method: "DELETE" });
}

async function deleteBatchRecords(batchGroupId) {
  await apiJson(`/api/history?batchGroupId=${encodeURIComponent(batchGroupId)}`, { method: "DELETE" });
}

async function migrateLocalStorageHistory() {
  const rawLocalHistory = localStorage.getItem(HISTORY_KEY);
  if (!rawLocalHistory) return;

  try {
    const oldRecords = JSON.parse(rawLocalHistory);
    if (Array.isArray(oldRecords)) {
      const existingPage = await readHistoryPage(0, 100);
      const existingIds = new Set(existingPage.items.map((item) => item.localId));
      for (const record of oldRecords) {
        if (record.localId && !existingIds.has(record.localId)) {
          await saveRecord(record);
        }
      }
    }
    localStorage.removeItem(HISTORY_KEY);
  } catch (error) {
    console.warn("Failed to migrate localStorage history", error);
  }
}

async function upsertHistory(record, options = {}) {
  const existingIndex = history.findIndex((item) => item.localId === record.localId);
  let nextRecord = record;

  if (existingIndex >= 0) {
    nextRecord = mergeHistoryRecordForDisplay(history[existingIndex], record);
    history[existingIndex] = nextRecord;
  } else {
    if (!isDisplayableHistoryRecord(nextRecord)) return nextRecord;
    history.push(nextRecord);
    historyTotal += 1;
  }

  sortHistoryOldestFirst(history);
  if (options.persist !== false) {
    if (options.persist === "background") {
      saveHistoryRecordInBackground(nextRecord);
    } else {
      const savedRecord = await saveRecord(nextRecord);
      if (savedRecord?.localId) {
        nextRecord = mergeSavedHistoryRecord(savedRecord) || nextRecord;
      }
    }
  }
  writeCachedHistoryPage({ items: history, total: historyTotal || history.length, offset: historyOffset });
  mergeRecordsIntoRailHistory([nextRecord]);
  if (options.render !== false) {
    const restoreScroll = rememberScrollPosition();
    renderHistory(false, options.renderOptions || { restoreListScroll: true });
    restoreScroll();
  }
  return nextRecord;
}

function saveHistoryRecordInBackground(record) {
  const snapshot = historyRecordForBackgroundSave(cloneHistoryRecord(record));
  saveRecord(snapshot).then((savedRecord) => {
    if (!savedRecord?.localId) return;
    const merged = mergeSavedHistoryRecord(savedRecord);
    if (!merged) return;
    writeCachedHistoryPage({ items: history, total: historyTotal || history.length, offset: historyOffset });
    mergeRecordsIntoRailHistory([merged]);
    updateHistoryRecordCard(merged.localId);
  }).catch((error) => {
    console.warn("Background history save failed", error);
  });
}

function mergeSavedHistoryRecord(savedRecord) {
  const savedIndex = history.findIndex((item) => item.localId === savedRecord.localId);
  if (savedIndex < 0) return null;
  history[savedIndex] = mergeHistoryRecordForDisplay(history[savedIndex], savedRecord);
  sortHistoryOldestFirst(history);
  return history.find((item) => item.localId === savedRecord.localId) || null;
}

function cloneHistoryRecord(record) {
  if (typeof structuredClone === "function") return structuredClone(record);
  return JSON.parse(JSON.stringify(record));
}

function scheduleHistoryRender(isLoading = false, options = {}) {
  pendingHistoryRender = mergeHistoryRenderRequest(pendingHistoryRender, { isLoading, options });
  if (pendingHistoryRenderTimer) return;
  pendingHistoryRenderTimer = window.setTimeout(() => {
    const request = pendingHistoryRender;
    pendingHistoryRender = null;
    pendingHistoryRenderTimer = 0;
    if (!request) return;
    renderHistory(request.isLoading, request.options);
  }, HISTORY_RENDER_DEBOUNCE_MS);
}

function mergeHistoryRenderRequest(previous, next) {
  if (!previous) {
    return {
      isLoading: next.isLoading,
      options: mergeHistoryRenderOptions({}, next.options)
    };
  }
  return {
    isLoading: previous.isLoading || next.isLoading,
    options: mergeHistoryRenderOptions(previous.options, next.options)
  };
}

function updateHistoryRecordCard(localId) {
  if (!historyList || !localId) return false;
  const record = groupHistoryRecords(history).find((item) => (
    item.localId === localId
    || batchRecords(item).some((child) => child.localId === localId)
  ));
  if (!record) return false;
  const escapedId = window.CSS?.escape ? CSS.escape(record.localId) : record.localId.replace(/"/g, "\\\"");
  const existing = historyList.querySelector(`[data-local-id="${escapedId}"]`);
  if (!existing) return false;
  const replacement = renderHistoryCard(record);
  preserveStableHistoryMedia(existing, replacement);
  const listScrollTop = currentHistoryListScrollTop();
  const wasNearLatest = isHistoryListNearLatest();
  existing.replaceWith(replacement);
  if (wasNearLatest) {
    historyList.scrollTop = Math.max(0, historyList.scrollHeight - historyList.clientHeight);
  } else {
    historyList.scrollTop = listScrollTop;
  }
  return true;
}

function preserveStableHistoryMedia(existing, replacement) {
  [".history-thumb", ".result-preview-button"].forEach((selector) => {
    const current = existing.querySelector(selector);
    const next = replacement.querySelector(selector);
    if (!current || !next || !current.dataset.mediaKey) return;
    if (current.dataset.mediaKey !== next.dataset.mediaKey) return;
    if (!current.querySelector("img") || !next.querySelector("img")) return;
    next.replaceWith(current);
  });
}

function refreshHistoryRecordDisplay(localId, renderOptions = {}) {
  if (localId && updateHistoryRecordCard(localId)) return;
  scheduleHistoryRender(false, renderOptions);
}

function renderHistory(isLoading = false, options = {}) {
  const shouldRestoreListScroll = options.restoreListScroll === true;
  const listScrollTop = Number.isFinite(options.listScrollTop)
    ? Math.max(0, options.listScrollTop)
    : null;
  const previousListScrollTop = currentHistoryListScrollTop();
  const canScrollToBottom = options.scrollToBottom && (options.forceScrollToBottom || shouldFollowHistoryLatest());
  historyCount.textContent = `${historyTotal || history.length} 条记录`;

  if (isLoading) {
    historyList.innerHTML = '<div class="history-empty">正在加载生成记录...</div>';
    return;
  }

  if (!history.length) {
    historyList.innerHTML = '<div class="history-empty">还没有生成记录</div>';
    return;
  }

  const visibleHistory = groupHistoryRecords(history);
  const filteredHistory = filterVisibleHistory(visibleHistory);
  if (options.forceScrollToBottom) historyNavigationId = "";
  const viewport = historyNavigationWindow(filteredHistory, historyNavigationId, historyRenderLimit);
  const viewportHistory = filteredHistory.slice(viewport.start, viewport.end);
  const children = [];
  if (historyOffset > 0) children.push(renderAutoLoadIndicator());
  const existingCards = new Map([...historyList.querySelectorAll(":scope > .history-card")].map((card) => [card.dataset.localId, card]));
  children.push(...viewportHistory.map((record) => {
    const signature = historyDisplaySignature(record);
    let card = existingCards.get(record.localId);
    if (!card || card.dataset.displaySignature !== signature) {
      card = renderHistoryCard(record);
      card.dataset.displaySignature = signature;
    }
    card.classList.toggle("active", record.localId === activeHistoryId);
    return card;
  }));
  historyList.replaceChildren(...children);
  renderCurrentHistoryRail(visibleHistory);
  if (options.scrollToBottom) {
    if (canScrollToBottom) {
      restoreHistoryListToBottomSoon();
    } else {
      showHistoryNewRecordsNotice();
      const restoreTop = listScrollTop ?? previousListScrollTop;
      restoreHistoryListScrollSoon(restoreTop);
    }
  }
  else if (listScrollTop !== null) restoreHistoryListScrollSoon(listScrollTop);
  else if (shouldRestoreListScroll) restoreHistoryListScrollSoon(previousListScrollTop);
}

function ensureHistoryNewRecordsButton() {
  if (!historyHead || historyNewRecordsButton) return historyNewRecordsButton;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "history-new-records";
  button.textContent = "有新任务";
  button.hidden = true;
  button.addEventListener("click", () => {
    hideHistoryNewRecordsNotice();
    renderHistory(false, { scrollToBottom: true, forceScrollToBottom: true });
  });
  historyHead.append(button);
  historyNewRecordsButton = button;
  return button;
}

function showHistoryNewRecordsNotice() {
  const button = ensureHistoryNewRecordsButton();
  if (!button) return;
  button.hidden = false;
}

function hideHistoryNewRecordsNotice() {
  if (historyNewRecordsButton) historyNewRecordsButton.hidden = true;
}

function filterVisibleHistory(records) {
  const query = historySearch?.value.trim().toLowerCase() || "";
  const date = historyDateSearch?.value || "";
  if (!query && !date) return records;
  return records.filter((record) => (
    (!query || historySearchText(record).includes(query))
    && (!date || historyDateText(record) === date)
  ));
}

function historySearchText(record) {
  const payload = record.payload || {};
  return [
    record.id,
    record.localId,
    record.status,
    payload.model,
    payload.prompt,
    payload.originalPrompt,
    payload.aspectRatio,
    payload.resolution,
    payload.ratio
  ].filter(Boolean).join(" ").toLowerCase();
}

function historyDateText(record) {
  const value = record.createdAt || record.updatedAt || "";
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : "";
}

function renderHistoryRail(records) {
  if (!historyRail) return;
  const query = historySearch?.value.trim().toLowerCase() || "";
  const date = historyDateSearch?.value || "";
  const railEntries = sortHistoryNewestFirst([...records])
    .filter((record) => (
      (!query || historySearchText(record).includes(query))
      && (!date || historyDateText(record) === date)
    ))
    .flatMap(historyRailEntries);

  const railViewport = historyViewportWindow({ itemCount: railEntries.length, firstVisible: 0, visibleCount: historyRailRenderLimit, neighbourCount: 0 });
  const viewportEntries = railEntries.slice(railViewport.start, railViewport.end);
  const children = viewportEntries.map((entry, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `history-rail-thumb ${entry.record.localId === activeHistoryId || entry.record.batchItems?.some((item) => item.localId === activeHistoryId) ? "active" : ""}`;
    button.title = entry.record.payload?.prompt || formatTime(entry.record.createdAt);
    button.dataset.localId = entry.record.localId;
    const img = document.createElement("img");
    img.src = imageDisplayUrl(entry.thumb);
    img.alt = "";
    const loadingAttributes = railImageLoadingAttributes(index);
    img.loading = loadingAttributes.loading;
    img.decoding = loadingAttributes.decoding;
    img.fetchPriority = loadingAttributes.fetchPriority;
    attachHistoryRailImageRetry(img, entry, button);
    button.appendChild(img);
    button.addEventListener("click", () => jumpToHistoryRecord(entry.record.localId));
    return button;
  });
  if (railHistoryOffset > 0 || viewportEntries.length < railEntries.length) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "history-rail-more";
    more.textContent = isLoadingMoreRail ? "加载中..." : "加载更多";
    more.disabled = isLoadingMoreRail;
    more.addEventListener("click", () => {
      if (viewportEntries.length < railEntries.length) {
        historyRailRenderLimit += HISTORY_RAIL_LOAD_MORE_SIZE;
        renderHistoryRail(records);
      } else loadMoreHistoryRail();
    });
    children.push(more);
  }
  historyRail.replaceChildren(...children);
}

function historyRailEntries(record) {
  const items = batchRecords(record).filter((item) => hasDisplayImage(item));
  const source = items.length ? items : [record];
  return source
    .map((item) => ({
      record,
      item,
      thumb: imageThumbnailUrl(item) || historyRailThumb(item)
    }))
    .filter((entry) => entry.thumb);
}

function renderCurrentHistoryRail(fallbackRecords = groupHistoryRecords(history)) {
  renderHistoryRail(railRenderRecords({
    railHistoryLoaded,
    railHistory: groupHistoryRecords(railHistory),
    fallbackRecords,
    isInitialRailLoading
  }));
}

function mergeRecordsIntoRailHistory(records) {
  if (!railHistory.length) return;
  let changed = false;
  records.forEach((record) => {
    if (!record?.localId) return;
    const index = railHistory.findIndex((item) => item.localId === record.localId);
    if (index >= 0) {
      const existing = railHistory[index];
      const merged = mergeHistoryRecordForDisplay(existing, record);
      railHistory[index] = merged;
      if (historyRailDisplaySignature(existing) !== historyRailDisplaySignature(merged)) {
        changed = true;
      }
    } else if (historyRailThumb(record)) {
      railHistory.push(record);
      changed = true;
    }
  });
  if (!changed) return;
  const loadedLimit = Math.max(HISTORY_RAIL_PAGE_SIZE, railHistory.length + records.length);
  railHistory = sortHistoryNewestFirst(railHistory).slice(0, loadedLimit);
  renderCurrentHistoryRail();
}

function mergeCurrentRailHistoryPage(pageItems) {
  return mergeRailHistoryPage({
    railHistory,
    history,
    pageItems,
    limit: Math.max(HISTORY_RAIL_PAGE_SIZE, railHistory.length + pageItems.length)
  });
}

function historyRailThumb(record) {
  const batchItems = batchRecords(record).filter((item) => hasDisplayImage(item));
  return record.thumbnailUrl
    || batchItems.find((item) => item.thumbnailUrl)?.thumbnailUrl
    || "";
}

async function jumpToHistoryRecord(localId) {
  const epoch = ++historyNavigationEpoch;
  let targetRecord = history.find((record) => record.localId === localId)
    || railHistory.find((record) => record.localId === localId);
  try {
    if (!targetRecord) targetRecord = await readHistoryRecord(localId);
    if (!targetRecord || epoch !== historyNavigationEpoch) return;
    const groupId = targetRecord.payload?.batchGroupId;
    if (groupId && !history.some((record) => record.payload?.batchGroupId === groupId)) {
      await syncRelatedRecordsFromServer(targetRecord, { render: false });
    }
    if (epoch !== historyNavigationEpoch) return;
    if (!history.some((record) => record.localId === localId)) {
      history = sortHistoryOldestFirst([...history, targetRecord]);
    }
    const grouped = groupHistoryRecords(history);
    const window = historyNavigationWindow(grouped, localId, historyRenderLimit);
    if (!window.targetId) throw new Error("没有找到对应历史记录");
    historyNavigationId = window.targetId;
    activeHistoryId = window.targetId;
    if (!historyNavigationWindow(filterVisibleHistory(grouped), localId, historyRenderLimit).targetId) {
      if (historySearch) historySearch.value = "";
      if (historyDateSearch) historyDateSearch.value = "";
    }
    renderHistory();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (epoch !== historyNavigationEpoch) return;
    const escapedId = globalThis.CSS?.escape ? CSS.escape(window.targetId) : window.targetId.replace(/"/g, "\\\"");
    const card = historyList?.querySelector(`[data-local-id="${escapedId}"]`);
    if (!card) throw new Error("对应历史记录未能显示，请重试");
    card.scrollIntoView({ behavior: "instant", block: "center" });
  } catch (error) {
    if (epoch === historyNavigationEpoch) setStatus(`历史定位失败：${error.message}`, true);
  }
}

function renderAutoLoadIndicator() {
  const indicator = document.createElement("div");
  indicator.className = "load-more";
  indicator.textContent = isLoadingMoreHistory ? "正在加载更早记录..." : "向上滚动加载更早记录";
  return indicator;
}

async function loadInitialHistoryRail() {
  let shouldRenderFallback = false;
  try {
    const page = await readHistoryRailPage("tail", HISTORY_RAIL_PAGE_SIZE);
    railHistory = mergeCurrentRailHistoryPage(page.items);
    railHistoryTotal = page.total;
    railHistoryOffset = page.offset;
    railHistoryLoaded = true;
    lastHistoryRailRefreshAt = Date.now();
    renderHistoryRail(groupHistoryRecords(railHistory));
  } catch (error) {
    console.warn("Failed to load history rail", error);
    shouldRenderFallback = true;
  } finally {
    isInitialRailLoading = false;
    if (shouldRenderFallback) renderCurrentHistoryRail();
  }
}

function requestHistoryRailRefresh({ fromError = false } = {}) {
  const now = Date.now();
  if (fromError) {
    if (now - lastHistoryRailErrorRefreshAt < HISTORY_RAIL_ERROR_REFRESH_COOLDOWN_MS) return;
    lastHistoryRailErrorRefreshAt = now;
  } else if (now - lastHistoryRailRefreshAt < HISTORY_RAIL_REFRESH_INTERVAL_MS) {
    return;
  }
  if (historyRailRefreshTimer || isRefreshingHistoryRail) return;
  historyRailRefreshTimer = window.setTimeout(() => {
    historyRailRefreshTimer = 0;
    refreshHistoryRailFromServer().catch((error) => {
      console.warn("Failed to refresh history rail", error);
    });
  }, HISTORY_RAIL_REFRESH_DEBOUNCE_MS);
}

async function refreshHistoryRailFromServer() {
  if (isRefreshingHistoryRail || document.hidden) return;
  isRefreshingHistoryRail = true;
  try {
    const limit = Math.min(200, Math.max(HISTORY_RAIL_PAGE_SIZE, railHistory.length));
    const page = await readHistoryRailPage("tail", limit);
    railHistory = mergeCurrentRailHistoryPage(page.items);
    railHistoryTotal = page.total;
    railHistoryOffset = page.offset;
    railHistoryLoaded = true;
    lastHistoryRailRefreshAt = Date.now();
    renderCurrentHistoryRail();
  } finally {
    isRefreshingHistoryRail = false;
  }
}

async function loadMoreHistoryRail() {
  if (isLoadingMoreRail || railHistoryOffset <= 0) return;
  isLoadingMoreRail = true;
  renderHistoryRail(groupHistoryRecords(railHistory));

  try {
    const nextOffset = Math.max(0, railHistoryOffset - HISTORY_RAIL_LOAD_MORE_SIZE);
    const page = await readHistoryRailPage(nextOffset, railHistoryOffset - nextOffset);
    railHistory = mergeCurrentRailHistoryPage(page.items);
    railHistoryOffset = page.offset;
    railHistoryTotal = page.total;
    railHistoryLoaded = true;
    renderHistoryRail(groupHistoryRecords(railHistory));
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    isLoadingMoreRail = false;
    renderCurrentHistoryRail();
  }
}

function handleHistoryScroll() {
  lastHistoryUserScrollAt = Date.now();
  rememberHistoryListScroll();
  if (isHistoryListNearLatest()) hideHistoryNewRecordsNotice();
  if (!historyList || historyList.scrollTop > 160) topLoadWheelCount = 0;
}

function handleHistoryWheel(event) {
  lastHistoryUserScrollAt = Date.now();
  if (!historyList || isLoadingMoreHistory || historyOffset <= 0) return;
  if (event.deltaY >= 0 || historyList.scrollTop > 120) {
    topLoadWheelCount = 0;
    return;
  }

  topLoadWheelCount += 1;
  if (topLoadWheelCount >= 2) {
    topLoadWheelCount = 0;
    loadMoreHistory();
  }
}

async function loadMoreHistory() {
  if (isLoadingMoreHistory || historyOffset <= 0) return;
  const previousScrollHeight = historyList?.scrollHeight || 0;
  const previousScrollTop = historyList?.scrollTop || 0;
  isLoadingMoreHistory = true;

  try {
    const nextOffset = Math.max(0, historyOffset - HISTORY_LOAD_MORE_SIZE);
    const page = await readHistoryPage(nextOffset, historyOffset - nextOffset);
    historyRenderLimit += HISTORY_LOAD_MORE_SIZE;
    const knownIds = new Set(history.map((record) => record.localId));
    const nextItems = page.items.filter((record) => !knownIds.has(record.localId));
    history = sortHistoryOldestFirst([...nextItems, ...history]);
    historyOffset = page.offset;
    historyTotal = page.total;
    writeCachedHistoryPage({ items: history, total: historyTotal, offset: historyOffset });
    renderHistory(false, { restoreListScroll: false });
    if (historyList) {
      historyList.scrollTop = Math.max(0, historyList.scrollHeight - previousScrollHeight + previousScrollTop);
      rememberHistoryListScroll();
    }
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    isLoadingMoreHistory = false;
    renderCurrentHistoryRail();
  }
}

function recordTime(record) {
  return new Date(record.createdAt || record.updatedAt || 0).getTime();
}

function sortHistoryNewestFirst(records) {
  return records.sort((a, b) => recordTime(b) - recordTime(a));
}

function sortHistoryOldestFirst(records) {
  return records.sort((a, b) => recordTime(a) - recordTime(b));
}

function groupHistoryRecords(records) {
  const groups = new Map();
  const visible = [];

  records.forEach((record) => {
    const groupId = record.payload?.batchGroupId;
    const total = Number(record.payload?.batchTotal || 1);
    if (!groupId || total <= 1) {
      visible.push(record);
      return;
    }

    const groupKey = groupId;

    if (!groups.has(groupKey)) {
      const group = { ...record, batchItems: [] };
      groups.set(groupKey, group);
      visible.push(group);
    }

    const group = groups.get(groupKey);
    group.batchItems.push(record);
    group.batchItems = mergeBatchItems(group.batchItems, total);
    group.updatedAt = group.batchItems.reduce((latest, item) => (
      recordTime(item) > recordTime(latest) ? item : latest
    ), group).updatedAt;
    group.status = batchGroupStatus(group.batchItems, total, group.status);
    group.progress = Math.round(group.batchItems.reduce((sum, item) => sum + Number(item.progress || 0), 0) / group.batchItems.length);
    group.url = group.batchItems.find((item) => item.url)?.url || group.url;
    group.previewUrl = group.batchItems.find((item) => item.previewUrl)?.previewUrl || group.previewUrl;
    group.thumbnailUrl = group.batchItems.find((item) => item.thumbnailUrl)?.thumbnailUrl || group.thumbnailUrl;
    group.id = group.batchItems.find((item) => item.id)?.id || group.id;
  });

  return visible;
}

function mergeBatchItems(items, total = 1) {
  const byIndex = new Map();
  const normalizedTotal = Math.max(1, Math.min(4, Number(total || 1)));
  normalizeBatchIndexes(items, normalizedTotal).forEach(({ item, index }) => {
    const current = byIndex.get(index);
    if (!current || batchItemScore(item) >= batchItemScore(current)) {
      byIndex.set(index, {
        ...item,
        batchItems: undefined,
        payload: {
          ...(item.payload || {}),
          batchIndex: index,
          batchTotal: Math.max(Number(item.payload?.batchTotal || normalizedTotal || 1), normalizedTotal || 1)
        }
      });
    }
  });
  return [...byIndex.entries()]
    .sort((a, b) => a[0] - b[0])
    .slice(0, Math.max(1, Math.min(4, Number(normalizedTotal || byIndex.size || 1))))
    .map(([, item]) => item);
}

function normalizeBatchIndexes(items, total = 1) {
  const normalizedTotal = Math.max(1, Math.min(4, Number(total || 1)));
  const flattened = flattenBatchRecords(items)
    .slice()
    .sort((a, b) => batchOrderValue(a) - batchOrderValue(b));
  const groupedByRawIndex = new Map();
  flattened.forEach((item) => {
    const index = Number(item.payload?.batchIndex || 0);
    if (index >= 1 && index <= normalizedTotal) {
      const group = groupedByRawIndex.get(index) || [];
      group.push(item);
      groupedByRawIndex.set(index, group);
    }
  });
  const rawIndexKeepers = new Map();
  groupedByRawIndex.forEach((group, rawIndex) => {
    if (group.length <= 1) return;
    const keeper = group
      .slice()
      .sort((a, b) => (
        batchItemScore(b) - batchItemScore(a)
        || batchOrderValue(a) - batchOrderValue(b)
      ))[0];
    rawIndexKeepers.set(rawIndex, keeper);
  });

  const used = new Set();
  const nextFreeIndex = () => {
    for (let index = 1; index <= normalizedTotal; index += 1) {
      if (!used.has(index)) return index;
    }
    return Math.min(normalizedTotal, used.size + 1);
  };

  return flattened.map((item) => {
    const rawIndex = Number(item.payload?.batchIndex || 0);
    const rawGroup = groupedByRawIndex.get(rawIndex) || [];
    const rawKeeper = rawIndexKeepers.get(rawIndex);
    const canUseRaw = rawIndex >= 1
      && rawIndex <= normalizedTotal
      && !used.has(rawIndex)
      && (rawGroup.length <= 1 || rawKeeper === item);
    const index = canUseRaw ? rawIndex : nextFreeIndex();
    used.add(index);
    return { item, index };
  });
}

function batchOrderValue(item) {
  const fromLocalId = Number(String(item?.localId || "").split("-")[0]);
  if (Number.isFinite(fromLocalId) && fromLocalId > 0) return fromLocalId;
  const fromCreatedAt = recordTime(item);
  return Number.isFinite(fromCreatedAt) && fromCreatedAt > 0 ? fromCreatedAt : 0;
}

function batchItemScore(item) {
  const status = item?.status || "";
  const terminal = status === "failed" || status === "violation";
  return (item?.url ? 10000 : 0)
    + (status === "succeeded" ? 8000 : 0)
    + (terminal ? 6000 : 0)
    + (item?.id ? 3000 : 0)
    + (isPendingStatus(status) ? 1000 : 0)
    + Math.min(999, Math.max(0, Math.round(recordTime(item) / 10000000000)));
}

function batchGroupStatus(items, total, fallback) {
  const realItems = flattenBatchRecords(items);
  const pendingItem = realItems.find((item) => isPendingStatus(item.status) && !hasDisplayImage(item));
  if (pendingItem) return pendingItem.status || "running";
  if (realItems.length >= total && realItems.every((item) => item.status === "succeeded" || item.url)) return "succeeded";
  if (realItems.some((item) => item.status === "failed" || item.status === "violation")) return "failed";
  if (realItems.some((item) => item.status === "succeeded" || item.url)) return "running";
  return fallback || "running";
}

function renderHistoryCard(record) {
  const batchItems = batchRecords(record);
  const card = document.createElement("article");
  card.className = `history-card ${record.localId === activeHistoryId ? "active" : ""}`;
  card.dataset.localId = record.localId;

  const thumb = document.createElement("div");
  thumb.className = "history-thumb";
  const referenceItems = historyReferenceItems(record);
  const referenceGrid = referencePreviewGrid(referenceItems.length);
  thumb.dataset.count = String(referenceItems.length);
  thumb.style.setProperty("--history-reference-columns", String(referenceGrid.columns));
  thumb.style.setProperty("--history-reference-rows", String(referenceGrid.rows));
  thumb.dataset.mediaKey = referenceItems.map((item) => item.thumbnailUrl).join("|");
  if (referenceItems.length) {
    referenceItems.forEach((item, index) => {
      const preview = document.createElement("button");
      preview.type = "button";
      preview.className = "history-reference-preview";
      preview.title = `查看参考图 ${index + 1} 大图`;
      preview.setAttribute("aria-label", `查看参考图 ${index + 1} 大图`);
      preview.addEventListener("click", () => openReferenceImageViewer(
        item.originalUrl,
        item.previewUrl,
        referencePreviewFallbackUrl(item.originalUrl, item.thumbnailUrl)
      ));
      if (item.thumbnailUrl) {
        const img = document.createElement("img");
        img.src = imageDisplayUrl(item.thumbnailUrl);
        img.loading = "lazy";
        img.decoding = "async";
        img.alt = `参考图 ${index + 1}`;
        attachStoredImageRetry(img, item.thumbnailUrl);
        preview.appendChild(img);
      } else {
        preview.appendChild(createImageListPlaceholder("暂无缩略预览"));
      }
      thumb.appendChild(preview);
    });
  } else {
    const empty = document.createElement("button");
    empty.type = "button";
    empty.className = "history-reference-empty";
    empty.title = "这条记录没有参考图";
    empty.addEventListener("click", () => showHistoryRecord(record.localId));
    empty.textContent = "无参考图";
    thumb.appendChild(empty);
  }

  const body = document.createElement("div");
  body.className = "history-body";

  const meta = document.createElement("div");
  meta.className = "history-meta";
  meta.textContent = `${formatTime(record.createdAt)} · ${statusLabel(record.status)}`;

  const prompt = document.createElement("p");
  prompt.className = "history-prompt";
  const layerTask = record.payload?.seedreamMode === "decompose" || Boolean(record.raw?.layerDecomposition || record.layerDecomposition);
  prompt.textContent = record.payload?.prompt || (layerTask ? "图层拆分" : "未命名任务");

  const chips = document.createElement("div");
  chips.className = "chips";
  renderChips(chips, [
    record.payload?.model,
    layerTask ? "图层拆分" : displayRatio(record.payload),
    sizeRequestChip(record),
    actualOutputSize(record),
    layerTask ? null : `${batchTotal(record)} 张`,
    SEEDREAM_BACKGROUND_LABELS[record.payload?.seedreamBackground],
    referenceCount(record) ? `${referenceCount(record)} 张参考图` : null,
    record.payload?.editMode === "mask" ? "遮罩重绘" : null,
    optimizationChipText(record),
    archiveStatusText(record)
  ]);

  const actions = document.createElement("div");
  actions.className = "history-actions";
  actions.append(
    actionButton("复用这次设置", () => editHistoryRecord(record.localId, card)),
    actionButton(layerTask ? "按原设置再次拆分" : "按原设置再生成", () => regenerateFrom(record.localId))
  );
  const referenceResult = batchItems.find((item) => item.url && hasDisplayImage(item));
  if (!layerTask && referenceResult) {
    const results = batchItems.filter(item => item.localId && item.status === "succeeded" && hasDisplayImage(item));
    if (batchItems.length === 1 && results.length === 1) {
      actions.append(freeCanvasResultButton(results[0]), freeCanvasResultButton(results[0], { existing: true }));
    }
    const label = batchItems.filter((item) => item.url && hasDisplayImage(item)).length > 1
      ? "用首张成图作参考" : "用成图作参考";
    actions.insertBefore(actionButton(label, () => useHistoryImageAsReference(referenceResult)), actions.lastChild);
  }
  if (layerTask && record.status === "succeeded") {
    actions.prepend(actionButton("查看图层", () => showSeedream55Layers(record)));
  }
  if (isPendingStatus(record.status)) {
    actions.append(actionButton("重新获取后台", () => refetchBackendHistory(record)));
  } else if (batchItems.some((item) => item.id)) {
    actions.append(actionButton(batchItems.length > 1 ? "重新读取全部结果" : "重新读取结果", () => refreshHistoryResult(record)));
  } else if (canApplyResultData(record)) {
    actions.append(actionButton("应用结果数据", () => applyRawResultToHistoryRecord(record.localId)));
  }
  if (batchItems.some((item) => item.localId && hasDisplayImage(item))) {
    actions.append(actionButton("存入资产库", (event) => saveHistoryImagesToAssetLibrary(record, event.currentTarget)));
  }
  actions.append(actionButton("删除记录", () => deleteHistoryRecord(record.localId), "danger-action"));

  if (batchItems.some((item) => item.url)) {
    if (batchItems.length === 1 && record.url) {
      actions.append(actionLink(layerTask ? "打开底图" : "打开原图", record.url),
        actionLink(layerTask ? "下载底图" : "下载图片", record.url, true));
    }
    body.append(meta, prompt, chips, renderResultGrid(record), actions);
  } else if (record.status === "running" || record.status === "submitting" || record.status === "created") {
    body.append(meta, prompt, chips, renderResultGrid(record), actions);
  } else {
    body.append(meta, prompt, chips, actions);
  }

  if (record.error) {
    const error = document.createElement("div");
    error.className = "history-error";
    error.textContent = localizedErrorText(record.error);
    body.appendChild(error);
  }

  card.append(thumb, body);
  return card;
}

function freeCanvasResultButton(record, { existing = false } = {}) {
  let launchId;
  let ownedAsset;
  const label = existing ? "加入已有画布" : "在自由画布编辑";
  return actionButton(label, async event => {
    const control = event.currentTarget;
    const originView = activeViewId;
    control.disabled = true;
    control.textContent = "正在打开…";
    try {
      const loadAsset = async () => {
        if (!ownedAsset) {
          const { asset } = await requestFreeCanvas("/api/creative/history-asset", {
            method: "POST", body: { sourceHistoryId: record.localId }
          });
          if (!asset?.id) throw new Error("服务器未返回可编辑的成图素材。请重新读取结果后再试。");
          ownedAsset = asset;
        }
        return ownedAsset;
      };
      launchId ||= crypto.randomUUID();
      const snapshot = existing
        ? await addAssetsToExistingFreeCanvas({ loadAssets: async () => [await loadAsset()] })
        : await createFreeCanvas({
          launchId, title: generatedAssetName(record, 0), attachmentAssetIds: [(await loadAsset()).id],
          source: { type: "image_studio", id: record.localId, prompt: record.payload?.prompt }
        });
      if (snapshot && activeViewId === originView) openFreeCanvasProject(snapshot.project.id, snapshot);
      launchId = undefined;
    } catch (error) {
      setStatus(`打开自由画布失败：${error.message}`, true);
    } finally {
      control.disabled = false;
      control.textContent = label;
    }
  });
}

async function saveHistoryImagesToAssetLibrary(record, button) {
  const candidates = batchRecords(record)
    .filter((item) => item.localId && hasDisplayImage(item))
    .map((item, index) => ({
      sourceHistoryId: item.localId,
      name: generatedAssetName(item, index)
    }));
  if (!candidates.length) {
    setStatus("当前记录还没有可以入库的原图。", true);
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = "正在入库…";
  }
  try {
    const saved = await saveGeneratedImagesToAssetLibrary(candidates);
    setStatus(`已将 ${saved.length} 张AI成图存入资产库。`);
    if (button) button.textContent = `已入库 ${saved.length} 张`;
  } catch (error) {
    setStatus(`资产入库失败：${error.message}`, true);
    if (button) {
      button.disabled = false;
      button.textContent = "存入资产库";
    }
  }
}

function referenceCount(record) {
  if (Number.isFinite(record.referenceCount)) return record.referenceCount;
  return Array.isArray(record.payload?.images) ? record.payload.images.length : 0;
}

function historyReferenceItems(record = {}) {
  const payload = record.payload || {};
  const originals = Array.isArray(payload.images) ? payload.images : [];
  const thumbnails = Array.isArray(payload.referenceThumbnails) ? payload.referenceThumbnails : [];
  const count = Math.max(originals.length, thumbnails.length, record.referenceThumb ? 1 : 0);
  return Array.from({ length: count }, (_, index) => {
    const originalUrl = canonicalReferenceSourceUrl(
      originals[index] || thumbnails[index] || (index === 0 ? record.referenceThumb : "") || ""
    );
    const storedThumbnailUrl = thumbnails[index] || (index === 0 ? record.referenceThumb : "") || "";
    const previewUrl = referenceViewerPreviewUrl(originalUrl, storedThumbnailUrl);
    const thumbnailUrl = previewUrl || storedThumbnailUrl;
    return {
      originalUrl,
      thumbnailUrl,
      previewUrl
    };
  }).filter((item) => item.originalUrl || item.thumbnailUrl);
}

function canonicalReferenceSourceUrl(value) {
  const source = String(value || "").trim();
  if (!source || source.startsWith("data:")) return source;
  const fallback = storedImageFallbackUrl(source);
  if (!fallback) return source;
  try {
    const parsed = new URL(fallback, window.location.origin);
    const file = parsed.searchParams.get("file");
    return file ? `${parsed.pathname}?file=${encodeURIComponent(file)}` : source;
  } catch {
    return source;
  }
}

function referenceViewerPreviewUrl(originalUrl, thumbnailUrl = "") {
  const source = canonicalReferenceSourceUrl(originalUrl);
  try {
    const parsed = new URL(source, window.location.origin);
    const file = parsed.searchParams.get("file");
    if (file && parsed.pathname === "/api/stored-reference") {
      return referenceCardThumbnailUrl(source, thumbnailUrl, { origin: window.location.origin });
    }
    if (file && parsed.pathname === "/api/stored-image") {
      const previewFile = file.replace(/\.[^.]+$/, "") + "-preview.jpg";
      return `/api/stored-preview?file=${encodeURIComponent(previewFile)}`;
    }
  } catch {}
  return thumbnailUrl || "";
}

function referencePreviewFallbackUrl(originalUrl, candidateUrl = "") {
  const candidate = String(candidateUrl || "").trim();
  if (!candidate) return "";
  return canonicalReferenceSourceUrl(candidate) === canonicalReferenceSourceUrl(originalUrl)
    ? ""
    : candidate;
}

function batchTotal(record) {
  return Math.min(4, Math.max(1, batchRecords(record).length || 1));
}

function batchRecords(record) {
  const sourceItems = flattenBatchRecords(Array.isArray(record.batchItems) && record.batchItems.length ? record.batchItems : [record]);
  const total = Math.min(4, Math.max(Number(record.payload?.batchTotal || sourceItems.length || 1), sourceItems.length || 1));
  const items = mergeBatchItems(sourceItems, total);
  const byIndex = new Map();
  items.forEach((item) => {
    const index = Number(item.payload?.batchIndex || 0);
    if (index >= 1 && index <= total) byIndex.set(index, item);
  });
  if (byIndex.size >= total) {
    return Array.from({ length: total }, (_, offset) => byIndex.get(offset + 1)).filter(Boolean);
  }
  if (!shouldSynthesizeMissingBatchItems({
    record,
    sourceItems: items,
    total,
    presentCount: byIndex.size
  })) {
    return items;
  }

  const filled = [];
  for (let index = 1; index <= total; index += 1) {
    filled.push(byIndex.get(index) || {
      ...record,
      localId: `${record.localId || "batch"}-pending-${index}`,
      id: "",
      url: "",
      previewUrl: "",
      thumbnailUrl: "",
      status: record.status || "submitting",
      progress: 0,
      error: "",
      payload: {
        ...(record.payload || {}),
        batchIndex: index,
        batchTotal: total
      }
    });
  }
  return filled;
}

function flattenBatchRecords(items) {
  const flattened = [];
  const seen = new Set();
  const visit = (item) => {
    if (!item || typeof item !== "object") return;
    const children = Array.isArray(item.batchItems) ? item.batchItems : [];
    if (children.length) {
      children.forEach(visit);
      return;
    }
    const key = item.localId || item.id || `${item.url || "item"}-${flattened.length}`;
    if (seen.has(key)) return;
    seen.add(key);
    flattened.push(item);
  };
  items.forEach(visit);
  return flattened.length ? flattened : items;
}

function renderChips(container, values) {
  container.replaceChildren();
  values.filter(Boolean).forEach((text) => {
    const chip = document.createElement("span");
    chip.textContent = text;
    container.appendChild(chip);
  });
}

function displayRatio(payload = {}) {
  if (payload.seedreamSizeMode === "adaptive") return "自适应尺寸";
  if (payload.seedreamSizeMode === "original") return "保持原图尺寸";
  return payload.ratio || inferRatio(payload.aspectRatio, payload.model);
}

function sizeRequestChip(record) {
  const size = record.requestedOutputSize || record.raw?.requestedOutputSize || record.payload?.aspectRatio;
  if (record.payload?.seedreamSizeMode === "original" && /^\d+x\d+$/i.test(size || "")) {
    return `请求 ${size.replace(/x/i, "×")}`;
  }
  const resolution = displayResolution(record.payload);
  return `请求 ${resolution === "auto" ? "自动" : resolution}`;
}

function usesTransparentOriginal(record) {
  if (!record) return false;
  return record.preservesTransparency === true || record.raw?.preservesTransparency === true
    || record.payload?.seedreamBackground === "transparent";
}

async function showSeedream55Layers(record) {
  if (document.querySelector("#seedreamLayerDialog")) return;
  try {
    const cached = record.raw?.layerDecomposition || record.layerDecomposition;
    const detail = cached ? record : await readHistoryRecord(record.localId);
    const data = detail.raw?.layerDecomposition || detail.layerDecomposition;
    if (!data?.base?.url) {
      setStatus("这条记录暂无图层详情。", true);
      return;
    }
    if (document.querySelector("#seedreamLayerDialog")) return;
    const rawSize = data.base.outputSize || detail.outputSize || detail.raw?.outputSize || "";
    const [width, height] = String(rawSize).toLowerCase().split("x").map(Number);
    openSeedream55LayerDialog(data, {
      baseSize: normalizeReferenceSize({ width, height }),
      textRecognitionRequested: detail.payload?.seedreamTextRecognition === true,
      imageUrl: (url) => imageDisplayUrl(safeViewerOpenUrl(url)),
      downloadLink: actionLink
    });
  } catch (error) {
    setStatus(error.message || "读取图层结果失败。", true);
  }
}

function displayResolution(payload = {}) {
  return payload.resolution || payload.imageSize || inferResolution(payload.aspectRatio, payload.model) || "分辨率未知";
}

function actualOutputSize(record = {}) {
  const value = String(record.outputSize || record.raw?.outputSize || "").trim();
  return /^\d{2,5}x\d{2,5}$/i.test(value) ? `实际 ${value.replace("x", "×")}` : null;
}

function optimizationChipText(record = {}) {
  const payload = record.payload || {};
  const usedOptimization = Boolean(record.optimizedPrompt || payload.optimizedPrompt || payload.optimizePrompt);
  if (!usedOptimization) return null;
  return "提示词优化";
}

function actionButton(text, onClick, extraClass = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = ["small-action", extraClass].filter(Boolean).join(" ");
  button.textContent = text;
  button.addEventListener("click", (event) => {
    event.preventDefault();
    button.blur();
    onClick(event);
  });
  return button;
}

function safeViewerOpenUrl(value) {
  const source = String(value || "").trim();
  if (/^\/(?!\/)/.test(source)) return source;
  if (source.startsWith("blob:")) return source;
  if (/^data:image\/(?:png|jpeg|webp|gif|avif);base64,/i.test(source)) return source;
  try {
    const parsed = new URL(source);
    return ["https:", "http:"].includes(parsed.protocol) ? parsed.href : "";
  } catch {
    return "";
  }
}

function actionLink(text, href, shouldDownload = false) {
  const link = document.createElement("a");
  link.className = "small-action";
  link.href = shouldDownload ? downloadUrl(href) : (safeViewerOpenUrl(href) || "#");
  link.target = shouldDownload ? "_self" : "_blank";
  link.rel = "noreferrer";
  link.textContent = text;
  if (shouldDownload) {
    configureImageDownloadLink(link, href);
  }
  return link;
}

function configureImageDownloadLink(link, sourceUrl) {
  if (!link) return;
  link.href = downloadUrl(sourceUrl);
  link.download = imageFileName(sourceUrl);
  link.dataset.downloadSource = sourceUrl || "";
  if (link.dataset.downloadBound === "1") return;
  link.dataset.downloadBound = "1";
  link.addEventListener("click", async (event) => {
    const source = link.dataset.downloadSource || link.href;
    const href = downloadUrl(source);
    if (!isBrowserDirectImageDownload(href)) return;
    event.preventDefault();
    link.setAttribute("aria-busy", "true");
    try {
      const response = await fetch(href, { credentials: "same-origin" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const objectUrl = URL.createObjectURL(await response.blob());
      const downloadLink = document.createElement("a");
      downloadLink.href = objectUrl;
      downloadLink.download = imageFileName(source);
      downloadLink.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
    } catch (error) {
      console.warn(`Direct image download failed: ${error.message}`);
      const fallbackHref = storedImageFallbackUrl(source, { download: true });
      window.open(fallbackHref || href, "_blank", "noopener,noreferrer");
    } finally {
      link.removeAttribute("aria-busy");
    }
  });
}

function imageFileName(url) {
  try {
    const parsed = new URL(url, window.location.origin);
    const name = parsed.searchParams.get("file") || parsed.pathname.split("/").filter(Boolean).pop();
    return name || "generated-image.png";
  } catch {
    return "generated-image.png";
  }
}

function downloadUrl(url) {
  if (!url || url.startsWith("data:") || url.startsWith("blob:")) return url;
  if (url.startsWith("/api/stored-")) {
    return `${url}${url.includes("?") ? "&" : "?"}download=1`;
  }
  if (/^\/(?!\/)/.test(url)) return url;
  if (isTrustedCdnImageUrl(url)) return url;
  return `/api/download?url=${encodeURIComponent(url)}`;
}

function isBrowserDirectImageDownload(url) {
  return String(url || "").startsWith("/api/stored-") || isTrustedCdnImageUrl(url);
}

function isTrustedCdnImageUrl(value) {
  try {
    const parsed = new URL(value, window.location.origin);
    return parsed.protocol === "https:"
      && parsed.hostname === "img.xiaoyue.art"
      && parsed.pathname.startsWith("/grsai-image-studio/");
  } catch {
    return false;
  }
}

function imageDisplayUrl(url) {
  if (!url || url.startsWith("data:") || url.startsWith("blob:")) return url;
  if (/^\/(?!\/)/.test(url)) return url;
  if (isDirectDisplayImageUrl(url)) return url;
  return `/api/image?url=${encodeURIComponent(url)}`;
}

function imageThumbnailUrl(record) {
  return listImageUrls(record)[0] || "";
}

function imagePreviewUrl(record) {
  return record.previewUrl || record.url || "";
}

function renderResultGrid(record) {
  const items = batchRecords(record).filter((item, index, array) => (
    item.url || item.id || !array.some((other) => other.url && other.localId === item.localId)
  ));
  if (items.length === 1) {
    return items[0].url ? renderResultLink(items[0]) : renderEmptyResultBox(items[0]);
  }

  const grid = document.createElement("div");
  grid.className = "batch-result-grid";
  items.forEach((item) => {
    const cell = document.createElement("div");
    cell.className = "batch-result-cell";
    if (items.length > 1) {
      const label = document.createElement("span");
      label.className = "batch-result-label";
      label.textContent = `第 ${Number(item.payload?.batchIndex || 1)} 张`;
      cell.appendChild(label);
    }
    cell.appendChild(item.url ? renderResultLink(item) : renderEmptyResultBox(item));

    if (item.url) {
      const links = document.createElement("div");
      links.className = "batch-result-actions";
      links.append(actionLink("打开原图", item.url), actionLink("下载", item.url, true));
      if (item.localId && item.status === "succeeded" && hasDisplayImage(item)) {
        links.append(freeCanvasResultButton(item), freeCanvasResultButton(item, { existing: true }));
      }
      cell.appendChild(links);
    }

    grid.appendChild(cell);
  });
  return grid;
}

function renderResultLink(record) {
  const transparent = usesTransparentOriginal(record);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "result-preview-button is-loading";
  if (transparent) button.classList.add("seedream-checkerboard");
  button.title = "点击查看大图";
  const imageCandidates = displayImageCandidates(transparent ? [record.url] : [
    ...listImageUrls(record),
    ...historyImageFallbackUrls(record).filter((url) => url.startsWith("/api/stored-thumbnail?"))
  ], imageDisplayUrl);
  button.dataset.mediaKey = imageCandidates.join("|");
  const result = document.createElement("img");
  result.className = "history-result";
  result.loading = "lazy";
  result.decoding = "async";
  result.alt = "";
  const loading = document.createElement("span");
  loading.className = "result-loading-status";
  loading.textContent = "正在加载预览…";
  const error = imageErrorMessage("图片加载失败，点击重试加载");
  let failed = false;
  button.addEventListener("click", () => {
    if (failed) {
      failed = false;
      error.remove();
      button.append(result);
      button.classList.add("is-loading");
      media.retry();
      return;
    }
    openImageViewer(transparent ? record.url : imagePreviewUrl(record), record.url, {
      thumbnailUrl: transparent ? "" : imageThumbnailUrl(record),
      previewUrl: transparent ? record.url : record.previewUrl || ""
    });
  });
  if (!imageCandidates.length) {
    button.classList.remove("is-loading");
    button.append(imageErrorMessage("暂无缩略预览，点击查看原图"));
    return button;
  }
  button.append(loading, result);
  const media = attachHistoryMediaRetry(result, {
    candidates: imageCandidates,
    retryUrl: (url) => retryStoredImageUrl(storedImageFallbackUrl(url) || url) || url,
    onLoad: () => {
      failed = false;
      error.remove();
      button.title = "点击查看大图";
      button.classList.remove("is-loading");
    },
    onError: () => {
      failed = true;
      result.remove();
      button.append(error);
      button.classList.remove("is-loading");
      button.title = "重试加载图片";
    }
  });
  return button;
}

function isUserRecentlyScrollingHistory() {
  return Date.now() - lastHistoryUserScrollAt < HISTORY_USER_SCROLL_GRACE_MS;
}

function shouldFollowHistoryLatest() {
  return isHistoryListNearLatest() && !isUserRecentlyScrollingHistory();
}

function attachStoredImageRetry(image, sourceUrl) {
  const originalAlt = image.alt;
  let failed = false;
  const media = attachHistoryMediaRetry(image, {
    candidates: [imageDisplayUrl(sourceUrl), retryStoredImageUrl(storedImageFallbackUrl(sourceUrl) || sourceUrl)],
    retryUrl: (url) => retryStoredImageUrl(storedImageFallbackUrl(url) || url) || url,
    onLoad: () => { failed = false; image.alt = originalAlt; image.removeAttribute("title"); },
    onError: () => { failed = true; image.alt = "图片加载失败，点击重试"; image.title = "重试加载图片"; }
  });
  image.addEventListener("click", (event) => {
    if (!failed) return;
    event.preventDefault();
    event.stopPropagation();
    media.retry();
  });
}

function attachHistoryRailImageRetry(image, entry, container) {
  const media = attachHistoryMediaRetry(image, {
    candidates: [imageDisplayUrl(entry.thumb), ...historyImageFallbackUrls(entry.item).map(imageDisplayUrl)],
    retryUrl: (url) => retryStoredImageUrl(storedImageFallbackUrl(url) || url) || url,
    onLoad: () => container.classList.remove("is-error"),
    onError: () => { container.classList.add("is-error"); container.title = "图片加载失败，点击重试"; }
  });
  container.addEventListener("click", (event) => {
    if (!container.classList.contains("is-error")) return;
    event.preventDefault();
    container.classList.remove("is-error");
    media.retry();
  }, true);
}

function retryImageElementFromStoredUrl(image, sourceUrl) {
  if (image.dataset.storedRetry === "1") return false;
  const retryUrl = retryStoredImageUrl(sourceUrl);
  if (!retryUrl) return false;
  image.dataset.storedRetry = "1";
  image.src = imageDisplayUrl(retryUrl);
  return true;
}

function imageErrorMessage(text) {
  const message = document.createElement("span");
  message.className = "image-error-message";
  message.textContent = localizedErrorText(text);
  return message;
}

function createImageListPlaceholder(text = "暂无缩略预览") {
  const placeholder = document.createElement("span");
  placeholder.className = "image-list-placeholder";
  placeholder.textContent = text;
  return placeholder;
}

function localizedErrorText(text) {
  const value = String(text || "").trim();
  if (!value) return "生成失败";
  if (/IMAGE_SIZE_REJECTED/.test(value)) return value;
  if (/IMAGE_UPSTREAM_NO_CHANNEL/.test(value)) return value;
  if (/IMAGE_UPSTREAM_TIMEOUT/.test(value)) return value;
  if (/IMAGE_GATEWAY_FAILURE/.test(value)) return value;
  if (/signal is aborted|abort(ed)? without reason|AbortError/i.test(value)) return "请求已超时或被浏览器中断，请稍后刷新结果或重试。";
  if (/failed to fetch/i.test(value)) return "连接失败，请检查网络或稍后重试。";
  if (/generate failed|generation failed|failed/i.test(value)) return "生成失败";
  if (/timeout|timed out/i.test(value)) return "生成超时";
  if (/bad gateway/i.test(value)) return "服务网关错误";
  return value;
}

function openImageViewer(url, originalUrl = url, options = {}) {
  const restoreScroll = rememberScrollPosition();
  const restoreAfterOpen = () => restoreScroll();
  const request = viewerImageRequest({
    originalUrl: originalUrl || url,
    thumbnailUrl: options.thumbnailUrl || "",
    previewUrl: options.previewUrl || url
  }, {
    fallbackPreviewUrl: options.fallbackPreviewUrl,
    displayUrl: imageDisplayUrl
  });
  openUnifiedImageViewer(request);
  restoreAfterOpen();
  requestAnimationFrame(restoreAfterOpen);
  setTimeout(restoreAfterOpen, 80);
  setTimeout(restoreAfterOpen, 240);
}

function closeImageViewer() {
  closeUnifiedImageViewer();
}

function renderPendingBox(record) {
  if (record.status === "failed" || record.status === "violation") {
    return imageErrorMessage(record.error || `任务${statusLabel(record.status)}`);
  }

  const box = document.createElement("div");
  box.className = "pending-box";

  const spinner = document.createElement("div");
  spinner.className = "spinner";

  const text = document.createElement("span");
  const createdAt = Date.parse(record.createdAt || record.updatedAt || "");
  const elapsed = Number.isFinite(createdAt) ? Math.max(0, Math.round((Date.now() - createdAt) / 1000)) : 0;
  const estimate = Number(record.estimatedSeconds || estimateSeconds(record.payload || {}));
  const remaining = Number.isFinite(estimate) ? Math.max(5, estimate - elapsed) : 45;
  text.textContent = `正在生成图片，预计 ${remaining}s`;

  box.append(spinner, text);
  return box;
}

function renderEmptyResultBox(record) {
  if (record.status === "failed" || record.status === "violation") {
    return imageErrorMessage(record.error || `任务${statusLabel(record.status)}`);
  }
  return renderPendingBox(record);
}

function canReplaceImageDraft() {
  const hasDraft = form.prompt.value.trim() || references.length || savedSeedreamGenerationReferences?.length || maskImage;
  return !hasDraft || window.confirm("此操作将替换当前提示词、参数与参考图。是否继续？");
}

function useHistoryImageAsReference(record) {
  const source = canonicalReferenceSourceUrl(record.storedImage
    ? "/api/stored-image?file=" + encodeURIComponent(record.storedImage) : record.url);
  if (!source || !safeViewerOpenUrl(source)) {
    setStatus("这张成图暂时无法作为参考图。", true);
    return;
  }
  if (references.some(url => canonicalReferenceSourceUrl(url) === source)) {
    setStatus("这张成图已经在参考图里。");
    return;
  }
  if (references.length >= currentReferenceLimit()) {
    setStatus("参考图数量已达上限，请先移除一张。", true);
    return;
  }
  if (isSeedreamDecompose() && seedream55LayerFileIsKnownUnsupported(source)) {
    setStatus("拆分仅支持 PNG 或 JPEG 原图。", true);
    return;
  }
  beginReferenceInteraction();
  references.push(source);
  referencePreviews.push(record.previewUrl || record.thumbnailUrl || "");
  referenceSourceKeys.push(source);
  const [width, height] = String(record.outputSize || record.raw?.outputSize || "").split(/[x×]/i).map(Number);
  referenceDimensions.push(normalizeReferenceSize({ width, height }));
  pendingNoReferenceConfirmation = null;
  renderReferencePreview();
  setStatus("已将成图加入参考图。当前提示词和参数继续使用。");
}

async function editHistoryRecord(localId, preserveElement) {
  const restoreScroll = rememberScrollPosition(preserveElement);
  const record = await ensureFullHistoryRecord(localId);
  if (!record || record.isCompact || !canReplaceImageDraft()) {
    restoreScroll();
    return;
  }
  applyPayloadToForm(record.payload || {}, record, { replaceReferences: true });
  setStatus("已回填这次的提示词、模型、参数与参考图，可以继续修改。");
  restoreScroll();
}

async function showHistoryRecord(localId, options = {}) {
  const restoreScroll = rememberScrollPosition(options.preserveElement);
  const record = await ensureFullHistoryRecord(localId);
  if (!record || (options.replaceReferences && record.isCompact)) {
    restoreScroll();
    return false;
  }

  activeHistoryId = localId;

  if (options.replaceReferences) applyPayloadToForm(record.payload || {}, record, options);

  taskId.textContent = record.id ? `任务 ID：${record.id}` : "本地记录";
  setRaw(record.raw || {});
  setImage((usesTransparentOriginal(record) ? record.url : record.previewUrl) || record.url || null);
  restoreScroll();
  setStatus(record.error || `已打开记录：${statusLabel(record.status)}`, Boolean(record.error));
  restoreScroll();
  return true;
}

function applyPayloadToForm(payload, record = null, { replaceReferences = false } = {}) {
  const savedReferences = savedSeedreamGenerationReferences;
  savedSeedreamGenerationReferences = null;
  beginReferenceInteraction();
  form.prompt.value = payload.originalPrompt || payload.prompt || "";
  form.model.value = availableGenerationModel(payload.model);
  form.replyType.value = payload.replyType || "async";
  form.optimizePrompt.checked = payload.optimizePrompt !== false;
  if (form.maskEdit) form.maskEdit.checked = payload.editMode === "mask";
  maskImage = typeof payload.maskImage === "string" ? payload.maskImage : "";
  if (isSeedream55(form.model.value)) seedreamOptions = seedream55OptionsFromPayload(payload, seedreamLayerCap);
  form.resolution.value = payload.resolution || inferResolution(payload.aspectRatio, payload.model) || DEFAULT_RESOLUTION;
  selectedRatio = payload.ratio || inferRatio(payload.aspectRatio, payload.model);
  selectedCount = editableBatchCount(record ? { ...record, payload } : { payload });
  const hasIncomingReferences = Array.isArray(payload.images) && payload.images.length > 0;
  references = nextReferencesForPayload(replaceReferences ? [] : references, payload);
  if (savedReferences) {
    for (const item of savedReferences) releaseUnusedReferenceAsset(item.prepared.dataUrl);
  }
  imageStudioAssetSelections = [];
  if (hasIncomingReferences) {
    referencePreviews = references.map((_, index) => payload.referenceThumbnails?.[index] || "");
    referenceSourceKeys = references.map((reference, index) => payload.referenceSourceKeys?.[index] || reference);
    referenceDimensions = references.map((_, index) => normalizeReferenceSize(
      payload.referenceDimensions?.[index] || (index === 0 ? payload.referenceSize : null)
    ));
  } else {
    referencePreviews = references.map((_, index) => referencePreviews[index] || "");
    referenceSourceKeys = references.map((reference, index) => referenceSourceKeys[index] || reference);
    referenceDimensions = references.map((_, index) => normalizeReferenceSize(referenceDimensions[index]));
  }
  pendingNoReferenceConfirmation = null;
  updateModelControls();
  renderReferencePreview();
  renderMaskPreview();
}

async function ensureFullHistoryRecord(localId) {
  const index = history.findIndex((item) => item.localId === localId);
  if (index === -1) return null;

  const record = history[index];
  if (!record.isCompact) return record;

  try {
    const fullRecord = await readHistoryRecord(localId);
    const displayRecord = preserveCdnDisplayUrls({ existing: record, incoming: fullRecord });
    history[index] = displayRecord;
    return displayRecord;
  } catch (error) {
    setStatus(error.message, true);
    return record;
  }
}

async function createThumbnailDataUrlFromImage(image) {
  return createThumbnailCanvasFromImage(image).toDataURL("image/jpeg", THUMBNAIL_JPEG_QUALITY);
}

async function createThumbnailBlobFromImage(image) {
  try {
    return await canvasToJpegBlob(createThumbnailCanvasFromImage(image), THUMBNAIL_JPEG_QUALITY);
  } catch (error) {
    if (/缩略图生成失败/.test(String(error?.message || ""))) throw error;
    throw new Error("缩略图生成失败：无法处理参考图。", { cause: error });
  }
}

function createThumbnailCanvasFromImage(image) {
  const scale = Math.min(1, THUMBNAIL_MAX_EDGE / Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height));
  const width = Math.max(1, Math.round((image.naturalWidth || image.width) * scale));
  const height = Math.max(1, Math.round((image.naturalHeight || image.height) * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("浏览器无法创建图片画布。");
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

function loadImageFromUrl(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener("load", () => resolve(image), { once: true });
    image.addEventListener("error", () => reject(new Error("Thumbnail image failed to load")), { once: true });
    image.src = url;
  });
}

function inferResolution(aspectRatio, model = "") {
  if (!aspectRatio || /^\d+:\d+$/.test(String(aspectRatio))) return "";
  if (normalizeGenerationModel(model) === "gpt-image-2") {
    const nativeResolution = inferGptImage2Resolution(aspectRatio);
    if (nativeResolution) return nativeResolution;
  }
  for (const [resolution, ratios] of Object.entries(SIZE_MAP)) {
    if (Object.values(ratios).includes(aspectRatio)) return resolution;
  }
  return "";
}

function inferRatio(aspectRatio, model = "") {
  if (normalizeGenerationModel(model) === "gpt-image-2") {
    const nativeRatio = inferGptImage2Ratio(aspectRatio);
    if (nativeRatio) return nativeRatio;
  }
  for (const ratios of Object.values(SIZE_MAP)) {
    for (const [ratio, size] of Object.entries(ratios)) {
      if (size === aspectRatio) return ratio;
    }
  }
  return "1:1";
}

async function regenerateFrom(localId) {
  if (!window.confirm("按这条记录的原设置重新提交？这会替换当前编辑内容，并可能消耗生成额度。")) return;
  if (await showHistoryRecord(localId, { replaceReferences: true })) await generate();
}

async function deleteHistoryRecord(localId) {
  const record = history.find((item) => item.localId === localId);
  if (!record) return;

  const groupId = record.payload?.batchGroupId;
  const batchItems = batchRecords(record).filter((item) => item.localId && !String(item.localId).includes("-pending-"));
  const idsToDelete = groupId
    ? [...new Set([
      ...history.filter((item) => item.payload?.batchGroupId === groupId).map((item) => item.localId),
      ...railHistory.filter((item) => item.payload?.batchGroupId === groupId).map((item) => item.localId),
      ...batchItems.map((item) => item.localId)
    ])]
    : [localId];
  const confirmed = window.confirm(groupId ? "确定删除这一组生成记录吗？" : "确定删除这条生成记录吗？");
  if (!confirmed) return;

  if (groupId) {
    await deleteBatchRecords(groupId);
  } else {
    await deleteRecord(localId);
  }
  const deleteSet = new Set(idsToDelete);
  history = history.filter((item) => !deleteSet.has(item.localId));
  railHistory = railHistory.filter((item) => !deleteSet.has(item.localId));
  historyTotal = Math.max(0, (historyTotal || history.length + idsToDelete.length) - idsToDelete.length);
  historyOffset = Math.min(historyOffset, Math.max(0, historyTotal - history.length));
  if (deleteSet.has(activeHistoryId)) {
    activeHistoryId = null;
    setImage(null);
    setRaw({});
    taskId.textContent = "本地记录";
  }
  writeCachedHistoryPage({ items: history, total: historyTotal });
  renderHistory();
  setStatus("已删除这条生成记录。");
}

async function clearAllHistory() {
  if (!history.length) return;
  const confirmed = window.confirm("确定清空本机保存的所有生成记录吗？");
  if (!confirmed) return;
  await clearRecords();
  history = [];
  historyTotal = 0;
  historyOffset = 0;
  activeHistoryId = null;
  sessionStorage.removeItem(HISTORY_CACHE_KEY);
  localStorage.removeItem(HISTORY_CACHE_KEY);
  renderHistory();
}

function statusLabel(status) {
  const labels = {
    submitting: "提交中",
    created: "已创建",
    running: "生成中",
    succeeded: "完成",
    failed: "失败",
    violation: "违规"
  };
  return labels[status] || status || "未知";
}

function formatTime(value) {
  if (!value) return "未知时间";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

function createLocalId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function setImage(url) {
  if (!url) {
    canvas.innerHTML = "";
    download.removeAttribute("href");
    return;
  }

  const image = new Image();
  image.src = imageDisplayUrl(url);
  image.alt = "Generated result";
  attachStoredImageRetry(image, url);
  canvas.replaceChildren(image);
  download.href = url;
  configureImageDownloadLink(download, url);
}

function setStatus(message, isError = false) {
  statusBox.textContent = isError ? localizedErrorText(message) : message;
  statusBox.classList.toggle("error", isError);
}

function setRaw(value) {
  raw.textContent = JSON.stringify(value, null, 2);
}

function readRawResult() {
  try {
    return JSON.parse(raw.textContent || "{}");
  } catch {
    return null;
  }
}

function setBusy(isBusy) {
  form.generate.disabled = isBusy;
  form.generate.textContent = isBusy ? "生成中..." : "生成图片";
}

function readSavedScrollY() {
  try {
    const value = Number(sessionStorage.getItem(HISTORY_SCROLL_KEY) || 0);
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  } catch (error) {
    return 0;
  }
}

function readViewScrollPositions() {
  try {
    const value = JSON.parse(sessionStorage.getItem(VIEW_SCROLL_KEY) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function rememberWindowScroll() {
  rememberViewScroll(activeViewId);
  rememberHistoryListScroll();
  if (activeViewId !== "imageStudio") return;
  const root = document.scrollingElement || document.documentElement;
  const y = Math.max(window.scrollY || 0, root?.scrollTop || 0);
  try {
    sessionStorage.setItem(HISTORY_SCROLL_KEY, String(Math.round(y)));
  } catch (error) {
    // Some embedded browsers can block sessionStorage; scrolling should still work normally.
  }
}

function rememberHistoryListScroll() {
  if (!historyList) return;
  try {
    sessionStorage.setItem(HISTORY_LIST_SCROLL_KEY, String(Math.round(historyList.scrollTop || 0)));
  } catch {
    // Internal history scroll memory is a convenience; ignore storage failures.
  }
}

function readSavedHistoryListScroll() {
  try {
    const value = Number(sessionStorage.getItem(HISTORY_LIST_SCROLL_KEY) || 0);
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  } catch {
    return 0;
  }
}

function currentHistoryListScrollTop() {
  return historyList ? Math.max(0, Math.round(historyList.scrollTop || 0)) : 0;
}

function restoreHistoryListScrollSoon(targetTop = readSavedHistoryListScroll()) {
  if (!historyList) return;
  if (targetTop <= 0) return;
  const restoreOnce = () => {
    historyList.scrollTop = Math.min(targetTop, Math.max(0, historyList.scrollHeight - historyList.clientHeight));
  };
  requestAnimationFrame(restoreOnce);
  setTimeout(restoreOnce, 80);
  setTimeout(restoreOnce, 240);
}

function rememberViewScroll(viewId = activeViewId) {
  const root = document.scrollingElement || document.documentElement;
  const y = Math.max(window.scrollY || 0, root?.scrollTop || 0);
  viewScrollPositions[viewId] = Math.round(y);
  try {
    sessionStorage.setItem(VIEW_SCROLL_KEY, JSON.stringify(viewScrollPositions));
  } catch {
    // View scroll memory is a convenience; ignore storage failures.
  }
}

function restoreViewScrollSoon(viewId) {
  const targetY = Math.max(0, Number(viewScrollPositions[viewId] || 0));
  const restoreOnce = () => {
    const root = document.scrollingElement || document.documentElement;
    if (root) root.scrollTop = targetY;
    if (typeof window.scrollTo === "function") {
      window.scrollTo(0, targetY);
    }
  };
  requestAnimationFrame(restoreOnce);
  setTimeout(restoreOnce, 80);
}

function rememberScrollPosition(anchorElement) {
  const root = document.scrollingElement || document.documentElement;
  const scrollables = [
    root,
    ...Array.from(document.querySelectorAll("*")).filter((element) => {
      const style = window.getComputedStyle(element);
      const canScrollY = /(auto|scroll|overlay)/.test(style.overflowY) && element.scrollHeight > element.clientHeight;
      const canScrollX = /(auto|scroll|overlay)/.test(style.overflowX) && element.scrollWidth > element.clientWidth;
      return canScrollY || canScrollX;
    })
  ].map((element) => ({
    element,
    left: element.scrollLeft,
    top: element.scrollTop
  }));
  const windowPosition = { x: window.scrollX, y: window.scrollY };
  const anchor = anchorElement?.getBoundingClientRect
    ? { element: anchorElement, top: anchorElement.getBoundingClientRect().top, left: anchorElement.getBoundingClientRect().left }
    : null;

  const restoreOnce = () => {
    scrollables.forEach(({ element, left, top }) => {
      element.scrollLeft = left;
      element.scrollTop = top;
    });
    window.scrollTo(windowPosition.x, windowPosition.y);
    if (anchor?.element.isConnected) {
      const rect = anchor.element.getBoundingClientRect();
      window.scrollBy(rect.left - anchor.left, rect.top - anchor.top);
    }
  };

  return () => {
    restoreOnce();
    requestAnimationFrame(restoreOnce);
    setTimeout(restoreOnce, 60);
    setTimeout(restoreOnce, 180);
  };
}

function restoreHistoryListToBottomSoon(options = {}) {
  if (!historyList) return;
  const restoreOnce = () => {
    if (options.onlyWhenActive && activeViewId !== "imageStudio") return;
    historyList.scrollTop = Math.max(0, historyList.scrollHeight - historyList.clientHeight);
    rememberHistoryListScroll();
  };
  restoreOnce();
  requestAnimationFrame(restoreOnce);
  setTimeout(restoreOnce, 80);
  setTimeout(restoreOnce, 240);
  setTimeout(restoreOnce, 700);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function openSeedream55LayerDialog(result, { baseSize, imageUrl, downloadLink, textRecognitionRequested = false }) {
  if (!result?.base?.url) return;
  const layers = [...(result.layers || [])].sort((first, second) => Number(first.zIndex) - Number(second.zIndex));

  const dialog = node("dialog", "seedream-layer-dialog");
  dialog.id = "seedreamLayerDialog";
  dialog.setAttribute("aria-labelledby", "seedreamLayerDialogTitle");

  const header = node("header", "seedream-layer-dialog-header");
  const title = node("h2", "", "图层拆分");
  title.id = "seedreamLayerDialogTitle";
  const close = button("关闭");
  close.autofocus = true;
  close.addEventListener("click", () => dialog.close());
  header.append(title, close);

  const body = node("div", "seedream-layer-dialog-body");
  const preview = node("section", "seedream-layer-preview");
  preview.setAttribute("aria-label", "合成预览");
  const stage = node("div", "seedream-layer-stage seedream-checkerboard");
  if (baseSize) stage.style.aspectRatio = `${baseSize.width} / ${baseSize.height}`;
  const baseImage = layerImage(result.base, imageUrl, "底图");
  baseImage.className = "seedream-layer-base";
  stage.append(baseImage);
  preview.append(stage);

  const layerList = node("section", "seedream-layer-list");
  layerList.setAttribute("aria-label", "图层列表");
  const status = node("p", "seedream-layer-dialog-status");
  status.setAttribute("role", "status");

  layerList.append(layerRow(result.base, "底图", baseImage, downloadLink, status));
  layers.forEach((layer, index) => {
    const title = layer.name || `图层 ${index + 1}`;
    const layout = seedream55LayerLayout(layer, baseSize);
    const image = layout ? layerImage(layer, imageUrl, "") : null;
    if (image) {
      image.className = "seedream-layer-overlay";
      for (const [property, amount] of Object.entries(layout)) image.style[property] = `${amount}%`;
      stage.append(image);
    }
    layerList.append(layerRow(layer, title, image, downloadLink, status, textRecognitionRequested));
  });

  body.append(preview, layerList);
  dialog.append(header, body, status);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

function layerRow(layer, title, image, downloadLink, status, textRecognitionRequested = false) {
  const row = node("article", "seedream-layer-row");
  const rowTop = node("div", "seedream-layer-row-title");
  if (image) {
    const label = node("label", "seedream-layer-visibility");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = true;
    checkbox.addEventListener("change", () => { image.hidden = !checkbox.checked; });
    label.append(checkbox, node("span", "", title));
    rowTop.append(label);
  } else {
    rowTop.append(node("span", "", title));
  }
  if (layer.url) rowTop.append(downloadLink("下载", layer.url, true));
  row.append(rowTop);
  if (layer.description) row.append(node("p", "seedream-layer-description", layer.description));

  const text = layer.textRecognition;
  if (text?.text) {
    const caption = node("details", "seedream-layer-text");
    caption.append(node("summary", "", "富文本 OCR"), node("pre", "", text.text));
    const details = ocrStyleRows(text);
    if (details.childElementCount) caption.append(details);
    const actions = node("div", "seedream-layer-text-actions");
    const copy = button("复制文字");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(text.text);
        status.textContent = "已复制识别文字。";
      } catch {
        status.textContent = "剪贴板不可用，可以选择文字后手动复制。";
      }
    });
    const json = button("下载 OCR JSON");
    json.addEventListener("click", () => downloadOcr(text));
    actions.append(copy, json);
    caption.append(actions);
    row.append(caption);
  } else if (textRecognitionRequested) {
    row.append(node("p", "seedream-layer-description", "未识别到规整文字"));
  }
  return row;
}

function ocrStyleRows(recognition) {
  const details = node("ul", "seedream-ocr-style-list");
  const styles = {
    bold: "粗体", italic: "斜体", underline: "下划线", strikethrough: "删除线",
    shadow: "阴影", translucent: "半透明"
  };
  for (const [index, line] of (recognition.lines || []).entries()) {
    const position = Array.isArray(line.bounding_box?.absolute)
      ? line.bounding_box.absolute.join(", ") : "";
    const fragments = (line.runs || [])
      .map((run) => {
        const style = run.style || {};
        const attributes = [
          style.similar_font_family === "unknown" ? "" : style.similar_font_family,
          style.foreground_color,
          ...Object.entries(styles).filter(([field]) => style[field] === true).map(([, label]) => label)
        ].filter(Boolean);
        return attributes.length ? `「${run.text || ""}」 ${attributes.join(" · ")}` : "";
      }).filter(Boolean);
    if (position || fragments.length) {
      const items = [`第 ${index + 1} 行`, position && `位置 [${position}]`, ...fragments].filter(Boolean);
      details.append(node("li", "", items.join(" · ")));
    }
  }
  return details;
}

function downloadOcr(text) {
  const file = new Blob([JSON.stringify(text, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = "seedream-ocr.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function layerImage(layer, imageUrl, alt) {
  const image = document.createElement("img");
  image.alt = alt;
  image.decoding = "async";
  image.src = imageUrl(layer.url);
  return image;
}

function button(text) {
  const control = node("button", "small-action", text);
  control.type = "button";
  return control;
}

function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content) element.textContent = content;
  return element;
}

await startApp();

mountMainSiteFeatures({host:document.querySelector("#mainSiteFeatureHome"),container:document.querySelector("#mainSiteFeatureCards")});
