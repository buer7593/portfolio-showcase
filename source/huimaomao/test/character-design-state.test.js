import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  CHARACTER_DESIGN_FACETS,
  buildCharacterDesignRequestBody,
  buildCharacterDirectionGenerationPayloads,
  buildCharacterReferenceSearchRequestBody,
  characterAssetFromResult,
  characterDesignCompleteness,
  characterDesignFailureMessage,
  characterDesignRetryRecordId,
  characterDesignSourceError,
  selectCharacterDesignFailureRecord,
  normalizeCharacterClarifications,
  parseCharacterDesignResponse,
  parseCharacterReferenceSearchResponse
} from "../public/character-design-state.js";
import {
  analyzeCharacterDesignWithProvider,
  extractReferenceImageUrlFromHtml,
  normalizeCharacterDesignImageInputs,
  requestRateLimitPolicy,
  runProviderWithRetry,
  searchCharacterReferencesWithProvider,
} from "../server.js";

const ONE_PIXEL_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function completeAnalysis() {
  return {
    characterName: "岚",
    oneLine: "守护边境遗迹的年轻机关师",
    immutableCore: ["年轻机关师", "左臂受伤", "携带折叠工具箱"],
    presentation: {
      mode: "character_board",
      sourceSpecified: false,
      description: "默认精美角色设定板"
    },
    facets: Object.fromEntries(CHARACTER_DESIGN_FACETS.map(({ id }, index) => [
      id,
      { value: `${id} 描述`, status: index < 4 ? "confirmed" : index < 6 ? "inferred" : "missing" }
    ])),
    questions: ["服装更偏军用还是民用？"],
    searchGroups: [
      { category: "服装", intent: "寻找结构", queries: ["沙漠机关师服装", "desert mechanic costume"] }
    ],
    directions: [1, 2, 3, 4].map((index) => ({
      title: `方向 ${index}`,
      concept: `轻量旅行装备方向 ${index}，以折叠机械结构作为视觉母题`,
      silhouette: `方向 ${index} 的上窄下宽轮廓与单侧工具箱重心`,
      palette: ["沙金", "靛蓝", `警示橙 ${index}`],
      materials: ["旧皮革", "做旧黄铜"],
      visualChanges: [
        `方向 ${index} 的分层防尘短外套`,
        `方向 ${index} 的折叠工具箱开启结构`,
        `方向 ${index} 的肩腰疏密对比`
      ],
      generationPrompt: `年轻机关师角色设定图，保留左臂旧伤和祖传折叠工具箱，采用方向 ${index} 的轻量维修服装`
    }))
  };
}

test("character design input rejects content that is too short", () => {
  assert.match(characterDesignSourceError("太短"), /至少输入 8 个字/);
  assert.equal(characterDesignSourceError("一个完整的人物设定文本"), "");
  assert.equal(characterDesignSourceError("", { imageCount: 1 }), "");
});

test("character design failure message distinguishes authorization and temporary upstream failures", () => {
  assert.equal(
    characterDesignFailureMessage({ statusCode: 504, message: "Gateway Timeout" }, { recordSaved: true }),
    "任务已保存，拆解服务暂时不可用，请稍后在该任务上重试。"
  );
  assert.equal(
    characterDesignFailureMessage(new Error("请求超时（300秒）"), { recordSaved: true }),
    "任务已保存，拆解服务暂时不可用，请稍后在该任务上重试。"
  );
  assert.equal(
    characterDesignFailureMessage({ statusCode: 401, message: "invalid token secret-value" }, { recordSaved: true }),
    "任务已保存，但角色拆解连接授权异常，请联系管理员检查连接。"
  );
  assert.equal(
    characterDesignFailureMessage(new Error("本地图片读取失败"), { recordSaved: false }),
    "拆解失败：本地图片读取失败"
  );
});

test("character design failure selection prefers the submitted record then a new matching failed record", () => {
  const records = [
    { id: "old-failed", status: "failed", sourceText: "旧角色设定", updatedAt: "2026-08-19T10:00:00.000Z" },
    { id: "new-other", status: "failed", sourceText: "其他角色设定", updatedAt: "2026-08-19T10:03:00.000Z" },
    { id: "new-match", status: "failed", sourceText: "本次角色设定", updatedAt: "2026-08-19T10:02:00.000Z" }
  ];

  assert.equal(selectCharacterDesignFailureRecord(records, {
    submittedRecordId: "old-failed",
    previousRecordIds: ["old-failed"],
    sourceText: "本次角色设定"
  }).id, "old-failed");
  assert.equal(selectCharacterDesignFailureRecord(records, {
    previousRecordIds: ["old-failed"],
    sourceText: "本次角色设定"
  }).id, "new-match");
  assert.equal(selectCharacterDesignFailureRecord([
    records[0],
    records[1]
  ], {
    previousRecordIds: ["old-failed"],
    sourceText: "旧角色设定"
  }), null);
});

test("character design retry reuses a failed record only when the source is unchanged", () => {
  const failed = { id: "record-failed", status: "failed", sourceText: "本次角色设定" };
  const analyzed = { ...failed, status: "analyzed" };

  assert.equal(characterDesignRetryRecordId(failed, " 本次角色设定\r\n"), "record-failed");
  assert.equal(characterDesignRetryRecordId(failed, "已经修改的角色设定"), undefined);
  assert.equal(characterDesignRetryRecordId(analyzed, "本次角色设定"), undefined);
  assert.equal(characterDesignRetryRecordId(analyzed, "本次角色设定", { clarifications: [] }), "record-failed");
});

test("character design page wires saved-record recovery and HTTP status into the failure path", () => {
  const script = readFileSync(new URL("../public/app-image-v3.js", import.meta.url), "utf8");

  assert.match(script, /recordId: submittedRecordId/);
  assert.match(script, /failedRequest: \{ submittedRecordId, previousRecordIds, sourceText \}/);
  assert.match(script, /responseError\.statusCode = res\.status/);
  assert.match(script, /setCharacterDesignStatus\(characterDesignFailureMessage\(error/);
});

test("character design request preserves source and uses reasoning effort", () => {
  const body = buildCharacterDesignRequestBody({
    model: "gpt-5.6-sol",
    reasoningEffort: "medium"
  }, {
    sourceText: "她拖着损坏的机械左臂走进废墟。"
  });

  assert.equal(body.model, "gpt-5.6-sol");
  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.equal(body.reasoning_effort, "medium");
  assert.equal("temperature" in body, false);
  assert.match(body.messages[0].content, /推测项必须标为 inferred/);
  assert.match(body.messages[0].content, /用户不会预先选择资料类型/);
  assert.match(body.messages[0].content, /四组最有价值、彼此正交的视觉变量/);
  assert.match(body.messages[0].content, /精美设计以结构、层级和完成度为先/);
  assert.match(body.messages[0].content, /避免无意义配件、廉价堆饰/);
  assert.match(body.messages[0].content, /presentation 只负责识别用户明确要求的画面形式/);
  assert.match(body.messages[0].content, /程序会在后续追加统一的构图、质量和负面契约/);
  assert.match(body.messages[1].content, /自行识别/);
  assert.doesNotMatch(body.messages[1].content, /输入类型：/);
  assert.match(body.messages[1].content, /机械左臂/);
});

test("character design request treats user clarification answers as confirmed input", () => {
  const body = buildCharacterDesignRequestBody({
    model: "gpt-5.6-sol",
    reasoningEffort: "medium"
  }, {
    sourceText: "她是一名年轻的边境机关师。",
    clarifications: [{
      question: "附图中的黑金铠甲是否保留？",
      answer: "不保留，服装以乌黑长发和深棕眼睛为准。"
    }]
  });

  assert.match(body.messages[0].content, /这些答复视为 confirmed/);
  assert.match(body.messages[1].content, /用户针对上一轮待确认问题的明确反馈/);
  assert.match(body.messages[1].content, /不保留，服装以乌黑长发和深棕眼睛为准/);
  assert.doesNotMatch(body.messages[1].content, /undefined/);
});

test("character clarification normalization requires question and answer and enforces limits", () => {
  const normalized = normalizeCharacterClarifications([
    { question: " 服装？ ", answer: " 民用。 " },
    { question: "没有回答", answer: "" },
    ...Array.from({ length: 6 }, (_, index) => ({ question: `问题 ${index}`, answer: `回答 ${index}` }))
  ]);

  assert.equal(normalized.length, 5);
  assert.deepEqual(normalized[0], { question: "服装？", answer: "民用。" });
  assert.ok(normalized.every((item) => item.question && item.answer));
});

test("character design request sends uploaded images as high-detail multimodal content", () => {
  const body = buildCharacterDesignRequestBody({
    model: "gpt-5.6-sol",
    reasoningEffort: "medium"
  }, {
    sourceText: "",
    sourceImages: [ONE_PIXEL_PNG]
  });

  assert.ok(Array.isArray(body.messages[1].content));
  assert.match(body.messages[1].content[0].text, /未提供文字/);
  assert.deepEqual(body.messages[1].content[1], {
    type: "image_url",
    image_url: { url: ONE_PIXEL_PNG, detail: "high" }
  });
  assert.match(body.messages[0].content, /文字与图片冲突时/);
});

test("character design image input validates count, format, and real image bytes", () => {
  assert.deepEqual(normalizeCharacterDesignImageInputs([ONE_PIXEL_PNG]), [ONE_PIXEL_PNG]);
  assert.throws(
    () => normalizeCharacterDesignImageInputs(Array(5).fill(ONE_PIXEL_PNG)),
    /最多上传 4 张/
  );
  assert.throws(
    () => normalizeCharacterDesignImageInputs(["data:image/png;base64,AAAA"]),
    /不是有效的/
  );
});

test("character design response parses fenced JSON and normalizes four directions", () => {
  const parsed = parseCharacterDesignResponse(`\`\`\`json\n${JSON.stringify(completeAnalysis())}\n\`\`\``);

  assert.equal(parsed.version, 2);
  assert.equal(parsed.characterName, "岚");
  assert.equal(parsed.directions.length, 4);
  assert.deepEqual(parsed.presentation, {
    mode: "character_board",
    sourceSpecified: false,
    description: "3:4 竖版精美角色设定板，以一个完整全身角色为绝对主体，辅以少量无文字局部细节特写，纯净中性背景"
  });
  assert.deepEqual(Object.keys(parsed.facets), CHARACTER_DESIGN_FACETS.map(({ id }) => id));
  assert.equal(characterDesignCompleteness(parsed), 63);
  assert.ok(parsed.directions[0].generationPrompt.startsWith(
    "年轻机关师角色设定图，保留左臂旧伤和祖传折叠工具箱"
  ));
  assert.match(parsed.directions[0].generationPrompt, /不可改变的角色核心：年轻机关师、左臂受伤、携带折叠工具箱/);
  assert.match(parsed.directions[0].generationPrompt, /3:4 竖版精美角色设定板/);
  assert.match(parsed.directions[0].generationPrompt, /主轮廓清晰且一眼可辨/);
  assert.match(parsed.directions[0].generationPrompt, /细节密度主次受控/);
  assert.match(parsed.directions[0].generationPrompt, /若附带参考图，只吸收/);
  assert.match(parsed.directions[0].generationPrompt, /禁止肢体畸变/);
  assert.match(parsed.directions[0].generationPrompt, /禁止文字、数字、标注、水印/);
  assert.ok(parsed.directions[0].generationPrompt.length <= 3000);
});

test("character design response refuses incomplete direction sets", () => {
  const value = completeAnalysis();
  value.directions.pop();
  assert.throws(
    () => parseCharacterDesignResponse(JSON.stringify(value)),
    /必须返回 4 个/
  );
});

test("character design response preserves a user-specified turnaround instead of the default board", () => {
  const value = completeAnalysis();
  value.presentation = {
    mode: "turnaround",
    sourceSpecified: true,
    description: "标准正侧背三视图，保持中立站姿"
  };
  const parsed = parseCharacterDesignResponse(JSON.stringify(value));

  assert.equal(parsed.presentation.mode, "turnaround");
  assert.equal(parsed.presentation.sourceSpecified, true);
  assert.match(parsed.directions[0].generationPrompt, /标准正侧背三视图，保持中立站姿/);
  assert.match(parsed.directions[0].generationPrompt, /保持正面、侧面、背面比例和服装结构一致/);
  assert.doesNotMatch(parsed.directions[0].generationPrompt, /辅以 2 至 3 个无文字局部细节放大/);
});

test("character design response refuses weak or duplicate visual directions", () => {
  const incomplete = completeAnalysis();
  incomplete.directions[0].visualChanges = ["只换一个装饰"];
  assert.throws(
    () => parseCharacterDesignResponse(JSON.stringify(incomplete)),
    /至少 3 项具体变化/
  );

  const duplicate = completeAnalysis();
  duplicate.directions[1] = {
    ...duplicate.directions[0],
    title: "换名但内容相同",
    generationPrompt: "另一段基础描述"
  };
  assert.throws(
    () => parseCharacterDesignResponse(JSON.stringify(duplicate)),
    /彼此不同的视觉方案/
  );
});

test("character design response requires the v2 presentation contract", () => {
  const value = completeAnalysis();
  delete value.presentation;
  assert.throws(
    () => parseCharacterDesignResponse(JSON.stringify(value)),
    /必须返回 presentation/
  );
});

test("character design provider posts to chat completions and returns normalized analysis", async () => {
  let request = null;
  const result = await analyzeCharacterDesignWithProvider({
    provider: "cliproxy",
    base: "http://127.0.0.1:8317/v1",
    key: "test-key",
    model: "gpt-5.6-sol",
    reasoningEffort: "medium",
    timeoutMs: 5000
  }, {
    sourceText: "岚是负责修复边境遗迹的年轻机关师。",
    sourceImages: [ONE_PIXEL_PNG]
  }, {
    fetch: async (url, options) => {
      request = { url, options };
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(completeAnalysis()) } }]
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
  });

  assert.equal(request.url, "http://127.0.0.1:8317/v1/chat/completions");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.Authorization, "Bearer test-key");
  assert.equal(JSON.parse(request.options.body).messages[1].content[1].image_url.detail, "high");
  assert.equal(result.analysis.characterName, "岚");
  assert.equal(result.analysis.directions.length, 4);
});

test("character design analysis has its own authenticated rate-limit policy", () => {
  const policy = requestRateLimitPolicy("POST", "/api/character-design/analyze");
  assert.equal(policy.name, "character-design");
  assert.equal(policy.limit, 30);
});

test("character reference search request uses Responses web_search with the compact brief", () => {
  const body = buildCharacterReferenceSearchRequestBody({
    model: "gpt-5.6-terra",
    reasoningEffort: "medium"
  }, {
    analysis: completeAnalysis()
  });

  assert.equal(body.model, "gpt-5.6-terra");
  assert.deepEqual(body.tools, [{
    type: "web_search",
    search_context_size: "high",
    filters: { allowed_domains: ["huaban.com", "pinterest.com", "artstation.com"] }
  }]);
  assert.deepEqual(body.include, ["web_search_call.action.sources"]);
  assert.equal(body.reasoning.effort, "medium");
  assert.match(body.input, /严禁编造网址/);
  assert.match(body.input, /折叠工具箱/);
  assert.match(body.input, /不要返回真人照片/);
  assert.match(body.input, /花瓣 huaban\.com 至少 3 张/);
  assert.match(body.input, /Pinterest pinterest\.com 至少 3 张/);
  assert.match(body.input, /禁止 Behance/);
});

test("four directions produce four independent GPT Image 2.6 tasks with optional shared references", () => {
  const analysis = parseCharacterDesignResponse(JSON.stringify(completeAnalysis()));
  const payloads = buildCharacterDirectionGenerationPayloads(
    analysis,
    ["https://cdn.example.com/a.jpg", "https://cdn.example.com/b.jpg"],
    { aspectRatio: "1728x2304" }
  );

  assert.equal(payloads.length, 4);
  assert.deepEqual(new Set(payloads.map((item) => item.prompt)).size, 4);
  assert.ok(payloads.every((item) => item.model === "gpt-image-2.6-sunburst" && item.quality === "high"));
  assert.ok(payloads.every((item) => item.resolution === "2K" && item.ratio === "3:4"));
  assert.ok(payloads.every((item) => item.images.length === 2));
  assert.ok(payloads.every((item) => item.optimizePrompt === false));
  assert.ok(payloads.every((item, index) => (
    item.prompt === analysis.directions[index].generationPrompt
    && item.originalPrompt === analysis.directions[index].generationPrompt
  )));
  assert.ok(payloads.every((item) => (
    !("batchGroupId" in item) && !("batchIndex" in item) && !("batchTotal" in item)
  )));

  const legacyAnalysis = {
    ...completeAnalysis(),
    version: 1,
    directions: completeAnalysis().directions.map((direction, index) => ({
      ...direction,
      generationPrompt: `旧记录提示词 ${index + 1}`
    }))
  };
  const textOnlyPayloads = buildCharacterDirectionGenerationPayloads(
    legacyAnalysis,
    [],
    { aspectRatio: "1728x2304", model: "nano-banana-pro-4k-vip" }
  );
  assert.equal(textOnlyPayloads.length, 4);
  assert.ok(textOnlyPayloads.every((item) => item.model === "nano-banana-pro-4k-vip"));
  assert.ok(textOnlyPayloads.every((item) => (
    item.images.length === 0 && item.imageSize === "2K" && item.aspectRatio === "3:4"
  )));
  assert.deepEqual(
    textOnlyPayloads.map((item) => item.prompt),
    ["旧记录提示词 1", "旧记录提示词 2", "旧记录提示词 3", "旧记录提示词 4"]
  );
  assert.ok(textOnlyPayloads.every((item) => item.optimizePrompt === false));
});

test("Sol retry stays on the same model and succeeds on the second attempt", async () => {
  const provider = {
    provider: "cliproxy",
    model: "gpt-5.6-sol",
    reasoningEffort: "medium"
  };
  const models = [];
  const result = await runProviderWithRetry(provider, async (activeProvider) => {
    models.push(activeProvider.model);
    if (models.length === 1) throw Object.assign(new Error("temporary timeout"), { statusCode: 504 });
    return { analysis: completeAnalysis() };
  }, { attempts: 2, logger: { info() {}, warn() {} } });

  assert.deepEqual(models, ["gpt-5.6-sol", "gpt-5.6-sol"]);
  assert.equal(result.model, "gpt-5.6-sol");
  assert.equal(result.provider, "cliproxy");
});

test("character reference search parser keeps HTTPS images and marks cited source pages", () => {
  const sourcePageUrl = "https://www.pinterest.com/pin/reference-one/";
  const parsed = parseCharacterReferenceSearchResponse(JSON.stringify({
    summary: "覆盖工具和服装",
    items: [{
      title: "沙漠维修服",
      sourcePageUrl,
      imageUrl: "https://i.pinimg.com/reference-one.jpg",
      category: "服装",
      whyRelevant: "适合观察防尘结构"
    }, {
      title: "不安全图片",
      sourcePageUrl: "https://behance.net/reference/two",
      imageUrl: "https://cdn.behance.net/reference-two.jpg"
    }]
  }), ["https://www.pinterest.com/pin/reference-one/"]);

  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].sourceVerified, true);
  assert.equal(parsed.items[0].sourceDomain, "pinterest.com");
  assert.equal(parsed.items[0].thumbnailUrl, "https://i.pinimg.com/reference-one.jpg");
});

test("character reference results drop unapproved sites and sort Huaban before Pinterest and ArtStation", () => {
  const parsed = parseCharacterReferenceSearchResponse(JSON.stringify({
    items: [
      { title: "A", sourcePageUrl: "https://www.artstation.com/artwork/a", imageUrl: "https://cdn.example.com/a.jpg" },
      { title: "B", sourcePageUrl: "https://www.behance.net/gallery/b", imageUrl: "https://cdn.example.com/b.jpg" },
      { title: "C", sourcePageUrl: "https://www.pinterest.com/pin/c", imageUrl: "https://i.pinimg.com/c.jpg" },
      { title: "D", sourcePageUrl: "https://huaban.com/pins/d", imageUrl: "https://hbimg.huabanimg.com/d.jpg" }
    ]
  }));

  assert.deepEqual(parsed.items.map((item) => item.sourceDomain), [
    "huaban.com",
    "pinterest.com",
    "artstation.com"
  ]);
});

test("character reference provider posts to Responses and extracts web-search sources", async () => {
  let request = null;
  const sourcePageUrl = "https://huaban.com/pins/reference-one";
  const responseText = JSON.stringify({
    summary: "两类参考",
    items: [{
      title: "荒漠机修服",
      sourcePageUrl,
      imageUrl: "https://hbimg.huabanimg.com/mechanic.jpg",
      category: "服装",
      whyRelevant: "支持防尘层次设计"
    }]
  });
  const result = await searchCharacterReferencesWithProvider({
    provider: "cliproxy",
    base: "http://127.0.0.1:8317/v1",
    key: "test-key",
    model: "gpt-5.6-terra",
    reasoningEffort: "medium",
    timeoutMs: 5000
  }, {
    analysis: completeAnalysis()
  }, {
    fetch: async (url, options) => {
      request = { url, options };
      return new Response(JSON.stringify({
        status: "completed",
        output: [{
          type: "web_search_call",
          status: "completed",
          action: { type: "search", sources: [{ url: sourcePageUrl }] }
        }, {
          type: "message",
          content: [{ type: "output_text", text: responseText }]
        }]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
    resolveReferenceImages: async (references) => references
  });

  assert.equal(request.url, "http://127.0.0.1:8317/v1/responses");
  assert.equal(request.options.headers.Authorization, "Bearer test-key");
  assert.equal(result.references.items[0].sourceVerified, true);
  assert.equal(result.sourceCount, 1);
});

test("reference page metadata resolves a real HTTPS image URL", () => {
  const html = `
    <html><head>
      <meta property="og:image" content="https://cdn.example.com/image.jpg?width=1200&amp;height=900">
    </head></html>
  `;
  assert.equal(
    extractReferenceImageUrlFromHtml(html, "https://example.com/reference"),
    "https://cdn.example.com/image.jpg?width=1200&height=900"
  );
  assert.equal(
    extractReferenceImageUrlFromHtml('<meta property="og:image" content="http://127.0.0.1/private.png">', "https://example.com"),
    ""
  );
});

test("character reference search has a stricter authenticated rate-limit policy", () => {
  const policy = requestRateLimitPolicy("POST", "/api/character-design/references");
  assert.equal(policy.name, "character-references");
  assert.equal(policy.limit, 10);
});

test("role handoff saves linked archived results and only matches DNA to the original design prompt", () => {
  const analysis = completeAnalysis();
  const originalPrompt = analysis.directions[0].generationPrompt;
  const design = { id: "design-a", title: "角色甲", analysis, generationHistoryIds: ["history-a"] };
  const generated = { localId: "history-a", status: "succeeded", storedImage: "role.png", payload: { originalPrompt } };
  assert.equal(characterAssetFromResult(design, { ...generated, localId: "not-linked" }), null);
  assert.equal(characterAssetFromResult(design, { ...generated, status: "running" }), null);
  assert.equal(characterAssetFromResult(design, { ...generated, storedImage: "", url: "https://example.test/pending.png" }), null);
  const result = characterAssetFromResult(design, generated);
  assert.equal(result.sourceHistoryId, "history-a");
  assert.equal(result.name, "角色甲 · " + analysis.directions[0].title);
  assert.match(result.notes, /角色 DNA：身份：identity 描述/);
  assert.match(result.notes, /生图提示词：/);
  assert.deepEqual(characterAssetFromResult(design, generated, { includeContext: false }).tags, ["AI生图", "角色设计"]);
  assert.equal(characterAssetFromResult(design, generated, { includeContext: false }).notes, "");
  const legacy = characterAssetFromResult(design, { ...generated, payload: { prompt: "旧版本角色提示词" } });
  assert.equal(legacy.name, "角色甲 · 角色设定图");
  assert.equal(legacy.notes, "生图提示词：旧版本角色提示词");
});
