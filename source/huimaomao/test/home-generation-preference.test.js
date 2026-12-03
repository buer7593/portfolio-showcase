import assert from "node:assert/strict";
import test from "node:test";

import {
  constrainGenerationPreference,
  normalizeGenerationCatalog,
  serializeGenerationPreference
} from "../public/home-navigation-state.js";

const capabilities = {
  imageModels: {
    "doubao-seedream-5-0-pro-260628": {
      label: "Seedream 5.0 Pro",
      resolutions: ["1K", "2K"],
      sequentialImages: false,
      webSearch: false
    },
    "doubao-seedream-5-0-260128": {
      label: "Seedream 5.0 Lite",
      resolutions: ["2K", "3K", "4K"],
      sequentialImages: true,
      webSearch: true
    }
  },
  videoModels: {
    "doubao-seedance-2-0-260128": {
      label: "Seedance 2.0",
      resolutions: ["480p", "720p", "1080p", "4k"],
      ratios: ["adaptive", "16:9", "9:16"],
      minDuration: 4,
      maxDuration: 15,
      intelligentDuration: true
    },
    "doubao-seedance-2-0-fast-260128": {
      label: "Seedance 2.0 Fast",
      resolutions: ["480p", "720p"],
      ratios: ["adaptive", "16:9"],
      minDuration: 4,
      maxDuration: 15,
      intelligentDuration: true
    }
  }
};

test("生成目录保留真实图片和视频能力并提供智能匹配", () => {
  const catalog = normalizeGenerationCatalog(capabilities, [
    { id: "gpt-image-2", label: "gpt-image-2" },
    { id: "nano-banana-pro-4k-vip", label: "nano-banana-pro" }
  ]);
  assert.equal(catalog.auto.id, "auto");
  assert.deepEqual(catalog.images.find((item) => item.id.includes("seedream-5-0-pro")).resolutions, ["1K", "2K"]);
  assert.deepEqual(catalog.videos.find((item) => item.id.includes("fast")).resolutions, ["480p", "720p"]);
  assert.deepEqual(catalog.images.find((item) => item.id === "gpt-image-2").resolutions, ["1K", "2K", "4K"]);
});

test("切换图片模型会校正不受支持的分辨率和附加参数", () => {
  const catalog = normalizeGenerationCatalog(capabilities, []);
  const model = catalog.images.find((item) => item.id.includes("seedream-5-0-pro"));
  const value = constrainGenerationPreference({
    kind: "image",
    modelId: model.id,
    ratio: "16:9",
    resolution: "4K",
    outputCount: 4,
    webSearch: true
  }, model);
  assert.equal(value.resolution, "1K");
  assert.equal(value.outputCount, 1);
  assert.equal(value.webSearch, false);
});

test("视频参数只接受模型支持值以及智能或 4-15 秒时长", () => {
  const catalog = normalizeGenerationCatalog(capabilities, []);
  const model = catalog.videos.find((item) => item.id.includes("fast"));
  const constrained = constrainGenerationPreference({
    kind: "video",
    modelId: model.id,
    ratio: "9:16",
    resolution: "4k",
    duration: 22
  }, model);
  assert.equal(constrained.ratio, "adaptive");
  assert.equal(constrained.resolution, "720p");
  assert.equal(constrained.duration, 15);
  assert.equal(constrainGenerationPreference({ kind: "video", modelId: model.id, duration: -1 }, model).duration, -1);
});

test("序列化偏好包含实际参数且智能匹配不携带伪参数", () => {
  assert.deepEqual(serializeGenerationPreference({ kind: "auto", modelId: "auto" }), {
    kind: "auto",
    modelId: "auto"
  });
  assert.deepEqual(serializeGenerationPreference({
    kind: "video",
    modelId: "doubao-seedance-2-0-260128",
    ratio: "16:9",
    resolution: "1080p",
    duration: -1
  }), {
    kind: "video",
    modelId: "doubao-seedance-2-0-260128",
    ratio: "16:9",
    resolution: "1080p",
    duration: -1
  });
  assert.deepEqual(serializeGenerationPreference({
    kind: "video",
    modelId: "doubao-seedance-2-0-260128",
    available: false,
    ratio: "16:9",
    resolution: "1080p",
    duration: 5
  }), { kind: "auto", modelId: "auto" });
});
