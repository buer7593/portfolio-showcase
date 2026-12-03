// Only timeline source values participate. Project names, generation progress,
// render status and revision changes must not erase an editor draft.
export function timelineClips(episode){
  return (episode?.shots||[]).map(shot=>({
    shotId:shot.id,durationSeconds:Number(shot.durationSeconds)||3,
    trim:shot.timelineTrim?{candidateId:shot.timelineTrim.candidateId,inSeconds:shot.timelineTrim.inSeconds,outSeconds:shot.timelineTrim.outSeconds}:null
  }));
}
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function createTimelineDraft(projectId,episode){
  const clips=timelineClips(episode);
  return {projectId,episodeId:episode?.id,base:clips,clips,conflict:false};
}
export function reconcileTimelineDraft(state,projectId,episode){
  if(state.projectId!==projectId||state.episodeId!==episode?.id)return createTimelineDraft(projectId,episode);
  const remote=timelineClips(episode);
  if(equal(state.base,remote))return state.conflict?{...state,conflict:false}:state;
  if(equal(state.clips,state.base)||equal(state.clips,remote))return createTimelineDraft(projectId,episode);
  return state.conflict?state:{...state,conflict:true};
}

export function mediaEditSettings(episode){
  return structuredClone(episode?.dynamic?.editSettings||{schemaVersion:1,subtitlesEnabled:episode?.render?.request?.subtitlesEnabled!==false,subtitleMode:'dialogue',cues:[],soundtrack:null,originalVolume:episode?.render?.request?.originalVolume??1});
}
export function createMediaEditDraft(projectId,episode){
  const settings=mediaEditSettings(episode);return {projectId,episodeId:episode?.id,base:settings,settings,conflict:false};
}
export function reconcileMediaEditDraft(state,projectId,episode){
  if(state.projectId!==projectId||state.episodeId!==episode?.id)return createMediaEditDraft(projectId,episode);
  const remote=mediaEditSettings(episode);
  if(equal(state.base,remote))return state.conflict?{...state,conflict:false}:state;
  if(equal(state.settings,state.base)||equal(state.settings,remote))return createMediaEditDraft(projectId,episode);
  return state.conflict?state:{...state,conflict:true};
}
