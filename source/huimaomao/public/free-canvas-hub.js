const projectsPath = "/api/creative/projects";

export async function requestFreeCanvas(path, { method = "GET", body, signal } = {}) {
  const response = await fetch(path, {
    method, signal, credentials: "same-origin", cache: "no-store",
    ...(body === undefined ? {} : {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message || payload.error || payload.message
      || (response.status === 401 ? "请先登录绘猫猫。" : `画布请求失败（${response.status}）`));
    error.status = response.status;
    error.code = payload.error?.code || payload.code;
    throw error;
  }
  return payload;
}

export function scopedFreeCanvasRequest(teamId, request = requestFreeCanvas) {
  if (!teamId) return request;
  return (path, options) => {
    const [pathname, search] = path.split("?", 2);
    if (pathname !== projectsPath && !pathname.startsWith(`${projectsPath}/`)
      && pathname !== "/api/asset-library/projects") return request(path, options);
    const query = new URLSearchParams(search);
    query.set("teamId", teamId);
    return request(`${pathname}?${query}`, options);
  };
}

export function freeCanvasCanWrite(workspace, teamId) {
  return teamId
    ? workspace?.kind === "team" && workspace.teamId === teamId && workspace.canWrite === true
    : workspace?.kind !== "team" && workspace?.canWrite !== false;
}

export function freeCanvasHref(projectId = "", assetProjectId, teamId) {
  const query = new URLSearchParams({ view: "freeCanvasView" });
  if (projectId) query.set("projectId", projectId);
  if (assetProjectId) query.set("assetProjectId", assetProjectId);
  if (teamId) query.set("teamId", teamId);
  return `/?${query}`;
}

export function mergeCanvasEntries(canvases = [], projects = [], kind = "all") {
  const known = new Set(canvases.map(canvas => canvas.id));
  return [
    ...canvases.map(canvas => ({ ...canvas, kind: "canvas" })),
    ...projects.filter(project => !known.has(project.id) && !String(project.sourceRecordId || "").startsWith("creative:"))
      .map(project => ({ ...project, kind: "legacy" }))
  ].filter(item => kind === "all" || item.kind === kind)
    .sort((first, second) => String(second.updatedAt || "").localeCompare(String(first.updatedAt || "")));
}

export async function createFreeCanvas({
  launchId = crypto.randomUUID(), title, assetProjectId = null, source = { type: "blank" },
  attachmentAssetIds = []
} = {}, request = requestFreeCanvas) {
  const snapshot = await request(projectsPath, {
    method: "POST",
    body: { launchId, title, attachmentAssetIds, pixelCanvas: { assetProjectId, source } }
  });
  if (!snapshot.project?.id || !snapshot.pixelCanvas) throw new Error("服务器未返回可打开的画布。请从自由画布列表检查草稿。");
  return snapshot;
}

export async function getFreeCanvasUploadProject(request = requestFreeCanvas) {
  const { projectId } = await request("/api/creative/upload-project", { method: "POST", body: {} });
  if (!projectId) throw new Error("没有取得创作素材的保存位置。");
  return projectId;
}

const canvasTitleKey = projectId => `hmm-free-canvas-title:${projectId}`;

export function freeCanvasTitle(project) {
  try { return localStorage.getItem(canvasTitleKey(project.id)) || project.title || "未命名画布"; }
  catch { return project.title || "未命名画布"; }
}

export function saveFreeCanvasTitle(projectId, title) {
  localStorage.setItem(canvasTitleKey(projectId), title);
}

const highlights = [
  ["image", "自由生图", "请和我一起构思一张图片，先确认主体、画风和画幅。"],
  ["fusion", "多图融合", "请帮我融合多张图片。先请我提供参考图，再确认要保留的元素。"],
  ["retouch", "局部重绘", "请帮我局部重绘。先请我提供原图并描述要修改的区域。"],
  ["character", "角色设定", "请和我一起设计角色，先确认角色身份、造型和绘画风格。"],
  ["storyboard", "分镜排布", "请和我一起安排分镜，先确认故事素材和需要呈现的情节。"]
];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function link(text, href, className) {
  const node = element("a", className, text);
  node.href = href;
  return node;
}

function button(text, handler, className) {
  const node = element("button", className, text);
  node.type = "button";
  node.addEventListener("click", handler);
  return node;
}

function chooseCanvasDestination(project, request, signal, onSaved) {
  const dialog = element("dialog", "free-canvas-tool-dialog");
  const heading = element("h2", "", "画布归属");
  dialog.setAttribute("aria-label", heading.textContent);
  const status = element("p", "", "正在读取可用项目…");
  status.setAttribute("role", "status");
  const label = element("label", "", "资产库项目");
  const select = element("select");
  const current = project.pixelCanvas?.assetProjectId || "";
  label.append(select);
  select.disabled = true;
  const close = button("取消", () => dialog.close());
  const save = button("保存归属", async () => {
    select.disabled = save.disabled = true;
    status.textContent = "正在保存…";
    try {
      const projectPath = `${projectsPath}/${encodeURIComponent(project.id)}`;
      const { pixelCanvas } = await request(projectPath, { signal });
      if ((pixelCanvas.assetProjectId || "") !== current) throw new Error("画布归属已变化，请返回列表后重试。");
      await request(`${projectPath}/pixel-canvas`, { method: "PATCH", signal, body: {
        revision: pixelCanvas.revision, document: pixelCanvas.document, assetProjectId: select.value || null
      } });
      if (dialog.open) dialog.close();
      if (!signal.aborted) onSaved();
    } catch (error) {
      status.textContent = `归属保存失败。${error.message}`;
      select.disabled = save.disabled = false;
    }
  });
  save.disabled = true;
  select.addEventListener("change", () => { save.disabled = select.value === current; });
  const commands = element("div");
  commands.append(close, save);
  dialog.append(heading, label, status, commands);
  const closeOnNavigation = () => dialog.close();
  signal.addEventListener("abort", closeOnNavigation, { once: true });
  dialog.addEventListener("close", () => {
    signal.removeEventListener("abort", closeOnNavigation);
    dialog.remove();
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  void request("/api/asset-library/projects?scope=active", { signal }).then(({ projects }) => {
    if (!dialog.open) return;
    const choices = (projects || []).filter(item => item.id && !item.isDefault && !item.legacy);
    select.replaceChildren(new Option("未归档", ""), ...choices.map(item => new Option(item.name, item.id)));
    if (current && !choices.some(item => item.id === current)) select.append(new Option("当前归属项目", current));
    select.value = current;
    select.disabled = false;
    status.textContent = "更改归属只调整画布分组，已有素材保留在原项目。";
  }).catch(error => { if (dialog.open) status.textContent = `项目读取失败。${error.message}`; });
}

export function addAssetsToExistingFreeCanvas({ assetProjectId, teamId, loadAssets } = {}, request = requestFreeCanvas) {
  request = scopedFreeCanvasRequest(teamId, request);
  const dialog = element("dialog", "free-canvas-tool-dialog");
  const heading = element("h2", "", "加入已有画布");
  dialog.setAttribute("aria-label", heading.textContent);
  const status = element("p", "", "正在读取画布…");
  status.setAttribute("role", "status");
  const label = element("label", "", "选择画布");
  const select = element("select");
  label.append(select);
  select.disabled = true;
  let snapshot;
  const close = button("取消", () => dialog.close());
  const add = button("加入选定画布", async () => {
    if (!select.value || add.disabled) return;
    add.disabled = select.disabled = true;
    status.textContent = "正在保存素材图层…";
    try {
      const path = `${projectsPath}/${encodeURIComponent(select.value)}`;
      snapshot = await request(path);
      if (!freeCanvasCanWrite(snapshot.workspace, teamId)) throw new Error("你在此工作区仅可查看画布。");
      const canvas = snapshot.pixelCanvas;
      if (!canvas || (assetProjectId && canvas.assetProjectId !== assetProjectId)) {
        throw new Error("这个画布已移出当前项目，请重新选择画布。");
      }
      const assets = await loadAssets();
      if (!dialog.open) return;
      const known = new Set(canvas.document.layers.map(layer => layer.assetId).filter(Boolean));
      const additions = [];
      for (const asset of assets) {
        if (!asset?.id || known.has(asset.id)) continue;
        known.add(asset.id);
        const offset = canvas.document.layers.length + additions.length;
        const width = Number(asset.width) || 240;
        const height = Number(asset.height) || 240;
        const scale = Math.min(1, 240 / Math.max(width, height));
        additions.push({
          id: crypto.randomUUID(), type: "image", assetId: asset.id,
          name: String(asset.name || "参考图").slice(0, 200),
          x: 60 + (offset % 4) * 275, y: 60 + Math.floor(offset / 4) * 275,
          width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale))
        });
      }
      if (additions.length) snapshot = await request(`${path}/pixel-canvas`, { method: "PATCH", body: {
        revision: canvas.revision, document: { ...canvas.document, layers: [...canvas.document.layers, ...additions] }
      } });
      if (dialog.open) dialog.close("added");
    } catch (error) {
      status.textContent = `加入画布失败。${error.message}`;
      add.disabled = select.disabled = false;
    }
  });
  add.disabled = true;
  const commands = element("div");
  commands.append(close, add);
  dialog.append(heading, label, status, commands);
  const result = new Promise(resolve => {
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "added" ? snapshot : null);
    }, { once: true });
  });
  document.body.append(dialog);
  dialog.showModal();
  const query = new URLSearchParams({ surface: "pixel-canvas" });
  if (assetProjectId) query.set("assetProjectId", assetProjectId);
  void request(`${projectsPath}?${query}`).then(({ projects = [], workspace }) => {
    if (!dialog.open) return;
    if (!freeCanvasCanWrite(workspace, teamId)) {
      status.textContent = "你在此工作区仅可查看画布。";
      return;
    }
    const choices = projects.filter(item => item.pixelCanvas && (!assetProjectId || item.pixelCanvas.assetProjectId === assetProjectId));
    select.replaceChildren(...choices.map(item => new Option(item.title || "未命名画布", item.id)));
    add.disabled = select.disabled = !choices.length;
    status.textContent = choices.length ? "素材将添加为独立图层。" : "这里还没有可用的画布。";
  }).catch(error => { if (dialog.open) status.textContent = `画布读取失败。${error.message}`; });
  return result;
}

export function mountFreeCanvasHub(host, {
  request = requestFreeCanvas, onOpen, onOpenLegacy, onSpace, onAll, assetProjectId, assetProjectName, teamId
} = {}) {
  const requestAccount = request;
  request = scopedFreeCanvasRequest(teamId, request);
  const controller = new AbortController();
  const panel = element("div", "free-canvas-hub");
  const header = element("header", "free-canvas-hub-head");
  const title = element("h1", "", "用画布，绘出灵感");
  const commands = element("div", "free-canvas-hub-actions");
  const status = element("p", "free-canvas-hub-status", "正在读取画布…");
  status.setAttribute("role", "status");
  const list = element("ul", "free-canvas-hub-list");
  const filters = element("div", "free-canvas-hub-filters");
  const space = element("select");
  space.setAttribute("aria-label", "画布空间");
  space.append(new Option("个人", ""));
  if (teamId) space.append(new Option("当前团队", teamId));
  space.value = teamId || "";
  space.addEventListener("change", () => onSpace(space.value || undefined));
  const type = element("select");
  type.setAttribute("aria-label", "创作类型");
  type.append(new Option("全部", "all"), new Option("画布", "canvas"), new Option("历史项目", "legacy"));
  if (assetProjectId) type.value = "canvas";
  type.hidden = Boolean(assetProjectId);
  type.addEventListener("change", () => renderList());
  const search = element("input");
  search.type = "search";
  search.placeholder = "搜索画布名称…";
  search.setAttribute("aria-label", "搜索画布");
  search.addEventListener("input", () => renderList());
  filters.append(space, type, search);
  let launchId;
  let openedSnapshot;
  let busy = false;
  let canWrite = !teamId;
  const hero = element("div", "free-canvas-hub-hero");
  const createLabel = element("span", "", "新建画布");
  const create = button("", () => void launch(), "free-canvas-hub-primary");
  const plus = element("span", "free-canvas-hub-plus", "+");
  plus.setAttribute("aria-hidden", "true");
  create.append(plus, createLabel);
  const composer = element("form", "free-canvas-hub-composer");
  const prompt = element("input");
  prompt.type = "text";
  prompt.maxLength = 5000;
  prompt.placeholder = "输入想法，或上传图片 / 参考素材，@ 添加主体，和 Agent 一起创作";
  prompt.setAttribute("aria-label", "创作想法");
  const send = button("↑", () => {}, "free-canvas-hub-send");
  send.type = "submit";
  send.setAttribute("aria-label", "发送给 Agent");
  const attach = button("+", () => fileInput.click(), "free-canvas-hub-attach");
  attach.setAttribute("aria-label", "上传参考图");
  const fileInput = element("input");
  fileInput.type = "file";
  fileInput.accept = "image/*";
  fileInput.multiple = true;
  fileInput.hidden = true;
  const fileNames = element("span", "free-canvas-hub-file");
  fileInput.addEventListener("change", () => {
    fileNames.textContent = fileInput.files.length ? `${fileInput.files.length} 张参考图` : "";
  });
  composer.append(attach, fileInput, prompt, fileNames, send);
  composer.addEventListener("submit", event => {
    event.preventDefault();
    const files = [...fileInput.files];
    const goal = prompt.value.trim() || (files.length ? "请参考这些图片，和我一起创作。" : "");
    if (goal) void launch(goal, files);
    else prompt.focus();
  });
  const features = element("section", "free-canvas-hub-features");
  const featureList = element("div", "free-canvas-hub-feature-list");
  const featureButtons = highlights.map(([kind, label, goal]) => {
    const tile = button("", () => void launch(goal), "free-canvas-hub-feature");
    const art = element("span", `free-canvas-hub-art is-${kind}`);
    art.setAttribute("aria-hidden", "true");
    art.append(element("i"), element("i"), element("i"));
    tile.append(art, element("strong", "", label), element("span", "free-canvas-hub-arrow", "↗"));
    return tile;
  });
  featureList.append(...featureButtons);
  features.append(element("h2", "", "亮点功能"), featureList);

  function updateLaunchControls() {
    create.hidden = composer.hidden = features.hidden = !canWrite;
    for (const control of [create, attach, send, prompt, ...featureButtons]) control.disabled = busy || !canWrite;
    createLabel.textContent = busy ? "正在打开…" : "新建画布";
  }

  async function launch(goal = "", files = []) {
    if (busy || !canWrite) return;
    busy = true;
    updateLaunchControls();
    try {
      launchId ||= crypto.randomUUID();
      const input = assetProjectId ? {
        assetProjectId, title: assetProjectName ? `${assetProjectName.slice(0, 105)} · 自由画布` : "未命名画布",
        source: { type: "asset_project", id: assetProjectId, title: assetProjectName }
      } : {};
      openedSnapshot ||= await createFreeCanvas({ ...input, launchId }, request);
      if (!controller.signal.aborted) await onOpen(openedSnapshot.project.id, openedSnapshot, { goal, files });
    } catch (error) {
      if (!controller.signal.aborted) {
        launchStatus.textContent = `新建画布失败。${error.message}`;
        launchStatus.classList.add("is-error");
      }
    } finally {
      busy = false;
      updateLaunchControls();
    }
  }

  if (assetProjectId) commands.append(button(teamId ? "团队全部画布" : "全部画布", onAll));
  else if (!teamId) commands.append(link("浏览灵感库", "/inspiration-archive.html"));
  const launchStatus = element("p", "free-canvas-hub-status");
  launchStatus.setAttribute("role", "status");
  hero.append(title, create, composer, launchStatus);
  header.append(commands, hero);
  const recent = element("section", "free-canvas-hub-recent");
  const recentHead = element("div", "free-canvas-hub-recent-head");
  recentHead.append(element("h2", "", "最近画布"), filters);
  recent.append(recentHead, status, list);
  panel.append(header, features, recent);
  updateLaunchControls();
  host.replaceChildren(panel);

  let canvases = [], legacyProjects = [], listReady = false;
  function renderList() {
    if (!listReady) return;
      const queryText = search.value.trim().toLowerCase();
      const items = mergeCanvasEntries(canvases, legacyProjects, type.value).filter(project => {
        if (!queryText) return true;
        return (project.kind === "legacy" ? project.title || "" : freeCanvasTitle(project)).toLowerCase().includes(queryText);
      });
      const rows = items.map(project => {
        const row = element("li");
        const legacy = project.kind === "legacy";
        const href = legacy ? `/?${new URLSearchParams({ view: "mandramaView", projectId: project.id })}`
          : freeCanvasHref(project.id, assetProjectId, teamId);
        const open = link("", href, "free-canvas-hub-open");
        const cover = element("div", "free-canvas-hub-cover");
        const firstImage = !legacy ? project.pixelCanvas?.document?.layers?.find(layer => layer.type === "image" && layer.assetId && !layer.hidden) : null;
        if (firstImage) {
          const thumb = element("img");
          thumb.alt = "";
          thumb.loading = "lazy";
          thumb.src = `/api/asset-library/media?id=${encodeURIComponent(firstImage.assetId)}&variant=thumb&delivery=canvas`;
          cover.append(thumb);
        } else {
          open.classList.add("is-empty");
          const mark = element("span", "free-canvas-hub-empty-mark");
          mark.setAttribute("aria-hidden", "true");
          cover.append(mark);
        }
        const name = element("strong", "", legacy ? project.title || "未命名项目" : freeCanvasTitle(project));
        const metadata = element("span", "free-canvas-hub-meta");
        if (legacy) metadata.append(element("span", "", "历史项目"));
        const date = new Date(project.updatedAt);
        if (project.updatedAt && Number.isFinite(date.getTime())) {
          const timestamp = element("time", "", window.HmmI18n?.date(date) || date.toLocaleDateString());
          timestamp.dateTime = date.toISOString();
          metadata.append(timestamp);
        }
        open.addEventListener("click", event => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          if (legacy) onOpenLegacy(project.id);
          else onOpen(project.id);
        });
        open.append(cover, name, metadata);
        row.append(open);
        if (canWrite && !legacy) {
          row.append(button(project.pixelCanvas.assetProjectId ? "更改归属" : "归入项目",
            () => chooseCanvasDestination(project, request, controller.signal, refresh), "free-canvas-hub-assign"));
        }
        return row;
      });
      list.replaceChildren(...rows);
      status.textContent = items.length ? (canWrite ? "" : "只读") : type.value === "legacy" ? "这里还没有历史项目。" : assetProjectId
        ? "这个项目还没有画布。"
        : canWrite ? "还没有画布。新建一个草稿即可开始。" : "还没有画布。";
  }
  const refresh = async () => {
    listReady = false;
    status.textContent = "正在读取画布…";
    status.classList.remove("is-error");
    try {
      const signal = controller.signal;
      const query = new URLSearchParams({ surface: "pixel-canvas" });
      if (assetProjectId) query.set("assetProjectId", assetProjectId);
      const [{ projects, workspace }, history] = await Promise.all([
        request(`${projectsPath}?${query}`, { signal }),
        assetProjectId ? {} : requestAccount(teamId ? `/api/teams/${encodeURIComponent(teamId)}/projects` : "/api/mandrama/projects?limit=200", { signal })
          .catch(error => ({ error }))
      ]);
      if (signal.aborted) return;
      if (teamId && (workspace?.kind !== "team" || workspace.teamId !== teamId)) throw new Error("未取得此团队的画布工作区。");
      canWrite = freeCanvasCanWrite(workspace, teamId);
      updateLaunchControls();
      canvases = projects.filter(project => project.pixelCanvas && (!assetProjectId || project.pixelCanvas.assetProjectId === assetProjectId));
      legacyProjects = history.projects || [];
      listReady = true;
      renderList();
      if (history.error) {
        status.textContent = "历史项目暂时无法读取。";
        status.append(button("重试", refresh));
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      status.classList.add("is-error");
      status.textContent = `画布列表加载失败。${error.message} `;
      status.append(button("重试", refresh));
    }
  };
  void requestAccount("/api/teams", { signal: controller.signal }).then(({ teams = [] }) => {
    if (controller.signal.aborted) return;
    const active = teams.filter(team => team.id && team.status !== "archived" && !team.archivedAt);
    const choices = active.map(team => new Option(`团队 · ${team.name}`, team.id));
    if (teamId && !active.some(team => team.id === teamId)) choices.push(new Option("当前团队", teamId));
    space.replaceChildren(new Option("个人", ""), ...choices);
    space.value = teamId || "";
  }).catch(() => { if (!controller.signal.aborted) space.title = "团队列表暂时无法读取"; });
  void refresh();
  return { destroy() { controller.abort(); } };
}
