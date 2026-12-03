import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { startTeamFixture } from "./fixtures/team-workspace-server.mjs";
import { createExpansionFfmpegCodec } from "../src/mandrama/image-expansion-protection.js";
import { DEFAULT_GENERATION_MODEL, GENERATION_MODEL_CATALOG, gptImage26Payload, isGptImage26 } from "../public/generation-submit-state.js";
import { createModelRelayCrypto } from "../model-relay-crypto.js";
import { createModelRelayStore } from "../model-relay-store.js";
import { imageRouteId } from "../model-relay-router.js";
import { createCreativeProjectStore } from "../creative-project-store.js";

const owner = "team-owner";
const other = "team-outsider";
const projectRoot = "/api/creative/projects";
const assetProjects = "/api/asset-library/projects";

function apiFor(f) {
  return async function api(method, url, body, expected = 200, user = owner) {
    const { status, data } = await f.api(user, method, url, body);
    assert.equal(status, expected, JSON.stringify(data));
    return data;
  };
}

const boundVersion = ({ assetId, assetVersionId, sha256 }) => ({ assetId, assetVersionId, sha256 });

async function uploadCanvasPng(fixture, api, projectId, name, bytes) {
  const scope = `?projectId=${encodeURIComponent(projectId)}`;
  const started = await api("POST", `/api/asset-library/uploads${scope}`, {
    projectId, name, filename: name, mediaType: "image", mime: "image/png", bytes: bytes.length, operationId: name
  }, 201);
  const url = new URL(started.upload.uploadUrl || started.upload.url, fixture.base);
  assert.equal(url.origin, fixture.base);
  url.searchParams.set("projectId", projectId);
  const uploaded = await fetch(url, { method: started.upload.method || "PUT",
    headers: { Cookie: fixture.cookies.get(owner), "content-type": "application/octet-stream" }, body: bytes });
  assert.equal(uploaded.status, 200);
  return (await api("POST", `/api/asset-library/uploads/complete${scope}`, { id: started.session.id, kind: "other" }, 201)).asset;
}

test("legacy creative projects without a pixel document can access upscale capabilities", async (t) => {
  const f = await startTeamFixture({ upscaleFixture: true, noProviderNetwork: true });
  t.after(() => f.close());
  const api = apiFor(f);
  const legacy = await api("POST", "/api/creative/launch", { launchId: "legacy-upscale", blank: true });
  assert.equal(legacy.pixelCanvas, undefined);
  const capabilities = await api("GET", `${projectRoot}/${legacy.project.id}/pixel-canvas/tools/upscale/capabilities`);
  assert.equal(capabilities.projectId, legacy.project.id);
});

test("pixel canvas agent scope can read an existing project or create a missing backing project once", async (t) => {
  const f = await startTeamFixture({ noProviderNetwork: true });
  const store = createCreativeProjectStore({ dbPath: f.dbPath });
  t.after(async () => {
    store.close();
    await f.close();
  });
  const api = apiFor(f);
  const created = await api("POST", projectRoot, { launchId: "agent-scope", title: "Agent canvas", pixelCanvas: {} });
  const scope = id => `${projectRoot}/${id}/pixel-canvas/agent-scope`;
  const expected = { projectId: created.project.id, projectVersion: "current", projectName: "Agent canvas", canWrite: true };
  assert.deepEqual(await api("GET", scope(created.project.id)), expected);
  assert.deepEqual(await api("POST", scope(created.project.id)), expected);
  for (const method of ["GET", "POST"]) await api(method, scope(created.project.id), undefined, 404, other);

  // An older canvas may have its document but lack a corresponding project conversation.
  await store.init();
  const older = store.launch(owner, { launchId: "agent-scope-backfill", blank: true, title: "Older canvas", pixelCanvas: {} });
  const backfill = scope(older.project.id);
  await api("GET", backfill, undefined, 404);
  const opened = await Promise.all([api("POST", backfill), api("POST", backfill)]);
  assert.deepEqual(opened[0], { ...expected, projectId: older.project.id, projectName: "Older canvas" });
  assert.deepEqual(opened[1], opened[0]);
  assert.deepEqual(await api("GET", backfill), opened[0]);

  const legacy = await api("POST", "/api/creative/launch", { launchId: "legacy-no-agent-scope", blank: true });
  for (const method of ["GET", "POST"]) {
    const rejected = await api(method, scope(legacy.project.id), undefined, 404);
    assert.equal(rejected.error.code, "CANVAS_AGENT_SCOPE_NOT_FOUND");
  }
});

test("pixel canvas creation and saves authorize group, new source assets and the canvas owner", async (t) => {
  const f = await startTeamFixture();
  t.after(() => f.close());
  const api = apiFor(f);
  const { project: group } = await api("POST", assetProjects, { name: "Grouped canvas" }, 201);
  const { project: foreign } = await api("POST", assetProjects, { name: "Foreign group" }, 201, other);
  const payload = { launchId: "grouped-pixel-creation", title: "Creative sketch", pixelCanvas: { assetProjectId: group.id, source: { type: "asset_project" } } };
  await api("POST", projectRoot, { ...payload, pixelCanvas: { ...payload.pixelCanvas, assetProjectId: foreign.id } }, 404);
  assert.equal((await api("GET", projectRoot)).projects.length, 0);
  const opened = await api("POST", projectRoot, payload);
  const base = `${projectRoot}/${opened.project.id}`;
  assert.equal(opened.pixelCanvas.assetProjectId, group.id);
  assert.equal(opened.project.assetProjectId, opened.project.id);
  assert.equal((await api("POST", projectRoot, payload)).project.id, opened.project.id);
  const legacy = await api("POST", "/api/creative/launch", { launchId: "legacy-for-list", blank: true });
  const list = `${projectRoot}?surface=pixel-canvas`;
  assert.deepEqual((await api("GET", list)).projects.map((project) => project.id), [opened.project.id]);
  assert.deepEqual((await api("GET", `${list}&assetProjectId=${encodeURIComponent(group.id)}`)).projects.map((project) => project.id), [opened.project.id]);
  assert.deepEqual((await api("GET", `${list}&assetProjectId=`)).projects, []);
  await api("GET", `${list}&assetProjectId=${encodeURIComponent(foreign.id)}`, undefined, 404);
  assert.ok((await api("GET", projectRoot)).projects.some((project) => project.id === legacy.project.id));
  const revision = opened.pixelCanvas.revision;
  const document = { layers: [{ id: "caption", type: "text", text: "saved on server", x: 20, y: 20, width: 320, height: 108 }] };
  const foreignImage = { layers: [{ id: "invalid", type: "image", assetId: "foreign-or-missing-id", x: 0, y: 0, width: 100, height: 100 }] };
  await api("PATCH", `${base}/pixel-canvas`, { revision, document: foreignImage }, 404);
  const saved = await api("PATCH", `${base}/pixel-canvas`, { revision, document });
  assert.equal(saved.pixelCanvas.revision, revision + 1);
  assert.equal((await api("GET", base)).pixelCanvas.document.layers[0].text, "saved on server");
  const failedDestination = { revision: saved.pixelCanvas.revision, document, assetProjectId: foreign.id };
  await api("PATCH", `${base}/pixel-canvas`, failedDestination, 404);
  assert.equal((await api("GET", base)).pixelCanvas.assetProjectId, group.id);
  const detached = await api("PATCH", `${base}/pixel-canvas`, { ...failedDestination, assetProjectId: null });
  assert.equal(detached.pixelCanvas.assetProjectId, null);
  assert.equal(detached.project.assetProjectId, opened.project.assetProjectId);
  await api("PATCH", `${base}/pixel-canvas`, { revision, document: { layers: [] } }, 409);
  await api("PATCH", `${base}/pixel-canvas`, { revision, document }, 404, other);
  await api("GET", `${base}/pixel-canvas/tools/generation/status`, undefined, 404, other);
  await api("GET", `${base}/pixel-canvas/tools/generation/submit`, undefined, 405);
});

test("reconciliation cancels undispatched slots in interrupted batches without submitting them", async (t) => {
  const f = await startTeamFixture({ imageFixture: true, noProviderNetwork: true });
  const store = createCreativeProjectStore({ dbPath: f.dbPath });
  t.after(async () => {
    store.close();
    await f.close();
  });
  const api = apiFor(f);
  const canvas = await api("POST", projectRoot, { launchId: "interrupted-generation", pixelCanvas: {} });
  const projectId = canvas.project.id;
  const endpoint = `${projectRoot}/${projectId}/pixel-canvas/tools/generation`;
  await store.init();
  for (const prior of ["submitting", "unknown", "failed", "pending"]) {
    const operationId = `interrupted-${prior}`;
    store.createPixelGeneration(owner, projectId, {
      operationId, actor: owner, request: { model: DEFAULT_GENERATION_MODEL, count: 3 }, createdAt: new Date().toISOString(),
      items: [prior, "pending", "pending"].map((status, index) => ({ index, status, localId: `${operationId}-${index}` }))
    });
    const reconcile = () => api("POST", `${endpoint}/reconcile`, { operationId });
    const [{ batch }, repeated] = await Promise.all([reconcile(), reconcile()]);
    assert.deepEqual(repeated.batch, batch);
    const [first, ...tail] = batch.items;
    assert.equal(first.status, prior === "pending" ? "cancelled" : prior);
    assert.ok(tail.every(item => item.status === "cancelled" && /未提交且未扣费/.test(item.reason) && !item.taskId));
    assert.deepEqual((await api("GET", `${endpoint}/status?operationId=${operationId}`)).batch, batch);
  }
  assert.deepEqual((await api("GET", `/api/asset-library?projectId=${projectId}`)).assets, []);
});

test("ordinary GPT mask edits reject unsupported dimensions before creating a batch even with the image fixture", async (t) => {
  const f = await startTeamFixture({ imageFixture: true, noProviderNetwork: true });
  t.after(() => f.close());
  const api = apiFor(f);
  const canvas = await api("POST", projectRoot, { launchId: "ordinary-mask-size", pixelCanvas: {} });
  const projectId = canvas.project.id;
  const tools = `${projectRoot}/${projectId}/pixel-canvas/tools`;
  const codec = createExpansionFfmpegCodec();
  for (const [width, height] of [[800, 600], [1024, 1024]]) {
    const pixels = Buffer.alloc(width * height * 4, Buffer.from([60, 80, 100, 255]));
    const original = await codec.encode({ pixels, width, height });
    pixels[3] = 0;
    const mask = await codec.encode({ pixels, width, height });
    const input = await uploadCanvasPng(f, api, projectId, `source-${width}.png`, original);
    const selection = await uploadCanvasPng(f, api, projectId, `mask-${width}.png`, mask);
    const { source } = await api("POST", `${tools}/source/prepare`, { assetId: input.id });
    const { maskEdit } = await api("POST", `${tools}/mask/prepare`, { source: boundVersion(source), maskAssetId: selection.id });
    assert.deepEqual([maskEdit.width, maskEdit.height], [width, height]);
    for (const model of [DEFAULT_GENERATION_MODEL, "gpt-image-2.6-flare"]) {
      const operationId = `ordinary-${model}-${width}`;
      const request = { model, prompt: "local mask edit", maskEdit };
      const result = await api("POST", `${tools}/generation/submit`, { operationId, request }, width === 800 ? 422 : 200);
      if (width === 800) {
        assert.match(result.error.message, /局部重绘.*800×600.*尺寸/);
        await api("GET", `${tools}/generation/status?operationId=${operationId}`, undefined, 404);
      } else {
        assert.equal(result.batch.items[0].status, "succeeded", f.logs());
      }
    }
  }
});

test("a permanently missing expansion input ends archival with a diagnosable failure", async (t) => {
  const f = await startTeamFixture({ imageFixture: true, noProviderNetwork: true });
  const store = createCreativeProjectStore({ dbPath: f.dbPath });
  t.after(async () => {
    store.close();
    await f.close();
  });
  const api = apiFor(f);
  const canvas = await api("POST", projectRoot, { launchId: "missing-expansion-source", pixelCanvas: {} });
  const projectId = canvas.project.id;
  const endpoint = `${projectRoot}/${projectId}/pixel-canvas/tools/generation`;
  const { batch: queued } = await api("POST", `${endpoint}/submit`, { operationId: "queued-fixture-image",
    request: { model: "nano-banana-pro-4k-vip", prompt: "local queued result" } });
  assert.equal(queued.items[0].status, "queued");

  const version = (assetId) => ({ assetId, assetVersionId: "version", sha256: "0".repeat(64) });
  const operationId = "interrupted-expansion-archive";
  await store.init();
  store.createPixelGeneration(owner, projectId, { operationId, actor: owner, createdAt: queued.createdAt,
    items: [{ ...queued.items[0], status: "archiving" }],
    request: { model: DEFAULT_GENERATION_MODEL, count: 1, maskEdit: {
      source: version("deleted-padded"), mask: version("mask"), width: 1024, height: 1024, alphaSemantics: "zero-edits",
      expansion: { version: 1, source: version("original"), rect: { x: 8, y: 8, width: 1008, height: 1008 }, featherPx: 1 }
    } }
  });
  const reconcile = () => api("POST", `${endpoint}/reconcile`, { operationId });
  const { batch } = await reconcile();
  assert.equal(batch.status, "failed");
  assert.equal(batch.items[0].status, "failed");
  assert.match(batch.items[0].reason, /入库失败.*原图或遮罩.*已不可用/);
  assert.deepEqual((await reconcile()).batch, batch);
});

test("canvas image generation advertises main-site models, reconciles one idempotent batch and archives its assets", async (t) => {
  const f = await startTeamFixture({ imageFixture: true, noProviderNetwork: true });
  t.after(() => f.close());
  const api = apiFor(f);
  const { project: group } = await api("POST", assetProjects, { name: "Canvas exports" }, 201);
  const created = await api("POST", projectRoot, { launchId: "generation-pixel-creation", pixelCanvas: { assetProjectId: group.id, source: { type: "asset_project" } } });
  const base = `${projectRoot}/${created.project.id}/pixel-canvas/tools`;
  const caps = await api("GET", `${base}/generation/capabilities`);
  assert.equal(caps.projectId, created.project.id);
  assert.equal(caps.actor, owner);
  assert.equal(caps.fixture, true);
  assert.deepEqual(caps.models.map(({ model, label }) => ({ id: model, name: label })),
    GENERATION_MODEL_CATALOG.map(({ id, name }) => ({ id, name })));
  for (const model of caps.models) {
    assert.equal(model.available, true);
    assert.ok(model.ratios.includes(model.defaultRatio));
    assert.ok(model.resolutions.includes(model.defaultResolution));
    assert.equal(model.maxOutputs, 4);
    assert.ok(Number.isInteger(model.maxReferences) && model.maxReferences > 0);
  }
  assert.equal(caps.models.find(({ model }) => model === DEFAULT_GENERATION_MODEL).maskEditing.supported, true);

  const operationId = "pixel-batch-fixed";
  const model = "nano-banana-pro-4k-vip"; // The local provider queues this model for reconciliation.
  const request = { model, prompt: "local fixture only", count: 2, kind: "scene" };
  const payload = { operationId, request };
  const status = `${base}/generation/status?operationId=${operationId}`;
  assert.deepEqual((await api("GET", `${base}/generation/status`)).batches, []);
  await api("GET", status, undefined, 404);
  await api("POST", `${base}/generation/reconcile`, { operationId }, 404);
  const { batch: queued } = await api("POST", `${base}/generation/submit`, payload);
  assert.deepEqual({ operationId: queued.operationId, model: queued.model, count: queued.count, status: queued.status },
    { operationId, model, count: 2, status: "running" });
  assert.deepEqual(queued.items.map(({ index, status }) => [index, status]), [[0, "queued"], [1, "queued"]], f.logs());
  assert.equal(new Set(queued.items.map(({ taskId }) => taskId)).size, 2);
  assert.deepEqual((await api("GET", status)).batch, queued);
  assert.deepEqual((await api("POST", `${base}/generation/submit`, payload)).batch, queued);
  await api("POST", `${base}/generation/submit`, { operationId, request: { ...request, prompt: "changed input" } }, 409);

  const { batch: completed } = await api("POST", `${base}/generation/reconcile`, { operationId });
  assert.equal(completed.status, "succeeded", f.logs());
  const outcomes = completed.items;
  assert.deepEqual(outcomes.map(({ index, localId, taskId, status }) => [index, localId, taskId, status]),
    queued.items.map(({ index, localId, taskId }) => [index, localId, taskId, "succeeded"]));
  assert.equal(new Set(outcomes.map(({ assetId }) => assetId)).size, 2);
  assert.deepEqual((await api("POST", `${base}/generation/reconcile`, { operationId })).batch, completed);
  assert.deepEqual((await api("POST", `${base}/generation/submit`, payload)).batch, completed);
  assert.deepEqual((await api("GET", status)).batch, completed);
  assert.deepEqual((await api("GET", `${base}/generation/status`)).batches, [completed]);
  const assets = (await api("GET", `/api/asset-library?projectId=${created.project.assetProjectId}`)).assets;
  assert.equal(assets.length, 2);
  assert.ok(assets.every((asset) => outcomes.some((output) => output.assetId === asset.id)));
  const outputUrl = `/api/asset-library/media?id=${encodeURIComponent(outcomes[0].assetId)}&variant=original`;
  assert.equal(outcomes[0].url, outputUrl);
  const media = await fetch(`${f.base}${outputUrl}`, { headers: { Cookie: f.cookies.get(owner) } });
  assert.equal(media.status, 200);
  assert.equal(media.headers.get("content-type"), "image/png");

  const saved = await api("POST", `${base}/archive/save`, { assetId: assets[0].id });
  assert.notEqual(saved.asset.id, assets[0].id);
  assert.equal(saved.asset.projectId, group.id);
  assert.deepEqual(await api("POST", `${base}/archive/save`, { assetId: assets[0].id }), saved);
  const [copied] = (await api("GET", `/api/asset-library?projectId=${group.id}`)).assets;
  assert.equal(copied.sha256, assets[0].sha256);
  assert.equal(copied.sourceRecordId, assets[0].id);
  assert.equal((await api("GET", `/api/asset-library?projectId=${created.project.assetProjectId}`)).assets.length, 2);
  await api("POST", `${base}/source/prepare`, { assetId: copied.id }, 404);
  const linked = await api("POST", projectRoot, { launchId: "point-to-shared-asset", attachmentAssetIds: [copied.id], pixelCanvas: { assetProjectId: group.id, source: { type: "asset_project" } } });
  const prepare = `${projectRoot}/${linked.project.id}/pixel-canvas/tools/source/prepare`;
  const pinned = await api("POST", prepare, { assetId: copied.id });
  assert.equal(pinned.originalSource.assetId, copied.id);
  assert.equal(pinned.source.sha256, copied.sha256);
  assert.equal(pinned.source.projectId, linked.project.assetProjectId);
  assert.deepEqual(await api("POST", prepare, { assetId: copied.id }), pinned);
  await api("POST", "/api/creative/history-asset", { sourceHistoryId: "unknown-result" }, 404, other);
});


test("expansion prepares exact immutable inputs and archives only the protected PNG", async (t) => {
  const fixture = await startTeamFixture({ imageFixture: true, noProviderNetwork: true });
  t.after(() => fixture.close());
  const api = apiFor(fixture);
  const canvas = await api("POST", projectRoot, { launchId: "expansion-pixel-creation", pixelCanvas: {} });
  const projectId = canvas.project.assetProjectId;
  const tools = `${projectRoot}/${canvas.project.id}/pixel-canvas/tools`;
  assert.equal((await api("GET", `${tools}/generation/capabilities`)).expansion.supported, true);
  const codec = createExpansionFfmpegCodec();
  const width = 6;
  const height = 4;
  const pixels = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i += 1) pixels.set([25 + i, 80 + i, 180 - i, 255], i * 4);
  const original = await codec.encode({ pixels, width, height });
  const scope = `?projectId=${encodeURIComponent(projectId)}`;
  const started = await api("POST", `/api/asset-library/uploads${scope}`, {
    projectId, name: "expansion-source.png", filename: "expansion-source.png", mediaType: "image", mime: "image/png", bytes: original.length, operationId: "canvas-expansion-fixture-upload"
  }, 201);
  const url = new URL(started.upload.uploadUrl || started.upload.url, fixture.base);
  assert.equal(url.origin, fixture.base);
  url.searchParams.set("projectId", projectId);
  const uploaded = await fetch(url, { method: started.upload.method || "PUT", headers: { Cookie: fixture.cookies.get(owner), "content-type": "application/octet-stream" }, body: original });
  assert.equal(uploaded.status, 200);
  const { asset } = await api("POST", `/api/asset-library/uploads/complete${scope}`, { id: started.session.id, kind: "other" }, 201);
  const { source } = await api("POST", `${tools}/source/prepare`, { assetId: asset.id });
  const pick = ({ assetId, assetVersionId, sha256 }) => ({ assetId, assetVersionId, sha256 });
  const expansion = { version: 1, rect: { x: 2, y: 1, width, height }, target: { width: 10, height: 6 }, featherPx: 1 };
  const body = { source: pick(source), expansion };
  await api("POST", `${tools}/mask/prepare`, { ...body, source: { ...body.source, sha256: "0".repeat(64) } }, 409);
  const prepared = await api("POST", `${tools}/mask/prepare`, body);
  assert.equal(prepared.providerCalls, 0);
  assert.deepEqual(prepared.maskEdit.expansion.source, body.source);
  assert.deepEqual((await api("POST", `${tools}/mask/prepare`, body)).maskEdit, prepared.maskEdit);
  const { maskEdit, outputOptions } = prepared;
  const request = { model: DEFAULT_GENERATION_MODEL, prompt: "local fixture expansion", count: 1, kind: "scene", maskEdit, referenceAssetIds: [maskEdit.source.assetId], ...outputOptions };
  const operationId = "pixel-expansion-fixed";
  const submit = `${tools}/generation/submit`;
  const status = `${tools}/generation/status?operationId=${operationId}`;
  await api("POST", submit, { operationId, request: { ...request, ratio: "4:3" } }, 422);
  await api("GET", status, undefined, 404);
  const { batch } = await api("POST", submit, { operationId, request });
  assert.equal(batch.status, "succeeded", fixture.logs());
  const [attempt] = batch.items;
  assert.equal(attempt.status, "succeeded", fixture.logs());
  assert.deepEqual((await api("GET", status)).batch, batch);
  const media = await fetch(`${fixture.base}/api/asset-library/media?id=${encodeURIComponent(attempt.assetId)}&variant=original`, { headers: { Cookie: fixture.cookies.get(owner) } });
  assert.equal(media.status, 200);
  assert.equal(media.headers.get("content-type"), "image/png");
  const final = await codec.decode({ buffer: Buffer.from(await media.arrayBuffer()), mime: "image/png" });
  const at = (x, y) => Array.from(final.pixels.subarray((y * final.width + x) * 4, (y * final.width + x + 1) * 4));
  assert.deepEqual([final.width, final.height], [10, 6]);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const offset = (y * width + x) * 4;
      assert.deepEqual(at(expansion.rect.x + x, expansion.rect.y + y), Array.from(pixels.subarray(offset, offset + 4)));
    }
  }
  assert.deepEqual(at(0, 0), [180, 35, 90, 255]);
  const stored = (await api("GET", `/api/asset-library${scope}`)).assets.find(item => item.id === attempt.assetId);
  assert.equal(stored.sourceHistoryId, body.source.assetVersionId);
});

test("configured GPT mask routes cannot advertise or submit unverified expansion sizes", async (t) => {
  const fixture = await startTeamFixture({ noProviderNetwork: true });
  t.after(() => fixture.close());
  const api = apiFor(fixture);
  const crypto = createModelRelayCrypto({ secret: "1".repeat(64) });
  const relays = createModelRelayStore({
    dbPath: fixture.dbPath,
    encrypt: (value) => ({ envelope: crypto.encrypt(value), fingerprint: crypto.fingerprint(value) }),
    decrypt: (envelope) => crypto.decrypt(envelope)
  });
  const models = [DEFAULT_GENERATION_MODEL, "gpt-image-2.6-flare"];
  try {
    await relays.initialize({ legacyConfig: { image: { profiles: [] }, llm: { profiles: [] } } });
    const draft = await relays.saveProviderDraft({
      id: "openai", displayName: "Offline mask fixture", enabled: true,
      connections: [{ id: "offline-mask", displayName: "Offline mask", baseUrl: "https://image.example.test/v1",
        compatibilityMode: "openai", apiKey: "REPLACE_WITH_YOUR_VALUE", enabled: true,
        models: models.map((upstreamModel) => ({ modality: "image", upstreamModel, operations: ["image_generation", "image_edit"], enabled: true })) }]
    }, { expectedRevision: 1 });
    await relays.applyProvider("openai", { expectedRevision: draft.revision });
    for (const model of models) {
      await relays.updateRoute(imageRouteId(model), "offline-mask", { expectedRevision: 1, model });
    }
  } finally {
    relays.close();
  }
  const canvas = await api("POST", projectRoot, { launchId: "expansion-no-size-proof", pixelCanvas: {} });
  const tools = `${projectRoot}/${canvas.project.id}/pixel-canvas/tools`;
  const caps = await api("GET", `${tools}/generation/capabilities`);
  assert.deepEqual(caps.models.map(({ model, maskEditing }) => [model, maskEditing.supported]), models.map((model) => [model, true]));
  assert.equal(caps.expansion.supported, false);
  assert.deepEqual(caps.expansion.models, []);
  assert.deepEqual(caps.expansion.targets, []);
  const version = (assetId) => ({ assetId, assetVersionId: "not-prepared", sha256: "0".repeat(64) });
  const rect = { x: 8, y: 8, width: 1008, height: 1008 };
  const target = { width: 1024, height: 1024 };
  const source = version("original");
  const expansion = { version: 1, source, rect, featherPx: 1 };
  const prepared = await api("POST", `${tools}/mask/prepare`, { source, expansion: { version: 1, rect, target, featherPx: 1 } }, 503);
  assert.match(prepared.error.message, /已核对的供应商输出尺寸/);
  for (const model of models) {
    const result = await api("POST", `${tools}/generation/submit`, { operationId: `unverified-${model}`, request: {
      model, prompt: "offline expansion", ratio: "1:1", resolution: "1K",
      maskEdit: { source: version("padded"), mask: version("mask"), ...target, alphaSemantics: "zero-edits", expansion }
    } }, 503);
    assert.match(result.error.message, /尺寸缺少已核对的供应商输出证明/);
  }
  assert.deepEqual((await api("GET", `${tools}/generation/status`)).batches, []);

  // The fixture blocks sockets before the synthetic route can send a request.
  const operationId = "batch-with-uncertain-dispatch";
  const payload = { operationId, request: { model: DEFAULT_GENERATION_MODEL, prompt: "offline response lost", count: 3 } };
  const submit = () => api("POST", `${tools}/generation/submit`, payload);
  const { batch } = await submit();
  assert.deepEqual(batch.items.map(item => item.status), ["unknown", "cancelled", "cancelled"]);
  assert.deepEqual((await submit()).batch, batch);
  assert.deepEqual((await api("POST", `${tools}/generation/reconcile`, { operationId })).batch, batch);
});

function isolatedServerFunctions(names, dependencies) {
  // Execute the production functions without starting server.js or loading its environment.
  const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const definitions = names.map(name => {
    const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, "m"));
    const end = source.indexOf("\n}", start);
    assert.ok(start >= 0 && end > start, name);
    return source.slice(start, end + 2);
  });
  return runInNewContext(`${definitions.join("\n")}\n({ ${names.join(", ")} })`, dependencies);
}

test("canvas generation omits legacy imageSize for both GPT Image 2.6 models", async () => {
  const payloads = [];
  const { dispatchCreativePixelGeneration } = isolatedServerFunctions(["dispatchCreativePixelGeneration"], {
    ARK_IMAGE_MODELS: {},
    isGptImage26,
    resolveAssetLibraryAssets: async () => [],
    invokeJsonHandler: async (_, { body }) => {
      payloads.push(body);
      return { id: "mock-task" };
    },
    settleCreativePixelGeneration: async (_context, _batch, _item, result) => result.id
  });
  const models = GENERATION_MODEL_CATALOG.map(entry => entry.id).filter(isGptImage26);
  assert.ok(models.includes(DEFAULT_GENERATION_MODEL) && models.includes("gpt-image-2.6-flare"));
  for (const model of [...models, "nano-banana-pro-4k-vip"]) {
    const request = { model, prompt: "fixture", count: 1, ratio: "1:1", resolution: "1K" };
    assert.equal(await dispatchCreativePixelGeneration({}, { request, input: {}, operationId: "mock" }, { index: 0 }), "mock-task");
    const body = payloads.at(-1);
    assert.equal(body.model, model);
    assert.equal(body.resolution, "1K");
    if (isGptImage26(model)) assert.equal(Object.hasOwn(body, "imageSize"), false);
    else assert.equal(body.imageSize, "1K");
  }
});

test("GRSAI image replies recognize wrapped identifiers, task aliases and SSE", async () => {
  const { readGrsaiImageReply } = isolatedServerFunctions(["readUpstream", "readGrsaiImageReply"], {});
  for (const [body, id] of [
    [{ code: 0, data: { id: "nested-id", status: "queued" } }, "nested-id"],
    [{ code: 200, data: { taskId: " wrapped-task " } }, "wrapped-task"],
    [{ taskId: "direct-task" }, "direct-task"],
    [{ task_id: "snake-task" }, "snake-task"]
  ]) {
    assert.equal((await readGrsaiImageReply(Response.json(body))).id, id);
  }
  const stream = new Response([
    'event: progress', 'data: {"status":"running"}', '',
    'data: {"code":0,"data":{"taskId":"sse-task","status":"succeeded","results":[{"url":"https://fixture.invalid/result.png"}]}}', '',
    'data: [DONE]', 'data: {"incomplete":'
  ].join("\r\n"), { headers: { "content-type": "text/event-stream; charset=utf-8" } });
  const result = await readGrsaiImageReply(stream);
  assert.equal(result.id, "sse-task");
  assert.equal(result.status, "succeeded");
  assert.equal(result.results[0].url, "https://fixture.invalid/result.png");
});

test("GRSAI and CLIProxy mark HTTP 400 and 422 as safe no-submission", async () => {
  let status;
  const calls = [];
  const fetchFixture = async (url, { body }) => {
    assert.equal(new URL(url).origin, "https://fixture.invalid");
    calls.push({ url, body: JSON.parse(body) });
    return Response.json({ error: { message: "invalid fixture input" } }, { status });
  };
  const { generateWithGrsai, generateWithCliProxy } = isolatedServerFunctions([
    "statusError", "readUpstream", "readGrsaiImageReply", "isKeepOriginalRatio",
    "grsaiGenerationPayload", "generateWithGrsai", "generateWithCliProxy"
  ], {
    gptImage26Payload,
    isBananaModel: () => false,
    undiciFetch: fetchFixture,
    trimTrailingSlash: value => value.replace(/\/$/, ""),
    normalizedAuthHeader: value => `Bearer ${value}`,
    safeProviderErrorMessage: value => value,
    ensureCliProxyImageConfig: () => {},
    cliProxyReferenceImages: async () => [],
    normalizeReferenceSize: () => null,
    buildCliProxyImageRequest: payload => payload,
    AbortController,
    clearTimeout,
    setTimeout
  });
  const config = { base: "https://fixture.invalid", key: "synthetic-key" };
  const body = { model: DEFAULT_GENERATION_MODEL, ratio: "1:1", resolution: "1K" };
  for (status of [400, 422]) {
    await assert.rejects(generateWithGrsai(body, config), { statusCode: status, safeNoSubmission: true, message: "invalid fixture input" });
    await assert.rejects(generateWithCliProxy(body, { config }), { statusCode: status, safeNoSubmission: true, message: "invalid fixture input" });
  }
  status = 503;
  assert.equal((await generateWithGrsai(body, config)).statusCode, status);
  await assert.rejects(generateWithCliProxy(body, { config }), error => error.statusCode === status && !error.safeNoSubmission);
  assert.equal(calls.length, 6);
  for (const { body: sent } of calls.filter(call => call.url.endsWith("/v1/api/generate"))) {
    assert.match(sent.aspectRatio, /^\d+x\d+$/);
    assert.equal(Object.hasOwn(sent, "imageSize"), false);
  }
});
