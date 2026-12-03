import assert from "node:assert/strict";
import test from "node:test";
import { ModelProvider } from "../src/model-provider.js";
import { ToolRegistry } from "../src/tool-registry.js";

test("model responses persist one idempotent three-account usage record", async () => {
  const records = [];
  const provider = new ModelProvider({
    config: {
      agentCoreEnabled: false,
      modelBaseUrl: "https://ark.example.com/v1",
      modelApiKey: "test",
      agentCoreFallbackEnabled: false,
    },
    toolRegistry: new ToolRegistry(),
    store: { recordTokenUsage(record) { records.push(record); } },
    fetchImplementation: async () => Response.json({
      id: "response-1", model: "model-a",
      usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
      choices: [],
    }),
  });
  await provider.requestModel({ model: "model-a" }, null, { owner: "owner-a", runId: "run-a", phase: "plan" });
  assert.equal(records.length, 1);
  assert.equal(records[0].processing.totalTokens, 15);
  assert.deepEqual(records[0].cache, { readTokens: null, writeTokens: null, known: false });
  assert.equal(records[0].settlement.amount, null);
  assert.match(records[0].id, /^[a-f0-9]{64}$/);
});
