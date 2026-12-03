import { createHash, randomUUID } from 'node:crypto';
import { inflate } from 'node:zlib';
import { promisify } from 'node:util';
import { shotIdentitySnapshot, identityPrompt } from './fusion-assets.js';
import {normalizeGenerationRights} from './generation-compliance.js';
import {normalizeExpansionProtection} from './image-expansion-protection.js';

export const IMAGE_MODELS=Object.freeze(['gpt-image-2','nano-banana-pro-4k-vip','nano-banana-2-4k-cl','gemini-nano-banana-2.1','gemini-nano-banana-2.1-ext','gemini-nano-banana-2.1-official']);
const transformError=(statusCode,message,code='IMAGE_TRANSFORM_INVALID')=>Object.assign(new Error(message),{statusCode,code,expose:true});
function transformObject(value,keys){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))throw transformError(422,'图片编辑参数包含未支持字段');
}
export function normalizeImageTransformRequest(body){
  transformObject(body,['operationId','expectedRevision','source','crop','rotation']);
  transformObject(body.source,['assetId','assetVersionId','sha256']);transformObject(body.crop,['x','y','width','height']);
  if(typeof body.operationId!=='string'||!/^[A-Za-z0-9._:-]{8,160}$/.test(body.operationId)||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<1
    ||!['assetId','assetVersionId'].every(k=>typeof body.source[k]==='string'&&/^[A-Za-z0-9._:-]{1,200}$/.test(body.source[k]))
    ||typeof body.source.sha256!=='string'||!/^[a-f0-9]{64}$/.test(body.source.sha256)||![0,90,180,270].includes(body.rotation)
    ||!['x','y','width','height'].every(k=>Number.isSafeInteger(body.crop[k])&&body.crop[k]>=(['x','y'].includes(k)?0:1)&&body.crop[k]<=8192))throw transformError(422,'原图版本、SHA、裁剪矩形或旋转角度无效');
  return structuredClone(body);
}
/** Local pixel editing uses the same durable project operation for UI and Agent. */
export function createProjectImageTransformWorkflow({store,authorize,prepareSource,process,commit,now=()=>new Date().toISOString()}){
  async function projectFor(owner,id){const p=await store.findById(owner,id);if(!p||p.status==='archived')throw transformError(404,'项目不存在或无权访问');return p;}
  const records=p=>p.imageTransforms||[];
  function owned(record,actor){if(record.actor!==actor)throw transformError(403,'只能查询和恢复本人的图片编辑操作');return record;}
  function response(project,record){return {projectId:project.id,revision:project.revision,status:record.status,receipt:structuredClone(record),...(record.output?{output:structuredClone(record.output)}:{}),providerCalls:0};}
  return {async run({owner,actor,projectId,action,body={}}){
    await authorize(action!=='status');let project=await projectFor(owner,projectId);
    if(action==='preview'){
      transformObject(body,['assetId']);
      if(typeof body.assetId!=='string'||body.assetId.length>200)throw transformError(422,'请选择当前项目的原图');
      const source=await prepareSource({owner,actor,project,assetId:body.assetId,pin:true});
      return {projectId,revision:project.revision,actor,source:source.binding,providerCalls:0};
    }
    if(action==='status'){
      transformObject(body,['operationId']);
      const record=records(project).find(r=>r.operationId===body.operationId);
      if(!record)throw transformError(404,'未找到原图片编辑收据；不会因此重新提交','IMAGE_TRANSFORM_NOT_FOUND');
      return response(project,owned(record,actor));
    }
    if(action!=='apply')throw transformError(404,'图片编辑操作不存在');
    const request=normalizeImageTransformRequest(body),requestSha256=workflowHash({actor,projectId,request});
    const previous=records(project).find(r=>r.operationId===request.operationId);
    if(previous){owned(previous,actor);if(previous.requestSha256!==requestSha256)throw transformError(409,'操作编号不能用于不同的图片编辑参数','IMAGE_TRANSFORM_OPERATION_CONFLICT');return response(project,previous);}
    if(project.revision!==request.expectedRevision)throw transformError(409,'项目已变化，请刷新原图信息后重新确认','IMAGE_TRANSFORM_REVISION_CONFLICT');
    if(records(project).length>=200)throw transformError(409,'本项目已达到200条图片编辑保留记录');
    const source=await prepareSource({owner,actor,project,...request.source,pin:false});
    const {crop,rotation}=request,{width,height}=source.binding;
    if(crop.x+crop.width>width||crop.y+crop.height>height)throw transformError(422,'裁剪矩形超出原图像素范围');
    if(crop.x===0&&crop.y===0&&crop.width===width&&crop.height===height&&rotation===0)throw transformError(422,'请设置裁剪范围或旋转角度');
    const record={kind:'project-image-transform',operationId:request.operationId,actor,projectId,request,requestSha256,source:source.binding,status:'processing',startedAt:now(),providerCalls:0};
    try{project=await store.save({...project,imageTransforms:[...records(project),record]},{expectedRevision:project.revision});}
    catch(error){if(error.statusCode===409){const current=await projectFor(owner,projectId),prior=records(current).find(r=>r.operationId===request.operationId);if(prior){owned(prior,actor);if(prior.requestSha256!==requestSha256)throw transformError(409,'操作编号参数冲突','IMAGE_TRANSFORM_OPERATION_CONFLICT');return response(current,prior);}throw transformError(409,'项目已变化，请刷新后重新确认','IMAGE_TRANSFORM_REVISION_CONFLICT');}throw error;}
    try{
      const output=await process({buffer:source.buffer,mime:source.mime,crop,rotation});
      await authorize(true);
      const completed=await commit({owner,actor,projectId,record,output});
      return response(completed,records(completed).find(r=>r.operationId===record.operationId));
    }catch(error){
      // A started operation is never dispatched again. Even failure recovery is
      // a GET of this receipt; filesystem/DB uncertainty cannot invent success.
      project=await projectFor(owner,projectId);const prior=records(project).find(r=>r.operationId===record.operationId);
      if(prior?.status==='succeeded')return response(project,prior);
      const failed={...prior,status:'failed',finishedAt:now(),error:{code:error.code==='ETIMEDOUT'?'IMAGE_TRANSFORM_TIMEOUT':'IMAGE_TRANSFORM_FAILED',message:'图片编辑未完成，原图和已保存版本保留。请查看原操作收据。'}};
      try{project=await store.save({...project,imageTransforms:records(project).map(r=>r.operationId===record.operationId?failed:r)},{expectedRevision:project.revision});}catch{throw transformError(503,'编辑结果尚未确认，只能查询原操作收据','IMAGE_TRANSFORM_UNCONFIRMED');}
      return response(project,failed);
    }
  }};
}
const imageError=(statusCode,message)=>Object.assign(new Error(message),{statusCode,code:'PROJECT_IMAGE_WORKFLOW',expose:true});
function imageStrict(value,fields){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!fields.includes(k)))throw imageError(422,'生图参数包含未支持字段');}
export function normalizeProjectMaskEdit(value){
  imageStrict(value,['source','mask','width','height','alphaSemantics','expansion']);
  for(const key of ['source','mask']){
    imageStrict(value[key],['assetId','assetVersionId','sha256']);
    if(!['assetId','assetVersionId'].every(k=>typeof value[key][k]==='string'&&/^[A-Za-z0-9._:-]{1,200}$/.test(value[key][k]))||typeof value[key].sha256!=='string'||!/^[a-f0-9]{64}$/.test(value[key].sha256))throw imageError(422,'局部编辑必须绑定原图和遮罩的不可变版本及SHA');
  }
  if(value.source.assetId===value.mask.assetId||!['width','height'].every(k=>Number.isSafeInteger(value[k])&&value[k]>0&&value[k]<=8192)||value.width*value.height>16777216||value.alphaSemantics!=='zero-edits')throw imageError(422,'局部编辑尺寸或透明区域语义无效');
  const normalized = structuredClone(value);
  if (value.expansion !== undefined) {
    normalized.expansion = normalizeExpansionProtection(value.expansion);
    const original = normalized.expansion.source.assetId;
    if (original === value.source.assetId || original === value.mask.assetId) throw imageError(422, '扩图原图、补边图和遮罩须使用独立版本');
  }
  return normalized;
}

// Canvas masks use RGBA8 PNG. Decode the actual alpha samples rather than
// accepting an alpha-channel header as proof of a useful partial-edit mask.
export async function inspectProjectMaskPng(buffer){
  const bad=()=>{throw imageError(422,'遮罩须为4MB以内的静态RGBA PNG，尺寸与原图一致，并同时包含透明修改区域和不透明保留区域');};
  if(!Buffer.isBuffer(buffer)||buffer.length<57||buffer.length>4*1024*1024||!buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))bad();
  let at=8,width,height,ended=false;const parts=[];
  const crc=data=>{let n=0xffffffff;for(const b of data){n^=b;for(let j=0;j<8;j++)n=(n>>>1)^((n&1)?0xedb88320:0);}return(n^0xffffffff)>>>0;};
  while(at+12<=buffer.length){
    const length=buffer.readUInt32BE(at),type=buffer.toString('ascii',at+4,at+8),end=at+8+length;
    if(end+4>buffer.length||crc(buffer.subarray(at+4,end))!==buffer.readUInt32BE(end))bad();
    const bytes=buffer.subarray(at+8,end);
    if(!width&&type!=='IHDR')bad();
    if(type==='IHDR'){
      if(width||length!==13)bad();width=bytes.readUInt32BE(0);height=bytes.readUInt32BE(4);
      if(!width||!height||width>8192||height>8192||width*height>16777216||bytes[8]!==8||bytes[9]!==6||bytes[10]||bytes[11]||bytes[12])bad();
    }else if(type==='IDAT')parts.push(bytes);
    else if(type==='IEND'){if(length||end+4!==buffer.length)bad();ended=true;break;}
    else if(['acTL','fcTL','fdAT'].includes(type)||!/^[a-z]/.test(type))bad();
    at=end+4;
  }
  if(!ended||!parts.length)bad();
  const stride=width*4,expected=(stride+1)*height;let raw;
  try{raw=await promisify(inflate)(Buffer.concat(parts),{maxOutputLength:expected});}catch{bad();}
  if(raw.length!==expected)bad();
  let previous=Buffer.alloc(stride),editablePixels=0,protectedPixels=0;
  const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
  for(let y=0;y<height;y++){
    const offset=y*(stride+1),filter=raw[offset];if(filter>4)bad();const row=Buffer.allocUnsafe(stride);
    for(let x=0;x<stride;x++){
      const a=x>=4?row[x-4]:0,b=previous[x],c=x>=4?previous[x-4]:0;
      row[x]=(raw[offset+1+x]+(filter===1?a:filter===2?b:filter===3?Math.floor((a+b)/2):filter===4?paeth(a,b,c):0))&255;
      if(x%4===3){if(row[x]===0)editablePixels++;else if(row[x]===255)protectedPixels++;}
    }
    previous=row;
  }
  if(!editablePixels||!protectedPixels)bad();
  return {width,height,editablePixels,protectedPixels,sha256:createHash('sha256').update(buffer).digest('hex')};
}
function imageRequest(body){
  imageStrict(body,['model','prompt','count','ratio','resolution','referenceAssetIds','kind','name','shotContext','maskEdit','rightsDeclaration']);
  const value=(key,fallback)=>body[key]===undefined?fallback:body[key];
  const request={model:body.model,prompt:typeof body.prompt==='string'?body.prompt.trim():'',count:value('count',1),ratio:value('ratio','1:1'),resolution:value('resolution','2K'),referenceAssetIds:value('referenceAssetIds',[]),kind:value('kind','other'),name:value('name','AI 生成素材'),rightsDeclaration:normalizeGenerationRights(body.rightsDeclaration)};
  if(!IMAGE_MODELS.includes(request.model)||!request.prompt||request.prompt.length>30000||!Number.isInteger(request.count)||request.count<1||request.count>4||!['1:1','16:9','9:16','4:3','3:4','21:9'].includes(request.ratio)||!['1K','2K','4K'].includes(request.resolution)||!['character','scene','prop','other'].includes(request.kind)||typeof request.name!=='string'||request.name.length>120)throw imageError(422,'生图模型、提示词、数量、尺寸或素材分类无效');
  if(!Array.isArray(request.referenceAssetIds)||request.referenceAssetIds.length>4||request.referenceAssetIds.some(id=>typeof id!=='string'||!id||id.length>200)||new Set(request.referenceAssetIds).size!==request.referenceAssetIds.length)throw imageError(422,'参考素材无效或重复');
  if(body.maskEdit!==undefined){
    request.maskEdit=normalizeProjectMaskEdit(body.maskEdit);
    if(request.model!=='gpt-image-2'||request.count!==1||request.referenceAssetIds.length!==1||request.referenceAssetIds[0]!==request.maskEdit.source.assetId)throw imageError(422,'局部编辑仅支持GPT Image 2、一次一张且只引用已绑定的原图');
  }
  if (body.shotContext !== undefined) {
    imageStrict(body.shotContext, ['episodeId','shotId']);
    if (!['episodeId','shotId'].every(key => typeof body.shotContext[key] === 'string' && /^[A-Za-z0-9._:-]{1,120}$/.test(body.shotContext[key]))) throw imageError(422,'分镜主体上下文无效');
    request.shotContext = { ...body.shotContext };
  }
  return request;
}

function identityImageRequest(project, sourceRequest) {
  const context = sourceRequest.shotContext;
  let subjectSnapshot;
  if (context) {
    const episode = (project.episodes || []).find(item => item.id === context.episodeId), shot = episode?.shots?.find(item => item.id === context.shotId);
    if (!shot) throw imageError(404,'分镜不存在于当前项目');
    if (shot.invalidatedAt) throw imageError(409,'镜头引用已变化，请先重新确认导演分镜');
    subjectSnapshot = shotIdentitySnapshot(episode, shot);
  } else {
    // Agent tools and the ordinary image studio already send physical IDs. A
    // referenced locked mother inherits its constraints without inventing a shot.
    const byAsset = new Map();
    for (const episode of project.episodes || []) {
      const selected = (episode.assets || []).filter(asset => asset.identityLock && sourceRequest.referenceAssetIds.includes(asset.libraryAssetId));
      if (!selected.length) continue;
      const snapshot = shotIdentitySnapshot(episode, { assetIds: selected.map(asset => asset.id) });
      for (const subject of snapshot.subjects) {
        const previous = byAsset.get(subject.assetId);
        if (previous && workflowHash(previous.constraints) !== workflowHash(subject.constraints)) throw imageError(409,'同一原图在不同母版中有冲突约束，请从明确的逐镜上下文生成');
        byAsset.set(subject.assetId, subject);
      }
    }
    const subjects = [...byAsset.values()];
    subjectSnapshot = subjects.length ? {subjects,sha256:workflowHash(subjects)} : null;
  }
  if (!subjectSnapshot) return { request: sourceRequest, subjectSnapshot: null };
  const referenceAssetIds = [...new Set([...subjectSnapshot.subjects.map(item => item.assetId), ...sourceRequest.referenceAssetIds])];
  if(sourceRequest.maskEdit&&referenceAssetIds.some(id=>id!==sourceRequest.maskEdit.source.assetId))throw imageError(422,'局部编辑不能静默加入其他主体参考图，请使用明确的原图');
  if (referenceAssetIds.length > 4) throw imageError(422,'主体母版与其他参考图合计超过模型4图上限，请减少引用后重新估价');
  const request = { ...sourceRequest, referenceAssetIds, prompt: sourceRequest.prompt + identityPrompt(subjectSnapshot) };
  if (request.prompt.length > 30000) throw imageError(422,'主体约束与提示词合计超过30000字');
  return { request, subjectSnapshot };
}
function validImageQuote(q){
  if(!q||typeof q!=='object'||Array.isArray(q)||Object.keys(q).some(k=>!['schemaVersion','quoteId','bindingSha256','currency','sourceReference','verifiedAt','expiresAt','rates'].includes(k))||q.schemaVersion!==1||!identifier(q.quoteId)||!/^[a-f0-9]{64}$/.test(q.bindingSha256)||!CURRENCIES.includes(q.currency)||typeof q.sourceReference!=='string'||!q.sourceReference.trim()||q.sourceReference.length>500||/[\u0000-\u001f]/.test(q.sourceReference)||!timestamp(q.verifiedAt)||!timestamp(q.expiresAt)||Date.parse(q.expiresAt)<=Date.parse(q.verifiedAt)||!Array.isArray(q.rates)||!q.rates.length||q.rates.length>100)return false;
  const keys=new Set();return q.rates.every(r=>{if(!r||typeof r!=='object'||Object.keys(r).some(k=>!['resolution','ratio','unitPricePerImage'].includes(k))||!['1K','2K','4K'].includes(r.resolution)||!['1:1','16:9','9:16','4:3','3:4','21:9'].includes(r.ratio)||!micros(r.unitPricePerImage))return false;const key=r.resolution+'/'+r.ratio;if(keys.has(key))return false;keys.add(key);return true;});
}
export function parseImagePriceCatalog(value){
  if(typeof value!=='string'||Buffer.byteLength(value)>256*1024)return null;
  try{const catalog=JSON.parse(value);if(!catalog||typeof catalog!=='object'||Array.isArray(catalog))return null;const rows=Object.entries(catalog).filter(([key,q])=>(IMAGE_MODELS.includes(key)||key==='gpt-image-2:mask')&&validImageQuote(q));return rows.length?Object.fromEntries(rows):null;}catch{return null;}
}

/** A project owns outputs; a named account owns its cost approval. Provider receipts
 * live in a private store, outside returned project JSON. Replays never dispatch. */
export function createProjectImageWorkflow({store,provider,prices,resolveReferences,resolveMaskEdit,archive,authorize=async()=>{},reserveGeneration,compliance,validateExpansion,allowConcurrentKnown=false,now=()=>new Date().toISOString()}){
  const state=project=>({estimates:[],confirmations:[],attempts:[],...structuredClone(project.imageGeneration||{})});
  async function projectFor(owner,id){const p=await store.findById(owner,id);if(!p||p.status==='archived')throw imageError(404,'项目不存在或无权访问');return p;}
  function expected(p,body){if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision!==p.revision)throw imageError(409,'项目已变化，请刷新后重试');}
  async function patch(owner,id,change){for(let i=0;i<3;i++){const p=await projectFor(owner,id),s=state(p),terminal=s.attempts.filter(a=>['succeeded','failed','cancelled'].includes(a.status)).map(a=>structuredClone(a));change(s);for(const prior of terminal)Object.assign(s.attempts.find(a=>a.id===prior.id),prior);try{return await store.save({...p,imageGeneration:s},{expectedRevision:p.revision});}catch(e){if(e.statusCode!==409||i===2)throw e;}}}
  const currentPrices=()=>typeof prices==='function'?prices():prices;
  async function checkAllowed(owner,actor,projectId,estimate){if(!compliance)throw imageError(503,'项目生成的来源检查尚未接通，未提交');return compliance.assertAllowed({owner,actor,projectId,estimate});}
  function quoteFor(request,binding){const q=currentPrices()?.[request.maskEdit?request.model+':mask':request.model],at=Date.parse(now());if(!validImageQuote(q)||q.bindingSha256!==workflowHash(binding)||Date.parse(q.verifiedAt)>at||Date.parse(q.expiresAt)<=at)throw imageError(503,'缺少与当前供应商修订绑定的有效账户生图报价，未提交');const rate=q.rates.find(r=>r.resolution===request.resolution&&r.ratio===request.ratio);if(!rate)throw imageError(503,'当前画幅和分辨率没有账户报价，未提交');return {quoteId:q.quoteId,currency:q.currency,sourceReference:q.sourceReference,expiresAt:q.expiresAt,sha256:workflowHash(q),total:Math.round(rate.unitPricePerImage*1e6)*request.count/1e6};}
  async function maskBinding(owner,project,request){
    if(!request.maskEdit)return;
    if(!resolveMaskEdit)throw imageError(503,'当前项目尚未接通遮罩输入核验，未提交');
    const verified=await resolveMaskEdit({owner,project,maskEdit:request.maskEdit});
    if(workflowHash(verified)!==workflowHash(request.maskEdit))throw imageError(409,'原图或遮罩版本、尺寸已变化，请重新设置');
  }
  async function assertExpansion(request, binding) {
    if (!request.maskEdit?.expansion) return;
    if (!validateExpansion) throw imageError(503, '当前入口未接通扩图输出尺寸核验，未提交');
    await validateExpansion(request, binding);
  }
  async function validate(owner,estimate){
    const sourceRequest=estimate.sourceRequest || estimate.request;
    const effective=estimate.projectId ? identityImageRequest(await projectFor(owner,estimate.projectId),sourceRequest) : {request:sourceRequest,subjectSnapshot:null};
    if (workflowHash(effective.subjectSnapshot)!==workflowHash(estimate.subjectSnapshot || null) || workflowHash(effective.request)!==workflowHash(estimate.request)) throw imageError(409,'主体锁或分镜引用已变化，请重新估价');
    if(estimate.request.maskEdit)await maskBinding(owner,await projectFor(owner,estimate.projectId),estimate.request);
    const binding=await provider.resolve(estimate.request.model,{maskEdit:Boolean(estimate.request.maskEdit)});await assertExpansion(estimate.request,binding);const refs=await resolveReferences(owner,estimate.request.referenceAssetIds,estimate.subjectSnapshot),quote=quoteFor(estimate.request,binding);if(workflowHash(binding)!==workflowHash(estimate.binding)||workflowHash(refs)!==workflowHash(estimate.references)||quote.sha256!==estimate.quote.sha256||Date.parse(estimate.expiresAt)<=Date.parse(now()))throw imageError(409,'生图报价、供应商或参考素材已变化，请重新估价');return {binding,refs};}
  function response(project){return {project,imageGeneration:state(project)};}
  async function reconcile(owner,id,attemptId){
    let p=await projectFor(owner,id),attempt=state(p).attempts.find(a=>a.id===attemptId);if(!attempt)throw imageError(404,'生图操作不存在');
    if(attempt.status==='succeeded'||attempt.status==='failed')return response(p);
    await authorize();
    let receipt=await store.readImageReceipt(owner,id,attempt.id,'query')||await store.readImageReceipt(owner,id,attempt.id);
    let taskId=receipt?.id||attempt.taskId;
    if(!receipt&&!taskId)return response(p);
    const terminal=data=>['succeeded','failed','violation'].includes(data?.status);
    if(!terminal(receipt)&&taskId){receipt=await provider.query(taskId);await store.saveImageReceipt(owner,id,attempt.id,'query',receipt);}
    if(!receipt)return response(p);
    const providerStatus=receipt.status;
    if(['failed','violation'].includes(providerStatus)){p=await patch(owner,id,s=>{Object.assign(s.attempts.find(a=>a.id===attemptId),{status:'failed',taskId:receipt.id||taskId,error:'供应商报告生成失败；如需再试请重新估价并确认',updatedAt:now()});});return response(p);}
    if(providerStatus!=='succeeded'){p=await patch(owner,id,s=>{Object.assign(s.attempts.find(a=>a.id===attemptId),{status:['queued','running'].includes(providerStatus)?providerStatus:'unknown',taskId:receipt.id||taskId||null,updatedAt:now()});});return response(p);}
    try{
      const asset=await archive({owner,project:p,attempt,result:receipt});
      p=await patch(owner,id,s=>{Object.assign(s.attempts.find(a=>a.id===attemptId),{status:'succeeded',taskId:receipt.id||taskId||null,assetId:asset.id,artifactSha256:asset.sha256,...(asset.assetVersionId?{assetVersionId:asset.assetVersionId}:{}),updatedAt:now(),error:''});});
    } catch (error) {
      const expansionFailure = {
        EXPANSION_RESULT_SIZE: '供应商成果尺寸与扩图确认不符，未入库。',
        EXPANSION_RESULT_EMPTY: '供应商成果没有可见的扩图像素，未入库。'
      }[error?.code];
      p = await patch(owner, id, state => Object.assign(state.attempts.find(item => item.id === attemptId), {
        status: expansionFailure ? 'failed' : 'archiving',
        taskId: receipt.id || taskId || null,
        updatedAt: now(),
        error: expansionFailure || '成果已返回，入库未确认；只恢复入库，不会重新生成'
      }));
    }
    return response(p);
  }
  return {
    async capabilities(){const models=[];for(const model of IMAGE_MODELS){try{const binding=await provider.resolve(model);const q=currentPrices()?.[model];let maskEditing={supported:false,reason:'当前通道未声明并接通透明PNG遮罩编辑'};if(model==='gpt-image-2')try{const mask=await provider.resolve(model,{maskEdit:true});if(mask.operation==='image_mask_edit'&&mask.maskProtocol==='alpha-png-v1'){const quote=currentPrices()?.[model+':mask'];maskEditing={supported:true,binding:mask,priceConfigured:validImageQuote(quote)&&quote.bindingSha256===workflowHash(mask)&&Date.parse(quote.verifiedAt)<=Date.parse(now())&&Date.parse(quote.expiresAt)>Date.parse(now())};}}catch{}models.push({model,binding,bindingSha256:workflowHash(binding),maskEditing,priceConfigured:validImageQuote(q)&&q.bindingSha256===workflowHash(binding)&&Date.parse(q.verifiedAt)<=Date.parse(now())&&Date.parse(q.expiresAt)>Date.parse(now()),...(validImageQuote(q)?{currency:q.currency,sourceReference:q.sourceReference}: {})});}catch{}}return {models,ratios:['1:1','16:9','9:16','4:3','3:4','21:9'],resolutions:['1K','2K','4K'],maxCount:4,layerSeparation:{supported:false,operation:'image_layer_separation',outputKind:'transparent-layer-set',reason:'当前项目的图层分离尚未接通，暂时无法执行。'}};},
    async run({owner,actor,projectId,action,body={}}){
      await authorize();let project=await projectFor(owner,projectId),s=state(project);
      if(action==='status')return response(project);
      if(action==='reconcile'){imageStrict(body,['attemptId']);return reconcile(owner,projectId,body.attemptId);}
      if(action==='estimate'){
        imageStrict(body,['expectedRevision','request','operationId']);const sourceRequest=imageRequest(body.request);
        if(body.operationId!==undefined&&(typeof body.operationId!=='string'||!/^[A-Za-z0-9._:-]{8,160}$/.test(body.operationId)))throw imageError(422,'生图估价操作编号无效');
        const argumentsSha256=workflowHash({actor,expectedRevision:body.expectedRevision,request:sourceRequest}),prior=body.operationId?s.estimates.find(e=>e.actor===actor&&e.operationId===body.operationId):null;
        if(prior){if(prior.argumentsSha256!==argumentsSha256)throw imageError(409,'估价操作编号不能用于不同参数');return {...response(project),estimate:prior};}
        expected(project,body);const {request,subjectSnapshot}=identityImageRequest(project,sourceRequest);
        await maskBinding(owner,project,request);
        const binding=await provider.resolve(request.model,{maskEdit:Boolean(request.maskEdit)}),references=await resolveReferences(owner,request.referenceAssetIds,subjectSnapshot),quote=quoteFor(request,binding);
        if(request.maskEdit&&(binding.operation!=='image_mask_edit'||binding.maskProtocol!=='alpha-png-v1'))throw imageError(503,'当前通道没有已接通的透明PNG遮罩协议，未提交');
        await assertExpansion(request,binding);
        if(s.estimates.length>=200)throw imageError(409,'本项目生图估价记录已达上限，请归档后使用新项目');
        const estimate={id:'ime-'+randomUUID(),actor,projectId,sourceRequest,subjectSnapshot,request,binding,references,quote,...(body.operationId?{operationId:body.operationId,argumentsSha256}:{}),createdAt:now(),expiresAt:new Date(Math.min(Date.parse(now())+15*60*1000,Date.parse(quote.expiresAt))).toISOString()};
        if(!compliance)throw imageError(503,'项目生成的来源检查尚未接通，未提交');
        estimate.compliance=await compliance.prepare({owner,actor,projectId,estimate});estimate.sha256=workflowHash(estimate);s.estimates.push(estimate);
        project=await store.save({...project,imageGeneration:s},{expectedRevision:project.revision});return {...response(project),estimate};
      }
      if(action==='confirm'){
        imageStrict(body,['expectedRevision','estimateId','estimateSha256','maximumCost','currency']);
        const estimate=s.estimates.find(e=>e.id===body.estimateId&&e.sha256===body.estimateSha256);
        if(!estimate||estimate.actor!==actor)throw imageError(403,'仅原估价账号可确认生图费用');
        if(body.maximumCost!==estimate.quote.total||body.currency!==estimate.quote.currency)throw imageError(422,'确认金额及币种必须与本次估价精确一致');
        await validate(owner,estimate);await checkAllowed(owner,actor,projectId,estimate);const prior=s.confirmations.find(c=>c.estimateId===estimate.id&&c.actor===actor);if(prior)return {...response(project),confirmation:prior};
        expected(project,body);const confirmation={id:'imc-'+randomUUID(),actor,estimateId:estimate.id,estimateSha256:estimate.sha256,amount:estimate.quote.total,currency:estimate.quote.currency,confirmedAt:now()};s.confirmations.push(confirmation);project=await store.save({...project,imageGeneration:s},{expectedRevision:project.revision});return {...response(project),confirmation};
      }
      if(action==='cancel'){
        imageStrict(body,['expectedRevision','confirmationId']);expected(project,body);const confirmation=s.confirmations.find(c=>c.id===body.confirmationId&&c.actor===actor);if(!confirmation)throw imageError(403,'仅原确认账号可取消尚未提交的操作');
        for(const attempt of s.attempts)if(attempt.confirmationId===confirmation.id&&attempt.status==='not_submitted'){attempt.status='cancelled';attempt.updatedAt=now();}
        return response(await store.save({...project,imageGeneration:s},{expectedRevision:project.revision}));
      }
      if(action==='submit'||action==='resume'){
        imageStrict(body,['expectedRevision','confirmationId']);const confirmation=s.confirmations.find(c=>c.id===body.confirmationId);
        if(!confirmation||confirmation.actor!==actor)throw imageError(403,'费用确认仅允许原确认账号提交');
        const existing=s.attempts.filter(a=>a.confirmationId===confirmation.id);
        if(action==='submit'&&existing.length)return response(project);
        if(action==='resume'&&!existing.length)throw imageError(409,'此确认尚未创建提交记录');
        expected(project,body);const estimate=s.estimates.find(e=>e.id===confirmation.estimateId&&e.sha256===confirmation.estimateSha256);if(!estimate)throw imageError(409,'估价与费用确认不一致');
        await validate(owner,estimate);await checkAllowed(owner,actor,projectId,estimate);
        const blockedByPrior = s.attempts.some(attempt => {
          if (['succeeded', 'failed', 'cancelled'].includes(attempt.status)) return false;
          return !(allowConcurrentKnown && attempt.taskId && ['queued', 'running', 'archiving'].includes(attempt.status));
        });
        if (!existing.length && blockedByPrior) throw imageError(409, '当前项目尚有提交状态未确认的生图操作，请查询原操作，避免重复扣费');
        const ids=existing.length?existing.filter(a=>a.status==='not_submitted').map(a=>a.id):Array.from({length:estimate.request.count},(_,index)=>'imi-'+workflowHash({owner,projectId,confirmationId:confirmation.id,index}).slice(0,40));
        if(!existing.length){for(const [index,id] of ids.entries())s.attempts.push({id,confirmationId:confirmation.id,estimateId:estimate.id,actor,index,status:'not_submitted',...(reserveGeneration&&owner.startsWith('team:')?{teamQuotaRequired:true}:{}),createdAt:now(),updatedAt:now(),requestSha256:workflowHash(estimate.request),...(estimate.request.maskEdit?{maskInputSha256:workflowHash(estimate.request.maskEdit)}:{}),amount:Math.round(estimate.quote.total*1e6/estimate.request.count)/1e6,currency:estimate.quote.currency});project=await store.save({...project,imageGeneration:s},{expectedRevision:project.revision});}
        for(const id of ids){
          await authorize();await validate(owner,estimate);await checkAllowed(owner,actor,projectId,estimate);
          project=await patch(owner,projectId,state=>{const a=state.attempts.find(a=>a.id===id);if(a.status!=='not_submitted')throw imageError(409,'操作已提交，禁止重复请求');a.status='submitting';delete a.safeNoSubmission;if(reserveGeneration&&owner.startsWith('team:')){a.teamQuotaRequired=true;a.quotaReservationPending=true;}a.updatedAt=now();});
          let reservation;
          try{
            if(reserveGeneration&&owner.startsWith('team:'))try{reservation=await reserveGeneration({owner,projectId,kind:'image',attemptId:id,requestSha256:workflowHash(estimate.request)});project=await patch(owner,projectId,s=>{s.attempts.find(a=>a.id===id).quotaReservationPending=false;});}catch(e){e.safeNoSubmission=true;throw e;}
            const receipt=await provider.submit({owner,actor,operationId:id,request:estimate.request,binding:estimate.binding,references:structuredClone(estimate.references)});await store.saveImageReceipt(owner,projectId,id,'submit',receipt);
          }
          catch(e){if(e.safeNoSubmission===true&&reservation?.release)try{await reservation.release();}catch{}project=await patch(owner,projectId,state=>{Object.assign(state.attempts.find(a=>a.id===id),{status:e.safeNoSubmission===true?'not_submitted':'unknown',...(e.safeNoSubmission===true?{safeNoSubmission:true}:{}),error:e.safeNoSubmission===true?String(e.message).slice(0,500):'提交结果未确认，禁止自动重试；请查询原操作或人工核对',updatedAt:now()});});break;}
          project=(await reconcile(owner,projectId,id)).project;
        }
        return response(await projectFor(owner,projectId));
      }
      throw imageError(404,'不支持的项目生图操作');
    }
  };
}

const MODES = ['text', 'first_frame', 'first_last_frame', 'reference', 'edit', 'extend'];
const ACTIVE = ['reserved', 'submitting', 'queued', 'running', 'archiving', 'unknown'];
const CURRENCIES = ['CNY', 'USD', 'platform-credit'];
const QUOTE_FIELDS = ['schemaVersion','quoteId','providerId','providerRevision','connectionId','model','currency','sourceReference','verifiedAt','expiresAt','rates'];
const RATE_FIELDS = ['resolution','mode','ratio','generateAudio','unitPricePerSecond'];
const object = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const timestamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) && Number.isFinite(Date.parse(value));
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9._:/-]{1,200}$/.test(value);
const micros = value => typeof value === 'number' && Number.isFinite(value) && Math.round(value * 1e6) >= 1 && value <= 1_000_000 && Math.abs(value * 1e6 - Math.round(value * 1e6)) < 1e-6;
function validQuote(value) {
  if (!object(value) || Object.keys(value).some(key=>!QUOTE_FIELDS.includes(key)) || value.schemaVersion !== 1
    || !['quoteId','providerId','connectionId','model'].every(key=>identifier(value[key]))
    || !Number.isSafeInteger(value.providerRevision) || value.providerRevision < 1 || !CURRENCIES.includes(value.currency)
    || typeof value.sourceReference !== 'string' || !value.sourceReference.trim() || value.sourceReference.length > 500 || /[\u0000-\u001f]/.test(value.sourceReference)
    || !timestamp(value.verifiedAt) || !timestamp(value.expiresAt) || Date.parse(value.expiresAt) <= Date.parse(value.verifiedAt)
    || !Array.isArray(value.rates) || !value.rates.length || value.rates.length > 500) return false;
  const specifications = new Set();
  return value.rates.every(rate=>{
    if (!object(rate) || Object.keys(rate).some(key=>!RATE_FIELDS.includes(key))
      || !['480p','720p','1080p'].includes(rate.resolution) || !MODES.includes(rate.mode)
      || !['16:9','9:16','1:1','4:3','3:4','21:9'].includes(rate.ratio)
      || typeof rate.generateAudio !== 'boolean' || !micros(rate.unitPricePerSecond)) return false;
    const key=JSON.stringify([rate.resolution,rate.mode,rate.ratio,rate.generateAudio]);
    if (specifications.has(key)) return false;
    specifications.add(key);return true;
  });
}
export function parseVideoPriceCatalog(value) {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > 256 * 1024) return null;
  try {
    const parsed=JSON.parse(value);
    if (!object(parsed) || Object.keys(parsed).length > 200) return null;
    const entries=Object.entries(parsed).filter(([key,entry])=>identifier(key) && (micros(entry) || validQuote(entry)));
    const freeze=value=>{if (object(value) || Array.isArray(value)) { Object.values(value).forEach(freeze);Object.freeze(value); }return value;};
    return entries.length ? freeze(Object.fromEntries(entries)) : null;
  } catch { return null; }
}
function boundQuote(catalog, request, at) {
  const quote=catalog?.[`${request.connectionId}/${request.model}`] ?? catalog?.[request.model];
  if (!Number.isFinite(Date.parse(at)) || !validQuote(quote) || !['providerId','providerRevision','connectionId','model'].every(key=>quote[key]===request[key])
    || Date.parse(quote.verifiedAt)>Date.parse(at) || Date.parse(quote.expiresAt)<=Date.parse(at)) return null;
  return quote;
}
export function summarizeVideoPrice(catalog, request, at=new Date().toISOString()) {
  const quote=boundQuote(catalog,request,at);
  return quote ? {currency:quote.currency,quoteId:quote.quoteId,sourceReference:quote.sourceReference,expiresAt:quote.expiresAt,quoteSha256:workflowHash(quote)} : null;
}
export function workflowHash(value) {
  const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v;
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}
function fail(statusCode, message, code = 'MANDRAMA_VIDEO_WORKFLOW') {
  throw Object.assign(new Error(message), { statusCode, code });
}
function dynamic(episode) {
  return { estimates: [], confirmations: [], candidates: [], ...episode.dynamic };
}
function episodeOf(project, id) {
  const episode = project.episodes.find(e => e.id === id);
  if (!episode) fail(404, '当前项目中不存在这个分集');
  return episode;
}
function shotOf(episode, id) {
  const shot = episode.shots.find(s => s.id === id);
  if (!shot) fail(404, '当前分集中不存在这个镜头');
  return shot;
}
function revision(project, expected) {
  if (!Number.isSafeInteger(expected) || expected !== project.revision) fail(409, '项目已变化，请刷新后再执行', 'MANDRAMA_REVISION_CONFLICT');
}
export function shotFingerprint(shot) {
  return workflowHash({ id: shot.id, version: shot.version, sha256: shot.sha256, videoPrompt: shot.motionPrompt || shot.videoPrompt, action: shot.action, framing: shot.framing, camera: shot.camera, dialogue: shot.dialogue, durationSeconds: shot.durationSeconds, assetIds: shot.assetIds, staticFrame: shot.staticFrame });
}
function invalidateDelivery(episode, reason) {
  if (episode.render?.status === 'succeeded') episode.render = {...episode.render,status:'stale',staleReason:reason};
  if (episode.delivery) {
    episode.deliveryHistory = [...(episode.deliveryHistory || []), { ...episode.delivery, staleReason: reason }];
    episode.delivery = null;
  }
}
export function videoPromptForShot(shot={}) {
  const text=value=>typeof value==='string'?value.trim():'';
  return text(shot.motionPrompt)||text(shot.videoPrompt)||[text(shot.action)||text(shot.purpose),text(shot.framing),text(shot.camera),text(shot.dialogue)].filter(Boolean).join('；');
}
function requestFor(shot, body) {
  if (['generateAudio','returnLastFrame','webSearch'].some(key=>body[key]!==undefined&&typeof body[key]!=='boolean')) fail(422, '音频、尾帧和联网选项必须是明确的开关');
  const frameId = shot.staticFrame?.id || shot.staticFrame?.assetId;
  const mode = body.mode || (frameId ? 'first_frame' : 'text');
  if (!MODES.includes(mode)) fail(422, '不支持的视频模式');
  const duration = Number(body.duration ?? shot.durationSeconds ?? 5);
  if (!Number.isInteger(duration) || duration < 2 || duration > 15) fail(422, '视频时长需为 2–15 秒的整数');
  const resolution = body.resolution || '720p';
  if (!['480p', '720p', '1080p'].includes(resolution)) fail(422, '视频分辨率无效');
  const prompt = String(body.prompt ?? videoPromptForShot(shot)).trim();
  if (!prompt || prompt.length > 12000) fail(422, '请填写镜头的视频提示词（最多 12000 字）');
  let references = body.references;
  if (!Array.isArray(references) || (!references.length && mode === 'first_frame')) references = frameId && mode === 'first_frame'
    ? [{ assetId: frameId, mediaType: 'image', role: 'first_frame' }] : [];
  if (references.some(r=>!r||typeof r!=='object'||Array.isArray(r))) fail(422, '参考素材参数无效');
  if (mode === 'first_last_frame' && frameId && !references.some(r=>r.role==='first_frame')) references = [{ assetId: frameId, mediaType: 'image', role: 'first_frame' }, ...references];
  if (references.length > 15) fail(422, '参考素材最多 15 项');
  references = references.map(r => ({ assetId: String(r.assetId || ''), role: String(r.role || 'reference_image'), mediaType: String(r.mediaType || 'image') }));
  if (references.some(r => !r.assetId) || new Set(references.map(r => r.assetId)).size !== references.length) fail(422, '参考素材无效或重复');
  return { model: body.model || '', connectionId: body.connectionId || '', mode, prompt, duration, resolution,
    ratio: body.ratio || '16:9', generateAudio: body.generateAudio !== false, returnLastFrame: body.returnLastFrame === true, webSearch: body.webSearch === true, references };
}

// The project holds business identity and immutable input bindings. The existing
// video service owns provider submission, callbacks, polling and media archival.
export function createMandramaVideoWorkflow({ store, video, prices, references, reserveGeneration, authorize=async()=>{}, actor = null, now = () => new Date().toISOString() }) {
  async function get(owner, projectId) {
    const p = await store.findById(owner, projectId);
    if (!p || p.status === 'archived' || p.archivedAt) fail(404, '项目不存在或无权访问');
    return p;
  }
  async function update(project, episodeId, edit) {
    const next = structuredClone(project);
    edit(episodeOf(next, episodeId), next);
    return store.save(next, { expectedRevision: project.revision });
  }
  async function referenceBinding(owner, request) {
    return workflowHash(await references(owner, request.references));
  }
  async function subjectBinding(owner, snapshot) {
    if (!snapshot) return null;
    const rows = await references(owner, snapshot.subjects.map(subject => ({ assetId: subject.assetId, mediaType: 'image', role: 'reference_image' })));
    if (snapshot.subjects.some(subject => !rows.some(row => (row.assetId || row.id) === subject.assetId && row.sha256 === subject.sha256))) fail(409, '主体原版不可用或已变化');
    return workflowHash(rows);
  }
  function identityVideoRequest(episode, shot, request) {
    const subjectSnapshot = shotIdentitySnapshot(episode, shot);
    if (!subjectSnapshot) return { request, subjectSnapshot };
    if (!shot.staticApprovedAt || shot.staticFrame?.identityReview?.snapshotSha256 !== subjectSnapshot.sha256) fail(409, '请先人工确认当前主体约束对应的静态分镜');
    if (!['first_frame','first_last_frame'].includes(request.mode) || !request.references.some(ref => ref.role === 'first_frame' && ref.assetId === (shot.staticFrame.id || shot.staticFrame.assetId))) fail(422, '已锁主体仅支持以当前已确认静态图为首帧的模式');
    const prompt = request.prompt + identityPrompt(subjectSnapshot);
    if (prompt.length > 12000) fail(422, '主体约束与动态提示词合计超过12000字');
    return { request: { ...request, prompt }, subjectSnapshot };
  }
  function currentPrice(request) {
    const catalog = typeof prices === 'function' ? prices() : prices;
    const entry = catalog?.[`${request.connectionId}/${request.model}`] ?? catalog?.[request.model];
    // Numeric prices are retained solely for the explicit local video fixture.
    if (request.provider === 'local-fixture' && micros(entry)) return {unitPrice:entry,currency:'CNY',quoteId:'local-fixture',sourceReference:'explicit local fixture',expiresAt:null,quoteSha256:workflowHash({fixture:true,rate:entry})};
    const quote=boundQuote(catalog,request,now());
    const rate=quote?.rates.find(rate=>rate.resolution===request.resolution && rate.mode===request.mode && rate.ratio===request.ratio && rate.generateAudio===request.generateAudio);
    if (!rate) fail(503, '当前模型、规格或音频选项缺少有效账户报价，无法确认付费提交', 'MANDRAMA_VIDEO_PRICE_UNAVAILABLE');
    return {unitPrice:rate.unitPricePerSecond,...summarizeVideoPrice(catalog,request,now())};
  }
  async function validateItem(owner, episode, item) {
    if (shotFingerprint(shotOf(episode, item.shotId)) !== item.shotSha256) fail(409, '镜头已修订，请重新估价确认');
    if(item.parentCandidateId&&workflowHash(parentSnapshot(episode,item.shotId,item.parentCandidateId,409))!==workflowHash(item.parentCandidateSnapshot||null))fail(409,'重做来源的原版已变化，请重新估价确认');
    const snapshot = shotIdentitySnapshot(episode, shotOf(episode, item.shotId));
    if (workflowHash(snapshot) !== workflowHash(item.subjectSnapshot || null) || await subjectBinding(owner, snapshot) !== (item.subjectReferenceSha256 || null)) fail(409, '主体身份锁已变化，请重新估价确认');
    if (await referenceBinding(owner, item.request) !== item.referenceSha256) fail(409, '参考素材已变化，请重新估价确认');
    const price=currentPrice(item.request);
    if (price.unitPrice !== item.unitPrice || price.currency !== item.currency || price.quoteSha256 !== item.quoteSha256) fail(409, '视频报价、币种或计费参数已变化，请重新估价确认');
    await video.validate(owner,item.request);
  }
  function parentSnapshot(episode,shotId,id,status=422){
    const c=dynamic(episode).candidates.find(c=>c.id===id&&c.shotId===shotId&&c.status==='succeeded'&&c.outputUrl&&/^[a-f0-9]{64}$/.test(c.artifactHash||''));
    if(!c)fail(status,'重做来源不是当前镜头已归档的成功候选');
    return {candidateId:c.id,shotId:c.shotId,artifactHash:c.artifactHash,operationId:c.operationId||null,assetId:c.assetId||null,assetVersionId:c.assetVersionId||null,source:c.source||'generated'};
  }
  const archived=(attempt,candidate)=>attempt?.status==='succeeded'&&candidate?.status==='succeeded'&&candidate.outputUrl&&/^[a-f0-9]{64}$/.test(candidate.artifactHash||'');
  const api = {
    async estimate(owner, projectId, episodeId, body) {
      const project = await get(owner, projectId); revision(project, body.expectedRevision);
      const episode = episodeOf(project, episodeId);
      if (!episode.shots.length) fail(409, '请先保存分镜');
      const ids = body.shotIds || episode.shots.map(s => s.id);
      if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) fail(422, '请选择不重复的镜头');
      if ((body.prompt!==undefined||body.parentCandidateId!==undefined)&&ids.length!==1) fail(422, '修改提示词或返修时请只选择一个镜头');
      if(body.parentCandidateId!==undefined&&(typeof body.parentCandidateId!=='string'||!/^[A-Za-z0-9._:-]{1,200}$/.test(body.parentCandidateId)))fail(422,'重做来源编号无效');
      const items = [];
      for (const shotId of ids) {
        const shot = shotOf(episode, shotId);
        if (shot.invalidatedAt) fail(409, '镜头引用已变化，请先重新确认分镜');
        const identity = identityVideoRequest(episode, shot, requestFor(shot, body));
        const request = video.prepare ? await video.prepare(owner, identity.request) : identity.request;
        const parent = body.parentCandidateId ? parentSnapshot(episode,shotId,body.parentCandidateId) : null;
        await video.validate(owner, request);
        const price = currentPrice(request);
        items.push({ shotId, shotSha256: shotFingerprint(shot), referenceSha256: await referenceBinding(owner, request), request,
          subjectSnapshot: identity.subjectSnapshot, subjectReferenceSha256: await subjectBinding(owner, identity.subjectSnapshot),
          parentCandidateId: parent?.candidateId || null, ...(parent?{parentCandidateSnapshot:parent}:{}), ...price, durationSeconds: request.duration, estimatedCost: Math.round(price.unitPrice * 1e6) * request.duration / 1e6 });
      }
      if (new Set(items.map(item=>item.currency)).size !== 1) fail(503, '同一次估价不能混用币种');
      const expiresAt=Math.min(Date.parse(now())+30*60*1000,...items.filter(item=>item.expiresAt).map(item=>Date.parse(item.expiresAt)));
      const estimate = { id: `estimate-${randomUUID()}`, model: items[0].request.model, currency: items[0].currency, items,
        total: items.reduce((sum,item)=>sum+Math.round(item.estimatedCost*1e6),0)/1e6, createdAt: now(), expiresAt: new Date(expiresAt).toISOString() };
      estimate.sha256 = workflowHash(estimate);
      const next = await update(project, episodeId, e => { e.dynamic = dynamic(e); e.dynamic.estimates.push(estimate); });
      return { project: next, estimate };
    },
    async confirm(owner, projectId, episodeId, body) {
      const project = await get(owner, projectId); revision(project, body.expectedRevision);
      const episode = episodeOf(project, episodeId), state = dynamic(episode);
      const estimate = state.estimates.find(e => e.id === body.estimateId && e.sha256 === body.estimateSha256);
      if (!estimate || !estimate.items?.every(i => i.request) || Date.parse(estimate.expiresAt) <= Date.parse(now())) fail(409, '估价不存在、已过期或不是当前执行版本，请重新估价');
      for (const item of estimate.items) await validateItem(owner, episode, item);
      const existing = state.confirmations.find(c => c.estimateId === estimate.id && c.confirmedBy === (actor || owner));
      if (existing) return { project, confirmation: existing };
      const confirmation = { id: `confirm-${randomUUID()}`, estimateId: estimate.id, estimateSha256: estimate.sha256, amount: estimate.total, currency: estimate.currency,
        confirmedAt: now(), confirmedBy: actor || owner, consumedShotIds: [] };
      const next = await update(project, episodeId, e => { e.dynamic = dynamic(e); e.dynamic.confirmations.push(confirmation); });
      return { project: next, confirmation };
    },
    async submit(owner, projectId, episodeId, shotId, body) {
      let project = await get(owner, projectId);
      const episode = episodeOf(project, episodeId), state = dynamic(episode);
      const confirmation = state.confirmations.find(c => c.id === body.confirmationId);
      if (!confirmation) fail(409, '请先确认本次费用');
      if(confirmation.confirmedBy !== (actor || owner))fail(403,'费用确认仅允许原确认账号提交，请重新确认');
      const estimate = state.estimates.find(e => e.id === confirmation.estimateId && e.sha256 === confirmation.estimateSha256);
      const item = estimate?.items.find(i => i.shotId === shotId);
      if (!item?.request) fail(409, '费用确认不包含此镜头，请重新估价');
      const existing = (project.videoAttempts || []).find(a => a.episodeId === episodeId && a.shotId === shotId && a.costConfirmationId === confirmation.id);
      if (existing) return api.status(owner, projectId, episodeId);
      revision(project, body.expectedRevision);
      if (Date.parse(estimate.expiresAt) <= Date.parse(now())) fail(409, '估价已过期，请重新确认');
      await validateItem(owner, episode, item);
      for (const prior of (project.videoAttempts || []).filter(a=>a.episodeId===episodeId && a.shotId===shotId && a.recoveryReceipt?.outcome==='operator_confirmed_no_task')) {
        const observed=await video.get(owner,prior.operationId,prior);
        if (observed?.recoveryConflict) { await api.status(owner,projectId,episodeId); fail(409,'原未提交核查已与供应商任务号冲突，请先核对原操作'); }
        if (!observed || observed.status!=='failed' || observed.safeNoSubmission!==true) fail(409,'原未提交结论尚未重新核对，不能创建新的付费操作');
      }
      const unresolved = (project.videoAttempts || []).find(a => a.episodeId === episodeId && a.shotId === shotId && ACTIVE.includes(a.status));
      if (unresolved) fail(409, '此镜头已有进行中或结果未知的任务，请先查询核对', 'MANDRAMA_VIDEO_PENDING');
      const operationId = 'mv-' + workflowHash({ owner, projectId, episodeId, shotId, confirmationId: confirmation.id }).slice(0, 40);
      const attempt = { id: operationId, operationId, projectId, episodeId, shotId, candidateId: `candidate-${operationId}`, costConfirmationId: confirmation.id,
        request: item.request, requestSha256: workflowHash(item.request), shotSha256: item.shotSha256, referenceSha256: item.referenceSha256, parentCandidateId: item.parentCandidateId,...(item.parentCandidateSnapshot?{parentCandidateSnapshot:structuredClone(item.parentCandidateSnapshot)}:{}),
        estimatedCost: item.estimatedCost, currency:item.currency, quoteId:item.quoteId, quoteSha256:item.quoteSha256, provider: item.request.provider || 'model-relay', status: 'reserved', submittedBy: actor || owner,...(reserveGeneration&&owner.startsWith('team:')?{teamQuotaRequired:true,quotaReservationPending:true}:{}), createdAt: now() };
      const candidate = { id: attempt.candidateId, attemptId: operationId, operationId, shotId, shotSha256: item.shotSha256, parentCandidateId: item.parentCandidateId,...(item.parentCandidateSnapshot?{parentCandidateSnapshot:structuredClone(item.parentCandidateSnapshot)}:{}),
        provider: attempt.provider, model: item.request.model, motionPrompt: item.request.prompt, duration: item.request.duration, status: 'reserved', selected: false, outputUrl: null, artifactHash: null, createdAt: now() };
      project = await update(project, episodeId, (e, p) => {
        e.dynamic = dynamic(e); e.dynamic.confirmations.find(c => c.id === confirmation.id).consumedShotIds.push(shotId);
        e.dynamic.candidates.push(candidate); p.videoAttempts = [...(p.videoAttempts || []), attempt];
      });
      // The provider bridge reserves a unique local video task before any paid IO.
      // Failure here never creates a fresh business operation or repeats a POST.
      let reservation;
      try {
        if(reserveGeneration&&owner.startsWith('team:'))try{reservation=await reserveGeneration({owner,projectId,kind:'video',attemptId:operationId,requestSha256:attempt.requestSha256});project=await update(await get(owner,projectId),episodeId,(_e,p)=>{p.videoAttempts.find(a=>a.id===operationId).quotaReservationPending=false;});}catch(error){error.safeNoSubmission=true;throw error;}
        try{await authorize();await validateItem(owner,episodeOf(await get(owner,projectId),episodeId),item);}catch(error){error.safeNoSubmission=true;throw error;}
        await video.submit(owner, item.request, operationId);
      }
      catch (error) {
        if(error.safeNoSubmission===true&&reservation?.release)try{await reservation.release();}catch{}
        const recorded = await video.get(owner, operationId, attempt).catch(() => null);
        if (!recorded) {
          const fresh = await get(owner, projectId);
          await update(fresh, episodeId, (e, p) => {
            const status = error.safeNoSubmission === true ? 'failed' : 'unknown';
            p.videoAttempts.find(a => a.id === operationId).status = status;
            if(error.safeNoSubmission===true)p.videoAttempts.find(a=>a.id===operationId).safeNoSubmission=true;
            Object.assign(dynamic(e).candidates.find(c => c.id === candidate.id), { status, error: status === 'failed' ? String(error.message).slice(0, 500) : '提交状态待核对，禁止重复生成' });
          });
        }
        // status() returns persisted error details; callers retain their operation ID.
      }
      return api.status(owner, projectId, episodeId);
    },
    async status(owner, projectId, episodeId) {
      let project = await get(owner, projectId);
      const attempts = (project.videoAttempts || []).filter(a => a.episodeId === episodeId && a.operationId);
      const observations = [];
      for (const attempt of attempts) {
        if(archived(attempt,dynamic(episodeOf(project,episodeId)).candidates.find(c=>c.id===attempt.candidateId)))continue;
        let task;
        try { task = await video.get(owner, attempt.operationId, attempt); }
        catch { task = { id: attempt.operationId, status: attempt.status === 'succeeded' ? 'succeeded' : 'unknown', phase: 'query_failed', error: '状态查询暂时失败，请刷新原任务；不要重新提交' }; }
        if (task) observations.push({ attempt, task });
        else if (attempt.status === 'reserved') observations.push({ attempt, task: { id: attempt.operationId, phase: 'submission_unknown', status: 'submitting', error: '业务操作已登记，但供应提交记录未找到；请核对，禁止重复生成' } });
      }
      const patch = p => {
        const e = episodeOf(p, episodeId); e.dynamic = dynamic(e);
        for (const { attempt, task } of observations) {
          const a = p.videoAttempts.find(v => v.id === attempt.id), c = e.dynamic.candidates.find(v => v.id === attempt.candidateId);
          if (!a || !c) continue;
          if(archived(a,c))continue;
          const status = task.phase === 'submission_unknown' ? 'unknown' : task.status;
          if (task.phase === 'query_failed' && c.status === 'succeeded') continue;
          const success = status === 'succeeded' && task.videoUrl && task.artifactHash;
          Object.assign(a, { status: status === 'succeeded' && !success ? 'archiving' : status, providerTaskId: task.providerTaskId || null, progress: task.progress || 0, error: task.error || null });
          if (task.safeNoSubmission === true && task.recoveryReceipt?.outcome === 'operator_confirmed_no_task') Object.assign(a,{safeNoSubmission:true,recoveryReceipt:task.recoveryReceipt});
          if (task.recoveryConflict === true) Object.assign(a,{safeNoSubmission:false,recoveryConflict:true});
          Object.assign(c, { status: a.status, progress: a.progress, error: a.error, outputUrl: success ? task.videoUrl : null, downloadUrl: success ? task.downloadUrl : null,
            artifactHash: success ? task.artifactHash : null, artifactVersion: 1, durationSeconds: task.durationSeconds || attempt.request.duration, lastFrameUrl: task.lastFrameUrl || null, videoTaskId: task.id });
        }
      };
      const next = structuredClone(project); patch(next);
      if (workflowHash(next) !== workflowHash(project)) {
        try { project = await store.save(next, { expectedRevision: project.revision }); }
        catch (error) { if (error.statusCode !== 409 && error.status !== 409) throw error; project = await get(owner, projectId); }
      }
      const candidates = dynamic(episodeOf(project, episodeId)).candidates;
      return { project, candidates, candidate: candidates.at(-1) || null, attempt: project.videoAttempts?.filter(a => a.episodeId === episodeId).at(-1) || null };
    },
    async select(owner, projectId, episodeId, shotId, candidateId, body) {
      const project = await get(owner, projectId); revision(project, body.expectedRevision);
      const episode = episodeOf(project, episodeId), shot = shotOf(episode, shotId);
      const candidate = dynamic(episode).candidates.find(c => c.shotId === shotId && c.id === candidateId);
      if (!candidate || candidate.status !== 'succeeded' || !candidate.outputUrl || !candidate.artifactHash) fail(409, '此候选尚未成功归档，不能定稿');
      if (candidate.staleAt || candidate.shotSha256 !== shotFingerprint(shot)) fail(409, '此候选已因镜头修订过期，请生成当前版本');
      const next = await update(project, episodeId, e => {
        e.dynamic = dynamic(e);
        for (const c of e.dynamic.candidates) if (c.shotId === shotId) c.selected = c.id === candidateId;
        e.dynamic.selectionHistory = [...(e.dynamic.selectionHistory || []), { shotId, candidateId, selectedBy: actor || owner, at: now() }];
        invalidateDelivery(e, '镜头定稿已变化');
      });
      return { project: next, candidate: dynamic(episodeOf(next, episodeId)).candidates.find(c => c.id === candidateId) };
    }
  };
  return api;
}
