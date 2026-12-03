import {normalizeShot} from '../../mandrama-store.js';

const fields=['framing','camera','composition','action','sound','dialogue','transition','durationSeconds','entryState','exitState','purpose','imagePrompt','storyboardPrompt','assetIds'];
const allowed=new Set(['id',...fields,'continuity','motionPrompt','videoPrompt']);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fail=message=>Object.assign(Error(message),{statusCode:422,expose:true});

// Reuses the current shot normalization and invalidation semantics. A targeted
// Agent edit keeps the other shots, original candidates and delivery history.
export function patchEpisodeStoryboard(episode,patches,{now=()=>new Date().toISOString()}={}){
  if(!Array.isArray(patches)||!patches.length||patches.length>1000)throw fail('请提供需要修改的已有镜头');
  const next=structuredClone(episode),ids=new Set(),changed=new Set(),at=now();
  for(const patch of patches){
    if(!patch||typeof patch!=='object'||Array.isArray(patch)||typeof patch.id!=='string'||!patch.id||ids.has(patch.id)||Object.keys(patch).some(k=>!allowed.has(k)))throw fail('逐镜修改仅接受已有镜头编号和可编辑字段');
    ids.add(patch.id);const i=next.shots.findIndex(s=>s.id===patch.id);if(i<0)throw fail('逐镜修改不能创建或替换其他镜头');
    if(patch.assetIds!==undefined&&(!Array.isArray(patch.assetIds)||patch.assetIds.some(id=>typeof id!=='string'||!id)))throw fail('镜头素材编号无效');
    if(patch.durationSeconds!==undefined&&(!Number.isFinite(patch.durationSeconds)||patch.durationSeconds<.5||patch.durationSeconds>15))throw fail('镜头时长必须在0.5到15秒之间');
    const before=next.shots[i],request={...before,...patch};
    // The two prompt names are aliases; an explicit new videoPrompt must not
    // be hidden by the previous normalized motionPrompt (and conversely).
    if(patch.videoPrompt!==undefined&&patch.motionPrompt===undefined)request.motionPrompt=patch.videoPrompt;
    if(patch.motionPrompt!==undefined&&patch.videoPrompt===undefined)request.videoPrompt=patch.motionPrompt;
    if(patch.imagePrompt!==undefined&&patch.storyboardPrompt===undefined)request.storyboardPrompt=patch.imagePrompt;
    if(patch.storyboardPrompt!==undefined&&patch.imagePrompt===undefined)request.imagePrompt=patch.storyboardPrompt;
    const staticChanged=fields.some(k=>!same(before[k],request[k])),motionChanged=!same(before.motionPrompt,request.motionPrompt),continuityChanged=!same(before.continuity,request.continuity);
    if(!staticChanged&&!motionChanged&&!continuityChanged)continue;
    changed.add(before.id);next.shots[i]=normalizeShot({...request,version:Math.max(1,Number(before.version)||1)+1,...(staticChanged?{staticFrame:null,staticCandidates:[],staticApprovedAt:null,staticApprovedBy:null,invalidatedAt:null,invalidationReason:''}:{})},i);
    // Old source trims refer to the previous candidate and must be explicitly
    // confirmed again after a changed shot receives a new selected candidate.
    delete next.shots[i].timelineTrim;
  }
  if(changed.size){
    if(next.dynamic)next.dynamic.candidates=(next.dynamic.candidates||[]).map(c=>changed.has(c.shotId)?{...c,selected:false,staleAt:at,needsReview:true}:c);
    if(next.delivery)next.deliveryHistory=[...(next.deliveryHistory||[]),{...next.delivery,staleReason:'镜头已修改'}];
    next.delivery=null;next.roughcut=null;if(next.render)next.render={...next.render,status:'stale',staleReason:'镜头已修改'};
  }
  return {episode:next,changedShotIds:[...changed]};
}
