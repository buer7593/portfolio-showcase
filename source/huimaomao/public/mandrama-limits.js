// Planning limits are distinct from provider generation and actual film duration.
export const MANDRAMA_LIMITS=Object.freeze({
  seriesPlanning:Object.freeze({minEpisodes:1,maxEpisodes:500,minTargetSeconds:1,maxTargetSeconds:3600}),
  delivery:Object.freeze({minClips:1,maxClips:100,maxDurationSeconds:7200})
});
const invalid=message=>Object.assign(Error(message),{statusCode:422,code:'MANDRAMA_LIMIT_EXCEEDED'});
export function seriesPlanSize(body,project){
  const episodeCount=body.episodeCount??(project.episodes?.length||1);
  const targetDurationSeconds=body.targetDurationSeconds??60;
  const p=MANDRAMA_LIMITS.seriesPlanning;
  if(!Number.isSafeInteger(episodeCount)||episodeCount<p.minEpisodes||episodeCount>p.maxEpisodes)throw invalid('总集数需为1至500的整数');
  if(!Number.isSafeInteger(targetDurationSeconds)||targetDurationSeconds<p.minTargetSeconds||targetDurationSeconds>p.maxTargetSeconds)throw invalid('单集目标时长需为1至3600秒的整数');
  return {episodeCount,targetDurationSeconds};
}
export function assertDeliveryBounds(clips){
  const limits=MANDRAMA_LIMITS.delivery;
  if(!Array.isArray(clips)||clips.length<limits.minClips||clips.length>limits.maxClips)throw invalid('交付需包含1至100个镜头');
  let knownDuration=0;
  for(const clip of clips){
    const length=clip?.outSeconds!=null?clip.outSeconds-(clip.inSeconds??0):clip?.durationSeconds;
    if(typeof length==='number'&&Number.isFinite(length)&&length>0)knownDuration+=length;
  }
  if(knownDuration>limits.maxDurationSeconds)throw invalid('成片总时长不能超过两小时');
  // Actual source durations and ranges still require media probing before render.
}
