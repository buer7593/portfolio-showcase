import {hashCanonicalJson as hash} from './security.js';
import {HttpError} from './errors.js';
const fail=()=>{throw Object.assign(new HttpError(502,'element_views_unverified','多视角结果缺少实际图片版本、原操作或人工确认绑定'),{retryable:false});};
const same=(a,b)=>hash(a??null)===hash(b??null);
export function verifyElementViews({owner,tool,args,result}){
  if(result.projectId!==args.projectId||result.actor!==owner||!Number.isSafeInteger(result.revision)||result.revision<1||result.generated!==false||result.providerCalls!==0)fail();
  const rows=tool.name.endsWith('_get')?result.sets:[result.receipt];if(!Array.isArray(rows))fail();
  for(const r of rows){
    if(!r||r.kind!=='project-element-views'||r.projectId!==args.projectId||r.generated!==false||r.providerCalls!==0||r.identityReviewed!==true||!r.actor||!Array.isArray(r.identityLocks)||!['character','scene','prop'].includes(r.elementKind)||!Number.isSafeInteger(r.revision)||r.revision>result.revision||!Array.isArray(r.views)||r.views.length<1||r.views.length>6||r.requestSha256!==hash({actor:r.actor,projectId:args.projectId,request:r.request}))fail();
    const {sha256,...original}=r;if(sha256!==hash(original))fail();
    const image=v=>v&&typeof v.assetId==='string'&&typeof v.assetVersionId==='string'&&/^[a-f0-9]{64}$/.test(v.sha256||'')&&Number.isSafeInteger(v.width)&&v.width>0&&Number.isSafeInteger(v.height)&&v.height>0&&typeof v.mime==='string'&&v.mime.startsWith('image/')&&v.url==='/api/asset-library/media?'+new URLSearchParams({id:v.assetId,assetVersionId:v.assetVersionId,projectId:args.projectId,variant:'original'});
    const ref=v=>({assetId:v.assetId,assetVersionId:v.assetVersionId,sha256:v.sha256});
    if(!image(r.source)||r.views.some(v=>typeof v.label!=='string'||!v.label.trim()||!image(v.image))||new Set(r.views.map(v=>v.image.sha256)).size!==r.views.length||new Set(r.views.map(v=>v.label)).size!==r.views.length||!same(ref(r.source),r.request.source)||!same(r.views.map(v=>({label:v.label,binding:ref(v.image)})),r.request.views.map(v=>({...v,label:v.label.trim()})))||r.request.identityReviewed!==true||r.elementKind!==r.request.kind)fail();
    if(tool.name.endsWith('_get')&&r.source.assetId!==args.sourceAssetId||tool.name.endsWith('_status')&&r.operationId!==args.operationId)fail();
    if(tool.name.endsWith('_save')){const {projectId,...request}=args;if(r.actor!==owner||r.operationId!==args.operationId||!same(r.request,request))fail();}
  }
  return{verified:true,toolId:tool.name,toolVersion:tool.version,status:tool.name.endsWith('_save')?'saved':'read',generated:false};
}
