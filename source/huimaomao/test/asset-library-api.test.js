import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createHistoryStore } from "../history-store.js";
import { bindGenerationAssetReferences } from "../server.js";
import { assetDerivativeJobId } from "../asset-library-store.js";
import { DatabaseSync } from "../sqlite.js";
import { createUserStore } from "../user-store.js";
import { reserveLoopbackPort, stopChildProcess } from "./test-server-helper.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);
const PNG_1X1_ALT = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=",
  "base64"
);

test("AI generation binds ordered asset ids without trusting client asset URLs", () => {
  const asset = {
    id: "asset-a",
    referenceUrl: "/api/stored-reference?file=owned.png",
    thumbnailUrl: "/api/stored-thumbnail?file=owned-thumb.jpg"
  };
  const bound = bindGenerationAssetReferences(
    ["data:image/png;base64,AAAA", "forged-client-url"],
    ["", "asset-a"],
    [asset]
  );
  assert.deepEqual(bound.images, [
    "data:image/png;base64,AAAA",
    "/api/stored-reference?file=owned.png"
  ]);
  assert.equal(bound.assetsByIndex[1].id, "asset-a");
  assert.deepEqual(
    bindGenerationAssetReferences(["legacy-reference"], null, []).referenceAssetIds,
    [""]
  );
  assert.throws(
    () => bindGenerationAssetReferences(["", ""], ["asset-a", "asset-a"], [asset]),
    /重复/
  );
  assert.throws(
    () => bindGenerationAssetReferences([""], ["missing"], []),
    /不存在/
  );
});

test("asset library API supports authenticated upload, classification, editing, and deletion", { timeout: 90000 }, async () => {
  const tempRoot = path.join(root, ".codex-temp");
  await mkdir(tempRoot, { recursive: true });
  const dir = await mkdtemp(path.join(tempRoot, "asset-library-api-"));
  const port = await reserveLoopbackPort();
  const origin = `http://127.0.0.1:${port}`;
  const dataDir = path.join(dir, "data");
  const dbPath = path.join(dataDir, "app.db");
  await mkdir(path.join(dataDir, "images"), { recursive: true });
  await writeFile(path.join(dataDir, "images", "generated-hero.png"), PNG_1X1_ALT);
  const userStore = createUserStore({
    dbPath,
    reservedUsernames: ["asset-admin"]
  });
  await userStore.init();
  for (const username of ["asset-alice", "asset-bob"]) {
    const invite = await userStore.createInvite({ createdBy: "asset-admin" });
    await userStore.registerWithInvite({
      username,
      password: "test-password",
      inviteCode: invite.code
    });
  }
  userStore.close();
  const historyStore = createHistoryStore({ dbPath });
  await historyStore.init();
  await historyStore.upsert({
    localId: "history-generated-hero",
    id: "provider-generated-hero",
    owner: "asset-admin",
    status: "succeeded",
    storedImage: "generated-hero.png",
    url: "/api/stored-image?file=generated-hero.png",
    payload: {
      owner: "asset-admin",
      prompt: "红衣女主站在雪地中"
    },
    createdAt: "2026-07-24T01:00:00.000Z",
    updatedAt: "2026-07-24T01:00:00.000Z"
  });
  await historyStore.upsert({
    localId: "history-generated-newest",
    id: "provider-generated-newest",
    owner: "asset-admin",
    status: "succeeded",
    storedImage: "generated-hero.png",
    url: "/api/stored-image?file=generated-hero.png",
    payload: { owner: "asset-admin", prompt: "最新成功生成图片", batchGroupId: "history-batch", batchTotal: 2 },
    createdAt: "2026-08-24T01:00:00.000Z",
    updatedAt: "2026-08-24T01:00:00.000Z"
  });
  await historyStore.upsert({
    localId: "history-generated-older",
    id: "provider-generated-older",
    owner: "asset-admin",
    status: "succeeded",
    storedImage: "generated-hero.png",
    thumbnailUrl: "/api/stored-thumbnail?file=generated-hero.png",
    payload: { owner: "asset-admin", prompt: "较早成功生成图片", batchGroupId: "history-batch", batchTotal: 2 },
    createdAt: "2026-08-22T01:00:00.000Z",
    updatedAt: "2026-08-22T01:00:00.000Z"
  });
  await historyStore.upsert({
    localId: "history-generated-legacy",
    id: "provider-generated-legacy",
    status: "succeeded",
    storedImage: "generated-hero.png",
    url: "/api/stored-image?file=generated-hero.png",
    payload: { prompt: "多账号机制前的空归属图片" },
    createdAt: "2026-07-23T01:00:00.000Z",
    updatedAt: "2026-07-23T01:00:00.000Z"
  });
  await historyStore.upsert({
    localId: "history-generated-failed",
    owner: "asset-admin",
    status: "failed",
    url: "/api/stored-image?file=generated-hero.png",
    payload: { owner: "asset-admin", prompt: "失败记录" },
    createdAt: "2026-08-24T02:00:00.000Z"
  });
  await historyStore.upsert({
    localId: "history-generated-no-file",
    owner: "asset-admin",
    status: "succeeded",
    payload: { owner: "asset-admin", prompt: "无文件记录" },
    createdAt: "2026-08-24T03:00:00.000Z"
  });
  await historyStore.upsert({
    localId: "history-generated-bob",
    owner: "asset-bob",
    status: "succeeded",
    url: "/api/stored-image?file=generated-hero.png",
    payload: { owner: "asset-bob", prompt: "其他账号记录" },
    createdAt: "2026-08-24T04:00:00.000Z"
  });
  historyStore.close();
  const child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: "test",
      HOST: "127.0.0.1",
      PORT: String(port),
      SITE_USERNAME: "asset-admin",
      SITE_PASSWORD: "test-password",
      DATA_DIR: dataDir,
      SQLITE_DB_PATH: dbPath,
      RATE_LIMIT_ENABLED: "1",
      ADMIN_MONITOR_ENABLED: "0",
      ASSET_LIBRARY_TRASH_CLEANUP_INTERVAL_MS: "50"
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });

  try {
    await waitForServer(`${origin}/login`, child, () => output);
    const login = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "asset-admin", password: "test-password" })
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    const loginUser = async (username) => {
      const response = await fetch(`${origin}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password: "test-password" })
      });
      assert.equal(response.status, 200);
      return response.headers.get("set-cookie")?.split(";")[0];
    };
    const aliceCookie = await loginUser("asset-alice");
    const bobCookie = await loginUser("asset-bob");
    assert.ok(aliceCookie);
    assert.ok(bobCookie);

    const createProjectFor = async (ownerCookie, name) => {
      const response = await fetch(`${origin}/api/asset-library/projects`, {
        method: "POST",
        headers: { Cookie: ownerCookie, "Content-Type": "application/json" },
        body: JSON.stringify({ name })
      });
      assert.equal(response.status, 201);
      return (await response.json()).project;
    };
    const ingestionProject = await createProjectFor(cookie, "资产接口测试项目");
    const aliceProject = await createProjectFor(aliceCookie, "Alice 私有项目");
    const adminProjectB = await createProjectFor(cookie, "资产接口测试项目 B");
    const adminProjectC = await createProjectFor(cookie, "资产接口测试项目 C");
    const bobProject = await createProjectFor(bobCookie, "Bob 私有项目");
    const reorderedProjectIds = [adminProjectC.id, ingestionProject.id, adminProjectB.id];
    const reorderResponse = await fetch(`${origin}/api/asset-library/projects?action=reorder`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ projectIds: reorderedProjectIds })
    });
    assert.equal(reorderResponse.status, 200);
    assert.deepEqual((await reorderResponse.json()).projects.map((project) => project.id), reorderedProjectIds);
    const reorderedList = await fetch(`${origin}/api/asset-library/projects`, {
      headers: { Cookie: cookie }
    }).then((response) => response.json());
    assert.deepEqual(reorderedList.projects.map((project) => project.id), reorderedProjectIds);

    const forgedReorder = await fetch(`${origin}/api/asset-library/projects?action=reorder`, {
      method: "POST",
      headers: { Cookie: bobCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ projectIds: reorderedProjectIds })
    });
    assert.equal(forgedReorder.status, 400);
    const bobProjects = await fetch(`${origin}/api/asset-library/projects`, {
      headers: { Cookie: bobCookie }
    }).then((response) => response.json());
    assert.deepEqual(bobProjects.projects.map((project) => project.id), [bobProject.id]);

    const incompleteReorder = await fetch(`${origin}/api/asset-library/projects?action=reorder`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ projectIds: reorderedProjectIds.slice(0, 2) })
    });
    assert.equal(incompleteReorder.status, 400);
    const unchangedProjects = await fetch(`${origin}/api/asset-library/projects`, {
      headers: { Cookie: cookie }
    }).then((response) => response.json());
    assert.deepEqual(unchangedProjects.projects.map((project) => project.id), reorderedProjectIds);

    const unauthenticatedProductionHistory = await fetch(`${origin}/api/production-history`);
    assert.equal(unauthenticatedProductionHistory.status, 401);
    const productionHistory = await fetch(`${origin}/api/production-history?limit=50`, {
      headers: { Cookie: cookie }
    });
    assert.equal(productionHistory.status, 200);
    const productionHistoryPage = await productionHistory.json();
    assert.equal(productionHistoryPage.total, 4);
    assert.deepEqual(
      productionHistoryPage.assets.map((asset) => asset.sourceHistoryId),
      ["history-generated-newest", "history-generated-older", "history-generated-hero", "history-generated-legacy"]
    );
    assert.equal(productionHistoryPage.assets[0].mediaType, "image");
    assert.equal(productionHistoryPage.assets[0].sourceType, "generation");
    assert.equal(productionHistoryPage.assets[0].bytes, PNG_1X1_ALT.length);
    const productionHistoryDate = await fetch(`${origin}/api/production-history?createdFrom=2026-08-23T00%3A00%3A00.000Z&createdTo=2026-08-25T00%3A00%3A00.000Z`, {
      headers: { Cookie: cookie }
    });
    assert.equal((await productionHistoryDate.json()).total, 1);
    const productionHistoryMedia = await fetch(`${origin}/api/production-history/media?id=history-generated-newest&download=1`, {
      method: "HEAD",
      headers: { Cookie: cookie },
      redirect: "manual"
    });
    assert.ok([200, 302].includes(productionHistoryMedia.status));
    const inheritedLegacyMedia = await fetch(`${origin}/api/production-history/media?id=history-generated-legacy&download=1`, {
      method: "HEAD",
      headers: { Cookie: cookie }
    });
    assert.equal(inheritedLegacyMedia.status, 200);
    const bobProductionHistory = await fetch(`${origin}/api/production-history?limit=50`, {
      headers: { Cookie: bobCookie }
    });
    assert.equal(bobProductionHistory.status, 200);
    assert.deepEqual(
      (await bobProductionHistory.json()).assets.map((asset) => asset.sourceHistoryId),
      ["history-generated-bob"]
    );
    const bobLegacyMedia = await fetch(`${origin}/api/production-history/media?id=history-generated-legacy`, {
      method: "HEAD",
      headers: { Cookie: bobCookie },
      redirect: "manual"
    });
    assert.equal(bobLegacyMedia.status, 404);
    const productionHistoryDelete = await fetch(`${origin}/api/production-history?id=history-generated-newest`, {
      method: "DELETE",
      headers: { Cookie: cookie }
    });
    assert.equal(productionHistoryDelete.status, 200);
    const productionHistoryTrash = await fetch(`${origin}/api/production-history?scope=trash`, {
      headers: { Cookie: cookie }
    });
    assert.equal((await productionHistoryTrash.json()).total, 1);
    const productionHistoryRestore = await fetch(`${origin}/api/production-history/restore`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id: "history-generated-newest" })
    });
    assert.equal(productionHistoryRestore.status, 200);
    const legacyDelete = await fetch(`${origin}/api/production-history?id=history-generated-legacy`, {
      method: "DELETE",
      headers: { Cookie: cookie }
    });
    assert.equal(legacyDelete.status, 200);
    const legacyTrash = await fetch(`${origin}/api/production-history?scope=trash`, {
      headers: { Cookie: cookie }
    });
    assert.deepEqual(
      (await legacyTrash.json()).assets.map((asset) => asset.sourceHistoryId),
      ["history-generated-legacy"]
    );
    const legacyPurge = await fetch(`${origin}/api/production-history/trash`, {
      method: "DELETE",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id: "history-generated-legacy", confirmation: "永久删除" })
    });
    assert.equal(legacyPurge.status, 200);

    const unauthenticated = await fetch(`${origin}/api/asset-library`);
    assert.equal(unauthenticated.status, 401);

    const invalidCreatedRange = await fetch(`${origin}/api/asset-library?createdFrom=not-a-date`, {
      headers: { Cookie: cookie }
    });
    assert.equal(invalidCreatedRange.status, 422);

    const reversedCreatedRange = await fetch(`${origin}/api/asset-library?createdFrom=2026-08-22T00%3A00%3A00.000Z&createdTo=2026-08-21T00%3A00%3A00.000Z`, {
      headers: { Cookie: cookie }
    });
    assert.equal(reversedCreatedRange.status, 422);

    const requiredProjectMissing = await fetch(`${origin}/api/asset-library`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceType: "generation",
        sourceHistoryId: "history-generated-hero",
        name: "不得进入默认项目",
        kind: "character"
      })
    });
    assert.equal(requiredProjectMissing.status, 422);

    const categoryResponse = await fetch(`${origin}/api/asset-library/categories`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "女主定稿", kind: "character" })
    });
    assert.equal(categoryResponse.status, 201);
    const category = (await categoryResponse.json()).category;

    const uploadForm = new FormData();
    uploadForm.append("image", new File([PNG_1X1], "hero.png", { type: "image/png" }));
    uploadForm.append("thumbnail", new File([PNG_1X1], "hero-thumb.png", { type: "image/png" }));
    uploadForm.append("width", "1");
    uploadForm.append("height", "1");
    const uploadResponse = await fetch(`${origin}/api/reference-upload`, {
      method: "POST",
      headers: { Cookie: cookie },
      body: uploadForm
    });
    assert.equal(uploadResponse.status, 201);
    const uploaded = await uploadResponse.json();
    assert.match(uploaded.url, /^\/api\/stored-reference\?/);

    const createResponse = await fetch(`${origin}/api/asset-library`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceType: "upload",
        referenceUrl: uploaded.url,
        name: "女主冬装正面",
        kind: "character",
        projectId: ingestionProject.id,
        tags: ["女主", "冬装"]
      })
    });
    assert.equal(createResponse.status, 201);
    const created = (await createResponse.json()).asset;
    assert.equal(created.projectId, ingestionProject.id);
    assert.equal(created.categoryId, "");

    const uploadReference = async (ownerCookie, bytes, name) => {
      const form = new FormData();
      form.append("image", new File([bytes], name, { type: "image/png" }));
      form.append("thumbnail", new File([PNG_1X1], `${name}-thumb.png`, { type: "image/png" }));
      form.append("width", "1");
      form.append("height", "1");
      const response = await fetch(`${origin}/api/reference-upload`, {
        method: "POST",
        headers: { Cookie: ownerCookie },
        body: form
      });
      assert.equal(response.status, 201);
      return response.json();
    };

    const aliceUploaded = await uploadReference(
      aliceCookie,
      Buffer.concat([PNG_1X1, Buffer.from("cross-user")]),
      "alice-owned.png"
    );
    const aliceCreateResponse = await fetch(`${origin}/api/asset-library`, {
      method: "POST",
      headers: { Cookie: aliceCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceType: "upload",
        referenceUrl: aliceUploaded.url,
        name: "Alice private asset",
        kind: "character",
        projectId: aliceProject.id
      })
    });
    assert.equal(aliceCreateResponse.status, 201);
    const aliceAsset = (await aliceCreateResponse.json()).asset;
    const missingProjectAssignment = await fetch(`${origin}/api/asset-library`, {
      method: "PATCH",
      headers: { Cookie: aliceCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id: aliceAsset.id, action: "add-to-project", projectId: "" })
    });
    assert.equal(missingProjectAssignment.status, 422);
    const forgedSelection = await fetch(`${origin}/api/asset-library/selection`, {
      method: "POST",
      headers: { Cookie: bobCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ context: "image-studio", ids: [aliceAsset.id] })
    });
    assert.equal(forgedSelection.status, 404);
    const forgedCreate = await fetch(`${origin}/api/asset-library`, {
      method: "POST",
      headers: { Cookie: bobCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceType: "upload",
        referenceUrl: aliceUploaded.url,
        name: "Forged asset",
        kind: "character",
        projectId: aliceProject.id
      })
    });
    assert.equal(forgedCreate.status, 422);
    const forgedOriginal = await fetch(`${origin}${aliceUploaded.url}`, {
      headers: { Cookie: bobCookie }
    });
    assert.equal(forgedOriginal.status, 404);
    const bobAssets = await fetch(`${origin}/api/asset-library`, {
      headers: { Cookie: bobCookie }
    }).then((response) => response.json());
    assert.equal(bobAssets.total, 0);

    const rollbackUploaded = await uploadReference(
      aliceCookie,
      Buffer.concat([PNG_1X1, Buffer.from("rollback-fault")]),
      "rollback-owned.png"
    );
    const rollbackReferenceFile = new URL(rollbackUploaded.url, origin).searchParams.get("file");
    const injectionDatabase = new DatabaseSync(dbPath);
    try {
      injectionDatabase.exec(`
        CREATE TRIGGER fail_asset_library_usage
        BEFORE INSERT ON reference_asset_usages
        WHEN NEW.owner = 'asset-alice' AND NEW.usageId LIKE 'asset-library:%'
        BEGIN
          SELECT RAISE(ABORT, 'injected asset usage failure');
        END
      `);
      const failedBatch = await fetch(`${origin}/api/asset-library/batch`, {
        method: "POST",
        headers: { Cookie: aliceCookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          operationId: "fault-injected-batch",
          items: [{
            sourceType: "upload",
            referenceUrl: rollbackUploaded.url,
            name: "Must roll back",
            kind: "character",
            projectId: aliceProject.id
          }]
        })
      });
      assert.equal(failedBatch.status, 500);
      assert.equal(Number(injectionDatabase.prepare(
        "SELECT COUNT(*) AS count FROM asset_library_items WHERE owner = ? AND referenceFile = ?"
      ).get("asset-alice", rollbackReferenceFile)?.count || 0), 0);
      assert.equal(Number(injectionDatabase.prepare(
        "SELECT COUNT(*) AS count FROM reference_asset_owners WHERE file = ? AND owner = ?"
      ).get(rollbackReferenceFile, "asset-alice")?.count || 0), 0);
      const rolledBackReference = injectionDatabase.prepare(
        "SELECT deletedAt FROM reference_assets WHERE file = ?"
      ).get(rollbackReferenceFile);
      assert.ok(rolledBackReference?.deletedAt);
      const rolledBackOriginal = await fetch(`${origin}${rollbackUploaded.url}`, {
        headers: { Cookie: aliceCookie }
      });
      assert.equal(rolledBackOriginal.status, 404);
    } finally {
      injectionDatabase.exec("DROP TRIGGER IF EXISTS fail_asset_library_usage");
      injectionDatabase.close();
    }

    const generatedReferenceFile = `ref-${createHash("sha1")
      .update(PNG_1X1_ALT)
      .digest("hex")
      .slice(0, 16)}.png`;
    const generatedInjectionDatabase = new DatabaseSync(dbPath);
    try {
      generatedInjectionDatabase.exec(`
        CREATE TRIGGER fail_generated_asset_library_usage
        BEFORE INSERT ON reference_asset_usages
        WHEN NEW.owner = 'asset-admin' AND NEW.usageId LIKE 'asset-library:%'
        BEGIN
          SELECT RAISE(ABORT, 'injected generated asset usage failure');
        END
      `);
      const failedGeneratedBatch = await fetch(`${origin}/api/asset-library/batch`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          operationId: "fault-injected-generated-batch",
          items: [{
            sourceType: "generation",
            sourceHistoryId: "history-generated-hero",
            name: "Generated reference must roll back",
            kind: "character",
            projectId: ingestionProject.id
          }]
        })
      });
      assert.equal(failedGeneratedBatch.status, 500);
      assert.equal(Number(generatedInjectionDatabase.prepare(
        "SELECT COUNT(*) AS count FROM asset_library_items WHERE owner = ? AND sourceHistoryId = ?"
      ).get("asset-admin", "history-generated-hero")?.count || 0), 0);
      assert.equal(Number(generatedInjectionDatabase.prepare(
        "SELECT COUNT(*) AS count FROM reference_asset_owners WHERE file = ? AND owner = ?"
      ).get(generatedReferenceFile, "asset-admin")?.count || 0), 0);
      const rolledBackGeneratedReference = generatedInjectionDatabase.prepare(
        "SELECT deletedAt FROM reference_assets WHERE file = ?"
      ).get(generatedReferenceFile);
      assert.ok(rolledBackGeneratedReference?.deletedAt);
      const rolledBackGeneratedOriginal = await fetch(
        `${origin}/api/stored-reference?file=${encodeURIComponent(generatedReferenceFile)}`,
        { headers: { Cookie: cookie } }
      );
      assert.equal(rolledBackGeneratedOriginal.status, 404);
    } finally {
      generatedInjectionDatabase.exec("DROP TRIGGER IF EXISTS fail_generated_asset_library_usage");
      generatedInjectionDatabase.close();
    }

    const generatedResponse = await fetch(`${origin}/api/asset-library`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceType: "generation",
        sourceHistoryId: "history-generated-hero",
        name: "红衣女主站在雪地中",
        kind: "character",
        projectId: ingestionProject.id,
        tags: ["AI生图"]
      })
    });
    assert.equal(generatedResponse.status, 201);
    const generated = (await generatedResponse.json()).asset;
    assert.equal(generated.sourceType, "generation");
    assert.equal(generated.sourceHistoryId, "history-generated-hero");
    assert.match(generated.referenceUrl, /^\/api\/stored-reference\?/);

    const saveRoleAsset = (projectId, kind = "character") => fetch(`${origin}/api/asset-library/batch`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        operationId: "character-handoff-" + projectId + "-" + kind,
        preserveExistingAssetPlacement: true,
        items: [{ sourceType: "generation", sourceHistoryId: "history-generated-hero",
          name: "已有角色设定图", projectId, kind, tags: ["角色设计"], notes: "角色 DNA" }]
      })
    });
    const roleReplay = await saveRoleAsset(ingestionProject.id);
    assert.equal(roleReplay.status, 201);
    const roleReused = (await roleReplay.json()).assets[0];
    assert.equal(roleReused.id, generated.id);
    assert.equal(roleReused.notes, generated.notes);
    const roleProjectConflict = await saveRoleAsset(adminProjectB.id);
    assert.equal(roleProjectConflict.status, 409);
    assert.match((await roleProjectConflict.json()).error, /已存入其他项目或分类/);
    const roleKindConflict = await saveRoleAsset(ingestionProject.id, "scene");
    assert.equal(roleKindConflict.status, 409);
    const roles = await fetch(`${origin}/api/asset-library?kind=character&projectId=${ingestionProject.id}`, {
      headers: { Cookie: cookie }
    }).then((response) => response.json());
    assert.ok(roles.assets.some((item) => item.id === generated.id));
    const productionResponse = await fetch(`${origin}/api/asset-library?sourceTypes=generation,requirement,story,video`, {
      headers: { Cookie: cookie }
    });
    assert.equal(productionResponse.status, 200);
    const productionPage = await productionResponse.json();
    assert.equal(productionPage.total, 1);
    assert.equal(productionPage.assets[0].id, generated.id);
    const derivativeDatabase = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const stored = derivativeDatabase.prepare(`
        SELECT referenceUrl, thumbnailUrl FROM asset_library_items WHERE owner = ? AND id = ?
      `).get("asset-admin", generated.id);
      assert.notEqual(stored.thumbnailUrl, stored.referenceUrl);
      const job = derivativeDatabase.prepare(`
        SELECT owner, assetId, type, status FROM asset_library_processing_jobs WHERE id = ?
      `).get(assetDerivativeJobId({ owner: "asset-admin", assetId: generated.id }));
      assert.equal(job.owner, "asset-admin");
      assert.equal(job.assetId, generated.id);
      assert.equal(job.type, "derive-preview");
      assert.ok(["queued", "processing", "completed"].includes(job.status));
    } finally {
      derivativeDatabase.close();
    }

    const batchBody = {
      operationId: "api-smoke-batch",
      items: [{
        sourceType: "upload",
        referenceUrl: uploaded.url,
        name: "重复原图应复用",
        kind: "character",
        projectId: ingestionProject.id,
        tags: ["幂等"]
      }]
    };
    const batchResponse = await fetch(`${origin}/api/asset-library/batch`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify(batchBody)
    });
    assert.equal(batchResponse.status, 201);
    const batch = await batchResponse.json();
    assert.equal(batch.reusedCount, 1);
    assert.equal(batch.assets[0].id, created.id);
    const batchReplay = await fetch(`${origin}/api/asset-library/batch`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify(batchBody)
    }).then((response) => response.json());
    assert.equal(batchReplay.reusedCount, 1);
    assert.equal(batchReplay.assets[0].id, created.id);

    const selection = await fetch(`${origin}/api/asset-library/selection`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        context: "image-studio",
        ids: [generated.id, created.id]
      })
    });
    assert.equal(selection.status, 200);
    assert.deepEqual(
      (await selection.json()).assets.map((asset) => asset.id),
      [generated.id, created.id]
    );

    const listed = await fetch(`${origin}/api/asset-library?kind=character&query=${encodeURIComponent("冬装")}`, {
      headers: { Cookie: cookie }
    }).then((response) => response.json());
    assert.equal(listed.total, 1);
    assert.equal(listed.assets[0].id, created.id);

    const updateResponse = await fetch(`${origin}/api/asset-library`, {
      method: "PATCH",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        id: created.id,
        name: "女主冬装最终版",
        kind: "character",
        projectId: ingestionProject.id,
        tags: ["定稿"],
        notes: "锁定红色围巾"
      })
    });
    assert.equal(updateResponse.status, 200);
    assert.equal((await updateResponse.json()).asset.notes, "锁定红色围巾");

    const deleteCategoryResponse = await fetch(`${origin}/api/asset-library/categories?id=${encodeURIComponent(category.id)}`, {
      method: "DELETE",
      headers: { Cookie: cookie }
    });
    assert.equal(deleteCategoryResponse.status, 200);
    const preserved = await fetch(`${origin}/api/asset-library`, {
      headers: { Cookie: cookie }
    }).then((response) => response.json());
    assert.equal(preserved.assets.length, 2);
    assert.ok(preserved.assets.every((asset) => asset.categoryId === ""));

    const deleteResponse = await fetch(`${origin}/api/asset-library?id=${encodeURIComponent(created.id)}`, {
      method: "DELETE",
      headers: { Cookie: cookie }
    });
    assert.equal(deleteResponse.status, 200);
    assert.equal((await deleteResponse.json()).asset.status, "trashed");
    const activeAfterDelete = await fetch(`${origin}/api/asset-library?scope=active`, {
      headers: { Cookie: cookie }
    }).then((response) => response.json());
    assert.equal(activeAfterDelete.assets.some((asset) => asset.id === created.id), false);
    const trashAfterDelete = await fetch(`${origin}/api/asset-library?scope=trash`, {
      headers: { Cookie: cookie }
    }).then((response) => response.json());
    assert.equal(trashAfterDelete.assets.some((asset) => asset.id === created.id), true);
    const deletedSelection = await fetch(`${origin}/api/asset-library/selection`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ context: "image-studio", ids: [created.id] })
    });
    assert.equal(deletedSelection.status, 404);

    const restoreResponse = await fetch(`${origin}/api/asset-library/restore`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id: created.id })
    });
    const restoredPayload = await restoreResponse.json();
    assert.equal(restoreResponse.status, 200, `${restoredPayload.error || "restore failed"}\n${output}`);
    assert.equal(restoredPayload.asset.status, "active");

    const deleteAgain = await fetch(`${origin}/api/asset-library?id=${encodeURIComponent(created.id)}`, {
      method: "DELETE",
      headers: { Cookie: cookie }
    });
    assert.equal(deleteAgain.status, 200);
    const purgeResponse = await fetch(`${origin}/api/asset-library/trash`, {
      method: "DELETE",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id: created.id, confirmation: "永久删除" })
    });
    assert.equal(purgeResponse.status, 200);

    const deleteGeneratedResponse = await fetch(`${origin}/api/asset-library?id=${encodeURIComponent(generated.id)}`, {
      method: "DELETE",
      headers: { Cookie: cookie }
    });
    assert.equal(deleteGeneratedResponse.status, 200);
    const cleanupDatabase = new DatabaseSync(dbPath);
    cleanupDatabase.prepare(
      "UPDATE asset_library_items SET purgeAt = ? WHERE owner = ? AND id = ?"
    ).run("2020-01-01T00:00:00.000Z", "asset-admin", generated.id);
    cleanupDatabase.close();
    const cleanupDeadline = Date.now() + 3000;
    let automaticallyPurged = false;
    while (Date.now() < cleanupDeadline) {
      const trash = await fetch(`${origin}/api/asset-library?scope=trash`, {
        headers: { Cookie: cookie }
      }).then((response) => response.json());
      if (!trash.assets.some((asset) => asset.id === generated.id)) {
        automaticallyPurged = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(automaticallyPurged, true);

    const projectResponse = await fetch(`${origin}/api/asset-library/projects`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "全媒体测试项目" })
    });
    assert.equal(projectResponse.status, 201);
    const project = (await projectResponse.json()).project;
    const groupResponse = await fetch(`${origin}/api/asset-library/groups`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, name: "大文件原片", kind: "scene" })
    });
    assert.equal(groupResponse.status, 201);
    const group = (await groupResponse.json()).group;
    const childGroupResponse = await fetch(`${origin}/api/asset-library/groups`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, parentGroupId: group.id, name: "大文件子目录", kind: "scene" })
    });
    assert.equal(childGroupResponse.status, 201);
    const childGroup = (await childGroupResponse.json()).group;
    assert.equal(childGroup.parentGroupId, group.id);
    const folderMoveTargetResponse = await fetch(`${origin}/api/asset-library/projects`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "文件夹移动目标项目" })
    });
    assert.equal(folderMoveTargetResponse.status, 201);
    const folderMoveTarget = (await folderMoveTargetResponse.json()).project;
    const invalidFolderMove = await fetch(`${origin}/api/asset-library/groups`, {
      method: "PATCH",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id: group.id, projectId: folderMoveTarget.id, name: group.name, kind: group.kind })
    });
    assert.equal(invalidFolderMove.status, 422);

    const largePng = Buffer.alloc(20 * 1024 * 1024 + 1024);
    PNG_1X1.copy(largePng, 0);
    const sessionResponse = await fetch(`${origin}/api/asset-library/uploads`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        groupId: group.id,
        filename: "large-source.png",
        name: "超过20MB的原始图片",
        bytes: largePng.length,
        mime: "image/png",
        mediaType: "image"
      })
    });
    assert.equal(sessionResponse.status, 201);
    const uploadPlan = await sessionResponse.json();
    assert.equal(uploadPlan.upload.mode, "local");
    const uploadLarge = await fetch(`${origin}${uploadPlan.upload.url}`, {
      method: "PUT",
      headers: { Cookie: cookie, "Content-Type": "application/octet-stream" },
      body: largePng
    });
    assert.equal(uploadLarge.status, 200);
    const completeLarge = await fetch(`${origin}/api/asset-library/uploads/complete`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id: uploadPlan.session.id, kind: "scene" })
    });
    assert.equal(completeLarge.status, 201);
    const largeAsset = (await completeLarge.json()).asset;
    assert.equal(largeAsset.bytes, largePng.length);
    assert.equal(largeAsset.projectId, project.id);
    assert.equal(largeAsset.groupId, group.id);
    const batchTargetProjectResponse = await fetch(`${origin}/api/asset-library/projects`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "批量整理目标项目" })
    });
    assert.equal(batchTargetProjectResponse.status, 201);
    const batchTargetProject = (await batchTargetProjectResponse.json()).project;
    const batchOrganizeResponse = await fetch(`${origin}/api/asset-library/batch`, {
      method: "PATCH",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "organize",
        ids: [largeAsset.id],
        projectId: batchTargetProject.id,
        kind: "character",
        appendTags: ["批量", "测试"]
      })
    });
    assert.equal(batchOrganizeResponse.status, 200);
    const batchOrganizedAsset = (await batchOrganizeResponse.json()).assets[0];
    assert.equal(batchOrganizedAsset.projectId, batchTargetProject.id);
    assert.equal(batchOrganizedAsset.groupId, "");
    assert.equal(batchOrganizedAsset.kind, "character");
    assert.deepEqual(batchOrganizedAsset.tags, ["批量", "测试"]);
    const forgedBatchOrganize = await fetch(`${origin}/api/asset-library/batch`, {
      method: "PATCH",
      headers: { Cookie: bobCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "organize",
        ids: [largeAsset.id],
        projectId: batchTargetProject.id,
        appendTags: ["越权"]
      })
    });
    assert.equal(forgedBatchOrganize.status, 404);
    const assignedAssetsResponse = await fetch(`${origin}/api/asset-library?projectAssigned=1`, {
      headers: { Cookie: cookie }
    });
    assert.equal(assignedAssetsResponse.status, 200);
    const assignedAssets = await assignedAssetsResponse.json();
    assert.ok(assignedAssets.assets.some((asset) => asset.id === largeAsset.id));
    assert.ok(assignedAssets.assets.every((asset) => asset.projectId !== ""));
    const unfiledAssetsResponse = await fetch(`${origin}/api/asset-library?projectAssigned=0`, {
      headers: { Cookie: cookie }
    });
    assert.equal(unfiledAssetsResponse.status, 200);
    const unfiledAssets = await unfiledAssetsResponse.json();
    assert.equal(unfiledAssets.assets.some((asset) => asset.id === largeAsset.id), false);
    const largeHead = await fetch(`${origin}/api/asset-library/media?id=${encodeURIComponent(largeAsset.id)}`, {
      method: "HEAD",
      headers: { Cookie: cookie }
    });
    assert.equal(largeHead.status, 200);
    assert.equal(Number(largeHead.headers.get("content-length")), largePng.length);
    const forgedLargeHead = await fetch(`${origin}/api/asset-library/media?id=${encodeURIComponent(largeAsset.id)}`, {
      method: "HEAD",
      headers: { Cookie: bobCookie }
    });
    assert.equal(forgedLargeHead.status, 404);

    const spoofSessionResponse = await fetch(`${origin}/api/asset-library/uploads`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        filename: "spoof.jpg",
        bytes: PNG_1X1.length,
        mime: "image/jpeg",
        mediaType: "image"
      })
    });
    assert.equal(spoofSessionResponse.status, 201);
    const spoofPlan = await spoofSessionResponse.json();
    assert.equal((await fetch(`${origin}${spoofPlan.upload.url}`, {
      method: "PUT",
      headers: { Cookie: cookie },
      body: PNG_1X1
    })).status, 200);
    const spoofComplete = await fetch(`${origin}/api/asset-library/uploads/complete`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id: spoofPlan.session.id })
    });
    assert.equal(spoofComplete.status, 422);

    const mismatchSessionResponse = await fetch(`${origin}/api/asset-library/uploads`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        filename: "truncated.png",
        bytes: PNG_1X1.length + 1,
        mime: "image/png",
        mediaType: "image"
      })
    });
    assert.equal(mismatchSessionResponse.status, 201);
    const mismatchPlan = await mismatchSessionResponse.json();
    const mismatchUpload = await fetch(`${origin}${mismatchPlan.upload.url}`, {
      method: "PUT",
      headers: { Cookie: cookie },
      body: PNG_1X1
    });
    assert.equal(mismatchUpload.status, 422);
  } finally {
    await stopChildProcess(child);
    await rm(dir, { recursive: true, force: true });
  }
});

async function waitForServer(url, child, output) {
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Server exited early:\n${output()}`);
    try {
      const response = await fetch(url);
      if (response.status === 200) return;
    } catch {
      // The server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not start:\n${output()}`);
}
