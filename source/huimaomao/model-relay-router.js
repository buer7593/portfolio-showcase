import { assertBanana21ImageConnection, selectModelRelayModel } from './model-relay-protocols.js';
import { GEMINI_OFFICIAL_BANANA_21_ALIAS, modelRelayImageRouteMatches } from './public/model-relay-route-definitions.js';
import { isGptImage26, gptImage26Payload } from './public/generation-submit-state.js';
import { createHash, randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from './sqlite.js';

const BILLING_ORIGIN='https://api.apimart.ai';
const billingFailure=(statusCode,message)=>Object.assign(new Error(message),{statusCode,code:'MODEL_RELAY_BILLING_REJECTED',expose:true});
const financialNumber=value=>typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<=Number.MAX_SAFE_INTEGER;
const nonnegative=value=>financialNumber(value)&&value>=0;
const plain=value=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const billingDigest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function validateBillingQuery(query,at=Date.now()){
  if(!plain(query)||Object.keys(query).some(key=>!['providerRevision','model','start','end'].includes(key))||!Number.isSafeInteger(query.providerRevision)||query.providerRevision<1||typeof query.model!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(query.model))throw billingFailure(422,'请选择当前应用修订和一个有效模型');
  const iso=value=>typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)&&Number.isFinite(Date.parse(value));
  if(!iso(query.start)||!iso(query.end)||Date.parse(query.start)>=Date.parse(query.end)||Date.parse(query.end)-Date.parse(query.start)>31*86400000||Date.parse(query.end)>at+60000)throw billingFailure(422,'计费用量范围须为有效 UTC 时间，最长 31 天，结束时间不能在未来');
  return {...query};
}

/** Fixed, read-only official endpoints. Raw upstream bodies and credentials never
 * enter returned reports or the cache. Public prices are never account quotes. */
export async function readApiMartBilling(connection,query,{fetch:fetchImpl=globalThis.fetch,now=()=>Date.now()}={}){
  query=validateBillingQuery(query,now());
  let base;try{base=new URL(connection?.baseUrl);}catch{throw billingFailure(409,'该接入点不是已登记的 ApiMart 官方地址');}
  if(connection?.providerId!=='apimart'||base.origin!==BILLING_ORIGIN||base.username||base.password||base.search||base.hash||!['','/','/v1','/v1/'].includes(base.pathname))throw billingFailure(409,'计费查询只允许 ApiMart 官方 HTTPS 地址');
  if(connection.providerRevision!==query.providerRevision)throw billingFailure(409,'应用修订已变化，请刷新接入点后查询');
  const configured=(connection.models||[]).some(m=>m.upstreamModel===query.model&&m.enabled!==false&&m.available!==false);
  if(!configured)throw billingFailure(422,'只能查询此应用修订中已配置的模型');
  const key=typeof connection.apiKey==='string'?connection.apiKey.trim().replace(/^Bearer\s+/i,''):'';
  if(!key||/[\u0000-\u0020\u007f]/.test(key))throw billingFailure(503,'该应用修订未配置有效的调用密钥');
  const binding={providerId:connection.providerId,providerRevision:connection.providerRevision,connectionId:connection.connectionId||connection.id,model:query.model};
  async function get(path,authenticated){
    const began=performance.now(),signal=AbortSignal.timeout(30000);
    try{
      const response=await fetchImpl(BILLING_ORIGIN+path,{method:'GET',redirect:'error',signal,headers:{Accept:'application/json',...(authenticated?{Authorization:'Bearer '+key}:{})}});
      if(!response.ok)return {ok:false,httpStatus:response.status,code:response.status===401||response.status===403?'ACCOUNT_AUTH_REJECTED':'BILLING_UPSTREAM_REJECTED'};
      if(Number(response.headers.get('content-length'))>512*1024)throw Error('size');
      const chunks=[];let bytes=0;for await(const part of response.body){bytes+=part.length;if(bytes>512*1024){await response.body.cancel?.().catch(()=>{});throw Error('size');}chunks.push(Buffer.from(part));}
      const raw=Buffer.concat(chunks),body=JSON.parse(raw.toString('utf8'));
      if(!plain(body)||body.success!==true)return {ok:false,httpStatus:response.status,code:'BILLING_RESPONSE_UNCONFIRMED'};
      return {ok:true,httpStatus:response.status,body,responseSha256:createHash('sha256').update(raw).digest('hex'),upstreamCache:response.headers.get('x-usage-cache')==='hit'?'hit':'unconfirmed'};
    }catch(error){
      const code=error?.cause?.code||error?.code;
      const failureKind=signal.aborted||error?.name==='TimeoutError'||['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(code)?'timeout'
        :error?.name==='AbortError'?'cancelled':error?.name==='SyntaxError'?'invalid-json'
        :['ECONNREFUSED','ECONNRESET','ENOTFOUND','EAI_AGAIN','ENETUNREACH'].includes(code)?'transport':'read';
      return {ok:false,code:'BILLING_READ_FAILED',failureKind,elapsedMs:Math.min(60000,Math.max(0,Math.round(performance.now()-began)))};
    }
  }
  const usageParams=new URLSearchParams({start:query.start,end:query.end,model:query.model,scope:'key',group_by:'model'});
  const rows=await Promise.all([get('/v1/balance',true),get('/v1/user/balance',true),get('/v1/usage?'+usageParams,true),get('/api/pricing/model?'+new URLSearchParams({model:query.model}),false)]);
  const evidence=(row,authenticated)=>({available:row.ok,authenticated,httpStatus:row.httpStatus||null,...(row.code?{code:row.code}:{}),...(row.failureKind?{failureKind:row.failureKind,elapsedMs:row.elapsedMs}:{}),...(row.responseSha256?{responseSha256:row.responseSha256}:{})});
  function balance(row){
    const output=evidence(row,true),body=row.body;
    if(!row.ok)return output;
    if(!['used_balance','used_credits'].every(k=>nonnegative(body[k]))||!['remain_balance','remain_credits'].every(k=>nonnegative(body[k])||(body.unlimited_quota===true&&body[k]===-1)))return {...output,available:false,code:'BALANCE_SCHEMA_UNCONFIRMED'};
    return {...output,remainingBalance:body.remain_balance,usedBalance:body.used_balance,remainingCredits:body.remain_credits,usedCredits:body.used_credits,unlimited:body.unlimited_quota===true,balanceCurrency:['USD','CNY'].includes(body.currency)?body.currency:'unverified',creditUnit:'platform-credit'};
  }
  function usage(row){
    const output=evidence(row,true),body=row.body?.data,total=body?.total;
    if(!row.ok)return output;
    if(!plain(total)||!nonnegative(total.amount_usd)||!nonnegative(total.credits)||!Number.isSafeInteger(total.requests)||total.requests<0)return {...output,available:false,code:'USAGE_SCHEMA_UNCONFIRMED'};
    if(body.scope!=='key'||body.group_by!=='model'||body.start!==Math.floor(Date.parse(query.start)/1000)||body.end!==Math.floor(Date.parse(query.end)/1000)||!Array.isArray(body.items)||body.items.some(row=>typeof row?.model!=='string'||row.model.toLowerCase()!==query.model.toLowerCase())||(total.requests>0&&!body.items.length))return {...output,available:false,code:'USAGE_SCOPE_UNCONFIRMED'};
    return {...output,scope:'key',model:query.model,start:query.start,end:query.end,total:{amount:total.amount_usd,currency:'USD',credits:total.credits,requests:total.requests},upstreamCache:row.upstreamCache,cacheSeconds:60,recentMinuteMayBeIncomplete:true,perOperationChargeVerified:false};
  }
  function price(row){
    const output={...evidence(row,false),source:'official-public-pricing',accountQuoteVerified:false},data=row.body?.data;
    if(!row.ok)return output;
    if(!plain(data))return {...output,available:false,code:'PUBLIC_PRICE_SCHEMA_UNCONFIRMED'};
    const numbers=(value,keys)=>plain(value)?Object.fromEntries(Object.entries(value).filter(([k,v])=>keys.includes(k)&&nonnegative(v))):{};
    const resolutions=['480P','720P','1080P','1K','2K','4K'];
    const billingType=['per_second','per_request','per_token','per_image','token','tokens'].includes(data.billing_type)?data.billing_type:'unverified';
    const token=plain(data.pricing)?data.pricing:null;
    return {...output,billingType,quotaType:Number.isSafeInteger(data.quota_type)?data.quota_type:null,defaultGroupRatio:nonnegative(data.membership?.group_ratio)?data.membership.group_ratio:null,
      resolutionListPrices:numbers(data.resolution_prices,resolutions),resolutionDisplayPrices:numbers(data.resolution_paid_prices,resolutions),
      ...(token?{tokenRates:numbers(token.effective_rates,['input','output','cached_input','cache_write','explicit_cached_input']),tokenRateUnit:token.unit==='usd_per_million_tokens'?token.unit:'unverified'}:{}),
      accountMembershipVerified:false,currency:'unverified'};
  }
  const report={binding,bindingSha256:billingDigest(binding),capturedAt:new Date(now()).toISOString(),tokenBalance:balance(rows[0]),accountBalance:balance(rows[1]),usage:usage(rows[2]),publicPrice:price(rows[3]),accountQuoteVerified:false,paidRequests:0};
  report.allReadsAvailable=[report.tokenBalance,report.accountBalance,report.usage,report.publicPrice].every(row=>row.available);return report;
}

export function createBillingReadCache({now=()=>Date.now(),ttlMs=60000,maxEntries=100}={}){
  const entries=new Map();
  return async(key,read)=>{
    const at=now(),prior=entries.get(key);if(prior&&prior.expiresAt>at)return {...structuredClone(await prior.promise),cache:{hit:true,expiresAt:new Date(prior.expiresAt).toISOString()}};
    for(const [id,row] of entries)if(row.expiresAt<=at)entries.delete(id);
    if(entries.size>=maxEntries)entries.delete(entries.keys().next().value);
    const entry={expiresAt:at+ttlMs,promise:Promise.resolve().then(read)};entries.set(key,entry);
    try{return {...structuredClone(await entry.promise),cache:{hit:false,expiresAt:new Date(entry.expiresAt).toISOString()}};}catch(error){if(entries.get(key)===entry)entries.delete(key);throw error;}
  };
}
const IMAGE_MODEL_ALIASES = new Map([
  ["nano-banana-pro", "nano_banana_pro"],
  ["nano-banana-pro-4k-vip", "nano_banana_pro"],
  ["nano-banana-2", "nano_banana_2"],
  ["nano-banana-2-4k-cl", "nano_banana_2"],
  ["gemini-nano-banana-2.1", "nano_banana_2"],
  ["gemini-nano-banana-2.1-ext", "nano_banana_2"],
  [GEMINI_OFFICIAL_BANANA_21_ALIAS, "nano_banana_2"],
  ["gpt-image-2", "gpt_image_2"],
  ["gpt-image-2-vip", "gpt_image_2"],
  ["gpt-image-2.6-sunburst", "gpt_image_26_sunburst"],
  ["gpt-image-2.6-flare", "gpt_image_26_flare"]
]);

export function imageRouteId(model) {
  return IMAGE_MODEL_ALIASES.get(String(model || '').trim().toLowerCase());
}

export function createModelRelayRouter({ store, adapters = {}, legacyImageRouter = null, logger = console, callLogger = null } = {}) {
  if (!store) throw new TypeError("model relay store is required");

  async function resolve(routeId) {
    return store.resolveRoute(routeId);
  }

  function maskImageBinding(connection){
    const legacy = connection.routeId === 'gpt_image_2' && ['laozhang', 'openai'].includes(connection.compatibilityMode);
    const current = ['gpt_image_26_sunburst', 'gpt_image_26_flare'].includes(connection.routeId) && connection.compatibilityMode === 'openai';
    if (!legacy && !current) throw relayError('MODEL_RELAY_MASK_UNSUPPORTED','当前图片通道未接通透明PNG遮罩编辑，未提交；不会自动切换供应商',503);
    selectModelRelayModel(connection,'image_edit',connection.model);
    return {...publicImageBinding(connection),operation:'image_mask_edit',maskProtocol:'alpha-png-v1'};
  }
  async function resolveImage(model,{maskEdit=false}={}) {
    const routeId = imageRouteId(model);
    if (!routeId) throw relayError('MODEL_RELAY_IMAGE_UNSUPPORTED', '当前图片模型不支持中转路由', 400);
    const connection=await resolve(routeId);
    if (isGptImage26(model) && connection.model !== model) throw relayError('MODEL_RELAY_MODEL_BINDING_MISMATCH', '所选模型与上游绑定不一致', 409);
    return maskEdit?maskImageBinding(connection):publicImageBinding(connection);
  }

  async function generateImage(payload, { actor = "system", expectedBinding = null } = {}) {
    payload = gptImage26Payload(payload);
    const requestedModel = String(payload?.model || "").trim().toLowerCase();
    const routeId = IMAGE_MODEL_ALIASES.get(requestedModel);
    if (!routeId) throw relayError("MODEL_RELAY_IMAGE_UNSUPPORTED", "当前图片模型不支持中转路由", 400);
    const connection = await resolve(routeId);
    if (isGptImage26(requestedModel) && connection.model !== requestedModel) {
      throw relayError('MODEL_RELAY_MODEL_BINDING_MISMATCH', '所选 GPT Image 2.6 模型与上游绑定不一致，未提交', 409);
    }
    const masked=payload.editMode==='mask';
    if (Array.isArray(payload.images) && payload.images.length && connection.models) {
      selectModelRelayModel(connection, "image_edit", connection.model);
    }
    if(payload.maskImage&&!masked||masked&&(!payload.maskImage||!Array.isArray(payload.images)||payload.images.length!==1))throw relayError('MODEL_RELAY_MASK_INPUT_INVALID','遮罩编辑必须同时提供一张原图及PNG遮罩',422);
    const binding=masked?maskImageBinding(connection):publicImageBinding(connection);
    if (expectedBinding && JSON.stringify(binding) !== JSON.stringify(expectedBinding)) {
      throw relayError('MODEL_RELAY_IMAGE_BINDING_CHANGED', '生图供应商或路由修订已变化，请重新估价', 409);
    }
    // Logical UI aliases select a route; the applied route owns the upstream model.
    assertBanana21ImageConnection(connection, connection.model);
    if (!modelRelayImageRouteMatches(connection, routeId, connection.model)) {
      throw relayError("MODEL_RELAY_MODEL_BINDING_MISMATCH", "所选模型与生图用途不匹配", 409);
    }
    const adapter = adapters[connection.compatibilityMode];
    if (!adapter?.generate) throw relayError("MODEL_RELAY_ADAPTER_UNAVAILABLE", "当前连接的兼容模式不可用", 503);
    try {
      const perform = () => adapter.generate({
        payload,
        connection,
        logicalModel: routeId,
        providerModel: connection.model
      });
      const result = await (callLogger ? callLogger.call(connection,{phase:"submit",operation:masked?"image_edit":"image_generation"},perform) : perform());
      const taskId = String(result?.data?.id || result?.id || "").trim();
    if (taskId) await store.bindTask(taskId, routeId, {
      actor,
      model: connection.model,
      ...(expectedBinding ? { binding: publicImageBinding(connection) } : {})
    });
      return {
        ...result,
        relay: {
          providerId: connection.providerId,
          providerRevision: connection.providerRevision,
          connectionId: connection.connectionId,
          routeId,
          routeRevision: connection.routeRevision
        }
      };
    } catch (error) {
      logger?.warn?.(JSON.stringify({
        event: "model_relay_request_failed",
        routeId,
        providerId: connection.providerId,
        connectionId: connection.connectionId,
        reason: sanitizeCode(error?.code),
        ...modelRelayFailureDetails(error),
        automaticFallback: false
      }));
      throw error;
    }
  }

  async function getTaskResult(taskId) {
    const binding = await store.getTaskBinding(taskId);
    if (!binding) {
      if (legacyImageRouter?.result) return legacyImageRouter.result(taskId);
      throw relayError("MODEL_RELAY_BINDING_MISSING", "未找到该任务的连接绑定", 404);
    }
    const connection = await store.resolveConnectionRevision?.(
      binding.providerId,
      binding.providerRevision,
      binding.connectionId
    );
    if (!connection) throw relayError("MODEL_RELAY_BOUND_CONNECTION_MISSING", "任务绑定的连接修订不存在", 503);
    const model=binding.model || connection.modelMap?.[binding.routeId];
    const selected=model?selectModelRelayModel(connection,'image_generation',model):null;
    const pinned=selected?{...connection,baseUrl:selected.baseUrl,compatibilityMode:selected.compatibilityMode,model}:connection;
    const adapter = adapters[pinned.compatibilityMode];
    if (!adapter?.result) throw relayError("MODEL_RELAY_RESULT_UNSUPPORTED", "该连接不支持异步结果查询", 409);
    const perform = () => adapter.result({ taskId, binding, connection:pinned, logicalModel: binding.routeId });
    return callLogger ? callLogger.call({...pinned,model,routeId:binding.routeId},{phase:"poll",taskId,operation:"image_generation"},perform) : perform();
  }

  return Object.freeze({ resolve, resolveImage, generateImage, getTaskResult });
}

export function publicImageBinding(connection) {
  return Object.fromEntries(['routeId','routeRevision','providerId','providerRevision','connectionId','compatibilityMode','model'].map(key=>[key,connection[key]]));
}

function sanitizeCode(value) {
  const code = String(value || "MODEL_RELAY_UPSTREAM_FAILED").replace(/[^A-Z0-9_]/gi, "").slice(0, 80);
  return code || "MODEL_RELAY_UPSTREAM_FAILED";
}

function relayError(code, message, statusCode) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  error.expose = true;
  return error;
}

export function modelRelayFailureDetails(error) {
  const causes = [{ code: error?.networkCode }, error, error?.cause, ...(Array.isArray(error?.cause?.errors) ? error.cause.errors : [])];
  const safe = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "DEPTH_ZERO_SELF_SIGNED_CERT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET", "ERR_HTTP2_STREAM_ERROR", "ERR_HTTP2_ERROR"]);
  const causeCode = causes.map(c => String(c?.code || "").toUpperCase()).find(c => safe.has(c)) || "";
  let code = "UPSTREAM_REQUEST_FAILED", message = "上游请求失败，请查看接入点配置和调用记录";
  if (/TIMEOUT|ETIMEDOUT/.test(causeCode) || error?.name === "AbortError") { code = "NETWORK_TIMEOUT"; message = "上游请求超时，请检查接入点连通性"; }
  else if (/ENOTFOUND|EAI_AGAIN/.test(causeCode)) { code = "NETWORK_DNS_FAILED"; message = "上游域名解析失败，请检查接入地址或 DNS"; }
  else if (/CERT|SIGNATURE/.test(causeCode)) { code = "NETWORK_TLS_FAILED"; message = "上游 TLS 证书校验失败，请检查接入地址和证书"; }
  else if (causeCode) { code = "NETWORK_CONNECTION_FAILED"; message = "上游连接或响应读取失败，请检查网络及接入点"; }
  else if ([401, 403].includes(Number(error?.statusCode))) { code = "AUTH_UPSTREAM_FAILED"; message = "上游鉴权失败，请核对密钥和账号权限"; }
  else if (Number(error?.statusCode) === 429) { code = "RATE_LIMIT_UPSTREAM"; message = "上游限流，请稍后重试或调整并发"; }
  const stage = ["reference_upload", "image_submit", "task_poll", "model_discovery"].includes(error?.upstreamStage)
    ? error.upstreamStage : "upstream_request";
  return { code, causeCode, message, stage };
}

export const modelRelayCallContext = new AsyncLocalStorage();
export const createModelRelayCallLogger = (() => {
const classifiedRelayFailures = new Set([
  'INVALID_RESPONSE', 'NETWORK_TIMEOUT', 'UPSTREAM_BILLING_REQUIRED', 'UPSTREAM_FREE_TIER_QUOTA',
  'UPSTREAM_RATE_LIMIT', 'UPSTREAM_QUOTA_EXHAUSTED', 'UPSTREAM_NO_RESPONSE', 'UPSTREAM_RESPONSE_READ_FAILED',
  'UPSTREAM_RESPONSE_TOO_LARGE', 'UPSTREAM_SAFETY_BLOCK', 'UPSTREAM_NO_IMAGE'
]);
const safeTask=value=>/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(String(value||''))?String(value):'';
function failureCode(error,status){
  const reason = error?.relayFailureCode;
  if (classifiedRelayFailures.has(reason) && reason !== 'UPSTREAM_NO_RESPONSE') return reason;
  const { causeCode } = modelRelayFailureDetails(error);
  const code=String(causeCode||error?.networkCode||error?.cause?.code||error?.code||'');
  if(/TIMEOUT|ETIMEDOUT/.test(code)||['AbortError','TimeoutError'].includes(error?.name))return 'NETWORK_TIMEOUT';
  if(/ENOTFOUND|EAI_AGAIN/.test(code))return 'NETWORK_DNS';
  if(/CERT|TLS|SIGNATURE/.test(code))return 'NETWORK_TLS';
    if(/ECONN|ENET|EHOST|UND_ERR|ERR_HTTP2/.test(code))return 'NETWORK_CONNECTION';
  if(reason==='UPSTREAM_NO_RESPONSE')return reason;
  if(status>=400&&status<=599)return 'UPSTREAM_HTTP_'+status;
  return 'UPSTREAM_FAILED';
}
function resultState(result,phase){
  const status=String(result?.status||result?.data?.status||'').toLowerCase();
  const httpStatus=Number(result?.upstream?.status)||null;
  const failed=(httpStatus>=400)||['failed','failure','error','cancelled','canceled'].includes(status)||Boolean(result?.data?.error);
  const taskId=safeTask(result?.operationTaskId||result?.taskId||result?.data?.id||result?.id);
  const taskState=failed?'failed':['succeeded','success','completed','done'].includes(status)?'succeeded':['running','processing','pending','queued','submitted'].includes(status)?(phase==='submit'?'accepted':'running'):phase==='submit'&&taskId?'accepted':phase==='poll'?'unknown':'succeeded';
  return {outcome:failed?'failure':'success',taskState,taskId,httpStatus,errorCode:failed?((httpStatus||0)<400&&['failed','failure','error','cancelled','canceled'].includes(status)?'UPSTREAM_TASK_FAILED':failureCode(null,httpStatus)):''};
}
function createModelRelayCallLogger({store,context=modelRelayCallContext,now=()=>performance.now(),warn=()=>{}}){
  const warning=requestId=>{try{warn({event:'model_relay_call_log_write_failed',requestId});}catch{}};
  return {
    async call(binding,options,operation){
      const requestId=options?.requestId||context.getStore()?.requestId||randomUUID(),phase=options?.phase||'invoke',began=now();let id;
      try{id=store.begin({requestId,providerId:binding?.providerId,providerName:binding?.providerName||binding?.providerId,connectionId:binding?.connectionId||binding?.id,connectionName:binding?.connectionName||binding?.displayName,model:binding?.model,routeId:binding?.routeId,operation:options?.operation||binding?.operation||binding?.routeId,phase,taskId:safeTask(options?.taskId)});}catch{warning(requestId);}
      const finish=result=>{if(id!==undefined)try{store.finish(id,{...result,durationMs:now()-began});}catch{warning(requestId);}};
      try{const result=await operation();finish(resultState(result,phase));return result;}
      catch (error) {
        const status = error?.upstreamHttpStatus !== undefined
          ? error.upstreamHttpStatus
          : Number(error?.statusCode || error?.status) || null;
        const errorCode = failureCode(error, status);
        const uncertain = error?.submissionUncertain || error?.resultUncertain || errorCode.startsWith('NETWORK_');
        finish({ outcome:'failure', taskState:uncertain?'unknown':'failed', httpStatus:status, errorCode });
        throw error;
      }
    }
  };
}

return createModelRelayCallLogger;
})();

// Invocation persistence is separate from monitor runs and configuration audit.
export const createModelRelayCallLogStore = (() => {

const invalid=message=>Object.assign(new Error(message),{statusCode:422,code:'RELAY_CALL_LOG_QUERY_INVALID',expose:true});
const text=(value,max=160)=>String(value??'').trim().slice(0,max);
const fields=['providerId','providerName','connectionId','connectionName','model','routeId','requestId','operation','taskId'];
const publicRow=row=>({...row,httpStatus:row.httpStatus===null?null:Number(row.httpStatus),durationMs:Number(row.durationMs)});
function normalizedFilters(input={}) {
  const result={};
  for(const key of ['providerId','connectionId','model','requestId']){
    if(input[key]!==undefined&&String(input[key]).length>160)throw invalid(`${key} 过长`);
    result[key]=text(input[key]);
  }
  const view=text(input.view)||'changes';
  if(!['changes','requests'].includes(view))throw invalid('调用日志视图无效');
  result.view=result.requestId?'requests':view;
  result.outcome=text(input.outcome)||'all';
  if(!['all','pending','success','failure'].includes(result.outcome))throw invalid('调用结果筛选无效');
  for(const key of ['start','end']){
    const value=text(input[key]);
    if(value&&!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value))throw invalid('时间需为有效UTC时间');
    if(value&&!Number.isFinite(Date.parse(value)))throw invalid('时间无效');
    if(value&&new Date(value).toISOString().slice(0,10)!==value.slice(0,10))throw invalid('日期无效');
    result[key]=value?new Date(value).toISOString():'';
  }
  if(result.start&&result.end&&result.start>=result.end)throw invalid('开始时间必须早于结束时间');
  return result;
}

/** Dedicated invocation metadata. Prompts, headers, credentials and response bodies
 * are deliberately absent from the schema; configuration audit uses another table. */
function createModelRelayCallLogStore({dbPath,database=null,now=()=>new Date(),idFactory=randomUUID}={}) {
  let db=database;const owns=!database;
  const ready=()=>{if(!db)throw Error('Call log store is not initialized');return db;};
  return {
    async initialize(){
      if(!db){if(!dbPath)throw Error('Call log dbPath required');if(dbPath!==':memory:')await mkdir(path.dirname(path.resolve(dbPath)),{recursive:true});db=new DatabaseSync(dbPath);}
      db.exec(`CREATE TABLE IF NOT EXISTS model_relay_call_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, callId TEXT NOT NULL UNIQUE,
        requestId TEXT NOT NULL, providerId TEXT NOT NULL, providerName TEXT NOT NULL,
        connectionId TEXT NOT NULL, connectionName TEXT NOT NULL, model TEXT NOT NULL,
        routeId TEXT NOT NULL, operation TEXT NOT NULL, phase TEXT NOT NULL,
        startedAt TEXT NOT NULL, finishedAt TEXT, durationMs INTEGER NOT NULL DEFAULT 0,
        outcome TEXT NOT NULL CHECK(outcome IN ('pending','success','failure')),
        taskState TEXT NOT NULL, taskId TEXT NOT NULL DEFAULT '', httpStatus INTEGER, errorCode TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_relay_calls_request ON model_relay_call_logs(requestId,id DESC);
      CREATE INDEX IF NOT EXISTS idx_relay_calls_provider_model ON model_relay_call_logs(providerId,model,id DESC);
      CREATE INDEX IF NOT EXISTS idx_relay_calls_started ON model_relay_call_logs(startedAt,id DESC);
      CREATE INDEX IF NOT EXISTS idx_relay_calls_poll_task ON model_relay_call_logs(providerId,connectionId,model,routeId,operation,taskId,id DESC) WHERE phase='poll' AND taskId<>'';`);
    },
    begin(input={}){
      const row=Object.fromEntries(fields.map(key=>[key,text(input[key])]));
      if(!row.requestId)row.requestId=idFactory();
      const phase=['invoke','submit','poll'].includes(input.phase)?input.phase:'invoke';
      const result=ready().prepare(`INSERT INTO model_relay_call_logs
        (callId,requestId,providerId,providerName,connectionId,connectionName,model,routeId,operation,phase,startedAt,outcome,taskState,taskId)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,'pending','pending',?)`).run(idFactory(),row.requestId,row.providerId,row.providerName,row.connectionId,row.connectionName,row.model,row.routeId,row.operation,phase,now().toISOString(),row.taskId);
      return Number(result.lastInsertRowid);
    },
    finish(id,input={}){
      if(!['success','failure'].includes(input.outcome))throw Error('Invalid call outcome');
      const taskState=['accepted','succeeded','failed','running','unknown'].includes(input.taskState)?input.taskState:'unknown';
      const errorCode=/^(?:UPSTREAM_HTTP_\d{3}|NETWORK_(?:TIMEOUT|DNS|TLS|CONNECTION)|INVALID_RESPONSE|UPSTREAM_(?:FAILED|TASK_FAILED|BILLING_REQUIRED|FREE_TIER_QUOTA|RATE_LIMIT|QUOTA_EXHAUSTED|NO_RESPONSE|RESPONSE_READ_FAILED|RESPONSE_TOO_LARGE|SAFETY_BLOCK|NO_IMAGE)|LOG_WRITE_FAILED)$/.test(input.errorCode||'')?input.errorCode:'';
      ready().prepare(`UPDATE model_relay_call_logs SET finishedAt=?,durationMs=?,outcome=?,taskState=?,taskId=CASE WHEN ?='' THEN taskId ELSE ? END,httpStatus=?,errorCode=? WHERE id=? AND outcome='pending'`)
        .run(now().toISOString(),Math.max(0,Math.round(Number(input.durationMs)||0)),input.outcome,taskState,text(input.taskId),text(input.taskId),Number.isInteger(input.httpStatus)&&input.httpStatus>=100&&input.httpStatus<=599?input.httpStatus:null,errorCode,id);
    },
    list(input={}){
      const filters=normalizedFilters(input),limit=input.limit===undefined?50:Number(input.limit);
      if(!Number.isInteger(limit)||limit<1||limit>100)throw invalid('每页条数需在1至100之间');
      const fingerprint=createHash('sha256').update(JSON.stringify(filters)).digest('hex');let cursorId=null;
      if(input.cursor){try{if(String(input.cursor).length>512)throw Error();const c=JSON.parse(Buffer.from(String(input.cursor),'base64url'));if(!Number.isSafeInteger(c.id)||c.id<1||c.fingerprint!==fingerprint)throw Error();cursorId=c.id;}catch{throw invalid('分页游标与当前筛选不匹配，请重新查询');}}
      const where=[],values=[];
      // Compare against the preceding poll before applying user filters or pagination.
      // Keep the raw request audit intact; unknown task IDs are never coalesced.
      if(filters.view==='changes')where.push(`NOT (current.phase='poll' AND current.taskId<>'' AND EXISTS (
        SELECT 1 FROM model_relay_call_logs previous WHERE previous.id=(
          SELECT prior.id FROM model_relay_call_logs prior
          WHERE prior.phase='poll' AND prior.taskId<>'' AND prior.providerId=current.providerId
            AND prior.connectionId=current.connectionId AND prior.model=current.model
            AND prior.routeId=current.routeId AND prior.operation=current.operation AND prior.taskId=current.taskId
            AND prior.id<current.id ORDER BY prior.id DESC LIMIT 1
        ) AND previous.outcome=current.outcome AND previous.taskState=current.taskState
          AND previous.httpStatus IS current.httpStatus AND previous.errorCode=current.errorCode
      ))`);
      for(const key of ['providerId','connectionId','model','requestId'])if(filters[key]){where.push(`${key} = ?`);values.push(filters[key]);}
      if(filters.outcome!=='all'){where.push('outcome = ?');values.push(filters.outcome);}
      if(filters.start){where.push('startedAt >= ?');values.push(filters.start);}
      if(filters.end){where.push('startedAt < ?');values.push(filters.end);}
      const clause=where.length?' WHERE '+where.join(' AND '):'';
      const total=Number(ready().prepare('SELECT COUNT(*) AS total FROM model_relay_call_logs AS current'+clause).get(...values).total);
      const paged=[...where];if(cursorId!==null)paged.push('id < ?');
      const rows=ready().prepare('SELECT current.* FROM model_relay_call_logs AS current'+(paged.length?' WHERE '+paged.join(' AND '):'')+' ORDER BY id DESC LIMIT ?').all(...values,...(cursorId===null?[]:[cursorId]),limit+1);
      const items=rows.slice(0,limit).map(publicRow),nextCursor=rows.length>limit?Buffer.from(JSON.stringify({id:items.at(-1).id,fingerprint})).toString('base64url'):null;
      return {items,total,nextCursor,view:filters.view};
    },
    close(){if(owns)db?.close();db=null;}
  };
}

return createModelRelayCallLogStore;
})();
