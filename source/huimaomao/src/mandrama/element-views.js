import {workflowHash} from './video-workflow.js';

const ID=/^[A-Za-z0-9._:-]{1,200}$/,SHA=/^[a-f0-9]{64}$/;
const validId=value=>typeof value==='string'&&ID.test(value);
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode,code:'PROJECT_ELEMENT_VIEWS',expose:true});
function strict(value,keys){if(!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).some(k=>!keys.includes(k)))throw fail(422,'多视角参数包含不支持字段');}
function binding(value){strict(value,['assetId','assetVersionId','sha256']);if(!validId(value.assetId)||!validId(value.assetVersionId)||typeof value.sha256!=='string'||!SHA.test(value.sha256))throw fail(422,'多视角图片需绑定实际素材、不可变版本及SHA');return structuredClone(value);}

/** References existing decoded images only. Does not generate views or replace
 * a master/identity lock. Human correspondence review remains explicit. */
export function createProjectElementViews({store,authorize,resolveImage,now=()=>new Date().toISOString()}){
  async function project(ctx,write=false){await authorize(write);const p=await store.findById(ctx.owner,ctx.projectId);if(!p||p.status==='archived'||p.archivedAt)throw fail(404,'项目不存在或已归档');return p;}
  const publicResult=(ctx,p,receipt)=>({projectId:p.id,revision:p.revision,actor:ctx.actor,receipt:structuredClone(receipt),generated:false,providerCalls:0});
  async function actual(ctx,p,value){const ref=binding(value),image=await resolveImage({...ctx,project:p,binding:ref});if(image.projectId!==p.id||image.assetId!==ref.assetId||image.assetVersionId!==ref.assetVersionId||image.sha256!==ref.sha256||!Number.isSafeInteger(image.width)||image.width<1||!Number.isSafeInteger(image.height)||image.height<1)throw fail(409,'多视角实际图片与当前项目、版本或SHA不一致');return{...ref,width:image.width,height:image.height,mime:image.mime,url:'/api/asset-library/media?'+new URLSearchParams({id:ref.assetId,assetVersionId:ref.assetVersionId,projectId:p.id,variant:'original'})};}
  return{async run({owner,actor,projectId,action,body={}}){
    const ctx={owner,actor,projectId},p=await project(ctx,action==='save'),history=p.elementViewOperations||[];
    if(action==='get'){
      strict(body,['sourceAssetId','operationId']);
      if(body.operationId){if(!validId(body.operationId))throw fail(422,'多视角操作编号无效');const r=history.find(r=>r.operationId===body.operationId);if(!r)throw fail(404,'未找到原多视角保存记录；不会重新保存');return publicResult(ctx,p,r);}
      if(!validId(body.sourceAssetId))throw fail(422,'请选择当前项目的原图');
      return{projectId:p.id,revision:p.revision,actor,generated:false,providerCalls:0,sets:history.filter(r=>r.source.assetId===body.sourceAssetId).map(r=>structuredClone(r))};
    }
    if(action!=='save')throw fail(404,'多视角操作不存在');
    strict(body,['operationId','expectedRevision','kind','source','views','identityReviewed']);
    if(!validId(body.operationId)||body.operationId.length<8||!Number.isSafeInteger(body.expectedRevision)||!['character','scene','prop'].includes(body.kind)||body.identityReviewed!==true||!Array.isArray(body.views)||body.views.length<1||body.views.length>6)throw fail(422,'请核对1至6张实际视角图片及其与原图的对应关系');
    const requestSha256=workflowHash({actor,projectId,request:body}),prior=history.find(r=>r.operationId===body.operationId);
    if(prior){if(prior.requestSha256!==requestSha256||prior.actor!==actor)throw fail(409,'多视角操作号不能用于其他输入或账号');return publicResult(ctx,p,prior);}
    if(body.expectedRevision!==p.revision)throw fail(409,'项目已更新，多视角草稿保留，请读取原操作或最新项目');
    if(history.length>=200)throw fail(409,'项目已保留200次多视角记录，原历史保持');
    const source=await actual(ctx,p,body.source),views=[],labels=new Set(),hashes=new Set();
    for(const row of body.views){
      strict(row,['label','binding']);if(typeof row.label!=='string'||!row.label.trim()||row.label.length>40||row.label.includes('\0')||labels.has(row.label.trim()))throw fail(422,'视角名称不能为空或重复，最多40字');
      const image=await actual(ctx,p,row.binding);if(hashes.has(image.sha256))throw fail(422,'同一图片不能冒充多个独立视角');labels.add(row.label.trim());hashes.add(image.sha256);views.push({label:row.label.trim(),image});
    }
    const identityLocks=(p.episodes||[]).flatMap(e=>(e.assets||[]).filter(a=>a.identityLock?.assetId===source.assetId&&a.identityLock?.assetVersionId===source.assetVersionId&&a.identityLock?.sha256===source.sha256).map(a=>structuredClone(a.identityLock)));
    const receipt={kind:'project-element-views',operationId:body.operationId,actor,projectId,elementKind:body.kind,source,views,identityLocks,identityReviewed:true,reviewedAt:now(),request:structuredClone(body),requestSha256,revision:p.revision+1,generated:false,providerCalls:0};receipt.sha256=workflowHash(receipt);
    await project(ctx,true);const next=await store.save({...p,elementViewOperations:[...history,receipt]},{expectedRevision:p.revision,allowElementViewWrite:true});
    return publicResult(ctx,next,receipt);
  }};
}
