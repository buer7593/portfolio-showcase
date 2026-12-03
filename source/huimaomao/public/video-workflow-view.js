const VIDEO_STAGE_LABELS = {
  requirements: "需求确认",
  script: "剧本审批",
  shots: "镜头表审批",
  assets: "本地素材登记",
  edit_plan: "剪辑计划审批",
  render: "本地执行",
  quality_check: "输出检查",
  final_acceptance: "最终验收",
  report: "制作报告"
};

const state = {
  initialized: false,
  available: false,
  projects: [],
  project: null,
  stories: [],
  assets: [],
  artifactCache: new Map(),
  refreshEpoch: 0,
  projectLoadEpoch: 0,
  editorEpoch: 0,
  previewEpoch: 0
};

let elements = {};

function initVideoWorkflow() {
  if (state.initialized) return;
  state.initialized = true;
  elements = {
    view: document.querySelector("#videoWorkflowView"),
    service: document.querySelector("#videoWorkflowService"),
    refresh: document.querySelector("#videoWorkflowRefresh"),
    projectSelect: document.querySelector("#videoWorkflowProjectSelect"),
    deleteProject: document.querySelector("#videoWorkflowDelete"),
    title: document.querySelector("#videoWorkflowTitle"),
    requirement: document.querySelector("#videoWorkflowRequirement"),
    ratio: document.querySelector("#videoWorkflowRatio"),
    duration: document.querySelector("#videoWorkflowDuration"),
    create: document.querySelector("#videoWorkflowCreate"),
    storySelect: document.querySelector("#videoWorkflowStorySelect"),
    importStory: document.querySelector("#videoWorkflowImportStory"),
    stageTimeline: document.querySelector("#videoWorkflowStages"),
    stageSelect: document.querySelector("#videoWorkflowStageSelect"),
    stagePayload: document.querySelector("#videoWorkflowStagePayload"),
    submitStage: document.querySelector("#videoWorkflowSubmitStage"),
    assetPicker: document.querySelector("#videoWorkflowAssetPicker"),
    assetList: document.querySelector("#videoWorkflowAssetList"),
    assetCancel: document.querySelector("#videoWorkflowAssetCancel"),
    assetSubmit: document.querySelector("#videoWorkflowAssetSubmit"),
    approvalStage: document.querySelector("#videoWorkflowApprovalStage"),
    approvalComment: document.querySelector("#videoWorkflowApprovalComment"),
    approve: document.querySelector("#videoWorkflowApprove"),
    reject: document.querySelector("#videoWorkflowReject"),
    toolSelect: document.querySelector("#videoWorkflowToolSelect"),
    runTool: document.querySelector("#videoWorkflowRunTool"),
    status: document.querySelector("#videoWorkflowStatus"),
    summary: document.querySelector("#videoWorkflowSummary"),
    detail: document.querySelector("#videoWorkflowDetail")
  };

  elements.refresh?.addEventListener("click", () => refreshVideoWorkflow({ preserveProject: true }));
  elements.projectSelect?.addEventListener("change", () => loadProject(elements.projectSelect.value));
  elements.create?.addEventListener("click", createProject);
  elements.deleteProject?.addEventListener("click", deleteProject);
  elements.importStory?.addEventListener("click", importStory);
  elements.stageSelect?.addEventListener("change", () => updateStageEditor({ force: true }));
  elements.submitStage?.addEventListener("click", submitStage);
  elements.assetCancel?.addEventListener("click", () => elements.assetPicker?.close());
  elements.assetSubmit?.addEventListener("click", submitAssets);
  elements.approve?.addEventListener("click", () => submitApproval("approve"));
  elements.reject?.addEventListener("click", () => submitApproval("reject"));
  elements.approvalStage?.addEventListener("change", () => {
    showStageArtifact(elements.approvalStage.value).catch((error) => {
      setStatus(`阶段产物读取失败：${error.message}`, true);
    });
  });
  elements.runTool?.addEventListener("click", runTool);
}

async function showVideoWorkflow(options = {}) {
  initVideoWorkflow();
  if (!state.initialized || !elements.view) return;
  if (!state.available || options.refresh !== false) {
    await refreshVideoWorkflow({ preserveProject: true });
  }
}

async function refreshVideoWorkflow({ preserveProject = false } = {}) {
  const refreshEpoch = ++state.refreshEpoch;
  const selected = preserveProject ? state.project?.id || elements.projectSelect?.value : "";
  setStatus("正在连接本地视频生产中枢…");
  try {
    const health = await apiJson("/api/video-workflows/health");
    if (refreshEpoch !== state.refreshEpoch) return;
    state.available = health?.ok !== false && !health?.degraded;
  } catch {
    if (refreshEpoch !== state.refreshEpoch) return;
    state.available = false;
  }
  renderServiceState();
  if (!state.available) {
    state.projects = [];
    state.project = null;
    renderProjects();
    renderProject();
    setStatus("视频生产中枢暂不可用；资产库、漫剧工作流和其他主站功能不受影响。", true);
    return;
  }

  try {
    const [projects, stories, assets] = await Promise.all([
      apiJson("/api/video-workflows"),
      apiJson("/api/story-workflow/records?limit=100"),
      apiJson("/api/asset-library?limit=200")
    ]);
    if (refreshEpoch !== state.refreshEpoch) return;
    state.projects = arrayFrom(projects, "projects");
    state.stories = Array.isArray(stories?.records) ? stories.records : [];
    state.assets = Array.isArray(assets?.assets) ? assets.assets : [];
    renderProjects(selected);
    renderStories();
    renderAssets();
    const targetId = selected && state.projects.some((item) => item.id === selected)
      ? selected
      : state.projects[0]?.id;
    if (targetId) await loadProject(targetId);
    else {
      state.project = null;
      renderProject();
      setStatus("中枢已连接。可以创建项目或导入已审批的漫剧记录。");
    }
  } catch (error) {
    setStatus(`视频项目加载失败：${error.message}`, true);
  }
}

async function createProject() {
  if (!requireService()) return;
  const title = String(elements.title?.value || "").trim();
  const description = String(elements.requirement?.value || "").trim();
  if (!title || !description) {
    setStatus("请填写项目名称和视频需求。", true);
    return;
  }
  await withAction(elements.create, "创建中…", async () => {
    const response = await apiJson("/api/video-workflows", {
      method: "POST",
      body: {
        title,
        requirements: {
          description,
          aspectRatio: elements.ratio?.value || "9:16",
          durationSeconds: Math.max(1, Number(elements.duration?.value) || 30)
        }
      }
    });
    await refreshVideoWorkflow();
    const project = response?.project || response;
    if (project?.id) await loadProject(project.id);
    setStatus("视频项目已创建，先确认需求再推进后续阶段。");
  });
}

async function importStory() {
  if (!requireService()) return;
  const recordId = elements.storySelect?.value;
  if (!recordId) {
    setStatus("请选择一条包含已批准产物的漫剧记录。", true);
    return;
  }
  await withAction(elements.importStory, "导入中…", async () => {
    const response = await apiJson("/api/video-workflows/import-story", {
      method: "POST",
      body: { recordId }
    });
    await refreshVideoWorkflow();
    const project = response?.project || response;
    if (project?.id) await loadProject(project.id);
    setStatus("已复制漫剧产物到新视频项目；原漫剧记录未修改。");
  });
}

async function loadProject(id) {
  if (!id || !state.available) return;
  const loadEpoch = ++state.projectLoadEpoch;
  if (elements.submitStage) elements.submitStage.disabled = true;
  try {
    const response = await apiJson(`/api/video-workflows?id=${encodeURIComponent(id)}`);
    if (loadEpoch !== state.projectLoadEpoch) return;
    state.project = response?.project || response;
    state.artifactCache.clear();
    if (!state.project?.id) {
      state.project = state.projects.find((item) => item.id === id) || null;
    }
    if (elements.projectSelect) elements.projectSelect.value = state.project?.id || "";
    renderProject();
    setStatus("项目状态已恢复到最近检查点。");
  } catch (error) {
    if (loadEpoch !== state.projectLoadEpoch) return;
    setStatus(`项目读取失败：${error.message}`, true);
  }
}

async function deleteProject() {
  const project = requireProject();
  if (!project) return;
  if (!window.confirm(`删除视频项目“${project.title || project.name || project.id}”？源漫剧和资产库不会被删除。`)) return;
  await withAction(elements.deleteProject, "删除中…", async () => {
    await apiJson(`/api/video-workflows?id=${encodeURIComponent(project.id)}&expectedRevision=${encodeURIComponent(projectRevision(project))}`, {
      method: "DELETE"
    });
    state.project = null;
    await refreshVideoWorkflow();
    setStatus("视频项目已删除；源漫剧和资产库保持不变。");
  });
}

async function updateStageEditor({ force = false } = {}) {
  const editorEpoch = ++state.editorEpoch;
  const stage = elements.stageSelect?.value;
  const isAssets = stage === "assets";
  if (elements.stagePayload) elements.stagePayload.hidden = isAssets;
  if (elements.submitStage) elements.submitStage.textContent = isAssets ? "从资产库选择并登记" : "提交阶段产物";
  const project = state.project;
  if (!project?.id || isAssets || !elements.stagePayload) return;
  const editorKey = `${project.id}:${projectRevision(project)}:${stage}`;
  if (!force && elements.stagePayload.dataset.loadedKey === editorKey) return;
  if (elements.submitStage) elements.submitStage.disabled = true;
  const existing = await stageArtifactContent(project, stage);
  const content = existing ?? await defaultStageContent(project, stage);
  if (
    editorEpoch !== state.editorEpoch
    || state.project?.id !== project.id
    || projectRevision(state.project) !== projectRevision(project)
    || elements.stageSelect?.value !== stage
  ) {
    return;
  }
  elements.stagePayload.value = JSON.stringify(content, null, 2);
  elements.stagePayload.dataset.loadedKey = editorKey;
  if (elements.submitStage) elements.submitStage.disabled = !state.available;
}

async function defaultStageContent(project, stage) {
  if (stage === "script") {
    return { title: project.name || "未命名视频", scenes: [] };
  }
  if (stage === "shots") {
    return {
      shots: [
        { shotNumber: 1, duration: Number(project.target?.duration_seconds) || 30, visual: "", audio: "" }
      ]
    };
  }
  if (stage === "edit_plan") {
    const manifest = await stageArtifactContent(project, "assets");
    const assets = Array.isArray(manifest?.assets) ? manifest.assets : [];
    const totalDuration = Number(project.target?.duration_seconds) || 30;
    const duration = assets.length ? Math.round((totalDuration / assets.length) * 1000) / 1000 : totalDuration;
    return {
      format: {
        ratio: Number(project.target?.width) > Number(project.target?.height) ? "16:9" : "9:16",
        width: Number(project.target?.width) || 1080,
        height: Number(project.target?.height) || 1920,
        fps: Number(project.target?.fps) || 25
      },
      shots: assets.map((asset, index) => ({
        shotNumber: index + 1,
        assetId: asset.id,
        duration,
        subtitle: "",
        motion: "static"
      }))
    };
  }
  if (stage === "final_acceptance") {
    return { accepted: true, notes: "", commitmentsMet: [] };
  }
  return {};
}

async function submitStage() {
  const project = requireProject();
  if (!project) return;
  const stage = elements.stageSelect?.value;
  if (stage === "assets") {
    renderAssets();
    elements.assetPicker?.showModal();
    return;
  }
  const expectedProjectId = project.id;
  const expectedRevision = projectRevision(project);
  const expectedEditorKey = `${expectedProjectId}:${expectedRevision}:${stage}`;
  if (elements.stagePayload?.dataset.loadedKey !== expectedEditorKey) {
    setStatus("阶段编辑器仍在加载或项目已变化，请刷新后重试。", true);
    return;
  }
  let payload;
  try {
    payload = JSON.parse(String(elements.stagePayload?.value || "{}"));
  } catch {
    setStatus("阶段产物必须是有效JSON。", true);
    return;
  }
  if (
    state.project?.id !== expectedProjectId
    || projectRevision(state.project) !== expectedRevision
    || elements.stageSelect?.value !== stage
  ) {
    setStatus("项目或阶段已变化，已阻止提交旧内容。", true);
    return;
  }
  await withAction(elements.submitStage, "提交中…", async () => {
    await apiJson("/api/video-workflows/stages", {
      method: "POST",
      body: {
        projectId: expectedProjectId,
        stage,
        payload,
        expectedRevision
      }
    });
    await loadProject(expectedProjectId);
    setStatus(`${VIDEO_STAGE_LABELS[stage] || stage}已提交。`);
  });
}

async function submitAssets() {
  const project = requireProject();
  if (!project) return;
  const assetIds = [...(elements.assetList?.querySelectorAll("input:checked") || [])]
    .map((input) => input.value);
  if (!assetIds.length) {
    setStatus("请至少选择一个本地原图可用的资产。", true);
    return;
  }
  await withAction(elements.assetSubmit, "登记中…", async () => {
    await apiJson("/api/video-workflows/stages", {
      method: "POST",
      body: {
        projectId: project.id,
        stage: "assets",
        assetIds,
        expectedRevision: projectRevision(project)
      }
    });
    elements.assetPicker?.close();
    await loadProject(project.id);
    setStatus("资产副本已登记到视频项目；资产库源记录未修改。");
  });
}

async function submitApproval(decision) {
  const project = requireProject();
  if (!project) return;
  const stage = elements.approvalStage?.value;
  const stageData = projectStage(project, stage);
  const artifactSha256 = artifactHash(project, stageData);
  if (!artifactSha256) {
    setStatus("当前阶段没有可审批的产物哈希，请先提交阶段产物。", true);
    return;
  }
  await withAction(decision === "approve" ? elements.approve : elements.reject, "提交中…", async () => {
    await apiJson("/api/video-workflows/approvals", {
      method: "POST",
      body: {
        projectId: project.id,
        stage,
        artifactSha256,
        decision,
        comment: String(elements.approvalComment?.value || "").trim(),
        expectedRevision: projectRevision(project)
      }
    });
    await loadProject(project.id);
    setStatus(decision === "approve" ? "阶段已批准。" : "阶段已驳回，下游将保持阻塞。");
  });
}

async function runTool() {
  const project = requireProject();
  if (!project) return;
  const toolId = elements.toolSelect?.value;
  await withAction(elements.runTool, "执行中…", async () => {
    await apiJson("/api/video-workflows/tools/run", {
      method: "POST",
      body: {
        projectId: project.id,
        toolId,
        arguments: {},
        expectedRevision: projectRevision(project)
      },
      timeoutMs: 900_000
    });
    await loadProject(project.id);
    setStatus("本地工具执行完成，项目状态已刷新。");
  });
}

function renderServiceState() {
  if (!elements.service) return;
  elements.service.textContent = state.available ? "中枢已连接" : "中枢离线";
  elements.service.classList.toggle("online", state.available);
  elements.service.classList.toggle("offline", !state.available);
  for (const button of [
    elements.create,
    elements.importStory,
    elements.submitStage,
    elements.approve,
    elements.reject,
    elements.runTool
  ]) {
    if (button) button.disabled = !state.available;
  }
}

function renderProjects(selected = "") {
  if (!elements.projectSelect) return;
  elements.projectSelect.replaceChildren();
  if (!state.projects.length) {
    elements.projectSelect.add(new Option("暂无视频项目", ""));
  } else {
    for (const project of state.projects) {
      elements.projectSelect.add(new Option(
        `${project.title || project.name || "未命名项目"} · ${statusLabel(project.status)}`,
        project.id
      ));
    }
  }
  elements.projectSelect.value = selected || state.projects[0]?.id || "";
}

function renderStories() {
  if (!elements.storySelect) return;
  elements.storySelect.replaceChildren(new Option("选择已审批的漫剧记录", ""));
  for (const record of state.stories) {
    const count = Array.isArray(record.approvedStages) ? record.approvedStages.length : 0;
    const option = new Option(`${record.title || "未命名漫剧"} · 已批准 ${count} 阶段`, record.id);
    option.disabled = count === 0;
    elements.storySelect.add(option);
  }
}

function renderAssets() {
  if (!elements.assetList) return;
  elements.assetList.replaceChildren();
  if (!state.assets.length) {
    const empty = document.createElement("p");
    empty.textContent = "资产库暂无可选素材。";
    elements.assetList.append(empty);
    return;
  }
  for (const asset of state.assets) {
    const label = document.createElement("label");
    label.className = "video-workflow-asset-option";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = asset.id;
    const preview = asset.thumbnailUrl
      ? document.createElement("img")
      : document.createElement("span");
    if (preview instanceof HTMLImageElement) {
      preview.src = asset.thumbnailUrl;
      preview.alt = "";
      preview.loading = "lazy";
    } else {
      preview.className = "video-workflow-asset-placeholder";
      preview.textContent = asset.mediaType === "video" ? "▶" : asset.mediaType === "audio" ? "≋" : "□";
      preview.setAttribute("aria-hidden", "true");
    }
    const copy = document.createElement("span");
    const strong = document.createElement("strong");
    strong.textContent = asset.name || "未命名资产";
    const small = document.createElement("small");
    const mediaType = String(asset.mediaType || "image");
    const durationSeconds = Number(asset.durationMs) > 0 ? Number(asset.durationMs) / 1000 : 0;
    const mediaMeta = mediaType === "image"
      ? (asset.width && asset.height ? `${asset.width}×${asset.height}` : "图片")
      : (durationSeconds > 0 ? `${mediaType === "video" ? "视频" : "音频"} ${Math.round(durationSeconds)} 秒` : (mediaType === "video" ? "视频" : "音频"));
    small.textContent = `${mediaMeta} · ${asset.groupName || asset.categoryName || "未分组"}`;
    copy.append(strong, small);
    label.append(input, preview, copy);
    elements.assetList.append(label);
  }
}

function renderProject() {
  const project = state.project;
  const hasProject = Boolean(project?.id);
  for (const button of [
    elements.deleteProject,
    elements.submitStage,
    elements.approve,
    elements.reject,
    elements.runTool
  ]) {
    if (button) button.disabled = !state.available || !hasProject;
  }
  if (!hasProject) {
    elements.stageTimeline?.replaceChildren();
    if (elements.summary) elements.summary.textContent = "尚未选择视频项目";
    if (elements.detail) elements.detail.textContent = "创建项目或从漫剧工作流导入后，这里会展示检查点、审批、错误、成本、质检和报告。";
    return;
  }

  if (elements.summary) {
    elements.summary.textContent = `${project.title || project.name || project.id} · ${statusLabel(project.status)} · 修订 ${projectRevision(project)}`;
  }
  renderStageTimeline(project);
  syncStageSelectors(project);
  renderProjectDetail(project);
}

function renderStageTimeline(project) {
  if (!elements.stageTimeline) return;
  elements.stageTimeline.replaceChildren();
  for (const [stage, label] of Object.entries(VIDEO_STAGE_LABELS)) {
    const data = projectStage(project, stage);
    const item = document.createElement("article");
    item.className = `video-workflow-stage state-${safeCssToken(data?.status || "pending")}`;
    item.tabIndex = 0;
    item.setAttribute("role", "button");
    item.addEventListener("click", () => selectStage(stage));
    item.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectStage(stage);
      }
    });
    const index = document.createElement("span");
    index.textContent = String(Object.keys(VIDEO_STAGE_LABELS).indexOf(stage) + 1).padStart(2, "0");
    const copy = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = label;
    const small = document.createElement("small");
    small.textContent = statusLabel(data?.status || "pending");
    copy.append(strong, small);
    item.append(index, copy);
    if (data?.invalidReason || data?.rejectionComment) {
      const reason = document.createElement("p");
      reason.textContent = data.invalidReason || data.rejectionComment;
      item.append(reason);
    }
    elements.stageTimeline.append(item);
  }
}

function syncStageSelectors(project) {
  const current = nextActionStage(project);
  for (const select of [elements.stageSelect, elements.approvalStage]) {
    if (!select) continue;
    if ([...select.options].some((option) => option.value === current)) select.value = current;
  }
  updateStageEditor();
  showStageArtifact(current).catch(() => {});
}

function nextActionStage(project) {
  const stages = Array.isArray(project?.stages) ? project.stages : [];
  const next = stages.find((stage) => !["approved", "completed"].includes(String(stage.status)));
  return String(project.currentStage || project.nextStage || next?.id || "report");
}

function selectStage(stage) {
  if (elements.stageSelect && [...elements.stageSelect.options].some((option) => option.value === stage)) {
    elements.stageSelect.value = stage;
    updateStageEditor({ force: true }).catch((error) => {
      setStatus(`阶段产物读取失败：${error.message}`, true);
    });
  }
  if (elements.approvalStage && [...elements.approvalStage.options].some((option) => option.value === stage)) {
    elements.approvalStage.value = stage;
  }
  showStageArtifact(stage).catch((error) => {
    setStatus(`阶段产物读取失败：${error.message}`, true);
  });
}

async function stageArtifactContent(project, stageId) {
  const stage = projectStage(project, stageId);
  const artifactId = stage?.artifactId;
  if (!artifactId) return null;
  if (state.artifactCache.has(artifactId)) return state.artifactCache.get(artifactId);
  const response = await apiJson(
    `/api/video-workflows/artifacts?projectId=${encodeURIComponent(project.id)}&artifactId=${encodeURIComponent(artifactId)}`
  );
  const content = Object.hasOwn(response || {}, "content") ? response.content : null;
  state.artifactCache.set(artifactId, content);
  return content;
}

async function showStageArtifact(stageId) {
  const previewEpoch = ++state.previewEpoch;
  const project = state.project;
  if (!project?.id || !elements.detail) return;
  elements.detail.querySelector("[data-video-stage-preview]")?.remove();
  const stage = projectStage(project, stageId);
  if (!stage?.artifactId) return;
  const content = await stageArtifactContent(project, stageId);
  if (
    previewEpoch !== state.previewEpoch
    || state.project?.id !== project.id
    || projectRevision(state.project) !== projectRevision(project)
  ) {
    return;
  }
  const section = document.createElement("section");
  section.dataset.videoStagePreview = stageId;
  const heading = document.createElement("h3");
  heading.textContent = `${VIDEO_STAGE_LABELS[stageId] || stageId} · 当前产物`;
  const pre = document.createElement("pre");
  pre.textContent = content == null ? "当前产物不是可直接预览的JSON文件。" : JSON.stringify(content, null, 2);
  section.append(heading, pre);
  elements.detail.prepend(section);
}

function renderProjectDetail(project) {
  if (!elements.detail) return;
  elements.detail.replaceChildren();
  const sections = [
    ["成本", project.cost || project.costSummary || project.costs || { estimated: 0, actual: 0, currency: "CNY" }],
    ["错误", project.errors || project.lastError || []],
    ["质量检查", project.qualityReport || toolResult(project, "video_quality_check") || projectStage(project, "quality_check") || {}],
    ["制作报告", project.report || project.productionReport || toolResult(project, "report_generate") || projectStage(project, "report") || {}]
  ];
  for (const [title, value] of sections) {
    const section = document.createElement("section");
    const heading = document.createElement("h3");
    heading.textContent = title;
    const pre = document.createElement("pre");
    pre.textContent = JSON.stringify(value, null, 2);
    section.append(heading, pre);
    elements.detail.append(section);
  }
  const reportArtifact = findReportArtifact(project);
  const renderArtifact = projectStage(project, "render")?.artifactId || "";
  if (renderArtifact) {
    elements.detail.append(createArtifactLink(
      project.id,
      renderArtifact,
      "下载当前成片"
    ));
  }
  if (reportArtifact) {
    elements.detail.append(createArtifactLink(
      project.id,
      reportArtifact,
      "下载制作报告"
    ));
  }
}

function createArtifactLink(projectId, artifactId, label) {
  const link = document.createElement("a");
  link.className = "video-workflow-report-link";
  link.href = `/api/video-workflows/artifacts?projectId=${encodeURIComponent(projectId)}&artifactId=${encodeURIComponent(artifactId)}&download=1`;
  link.textContent = label;
  link.target = "_blank";
  link.rel = "noopener";
  return link;
}

function projectStage(project, stage) {
  const stages = project?.stages;
  if (Array.isArray(stages)) return stages.find((item) => item.id === stage || item.stage === stage) || null;
  return stages?.[stage] || null;
}

function artifactHash(project, stage) {
  const artifact = Array.isArray(project?.artifacts)
    ? project.artifacts.find((item) => item.id === stage?.artifactId && item.valid !== false)
    : null;
  return String(
    stage?.artifactSha256
    || stage?.artifact?.sha256
    || stage?.output?.sha256
    || stage?.sha256
    || artifact?.sha256
    || ""
  );
}

function findReportArtifact(project) {
  const report = projectStage(project, "report");
  return report?.artifact?.id || report?.artifactId || project?.reportArtifactId || "";
}

function toolResult(project, toolId) {
  return [...(Array.isArray(project?.toolCalls) ? project.toolCalls : [])]
    .reverse()
    .find((item) => item.toolId === toolId && item.status === "completed")
    ?.result || null;
}

function projectRevision(project) {
  return Math.max(0, Number(project?.revision) || 0);
}

function statusLabel(value) {
  const labels = {
    pending: "待执行",
    in_progress: "执行中",
    awaiting_human: "待审批",
    awaiting_approval: "待审批",
    approved: "已通过",
    completed: "已完成",
    rejected: "已驳回",
    failed: "失败",
    invalidated: "已失效",
    blocked: "已阻塞",
    ready: "可执行"
  };
  const key = String(value || "").toLowerCase();
  return labels[key] || String(value || "未知");
}

function safeCssToken(value) {
  return String(value || "pending").toLowerCase().replace(/[^a-z0-9_-]/g, "-");
}

function arrayFrom(value, key) {
  if (Array.isArray(value)) return value;
  return Array.isArray(value?.[key]) ? value[key] : [];
}

function requireService() {
  if (state.available) return true;
  setStatus("视频生产中枢暂不可用；请启动本地中枢后刷新。", true);
  return false;
}

function requireProject() {
  if (!requireService()) return null;
  if (state.project?.id) return state.project;
  setStatus("请先创建或选择一个视频项目。", true);
  return null;
}

async function withAction(button, pendingText, action) {
  const label = button?.textContent || "";
  if (button) {
    button.disabled = true;
    button.textContent = pendingText;
  }
  try {
    await action();
  } catch (error) {
    setStatus(error.message || "操作失败", true);
  } finally {
    if (button) {
      button.textContent = label;
      const projectRequired = ![
        elements.create,
        elements.importStory,
        elements.refresh
      ].includes(button);
      button.disabled = !state.available || (projectRequired && !state.project?.id);
    }
  }
}

function setStatus(message, isError = false) {
  if (!elements.status) return;
  elements.status.textContent = message;
  elements.status.classList.toggle("error", Boolean(isError));
}

async function apiJson(url, options = {}) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), Number(options.timeoutMs) || 30_000);
  try {
    const response = await fetch(url, {
      method: options.method || "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      headers: options.body ? { "Content-Type": "application/json" } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    const text = await response.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text || `HTTP ${response.status}` };
    }
    if (!response.ok) throw new Error(data.message || data.error || `HTTP ${response.status}`);
    return data;
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("视频工作流请求超时");
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

export {
  initVideoWorkflow,
  showVideoWorkflow
};
