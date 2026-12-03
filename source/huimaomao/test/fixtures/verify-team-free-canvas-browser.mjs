import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { fixturePassword, startTeamFixture, teamFixturePng } from "./team-workspace-server.mjs";

const owner = "team-owner";
const editor = "team-editor";
const viewer = "team-viewer";
const root = "/api/creative/projects";
const fixture = await startTeamFixture({ imageCatalogFixture: true });
let browser;

try {
  const errors = [];
  const external = [];
  const creativeRequests = [];
  const pickerRequests = [];
  const api = async (account, method, path, body, expected = 200) => {
    const result = await fixture.api(account, method, path, body);
    assert.equal(result.status, expected, `${method} ${path}: ${JSON.stringify(result.data)}`);
    return result.data;
  };
  let { team } = await api(owner, "POST", "/api/teams", {
    name: "画布联调团队", operationId: "browser-canvas-team", seatLimit: 3, projectLimit: 4
  }, 201);
  for (const [username, role] of [[editor, "editor"], [viewer, "viewer"]]) {
    ({ team } = await api(owner, "POST", `/api/teams/${team.id}/commands`, {
      action: "member.add", username, role, expectedRevision: team.revision, operationId: `browser-canvas-add-${role}`
    }));
  }
  const { project } = await api(owner, "POST", "/api/mandrama/projects", {
    teamId: team.id, expectedTeamRevision: team.revision, title: "画布联调项目", operationId: "browser-canvas-project",
    canvasMode: "free", entryIntent: "assets"
  }, 201);
  const teamQuery = `teamId=${encodeURIComponent(team.id)}`;
  async function seedCanvas(title, query = "") {
    return api(editor, "POST", `${root}${query}`, {
      launchId: `browser-${title}`, title, pixelCanvas: { source: { type: "blank" } }
    });
  }
  const personal = await seedCanvas("personal-canvas");
  const ungrouped = await seedCanvas("ungrouped-team-canvas", `?${teamQuery}`);

  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROME_EXECUTABLE || "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true
  });
  async function openPage(account, path) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const login = await context.request.post(`${fixture.base}/api/auth/login`, {
      data: { username: account, password: fixturePassword }
    });
    assert.equal(login.status(), 200);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== fixture.base) {
        external.push(url.origin);
        return route.abort();
      }
      if (url.pathname === root || url.pathname.startsWith(`${root}/`)) {
        creativeRequests.push({ account, method: request.method(), url });
      }
      if (url.pathname === "/api/asset-library" && url.searchParams.get("projectAssigned") === "1") {
        pickerRequests.push({ url, teamId: request.headers()["x-hmm-team-id"] });
      }
      return route.continue();
    });
    const response = await page.goto(`${fixture.base}${path}`);
    assert.equal(response.status(), 200, response.ok() ? undefined : await response.text());
    assert.equal(await page.locator("#viewTitle").count(), 1);
    return page;
  }
  function canvasUrl(url, { projectId = null, assetProjectId = null, teamId = team.id } = {}) {
    return url.searchParams.get("view") === "freeCanvasView"
      && url.searchParams.get("projectId") === projectId
      && url.searchParams.get("assetProjectId") === assetProjectId
      && url.searchParams.get("teamId") === teamId;
  }
  const assetQuery = `projectId=${encodeURIComponent(project.id)}`;
  const assetContext = await api(editor, "GET", `/api/asset-library?${assetQuery}`);
  assert.equal(assetContext.workspace.teamId, team.id);
  const writer = await openPage(editor, `/?view=assetLibraryView&assetProjectId=${encodeURIComponent(project.id)}`);
  await writer.locator("#viewSubtitle").filter({ hasText: "团队 · 画布联调团队" }).waitFor().catch(async error => {
    throw new Error(`${error.message}\nPage: ${writer.url()}\n${JSON.stringify(await writer.evaluate(() => ({
      title: document.querySelector("#viewTitle")?.textContent,
      subtitle: document.querySelector("#viewSubtitle")?.textContent,
      status: document.querySelector("#assetLibraryStatus")?.textContent
    })))}\nBrowser errors: ${JSON.stringify(errors)}`, { cause: error });
  });
  await writer.locator("#assetLibraryUploadInput").setInputFiles({
    name: "团队启动图.png", mimeType: "image/png", buffer: teamFixturePng
  });
  await writer.getByText("团队启动图.png", { exact: true }).first().waitFor();
  await writer.locator('[data-action="free-canvas-project"]').click();
  await writer.waitForURL(url => canvasUrl(url, { assetProjectId: project.id }));
  await writer.getByRole("heading", { name: "画布联调项目 · 项目画布", exact: true }).waitFor();
  await writer.getByText("这个项目还没有画布。", { exact: true }).waitFor();
  assert.equal(await writer.getByRole("link", { name: /ungrouped-team-canvas|personal-canvas/ }).count(), 0);

  const created = writer.waitForResponse(response => response.request().method() === "POST"
    && new URL(response.url()).pathname === root);
  await writer.getByRole("button", { name: "新建画布", exact: true }).click();
  const creation = await created;
  assert.equal(creation.status(), 200, await creation.text());
  assert.equal(new URL(creation.url()).searchParams.get("teamId"), team.id);
  const snapshot = await creation.json();
  const projectPath = `${root}/${encodeURIComponent(snapshot.project.id)}`;
  const editorLocation = url => canvasUrl(url, { projectId: snapshot.project.id, assetProjectId: project.id });
  await writer.waitForURL(editorLocation);
  const addText = writer.getByRole("button", { name: "添加文字（T）", exact: true });
  const saved = writer.waitForResponse(response => response.request().method() === "PATCH"
    && new URL(response.url()).pathname === `${projectPath}/pixel-canvas`);
  await addText.click();
  const save = await saved;
  assert.equal(save.status(), 200, await save.text());
  assert.equal(new URL(save.url()).searchParams.get("teamId"), team.id);
  const savedCanvas = await save.json();
  assert.equal(savedCanvas.pixelCanvas.document.layers.filter(layer => layer.type === "text").length, 1);
  await writer.reload();
  await writer.waitForURL(editorLocation);
  await writer.getByRole("button", { name: "从素材库添加图片", exact: true }).click();
  const picker = writer.locator(".asset-library-picker");
  await picker.getByText("团队启动图.png", { exact: true }).first().waitFor();
  assert.equal(pickerRequests.at(-1)?.teamId, team.id);
  assert.equal(pickerRequests.at(-1)?.url.searchParams.get("projectId"), project.id);
  await picker.getByRole("button", { name: "关闭", exact: true }).click();
  await writer.goBack();
  await writer.waitForURL(url => canvasUrl(url, { assetProjectId: project.id }));
  await writer.getByRole("link", { name: /画布联调项目 · 自由画布/ }).waitFor();
  await writer.goBack();
  await writer.locator("#viewSubtitle").filter({ hasText: "团队 · 画布联调团队" }).waitFor();
  await writer.locator('[data-action="select"]').click();
  await writer.locator(".asset-library-card-select").first().click();
  await writer.getByRole("button", { name: "加入已有画布", exact: true }).click();
  const choose = writer.getByRole("dialog", { name: "加入已有画布" });
  await choose.getByRole("option", { name: "画布联调项目 · 自由画布" }).waitFor({ state: "attached" });
  assert.equal(await choose.getByRole("option").count(), 1);
  await choose.getByRole("button", { name: "加入选定画布", exact: true }).click();
  await writer.waitForURL(editorLocation);
  const inserted = await api(editor, "GET", `${projectPath}?${teamQuery}`);
  assert.equal(inserted.pixelCanvas.document.layers.filter(layer => layer.type === "image").length, 1);
  await writer.getByRole("button", { name: "返回创意工作区", exact: true }).click();
  await writer.waitForURL(url => canvasUrl(url, { assetProjectId: project.id }));
  await writer.getByRole("button", { name: "团队全部画布", exact: true }).click();
  await writer.waitForURL(url => canvasUrl(url));
  const teamLink = writer.getByRole("link", { name: /ungrouped-team-canvas/ });
  await teamLink.waitFor();
  assert.ok((await teamLink.getAttribute("href")).includes(encodeURIComponent(team.id)));
  assert.equal(await writer.getByRole("link", { name: /personal-canvas/ }).count(), 0);
  await teamLink.click();
  await writer.waitForURL(url => canvasUrl(url, { projectId: ungrouped.project.id }));
  await writer.getByRole("button", { name: "从素材库添加图片", exact: true }).click();
  await picker.getByText("团队启动图.png", { exact: true }).first().waitFor();
  assert.equal(pickerRequests.at(-1)?.teamId, team.id);
  assert.equal(pickerRequests.at(-1)?.url.searchParams.get("projectId"), null);

  const readOnly = await openPage(viewer, `/?view=freeCanvasView&assetProjectId=${encodeURIComponent(project.id)}&${teamQuery}`);
  await readOnly.getByRole("link", { name: /画布联调项目 · 自由画布/ }).waitFor();
  assert.equal(await readOnly.getByRole("button", { name: "新建画布", exact: true }).count(), 0);
  assert.equal(await readOnly.getByRole("button", { name: "更改归属", exact: true }).count(), 0);
  await readOnly.getByRole("link", { name: /画布联调项目 · 自由画布/ }).click();
  await readOnly.waitForURL(editorLocation);
  await readOnly.getByRole("button", { name: "返回创意工作区", exact: true }).waitFor();
  await readOnly.keyboard.press("t");
  assert.equal(await readOnly.getByRole("button", { name: "添加文字（T）", exact: true }).count(), 0);
  assert.equal(creativeRequests.some(request => request.account === viewer && request.method !== "GET"), false);

  const personalPage = await openPage(editor, "/?view=freeCanvasView");
  await personalPage.getByRole("link", { name: /personal-canvas/ }).waitFor();
  assert.equal(await personalPage.getByRole("link", { name: /ungrouped-team-canvas|画布联调项目 · 自由画布/ }).count(), 0);
  await personalPage.getByRole("link", { name: /personal-canvas/ }).click();
  await personalPage.waitForURL(url => canvasUrl(url, { projectId: personal.project.id, teamId: null }));
  await personalPage.getByRole("button", { name: "添加文字（T）", exact: true }).waitFor();
  assert.ok(creativeRequests.some(({ method, url }) => method === "GET"
    && url.pathname === `${root}/${personal.project.id}` && !url.searchParams.has("teamId")));
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log("Team free-canvas browser smoke passed: grouped launch, scoped save and reload, picker, existing canvas import, history, viewer, and personal scope.");
} finally {
  await browser?.close();
  await fixture.close();
}
