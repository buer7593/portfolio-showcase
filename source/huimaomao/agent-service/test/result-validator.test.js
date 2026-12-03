import test from "node:test";
import assert from "node:assert/strict";

import { verifyToolResult } from "../src/result-validator.js";

const imageTool = {
  name: "image.generate",
  version: "1",
  riskLevel: "paid",
  isPaid: true,
  successCheck: "business_http_2xx_and_persisted_state",
};

test("paid image completion requires the complete persisted batch", () => {
  const verified = verifyToolResult({
    tool: imageTool,
    argumentsValue: { count: 2 },
    response: {
      ok: true,
      toolId: "image.generate",
      toolVersion: 1,
      result: {
        status: "succeeded",
        count: 2,
        historyIds: ["history-1", "history-2"],
        results: [{ url: "asset-1" }, { url: "asset-2" }],
      },
    },
  });
  assert.equal(verified.verified, true);
});

test("outer ok cannot hide a failed or incomplete paid business state", () => {
  assert.throws(
    () => verifyToolResult({
      tool: imageTool,
      argumentsValue: { count: 1 },
      response: { ok: true, result: { status: "failed" } },
    }),
    /failed business state/,
  );
  assert.throws(
    () => verifyToolResult({
      tool: imageTool,
      argumentsValue: { count: 1 },
      response: { ok: true, result: { assetId: "not-enough" } },
    }),
    /complete persisted batch/,
  );
});

test("write tools reject empty business results and tool identity drift", () => {
  const tool = { name: "mandrama.project.create", version: "1", riskLevel: "local_write" };
  assert.throws(
    () => verifyToolResult({ tool, response: { ok: true, result: {} } }),
    /no persisted business state/,
  );
  assert.throws(
    () => verifyToolResult({
      tool,
      response: { ok: true, toolId: "asset.get", toolVersion: 1, result: { id: "p1" } },
    }),
    /identity mismatch/,
  );
});

