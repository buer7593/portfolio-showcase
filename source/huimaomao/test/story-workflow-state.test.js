import assert from "node:assert/strict";
import test from "node:test";

import {
  buildStoryWorkflowRequestBody,
  invalidateStoryWorkflowFrom,
  parseStoryWorkflowResponse,
  storyWorkflowCanRun,
  storyWorkflowMarkdown,
  storyWorkflowNextStage,
  storyWorkflowSourceError,
  validateStoryWorkflowOutputAgainstRecord
} from "../public/story-workflow-state.js";
import { analyzeStoryWorkflowWithProvider, requestRateLimitPolicy } from "../server.js";

test("workflow gates later stages behind explicit approvals", () => {
  const record = { approvedStages: ["story"], selectedDirectionId: "B", outputs: { story: {} } };
  assert.equal(storyWorkflowCanRun(record, "story"), true);
  assert.equal(storyWorkflowCanRun(record, "storyboard"), true);
  assert.equal(storyWorkflowCanRun(record, "visuals"), false);
  assert.equal(storyWorkflowCanRun(record, "prompts"), false);
  assert.equal(storyWorkflowNextStage("storyboard"), "visuals");
  assert.equal(storyWorkflowNextStage("visuals"), "roughcut");
  assert.equal(storyWorkflowNextStage("roughcut"), "prompts");
});

test("rerunning a stage invalidates that stage and every downstream result", () => {
  const next = invalidateStoryWorkflowFrom({
    approvedStages: ["story", "storyboard", "visuals", "roughcut", "prompts"],
    selectedDirectionId: "A",
    outputs: { story: { ok: 1 }, storyboard: { ok: 2 }, visuals: { ok: 3 }, roughcut: { ok: 4 }, prompts: { ok: 5 }, acceptance: { ok: 6 } }
  }, "storyboard");
  assert.deepEqual(next.approvedStages, ["story"]);
  assert.deepEqual(next.outputs, { story: { ok: 1 } });
  assert.equal(next.selectedDirectionId, "A");
  assert.equal(next.currentStage, "storyboard");
});

test("story parser enforces exactly three normalized director choices", () => {
  const result = parseStoryWorkflowResponse("story", JSON.stringify({
    title: "钥匙",
    logline: "女人发现钥匙到了门外的人手里。",
    format: { durationSeconds: 36 },
    directorOptions: [{ name: "观众先知" }, { name: "同步发现" }, { name: "角色先知" }]
  }));
  assert.equal(result.format.ratio, "9:16");
  assert.deepEqual(result.directorOptions.map((item) => item.id), ["A", "B", "C"]);
});

test("visual and roughcut parsers normalize the six-stage middle contracts", () => {
  const visuals = parseStoryWorkflowResponse("visuals", JSON.stringify({
    styleBible: "纸质漫画",
    shotKeyframes: [{ imagePrompt: "竖屏玄关中景", referenceRequirements: ["女主参考"] }]
  }));
  assert.equal(visuals.shotKeyframes[0].shotNumber, 1);
  assert.equal(visuals.shotKeyframes[0].imagePrompt, "竖屏玄关中景");

  const roughcut = parseStoryWorkflowResponse("roughcut", JSON.stringify({
    durationSeconds: 36,
    shots: [{ duration: 4, motion: "轻微推近", subtitle: "钥匙呢？" }]
  }));
  assert.equal(roughcut.format.width, 1080);
  assert.equal(roughcut.format.height, 1920);
  assert.equal(roughcut.shots[0].subtitle, "钥匙呢？");
});

test("middle and final stages must stay one-to-one with the approved storyboard", () => {
  const record = { outputs: { storyboard: { durationSeconds: 6, shots: [{}, {}] } } };
  assert.throws(
    () => validateStoryWorkflowOutputAgainstRecord("visuals", { shotKeyframes: [{}] }, record),
    /2 个已确认分镜/
  );
  assert.throws(
    () => validateStoryWorkflowOutputAgainstRecord("roughcut", { shots: [{ duration: 1 }, { duration: 1 }] }, record),
    /合计必须为 6 秒/
  );
  assert.equal(
    validateStoryWorkflowOutputAgainstRecord("roughcut", { shots: [{ duration: 3 }, { duration: 3 }] }, record).shots.length,
    2
  );
});

test("request body pins JSON output and includes feedback and prior state", () => {
  const body = buildStoryWorkflowRequestBody({ model: "gpt-5.6-sol", reasoningEffort: "high" }, {
    stage: "storyboard",
    record: { sourceStory: "钥匙消失", selectedDirectionId: "B", approvedStages: ["story"], outputs: { story: { title: "钥匙" } } },
    platform: "kling",
    feedback: "结尾必须看到锁芯从外侧转动"
  });
  assert.equal(body.model, "gpt-5.6-sol");
  assert.equal(body.reasoning_effort, "high");
  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.match(body.messages[1].content, /锁芯从外侧转动/);
  assert.match(body.messages[1].content, /可灵/);
});

test("visual references are sent only during visuals and their digest is reused later", () => {
  const image = "data:image/png;base64,iVBORw0KGgo=";
  const record = {
    sourceStory: "钥匙消失",
    visualReferenceDigest: [{ imageNumber: 1, reusableConstraints: ["黑色短发"] }],
    outputs: { storyboard: { shots: [{ shotNumber: 1 }] } }
  };
  const visuals = buildStoryWorkflowRequestBody({ model: "gpt-5.6-sol" }, {
    stage: "visuals",
    record,
    referenceImages: [image]
  });
  assert.ok(Array.isArray(visuals.messages[1].content));
  assert.equal(visuals.messages[1].content.filter((item) => item.type === "image_url").length, 1);

  const roughcut = buildStoryWorkflowRequestBody({ model: "gpt-5.6-sol" }, {
    stage: "roughcut",
    record,
    referenceImages: [image]
  });
  assert.equal(typeof roughcut.messages[1].content, "string");
  assert.match(roughcut.messages[1].content, /黑色短发/);
  assert.doesNotMatch(roughcut.messages[1].content, /data:image/);
});

test("markdown export contains storyboard evidence and workflow failure rules", () => {
  const markdown = storyWorkflowMarkdown({
    status: "completed",
    platform: "generic",
    selectedDirectionId: "A",
    outputs: {
      story: { title: "失踪的钥匙", logline: "钥匙到了门外。", directorOptions: [{ id: "A", name: "观众先知", summary: "先展示空托盘。" }] },
      storyboard: { shots: [{ shotNumber: 1, startSecond: 0, endSecond: 3, visual: "钥匙入盘", evidence: "唯一钥匙可见" }], propTimeline: [] },
      prompts: { globalPrompt: "统一住宅", negativePrompt: "禁止火焰", shots: [] },
      acceptance: { shots: [], failureWriteback: [{ tag: "道具连续性", symptom: "钥匙仍在托盘", correctionRule: "结尾托盘必须为空" }] }
    }
  });
  assert.match(markdown, /# 失踪的钥匙/);
  assert.match(markdown, /唯一钥匙可见/);
  assert.match(markdown, /结尾托盘必须为空/);
});

test("source validation rejects empty and oversized stories", () => {
  assert.match(storyWorkflowSourceError(""), /输入故事/);
  assert.match(storyWorkflowSourceError("x".repeat(12001)), /12000/);
  assert.equal(storyWorkflowSourceError("正常故事"), "");
});

test("story workflow provider uses authenticated CPA chat completions", async () => {
  let request = null;
  const result = await analyzeStoryWorkflowWithProvider({
    provider: "cliproxy",
    base: "http://127.0.0.1:8317/v1",
    key: "test-key",
    model: "gpt-5.6-sol",
    reasoningEffort: "high",
    timeoutMs: 5000
  }, {
    stage: "story",
    sourceStory: "女人回家后发现唯一的钥匙到了门外。",
    platform: "generic",
    record: {}
  }, {
    fetch: async (url, options) => {
      request = { url, options };
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({
          title: "失踪的钥匙",
          logline: "唯一的钥匙到了门外。",
          format: { durationSeconds: 36 },
          directorOptions: [{ name: "先知" }, { name: "同步" }, { name: "后知" }]
        }) } }]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
  });
  assert.equal(request.url, "http://127.0.0.1:8317/v1/chat/completions");
  assert.equal(request.options.headers.Authorization, "Bearer test-key");
  assert.equal(JSON.parse(request.options.body).reasoning_effort, "high");
  assert.equal(result.output.title, "失踪的钥匙");
});

test("story workflow mutating endpoints have authenticated rate limits", () => {
  assert.equal(requestRateLimitPolicy("POST", "/api/story-workflow/stages")?.name, "story-workflow");
  assert.equal(requestRateLimitPolicy("POST", "/api/story-workflow/roughcut/render")?.name, "story-workflow");
  assert.equal(requestRateLimitPolicy("POST", "/api/story-workflow/approve")?.name, "story-workflow-records");
  assert.equal(requestRateLimitPolicy("DELETE", "/api/story-workflow/records")?.name, "story-workflow-records");
});
