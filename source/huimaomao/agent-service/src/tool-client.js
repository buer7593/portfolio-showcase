import { createSignedHeaders, canonicalJson, hashCanonicalJson } from "./security.js";
import { HttpError } from "./errors.js";
import {verifySpeechRecord} from './project-speech-verification.js';
import {SKILL_PUBLICATION_AUTHORITY_PATH} from '../../skill-publication-authority.js';

const EXECUTE_PATH = "/internal/agent-tools/v1/execute";

function assertLoopbackUrl(baseUrl) {
  const parsed = new URL(baseUrl);
  if (!["127.0.0.1", "::1", "localhost"].includes(parsed.hostname)) {
    throw new Error("Agent main-site URL must resolve to a loopback hostname");
  }
  return parsed;
}

export class MainSiteToolClient {
  constructor({ config, fetchImplementation = fetch }) {
    this.config = config;
    this.fetch = fetchImplementation;
    this.baseUrl = assertLoopbackUrl(config.mainSiteBaseUrl);
  }

  async skillPublicationAuthority({owner,role,sourceActor,ownerKey}) {
    const rawBody=JSON.stringify({sourceActor,ownerKey}),pathname=SKILL_PUBLICATION_AUTHORITY_PATH;
    const headers=createSignedHeaders({...this.config,method:'POST',pathname,owner,role,rawBody});
    const response=await this.fetch(new URL(pathname,this.baseUrl),{method:'POST',headers:{'content-type':'application/json',...headers},body:rawBody,redirect:'error',signal:AbortSignal.timeout(this.config.toolTimeoutMs)});
    const result=await response.json().catch(()=>null);
    if(!response.ok)throw new HttpError(response.status,result?.error?.code||'skill_authority_unverified',result?.error?.message||'当前技能来源权限未核对');
    const a=result?.authority;
    if(result.ok!==true||a?.sourceActor!==sourceActor||a.ownerKey!==ownerKey||typeof a.allowed!=='boolean'||!/^[a-f0-9]{64}$/.test(a.revision||'')||a.requester?.username!==owner||!['user','admin'].includes(a.requester.role))throw new HttpError(502,'skill_authority_unverified','技能来源权限收据不匹配');
    return a;
  }

  async execute({ owner, role, toolId, argumentsValue, idempotencyKey, approval, signal }) {
    const payload = {
      toolId,
      arguments: argumentsValue,
      idempotencyKey,
      ...(approval ? { approval } : {}),
    };
    const rawBody = JSON.stringify(payload);
    const headers = createSignedHeaders({
      method: "POST",
      pathname: EXECUTE_PATH,
      owner,
      role,
      rawBody,
      serviceToken: this.config.serviceToken,
      hmacSecret: this.config.hmacSecret,
    });
    const response = await this.fetch(new URL(EXECUTE_PATH, this.baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: rawBody,
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(this.config.toolTimeoutMs)])
        : AbortSignal.timeout(this.config.toolTimeoutMs),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      throw new HttpError(
        response.status,
        result?.error?.code || result?.code || "main_site_tool_failed",
        result?.error?.message ||
          (typeof result?.error === "string" ? result.error : null) ||
          "Main-site tool execution failed",
        result,
      );
    }
    return result;
  }
}

export async function inspectProjectSpeechIntent({owner,role,run,argumentsValue:args,toolClient,signal}){
  if(!run.projectId||args.projectId!==run.projectId)throw new HttpError(403,'tool_project_scope_mismatch','配音工具必须绑定当前对话项目');
  const response=await toolClient.execute({owner,role,toolId:'mandrama.speech.status',argumentsValue:{projectId:run.projectId,operationId:args.operationId},signal});
  if(response?.ok!==true||response.result?.workspace?.canWrite!==true)throw new HttpError(403,'speech_estimate_owner_mismatch','无法确认本人的项目配音权限');
  const value=response.result,r=verifySpeechRecord({owner,projectId:run.projectId,result:value});
  if(r.operationId!==args.operationId||r.estimateSha256!==args.estimateSha256||hashCanonicalJson(r.input)!==hashCanonicalJson(args.input))throw new HttpError(409,'speech_estimate_changed','配音文本、音色、语速或格式与原估价不同');
  if(!['estimated','approved'].includes(r.status)||value.revision!==args.expectedRevision||!(Date.parse(r.expiresAt)>Date.now())||!(Date.parse(r.quote.expiresAt)>Date.now()))throw new HttpError(409,'speech_estimate_stale','配音估价或项目修订已变化，请核对原操作');
  if(args.currency!=='CNY'||args.maximumCost!==r.quote.totalMicros/1e6)throw new HttpError(422,'speech_approval_amount_mismatch','配音批准金额须与本人独立估价精确一致');
  return{expiresAt:new Date(Math.min(Date.parse(r.expiresAt),Date.parse(r.quote.expiresAt))).toISOString(),costLimit:{currency:'CNY',maximum:args.maximumCost,quantity:1,batches:1,basis:'per_batch',estimateId:r.operationId,estimateSha256:r.estimateSha256,sourceReference:r.quote.sourceReference}};
}

export async function inspectProjectUpscaleIntent({owner,role,run,argumentsValue:args,toolClient,signal}){
  if(!run.projectId||args.projectId!==run.projectId)throw new HttpError(403,'tool_project_scope_mismatch','超分工具必须绑定当前对话项目');
  const response=await toolClient.execute({owner,role,toolId:'mandrama.image.upscale_status',argumentsValue:{projectId:run.projectId,operationId:args.operationId},signal});
  const value=response?.result,r=value?.receipt;
  if(response?.ok!==true||value?.projectId!==run.projectId||value?.actor!==owner||value.workspace?.canWrite!==true||r?.actor!==owner||r.operationId!==args.operationId||r.estimateSha256!==args.estimateSha256)throw new HttpError(403,'upscale_estimate_owner_mismatch','超分估价不属于本人当前项目');
  const original=Object.fromEntries(['operationId','kind','actor','projectId','request','requestSha256','source','target','binding','quote','budgetPolicy','createdAt','expiresAt'].map(key=>[key,r[key]]));
  original.status='estimated';
  if(hashCanonicalJson(original)!==r.estimateSha256||!['estimated','approved'].includes(r.status)||value.revision!==args.expectedRevision||Date.parse(r.expiresAt)<=Date.now()||Date.parse(r.quote?.expiresAt)<=Date.now())throw new HttpError(409,'upscale_estimate_stale','超分估价或修订已变化，请核对原操作');
  if(args.currency!=='CNY'||r.quote.currency!=='CNY'||args.maximumCost!==r.quote.total||!Number.isFinite(args.maximumCost)||args.maximumCost<=0)throw new HttpError(422,'upscale_approval_amount_mismatch','超分批准金额和币种须与本人独立估价一致');
  return{expiresAt:r.expiresAt,costLimit:{currency:'CNY',maximum:args.maximumCost,quantity:1,batches:1,basis:'per_batch',estimateId:r.operationId,estimateSha256:r.estimateSha256,sourceReference:r.quote.sourceReference}};
}

export async function inspectProjectImageIntent({owner,role,run,toolName,argumentsValue:args,toolClient,signal}){
  if(!run.projectId||args.projectId!==run.projectId)throw new HttpError(403,'tool_project_scope_mismatch','项目生图工具必须绑定当前对话项目');
  const response=await toolClient.execute({owner,role,toolId:'mandrama.image.status',argumentsValue:{projectId:run.projectId,estimateId:args.estimateId},signal});
  const value=response?.result,e=value?.estimate;
  if(response?.ok!==true||value?.projectId!==run.projectId||value?.actor!==owner||value?.workspace?.canWrite!==true)throw new HttpError(403,'image_project_denied','无法确认当前账号的项目生图权限');
  if(!e||e.actor!==owner||e.id!==args.estimateId||e.sha256!==args.estimateSha256)throw new HttpError(403,'image_estimate_owner_mismatch','生图估价不属于当前账号或已不匹配');
  const {sha256,...snapshot}=e;
  if(hashCanonicalJson(snapshot)!==sha256||hashCanonicalJson(e.request)!==hashCanonicalJson(args.request)||e.quote?.currency!==args.currency||!['CNY','USD','platform-credit'].includes(args.currency))throw new HttpError(409,'image_estimate_changed','生图参数、报价或币种与当前估价不一致');
  const source=value.compliance;
  if(!e.compliance||source?.id!==e.compliance.id||source.stale||source.currentCheck?.decision==='deny'||source.currentCheck?.inputSha256!==e.compliance.check?.inputSha256||source.currentCheck?.decision!=='allow'&&source.state!=='approved')throw new HttpError(409,'image_source_review_required','本次来源尚未通过当前检查。请在原生项目“生图与记录”中核对后，再确认原费用。',{checkId:e.compliance?.id||null,findings:source?.currentCheck?.findings||[]});
  if(value.revision!==args.expectedRevision||!(Date.parse(e.expiresAt)>Date.now())||!(Date.parse(e.quote.expiresAt)>Date.now()))throw new HttpError(409,'image_estimate_stale','生图估价或项目修订已过期，请重新读取并确认');
  let quantity=e.request.count,maximum=e.quote.total;
  if(toolName==='mandrama.image.resume'){
    const confirmation=value.confirmations?.find(c=>c.id===args.confirmationId&&c.actor===owner&&c.estimateId===e.id);
    const pending=(value.attempts||[]).filter(a=>a.confirmationId===args.confirmationId&&a.status==='not_submitted').map(a=>a.id).sort();
    if(!confirmation||!pending.length||JSON.stringify(pending)!==JSON.stringify([...args.attemptIds].sort()))throw new HttpError(409,'image_resume_set_changed','尚未提交的图片集合已变化，请重新批准');
    quantity=pending.length;maximum=Math.round(e.quote.total*1e6/e.request.count)*quantity/1e6;
  }
  if(args.maximumCost!==maximum||!Number.isFinite(maximum)||maximum<=0)throw new HttpError(422,'image_approval_amount_mismatch','批准金额必须与主站当前估价精确一致');
  return {expiresAt:new Date(Math.min(Date.parse(e.expiresAt),Date.parse(e.quote.expiresAt))).toISOString(),
    costLimit:{currency:e.quote.currency,maximum,quantity,batches:1,basis:'per_batch',estimateId:e.id,estimateSha256:e.sha256,sourceReference:e.quote.sourceReference}};
}

export async function inspectMcpTool({ owner, role, run, argumentsValue, toolClient, core, signal }) {
  if (!core) throw new HttpError(503, "agent_core_disabled", "MCP 调用核心未启用");
  if (!run.projectId || run.projectId !== argumentsValue.projectId) {
    throw new HttpError(403, "tool_project_scope_mismatch", "MCP 工具必须绑定当前项目");
  }
  // The main site's authoritative owner check cannot be replaced with a supplied project ID.
  const project = await toolClient.execute({ owner, role, toolId: "mandrama.get", argumentsValue: { id: run.projectId }, signal });
  const workspace=project?.result?.project?.workspace;
  if (project?.ok !== true || project?.result?.project?.id!==run.projectId || !workspace) throw new HttpError(403, "mcp_project_denied", "无法确认项目访问权限");
  const listed = await core.request("/v2/mcp/list", { owner, role, payload: {}, signal });
  let records=(listed.records||[]).map(r=>({...r,scope:'private'}));
  if(workspace.kind==='team'){
    const shared=await core.request('/v2/mcp/list',{owner,role,payload:{workspace:{projectId:run.projectId}},signal});
    records.push(...(shared.records||[]).map(r=>({...r,scope:'team'})));
  }
  if (argumentsValue.serverId == null) return records;
  const server = records.find(record => record.id === argumentsValue.serverId);
  if (!server) throw new HttpError(404, "mcp_connection_not_found", "找不到此连接");
  if(server.scope==='team'&&!['owner','admin','editor'].includes(workspace.role))throw new HttpError(403,'connector_workspace_role_denied','当前团队角色不能执行工具');
  if (!server.enabled || !server.catalogValid || server.revision !== argumentsValue.expectedRevision || server.catalogSha256 !== argumentsValue.catalogSha256) {
    throw new HttpError(409, "mcp_catalog_stale", "连接未启用、版本或工具目录已变化");
  }
  if (server.billingMode !== "non_metered" || !server.billingEvidence) throw new HttpError(409, "mcp_pricing_unverified", "连接计费方式尚未确认，禁止执行");
  const tool = server.tools?.find(record => record.name === argumentsValue.toolName);
  if (!tool) throw new HttpError(403, "mcp_tool_denied", "工具不在核验后的允许目录中");
  return { name: server.name, destination: server.baseUrl, revision: server.revision, catalogSha256: server.catalogSha256,
    billingMode: server.billingMode, billingEvidence: server.billingEvidence, tool, scope:server.scope,
    ...(server.scope==='team'?{workspace:{projectId:run.projectId}}:{}) };
}

export async function executeMcpTool({ owner, role, run, step, tool, toolClient, core, argumentsSha256, isApproved, idempotencyKey, signal }) {
  const info = await inspectMcpTool({ owner, role, run, argumentsValue: step.arguments, toolClient, core, signal });
  if (tool.name === "mcp.list") {
    return { ok: true, toolId: tool.name, toolVersion: tool.version, result: { projectId: run.projectId, records: info.map(({ vaultSecretKey, ...record }) => record) } };
  }
  if (tool.name !== "mcp.call" || !isApproved) throw new HttpError(409, "mcp_approval_required", "MCP 调用需要匹配参数的审批");
  const value = await core.request("/v2/mcp/call", { owner, role, signal, payload: {
    arguments: step.arguments, argumentsCanonical: canonicalJson(step.arguments),
    approval: { decision: "approve", toolId: "mcp.call", argumentsSha256 },
    runId: run.id, stepId: step.id, idempotencyKey, ...(info.workspace?{workspace:info.workspace}:{})
  } });
  const receipt = value.receipt;
  if (!receipt || receipt.status !== "succeeded") {
    const error = new HttpError(409, receipt?.status === "unknown" ? "mcp_result_unknown" : receipt?.code || "mcp_call_failed",
      receipt?.status === "unknown" ? "MCP 调用结果未知，已阻止自动重复执行；请查看原收据。" : receipt?.status === "input_required" ? "MCP 工具需要额外输入，原收据已保留。" : "MCP 工具未成功完成，请查看原收据。", { receipt });
    error.retryable = false;
    throw error;
  }
  return { ok: true, toolId: tool.name, toolVersion: tool.version, result: receipt };
}
