import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {createMandramaVideoWorkflow,workflowHash,shotFingerprint} from './video-workflow.js';
import {createVideoDeliveryService} from './video-delivery.js';
import {MANDRAMA_LIMITS,assertDeliveryBounds} from '../../public/mandrama-limits.js';

const fail=(message,statusCode=409)=>Object.assign(new Error(message),{statusCode,code:'MANDRAMA_PRODUCTION'});
const ownerHash=owner=>createHash('sha256').update(owner).digest('hex').slice(0,32);
const safeId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(id);
export function productionFingerprint(episode,request){return workflowHash({shots:episode.shots.map(s=>({id:s.id,sha256:shotFingerprint(s),invalidatedAt:s.invalidatedAt,...(s.timelineTrim?{timelineTrim:s.timelineTrim}:{})})),selections:(episode.dynamic?.candidates||[]).filter(c=>c.selected).map(c=>({id:c.id,shotId:c.shotId,artifactHash:c.artifactHash,needsReview:c.needsReview,staleAt:c.staleAt})),...(episode.dynamic?.editSettings?{editSettings:episode.dynamic.editSettings}:{}),request});}
const currentCandidate=(shot,candidate)=>shot&&!shot.invalidatedAt&&candidate&&!candidate.needsReview&&!candidate.staleAt&&candidate.shotSha256===shotFingerprint(shot);
export function mediaEditSettings(episode){
  return structuredClone(episode.dynamic?.editSettings||{schemaVersion:1,subtitlesEnabled:episode.render?.request?.subtitlesEnabled!==false,subtitleMode:'dialogue',cues:[],soundtrack:null,originalVolume:episode.render?.request?.originalVolume??1});
}
export function normalizeMediaEditSettings(settings,episode){
  const bad=message=>{throw fail(message,422);};
  const object=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
  const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
  if(!object(settings,['schemaVersion','subtitlesEnabled','subtitleMode','cues','soundtrack','originalVolume'])||settings.schemaVersion!==1||typeof settings.subtitlesEnabled!=='boolean'||!['dialogue','custom'].includes(settings.subtitleMode)||!finite(settings.originalVolume,0,2)||!Array.isArray(settings.cues)||settings.cues.length>100)bad('字幕和混音设置无效，字幕最多100条、音量0至2');
  const ids=new Set(),cues=settings.cues.map(c=>{
    const shot=episode.shots.find(s=>s.id===c?.shotId);
    if(!object(c,['id','shotId','inSeconds','outSeconds','text'])||!safeId(c.id)||ids.has(c.id)||!shot||!finite(c.inSeconds,0,shot.durationSeconds)||!finite(c.outSeconds,0,shot.durationSeconds)||c.outSeconds-c.inSeconds<.05||typeof c.text!=='string'||!c.text.trim()||c.text.length>500||c.text.includes('\0'))bad('字幕需绑定当前镜头，保留至少0.05秒且不超过源镜头时长，每条最多500字');
    ids.add(c.id);return {id:c.id,shotId:c.shotId,inSeconds:c.inSeconds,outSeconds:c.outSeconds,text:c.text.trim()};
  });
  let soundtrack=null;
  if(settings.soundtrack!=null){
    const t=settings.soundtrack,total=episode.shots.reduce((n,s)=>n+(s.timelineTrim?s.timelineTrim.outSeconds-s.timelineTrim.inSeconds:s.durationSeconds),0);
    if(!object(t,['assetId','assetVersionId','sha256','inSeconds','outSeconds','offsetSeconds','volume','loop','fadeInSeconds','fadeOutSeconds'])||!safeId(t.assetId)||(t.assetVersionId!==undefined&&!safeId(t.assetVersionId))||!/^[a-f0-9]{64}$/.test(t.sha256||'')||!finite(t.inSeconds,0,7200)||!finite(t.outSeconds,0,7200)||t.outSeconds-t.inSeconds<.05||!finite(t.offsetSeconds,0,Math.max(0,total-.05))||!finite(t.volume,0,2)||typeof t.loop!=='boolean'||!finite(t.fadeInSeconds,0,7200)||!finite(t.fadeOutSeconds,0,7200))bad('配乐来源、裁切、成片入点或音量无效');
    const played=t.loop?total-t.offsetSeconds:Math.min(t.outSeconds-t.inSeconds,total-t.offsetSeconds);
    if((t.loop&&t.outSeconds-t.inSeconds>120)||t.fadeInSeconds>played||t.fadeOutSeconds>played)bad('循环源片段最长120秒，淡入淡出不能超过实际播放长度');
    soundtrack={...t};
  }
  return {schemaVersion:1,subtitlesEnabled:settings.subtitlesEnabled,subtitleMode:settings.subtitleMode,cues,soundtrack,originalVolume:settings.originalVolume};
}
export function publicProductionProject(project){
  const copy=structuredClone(project);delete copy.owner;
  for(const episode of copy.episodes||[])for(const record of [episode.delivery,...(episode.deliveryHistory||[])])if(record)delete record.storageFile;
  return copy;
}

export function createMandramaProductionService({store,provider,prices,resolveReferences,resolveAudio,listAudioAssets,resolveVideoAsset,listVideoAssets,registerVideoAsset,reserveGeneration,authorizeWrite,rootDir,ffmpegPath='ffmpeg',ffprobePath='ffprobe'}){
  const jobs=new Map();
  async function projectFor(owner,id){const project=await store.findById(owner,id);if(!project)throw fail('项目不存在或无权访问',404);return project;}
  function episodeFor(project,id){const e=project.episodes.find(e=>e.id===id);if(!e)throw fail('分集不存在',404);return e;}
  async function validateSoundtrack(owner,projectId,episodeId,settings,{pin=false,user}={}){
    const track=settings.soundtrack;if(!track)return;
    if(!resolveAudio)throw fail('配乐素材解析暂不可用',503);
    const source=await resolveAudio(track.assetId,{owner,projectId,episodeId,expectedSha256:track.sha256,...(track.assetVersionId?{assetVersionId:track.assetVersionId}:{}),pin,user,actor:String(user?.username||owner)});
    if(source.sha256!==track.sha256||!Number.isFinite(source.durationSeconds)||track.outSeconds>source.durationSeconds+.04)throw fail('配乐来源已变化或裁切超出实际音频，请重新选择');
    if(pin&&source.assetVersionId)track.assetVersionId=source.assetVersionId;
  }
  function saveSettings(next,episodeId,settings,actor,operationId,requestSha256){
    const ep=episodeFor(next,episodeId),history=ep.dynamic.mediaEdits||[];
    if(history.length>=50)throw fail('本集已达到50次音轨字幕设置记录，原历史保留',422);
    const receipt={kind:'media-edit-settings',operationId,actor,projectId:next.id,episodeId,requestSha256,settingsSha256:workflowHash(settings),settings:structuredClone(settings),revision:next.revision+1,savedAt:new Date().toISOString()};
    ep.dynamic.editSettings=structuredClone(settings);ep.dynamic.mediaEdits=[...history,receipt];return receipt;
  }
  async function editSettings(owner,user,project,episodeId,body){
    if(Object.keys(body).some(k=>!['settings','expectedRevision','operationId'].includes(k))||!Number.isSafeInteger(body.expectedRevision)||!safeId(body.operationId))throw fail('请提供当前版本与设置操作编号',422);
    const actor=String(user?.username||owner),requestSha256=workflowHash({actor,projectId:project.id,episodeId,...body}),ep=episodeFor(project,episodeId),prior=ep.dynamic?.mediaEdits?.find(r=>r.operationId===body.operationId);
    if(prior){if(prior.requestSha256!==requestSha256)throw fail('设置操作编号不能用于不同参数或账号');return {project,receipt:prior,reused:true,generated:false};}
    if(project.archivedAt||project.status==='archived'||ep.render?.status==='running')throw fail('归档或正在合成的项目不能保存设置');
    if(body.expectedRevision!==project.revision)throw fail('项目已变化，本地设置保留，请载入最新状态后再保存');
    const settings=normalizeMediaEditSettings(body.settings,ep);await validateSoundtrack(owner,project.id,episodeId,settings,{pin:true,user});
    if(authorizeWrite)await authorizeWrite(user,project.id,owner);
    const next=structuredClone(project),target=episodeFor(next,episodeId),receipt=saveSettings(next,episodeId,settings,actor,body.operationId,requestSha256);
    if(target.delivery){target.deliveryHistory=[...(target.deliveryHistory||[]),target.delivery];target.delivery=null;}
    if(target.render)target.render={...target.render,status:'stale',staleReason:'音轨或字幕设置已修改，请重新合成'};
    return {project:await store.save(next,{expectedRevision:project.revision}),receipt,reused:false,generated:false};
  }
  async function referencedVideo(owner,candidate,projectId){
    if(!resolveVideoAsset)throw fail('资产库视频引用暂不可用',503);
    const source=await resolveVideoAsset(owner,candidate.assetId,{projectId,...(candidate.assetVersionId!==undefined?{assetVersionId:candidate.assetVersionId}:{})});
    if(source.sha256!==candidate.artifactHash)throw fail('源视频内容已变化，请重新引用并确认',409);
    return {buffer:source.buffer,mime:candidate.mime||source.mime||'video/mp4'};
  }
  async function referenceVideo(owner,user,project,episodeId,body){
    const allowed=['expectedRevision','shotId','assetId','assetSha256','operationId'];
    if(Object.keys(body).some(key=>!allowed.includes(key))||!Number.isSafeInteger(body.expectedRevision)
      ||!safeId(body.shotId)||typeof body.assetId!=='string'||!/^[A-Za-z0-9._:-]{1,200}$/.test(body.assetId)
      ||typeof body.assetSha256!=='string'||!/^[a-f0-9]{64}$/.test(body.assetSha256)
      ||typeof body.operationId!=='string'||!/^[A-Za-z0-9._:-]{1,120}$/.test(body.operationId))throw fail('视频引用参数无效',422);
    const episode=episodeFor(project,episodeId),shot=episode.shots.find(s=>s.id===body.shotId);
    if(!shot)throw fail('镜头不存在',404);
    const actor=String(user?.username||owner),requestSha256=workflowHash({actor,projectId:project.id,episodeId,...body});
    const prior=episode.dynamic?.videoReferences?.find(r=>r.operationId===body.operationId);
    if(prior){
      if(prior.requestSha256!==requestSha256)throw fail('引用操作编号不能用于不同参数或账号',409);
      return {project,candidate:episode.dynamic.candidates.find(c=>c.id===prior.candidateId),receipt:prior,reused:true};
    }
    if(project.status==='archived'||project.archivedAt)throw fail('归档项目不能引用视频');
    if(body.expectedRevision!==project.revision)throw fail('项目已变化，请刷新后引用视频',409);
    if(!resolveVideoAsset)throw fail('资产库视频引用暂不可用',503);
    const source=await resolveVideoAsset(owner,body.assetId,{projectId:project.id,actor,user,pin:true});
    if(source.assetId!==body.assetId||source.sha256!==body.assetSha256)throw fail('源视频内容已变化，请重新选择素材',409);
    if(!Number.isFinite(source.durationSeconds)||source.durationSeconds<Number(shot.durationSeconds)-0.04)throw fail('素材时长短于镜头时长，请先调整时间线',422);
    const extension=source.mime==='video/webm'?'.webm':source.mime==='video/quicktime'?'.mov':'.mp4';
    const id='ref-'+workflowHash({actor,projectId:project.id,episodeId,operationId:body.operationId}).slice(0,40);
    const outputUrl=`/api/mandrama/projects/${encodeURIComponent(project.id)}/episodes/${encodeURIComponent(episodeId)}/media?file=${id}${extension}`;
    const candidate={id,shotId:shot.id,source:'asset-library-reference',assetId:source.assetId,...(source.assetVersionId?{assetVersionId:source.assetVersionId}:{}),artifactHash:source.sha256,
      shotSha256:shotFingerprint(shot),status:'succeeded',selected:false,outputUrl,downloadUrl:outputUrl+'&download=1',
      durationSeconds:source.durationSeconds,width:source.width,height:source.height,bytes:source.bytes,mime:source.mime||'video/mp4',sourceExtension:extension,createdAt:new Date().toISOString()};
    const receipt={kind:'video-library-reference',operationId:body.operationId,actor,projectId:project.id,episodeId,shotId:shot.id,
      assetId:source.assetId,...(source.assetVersionId?{assetVersionId:source.assetVersionId}:{}),assetSha256:source.sha256,candidateId:id,requestSha256,revision:project.revision+1,createdAt:candidate.createdAt};
    const next=structuredClone(project),target=episodeFor(next,episodeId);target.dynamic||={estimates:[],confirmations:[],candidates:[]};
    target.dynamic.candidates.push(candidate);target.dynamic.videoReferences=[...(target.dynamic.videoReferences||[]),receipt];
    if(authorizeWrite)await authorizeWrite(user,project.id,owner);
    return {project:await store.save(next,{expectedRevision:project.revision}),candidate,receipt,reused:false};
  }
  async function persist(owner,projectId,episodeId,render,artifact,error,conflicts=0){
    const project=await projectFor(owner,projectId),next=structuredClone(project),episode=episodeFor(next,episodeId);
    if(episode.render?.id!==render.id)return project;
    const current=productionFingerprint(episode,render.request)===render.inputSha256;
    if(artifact&&current){
      const url=`/api/mandrama/projects/${encodeURIComponent(projectId)}/episodes/${encodeURIComponent(episodeId)}/media?file=${render.id}.mp4`;
      episode.delivery={id:render.id,source:'ffmpeg-video-delivery',status:'succeeded',artifactHash:artifact.artifactHash,
        videoUrl:url,downloadUrl:`${url}&download=1`,durationSeconds:artifact.durationSeconds,width:artifact.width,height:artifact.height,bytes:artifact.bytes,
        selectedCandidates:render.request.clips,inputSha256:render.inputSha256,...(artifact.subtitleSha256?{subtitleSha256:artifact.subtitleSha256,subtitleUrl:url.replace('.mp4','.srt')+'&download=1'}:{}),createdAt:new Date().toISOString()};
      episode.render={...render,status:'succeeded',completedAt:new Date().toISOString()};
    }else episode.render={...render,status:'failed',error:current?String(error?.message||'合成失败').slice(0,500):'镜头已变化，本次成片已过期，请重新合成',completedAt:new Date().toISOString()};
    try{return await store.save(next,{expectedRevision:project.revision});}
    catch(error){if(error.statusCode===409&&conflicts<3)return persist(owner,projectId,episodeId,render,artifact,error,conflicts+1);throw error;}
  }
  function artifactPath(owner,projectId,episodeId,renderId){
    if(![projectId,episodeId,renderId].every(safeId))throw fail('成片标识无效',422);
    return path.join(rootDir,ownerHash(owner),projectId,episodeId,renderId);
  }
  async function verifyArtifact(owner,projectId,episodeId,renderId,expectedHash){
    const directory=artifactPath(owner,projectId,episodeId,renderId),file=path.join(directory,'render.mp4');
    const artifact=JSON.parse(await readFile(path.join(directory,'artifact.json'),'utf8'));
    const info=await stat(file),digest=createHash('sha256');for await(const chunk of createReadStream(file))digest.update(chunk);
    if(artifact.renderId!==renderId || artifact.bytes!==info.size || artifact.artifactHash!==digest.digest('hex') || (expectedHash&&artifact.artifactHash!==expectedHash))throw fail('成片完整性检查失败');
    return {...artifact,directory,file};
  }
  function restorationPlan(project,episodeId,renderId){
    const episode=episodeFor(project,episodeId);
    const delivery=[episode.delivery,...(episode.deliveryHistory||[])].find(d=>d?.id===renderId);
    const render=[episode.render,...(episode.renderHistory||[])].find(r=>r?.id===renderId);
    if(!delivery?.videoUrl||delivery.source!=='ffmpeg-video-delivery'||!render?.request||render.inputSha256!==delivery.inputSha256)throw fail('该历史成片缺少可核对的原合成记录，仍可预览下载');
    if(!/^[a-f0-9]{64}$/.test(delivery.artifactHash||'')||!/^[a-f0-9]{64}$/.test(delivery.inputSha256||''))throw fail('历史成片摘要无效');
    const clips=render.request.clips;
    if(!Array.isArray(clips)||!clips.length||clips.length>100||clips.length!==episode.shots.length||new Set(clips.map(c=>c.shotId)).size!==clips.length
      ||workflowHash(clips)!==workflowHash(delivery.selectedCandidates))throw fail('历史成片与原镜头选择不一致');
    const selected=clips.map(clip=>{
      const shot=episode.shots.find(s=>s.id===clip.shotId),candidate=episode.dynamic?.candidates?.find(c=>c.id===clip.candidateId&&c.shotId===clip.shotId);
      if(!currentCandidate(shot,candidate)||candidate.status!=='succeeded'||!candidate.outputUrl||!/^[a-f0-9]{64}$/.test(candidate.artifactHash||''))throw fail('来源镜头内容或定稿已过期，不能恢复该成片；可继续预览历史文件');
      return {shot,candidate};
    });
    const snapshot=render.timelineSnapshot||clips.map(clip=>({shotId:clip.shotId,durationSeconds:selected.find(x=>x.shot.id===clip.shotId).shot.durationSeconds,
      trim:clip.outSeconds==null?null:{candidateId:clip.candidateId,inSeconds:clip.inSeconds??0,outSeconds:clip.outSeconds}}));
    if(!Array.isArray(snapshot)||snapshot.length!==episode.shots.length||new Set(snapshot.map(c=>c.shotId)).size!==snapshot.length)throw fail('历史时间线快照无效');
    const proposed=structuredClone(episode),selectedIds=new Set(selected.map(x=>x.candidate.id));
    if(render.editSettingsSnapshot)proposed.dynamic.editSettings=structuredClone(render.editSettingsSnapshot);else delete proposed.dynamic.editSettings;
    proposed.shots=snapshot.map((clip,index)=>{
      const source=selected.find(x=>x.shot.id===clip.shotId);
      if(!source||clip.durationSeconds!==source.shot.durationSeconds)throw fail('来源镜头时长已变化，不能通过成片恢复覆盖镜头内容');
      const shot={...source.shot,number:index+1};delete shot.timelineTrim;
      if(clip.trim){
        const trim=clip.trim,limit=Number(source.candidate.durationSeconds||source.candidate.duration);
        if(trim.candidateId!==source.candidate.id||!Number.isFinite(trim.inSeconds)||!Number.isFinite(trim.outSeconds)||trim.inSeconds<0||trim.outSeconds-trim.inSeconds<.5||trim.outSeconds>limit)throw fail('历史裁切与来源视频不一致');
        shot.timelineTrim={candidateId:trim.candidateId,inSeconds:trim.inSeconds,outSeconds:trim.outSeconds};
      }
      return shot;
    });
    for(const c of proposed.dynamic.candidates)c.selected=selectedIds.has(c.id);
    if(productionFingerprint(proposed,render.request)!==delivery.inputSha256)throw fail('镜头、素材或导出输入已变化，不能恢复为当前成片；原历史保留');
    return {episode,delivery,render,proposed,selected,snapshot};
  }
  async function verifyRestorationMedia(owner,user,project,episodeId,plan){
    const artifact=await verifyArtifact(owner,project.id,episodeId,plan.delivery.id,plan.delivery.artifactHash);
    if(plan.delivery.subtitleSha256){
      const srt=await readFile(path.join(artifact.directory,'subtitles.srt'));
      if(createHash('sha256').update(srt).digest('hex')!==plan.delivery.subtitleSha256)throw fail('字幕文件完整性检查失败');
    }
    if(plan.render.editSettingsSnapshot)await validateSoundtrack(owner,project.id,episodeId,plan.render.editSettingsSnapshot);
    else if(plan.render.request.audioAssetId)throw fail('该旧版配乐缺少可核对的来源快照，仍可预览历史成片');
    let video;
    for(const {candidate}of plan.selected){
      if(candidate.source==='asset-library-reference')await referencedVideo(owner,candidate,project.id);
      else{
        if(candidate.assetId&&resolveVideoAsset){const source=await resolveVideoAsset(owner,candidate.assetId,{projectId:project.id});if(source.sha256!==candidate.artifactHash)throw fail('来源视频已变化，请重新核对');}
        video||=await provider(user);await video.open(owner,candidate.operationId,candidate.artifactHash);
      }
    }
  }
  async function restoreDelivery(owner,user,project,episodeId,body){
    const allowed=['expectedRevision','renderId','artifactHash','inputSha256','operationId','restoreTimeline'];
    if(Object.keys(body).some(k=>!allowed.includes(k))||!Number.isSafeInteger(body.expectedRevision)||!safeId(body.renderId)||!safeId(body.operationId)
      ||!/^[a-f0-9]{64}$/.test(body.artifactHash||'')||!/^[a-f0-9]{64}$/.test(body.inputSha256||'')||body.restoreTimeline!==true)throw fail('请核对成片、时间线和摘要后明确确认恢复',422);
    const actor=String(user?.username||owner),requestSha256=workflowHash({actor,projectId:project.id,episodeId,...body});
    const episode=episodeFor(project,episodeId),prior=episode.dynamic?.deliveryRestorations?.find(r=>r.operationId===body.operationId);
    if(prior){if(prior.requestSha256!==requestSha256)throw fail('恢复操作编号不能用于不同参数或账号');return {project,receipt:prior,reused:true,generated:false};}
    if(project.status==='archived'||project.archivedAt)throw fail('归档项目不能恢复成片');
    if(project.revision!==body.expectedRevision)throw fail('项目已变化，请重新预览后恢复');
    if(episode.render?.status==='running')throw fail('正在合成，请等待原任务完成后再恢复');
    if(episode.delivery?.id===body.renderId)throw fail('该版本已是当前成片');
    if((episode.dynamic?.deliveryRestorations||[]).length>=200)throw fail('本集已达到200次成片恢复记录，历史保留',422);
    const plan=restorationPlan(project,episodeId,body.renderId);
    if(plan.delivery.artifactHash!==body.artifactHash||plan.delivery.inputSha256!==body.inputSha256)throw fail('成片摘要已变化，请重新预览');
    await verifyRestorationMedia(owner,user,project,episodeId,plan);
    if(authorizeWrite)await authorizeWrite(user,project.id,owner);
    const next=structuredClone(project),target=episodeFor(next,episodeId),at=new Date().toISOString();
    const timeline=ep=>ep.shots.map(s=>({shotId:s.id,durationSeconds:s.durationSeconds,trim:s.timelineTrim||null}));
    if(workflowHash(timeline(episode))!==workflowHash(timeline(plan.proposed))){
      target.timelineHistory=[...(target.timelineHistory||[]),{id:'timeline-'+randomUUID(),createdAt:at,sourceRevision:project.revision,clips:timeline(episode)}].slice(-20);
      target.roughcut=null;
    }
    const preserve=(history,current)=>current&&!history.some(x=>x.id===current.id)?[...history,current]:history;
    target.deliveryHistory=preserve(target.deliveryHistory||[],target.delivery);
    target.renderHistory=preserve(target.renderHistory||[],target.render);
    target.shots=plan.proposed.shots;target.dynamic.candidates=plan.proposed.dynamic.candidates;
    if(plan.proposed.dynamic.editSettings)target.dynamic.editSettings=plan.proposed.dynamic.editSettings;else delete target.dynamic.editSettings;
    target.delivery=structuredClone(plan.delivery);delete target.delivery.staleReason;
    target.render={...structuredClone(plan.render),status:'succeeded'};delete target.render.error;delete target.render.staleReason;
    const receipt={kind:'delivery-version-restore',operationId:body.operationId,actor,projectId:project.id,episodeId,renderId:body.renderId,
      artifactHash:body.artifactHash,inputSha256:body.inputSha256,requestSha256,revision:project.revision+1,restoredAt:at};
    target.dynamic.deliveryRestorations=[...(target.dynamic.deliveryRestorations||[]),receipt];
    return {project:await store.save(next,{expectedRevision:project.revision}),receipt,reused:false,generated:false};
  }
  async function render(owner,user,project,episodeId,body){
    if(project.archivedAt||project.status==='archived')throw fail('归档项目不能生成成片');
    if(body.expectedRevision!==project.revision)throw fail('项目已变化，请刷新后合成');
    const e=episodeFor(project,episodeId);
    if(e.render?.status==='running')throw fail('当前已有合成任务，请先查询状态');
    assertDeliveryBounds(e.shots);
    const selected=e.shots.map(shot=>({shot,candidate:e.dynamic?.candidates?.find(c=>c.shotId===shot.id&&c.selected&&c.status==='succeeded'&&c.outputUrl&&c.artifactHash&&currentCandidate(shot,c))}));
    if(!selected.length||selected.some(x=>!x.candidate))throw fail('请先为每个镜头选定成功归档的视频');
    const requested=body.clips||selected.map(({shot,candidate})=>({shotId:shot.id,candidateId:candidate.id,...(shot.timelineTrim?.candidateId===candidate.id?{inSeconds:shot.timelineTrim.inSeconds,outSeconds:shot.timelineTrim.outSeconds}:{})}));
    if(!Array.isArray(requested)||requested.length!==selected.length||new Set(requested.map(c=>c.shotId)).size!==selected.length)throw fail('成片需包含每个镜头各一次',422);
    let settings=body.editSettings||e.dynamic?.editSettings?normalizeMediaEditSettings(body.editSettings||e.dynamic.editSettings,e):null;
    if(!settings&&body.audioAssetId){
      if(!resolveAudio)throw fail('配乐素材解析暂不可用',503);
      const source=await resolveAudio(body.audioAssetId,{owner,projectId:project.id,episodeId});
      settings=normalizeMediaEditSettings({...mediaEditSettings(e),subtitlesEnabled:body.subtitlesEnabled!==false,originalVolume:body.originalVolume??1,
        soundtrack:{assetId:body.audioAssetId,sha256:source.sha256,inSeconds:0,outSeconds:source.durationSeconds,offsetSeconds:0,volume:body.audioVolume??1,loop:false,fadeInSeconds:0,fadeOutSeconds:0}},e);
    }
    if(settings)await validateSoundtrack(owner,project.id,episodeId,settings,{pin:true,user});
    if(settings&&authorizeWrite)await authorizeWrite(user,project.id,owner);
    const clips=requested.map(clip=>{const item=selected.find(x=>x.shot.id===clip.shotId&&x.candidate.id===clip.candidateId);if(!item)throw fail('成片选择与当前定稿不一致');return {shotId:clip.shotId,candidateId:clip.candidateId,inSeconds:clip.inSeconds??0,...(clip.outSeconds==null?{durationSeconds:item.shot.durationSeconds}:{outSeconds:clip.outSeconds}),subtitle:settings?.subtitleMode==='custom'?'':item.shot.dialogue||'',...(settings?.subtitleMode==='custom'?{subtitleCues:settings.cues.filter(c=>c.shotId===clip.shotId)}:{})};});
    assertDeliveryBounds(clips);
    const request={clips,width:body.width??1280,height:body.height??720,subtitlesEnabled:settings?settings.subtitlesEnabled:body.subtitlesEnabled!==false,audioAssetId:settings?settings.soundtrack?.assetId:body.audioAssetId||undefined,audioVolume:settings?settings.soundtrack?.volume??1:body.audioVolume??1,originalVolume:settings?.originalVolume??body.originalVolume??1,...(settings?.soundtrack?{audioTrack:settings.soundtrack}:{})};
    const next=structuredClone(project),episode=episodeFor(next,episodeId);
    const recordId=`render-${randomUUID()}`;
    if(settings&&workflowHash(settings)!==workflowHash(e.dynamic?.editSettings||null))saveSettings(next,episodeId,settings,String(user?.username||owner),recordId,workflowHash({actor:String(user?.username||owner),projectId:project.id,episodeId,renderId:recordId,settings}));
    const record={id:recordId,status:'running',request,inputSha256:productionFingerprint(episode,request),...(settings?{editSettingsSnapshot:structuredClone(settings)}:{}),
      timelineSnapshot:e.shots.map(s=>({shotId:s.id,durationSeconds:s.durationSeconds,trim:s.timelineTrim?structuredClone(s.timelineTrim):null})),createdAt:new Date().toISOString()};
    if(episode.delivery){episode.deliveryHistory=[...(episode.deliveryHistory||[]),episode.delivery];episode.delivery=null;}
    if(episode.render)episode.renderHistory=[...(episode.renderHistory||[]),episode.render];episode.render=record;
    project=await store.save(next,{expectedRevision:project.revision});
    let video;
    const service=createVideoDeliveryService({rootDir,ffmpegPath,ffprobePath,resolveAudio,
      resolveVideo:async clip=>{const latest=episodeFor(await projectFor(owner,project.id),episodeId);const shot=latest.shots.find(s=>s.id===clip.shotId);const c=latest.dynamic?.candidates?.find(c=>c.id===clip.candidateId&&c.shotId===clip.shotId&&c.selected&&currentCandidate(shot,c));if(!c)throw fail('镜头定稿已变化');if(c.source==='asset-library-reference')return referencedVideo(owner,c,project.id);video||=await provider(user);return (await video.open(owner,c.operationId,c.artifactHash)).file;}});
    const job=(async()=>{let artifact,error;try{artifact=await service.render({owner,projectId:project.id,episodeId,renderId:record.id,...request});}catch(e){error=e;}await persist(owner,project.id,episodeId,record,artifact,error);})().catch(()=>{}).finally(()=>jobs.delete(record.id));
    jobs.set(record.id,job);
    return {project,status:'running',render:record,nextPollAfterMs:3000};
  }
  async function deliveryStatus(owner,project,episodeId){
    const episode=episodeFor(project,episodeId),render=episode.render;
    if(render?.status==='succeeded'&&productionFingerprint(episode,render.request)!==render.inputSha256){
      const next=structuredClone(project),changed=episodeFor(next,episodeId);
      changed.render={...render,status:'stale',staleReason:'镜头已变化，请重新确认并合成'};
      if(changed.delivery){changed.deliveryHistory=[...(changed.deliveryHistory||[]),{...changed.delivery,staleReason:changed.render.staleReason}];changed.delivery=null;}
      project=await store.save(next,{expectedRevision:project.revision});
    }
    if(render?.status==='running'&&!jobs.has(render.id)){
      let artifact;try{artifact=await verifyArtifact(owner,project.id,episodeId,render.id);}catch{}
      project=await persist(owner,project.id,episodeId,render,artifact,fail('合成进程已中断，请重新生成成片；原镜头和历史版本保留'));
    }
    const current=episodeFor(project,episodeId);
    return {project,status:current.render?.status||'not_started',render:current.render||null,delivery:current.delivery||null,nextPollAfterMs:3000};
  }
  async function run({owner,user,projectId,episodeId,action,body={}}){
    const project=await projectFor(owner,projectId);let video,result;
    if(action==='mediaEditGet'){
      const ep=episodeFor(project,episodeId),receipt=body.operationId?ep.dynamic?.mediaEdits?.find(r=>r.operationId===body.operationId):null;
      if(body.operationId&&!receipt)throw fail('尚未找到该设置保存记录',404);
      return {project:publicProductionProject(project),settings:mediaEditSettings(ep),...(receipt?{receipt}:{}),history:(ep.dynamic?.mediaEdits||[]).map(({settings,...r})=>r)};
    }
    if(action==='mediaEditSave'){result=await editSettings(owner,user,project,episodeId,body);return {...result,project:publicProductionProject(result.project)};}
    if(action==='deliveryRestorePreview'){
      if(!safeId(body.renderId))throw fail('请选择历史成片',422);
      const plan=restorationPlan(project,episodeId,body.renderId);
      return {restoration:{projectId,episodeId,expectedRevision:project.revision,renderId:body.renderId,artifactHash:plan.delivery.artifactHash,inputSha256:plan.delivery.inputSha256,
        durationSeconds:plan.delivery.durationSeconds,videoUrl:plan.delivery.videoUrl,timeline:plan.snapshot,settings:plan.render.request,requiresConfirmation:true}};
    }
    if(action==='deliveryRestore'){result=await restoreDelivery(owner,user,project,episodeId,body);return {...result,project:publicProductionProject(result.project)};}
    if(action==='deliveryRestoreReceipt'){
      if(!safeId(body.operationId))throw fail('恢复操作编号无效',422);
      const receipt=episodeFor(project,episodeId).dynamic?.deliveryRestorations?.find(r=>r.operationId===body.operationId);
      if(!receipt)throw fail('尚未找到该恢复记录',404);
      return {project:publicProductionProject(project),receipt,reused:true,generated:false};
    }
    if(action==='reference'){result=await referenceVideo(owner,user,project,episodeId,body);return {...result,project:publicProductionProject(result.project)};}
    if(action==='status'&&!(project.videoAttempts||[]).some(a=>a.episodeId===episodeId)){const candidates=episodeFor(project,episodeId).dynamic?.candidates||[];return {project:publicProductionProject(project),candidates,candidate:candidates.at(-1)||null,attempt:null};}
    if(action==='capabilities'){
      let capabilities;
      try{capabilities=await (await provider(user)).capabilities();}
      catch(error){if(![403,503].includes(error.statusCode))throw error;capabilities={models:[],generationUnavailable:true};}
      // Generation resolution and delivery scaling do not provide a source-video
      // enhancement executor. Keep this project-level contract authoritative even
      // when a provider catalog advertises higher generation resolutions.
      return {...capabilities,productionLimits:MANDRAMA_LIMITS,videoUpscale:{supported:false,operation:'video_upscale',outputKind:'enhanced-video',reason:'当前项目的视频超分尚未接通。生成分辨率和成片导出尺寸均不代表视频超分。'},libraryVideos:listVideoAssets?await listVideoAssets(owner,projectId):[],libraryAudio:listAudioAssets?await listAudioAssets(owner,projectId):[]};
    }
    if(action==='render')result=await render(owner,user,project,episodeId,body);
    else if(action==='deliveryStatus')result=await deliveryStatus(owner,project,episodeId);
    else {
      if(action!=='select')video=await provider(user);
      const workflow=createMandramaVideoWorkflow({store,video,prices,references:resolveReferences,reserveGeneration:reserveGeneration?(input=>reserveGeneration(user,input)):undefined,authorize:authorizeWrite?()=>authorizeWrite(user,projectId,owner):undefined,actor:String(user?.username||owner).trim().slice(0,80)});
      if(action==='estimate'&&body.parentCandidateId&&['edit','extend'].includes(body.mode)){
        const parent=episodeFor(project,episodeId).dynamic?.candidates?.find(c=>c.id===body.parentCandidateId&&c.status==='succeeded');
        if(!parent?.assetId)throw fail('原视频尚未登记为参考素材，请刷新归档状态后重试');
        body={...body,references:[...(body.references||[]),{assetId:parent.assetId,mediaType:'video',role:'reference_video'}]};
      }
      if(action==='generate'){
        const episode=episodeFor(project,episodeId),estimate=episode.dynamic?.estimates?.find(e=>e.id===body.estimateId&&e.sha256===body.estimateSha256),item=estimate?.items?.find(i=>i.shotId===body.shotId);
        const legacy=Object.hasOwn(body,'maximumCostCny'),maximum=legacy?body.maximumCostCny:body.maximumCost,currency=legacy?'CNY':body.currency;
        if((legacy&&(Object.hasOwn(body,'maximumCost')||Object.hasOwn(body,'currency')))||!item||item.request.model!==body.model||item.durationSeconds!==body.durationSeconds||item.estimatedCost!==maximum||estimate.currency!==currency)throw fail('付费批准的币种、金额与当前镜头估价不一致，请重新确认');
        const confirmed=await workflow.confirm(owner,projectId,episodeId,{expectedRevision:body.expectedRevision,estimateId:estimate.id,estimateSha256:estimate.sha256});
        result=await workflow.submit(owner,projectId,episodeId,body.shotId,{expectedRevision:confirmed.project.revision,confirmationId:confirmed.confirmation.id});
      }
      else if(action==='submit')result=await workflow.submit(owner,projectId,episodeId,body.shotId,body);
      else if(action==='select')result=await workflow.select(owner,projectId,episodeId,body.shotId,body.candidateId,body);
      else if(['estimate','confirm','status'].includes(action))result=await workflow[action](owner,projectId,episodeId,body);
      else throw fail('不支持的制作操作',404);
    }
    if(registerVideoAsset&&['submit','generate','status'].includes(action)){
      const pairs=[];
      for(const candidate of episodeFor(result.project,episodeId).dynamic?.candidates||[]){
        if(candidate.status==='succeeded'&&!candidate.assetId){
          try { const artifact=await video.open(owner,candidate.operationId,candidate.artifactHash); const asset=await registerVideoAsset({owner,project:result.project,episodeId,candidate,artifact}); if(asset?.id)pairs.push({candidateId:candidate.id,assetId:asset.id}); }
          catch { /* The video remains playable; the next status query retries idempotent asset registration. */ }
        }
      }
      if(pairs.length){
        const fresh=await projectFor(owner,projectId),next=structuredClone(fresh);
        for(const pair of pairs){const c=episodeFor(next,episodeId).dynamic.candidates.find(c=>c.id===pair.candidateId);if(c)c.assetId=pair.assetId;}
        try{result.project=await store.save(next,{expectedRevision:fresh.revision});}catch(error){if(error.statusCode!==409)throw error;result.project=await projectFor(owner,projectId);}
        result.candidates=episodeFor(result.project,episodeId).dynamic.candidates;
      }
    }
    return {...result,project:publicProductionProject(result.project)};
  }
  async function media({owner,user,projectId,episodeId,file}){
    const project=await projectFor(owner,projectId),e=episodeFor(project,episodeId);
    if(!/^[A-Za-z0-9_-]+\.(mp4|webm|mov|srt)$/.test(file))throw fail('媒体参数无效',422);
    const id=file.replace(/\.(mp4|webm|mov|srt)$/,''),candidate=e.dynamic?.candidates?.find(c=>c.id===id&&c.status==='succeeded'&&c.artifactHash);
    if(candidate){if(candidate.source==='asset-library-reference'){if(file!==candidate.id+candidate.sourceExtension)throw fail('视频格式引用不一致',404);return referencedVideo(owner,candidate,projectId);}if(!file.endsWith('.mp4'))throw fail('视频格式引用不一致',404);return (await provider(user)).open(owner,candidate.operationId,candidate.artifactHash);}
    const delivery=[e.delivery,...(e.deliveryHistory||[])].find(d=>d?.id===id&&d.videoUrl);
    if(!delivery)throw fail('当前项目没有此视频产物',404);
    const artifact=await verifyArtifact(owner,projectId,episodeId,id,delivery.artifactHash);
    if(file.endsWith('.srt')){
      const subtitleFile=path.join(artifact.directory,'subtitles.srt'),buffer=await readFile(subtitleFile).catch(()=>null);
      if(!buffer||!delivery.subtitleSha256)throw fail('该版本没有可校验字幕文件',404);
      if(createHash('sha256').update(buffer).digest('hex')!==delivery.subtitleSha256)throw fail('字幕文件完整性检查失败');
      return {file:subtitleFile,mime:'application/x-subrip; charset=utf-8'};
    }
    if(!file.endsWith('.mp4'))throw fail('成片格式无效',404);return artifact;
  }
  return {run,media};
}
