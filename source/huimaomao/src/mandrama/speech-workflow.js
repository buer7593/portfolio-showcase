import {createHash} from 'node:crypto';
import {workflowHash} from './video-workflow.js';
import {projectVoiceCapabilities} from './voice-capabilities.js';

const ID=/^[A-Za-z0-9._:-]{1,160}$/;
const SHA=/^[a-f0-9]{64}$/;
const STARTED=new Set(['submitting','unknown','archiving']);
const TERMINAL=new Set(['succeeded','failed','cancelled']);
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode,code:'PROJECT_SPEECH_WORKFLOW',expose:true});
const rows=p=>p.speechOperations||[];
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function strict(value,keys){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))throw fail(422,'配音参数包含未支持字段');}
function op(body,keys){strict(body,keys);if(typeof body.operationId!=='string'||!ID.test(body.operationId)||body.operationId.length<8)throw fail(422,'配音操作编号无效');}
function revision(project,body){if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision!==project.revision)throw fail(409,'项目已变化，请读取后再确认配音');}

/** Shared project workflow. Real billing must use the original, reconciled
 * cumulative ledger; there is deliberately no price, budget or paid default. */
export function createProjectSpeechWorkflow({store,createProvider,billing,archive,authorize,paidEnabled=false,now=()=>new Date().toISOString()}){
  async function auth(ctx,write=false,paid=false){if(!authorize)throw fail(503,'项目配音权限检查未接通');await authorize({...ctx,write,paid});if(paid&&!(typeof paidEnabled==='function'?paidEnabled():paidEnabled))throw fail(503,'当前付费配音执行尚未开启');}
  async function projectFor(ctx){const p=await store.findById(ctx.owner,ctx.projectId);if(!p||p.status==='archived'||p.archivedAt)throw fail(404,'项目不存在或无权访问');return p;}
  function owned(p,actor,id){const record=rows(p).find(r=>r.operationId===id);if(!record)throw fail(404,'未找到原配音操作；不会重新提交');if(record.actor!==actor)throw fail(403,'只有原账号可确认或提交此配音操作');return record;}
  const response=(p,r)=>({projectId:p.id,revision:p.revision,actor:r.actor,status:r.status,receipt:structuredClone(r),...(r.output?{output:structuredClone(r.output)}:{})});
  function ready(){
    const policy=billing?.budgetPolicy;
    if(!createProvider||!archive||typeof billing?.quoteFor!=='function'||typeof billing?.reserveBudget!=='function'||!policy||typeof policy.scope!=='string'||!ID.test(policy.scope)||policy.currency!=='CNY'||!SHA.test(policy.ledgerProofSha256||'')||!Number.isSafeInteger(policy.maximumMicros)||policy.maximumMicros<1||policy.maximumMicros>10_000_000)throw fail(503,'配音缺少独立账户报价、原累计人民币预算证明或音频入库，未提交');
  }
  function quoteProof(quote,prepared){
    strict(quote,['quoteId','operation','requestSha256','currency','totalMicros','sourceReference','verifiedAt','expiresAt']);
    if(!ID.test(quote.quoteId||'')||quote.operation!=='speech_synthesis'||quote.requestSha256!==prepared.requestSha256||quote.currency!=='CNY'||!Number.isSafeInteger(quote.totalMicros)||quote.totalMicros<1||quote.totalMicros>billing.budgetPolicy.maximumMicros||typeof quote.sourceReference!=='string'||!quote.sourceReference.trim()||quote.sourceReference.length>500||!Number.isFinite(Date.parse(quote.verifiedAt))||Date.parse(quote.verifiedAt)>Date.parse(now())||!Number.isFinite(Date.parse(quote.expiresAt))||Date.parse(quote.expiresAt)<=Date.parse(now()))throw fail(503,'配音报价未绑定实际输入、人民币金额和有效账户来源');
    return structuredClone(quote);
  }
  async function replace(ctx,id,change){
    for(let attempt=0;attempt<3;attempt++){
      const p=await projectFor(ctx),record=owned(p,ctx.actor,id);if(TERMINAL.has(record.status))return p;
      const updated=change(structuredClone(record));await auth(ctx,true);
      try{return await store.save({...p,speechOperations:rows(p).map(r=>r.operationId===id?updated:r)},{expectedRevision:p.revision});}
      catch(error){if(error.statusCode!==409||attempt===2)throw error;}
    }
  }
  function reservationProof(value,record){
    if(value?.accepted!==true||value.operationId!==record.operationId||value.requestSha256!==record.prepared.requestSha256||value.estimateSha256!==record.estimateSha256||value.scope!==record.budgetPolicy.scope||value.currency!=='CNY'||typeof value.ledgerReceiptId!=='string'||!ID.test(value.ledgerReceiptId)||!Number.isSafeInteger(value.cumulativeTotalMicros)||value.cumulativeTotalMicros<record.quote.totalMicros||value.cumulativeTotalMicros>record.budgetPolicy.maximumMicros)throw fail(409,'配音原累计预算预留未确认，未派发');
    return Object.fromEntries(['accepted','operationId','requestSha256','estimateSha256','scope','currency','ledgerReceiptId','cumulativeTotalMicros'].map(k=>[k,value[k]]));
  }
  function providerFor(ctx){return createProvider({...ctx,approveExecution:async permit=>{
    const p=await projectFor(ctx),r=owned(p,ctx.actor,permit.operationId);
    if(r.status!=='submitting'||r.prepared.requestSha256!==permit.requestSha256||workflowHash(r.prepared)!==workflowHash(permit.prepared)||r.approval?.actor!==ctx.actor||r.approval.estimateSha256!==r.estimateSha256||r.approval.amountMicros!==r.quote.totalMicros||r.approval.currency!=='CNY')throw fail(403,'配音派发缺少本人精确输入及费用批准');
    reservationProof(r.reservation,r);await auth(ctx,true,true);await unchanged(ctx,p,r);
    return{approved:true,actor:ctx.actor,projectId:ctx.projectId,operationId:r.operationId,requestSha256:r.prepared.requestSha256};
  }});}
  async function valueFor(ctx,input){ready();const prepared=await providerFor(ctx).prepare(ctx,input);const quote=quoteProof(await billing.quoteFor({...ctx,prepared}),prepared);return{prepared,quote};}
  async function unchanged(ctx,p,record){
    const fresh=await valueFor(ctx,record.input);
    if(workflowHash(fresh.prepared)!==workflowHash(record.prepared)||workflowHash(fresh.quote)!==workflowHash(record.quote)||workflowHash(billing.budgetPolicy)!==workflowHash(record.budgetPolicy)||Date.parse(record.expiresAt)<=Date.parse(now()))throw fail(409,'配音输入、接入修订、报价或原预算证明已变化，请重新估价');
    return fresh;
  }
  async function finish(ctx,record,provider,result){
    if(result.requestSha256!==record.prepared.requestSha256||result.operationId!==record.operationId||result.actor!==ctx.actor||result.projectId!==ctx.projectId)throw fail(409,'原配音响应不属于本次项目输入');
    if(result.status!=='succeeded'){
      const status=result.status==='failed'?'failed':'unknown';
      const p=await replace(ctx,record.operationId,r=>({...r,status,providerReceipt:result,...(status==='failed'?{finishedAt:now()}:{} )}));return response(p,owned(p,ctx.actor,record.operationId));
    }
    const output=await provider.open(ctx,record.operationId);
    if(!Buffer.isBuffer(output.buffer)||output.buffer.length>25*1024*1024||output.sha256!==digest(output.buffer)||output.sha256!==result.output?.sha256||output.decodeVerified!==true||!Number.isSafeInteger(output.durationMs)||output.durationMs<1)throw fail(502,'配音实际音频与原成果收据不一致');
    await auth(ctx,true);
    const project=await archive({...ctx,record,output,providerReceipt:result});
    const completed=owned(project,ctx.actor,record.operationId),asset=completed.output;
    if(completed.status!=='succeeded'||!asset?.assetId||!asset.assetVersionId||asset.sha256!==output.sha256||asset.durationMs!==output.durationMs)throw fail(502,'配音未保存为同项目独立音频版本');
    return response(project,completed);
  }
  async function status(ctx,p,record){
    if(!STARTED.has(record.status)&&!(record.status==='succeeded'&&record.relayReceiptPending))return response(p,record);
    await auth(ctx,true);const provider=providerFor(ctx);let result;
    try{result=await provider.get(ctx,record.operationId);}
    catch(error){if(error.statusCode===404){await auth(ctx);return response(p,record);}throw error;}
    return finish(ctx,record,provider,result);
  }
  return{async run({owner,actor,projectId,action,body={}}){
    const ctx={owner,actor,projectId};await auth(ctx,!['status','capabilities'].includes(action));let p=await projectFor(ctx);
    if(action==='capabilities'){
      let reason='',billingReady=false,models=[],defaults={};try{ready();billingReady=true;const capabilities=await providerFor(ctx).capabilities(ctx);models=capabilities.models;defaults={defaultConfigured:capabilities.defaultConfigured,defaultBinding:capabilities.defaultBinding,defaultUnavailable:capabilities.defaultUnavailable};}catch(error){if([403,404].includes(error.statusCode))throw error;reason=error.message;}
      const paid=Boolean(typeof paidEnabled==='function'?paidEnabled():paidEnabled);
      if(!reason&&!paid)reason='当前付费配音执行尚未开启，可读取原操作。';
      if(!reason&&!models.length)reason='未读取到可用的已应用配音模型。';
      return{projectId,revision:p.revision,actor,operation:'speech_synthesis',supported:!reason,models,...defaults,priceConfigured:billingReady,budgetConfigured:billingReady,paidEnabled:paid,reason,...projectVoiceCapabilities()};
    }
    if(action==='estimate'){
      op(body,['operationId','expectedRevision','input']);const prior=rows(p).find(r=>r.operationId===body.operationId);
      if(prior){owned(p,actor,body.operationId);if(workflowHash(body.input||null)!==workflowHash(prior.input))throw fail(409,'配音操作号不能使用不同输入');return response(p,prior);}
      revision(p,body);if(rows(p).length>=200)throw fail(409,'当前项目已保留200次配音操作，请保留原记录');
      const value=await valueFor(ctx,body.input);await auth(ctx,true);
      const record={kind:'project-speech',operationId:body.operationId,actor,projectId,input:structuredClone(value.prepared.input),prepared:value.prepared,quote:value.quote,budgetPolicy:structuredClone(billing.budgetPolicy),status:'estimated',createdAt:now(),expiresAt:new Date(Math.min(Date.parse(now())+900000,Date.parse(value.quote.expiresAt))).toISOString()};record.estimateSha256=workflowHash(record);
      p=await store.save({...p,speechOperations:[...rows(p),record]},{expectedRevision:p.revision});return response(p,record);
    }
    if(!['confirm','submit','status','cancel'].includes(action))throw fail(404,'配音操作不存在');
    op(body,action==='status'?['operationId']:action==='confirm'?['operationId','expectedRevision','estimateSha256','input','maximumCost','currency']:['operationId','expectedRevision','estimateSha256']);
    let record=owned(p,actor,body.operationId);
    if(action==='status')return status(ctx,p,record);
    if(body.estimateSha256!==record.estimateSha256)throw fail(409,'配音批准与原估价不一致');
    if(action==='confirm'&&(body.currency!=='CNY'||body.maximumCost!==record.quote.totalMicros/1e6||workflowHash(body.input||null)!==workflowHash(record.input)))throw fail(422,'配音本人批准需精确匹配原文本、音色、语速和人民币金额');
    if(TERMINAL.has(record.status)||STARTED.has(record.status))return status(ctx,p,record);
    if(action==='confirm'&&record.status==='approved')return response(p,record);
    revision(p,body);
    if(action==='cancel'){p=await replace(ctx,record.operationId,r=>({...r,status:'cancelled',finishedAt:now()}));return response(p,owned(p,actor,record.operationId));}
    await unchanged(ctx,p,record);
    if(action==='confirm'){
      await auth(ctx,true);record={...record,status:'approved',approval:{actor,estimateSha256:record.estimateSha256,inputSha256:workflowHash(record.input),amountMicros:record.quote.totalMicros,currency:'CNY',confirmedAt:now()}};
      p=await store.save({...p,speechOperations:rows(p).map(r=>r.operationId===record.operationId?record:r)},{expectedRevision:p.revision});return response(p,record);
    }
    if(record.status!=='approved'||record.approval?.actor!==actor)throw fail(403,'配音提交前必须由本人确认精确输入与费用');
    if(rows(p).some(r=>r.operationId!==record.operationId&&STARTED.has(r.status)))throw fail(409,'当前项目仍有未核清配音结果，请只查原操作');
    await auth(ctx,true,true);
    record={...record,status:'submitting',startedAt:now()};p=await store.save({...p,speechOperations:rows(p).map(r=>r.operationId===record.operationId?record:r)},{expectedRevision:p.revision});
    let dispatchEntered=false;
    try{
      const reserved=reservationProof(await billing.reserveBudget({...ctx,operationId:record.operationId,requestSha256:record.prepared.requestSha256,estimateSha256:record.estimateSha256,quote:record.quote,budgetPolicy:record.budgetPolicy}),record);
      p=await replace(ctx,record.operationId,r=>({...r,reservation:reserved}));record=owned(p,actor,record.operationId);
      await auth(ctx,true,true);await unchanged(ctx,p,record);const provider=providerFor(ctx);dispatchEntered=true;
      const result=await provider.submit(ctx,record.operationId,record.prepared);
      p=await replace(ctx,record.operationId,r=>({...r,status:'archiving',providerReceipt:result}));record=owned(p,actor,record.operationId);
      return await finish(ctx,record,provider,result);
    }catch(error){
      await replace(ctx,record.operationId,r=>({...r,status:dispatchEntered?'archiving':'unknown',error:{code:dispatchEntered?'SPEECH_RESULT_UNCONFIRMED':'SPEECH_BUDGET_OR_INPUT_UNCONFIRMED',safeNoSubmission:!dispatchEntered,message:'请只核对原配音操作；不自动重新提交或声称退款。'}}));
      if([403,404].includes(error.statusCode))throw error;
      p=await projectFor(ctx);return response(p,owned(p,actor,record.operationId));
    }
  }};
}
