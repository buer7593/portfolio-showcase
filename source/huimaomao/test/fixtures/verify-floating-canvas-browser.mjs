import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

const baseUrl = process.argv[2] || "http://127.0.0.1:4194";
const outputDir = process.argv[3] || path.resolve("test-artifacts", "canvas-native-r6");
await mkdir(outputDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: true
});

function roundedBox(box) {
  return Object.fromEntries(Object.entries(box || {}).map(([key, value]) => [key, Math.round(value * 10) / 10]));
}

function assertFixed(before, after, label) {
  for (const key of ["x", "y", "width", "height"]) {
    assert.ok(Math.abs(before[key] - after[key]) <= 1, `${label}.${key} moved: ${before[key]} -> ${after[key]}`);
  }
}

async function clickBlankCanvas(page) {
  const point = await page.evaluate(() => {
    const pane = document.querySelector(".react-flow__pane");
    if (!pane) return null;
    const rect = pane.getBoundingClientRect();
    const xRatios = [0.94, 0.82, 0.68, 0.56, 0.44];
    const yRatios = [0.90, 0.76, 0.62, 0.48, 0.34, 0.20];
    for (const yRatio of yRatios) {
      for (const xRatio of xRatios) {
        const x = rect.left + rect.width * xRatio;
        const y = rect.top + rect.height * yRatio;
        if (document.elementFromPoint(x, y) === pane) return { x, y };
      }
    }
    return null;
  });
  assert.ok(point, "no uncovered blank canvas point available");
  await page.mouse.click(point.x, point.y);
}

async function dragBlankCanvas(page, delta = { x: -160, y: -90 }) {
  const point = await page.evaluate(() => {
    const pane = document.querySelector(".react-flow__pane");
    if (!pane) return null;
    const rect = pane.getBoundingClientRect();
    const xRatios = [0.94, 0.82, 0.68, 0.56, 0.44];
    const yRatios = [0.90, 0.76, 0.62, 0.48, 0.34, 0.20];
    for (const yRatio of yRatios) {
      for (const xRatio of xRatios) {
        const x = rect.left + rect.width * xRatio;
        const y = rect.top + rect.height * yRatio;
        if (document.elementFromPoint(x, y) === pane) return { x, y };
      }
    }
    return null;
  });
  assert.ok(point, "no uncovered blank canvas point available for dragging");
  const before = await page.locator(".react-flow__viewport").evaluate((node) => node.style.transform);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + delta.x, point.y + delta.y, { steps: 10 });
  await page.mouse.up();
  await page.waitForFunction((previous) => document.querySelector(".react-flow__viewport")?.style.transform !== previous, before);
  return page.locator(".react-flow__viewport").evaluate((node) => node.style.transform);
}

async function assetNodeBoxes(page) {
  return page.locator(".mw-asset-node").evaluateAll((nodes) => nodes.map((node) => {
    const rect = node.getBoundingClientRect();
    return {
      label: node.getAttribute("aria-label") || "未命名资产",
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height
    };
  }));
}

function assertAssetNodesDoNotOverlap(boxes) {
  const byColumn = new Map();
  for (const box of boxes) {
    const key = Math.round(box.x / 8) * 8;
    const column = byColumn.get(key) || [];
    column.push(box);
    byColumn.set(key, column);
  }
  for (const column of byColumn.values()) {
    column.sort((a, b) => a.y - b.y);
    for (let index = 1; index < column.length; index += 1) {
      const previous = column[index - 1];
      const current = column[index];
      const gap = current.y - (previous.y + previous.height);
      assert.ok(gap >= 12, `${previous.label} 与 ${current.label} 的垂直间距只有 ${gap.toFixed(1)}px`);
    }
  }
}

async function prepareProject(page) {
  await page.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
  await page.locator("#loginUsername").fill("preview-admin");
  await page.locator("#loginPassword").fill("preview-only-password");
  await Promise.all([
    page.waitForURL(`${baseUrl}/`, { waitUntil: "networkidle" }),
    page.locator("#loginButton").click()
  ]);
  const existing = await page.evaluate(async () => {
    const response = await fetch("/api/mandrama/projects?limit=100", { credentials: "same-origin" });
    const payload = await response.json();
    return (Array.isArray(payload.projects) ? payload.projects : []).find((project) => project.title === "自由画布验收项目") || null;
  });
  if (existing) return existing;
  const created = await page.evaluate(async () => {
    const response = await fetch("/api/mandrama/projects", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "自由画布验收项目" })
    });
    return { status: response.status, payload: await response.json() };
  });
  assert.equal(created.status, 201, "preview project creation failed");
  return created.payload.project;
}

async function createFreshProject(page) {
  const title = `新项目居中验收-${Date.now()}`;
  const created = await page.evaluate(async (projectTitle) => {
    const response = await fetch("/api/mandrama/projects", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: projectTitle })
    });
    return { status: response.status, payload: await response.json() };
  }, title);
  assert.equal(created.status, 201, "fresh preview project creation failed");
  return created.payload.project;
}

async function openCanvas(page, projectId) {
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator('.nav-item[data-view="mandramaView"]').click();
  await page.locator(".mandrama-entry").waitFor({ state: "visible" });
  const projectButton = page.locator(`[data-project-id="${projectId}"][data-action="resume-project"], [data-project-id="${projectId}"][data-action="select-project"]`).first();
  await projectButton.click();
  await page.locator(".mandrama-workbench .react-flow__pane").waitFor({ state: "visible" });
  await page.locator("#projectConversationDock").waitFor({ state: "visible" });
}

async function verifyLateCanvasHydrationPreservesUserViewport(page, projectId) {
  const canvasViewPattern = `**/api/mandrama/projects/${projectId}/canvas-view`;
  let releaseCanvasView;
  let markCanvasViewRequested;
  let markCanvasViewHydrated;
  const releaseGate = new Promise((resolve) => { releaseCanvasView = resolve; });
  const canvasViewRequested = new Promise((resolve) => { markCanvasViewRequested = resolve; });
  const canvasViewHydrated = new Promise((resolve) => { markCanvasViewHydrated = resolve; });
  const holdCanvasView = async (route) => {
    if (route.request().method() !== "GET") {
      await route.fallback();
      return;
    }
    const responsePromise = route.fetch();
    markCanvasViewRequested();
    await releaseGate;
    const response = await responsePromise;
    await route.fulfill({ response });
    markCanvasViewHydrated();
  };

  await page.route(canvasViewPattern, holdCanvasView);
  try {
    await openCanvas(page, projectId);
    await canvasViewRequested;
    const userViewport = await dragBlankCanvas(page);
    releaseCanvasView();
    await canvasViewHydrated;
    await page.waitForTimeout(180);
    const afterHydration = await page.locator(".react-flow__viewport").evaluate((node) => node.style.transform);
    assert.equal(afterHydration, userViewport, "late canvas hydration must not overwrite a viewport already moved by the user");
  } finally {
    releaseCanvasView?.();
    await page.unroute(canvasViewPattern, holdCanvasView);
  }
}

async function verifyNewProjectOnboardingAndCanvasRemoval(page, projectId) {
  await openCanvas(page, projectId);
  await page.waitForTimeout(180);
  const projectNode = page.locator(".mw-node--project").first();
  const [nodeBox, dockBox, surfaceBox] = await Promise.all([
    projectNode.boundingBox(),
    page.locator("#projectConversationDock").boundingBox(),
    page.locator(".mw-flow-surface").boundingBox()
  ]);
  assert.ok(nodeBox && dockBox && surfaceBox, "new project onboarding boxes are unavailable");
  const expectedX = dockBox.x + dockBox.width + ((surfaceBox.x + surfaceBox.width - dockBox.x - dockBox.width) / 2);
  const expectedY = surfaceBox.y + (surfaceBox.height / 2);
  assert.ok(Math.abs(nodeBox.x + nodeBox.width / 2 - expectedX) <= 40, "first project card is not horizontally centered in the usable canvas");
  assert.ok(Math.abs(nodeBox.y + nodeBox.height / 2 - expectedY) <= 40, "first project card is not vertically centered in the usable canvas");

  const movedViewport = await dragBlankCanvas(page, { x: -80, y: -40 });
  await projectNode.click();
  await page.waitForTimeout(220);
  assert.equal(await page.locator(".react-flow__viewport").evaluate((node) => node.style.transform), movedViewport, "clicking the first card moved the viewport back");

  const assetNode = page.locator(".mw-asset-node").first();
  const assetLabel = await assetNode.getAttribute("aria-label");
  await assetNode.click({ button: "right" });
  const removeButton = page.getByRole("button", { name: "从画布移除" });
  await removeButton.waitFor({ state: "visible" });
  assert.equal(await removeButton.isEnabled(), true, "system canvas node removal is disabled");
  await removeButton.click();
  await page.locator(`.mw-asset-node[aria-label="${assetLabel}"]`).waitFor({ state: "detached" });
  const undoButton = page.getByRole("button", { name: "撤回上一步" });
  assert.equal(await undoButton.isEnabled(), true, "canvas removal did not create an undo step");
  await undoButton.click();
  await page.locator(`.mw-asset-node[aria-label="${assetLabel}"]`).waitFor({ state: "visible" });
  return { node: roundedBox(nodeBox), expectedCenter: { x: expectedX, y: expectedY }, assetLabel };
}

async function mockProjectConversations(page, projectId, conversationRecords = null) {
  const tracker = { created: [], submitted: [] };
  const defaultRecords = [
    { id: "conversation-1", projectId, title: "把第十一集拆成资产和分镜", updatedAt: "2026-08-28T06:30:00Z", latestRunStatus: "completed" },
    { id: "conversation-2", projectId, title: "检查角色母版与镜头引用", updatedAt: "2026-08-28T05:20:00Z", latestRunStatus: "completed" },
    { id: "conversation-3", projectId, title: "生成静态分镜提示词方案", updatedAt: "2026-08-27T12:00:00Z", latestRunStatus: "idle" }
  ];
  const records = Array.isArray(conversationRecords) ? [...conversationRecords] : defaultRecords;
  await page.route("**/api/agent/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "GET" && url.pathname === "/api/agent/conversations" && url.searchParams.get("projectId") === projectId) {
      await route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify({ records }) });
      return;
    }
    if (request.method() === "POST" && url.pathname === "/api/agent/conversations") {
      const body = request.postDataJSON();
      const record = {
        id: `conversation-new-${tracker.created.length + 1}`,
        projectId,
        title: body.title,
        updatedAt: "2026-08-29T02:30:00Z",
        latestRunStatus: "queued"
      };
      tracker.created.push({ body, record });
      records.unshift(record);
      await route.fulfill({ status: 201, contentType: "application/json; charset=utf-8", body: JSON.stringify({ record }) });
      return;
    }
    const messagesMatch = url.pathname.match(/^\/api\/agent\/conversations\/([^/]+)\/messages$/);
    if (request.method() === "POST" && messagesMatch) {
      const conversationId = messagesMatch[1];
      const body = request.postDataJSON();
      tracker.submitted.push({ conversationId, body });
      const messages = [{ id: `message-user-${tracker.submitted.length}`, role: "user", content: body.content }];
      await route.fulfill({
        status: 202,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({ run: { id: `run-new-${tracker.submitted.length}`, conversationId, status: "queued", goal: body.content, messages } })
      });
      return;
    }
    if (request.method() === "GET" && messagesMatch) {
      const conversationId = messagesMatch[1];
      const messages = [
        { id: "message-1", role: "user", content: "先检查本集资产，再整理分镜方案。" },
        { id: "message-2", role: "assistant", content: "已完成角色、场景和道具缺口检查，接下来可以进入分镜拆解。" }
      ];
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({ messages, latestRun: { id: "run-1", conversationId, status: "completed", messages } })
      });
      return;
    }
    if (request.method() === "POST" && /^\/api\/agent\/conversations\/[^/]+\/read$/.test(url.pathname)) {
      await route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify({ ok: true }) });
      return;
    }
    if (request.method() === "GET" && /^\/api\/agent\/conversations\/[^/]+\/stream$/.test(url.pathname)) {
      await route.fulfill({ status: 200, contentType: "text/event-stream; charset=utf-8", body: ": preview ready\n\n" });
      return;
    }
    await route.fallback();
  });
  return tracker;
}

async function openProjectLibrary(page) {
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator('.nav-item[data-view="mandramaView"]').click();
  await page.locator(".mandrama-entry-header").waitFor({ state: "visible" });
  await page.locator(".mandrama-entry-projects").waitFor({ state: "visible" });
}

async function verifyProjectLibrary(page, viewport, screenshotName) {
  await page.setViewportSize(viewport);
  await page.waitForTimeout(120);

  const bodyClasses = await page.locator("body").getAttribute("class");
  assert.match(bodyClasses || "", /mandrama-project-entry-active/);
  assert.doesNotMatch(bodyClasses || "", /mandrama-workbench-active/);
  await page.locator(".app-layout > .sidebar").waitFor({ state: "visible" });
  await page.locator("#projectConversationDock").waitFor({ state: "hidden" });

  const sidebarBox = await page.locator(".app-layout > .sidebar").boundingBox();
  const headingBox = await page.locator(".mandrama-entry-heading").boundingBox();
  const trackBox = await page.locator(".mandrama-entry-projects").boundingBox();
  const createCardBox = await page.locator(".mandrama-entry-create-card").boundingBox();
  const projectCardBox = await page.locator('.mandrama-entry-project-card[data-action="resume-project"]').first().boundingBox();
  assert.ok(sidebarBox && headingBox && trackBox && createCardBox && projectCardBox);
  assert.ok(sidebarBox.width >= 180, `main sidebar width is ${sidebarBox.width}`);
  assert.ok(headingBox.x > sidebarBox.x + sidebarBox.width, "project heading overlaps the main sidebar");
  assert.ok(headingBox.y < 120, `project heading starts too low: ${headingBox.y}`);
  assert.ok(Math.abs(createCardBox.y - projectCardBox.y) <= 1, "create and project cards are not on one horizontal track");
  const trackStyle = await page.locator(".mandrama-entry-projects").evaluate((node) => {
    const style = getComputedStyle(node);
    return { display: style.display, overflowX: style.overflowX };
  });
  assert.equal(trackStyle.display, "flex");
  assert.ok(["auto", "scroll"].includes(trackStyle.overflowX));
  assert.equal(await page.locator(".mandrama-entry-intro").count(), 0, "legacy hero must not return");

  const search = page.locator('.mandrama-entry-search input[name="projectSearch"]');
  await search.fill("不存在的项目关键词");
  await page.getByText("没有符合条件的项目").waitFor({ state: "visible" });
  await search.fill("");
  await page.locator('.mandrama-entry-project-card[data-action="resume-project"]').first().waitFor({ state: "visible" });
  await page.getByRole("button", { name: "已归档" }).click();
  assert.equal(await page.getByRole("button", { name: "已归档" }).getAttribute("aria-pressed"), "true");
  await page.getByRole("button", { name: "全部" }).click();
  assert.equal(await page.getByRole("button", { name: "全部" }).getAttribute("aria-pressed"), "true");

  await page.screenshot({ path: path.join(outputDir, screenshotName), fullPage: true });
  return {
    viewport,
    sidebar: roundedBox(sidebarBox),
    heading: roundedBox(headingBox),
    track: roundedBox(trackBox),
    createCard: roundedBox(createCardBox),
    projectCard: roundedBox(projectCardBox),
    trackStyle
  };
}

async function verifyViewport(page, viewport, screenshotName, conversationTracker) {
  await page.setViewportSize(viewport);
  await page.waitForTimeout(120);

  const dock = page.locator("#projectConversationDock");
  const assistantBody = page.locator("#projectConversationHost");
  const dockHeader = page.locator(".project-conversation-dock-head");
  const assistantTitle = page.locator("#projectConversationTitle");
  const projectFloat = page.locator(".mw-project-float");
  const canvas = page.locator("#projectProductionHost");
  const pane = page.locator(".react-flow__pane");
  const composer = page.locator("#projectConversationHost .agent-project-conversation-home .agent-composer");
  const recentHome = page.locator("#projectConversationHost .agent-project-conversation-home");
  const recentCards = page.locator("#projectConversationHost .agent-project-recent-card");

  const dockBox = await dock.boundingBox();
  const assistantBodyBox = await assistantBody.boundingBox();
  const headerBox = await dockHeader.boundingBox();
  const titleBox = await assistantTitle.boundingBox();
  const projectFloatBox = await projectFloat.boundingBox();
  const canvasBox = await canvas.boundingBox();
  const composerBox = await composer.boundingBox();
  const recentHomeBox = await recentHome.boundingBox();
  assert.ok(dockBox && assistantBodyBox && headerBox && titleBox && projectFloatBox && canvasBox && composerBox && recentHomeBox);

  if (viewport.width > 720) {
    const expectedDockWidth = Math.min(416, Math.max(352, viewport.width * 0.2));
    assert.ok(Math.abs(dockBox.width - expectedDockWidth) <= 1, `assistant width is ${dockBox.width}`);
    assert.ok(Math.abs(dockBox.x - 12) <= 1, `assistant x is ${dockBox.x}`);
    assert.ok(canvasBox.x <= 1, `canvas still starts after the conversation dock: ${canvasBox.x}`);
    assert.ok(Math.abs(canvasBox.width - viewport.width) <= 1, `canvas width is ${canvasBox.width}, expected ${viewport.width}`);
  }
  assert.ok(dockBox.y <= 13, `assistant starts too low: ${dockBox.y}`);
  assert.ok(canvasBox.y <= 1, `canvas starts too low: ${canvasBox.y}`);
  assert.ok(Math.abs((composerBox.y + composerBox.height) - (dockBox.y + dockBox.height - 12)) <= 3, "composer is not docked to bottom");
  assert.equal((await assistantTitle.textContent())?.trim(), "最近对话");
  assert.equal(await recentHome.isVisible(), true);
  assert.equal(await page.locator("#projectConversationHost .agent-workspace-main").isVisible(), false);
  assert.equal(await recentCards.count(), 3);
  const hostStyle = await assistantBody.evaluate((node) => {
    const style = getComputedStyle(node);
    return { borderTopWidth: style.borderTopWidth, backgroundColor: style.backgroundColor, boxShadow: style.boxShadow };
  });
  const dockStyle = await dock.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      borderTopWidth: style.borderTopWidth,
      borderRadius: style.borderRadius,
      backgroundColor: style.backgroundColor,
      boxShadow: style.boxShadow,
      backdropFilter: style.backdropFilter
    };
  });
  assert.equal(hostStyle.borderTopWidth, "0px", "assistant body must not draw a second inner frame");
  assert.equal(hostStyle.boxShadow, "none", "assistant body must not use a glass shadow");
  assert.equal(dockStyle.borderTopWidth, "1px", "assistant shell must keep one visible boundary");
  assert.equal(dockStyle.borderRadius, "18px", "assistant shell must use the floating-panel radius");
  assert.notEqual(dockStyle.backgroundColor, "rgba(0, 0, 0, 0)");
  assert.notEqual(dockStyle.boxShadow, "none", "assistant shell must separate gently from the canvas");
  assert.ok(["none", ""].includes(dockStyle.backdropFilter), "assistant shell must not use glass blur");
  assert.equal(await page.locator('[data-project-conversation-action="new"]').count(), 0, "history composer already owns new-conversation creation");
  assert.equal(await page.locator(".mw-toolbar").count(), 0);
  assert.equal(await page.locator(".mw-stage-rail").count(), 0);
  assert.equal(await page.locator(".mw-receipt-bar").count(), 0);
  assert.equal(await page.locator(".mw-floating-tools").count(), 1);
  assert.equal(await page.locator(".react-flow__minimap").count(), 0, "minimap should be opt-in");

  const undoButton = page.getByRole("button", { name: "撤回上一步" });
  const redoButton = page.getByRole("button", { name: "重做上一步" });
  await undoButton.waitFor({ state: "visible" });
  await redoButton.waitFor({ state: "visible" });
  assert.equal(await undoButton.isDisabled(), true, "empty history must disable undo");
  assert.equal(await redoButton.isDisabled(), true, "empty history must disable redo");
  const disabledToolStyle = await undoButton.evaluate((node) => ({
    opacity: Number(getComputedStyle(node).opacity),
    iconWidth: node.querySelector("svg")?.getBoundingClientRect().width || 0
  }));
  assert.ok(disabledToolStyle.opacity >= 0.7, `disabled undo is visually missing at opacity ${disabledToolStyle.opacity}`);
  assert.ok(disabledToolStyle.iconWidth >= 16, `disabled undo icon width is ${disabledToolStyle.iconWidth}`);

  if (viewport.width >= 1600) {
    const assetBoxes = await assetNodeBoxes(page);
    assertAssetNodesDoNotOverlap(assetBoxes);
    const directActionsContained = await page.locator(".mw-asset-direct-actions").evaluateAll((actions) => actions.every((action) => {
      const actionBox = action.getBoundingClientRect();
      const previewBox = action.closest(".mw-asset-preview")?.getBoundingClientRect();
      return previewBox
        && actionBox.top >= previewBox.top
        && actionBox.bottom <= previewBox.bottom
        && actionBox.left >= previewBox.left
        && actionBox.right <= previewBox.right;
    }));
    assert.equal(directActionsContained, true, "asset upload actions must stay inside their preview well");
    const noteNodes = page.locator(".mw-draft-node--text");
    const noteCount = await noteNodes.count();
    await page.getByRole("button", { name: "创建节点" }).click();
    await page.getByRole("menuitem").filter({ hasText: "文本" }).click();
    await page.waitForFunction((expected) => document.querySelectorAll(".mw-draft-node--text").length === expected, noteCount + 1);
    assert.equal(await undoButton.isDisabled(), false, "creating a node must enable undo");
    await undoButton.click();
    await page.waitForFunction((expected) => document.querySelectorAll(".mw-draft-node--text").length === expected, noteCount);
    assert.equal(await redoButton.isDisabled(), false, "undo must enable redo");
    await redoButton.click();
    await page.waitForFunction((expected) => document.querySelectorAll(".mw-draft-node--text").length === expected, noteCount + 1);
    await undoButton.click();
  }

  await recentCards.first().click();
  await page.locator("#projectConversationHost .agent-workspace-main").waitFor({ state: "visible" });
  assert.equal((await assistantTitle.textContent())?.trim(), "把第十一集拆成资产和分镜");
  const historyButton = page.locator("#projectConversationHistoryButton");
  assert.equal(await historyButton.evaluate((node) => node.classList.contains("is-back")), true, "conversation content must expose a back action");
  assert.equal(await page.locator("#projectConversationMenuButton").isHidden(), true, "menu logo must yield to the back action inside a conversation");
  assert.equal(await historyButton.locator(".project-conversation-back-glyph").isVisible(), true, "back glyph must be visible");
  await page.getByText("已完成角色、场景和道具缺口检查，接下来可以进入分镜拆解。").waitFor({ state: "visible" });
  if (viewport.width >= 1600) {
    await page.screenshot({ path: path.join(outputDir, "conversation-frame-1920x1080.png"), fullPage: true });
  }
  await historyButton.click();
  await recentHome.waitFor({ state: "visible" });
  assert.equal((await assistantTitle.textContent())?.trim(), "最近对话");
  assert.equal(await historyButton.evaluate((node) => node.classList.contains("is-back")), false, "history state must restore the history control");
  assert.equal(await page.locator("#projectConversationMenuButton").isVisible(), true, "history state must restore the menu logo");

  if (viewport.width >= 1600 && conversationTracker) {
    const newGoal = "为第十二集整理角色和场景资产";
    await composer.locator('textarea[name="goal"]').fill(newGoal);
    await composer.locator('button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector("#projectConversationTitle")?.textContent?.includes("第十二集"));
    assert.equal(conversationTracker.created.length, 1, "history composer must create exactly one new conversation");
    assert.equal(conversationTracker.created[0].body.title, newGoal, "new conversation title must come from its first message");
    assert.equal(conversationTracker.submitted.length, 1, "new conversation must receive the first message");
    assert.equal(conversationTracker.submitted[0].conversationId, conversationTracker.created[0].record.id);
    await historyButton.click();
    await recentHome.waitFor({ state: "visible" });
  }

  if (viewport.width >= 1600) {
    const assetNodes = page.locator(".mw-asset-node");
    const assetCount = await assetNodes.count();
    let visibleAsset = null;
    let assetClickPosition = null;
    for (let pass = 0; pass < 2 && !visibleAsset; pass += 1) {
      if (pass === 1) {
        await page.locator(".react-flow__controls-fitview").click();
        await page.waitForTimeout(280);
      }
      for (let index = 0; index < assetCount; index += 1) {
        const candidate = assetNodes.nth(index);
        const box = await candidate.boundingBox();
        if (box && box.x + box.width > 420 && box.x < viewport.width - 80 && box.y >= 70 && box.y + 80 <= viewport.height) {
          visibleAsset = candidate;
          assetClickPosition = {
            x: Math.min(box.width - 20, Math.max(20, viewport.width - box.x - 100)),
            y: Math.min(box.height - 20, 80)
          };
          break;
        }
      }
    }
    assert.ok(visibleAsset, "no visible asset node available for attached editor verification");
    await visibleAsset.click({ position: assetClickPosition });
    await page.locator(".mw-generation-panel").waitFor({ state: "visible" });
    assert.equal(await page.locator(".mw-dialog-backdrop").count(), 0, "asset editor must not open a centered modal backdrop");
    const panelStyle = await page.locator(".mw-generation-panel").evaluate((node) => ({ position: getComputedStyle(node).position }));
    assert.equal(panelStyle.position, "absolute");
    const zoomBefore = {
      asset: await visibleAsset.boundingBox(),
      panel: await page.locator(".mw-generation-panel").boundingBox()
    };
    assert.ok(zoomBefore.asset && zoomBefore.panel, "asset editor and source card must both have measurable bounds");
    assert.ok(Math.abs((zoomBefore.panel.x + zoomBefore.panel.width / 2) - (zoomBefore.asset.x + zoomBefore.asset.width / 2)) < 3, "asset editor must center on its source card");
    assert.ok(zoomBefore.panel.y > zoomBefore.asset.y + zoomBefore.asset.height, "asset editor must open below its source card without covering it");
    await page.locator(".react-flow__controls-zoomout").click();
    await page.waitForTimeout(180);
    const zoomAfter = {
      asset: await visibleAsset.boundingBox(),
      panel: await page.locator(".mw-generation-panel").boundingBox()
    };
    assert.ok(zoomAfter.asset && zoomAfter.panel, "asset editor and source card must remain visible after zooming");
    const assetScale = zoomAfter.asset.width / zoomBefore.asset.width;
    const panelScale = zoomAfter.panel.width / zoomBefore.panel.width;
    assert.ok(assetScale < 0.95, `asset card should shrink after zooming out, got ${assetScale}`);
    assert.ok(Math.abs(assetScale - panelScale) < 0.03, `asset editor must scale with its card: card=${assetScale}, editor=${panelScale}`);
    assert.ok(Math.abs((zoomAfter.panel.x + zoomAfter.panel.width / 2) - (zoomAfter.asset.x + zoomAfter.asset.width / 2)) < 3, "asset editor must stay centered on its source card after zooming");
    assert.ok(zoomAfter.panel.y > zoomAfter.asset.y + zoomAfter.asset.height, "asset editor must stay below its source card after zooming");
    await page.screenshot({ path: path.join(outputDir, "asset-editor-1920x1080.png"), fullPage: true });
    await clickBlankCanvas(page);
    await page.locator(".mw-generation-panel").waitFor({ state: "detached" });

    for (const kindLabel of ["角色", "场景", "道具"]) {
      const sourceCard = page.locator(`.mw-asset-node[aria-label^="${kindLabel}："]`).first();
      assert.ok(await sourceCard.count(), `${kindLabel}卡必须存在`);
      await sourceCard.evaluate((node) => node.click());
      const generationPanel = page.locator(".mw-generation-panel");
      await generationPanel.waitFor({ state: "visible" });
      const sourceBox = await sourceCard.boundingBox();
      const panelBox = await generationPanel.boundingBox();
      assert.ok(sourceBox && panelBox, `${kindLabel}卡与生图面板必须可测量`);
      assert.ok(Math.abs((panelBox.x + panelBox.width / 2) - (sourceBox.x + sourceBox.width / 2)) < 3, `${kindLabel}生图面板必须以卡片中心线居中`);
      assert.ok(panelBox.y > sourceBox.y + sourceBox.height, `${kindLabel}生图面板必须位于卡片正下方且不遮挡卡片`);
      await generationPanel.locator("header button").evaluate((node) => node.click());
      await generationPanel.waitFor({ state: "detached" });
    }

    const stageNode = page.locator(".mw-node--series").first();
    await stageNode.click();
    await page.locator(".mandrama-stage-sheet").waitFor({ state: "visible" });
    const switchAsset = page.locator('.mw-asset-node[aria-label^="角色："]').first();
    await switchAsset.evaluate((node) => node.click());
    await page.locator(".mw-generation-panel").waitFor({ state: "visible" });
    await page.locator(".mandrama-stage-sheet").waitFor({ state: "detached" });
    assert.equal(await page.locator(".mw-generation-panel").count(), 1, "switching from a stage editor to an asset card must leave exactly one extension panel");
    await page.screenshot({ path: path.join(outputDir, "exclusive-editor-switch-1920x1080.png"), fullPage: true });
    await page.locator(".mw-generation-panel header button").evaluate((node) => node.click());
    await page.locator(".mw-generation-panel").waitFor({ state: "detached" });
    await dragBlankCanvas(page, { x: 120, y: 60 });
    const viewportTransformBeforeStage = await page.locator(".react-flow__viewport").evaluate((node) => node.style.transform);
    await stageNode.click();
    await page.locator(".mandrama-stage-sheet").waitFor({ state: "visible" });
    await page.waitForTimeout(120);
    const viewportTransformAfterStage = await page.locator(".react-flow__viewport").evaluate((node) => node.style.transform);
    assert.equal(viewportTransformAfterStage, viewportTransformBeforeStage, "opening a stage editor must preserve the user's unsaved canvas viewport");
    assert.equal(await page.locator(".mandrama-stage-dialog-backdrop").count(), 0, "01-03 editor must not open a centered modal backdrop");
    const stageBefore = {
      source: await stageNode.boundingBox(),
      panel: await page.locator(".mandrama-stage-sheet").boundingBox()
    };
    assert.ok(stageBefore.source && stageBefore.panel, "stage source node and editor must both have measurable bounds");
    assert.ok(Math.abs((stageBefore.panel.x + stageBefore.panel.width / 2) - (stageBefore.source.x + stageBefore.source.width / 2)) < 3, "01-03 editor must center on its source node");
    assert.ok(stageBefore.panel.y > stageBefore.source.y + stageBefore.source.height, "01-03 editor must open below its source node");
    await page.locator(".react-flow__controls-zoomin").click();
    await page.waitForTimeout(180);
    const stageAfter = {
      source: await stageNode.boundingBox(),
      panel: await page.locator(".mandrama-stage-sheet").boundingBox()
    };
    assert.ok(stageAfter.source && stageAfter.panel, "stage source node and editor must remain measurable after zooming");
    const stageNodeScale = stageAfter.source.width / stageBefore.source.width;
    const stagePanelScale = stageAfter.panel.width / stageBefore.panel.width;
    assert.ok(stageNodeScale > 1.05, `stage source node should grow after zooming in, got ${stageNodeScale}`);
    assert.ok(Math.abs(stageNodeScale - stagePanelScale) < 0.03, `stage editor must scale with its node: node=${stageNodeScale}, editor=${stagePanelScale}`);
    assert.ok(Math.abs((stageAfter.panel.x + stageAfter.panel.width / 2) - (stageAfter.source.x + stageAfter.source.width / 2)) < 3, "01-03 editor must stay centered after zooming");
    assert.ok(stageAfter.panel.y > stageAfter.source.y + stageAfter.source.height, "01-03 editor must stay below its source node after zooming");
    await page.screenshot({ path: path.join(outputDir, "stage-editor-1920x1080.png"), fullPage: true });
    await clickBlankCanvas(page);
    await page.locator(".mandrama-stage-sheet").waitFor({ state: "detached" });
  }

  await page.screenshot({ path: path.join(outputDir, screenshotName), fullPage: true });

  const before = {
    dock: roundedBox(dockBox),
    header: roundedBox(headerBox),
    title: roundedBox(titleBox),
    project: roundedBox(projectFloatBox)
  };
  const paneBox = await pane.boundingBox();
  assert.ok(paneBox);
  await page.mouse.move(paneBox.x + paneBox.width - 190, paneBox.y + paneBox.height - 170);
  await page.mouse.down();
  await page.mouse.move(paneBox.x + paneBox.width - 310, paneBox.y + paneBox.height - 240, { steps: 8 });
  await page.mouse.up();
  await page.mouse.wheel(0, -420);
  await page.waitForTimeout(100);

  const after = {
    dock: roundedBox(await dock.boundingBox()),
    header: roundedBox(await dockHeader.boundingBox()),
    title: roundedBox(await assistantTitle.boundingBox()),
    project: roundedBox(await projectFloat.boundingBox())
  };
  assertFixed(before.dock, after.dock, "assistant");
  assertFixed(before.header, after.header, "assistantHeader");
  assertFixed(before.title, after.title, "assistantTitle");
  assertFixed(before.project, after.project, "projectTitle");

  await page.locator("#projectConversationMenuButton").click();
  await page.locator("#projectConversationMenu").waitFor({ state: "visible" });
  await clickBlankCanvas(page);
  await page.locator("#projectConversationMenu").waitFor({ state: "hidden" });

  await page.getByRole("button", { name: "筛选生产阶段" }).click();
  await page.locator(".mw-stage-panel").waitFor({ state: "visible" });
  await clickBlankCanvas(page);
  await page.locator(".mw-stage-panel").waitFor({ state: "hidden" });

  const overflow = await page.evaluate(() => ({
    x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    y: document.documentElement.scrollHeight - document.documentElement.clientHeight
  }));
  assert.ok(overflow.x <= 1 && overflow.y <= 1, `viewport overflow: ${JSON.stringify(overflow)}`);
  return { viewport, before, after, overflow };
}

async function verifyNarrowViewport(page, viewport, screenshotName) {
  await page.setViewportSize(viewport);
  await page.waitForTimeout(120);

  const dock = page.locator("#projectConversationDock");
  const header = page.locator(".project-conversation-dock-head");
  const composer = page.locator("#projectConversationHost .agent-project-conversation-home .agent-composer");
  const dockBox = await dock.boundingBox();
  const headerBox = await header.boundingBox();
  const composerBox = await composer.boundingBox();
  assert.ok(dockBox && headerBox && composerBox);
  assert.ok(dockBox.x >= 9 && dockBox.y >= 9, `narrow assistant inset is ${dockBox.x}, ${dockBox.y}`);
  assert.ok(dockBox.x + dockBox.width <= viewport.width - 9, "narrow assistant exceeds the right viewport edge");
  assert.ok(dockBox.y + dockBox.height <= viewport.height - 9, "narrow assistant exceeds the bottom viewport edge");
  assert.ok(composerBox.x >= dockBox.x + 8, "narrow composer escapes the assistant shell");
  assert.ok(composerBox.x + composerBox.width <= dockBox.x + dockBox.width - 8, "narrow composer exceeds the assistant shell");
  assert.ok(headerBox.width <= dockBox.width, "narrow header exceeds the assistant shell");

  const overflow = await page.evaluate(() => ({
    x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    y: document.documentElement.scrollHeight - document.documentElement.clientHeight
  }));
  assert.ok(overflow.x <= 1 && overflow.y <= 1, `narrow viewport overflow: ${JSON.stringify(overflow)}`);
  await page.screenshot({ path: path.join(outputDir, screenshotName), fullPage: true });
  return {
    viewport,
    dock: roundedBox(dockBox),
    header: roundedBox(headerBox),
    composer: roundedBox(composerBox),
    overflow
  };
}

async function verifyEmptyConversationState(page, viewport, screenshotName) {
  await page.setViewportSize(viewport);
  await page.waitForTimeout(120);

  const center = page.locator("#projectConversationHost .agent-project-conversation-home-center");
  const section = page.locator("#projectConversationHost .agent-project-recent-section.is-empty");
  const empty = page.locator("#projectConversationHost .agent-project-recent-list.is-empty .agent-empty");
  const emptyTitle = empty.locator("strong");
  const emptyHint = empty.locator("p");
  const composerTool = page.getByRole("button", { name: "引用", exact: true });
  const agentModeButton = page.getByRole("button", { name: "Agent", exact: true });
  const sendButton = page.getByRole("button", { name: "发送" });
  const createButton = page.getByRole("button", { name: "创建节点" });

  await section.waitFor({ state: "visible" });
  const centerBox = await center.boundingBox();
  const sectionBox = await section.boundingBox();
  assert.ok(centerBox && sectionBox);
  assert.ok(
    Math.abs((sectionBox.y + sectionBox.height / 2) - (centerBox.y + centerBox.height / 2)) <= 2,
    `empty conversation block is not vertically centered: center=${JSON.stringify(roundedBox(centerBox))} section=${JSON.stringify(roundedBox(sectionBox))}`
  );

  const emptyStyle = await empty.evaluate((node) => ({ textAlign: getComputedStyle(node).textAlign }));
  const titleStyle = await emptyTitle.evaluate((node) => ({
    fontSize: Number.parseFloat(getComputedStyle(node).fontSize),
    fontWeight: Number(getComputedStyle(node).fontWeight)
  }));
  const hintStyle = await emptyHint.evaluate((node) => ({
    fontSize: Number.parseFloat(getComputedStyle(node).fontSize),
    fontWeight: Number(getComputedStyle(node).fontWeight)
  }));
  assert.equal(emptyStyle.textAlign, "center");
  assert.ok(titleStyle.fontSize >= 16 && titleStyle.fontWeight >= 700, `empty title style is ${JSON.stringify(titleStyle)}`);
  assert.ok(hintStyle.fontSize >= 14 && hintStyle.fontWeight >= 600, `empty hint style is ${JSON.stringify(hintStyle)}`);

  const primaryIcon = await createButton.locator("svg").evaluate((node) => {
    const style = getComputedStyle(node);
    const box = node.getBoundingClientRect();
    return {
      width: box.width,
      height: box.height,
      opacity: Number(style.opacity),
      visibility: style.visibility,
      stroke: style.stroke,
      paths: node.querySelectorAll("path").length
    };
  });
  assert.ok(primaryIcon.width >= 20 && primaryIcon.height >= 20, `primary icon size is ${primaryIcon.width}x${primaryIcon.height}`);
  assert.equal(primaryIcon.opacity, 1);
  assert.equal(primaryIcon.visibility, "visible");
  assert.notEqual(primaryIcon.stroke, "none");
  assert.equal(primaryIcon.paths, 2);

  const toolBefore = await composerTool.evaluate((node) => getComputedStyle(node).backgroundColor);
  await composerTool.hover();
  await page.waitForTimeout(160);
  const toolAfter = await composerTool.evaluate((node) => getComputedStyle(node).backgroundColor);
  assert.notEqual(toolAfter, toolBefore, "composer tool hover has no visual feedback");
  await agentModeButton.focus();
  await page.keyboard.press("Tab");
  assert.equal(await sendButton.evaluate((node) => document.activeElement === node), true, "keyboard focus did not reach the send button");
  const sendFocus = await sendButton.evaluate((node) => ({
    outlineStyle: getComputedStyle(node).outlineStyle,
    outlineWidth: getComputedStyle(node).outlineWidth
  }));
  assert.equal(sendFocus.outlineStyle, "solid");
  assert.equal(sendFocus.outlineWidth, "2px");

  const createBefore = await createButton.evaluate((node) => getComputedStyle(node).backgroundColor);
  await createButton.hover();
  await page.waitForTimeout(160);
  const createAfter = await createButton.evaluate((node) => getComputedStyle(node).backgroundColor);
  assert.notEqual(createAfter, createBefore, "canvas primary tool hover has no visual feedback");

  await page.screenshot({ path: path.join(outputDir, screenshotName), fullPage: true });
  return { viewport, center: roundedBox(centerBox), section: roundedBox(sectionBox), primaryIcon, titleStyle, hintStyle };
}

try {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const desktopPage = await context.newPage();
  const project = await prepareProject(desktopPage);
  const freshProject = await createFreshProject(desktopPage);
  await openProjectLibrary(desktopPage);
  const library = await verifyProjectLibrary(desktopPage, { width: 1920, height: 1080 }, "project-library-1920x1080.png");
  const hydrationRacePage = await context.newPage();
  await mockProjectConversations(hydrationRacePage, project.id);
  await verifyLateCanvasHydrationPreservesUserViewport(hydrationRacePage, project.id);
  await hydrationRacePage.close();
  const onboardingPage = await context.newPage();
  await mockProjectConversations(onboardingPage, freshProject.id, []);
  const onboarding = await verifyNewProjectOnboardingAndCanvasRemoval(onboardingPage, freshProject.id);
  await onboardingPage.screenshot({ path: path.join(outputDir, "new-project-onboarding-1920x1080.png"), fullPage: true });
  await onboardingPage.close();
  const desktopConversationTracker = await mockProjectConversations(desktopPage, project.id);
  await openCanvas(desktopPage, project.id);
  const desktop = await verifyViewport(desktopPage, { width: 1920, height: 1080 }, "floating-canvas-1920x1080.png", desktopConversationTracker);
  await desktopPage.close();

  const compactPage = await context.newPage();
  await mockProjectConversations(compactPage, project.id);
  await openCanvas(compactPage, project.id);
  const compact = await verifyViewport(compactPage, { width: 1366, height: 768 }, "floating-canvas-1366x768.png");
  await compactPage.close();

  const emptyPage = await context.newPage();
  await mockProjectConversations(emptyPage, project.id, []);
  await openCanvas(emptyPage, project.id);
  const empty = await verifyEmptyConversationState(emptyPage, { width: 1366, height: 768 }, "floating-canvas-empty-1366x768.png");
  await emptyPage.close();

  const tabletPage = await context.newPage();
  await mockProjectConversations(tabletPage, project.id);
  await openCanvas(tabletPage, project.id);
  const tablet = await verifyNarrowViewport(tabletPage, { width: 1024, height: 768 }, "floating-canvas-1024x768.png");
  await tabletPage.close();

  const mobilePage = await context.newPage();
  await mockProjectConversations(mobilePage, project.id);
  await openCanvas(mobilePage, project.id);
  const mobile = await verifyNarrowViewport(mobilePage, { width: 390, height: 844 }, "floating-canvas-390x844.png");
  await mobilePage.close();

  process.stdout.write(`${JSON.stringify({ library, onboarding, desktop, compact, empty, tablet, mobile })}\n`);
  await context.close();
} finally {
  await browser.close();
}
