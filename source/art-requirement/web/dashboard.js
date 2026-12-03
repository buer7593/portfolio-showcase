(() => {
  "use strict";

  const SUMMARY_KEYS = [
    "batchCount",
    "itemCount",
    "pendingCount",
    "confirmedCount",
    "exportedStatusCount",
    "attachmentCount",
    "exportCount",
    "weekCreatedCount",
    "weekUpdatedCount",
  ];
  const METRIC_KEYS = [
    "batchCount",
    "itemCount",
    "pendingCount",
    "confirmedCount",
    "attachmentCount",
    "exportCount",
    "weekCreatedCount",
    "weekUpdatedCount",
  ];
  const ACTIVITY_KINDS = new Set([
    "batch_imported",
    "item_updated",
    "attachment_added",
    "confirmation_exported",
  ]);
  const TYPE_COLORS = ["#3c82f6", "#20b978", "#8d67ed", "#f4a63a", "#3bb9c4", "#73819a"];
  const TREND_SERIES = [
    { key: "created", label: "新增", color: "#3c82f6" },
    { key: "updated", label: "更新", color: "#20b978" },
    { key: "exported", label: "导出", color: "#8d67ed" },
  ];

  let rangeDays = 7;
  let requestGeneration = 0;
  let isStale = true;
  let isLoading = false;
  let data = null;
  let error = null;
  let requestApi = null;

  const byId = (id) => document.getElementById(id);

  function assertDashboardResponse(payload, requestedDays) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || payload.ok !== true) {
      throw new Error("仪表盘接口缺少 ok=true");
    }
    if (payload.rangeDays !== requestedDays || typeof payload.generatedAt !== "string") {
      throw new Error("仪表盘时间范围不匹配");
    }
    if (!payload.summary || typeof payload.summary !== "object" || Array.isArray(payload.summary)) {
      throw new Error("仪表盘缺少 summary");
    }
    SUMMARY_KEYS.forEach((key) => {
      if (!Number.isInteger(payload.summary[key]) || payload.summary[key] < 0) {
        throw new Error(`仪表盘 summary.${key} 必须是非负整数`);
      }
    });
    ["typeDistribution", "trend", "recentActivity", "recentBatches"].forEach((key) => {
      if (!Array.isArray(payload[key])) throw new Error(`仪表盘 ${key} 必须是数组`);
    });
    if (payload.trend.length !== requestedDays) {
      throw new Error("仪表盘趋势长度与范围不一致");
    }
    payload.typeDistribution.forEach((entry) => {
      if (typeof entry.label !== "string" || !Number.isInteger(entry.count) || entry.count < 0) {
        throw new Error("仪表盘类型分布字段类型错误");
      }
    });
    payload.trend.forEach((point) => {
      if (
        typeof point.date !== "string"
        || ![point.created, point.updated, point.exported].every((value) => Number.isInteger(value) && value >= 0)
      ) {
        throw new Error("仪表盘趋势字段类型错误");
      }
    });
    payload.recentActivity.forEach((activity) => {
      if (
        !ACTIVITY_KINDS.has(activity.kind)
        || typeof activity.title !== "string"
        || typeof activity.detail !== "string"
        || typeof activity.occurredAt !== "string"
        || !Number.isInteger(activity.batchId)
      ) {
        throw new Error("仪表盘活动字段类型错误");
      }
      if (activity.kind === "item_updated" && !Number.isInteger(activity.itemId)) {
        throw new Error("需求更新活动缺少 itemId");
      }
      if (
        activity.kind !== "item_updated"
        && Object.prototype.hasOwnProperty.call(activity, "itemId")
      ) {
        throw new Error("非需求活动不能包含 itemId");
      }
    });
    if (payload.recentActivity.length > 8) throw new Error("最近活动超过 8 条");
    if (payload.recentBatches.length > 5) throw new Error("最近批次超过 5 条");
    payload.recentBatches.forEach((batch) => {
      if (
        !Number.isInteger(batch.id)
        || typeof batch.projectName !== "string"
        || typeof batch.createdAt !== "string"
        || typeof batch.updatedAt !== "string"
        || !Number.isInteger(batch.itemCount)
        || !Number.isInteger(batch.pendingCount)
      ) {
        throw new Error("最近批次字段类型错误");
      }
    });
    return payload;
  }

  function setContentHidden(hidden) {
    ["dashboardMetrics"].forEach((id) => { byId(id).hidden = hidden; });
    document.querySelector(".dashboard-chart-grid").hidden = hidden;
    document.querySelector(".dashboard-bottom-grid").hidden = hidden;
  }

  function renderLoading() {
    setContentHidden(false);
    byId("dashboardError").hidden = true;
    byId("dashboardEmpty").hidden = true;
    document.querySelectorAll("[data-dashboard-metric]").forEach((card) => {
      card.classList.add("is-loading");
      card.querySelector("[data-dashboard-value]").textContent = "—";
    });
    const skeleton = (width) => {
      const line = document.createElement("span");
      line.className = "dashboard-skeleton";
      line.style.width = width;
      return line;
    };
    byId("typeDistributionChart").replaceChildren(skeleton("78%"), skeleton("64%"), skeleton("52%"));
    byId("dashboardTrendChart").replaceChildren(skeleton("100%"), skeleton("100%"), skeleton("86%"));
    byId("recentActivityList").replaceChildren(skeleton("100%"), skeleton("92%"), skeleton("84%"));
    byId("dashboardGeneratedAt").textContent = "正在读取真实数据";
  }

  function renderError() {
    setContentHidden(true);
    byId("dashboardEmpty").hidden = true;
    byId("dashboardError").hidden = false;
    byId("dashboardErrorMessage").textContent = error instanceof Error ? error.message : "请检查本地服务后重试。";
  }

  function renderMetrics(summary) {
    METRIC_KEYS.forEach((key) => {
      const card = document.querySelector(`[data-dashboard-metric="${key}"]`);
      card.classList.remove("is-loading");
      card.querySelector("[data-dashboard-value]").textContent = String(summary[key]);
    });
  }

  function emptyChart(message) {
    const empty = document.createElement("div");
    empty.className = "chart-empty";
    const icon = document.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "◇";
    const text = document.createElement("p");
    text.textContent = message;
    empty.append(icon, text);
    return empty;
  }

  function svgElement(name, attributes = {}) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
    return element;
  }

  function renderTypeDistribution(values) {
    const host = byId("typeDistributionChart");
    host.replaceChildren();
    const total = values.reduce((sum, entry) => sum + entry.count, 0);
    if (total === 0) {
      host.appendChild(emptyChart("暂无需求类型数据"));
      byId("typeDistributionSummary").textContent = "暂无需求类型数据。";
      return;
    }

    const layout = document.createElement("div");
    layout.className = "type-chart-layout";
    const svg = svgElement("svg", {
      viewBox: "0 0 180 180",
      role: "img",
      "aria-label": `共 ${total} 条需求的类型分布`,
    });
    svg.classList.add("donut-chart");
    svg.appendChild(svgElement("circle", {
      cx: 90,
      cy: 90,
      r: 62,
      pathLength: 100,
      class: "donut-base",
    }));
    let offset = 0;
    values.forEach((entry, index) => {
      const share = (entry.count / total) * 100;
      const segment = svgElement("circle", {
        cx: 90,
        cy: 90,
        r: 62,
        pathLength: 100,
        class: "donut-segment",
        "stroke-dasharray": `${share} ${100 - share}`,
        "stroke-dashoffset": -offset,
      });
      segment.style.stroke = TYPE_COLORS[index % TYPE_COLORS.length];
      svg.appendChild(segment);
      offset += share;
    });
    const totalLabel = svgElement("text", { x: 90, y: 83, class: "donut-total", "text-anchor": "middle" });
    totalLabel.textContent = String(total);
    const totalCaption = svgElement("text", { x: 90, y: 106, class: "donut-caption", "text-anchor": "middle" });
    totalCaption.textContent = "需求";
    svg.append(totalLabel, totalCaption);

    const legend = document.createElement("ul");
    legend.className = "chart-legend type-legend";
    values.forEach((entry, index) => {
      const item = document.createElement("li");
      const dot = document.createElement("span");
      dot.className = "legend-dot";
      dot.style.backgroundColor = TYPE_COLORS[index % TYPE_COLORS.length];
      const label = document.createElement("span");
      label.textContent = entry.label;
      const count = document.createElement("strong");
      count.textContent = String(entry.count);
      item.append(dot, label, count);
      legend.appendChild(item);
    });
    layout.append(svg, legend);
    host.appendChild(layout);
    byId("typeDistributionSummary").textContent = values
      .map((entry) => `${entry.label} ${entry.count} 条`)
      .join("，");
  }

  function renderTrend(points) {
    const host = byId("dashboardTrendChart");
    host.replaceChildren();
    const maximum = Math.max(0, ...points.flatMap((point) => TREND_SERIES.map((series) => point[series.key])));
    if (maximum === 0) {
      host.appendChild(emptyChart(`近 ${rangeDays} 日暂无新增、更新或导出记录`));
      byId("dashboardTrendSummary").textContent = `近 ${rangeDays} 日暂无新增、更新或导出记录。`;
      return;
    }

    const wrapper = document.createElement("div");
    wrapper.className = "trend-chart-layout";
    const svg = svgElement("svg", {
      viewBox: "0 0 640 240",
      role: "img",
      "aria-label": `近 ${rangeDays} 日新增、更新与导出趋势`,
      preserveAspectRatio: "none",
    });
    svg.classList.add("trend-svg");
    const chartLeft = 42;
    const chartRight = 620;
    const chartTop = 24;
    const chartBottom = 190;
    const chartWidth = chartRight - chartLeft;
    const chartHeight = chartBottom - chartTop;
    const xFor = (index) => chartLeft + (points.length === 1 ? 0 : (index / (points.length - 1)) * chartWidth);
    const yFor = (value) => chartBottom - (value / maximum) * chartHeight;

    for (let index = 0; index <= 4; index += 1) {
      const y = chartTop + (index / 4) * chartHeight;
      svg.appendChild(svgElement("line", { x1: chartLeft, y1: y, x2: chartRight, y2: y, class: "trend-grid-line" }));
    }
    TREND_SERIES.forEach((series) => {
      const coordinates = points.map((point, index) => `${xFor(index)},${yFor(point[series.key])}`).join(" ");
      const line = svgElement("polyline", {
        points: coordinates,
        fill: "none",
        stroke: series.color,
        "stroke-width": 3,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "vector-effect": "non-scaling-stroke",
      });
      svg.appendChild(line);
    });
    const labelStep = points.length > 10 ? 5 : 1;
    points.forEach((point, index) => {
      if (index % labelStep !== 0 && index !== points.length - 1) return;
      const label = svgElement("text", { x: xFor(index), y: 220, class: "trend-axis-label", "text-anchor": "middle" });
      label.textContent = point.date.slice(5).replace("-", "/");
      svg.appendChild(label);
    });

    const legend = document.createElement("ul");
    legend.className = "chart-legend trend-legend";
    TREND_SERIES.forEach((series) => {
      const item = document.createElement("li");
      const dot = document.createElement("span");
      dot.className = "legend-dot";
      dot.style.backgroundColor = series.color;
      const label = document.createElement("span");
      label.textContent = series.label;
      item.append(dot, label);
      legend.appendChild(item);
    });
    wrapper.append(svg, legend);
    host.appendChild(wrapper);
    const totals = TREND_SERIES.map((series) => {
      const total = points.reduce((sum, point) => sum + point[series.key], 0);
      return `${series.label} ${total} 条`;
    });
    byId("dashboardTrendSummary").textContent = `近 ${rangeDays} 日：${totals.join("，")}。`;
  }

  function activityIcon(kind) {
    return {
      batch_imported: "＋",
      item_updated: "↻",
      attachment_added: "◇",
      confirmation_exported: "↗",
    }[kind] || "·";
  }

  function formatTime(value) {
    const text = String(value || "");
    return text.length >= 16 ? text.slice(5, 16) : text;
  }

  function renderActivity(activities) {
    const host = byId("recentActivityList");
    host.replaceChildren();
    if (activities.length === 0) {
      host.appendChild(emptyChart("暂无最近活动"));
      return;
    }
    activities.forEach((activity) => {
      const button = document.createElement("button");
      button.className = "activity-item";
      button.type = "button";
      button.dataset.dashboardAction = "open-batch";
      button.dataset.batchId = String(activity.batchId);
      if (Number.isInteger(activity.itemId)) button.dataset.itemId = String(activity.itemId);
      const icon = document.createElement("span");
      icon.className = `activity-icon ${activity.kind}`;
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = activityIcon(activity.kind);
      const copy = document.createElement("span");
      copy.className = "activity-copy";
      const title = document.createElement("strong");
      title.textContent = activity.title;
      const detail = document.createElement("small");
      detail.textContent = activity.detail;
      copy.append(title, detail);
      const time = document.createElement("time");
      time.dateTime = activity.occurredAt;
      time.textContent = formatTime(activity.occurredAt);
      button.append(icon, copy, time);
      host.appendChild(button);
    });
  }

  function setQuickAction(button, batch, emptyMessage) {
    const description = button.querySelector("small");
    if (!batch) {
      button.disabled = true;
      delete button.dataset.batchId;
      description.textContent = emptyMessage;
      return;
    }
    button.disabled = false;
    button.dataset.batchId = String(batch.id);
    description.textContent = `${batch.projectName} · ${batch.itemCount} 条需求`;
  }

  function renderQuickActions(batches) {
    setQuickAction(
      byId("dashboardPendingAction"),
      batches.find((batch) => batch.pendingCount > 0),
      "当前没有待处理需求",
    );
    setQuickAction(byId("dashboardRecentAction"), batches[0], "还没有可打开的批次");
  }

  function updateRangeButtons() {
    document.querySelectorAll("[data-dashboard-days]").forEach((button) => {
      button.setAttribute("aria-pressed", String(Number(button.dataset.dashboardDays) === rangeDays));
    });
  }

  function render(payload = data) {
    updateRangeButtons();
    if (isLoading) {
      renderLoading();
      return;
    }
    if (error) {
      renderError();
      return;
    }
    if (!payload) {
      renderLoading();
      return;
    }

    setContentHidden(false);
    byId("dashboardError").hidden = true;
    byId("dashboardEmpty").hidden = payload.summary.batchCount !== 0;
    renderMetrics(payload.summary);
    renderTypeDistribution(payload.typeDistribution);
    renderTrend(payload.trend);
    renderActivity(payload.recentActivity);
    renderQuickActions(payload.recentBatches);
    byId("dashboardGeneratedAt").textContent = `更新于 ${payload.generatedAt.slice(5, 16)}`;
  }

  async function load({ days = 7, request, force = false } = {}) {
    if (![7, 30].includes(days)) throw new Error("仪表盘只支持 7 或 30 日");
    if (typeof request === "function") requestApi = request;
    if (typeof requestApi !== "function") throw new Error("仪表盘缺少请求函数");
    rangeDays = days;
    if (!force && !isStale && data?.rangeDays === days) {
      render(data);
      return { ignored: false, data };
    }

    const generation = ++requestGeneration;
    isLoading = true;
    error = null;
    render();
    try {
      const payload = assertDashboardResponse(await requestApi(`/api/dashboard?days=${days}`), days);
      if (generation !== requestGeneration) return { ignored: true };
      data = payload;
      isStale = false;
      isLoading = false;
      render(payload);
      return { ignored: false, data: payload };
    } catch (caught) {
      if (generation !== requestGeneration) return { ignored: true };
      error = caught;
      isLoading = false;
      render();
      throw caught;
    }
  }

  function markStale() {
    isStale = true;
  }

  window.ArtWorkflowDashboard = Object.freeze({ load, render, markStale });
})();
