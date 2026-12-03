import { resolveModelRelayDefault } from '../../public/model-relay-route-definitions.js';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {buildRelaySpeechRequest,executeRelayMediaOperation} from '../../model-relay-media-adapters.js';
import {selectModelRelayModel} from '../../model-relay-protocols.js';
import {sniffMediaMime} from '../../media-library-upload.js';
import {workflowHash} from './video-workflow.js';

const fail=(statusCode,message,code='PROJECT_SPEECH_PROVIDER')=>Object.assign(new Error(message),{statusCode,code,expose:true});
const hash=value=>createHash('sha256').update(value).digest('hex');
const ID=/^[A-Za-z0-9._:-]{1,160}$/;
const FORMATS=Object.freeze({mp3:'audio/mpeg',wav:'audio/wav',flac:'audio/flac',aac:'audio/aac',opus:'audio/ogg'});
const MAX_BYTES=25*1024*1024;
function context(value){
  if(!value||typeof value.owner!=='string'||!value.owner.trim()||value.owner.length>512||typeof value.actor!=='string'||!value.actor.trim()||value.actor.length>80||typeof value.projectId!=='string'||!ID.test(value.projectId))throw fail(422,'配音项目或实际账号无效');
  return {owner:value.owner,actor:value.actor,projectId:value.projectId};
}
function input(value){
  if(!value||Array.isArray(value)||Object.keys(value).some(k=>!['connectionId','model','text','voice','speed','format'].includes(k))||typeof value.connectionId!=='string'||!ID.test(value.connectionId)||typeof value.model!=='string'||!value.model||!Object.hasOwn(FORMATS,value.format)||typeof value.speed!=='number')throw fail(422,'配音需明确接入点、模型、文本、音色、语速与可解码格式');
  return structuredClone(value);
}
const fingerprint=(ctx,value)=>workflowHash({...ctx,binding:value.binding,input:value.input});

/** Project-scoped executor only. The host must supply live authorization and an
 * exact approval/quote/cumulative-budget gate. There is no default permission,
 * price, budget, provider fallback, HTTP route or automatic POST retry. */
export function createProjectSpeechProvider({relayStore,rootDir,authorize,approveExecution,inspectAudio,fetch,callLogger}={}){
  if(!rootDir||!path.isAbsolute(rootDir)||!relayStore)throw fail(500,'项目配音执行器配置无效');
  async function auth(ctx,write=false,paid=false){if(typeof authorize!=='function')throw fail(503,'项目配音权限检查尚未接通');await authorize({...ctx,write,paid});}
  const directory=(ctx,id)=>path.join(rootDir,hash(ctx.owner),hash(ctx.projectId),hash(id));
  function operation(id){if(typeof id!=='string'||!ID.test(id)||id.length<8)throw fail(422,'配音操作编号无效');return id;}
  const operationTaskId=(ctx,id)=>{const value=hash(ctx.owner+'\0'+ctx.projectId+'\0'+id);return 'media:'+`${value.slice(0,8)}-${value.slice(8,12)}-${value.slice(12,16)}-${value.slice(16,20)}-${value.slice(20,32)}`;};
  async function recordFor(ctx,id){
    let bytes;try{bytes=await readFile(path.join(directory(ctx,id),'request.json'));}catch(error){if(error.code==='ENOENT')return null;throw error;}
    let record;try{record=JSON.parse(bytes.toString('utf8'));}catch{throw fail(409,'配音原操作记录无法校验，请勿重新提交');}
    if(record.actor!==ctx.actor)throw fail(403,'只有原账号可读取或提交此配音操作');
    if(record.projectId!==ctx.projectId||record.operationId!==id||record.prepared?.actor!==ctx.actor||record.prepared.projectId!==ctx.projectId||record.prepared.sourceTextSha256!==hash(record.prepared.input?.text||'')||record.requestSha256!==record.prepared.requestSha256||record.requestSha256!==fingerprint(ctx,record.prepared)||record.operationTaskId!==operationTaskId(ctx,id))throw fail(409,'配音原操作绑定不一致，请勿重新提交');
    return record;
  }
  const publicRecord=(record,status,extra={})=>({status,projectId:record.projectId,actor:record.actor,operationId:record.operationId,operationTaskId:record.operationTaskId,requestSha256:record.requestSha256,binding:record.prepared.binding,sourceTextSha256:record.prepared.sourceTextSha256,...extra});
  async function capabilities(value){
    const ctx=context(value);await auth(ctx);const bundle=await relayStore.listBundle();
    const models=(bundle.providers||[]).filter(p=>p.appliedEnabled&&p.appliedRevision&&p.state!=='archived').flatMap(p=>(p.appliedConnections||[]).filter(c=>c.enabled&&c.apiKeyConfigured).flatMap(c=>(c.models||[]).filter(m=>m.modality==='audio'&&m.enabled&&m.available&&m.operations?.includes('speech_synthesis')).map(m=>({providerId:p.id,providerRevision:p.appliedRevision,connectionId:c.connectionId,model:m.upstreamModel,operation:'speech_synthesis',label:p.displayName+' / '+m.upstreamModel,formats:Object.keys(FORMATS)}))));
    return{models,...resolveModelRelayDefault(bundle.routes,'speech_synthesis',models)};
  }
  async function prepare(value,request){
    const ctx=context(value);await auth(ctx);const normalized=input(request);
    const matches=(await capabilities(ctx)).models.filter(m=>m.connectionId===normalized.connectionId&&m.model===normalized.model);
    if(matches.length!==1)throw fail(503,'所选配音接入点或模型没有唯一可用的已应用修订');
    const binding=Object.fromEntries(['providerId','providerRevision','connectionId','model','operation'].map(k=>[k,matches[0][k]])),connection=await relayStore.resolveConnectionRevision(binding.providerId,binding.providerRevision,binding.connectionId);
    if(!connection)throw fail(503,'配音接入修订不可用');
    buildRelaySpeechRequest(selectModelRelayModel(connection,'speech_synthesis',binding.model),{model:binding.model,input:normalized.text,voice:normalized.voice,speed:normalized.speed,response_format:normalized.format});
    const prepared={actor:ctx.actor,projectId:ctx.projectId,binding,input:normalized,sourceTextSha256:hash(normalized.text)};
    prepared.requestSha256=fingerprint(ctx,prepared);return prepared;
  }
  async function storedBytes(ctx,id,name){
    const file=path.join(directory(ctx,id),name);let info;try{info=await stat(file);}catch(error){if(error.code==='ENOENT')return null;throw error;}
    if(!info.isFile()||info.size<1||info.size>MAX_BYTES)throw fail(409,'配音已保存文件大小无效，原操作不得重投');
    return readFile(file);
  }
  async function saveFailure(ctx,id,error){
    try{await writeFile(path.join(directory(ctx,id),'failure.json'),JSON.stringify(error),{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;}
  }
  async function get(value,id){
    const ctx=context(value);operation(id);await auth(ctx);const record=await recordFor(ctx,id);if(!record)throw fail(404,'未找到原配音操作；不会因此重新提交');
    const failed=await readFile(path.join(directory(ctx,id),'failure.json'),'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
    if(failed)return publicRecord(record,'failed',{error:failed});
    const bytes=await storedBytes(ctx,id,'response.audio');
    const relay=await relayStore.getMediaOperation(record.operationTaskId);
    if(relay&&(relay.createdBy!==ctx.actor||['providerId','providerRevision','connectionId','model','operation'].some(k=>relay[k]!==record.prepared.binding[k])))throw fail(403,'原中继操作不属于此配音绑定');
    if(!bytes){
      return publicRecord(record,relay?.status==='failed'&&!relay.submissionUncertain?'failed':'unknown',{safeNoSubmission:false});
    }
    if(!relay)throw fail(409,'配音响应缺少原中继操作绑定，不得重新提交');
    const relayReceiptPending=relay.status!=='succeeded';
    const metaFile=path.join(directory(ctx,id),'artifact.json');
    const prior=await readFile(metaFile,'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
    if(prior){
      if(prior.requestSha256!==record.requestSha256||prior.sha256!==hash(bytes)||prior.bytes!==bytes.length||prior.mime!==FORMATS[record.prepared.input.format])throw fail(409,'配音已保存成果与原收据不一致');
      return publicRecord(record,'succeeded',{output:prior,relayReceiptPending});
    }
    if(typeof inspectAudio!=='function')throw fail(503,'配音实际音频解码器尚未接通；仅可保留原响应');
    const mime=sniffMediaMime(bytes);let actual;
    try{
      if(mime!==FORMATS[record.prepared.input.format])throw fail(422,'配音返回的实际格式不符合确认');
      actual=await inspectAudio({buffer:bytes,mime});
      if(actual?.decodeVerified!==true||!Number.isSafeInteger(actual.durationMs)||actual.durationMs<1||actual.durationMs>7200000||!Number.isSafeInteger(actual.sampleRate)||actual.sampleRate<1||!Number.isSafeInteger(actual.channels)||actual.channels<1)throw fail(422,'配音没有可验证的实际采样');
    }catch(error){
      if(error.statusCode!==422)throw error;
      const failure={code:'SPEECH_OUTPUT_INVALID',message:'原配音响应未通过实际音频校验，保留原操作，不自动重新提交。',safeNoSubmission:false};
      await saveFailure(ctx,id,failure);return publicRecord(record,'failed',{error:failure});
    }
    await auth(ctx);
    const output={requestSha256:record.requestSha256,sha256:hash(bytes),bytes:bytes.length,mime,durationMs:actual.durationMs,sampleRate:actual.sampleRate,channels:actual.channels,decodeVerified:true};
    try{await writeFile(metaFile,JSON.stringify(output),{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST')throw error;const existing=JSON.parse(await readFile(metaFile,'utf8'));if(workflowHash(existing)!==workflowHash(output))throw fail(409,'配音成果归档冲突');}
    return publicRecord(record,'succeeded',{output,relayReceiptPending});
  }
  async function submit(value,id,prepared){
    prepared=structuredClone(prepared);
    const ctx=context(value);operation(id);await auth(ctx,true);
    const prior=await recordFor(ctx,id);
    if(prior){if(workflowHash(prior.prepared)!==workflowHash(prepared))throw fail(409,'原配音操作编号不能使用不同文本、音色、语速或模型');return get(ctx,id);}
    if(typeof approveExecution!=='function'||typeof inspectAudio!=='function')throw fail(503,'配音实际批准、独立报价、累计预算或解码尚未接通');
    const fresh=await prepare(ctx,prepared?.input);if(workflowHash(fresh)!==workflowHash(prepared))throw fail(409,'配音输入或接入修订已变化，请重新估价批准');
    const dir=directory(ctx,id);await mkdir(dir,{recursive:true});
    const record={actor:ctx.actor,projectId:ctx.projectId,operationId:id,operationTaskId:operationTaskId(ctx,id),prepared,requestSha256:prepared.requestSha256};
    try{await writeFile(path.join(dir,'request.json'),JSON.stringify(record),{flag:'wx',mode:0o600});}
    catch(error){if(error.code!=='EEXIST')throw error;const concurrent=await recordFor(ctx,id);if(workflowHash(concurrent.prepared)!==workflowHash(prepared))throw fail(409,'并发配音操作参数不一致');return get(ctx,id);}
    let dispatched=false;
    try{
      const permission=await approveExecution({...ctx,operationId:id,requestSha256:prepared.requestSha256,prepared:structuredClone(prepared)});
      if(permission?.approved!==true||permission.actor!==ctx.actor||permission.projectId!==ctx.projectId||permission.operationId!==id||permission.requestSha256!==prepared.requestSha256)throw fail(403,'配音缺少绑定实际账号、输入、原操作和费用预算的明确批准');
      await auth(ctx,true,true);
      if(workflowHash(await prepare(ctx,prepared.input))!==workflowHash(prepared))throw fail(409,'配音输入或接入修订在派发前变化');
      dispatched=true;
      const {binding,input:args}=prepared;
      await executeRelayMediaOperation(relayStore,{requestId:record.operationTaskId.slice(6),connectionId:binding.connectionId,expectedRevision:binding.providerRevision,operation:'speech_synthesis',model:binding.model,input:{input:args.text,voice:args.voice,speed:args.speed,response_format:args.format}},{actor:ctx.actor,feeConfirmed:true,fetch,callLogger,persistResult:async result=>{
        if(result.operationTaskId!==record.operationTaskId||!Buffer.isBuffer(result.bytes)||!result.bytes.length||result.bytes.length>MAX_BYTES)throw fail(502,'配音原响应尚未完整保存');
        await writeFile(path.join(dir,'response.audio'),result.bytes,{flag:'wx',mode:0o600});
      }});
    }catch(error){
      if(!dispatched)await saveFailure(ctx,id,{code:'SPEECH_NOT_DISPATCHED',message:'配音未派发；请核对原批准和预算记录，不自动重试。',safeNoSubmission:true});
      if([403,404].includes(error.statusCode))throw error;
      return get(ctx,id);
    }
    return get(ctx,id);
  }
  async function open(value,id){const ctx=context(value),result=await get(ctx,id);if(result.status!=='succeeded')throw fail(409,'原配音尚无通过解码的可读成果');return{buffer:await storedBytes(ctx,id,'response.audio'),mime:result.output.mime,...result.output};}
  return{capabilities,prepare,submit,get,open};
}
