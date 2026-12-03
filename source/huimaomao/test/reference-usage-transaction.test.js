import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  referenceFileFromStoredUrl,
  replaceReferenceUsageInTransaction
} from "../reference-usage-transaction.js";
import { DatabaseSync } from "../sqlite.js";

function initializeReferenceTables(database) {
  database.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE reference_assets (
      file TEXT PRIMARY KEY,
      updatedAt TEXT NOT NULL,
      recycleAt TEXT,
      deleteStatus TEXT,
      deleteRetryAt TEXT,
      deleteError TEXT,
      deletedAt TEXT
    );
    CREATE TABLE reference_asset_owners (
      file TEXT NOT NULL,
      owner TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      PRIMARY KEY (file, owner),
      FOREIGN KEY (file) REFERENCES reference_assets(file) ON DELETE CASCADE
    );
    CREATE TABLE reference_asset_usages (
      file TEXT NOT NULL,
      owner TEXT NOT NULL,
      usageId TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      PRIMARY KEY (file, owner, usageId),
      FOREIGN KEY (file) REFERENCES reference_assets(file) ON DELETE CASCADE
    );
  `);
}

test("reference usage replacement is transaction-friendly and preserves other usages", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "reference-usage-"));
  const database = new DatabaseSync(path.join(directory, "app.db"));
  try {
    initializeReferenceTables(database);
    database.prepare(
      "INSERT INTO reference_assets (file, updatedAt, recycleAt, deleteStatus) VALUES (?, ?, ?, ?)"
    ).run("hero.png", "old", "2026-01-01T00:00:00.000Z", "pending");
    database.prepare(
      "INSERT INTO reference_asset_owners (file, owner, createdAt) VALUES (?, ?, ?)"
    ).run("hero.png", "alice", "old");

    database.exec("BEGIN IMMEDIATE");
    replaceReferenceUsageInTransaction(database, {
      owner: "alice",
      usageId: "asset-library:hero",
      files: ["hero.png"],
      recycleAt: "2026-08-01T00:00:00.000Z",
      now: "2026-07-25T00:00:00.000Z"
    });
    database.exec("COMMIT");
    assert.equal(database.prepare(
      "SELECT COUNT(*) AS count FROM reference_asset_usages WHERE usageId = ?"
    ).get("asset-library:hero").count, 1);
    assert.equal(database.prepare(
      "SELECT recycleAt FROM reference_assets WHERE file = ?"
    ).get("hero.png").recycleAt, null);

    database.exec("BEGIN IMMEDIATE");
    replaceReferenceUsageInTransaction(database, {
      owner: "alice",
      usageId: "character-design:hero",
      files: ["hero.png"],
      now: "2026-07-25T00:01:00.000Z"
    });
    replaceReferenceUsageInTransaction(database, {
      owner: "alice",
      usageId: "asset-library:hero",
      files: [],
      recycleAt: "2026-08-24T00:00:00.000Z",
      now: "2026-07-25T00:02:00.000Z"
    });
    database.exec("COMMIT");
    assert.equal(database.prepare(
      "SELECT recycleAt FROM reference_assets WHERE file = ?"
    ).get("hero.png").recycleAt, null);
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("reference usage replacement rolls back with its caller transaction", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "reference-usage-rollback-"));
  const database = new DatabaseSync(path.join(directory, "app.db"));
  try {
    initializeReferenceTables(database);
    database.prepare(
      "INSERT INTO reference_assets (file, updatedAt) VALUES (?, ?)"
    ).run("scene.png", "old");
    database.prepare(
      "INSERT INTO reference_asset_owners (file, owner, createdAt) VALUES (?, ?, ?)"
    ).run("scene.png", "alice", "old");

    database.exec("BEGIN IMMEDIATE");
    replaceReferenceUsageInTransaction(database, {
      owner: "alice",
      usageId: "story-workflow:scene",
      files: ["scene.png"]
    });
    database.exec("ROLLBACK");
    assert.equal(database.prepare(
      "SELECT COUNT(*) AS count FROM reference_asset_usages"
    ).get().count, 0);
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("stored reference URL parsing rejects non-reference and traversal values", () => {
  assert.equal(referenceFileFromStoredUrl("/api/stored-reference?file=hero.png"), "hero.png");
  assert.equal(referenceFileFromStoredUrl("/api/stored-image?file=hero.png"), "");
  assert.equal(referenceFileFromStoredUrl("/api/stored-reference?file=..%2Fsecret"), "");
});
