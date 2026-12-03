(() => {
  "use strict";

  const viewMeta = Object.freeze({
    overview: ["PROJECT WORKSPACE", "项目工作台", "聚合待办、当前迭代和项目进展"],
    requirements: ["REQUIREMENT POOL", "需求池", "统一录入需求，并用 AI 拆分为美术、程序、TA 工作项"],
    schedule: ["ITERATIONS", "迭代", "设置迭代目标、排期和跨专业依赖"],
    "work-items": ["WORK ITEMS", "工作项", "分配任务、更新状态并记录协作过程"],
    quality: ["QUALITY", "质量", "测试用例、缺陷回归和人工验收统一闭环"],
    reports: ["PROJECT REPORTS", "报表", "查看项目进度、状态分布、专业负载和迭代趋势"],
    memory: ["KNOWLEDGE BASE", "知识库", "沉淀可追溯的标准、经验、偏好与操作审计"],
    settings: ["PROJECT SETTINGS", "项目设置", "维护项目、协作者、成员和权限"],
    board: ["ITERATION BOARD", "迭代看板", "按当前迭代查看任务流转"],
    gantt: ["ITERATION GANTT", "迭代甘特图", "按当前迭代查看排期和依赖"],
  });

  const state = {
    bootstrap: null,
    userId: null,
    projectId: null,
    iterationId: null,
    scope: "project",
    workItems: [],
    tests: [],
    approvals: [],
    memories: [],
    audit: [],
    breakdown: null,
    selectedWorkItemId: null,
    workspace: null,
    report: null,
    reportDays: 30,
  };
  let currentPlatformView = "overview";
  let loadGeneration = 0;

  const byId = (id) => document.getElementById(id);
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>'"]/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
  })[char]);

  async function api(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      headers: { "Content-Type": "application/json; charset=utf-8", ...(options.headers || {}) },
    });
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
      throw new Error(`接口返回了非 JSON 响应：${response.status}`);
    }
    const data = await response.json();
    if (!response.ok || data.ok === false) throw new Error(data.error || `请求失败：${response.status}`);
    return data;
  }

  function post(path, payload) {
    return api(path, { method: "POST", body: JSON.stringify(payload) });
  }

  function showPlatformMessage(message, type = "info") {
    const target = byId("uiMessage");
    if (!target) return;
    target.hidden = false;
    target.className = `ui-message global-message ${type}`;
    target.textContent = message;
  }

  function setBusy(button, busy, label = "处理中…") {
    if (!button) return;
    if (busy) {
      button.dataset.originalText = button.textContent;
      button.textContent = label;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
    } else {
      button.textContent = button.dataset.originalText || button.textContent;
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  }

  function syncPlatformControls(viewName) {
    document.querySelectorAll("[data-project-view]").forEach((control) => {
      const belongsToTopNavigation = Boolean(control.closest(".tapd-top-navigation"));
      const isSettingsEntry = control.id === "sidebarSettingsLink";
      const active = belongsToTopNavigation
        ? (state.scope === "project"
            ? control.dataset.projectView === viewName
            : control.dataset.projectView === "schedule")
        : isSettingsEntry && state.scope === "project" && viewName === "settings";
      if (active) control.setAttribute("aria-current", "page");
      else control.removeAttribute("aria-current");
    });
    document.querySelectorAll("[data-iteration-view]").forEach((control) => {
      control.classList.toggle("active", state.scope === "iteration" && control.dataset.iterationView === viewName);
    });
  }

  function hashForView(viewName) {
    const safeView = viewName === "decompose" ? "requirements" : viewName;
    return `#project/${state.projectId || 0}/${Object.hasOwn(viewMeta, safeView) ? safeView : "overview"}`;
  }

  function hashForIterationView(viewName) {
    const safeView = Object.hasOwn(viewMeta, viewName) ? viewName : "overview";
    return `#project/${state.projectId || 0}/iteration/${state.iterationId || 0}/${safeView}`;
  }

  function selectedIteration() {
    const data = state.bootstrap;
    if (!data) return null;
    return data.iterations.find((iteration) => Number(iteration.id) === Number(state.iterationId))
      || data.currentIteration
      || null;
  }

  function iterationWorkItems() {
    if (!state.iterationId) return [];
    return state.workItems.filter((item) => Number(item.iterationId) === Number(state.iterationId));
  }

  function scopedWorkItems() {
    return state.scope === "iteration" ? iterationWorkItems() : state.workItems;
  }

  function setPlatformView(viewName, options = {}) {
    const alias = viewName === "decompose" || viewName === "approval" ? (viewName === "approval" ? "quality" : "requirements") : viewName;
    const safeView = Object.hasOwn(viewMeta, alias) ? alias : "overview";
    const panelView = safeView === "board" ? "work-items" : safeView === "gantt" ? "schedule" : safeView;
    const requestedScope = options.scope || state.scope;
    state.scope = requestedScope === "iteration" && state.iterationId ? "iteration" : "project";
    byId("dashboardView").dataset.navigationScope = state.scope;
    currentPlatformView = safeView;
    document.querySelectorAll("[data-platform-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.platformPanel !== panelView;
    });
    syncPlatformControls(safeView);
    const [eyebrow, title, description] = viewMeta[safeView];
    const iterationTitles = {
      overview: "迭代概览",
      requirements: "迭代需求",
      "work-items": "迭代任务",
      quality: "迭代质量",
      board: "迭代看板",
      gantt: "迭代甘特图",
      schedule: "迭代排期",
    };
    byId("platformEyebrow").textContent = eyebrow;
    byId("dashboardTitle").textContent = state.scope === "iteration" ? iterationTitles[safeView] || title : title;
    byId("platformDescription").textContent = description;
    byId("dashboardRefreshBtn").hidden = state.scope === "iteration" || panelView !== "overview";
    const primaryButton = byId("dashboardImportBtn");
    primaryButton.hidden = panelView === "requirements" || panelView === "settings";
    primaryButton.textContent = "新建需求";
    renderTapdChrome();

    const targetHash = state.scope === "iteration" ? hashForIterationView(safeView) : hashForView(safeView);
    if (options.updateHash !== false && window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    window.setTimeout(() => syncPlatformControls(safeView), 0);
    if (options.focusHeading !== false) byId("dashboardTitle").focus?.({ preventScroll: true });
    if (!options.keepScroll) window.scrollTo({ top: 0, behavior: options.instant ? "auto" : "smooth" });
    if (panelView === "overview") renderOverview();
    if (panelView === "work-items") renderWorkItems();
    if (panelView === "schedule") renderSchedule();
    if (panelView === "requirements") renderRequirements();
    if (panelView === "quality") {
      renderQuality();
      renderApprovals();
    }
    if (panelView === "reports") void loadReport(state.reportDays);
    if (panelView === "memory") {
      renderMemory();
      renderAudit();
    }
  }

  function optionMarkup(values, selectedValue, labelKey = "name") {
    return values.map((value) => {
      const selected = String(value.id) === String(selectedValue) ? " selected" : "";
      return `<option value="${value.id}"${selected}>${escapeHtml(value[labelKey])}</option>`;
    }).join("");
  }

  function renderContext() {
    const data = state.bootstrap;
    if (!data) return;
    byId("platformUserSelect").innerHTML = optionMarkup(data.members, state.userId);
    byId("platformRoleBadge").textContent = data.permissions.role;
    byId("sidebarProjectCount").textContent = String(data.projects.length);
    byId("sidebarProjectList").innerHTML = data.projects.map((project) => {
      const current = Number(project.id) === Number(data.currentProject.id);
      return `
        <a class="sidebar-project-item${current ? " current" : ""}" href="#project/${project.id}/overview" data-sidebar-project="${project.id}"${current ? ' aria-current="page"' : ""}>
          <span class="sidebar-project-mark" aria-hidden="true">${escapeHtml(project.name.slice(0, 1))}</span>
          <span class="sidebar-project-copy"><strong>${escapeHtml(project.name)}</strong><small>${escapeHtml(project.status || "未设置状态")}</small></span>
          <span class="sidebar-project-arrow" aria-hidden="true">›</span>
        </a>`;
    }).join("");
    byId("sidebarSettingsLink").setAttribute("href", hashForView("settings"));
    document.querySelectorAll("[data-project-view]").forEach((control) => {
      control.setAttribute("href", hashForView(control.dataset.projectView));
    });
    document.querySelectorAll("[data-platform-view]").forEach((control) => {
      const href = state.scope === "iteration"
        ? hashForIterationView(control.dataset.platformView)
        : hashForView(control.dataset.platformView);
      control.setAttribute("href", href);
    });
    document.querySelectorAll("[data-iteration-view]").forEach((control) => {
      control.setAttribute("href", hashForIterationView(control.dataset.iterationView));
    });
    byId("platformProjectName").textContent = data.currentProject.name;
    byId("platformProjectDescription").textContent = data.currentProject.description || "暂无项目说明";
    const iteration = data.currentIteration;
    byId("platformIterationName").textContent = iteration?.name || "暂无迭代";
    byId("platformIterationRange").textContent = iteration ? `${iteration.startDate} — ${iteration.endDate}` : "--";
    byId("platformDisciplines").textContent = [...new Set(data.members.map((member) => member.discipline))].join(" · ");
    document.querySelectorAll("form button[type='submit']").forEach((button) => {
      if (!data.permissions.canWrite && !button.closest("#projectCreateForm")) button.disabled = true;
    });
    renderTapdChrome();
  }

  function renderTapdChrome() {
    const data = state.bootstrap;
    if (!data) return;
    const allItems = state.workItems || [];
    const items = state.scope === "iteration" ? iterationWorkItems() : allItems;
    const completedStatuses = new Set(["已完成", "已关闭"]);
    const completed = items.filter((item) => completedStatuses.has(item.status)).length;
    const progress = items.length ? Math.round(completed * 100 / items.length) : 0;
    const requirements = items.filter((item) => item.kind === "需求").length;
    const tasks = items.filter((item) => ["任务", "子任务"].includes(item.kind)).length;
    const defects = items.filter((item) => item.kind === "缺陷" && !completedStatuses.has(item.status)).length;
    const currentIteration = selectedIteration();

    byId("tapdTopProjectName").textContent = data.currentProject.name;
    const iterationScope = state.scope === "iteration";
    byId("tapdProjectHeaderName").textContent = iterationScope
      ? (currentIteration?.name || "尚未选择迭代")
      : data.currentProject.name;
    byId("tapdProjectStatus").textContent = iterationScope
      ? (currentIteration?.status || "未设置状态")
      : data.currentProject.status;
    byId("tapdProjectRange").textContent = iterationScope
      ? (currentIteration ? `${currentIteration.startDate} ～ ${currentIteration.endDate}` : "暂无迭代")
      : `项目级页面 · ${data.iterations.length} 个迭代`;
    byId("tapdIterationTabsName").textContent = currentIteration?.name || "尚未选择迭代";
    byId("tapdProjectProgressText").textContent = `${progress}%`;
    byId("tapdProjectProgress").style.width = `${progress}%`;
    byId("tapdProjectCount").textContent = `数量 ${completed}/${items.length}`;
    byId("tapdRequirementCount").textContent = requirements;
    byId("tapdTaskCount").textContent = tasks;
    byId("tapdDefectCount").textContent = defects;

    byId("tapdIterationList").innerHTML = data.iterations.map((iteration) => {
      const iterationItems = allItems.filter((item) => item.iterationId === iteration.id);
      const iterationCompleted = iterationItems.filter((item) => completedStatuses.has(item.status)).length;
      const iterationProgress = iterationItems.length ? Math.round(iterationCompleted * 100 / iterationItems.length) : 0;
      return `<button class="tapd-iteration-card ${iteration.id === state.iterationId ? "active" : ""}" type="button" data-tapd-iteration="${iteration.id}"><strong>${escapeHtml(iteration.name)}</strong><small>⌁ develop · ${escapeHtml(iteration.startDate)} ～ ${escapeHtml(iteration.endDate)}</small><div class="tapd-iteration-progress"><span style="width:${iterationProgress}%"></span></div><small>${iterationProgress}%　数量 ${iterationCompleted}/${iterationItems.length}</small></button>`;
    }).join("") || '<div class="planned-empty compact"><span>⌁</span><p>暂无迭代</p></div>';
  }

  function renderOverview() {
    const data = state.bootstrap;
    if (!data) return;
    const scopedItems = scopedWorkItems();
    const scopedItemIds = new Set(scopedItems.map((item) => Number(item.id)));
    const completedStatuses = new Set(["已完成", "已关闭"]);
    const summary = data.overview.summary;
    const labels = state.scope === "iteration" ? [
      ["迭代工作项", scopedItems.length],
      ["已完成", scopedItems.filter((item) => completedStatuses.has(item.status)).length],
      ["待审核", scopedItems.filter((item) => ["待确认", "待验收", "已驳回"].includes(item.status)).length],
      ["开放缺陷", scopedItems.filter((item) => item.kind === "缺陷" && !completedStatuses.has(item.status)).length],
      ["测试用例", state.tests.filter((test) => scopedItemIds.has(Number(test.workItemId))).length],
      ["项目成员", summary.memberCount],
    ] : [
      ["项目工作项", summary.workItemCount], ["已完成", summary.completedCount],
      ["待审核", summary.pendingReviewCount], ["开放缺陷", summary.openDefectCount],
      ["测试用例", summary.testCaseCount], ["知识沉淀", summary.memoryCount],
      ["项目成员", summary.memberCount],
    ];
    byId("platformOperationalSummary").innerHTML = labels.map(([label, value]) =>
      `<article><strong>${value}</strong><span>${label}</span></article>`).join("");
    byId("platformMemberCount").textContent = `${data.members.length} 人`;
    byId("platformMemberList").innerHTML = data.members.map((member) => `
      <article><span class="member-avatar">${escapeHtml(member.name.slice(0, 1))}</span><div><strong>${escapeHtml(member.name)}</strong><small>${escapeHtml(member.department)} · ${escapeHtml(member.discipline)}</small></div><span class="status-chip">${escapeHtml(member.projectRole)}</span></article>
    `).join("");
    const memberIds = new Set(data.members.map((member) => member.id));
    const candidates = data.users.filter((user) => !memberIds.has(user.id));
    byId("memberUserSelect").innerHTML = candidates.length
      ? optionMarkup(candidates, candidates[0]?.id)
      : '<option value="">所有协作者都已加入</option>';
    const iteration = selectedIteration();
    const iterationItems = iterationWorkItems();
    const completed = iterationItems.filter((item) => ["已完成", "已关闭"].includes(item.status)).length;
    const openDefects = iterationItems.filter((item) => item.kind === "缺陷" && !["已完成", "已关闭"].includes(item.status)).length;
    const completion = iterationItems.length ? Math.round((completed / iterationItems.length) * 100) : 0;
    byId("overviewIterationName").textContent = iteration?.name || "暂无迭代";
    byId("overviewIterationRange").textContent = iteration ? `${iteration.startDate} — ${iteration.endDate}` : "—";
    byId("overviewIterationStatus").textContent = iteration?.status || "未创建";
    byId("overviewIterationCompletion").textContent = `${completion}%`;
    byId("overviewIterationProgress").style.width = `${completion}%`;
    byId("overviewIterationWorkCount").textContent = iterationItems.length;
    byId("overviewIterationDoneCount").textContent = completed;
    byId("overviewIterationDefectCount").textContent = openDefects;
    byId("projectHeroKicker").textContent = state.scope === "iteration" ? "CURRENT ITERATION" : "PROJECT OVERVIEW";
    byId("platformProjectName").textContent = state.scope === "iteration"
      ? (iteration?.name || "尚未选择迭代")
      : data.currentProject.name;
    byId("platformProjectDescription").textContent = state.scope === "iteration"
      ? (iteration?.goal || "查看当前迭代的需求、任务、缺陷和进度")
      : (data.currentProject.description || "暂无项目说明");
    byId("legacyDemandInsights").hidden = state.scope === "iteration";
    const myItems = scopedItems.filter((item) =>
      item.assignee?.id === state.userId && !["已完成", "已关闭"].includes(item.status));
    byId("myWorkCount").textContent = `${myItems.length} 项`;
    byId("myWorkList").innerHTML = myItems.length ? myItems.slice(0, 6).map((item) => `
      <article><span class="discipline-badge ${disciplineClass(item.discipline)}">${escapeHtml(item.discipline)}</span><div><strong>#${item.id} ${escapeHtml(item.title)}</strong><small>${escapeHtml(item.kind)} · ${escapeHtml(item.status)} · ${escapeHtml(item.priority)}</small></div></article>
    `).join("") : '<div class="planned-empty compact"><span>✓</span><p>当前没有分配给你的待办</p></div>';
    renderTapdChrome();
  }

  function renderRequirements() {
    const target = byId("requirementsList");
    if (!target) return;
    const requirements = scopedWorkItems().filter((item) => item.kind === "需求");
    byId("requirementsCount").textContent = `${requirements.length} 条`;
    target.innerHTML = requirements.length ? requirements.map((item) => `
      <article class="requirement-entry"><div><span class="work-id">REQ-${item.id}</span><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.status)} · ${escapeHtml(item.priority)} · ${escapeHtml(item.source)}</small></div><button class="button secondary" type="button" data-open-work-item="${item.id}">查看工作项</button></article>
    `).join("") : '<div class="planned-empty compact"><span>◆</span><p>暂无项目需求，可在下方录入并进行 AI 智能拆分</p></div>';
  }

  function renderWorkspace() {
    const data = state.workspace;
    if (!data) return;
    const summaryRows = [
      ["项目总数", data.summary.projectCount, "全部可访问项目"],
      ["进行中项目", data.summary.activeProjectCount, "当前活跃项目"],
      ["工作项", data.summary.workItemCount, "跨项目工作项"],
      ["整体完成率", `${data.summary.completionRate}%`, `${data.summary.completedCount} 项已完成`],
      ["开放缺陷", data.summary.openDefectCount, "仍需处理的缺陷"],
    ];
    byId("workspaceSummary").innerHTML = summaryRows.map(([label, value, detail]) => `
      <article><span>${label}</span><strong>${value}</strong><small>${detail}</small></article>`).join("");
    byId("workspaceProjectCount").textContent = `${data.projects.length} 个项目`;
    byId("workspaceProjectGrid").innerHTML = data.projects.length ? data.projects.map((project) => `
      <article class="workspace-project-card" data-project-card="${project.id}">
        <div class="project-card-head"><span class="project-card-mark">${escapeHtml(project.name.slice(0, 1))}</span><span class="status-chip ${project.status === "进行中" ? "active" : ""}">${escapeHtml(project.status)}</span></div>
        <div><h3>${escapeHtml(project.name)}</h3><p>${escapeHtml(project.description || "暂无项目说明")}</p></div>
        <div class="project-progress-meta"><span>项目进度</span><strong>${project.progress}%</strong></div>
        <div class="project-progress"><span style="width:${project.progress}%"></span></div>
        <ul><li><span>需求</span><strong>${project.summary.requirementCount}</strong></li><li><span>工作项</span><strong>${project.summary.workItemCount}</strong></li><li><span>开放缺陷</span><strong>${project.summary.openDefectCount}</strong></li></ul>
        <div class="project-card-footer"><small>${project.currentIteration ? `当前迭代：${escapeHtml(project.currentIteration.name)}` : "暂无迭代"}</small><button class="button primary" type="button" data-enter-project="${project.id}">进入项目</button></div>
      </article>`).join("") : '<div class="planned-empty"><span>＋</span><p>还没有项目，请先新建项目</p></div>';
    byId("workspaceMyWork").innerHTML = data.myWork.length ? data.myWork.map((item) => `
      <article><span class="discipline-badge ${disciplineClass(item.discipline)}">${escapeHtml(item.discipline)}</span><div><strong>#${item.id} ${escapeHtml(item.title)}</strong><small>${escapeHtml(item.kind)} · ${escapeHtml(item.status)} · ${escapeHtml(item.priority)}</small></div><button class="row-link" type="button" data-open-project-item="${item.projectId}" data-item-id="${item.id}">打开</button></article>`).join("") : '<div class="planned-empty compact"><span>✓</span><p>当前没有分配给你的待办</p></div>';
    byId("workspaceActivity").innerHTML = data.recentActivity.length ? data.recentActivity.map((entry) => `
      <article><span class="audit-dot"></span><div><strong>${escapeHtml(entry.user.name)} · ${escapeHtml(entry.action)}</strong><small>${escapeHtml(entry.createdAt)}</small></div></article>`).join("") : "<p>暂无项目动态</p>";
  }

  async function loadWorkspace(userId = state.userId) {
    if (!userId) return null;
    state.workspace = await api(`/api/platform/workspace?userId=${userId}`);
    renderWorkspace();
    return state.workspace;
  }

  async function openProject(projectId, viewName = "overview", options = {}) {
    const targetProjectId = Number(projectId) || state.projectId;
    if (!targetProjectId) return null;
    if (!state.bootstrap || state.projectId !== targetProjectId) {
      await loadPlatform({ userId: state.userId, projectId: targetProjectId });
    }
    const requestedIterationId = Number(options.iterationId);
    if (requestedIterationId && state.bootstrap.iterations.some((iteration) => Number(iteration.id) === requestedIterationId)) {
      state.iterationId = requestedIterationId;
    }
    state.scope = options.scope === "iteration" && state.iterationId ? "iteration" : "project";
    renderContext();
    setPlatformView(viewName, { ...options, scope: state.scope, updateHash: false });
    if (options.updateHash !== false) {
      window.location.hash = state.scope === "iteration" ? hashForIterationView(viewName) : hashForView(viewName);
    }
    return state.projectId;
  }

  function renderBars(rows, labelKey) {
    const max = Math.max(1, ...rows.map((row) => row.count));
    return rows.length ? rows.map((row) => `<article><div><strong>${escapeHtml(row[labelKey])}</strong><span>${row.count}</span></div><div class="report-bar"><span style="width:${Math.round(row.count * 100 / max)}%"></span></div></article>`).join("") : '<div class="planned-empty compact"><span>—</span><p>暂无数据</p></div>';
  }

  function renderReport() {
    const data = state.report;
    if (!data) return;
    const summary = data.summary;
    const rows = [
      ["整体进度", `${summary.completionRate}%`, `${summary.completedCount}/${summary.workItemCount} 项完成`],
      ["需求", summary.requirementCount, "当前项目需求"],
      ["任务", summary.taskCount, "任务与子任务"],
      ["开放缺陷", summary.openDefectCount, "尚未关闭"],
      ["逾期", summary.overdueCount, "超过截止日期"],
      ["预估工时", `${summary.estimateHours}h`, `已完成 ${summary.completedHours}h`],
    ];
    byId("reportSummary").innerHTML = rows.map(([label, value, detail]) => `<article><span>${label}</span><strong>${value}</strong><small>${detail}</small></article>`).join("");
    byId("reportStatusChart").innerHTML = renderBars(data.statusDistribution, "status");
    byId("reportDisciplineChart").innerHTML = renderBars(data.disciplineDistribution, "discipline");
    const maxTrend = Math.max(1, ...data.trend.flatMap((row) => [row.created, row.updated, row.completed]));
    byId("reportTrendChart").innerHTML = data.trend.map((row) => `<div class="report-trend-day" title="${row.date}｜新增 ${row.created}｜更新 ${row.updated}｜完成 ${row.completed}"><div><span class="created" style="height:${Math.round(row.created * 100 / maxTrend)}%"></span><span class="updated" style="height:${Math.round(row.updated * 100 / maxTrend)}%"></span><span class="completed" style="height:${Math.round(row.completed * 100 / maxTrend)}%"></span></div><small>${row.date.slice(5)}</small></div>`).join("");
    byId("reportGeneratedAt").textContent = `更新于 ${data.generatedAt}`;
    byId("reportIterationList").innerHTML = data.iterations.length ? data.iterations.map((iteration) => `<article><div><strong>${escapeHtml(iteration.name)}</strong><small>${escapeHtml(iteration.startDate)} — ${escapeHtml(iteration.endDate)} · ${escapeHtml(iteration.status)}</small></div><div class="iteration-report-progress"><span style="width:${iteration.progress}%"></span></div><strong>${iteration.progress}%</strong><small>${iteration.completedCount}/${iteration.workItemCount} 项 · ${iteration.openDefectCount} 个开放缺陷</small></article>`).join("") : '<div class="planned-empty compact"><span>⌁</span><p>暂无迭代</p></div>';
    document.querySelectorAll("[data-report-days]").forEach((button) => button.setAttribute("aria-pressed", String(Number(button.dataset.reportDays) === data.rangeDays)));
  }

  async function loadReport(days = 30) {
    if (!state.projectId) return null;
    state.reportDays = Number(days);
    state.report = await api(`/api/platform/reports?projectId=${state.projectId}&days=${state.reportDays}`);
    renderReport();
    return state.report;
  }

  async function loadPlatform(options = {}) {
    const generation = ++loadGeneration;
    const params = new URLSearchParams();
    if (options.userId || state.userId) params.set("userId", options.userId || state.userId);
    if (options.projectId) params.set("projectId", options.projectId);
    const bootstrap = await api(`/api/platform/bootstrap?${params}`);
    if (generation !== loadGeneration) return;
    state.bootstrap = bootstrap;
    state.userId = bootstrap.currentUser.id;
    state.projectId = bootstrap.currentProject.id;
    state.iterationId = bootstrap.currentIteration?.id || null;
    renderContext();
    renderOverview();
    await Promise.all([loadWorkItems(), loadTests(), loadApprovals(), loadMemoryAndAudit()]);
    renderSchedule();
  }

  async function loadWorkItems() {
    if (!state.projectId) return;
    const params = new URLSearchParams({ projectId: state.projectId });
    const kind = byId("workKindFilter")?.value;
    const discipline = byId("workDisciplineFilter")?.value;
    const status = byId("workStatusFilter")?.value;
    if (kind) params.set("kind", kind);
    if (discipline) params.set("discipline", discipline);
    if (status) params.set("status", status);
    state.workItems = (await api(`/api/platform/work-items?${params}`)).items;
    renderOverview();
    renderWorkItems();
    renderRequirements();
    renderSchedule();
    renderQuality();
    renderApprovals();
  }

  function memberOptions(selectedId = "") {
    const members = state.bootstrap?.members || [];
    return '<option value="">待分配</option>' + members.map((member) =>
      `<option value="${member.id}"${String(member.id) === String(selectedId) ? " selected" : ""}>${escapeHtml(member.name)} · ${escapeHtml(member.discipline)}</option>`).join("");
  }

  function renderWorkItems() {
    const body = byId("workItemsBody");
    if (!body) return;
    const items = scopedWorkItems();
    byId("workItemCount").textContent = `${items.length} 项`;
    body.innerHTML = items.length ? items.map((item) => `
      <tr data-work-item-id="${item.id}" class="${item.id === state.selectedWorkItemId ? "selected" : ""}">
        <td data-label="编号"><button class="row-link" type="button" data-select-work-item="${item.id}">${escapeHtml(item.kind.slice(0, 1))}-${item.id}</button></td>
        <td data-label="标题"><strong>${escapeHtml(item.title)}</strong><small>${item.parentId ? `父项 #${item.parentId}` : "顶层工作项"}</small></td>
        <td data-label="专业"><span class="discipline-badge ${disciplineClass(item.discipline)}">${escapeHtml(item.discipline)}</span></td>
        <td data-label="类型">${escapeHtml(item.kind)}</td>
        <td data-label="状态"><select data-update-status="${item.id}">${workStatusOptions(item.status)}</select></td>
        <td data-label="优先级">${escapeHtml(item.priority)}</td>
        <td data-label="负责人"><select data-update-assignee="${item.id}">${memberOptions(item.assignee?.id)}</select></td>
        <td data-label="依赖">${item.dependsOnIds.length ? item.dependsOnIds.map((id) => `#${id}`).join("、") : "—"}</td>
      </tr>
    `).join("") : '<tr><td colspan="8"><div class="planned-empty compact"><span>☷</span><p>当前筛选下暂无工作项</p></div></td></tr>';
    document.querySelectorAll("[data-member-options]").forEach((select) => { select.innerHTML = memberOptions(); });
    document.querySelectorAll("[data-work-item-options]").forEach((select) => {
      select.innerHTML = state.workItems.map((item) => `<option value="${item.id}">#${item.id} ${escapeHtml(item.title)}</option>`).join("");
    });
    if (state.selectedWorkItemId) void renderWorkItemDetail(state.selectedWorkItemId);
  }

  function workStatusOptions(selected) {
    return ["草稿", "待确认", "待排期", "未开始", "进行中", "待测试", "测试中", "待验收", "已完成", "已驳回", "已关闭"]
      .map((status) => `<option${status === selected ? " selected" : ""}>${status}</option>`).join("");
  }

  function disciplineClass(discipline) {
    return discipline === "美术" ? "art" : discipline === "程序" ? "program" : discipline === "TA" ? "ta" : "shared";
  }

  async function renderWorkItemDetail(workItemId) {
    const item = state.workItems.find((candidate) => candidate.id === Number(workItemId));
    if (!item) return;
    state.selectedWorkItemId = item.id;
    const comments = (await api(`/api/platform/comments?workItemId=${item.id}`)).comments;
    byId("workItemDetail").innerHTML = `
      <div class="panel-heading"><div><p class="eyebrow">#${item.id} · ${escapeHtml(item.kind)}</p><h2>${escapeHtml(item.title)}</h2></div><span class="status-chip">${escapeHtml(item.status)}</span><button class="tapd-detail-close" type="button" data-close-work-item aria-label="关闭工作项详情">×</button></div>
      <dl class="detail-grid"><div><dt>专业</dt><dd>${escapeHtml(item.discipline)}</dd></div><div><dt>负责人</dt><dd>${escapeHtml(item.assignee?.name || "待分配")}</dd></div><div><dt>预估工时</dt><dd>${item.estimateHours}h</dd></div><div><dt>来源</dt><dd>${escapeHtml(item.source)}</dd></div></dl>
      <section><h3>描述</h3><p>${escapeHtml(item.description || "暂无")}</p></section>
      <section><h3>验收标准</h3><p>${escapeHtml(item.acceptanceCriteria || "待补充")}</p></section>
      <section><h3>协作评论</h3><div id="commentsList" class="comment-list">${comments.length ? comments.map((comment) => `<article><strong>${escapeHtml(comment.author.name)}</strong><p>${escapeHtml(comment.content)}</p><small>${escapeHtml(comment.createdAt)}</small></article>`).join("") : "<p>暂无评论</p>"}</div>
      <form id="commentForm" class="comment-form"><label class="sr-only" for="commentInput">新增评论</label><textarea id="commentInput" rows="2" placeholder="记录进展、问题或交接信息" required></textarea><button class="button secondary" type="submit">发表评论</button></form></section>`;
    byId("commentForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const content = byId("commentInput").value.trim();
      if (!content) return;
      await post("/api/platform/comments/create", { actorUserId: state.userId, workItemId: item.id, content });
      showPlatformMessage(`已在工作项 #${item.id} 添加评论。`, "success");
      await renderWorkItemDetail(item.id);
      await loadMemoryAndAudit();
    });
  }

  async function createWorkItem(form) {
    const values = Object.fromEntries(new FormData(form));
    const created = await post("/api/platform/work-items/create", {
      ...values,
      projectId: state.projectId,
      iterationId: state.iterationId,
      actorUserId: state.userId,
      assigneeUserId: values.assigneeUserId || null,
    });
    form.reset();
    state.selectedWorkItemId = created.id;
    await refreshPlatformData();
    showPlatformMessage(`已创建${created.kind} #${created.id}。`, "success");
    return created;
  }

  async function updateWorkItem(workItemId, patch) {
    const updated = await post("/api/platform/work-items/update", {
      id: Number(workItemId), actorUserId: state.userId, patch,
    });
    await refreshPlatformData();
    showPlatformMessage(`工作项 #${updated.id} 已更新为“${updated.status}”。`, "success");
    return updated;
  }

  function filterDiscipline(discipline) {
    document.querySelectorAll("[data-discipline-filter]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.disciplineFilter === discipline));
    });
    byId("breakdownTaskTree").querySelectorAll("[data-discipline]").forEach((node) => {
      node.hidden = discipline !== "all" && node.dataset.discipline !== discipline;
    });
  }

  async function runBreakdown(form) {
    const status = byId("breakdownPreviewStatus");
    status.textContent = "正在建立父需求、六个跨专业子任务和依赖关系。";
    try {
      state.breakdown = await post("/api/platform/decompose", {
        projectId: state.projectId,
        iterationId: state.iterationId,
        actorUserId: state.userId,
        title: byId("decomposeTitle").value.trim(),
        text: byId("previewRequirement").value.trim(),
      });
      renderBreakdown();
      status.textContent = `已写入父需求 #${state.breakdown.parent.id} 和 ${state.breakdown.children.length} 个子任务。`;
      await refreshPlatformData();
      showPlatformMessage("跨专业拆解已写入当前迭代，可进入工作项继续分配和流转。", "success");
    } catch (error) {
      status.textContent = error.message;
      showPlatformMessage(`拆解失败：${error.message}`, "error");
    }
  }

  function renderBreakdown() {
    const result = state.breakdown;
    if (!result) return;
    byId("breakdownRoot").classList.remove("empty-node");
    byId("breakdownRoot").innerHTML = `<span class="work-id">REQ-${result.parent.id}</span><strong>${escapeHtml(result.parent.title)}</strong><small>父需求 · ${escapeHtml(result.parent.status)}</small>`;
    byId("breakdownTaskTree").innerHTML = result.children.map((item) => `
      <article class="task-node" data-discipline="${escapeHtml(item.discipline)}"><span class="discipline-badge ${disciplineClass(item.discipline)}">${escapeHtml(item.discipline)}</span><strong>#${item.id} ${escapeHtml(item.title)}</strong><small>${escapeHtml(item.acceptanceCriteria)}</small><span class="node-state">${escapeHtml(item.status)}</span></article>
    `).join("");
    byId("breakdownSummary").innerHTML = `<strong>${result.children.length}</strong><span>个子任务</span><strong>${result.dependencies.length}</strong><span>个依赖</span>`;
    byId("breakdownQuestions").innerHTML = result.questions.map((question) => `<li>${escapeHtml(question)}</li>`).join("");
    byId("breakdownDependencies").innerHTML = result.dependencies.map((dependency) => `<li>#${dependency.dependsOnId} → #${dependency.workItemId}</li>`).join("");
    filterDiscipline("all");
  }

  function renderSchedule() {
    if (!state.bootstrap) return;
    byId("iterationList").innerHTML = state.bootstrap.iterations.map((iteration) => `
      <article class="iteration-entry ${iteration.id === state.iterationId ? "active" : ""}"><div><strong>${escapeHtml(iteration.name)}</strong><small>${escapeHtml(iteration.startDate)} — ${escapeHtml(iteration.endDate)}</small></div><span class="status-chip">${escapeHtml(iteration.status)}</span><p>${escapeHtml(iteration.goal || "暂无目标")}</p><button class="button secondary iteration-open-button" type="button" data-open-iteration="${iteration.id}">进入迭代</button></article>
    `).join("") || "<p>暂无迭代</p>";
    const items = scopedWorkItems();
    byId("scheduleList").innerHTML = items.length ? items.map((item) => `
      <article><span class="discipline-badge ${disciplineClass(item.discipline)}">${escapeHtml(item.discipline)}</span><div><strong>#${item.id} ${escapeHtml(item.title)}</strong><small>${escapeHtml(item.assignee?.name || "待分配")} · ${item.estimateHours}h · 依赖 ${item.dependsOnIds.length} 项</small></div><span class="status-chip">${escapeHtml(item.status)}</span></article>
    `).join("") : '<div class="planned-empty compact"><span>⌁</span><p>当前迭代暂无工作项</p></div>';
    renderTapdChrome();
  }

  async function createTestCase(form) {
    const values = Object.fromEntries(new FormData(form));
    const created = await post("/api/platform/tests/create", {
      ...values, projectId: state.projectId, actorUserId: state.userId,
    });
    form.reset();
    await refreshPlatformData();
    showPlatformMessage(`测试用例 #${created.id} 已创建。`, "success");
  }

  async function updateTestCase(testCaseId, patch) {
    const updated = await post("/api/platform/tests/update", {
      id: Number(testCaseId), actorUserId: state.userId, patch,
    });
    await refreshPlatformData();
    showPlatformMessage(`测试用例 #${updated.id} 已更新为“${updated.status}”。`, updated.status === "失败" ? "warning" : "success");
    return updated;
  }

  async function createDefect(form) {
    const values = Object.fromEntries(new FormData(form));
    const created = await post("/api/platform/work-items/create", {
      ...values, projectId: state.projectId, iterationId: state.iterationId,
      actorUserId: state.userId, kind: "缺陷", status: "未开始",
      acceptanceCriteria: "缺陷已修复并通过回归测试", source: "测试登记",
    });
    form.reset();
    await refreshPlatformData();
    showPlatformMessage(`缺陷 #${created.id} 已登记。`, "success");
  }

  async function loadTests() {
    state.tests = (await api(`/api/platform/tests?projectId=${state.projectId}`)).tests;
    renderOverview();
    renderQuality();
  }

  function renderQuality() {
    const testList = byId("testCaseList");
    const defectList = byId("defectList");
    if (!testList || !defectList) return;
    const items = scopedWorkItems();
    const itemIds = new Set(items.map((item) => Number(item.id)));
    const tests = state.scope === "iteration" ? state.tests.filter((test) => itemIds.has(Number(test.workItemId))) : state.tests;
    testList.innerHTML = tests.length ? tests.map((test) => `<article class="test-case-entry"><div><strong>#${test.id} ${escapeHtml(test.title)}</strong><small>关联 #${test.workItemId} ${escapeHtml(test.workItemTitle)}</small><small>预期：${escapeHtml(test.expected)}</small></div><label>结果<select data-update-test-status="${test.id}">${["待执行", "通过", "失败", "阻塞"].map((status) => `<option${status === test.status ? " selected" : ""}>${status}</option>`).join("")}</select></label><label>执行记录<input data-test-actual="${test.id}" value="${escapeHtml(test.actualResult || "")}" placeholder="填写实际结果或阻塞原因"></label><button class="button secondary" type="button" data-save-test="${test.id}">保存结果</button></article>`).join("") : "<p>暂无测试用例</p>";
    const defects = items.filter((item) => item.kind === "缺陷");
    defectList.innerHTML = defects.length ? defects.map((item) => `<article><span class="status-chip danger">${escapeHtml(item.priority)}</span><div><strong>#${item.id} ${escapeHtml(item.title)}</strong><small>${escapeHtml(item.status)} · ${escapeHtml(item.discipline)}</small></div></article>`).join("") : "<p>暂无缺陷</p>";
  }

  async function loadApprovals() {
    state.approvals = (await api(`/api/platform/approvals?projectId=${state.projectId}`)).approvals;
    renderApprovals();
  }

  function renderApprovals() {
    const queue = byId("approvalQueue");
    const history = byId("approvalHistory");
    if (!queue || !history) return;
    const candidates = scopedWorkItems().filter((item) => ["待确认", "待验收", "已驳回"].includes(item.status));
    queue.innerHTML = candidates.length ? candidates.map((item) => `
      <article class="approval-item" data-approval-item="${item.id}"><div><strong>#${item.id} ${escapeHtml(item.title)}</strong><small>${escapeHtml(item.discipline)} · ${escapeHtml(item.status)} · 验收标准：${escapeHtml(item.acceptanceCriteria || "待补充")}</small></div><label>证据<input data-approval-evidence placeholder="截图、测试记录或产物路径"></label><label>评审意见<input data-approval-comment placeholder="通过依据或驳回原因"></label><label>置信度<select data-approval-confidence><option value="0.9">90%</option><option value="0.7">70%</option><option value="0.4">40%</option></select></label><div class="approval-actions"><button class="button secondary" type="button" data-review="驳回">驳回</button><button class="button primary" type="button" data-review="通过">通过</button></div></article>
    `).join("") : '<div class="planned-empty compact"><span>✓</span><p>当前没有待验收工作项</p></div>';
    const scopedIds = new Set(scopedWorkItems().map((item) => Number(item.id)));
    const approvals = state.scope === "iteration"
      ? state.approvals.filter((approval) => scopedIds.has(Number(approval.workItemId)))
      : state.approvals;
    history.innerHTML = approvals.length ? approvals.map((approval) => `<article><span class="status-chip ${approval.decision === "通过" ? "active" : "danger"}">${escapeHtml(approval.decision)}</span><div><strong>#${approval.workItemId} ${escapeHtml(approval.workItemTitle)}</strong><small>${escapeHtml(approval.reviewer.name)} · ${Math.round(approval.confidence * 100)}% · ${escapeHtml(approval.createdAt)}</small></div></article>`).join("") : "<p>暂无验收记录</p>";
  }

  async function reviewWorkItem(workItemId, decision, card) {
    const result = await post("/api/platform/approvals/review", {
      workItemId: Number(workItemId), reviewerUserId: state.userId, decision,
      evidence: card.querySelector("[data-approval-evidence]").value,
      comment: card.querySelector("[data-approval-comment]").value,
      confidence: Number(card.querySelector("[data-approval-confidence]").value),
    });
    await refreshPlatformData();
    showPlatformMessage(`工作项 #${result.workItem.id} 验收${decision}。`, decision === "通过" ? "success" : "warning");
  }

  async function loadMemoryAndAudit() {
    const [memories, audit] = await Promise.all([
      api(`/api/platform/memories?projectId=${state.projectId}`),
      api(`/api/platform/audit?projectId=${state.projectId}`),
    ]);
    state.memories = memories.memories;
    state.audit = audit.entries;
    renderMemory();
    renderAudit();
  }

  function renderMemory() {
    const target = byId("memoryList");
    if (!target) return;
    byId("memoryCount").textContent = `${state.memories.length} 条`;
    target.innerHTML = state.memories.length ? state.memories.map((memory) => `<article class="memory-card"><span class="memory-type">${escapeHtml(memory.category)}</span><strong>${escapeHtml(memory.title)}</strong><p>${escapeHtml(memory.content)}</p><small>${escapeHtml(memory.sourceType)} #${memory.sourceId || "—"} · 权重 ${memory.weight}</small></article>`).join("") : '<div class="planned-empty compact"><span>◇</span><p>驳回验收后会自动沉淀为可追溯知识</p></div>';
  }

  function renderAudit() {
    const target = byId("auditList");
    if (!target) return;
    target.innerHTML = state.audit.length ? state.audit.map((entry) => `<article><span class="audit-dot"></span><div><strong>${escapeHtml(entry.user.name)} · ${escapeHtml(entry.action)}</strong><small>${escapeHtml(entry.entityType)} #${entry.entityId || "—"} · ${escapeHtml(entry.createdAt)}</small></div></article>`).join("") : "<p>暂无操作记录</p>";
  }

  async function refreshPlatformData() {
    const overview = await api(`/api/platform/overview?projectId=${state.projectId}`);
    state.bootstrap.overview = overview;
    renderOverview();
    await Promise.all([loadWorkItems(), loadTests(), loadApprovals(), loadMemoryAndAudit()]);
  }

  function updateClock() {
    const clock = byId("platformClock");
    if (clock) clock.textContent = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  }

  function bindForm(id, handler) {
    byId(id)?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = event.currentTarget.querySelector("button[type='submit']");
      setBusy(button, true);
      try {
        await handler(event.currentTarget);
      } catch (error) {
        showPlatformMessage(error.message, "error");
      } finally {
        setBusy(button, false);
      }
    });
  }

  function bindPlatformControls() {
    document.querySelectorAll("[data-project-view]").forEach((control) => {
      control.addEventListener("click", (event) => {
        event.preventDefault();
        setPlatformView(control.dataset.projectView, { scope: "project", instant: true });
      });
    });
    document.querySelectorAll("[data-platform-view]").forEach((control) => {
      control.addEventListener("click", (event) => {
        event.preventDefault();
        setPlatformView(control.dataset.platformView, { scope: state.scope });
      });
    });
    document.querySelectorAll("[data-iteration-view]").forEach((control) => {
      control.addEventListener("click", (event) => {
        event.preventDefault();
        setPlatformView(control.dataset.iterationView, { scope: "iteration" });
      });
    });
    byId("requirementsList")?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-open-work-item]");
      if (!button) return;
      state.selectedWorkItemId = Number(button.dataset.openWorkItem);
      setPlatformView("work-items");
    });
    byId("workspaceProjectGrid")?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-enter-project]");
      if (button) window.location.hash = `#project/${button.dataset.enterProject}/overview`;
    });
    byId("workspaceMyWork")?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-open-project-item]");
      if (!button) return;
      state.selectedWorkItemId = Number(button.dataset.itemId);
      window.location.hash = `#project/${button.dataset.openProjectItem}/work-items`;
    });
    document.querySelectorAll("[data-discipline-filter]").forEach((button) => {
      button.addEventListener("click", () => filterDiscipline(button.dataset.disciplineFilter));
    });
    bindForm("decomposeForm", runBreakdown);
    bindForm("requirementCreateForm", async (form) => {
      const created = await createWorkItem(form);
      showPlatformMessage(`需求 #${created.id} 已创建，可继续 AI 拆分或进入迭代。`, "success");
      setPlatformView("requirements", { keepScroll: true });
    });
    bindForm("workItemCreateForm", createWorkItem);
    bindForm("testCaseCreateForm", createTestCase);
    bindForm("defectCreateForm", createDefect);
    bindForm("iterationCreateForm", async (form) => {
      const values = Object.fromEntries(new FormData(form));
      await post("/api/platform/iterations/create", { ...values, projectId: state.projectId, actorUserId: state.userId, status: "规划中" });
      form.reset();
      await loadPlatform({ userId: state.userId, projectId: state.projectId });
      showPlatformMessage("新迭代已创建。", "success");
    });
    bindForm("projectCreateForm", async (form) => {
      const values = Object.fromEntries(new FormData(form));
      const project = await post("/api/platform/projects/create", { ...values, actorUserId: state.userId });
      form.reset();
      await loadPlatform({ userId: state.userId, projectId: project.id });
      showPlatformMessage(`项目“${project.name}”已创建。`, "success");
    });
    bindForm("workspaceProjectCreateForm", async (form) => {
      const values = Object.fromEntries(new FormData(form));
      const project = await post("/api/platform/projects/create", { ...values, actorUserId: state.userId });
      form.reset();
      await loadWorkspace(state.userId);
      showPlatformMessage(`项目“${project.name}”已创建。`, "success");
      window.location.hash = `#project/${project.id}/overview`;
    });
    bindForm("userCreateForm", async (form) => {
      const values = Object.fromEntries(new FormData(form));
      await post("/api/platform/users/create", values);
      form.reset();
      await loadPlatform({ userId: state.userId, projectId: state.projectId });
      showPlatformMessage("协作者已创建，可加入当前项目。", "success");
    });
    bindForm("memberAddForm", async (form) => {
      const values = Object.fromEntries(new FormData(form));
      if (!values.userId) throw new Error("没有可添加的协作者");
      await post("/api/platform/members/add", { ...values, projectId: state.projectId, actorUserId: state.userId });
      await loadPlatform({ userId: state.userId, projectId: state.projectId });
      showPlatformMessage("项目成员已更新。", "success");
    });

    byId("platformUserSelect").addEventListener("change", async (event) => {
      state.userId = Number(event.target.value);
      await loadPlatform({ userId: state.userId });
      await loadWorkspace(state.userId);
      window.location.hash = "#workspace";
    });
    byId("tapdIterationList").addEventListener("click", (event) => {
      const card = event.target.closest("[data-tapd-iteration]");
      if (!card) return;
      state.iterationId = Number(card.dataset.tapdIteration);
      state.scope = "iteration";
      renderContext();
      setPlatformView("overview", { scope: "iteration" });
    });
    byId("iterationList").addEventListener("click", (event) => {
      const button = event.target.closest("[data-open-iteration]");
      if (!button) return;
      state.iterationId = Number(button.dataset.openIteration);
      state.scope = "iteration";
      renderContext();
      setPlatformView("overview", { scope: "iteration", instant: true });
    });
    byId("projectIterationRail").querySelector('input[type="search"]').addEventListener("input", (event) => {
      const keyword = event.target.value.trim().toLowerCase();
      byId("tapdIterationList").querySelectorAll("[data-tapd-iteration]").forEach((card) => {
        card.hidden = Boolean(keyword) && !card.textContent.toLowerCase().includes(keyword);
      });
    });
    ["workKindFilter", "workDisciplineFilter", "workStatusFilter"].forEach((id) => byId(id).addEventListener("change", loadWorkItems));
    byId("refreshWorkItems").addEventListener("click", loadWorkItems);
    byId("workItemsBody").addEventListener("click", (event) => {
      const button = event.target.closest("[data-select-work-item]");
      if (button) void renderWorkItemDetail(Number(button.dataset.selectWorkItem));
    });
    byId("workItemDetail").addEventListener("click", (event) => {
      if (!event.target.closest("[data-close-work-item]")) return;
      state.selectedWorkItemId = null;
      byId("workItemDetail").innerHTML = '<div class="planned-empty compact"><span>☷</span><p>选择工作项查看详情、流转状态和评论</p></div>';
      renderWorkItems();
    });
    byId("workItemsBody").addEventListener("change", (event) => {
      if (event.target.matches("[data-update-status]")) void updateWorkItem(event.target.dataset.updateStatus, { status: event.target.value });
      if (event.target.matches("[data-update-assignee]")) void updateWorkItem(event.target.dataset.updateAssignee, { assigneeUserId: event.target.value ? Number(event.target.value) : null });
    });
    byId("approvalQueue").addEventListener("click", (event) => {
      const button = event.target.closest("[data-review]");
      const card = button?.closest("[data-approval-item]");
      if (button && card) void reviewWorkItem(card.dataset.approvalItem, button.dataset.review, card);
    });
    byId("testCaseList").addEventListener("click", (event) => {
      const button = event.target.closest("[data-save-test]");
      if (!button) return;
      const testId = button.dataset.saveTest;
      const status = byId("testCaseList").querySelector(`[data-update-test-status="${testId}"]`).value;
      const actualResult = byId("testCaseList").querySelector(`[data-test-actual="${testId}"]`).value;
      void updateTestCase(testId, { status, actualResult });
    });
    byId("dashboardRefreshBtn").addEventListener("click", () => void loadPlatform({ userId: state.userId, projectId: state.projectId }));
    document.querySelectorAll("[data-report-days]").forEach((button) => {
      button.addEventListener("click", () => void loadReport(Number(button.dataset.reportDays)));
    });
  }

  async function initializePlatform() {
    updateClock();
    window.setInterval(updateClock, 30000);
    bindPlatformControls();
    setPlatformView("overview", { focusHeading: false, instant: true, updateHash: false });
    try {
      await loadPlatform();
      await loadWorkspace(state.userId);
    } catch (error) {
      showPlatformMessage(`平台数据加载失败：${error.message}`, "error");
    }
  }

  window.ResearchPlatform = Object.freeze({
    setView: (viewName, options = {}) => setPlatformView(viewName, options),
    getView: () => currentPlatformView,
    hashForView,
    hashForIterationView,
    loadWorkspace,
    renderWorkspace,
    loadReport,
    renderReport,
    openProject,
    getProjectId: () => state.projectId,
  });

  initializePlatform();
})();
