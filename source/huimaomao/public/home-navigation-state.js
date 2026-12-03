const HOME_CONTEXT_ENDPOINTS = Object.freeze({
  skills: "/api/agent/skills",
  generationModels: "/api/ark/capabilities",
  assetProjects: "/api/asset-library/projects?scope=active",
  productionProjects: "/api/mandrama/projects?limit=100"
});

const IMAGE_RATIOS = Object.freeze(["1:1", "3:2", "2:3", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"]);
const BANANA_RATIOS = Object.freeze(["21:9", "16:9", "4:3", "3:2", "1:1", "9:16", "3:4", "2:3", "5:4", "4:5", "original"]);
const LEGACY_IMAGE_CAPABILITIES = Object.freeze({
  "gpt-image-2": Object.freeze({ resolutions: Object.freeze(["1K", "2K", "4K"]), ratios: Object.freeze([...IMAGE_RATIOS, "original"]), maxOutputs: 4 }),
  "nano-banana-pro-4k-vip": Object.freeze({ resolutions: Object.freeze(["1K", "2K", "4K"]), ratios: BANANA_RATIOS, maxOutputs: 4 }),
  "nano-banana-2-4k-cl": Object.freeze({ resolutions: Object.freeze(["1K", "2K", "4K"]), ratios: BANANA_RATIOS, maxOutputs: 4 }),
  "gemini-nano-banana-2.1": Object.freeze({ resolutions: Object.freeze(["1K", "2K", "4K"]), ratios: BANANA_RATIOS, maxOutputs: 4 }),
  "gemini-nano-banana-2.1-ext": Object.freeze({ resolutions: Object.freeze(["1K", "2K", "4K"]), ratios: BANANA_RATIOS, maxOutputs: 1 })
});

function asArray(payload, keys = []) {
  for (const key of keys) {
    if (Array.isArray(payload?.[key])) return payload[key];
    if (payload?.[key] && typeof payload[key] === "object") return Object.entries(payload[key]).map(([id, value]) => ({ id, ...value }));
  }
  return Array.isArray(payload) ? payload : [];
}

function itemLabel(item, fallback = "未命名") {
  return String(item?.label || item?.name || item?.title || item?.definition?.name || item?.skillKey || fallback);
}

function itemDescription(item) {
  return String(item?.description || item?.summary || item?.definition?.description || "");
}

function boundedInteger(value, minimum, maximum, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(minimum, Math.min(maximum, Math.round(number))) : fallback;
}

function normalizeGenerationCatalog(payload = {}, imageOptions = []) {
  const images = [];
  const videos = [];
  const seen = new Set();
  const append = (target, item, kind, available) => {
    const id = String(item?.id || item?.model || item?.value || "").trim();
    if (!id || seen.has(id)) return;
    const legacy = kind === "image" ? LEGACY_IMAGE_CAPABILITIES[id] : null;
    const resolutions = [...(item?.resolutions || legacy?.resolutions || [])];
    const ratios = [...(item?.ratios || legacy?.ratios || (kind === "image" ? IMAGE_RATIOS : []))];
    target.push({
      ...item,
      id,
      kind,
      label: itemLabel(item, id),
      available: available !== false && item?.available !== false && item?.enabled !== false,
      resolutions,
      ratios,
      maxOutputs: kind === "image" ? (item?.sequentialImages ? 4 : Number(item?.maxOutputs || legacy?.maxOutputs || 1)) : 1,
      webSearch: Boolean(item?.webSearch),
      intelligentDuration: kind === "video" && item?.intelligentDuration !== false,
      minDuration: kind === "video" ? Number(item?.minDuration || 4) : undefined,
      maxDuration: kind === "video" ? Number(item?.maxDuration || 15) : undefined,
      defaultDuration: kind === "video" ? Number(item?.defaultDuration || 5) : undefined,
      defaultResolution: String(item?.defaultResolution || (kind === "video" ? "720p" : resolutions[0] || ""))
    });
    seen.add(id);
  };
  for (const item of asArray(payload, ["imageModels", "images"])) append(images, item, "image", payload.imageEnabled !== false);
  for (const item of asArray(payload, ["videoModels", "videos"])) append(videos, item, "video", payload.videoEnabled !== false);
  for (const option of imageOptions) append(images, option, "image", true);
  return { auto: { id: "auto", modelId: "auto", kind: "auto", label: "智能匹配", available: true }, images, videos };
}

function constrainGenerationPreference(preference = {}, model = null) {
  if (!model || preference.kind === "auto" || preference.modelId === "auto") return { kind: "auto", modelId: "auto", label: "智能匹配" };
  if (model.kind === "video") {
    const resolutions = model.resolutions || [];
    const ratios = model.ratios || [];
    const fallbackResolution = resolutions.includes(model.defaultResolution) ? model.defaultResolution : resolutions[0] || "720p";
    const requestedDuration = Number(preference.duration);
    const duration = requestedDuration === -1 && model.intelligentDuration
      ? -1
      : boundedInteger(requestedDuration, model.minDuration || 4, model.maxDuration || 15, model.defaultDuration || 5);
    return {
      kind: "video", modelId: model.id, label: model.label, available: model.available !== false,
      ratio: ratios.includes(preference.ratio) ? preference.ratio : ratios[0] || "adaptive",
      resolution: resolutions.includes(preference.resolution) ? preference.resolution : fallbackResolution,
      duration
    };
  }
  const resolutions = model.resolutions || [];
  const ratios = model.ratios || IMAGE_RATIOS;
  const maxOutputs = Math.max(1, Number(model.maxOutputs || 1));
  return {
    kind: "image", modelId: model.id, label: model.label, available: model.available !== false,
    ratio: ratios.includes(preference.ratio) ? preference.ratio : (ratios.includes("1:1") ? "1:1" : ratios[0] || "1:1"),
    resolution: resolutions.includes(preference.resolution) ? preference.resolution : resolutions[0] || "1K",
    outputCount: boundedInteger(preference.outputCount, 1, maxOutputs, 1),
    webSearch: Boolean(model.webSearch && preference.webSearch)
  };
}

function serializeGenerationPreference(preference = {}) {
  if (preference.kind === "auto" || preference.modelId === "auto" || preference.available === false) return { kind: "auto", modelId: "auto" };
  const value = { kind: preference.kind, modelId: preference.modelId, ratio: preference.ratio, resolution: preference.resolution };
  if (preference.kind === "video") value.duration = preference.duration;
  if (preference.kind === "image" && Number(preference.outputCount) > 1) value.outputCount = Number(preference.outputCount);
  if (preference.kind === "image" && preference.webSearch === true) value.webSearch = true;
  return value;
}

async function requestJson(url) {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message || payload.error || `请求失败（${response.status}）`);
  return payload;
}

function element(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function initHomeCreationOrchestrator(options = {}) {
  const form = document.querySelector("#homeCreationForm");
  const prompt = document.querySelector("#homeCreationPrompt");
  const fileInput = document.querySelector("#homeCreationFile");
  const context = document.querySelector("#homeCreationContext");
  const menu = document.querySelector("#homeCreationContextMenu");
  const menuTitle = document.querySelector("#homeCreationContextMenuTitle");
  const menuBody = document.querySelector("#homeCreationContextMenuBody");
  const menuClose = document.querySelector("#homeCreationContextMenuClose");
  const status = document.querySelector("#homeCreationStatus");
  const recentProjects = document.querySelector("#homeRecentProjects");
  if (!form || !prompt || !context || !menu || !menuBody) return Object.freeze({ refresh: async () => {} });

  const buttons = {
    file: document.querySelector("#homeCreationFileButton"), asset: document.querySelector("#homeCreationAssetButton"),
    skill: document.querySelector("#homeCreationSkillButton"), generation: document.querySelector("#homeCreationGenerationModelButton"),
    project: document.querySelector("#homeCreationProjectButton")
  };
  const readImageModelOptions = () => [...(document.querySelector("#model")?.options || [])].map((option) => ({ id: option.value, label: option.textContent }));
  const state = {
    files: [], assets: [], skill: null, project: null, skills: [], assetProjects: [], productionProjects: [],
    generationPreference: { kind: "auto", modelId: "auto", label: "智能匹配" },
    generationCatalog: normalizeGenerationCatalog({}, readImageModelOptions())
  };

  function setStatus(message, isError = false) {
    if (!status) return;
    status.textContent = message;
    status.classList.toggle("error", Boolean(isError));
  }

  function positionMenu() {
    if (window.innerWidth <= 760) {
      for (const property of ["top", "left", "width", "max-height"]) menu.style.removeProperty(property);
      return;
    }
    const rect = form.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = window.visualViewport?.height || window.innerHeight;
    const width = Math.min(900, viewportWidth - 32);
    menu.style.left = `${Math.max(16, Math.min(rect.left, viewportWidth - width - 16))}px`;
    menu.style.top = "16px";
    menu.style.width = `${width}px`;
    menu.style.maxHeight = `${Math.max(280, viewportHeight - 32)}px`;
  }

  function closeMenu() { menu.hidden = true; menuBody.replaceChildren(); }
  function openMenu(title) { if (menuTitle) menuTitle.textContent = title; menu.hidden = false; positionMenu(); }

  function generationSummary(preference = state.generationPreference) {
    if (preference.kind === "auto") return "智能匹配";
    const parts = [preference.label, preference.ratio === "adaptive" ? "智能比例" : preference.ratio, preference.resolution];
    if (preference.kind === "video") parts.push(preference.duration === -1 ? "智能时长" : `${preference.duration}秒`);
    if (preference.kind === "image" && preference.outputCount > 1) parts.push(`${preference.outputCount}张`);
    const summary = parts.filter(Boolean).join(" · ");
    return preference.available === false ? `${summary}（当前不可用）` : summary;
  }

  function updateButtonLabels() {
    const generationText = buttons.generation?.querySelector("span:last-child");
    const projectText = buttons.project?.querySelector("span:last-child");
    if (generationText) generationText.textContent = generationSummary();
    if (projectText) projectText.textContent = state.project ? itemLabel(state.project) : "项目";
  }

  function renderContext() {
    context.replaceChildren();
    const entries = [
      ...state.files.map((file, index) => ({ type: "file", index, label: file.name || `图片 ${index + 1}` })),
      ...state.assets.map((asset, index) => ({ type: "asset", index, label: `@${itemLabel(asset, `素材 ${index + 1}`)}` })),
      ...(state.skill ? [{ type: "skill", label: `技能 · ${itemLabel(state.skill)}` }] : []),
      ...(state.generationPreference.kind !== "auto" ? [{ type: "generation", label: generationSummary() }] : []),
      ...(state.project ? [{ type: "project", label: `项目 · ${itemLabel(state.project)}` }] : [])
    ];
    for (const entry of entries) {
      const chip = element("span", "home-context-chip", entry.label);
      const remove = element("button", "", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", `移除${entry.label}`);
      remove.addEventListener("click", () => {
        if (entry.type === "file") state.files.splice(entry.index, 1);
        if (entry.type === "asset") state.assets.splice(entry.index, 1);
        if (entry.type === "skill") state.skill = null;
        if (entry.type === "generation") state.generationPreference = { kind: "auto", modelId: "auto", label: "智能匹配" };
        if (entry.type === "project") state.project = null;
        renderContext();
      });
      chip.append(remove);
      context.append(chip);
    }
    updateButtonLabels();
  }

  function chooseMenu(title, records, selectedId, onSelect, emptyText = "暂无可用选项") {
    menuBody.replaceChildren();
    if (!records.length) menuBody.append(element("p", "home-menu-empty", emptyText));
    for (const record of records) {
      const option = element("button", "home-menu-option");
      option.type = "button";
      option.classList.toggle("is-selected", record.id === selectedId);
      const copy = element("span");
      copy.append(element("strong", "", itemLabel(record)));
      const description = itemDescription(record);
      if (description) copy.append(element("small", "", description));
      option.append(copy);
      if (record.available === false) { option.disabled = true; option.append(element("em", "", "不可用")); }
      else if (record.id === selectedId) option.append(element("em", "", "已选择"));
      option.addEventListener("click", () => { onSelect(record); closeMenu(); renderContext(); });
      menuBody.append(option);
    }
    openMenu(title);
  }

  function modelForPreference() {
    const list = state.generationPreference.kind === "video" ? state.generationCatalog.videos : state.generationCatalog.images;
    return list.find((item) => item.id === state.generationPreference.modelId) || null;
  }

  function selectGenerationKind(kind) {
    if (kind === "auto") state.generationPreference = { kind: "auto", modelId: "auto", label: "智能匹配" };
    else {
      const list = kind === "video" ? state.generationCatalog.videos : state.generationCatalog.images;
      const model = list.find((item) => item.available !== false) || list[0];
      if (model) state.generationPreference = constrainGenerationPreference({ kind, modelId: model.id, duration: kind === "video" ? -1 : undefined }, model);
    }
    renderGenerationMenu();
    renderContext();
  }

  function optionButtons(values, selected, onSelect, labels = {}) {
    const group = element("div", "home-generation-options");
    for (const value of values) {
      const button = element("button", String(value) === String(selected) ? "is-selected" : "", labels[value] || value);
      button.type = "button";
      button.addEventListener("click", () => onSelect(value));
      group.append(button);
    }
    return group;
  }

  function parameterBlock(label, control) {
    const block = element("div", "home-generation-parameter");
    block.append(element("span", "", label), control);
    return block;
  }

  function updateGenerationField(field, value) {
    const model = modelForPreference();
    if (!model) return;
    state.generationPreference = constrainGenerationPreference({ ...state.generationPreference, [field]: value }, model);
    renderGenerationMenu();
    renderContext();
  }

  function renderGenerationParameters(model) {
    const parameters = element("section", "home-generation-parameters");
    parameters.append(element("p", "home-generation-section-title", "生成参数"));
    parameters.append(parameterBlock("画面比例", optionButtons(model.ratios, state.generationPreference.ratio, (value) => updateGenerationField("ratio", value), { adaptive: "智能", original: "保持原图" })));
    parameters.append(parameterBlock(model.kind === "video" ? "视频分辨率" : "图片分辨率", optionButtons(model.resolutions, state.generationPreference.resolution, (value) => updateGenerationField("resolution", value), { "4k": "4K" })));
    if (model.kind === "video") {
      const duration = element("div", "home-generation-duration");
      if (model.intelligentDuration) {
        const intelligent = element("button", state.generationPreference.duration === -1 ? "is-selected" : "", "智能时长");
        intelligent.type = "button";
        intelligent.addEventListener("click", () => updateGenerationField("duration", -1));
        duration.append(intelligent);
      }
      const select = element("select");
      select.setAttribute("aria-label", "自定义视频时长");
      for (let value = model.minDuration; value <= model.maxDuration; value += 1) select.append(new Option(`${value} 秒`, String(value)));
      select.value = state.generationPreference.duration === -1 ? String(model.defaultDuration) : String(state.generationPreference.duration);
      select.addEventListener("change", () => updateGenerationField("duration", Number(select.value)));
      duration.append(select);
      parameters.append(parameterBlock(`时长（${model.minDuration}-${model.maxDuration} 秒）`, duration));
    } else {
      if (model.maxOutputs > 1) {
        const counts = Array.from({ length: model.maxOutputs }, (_, index) => String(index + 1));
        parameters.append(parameterBlock("生成数量", optionButtons(counts, state.generationPreference.outputCount, (value) => updateGenerationField("outputCount", Number(value)), Object.fromEntries(counts.map((value) => [value, `${value}张`])))));
      }
      if (model.webSearch) {
        const toggle = element("label", "home-generation-switch");
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = state.generationPreference.webSearch === true;
        input.addEventListener("change", () => updateGenerationField("webSearch", input.checked));
        toggle.append(input, document.createTextNode("联网参考"));
        parameters.append(parameterBlock("增强能力", toggle));
      }
    }
    return parameters;
  }

  function renderGenerationMenu() {
    menuBody.replaceChildren();
    const panel = element("div", "home-generation-panel");
    const tabs = element("div", "home-generation-tabs");
    for (const [kind, label] of [["auto", "智能匹配"], ["image", "图片"], ["video", "视频"]]) {
      const tab = element("button", state.generationPreference.kind === kind ? "is-selected" : "", label);
      tab.type = "button";
      tab.addEventListener("click", () => selectGenerationKind(kind));
      tabs.append(tab);
    }
    panel.append(tabs);
    if (state.generationPreference.kind === "auto") {
      const automatic = element("div", "home-generation-auto");
      const copy = element("div");
      copy.append(element("strong", "", "由绘猫猫智能匹配"), element("p", "", "根据你的目标和参考素材选择当前可用的图片或视频服务；真正生成前仍会经过现有确认流程。"));
      automatic.append(copy);
      panel.append(automatic);
    } else {
      const config = element("div", "home-generation-config");
      const models = element("section", "home-generation-models");
      models.append(element("p", "home-generation-section-title", state.generationPreference.kind === "video" ? "视频模型" : "图片模型"));
      const list = state.generationPreference.kind === "video" ? state.generationCatalog.videos : state.generationCatalog.images;
      for (const model of list) {
        const button = element("button", `home-menu-option${model.id === state.generationPreference.modelId ? " is-selected" : ""}`);
        button.type = "button";
        button.disabled = model.available === false;
        const copy = element("span");
        copy.append(element("strong", "", model.label), element("small", "", model.resolutions.join(" / ") || "参数由服务决定"));
        button.append(copy);
        if (model.available === false) button.append(element("em", "", "不可用"));
        button.addEventListener("click", () => {
          state.generationPreference = constrainGenerationPreference({ kind: model.kind, modelId: model.id, duration: model.kind === "video" ? -1 : undefined }, model);
          renderGenerationMenu();
          renderContext();
        });
        models.append(button);
      }
      const model = modelForPreference();
      config.append(models, model ? renderGenerationParameters(model) : element("div", "home-generation-auto", "暂无可用模型"));
      panel.append(config);
    }
    menuBody.append(panel);
    openMenu("图片 / 视频生成设置");
    updateButtonLabels();
  }

  function acceptFiles(files) {
    const images = [...files].filter((file) => /^image\/(png|jpeg|webp)$/i.test(file?.type || ""));
    if (!images.length) return setStatus("请选择 PNG、JPG、JPEG 或 WebP 图片。", true);
    state.files = [...state.files, ...images].slice(0, 8);
    renderContext();
    setStatus(`已添加 ${state.files.length} 张图片；提交时会上传到所选项目。`);
  }

  async function openHomeAssetPicker() {
    if (typeof options.openAssetLibraryPicker !== "function") return setStatus("资产库选择器当前不可用。", true);
    const result = await options.openAssetLibraryPicker({ context: "image-studio", title: "@ 引用资产库", max: 8, existing: state.assets, allowedMediaTypes: ["image"] });
    const merged = result?.merged || result?.selected || result?.assets;
    if (Array.isArray(merged)) state.assets = merged.slice(0, 8);
    renderContext();
  }

  function renderRecentProjects() {
    if (!recentProjects) return;
    recentProjects.querySelectorAll(".home-project-card:not(.home-project-card-create)").forEach((node) => node.remove());
    for (const project of state.productionProjects.slice(0, 8)) {
      const card = element("button", "home-project-card");
      card.type = "button";
      card.innerHTML = `<span class="home-project-card-visual" aria-hidden="true"></span><strong></strong><small></small>`;
      card.querySelector("strong").textContent = itemLabel(project);
      card.querySelector("small").textContent = project.updatedAt ? new Date(project.updatedAt).toLocaleDateString("zh-CN") : "继续创作";
      card.addEventListener("click", () => options.switchView?.("mandramaView", { projectId: project.id }));
      recentProjects.append(card);
    }
  }

  async function refresh() {
    const settled = await Promise.allSettled(Object.entries(HOME_CONTEXT_ENDPOINTS).map(async ([key, endpoint]) => [key, await requestJson(endpoint)]));
    for (const result of settled) {
      if (result.status !== "fulfilled") continue;
      const [key, payload] = result.value;
      if (key === "skills") state.skills = asArray(payload, ["records"]).filter((item) => item.status === "active");
      if (key === "generationModels") state.generationCatalog = normalizeGenerationCatalog(payload, readImageModelOptions());
      if (key === "assetProjects") state.assetProjects = asArray(payload, ["projects"]).filter((item) => !item.legacy && !item.isDefault);
      if (key === "productionProjects") state.productionProjects = asArray(payload, ["projects"]);
    }
    renderRecentProjects();
    updateButtonLabels();
  }

  async function submit(event) {
    event.preventDefault();
    const goal = prompt.value.trim();
    if (!goal) { setStatus("先写下一个创作目标。", true); return prompt.focus(); }
    let uploadedAssets = [];
    if (state.files.length) {
      if (!state.project?.id) { setStatus("上传图片需要先选择一个项目。", true); return chooseMenu("选择项目", state.assetProjects, "", (record) => { state.project = record; }); }
      if (typeof options.uploadFilesToProject !== "function") return setStatus("图片上传服务当前不可用。", true);
      setStatus(`正在把 ${state.files.length} 张图片上传到项目…`);
      try { uploadedAssets = await options.uploadFilesToProject(state.files, { projectId: state.project.id }); }
      catch (error) { return setStatus(error?.message || "图片上传失败。", true); }
    }
    const assets = [...state.assets, ...uploadedAssets].filter((asset) => asset?.id).slice(0, 8);
    options.switchView?.("mandramaView", { projectConversation: true, projectId: state.project?.id || "" });
    const started = await options.getAgentController?.()?.start(goal, {
      projectId: state.project?.id || "", projectVersion: state.project?.updatedAt || state.project?.createdAt || "current",
      skillVersionId: state.skill?.id || "", attachmentAssets: assets, attachmentAssetIds: assets.map((asset) => asset.id),
      generationPreference: serializeGenerationPreference(state.generationPreference)
    });
    if (!started) return setStatus("项目对话尚未就绪，请稍后重试。", true);
    prompt.value = "";
    state.files = [];
    renderContext();
    setStatus("已进入项目对话。");
  }

  buttons.file?.addEventListener("click", () => fileInput?.click());
  fileInput?.addEventListener("change", () => { acceptFiles(fileInput.files || []); fileInput.value = ""; });
  buttons.asset?.addEventListener("click", () => void openHomeAssetPicker().catch((error) => setStatus(error.message, true)));
  buttons.skill?.addEventListener("click", () => chooseMenu("选择技能", [{ id: "", label: "不使用指定技能" }, ...state.skills], state.skill?.id || "", (record) => { state.skill = record.id ? record : null; }));
  buttons.generation?.addEventListener("click", renderGenerationMenu);
  buttons.project?.addEventListener("click", () => chooseMenu("选择项目", [{ id: "", label: "不关联项目" }, ...state.assetProjects], state.project?.id || "", (record) => { state.project = record.id ? record : null; }));
  menuClose?.addEventListener("click", closeMenu);
  form.addEventListener("submit", submit);
  form.addEventListener("dragover", (event) => { event.preventDefault(); form.classList.add("is-dragging"); });
  form.addEventListener("dragleave", () => form.classList.remove("is-dragging"));
  form.addEventListener("drop", (event) => { event.preventDefault(); form.classList.remove("is-dragging"); acceptFiles(event.dataTransfer?.files || []); });
  form.addEventListener("paste", (event) => { const files = [...(event.clipboardData?.files || [])]; if (files.length) { event.preventDefault(); acceptFiles(files); } });
  recentProjects?.querySelector(".home-project-card-create")?.addEventListener("click", (event) => { event.preventDefault(); options.switchView?.("mandramaView"); });
  window.addEventListener("resize", () => { if (!menu.hidden) positionMenu(); });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !menu.hidden) closeMenu(); });
  void refresh().catch(() => setStatus("部分创作选项暂时无法读取，仍可继续输入。", true));
  renderContext();
  return Object.freeze({ refresh, openHomeAssetPicker });
}

function normalizeRecentHomeViews(value, availableViews = [], limit = 4) {
  const available = new Set(availableViews);
  const source = Array.isArray(value) ? value : [];
  const normalized = [];
  for (const viewId of [...source, ...availableViews]) {
    if (!available.has(viewId) || normalized.includes(viewId)) continue;
    normalized.push(viewId);
    if (normalized.length >= limit) break;
  }
  return normalized;
}

function nextRecentHomeViews(current, viewId, availableViews = [], limit = 4) {
  return normalizeRecentHomeViews([viewId, ...(Array.isArray(current) ? current : [])], availableViews, limit);
}

export {
  HOME_CONTEXT_ENDPOINTS,
  constrainGenerationPreference,
  initHomeCreationOrchestrator,
  nextRecentHomeViews,
  normalizeGenerationCatalog,
  normalizeRecentHomeViews,
  serializeGenerationPreference
};
