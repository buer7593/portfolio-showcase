import assert from "node:assert/strict";
import test from "node:test";
import { FormData as UndiciFormData, Request as UndiciRequest } from "undici";

import {
  apiMartTaskId,
  buildApiMartImageRequest,
  getApiMartImageTask,
  listApiMartImageModels,
  normalizeApiMartBaseUrl,
  normalizeApiMartTask,
  prepareApiMartReference,
  submitApiMartImage
} from "../server.js";

const CONNECTION = Object.freeze({
  baseUrl: "https://api.apimart.ai/v1",
  apiKey: "test-only-key"
});

test("ApiMart keeps the official base URL and maps public image fields", () => {
  assert.equal(normalizeApiMartBaseUrl("https://api.apimart.ai/v1/"), CONNECTION.baseUrl);
  assert.throws(() => normalizeApiMartBaseUrl("https://example.com/v1"), /api\.apimart\.ai/);
  assert.deepEqual(buildApiMartImageRequest({
    prompt: "draw a cat",
    aspectRatio: "1:1",
    resolution: "2K",
    outputCount: 2,
    outputFormat: "webp"
  }, "gpt-image-2"), {
    model: "gpt-image-2",
    prompt: "draw a cat",
    size: "1:1",
    quality: "auto",
    n: 2,
    resolution: "2k",
    output_format: "webp"
  });
});

test("ApiMart accepts multiline prompts while rejecting unsafe control characters", () => {
  const prompt = "第一段：保持结构。\r\n第二段：提高材质。\n第三段：不要添加文字。";
  assert.equal(buildApiMartImageRequest({ prompt }, "gemini-3-pro-image-preview").prompt, prompt);
  assert.throws(
    () => buildApiMartImageRequest({ prompt: "正常内容\u0000隐藏内容" }, "gemini-3-pro-image-preview"),
    /提示词 无效/
  );
});

test("ApiMart maps Nano Banana 2.1 official and Ext models with resolution", () => {
  for (const model of ["gemini-nano-banana-2.1", "gemini-nano-banana-2.1-ext"]) {
    assert.deepEqual(buildApiMartImageRequest({
      prompt: "保持参考图主体一致",
      aspectRatio: "21:9",
      resolution: "4K",
      outputCount: 4
    }, model), {
      model,
      prompt: "保持参考图主体一致",
      size: "21:9",
      n: model.endsWith("-ext") ? 1 : 4,
      resolution: "4K"
    });
  }
});

test("ApiMart submission binds the asynchronous task without polling or fallback", async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return jsonResponse({ code: 200, data: [{ status: "submitted", task_id: "task_TEST_1" }] });
  };
  const result = await submitApiMartImage({
    payload: { prompt: "cat", aspectRatio: "1:1" },
    connection: CONNECTION,
    providerModel: "gpt-image-1.5-official"
  }, { fetch });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.apimart.ai/v1/images/generations");
  assert.match(calls[0].init.headers.Authorization, /^Bearer /);
  assert.deepEqual(result.data, { id: "task_TEST_1", status: "running" });
  assert.equal(apiMartTaskId({ data: [{ task_id: "invalid" }] }), "");
});

test("ApiMart task polling normalizes active, completed and failed states", async () => {
  const active = normalizeApiMartTask({ data: { id: "task_A", status: "processing" } });
  assert.deepEqual(active, { id: "task_A", status: "running" });
  const completed = normalizeApiMartTask({ data: {
    id: "task_A",
    status: "completed",
    result: { images: [{ url: ["https://upload.apimart.ai/f/result.png"] }] }
  } });
  assert.deepEqual(completed.results, [{ url: "https://upload.apimart.ai/f/result.png" }]);
  assert.equal(completed.status, "succeeded");
  const failed = normalizeApiMartTask({ data: { id: "task_A", status: "failed", error: { message: "bad request" } } });
  assert.equal(failed.status, "failed");
  assert.throws(() => normalizeApiMartTask({ data: {
    id: "task_A", status: "completed", result: { images: [{ url: ["https://evil.example/result.png"] }] }
  } }), /安全图片地址/);
});

test("ApiMart model directory and task APIs remain non-generating reads", async () => {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.includes("/models?")) return jsonResponse({ data: [{ id: "gpt-image-1.5-official", name: "GPT Image 1.5" }] });
    return jsonResponse({ data: { id: "task_TEST_2", status: "pending" } });
  };
  const proxyUrl = "http://127.0.0.1:17898";
  const models = await listApiMartImageModels(CONNECTION, { fetch, proxyUrl });
  const task = await getApiMartImageTask({ taskId: "task_TEST_2", connection: CONNECTION }, { fetch, proxyUrl });
  assert.deepEqual(models.map((item) => item.id), ["gpt-image-1.5-official"]);
  assert.equal(task.status, "running");
  assert.equal(calls.every((call) => !call.init.method || call.init.method === "GET"), true);
  assert.equal(calls.every((call) => Boolean(call.init.dispatcher)), true);
});

test("ApiMart reference upload uses undici multipart and maps original 4K requests", async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/uploads/images")) {
      return jsonResponse({ url: "https://getapib.org/image/reference.png" });
    }
    return jsonResponse({ code: 200, data: [{ status: "submitted", task_id: "task_TEST_REFERENCE" }] });
  };
  await submitApiMartImage({
    payload: { prompt: "shop", aspectRatio: "original", resolution: "4K" },
    connection: CONNECTION,
    providerModel: "gemini-3-pro-image-preview",
    references: [{ buffer: Buffer.from("image"), mime: "image/png", name: "shop.png" }]
  }, { fetch });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://api.apimart.ai/v1/uploads/images");
  assert.equal(calls[0].init.body instanceof UndiciFormData, true);
  const uploadRequest = new UndiciRequest(calls[0].url, { method: "POST", body: calls[0].init.body });
  assert.match(uploadRequest.headers.get("content-type"), /^multipart\/form-data; boundary=/);
  const request = JSON.parse(calls[1].init.body);
  assert.equal(request.model, "gemini-3-pro-image-preview");
  assert.equal(request.size, "auto");
  assert.equal(request.resolution, "4k");
  assert.deepEqual(request.image_urls, ["https://getapib.org/image/reference.png"]);
});

test("ApiMart rejects lookalike upload hosts", async () => {
  const fetch = async (url) => url.endsWith("/uploads/images")
    ? jsonResponse({ url: "https://getapib.org.example.com/image/reference.png" })
    : jsonResponse({ code: 200, data: [{ status: "submitted", task_id: "task_UNEXPECTED" }] });
  await assert.rejects(() => submitApiMartImage({
    payload: { prompt: "shop" },
    connection: CONNECTION,
    providerModel: "gemini-3-pro-image-preview",
    references: [{ buffer: Buffer.from("image"), mime: "image/png", name: "shop.png" }]
  }, { fetch }), /ApiMart 参考图上传返回了不安全地址/);
});

test("ApiMart rejects an oversized reference without lossy fallback", async () => {
  let resizeCalls = 0;
  await assert.rejects(() => prepareApiMartReference({
    buffer: Buffer.alloc(20 * 1024 * 1024 + 1),
    mime: "image/png",
    name: "large-reference.png"
  }, 0, {
    resizeImage: async () => { resizeCalls++; return Buffer.from('lossy'); }
  }), error => error.statusCode === 413 && /未自动缩图/.test(error.message));
  assert.equal(resizeCalls, 0);
});

test("ApiMart retains original references when a lossless candidate cannot be verified", async () => {
  const original = Buffer.alloc(5 * 1024 * 1024, 1);
  const result = await prepareApiMartReference({ buffer: original, mime: "image/png", name: "reference.png" }, 0, {
    resizeImage: async () => { throw Error("must not resize"); }
  });
  assert.equal(result.buffer === original, true);
  assert.equal(result.name, "reference.png");
  assert.equal(original[0], 1);
  const unchanged = await prepareApiMartReference({ buffer: original, mime: "image/png" }, 0, {
    losslessImage: async () => { throw Error("encoder unavailable"); }
  });
  assert.equal(unchanged.buffer, original);
});

test("ApiMart retries ECONNRESET on a new connection without retrying generation", async () => {
  const calls = [];
  const dispatchers = [];
  const createDispatcher = (proxyUrl) => {
    const dispatcher = {
      proxyUrl,
      closed: false,
      async destroy() { dispatcher.closed = true; }
    };
    dispatchers.push(dispatcher);
    return dispatcher;
  };
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (calls.length === 1) {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("socket reset"), { code: "ECONNRESET" }) });
    }
    assert.equal(dispatchers[0].closed, true);
    if (url.endsWith("/uploads/images")) return jsonResponse({ url: "https://getapib.org/image/reference.png" });
    return jsonResponse({ code: 200, data: [{ status: "submitted", task_id: "task_RETRY_OK" }] });
  };
  const result = await submitApiMartImage({
    payload: { prompt: "shop" },
    connection: CONNECTION,
    providerModel: "gemini-3-pro-image-preview",
    references: [{ buffer: Buffer.from("image"), mime: "image/png", name: "shop.png" }]
  }, { fetch, retryDelayMs: 0, proxyUrl: "http://127.0.0.1:17898", createDispatcher });
  assert.equal(calls.length, 3);
  assert.equal(dispatchers.length, 2);
  assert.notEqual(calls[0].init.dispatcher, calls[1].init.dispatcher);
  assert.notEqual(calls[0].init.body, calls[1].init.body);
  assert.notEqual(calls[1].init.dispatcher, calls[2].init.dispatcher);
  assert.equal(dispatchers.every((dispatcher) => dispatcher.closed), true);
  assert.equal(result.data.id, "task_RETRY_OK");
});

test("ApiMart defaults uploads to 90 seconds and keeps generation at 30 seconds", async (t) => {
  const delays = [];
  const originalSetTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (callback, delay, ...args) => {
    delays.push(delay);
    return originalSetTimeout(callback, delay, ...args);
  });
  await submitApiMartImage({
    payload: { prompt: "shop" },
    connection: CONNECTION,
    providerModel: "gemini-3-pro-image-preview",
    references: [{ buffer: Buffer.from("image"), mime: "image/png", name: "shop.png" }]
  }, {
    fetch: async (url) => url.endsWith("/uploads/images")
      ? jsonResponse({ url: "https://getapib.org/image/reference.png" })
      : jsonResponse({ data: [{ task_id: "task_TIMEOUT_DEFAULT" }] }),
    createDispatcher: () => ({ async destroy() {} })
  });
  assert.deepEqual(delays, [90000, 30000]);
});

test("ApiMart times out each upload attempt and destroys its connection before retry", { timeout: 8000 }, async () => {
  const calls = [];
  const closed = [];
  const createDispatcher = () => ({
    async destroy() { closed.push(true); }
  });
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/uploads/images")) {
      assert.equal(closed.length, calls.length - 1);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 3500);
        init.signal.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(init.signal.reason);
        }, { once: true });
      });
      return jsonResponse({ url: "https://getapib.org/image/reference.png" });
    }
    return jsonResponse({ code: 200, data: [{ status: "submitted", task_id: "task_UPLOAD_TIMEOUT" }] });
  };
  await assert.rejects(() => submitApiMartImage({
    payload: { prompt: "shop" },
    connection: CONNECTION,
    providerModel: "gemini-3-pro-image-preview",
    references: [{ buffer: Buffer.from("image"), mime: "image/png", name: "shop.png" }]
  }, {
    fetch,
    retryDelayMs: 0,
    proxyUrl: "http://127.0.0.1:17898",
    createDispatcher,
    uploadTimeoutMs: 3000
  }), /ApiMart 请求超时/);
  assert.equal(calls.length, 2);
  assert.equal(calls.every((call) => call.url.endsWith("/uploads/images")), true);
  assert.equal(closed.length, 2);
});

test("ApiMart never retries a generation submission with uncertain billing state", async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/uploads/images")) return jsonResponse({ url: "https://getapib.org/image/reference.png" });
    throw new Error("generation response was lost");
  };
  await assert.rejects(() => submitApiMartImage({
    payload: { prompt: "shop" },
    connection: CONNECTION,
    providerModel: "gemini-3-pro-image-preview",
    references: [{ buffer: Buffer.from("image"), mime: "image/png", name: "shop.png" }]
  }, { fetch, retryDelayMs: 0 }), /ApiMart 网络请求失败/);
  assert.equal(calls.length, 2);
});

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" }
  });
}
