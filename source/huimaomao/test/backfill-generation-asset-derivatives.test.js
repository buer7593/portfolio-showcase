import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createAssetLibraryStore } from "../asset-library-store.js";
import { parseBackfillArguments, runGenerationDerivativeBackfill } from "../scripts/backfill-generation-asset-derivatives.js";
import { DatabaseSync } from "../sqlite.js";

test("generation derivative backfill is dry-run by default and idempotent on execute", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "generation-derivative-backfill-"));
  const dbPath = path.join(dir, "app.db");
  const store = createAssetLibraryStore({ dbPath });
  try {
    await store.init();
    await store.createAssets([
      { id: "generation-missing", owner: "alice", name: "Missing", kind: "character", sourceType: "generation", referenceUrl: "/api/stored-reference?file=missing.png" },
      { id: "upload-missing", owner: "alice", name: "Upload", kind: "character", sourceType: "upload", referenceUrl: "/api/stored-reference?file=upload.png" },
      { id: "generation-ready", owner: "bob", name: "Ready", kind: "character", sourceType: "generation", referenceUrl: "/api/stored-reference?file=ready.png", thumbnailObject: "thumb/ready.jpg", previewObject: "preview/ready.jpg" }
    ]);
  } finally { store.close(); }
  try {
    const logger = { log() {}, warn() {} };
    const before = await readFile(dbPath);
    const dryRun = await runGenerationDerivativeBackfill({ dbPath, logger });
    assert.equal(dryRun.candidateCount, 1);
    assert.deepEqual(await readFile(dbPath), before);
    const first = await runGenerationDerivativeBackfill({ dbPath, execute: true, logger });
    const second = await runGenerationDerivativeBackfill({ dbPath, execute: true, logger });
    assert.equal(first.createdJobCount, 1);
    assert.equal(second.reusedJobCount, 1);
    const database = new DatabaseSync(dbPath, { readOnly: true });
    try {
      assert.equal(Number(database.prepare("SELECT COUNT(*) AS count FROM asset_library_processing_jobs").get().count), 1);
      assert.equal(database.prepare("SELECT derivativeStatus FROM asset_library_items WHERE id = 'generation-missing'").get().derivativeStatus, "pending");
    } finally { database.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("backfill arguments require explicit execute", () => {
  assert.equal(parseBackfillArguments(["--db", "./data/test.db", "--limit", "25"]).execute, false);
  assert.equal(parseBackfillArguments(["--execute"]).execute, true);
  assert.throws(() => parseBackfillArguments(["--limit", "0"]), /between 1 and 10000/);
});
