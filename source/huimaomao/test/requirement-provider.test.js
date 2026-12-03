import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeArtRequirementsWithProvider,
  analyzeRequirementReferenceDigestWithProvider,
  requestRateLimitPolicy
} from "../server.js";

const paragraphs = [
  "内容1+内容2，两个内容都必须制作。",
  "【内容1】全屏关系插画",
  "尺寸1660x1024。",
  "【内容2】头像框设计",
  "尺寸256x256。"
];

function validAnalysis() {
  return {
    overview: {
      projectTitle: "美术需求",
      summary: "两个工作项",
      primaryGoal: "完成交付",
      audience: "游戏界面"
    },
    workItems: [
      { id: "content-1", sourceLabel: "内容1", sourceOrder: 2, title: "全屏关系插画" },
      { id: "content-2", sourceLabel: "内容2", sourceOrder: 4, title: "头像框设计" }
    ],
    requirements: [
      {
        id: "all",
        scope: "global",
        category: "mandatory",
        text: "两个内容都必须制作",
        evidence: [{ paragraph: 1, quote: paragraphs[0] }]
      }
    ],
    externalLinks: []
  };
}

test("requirement provider uses CPA chat completions and returns validated analysis", async () => {
  let request;
  const result = await analyzeArtRequirementsWithProvider({
    provider: "cliproxy",
    base: "http://127.0.0.1:8317/v1",
    key: "test-key",
    model: "gpt-5.6-sol",
    reasoningEffort: "medium",
    timeoutMs: 30000
  }, { paragraphs, assets: [] }, {
    fetch: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(validAnalysis()) } }]
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
  });

  assert.equal(request.url, "http://127.0.0.1:8317/v1/chat/completions");
  assert.equal(request.body.model, "gpt-5.6-sol");
  assert.equal(request.body.reasoning_effort, "medium");
  assert.equal(result.analysis.workItems[0].sourceLabel, "内容1");
  assert.equal(result.provider, "cliproxy");
});

test("requirement provider exposes parse failures for one repair pass", async () => {
  const broken = validAnalysis();
  broken.workItems.pop();
  await assert.rejects(
    analyzeArtRequirementsWithProvider({
      provider: "cliproxy",
      base: "http://127.0.0.1:8317/v1",
      key: "test-key",
      model: "gpt-5.6-sol",
      reasoningEffort: "medium",
      timeoutMs: 30000
    }, { paragraphs, assets: [] }, {
      fetch: async () => new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(broken) } }]
      }), { status: 200, headers: { "Content-Type": "application/json" } })
    }),
    (error) => {
      assert.equal(error.statusCode, 502);
      assert.equal(error.requirementParseError, true);
      assert.match(error.message, /遗漏了原文工作项 内容2/);
      return true;
    }
  );
});

test("reference digest must preserve every image number and asset id in input order", async () => {
  const provider = {
    provider: "cliproxy",
    base: "http://127.0.0.1:8317/v1",
    key: "test-key",
    model: "gpt-5.6-sol",
    reasoningEffort: "medium",
    timeoutMs: 30000
  };
  const options = {
    assets: [
      { imageNumber: 1, assetId: "asset-a" },
      { imageNumber: 2, assetId: "asset-b" }
    ],
    referenceImages: [
      "data:image/jpeg;base64,YQ==",
      "data:image/jpeg;base64,Yg=="
    ]
  };
  await assert.rejects(
    analyzeRequirementReferenceDigestWithProvider(provider, options, {
      fetch: async () => new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              images: [
                { imageNumber: 1, assetId: "asset-b", visibleFacts: [], reusableConstraints: [] },
                { imageNumber: 2, assetId: "asset-a", visibleFacts: [], reusableConstraints: [] }
              ],
              sharedConstraints: []
            })
          }
        }]
      }), { status: 200, headers: { "Content-Type": "application/json" } })
    }),
    /图片编号或资产顺序/
  );
});

test("requirement API writes have dedicated rate limits", () => {
  assert.equal(requestRateLimitPolicy("POST", "/api/requirements/analyze").name, "requirements-analyze");
  assert.equal(requestRateLimitPolicy("POST", "/api/requirements/assets").name, "requirements-upload");
  assert.equal(requestRateLimitPolicy("PATCH", "/api/requirements/records").name, "requirements-records");
});
