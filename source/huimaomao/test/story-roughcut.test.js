import assert from "node:assert/strict";
import test from "node:test";

import {
  buildRoughcutAss,
  buildRoughcutFfmpegArgs,
  decodeStoryMediaDataUrl,
  normalizeRoughcutMediaRequest
} from "../story-roughcut.js";

const tinyPng = `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`;

test("roughcut upload requires one bounded image for every timeline shot", () => {
  const roughcut = {
    shots: [
      { duration: 2.5, motion: "轻微推近", subtitle: "她把钥匙放下。" },
      { duration: 3, motion: "静止", subtitle: "" }
    ]
  };
  assert.throws(() => normalizeRoughcutMediaRequest({ images: [{ dataUrl: tinyPng }] }, roughcut), /各上传一张关键帧/);
  const plan = normalizeRoughcutMediaRequest({ images: [{ dataUrl: tinyPng }, { dataUrl: tinyPng }], subtitlesEnabled: true }, roughcut);
  assert.equal(plan.images.length, 2);
  assert.equal(plan.images[0].motion, "push");
  assert.equal(plan.images[1].motion, "still");
  assert.equal(plan.totalDuration, 5.5);
  assert.equal(plan.audio, null);
});

test("roughcut data URL validation rejects unsupported media", () => {
  assert.throws(
    () => decodeStoryMediaDataUrl("data:text/plain;base64,SGVsbG8=", { "image/png": ".png" }, 100, "关键帧图片"),
    /格式不受支持/
  );
  assert.throws(
    () => decodeStoryMediaDataUrl("not-a-data-url", { "image/png": ".png" }, 100, "关键帧图片"),
    /格式无效/
  );
});

test("roughcut subtitles and ffmpeg command share the same shot timing", () => {
  const images = [
    { file: "shot-01.png", duration: 2.5, motion: "push", subtitle: "第一句" },
    { file: "shot-02.png", duration: 3, motion: "still", subtitle: "第二句" }
  ];
  const ass = buildRoughcutAss(images);
  assert.match(ass, /Dialogue: 0,0:00:00\.00,0:00:02\.50/);
  assert.match(ass, /Dialogue: 0,0:00:02\.50,0:00:05\.50/);

  const args = buildRoughcutFfmpegArgs({ images, audio: { file: "voice.mp3" }, totalDuration: 5.5 }, {
    subtitleFile: "subtitles.ass",
    outputFile: "roughcut-rendering.mp4"
  });
  assert.ok(args.includes("libx264"));
  assert.ok(args.includes("aac"));
  assert.ok(args.includes("-xerror"));
  assert.equal(args[args.indexOf("-loglevel") + 1], "error");
  assert.ok(args.includes("roughcut-rendering.mp4"));
  const filterGraph = args[args.indexOf("-filter_complex") + 1];
  assert.match(filterGraph, /trim=duration=2\.5,setpts=PTS-STARTPTS/);
  assert.match(filterGraph, /trim=duration=3,setpts=PTS-STARTPTS/);
  assert.match(filterGraph, /concat=n=2:v=1:a=0/);
  assert.match(filterGraph, /ass=subtitles\.ass/);
});
