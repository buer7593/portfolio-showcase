import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { discoverModelRelayModels, mergeDiscoveryDraft } from "../model-relay-model-discovery.js";
import { selectModelRelayModel } from "../model-relay-protocols.js";
import { createModelRelayCallLogger, modelRelayFailureDetails } from "../model-relay-router.js";
import { createModelRelayCallLogStore } from "../model-relay-call-log-store.js";
import { submitApiMartImage } from "../server.js";

const names = ["gemini-nano-banana-2.1", "gemini-nano-banana-2.1-ext"];
const connection = { providerId: "apimart", compatibilityMode: "apimart", baseUrl: "https://api.apimart.ai/v1", apiKey: "offline", models: [] };
const model = { id: "existing-image", upstreamModel: names[1], modality: "image", adapterId: "apimart", operations: ["image_generation"], enabled: false, constraints: { keep: "original" } };
const response = body => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const detected = { ...model, operations: ["image_generation", "image_edit"], source: "apimart_documented_image_profile" };

for (const name of names) {
  test(`officially documented reference capability supplements incomplete ApiMart tags for ${name}`, async () => {
    const calls = [];
    const result = await discoverModelRelayModels(connection, { fetch: async (url, init) => {
      calls.push({ url, method: init.method });
      return response({ data: [{ id: name, category: "image", capability_tags: ["Text to Image"] }] });
    } });
    assert.deepEqual(calls, [{ url: "https://api.apimart.ai/v1/models?expand=category", method: "GET" }]);
    assert.deepEqual(result.models[0].operations, ["image_generation", "image_edit"]);
    assert.equal(result.models[0].source, "apimart_documented_image_profile");
    assert.equal(result.models[0].enabled, false);
  });
}

test("generic input schema and similar model names never enable unverified reference support", async () => {
  const result = await discoverModelRelayModels(connection, { fetch: async () => response({ data: [
    { id: "unknown-image", category: "image", capability_tags: ["Text to Image"], parameters: { input_schema: { properties: { image_urls: { type: "array" } } } } },
    { id: names[1] + "-unverified", category: "image", capability_tags: ["Text to Image"] },
    { id: names[0], category: "chat", capability_tags: ["Text"] }
  ] }) });
  assert.deepEqual(result.models.map(m => m.operations), [["image_generation"], ["image_generation"], ["text_generation"]]);
});

test("directory enrichment never mutates existing applied models or silently enables them", async () => {
  const configured = { ...connection, models: [structuredClone(model)] };
  const before = structuredClone(configured);
  const discovery = await discoverModelRelayModels(configured, { fetch: async () => response({ data: [{ id: names[1], category: "image", capability_tags: ["Text to Image"] }] }) });
  assert.deepEqual(configured, before);
  assert.deepEqual(mergeDiscoveryDraft(configured.models, discovery, discovery.models.map(m => m.id)), configured.models);
});

async function uiHelpers() {
  const source = await readFile(new URL("../public/monitor.js", import.meta.url), "utf8");
  const start = source.indexOf("function relayReferenceOperationSuggestion(");
  const end = source.indexOf("\nfunction showModelRelayError", start);
  assert.ok(start >= 0 && end > start, "actual UI capability helpers must exist");
  return vm.runInNewContext(source.slice(start, end) + ";({relayReferenceOperationSuggestion,applyRelayReferenceOperationSuggestion,relayReferenceCapabilityNotice})");
}

test("explicit adoption adds only reference editing and preserves disabled state and other fields", async () => {
  const ui = await uiHelpers();
  const before = structuredClone(model);
  const adopted = ui.applyRelayReferenceOperationSuggestion(model, detected, "apimart");
  assert.deepEqual(Array.from(adopted.operations), ["image_generation", "image_edit"]);
  assert.equal(adopted.enabled, false);
  assert.equal(adopted.id, model.id);
  assert.equal(adopted.constraints, model.constraints);
  assert.deepEqual(model, before);
  const noGeneration = { ...model, operations: [] };
  assert.deepEqual(Array.from(ui.applyRelayReferenceOperationSuggestion(noGeneration, detected, "apimart").operations), ["image_edit"]);
});

test("stale name, changed protocol and unverified metadata cannot apply an operation suggestion", async () => {
  const ui = await uiHelpers();
  for (const [existing, proposed, mode] of [
    [{ ...model, upstreamModel: "another-image" }, detected, "apimart"],
    [model, detected, "openai"],
    [model, { ...detected, source: "upstream_untrusted" }, "apimart"],
    [{ ...model, adapterId: "openai" }, detected, "apimart"]
  ]) assert.equal(ui.applyRelayReferenceOperationSuggestion(existing, proposed, mode), existing);
});

test("route notice distinguishes missing reference configuration from protocol selection", async () => {
  const ui = await uiHelpers();
  const input = { ...connection, models: [{ ...model, enabled: true }] };
  assert.match(ui.relayReferenceCapabilityNotice(input, names[1]), /参考图编辑未配置/);
  assert.equal(ui.relayReferenceCapabilityNotice({ ...input, models: [{ ...model, operations: ["image_generation", "image_edit"] }] }, names[1]), "");
});

test("confirmation preview identifies the added reference operation and async image protocol", async () => {
  const source = await readFile(new URL("../public/monitor.js", import.meta.url), "utf8");
  const start = source.indexOf("function prepareRelaySetupSummary(");
  const end = source.indexOf("function relaySetupPayload(", start);
  const fields = { "[data-setup-summary]": { innerHTML: "" }, '[name="setup-site"]': { value: "ApiMart" }, '[name="setup-name"]': { value: "图像连接" }, '[name="setup-mode"]': { value: "apimart", selectedOptions: [{ textContent: "ApiMart 媒体接口" }] } };
  const session = { source: { revision: 14 }, connection: { id: "image", models: [model] }, rows: [{ selected: true, model: { ...model, operations: ["image_generation", "image_edit"] } }], dialog: { querySelector: key => fields[key] } };
  const context = vm.createContext({ showRelayBindingBlockers() {}, validateRelaySetupConnection: () => true, setupStatus() {}, relayModelDependencies: () => [], state: { modelRelayRoutes: [] }, modelRelayCapabilityOperations: { image: ["image_generation", "image_edit"] }, modelRelayCapabilityLabels: { image: "图像" }, escapeHtml: value => String(value) });
  vm.runInContext(source.slice(start, end), context);
  assert.equal(context.prepareRelaySetupSummary(session), true);
  const summary = fields["[data-setup-summary]"].innerHTML;
  assert.match(summary, /ApiMart 图像生成（异步任务）/);
  assert.match(summary, /新增支持操作/);
  assert.ok(summary.includes(model.upstreamModel));
  assert.match(summary, /参考图编辑/);
  assert.match(summary, /停用/);
});

test("missing image operation identifies the model and management step while keeping the legacy error code", () => {
  assert.throws(() => selectModelRelayModel({ ...connection, models: [{ ...model, enabled: true, available: true }] }, "image_edit", names[1]), error => {
    assert.equal(error.code, "MODEL_RELAY_MODEL_NOT_CONFIGURED");
    assert.match(error.message, /参考图编辑/);
    assert.ok(error.message.includes(names[1]));
    assert.match(error.message, /管理模型/);
    assert.equal(error.operation, "image_edit");
    return true;
  });
  assert.throws(() => selectModelRelayModel({ ...connection, models: [] }, "image_generation", "unknown"), { code: "MODEL_RELAY_MODEL_NOT_CONFIGURED" });
  assert.throws(() => selectModelRelayModel({ ...connection, models: [{ ...model, enabled: true }], providerId: "other" }, "image_generation", names[1]), { code: "MODEL_RELAY_APIMART_REQUIRED" });
});

const disconnected = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });

test("reference upload failure retains its stage and cannot submit a generation request", async () => {
  const paths = [];
  await assert.rejects(submitApiMartImage({ payload: { prompt: "offline fixture" }, connection, providerModel: names[1], references: [{ buffer: Buffer.from("offline"), mime: "image/png", name: "offline.png" }] }, {
    retryDelayMs: 0, createDispatcher: () => ({ destroy: async () => {} }),
    fetch: async url => { paths.push(new URL(url).pathname); throw disconnected(); }
  }), error => {
    assert.equal(error.networkCode, "ECONNRESET");
    assert.equal(error.upstreamStage, "reference_upload");
    assert.match(error.message, /参考图上传/);
    assert.match(error.message, /未提交生成/);
    assert.equal(modelRelayFailureDetails(error).causeCode, "ECONNRESET");
    assert.equal(modelRelayFailureDetails(error).stage, "reference_upload");
    return true;
  });
  assert.deepEqual(paths, ["/v1/uploads/images", "/v1/uploads/images"]);
});

test("generation transport failure is marked uncertain and never automatically retried", async () => {
  let calls = 0;
  await assert.rejects(submitApiMartImage({ payload: { prompt: "offline fixture" }, connection, providerModel: names[1] }, {
    fetch: async () => { calls++; throw disconnected(); }
  }), error => {
    assert.equal(error.upstreamStage, "image_submit");
    assert.equal(error.submissionUncertain, true);
    assert.match(error.message, /未确认/);
    return true;
  });
  assert.equal(calls, 1);
});

test("network wrappers are logged as network failures while real upstream HTTP 502 stays distinct", async t => {
  const store = createModelRelayCallLogStore({ dbPath: ":memory:" });
  await store.initialize(); t.after(() => store.close());
  const logger = createModelRelayCallLogger({ store });
  await assert.rejects(logger.call({ providerId: "apimart", model: names[1] }, { requestId: "network", phase: "submit" }, async () => { throw Object.assign(new Error("wrapper"), { statusCode: 502, networkCode: "ECONNRESET" }); }));
  await assert.rejects(logger.call({ providerId: "apimart", model: names[1] }, { requestId: "http", phase: "submit" }, async () => { throw Object.assign(new Error("HTTP response"), { statusCode: 502 }); }));
  const rows = store.list().items;
  assert.equal(rows.find(r => r.requestId === "network").errorCode, "NETWORK_CONNECTION");
  assert.equal(rows.find(r => r.requestId === "network").taskState, "unknown");
  assert.equal(rows.find(r => r.requestId === "http").errorCode, "UPSTREAM_HTTP_502");
});

test("successful reference requests retain the existing upload and async generation endpoints", async () => {
  const calls = [];
  const result = await submitApiMartImage({ payload: { prompt: "offline fixture" }, connection, providerModel: names[1], references: [{ buffer: Buffer.from("offline"), mime: "image/png", name: "offline.png" }] }, {
    createDispatcher: () => ({ destroy: async () => {} }), fetch: async (url, init) => {
      const pathname = new URL(url).pathname;
      calls.push({ path: pathname, method: init.method, body: typeof init.body === "string" ? JSON.parse(init.body) : null });
      return response(pathname.endsWith("/uploads/images") ? { data: { url: "https://apimart.ai/offline.png" } } : { data: [{ task_id: "task_OFFLINE", status: "submitted" }] });
    }
  });
  assert.deepEqual(calls.map(x => x.path), ["/v1/uploads/images", "/v1/images/generations"]);
  assert.deepEqual(calls[1].body.image_urls, ["https://apimart.ai/offline.png"]);
  assert.notEqual(calls[1].body.official_fallback, true);
  assert.equal(result.data.status, "running");
});

test("diagnostic fields accept only safe cause codes and known stage names", () => {
  const details = modelRelayFailureDetails({ networkCode: "untrusted credential text", upstreamStage: "https://unsafe.example/secret" });
  assert.equal(details.causeCode, "");
  assert.equal(details.stage, "upstream_request");
  assert.doesNotMatch(JSON.stringify(details), /credential|unsafe/);
});
