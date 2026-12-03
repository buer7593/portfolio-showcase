// The browser journal is an operation locator, never permission to repeat a write.
export function deliveryRestoreKey(projectId,episodeId){
  return 'hmm-delivery-restore:v1:'+encodeURIComponent(projectId)+':'+encodeURIComponent(episodeId);
}
export function readDeliveryRestore(storage,key,projectId,episodeId){
  try{
    const raw=storage.getItem(key);if(raw===null)return null;
    const value=JSON.parse(raw),body=value?.body;
    const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(v);
    const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
    if(value.projectId!==projectId||value.episodeId!==episodeId||!body||!id(body.operationId)||!id(body.renderId)
      ||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0||!sha(body.artifactHash)||!sha(body.inputSha256)||body.restoreTimeline!==true)throw Error('invalid journal');
    return value;
  }catch{return {unverified:true};}
}
export function verifiedDeliveryRestore(result,pending){
  const receipt=result?.receipt,body=pending?.body;
  if(!body||receipt?.kind!=='delivery-version-restore'||receipt.operationId!==body.operationId
    ||receipt.projectId!==pending.projectId||receipt.episodeId!==pending.episodeId||receipt.renderId!==body.renderId
    ||receipt.artifactHash!==body.artifactHash||receipt.inputSha256!==body.inputSha256||receipt.revision!==body.expectedRevision+1
    ||!receipt.actor||result.generated!==false||result.project?.id!==pending.projectId||result.project.revision<receipt.revision)return null;
  const episode=result.project.episodes?.find(e=>e.id===pending.episodeId);
  return episode?.dynamic?.deliveryRestorations?.some(r=>JSON.stringify(r)===JSON.stringify(receipt))?episode:null;
}
