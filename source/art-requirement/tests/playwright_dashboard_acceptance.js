async (page) => {
  const baseUrl = await page.evaluate(() => location.origin);
  const samplePath = "samples/示例需求表.csv";
  const screenshots = {
    desktop: "docs/项目需求拆解与研发协同平台_v0.7.0_桌面端_1440x900_20260720.png",
    tablet: "docs/项目需求拆解与研发协同平台_v0.7.0_平板端_768x900_20260720.png",
    mobile: "docs/项目需求拆解与研发协同平台_v0.7.0_移动端_390x844_20260720.png",
  };
  const browserMessages = [];
  const pageErrors = [];

  const assert = (condition, message) => {
    if (!condition) throw new Error(message);
  };

  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type())) {
      browserMessages.push({ type: message.type(), text: message.text() });
    }
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  const readDashboard = async () => {
    const response = await page.request.get(`${baseUrl}/api/dashboard?days=7`);
    assert(response.ok(), `仪表盘接口失败：${response.status()}`);
    return response.json();
  };

  const waitForIdle = async (selector) => {
    await page.waitForFunction((target) => !document.querySelector(target)?.hasAttribute("aria-busy"), selector);
  };

  const setLegacyInsightsOpen = async (open) => {
    await page.locator("#legacyDemandInsights").evaluate((element, value) => { element.open = value; }, open);
  };

  const assertNoHorizontalOverflow = async (label) => {
    const dimensions = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    assert(
      dimensions.scrollWidth === dimensions.clientWidth,
      `${label} 存在页面级横向溢出：${dimensions.scrollWidth - dimensions.clientWidth}px`,
    );
  };

  const baseline = await readDashboard();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => location.hash === "#workspace");
  await page.locator("#workspaceProjectGrid [data-enter-project]").first().click();
  await page.waitForFunction(() => /^#project\/\d+\/overview$/.test(location.hash));
  await page.waitForFunction(() => document.querySelector('[data-dashboard-metric="batchCount"] [data-dashboard-value]')?.textContent !== "—");

  await page.locator('.project-hero a[href="#batches"]').click();
  await page.waitForFunction(() => location.hash === "#batches");
  await page.locator("#tablePath").waitFor({ state: "visible" });

  await page.locator("#tablePath").fill(samplePath);
  await page.locator("#importBtn").click();
  await waitForIdle("#importBtn");
  await page.waitForFunction(() => document.querySelectorAll("#itemsBody tr[data-item-id]").length === 2);
  const activeText = await page.locator("#activeBatchTop").textContent();
  const batchMatch = activeText.match(/^#(\d+)\s/);
  assert(batchMatch, `导入后没有活动批次：${activeText}`);
  const batchId = Number(batchMatch[1]);
  assert((await page.locator("#uiMessage").textContent()).includes("共 2 条需求"), "示例 CSV 没有导入 2 条需求");

  await page.locator("#analyzeBtn").click();
  await waitForIdle("#analyzeBtn");
  await page.waitForFunction(() => [...document.querySelectorAll('#itemsBody [data-field="status"]')].every((field) => field.value === "待确认"));

  const firstRow = page.locator("#itemsBody tr[data-item-id]").first();
  const owner = firstRow.locator('[data-field="owner"]');
  await owner.fill("仪表盘验收负责人");
  await firstRow.locator("button").click();
  await page.waitForFunction(() => document.querySelector("#itemsBody tr[data-item-id] .row-feedback")?.textContent?.includes("已保存"));

  await page.locator("#exportBtn").click();
  await waitForIdle("#exportBtn");
  await page.locator("#exportResult").waitFor({ state: "visible" });
  const markdownPath = await page.locator("#markdownPath").textContent();
  const jsonPath = await page.locator("#jsonPath").textContent();
  assert(markdownPath.endsWith(".md") && jsonPath.endsWith(".json"), "确认稿没有生成 Markdown 和 JSON 路径");

  await page.locator('.platform-nav-link[data-platform-view="overview"]').click();
  await page.waitForFunction(() => /^#project\/\d+\/overview$/.test(location.hash));
  await setLegacyInsightsOpen(true);
  await page.waitForFunction((expected) => document.querySelector('[data-dashboard-metric="batchCount"] [data-dashboard-value]')?.textContent === String(expected), baseline.summary.batchCount + 1);
  const current = await readDashboard();
  assert(current.summary.batchCount === baseline.summary.batchCount + 1, "导入后批次数没有增加 1");
  assert(current.summary.itemCount === baseline.summary.itemCount + 2, "导入后需求数没有增加 2");
  assert(current.summary.exportCount === baseline.summary.exportCount + 1, "导出后导出记录没有增加 1");

  const matchingActivity = page.locator(`.activity-item[data-batch-id="${batchId}"]`).first();
  await matchingActivity.waitFor({ state: "visible" });
  await matchingActivity.click();
  await page.waitForFunction((id) => document.querySelector("#activeBatchTop")?.textContent?.startsWith(`#${id} `), batchId);
  assert(page.url().includes("#batches"), "最近活动没有打开对应批次");

  await page.locator('.platform-nav-link[data-platform-view="overview"]').click();
  await page.waitForFunction(() => /^#project\/\d+\/overview$/.test(location.hash));
  await setLegacyInsightsOpen(false);
  await page.locator('a[href="#workspace"]').first().click();
  await page.waitForFunction(() => location.hash === "#workspace");
  await page.evaluate(() => window.scrollTo(0, 0));

  await page.setViewportSize({ width: 1440, height: 900 });
  await assertNoHorizontalOverflow("1440×900");
  const firstFold = await page.evaluate(() => ({
    summaryCount: document.querySelectorAll("#workspaceSummary article").length,
    projectCount: document.querySelectorAll("#workspaceProjectGrid [data-project-card]").length,
    workspaceVisible: !document.querySelector("#workspaceView")?.hidden,
    panelCount: document.querySelectorAll("[data-platform-panel]").length,
  }));
  assert(firstFold.summaryCount === 5, "工作台没有显示项目组合统计");
  assert(firstFold.projectCount >= 1 && firstFold.workspaceVisible, "桌面首屏没有显示可进入的项目卡片");
  assert(firstFold.panelCount === 8, "TAPD 风格项目工作区数量不完整");
  await page.screenshot({ path: screenshots.desktop, fullPage: true });

  await page.setViewportSize({ width: 768, height: 900 });
  await page.waitForTimeout(250);
  await assertNoHorizontalOverflow("768×900");
  await page.screenshot({ path: screenshots.tablet, fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  assert(await page.locator("#sidebarBackdrop").isHidden(), "移动端截图前导航遮罩仍可见");
  await assertNoHorizontalOverflow("390×844");
  await page.screenshot({ path: screenshots.mobile, fullPage: true });

  assert(browserMessages.length === 0, `浏览器控制台出现错误或警告：${JSON.stringify(browserMessages)}`);
  assert(pageErrors.length === 0, `页面出现未捕获异常：${JSON.stringify(pageErrors)}`);

  return {
    ok: true,
    batchId,
    importedItems: 2,
    markdownPath,
    jsonPath,
    dashboard: current.summary,
    screenshots,
  };
}
