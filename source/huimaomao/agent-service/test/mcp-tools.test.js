import test from "node:test";
import assert from "node:assert/strict";
import { executeMcpTool, inspectMcpTool } from "../src/tool-client.js";
import { ToolRegistry } from "../src/tool-registry.js";
import { RunEngine } from "../src/run-engine.js";
import { hashCanonicalJson } from "../src/security.js";
import { verifyToolResult } from "../src/result-validator.js";

function fixture() {
  const calls = [], registry = new ToolRegistry(), args = { projectId: "project-1", serverId: "mcp-1", expectedRevision: 1, catalogSha256: "a".repeat(64), toolName: "asset.search", toolArguments: { query: "素材", scale: 1e-7 } };
  const server = { id: "mcp-1", name: "素材连接", baseUrl: "https://mcp.example/mcp", revision: 1, enabled: true, catalogValid: true, catalogSha256: args.catalogSha256,
    billingMode: "non_metered", billingEvidence: "owned fixture", vaultSecretKey: "REPLACE_WITH_YOUR_VALUE", tools: [{ name: "asset.search", inputSchema: { type: "object" } }] };
  const receipt = { id: "receipt-1", status: "succeeded", projectId: args.projectId, serverId: args.serverId, revision: 1, toolName: args.toolName, result: { content: [{ type: "text", text: "found" }] } };
  const core = { async request(path, options) { calls.push({ path, ...options }); return path.endsWith("/list") ? { records: [server] } : { receipt }; } };
  const toolClient = { async execute(options) { calls.push({ project: options }); return { ok: true, result: { project: { id: options.argumentsValue.id, workspace:{kind:'private',canWrite:true} } } }; } };
  const base = { owner: "owner-a", role: "user", run: { id: "run-1", projectId: "project-1" }, step: { id: "step-1", arguments: args },
    tool: registry.get("mcp.call"), toolClient, core, argumentsSha256: hashCanonicalJson(args), isApproved: true, idempotencyKey: "run-1:step-1" };
  return { calls, registry, args, server, receipt, core, toolClient, base };
}

test("MCP Agent tool requires project owner, approved revision and non-metered declaration", async () => {
  const f = fixture();
  const result = await executeMcpTool(f.base);
  assert.equal(result.result, f.receipt); assert.equal(f.calls[0].project.toolId, "mandrama.get");
  const sent = f.calls.at(-1); assert.equal(sent.path, "/v2/mcp/call");
  assert.equal(sent.payload.approval.argumentsSha256, hashCanonicalJson(JSON.parse(sent.payload.argumentsCanonical)));
  assert.equal(verifyToolResult({ tool: f.base.tool, argumentsValue: f.args, response: result }).verified, true);
  await assert.rejects(executeMcpTool({ ...f.base, run: { ...f.base.run, projectId: "other" } }), { code: "tool_project_scope_mismatch" });
  await assert.rejects(executeMcpTool({ ...f.base, isApproved: false }), { code: "mcp_approval_required" });
  f.server.billingMode = "unverified";
  await assert.rejects(executeMcpTool(f.base), { code: "mcp_pricing_unverified" });
  f.server.billingMode = "non_metered"; f.server.revision = 2;
  await assert.rejects(executeMcpTool(f.base), { code: "mcp_catalog_stale" });
  await assert.rejects(inspectMcpTool({ ...f.base, argumentsValue: f.args, toolClient: { async execute() { throw Object.assign(new Error("not found"), { code: "project_not_found" }); } } }), { code: "project_not_found" });
  assert.equal(f.calls.filter(call => call.path?.endsWith("/call")).length, 1);
});

test("MCP failures preserve receipt and prohibit automatic replay; result verifier binds project", async () => {
  const f = fixture();
  for (const status of ["unknown", "failed", "input_required"]) {
    f.receipt.status = status;
    await assert.rejects(executeMcpTool(f.base), error => error.retryable === false && error.details.receipt.id === "receipt-1");
  }
  f.receipt.status = "succeeded";
  assert.throws(() => verifyToolResult({ tool: f.base.tool, argumentsValue: { ...f.args, projectId: "wrong" }, response: { ok: true, result: f.receipt } }), { code: "mcp_receipt_unverified" });
  const listed = await executeMcpTool({ ...f.base, step: { arguments: { projectId: "project-1" } }, tool: f.registry.get("mcp.list") });
  assert.equal(listed.result.records[0].vaultSecretKey, undefined);
});

test("RunEngine pauses MCP for explicit approval with destination; approval expiry blocks dispatch", async () => {
  const f = fixture(), captured = [];
  let approved = null;
  const store = { updateStep() {}, addTrace() {}, getApprovedStep() { return approved; }, createApproval(value) { captured.push(value); return value; }, transitionRun() {} };
  const engine = new RunEngine({ config: {}, store, modelProvider: { agentCoreClient: f.core }, toolRegistry: f.registry, toolClient: f.toolClient, logger: { error() {} } });
  engine.skillContext = () => ({}); engine.notify = () => {}; engine.notifyBot = () => {};
  assert.equal(await engine.executeStep({ owner: f.base.owner, role: "user", run: f.base.run, step: { ...f.base.step, toolName: "mcp.call" } }), true);
  assert.equal(captured[0].impact.connector.destination, f.server.baseUrl);
  assert.equal(captured[0].parametersHash, hashCanonicalJson(f.args));
  assert.equal(f.calls.some(call => call.path?.endsWith("/call")), false);
  approved = { id: "approval-1", expiresAt: "2000-01-01T00:00:00Z" };
  await assert.rejects(engine.executeStep({ owner: f.base.owner, role: "user", run: f.base.run, step: { ...f.base.step, toolName: "mcp.call" } }), { code: "mcp_approval_expired" });
});
