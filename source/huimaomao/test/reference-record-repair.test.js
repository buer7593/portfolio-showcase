import assert from "node:assert/strict";
import test from "node:test";

import {
  buildConfirmedEvidenceMappings,
  buildReferenceEvidenceReport,
  buildMissingReferenceReport,
  buildReferenceRepairCandidates,
  repairRecordReference
} from "../scripts/reference-record-repair.js";

test("reference repair finds only the explicit target/source pair", () => {
  const records = [
    {
      localId: "source",
      createdAt: "2026-07-01T16:18:54.013Z",
      payload: { images: ["/api/stored-reference?file=ref.jpg"] }
    },
    {
      localId: "target",
      createdAt: "2026-07-01T16:21:55.052Z",
      payload: { images: [] }
    },
    {
      localId: "other",
      createdAt: "2026-07-01T16:22:00.000Z",
      payload: { images: [] }
    }
  ];

  const candidates = buildReferenceRepairCandidates(records, {
    targetLocalId: "target",
    sourceLocalId: "source"
  });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].target.localId, "target");
  assert.deepEqual(candidates[0].sourceImages, ["/api/stored-reference?file=ref.jpg"]);
});

test("reference repair writes source images without changing result fields", () => {
  const repaired = repairRecordReference({
    localId: "target",
    status: "succeeded",
    url: "/api/stored-image?file=ok.png",
    payload: { prompt: "保持全身不要改变", images: [] },
    raw: { status: "succeeded" }
  }, ["/api/stored-reference?file=ref.jpg"]);

  assert.equal(repaired.url, "/api/stored-image?file=ok.png");
  assert.equal(repaired.status, "succeeded");
  assert.deepEqual(repaired.payload.images, ["/api/stored-reference?file=ref.jpg"]);
  assert.equal(repaired.referenceCount, 1);
  assert.equal(repaired.referenceThumb, "/api/stored-reference?file=ref.jpg");
});

test("reference repair can recover empty references from a sibling batch item", () => {
  const records = [
    {
      localId: "source",
      payload: {
        batchGroupId: "batch-1",
        batchIndex: 1,
        images: ["/api/stored-reference?file=ref.jpg"]
      }
    },
    {
      localId: "target",
      payload: {
        batchGroupId: "batch-1",
        batchIndex: 2,
        images: []
      }
    }
  ];

  const candidates = buildReferenceRepairCandidates(records);

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].target.localId, "target");
  assert.equal(candidates[0].source.localId, "source");
  assert.deepEqual(candidates[0].sourceImages, ["/api/stored-reference?file=ref.jpg"]);
});

test("missing reference report marks reference-dependent records as not automatically recoverable", () => {
  const records = [
    {
      localId: "target",
      createdAt: "2026-07-02T02:05:28.000Z",
      status: "succeeded",
      url: "/api/stored-image?file=result.png",
      storedImage: "result.png",
      payload: {
        prompt: "基于原本的细化风格，做这个武器的纯侧面视图",
        images: []
      }
    },
    {
      localId: "plain",
      createdAt: "2026-07-02T02:06:00.000Z",
      status: "succeeded",
      payload: {
        prompt: "一张不依赖参考图的风景图",
        images: []
      }
    }
  ];

  const report = buildMissingReferenceReport(records, {
    from: "2026-07-02T02:00:00.000Z",
    to: "2026-07-02T02:10:00.000Z"
  });

  assert.equal(report.missingCount, 1);
  assert.equal(report.records[0].localId, "target");
  assert.equal(report.records[0].autoRecoverable, false);
  assert.equal(report.records[0].unrecoverableReason, "no-confirmed-reference-source");
  assert.deepEqual(report.records[0].resultImages, ["/api/stored-image?file=result.png"]);
});

test("mapping repair writes explicit source images without changing result fields", () => {
  const records = [
    {
      localId: "target",
      id: "task-id",
      status: "succeeded",
      url: "/api/stored-image?file=result.png",
      storedImage: "result.png",
      payload: {
        prompt: "基于原本的细化风格，做这个武器的纯侧面视图",
        images: [],
        batchGroupId: "batch-1"
      }
    }
  ];

  const candidates = buildReferenceRepairCandidates(records, {
    mappings: [
      {
        targetLocalId: "target",
        sourceImages: ["/api/stored-reference?file=ref-confirmed.jpg"]
      }
    ]
  });
  const repaired = repairRecordReference(candidates[0].target, candidates[0].sourceImages);

  assert.equal(candidates.length, 1);
  assert.equal(repaired.localId, "target");
  assert.equal(repaired.id, "task-id");
  assert.equal(repaired.status, "succeeded");
  assert.equal(repaired.url, "/api/stored-image?file=result.png");
  assert.equal(repaired.storedImage, "result.png");
  assert.equal(repaired.payload.batchGroupId, "batch-1");
  assert.deepEqual(repaired.payload.images, ["/api/stored-reference?file=ref-confirmed.jpg"]);
});

test("mapping repair rejects empty mappings, duplicate targets, empty images, and invalid urls", () => {
  const records = [
    {
      localId: "target",
      payload: { images: [] }
    }
  ];

  assert.throws(() => buildReferenceRepairCandidates(records, { mappings: [] }), /at least one mapping/);
  assert.throws(() => buildReferenceRepairCandidates(records, {
    mappings: [
      { targetLocalId: "target", sourceImages: ["/api/stored-reference?file=one.jpg"] },
      { targetLocalId: "target", sourceImages: ["/api/stored-reference?file=two.jpg"] }
    ]
  }), /Duplicate targetLocalId/);
  assert.throws(() => buildReferenceRepairCandidates(records, {
    mappings: [{ targetLocalId: "target", sourceImages: [] }]
  }), /sourceImages/);
  assert.throws(() => buildReferenceRepairCandidates(records, {
    mappings: [{ targetLocalId: "target", sourceImages: ["/api/stored-image?file=result.png"] }]
  }), /Unsupported reference image/);
});

test("evidence report confirms references from an older version of the same localId", () => {
  const report = buildReferenceEvidenceReport([
    {
      localId: "target",
      createdAt: "2026-07-02T02:05:28.000Z",
      status: "succeeded",
      url: "/api/stored-image?file=result.png",
      payload: {
        prompt: "基于原本的细化风格，做这个武器的纯侧面视图",
        images: []
      }
    }
  ], {
    evidenceRecords: [
      {
        localId: "target",
        createdAt: "2026-07-02T02:05:28.000Z",
        status: "succeeded",
        payload: {
          prompt: "基于原本的细化风格，做这个武器的纯侧面视图",
          images: ["/api/stored-reference?file=old-ref.jpg"]
        }
      }
    ],
    from: "2026-07-02T02:00:00.000Z",
    to: "2026-07-02T02:10:00.000Z"
  });

  assert.equal(report.confirmedCount, 1);
  assert.equal(report.records[0].localId, "target");
  assert.equal(report.records[0].selectedCandidate.sourceKind, "old-version-same-local-id");
  assert.deepEqual(report.records[0].selectedCandidate.sourceImages, ["/api/stored-reference?file=old-ref.jpg"]);
});

test("evidence report confirms a unique exact prompt retry reference", () => {
  const prompt = "根据我的参考图，基于原本的细化风格，做参考图的纯侧面视图";
  const report = buildReferenceEvidenceReport([
    {
      localId: "target",
      createdAt: "2026-07-02T01:55:00.000Z",
      status: "succeeded",
      url: "/api/stored-image?file=result.png",
      payload: { prompt, images: [] }
    },
    {
      localId: "retry",
      createdAt: "2026-07-02T03:17:00.000Z",
      status: "failed",
      payload: { prompt, images: ["/api/stored-reference?file=retry-ref.jpg"] }
    }
  ], {
    from: "2026-07-02T01:50:00.000Z",
    to: "2026-07-02T02:00:00.000Z",
    candidateWindowMinutes: 120
  });

  assert.equal(report.confirmedCount, 1);
  assert.equal(report.records[0].selectedCandidate.sourceKind, "exact-prompt-retry-reference");
  assert.deepEqual(report.records[0].selectedCandidate.sourceImages, ["/api/stored-reference?file=retry-ref.jpg"]);
});

test("evidence report confirms a unique upstream result chain for single weapon records", () => {
  const report = buildReferenceEvidenceReport([
    {
      localId: "source",
      createdAt: "2026-07-02T01:56:00.000Z",
      status: "succeeded",
      url: "/api/stored-image?file=weapon-side.png",
      storedImage: "weapon-side.png",
      payload: {
        prompt: "基于原本的细化风格，做这个武器的侧视图",
        images: []
      }
    },
    {
      localId: "target",
      createdAt: "2026-07-02T02:05:00.000Z",
      status: "succeeded",
      url: "/api/stored-image?file=weapon-pure-side.png",
      payload: {
        prompt: "基于原本的细化风格，做这个武器的纯侧面视图",
        images: []
      }
    }
  ], {
    from: "2026-07-02T02:00:00.000Z",
    to: "2026-07-02T02:10:00.000Z",
    candidateWindowMinutes: 30
  });

  assert.equal(report.confirmedCount, 1);
  assert.equal(report.records[0].selectedCandidate.sourceKind, "upstream-result-image");
  assert.equal(report.records[0].selectedCandidate.sourceLocalId, "source");
  assert.deepEqual(report.records[0].selectedCandidate.sourceImages, ["/api/stored-image?file=weapon-side.png"]);

  assert.deepEqual(buildConfirmedEvidenceMappings(report), [{
    targetLocalId: "target",
    sourceImages: ["/api/stored-image?file=weapon-side.png"],
    sourceKind: "upstream-result-image",
    sourceLocalId: "source",
    reason: "nearest previous successful result shares the same explicit subject token"
  }]);
});

test("evidence report rejects ambiguous exact prompt references", () => {
  const prompt = "根据我的参考图，做参考图的纯侧面视图";
  const report = buildReferenceEvidenceReport([
    {
      localId: "target",
      createdAt: "2026-07-02T01:55:00.000Z",
      status: "succeeded",
      payload: { prompt, images: [] }
    },
    {
      localId: "retry-a",
      createdAt: "2026-07-02T03:00:00.000Z",
      payload: { prompt, images: ["/api/stored-reference?file=a.jpg"] }
    },
    {
      localId: "retry-b",
      createdAt: "2026-07-02T03:01:00.000Z",
      payload: { prompt, images: ["/api/stored-reference?file=b.jpg"] }
    }
  ], {
    from: "2026-07-02T01:50:00.000Z",
    to: "2026-07-02T02:00:00.000Z",
    candidateWindowMinutes: 120
  });

  assert.equal(report.confirmedCount, 0);
  assert.equal(report.records[0].selectedCandidate, null);
  assert.equal(report.records[0].unrecoverableReason, "ambiguous-reference-source");
});
