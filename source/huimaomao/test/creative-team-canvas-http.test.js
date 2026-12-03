import assert from "node:assert/strict";
import test from "node:test";
import { startTeamFixture, teamFixturePng } from "./fixtures/team-workspace-server.mjs";
import { DEFAULT_GENERATION_MODEL } from "../public/generation-submit-state.js";

const owner = "team-owner";
const editor = "team-editor";
const viewer = "team-viewer";
const outsider = "team-outsider";
const root = "/api/creative/projects";
const hub = `${root}?surface=pixel-canvas`;
const teamUrl = (url, teamId) => `${url}${url.includes("?") ? "&" : "?"}teamId=${encodeURIComponent(teamId)}`;
const snapshotUrl = (id) => `${root}/${encodeURIComponent(id)}`;
const toolUrl = (id, tool) => `${snapshotUrl(id)}/pixel-canvas/tools/${tool}`;
const assetUrl = (id) => `/api/asset-library/media?id=${encodeURIComponent(id)}&variant=original`;
const launch = (launchId, assetProjectId = null, attachmentAssetIds = []) => ({
  launchId, title: `画布 ${launchId}`, attachmentAssetIds,
  pixelCanvas: { assetProjectId, source: { type: assetProjectId ? "asset_project" : "blank" } }
});

async function fixture(t) {
  const f = await startTeamFixture({ noProviderNetwork: true });
  t.after(() => f.close());
  async function api(username, method, url, body, expected = 200, headers) {
    const { status, data } = await f.api(username, method, url, body, headers);
    assert.equal(status, expected, `${username} ${method} ${url}: ${JSON.stringify(data)}`);
    return data;
  }
  async function createTeam(username, operationId, members = [], projectLimit = 8) {
    let { team } = await api(username, "POST", "/api/teams", { name: operationId, operationId, seatLimit: 4, projectLimit }, 201);
    for (const [member, role] of members) {
      ({ team } = await api(username, "POST", `/api/teams/${team.id}/commands`, {
        action: "member.add", username: member, role, expectedRevision: team.revision, operationId: `${operationId}-add-${member}`
      }));
    }
    return team;
  }
  async function assetProject(username, team, operationId) {
    return (await api(username, "POST", "/api/mandrama/projects", {
      teamId: team.id, expectedTeamRevision: team.revision, title: operationId, operationId, canvasMode: "free", entryIntent: "assets"
    }, 201)).project;
  }
  async function upload(username, projectId, name) {
    const scope = `?projectId=${encodeURIComponent(projectId)}`;
    const started = await api(username, "POST", `/api/asset-library/uploads${scope}`, {
      projectId, name, filename: name, mediaType: "image", mime: "image/png", bytes: teamFixturePng.length, operationId: name
    }, 201);
    const url = new URL(started.upload.uploadUrl || started.upload.url, f.base);
    assert.equal(url.origin, f.base);
    url.searchParams.set("projectId", projectId);
    const sent = await fetch(url, {
      method: started.upload.method || "PUT",
      headers: { Cookie: f.cookies.get(username), "content-type": "application/octet-stream" },
      body: teamFixturePng
    });
    assert.equal(sent.status, 200, await sent.text());
    return (await api(username, "POST", `/api/asset-library/uploads/complete${scope}`, { id: started.session.id, kind: "other" }, 201)).asset;
  }
  async function changeMembership(teamId, action, member) {
    const path = `/api/teams/${teamId}`;
    const { team } = await api(owner, "GET", path);
    await api(owner, "POST", `${path}/commands`, {
      action, ...member, expectedRevision: team.revision, operationId: `canvas-${action}-${member.username}`
    });
  }
  function fetchMedia(username, id) {
    return fetch(f.base + assetUrl(id), { method: "HEAD", headers: { Cookie: f.cookies.get(username) } });
  }
  return { api, createTeam, assetProject, upload, changeMembership, fetchMedia };
}

function assertProjects(result, ids) {
  assert.deepEqual(result.projects.map((project) => project.id).sort(), [...ids].sort());
}

test("creative team canvas isolates selected team and personal scopes and enforces owner, editor and viewer roles", async (t) => {
  const { api, createTeam, assetProject } = await fixture(t);
  const team = await createTeam(owner, "canvas-primary-team", [[editor, "editor"], [viewer, "viewer"]]);
  const alternate = await createTeam(outsider, "canvas-alternate-team", [[editor, "editor"]]);
  const group = await assetProject(owner, team, "canvas-primary-project");
  const otherGroup = await assetProject(outsider, alternate, "canvas-alternate-project");
  const shared = teamUrl(root, team.id);
  const selectedHub = teamUrl(hub, team.id);
  const personal = await api(editor, "POST", root, launch("canvas-editor-personal"));
  await api(viewer, "POST", shared, launch("canvas-viewer-denied", group.id), 403);
  await api(outsider, "POST", shared, launch("canvas-outsider-denied", group.id), 404);
  await api(editor, "POST", shared, launch("canvas-foreign-group", otherGroup.id), 404);
  assertProjects(await api(owner, "GET", selectedHub), []);

  const teamOwner = await api(owner, "POST", shared, launch("canvas-owner-shared", group.id));
  const teamEditor = await api(editor, "POST", shared, launch("canvas-editor-shared", group.id));
  const uri = snapshotUrl(teamOwner.project.id);
  const selected = teamUrl(uri, team.id);
  assert.equal(teamOwner.pixelCanvas.assetProjectId, group.id);
  assert.equal(teamOwner.workspace.kind, "team");
  assert.equal(teamOwner.workspace.canWrite, true);
  assert.equal(personal.workspace, undefined);
  assert.equal((await api(editor, "POST", shared, launch("canvas-editor-shared", group.id))).project.id, teamEditor.project.id);
  for (const member of [owner, editor, viewer]) {
    const listing = await api(member, "GET", selectedHub);
    const opened = await api(member, "GET", selected);
    assertProjects(listing, [teamOwner.project.id, teamEditor.project.id]);
    assert.equal(opened.project.id, teamOwner.project.id);
    assert.equal(opened.workspace.canWrite, member !== viewer);
    assert.deepEqual(opened.workspace, listing.workspace);
  }
  assertProjects(await api(editor, "GET", hub), [personal.project.id]);
  assertProjects(await api(editor, "GET", teamUrl(hub, alternate.id)), []);
  assert.equal((await api(viewer, "GET", uri, undefined, 200, { "x-hmm-team-id": team.id })).project.id, teamOwner.project.id);
  await api(editor, "GET", selected, undefined, 403, { "x-hmm-team-id": alternate.id });
  await api(editor, "GET", teamUrl(uri, alternate.id), undefined, 404);
  await api(editor, "GET", teamUrl(snapshotUrl(personal.project.id), team.id), undefined, 404);
  await api(editor, "GET", uri, undefined, 404);
  const legacyGraph = { expectedRevision: teamOwner.canvas.revision, nodes: [], edges: [] };
  await api(editor, "PUT", teamUrl(`${uri}/canvas`, team.id), legacyGraph, 403);
  await api(editor, "PUT", `${uri}/canvas`, legacyGraph, 404);
  await api(outsider, "GET", selected, undefined, 404);
  await api(outsider, "GET", selectedHub, undefined, 404);
  const agentScope = teamUrl(`${uri}/pixel-canvas/agent-scope`, team.id);
  const writerScope = await api(editor, "POST", agentScope);
  assert.equal(writerScope.projectId, teamOwner.project.id);
  assert.equal(writerScope.projectVersion, "current");
  assert.equal(writerScope.canWrite, true);
  assert.equal((await api(viewer, "GET", agentScope)).canWrite, false);
  await api(viewer, "POST", agentScope, undefined, 403);
  await api(outsider, "GET", agentScope, undefined, 404);

  const body = { revision: teamOwner.pixelCanvas.revision, document: { ...teamOwner.pixelCanvas.document, prompt: "由编辑员保存" } };
  const patch = teamUrl(`${uri}/pixel-canvas`, team.id);
  await api(viewer, "PATCH", patch, body, 403);
  await api(outsider, "PATCH", patch, body, 404);
  await api(editor, "PATCH", patch, { ...body, assetProjectId: otherGroup.id }, 404);
  const written = await api(editor, "PATCH", patch, body);
  const reread = await api(viewer, "GET", selected);
  assert.equal(written.pixelCanvas.revision, teamOwner.pixelCanvas.revision + 1);
  assert.equal(reread.pixelCanvas.document.prompt, "由编辑员保存");
});

test("canvas autosave survives removal of its associated asset project", async (t) => {
  const { api, createTeam, assetProject } = await fixture(t);
  const team = await createTeam(owner, "canvas-archive-team", [[editor, "editor"]]);
  const group = await assetProject(owner, team, "canvas-archive-group");
  const { project: personal } = await api(owner, "POST", "/api/asset-library/projects", { name: "Canvas asset project" }, 201);
  const cases = [
    {
      name: "team project archived",
      username: editor,
      destination: group.id,
      scope: (url) => teamUrl(url, team.id),
      remove: () => api(owner, "DELETE", `/api/mandrama/projects/${group.id}`, { expectedRevision: group.revision })
    },
    {
      name: "personal asset project deleted",
      username: owner,
      destination: personal.id,
      scope: (url) => url,
      remove: () => api(owner, "DELETE", `/api/asset-library/projects?id=${personal.id}`, {})
    }
  ];
  for (const [index, { name, username, destination, scope, remove }] of cases.entries()) {
    await t.test(name, async () => {
      const opened = await api(username, "POST", scope(root), launch(`canvas-orphan-${index}`, destination));
      const uri = snapshotUrl(opened.project.id);
      const patch = scope(`${uri}/pixel-canvas`);
      const body = {
        revision: opened.pixelCanvas.revision,
        document: { ...opened.pixelCanvas.document, prompt: "关联项目停用后继续保存" }
      };
      await remove();
      const reassigned = await api(username, "PATCH", patch, { ...body, assetProjectId: destination }, 404);
      assert.equal(reassigned.error.code, "ASSET_PROJECT_NOT_FOUND");
      const created = await api(username, "POST", scope(root), launch(`canvas-orphan-new-${index}`, destination), 404);
      assert.equal(created.error.code, "ASSET_PROJECT_NOT_FOUND");

      const saved = await api(username, "PATCH", patch, body);
      assert.equal(saved.pixelCanvas.revision, opened.pixelCanvas.revision + 1);
      assert.equal(saved.pixelCanvas.assetProjectId, destination);
      assert.equal((await api(username, "GET", scope(uri))).pixelCanvas.document.prompt, body.document.prompt);
    });
  }
});

test("team canvas enforces tool permissions and reports all CI tools unavailable without COS", async (t) => {
  const { api, createTeam, assetProject, upload, changeMembership, fetchMedia } = await fixture(t);
  const team = await createTeam(owner, "canvas-source-team", [[editor, "editor"], [viewer, "viewer"]]);
  const alternate = await createTeam(outsider, "canvas-source-alternate");
  const group = await assetProject(owner, team, "canvas-source-project");
  const otherGroup = await assetProject(outsider, alternate, "canvas-foreign-source-project");
  const source = await upload(editor, group.id, "team-canvas-original.png");
  const foreign = await upload(outsider, otherGroup.id, "team-canvas-foreign.png");
  const shared = teamUrl(root, team.id);
  await api(editor, "POST", shared, launch("canvas-foreign-source", group.id, [foreign.id]), 404);
  const opened = await api(editor, "POST", shared, launch("canvas-attached-source", group.id, [source.id]));
  const companion = await api(editor, "POST", shared, launch("canvas-different-project", group.id));
  const unselectedSource = teamUrl(toolUrl(companion.project.id, "source/prepare"), team.id);
  const tool = (action) => teamUrl(toolUrl(opened.project.id, action), team.id);
  const prepare = tool("source/prepare");
  const archive = tool("archive/save");
  const status = tool("generation/status");
  const selected = teamUrl(snapshotUrl(opened.project.id), team.id);
  const generation = { operationId: "team-direct-generation", request: { model: DEFAULT_GENERATION_MODEL, prompt: "isolated fixture only" } };
  const reconcile = { operationId: generation.operationId };
  const capabilities = await api(viewer, "GET", tool("generation/capabilities"));
  assert.equal(capabilities.actor, viewer);
  assert.deepEqual(capabilities.models, []);
  assert.equal(capabilities.expansion.supported, false);
  assert.deepEqual((await api(viewer, "GET", status)).batches, []);
  await api(viewer, "POST", tool("generation/submit"), generation, 403);
  await api(viewer, "POST", tool("generation/reconcile"), reconcile, 403);
  await api(viewer, "POST", prepare, { assetId: source.id }, 403);
  await api(viewer, "POST", archive, { assetId: source.id }, 403);
  await api(outsider, "GET", status, undefined, 404);
  await api(outsider, "POST", prepare, { assetId: source.id }, 404);
  await api(editor, "POST", prepare, { assetId: foreign.id }, 404);
  await api(editor, "POST", unselectedSource, { assetId: source.id }, 404);

  const prepared = await api(editor, "POST", prepare, { assetId: source.id });
  assert.equal(prepared.originalSource.assetId, source.id);
  assert.equal(prepared.source.sha256, prepared.originalSource.sha256);
  assert.equal(prepared.source.projectId, opened.project.assetProjectId);
  assert.notEqual(prepared.source.assetId, source.id);
  await api(editor, "POST", unselectedSource, { assetId: prepared.source.assetId }, 404);
  const unavailable = "当前站点对象存储不可用。";
  const ci = [
    ["matting", "image_matting", {}],
    ["cleanup", "image_cleanup", { maskAssetId: "cleanup-mask" }]
  ].map(([name, operation, options]) => ({ name, operation, body: {
    operationId: `${name}-without-cos`, assetId: prepared.source.assetId, ...options
  } }));
  for (const { name, operation, body } of ci) {
    const capability = await api(viewer, "GET", tool(`${name}/capabilities`));
    assert.deepEqual(capability, { operation, supported: false, provider: "tencent-ci", reason: unavailable });
    await api(viewer, "POST", tool(`${name}/submit`), body, 403);
    assert.deepEqual((await api(editor, "POST", tool(`${name}/submit`), body, 503)).error,
      { code: "CANVAS_MATTING_UNAVAILABLE", message: unavailable });
    const job = await api(editor, "GET", tool(`${name}/status?operationId=${body.operationId}`), undefined, 404);
    assert.equal(job.error.code, "CANVAS_MATTING_OPERATION");
  }
  const upscaleCapability = await api(viewer, "GET", tool("upscale/capabilities"));
  assert.equal(upscaleCapability.operation, "image_upscale");
  assert.equal(upscaleCapability.supported, false);
  assert.equal(upscaleCapability.priceConfigured, false);
  assert.match(upscaleCapability.reason, /独立报价或原累计预算记录/);
  const upscaleOperationId = "upscale-without-budget";
  const upscaleStatus = tool("upscale/status?operationId=" + upscaleOperationId);
  const estimate = { operationId: upscaleOperationId, expectedRevision: prepared.revision, magnify: 2, source: {
    assetId: prepared.source.assetId, assetVersionId: prepared.source.assetVersionId, sha256: prepared.source.sha256
  } };
  await api(viewer, "POST", tool("upscale/estimate"), estimate, 403);
  assert.match((await api(editor, "POST", tool("upscale/estimate"), estimate, 503)).error.message, /累计人民币预算|独立报价或原累计预算/);
  assert.equal((await api(editor, "GET", upscaleStatus, undefined, 404)).error.code, "PROJECT_IMAGE_UPSCALE");
  const saved = await api(editor, "POST", archive, { assetId: prepared.source.assetId });
  assert.equal(saved.asset.projectId, group.id);
  assert.notEqual(saved.asset.id, source.id);
  assert.notEqual(saved.asset.id, prepared.source.assetId);
  assert.deepEqual(await api(owner, "POST", archive, { assetId: prepared.source.assetId }), saved);
  assert.equal((await fetchMedia(viewer, saved.asset.id)).status, 200);
  assert.equal((await fetchMedia(outsider, saved.asset.id)).status, 404);

  await changeMembership(team.id, "member.role", { username: editor, role: "viewer" });
  assert.deepEqual((await api(editor, "GET", status)).batches, []);
  await api(editor, "POST", tool("generation/submit"), generation, 403);
  await api(editor, "POST", tool("generation/reconcile"), reconcile, 403);
  await api(editor, "POST", tool("upscale/estimate"), estimate, 403);
  for (const { name, body } of ci) await api(editor, "POST", tool(`${name}/submit`), body, 403);

  await changeMembership(team.id, "member.remove", { username: editor });
  await api(editor, "GET", selected, undefined, 404);
  await api(editor, "GET", status, undefined, 404);
  await api(editor, "GET", tool("generation/capabilities"), undefined, 404);
  await api(editor, "POST", tool("generation/submit"), generation, 404);
  await api(editor, "POST", tool("generation/reconcile"), reconcile, 404);
  await api(editor, "GET", tool("upscale/capabilities"), undefined, 404);
  await api(editor, "POST", tool("upscale/estimate"), estimate, 404);
  await api(editor, "GET", upscaleStatus, undefined, 404);
  for (const { name, body } of ci) {
    await api(editor, "GET", tool(`${name}/capabilities`), undefined, 404);
    await api(editor, "POST", tool(`${name}/submit`), body, 404);
    await api(editor, "GET", tool(`${name}/status?operationId=${body.operationId}`), undefined, 404);
  }
  await api(editor, "POST", prepare, { assetId: source.id }, 404);
  await api(editor, "POST", archive, { assetId: prepared.source.assetId }, 404);
  await api(editor, "PATCH", teamUrl(`${snapshotUrl(opened.project.id)}/pixel-canvas`, team.id), { revision: opened.pixelCanvas.revision, document: opened.pixelCanvas.document }, 404);
  assert.equal((await fetchMedia(editor, saved.asset.id)).status, 404);
  assert.equal((await fetchMedia(owner, saved.asset.id)).status, 200);
  assert.equal((await api(viewer, "GET", selected)).project.id, opened.project.id);
  assertProjects(await api(editor, "GET", hub), []);
});


test("team canvas launch consumes one project slot and a rejected launch leaves no draft behind", async (t) => {
  const { api, createTeam } = await fixture(t);
  const team = await createTeam(owner, "canvas-one-slot-team", [[editor, "editor"]], 1);
  const path = teamUrl(root, team.id);
  const input = launch("canvas-first-slot");
  const first = await api(editor, "POST", path, input);
  const replay = await api(editor, "POST", path, input);
  assert.equal(first.project.id, replay.project.id);
  await api(owner, "POST", path, launch("canvas-quota-overflow"), 409);
  assertProjects(await api(owner, "GET", teamUrl(hub, team.id)), [first.project.id]);
  assert.equal((await api(owner, "GET", `/api/teams/${team.id}`)).team.usage.projects, 1);
  assert.equal((await api(owner, "GET", `/api/mandrama/projects/${first.project.unifiedProjectId}`)).project.workspace.teamId, team.id);
});
