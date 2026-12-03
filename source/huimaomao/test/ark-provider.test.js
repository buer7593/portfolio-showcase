import assert from "node:assert/strict";
import test from "node:test";

import {
  ARK_IMAGE_MODELS,
  ARK_VIDEO_MODELS,
  ArkProviderError,
  buildArkImageRequest,
  buildArkVideoRequest,
  buildVideoTaskListQuery,
  createArkProvider,
  getArkModelCapabilities,
  mapArkError,
  querySeedreamRelay,
  submitSeedreamRelay
} from "../ark-provider.js";

const KEY = "mock-only-key";
const IMAGE = "https://cos.example.com/reference.png?signature=test";
const VIDEO = "https://cos.example.com/reference.mp4?signature=test";
const AUDIO = "https://cos.example.com/reference.mp3?signature=test";

test("capability table exposes the approved four image and three video models", () => {
  assert.deepEqual(Object.keys(ARK_IMAGE_MODELS), [
    "doubao-seedream-5-5-261028",
    "doubao-seedream-5-0-pro-260628",
    "doubao-seedream-5-0-260128",
    "doubao-seedream-4-5-251128"
  ]);
  assert.deepEqual(Object.keys(ARK_VIDEO_MODELS), [
    "doubao-seedance-2-0-260128",
    "doubao-seedance-2-0-fast-260128",
    "doubao-seedance-2-0-mini-260615"
  ]);
  assert.equal(getArkModelCapabilities("doubao-seedream-5-0-260128").webSearch, true);
  assert.equal(getArkModelCapabilities("doubao-seedream-4-5-251128").stream, true);
  assert.equal(getArkModelCapabilities("doubao-seedance-2-0-fast-260128").resolutions.includes("1080p"), false);
  assert.equal(getArkModelCapabilities("doubao-seedance-2-0-260128").webSearch, true);
  assert.equal(getArkModelCapabilities("missing"), null);
});

test("Seedream 5 Lite request supports references, group output and web search", () => {
  const request = buildArkImageRequest({
    model: "doubao-seedream-5-0-260128",
    prompt: "保持角色造型，生成三个镜头",
    images: [IMAGE, "https://cos.example.com/reference-2.webp"],
    size: "4K",
    sequential: true,
    maxImages: 3,
    webSearch: true,
    outputFormat: "png",
    watermark: false
  });
  assert.deepEqual(request, {
    model: "doubao-seedream-5-0-260128",
    prompt: "保持角色造型，生成三个镜头",
    size: "4K",
    response_format: "url",
    watermark: false,
    image: [IMAGE, "https://cos.example.com/reference-2.webp"],
    sequential_image_generation: "auto",
    sequential_image_generation_options: { max_images: 3 },
    tools: [{ type: "web_search" }],
    output_format: "png"
  });
});

test("image capability validation rejects unsupported combinations", () => {
  assert.throws(
    () => buildArkImageRequest({
      model: "doubao-seedream-5-0-pro-260628",
      prompt: "组图",
      sequential: true,
      maxImages: 2
    }),
    (error) => error instanceof ArkProviderError
      && error.statusCode === 422
      && /不支持组图/.test(error.message)
  );
  assert.throws(
    () => buildArkImageRequest({
      model: "doubao-seedream-4-5-251128",
      prompt: "联网",
      webSearch: true
    }),
    /不支持联网搜索/
  );
  assert.throws(
    () => buildArkImageRequest({
      model: "doubao-seedream-5-0-260128",
      prompt: "数量超限",
      images: Array.from({ length: 14 }, (_, index) => `https://cos.example.com/${index}.png`),
      sequential: true,
      maxImages: 2
    }),
    /本次最多生成 1 张/
  );
  assert.throws(
    () => buildArkImageRequest({
      model: "doubao-seedream-5-0-pro-260628",
      prompt: "不安全地址",
      images: ["http://127.0.0.1/private.png"]
    }),
    /必须使用 HTTPS/
  );
});

test("Seedance multimodal request uses the official content structure", () => {
  const request = buildArkVideoRequest({
    model: "doubao-seedance-2-0-260128",
    mode: "reference",
    prompt: "沿用全部角色设计并生成镜头",
    images: [{ url: IMAGE, role: "reference_image" }],
    videos: [{ url: VIDEO, role: "reference_video" }],
    audios: [{ url: AUDIO, role: "reference_audio" }],
    resolution: "4k",
    ratio: "16:9",
    duration: 11,
    generateAudio: true,
    returnLastFrame: true,
    webSearch: true,
    watermark: false,
    callbackUrl: "https://example.invalid/api/ark/video/callback/mock",
    executionExpiresAfter: 7200
  });
  assert.deepEqual(request, {
    model: "doubao-seedance-2-0-260128",
    content: [
      { type: "text", text: "沿用全部角色设计并生成镜头" },
      {
        type: "image_url",
        image_url: { url: IMAGE },
        role: "reference_image"
      },
      {
        type: "video_url",
        video_url: { url: VIDEO },
        role: "reference_video"
      },
      {
        type: "audio_url",
        audio_url: { url: AUDIO },
        role: "reference_audio"
      }
    ],
    resolution: "4k",
    ratio: "16:9",
    duration: 11,
    generate_audio: true,
    return_last_frame: true,
    watermark: false,
    tools: [{ type: "web_search" }],
    callback_url: "https://example.invalid/api/ark/video/callback/mock",
    execution_expires_after: 7200
  });
});

test("Seedance mode and model validation blocks invalid media combinations", () => {
  assert.throws(
    () => buildArkVideoRequest({
      model: "doubao-seedance-2-0-fast-260128",
      mode: "text",
      prompt: "测试",
      resolution: "1080p"
    }),
    /不支持 1080p/
  );
  assert.throws(
    () => buildArkVideoRequest({
      model: "doubao-seedance-2-0-260128",
      mode: "reference",
      audios: [AUDIO]
    }),
    /音频不能作为唯一媒体输入/
  );
  assert.throws(
    () => buildArkVideoRequest({
      model: "doubao-seedance-2-0-260128",
      mode: "first_last_frame",
      prompt: "首尾帧",
      images: [{ url: IMAGE, role: "first_frame" }]
    }),
    /必须同时指定/
  );
  assert.throws(
    () => buildArkVideoRequest({
      model: "doubao-seedance-2-0-260128",
      mode: "edit",
      prompt: "编辑视频"
    }),
    /必须指定一段参考视频/
  );
  assert.throws(
    () => buildArkVideoRequest({
      model: "doubao-seedance-2-0-260128",
      mode: "first_frame",
      prompt: "首帧",
      images: [
        { url: IMAGE, role: "first_frame" },
        { url: "https://cos.example.com/extra.png", role: "reference_image" }
      ]
    }),
    /且只能指定首帧图片/
  );
  assert.throws(
    () => buildArkVideoRequest({
      model: "doubao-seedance-2-0-260128",
      mode: "reference",
      prompt: "超时长",
      videos: [
        { url: VIDEO, role: "reference_video", durationMs: 8_000, mime: "video/mp4", fps: 30 },
        { url: "https://cos.example.com/reference-2.mp4", role: "reference_video", durationMs: 8_000, mime: "video/mp4", fps: 30 }
      ]
    }),
    /总时长不能超过 15 秒/
  );
  assert.throws(
    () => buildArkVideoRequest({
      model: "doubao-seedance-2-0-260128",
      mode: "reference",
      prompt: "错误帧率",
      videos: [{ url: VIDEO, role: "reference_video", durationMs: 4_000, mime: "video/mp4", fps: 12 }]
    }),
    /24-60 FPS/
  );
});

test("provider uses injected fetch and normalizes image responses", async () => {
  const calls = [];
  const provider = createArkProvider({
    apiKey: KEY,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return jsonResponse({
        model: "doubao-seedream-4-5-251128",
        created: 123,
        data: [{ url: "https://ark.example.com/result.png", size: "2048x2048" }],
        usage: { generated_images: 1, output_tokens: 100, ignored: "secret" }
      });
    }
  });
  const result = await provider.generateImage({
    model: "doubao-seedream-4-5-251128",
    prompt: "游戏插画",
    size: "2K"
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://ark.cn-beijing.volces.com/api/v3/images/generations");
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${KEY}`);
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    model: "doubao-seedream-4-5-251128",
    prompt: "游戏插画",
    size: "2K",
    response_format: "url",
    watermark: false,
    sequential_image_generation: "disabled"
  });
  assert.deepEqual(result, {
    model: "doubao-seedream-4-5-251128",
    created: 123,
    images: [{
      url: "https://ark.example.com/result.png",
      base64: null,
      size: "2048x2048"
    }],
    usage: { generated_images: 1, output_tokens: 100 }
  });
});

test("provider creates, queries, cancels and lists video tasks", async () => {
  const calls = [];
  const provider = createArkProvider({
    apiKey: KEY,
    fetch: async (url, init) => {
      const target = new URL(url);
      calls.push({ method: init.method, pathname: target.pathname, search: target.search });
      if (init.method === "POST") {
        return jsonResponse({ id: "cgt-create", status: "queued" });
      }
      if (init.method === "DELETE") {
        return jsonResponse({ id: "cgt-create", status: "cancelled" });
      }
      if (target.search) {
        return jsonResponse({
          items: [{
            id: "cgt-list",
            model: "doubao-seedance-2-0-260128",
            status: "succeeded",
            content: {
              video_url: "https://ark.example.com/result.mp4",
              last_frame_url: "https://ark.example.com/last.jpg"
            },
            duration: 4,
            resolution: "720p"
          }],
          total: 1
        });
      }
      return jsonResponse({
        id: "cgt-create",
        model: "doubao-seedance-2-0-260128",
        status: "running",
        usage: { completion_tokens: 200, total_tokens: 200 }
      });
    }
  });

  const created = await provider.createVideoTask({
    model: "doubao-seedance-2-0-260128",
    mode: "text",
    prompt: "猫咪奔跑",
    duration: 4
  });
  const queried = await provider.getVideoTask(created.id);
  const cancelled = await provider.cancelVideoTask(created.id);
  const listed = await provider.listVideoTasks({
    pageNum: 1,
    pageSize: 20,
    status: "succeeded",
    taskIds: ["cgt-list"],
    model: "doubao-seedance-2-0-260128"
  });

  assert.deepEqual(created, {
    id: "cgt-create",
    model: "doubao-seedance-2-0-260128",
    status: "queued",
    createdAt: null
  });
  assert.equal(queried.status, "running");
  assert.deepEqual(cancelled, {
    id: "cgt-create",
    status: "cancelled",
    cancelled: true
  });
  assert.equal(listed.items[0].videoUrl, "https://ark.example.com/result.mp4");
  assert.equal(listed.items[0].lastFrameUrl, "https://ark.example.com/last.jpg");
  assert.equal(listed.total, 1);
  assert.deepEqual(calls.map((call) => call.method), ["POST", "GET", "DELETE", "GET"]);
  assert.match(calls[3].search, /page_num=1/);
  assert.match(calls[3].search, /filter\.status=succeeded/);
  assert.match(calls[3].search, /filter\.task_ids=cgt-list/);
});

test("list query uses only the documented filter keys", () => {
  const query = buildVideoTaskListQuery({
    page_num: 2,
    page_size: 30,
    status: "running",
    task_ids: ["cgt-a", "cgt-b"],
    model: "doubao-seedance-2-0-mini-260615",
    owner: "must-not-pass"
  });
  const params = new URLSearchParams(query.slice(1));
  assert.equal(params.get("page_num"), "2");
  assert.equal(params.get("page_size"), "30");
  assert.equal(params.get("filter.status"), "running");
  assert.deepEqual(params.getAll("filter.task_ids"), ["cgt-a", "cgt-b"]);
  assert.equal(params.get("filter.model"), "doubao-seedance-2-0-mini-260615");
  assert.equal(params.has("owner"), false);
});

test("upstream errors are mapped to safe stable messages without raw details", async () => {
  const secret = "REDACTED";
  const provider = createArkProvider({
    apiKey: KEY,
    fetch: async () => jsonResponse({
      error: {
        code: "InputImageSensitiveContentDetected",
        message: `provider rejected ${secret}`
      }
    }, 400)
  });
  await assert.rejects(
    provider.generateImage({
      model: "doubao-seedream-4-5-251128",
      prompt: "测试",
      size: "2K"
    }),
    (error) => {
      assert.equal(error.statusCode, 422);
      assert.equal(error.retryable, false);
      assert.equal(error.expose, true);
      assert.match(error.message, /安全检查/);
      assert.equal(error.message.includes(secret), false);
      assert.equal(JSON.stringify(error).includes(secret), false);
      return true;
    }
  );

  const authError = mapArkError(401, {
    error: { message: `bad key ${secret}` }
  });
  assert.equal(authError.statusCode, 503);
  assert.equal(authError.message.includes(secret), false);
});

test("invalid JSON, network failures and timeout conditions remain safe and retryable", async () => {
  const invalidJsonProvider = createArkProvider({
    apiKey: KEY,
    fetch: async () => new Response("<html>upstream stack and secret</html>", { status: 502 })
  });
  await assert.rejects(
    invalidJsonProvider.getVideoTask("cgt-safe"),
    (error) => error.reason === "ark_invalid_json"
      && error.retryable === true
      && !error.message.includes("secret")
  );

  const networkProvider = createArkProvider({
    apiKey: KEY,
    fetch: async () => {
      throw new Error("connect ECONNREFUSED private-host");
    }
  });
  await assert.rejects(
    networkProvider.getVideoTask("cgt-safe"),
    (error) => error.reason === "ark_network_error"
      && error.statusCode === 502
      && !error.message.includes("private-host")
  );
});

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

const SEEDREAM_55 = "doubao-seedream-5-5-261028";

const apimart55 = {
  providerId: "apimart",
  compatibilityMode: "apimart",
  baseUrl: "https://api.apimart.ai/v1/",
  model: "seedream-5-5",
  apiKey: KEY
};
const laozhang55 = {
  providerId: "laozhang",
  compatibilityMode: "laozhang",
  baseUrl: "https://api2.laozhang.ai",
  model: "seedream-5-5-261028",
  apiKey: KEY
};
const APIMART_IMAGE_TASK = "task_seedream_fixture";

test("Seedream 5.5 ApiMart submits generation without changing exact dimensions or alpha settings", async () => {
  const arkBody = buildArkImageRequest({
    model: SEEDREAM_55, prompt: "透明物体", images: [IMAGE], size: "1280x720",
    resolution: "1K", background: "transparent"
  });
  const fetchImpl = async (url, init) => {
    assert.equal(url, "https://api.apimart.ai/v1/images/generations");
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer " + KEY);
    assert.deepEqual(JSON.parse(init.body), {
      model: "seedream-5-5", size: "1280x720", watermark: false,
      prompt: "透明物体", image_urls: [IMAGE], background: "transparent", output_format: "png"
    });
    return Response.json({ code: 200, data: [{ task_id: APIMART_IMAGE_TASK }] });
  };
  assert.deepEqual(await submitSeedreamRelay({ connection: apimart55, arkBody, fetchImpl }), {
    taskId: APIMART_IMAGE_TASK, status: "running"
  });
});

test("Seedream 5.5 ApiMart preserves async layer placement and OCR, and accepts missing optional metadata", async () => {
  const arkBody = buildArkImageRequest({
    model: SEEDREAM_55, images: [IMAGE], layerDecomposition: true, textRecognition: true, layerLimit: 3,
    size: "1.5K"
  });
  const taskId = APIMART_IMAGE_TASK;
  const fetchImpl = async (url, init) => {
    if (init.method === "POST") {
      assert.deepEqual(JSON.parse(init.body), {
        model: "seedream-5-5", size: "1.5K", watermark: false, output_format: "png",
        image_urls: [IMAGE], layer_decomposition: true,
        layer_decomposition_options: { max_images: 3, text_recognition: true }
      });
      return Response.json({ code: 200, data: [{ task_id: taskId }] });
    }
    assert.equal(url, "https://api.apimart.ai/v1/tasks/" + taskId);
    assert.equal(init.method, "GET");
    assert.equal(init.body, undefined);
    const images = [{
      url: ["https://outputs.example.com/base.png", "https://outputs.example.com/text.png", "https://outputs.example.com/extra.png"],
      layers: [
        { z_index: 0, size: "1536x1536" },
        { z_index: 1, size: "1024x1024", bounding_box: { absolute: [1, 2, 10, 12] },
          text_recognition: { text: "标题", lines: [{ runs: [{ text: "标题", style: { bold: true } }] }] } },
        {}
      ]
    }];
    return Response.json({ code: 200, data: { id: taskId, status: "completed", result: { images } } });
  };
  const submitted = await submitSeedreamRelay({ connection: apimart55, arkBody, fetchImpl });
  assert.equal(submitted.status, "running");
  const result = await querySeedreamRelay({ connection: apimart55, taskId, arkBody, fetchImpl });
  assert.equal(result.status, "succeeded");
  assert.deepEqual(result.response.images.map(image => image.zIndex), [0, 1, 2]);
  assert.equal(result.response.images[1].layerRole, "layer");
  assert.deepEqual(result.response.images[1].boundingBox, { absolute: [1, 2, 10, 12] });
  assert.equal(result.response.images[1].textRecognition.lines[0].runs[0].style.bold, true);
  assert.equal(Object.hasOwn(result.response.images[2], "boundingBox"), false);
});

test("Seedream ApiMart maps task states without forwarding upstream messages and binds query ID", async () => {
  const arkBody = { model: SEEDREAM_55 };
  const taskId = APIMART_IMAGE_TASK;
  const fetchTask = (id, status) => async () => Response.json({
    code: 200, data: { id, status, error: { message: "private vendor detail" } }
  });
  const query = fetchImpl => querySeedreamRelay({ connection: apimart55, taskId, arkBody, fetchImpl });
  assert.deepEqual(await query(fetchTask(taskId, "processing")), { taskId, status: "running" });
  const result = await query(fetchTask(taskId, "failed"));
  assert.equal(result.status, "failed");
  assert.doesNotMatch(result.error, /private/);
  await assert.rejects(query(fetchTask("task_unrelated", "processing")), { reason: "apimart_seedream_task_mismatch" });
  await assert.rejects(querySeedreamRelay({ connection: apimart55, taskId: "task_x?foo=1", arkBody, fetchImpl: assert.fail }),
    { reason: "apimart_seedream_task_invalid" });
});

test("Seedream 5.5 LaoZhang uses the native synchronous layer request and response", async () => {
  const arkBody = buildArkImageRequest({
    model: SEEDREAM_55, images: [IMAGE], layerDecomposition: true, textRecognition: true, layerLimit: 2
  });
  const fetchImpl = async (url, init) => {
    assert.equal(url, "https://api2.laozhang.ai/v1/images/generations");
    assert.equal(init.method, "POST");
    assert.equal(init.headers.Authorization, "Bearer " + KEY);
    assert.deepEqual(JSON.parse(init.body), { ...arkBody, model: "seedream-5-5-261028" });
    return Response.json({
      model: "dola-seedream-5-5-261028",
      data: [
        { url: "https://outputs.example.com/base.png", size: "1536x1536", z_index: 0 },
        { url: "https://outputs.example.com/layer.png", z_index: 1, bounding_box: { normalized: [1, 2, 501, 502] } }
      ]
    });
  };
  const result = await submitSeedreamRelay({ connection: laozhang55, arkBody, fetchImpl });
  assert.equal(result.taskId, null);
  assert.equal(result.status, "succeeded");
  assert.equal(result.response.model, "dola-seedream-5-5-261028");
  assert.deepEqual(result.response.images[1].boundingBox, { normalized: [1, 2, 501, 502] });
});

test("Seedream route parameters change across suppliers without silent downgrade or generation fallback", async () => {
  const lite = buildArkImageRequest({
    model: "doubao-seedream-5-0-260128", prompt: "组图", size: "4096x2304",
    resolution: "4K", sequential: true, maxImages: 3, images: [IMAGE]
  });
  const submit = (connection, arkBody, extra) => submitSeedreamRelay({ connection, arkBody, ...extra });
  const fetchImpl = async (_url, init) => {
    assert.deepEqual(JSON.parse(init.body), {
      model: "seedream-5-0-lite", prompt: "组图", size: "16:9", resolution: "4K",
      n: 3, image_urls: [IMAGE], watermark: false
    });
    return Response.json({ code: 200, data: [{ task_id: APIMART_IMAGE_TASK }] });
  };
  await submit({ ...apimart55, model: "seedream-5-0-lite" }, lite, { resolution: "4K", fetchImpl });
  await assert.rejects(submit({ ...laozhang55, model: "seedream-5-0-260128" }, lite, { resolution: "4K", fetchImpl: assert.fail }),
    { reason: "laozhang_seedream_resolution_unsupported" });
  const group45 = buildArkImageRequest({
    model: "doubao-seedream-4-5-251128", prompt: "组图", size: "2K", sequential: true, maxImages: 2
  });
  await assert.rejects(submit({ ...apimart55, model: "seedream-4-5" }, group45, { fetchImpl: assert.fail }),
    { reason: "apimart_seedream_group_reference_required" });
});

test("Seedream relay rejects wrong model, origin or protocol before transport and sends only one POST on uncertain failures", async () => {
  const arkBody = buildArkImageRequest({ model: SEEDREAM_55, prompt: "生图" });
  for (const [overrides, reason] of [
    [{ model: "seedream-5-0-pro" }, "apimart_seedream_binding_invalid"],
    [{ baseUrl: "https://api.apimart.ai.example.com/v1" }, "apimart_seedream_origin_invalid"],
    [{ compatibilityMode: "openai" }, "apimart_seedream_binding_invalid"]
  ]) {
    await assert.rejects(submitSeedreamRelay({
      connection: { ...apimart55, ...overrides }, arkBody, fetchImpl: assert.fail
    }), { reason });
  }
  let requests = 0;
  await assert.rejects(submitSeedreamRelay({
    connection: apimart55, arkBody,
    fetchImpl: async () => {
      requests += 1;
      throw new Error("private transport detail");
    }
  }), error => error.reason === "apimart_seedream_submit_unconfirmed" && !JSON.stringify(error).includes("private"));
  assert.equal(requests, 1);
});

test("Seedream 5.5 preserves explicit and adaptive sizes with all three background choices", () => {
  const input = { model: SEEDREAM_55, prompt: "做一张 9:16 手机壁纸" };
  assert.deepEqual(getArkModelCapabilities(SEEDREAM_55).backgroundModes, ["auto", "transparent", "opaque"]);
  const adaptive = buildArkImageRequest({ ...input, size: "1.5K", background: "auto" });
  assert.equal(adaptive.size, "1.5K");
  assert.equal(adaptive.prompt, input.prompt);
  assert.equal(adaptive.background, "auto");
  const original = buildArkImageRequest({ ...input, size: "1536x2048", resolution: "2K", background: "transparent" });
  assert.equal(original.size, "1536x2048");
  assert.equal(original.background, "transparent");
  assert.equal(original.output_format, "png");
  assert.equal(buildArkImageRequest({ ...input, background: "opaque" }).background, "opaque");
  assert.throws(() => buildArkImageRequest({ ...input, background: "transparent", outputFormat: "jpeg" }), /透明背景仅支持 PNG/);
  assert.throws(() => buildArkImageRequest({ ...input, background: "white" }), /背景模式/);
  assert.throws(() => buildArkImageRequest({ ...input, model: "doubao-seedream-5-0-pro-260628", background: "auto" }), /背景模式/);
});

test("Seedream 5.5 layer decomposition has its own one-image contract and an optional prompt", () => {
  const input = { model: SEEDREAM_55, images: [IMAGE], layerDecomposition: true };
  assert.deepEqual(buildArkImageRequest(input), {
    model: SEEDREAM_55, image: IMAGE, size: "auto", output_format: "png",
    response_format: "url", watermark: false, layer_decomposition: true,
    layer_decomposition_options: { max_images: 8, text_recognition: false }
  });
  const described = buildArkImageRequest({ ...input, size: "1.5K", prompt: "拆出标题", layerLimit: 4, textRecognition: true });
  assert.equal(described.prompt, "拆出标题");
  assert.equal(described.size, "1.5K");
  assert.deepEqual(described.layer_decomposition_options, { max_images: 4, text_recognition: true });
  for (const invalid of [
    { images: [] }, { images: [IMAGE, IMAGE] }, { size: "1536x2048" }, { size: "4K" },
    { background: "auto" }, { layerLimit: 1 }, { layerLimit: 101 }, { sequential: true },
    { webSearch: true }, { stream: true }, { outputCount: 2 },
    { model: "doubao-seedream-5-0-pro-260628" }
  ]) assert.throws(() => buildArkImageRequest({ ...input, ...invalid }), { statusCode: 422 });
  assert.throws(() => buildArkImageRequest({ model: SEEDREAM_55, prompt: "画花朵", textRecognition: true }), /仅适用于/);
});

test("layer results preserve placement and optional formatted OCR in Z order", async () => {
  const box = { absolute: [10, 20, 150, 70], normalized: [5, 10, 75, 35] };
  const recognition = {
    text: "秋日市集",
    lines: [{ bounding_box: box, runs: [
      { text: "秋日", style: { similar_font_family: "Source Han Sans", foreground_color: "#DAB860", bold: true, shadow: false } },
      { text: "市集", style: { foreground_color: "#FFFFFF", translucent: true, underline: false } }
    ] }]
  };
  const base = { url: "https://example.com/base.png", size: "2048x2048", z_index: 0 };
  const layer = { url: "https://example.com/layer.png", size: "1792x896", z_index: 1,
    name: "标题", description: "海报标题", bounding_box: box, text_recognition: recognition };
  const calls = [];
  let data = [layer, base];
  const provider = createArkProvider({ apiKey: KEY, fetch: async (_url, init) => {
    calls.push(JSON.parse(init.body));
    return Response.json({ model: SEEDREAM_55, data, usage: { generated_images: data.length } });
  } });
  const input = { model: SEEDREAM_55, images: [IMAGE], layerDecomposition: true, layerLimit: 2 };
  const result = await provider.generateImage({ ...input, textRecognition: true });
  assert.deepEqual(calls[0].layer_decomposition_options, { max_images: 2, text_recognition: true });
  assert.equal(result.images[0].layerRole, "base");
  assert.equal(result.images[1].layerRole, "layer");
  assert.equal(result.images[1].zIndex, 1);
  assert.equal(result.images[1].name, "标题");
  assert.deepEqual(result.images[1].boundingBox, box);
  assert.deepEqual(result.images[1].textRecognition, recognition);
  assert.equal("textRecognition" in (await provider.generateImage(input)).images[1], false);
  data = [base, { ...layer, text_recognition: undefined }];
  assert.equal("textRecognition" in (await provider.generateImage({ ...input, textRecognition: true })).images[1], false);
  data = [base, { ...layer, bounding_box: undefined }];
  await assert.rejects(provider.generateImage(input), { reason: "ark_image_layer_result_invalid" });
  data = [layer, layer];
  await assert.rejects(provider.generateImage(input), { reason: "ark_image_layer_result_invalid" });
});
