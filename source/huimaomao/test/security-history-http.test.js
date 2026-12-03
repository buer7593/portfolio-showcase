import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { createUserStore } from "../user-store.js";
import { DatabaseSync } from "../sqlite.js";
import { runInNewContext } from "node:vm";
import { createHistoryAssetOwnerLookup } from "../history-asset-security.js";

test("a 200-item response reads the full history once and rejects conflicts outside its page", async () => {
  const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
  const functions = ["safeFileName", "storedFileFromCategoryUrl", "historyRecordStoredReferences",
    "historyLayerItems", "historyRecordOwner", "repairHistoryAssetsForResponse"].map((name) => {
    const match = source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, "m"));
    assert.ok(match, name); return match[0];
  }).join("\n");
  const records = Array.from({ length: 1910 }, (_, i) => ({ localId: `r-${i}`, owner: "alice",
    payload: { prompt: "x".repeat(3300) }, url: `/api/stored-image?file=${i}.png`,
    previewUrl: `/api/stored-preview?file=${i}.jpg`, thumbnailUrl: `/api/stored-thumbnail?file=${i}.jpg` }));
  let reads = 0;
  const repair = runInNewContext(functions + "\nrepairHistoryAssetsForResponse", {
    URL, createHistoryAssetOwnerLookup, readHistory: async () => { reads++; return JSON.parse(JSON.stringify(records)); }
  });
  const page = records.slice(0, 200);
  assert.equal(await repair(page, page), false);
  assert.equal(reads, 1, "only one full-table read is allowed per page, irrespective of asset count");
  records.push({ owner: "bob", batchItems: [{ owner: "alice",
    sourceOriginalUrl: "https://cdn.invalid/grsai-image-studio/images/0.png?signature=fixture" }] });
  await assert.rejects(repair(page, page), { status: 404 });
  assert.equal(reads, 2, "each request must observe new owners outside the requested page");
  records.pop();
  records.push({ owner: "", storedImage: "0.png" });
  await assert.rejects(repair(page, page), { status: 404 });
  records.pop();
  records.push({ owner: "alice", storedImage: "0.png" });
  assert.equal(await repair(page, page), false, "duplicate references by the same owner remain valid");
  assert.equal(reads, 4);
  assert.equal(await repair([], []), false);
  assert.equal(reads, 4, "empty responses do not read history");
});

test("HTTP history refuses foreign references, preserves trusted output and invalidates changed identities", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "hmm-security-http-"));
  const dbPath = path.join(dir, "app.db");
  const users = createUserStore({ dbPath }); await users.init();
  for (const username of ["alice", "bob"]) {
    const invite = await users.createInvite();
    await users.registerWithInvite({ username, password: "fixture-password", inviteCode: invite.code });
  }
  users.close();
  const records = ["alice", "bob"].map((owner) => ({ localId: `${owner}-output`, id: `${owner}-ark-id`, owner, status: "succeeded",
    payload: { owner, prompt: "fixture" }, storedImage: `${owner}.png`, cosImageKey: `images/${owner}.png`,
    url: `/api/stored-image?file=${owner}.png`, previewUrl: `/api/stored-preview?file=${owner}.jpg`,
    thumbnailUrl: `/api/stored-thumbnail?file=${owner}.jpg`, raw: { marker: "server-only" } }));
  const fixturePng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==", "base64");
  await mkdir(path.join(dir, "images"));
  for (const record of records) {
    const layerFile = record.owner + "-layer.png";
    record.layerDecomposition = { layers: [{ storedImage: layerFile }] };
    await writeFile(path.join(dir, "images", layerFile), fixturePng);
  }
  await writeFile(path.join(dir, "history.json"), JSON.stringify(records));
  const port = await availablePort();
  const env = Object.fromEntries(["PATH", "SystemRoot", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA"]
    .filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.resolve(import.meta.dirname, ".."), stdio: ["ignore", "pipe", "pipe"],
    env: { ...env, NODE_ENV: "test", HOST: "127.0.0.1", PORT: String(port), SITE_USERNAME: "fixture-admin",
      SITE_PASSWORD: "fixture-admin-password", DATA_DIR: dir, SQLITE_DB_PATH: dbPath,
      HISTORY_STORAGE: "json", CHAT_STORAGE: "sqlite", COS_ENABLED: "0", RATE_LIMIT_ENABLED: "0",
      AGENT_PAID_ENABLED: "0", AGENT_TOOL_EXECUTION_ENABLED: "0", GRSAI_API_BASE: `http://127.0.0.1:${port}/disabled-provider` }
  });
  let logs = ""; child.stdout.on("data", (b) => { logs += b; }); child.stderr.on("data", (b) => { logs += b; });
  t.after(async () => {
    child.kill(); if (child.exitCode === null) await Promise.race([once(child, "exit"), new Promise((r) => setTimeout(r, 2000))]);
    await rm(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`Fixture exited: ${logs}`);
    try { ready = (await fetch(base + "/login")).status === 200; } catch {}
    if (ready) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(ready, logs);
  const login = await fetch(base + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "alice", password: "fixture-password" }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const headers = { Cookie: cookie, "Content-Type": "application/json" };
  for (const body of [
    { localId: "new-forgery", payload: { prompt: "fixture" }, cosImageKey: "images/bob.png" },
    { localId: "alice-output", storedImage: "bob.png" },
    { localId: "new-forgery", url: "/api/stored-image?file=bob.png" },
    { localId: "alice-output", payload: { images: ["/api/stored-image?file=bob.png"] } },
    { localId: "new-forgery", payload: { images: ["/api/stored-image?file=bob-layer.png"] } }
  ]) {
    const response = await fetch(base + "/api/history", { method: "POST", headers, body: JSON.stringify(body) });
    assert.ok([403, 404].includes(response.status), await response.text());
  }
  const forgedLayers = { layers: [{ storedImage: "bob-layer.png", url: "https://example.test/forged.png", cosImageKey: "images/bob-layer.png" }] };
  const own = await fetch(base + "/api/history", { method: "POST", headers,
    body: JSON.stringify({
      ...records[0], layerDecomposition: forgedLayers, raw: { marker: "client-forged", layerDecomposition: forgedLayers }, archiveStatus: "archived"
    }) });
  assert.equal(own.status, 200, await own.clone().text());
  const saved = await own.json();
  assert.equal(saved.raw.marker, "server-only");
  assert.equal(Object.hasOwn(saved.raw, "layerDecomposition"), false);
  assert.deepEqual(saved.layerDecomposition, records[0].layerDecomposition);
  const authorizedLayer = await fetch(base + "/api/stored-image?file=alice-layer.png", { headers });
  assert.equal(authorizedLayer.status, 200);
  assert.deepEqual(Buffer.from(await authorizedLayer.arrayBuffer()), fixturePng);
  assert.equal((await fetch(base + "/api/stored-image?file=bob-layer.png", { headers })).status, 404);
  const reopened = await fetch(base + "/api/result?id=alice-ark-id", { headers });
  assert.equal(reopened.status, 200);
  assert.deepEqual((await reopened.json()).layerDecomposition, records[0].layerDecomposition);
  assert.equal((await fetch(base + "/api/result?id=bob-ark-id", { headers })).status, 404);
  assert.equal(saved.cosImageKey, "images/alice.png");
  assert.notEqual(saved.archiveStatus, "archived");
  const history = JSON.parse(await readFile(path.join(dir, "history.json"), "utf8"));
  assert.equal(history.length, 2);
  const db = new DatabaseSync(dbPath);
  db.prepare("UPDATE app_users SET status='disabled' WHERE username='alice'").run(); db.close();
  assert.equal((await fetch(base + "/api/auth/session", { headers: { Cookie: cookie } })).status, 401);
});

async function availablePort() {
  const server = net.createServer(); await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port; await new Promise((r) => server.close(r)); return port;
}
