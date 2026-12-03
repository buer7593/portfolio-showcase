import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzePromptReferenceIntent,
  composeScopedReferencePrompt,
  scopedReferenceSystemPrompt,
  validateScopedReferenceAnalysis
} from "../prompt-reference-rules.js";
import {
  buildPromptOptimizationRequestBody,
  optimizePromptWithProvider
} from "../server.js";

test("指定图片局部区域时只授权该区域", () => {
  const intent = analyzePromptReferenceIntent("只参考图二的头饰，角色其他部分保持不变", 2);

  assert.equal(intent.requiresVisualAnalysis, true);
  assert.equal(intent.ambiguous, false);
  assert.deepEqual(intent.selectedImageIndexes, [2]);
  assert.deepEqual(intent.targets.map(({ imageIndex, scopeKind, scopes }) => ({
    imageIndex,
    scopeKind,
    scopes
  })), [{
    imageIndex: 2,
    scopeKind: "region",
    scopes: ["headwear"]
  }]);
});

test("全局属性可以观察全图但只授权指定维度", () => {
  const intent = analyzePromptReferenceIntent("参考全图的画风和光影，人物造型不要改变", 1);

  assert.equal(intent.requiresVisualAnalysis, true);
  assert.equal(intent.targets[0].scopeKind, "global_attribute");
  assert.deepEqual(intent.targets[0].scopes.sort(), ["lighting", "style"]);
});

test("用户明确参考全图时授权完整拆解", () => {
  const intent = analyzePromptReferenceIntent("完整参考图二全图进行制作", 2);

  assert.equal(intent.requiresVisualAnalysis, true);
  assert.equal(intent.targets[0].imageIndex, 2);
  assert.equal(intent.targets[0].scopeKind, "full_image");
  assert.deepEqual(intent.targets[0].scopes, []);
});

test("多个参考图按用户文字分别绑定范围", () => {
  const intent = analyzePromptReferenceIntent("保留图一人物，把发型换成图二的发型", 2);

  assert.equal(intent.ambiguous, false);
  assert.deepEqual(intent.targets.map(({ imageIndex, scopes }) => ({ imageIndex, scopes })), [
    { imageIndex: 1, scopes: ["character"] },
    { imageIndex: 2, scopes: ["hair"] }
  ]);
});

test("用户指定词库外的定制区域时仍可按原词授权拆解", () => {
  const intent = analyzePromptReferenceIntent("只参考图二的袖口纹样，其他部分保持不变", 2);

  assert.equal(intent.ambiguous, false);
  assert.equal(intent.targets[0].scopeKind, "region");
  assert.deepEqual(intent.targets[0].scopes, ["custom:袖口纹样"]);

  const analysis = validateScopedReferenceAnalysis({
    referenceAnalyses: [{
      imageIndex: 2,
      scopeKind: "region",
      details: {
        "custom:袖口纹样": "双层金线回纹，边缘有细密橙色珐琅点缀"
      }
    }]
  }, intent);
  const prompt = composeScopedReferencePrompt(
    "只参考图二的袖口纹样，其他部分保持不变",
    analysis,
    intent
  );
  assert.match(prompt, /定向拆解（仅限袖口纹样）/);
});

test("多图未唯一指定图片时保留原始指令且不看图", () => {
  const intent = analyzePromptReferenceIntent("参考图片中的头饰生成，其他不变", 3);

  assert.equal(intent.ambiguous, true);
  assert.equal(intent.requiresVisualAnalysis, false);
  assert.deepEqual(intent.selectedImageIndexes, []);
  assert.match(intent.ambiguityReason, /未唯一指定/);
});

test("唯一图片但未指定区域、属性或全图时不擅自扩大范围", () => {
  const intent = analyzePromptReferenceIntent("按照参考图生成", 1);

  assert.equal(intent.ambiguous, true);
  assert.equal(intent.requiresVisualAnalysis, false);
  assert.match(intent.ambiguityReason, /未明确.*范围/);
});

test("细化是处理动作而这张图明确授权全图范围", () => {
  const intent = analyzePromptReferenceIntent("参考图一，帮我细化这张图", 1);

  assert.equal(intent.ambiguous, false);
  assert.equal(intent.requiresVisualAnalysis, true);
  assert.deepEqual(intent.selectedImageIndexes, [1]);
  assert.equal(intent.targets[0].scopeKind, "full_image");
  assert.deepEqual(intent.targets[0].scopes, []);
  assert.ok(intent.targets[0].operations.includes("refine"));
});

test("细化场景只授权场景且人物只作为空间定位参照", () => {
  const intent = analyzePromptReferenceIntent("参考图一，帮我细化这个场景，不要改人物", 1);

  assert.equal(intent.ambiguous, false);
  assert.equal(intent.targets[0].scopeKind, "region");
  assert.deepEqual(intent.targets[0].scopes, ["background"]);
  assert.ok(intent.targets[0].operations.includes("refine"));
  assert.match(scopedReferenceSystemPrompt(intent), /人物只能作为空间定位参照/);
});

test("细化角色只授权角色且不迁移背景", () => {
  const intent = analyzePromptReferenceIntent("参考图一，帮我细化这个角色，不要改背景", 1);

  assert.equal(intent.ambiguous, false);
  assert.equal(intent.targets[0].scopeKind, "region");
  assert.deepEqual(intent.targets[0].scopes, ["character"]);
  assert.ok(intent.targets[0].operations.includes("refine"));
  assert.match(scopedReferenceSystemPrompt(intent), /不得迁移背景/);
});

test("细化具体物体按用户原词建立定制范围", () => {
  const intent = analyzePromptReferenceIntent("参考图一，帮我细化这座祭坛", 1);

  assert.equal(intent.ambiguous, false);
  assert.equal(intent.targets[0].scopeKind, "region");
  assert.deepEqual(intent.targets[0].scopes, ["custom:祭坛"]);
  assert.ok(intent.targets[0].operations.includes("refine"));
});

test("细化没有宾语时仍然保留原始指令且不看图", () => {
  const intent = analyzePromptReferenceIntent("参考图一，帮我细化一下", 1);

  assert.equal(intent.ambiguous, true);
  assert.equal(intent.requiresVisualAnalysis, false);
  assert.deepEqual(intent.selectedImageIndexes, []);
});

test("细化动作的直接宾语优先于后续保持和排除条件", () => {
  const scene = analyzePromptReferenceIntent("参考图一，细化场景，不要改人物", 1);
  const fullImage = analyzePromptReferenceIntent("参考图一，细化这张图，但不要改人物", 1);
  const nestedScene = analyzePromptReferenceIntent("参考图一，细化这张图里的场景", 1);
  const noPunctuation = analyzePromptReferenceIntent("参考图一帮我细化场景不要改人物", 1);

  assert.deepEqual(scene.targets[0].scopes, ["background"]);
  assert.equal(fullImage.targets[0].scopeKind, "full_image");
  assert.deepEqual(nestedScene.targets[0].scopes, ["background"]);
  assert.deepEqual(noPunctuation.targets[0].scopes, ["background"]);
});

test("细化指定属性只授权这些属性而不是笼统 detail", () => {
  const intent = analyzePromptReferenceIntent("参考图一，细化材质和光影", 1);

  assert.equal(intent.ambiguous, false);
  assert.equal(intent.targets[0].scopeKind, "global_attribute");
  assert.deepEqual(intent.targets[0].scopes.sort(), ["lighting", "material"]);
  assert.ok(intent.targets[0].operations.includes("refine"));
});

test("多图细化必须唯一指定目标图片", () => {
  const explicit = analyzePromptReferenceIntent("参考图二，帮我细化这个场景", 3);
  const ambiguous = analyzePromptReferenceIntent("参考图片，帮我细化这个场景", 3);

  assert.deepEqual(explicit.selectedImageIndexes, [2]);
  assert.deepEqual(explicit.targets[0].scopes, ["background"]);
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.requiresVisualAnalysis, false);
});

test("不存在的图片索引不会触发视觉分析", () => {
  const intent = analyzePromptReferenceIntent("参考图三的服装", 2);

  assert.equal(intent.ambiguous, true);
  assert.equal(intent.requiresVisualAnalysis, false);
  assert.match(intent.ambiguityReason, /不存在/);
});

test("中文编号支持主站最多十四张参考图", () => {
  const intent = analyzePromptReferenceIntent("只参考图十四的背景", 14);

  assert.equal(intent.ambiguous, false);
  assert.deepEqual(intent.selectedImageIndexes, [14]);
  assert.deepEqual(intent.targets[0].scopes, ["background"]);
});

test("视觉拆解只接受服务器授权的字段", () => {
  const intent = analyzePromptReferenceIntent("只参考图二的头饰", 2);

  assert.throws(() => validateScopedReferenceAnalysis({
    referenceAnalyses: [{
      imageIndex: 2,
      scopeKind: "region",
      details: {
        headwear: "金色镂空冠饰",
        costume: "白色长裙"
      }
    }]
  }, intent), /未授权字段 costume/);
});

test("全图拆解必须返回足够完整的可见信息", () => {
  const intent = analyzePromptReferenceIntent("完整参考图一全图", 1);

  assert.throws(() => validateScopedReferenceAnalysis({
    referenceAnalyses: [{
      imageIndex: 1,
      scopeKind: "full_image",
      details: {
        subject: "单人角色",
        composition: "居中构图"
      }
    }]
  }, intent), /全图拆解不完整/);
});

test("服务器只把白名单视觉拆解拼入最终提示词", () => {
  const original = "保留图一人物，只把头饰替换成图二的头饰";
  const intent = analyzePromptReferenceIntent(original, 2);
  const analysis = validateScopedReferenceAnalysis({
    referenceAnalyses: [
      {
        imageIndex: 1,
        scopeKind: "region",
        details: { character: "年轻女性角色，小脸、修长体态和精致五官比例" }
      },
      {
        imageIndex: 2,
        scopeKind: "region",
        details: { headwear: "金色镂空冠饰，中央嵌橙色珐琅装饰" }
      }
    ]
  }, intent);
  const prompt = composeScopedReferencePrompt(original, analysis, intent, {
    imageModel: "nano-banana-pro-4k-vip",
    qualitySuffix: "高清细节。"
  });

  assert.ok(prompt.startsWith(original));
  assert.match(prompt, /参考图1定向拆解（仅限人物与角色造型）/);
  assert.match(prompt, /参考图2定向拆解（仅限头饰）/);
  assert.match(prompt, /未在用户原文及上述授权拆解中出现的参考图信息不得迁移/);
  assert.match(prompt, /比例和分辨率由接口参数控制/);
});

test("细化提示词按目标范围追加不同的保真约束", () => {
  const cases = [
    {
      prompt: "参考图一，帮我细化这张图",
      details: {
        subject: "主体保持不变",
        composition: "原构图不变",
        background: "原场景不变",
        lightingPalette: "细化冷色光影"
      },
      expected: /不得擅自增加、删除、替换主要元素/
    },
    {
      prompt: "参考图一，帮我细化这个场景",
      details: { background: "强化空间层次、建筑材质和自然光影" },
      expected: /不得重新设计人物/
    },
    {
      prompt: "参考图一，帮我细化这个角色",
      details: { character: "保持身份、服装和姿势并提升材质细节" },
      expected: /不得迁移背景/
    }
  ];

  for (const item of cases) {
    const intent = analyzePromptReferenceIntent(item.prompt, 1);
    const analysis = validateScopedReferenceAnalysis({
      referenceAnalyses: [{
        imageIndex: 1,
        scopeKind: intent.targets[0].scopeKind,
        details: item.details
      }]
    }, intent);
    const optimized = composeScopedReferencePrompt(item.prompt, analysis, intent);
    assert.ok(optimized.startsWith(item.prompt));
    assert.match(optimized, item.expected);
  }
});

test("视觉优化请求只携带被选中的原始图片编号和 JSON 契约", () => {
  const prompt = "只参考图二的头饰";
  const referenceIntent = analyzePromptReferenceIntent(prompt, 2);
  const body = buildPromptOptimizationRequestBody({
    provider: "cliproxy",
    model: "gpt-5.6-terra",
    reasoningEffort: "medium"
  }, {
    prompt,
    imageModel: "gpt-image-2-vip",
    aspectRatio: "1:1",
    referenceIntent,
    analysisImages: [{
      imageIndex: 2,
      url: "data:image/png;base64,iVBORw0KGgo="
    }]
  });

  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.ok(Array.isArray(body.messages[1].content));
  assert.equal(body.messages[1].content.filter((item) => item.type === "image_url").length, 1);
  assert.equal(body.messages[1].content.find((item) => item.type === "text" && item.text === "参考图2")?.text, "参考图2");
  assert.match(body.messages[0].content, /只能分析允许范围内/);
  assert.match(scopedReferenceSystemPrompt(referenceIntent), /"scopes":\["headwear"\]/);
});

test("视觉优化响应通过白名单校验后由服务器生成最终提示词", { concurrency: false }, async () => {
  const originalFetch = globalThis.fetch;
  let requestBody;
  globalThis.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            referenceAnalyses: [{
              imageIndex: 2,
              scopeKind: "region",
              details: {
                headwear: "金色镂空冠饰，中央有橙色珐琅结构"
              }
            }]
          })
        }
      }]
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  };

  try {
    const prompt = "只参考图二的头饰，其他部分保持不变";
    const referenceIntent = analyzePromptReferenceIntent(prompt, 2);
    const result = await optimizePromptWithProvider({
      provider: "cliproxy",
      base: "http://127.0.0.1:8317/v1",
      key: "test-key",
      model: "gpt-5.6-terra",
      reasoningEffort: "medium",
      timeoutMs: 5000
    }, {
      prompt,
      imageModel: "gpt-image-2-vip",
      referenceIntent,
      analysisImages: [{
        imageIndex: 2,
        url: "data:image/png;base64,iVBORw0KGgo="
      }]
    });

    assert.ok(result.prompt.startsWith(prompt));
    assert.match(result.prompt, /参考图2定向拆解（仅限头饰）/);
    assert.equal(requestBody.messages[1].content.filter((item) => item.type === "image_url").length, 1);
    assert.deepEqual(requestBody.response_format, { type: "json_object" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
