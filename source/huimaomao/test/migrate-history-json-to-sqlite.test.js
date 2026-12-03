import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createHistoryStore } from "../history-store.js";
import { migrateHistoryJsonToSqlite } from "../scripts/migrate-history-json-to-sqlite.js";

test("history JSON migration supports dry-run and repeatable upsert", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "history-migrate-"));
  const historyPath = path.join(dir, "history.json");
  const dbPath = path.join(dir, "app.db");
  try {
    await writeFile(historyPath, JSON.stringify([
      {
        localId: "one",
        id: "remote-one",
        status: "succeeded",
        createdAt: "2026-06-30T09:00:00.000Z",
        url: "/api/stored-image?file=one.png",
        payload: { prompt: "one", batchGroupId: "batch-a" }
      },
      {
        localId: "two",
        status: "failed",
        createdAt: "2026-06-30T10:00:00.000Z",
        error: "boom",
        payload: { prompt: "two" }
      }
    ], null, 2), "utf8");

    const dryRun = await migrateHistoryJsonToSqlite({ historyPath, dbPath, dryRun: true });
    assert.equal(dryRun.total, 2);
    assert.equal(dryRun.imported, 0);
    await assert.rejects(readFile(dbPath), /ENOENT/);

    const first = await migrateHistoryJsonToSqlite({ historyPath, dbPath });
    assert.equal(first.total, 2);
    assert.equal(first.imported, 2);

    const second = await migrateHistoryJsonToSqlite({ historyPath, dbPath });
    assert.equal(second.total, 2);
    assert.equal(second.imported, 2);

    const store = createHistoryStore({ dbPath });
    await store.init();
    const records = await store.readAll();
    assert.deepEqual(records.map((record) => record.localId), ["one", "two"]);
    assert.equal(records[0].payload.batchGroupId, "batch-a");
    store.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
