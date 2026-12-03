import assert from "node:assert/strict";
import test from "node:test";

import {
  collectRequirementSyncArtifacts,
  collectStorySyncArtifacts,
  collectVideoSyncArtifacts,
  deduplicateSyncArtifacts
} from "../asset-library-sync.js";

test("requirement sync ignores unconfirmed media and imports confirmed deliverables", () => {
  const record = {
    id: "req-1",
    status: "draft",
    deliverables: [
      { id: "draft", imageUrl: "/draft.png" },
      { id: "ok", confirmed: true, imageUrl: "/api/stored-reference?file=confirmed.png" }
    ]
  };
  const artifacts = collectRequirementSyncArtifacts(record, { linkId: "req-1" });
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].sourceArtifactId, "ok");
  assert.equal(artifacts[0].referenceFile, "confirmed.png");
});

test("story sync reads only approved media stages", () => {
  const artifacts = collectStorySyncArtifacts({
    id: "story-1",
    approvedStages: ["visuals", "roughcut"],
    outputs: {
      visuals: { id: "frame", imageUrl: "/api/stored-reference?file=frame.webp" },
      roughcut: { media: { id: "roughcut", videoUrl: "/api/story-workflow/media?recordId=story-1&file=roughcut.mp4" } },
      acceptance: { id: "report", imageUrl: "/should-not-sync.png" }
    }
  }, { linkId: "story-1" });
  assert.deepEqual(artifacts.map((item) => item.mediaType).sort(), ["image", "video"]);
  assert.equal(artifacts.some((item) => item.url.includes("should-not-sync")), false);
});

test("sync artifacts deduplicate by source record and artifact id", () => {
  const first = { sourceType: "story", sourceRecordId: "1", sourceArtifactId: "a", url: "/a.png" };
  const second = { ...first, url: "/b.png" };
  assert.deepEqual(deduplicateSyncArtifacts([first, second]), [first]);
});

test("video sync imports only approved artifacts unless the project is final", () => {
  const record = {
    id: "video-1",
    status: "active",
    artifacts: [
      { id: "poster", filename: "poster.png", mediaType: "image/png", valid: true },
      { id: "roughcut", filename: "roughcut.mp4", mediaType: "video/mp4", valid: true },
      { id: "report", filename: "report.json", mediaType: "application/json", valid: true }
    ],
    approvals: [
      { artifactId: "roughcut", decision: "approve" }
    ]
  };
  const approved = collectVideoSyncArtifacts(record, { linkId: "video-1" });
  assert.deepEqual(approved.map((item) => item.sourceArtifactId), ["roughcut"]);
  assert.equal(approved[0].mediaType, "video");
  assert.match(approved[0].url, /artifactId=roughcut/);

  const final = collectVideoSyncArtifacts({ ...record, status: "completed" }, { linkId: "video-1" });
  assert.deepEqual(final.map((item) => item.sourceArtifactId), ["poster", "roughcut"]);
});
