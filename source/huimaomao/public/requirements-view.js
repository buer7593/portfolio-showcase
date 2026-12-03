import { prepareLosslessUploadFile } from './image-upload-lossless.js?v=20261108-lossless';
import {
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_CATEGORY_LABELS,
  buildRequirementConceptPrompt,
  planRequirementAnalysisChunks,
  requirementAuthorizationLabel
} from "./requirement-state.js?v=20260730-cos-shanghai-primary-v1";
import {
  openAssetLibraryPicker
} from "./asset-library-picker.js?v=20261130-team-pixel-canvas";
import {
  mergeAssetSelections
} from "./asset-library-picker-state.js?v=20260730-cos-shanghai-primary-v1";

const API_TIMEOUT_MS = 15000;
const ANALYSIS_POLL_INTERVAL_MS = 2000;
const SOURCE_LIMIT_BYTES = 40 * 1024 * 1024;
const REFERENCE_LIMIT_BYTES = 30 * 1024 * 1024;
const REFERENCE_LIMIT = 12;

const elements = {
  adminSurfaces: [...document.querySelectorAll("[data-requirement-admin]")],
  view: document.querySelector("#requirementsView"),
  newButton: document.querySelector("#requirementsNewButton"),
  deleteButton: document.querySelector("#requirementsDeleteButton"),
  projectList: document.querySelector("#requirementsProjectList"),
  title: document.querySelector("#requirementsTitle"),
  sourceFile: document.querySelector("#requirementsSourceFile"),
  referenceFiles: document.querySelector("#requirementsReferenceFiles"),
  psdFiles: document.querySelector("#requirementsPsdFiles"),
  assetList: document.querySelector("#requirementsAssetList"),
  riskList: document.querySelector("#requirementsRiskList"),
  sourceCount: document.querySelector("#requirementsSourceCount"),
  sourceParagraphs: document.querySelector("#requirementsSourceParagraphs"),
  analyzeButton: document.querySelector("#requirementsAnalyzeButton"),
  saveButton: document.querySelector("#requirementsSaveButton"),
  status: document.querySelector("#requirementsStatus"),
  tabs: document.querySelector("#requirementsTabs"),
  analysisContent: document.querySelector("#requirementsAnalysisContent"),
  conceptBar: document.querySelector("#requirementsConceptBar"),
  conceptWorkItem: document.querySelector("#requirementsConceptWorkItem"),
  conceptGoal: document.querySelector("#requirementsConceptGoal"),
  conceptAssetsButton: document.querySelector("#requirementsConceptAssetsButton"),
  conceptButton: document.querySelector("#requirementsConceptButton")
};

let initialized = false;
let adminEnabled = false;
let recordsLoaded = false;
let records = [];
let activeRecord = null;
let activeTab = "overview";
let selectedParagraph = 0;
let handoffCallback = null;
let activeHandoff = null;
let paragraphPage = { nextAfter: null, hasMore: false, total: 0, loading: false };
let analysisPollTimer = 0;
let activeAnalysisRunId = "";
let conceptAssetSelections = [];

function initRequirementManagement(options = {}) {
  if (initialized || !elements.view) return;
  initialized = true;
  handoffCallback = typeof options.onHandoff === "function" ? options.onHandoff : null;
  elements.newButton?.addEventListener("click", resetRequirementDraft);
  elements.deleteButton?.addEventListener("click", deleteRequirementRecord);
  elements.sourceFile?.addEventListener("change", handleSourceUpload);
  elements.referenceFiles?.addEventListener("change", handleReferenceUploads);
  elements.psdFiles?.addEventListener("change", handlePsdMetadata);
  elements.analyzeButton?.addEventListener("click", analyzeRequirements);
  elements.saveButton?.addEventListener("click", saveRequirementEdits);
  elements.title?.addEventListener("input", () => {
    if (activeRecord) activeRecord.title = elements.title.value;
  });
  elements.projectList?.addEventListener("click", handleProjectListClick);
  elements.assetList?.addEventListener("change", handleReferenceSelectionChange);
  elements.sourceParagraphs?.addEventListener("click", handleSourceParagraphClick);
  elements.tabs?.addEventListener("click", handleTabClick);
  elements.analysisContent?.addEventListener("input", handleAnalysisInput);
  elements.analysisContent?.addEventListener("change", handleAnalysisChange);
  elements.analysisContent?.addEventListener("click", handleAnalysisAction);
  elements.conceptButton?.addEventListener("click", handoffRequirementToImageStudio);
  elements.conceptAssetsButton?.addEventListener("click", openRequirementConceptAssetPicker);
  document.addEventListener("asset-library:use", handleRequirementAssetLibraryUse);
}

function setRequirementAdminAccess(enabled) {
  adminEnabled = Boolean(enabled);
  for (const surface of elements.adminSurfaces) {
    surface.hidden = !adminEnabled;
  }
  if (adminEnabled && !recordsLoaded) {
    loadRequirementRecords().catch((error) => setRequirementStatus(`项目列表加载失败：${error.message}`, "error"));
  }
}

async function loadRequirementRecords(options = {}) {
  if (!adminEnabled) return;
  const data = await requirementApi("/api/requirements/records?limit=40");
  records = Array.isArray(data.records) ? data.records : [];
  recordsLoaded = true;
  renderProjectList();
  if (options.keepCurrent && activeRecord) return;
  const requested = records.find((record) => record.id === activeRecord?.id) || records[0];
  if (requested) await loadRequirementRecord(requested.id);
  else resetRequirementDraft();
}

async function loadRequirementRecord(recordId) {
  stopRequirementAnalysisPolling();
  setRequirementStatus("正在读取需求项目…", "working");
  const data = await requirementApi(`/api/requirements/records?id=${encodeURIComponent(recordId)}`);
  activeRecord = data.record;
  conceptAssetSelections = [...(activeRecord.conceptHandoff?.assetLibraryReferences || [])];
  paragraphPage = {
    nextAfter: null,
    hasMore: false,
    total: Number(activeRecord.paragraphTotal || activeRecord.analysisPlan?.totalParagraphs || activeRecord.paragraphs?.length || 0),
    loading: false
  };
  if (!activeRecord.paragraphs?.length && activeRecord.sourceVersion) {
    await loadRequirementParagraphPage({ reset: true });
  }
  activeTab = "overview";
  selectedParagraph = activeRecord.paragraphs?.[0]?.number || 0;
  renderRequirementRecord();
  setRequirementStatus(requirementRecordStatusText(activeRecord), activeRecord.error ? "error" : "");
  if (activeRecord.status === "analyzing" && activeRecord.analysisRun?.id) {
    startRequirementAnalysisPolling(activeRecord.analysisRun.id);
  }
}

async function loadRequirementParagraphPage(options = {}) {
  if (!activeRecord?.id || !activeRecord.sourceVersion || paragraphPage.loading) return;
  paragraphPage.loading = true;
  try {
    const after = options.reset ? 0 : Number(paragraphPage.nextAfter || 0);
    const data = await requirementApi(
      `/api/requirements/paragraphs?recordId=${encodeURIComponent(activeRecord.id)}`
      + `&sourceVersion=${encodeURIComponent(activeRecord.sourceVersion)}`
      + `&after=${after}&limit=100`
    );
    const items = Array.isArray(data.paragraphs) ? data.paragraphs : Array.isArray(data.items) ? data.items : [];
    const existing = options.reset ? [] : activeRecord.paragraphs || [];
    const byNumber = new Map(existing.map((item) => [Number(item.number), item]));
    for (const item of items) byNumber.set(Number(item.number), item);
    activeRecord.paragraphs = [...byNumber.values()].sort((left, right) => left.number - right.number);
    paragraphPage.nextAfter = data.nextAfter ?? null;
    paragraphPage.hasMore = Boolean(data.hasMore);
    paragraphPage.total = Math.max(Number(data.total || 0), activeRecord.paragraphs.length);
  } finally {
    paragraphPage.loading = false;
  }
}

function resetRequirementDraft() {
  stopRequirementAnalysisPolling();
  activeRecord = null;
  conceptAssetSelections = [];
  activeTab = "overview";
  selectedParagraph = 0;
  paragraphPage = { nextAfter: null, hasMore: false, total: 0, loading: false };
  elements.title.value = "";
  renderProjectList();
  renderAssets();
  renderRisks();
  renderSourceParagraphs();
  renderAnalysis();
  updateRequirementControls();
  setRequirementStatus("上传一份 DOCX、MD 或 TXT，系统会创建新的需求项目。");
}

function renderRequirementRecord() {
  elements.title.value = activeRecord?.title || "";
  renderProjectList();
  renderAssets();
  renderRisks();
  renderSourceParagraphs();
  renderAnalysis();
  updateRequirementControls();
}

function renderProjectList() {
  if (!elements.projectList) return;
  elements.projectList.replaceChildren();
  if (!records.length) {
    elements.projectList.append(emptyNote("还没有需求项目。"));
    return;
  }
  for (const record of records) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "requirements-project-button";
    button.dataset.recordId = record.id;
    button.classList.toggle("active", record.id === activeRecord?.id);
    const title = document.createElement("strong");
    title.textContent = record.title || "未命名需求";
    const meta = document.createElement("span");
    const date = new Date(record.updatedAt || record.createdAt || Date.now());
    meta.textContent = `${requirementStatusLabel(record.status)} · ${date.toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    })}`;
    button.append(title, meta);
    elements.projectList.append(button);
  }
}

function renderAssets() {
  if (!elements.assetList) return;
  elements.assetList.replaceChildren();
  const assets = activeRecord?.assets || [];
  if (!assets.length) return;
  for (const asset of assets) {
    const row = document.createElement("div");
    row.className = "requirements-asset";
    if (asset.kind === "reference" && asset.uploaded !== false) {
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = true;
      checkbox.dataset.requirementReference = asset.id;
      checkbox.setAttribute("aria-label", `选择参考图 ${asset.originalName}`);
      row.append(checkbox);
    } else {
      const marker = document.createElement("span");
      marker.textContent = asset.kind === "source" ? "DOC" : "PSD";
      row.append(marker);
    }
    const label = asset.url ? document.createElement("a") : document.createElement("span");
    label.textContent = asset.originalName || "未命名文件";
    if (asset.url) {
      label.href = asset.url;
      label.target = "_blank";
      label.rel = "noopener";
    }
    const meta = document.createElement("em");
    meta.textContent = asset.uploaded === false
      ? `${asset.category || "PSD 源文件"} · 仅登记 · ${formatBytes(asset.size)}`
      : `${asset.category || (asset.kind === "source" ? "需求原文" : "参考图")} · ${formatBytes(asset.size)}`;
    row.append(label, meta);
    elements.assetList.append(row);
  }
  const referenceCount = assets.filter((asset) => asset.kind === "reference" && asset.uploaded !== false).length;
  if (referenceCount) {
    const summary = document.createElement("p");
    summary.className = "requirements-reference-summary";
    summary.dataset.requirementReferenceSummary = "";
    summary.textContent = `已选择 ${Math.min(referenceCount, REFERENCE_LIMIT)} / ${REFERENCE_LIMIT} 张参考图；分析时只生成一次参考图摘要供所有文本分块复用`;
    elements.assetList.append(summary);
  }
}

function renderRisks() {
  if (!elements.riskList) return;
  elements.riskList.replaceChildren();
  for (const risk of activeRecord?.riskFlags || []) {
    const row = document.createElement("div");
    row.className = "requirements-risk";
    const title = document.createElement("strong");
    title.textContent = risk.label || "风险提示";
    const detail = document.createElement("span");
    detail.textContent = `${(risk.evidence || []).map((item) => `P${item.paragraph}`).join("、")} · ${
      risk.severity === "high" ? "高风险，分析前必须完成项目级授权" : "请在分析前核对"
    }`;
    row.append(title, detail);
    elements.riskList.append(row);
  }
  const highRisks = (activeRecord?.riskFlags || []).filter((risk) => risk.severity === "high");
  if (highRisks.length) {
    const authorization = activeRecord?.riskAuthorization || {};
    const card = document.createElement("section");
    card.className = `requirements-authorization ${authorization.status === "authorized" ? "authorized" : "required"}`;
    const title = document.createElement("strong");
    title.textContent = requirementAuthorizationLabel(authorization);
    const detail = document.createElement("span");
    if (authorization.status === "authorized") {
      const authorizationTime = Date.parse(authorization.authorizedAt || "");
      const metadata = [
        authorization.authorizedBy ? `授权人：${authorization.authorizedBy}` : "",
        Number.isFinite(authorizationTime)
          ? `授权时间：${new Date(authorizationTime).toLocaleString("zh-CN")}`
          : "",
        `授权后内容变更：${Math.max(0, Number(authorization.changeCount) || 0)} 次`
      ].filter(Boolean).join(" · ");
      detail.textContent = `更换需求原文或参考图不会使授权失效；仅管理员手动撤销后停止生效。${metadata}`;
    } else {
      detail.textContent = "此授权覆盖当前项目，确认后永久有效，直至管理员手动撤销。";
    }
    const action = document.createElement("button");
    action.type = "button";
    action.dataset.requirementAuthorizationAction = authorization.status === "authorized" ? "revoke" : "authorize";
    action.textContent = authorization.status === "authorized" ? "管理员撤销授权" : "查看并授权";
    action.addEventListener("click", () => {
      const request = authorization.status === "authorized"
        ? revokeRiskAuthorization()
        : requestRiskAuthorization();
      request.catch((error) => setRequirementStatus(`授权操作失败：${error.message}`, "error"));
    });
    card.append(title, detail, action);
    elements.riskList.append(card);
  }
}

function renderSourceParagraphs() {
  if (!elements.sourceParagraphs) return;
  const paragraphs = activeRecord?.paragraphs || [];
  const total = Math.max(paragraphPage.total || 0, paragraphs.length);
  elements.sourceCount.textContent = paragraphPage.hasMore
    ? `已载入 ${paragraphs.length} / ${total} 个段落`
    : `${total} 个段落`;
  elements.sourceParagraphs.replaceChildren();
  if (!paragraphs.length) {
    elements.sourceParagraphs.append(emptyNote("上传并分析需求文档后，这里会显示带编号的原文。"));
    return;
  }
  for (const paragraph of paragraphs) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "requirement-source-paragraph";
    row.dataset.paragraph = String(paragraph.number);
    row.classList.toggle("selected", paragraph.number === selectedParagraph);
    const number = document.createElement("span");
    number.textContent = `P${paragraph.number}`;
    const text = document.createElement("div");
    text.textContent = paragraph.text;
    row.append(number, text);
    elements.sourceParagraphs.append(row);
  }
  if (paragraphPage.hasMore) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "requirements-load-more";
    more.dataset.requirementLoadParagraphs = "";
    more.disabled = paragraphPage.loading;
    more.textContent = paragraphPage.loading ? "正在载入…" : "继续载入后续原文";
    more.addEventListener("click", () => {
      loadRequirementParagraphPage()
        .then(renderSourceParagraphs)
        .catch((error) => setRequirementStatus(`原文分页读取失败：${error.message}`, "error"));
    });
    elements.sourceParagraphs.append(more);
  }
}

function renderAnalysis() {
  renderTabs();
  renderConceptBar();
  elements.analysisContent.replaceChildren();
  renderRequirementProgress();
  renderAnalysisWarnings();
  const analysis = activeRecord?.analysis;
  if (!analysis) {
    const empty = document.createElement("div");
    empty.className = "requirements-analysis-empty";
    const mark = document.createElement("span");
    mark.textContent = activeRecord?.status === "analyzing" ? "AI" : "READ";
    const title = document.createElement("strong");
    title.textContent = activeRecord?.status === "analyzing" ? "正在理解整份需求" : "从一份真实需求开始";
    const text = document.createElement("p");
    text.textContent = activeRecord?.status === "analyzing"
      ? "系统正在核对工作项顺序、全局约束和原文证据。"
      : "AI 会区分通用要求、工作项、风险和待确认内容，并保留每条结论的原文位置。";
    empty.append(mark, title, text);
    elements.analysisContent.append(empty);
    return;
  }
  if (activeTab === "overview") {
    renderOverview(analysis);
    return;
  }
  renderRequirementScope(analysis, activeTab);
}

function renderAnalysisWarnings() {
  const warnings = (Array.isArray(activeRecord?.analysisWarnings) ? activeRecord.analysisWarnings : [])
    .map((warning) => String(warning || "").trim())
    .filter(Boolean);
  if (!warnings.length) return;
  const panel = document.createElement("section");
  panel.className = "requirements-analysis-warnings";
  const heading = document.createElement("strong");
  heading.textContent = "参考图处理提示";
  const list = document.createElement("ul");
  for (const warning of warnings) {
    const item = document.createElement("li");
    item.textContent = warning;
    list.append(item);
  }
  panel.append(heading, list);
  elements.analysisContent.append(panel);
}

function renderRequirementProgress() {
  if (!activeRecord) return;
  const selectedReferences = selectedReferenceAssetIds().length;
  const plan = activeRecord.analysisPlan || (
    activeRecord.paragraphs?.length
      ? planRequirementAnalysisChunks(activeRecord.paragraphs, { referenceCount: selectedReferences })
      : null
  );
  const run = activeRecord.analysisProgress || activeRecord.analysisRun?.progress || activeRecord.analysisRun;
  if (!plan && !run) return;
  const panel = document.createElement("section");
  panel.className = "requirements-analysis-progress";
  const heading = document.createElement("strong");
  heading.textContent = plan?.status === "requires_scope"
    ? "分析范围需要人工缩小"
    : plan?.status === "chunked"
      ? `长文将分为 ${plan.chunkCount} 个文本块`
      : "单次分析范围";
  const detail = document.createElement("span");
  if (plan?.status === "requires_scope") {
    detail.textContent = `当前 ${plan.totalChars.toLocaleString()} 字 / ${plan.totalParagraphs.toLocaleString()} 段，已超过安全分析上限；项目和原文仍已保存，不会发起无边界模型调用。`;
  } else if (run) {
    const totalChunks = Number(run.totalChunks || plan?.chunkCount || 0);
    const completedChunks = Number(run.completedChunks || 0);
    const failedChunks = Number(run.failedChunks || 0);
    detail.textContent = `进度 ${completedChunks} / ${totalChunks} 块${failedChunks ? `，${failedChunks} 块待重试` : ""}；失败时仅重试失败分块或最终合并。`;
  } else {
    detail.textContent = `预计 ${plan?.estimatedRequestCount || 1} 次模型调用${selectedReferences ? "，12 张以内参考图仅生成一次摘要并复用" : ""}。`;
  }
  const meter = document.createElement("progress");
  const total = Number(run?.totalChunks || plan?.chunkCount || 1);
  meter.max = Math.max(1, total);
  meter.value = Math.min(meter.max, Number(run?.completedChunks || (activeRecord.analysis ? total : 0)));
  panel.append(heading, detail, meter);
  if (run?.status === "failed" || Number(run?.failedChunks || 0) > 0) {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "requirements-progress-retry";
    retry.textContent = "只重试失败步骤";
    retry.addEventListener("click", () => {
      retryRequirementAnalysis().catch((error) => {
        setRequirementStatus(`重试失败：${error.message}`, "error");
      });
    });
    panel.append(retry);
  }
  elements.analysisContent.append(panel);
}

function renderTabs() {
  elements.tabs.replaceChildren();
  const analysis = activeRecord?.analysis;
  if (!analysis) return;
  const tabs = [
    { id: "overview", label: "概览" },
    { id: "global", label: "通用" },
    ...(analysis.workItems || []).map((item) => ({ id: item.id, label: item.sourceLabel || item.title })),
    { id: "pending", label: "待确认" }
  ];
  if (!tabs.some((tab) => tab.id === activeTab)) activeTab = "overview";
  for (const tab of tabs) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.requirementTab = tab.id;
    button.textContent = tab.label;
    button.classList.toggle("active", tab.id === activeTab);
    elements.tabs.append(button);
  }
}

function renderOverview(analysis) {
  const grid = document.createElement("div");
  grid.className = "requirement-overview-grid";
  grid.append(
    overviewField("项目名称", "projectTitle", analysis.overview?.projectTitle || ""),
    overviewField("使用场景 / 受众", "audience", analysis.overview?.audience || ""),
    overviewField("核心目标", "primaryGoal", analysis.overview?.primaryGoal || "", true),
    overviewField("项目概要", "summary", analysis.overview?.summary || "", true)
  );
  elements.analysisContent.append(grid);
}

function renderRequirementScope(analysis, scope) {
  const workItem = (analysis.workItems || []).find((item) => item.id === scope);
  if (workItem) {
    const header = document.createElement("div");
    header.className = "requirement-work-item-header";
    header.append(
      workItemField("工作项标题", workItem.id, "title", workItem.title || ""),
      workItemField("工作项说明", workItem.id, "summary", workItem.summary || "", true)
    );
    elements.analysisContent.append(header);
  }
  const list = document.createElement("div");
  list.className = "requirement-list";
  const items = (analysis.requirements || []).filter((item) => item.scope === scope);
  items.forEach((item, index) => list.append(requirementRow(item, index, analysis)));
  if (!items.length) list.append(emptyNote(scope === "pending" ? "当前没有待确认事项。" : "当前分类还没有需求项。"));
  const add = document.createElement("button");
  add.type = "button";
  add.className = "requirement-add-button";
  add.dataset.requirementAction = "add";
  add.dataset.scope = scope;
  add.textContent = "＋ 添加一条需求";
  list.append(add);
  elements.analysisContent.append(list);
}

function requirementRow(item, index, analysis) {
  const row = document.createElement("article");
  row.className = "requirement-row";
  row.dataset.requirementId = item.id;
  row.dataset.category = item.category;
  const category = document.createElement("select");
  category.dataset.requirementField = "category";
  category.setAttribute("aria-label", "需求分类");
  for (const id of REQUIREMENT_CATEGORIES) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = REQUIREMENT_CATEGORY_LABELS[id] || id;
    option.selected = id === item.category;
    category.append(option);
  }
  const text = document.createElement("textarea");
  text.dataset.requirementField = "text";
  text.maxLength = 320;
  text.value = item.text || "";
  text.setAttribute("aria-label", "需求内容");
  row.append(category, text);

  const footer = document.createElement("div");
  footer.className = "requirement-row-footer";
  for (const evidence of item.evidence || []) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "requirement-evidence-button";
    button.dataset.requirementAction = "evidence";
    button.dataset.paragraph = String(evidence.paragraph);
    button.textContent = `证据 P${evidence.paragraph}`;
    footer.append(button);
  }
  footer.append(
    actionButton("引用当前段落", "cite-current"),
    actionButton("拆分", "split"),
    actionButton("与上条合并", "merge", index === 0),
    scopeSelect(item.scope, analysis),
    actionButton("删除", "remove", false, "remove")
  );
  row.append(footer);
  return row;
}

function scopeSelect(current, analysis) {
  const select = document.createElement("select");
  select.dataset.requirementField = "scope";
  select.setAttribute("aria-label", "需求归属");
  const scopes = [
    { value: "global", label: "通用" },
    ...(analysis.workItems || []).map((item) => ({ value: item.id, label: item.sourceLabel || item.title })),
    { value: "pending", label: "待确认" }
  ];
  for (const scope of scopes) {
    const option = document.createElement("option");
    option.value = scope.value;
    option.textContent = scope.label;
    option.selected = scope.value === current;
    select.append(option);
  }
  return select;
}

function actionButton(label, action, disabled = false, className = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.requirementAction = action;
  button.textContent = label;
  button.disabled = disabled;
  if (className) button.className = className;
  return button;
}

function overviewField(label, field, value, wide = false) {
  const wrapper = document.createElement("label");
  wrapper.className = `requirement-overview-field${wide ? " wide" : ""}`;
  const caption = document.createElement("span");
  caption.textContent = label;
  const input = wide ? document.createElement("textarea") : document.createElement("input");
  input.dataset.requirementOverview = field;
  input.value = value;
  input.maxLength = field === "summary" ? 360 : 240;
  wrapper.append(caption, input);
  return wrapper;
}

function workItemField(label, itemId, field, value, multiline = false) {
  const wrapper = document.createElement("label");
  const caption = document.createElement("span");
  caption.textContent = label;
  const input = multiline ? document.createElement("textarea") : document.createElement("input");
  input.dataset.requirementWorkItem = itemId;
  input.dataset.requirementWorkField = field;
  input.value = value;
  input.maxLength = multiline ? 360 : 120;
  wrapper.append(caption, input);
  return wrapper;
}

function renderConceptBar() {
  const analysis = activeRecord?.analysis;
  elements.conceptBar.hidden = !analysis?.workItems?.length;
  elements.conceptWorkItem.replaceChildren();
  for (const item of analysis?.workItems || []) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = `${item.sourceLabel || ""} ${item.title || ""}`.trim();
    elements.conceptWorkItem.append(option);
  }
  if (elements.conceptAssetsButton) {
    const requirementCount = selectedReferenceAssetIds().length;
    elements.conceptAssetsButton.textContent = `资产库参考 ${conceptAssetSelections.length} / ${Math.max(0, REFERENCE_LIMIT - requirementCount)}`;
  }
}

async function handleSourceUpload(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  if (file.size > SOURCE_LIMIT_BYTES) {
    setRequirementStatus("需求原文不能超过 40MB。", "error");
    return;
  }
  await uploadRequirementFile(file, "source");
}

async function handleReferenceUploads(event) {
  const files = [...(event.target.files || [])];
  event.target.value = "";
  if (!files.length) return;
  const currentCount = (activeRecord?.assets || []).filter((asset) => asset.kind === "reference").length;
  if (currentCount + files.length > REFERENCE_LIMIT) {
    setRequirementStatus(`每个项目最多添加 ${REFERENCE_LIMIT} 张参考图。`, "error");
    return;
  }
  for (let file of files) {
    file = await prepareLosslessUploadFile(file);
    if (file.size > REFERENCE_LIMIT_BYTES) {
      setRequirementStatus(`${file.name} 无损处理后仍超过30MB，已保留原图；不会自动缩图或降低画质。`, "error");
      continue;
    }
    await uploadRequirementFile(file, "reference");
  }
}

async function handlePsdMetadata(event) {
  const files = [...(event.target.files || [])];
  event.target.value = "";
  for (const file of files) {
    setRequirementStatus(`正在登记 ${file.name}…`, "working");
    try {
      const data = await requirementApi("/api/requirements/assets/metadata", {
        method: "POST",
        json: {
          recordId: activeRecord?.id || "",
          originalName: file.name,
          size: file.size,
          purpose: "美术源文件，仅登记元数据"
        }
      });
      acceptRequirementRecord(data.record);
      setRequirementStatus(`${file.name} 已登记，源文件未上传。`);
    } catch (error) {
      setRequirementStatus(`${file.name} 登记失败：${error.message}`, "error");
    }
  }
}

async function uploadRequirementFile(file, kind) {
  setRequirementStatus(`正在上传 ${file.name}…`, "working");
  const form = new FormData();
  form.append("recordId", activeRecord?.id || "");
  form.append("assetKind", kind);
  form.append("purpose", kind === "source" ? "需求原文" : "美术参考预览");
  form.append("file", file, file.name);
  try {
    const data = await requirementApi("/api/requirements/assets", {
      method: "POST",
      body: form,
      timeoutMs: 120000
    });
    acceptRequirementRecord(data.record);
    setRequirementStatus(`${file.name} 已私密保存。`);
  } catch (error) {
    setRequirementStatus(`${file.name} 上传失败：${error.message}`, "error");
  }
}

async function analyzeRequirements() {
  if (!activeRecord?.id) return;
  const source = activeRecord.assets?.find((asset) => asset.kind === "source");
  if (!source) {
    setRequirementStatus("请先上传需求原文。", "error");
    return;
  }
  const highRisk = (activeRecord.riskFlags || []).some((risk) => risk.severity === "high");
  if (highRisk && activeRecord.riskAuthorization?.status !== "authorized") {
    const authorized = await requestRiskAuthorization();
    if (!authorized) return;
  }
  const referenceAssetIds = selectedReferenceAssetIds();
  let plan = activeRecord.analysisPlan || (
    activeRecord.paragraphs?.length
      ? planRequirementAnalysisChunks(activeRecord.paragraphs, { referenceCount: referenceAssetIds.length })
      : null
  );
  let scope = {};
  if (plan?.status === "requires_scope") {
    const selected = requestRequirementParagraphScope(plan);
    if (!selected) return;
    scope = selected;
    plan = null;
  }
  const confirmed = !(plan?.chunkCount > 4) || window.confirm(
    `本次长文将拆成 ${plan.chunkCount} 个正文块，使用 ${referenceAssetIds.length} 张参考图，预计调用模型 ${plan.estimatedRequestCount} 次。是否继续？`
  );
  if (!confirmed) return;
  setRequirementBusy(true);
  setRequirementStatus("分析任务正在创建，稍后会在后台逐块执行…", "working");
  try {
    const data = await requirementApi("/api/requirements/analyze", {
      method: "POST",
      json: {
        recordId: activeRecord.id,
        title: elements.title.value.trim(),
        referenceAssetIds,
        confirmed,
        ...scope
      },
      timeoutMs: 60000
    });
    activeTab = "overview";
    acceptRequirementRecord(data.record);
    activeRecord.analysisRun = data.run;
    activeRecord.analysisProgress = data.progress;
    activeAnalysisRunId = data.run?.id || "";
    renderRequirementRecord();
    setRequirementStatus(
      `后台分析已接单 · ${data.progress?.totalChunks || data.run?.totalChunks || 1} 个正文块`,
      "working"
    );
    startRequirementAnalysisPolling(activeAnalysisRunId);
  } catch (error) {
    setRequirementStatus(`拆解失败：${error.message}`, "error");
    await refreshActiveRecordAfterFailure();
  } finally {
    setRequirementBusy(false);
  }
}

function requestRequirementParagraphScope(plan = {}) {
  const total = Math.max(1, Number(plan.totalParagraphs || activeRecord?.paragraphTotal || 0));
  const startValue = window.prompt(`原文超过自动分析上限。请输入连续分析范围的起始段落（1-${total}）：`, "1");
  if (startValue === null) return null;
  const startParagraph = Math.floor(Number(startValue));
  const defaultEnd = Math.min(total, startParagraph + 19999);
  const endValue = window.prompt(`请输入结束段落（${startParagraph}-${total}，最多连续 20000 段）：`, String(defaultEnd));
  if (endValue === null) return null;
  const endParagraph = Math.floor(Number(endValue));
  if (
    !Number.isFinite(startParagraph)
    || !Number.isFinite(endParagraph)
    || startParagraph < 1
    || endParagraph < startParagraph
    || endParagraph > total
    || endParagraph - startParagraph + 1 > 20000
  ) {
    setRequirementStatus("段落范围无效；必须选择不超过 20000 段的连续范围。", "error");
    return null;
  }
  return { startParagraph, endParagraph };
}

function startRequirementAnalysisPolling(runId) {
  stopRequirementAnalysisPolling();
  activeAnalysisRunId = String(runId || "").trim();
  if (!activeAnalysisRunId || !activeRecord?.id) return;
  const poll = async () => {
    analysisPollTimer = 0;
    if (!activeRecord?.id || !activeAnalysisRunId) return;
    try {
      const data = await requirementApi(
        `/api/requirements/analysis-runs?recordId=${encodeURIComponent(activeRecord.id)}&limit=20`,
        { timeoutMs: 15000 }
      );
      const run = (data.runs || []).find((item) => item.id === activeAnalysisRunId);
      if (!run) {
        setRequirementStatus("后台分析记录已被删除。", "error");
        stopRequirementAnalysisPolling();
        return;
      }
      activeRecord.analysisRun = run;
      activeRecord.analysisProgress = run.progress;
      renderAnalysis();
      if (run.status === "completed") {
        stopRequirementAnalysisPolling();
        await reloadActiveRequirementRecord();
        setRequirementStatus(`拆解完成 · ${activeRecord.analysisModel || "gpt-5.6-sol"} · 可回看原文证据`);
        return;
      }
      if (run.status === "failed" || run.status === "stale") {
        stopRequirementAnalysisPolling();
        await reloadActiveRequirementRecord();
        setRequirementStatus(run.error || "后台分析失败，可只重试失败步骤。", "error");
        return;
      }
      const progress = run.progress || {};
      setRequirementStatus(
        `后台分析中 · ${progress.completedChunks || 0} / ${progress.totalChunks || run.totalChunks || 1} 块`,
        "working"
      );
      analysisPollTimer = window.setTimeout(poll, ANALYSIS_POLL_INTERVAL_MS);
    } catch (error) {
      setRequirementStatus(`进度读取失败，稍后自动重试：${error.message}`, "error");
      analysisPollTimer = window.setTimeout(poll, ANALYSIS_POLL_INTERVAL_MS * 2);
    }
  };
  analysisPollTimer = window.setTimeout(poll, 250);
}

function stopRequirementAnalysisPolling() {
  if (analysisPollTimer) window.clearTimeout(analysisPollTimer);
  analysisPollTimer = 0;
  activeAnalysisRunId = "";
}

async function reloadActiveRequirementRecord() {
  if (!activeRecord?.id) return;
  const data = await requirementApi(`/api/requirements/records?id=${encodeURIComponent(activeRecord.id)}`);
  acceptRequirementRecord(data.record);
}

async function retryRequirementAnalysis() {
  const runId = activeRecord?.analysisRun?.id;
  if (!runId) throw new Error("没有可重试的分析运行");
  setRequirementBusy(true);
  try {
    const data = await requirementApi("/api/requirements/analysis-runs/retry", {
      method: "POST",
      json: { runId },
      timeoutMs: 60000
    });
    activeRecord.analysisRun = data.run;
    activeRecord.status = "analyzing";
    setRequirementStatus(
      data.retriedChunks
        ? `已重新排队 ${data.retriedChunks} 个失败分块。`
        : "最终合并已重新排队。",
      "working"
    );
    startRequirementAnalysisPolling(runId);
  } finally {
    setRequirementBusy(false);
  }
}

async function requestRiskAuthorization() {
  if (!activeRecord?.id) return false;
  if (activeRecord.riskAuthorization?.status === "authorized") return true;
  const acknowledged = await showRequirementAuthorizationDialog(activeRecord.riskFlags || []);
  if (!acknowledged) return false;
  setRequirementStatus("正在保存项目级高风险授权…", "working");
  const data = await requirementApi("/api/requirements/risk-authorization", {
    method: "POST",
    json: {
      recordId: activeRecord.id,
      action: "authorize",
      confirmed: true,
      acknowledgePermanentUntilRevoked: true
    },
    timeoutMs: 60000
  });
  acceptRequirementRecord(data.record);
  setRequirementStatus("项目授权已生效；更换原文或参考图后仍然有效，直至管理员手动撤销。");
  return true;
}

async function revokeRiskAuthorization() {
  if (!activeRecord?.id || activeRecord.riskAuthorization?.status !== "authorized") return false;
  if (!window.confirm("撤销后，高风险需求将不能继续发起 AI 分析，直到管理员重新授权。确认撤销？")) return false;
  const data = await requirementApi("/api/requirements/risk-authorization", {
    method: "POST",
    json: { recordId: activeRecord.id, action: "revoke" },
    timeoutMs: 60000
  });
  acceptRequirementRecord(data.record);
  setRequirementStatus("项目级高风险授权已撤销。");
  return true;
}

function showRequirementAuthorizationDialog(risks) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "requirements-authorization-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "requirementsAuthorizationTitle");
    const dialog = document.createElement("section");
    dialog.className = "requirements-authorization-dialog";
    const title = document.createElement("h3");
    title.id = "requirementsAuthorizationTitle";
    title.textContent = "确认项目级高风险授权";
    const summary = document.createElement("p");
    summary.textContent = "授权一经确认，将对本项目永久有效，直至管理员手动撤销。替换需求原文或参考图不会自动失效，但每次内容变更都会记录在审计日志中。";
    const list = document.createElement("ul");
    for (const risk of risks.filter((item) => item.severity === "high")) {
      const item = document.createElement("li");
      item.textContent = `${risk.label || risk.id}：${(risk.evidence || []).map((evidence) => `P${evidence.paragraph}`).join("、")}`;
      list.append(item);
    }
    const acknowledgement = document.createElement("label");
    acknowledgement.className = "requirements-authorization-check";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    const text = document.createElement("span");
    text.textContent = "我已核对高风险条款，并明确授权本项目使用 AI；我理解授权会持续有效，直到管理员手动撤销。";
    acknowledgement.append(checkbox, text);
    const actions = document.createElement("div");
    actions.className = "requirements-authorization-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "取消";
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "primary";
    confirm.textContent = "确认并永久授权";
    confirm.disabled = true;
    checkbox.addEventListener("change", () => {
      confirm.disabled = !checkbox.checked;
    });
    const finish = (value) => {
      document.removeEventListener("keydown", onKeyDown);
      overlay.remove();
      resolve(value);
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") finish(false);
    };
    cancel.addEventListener("click", () => finish(false));
    confirm.addEventListener("click", () => finish(checkbox.checked));
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) finish(false);
    });
    document.addEventListener("keydown", onKeyDown);
    actions.append(cancel, confirm);
    dialog.append(title, summary, list, acknowledgement, actions);
    overlay.append(dialog);
    document.body.append(overlay);
    checkbox.focus();
  });
}

async function saveRequirementEdits() {
  if (!activeRecord?.analysis) return;
  setRequirementBusy(true);
  setRequirementStatus("正在保存人工修订…", "working");
  try {
    const data = await requirementApi("/api/requirements/records", {
      method: "PATCH",
      json: {
        recordId: activeRecord.id,
        title: elements.title.value.trim(),
        analysis: activeRecord.analysis
      },
      timeoutMs: 60000
    });
    acceptRequirementRecord(data.record);
    setRequirementStatus(`修改已保存 · 人工修订版本 ${data.record.manualRevision || 1}`);
  } catch (error) {
    setRequirementStatus(`保存失败：${error.message}`, "error");
  } finally {
    setRequirementBusy(false);
  }
}

async function deleteRequirementRecord() {
  if (!activeRecord?.id) return;
  if (!window.confirm(`删除“${activeRecord.title || "未命名需求"}”及其私密附件？此操作无法撤销。`)) return;
  setRequirementBusy(true);
  try {
    await requirementApi(`/api/requirements/records?id=${encodeURIComponent(activeRecord.id)}`, {
      method: "DELETE"
    });
    records = records.filter((record) => record.id !== activeRecord.id);
    activeRecord = null;
    if (records[0]) await loadRequirementRecord(records[0].id);
    else resetRequirementDraft();
  } catch (error) {
    setRequirementStatus(`删除失败：${error.message}`, "error");
  } finally {
    setRequirementBusy(false);
  }
}

async function handoffRequirementToImageStudio() {
  if (!activeRecord?.analysis) return;
  const workItemId = elements.conceptWorkItem.value;
  const goal = elements.conceptGoal.value;
  let prompt;
  try {
    prompt = buildRequirementConceptPrompt(activeRecord.analysis, workItemId, goal);
  } catch (error) {
    setRequirementStatus(error.message, "error");
    return;
  }
  const referenceAssetIds = selectedReferenceAssetIds();
  const requirementReferences = (activeRecord.assets || []).filter((asset) => referenceAssetIds.includes(asset.id));
  if (requirementReferences.length + conceptAssetSelections.length > REFERENCE_LIMIT) {
    setRequirementStatus(`需求参考图与资产库参考合计最多 ${REFERENCE_LIMIT} 张。`, "error");
    return;
  }
  const referenceAssets = [
    ...requirementReferences,
    ...conceptAssetSelections.map((asset) => ({
      id: asset.id,
      originalName: asset.name,
      url: asset.referenceUrl,
      thumbnailUrl: asset.thumbnailUrl || asset.referenceUrl,
      source: "asset-library"
    }))
  ];
  setRequirementBusy(true);
  setRequirementStatus("正在整理当前工作项并交接给 AI 生图…", "working");
  try {
    const conceptHandoff = {
      workItemId,
      goal,
      prompt,
      referenceAssetIds,
      assetLibraryAssetIds: conceptAssetSelections.map((asset) => asset.id),
      generationHistoryIds: activeRecord.conceptHandoff?.generationHistoryIds || []
    };
    const data = await requirementApi("/api/requirements/records", {
      method: "PATCH",
      json: {
        recordId: activeRecord.id,
        title: elements.title.value.trim(),
        analysis: activeRecord.analysis,
        conceptHandoff
      },
      timeoutMs: 60000
    });
    acceptRequirementRecord(data.record);
    activeHandoff = {
      recordId: activeRecord.id,
      workItemId,
      goal,
      generationHistoryIds: data.record.conceptHandoff?.generationHistoryIds || []
    };
    await handoffCallback?.({ prompt, referenceAssets, record: activeRecord, workItemId, goal });
    setRequirementStatus("已送到 AI 生图；生成任务会自动关联回当前需求。");
  } catch (error) {
    setRequirementStatus(`交接失败：${error.message}`, "error");
  } finally {
    setRequirementBusy(false);
  }
}

async function recordRequirementGenerationHistoryId(historyId) {
  if (!activeHandoff?.recordId || !historyId) return;
  const generationHistoryIds = [...new Set([...(activeHandoff.generationHistoryIds || []), String(historyId)])].slice(-30);
  activeHandoff.generationHistoryIds = generationHistoryIds;
  try {
    const data = await requirementApi("/api/requirements/records", {
      method: "PATCH",
      json: {
        recordId: activeHandoff.recordId,
        conceptHandoff: {
          ...activeHandoff,
          generationHistoryIds
        }
      },
      timeoutMs: 60000
    });
    if (activeRecord?.id === data.record?.id) acceptRequirementRecord(data.record);
  } catch (error) {
    console.warn("Failed to link generated image to requirement record", error);
  }
}

function handleProjectListClick(event) {
  const button = event.target.closest("[data-record-id]");
  if (!button) return;
  loadRequirementRecord(button.dataset.recordId).catch((error) => setRequirementStatus(`项目读取失败：${error.message}`, "error"));
}

function handleSourceParagraphClick(event) {
  const row = event.target.closest("[data-paragraph]");
  if (!row) return;
  selectedParagraph = Number(row.dataset.paragraph) || 0;
  renderSourceParagraphs();
}

function handleTabClick(event) {
  const button = event.target.closest("[data-requirement-tab]");
  if (!button) return;
  activeTab = button.dataset.requirementTab;
  renderAnalysis();
}

function handleAnalysisInput(event) {
  if (!activeRecord?.analysis) return;
  const target = event.target;
  if (target.dataset.requirementOverview) {
    activeRecord.analysis.overview[target.dataset.requirementOverview] = target.value;
    return;
  }
  if (target.dataset.requirementWorkItem) {
    const item = activeRecord.analysis.workItems.find((candidate) => candidate.id === target.dataset.requirementWorkItem);
    if (item) item[target.dataset.requirementWorkField] = target.value;
    return;
  }
  const row = target.closest("[data-requirement-id]");
  const item = requirementById(row?.dataset.requirementId);
  if (item && target.dataset.requirementField === "text") item.text = target.value;
}

function handleAnalysisChange(event) {
  const target = event.target;
  const row = target.closest("[data-requirement-id]");
  const item = requirementById(row?.dataset.requirementId);
  if (!item) return;
  if (target.dataset.requirementField === "category") {
    item.category = target.value;
    row.dataset.category = target.value;
  }
  if (target.dataset.requirementField === "scope") {
    item.scope = target.value;
    renderAnalysis();
  }
}

function handleAnalysisAction(event) {
  const button = event.target.closest("[data-requirement-action]");
  if (!button || !activeRecord?.analysis) return;
  const action = button.dataset.requirementAction;
  if (action === "add") {
    addRequirementItem(button.dataset.scope);
    return;
  }
  const row = button.closest("[data-requirement-id]");
  const item = requirementById(row?.dataset.requirementId);
  if (!item) return;
  if (action === "evidence") {
    highlightRequirementParagraph(Number(button.dataset.paragraph));
  } else if (action === "cite-current") {
    citeCurrentParagraph(item);
  } else if (action === "split") {
    splitRequirementItem(item);
  } else if (action === "merge") {
    mergeRequirementItemWithPrevious(item);
  } else if (action === "remove") {
    activeRecord.analysis.requirements = activeRecord.analysis.requirements.filter((candidate) => candidate.id !== item.id);
    renderAnalysis();
  }
}

function addRequirementItem(scope) {
  const paragraph = activeRecord.paragraphs?.find((item) => item.number === selectedParagraph)
    || activeRecord.paragraphs?.[0];
  activeRecord.analysis.requirements.push({
    id: `manual-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    scope,
    category: "other",
    text: "新需求",
    evidence: paragraph ? [{ paragraph: paragraph.number, quote: paragraph.text }] : []
  });
  renderAnalysis();
}

function citeCurrentParagraph(item) {
  const paragraph = activeRecord.paragraphs?.find((candidate) => candidate.number === selectedParagraph);
  if (!paragraph) {
    setRequirementStatus("请先在左侧原文中选择一个段落。", "error");
    return;
  }
  item.evidence = [{ paragraph: paragraph.number, quote: paragraph.text }];
  renderAnalysis();
}

function splitRequirementItem(item) {
  const parts = String(item.text || "").split(/[；;。]\s*/).map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) {
    setRequirementStatus("这条内容没有可自动识别的分隔符，请先用分号或句号分开。", "error");
    return;
  }
  const index = activeRecord.analysis.requirements.findIndex((candidate) => candidate.id === item.id);
  const replacements = parts.map((text, partIndex) => ({
    ...item,
    id: partIndex === 0 ? item.id : `split-${Date.now()}-${partIndex}-${Math.random().toString(16).slice(2, 6)}`,
    text
  }));
  activeRecord.analysis.requirements.splice(index, 1, ...replacements);
  renderAnalysis();
}

function mergeRequirementItemWithPrevious(item) {
  const scoped = activeRecord.analysis.requirements.filter((candidate) => candidate.scope === item.scope);
  const scopedIndex = scoped.findIndex((candidate) => candidate.id === item.id);
  const previous = scoped[scopedIndex - 1];
  if (!previous) return;
  previous.text = `${previous.text.replace(/[；;。]+$/g, "")}；${item.text}`;
  previous.evidence = uniqueEvidence([...(previous.evidence || []), ...(item.evidence || [])]);
  activeRecord.analysis.requirements = activeRecord.analysis.requirements.filter((candidate) => candidate.id !== item.id);
  renderAnalysis();
}

async function highlightRequirementParagraph(number) {
  selectedParagraph = Number(number) || 0;
  if (
    selectedParagraph
    && !activeRecord?.paragraphs?.some((item) => Number(item.number) === selectedParagraph)
    && activeRecord?.sourceVersion
  ) {
    try {
      const data = await requirementApi(
        `/api/requirements/paragraphs?recordId=${encodeURIComponent(activeRecord.id)}`
        + `&sourceVersion=${encodeURIComponent(activeRecord.sourceVersion)}`
        + `&after=${Math.max(0, selectedParagraph - 1)}&limit=1`
      );
      const items = Array.isArray(data.paragraphs) ? data.paragraphs : Array.isArray(data.items) ? data.items : [];
      const byNumber = new Map((activeRecord.paragraphs || []).map((item) => [Number(item.number), item]));
      for (const item of items) byNumber.set(Number(item.number), item);
      activeRecord.paragraphs = [...byNumber.values()].sort((left, right) => left.number - right.number);
    } catch (error) {
      setRequirementStatus(`证据原文读取失败：${error.message}`, "error");
    }
  }
  renderSourceParagraphs();
  const row = elements.sourceParagraphs.querySelector(`[data-paragraph="${selectedParagraph}"]`);
  row?.classList.add("highlight");
  row?.scrollIntoView({ block: "center", behavior: "smooth" });
  window.setTimeout(() => row?.classList.remove("highlight"), 1800);
}

function selectedReferenceAssetIds() {
  return [...elements.assetList.querySelectorAll("[data-requirement-reference]:checked")]
    .map((input) => input.dataset.requirementReference)
    .slice(0, REFERENCE_LIMIT);
}

async function openRequirementConceptAssetPicker() {
  const requirementCount = selectedReferenceAssetIds().length;
  const max = Math.max(0, REFERENCE_LIMIT - requirementCount);
  if (!max) {
    setRequirementStatus("当前需求参考图已经达到 12 张上限。", "error");
    return;
  }
  await openAssetLibraryPicker({
    context: "requirement-concept",
    max,
    existing: conceptAssetSelections,
    title: "选择需求概念图参考资产",
    onConfirm: ({ merged }) => {
      conceptAssetSelections = merged.slice(0, max);
      renderConceptBar();
      setRequirementStatus(`已选择 ${conceptAssetSelections.length} 张资产库参考。`);
    }
  });
}

function handleRequirementAssetLibraryUse(event) {
  if (event.detail?.context !== "requirement-concept") return;
  const max = Math.max(0, REFERENCE_LIMIT - selectedReferenceAssetIds().length);
  const merged = mergeAssetSelections(conceptAssetSelections, event.detail.assets, { max });
  conceptAssetSelections = merged.items;
  renderConceptBar();
  setRequirementStatus(
    merged.rejected.length
      ? "需求参考图与资产库参考合计最多 12 张，超出部分未加入。"
      : `已加入 ${merged.added.length} 张资产库参考。`,
    merged.rejected.length ? "error" : ""
  );
}

function handleReferenceSelectionChange(event) {
  const input = event.target.closest("[data-requirement-reference]");
  if (!input) return;
  const checked = [...elements.assetList.querySelectorAll("[data-requirement-reference]:checked")];
  if (checked.length + conceptAssetSelections.length > REFERENCE_LIMIT) {
    input.checked = false;
    setRequirementStatus(`需求参考图与资产库参考合计最多 ${REFERENCE_LIMIT} 张。`, "error");
  }
  const selected = selectedReferenceAssetIds().length;
  const summary = elements.assetList.querySelector("[data-requirement-reference-summary]");
  if (summary) {
    summary.textContent = `已选择 ${selected} / ${REFERENCE_LIMIT} 张参考图；分析时只生成一次参考图摘要供所有文本分块复用`;
  }
  renderAnalysis();
}

function requirementById(id) {
  return activeRecord?.analysis?.requirements?.find((item) => item.id === id);
}

function acceptRequirementRecord(record) {
  activeRecord = record;
  conceptAssetSelections = [...(record.conceptHandoff?.assetLibraryReferences || conceptAssetSelections)];
  const summaryIndex = records.findIndex((item) => item.id === record.id);
  const summary = {
    id: record.id,
    title: record.title,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    riskCount: record.riskFlags?.length || 0,
    workItemCount: record.analysis?.workItems?.length || 0
  };
  if (summaryIndex >= 0) records.splice(summaryIndex, 1, summary);
  else records.unshift(summary);
  renderRequirementRecord();
}

async function refreshActiveRecordAfterFailure() {
  if (!activeRecord?.id) return;
  try {
    const data = await requirementApi(`/api/requirements/records?id=${encodeURIComponent(activeRecord.id)}`);
    acceptRequirementRecord(data.record);
  } catch {
    // Keep the last local state so the user can retry.
  }
}

function updateRequirementControls() {
  const hasRecord = Boolean(activeRecord?.id);
  const hasSource = Boolean(activeRecord?.assets?.some((asset) => asset.kind === "source"));
  const hasAnalysis = Boolean(activeRecord?.analysis);
  elements.deleteButton.disabled = !hasRecord;
  elements.analyzeButton.disabled = !hasSource;
  elements.saveButton.disabled = !hasAnalysis;
}

function setRequirementBusy(busy) {
  elements.analyzeButton.disabled = busy
    || !activeRecord?.assets?.some((asset) => asset.kind === "source");
  elements.saveButton.disabled = busy || !activeRecord?.analysis;
  elements.deleteButton.disabled = busy || !activeRecord?.id;
  elements.sourceFile.disabled = busy;
  elements.referenceFiles.disabled = busy;
  elements.psdFiles.disabled = busy;
  elements.conceptButton.disabled = busy;
}

function setRequirementStatus(message, type = "") {
  if (!elements.status) return;
  elements.status.textContent = message;
  elements.status.classList.toggle("error", type === "error");
  elements.status.classList.toggle("working", type === "working");
}

function requirementRecordStatusText(record) {
  if (record.error) return `上次拆解失败：${record.error}`;
  if (record.status === "analyzing") {
    const progress = record.analysisProgress || {};
    return `后台分析中 · ${progress.completedChunks || 0} / ${progress.totalChunks || record.analysisRun?.totalChunks || 1} 块`;
  }
  if (record.status === "reviewed") return `人工修改已保存 · 版本 ${record.manualRevision || 1}`;
  if (record.status === "analyzed") return `AI 拆解完成 · ${record.analysisModel || "gpt-5.6-sol"}`;
  if (record.assets?.some((asset) => asset.kind === "source")) return "原文已私密保存，可以开始 AI 深度拆解。";
  return "请先上传一份需求文档。";
}

function requirementStatusLabel(status) {
  return ({
    draft: "待拆解",
    analyzing: "分析中",
    analyzed: "已拆解",
    reviewed: "已修订",
    failed: "分析失败"
  })[status] || status || "待拆解";
}

function uniqueEvidence(items) {
  const seen = new Set();
  return items.filter((item) => {
    const paragraph = Number(item?.paragraph) || 0;
    if (!paragraph || seen.has(paragraph)) return false;
    seen.add(paragraph);
    return true;
  });
}

function emptyNote(text) {
  const note = document.createElement("p");
  note.className = "requirements-empty-note";
  note.textContent = text;
  return note;
}

function formatBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)}GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${bytes}B`;
}

async function requirementApi(url, options = {}) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), Number(options.timeoutMs || API_TIMEOUT_MS));
  const fetchOptions = {
    credentials: "same-origin",
    cache: "no-store",
    method: options.method || "GET",
    signal: controller.signal
  };
  if (options.json !== undefined) {
    fetchOptions.headers = { "Content-Type": "application/json" };
    fetchOptions.body = JSON.stringify(options.json);
  } else if (options.body) {
    fetchOptions.body = options.body;
  }
  try {
    const response = await fetch(url, fetchOptions);
    const text = await response.text();
    let data;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text || `HTTP ${response.status}` };
    }
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  } catch (error) {
    if (error.name === "AbortError") throw new Error("请求超时，请稍后重试");
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

export {
  initRequirementManagement,
  recordRequirementGenerationHistoryId,
  setRequirementAdminAccess
};
