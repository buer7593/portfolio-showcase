async (page) => {
  const baseUrl = await page.evaluate(() => location.origin);
  const results = [];

  page.on("dialog", (dialog) => { void dialog.accept(); });

  const assert = (condition, message) => {
    if (!condition) throw new Error(message);
  };

  const openLegacyInsights = async () => {
    const details = page.locator("#legacyDemandInsights");
    if (await details.count()) await details.evaluate((element) => { element.open = true; });
  };

  const waitUntil = async (predicate, message, timeout = 5000) => {
    const started = Date.now();
    while (!predicate()) {
      if (Date.now() - started > timeout) throw new Error(message);
      await page.waitForTimeout(25);
    }
  };

  const dashboardPayload = (days, overrides = {}) => ({
    ok: true,
    generatedAt: "2026-07-15 12:00:00",
    rangeDays: days,
    summary: {
      batchCount: 2,
      itemCount: days,
      pendingCount: 1,
      confirmedCount: 1,
      exportedStatusCount: 0,
      attachmentCount: 0,
      exportCount: 1,
      weekCreatedCount: 2,
      weekUpdatedCount: 1,
      ...(overrides.summary || {}),
    },
    typeDistribution: overrides.typeDistribution ?? [{ label: "特效", count: 1 }],
    trend: overrides.trend ?? Array.from({ length: days }, (_, index) => ({
      date: `2026-07-${String(16 - days + index).padStart(2, "0")}`,
      created: index === days - 1 ? 1 : 0,
      updated: 0,
      exported: 0,
    })),
    recentActivity: overrides.recentActivity ?? [],
    recentBatches: overrides.recentBatches ?? [],
  });

  const reset = async () => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.goto(`${baseUrl}/?scenario=${Date.now()}#batches`, { waitUntil: "domcontentloaded" });
    await page.locator(".batch-item").first().waitFor();
    await page.waitForFunction(() => {
      const top = document.querySelector("#activeBatchTop");
      const rows = document.querySelectorAll("#itemsBody tr");
      return top && /^#\d+/.test(top.textContent || "") && rows.length > 0;
    });
  };

  let batchResponse = await page.request.get(`${baseUrl}/api/batches`);
  let batchData = await batchResponse.json();
  const samplePath = "samples/示例需求表.csv";
  while (batchData.batches.length < 2) {
    const seeded = await page.request.post(`${baseUrl}/api/import/table`, { data: { path: samplePath } });
    assert(seeded.ok(), `无法为韧性检查创建测试批次：${seeded.status()}`);
    batchResponse = await page.request.get(`${baseUrl}/api/batches`);
    batchData = await batchResponse.json();
  }
  assert(batchData.batches.length >= 2, "韧性检查至少需要两个现有批次");
  const [batchB, batchA] = batchData.batches;
  const itemsA = (await (await page.request.get(`${baseUrl}/api/requirements?batchId=${batchA.id}`)).json()).items;
  const itemsB = (await (await page.request.get(`${baseUrl}/api/requirements?batchId=${batchB.id}`)).json()).items;
  assert(itemsA.length > 0 && itemsB.length > 0, "两个批次都必须包含需求项");

  const scenario = async (name, run) => {
    const originalViewport = page.viewportSize() || { width: 1440, height: 900 };
    try {
      await reset();
      await run();
      results.push({ name, ok: true });
    } catch (error) {
      results.push({ name, ok: false, error: error.message });
    } finally {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await page.setViewportSize(originalViewport);
    }
  };

  await scenario("stale batch response is discarded", async () => {
    let releaseA;
    let aStarted = false;
    let aFinished = false;
    let bFinished = false;
    const gateA = new Promise((resolve) => { releaseA = resolve; });

    await page.route("**/api/requirements?batchId=*", async (route) => {
      const match = route.request().url().match(/[?&]batchId=(\d+)/);
      const id = match ? Number(match[1]) : 0;
      if (id === Number(batchA.id)) {
        aStarted = true;
        await gateA;
        const response = await route.fetch();
        await route.fulfill({ response });
        aFinished = true;
        return;
      }
      const response = await route.fetch();
      await route.fulfill({ response });
      if (id === Number(batchB.id)) bFinished = true;
    });

    await page.locator(`.batch-item[data-batch-id="${batchA.id}"]`).click();
    await waitUntil(() => aStarted, "批次 A 的延迟请求没有开始");
    await page.locator(`.batch-item[data-batch-id="${batchB.id}"]`).click();
    await waitUntil(() => bFinished, "批次 B 未在 A 释放前完成");
    await page.waitForFunction((id) => document.querySelector("#activeBatchTop")?.textContent?.startsWith(`#${id} `), batchB.id);
    releaseA();
    await waitUntil(() => aFinished, "批次 A 的延迟响应没有完成");
    await page.waitForTimeout(100);

    const activeText = await page.locator("#activeBatchTop").textContent();
    const visibleItemId = Number(await page.locator("#itemsBody tr").first().getAttribute("data-item-id"));
    assert(activeText.startsWith(`#${batchB.id} `), "迟到的 A 响应改变了活动批次");
    assert(visibleItemId === Number(itemsB[0].id), "迟到的 A 响应覆盖了批次 B 的表格");
  });

  await scenario("successful import survives followup load failure", async () => {
    const fakeBatch = { id: 99001, projectName: "韧性检查批次", sourceFile: "G:\\fake\\needs.csv" };
    const previousBatch = await page.locator("#activeBatchTop").textContent();
    await page.route("**/api/import/table", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ batch: fakeBatch, itemCount: 1 }) });
    });
    await page.route(`**/api/requirements?batchId=${fakeBatch.id}`, async (route) => {
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: "模拟加载失败" }) });
    });

    await page.locator("#tablePath").fill("G:\\fake\\needs.csv");
    await page.locator("#importBtn").click();
    await page.waitForFunction(() => !document.querySelector("#importBtn")?.hasAttribute("aria-busy"));
    const message = await page.locator("#uiMessage").textContent();
    const invalid = await page.locator("#tablePath").getAttribute("aria-invalid");
    const active = await page.locator("#activeBatchTop").textContent();
    assert(message.includes(`已导入批次 #${fakeBatch.id}`) && message.includes("加载失败"), "部分成功没有使用已创建语义");
    assert(!message.includes("需求表导入失败"), "部分成功被误报为导入失败");
    assert(invalid !== "true", "部分成功错误地将路径标为无效");
    assert(active === previousBatch, "后续加载失败不应替换原活动批次");
  });

  await scenario("dirty edits guard destructive actions", async () => {
    let analyzeCalls = 0;
    let exportCalls = 0;
    let importCalls = 0;
    await page.route("**/api/requirements/analyze", async (route) => {
      analyzeCalls += 1;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [] }) });
    });
    await page.route("**/api/export/confirmation", async (route) => {
      exportCalls += 1;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ batchId: batchB.id, markdownPath: "x.md", jsonPath: "x.json" }) });
    });
    await page.route("**/api/import/table", async (route) => {
      importCalls += 1;
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: "不应调用" }) });
    });

    const activeBefore = await page.locator("#activeBatchTop").textContent();
    const currentId = Number(activeBefore.match(/^#(\d+)/)[1]);
    const other = batchData.batches.find((batch) => Number(batch.id) !== currentId);
    const row = page.locator("#itemsBody tr").first();
    const dirtyField = row.locator('[data-field="title"]');
    const dirtyValue = `${await dirtyField.inputValue()}（未保存）`;
    await dirtyField.fill(dirtyValue);
    assert((await row.locator(".row-feedback").textContent()).includes("未保存"), "编辑后没有标记未保存");

    await page.locator(`.batch-item[data-batch-id="${other.id}"]`).click();
    assert(await page.locator("#activeBatchTop").textContent() === activeBefore, "未保存时仍切换了批次");
    assert(await dirtyField.evaluate((element) => document.activeElement === element), "阻止切批次后未聚焦脏字段");

    await page.locator("#analyzeBtn").click();
    await page.locator("#exportBtn").click();
    await page.locator("#tablePath").fill("G:\\fake\\guard.csv");
    await page.locator("#importBtn").click();
    assert(analyzeCalls === 0 && exportCalls === 0 && importCalls === 0, "未保存时仍发出了整理、导出或导入请求");
    assert(await dirtyField.inputValue() === dirtyValue, "阻止操作后编辑值丢失");

    await page.locator('.platform-nav-link[data-platform-view="overview"]').click();
    await openLegacyInsights();
    await page.waitForTimeout(80);
    assert(page.url().endsWith("#batches"), "未保存时地址没有恢复到批次视图");
    assert(await page.locator("#batchesView").evaluate((element) => !element.hidden), "未保存时批次视图被错误隐藏");
    assert(await dirtyField.inputValue() === dirtyValue, "阻止离开工作区后编辑值丢失");
    assert(await dirtyField.evaluate((element) => document.activeElement === element), "阻止离开工作区后未聚焦脏字段");
  });

  await scenario("saving disables and restores row fields", async () => {
    let releaseSave;
    let saveStarted = false;
    let saveFinished = false;
    const saveGate = new Promise((resolve) => { releaseSave = resolve; });
    const row = page.locator("#itemsBody tr").first();
    const itemId = Number(await row.getAttribute("data-item-id"));
    const currentItem = [...itemsA, ...itemsB].find((item) => Number(item.id) === itemId);
    const field = row.locator('[data-field="owner"]');
    await field.fill("韧性检查负责人");

    await page.route("**/api/requirements/update", async (route) => {
      saveStarted = true;
      const payload = route.request().postDataJSON();
      await saveGate;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...currentItem, ...payload.patch }),
      });
      saveFinished = true;
    });

    await row.locator("button").click();
    await waitUntil(() => saveStarted, "保存请求没有开始");
    const fieldsDisabled = await row.locator("[data-field]").evaluateAll((fields) => fields.every((field) => field.disabled));
    releaseSave();
    await waitUntil(() => saveFinished, "保存请求没有完成");
    await page.waitForFunction((id) => {
      const target = document.querySelector(`#itemsBody tr[data-item-id="${id}"]`);
      return target && [...target.querySelectorAll("[data-field]")].every((field) => !field.disabled);
    }, itemId);
    const fieldsRestored = await row.locator("[data-field]").evaluateAll((fields) => fields.every((field) => !field.disabled));
    assert(fieldsDisabled, "保存请求期间行字段没有全部禁用");
    assert(fieldsRestored, "保存完成后行字段没有恢复");
    assert((await row.locator(".row-feedback").textContent()).includes("已保存"), "保存成功反馈缺失");
  });

  await scenario("batch mutations are mutually exclusive", async () => {
    let analyzeStarted = false;
    let analyzeFinished = false;
    let exportCalls = 0;
    let updateCalls = 0;
    let releaseAnalyze;
    let releaseUnexpected;
    const analyzeGate = new Promise((resolve) => { releaseAnalyze = resolve; });
    const unexpectedGate = new Promise((resolve) => { releaseUnexpected = resolve; });
    const activeText = await page.locator("#activeBatchTop").textContent();
    const batchId = Number(activeText.match(/^#(\d+)/)[1]);
    const currentItems = (await (await page.request.get(`${baseUrl}/api/requirements?batchId=${batchId}`)).json()).items;

    await page.route("**/api/requirements/analyze", async (route) => {
      analyzeStarted = true;
      await analyzeGate;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: currentItems }) });
      analyzeFinished = true;
    });
    await page.route("**/api/export/confirmation", async (route) => {
      exportCalls += 1;
      if (!analyzeFinished) await unexpectedGate;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ batchId, markdownPath: "G:\\fake\\guard.md", jsonPath: "G:\\fake\\guard.json" }),
      });
    });
    await page.route("**/api/requirements/update", async (route) => {
      updateCalls += 1;
      const payload = route.request().postDataJSON();
      if (!analyzeFinished) await unexpectedGate;
      const item = currentItems.find((entry) => Number(entry.id) === Number(payload.id));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...item, ...payload.patch }),
      });
    });

    await page.locator("#analyzeBtn").click();
    await waitUntil(() => analyzeStarted, "延迟整理请求没有开始");
    const secondRow = page.locator("#itemsBody tr").nth(1);
    const owner = secondRow.locator('[data-field="owner"]');
    await owner.fill("互斥检查负责人");
    await page.locator("#exportBtn").click();
    await secondRow.locator("button").click();
    await page.waitForTimeout(100);
    const conflictMessage = await page.locator("#uiMessage").textContent();
    const blockedWhileAnalyzing = exportCalls === 0 && updateCalls === 0;

    releaseUnexpected();
    releaseAnalyze();
    await waitUntil(() => analyzeFinished, "延迟整理请求没有完成");
    await page.waitForFunction(() => !document.querySelector("#analyzeBtn")?.hasAttribute("aria-busy"));
    if (!blockedWhileAnalyzing) throw new Error("整理期间仍发出了导出或保存请求");
    assert(/正在处理|请稍后/.test(conflictMessage), "写操作冲突没有清晰反馈");
    assert(await owner.inputValue() === "互斥检查负责人", "互斥拒绝错误地清除了未保存值");

    await secondRow.locator("button").click();
    await waitUntil(() => updateCalls === 1, "整理结束后保存仍无法触发");
    await page.waitForFunction((id) => document.querySelector(`#itemsBody tr[data-item-id="${id}"] .row-feedback`)?.textContent?.includes("已保存"), Number(await secondRow.getAttribute("data-item-id")));
    await page.locator("#exportBtn").click();
    await waitUntil(() => exportCalls === 1, "保存结束后导出仍无法触发");
    await page.waitForFunction(() => !document.querySelector("#exportBtn")?.hasAttribute("aria-busy"));
  });

  await scenario("stale dashboard response is discarded", async () => {
    let releaseSeven;
    let sevenStarted = false;
    let sevenFinished = false;
    const sevenGate = new Promise((resolve) => { releaseSeven = resolve; });

    await page.route("**/api/dashboard?days=*", async (route) => {
      const match = route.request().url().match(/[?&]days=(\d+)/);
      const days = match ? Number(match[1]) : 7;
      if (days === 7) {
        sevenStarted = true;
        await sevenGate;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(dashboardPayload(7, { summary: { itemCount: 7 } })),
        });
        sevenFinished = true;
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(dashboardPayload(30, { summary: { itemCount: 30 } })),
      });
    });

    await page.locator('.platform-nav-link[data-platform-view="overview"]').click();
    await openLegacyInsights();
    await waitUntil(() => sevenStarted, "7 日仪表盘延迟请求没有开始");
    await page.locator('[data-dashboard-days="30"]').click();
    await page.waitForFunction(() => document.querySelector('[data-dashboard-metric="itemCount"] [data-dashboard-value]')?.textContent === "30");
    releaseSeven();
    await waitUntil(() => sevenFinished, "7 日仪表盘延迟响应没有完成");
    await page.waitForTimeout(100);

    assert(await page.locator('[data-dashboard-days="30"]').getAttribute("aria-pressed") === "true", "迟到 7 日响应改变了 30 日选中态");
    assert(await page.locator('[data-dashboard-metric="itemCount"] [data-dashboard-value]').textContent() === "30", "迟到 7 日响应覆盖了 30 日数据");
  });

  await scenario("dashboard rejects HTML and recovers on retry", async () => {
    let calls = 0;
    await page.route("**/api/dashboard?days=*", async (route) => {
      calls += 1;
      if (calls === 1) {
        await route.fulfill({ status: 200, contentType: "text/html", body: "<html>错误页</html>" });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(dashboardPayload(7, { summary: { itemCount: 8 } })),
      });
    });

    await page.locator('.platform-nav-link[data-platform-view="overview"]').click();
    await openLegacyInsights();
    await page.locator("#dashboardError").waitFor({ state: "visible" });
    assert((await page.locator("#dashboardErrorMessage").textContent()).includes("JSON"), "HTML 响应没有显示严格 JSON 错误");
    await page.locator('[data-dashboard-action="retry"]').click();
    await page.waitForFunction(() => document.querySelector('[data-dashboard-metric="itemCount"] [data-dashboard-value]')?.textContent === "8");

    assert(await page.locator("[data-dashboard-metric]").count() === 8, "重试后没有恢复八张指标卡");
    assert(await page.locator("#dashboardError").isHidden(), "重试成功后错误卡仍可见");
    assert(await page.locator("#typeDistributionChart").isVisible(), "重试后类型图没有恢复");
    assert(await page.locator("#dashboardTrendChart").isVisible(), "重试后趋势图没有恢复");
    assert((await page.locator("#log").textContent()).includes("响应不是有效的 JSON"), "诊断日志缺少非 JSON 错误");
  });

  await scenario("empty and long dashboard content stay resilient", async () => {
    const emptyTrend = Array.from({ length: 7 }, (_, index) => ({
      date: `2026-07-${String(9 + index).padStart(2, "0")}`,
      created: 0,
      updated: 0,
      exported: 0,
    }));
    await page.route("**/api/dashboard?days=*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(dashboardPayload(7, {
          summary: {
            batchCount: 0,
            itemCount: 0,
            pendingCount: 0,
            confirmedCount: 0,
            exportedStatusCount: 0,
            attachmentCount: 0,
            exportCount: 0,
            weekCreatedCount: 0,
            weekUpdatedCount: 0,
          },
          typeDistribution: [],
          trend: emptyTrend,
          recentActivity: [],
          recentBatches: [],
        })),
      });
    });

    await page.locator('.platform-nav-link[data-platform-view="overview"]').click();
    await openLegacyInsights();
    await page.locator("#dashboardEmpty").waitFor({ state: "visible" });
    assert((await page.locator("#dashboardEmpty").textContent()).includes("导入第一份需求表"), "空库没有显示首份导入操作");
    assert(await page.locator(".chart-empty").count() >= 2, "空库的两个图表没有各自空态");

    await page.unroute("**/api/dashboard?days=*");
    const longName = "四十字以上的超长中文项目名称用于验证移动端卡片不会产生页面级横向溢出并保持操作按钮可用";
    await page.route("**/api/dashboard?days=*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(dashboardPayload(7, {
          summary: { batchCount: 1, itemCount: 1, pendingCount: 1 },
          recentActivity: [{
            kind: "batch_imported",
            title: longName,
            detail: longName,
            occurredAt: "2026-07-15 12:00:00",
            batchId: batchA.id,
          }],
          recentBatches: [{
            id: batchA.id,
            projectName: longName,
            createdAt: "2026-07-15 12:00:00",
            updatedAt: "2026-07-15 12:00:00",
            itemCount: 1,
            pendingCount: 1,
          }],
        })),
      });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#dashboardRefreshBtn").click();
    await page.waitForFunction(() => document.querySelector('[data-dashboard-metric="batchCount"] [data-dashboard-value]')?.textContent === "1");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(overflow === 0, `长中文内容产生页面级横向溢出：${overflow}px`);
    await page.locator("#dashboardRecentAction").focus();
    assert(await page.locator("#dashboardRecentAction").evaluate((element) => document.activeElement === element), "移动端快捷按钮无法聚焦");
  });

  const failures = results.filter((result) => !result.ok);
  if (failures.length > 0) {
    throw new Error(`UI resilience failures:\n${failures.map((failure) => `- ${failure.name}: ${failure.error}`).join("\n")}`);
  }
  return { ok: true, scenarios: results };
}
