import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createHistoryStore } from '../../history-store.js';
import { DatabaseSync } from '../../sqlite.js';
import { GENERATION_MODEL_CATALOG } from '../../public/generation-submit-state.js';
import { startTeamFixture } from './team-workspace-server.mjs';
import { versionFixturePng } from './verify-asset-versions-browser.mjs';

const account = 'team-editor';
const projectRoot = '/api/creative/projects';
const source = versionFixturePng([200, 100, 50]);
const overlay = versionFixturePng([100, 200, 250]);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
let browser, fixture;

before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROME_EXECUTABLE || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--disable-background-networking', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
  });
});
afterEach(async () => {
  try {
    for (const context of browser?.contexts() || []) await context.close();
  } finally {
    await fixture?.close();
    fixture = undefined;
  }
});
after(async () => browser?.close());

async function start(t, options = {}) {
  fixture = await startTeamFixture({ ...options, noProviderNetwork: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block'
  });
  const sessionCookie = fixture.cookies.get(account);
  const separator = sessionCookie.indexOf('=');
  // Keep the session in the cookie jar for redirects and the HTTP-only fixture API.
  await context.addCookies([{
    name: sessionCookie.slice(0, separator), value: sessionCookie.slice(separator + 1),
    url: fixture.base, httpOnly: true, sameSite: 'Lax'
  }]);
  const external = [], errors = [], requests = [];
  await context.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== fixture.base) {
      external.push(url.origin);
      return route.abort();
    }
    requests.push({ method: request.method(), path: url.pathname, query: url.searchParams });
    return route.continue();
  });
  const session = await context.request.get(`${fixture.base}/api/auth/session`);
  assert.equal((await session.json()).user?.username, account, `fixture session status ${session.status()}`);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => {
    assert.deepEqual(external, [], 'browser attempted a non-fixture request');
    assert.deepEqual(errors, [], 'unexpected page errors');
  });
  return { page, requests };
}

async function api(method, url, body, expected = 200) {
  const result = await fixture.api(account, method, url, body);
  assert.equal(result.status, expected, `${method} ${url}: ${JSON.stringify(result.data)}`);
  return result.data;
}

function button(scope, name) {
  return scope.getByRole('button', { name, exact: true });
}

function layer(page, name) {
  return button(page, `选择图层 ${name}`);
}

async function upload(page, projectId, name, data) {
  const scope = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
  const started = await api('POST', `/api/asset-library/uploads${scope}`, {
    ...(projectId ? { projectId } : {}), name, filename: name, mediaType: 'image', mime: 'image/png',
    bytes: data.length, operationId: `free-canvas-browser-${name}`
  }, 201);
  const url = new URL(started.upload.uploadUrl || started.upload.url, fixture.base);
  assert.equal(url.origin, fixture.base);
  if (projectId) url.searchParams.set('projectId', projectId);
  const response = await page.request.fetch(url.href, {
    method: started.upload.method || 'PUT', headers: { 'content-type': 'application/octet-stream' }, data
  });
  assert.equal(response.status(), 200, await response.text());
  return (await api('POST', `/api/asset-library/uploads/complete${scope}`, { id: started.session.id, kind: 'other' }, 201)).asset;
}

async function openCanvas(page, id) {
  await goto(page, `/?view=freeCanvasView&projectId=${encodeURIComponent(id)}`);
  await button(page, '导出 PNG').waitFor();
}

async function goto(page, pathname) {
  const response = await page.goto(fixture.base + pathname);
  assert.equal(response.status(), 200, response.ok() ? undefined : `${new URL(response.url()).pathname}: ${await response.text()}`);
}

async function seedCanvas(page, name, withOverlay = false) {
  const made = await api('POST', projectRoot, { launchId: name, title: name, pixelCanvas: {} });
  const projectPath = `${projectRoot}/${made.project.id}`;
  const sourceAsset = await upload(page, made.project.assetProjectId, 'source.png', source);
  const image = (assetId, title, x) => ({
    id: title, type: 'image', assetId, name: title, x, y: 10, width: 240, height: 144
  });
  const layers = [image(sourceAsset.id, '底图', 10)];
  if (withOverlay) {
    const top = await upload(page, made.project.assetProjectId, 'overlay.png', overlay);
    layers.push(image(top.id, '叠加', 130));
  }
  await api('PATCH', `${projectPath}/pixel-canvas`, { revision: made.pixelCanvas.revision, document: { layers } });
  await openCanvas(page, made.project.id);
  return { ...made, projectPath, tools: `${projectPath}/pixel-canvas/tools`, sourceAsset };
}

function waitResponse(page, method, pathname) {
  return page.waitForResponse(response => response.request().method() === method && new URL(response.url()).pathname === pathname);
}

async function json(response, status = 200) {
  assert.equal(response.status(), status,
    `${response.request().method()} ${new URL(response.url()).pathname}: ${await response.text()}`);
  return response.json();
}

async function saveAfter(page, projectPath, action) {
  const response = waitResponse(page, 'PATCH', `${projectPath}/pixel-canvas`);
  await action();
  return (await json(await response)).pixelCanvas.document.layers;
}

async function setNumber(page, label, value) {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(String(value));
  await input.press('Tab');
}

async function samplePng(page, bytes, points) {
  return page.evaluate(async ({ encoded, points }) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(encoded), character => character.charCodeAt(0))], { type: 'image/png' }));
    const { width, height } = image;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    image.close();
    return { width, height, pixels: points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]) };
  }, { encoded: bytes.toString('base64'), points });
}

async function exportPng(page, points) {
  const [downloadResult, clickResult] = await Promise.allSettled([
    page.waitForEvent('download'), button(page, '导出 PNG').click()
  ]);
  if (clickResult.status === 'rejected') throw clickResult.reason;
  if (downloadResult.status === 'rejected') {
    const notice = await page.locator('.fce-notice').innerText();
    throw new Error(notice || '点击「导出 PNG」后未收到下载事件', { cause: downloadResult.reason });
  }
  const download = downloadResult.value;
  assert.match(download.suggestedFilename(), /\.png$/);
  try {
    return await samplePng(page, await readFile(await download.path()), points);
  } finally {
    await download.delete();
  }
}

async function drawMask(page, dialog) {
  await dialog.getByLabel('遮罩工具', { exact: true }).selectOption('rectangle');
  const rect = await dialog.getByLabel('遮罩绘制区', { exact: true }).boundingBox();
  assert.ok(rect);
  await page.mouse.move(rect.x + rect.width * .2, rect.y + rect.height * .2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * .5, rect.y + rect.height * .5);
  await page.mouse.up();
  await dialog.getByLabel('修改提示词', { exact: true }).fill('将选区改成蓝色，保留其余区域。');
}

async function refine(page, layerName, operation) {
  await clickRefine(page, layerName, operation);
  const dialog = page.getByRole('dialog', { name: operation, exact: true });
  await dialog.waitFor();
  return dialog;
}

async function clickRefine(page, layerName, operation) {
  await layer(page, layerName).click();
  await page.getByText('细化图片', { exact: true }).click();
  await button(page, operation).click();
}

function sourceBinding({ assetId, assetVersionId, sha256 }) {
  assert.ok(assetVersionId, 'source must be pinned to an original version');
  return { assetId, assetVersionId, sha256 };
}

async function originalBytes(page, projectId, { assetId, assetVersionId }) {
  const query = new URLSearchParams({ id: assetId, projectId, variant: 'original' });
  if (assetVersionId) query.set('assetVersionId', assetVersionId);
  const response = await page.request.get(`${fixture.base}/api/asset-library/media?${query}`, { maxRedirects: 0 });
  assert.equal(response.status(), 200);
  assert.equal(response.headers()['content-type'], 'image/png');
  return response.body();
}

function toolPosts(requests, tools) {
  return requests.filter(request => request.method === 'POST' && request.path.startsWith(`${tools}/`))
    .map(request => request.path.slice(tools.length + 1));
}

async function reopenResult(page, projectPath, { operationId, tool, name, output, sourceLayerIds, sourceAsset }) {
  await layer(page, name).waitFor();
  await page.getByText('已保存', { exact: true }).waitFor();
  const document = (await api('GET', projectPath)).pixelCanvas.document;
  const [job] = document.generationJobs;
  assert.equal(document.generationJobs.length, 1);
  assert.deepEqual([job.operationId, job.tool, job.sourceLayerIds], [operationId, tool, sourceLayerIds]);
  assert.deepEqual(job.slots.map(slot => slot.state), ['succeeded']);
  assert.deepEqual(document.layers.map(item => item.assetId),
    sourceAsset ? [sourceAsset.id, output.assetId] : [output.assetId]);
  const result = document.layers.at(-1);
  assert.equal(result.name, name);
  assert.equal(result.assetVersionId, output.assetVersionId);
  assert.deepEqual(result.sourceLayerIds ?? [], sourceLayerIds);
  await page.reload();
  await layer(page, name).waitFor();
  const restored = (await api('GET', projectPath)).pixelCanvas.document;
  assert.deepEqual(restored.layers, document.layers);
  assert.deepEqual(restored.generationJobs, document.generationJobs);
}

test('image studio history creates a new canvas with the selected original and reopens it', async t => {
  const { page, requests } = await start(t);
  const filename = 'free-canvas-history-source.png';
  const originalUrl = `/api/stored-image?file=${filename}`;
  let redirects = 0;
  await page.route('**/api/asset-library/media?*', route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('delivery') === 'canvas') return route.fallback();
    redirects += 1;
    return route.fulfill({ status: 302, headers: { Location: 'https://fixture.invalid/asset-preview.png' } });
  });
  const historyId = 'free-canvas-history-result';
  const prompt = '局部验收：历史原图带入新画布';
  const images = path.join(fixture.directory, 'images');
  await mkdir(images, { recursive: true });
  await writeFile(path.join(images, filename), source);
  const history = createHistoryStore({ dbPath: fixture.dbPath });
  await history.init();
  try {
    await history.upsert({ localId: historyId, owner: account, status: 'succeeded', createdAt: new Date().toISOString(),
      storedImage: filename, url: originalUrl, payload: { owner: account, prompt, model: 'gpt-image-2' } });
  } finally {
    history.close();
  }
  await goto(page, '/?view=imageStudio');
  const card = page.locator('.history-card').filter({ has: page.getByText(prompt, { exact: true }) });
  const editInCanvas = button(card, '在自由画布编辑');
  const imported = waitResponse(page, 'POST', '/api/creative/history-asset');
  const created = waitResponse(page, 'POST', projectRoot);
  await editInCanvas.click();
  const { asset } = await json(await imported);
  const { project, pixelCanvas } = await json(await created);
  const assets = new DatabaseSync(fixture.dbPath);
  try {
    const legacy = assets.prepare('SELECT referenceFile FROM asset_library_items WHERE id = ?').get(asset.id);
    assert.match(legacy.referenceFile, /^ref-[a-f0-9]+\./);
    assets.prepare('UPDATE asset_library_items SET cosObject = ?, sha256 = ? WHERE id = ?').run(legacy.referenceFile, sha(source), asset.id);
  } finally {
    assets.close();
  }
  const location = url => url.searchParams.get('view') === 'freeCanvasView' && url.searchParams.get('projectId') === project.id;
  await page.waitForURL(location);
  await button(page, '导出 PNG').waitFor();
  assert.equal(pixelCanvas.source.type, 'image_studio');
  assert.equal(pixelCanvas.source.id, historyId);
  assert.equal(pixelCanvas.source.prompt, prompt);
  assert.deepEqual(pixelCanvas.document.layers.map(item => item.assetId), [asset.id]);
  await page.reload();
  await page.waitForURL(location);
  await button(page, '导出 PNG').waitFor();
  const snapshot = await api('GET', `${projectRoot}/${project.id}`);
  assert.equal(snapshot.pixelCanvas.document.layers[0].assetId, asset.id);
  assert.deepEqual(await exportPng(page, [[12, 12]]), { width: 240, height: 144, pixels: [[200, 100, 50, 255]] });
  assert.equal(redirects, 0);
  const delivery = requests.filter(request => request.path === '/api/asset-library/media');
  assert.ok(delivery.some(request => request.query.get('variant') === 'original' && request.query.get('delivery') === 'canvas'));
  assert.equal(requests.filter(request => request.method === 'POST' && request.path === projectRoot).length, 1);
});

test('group, ungroup, visibility, lock and frame clipping persist and affect PNG pixels', async t => {
  const { page } = await start(t);
  const { projectPath } = await seedCanvas(page, 'browser-layer-operations', true);
  async function selectBoth() {
    await layer(page, '底图').click();
    await layer(page, '叠加').click({ modifiers: ['Shift'] });
  }
  const points = [[20, 20], [130, 20]];
  const original = { width: 360, height: 144, pixels: [[200, 100, 50, 255], [100, 200, 250, 255]] };
  assert.deepEqual(await exportPng(page, points), original);
  await selectBoth();
  const grouped = await saveAfter(page, projectPath, () => button(page, '编组选中图层（Ctrl 或 Cmd + G）').click());
  const group = grouped.find(item => item.type === 'group');
  assert.ok(group);
  assert.deepEqual(grouped.filter(item => item.parentId === group.id).map(item => item.name), ['底图', '叠加']);
  assert.deepEqual(await exportPng(page, points), original);
  const ungrouped = await saveAfter(page, projectPath, () => button(page, '解组选中图层（Ctrl 或 Cmd + Shift + G）').click());
  assert.deepEqual(ungrouped.map(item => [item.name, item.x, item.y, item.parentId]), [
    ['底图', 10, 10, null], ['叠加', 130, 10, null]
  ]);
  assert.deepEqual(await exportPng(page, points), original);

  const hidden = await saveAfter(page, projectPath, () => button(page, '隐藏 叠加').click());
  assert.equal(hidden.find(item => item.name === '叠加').hidden, true);
  assert.deepEqual(await exportPng(page, points), { width: 240, height: 144, pixels: [[200, 100, 50, 255], [200, 100, 50, 255]] });
  const visible = await saveAfter(page, projectPath, () => button(page, '显示 叠加').click());
  assert.equal(Boolean(visible.find(item => item.name === '叠加').hidden), false);
  const locked = await saveAfter(page, projectPath, () => button(page, '锁定 叠加').click());
  assert.equal(locked.find(item => item.name === '叠加').locked, true);
  await page.reload();
  await layer(page, '叠加').click();
  assert.equal(await page.getByLabel('横向', { exact: true }).isDisabled(), true);
  assert.equal(await page.getByLabel('不透明度（%）', { exact: true }).isDisabled(), true);
  await page.keyboard.press('Delete');
  assert.equal((await api('GET', projectPath)).pixelCanvas.document.layers.length, 2);
  const unlocked = await saveAfter(page, projectPath, () => button(page, '解锁 叠加').click());
  assert.equal(Boolean(unlocked.find(item => item.name === '叠加').locked), false);
  await layer(page, '叠加').click();
  const opacity = await saveAfter(page, projectPath, () => setNumber(page, '不透明度（%）', 50));
  assert.equal(opacity.find(item => item.name === '叠加').opacity, .5);
  const mixed = await saveAfter(page, projectPath, () =>
    page.getByLabel('混合模式', { exact: true }).selectOption('multiply'));
  assert.equal(mixed.find(item => item.name === '叠加').blendMode, 'multiply');

  await selectBoth();
  const framed = await saveAfter(page, projectPath, () => button(page, '添加画框（F）').click());
  const frame = framed.find(item => item.type === 'frame');
  assert.ok(frame);
  assert.deepEqual(framed.filter(item => item.parentId === frame.id).map(item => item.name), ['底图', '叠加']);
  await saveAfter(page, projectPath, () => setNumber(page, '宽度', 265));
  await saveAfter(page, projectPath, () => setNumber(page, '高度', 100));
  await page.reload();
  await layer(page, frame.name).click();
  const clipped = await exportPng(page, [[0, 0], [40, 40], [170, 40], [258, 40]]);
  assert.deepEqual([clipped.width, clipped.height], [265, 100]);
  assert.deepEqual(clipped.pixels.slice(0, 2), [[0, 0, 0, 0], [200, 100, 50, 255]]);
  for (const [index, expected] of [[2, [139, 89, 50, 255]], [3, [100, 200, 250, 128]]]) {
    assert.ok(clipped.pixels[index].every((value, channel) => Math.abs(value - expected[channel]) <= 1),
      `unexpected exported RGBA at sample ${index}: ${clipped.pixels[index]}`);
  }
});

test('mask edit submits the pinned original and transparent PNG, then persists a derived layer', async t => {
  const { page, requests } = await start(t, { imageFixture: true });
  const { project, projectPath, sourceAsset, tools } = await seedCanvas(page, 'browser-mask-edit');
  const capabilities = await api('GET', tools + '/generation/capabilities');
  assert.equal(capabilities.fixture, true);
  const model = capabilities.models.find(item => item.available && item.maskEditing.supported);
  assert.ok(model, 'fixture must offer a mask-editing model');

  const dialog = await refine(page, '底图', '局部重绘');
  assert.equal(await button(dialog, '继续').isDisabled(), true);
  await drawMask(page, dialog);
  const [{ source: preparedSource }, { prepared, input: maskInput }, submitResponse] = await Promise.all([
    waitResponse(page, 'POST', tools + '/source/prepare').then(response => json(response)),
    waitResponse(page, 'POST', tools + '/mask/prepare').then(async response => ({
      prepared: await json(response), input: response.request().postDataJSON()
    })),
    waitResponse(page, 'POST', tools + '/generation/submit'),
    button(dialog, '继续').click()
  ]);
  const pinned = sourceBinding(preparedSource);
  assert.equal(pinned.assetId, sourceAsset.id);
  assert.equal(pinned.sha256, sha(source));
  assert.deepEqual(maskInput, { source: pinned, maskAssetId: prepared.maskEdit.mask.assetId });
  assert.deepEqual(prepared.maskEdit.source, pinned);
  assert.ok(prepared.maskEdit.mask.assetVersionId);
  assert.deepEqual([prepared.maskEdit.width, prepared.maskEdit.height], [240, 144]);
  assert.equal(prepared.maskEdit.alphaSemantics, 'zero-edits');
  assert.ok(prepared.maskStats.editablePixels > 0 && prepared.maskStats.protectedPixels > 0);
  const maskBytes = await originalBytes(page, project.assetProjectId, prepared.maskEdit.mask);
  assert.equal(sha(maskBytes), prepared.maskEdit.mask.sha256);
  const sampledMask = await samplePng(page, maskBytes, [[70, 40], [230, 130]]);
  assert.deepEqual([sampledMask.width, sampledMask.height], [240, 144]);
  assert.deepEqual(sampledMask.pixels.map(pixel => pixel[3]), [0, 255]);

  const { operationId, request } = submitResponse.request().postDataJSON();
  assert.deepEqual(request, {
    model: model.model, prompt: '将选区改成蓝色，保留其余区域。', count: 1, name: '局部重绘',
    maskEdit: prepared.maskEdit, ...prepared.outputOptions
  });
  const { batch } = await json(submitResponse);
  assert.equal(batch.operationId, operationId);
  assert.equal(batch.status, 'succeeded', JSON.stringify(batch));
  assert.equal(batch.items.length, 1);
  const [output] = batch.items;
  assert.equal(output.status, 'succeeded');
  assert.ok(output.assetVersionId);
  assert.notEqual(output.assetId, sourceAsset.id);
  const bytes = await originalBytes(page, project.assetProjectId, output);
  // The local mask provider returns the bound source PNG.
  assert.equal(sha(bytes), pinned.sha256);
  assert.deepEqual(await samplePng(page, bytes, [[70, 40], [230, 130]]),
    { width: 240, height: 144, pixels: [[200, 100, 50, 255], [200, 100, 50, 255]] });
  const { assets } = await api('GET', '/api/asset-library?projectId=' + project.assetProjectId);
  assert.equal(assets.find(asset => asset.id === output.assetId)?.sourceHistoryId, pinned.assetVersionId);

  await reopenResult(page, projectPath, { operationId, tool: 'generation', name: '局部重绘', output,
    sourceLayerIds: ['底图'], sourceAsset });
  assert.deepEqual((await api('GET', tools + '/generation/status')).batches, [batch]);
  assert.deepEqual(toolPosts(requests, tools), ['source/prepare', 'mask/prepare', 'generation/submit']);
});


test('upscale confirms the budget for a pinned original and persists one verified 2x result', async t => {
  const { page, requests } = await start(t, { upscaleFixture: true });
  const { project, projectPath, sourceAsset, tools } = await seedCanvas(page, 'browser-upscale');
  const capabilities = await api('GET', tools + '/upscale/capabilities');
  assert.equal(capabilities.supported && capabilities.fixture && capabilities.priceConfigured, true);
  assert.deepEqual(capabilities.magnifications, [2, 4]);
  const { source: preparedSource } = await api('POST', tools + '/upscale/preview', { assetId: sourceAsset.id });
  const pinned = sourceBinding(preparedSource);
  assert.equal(pinned.assetId, sourceAsset.id);
  assert.equal(pinned.sha256, sha(source));
  const { pixelCanvas } = await api('GET', projectPath);
  const original = { ...pixelCanvas.document.layers[0], assetVersionId: pinned.assetVersionId };
  await api('PATCH', projectPath + '/pixel-canvas', {
    revision: pixelCanvas.revision, document: { ...pixelCanvas.document, layers: [original] }
  });
  await page.reload();

  const dialog = await refine(page, '底图', '高清放大');
  await dialog.getByRole('combobox', { name: '放大倍率' }).selectOption('2');
  const estimateResponse = waitResponse(page, 'POST', tools + '/upscale/estimate');
  await button(dialog, '获取估价').click();
  const estimate = await estimateResponse;
  const { operationId, source: input, magnify } = estimate.request().postDataJSON();
  assert.deepEqual(input, pinned);
  assert.equal(magnify, 2);
  const estimated = await json(estimate);
  assert.equal(estimated.status, 'estimated');
  assert.equal(estimated.receipt.operationId, operationId);
  assert.deepEqual(sourceBinding(estimated.receipt.source), pinned);
  await dialog.getByRole('status').filter({ hasText: /0\.1 CNY.*480 × 288/ }).waitFor();
  assert.equal(await button(dialog, '按已确认费用提交').count(), 0);
  const approvedInput = { operationId, estimateSha256: estimated.receipt.estimateSha256 };
  await api('POST', tools + '/upscale/submit', { ...approvedInput, expectedRevision: estimated.revision }, 403);

  const confirmationResponse = waitResponse(page, 'POST', tools + '/upscale/confirm');
  await button(dialog, '确认本次费用').click();
  const confirmation = await confirmationResponse;
  assert.deepEqual(confirmation.request().postDataJSON(), {
    ...approvedInput, expectedRevision: estimated.revision,
    maximumCost: estimated.receipt.quote.total, currency: estimated.receipt.quote.currency
  });
  const approved = await json(confirmation);
  assert.equal(approved.status, 'approved');
  assert.deepEqual(toolPosts(requests, tools), ['source/prepare', 'upscale/estimate', 'upscale/confirm']);

  const submitResponse = waitResponse(page, 'POST', tools + '/upscale/submit');
  await button(dialog, '按已确认费用提交').click();
  const submitted = await json(await submitResponse);
  assert.equal(submitted.status, 'succeeded', JSON.stringify(submitted));
  assert.equal(submitted.receipt.operationId, operationId);
  assert.equal(submitted.fixture, true);
  const output = submitted.output;
  assert.ok(output.assetVersionId);
  assert.notEqual(output.assetId, sourceAsset.id);
  assert.notEqual(output.assetVersionId, pinned.assetVersionId);
  assert.deepEqual([output.width, output.height], [480, 288]);
  const bytes = await originalBytes(page, project.assetProjectId, output);
  assert.equal(sha(bytes), output.sha256);
  assert.deepEqual(await samplePng(page, bytes, [[200, 100], [479, 287]]),
    { width: 480, height: 288, pixels: [[200, 100, 50, 255], [200, 100, 50, 255]] });
  assert.equal(sha(await originalBytes(page, project.assetProjectId, pinned)), pinned.sha256);
  const { assets } = await api('GET', '/api/asset-library?projectId=' + project.assetProjectId);
  const asset = assets.find(item => item.id === output.assetId);
  assert.equal(asset?.sha256, sha(bytes));
  assert.equal(asset.sourceHistoryId, pinned.assetVersionId);

  const statusResponse = waitResponse(page, 'GET', tools + '/upscale/status');
  await button(dialog, '查询原操作').click();
  const status = await statusResponse;
  assert.equal(new URL(status.url()).searchParams.get('operationId'), operationId);
  assert.deepEqual(await json(status), submitted);
  assert.deepEqual((await api('GET', projectPath)).pixelCanvas.document.layers, [original]);
  const layers = await saveAfter(page, projectPath, () => button(dialog, '添加为新图层').click());
  assert.equal(layers.length, 2);
  assert.deepEqual(layers[0], original);
  assert.equal(layers[1].assetId, output.assetId);
  assert.equal(layers[1].assetVersionId, output.assetVersionId);
  assert.deepEqual(layers[1].sourceLayerIds, ['底图']);
  await page.reload();
  await layer(page, '高清放大').waitFor();
  assert.equal(await layer(page, '高清放大').count(), 1);
  assert.deepEqual((await api('GET', projectPath)).pixelCanvas.document.layers, layers);
  assert.deepEqual(toolPosts(requests, tools), ['source/prepare', 'upscale/estimate', 'upscale/confirm', 'upscale/submit']);
});

test('expansion offers supported sizes and archives a PNG with the protected source pixels', async t => {
  const { page, requests } = await start(t, { imageFixture: true });
  const { project, projectPath, sourceAsset, tools } = await seedCanvas(page, 'browser-expansion');
  const sourcePrepared = waitResponse(page, 'POST', tools + '/source/prepare');
  const dialog = await refine(page, '底图', 'AI 扩图');
  const { source: preparedSource } = await json(await sourcePrepared);
  const pinned = sourceBinding(preparedSource);
  assert.equal(pinned.assetId, sourceAsset.id);
  assert.equal(pinned.sha256, sha(source));

  const next = button(dialog, '继续');
  const size = dialog.getByLabel('可用输出尺寸', { exact: true });
  assert.equal(await next.isDisabled(), true);
  await size.selectOption('1024x1024');
  assert.equal(await dialog.getByLabel('左侧（px）', { exact: true }).inputValue(), '392');
  await setNumber(dialog, '左侧（px）', 391);
  assert.equal(await next.isDisabled(), true);
  assert.equal(await size.inputValue(), '');
  await setNumber(dialog, '右侧（px）', 393);
  assert.equal(await size.inputValue(), '1024x1024');
  await dialog.getByLabel('修改提示词', { exact: true }).fill('补全画面背景');
  assert.equal(await next.isEnabled(), true);

  const [prepareResponse, submitResponse] = await Promise.all([
    waitResponse(page, 'POST', tools + '/mask/prepare'),
    waitResponse(page, 'POST', tools + '/generation/submit'),
    next.click()
  ]);
  const expansion = { version: 1, rect: { x: 391, y: 440, width: 240, height: 144 },
    target: { width: 1024, height: 1024 }, featherPx: 16 };
  assert.deepEqual(prepareResponse.request().postDataJSON(), { source: pinned, expansion });
  const { maskEdit, outputOptions } = await json(prepareResponse);
  assert.deepEqual(maskEdit.expansion.source, pinned);
  assert.deepEqual(maskEdit.expansion.rect, expansion.rect);
  const { operationId, request } = submitResponse.request().postDataJSON();
  assert.equal(request.prompt, '补全画面背景');
  assert.deepEqual(request.maskEdit, maskEdit);
  assert.deepEqual(outputOptions, { ratio: '1:1', resolution: '1K' });
  const { batch } = await json(submitResponse);
  assert.equal(batch.status, 'succeeded');
  const [output] = batch.items;
  const bytes = await originalBytes(page, project.assetProjectId, output);
  assert.deepEqual(await samplePng(page, bytes, [[0, 0], [510, 510], [1023, 1023]]), {
    width: 1024, height: 1024, pixels: [[180, 35, 90, 255], [200, 100, 50, 255], [180, 35, 90, 255]]
  });
  const { assets } = await api('GET', '/api/asset-library?projectId=' + project.assetProjectId);
  assert.equal(assets.find(asset => asset.id === output.assetId)?.sourceHistoryId, pinned.assetVersionId);
  await reopenResult(page, projectPath, { operationId, tool: 'generation', name: 'AI 扩图', output, sourceLayerIds: ['底图'], sourceAsset });
  assert.deepEqual(toolPosts(requests, tools), ['source/prepare', 'mask/prepare', 'generation/submit']);
});

for (const { tool, name } of [{ tool: 'matting', name: '去背景' }, { tool: 'cleanup', name: '去瑕疵' }]) {
  test(`${tool} submits the pinned input and persists one derived original`, async t => {
    const { page, requests } = await start(t, { imageFixture: true });
    const { project, projectPath, sourceAsset, tools } = await seedCanvas(page, `browser-${tool}`);
    const capabilities = await api('GET', `${tools}/${tool}/capabilities`);
    assert.equal(capabilities.supported, true);
    const preparing = waitResponse(page, 'POST', tools + '/source/prepare');
    const submitting = waitResponse(page, 'POST', `${tools}/${tool}/submit`);
    if (tool === 'cleanup') {
      const dialog = await refine(page, '底图', name);
      await drawMask(page, dialog);
      await button(dialog, '继续').click();
    } else {
      await clickRefine(page, '底图', name);
    }
    const { source: preparedSource } = await json(await preparing);
    const pinned = sourceBinding(preparedSource);
    assert.equal(pinned.assetId, sourceAsset.id);
    assert.equal(pinned.sha256, sha(source));
    const submitResponse = await submitting;
    const input = submitResponse.request().postDataJSON();
    const receipt = await json(submitResponse);
    const { operationId, output } = receipt;
    assert.equal(receipt.status, 'succeeded', JSON.stringify(receipt));
    assert.deepEqual(input.source, pinned);
    assert.deepEqual(sourceBinding(receipt.source), pinned);
    assert.notEqual(output.assetId, sourceAsset.id);
    const bytes = await originalBytes(page, project.assetProjectId, output);
    if (tool === 'cleanup') {
      assert.equal(receipt.mask.assetId, input.maskAssetId);
      const mask = await originalBytes(page, project.assetProjectId, receipt.mask);
      assert.equal(sha(mask), receipt.mask.sha256);
      assert.deepEqual(await samplePng(page, mask, [[70, 40], [230, 130]]), {
        width: 240, height: 144, pixels: [[255, 255, 255, 255], [0, 0, 0, 255]]
      });
      assert.deepEqual(await samplePng(page, bytes, [[70, 40], [230, 130]]), {
        width: 240, height: 144, pixels: [[180, 35, 90, 255], [200, 100, 50, 255]]
      });
    } else {
      assert.deepEqual(await samplePng(page, bytes, [[0, 0], [230, 130]]), {
        width: 240, height: 144, pixels: [[0, 0, 0, 0], [200, 100, 50, 255]]
      });
    }
    const { assets } = await api('GET', '/api/asset-library?projectId=' + project.assetProjectId);
    const derived = assets.find(asset => asset.id === output.assetId);
    assert.equal(derived?.sourceRecordId, sourceAsset.id);
    assert.equal(derived?.sourceHistoryId, pinned.assetVersionId);
    assert.equal(sha(await originalBytes(page, project.assetProjectId, pinned)), sha(source));
    await reopenResult(page, projectPath, { operationId, tool, name, output, sourceLayerIds: ['底图'], sourceAsset });
    assert.deepEqual(await api('GET', `${tools}/${tool}/status?` + new URLSearchParams({ operationId })), receipt);
    assert.deepEqual(toolPosts(requests, tools), ['source/prepare', `${tool}/submit`]);
  });
}

test('unavailable matting and cleanup display the server reason and send no POST', async t => {
  const { page, requests } = await start(t);
  const { projectPath, tools } = await seedCanvas(page, 'browser-ci-disabled');
  const snapshot = (await api('GET', projectPath)).pixelCanvas;
  const firstRequest = requests.length;
  for (const [name, tool] of [['去背景', 'matting'], ['去瑕疵', 'cleanup']]) {
    const response = waitResponse(page, 'GET', tools + '/' + tool + '/capabilities');
    await clickRefine(page, '底图', name);
    const caps = await json(await response);
    assert.equal(caps.supported, false);
    assert.equal(caps.reason, '当前站点对象存储不可用。');
    await page.locator('.fce-notice').getByText(caps.reason, { exact: true }).waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
  }
  assert.deepEqual(requests.slice(firstRequest).filter(request => request.method === 'POST'), []);
  assert.deepEqual((await api('GET', projectPath)).pixelCanvas, snapshot);
});

test('canvas selects a main-site model and persists a normal generation from the local fixture', async t => {
  const { page, requests } = await start(t, { imageFixture: true });
  const { project } = await api('POST', projectRoot, { launchId: 'browser-normal-generation', pixelCanvas: {} });
  const projectPath = projectRoot + '/' + project.id;
  const tools = projectPath + '/pixel-canvas/tools';
  await openCanvas(page, project.id);
  const response = waitResponse(page, 'GET', tools + '/generation/capabilities');
  const panel = page.locator('.fce-generate');
  await panel.locator('summary').click();
  const capabilities = await json(await response);
  assert.equal(capabilities.fixture, true);
  const catalog = GENERATION_MODEL_CATALOG.map(({ id, name }) => [id, name]);
  assert.deepEqual(capabilities.models.map(({ model, label }) => [model, label]), catalog);
  const modelPicker = panel.getByRole('combobox', { name: '生图模型', exact: true });
  const model = 'gpt-image-2.6-flare';
  await modelPicker.selectOption(model);
  const options = await modelPicker.locator('option').evaluateAll(values =>
    values.map(option => [option.value, option.textContent]));
  assert.deepEqual(options, catalog);

  const ratio = '4:3';
  await panel.getByRole('combobox', { name: '画面比例', exact: true }).selectOption(ratio);
  const prompt = '局部验收：普通生成';
  await panel.getByLabel('图片提示词', { exact: true }).fill(prompt);
  const [submitResponse] = await Promise.all([
    waitResponse(page, 'POST', tools + '/generation/submit'),
    button(panel, '生成图片').click()
  ]);
  const { operationId, request } = submitResponse.request().postDataJSON();
  assert.deepEqual(request, { model, prompt, count: 1, ratio, resolution: '2K', name: 'AI 生图', referenceAssetIds: [] });
  const { batch } = await json(submitResponse);
  assert.deepEqual([batch.operationId, batch.model, batch.count, batch.status], [operationId, model, 1, 'succeeded']);
  assert.equal(batch.items.length, 1);
  const [output] = batch.items;
  assert.equal(output.status, 'succeeded');
  const bytes = await originalBytes(page, project.assetProjectId, output);
  assert.deepEqual(await samplePng(page, bytes, [[0, 0]]),
    { width: 1, height: 1, pixels: [[0, 0, 0, 255]] });
  await reopenResult(page, projectPath, { operationId, tool: 'generation', name: 'AI 生图', output, sourceLayerIds: [] });
  assert.deepEqual((await api('GET', tools + '/generation/status')).batches, [batch]);
  assert.deepEqual(toolPosts(requests, tools), ['generation/submit']);
});
