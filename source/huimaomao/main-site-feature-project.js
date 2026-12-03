import {featureHash,featureError,validateFeatureInput} from './main-site-feature-schema.js';

export function publicFeatureMediaRun(r){
 return {id:r.id,featureId:r.featureId,requestId:r.requestId,projectId:r.projectId,capabilityId:r.capability.id,model:r.capability.model,operation:r.capability.operation,status:r.status,createdAt:r.createdAt,updatedAt:r.updatedAt,error:r.error||'',assets:r.assets||[],textArtifact:r.textArtifact||null,...(r.status==='succeeded'&&r.capability.operation==='speech_recognition'?{text:r.resultReceipt.text}:{}),fees:{currency:r.quote.currency,estimatedMicros:r.quote.totalMicros,exposureMicros:r.exposureMicros,actualMicros:r.actualCostMicros,status:r.settlementStatus,sourceReference:r.quote.sourceReference}};
}

/** The submit receipt is durable before archiving; retries never generate again. */
export function createFeatureProjectWorkflow({ledger,authorizeProject,resolveBinding,quoteFor,budgetFor,verifyExecution,reserveQuota,execute,poll,archive,prepareInputs=async()=>{}}={}){
 const checked=async(actor,projectId,write)=>{
  if(typeof projectId!=='string'||!projectId)throw featureError('FEATURE_PROJECT','请先选择有权限的项目');
  const project=await authorizeProject(actor,projectId,write);
  if(!project||write&&(project.status==='archived'||project.archivedAt))throw featureError('FEATURE_PROJECT','项目不存在、已归档或无权访问',404);
  return project;
 };
 async function current(e){const binding=await resolveBinding(e,false);if(binding.fingerprint!==e.bindingFingerprint||binding.capability.id!==e.capability.id)throw featureError('FEATURE_BINDING','接入点、模型或参数定义已变化，请重新估价',409);return binding;}
 async function checkRunProject(run,write){const project=await checked(run.actor,run.projectId,write);if(project.owner!==run.projectOwner)throw featureError('FEATURE_PROJECT_CHANGED','项目作用域已变化，不能沿用原费用确认',409);return project;}
 async function complete(r,result){
  ledger.markEstimate(r.id);
  if(result.status==='succeeded'){
   ledger.update(r.id,{status:'archiving',resultReceipt:result,upstreamTaskId:result.upstreamTaskId||r.upstreamTaskId||null});
   return finishArchive(ledger.get(r.id,r.actor,r.featureId));
  }
  return ledger.update(r.id,{...result,status:result.status==='failed'?'failed':'running'});
 }
 async function finishArchive(run){
  const token=ledger.claimWork(run.id,'archive');if(!token)return ledger.get(run.id,run.actor,run.featureId);
  try{
   await checkRunProject(run,true);
   const result=await archive({...run,result:run.resultReceipt});
   return ledger.update(run.id,{status:'succeeded',assets:result.assets||[],textArtifact:result.textArtifact||null,error:''});
  }catch(e){const reason=String(e.code||'').startsWith('FEATURE_ASSET_')?e.message:'生成结果已保存，项目入库未确认';return ledger.update(run.id,{status:'archiving',error:reason+'；请恢复入库，不要重新生成'});}
  finally{ledger.releaseWork(run.id,token);}
 }
 return {
  async estimate({actor,featureId,projectId,capabilityId,inputs}){
   const project=await checked(actor,projectId,true),binding=await resolveBinding({featureId,capability:{id:capabilityId}},false);
   if(binding.capability.operation==='text_generation')throw featureError('FEATURE_MEDIA','对话沿用原调用流程');
   const normalized=validateFeatureInput(binding.capability.parameters,inputs??{});await prepareInputs(binding,normalized);
   const quote=await quoteFor(binding.capability,normalized),policy=await budgetFor(project.owner,project.id,quote.currency);
   const budget=ledger.budget({projectOwner:project.owner,projectId:project.id,quote},policy);
   const e=ledger.estimate({actor,featureId,featureName:binding.featureName,projectId:project.id,projectOwner:project.owner,capability:binding.capability,inputs:normalized,bindingFingerprint:binding.fingerprint,quote});
   return {id:e.id,sha256:e.sha256,projectId:e.projectId,capabilityId:e.capability.id,quote:e.quote,expiresAt:e.expiresAt,budget,inputs:normalized};
  },
  async run(input){
   const {actor,featureId}=input,e=ledger.getEstimate(input.estimateId,actor,featureId);await checkRunProject(e,true);
   const normalized=validateFeatureInput(e.capability.parameters,input.inputs??{}),prior=ledger.prior(actor,featureId,input.requestId);
   if(prior){if(prior.projectId!==input.projectId||prior.estimateId!==e.id||prior.capability.id!==input.capabilityId||prior.inputHash!==featureHash(normalized)||input.estimateSha256!==e.sha256||input.maximumCostMicros!==e.quote.totalMicros||input.currency!==e.quote.currency||input.feeConfirmed!==true)throw featureError('FEATURE_IDEMPOTENCY','原请求被用于不同参数或确认，未重发',409);return publicFeatureMediaRun(prior);}
   const binding=await current(e),quote=await quoteFor(binding.capability,normalized);
   if(quote.rateSha256!==e.quote.rateSha256||quote.totalMicros!==e.quote.totalMicros)throw featureError('FEATURE_PRICE_CHANGED','价格证据已变化，请重新估价确认',409);
   await verifyExecution();
   const policy=await budgetFor(e.projectOwner,e.projectId,e.quote.currency),reservation=ledger.reserve({...input,inputs:normalized,policy});
   if(!reservation.fresh)return publicFeatureMediaRun(reservation.run);
   let r=reservation.run,quota;
   try{
    // All failures before this point are known local rejection, not upstream timeouts.
    await checkRunProject(e,true);await current(e);await verifyExecution();
    if(reserveQuota)quota=await reserveQuota(r);
   }catch(error){ledger.releaseUnsubmitted(r.id,{safeNoSubmission:true,reason:error.code||'local permissions/budget/quota check'});throw error;}
   r=ledger.update(r.id,{status:'submitting'});
   try{
    const result=await execute(binding,r.inputs,async()=>{
     try{await checkRunProject(r,true);await current(e);await verifyExecution();}
     catch(error){error.safeNoSubmission=true;throw error;}
    });
    r=await complete(r,result);
   }catch(error){
    if(error.safeNoSubmission===true){await quota?.release();r=ledger.releaseUnsubmitted(r.id,{safeNoSubmission:true,reason:error.code||'pre-dispatch authorization'});}
    else{ledger.markEstimate(r.id);r=ledger.update(r.id,{status:error.code==='FEATURE_UPSTREAM_HTTP'&&error.statusCode>=400&&error.statusCode<500?'failed':'submission_uncertain',error:'调用结果或费用尚未核对，请查询原请求；禁止自动重发或退款'});}
   }
   return publicFeatureMediaRun(r);
  },
  async get({actor,featureId,runId}){
   let r=ledger.get(runId,actor,featureId);await checkRunProject(r,false);
   if(r.status==='archiving')r=await finishArchive(r);
   else if(r.status==='running'&&r.upstreamTaskId){
    const token=ledger.claimWork(r.id,'poll');if(token){
     let result;
     try{const binding=await resolveBinding(r,true);result=await poll(binding,r);}
     finally{ledger.releaseWork(r.id,token);}
     if(result)r=await complete(r,result);
    }
   }
   return publicFeatureMediaRun(ledger.get(r.id,actor,featureId));
  },
  async list({actor,featureId}){
   const visible=[];for(const r of ledger.list(actor,featureId)){try{await checkRunProject(r,false);visible.push(publicFeatureMediaRun(r));}catch(e){if(![403,404,409].includes(e.statusCode))throw e;}}return visible;
  },
  async projectArtifacts({actor,projectId}){const project=await checked(actor,projectId,false);return ledger.projectArtifacts(project.owner,projectId).flatMap(r=>[...(r.assets||[]),...(r.textArtifact?[r.textArtifact]:[])].map(a=>({...a,actor:r.actor,model:r.capability.model,featureName:r.featureName,taskId:r.id})));},
  async transcript({actor,featureId,runId}){const r=ledger.artifact(runId,featureId),project=await checked(actor,r.projectId,false);if(project.owner!==r.projectOwner||r.textArtifact?.kind!=='transcript')throw featureError('FEATURE_ARTIFACT','转写产物尚未完成归档或无权访问',404);return {projectId:r.projectId,text:r.resultReceipt.text,sha256:r.textArtifact.sha256};}
 };
}
