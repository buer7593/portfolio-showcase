import {createHash} from 'node:crypto';
import {workflowHash} from './video-workflow.js';

const ID=/^[A-Za-z0-9._:-]{1,160}$/;
const SHA=/^[a-f0-9]{64}$/;
const TERMINAL=new Set(['succeeded','failed','cancelled']);
const STARTED=new Set(['submitting','unknown','archiving']);
const failure=(statusCode,message,code='PROJECT_IMAGE_UPSCALE')=>Object.assign(new Error(message),{statusCode,code,expose:true});
function strict(value,keys){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))throw failure(422,'图片超分参数包含未支持字段');
}
function operation(body,keys){
  strict(body,keys);
  if(typeof body.operationId!=='string'||!ID.test(body.operationId)||body.operationId.length<8)throw failure(422,'图片超分操作编号无效');
}
function expected(project,body){
  if(!Number.isSafeInteger(body.expectedRevision)||project.revision!==body.expectedRevision)throw failure(409,'项目已变化，请重新读取后确认');
}
function input(body){
  operation(body,['operationId','expectedRevision','source','magnify']);
  strict(body.source,['assetId','assetVersionId','sha256']);
  if(!['assetId','assetVersionId'].every(key=>typeof body.source[key]==='string'&&ID.test(body.source[key]))||typeof body.source.sha256!=='string'||!SHA.test(body.source.sha256)||![2,4].includes(body.magnify))throw failure(422,'超分须指定原图不可变版本、SHA和2或4倍倍率');
  return structuredClone({source:body.source,magnify:body.magnify});
}
function sourceProof(value,request,projectId){
  const binding=value?.binding;
  if(!binding||binding.projectId!==projectId||!['assetId','assetVersionId','sha256'].every(key=>binding[key]===request.source[key])||!Buffer.isBuffer(value.buffer)||!value.buffer.length||value.buffer.length>25*1024*1024||createHash('sha256').update(value.buffer).digest('hex')!==binding.sha256)throw failure(409,'原图实际字节或所属版本与确认不一致');
  if(!['width','height'].every(key=>Number.isSafeInteger(binding[key])&&binding[key]>0&&binding[key]<=8192)||binding.width*binding.height>16*1024*1024)throw failure(422,'原图实际尺寸超出图片处理范围');
  const target={width:binding.width*request.magnify,height:binding.height*request.magnify};
  if(target.width>8192||target.height>8192||target.width*target.height>16*1024*1024)throw failure(422,'超分目标超出8192边长或1600万像素上限，请选择较小倍率');
  return {source:value,target};
}
function validQuote(quote,binding,source,target,now,maximumMicros){
  if(!quote)throw failure(503,'当前没有可核对的独立超分报价');
  strict(quote,['quoteId','operation','bindingSha256','sourceSha256','target','currency','total','sourceReference','verifiedAt','expiresAt']);
  if(typeof quote.quoteId!=='string'||!ID.test(quote.quoteId)||quote.operation!=='image_upscale'||quote.bindingSha256!==workflowHash(binding)||quote.sourceSha256!==source.sha256||workflowHash(quote.target)!==workflowHash(target)||quote.currency!=='CNY'||!Number.isSafeInteger(Math.round(quote.total*1e6))||typeof quote.total!=='number'||quote.total<=0||Math.round(quote.total*1e6)>maximumMicros||Math.abs(quote.total*1e6-Math.round(quote.total*1e6))>1e-6||typeof quote.sourceReference!=='string'||!quote.sourceReference.trim()||quote.sourceReference.length>500||!Number.isFinite(Date.parse(quote.verifiedAt))||!Number.isFinite(Date.parse(quote.expiresAt))||Date.parse(quote.verifiedAt)>Date.parse(now)||Date.parse(quote.expiresAt)<=Date.parse(now))throw failure(503,'缺少绑定实际超分操作、原图、目标尺寸与当前执行器的有效人民币报价');
  return structuredClone(quote);
}

/** Independent of ordinary image generation. The host must supply a verified
 * processor, exact source decoder, CNY cumulative budget reservation and atomic
 * derived-asset commit. No default processor, fallback, price or budget exists. */
export function createProjectImageUpscaleWorkflow({store,authorize,prepareSource,processor,quoteFor,budgetPolicy,reserveBudget,archive,now=()=>new Date().toISOString()}){
  const rows=project=>project.imageUpscales||[];
  async function projectFor(owner,id){
    const project=await store.findById(owner,id);
    if(!project||project.status==='archived')throw failure(404,'项目不存在或无权访问');
    return project;
  }
  function owned(project,actor,id){
    const record=rows(project).find(row=>row.operationId===id);
    if(!record)throw failure(404,'未找到原超分操作；不会因此重新提交');
    if(record.actor!==actor)throw failure(403,'仅原账号可确认、提交和读取此超分操作');
    return record;
  }
  const response=(project,record)=>({projectId:project.id,revision:project.revision,status:record.status,receipt:structuredClone(record),...(record.output?{output:structuredClone(record.output)}:{})});
  async function replace(owner,projectId,operationId,change){
    // CAS retries only update local metadata; they never repeat processor work.
    for(let attempt=0;attempt<3;attempt++){
      const project=await projectFor(owner,projectId),record=rows(project).find(row=>row.operationId===operationId);
      if(!record)throw failure(404,'超分操作不存在');
      if(TERMINAL.has(record.status))return project;
      const next=change(structuredClone(record));
      try{return await store.save({...project,imageUpscales:rows(project).map(row=>row.operationId===operationId?next:row)},{expectedRevision:project.revision});}
      catch(error){if(error.statusCode!==409||attempt===2)throw error;}
    }
  }
  function ready(){
    if(!processor?.resolve||!processor?.submit||!processor?.inspectOutput||!quoteFor||!reserveBudget||!archive||!prepareSource||!authorize)throw failure(503,'当前项目超分执行器、独立报价、预算或成果入库尚未接通');
    if(!budgetPolicy||typeof budgetPolicy.scope!=='string'||!ID.test(budgetPolicy.scope)||budgetPolicy.currency!=='CNY'||!Number.isSafeInteger(budgetPolicy.maximumMicros)||budgetPolicy.maximumMicros<1)throw failure(503,'缺少当前已授权的累计人民币预算范围');
  }
  async function validated(owner,actor,project,request){
    ready();
    const prepared=sourceProof(await prepareSource({owner,actor,project,...request.source}),request,project.id);
    const binding=await processor.resolve({source:prepared.source.binding,target:prepared.target,magnify:request.magnify});
    strict(binding,['operation','executorId','revision']);
    if(binding?.operation!=='image_upscale'||typeof binding.executorId!=='string'||!ID.test(binding.executorId)||!Number.isSafeInteger(binding.revision)||binding.revision<1)throw failure(503,'当前执行器未声明实际图片超分能力');
    const quote=validQuote(await quoteFor({owner,actor,binding,source:prepared.source.binding,target:prepared.target,magnify:request.magnify,budgetPolicy}),binding,prepared.source.binding,prepared.target,now(),budgetPolicy.maximumMicros);
    return {...prepared,binding,quote};
  }
  async function unchanged(owner,actor,project,record){
    const current=await validated(owner,actor,project,record.request);
    if(workflowHash(budgetPolicy)!==workflowHash(record.budgetPolicy)||workflowHash(current.binding)!==workflowHash(record.binding)||workflowHash(current.quote)!==workflowHash(record.quote)||workflowHash(current.target)!==workflowHash(record.target)||current.source.binding.width!==record.source.width||current.source.binding.height!==record.source.height||Date.parse(record.expiresAt)<=Date.parse(now()))throw failure(409,'原图、执行器、预算范围或超分报价已变化，请重新估价');
    return current;
  }
  async function finish(owner,actor,projectId,record,result){
    await authorize({owner,actor,projectId,write:true,paid:false});
    // Decode the actual result, do not accept provider-declared dimensions/SHA.
    const output=await processor.inspectOutput(result);
    if(!Buffer.isBuffer(output?.buffer)||!output.buffer.length||output.buffer.length>64*1024*1024||output.width!==record.target.width||output.height!==record.target.height||output.mime!=='image/png'||createHash('sha256').update(output.buffer).digest('hex')!==output.sha256)throw failure(502,'超分输出实际尺寸、格式或SHA不符合确认目标');
    const projectBeforeArchive=await projectFor(owner,projectId);
    const source=sourceProof(await prepareSource({owner,actor,project:projectBeforeArchive,...record.request.source}),record.request,projectId);
    if(source.source.binding.width!==record.source.width||source.source.binding.height!==record.source.height)throw failure(409,'原图实际尺寸已变化，成果尚未入库');
    await authorize({owner,actor,projectId,write:true,paid:false});
    const asset=await archive({owner,actor,projectId,record,output});
    if(!asset||typeof asset.assetId!=='string'||!ID.test(asset.assetId)||typeof asset.assetVersionId!=='string'||!ID.test(asset.assetVersionId)||asset.assetId===record.source.assetId||asset.assetVersionId===record.source.assetVersionId||asset.sha256!==output.sha256||asset.width!==record.target.width||asset.height!==record.target.height||asset.sourceType!=='derived')throw failure(502,'超分成果未保存为独立派生版本');
    // Copy a fixed public field set, never provider URLs/tokens or image bytes.
    const publicOutput=Object.fromEntries(['assetId','assetVersionId','sha256','width','height','sourceType'].map(key=>[key,asset[key]]));
    const project=await replace(owner,projectId,record.operationId,current=>({...current,status:'succeeded',output:publicOutput,finishedAt:now()}));
    return response(project,owned(project,actor,record.operationId));
  }
  return {async run({owner,actor,projectId,action,body={}}){
    if(!authorize)throw failure(503,'当前超分权限检查尚未接通');
    await authorize({owner,actor,projectId,write:action!=='status',paid:false});
    let project=await projectFor(owner,projectId);
    if(action==='estimate'){
      const request=input(body),requestSha256=workflowHash({actor,projectId,request});
      const prior=rows(project).find(row=>row.operationId===body.operationId);
      if(prior){owned(project,actor,body.operationId);if(prior.requestSha256!==requestSha256)throw failure(409,'原超分操作编号不能使用不同参数');return response(project,prior);}
      expected(project,body);
      if(rows(project).length>=200)throw failure(409,'当前项目超分操作保留记录已达200条上限');
      const value=await validated(owner,actor,project,request);
      await authorize({owner,actor,projectId,write:true,paid:false});
      const record={operationId:body.operationId,kind:'project-image-upscale',actor,projectId,request,requestSha256,source:{...request.source,width:value.source.binding.width,height:value.source.binding.height},target:value.target,binding:value.binding,quote:value.quote,budgetPolicy:structuredClone(budgetPolicy),status:'estimated',createdAt:now(),expiresAt:new Date(Math.min(Date.parse(now())+15*60*1000,Date.parse(value.quote.expiresAt))).toISOString()};
      record.estimateSha256=workflowHash(record);
      project=await store.save({...project,imageUpscales:[...rows(project),record]},{expectedRevision:project.revision});
      return response(project,record);
    }
    if(!['status','confirm','submit','cancel'].includes(action))throw failure(404,'超分操作不存在');
    operation(body,action==='status'?['operationId']:action==='confirm'?['operationId','expectedRevision','estimateSha256','maximumCost','currency']:['operationId','expectedRevision','estimateSha256']);
    let record=owned(project,actor,body.operationId);
    if(action==='status'){
      if(STARTED.has(record.status)){
        const result=await store.readImageReceipt(owner,projectId,'upscale:'+record.operationId);
        if(result){
          try{return await finish(owner,actor,projectId,record,result);}
          catch(error){if([403,404].includes(error.statusCode))throw error;}
        }
      }
      return response(project,record);
    }
    if(body.estimateSha256!==record.estimateSha256)throw failure(409,'超分批准与原估价不一致');
    if(action==='confirm'&&(body.currency!==record.quote.currency||body.maximumCost!==record.quote.total))throw failure(422,'本人确认金额与币种必须与超分估价精确一致');
    if(TERMINAL.has(record.status)||STARTED.has(record.status)||(action==='confirm'&&record.status==='approved'))return response(project,record);
    expected(project,body);
    if(action==='cancel'){
      project=await replace(owner,projectId,record.operationId,current=>({...current,status:'cancelled',finishedAt:now()}));
      return response(project,owned(project,actor,record.operationId));
    }
    const current=await unchanged(owner,actor,project,record);
    if(action==='confirm'){
      await authorize({owner,actor,projectId,write:true,paid:false});
      record={...record,status:'approved',approval:{actor,estimateSha256:record.estimateSha256,amount:record.quote.total,currency:record.quote.currency,confirmedAt:now()}};
      project=await store.save({...project,imageUpscales:rows(project).map(row=>row.operationId===record.operationId?record:row)},{expectedRevision:project.revision});
      return response(project,record);
    }
    if(record.status!=='approved'||record.approval?.actor!==actor||record.approval.estimateSha256!==record.estimateSha256)throw failure(403,'超分提交前必须由原账号确认本次精确费用');
    if(rows(project).some(row=>row.operationId!==record.operationId&&STARTED.has(row.status)))throw failure(409,'当前项目仍有结果未确认的超分操作，请先查询原收据');
    await authorize({owner,actor,projectId,write:true,paid:true,record});
    // Persist the dispatch claim before either budget reservation or provider IO.
    record={...record,status:'submitting',startedAt:now()};
    project=await store.save({...project,imageUpscales:rows(project).map(row=>row.operationId===record.operationId?record:row)},{expectedRevision:project.revision});
    let budgetAttempted=false,dispatched=false;
    try{
      budgetAttempted=true;
      const reservation=await reserveBudget({owner,actor,projectId,operationId:record.operationId,estimateSha256:record.estimateSha256,quote:record.quote,budgetPolicy:record.budgetPolicy,
        binding:record.binding,source:{...record.source,projectId},target:record.target,magnify:record.request.magnify});
      if(reservation?.accepted!==true||reservation.operationId!==record.operationId||reservation.estimateSha256!==record.estimateSha256||reservation.scope!==record.budgetPolicy.scope||reservation.currency!=='CNY'||!Number.isSafeInteger(reservation.cumulativeReservedMicros)||reservation.cumulativeReservedMicros<Math.round(record.quote.total*1e6)||reservation.cumulativeReservedMicros>record.budgetPolicy.maximumMicros)throw failure(409,'累计预算预留未确认；未调用超分执行器');
      await authorize({owner,actor,projectId,write:true,paid:true,record});
      await unchanged(owner,actor,await projectFor(owner,projectId),record);
      dispatched=true;
      const result=await processor.submit({owner,actor,projectId,operationId:record.operationId,binding:current.binding,source:current.source,target:record.target,magnify:record.request.magnify});
      await store.saveImageReceipt(owner,projectId,'upscale:'+record.operationId,'submit',result);
      project=await replace(owner,projectId,record.operationId,row=>({...row,status:'archiving'}));
      record=owned(project,actor,record.operationId);
      return await finish(owner,actor,projectId,record,result);
    }catch(error){
      // Never release an uncertain reservation or repeat a started operation.
      const status=dispatched?(await store.readImageReceipt(owner,projectId,'upscale:'+record.operationId)?'archiving':'unknown'):budgetAttempted?'unknown':'failed';
      project=await replace(owner,projectId,record.operationId,row=>({...row,status,error:{code:dispatched?'UPSCALE_RESULT_UNCONFIRMED':'UPSCALE_NOT_DISPATCHED',message:dispatched?'超分结果尚未确认，请只查询原操作。':'超分未提交，请核对原预算和操作收据。'}}));
      if([403,404].includes(error.statusCode))throw error;
      return response(project,owned(project,actor,record.operationId));
    }
  }};
}
