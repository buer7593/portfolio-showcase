import assert from "node:assert/strict";
import test from "node:test";
import { aggregateTokenUsage, businessDate, normalizeTokenUsage } from "../src/token-ledger.js";

test("token ledger separates processing, cache knowledge and actual settlement", () => {
  const unknown = normalizeTokenUsage({ provider: "ark", model: "m1", usage: { prompt_tokens: 10, completion_tokens: 5 }, occurredAt: "2026-08-10T16:30:00Z" });
  assert.deepEqual(unknown.cache, { readTokens: null, writeTokens: null, known: false });
  assert.equal(unknown.settlement.amount, null);
  assert.equal(businessDate(unknown.occurredAt), "2026-08-11");
  const known = normalizeTokenUsage({ provider: "ark", model: "m1", usage: { input_tokens: 3, output_tokens: 2, cache_read_tokens: 1 }, settledCost: 0.01, occurredAt: unknown.occurredAt });
  const [group] = aggregateTokenUsage([unknown, known]);
  assert.equal(group.totalTokens, 20);
  assert.equal(group.cacheKnownRecords, 1);
  assert.equal(group.cacheReadTokens, 1);
  assert.equal(group.settlementKnownRecords, 1);
  assert.equal(group.settledAmount, 0.01);
});
