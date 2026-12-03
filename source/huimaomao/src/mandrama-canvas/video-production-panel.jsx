import { initialModelRelaySelection } from '../../public/model-relay-route-definitions.js';
import {ui,useInterfaceLocale} from '../ui/locale-react.js';
import React, { useEffect, useRef, useState } from 'react';
import {formatQuotedMoney} from './price-display.js';
import {ProjectSpeechPanel} from './project-speech-panel.jsx';
import {createTimelineDraft,reconcileTimelineDraft,createMediaEditDraft,reconcileMediaEditDraft} from './timeline-draft.js';
import {deliveryRestoreKey,readDeliveryRestore,verifiedDeliveryRestore} from './delivery-restore-journal.js';

const LABELS={reserved:'已登记',submitting:'正在提交',queued:'排队中',running:'生成中',archiving:'正在归档',unknown:'待核对',failed:'失败',expired:'已过期',cancelled:'已取消',succeeded:'已生成'};
const EXPORT_DIMENSIONS={'16:9':[1280,720],'9:16':[720,1280],'1:1':[1280,1280],'4:3':[1280,960],'3:4':[960,1280],'21:9':[1680,720]};
function formatCost(amount,currency){
  return formatQuotedMoney(amount,currency,window.HmmI18n?.getLocale()||'zh-CN',ui);
}
function videoPromptForShot(shot={}){
  const text=value=>typeof value==='string'?value.trim():'';
  return text(shot.motionPrompt)||text(shot.videoPrompt)||[text(shot.action)||text(shot.purpose),text(shot.framing),text(shot.camera),text(shot.dialogue)].filter(Boolean).join('；');
}

function formatNumber(value,locale,options={}){
  return value==null||value===''||typeof value==='boolean'||!Number.isFinite(Number(value))?'—':new Intl.NumberFormat(locale,options).format(Number(value));
}
function formatDate(value,locale){
  const date=value==null||value===''?null:new Date(value);
  return !date||Number.isNaN(date.getTime())?'—':new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'}).format(date);
}
function interfaceError(key){return Object.assign(Error(key),{uiKey:key});}

function ClipPreview({candidate,trim,label,locale,settings,shot}) {
  const ref=useRef(null),[position,setPosition]=useState(0);
  const start=trim?.inSeconds??0,end=trim?.outSeconds??Number(candidate.durationSeconds||candidate.duration);
  useEffect(()=>{if(ref.current){ref.current.pause();ref.current.currentTime=start;}setPosition(start);},[candidate.id,start,end]);
  function sync(){const video=ref.current;if(!video)return;if(video.currentTime>=end){video.pause();video.currentTime=end;}else if(video.currentTime<start)video.currentTime=start;setPosition(video.currentTime);}
  return <div className="mw-timeline-preview">
    <strong>{label} · {ui('{start}–{end} 秒',{start:formatNumber(start,locale,{minimumFractionDigits:1,maximumFractionDigits:1}),end:formatNumber(end,locale,{minimumFractionDigits:1,maximumFractionDigits:1})})}</strong>
    <div style={{position:'relative'}}><video ref={ref} controls preload="metadata" src={candidate.outputUrl||candidate.videoUrl} onLoadedMetadata={()=>{ref.current.currentTime=start;}} onTimeUpdate={sync} onSeeking={sync} onPlay={()=>{if(ref.current.currentTime>=end)ref.current.currentTime=start;}}/>
    {settings?.subtitlesEnabled&&<div aria-label="片段字幕预览" style={{position:'absolute',bottom:'22%',left:'6%',right:'6%',textAlign:'center',pointerEvents:'none',whiteSpace:'pre-line',color:'#fff',textShadow:'0 1px 3px #000,1px 0 2px #000',fontSize:16}}>{settings.subtitleMode==='custom'?settings.cues.filter(c=>c.shotId===shot?.id&&position>=c.inSeconds&&position<c.outSeconds).map(c=>c.text).join('\n'):shot?.dialogue}</div>}</div>
    <label>{ui('预览进度')}<input aria-label={ui('片段预览进度')} type="range" min={start} max={end} step="0.05" value={Math.min(end,Math.max(start,position))} onChange={event=>{ref.current.currentTime=Number(event.target.value);setPosition(Number(event.target.value));}}/></label>
  </div>;
}
export function VideoProductionPanel({project,episodeId,onAction,onClose}) {
  const locale=useInterfaceLocale(),n=(value,options)=>formatNumber(value,locale,options),date=value=>formatDate(value,locale);
  const [current,setCurrent]=useState(project),[capability,setCapability]=useState(null),[modelKey,setModelKey]=useState('');
  const modelSelection=useRef({projectId:project.id,explicit:false});
  const [selection,setSelection]=useState([]),[estimate,setEstimate]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const [redo,setRedo]=useState(null);
  const journalEpisodeId=project.episodes?.find(e=>e.id===episodeId)?.id||project.episodes?.[0]?.id;
  const restoreKey=deliveryRestoreKey(project.id,journalEpisodeId);
  const [pendingRestore,setPendingRestore]=useState(()=>readDeliveryRestore(sessionStorage,restoreKey,project.id,journalEpisodeId));
  const pendingRestoreRef=useRef(pendingRestore);
  const readOnly=project.workspace?.canWrite===false,locked=busy||readOnly||Boolean(pendingRestore);
  const [ratio,setRatio]=useState('16:9'),[resolution,setResolution]=useState('720p');
  const [previewShotId,setPreviewShotId]=useState(null);
  const [recovery,setRecovery]=useState(null),[recoveryNote,setRecoveryNote]=useState(''),[recoverySource,setRecoverySource]=useState(''),[recoveryAcknowledged,setRecoveryAcknowledged]=useState(false);
  const [historyPreviewId,setHistoryPreviewId]=useState(''),[restoration,setRestoration]=useState(null),[restoreAcknowledged,setRestoreAcknowledged]=useState(false);
  const canRecover=!readOnly&&(current.workspace?.kind!=='team'||['owner','admin'].includes(current.workspace.role));
  const [generationMode,setGenerationMode]=useState(''),[durationOverride,setDurationOverride]=useState(''),[generateAudio,setGenerateAudio]=useState(true);
  const [firstFrameId,setFirstFrameId]=useState(''),[lastFrameId,setLastFrameId]=useState('');
  const [videoReferences,setVideoReferences]=useState({});
  const referenceRequests=useRef(new Map());
  const videoUploadRef=useRef(null);
  const projectAssetsRef=useRef({projectId:project.id,library:[],free:[]});
  if(projectAssetsRef.current.projectId!==project.id)projectAssetsRef.current={projectId:project.id,library:[],free:[]};
  if(Array.isArray(project.libraryAssets))projectAssetsRef.current.library=project.libraryAssets;
  if(Array.isArray(project.freeAssets))projectAssetsRef.current.free=project.freeAssets;
  const imageAssets=[...new Map([...projectAssetsRef.current.library,...projectAssetsRef.current.free].filter(a=>a.mediaType==='image'||['image','character','scene','prop'].includes(a.kind)).map(a=>[a.id,a])).values()];
  const busyRef=useRef(false),dialogRef=useRef(null);
  const episode=current.episodes?.find(e=>e.id===episodeId)||current.episodes?.[0];
  const [timelineState,setTimelineState]=useState(()=>createTimelineDraft(project.id,episode));
  const [mediaState,setMediaState]=useState(()=>createMediaEditDraft(project.id,episode)),[pendingSettings,setPendingSettings]=useState(null);
  const settingsRequest=useRef(null),uploadRef=useRef(null);
  const settings=mediaState.settings,mediaConflict=reconcileMediaEditDraft(mediaState,project.id,episode).conflict;
  const audioReferenceUrl=capability?.libraryAudio?.find(a=>a.id===settings.soundtrack?.assetId)?.referenceUrl;
  const audioPreviewUrl=audioReferenceUrl&&settings.soundtrack?.assetVersionId?audioReferenceUrl+'&assetVersionId='+encodeURIComponent(settings.soundtrack.assetVersionId):audioReferenceUrl;
  const mediaDirty=JSON.stringify(settings)!==JSON.stringify(mediaState.base),mediaLocked=locked||Boolean(pendingSettings);
  function updateSettings(patch){settingsRequest.current=null;setMediaState(state=>({...state,settings:{...state.settings,...patch}}));}
  function updateTrack(patch){updateSettings({soundtrack:{...settings.soundtrack,...patch}});}
  const timelineDraft=timelineState.clips,timelineConflict=reconcileTimelineDraft(timelineState,project.id,episode).conflict;
  const timelineDirty=JSON.stringify(timelineState.clips)!==JSON.stringify(timelineState.base);
  function setTimelineDraft(update){setTimelineState(state=>({...state,clips:typeof update==='function'?update(state.clips):update}));}
  const models=capability?.models||[], model=models.find(m=>`${m.connectionId}/${m.model}`===modelKey);
  const [exportWidth,exportHeight]=EXPORT_DIMENSIONS[ratio]||EXPORT_DIMENSIONS['16:9'];
  const candidates=episode?.dynamic?.candidates||[];
  const historicalFilms=[...new Map((episode?.deliveryHistory||[]).filter(d=>d?.videoUrl&&d.id!==episode.delivery?.id).map(d=>[d.id,d])).values()].reverse();
  const historyPreview=historicalFilms.find(d=>d.id===historyPreviewId);
  const active=candidates.some(c=>['reserved','submitting','queued','running','archiving'].includes(c.status)) || episode?.render?.status==='running';
  async function action(action,payload={}) {
    if(current.id!==project.id)throw interfaceError('项目已切换，请重新打开当前项目的镜头面板');
    if(readOnly&&!['status','deliveryStatus','capabilities','deliveryRestorePreview','deliveryRestoreReceipt','mediaEditGet'].includes(action))throw interfaceError('只读');
    const result=await onAction({projectId:project.id,episodeId:episode?.id,action,payload});
    if(result.project)setCurrent(result.project);
    return result;
  }
  async function run(operation) {
    if(busyRef.current)return;
    busyRef.current=true;setBusy(true);setMessage('');
    try{await operation();}catch(error){setMessage(error.uiKey?{key:error.uiKey}:error.message?{text:error.message}:{key:'操作未完成，请查询当前状态'});}
    finally{busyRef.current=false;setBusy(false);}
  }
  async function readRecovery(attemptId) {
    const result=await action('recoveryPreview',{attemptId});
    setRecovery({...result.recovery,operationId:'no-task-'+crypto.randomUUID()});setRecoveryAcknowledged(false);
  }
  async function recordRecovery() {
    const result=await action('recoverySubmit',{attemptId:recovery.attemptId,expectedRevision:recovery.expectedRevision,requestSha256:recovery.requestSha256,
      expectedOperationSha256:recovery.expectedOperationSha256,operationId:recovery.operationId,acknowledgeNoSupplierTask:recoveryAcknowledged,sourceReference:recoverySource.trim(),note:recoveryNote.trim()});
    setRecovery({...recovery,eligible:false,receipt:result.recoveryReceipt});setEstimate(null);setMessage({text:'原提交已登记为未提交。重新生成仍需新的估价和费用确认。'});
  }
  async function previewRestore(renderId){
    if(pendingRestoreRef.current)throw interfaceError('恢复结果待核对，请查询原操作。');
    if(timelineDirty||timelineConflict||mediaDirty||mediaConflict||pendingSettings)throw Error('请先保存或放弃本地时间线、音轨字幕修改后再恢复成片');
    const result=await action('deliveryRestorePreview',{renderId});
    setRestoration({...result.restoration,operationId:'restore-'+crypto.randomUUID()});setRestoreAcknowledged(false);
  }
  function acceptedRestore(result){
    const ep=verifiedDeliveryRestore(result,pendingRestoreRef.current);
    if(!ep)throw interfaceError('恢复结果尚未核对，请读取原操作记录');
    sessionStorage.removeItem(restoreKey);pendingRestoreRef.current=null;setPendingRestore(null);
    setTimelineState(createTimelineDraft(project.id,ep));setMediaState(createMediaEditDraft(project.id,ep));settingsRequest.current=null;setRestoration(null);setRestoreAcknowledged(false);setEstimate(null);setHistoryPreviewId('');
    setMessage({key:ep.delivery?.id===result.receipt.renderId?'已恢复该成片及对应时间线、导出设置；没有重新生成。':'原恢复已记录，项目后续已有修改；已载入当前状态。'});
  }
  async function checkRestore(){
    const pending=pendingRestoreRef.current;
    if(!pending?.body)throw interfaceError('恢复记录无法读取，请保留当前页面并核对原操作。');
    acceptedRestore(await action('deliveryRestoreReceipt',{operationId:pending.body.operationId}));
  }
  async function confirmRestore(){
    if(pendingRestoreRef.current)return checkRestore();
    if(!restoreAcknowledged||timelineDirty||timelineConflict||mediaDirty||mediaConflict||pendingSettings)throw Error('请先处理本地修改并确认恢复');
    const body={expectedRevision:restoration.expectedRevision,renderId:restoration.renderId,artifactHash:restoration.artifactHash,inputSha256:restoration.inputSha256,operationId:restoration.operationId,restoreTimeline:true};
    const pending={projectId:project.id,episodeId:episode.id,body};
    // Persist before POST. A missing response, 404 lookup, close or reload never
    // authorizes another POST, even if the first request is still in flight.
    sessionStorage.setItem(restoreKey,JSON.stringify(pending));pendingRestoreRef.current=pending;setPendingRestore(pending);
    try{acceptedRestore(await action('deliveryRestore',body));}
    catch(error){try{await checkRestore();}catch(readError){
      if([400,401,403,404,409,422].includes(error.status||error.statusCode)&&(readError.status||readError.statusCode)===404){
        sessionStorage.removeItem(restoreKey);pendingRestoreRef.current=null;setPendingRestore(null);setRestoration(null);throw error;
      }
      throw interfaceError('恢复结果待核对，请查询原操作。');
    }}
  }
  useEffect(()=>{const pending=readDeliveryRestore(sessionStorage,restoreKey,project.id,journalEpisodeId);pendingRestoreRef.current=pending;setPendingRestore(pending);setRestoration(null);setRestoreAcknowledged(false);},[restoreKey]);
  useEffect(()=>{let disposed=false;if(modelSelection.current.projectId!==project.id){modelSelection.current={projectId:project.id,explicit:false};setModelKey('');setCapability(null);}onAction({projectId:project.id,action:'capabilities'}).then(result=>{
    if(disposed)return;setCapability(result);const first=initialModelRelaySelection(result);if(!modelSelection.current.explicit)setModelKey(first?`${first.connectionId}/${first.model}`:'');
  }).catch(error=>{if(!disposed)setMessage(error.message?{text:error.message}:{key:'操作未完成，请查询当前状态'});});return()=>{disposed=true;};},[project.id,onAction]);
  useEffect(()=>{const prior=document.activeElement;dialogRef.current?.focus();return()=>prior?.focus?.();},[]);
  useEffect(()=>{setCurrent(project);setSelection([]);setRedo(null);setGenerationMode('');setDurationOverride('');setFirstFrameId('');setLastFrameId('');setEstimate(null);},[project.id]);
  useEffect(()=>{setCurrent(previous=>previous.id===project.id&&previous.revision>project.revision?previous:project);},[project]);
  useEffect(()=>{
    const request=episode?.render?.request;
    if(request){const entry=Object.entries(EXPORT_DIMENSIONS).find(([,size])=>size[0]===request.width&&size[1]===request.height);if(entry)setRatio(entry[0]);}
    setRestoration(null);setRestoreAcknowledged(false);
  },[project.id,episode?.id,episode?.render?.id]);
  useEffect(()=>{setGenerationMode('');setDurationOverride('');setFirstFrameId('');setLastFrameId('');setGenerateAudio(model?.defaultAudio!==false);setEstimate(null);},[modelKey]);
  useEffect(()=>{if(!active)return;const timer=setInterval(()=>{if(!busyRef.current)run(async()=>{await action('status');await action('deliveryStatus');});},5000);return()=>clearInterval(timer);},[active,episode?.id]);
  useEffect(()=>{setTimelineState(state=>reconcileTimelineDraft(state,project.id,episode));},[project.id,episode,current.revision]);
  useEffect(()=>{setMediaState(state=>reconcileMediaEditDraft(state,project.id,episode));},[project.id,episode,current.revision]);
  function acceptSettings(result){
    if(!result.receipt||!result.project?.episodes?.some(e=>e.id===episode.id))throw Error('设置保存结果尚未核对');
    setMediaState(createMediaEditDraft(project.id,result.project.episodes.find(e=>e.id===episode.id)));setPendingSettings(null);settingsRequest.current=null;
    setMessage({text:'音轨字幕已保存；原视频和对白保留，重新合成即可。'});
  }
  async function checkSettings(){acceptSettings(await action('mediaEditGet',{operationId:pendingSettings?.operationId||settingsRequest.current?.operationId}));}
  async function saveMediaSettings(){
    if(mediaConflict)throw Error('远端音轨字幕已变化，本地草稿保留，请载入最新设置');
    const body=settingsRequest.current||{settings:structuredClone(settings),expectedRevision:current.revision,operationId:'media-'+crypto.randomUUID()};settingsRequest.current=body;
    try{acceptSettings(await action('mediaEditSave',body));}
    catch(error){
      try{acceptSettings(await action('mediaEditGet',{operationId:body.operationId}));}
      catch(readError){if(readError.status===404||readError.statusCode===404){settingsRequest.current=null;throw error;}setPendingSettings(body);throw Error('保存结果未核对，草稿已保留。请核对原操作，避免重复保存。');}
    }
  }
  async function uploadAudio(files){
    if(!files?.length)return;
    await action('uploadAudio',{files:[files[0]]});setCapability(await action('capabilities'));setMessage({text:'音频已上传，校验完成后刷新配乐素材并选择。'});
  }
  async function uploadVideo(files){
    if(!files?.length)return;
    await action('uploadVideo',{files:Array.from(files)});
    setCapability(await action('capabilities'));
    setMessage({key:'视频已上传，校验完成后刷新视频素材并引用到镜头。'});
  }
  const selectedShots=episode?.shots?.filter(s=>selection.includes(s.id))||[];
  const promptIssue=redo&&!redo.prompt.trim()?ui('请填写重做描述。'):!redo&&selectedShots.some(shot=>!videoPromptForShot(shot))?ui('所选镜头缺少视频描述，请先补充分镜内容。'):'';
  const selectedPending=candidates.some(c=>selection.includes(c.shotId)&&['reserved','submitting','queued','running','archiving','unknown'].includes(c.status));
  const durationIssue=selectedShots.length&&model?.durations?.length&&!selectedShots.every(shot=>model.durations.includes(Number(durationOverride||shot.durationSeconds)))?ui('所选镜头时长不受当前模型支持，请选择本次生成时长。'):'';
  const frameIssue=selectedShots.length&&['first_frame','first_last_frame'].includes(generationMode)&&!firstFrameId&&selectedShots.some(shot=>!shot.staticFrame?.id&&!shot.staticFrame?.assetId)?ui('请选择首帧素材，或先确认这些镜头的静态帧。'):generationMode==='first_last_frame'&&!lastFrameId?ui('请选择尾帧素材。'):'';
  const canRender=episode?.shots?.length>0&&episode.shots.every(s=>candidates.some(c=>c.shotId===s.id&&c.selected&&c.status==='succeeded'&&!c.staleAt));
  async function estimateSelection() {
    if(durationIssue||frameIssue||promptIssue)throw Error(durationIssue||frameIssue||promptIssue);
    if(redo&&(selection.length!==1||selection[0]!==redo.shotId||!candidates.some(c=>c.id===redo.candidateId&&c.shotId===redo.shotId&&c.status==='succeeded'&&c.outputUrl)))throw interfaceError('重做来源已变化，请重新选择候选。');
    const references=[...(firstFrameId&&['first_frame','first_last_frame'].includes(generationMode)?[{assetId:firstFrameId,mediaType:'image',role:'first_frame'}]:[]),...(generationMode==='first_last_frame'&&lastFrameId?[{assetId:lastFrameId,mediaType:'image',role:'last_frame'}]:[])];
    const result=await action('estimate',{connectionId:model.connectionId,model:model.model,shotIds:selection,ratio,resolution,
      ...(generationMode?{mode:generationMode}:{}),...(durationOverride?{duration:Number(durationOverride)}:{}),
      ...(model.supportsAudio?{generateAudio}:{}),...(references.length?{references}:{}),...(redo?{parentCandidateId:redo.candidateId,prompt:redo.prompt.trim()}: {})});
    setEstimate(result.estimate);
  }
  async function confirmAndSubmit() {
    const items=estimate.items;
    const {confirmation}=await action('confirm',{estimateId:estimate.id,estimateSha256:estimate.sha256,feeConfirmed:true});
    setEstimate(null);
    try{for(const item of items)await action('submit',{shotId:item.shotId,confirmationId:confirmation.id});}
    catch(error){try{await action('status');}catch{}throw error;}
    setMessage({key:'任务已登记；刷新页面后可继续查询。只对本次确认的镜头生成一次。'});
  }
  function changeSelection(id){setEstimate(null);setRedo(null);setSelection(items=>items.includes(id)?items.filter(v=>v!==id):[...items,id]);}
  function startRedo(shot,candidate){setSelection([shot.id]);setEstimate(null);setRedo({shotId:shot.id,candidateId:candidate.id,prompt:videoPromptForShot(shot)});}
  async function referenceLibraryVideo(shot){
    const asset=capability?.libraryVideos?.find(a=>a.id===videoReferences[shot.id]);
    if(!asset)throw interfaceError('请选择已校验的资产库视频');
    let request=referenceRequests.current.get(shot.id);
    if(!request||request.assetId!==asset.id||request.assetSha256!==asset.sha256){
      request={shotId:shot.id,assetId:asset.id,assetSha256:asset.sha256,expectedRevision:current.revision,
        operationId:globalThis.crypto?.randomUUID?.()||`video-ref-${Date.now()}-${Math.random().toString(36).slice(2)}`};
      referenceRequests.current.set(shot.id,request);
    }
    try{await action('reference',request);referenceRequests.current.delete(shot.id);setMessage({key:'已引用已有视频，请预览后选为定稿；没有发起生成。'});}
    catch(error){if(error.status===409)referenceRequests.current.delete(shot.id);throw error;}
  }
  function moveTimeline(index,direction){setTimelineDraft(items=>{const next=[...items],target=index+direction;if(target<0||target>=next.length)return next;[next[index],next[target]]=[next[target],next[index]];return next;});}
  async function saveTimeline(){
    const draft=reconcileTimelineDraft(timelineState,project.id,episode);
    if(draft.conflict)throw interfaceError('远端时间线已变化，本地修改已保留。载入最新时间线后再编辑。');
    const result=await action('timelineEdit',{episodeId:episode?.id,clips:draft.clips,expectedRevision:current.revision});
    if(result.project)setTimelineState(createTimelineDraft(project.id,result.project.episodes?.find(e=>e.id===episode?.id)));
    setMessage({key:'时间线已保存；顺序和裁切调整保留原视频，重新合成即可。修改生成时长需要重新生成镜头。'});
  }
  async function restoreTimeline(snapshotId){
    const result=await action('timelineRestore',{episodeId:episode?.id,snapshotId,expectedRevision:current.revision});
    if(result.project)setTimelineState(createTimelineDraft(project.id,result.project.episodes?.find(e=>e.id===episode?.id)));
    setMessage({key:'已恢复时间线版本；后续成片需要重新确认。'});
  }
  const timelineTotal=timelineDraft.reduce((sum,item)=>sum+(item.trim?Math.max(0,item.trim.outSeconds-item.trim.inSeconds):Math.max(.5,Number(item.durationSeconds)||0)),0);
  const previewItem=timelineDraft.find(item=>item.shotId===previewShotId);
  const previewCandidate=candidates.find(c=>c.shotId===previewShotId&&c.selected&&c.status==='succeeded'&&!c.staleAt&&!c.needsReview);
  function updateTrim(index,candidate,field,value){setTimelineDraft(items=>items.map((item,i)=>i!==index?item:{...item,trim:{candidateId:candidate.id,inSeconds:0,outSeconds:Number(candidate.durationSeconds||candidate.duration||item.durationSeconds),...item.trim,[field]:Number(value)}}));}
  return <div className="mw-dialog-backdrop" onKeyDown={e=>{if(e.key==='Escape'&&!busy)onClose();}}>
    <section className="mw-video-production" style={{width:"min(1080px, 100%)",maxWidth:"100%",minWidth:0,boxSizing:"border-box"}} role="dialog" aria-modal="true" aria-label={ui('镜头视频与成片')} tabIndex={-1} ref={dialogRef}>
      <header><div><small>{episode?.title||ui('尚未创建分集')}</small><h2>{ui('镜头视频与成片')}</h2></div><button type="button" aria-label={ui('关闭镜头视频与成片')} onClick={onClose}>×</button></header>
      {capability?.fixture&&<p className="mw-production-warning">{ui('本地验收模式：使用固定响应和测试素材，未调用付费模型。')}</p>}
      {capability?.defaultConfigured&&<p className="mw-production-warning" role="status">{capability.defaultUnavailable?ui('已配置的默认视频模型当前不可用，请人工选择；不会自动切换。'):ui('默认视频模型来自主站用途路由；本次仍可人工选择其他已配置模型。')}</p>}
      {capability?.generationUnavailable&&<p className="mw-production-warning">{ui('生成接入暂不可用，仍可引用已有视频。')}</p>}
      {capability?.productionLimits&&<p className="mw-production-warning" aria-label={ui('制作范围')} >{ui('规划最多{episodes}集，每集目标最多{target}秒；每集成片最多{clips}镜、总长最多{seconds}秒。镜头生成时长以所选模型为准。',{episodes:n(capability.productionLimits.seriesPlanning.maxEpisodes),target:n(capability.productionLimits.seriesPlanning.maxTargetSeconds),clips:n(capability.productionLimits.delivery.maxClips),seconds:n(capability.productionLimits.delivery.maxDurationSeconds)})}</p>}
      {capability?.videoUpscale?.supported===false&&<p className="mw-production-warning" role="status" aria-label={ui('视频超分状态')}>{ui('当前项目的视频超分尚未接通。生成分辨率和成片导出尺寸均不代表视频超分。')}</p>}
      {readOnly&&<p className="mw-production-warning" role="status">{ui('只读')}</p>}
      {message&&<p role="status" className="mw-production-warning">{message.key?ui(message.key):message.text}</p>}
      <section className="mw-existing-video-import" aria-label={ui('已有视频素材')}>
        <input ref={videoUploadRef} type="file" accept="video/mp4,video/webm,video/quicktime" multiple hidden onChange={event=>{const files=Array.from(event.target.files||[]);event.target.value='';run(()=>uploadVideo(files));}}/>
        <button type="button" disabled={locked} onClick={()=>videoUploadRef.current?.click()}>{ui('上传已有视频')}</button>
        <button type="button" disabled={busy} onClick={()=>run(async()=>setCapability(await action('capabilities')))}>{ui('刷新视频素材')}</button>
      </section>
      {!episode?.shots?.length?<p>{ui('请先在编剧页定稿并交接分镜，或在画布保存镜头。')}</p>:<>
        <div className="mw-video-config">
          <label>{ui("视频模型")}<select aria-label={ui("视频模型")} value={modelKey} disabled={locked} onChange={e=>{modelSelection.current.explicit=true;setModelKey(e.target.value);setEstimate(null);}}><option value="">{ui("选择已配置模型")}</option>{models.map(m=><option key={`${m.connectionId}/${m.model}`} value={`${m.connectionId}/${m.model}`}>{m.label}</option>)}</select></label>
          <label>{ui("画幅")}<select aria-label={ui("视频画幅")} value={ratio} disabled={locked} onChange={e=>{setRatio(e.target.value);setEstimate(null);}}>{(model?.ratios||['16:9','9:16','1:1']).map(value=><option key={value}>{value}</option>)}</select></label>
          <label>{ui("分辨率")}<select aria-label={ui("视频分辨率")} value={resolution} disabled={locked} onChange={e=>{setResolution(e.target.value);setEstimate(null);}}>{(model?.resolutions||['720p']).map(v=><option key={v}>{v}</option>)}</select></label>
          <label>{ui("生成方式")}<select aria-label={ui("视频生成方式")} value={generationMode} disabled={locked||!model} onChange={e=>{setGenerationMode(e.target.value);setEstimate(null);}}><option value="">{ui("沿用镜头设置")}</option>{(model?.modes||[]).filter(mode=>['text','first_frame','first_last_frame'].includes(mode)).map(mode=><option key={mode} value={mode}>{ui({text:'文字生成',first_frame:'首帧图生视频',first_last_frame:'首尾帧过渡'}[mode])}</option>)}</select></label>
          <label>{ui("本次生成时长")}<select aria-label={ui("本次生成时长")} value={durationOverride} disabled={locked||!model} onChange={e=>{setDurationOverride(e.target.value);setEstimate(null);}}><option value="">{ui("沿用镜头时长")}</option>{(model?.durations||[]).map(seconds=><option key={seconds} value={seconds}>{ui('{seconds} 秒',{seconds:n(seconds)})}</option>)}</select></label>
          {['first_frame','first_last_frame'].includes(generationMode)&&<label>{ui("首帧素材")}<select aria-label={ui("首帧素材")} value={firstFrameId} disabled={locked} onChange={e=>{setFirstFrameId(e.target.value);setEstimate(null);}}><option value="">{ui("使用镜头已确认的静态帧")}</option>{imageAssets.map(asset=><option key={asset.id} value={asset.id}>{asset.name||asset.title||ui('项目图片')}</option>)}</select></label>}
          {generationMode==='first_last_frame'&&<label>{ui("尾帧素材")}<select aria-label={ui("尾帧素材")} value={lastFrameId} disabled={locked} onChange={e=>{setLastFrameId(e.target.value);setEstimate(null);}}><option value="">{ui("选择项目图片")}</option>{imageAssets.map(asset=><option key={asset.id} value={asset.id}>{asset.name||asset.title||ui('项目图片')}</option>)}</select></label>}
          {model?.supportsAudio&&<label className="mw-video-audio"><input aria-label={ui("生成视频声音")} type="checkbox" checked={generateAudio} disabled={locked} onChange={e=>{setGenerateAudio(e.target.checked);setEstimate(null);}}/>{ui("生成视频声音")}</label>}
          <button disabled={busy} onClick={()=>run(async()=>{await action('status');await action('deliveryStatus');})}>{ui("刷新任务状态")}</button>
        </div>
        {capability?.reason&&!models.length&&<p className="mw-production-warning">{capability.reason}</p>}
        {model&&!(model.unitPricePerSecond>0)&&!model.pricing&&<p className="mw-production-warning">{ui("该模型尚未配置有效账户报价，不能确认付费生成。")}</p>}
        {(durationIssue||frameIssue||promptIssue)&&<p className="mw-production-warning">{durationIssue||frameIssue||promptIssue}</p>}
        <section className="mw-video-timeline" style={{margin:'18px 0',padding:'14px',border:'1px solid var(--mw-line-strong,#e2e2e2)',borderRadius:12}}>
          <header style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}><div><h3 style={{margin:0}}>{ui('时间线')}</h3><small style={{color:'var(--mw-muted,#767676)'}}>{ui("调整片段顺序，或裁切已定稿视频；至少保留 0.5 秒，保存后重新合成。")}</small></div><strong>{ui('{seconds} 秒',{seconds:n(timelineTotal,{minimumFractionDigits:1,maximumFractionDigits:1})})}</strong></header>
          <div className="mw-timeline-strip">{timelineDraft.map((item,index)=><button type="button" key={item.shotId} aria-label={ui('预览镜头 {number}',{number:n(index+1)})} aria-pressed={previewShotId===item.shotId} onClick={()=>setPreviewShotId(item.shotId)} style={{flex:`${Math.max(.5,item.trim?item.trim.outSeconds-item.trim.inSeconds:Number(item.durationSeconds)||0)} 1 0`}}>#{index+1}</button>)}</div>
          <div className="mw-timeline-rows">{timelineDraft.map((item,index)=>{
            const selected=candidates.find(c=>c.shotId===item.shotId&&c.selected&&c.status==='succeeded'&&!c.staleAt&&!c.needsReview);
            const length=Number(selected?.durationSeconds||selected?.duration||item.durationSeconds);
            return <div className="mw-timeline-row" key={item.shotId}><strong>{ui('镜头 {number}',{number:n(index+1)})}</strong><label>{ui("生成时长")}<input aria-label={ui('镜头 {number} 时长',{number:n(index+1)})} type="number" min="0.5" max="15" step="0.5" value={item.durationSeconds} disabled={locked||Boolean(item.trim)} onChange={event=>setTimelineDraft(items=>items.map((currentItem,currentIndex)=>currentIndex===index?{...currentItem,durationSeconds:Number(event.target.value)}:currentItem))}/></label>
              {selected&&<><label>{ui("入点（秒）")}<input aria-label={ui('镜头 {number} 入点',{number:n(index+1)})} type="number" min="0" max={length-.5} step="0.1" disabled={locked} value={item.trim?.inSeconds??0} onChange={e=>updateTrim(index,selected,'inSeconds',e.target.value)}/></label><label>{ui("出点（秒）")}<input aria-label={ui('镜头 {number} 出点',{number:n(index+1)})} type="number" min="0.5" max={length} step="0.1" disabled={locked} value={item.trim?.outSeconds??length} onChange={e=>updateTrim(index,selected,'outSeconds',e.target.value)}/></label><button type="button" disabled={locked||!item.trim} onClick={()=>setTimelineDraft(items=>items.map((x,i)=>i===index?{...x,trim:null}:x))}>{ui("清除裁切")}</button></>}
              <button type="button" disabled={locked||index===0} onClick={()=>moveTimeline(index,-1)}>{ui("上移")}</button><button type="button" disabled={locked||index===timelineDraft.length-1} onClick={()=>moveTimeline(index,1)}>{ui("下移")}</button></div>;
          })}</div>
          {previewCandidate&&(previewCandidate.outputUrl||previewCandidate.videoUrl)?<ClipPreview key={previewCandidate.id} candidate={previewCandidate} trim={previewItem?.trim} settings={settings} shot={episode.shots.find(s=>s.id===previewShotId)} label={ui('当前片段预览')} locale={locale}/>:previewShotId&&<p>{ui("该镜头还没有可预览的定稿视频。")}</p>}
          {timelineConflict&&<p className="mw-production-warning" role="alert">{ui('远端时间线已变化，本地修改已保留。载入最新时间线后再编辑。')} <button type="button" disabled={locked} onClick={()=>setTimelineState(createTimelineDraft(project.id,episode))}>{ui('放弃本地修改并载入最新时间线')}</button></p>}
          <button type="button" disabled={locked||!timelineDraft.length||timelineConflict} onClick={()=>run(saveTimeline)} style={{marginTop:12}}>{ui("保存时间线")}</button>
          {(episode?.timelineHistory||[]).length>0&&<details style={{marginTop:12}}><summary>{ui('历史版本（{count}）',{count:n(episode.timelineHistory.length)})}</summary><div style={{display:'grid',gap:6,marginTop:8}}>{[...episode.timelineHistory].reverse().map(entry=><div key={entry.id} style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}><span>{date(entry.createdAt)} · {ui('{count} 镜头',{count:n((entry.clips||[]).length)})}</span><button type="button" disabled={locked} onClick={()=>run(()=>restoreTimeline(entry.id))}>{ui("恢复")}</button></div>)}</div></details>}
        </section>
        <div className="mw-video-shot-list">{episode.shots.map(shot=>{
          const items=candidates.filter(c=>c.shotId===shot.id),pending=items.some(c=>['reserved','submitting','queued','running','archiving','unknown'].includes(c.status));
          return <article key={shot.id} className="mw-video-shot"><div className="mw-video-shot-title"><label><input type="checkbox" checked={selection.includes(shot.id)} disabled={locked||pending} onChange={()=>changeSelection(shot.id)}/>{ui('镜头 {number} · {seconds} 秒',{number:n(shot.number),seconds:n(shot.durationSeconds)})}</label><span>{shot.framing} {shot.camera}</span></div>
            <p>{videoPromptForShot(shot)}</p>
            <div className="mw-video-config">
              <label>{ui('已有视频素材')}<select aria-label={ui('镜头 {number} 已有视频素材',{number:n(shot.number)})} value={videoReferences[shot.id]||''} disabled={locked||pending} onChange={event=>{referenceRequests.current.delete(shot.id);setVideoReferences(values=>({...values,[shot.id]:event.target.value}));}}>
                <option value="">{ui('选择资产库视频')}</option>{(capability?.libraryVideos||[]).map(asset=><option key={asset.id} value={asset.id} disabled={asset.durationSeconds+0.04<shot.durationSeconds}>{asset.name} · {n(asset.durationSeconds)}s</option>)}
              </select></label>
              <button disabled={locked||pending||!videoReferences[shot.id]} onClick={()=>run(()=>referenceLibraryVideo(shot))}>{ui('引用已有视频')}</button>
              <button disabled={busy} onClick={()=>run(async()=>setCapability(await action('capabilities')))}>{ui('刷新视频素材')}</button>
            </div>
            <small>{ui('素材时长需覆盖镜头时长；引用后仍需预览并选为定稿，不会调用生成模型。')}</small>
            {pending&&<small>{ui("原任务处理中或待核对，请先查询；不会自动重新提交。")}</small>}
            <div className="mw-video-candidates">{items.map(c=><div className="mw-video-candidate" key={c.id}>
              {c.outputUrl&&<video controls preload="metadata" src={c.outputUrl}/>}
              <strong>{c.selected?ui('当前定稿')+' · ':''}{c.source==='asset-library-reference'?ui('资产库引用'):LABELS[c.status]?ui(LABELS[c.status]):c.status}{c.staleAt?' · '+ui('已过期'):''}</strong>
              {c.error&&<p>{c.error}</p>}
              {c.status==='unknown'&&canRecover&&current.videoAttempts?.some(attempt=>attempt.candidateId===c.id)&&<button disabled={locked} onClick={()=>run(()=>readRecovery(current.videoAttempts.find(attempt=>attempt.candidateId===c.id).id))}>核查未知提交</button>}
              {c.recoveryReceipt&&<p>未提交核查：{c.recoveryReceipt.actor} · {date(c.recoveryReceipt.recordedAt)}。原提交记录已保留。</p>}
              <small>{c.source==='asset-library-reference'?ui('已有视频素材'):c.model} · {ui('{seconds} 秒',{seconds:n(c.durationSeconds||c.duration)})}</small>
              <button disabled={locked||c.status!=='succeeded'||!c.outputUrl||Boolean(c.staleAt)||c.selected} onClick={()=>run(()=>action('select',{shotId:shot.id,candidateId:c.id}))}>{ui(c.selected?'已选定':'选为定稿')}</button>
              <button disabled={locked||pending||!model||c.status!=='succeeded'||!c.outputUrl} onClick={()=>startRedo(shot,c)}>{ui('重做镜头 {number}',{number:n(shot.number)})}</button>
              {c.outputUrl&&<a href={c.downloadUrl||c.outputUrl} download>{ui("下载镜头")}</a>}
            </div>)}</div>
          </article>;
        })}</div>
        {recovery&&<section className="mw-video-confirm" role="region" aria-label="未知视频提交核查" style={{padding:16,border:'1px solid var(--mw-line)',borderRadius:10,overflowWrap:'anywhere'}}><h3>未知视频提交核查</h3><p>{recovery.model} · {date(recovery.createdAt)} · {recovery.duration}秒 · {recovery.resolution} · {recovery.ratio} · {recovery.generateAudio?'有音频':'静音'}</p><p>{recovery.reason}</p><p>原请求 {recovery.requestSha256.slice(0,16)}。登记核查结论不会提交模型请求。</p>{recovery.receipt?<p>已登记：{recovery.receipt.actor} · {date(recovery.receipt.recordedAt)} · {recovery.receipt.note}</p>:recovery.eligible&&<><label style={{display:'grid',gap:6}}>核查来源<input aria-label="核查来源" maxLength={500} value={recoverySource} disabled={locked} onChange={event=>setRecoverySource(event.target.value)} style={{width:'100%',boxSizing:'border-box',padding:10,background:'var(--mw-control)',color:'var(--mw-text)',border:'1px solid var(--mw-line)',borderRadius:6}}/></label><label style={{display:'grid',gap:6,marginTop:12}}>核查记录<textarea aria-label="核查记录" maxLength={1200} value={recoveryNote} disabled={locked} onChange={event=>setRecoveryNote(event.target.value)} style={{width:'100%',boxSizing:'border-box',minHeight:80,padding:10,background:'var(--mw-control)',color:'var(--mw-text)',border:'1px solid var(--mw-line)',borderRadius:6}}/></label><label><input type="checkbox" checked={recoveryAcknowledged} disabled={locked} onChange={event=>setRecoveryAcknowledged(event.target.checked)}/>我已在供应商后台核对，上述时间和参数没有对应任务</label><button disabled={locked||!recoveryAcknowledged||!recoveryNote.trim()||!recoverySource.trim()} onClick={()=>run(recordRecovery)}>登记未提交结论</button></>}<button disabled={locked} onClick={()=>run(()=>readRecovery(recovery.attemptId))}>刷新原操作核查</button><button disabled={locked} onClick={()=>setRecovery(null)}>关闭核查</button></section>}
        {redo&&<fieldset aria-label={ui('单镜头重做')} disabled={locked||selectedPending} style={{marginBlock:16,padding:14,border:'1px solid var(--mw-line)',borderRadius:10,boxSizing:'border-box',maxWidth:'100%'}}><legend>{ui('单镜头重做')}</legend><p>{ui('按当前生成方式重新生成此镜头；已有候选会保留，新候选需另行选为定稿。')}</p><label style={{display:'grid',gap:8}}>{ui('重做描述')}<textarea aria-label={ui('重做描述')} maxLength={12000} value={redo.prompt} onChange={event=>{setRedo(value=>({...value,prompt:event.target.value}));setEstimate(null);}} style={{width:'100%',boxSizing:'border-box',minHeight:80,background:'var(--mw-control)',color:'var(--mw-text)',border:'1px solid var(--mw-line)',borderRadius:6,padding:10}}/></label><button type="button" onClick={()=>{setRedo(null);setEstimate(null);}}>{ui('结束单镜重做')}</button></fieldset>}
        <div className="mw-video-cost"><button disabled={locked||selectedPending||!model||!selectedShots.length||Boolean(durationIssue||frameIssue||promptIssue)} onClick={()=>run(estimateSelection)}>{ui('估算所选 {count} 个镜头',{count:n(selectedShots.length)})}</button><span>{ui("只重做一个镜头时，仅勾选该镜头；历史候选会保留。")}</span>
          {estimate&&<div className="mw-video-confirm"><strong>{estimate.model} · {ui('{count} 个镜头 · {seconds} 秒 · 预计 {amount}',{count:n(estimate.items.length),seconds:n(estimate.items.reduce((sum,i)=>sum+i.durationSeconds,0)),amount:formatCost(estimate.total,estimate.currency)})}</strong>{estimate.items[0]?.sourceReference&&<p>{ui('报价来源：{source}；有效至 {date}。',{source:estimate.items[0].sourceReference,date:date(estimate.expiresAt)})}</p>}<p>{ui("本次确认只允许每个所选镜头提交一次。上游计费以供应商账单为准。")}</p><button disabled={locked||!['CNY','USD','platform-credit'].includes(estimate.currency)} onClick={()=>run(confirmAndSubmit)}>{ui("确认费用并生成")}</button><button disabled={locked} onClick={()=>setEstimate(null)}>{ui("取消本次确认")}</button></div>}
        </div>
        <section className="mw-video-export"><h3>{ui("成片导出")}</h3><p>{ui("按分镜顺序合成当前定稿；更换候选后可生成新版本。")}</p><label><input type="checkbox" checked={settings.subtitlesEnabled} disabled={mediaLocked} onChange={e=>updateSettings({subtitlesEnabled:e.target.checked})}/>{ui("烧录对白字幕")}</label>
          <details className="mw-media-editor" style={{marginBlock:16}}><summary>配乐与字幕{mediaDirty?' · 未保存':''}</summary>
            <p>字幕时间对应源镜头，随裁切和顺序调整。保存设置或生成成片时应用；源视频与对白保留。</p>
            <div className="mw-video-config">
              <label>配乐素材<select aria-label="配乐素材" value={settings.soundtrack?.assetId||''} disabled={mediaLocked} onChange={e=>{const a=capability?.libraryAudio?.find(a=>a.id===e.target.value);updateSettings({soundtrack:a?{assetId:a.id,sha256:a.sha256,inSeconds:0,outSeconds:a.durationSeconds,offsetSeconds:0,volume:1,loop:false,fadeInSeconds:0,fadeOutSeconds:0}:null});}}><option value="">无配乐</option>{(capability?.libraryAudio||[]).map(a=><option key={a.id} value={a.id}>{a.name} · {n(a.durationSeconds)}s</option>)}</select></label>
              <input ref={uploadRef} type="file" accept="audio/*" hidden onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';run(()=>uploadAudio(files));}}/>
              <button type="button" disabled={mediaLocked} onClick={()=>uploadRef.current?.click()}>上传配乐</button><button type="button" disabled={busy} onClick={()=>run(async()=>setCapability(await action('capabilities')))}>刷新配乐素材</button>
              <label>原声音量<input aria-label="原声音量" type="number" min="0" max="2" step="0.1" value={settings.originalVolume} disabled={mediaLocked} onChange={e=>updateSettings({originalVolume:Number(e.target.value)})}/></label>
            </div>
            {settings.soundtrack&&<><audio key={settings.soundtrack.assetId} controls preload="metadata" style={{maxWidth:'100%'}} src={audioPreviewUrl} onLoadedMetadata={e=>{e.currentTarget.currentTime=settings.soundtrack.inSeconds;}} onTimeUpdate={e=>{if(e.currentTarget.currentTime>=settings.soundtrack.outSeconds){e.currentTarget.pause();e.currentTarget.currentTime=settings.soundtrack.inSeconds;}}}/><div className="mw-video-config">
              {[['inSeconds','配乐入点（秒）'],['outSeconds','配乐出点（秒）'],['offsetSeconds','成片入点（秒）'],['volume','配乐音量'],['fadeInSeconds','淡入（秒）'],['fadeOutSeconds','淡出（秒）']].map(([key,label])=><label key={key}>{label}<input aria-label={label} type="number" min="0" max={key==='volume'?2:7200} step="0.1" value={settings.soundtrack[key]} disabled={mediaLocked} onChange={e=>updateTrack({[key]:Number(e.target.value)})}/></label>)}
              <label style={{display:'flex',alignItems:'center',gap:8}}><input style={{width:'auto',minWidth:0}} type="checkbox" checked={settings.soundtrack.loop} disabled={mediaLocked} onChange={e=>updateTrack({loop:e.target.checked})}/>循环配乐</label>
            </div></>}
            <label>字幕来源<select aria-label="字幕来源" value={settings.subtitleMode} disabled={mediaLocked} onChange={e=>updateSettings({subtitleMode:e.target.value})}><option value="dialogue">分镜对白</option><option value="custom">自定义定时字幕</option></select></label>
            {settings.subtitleMode==='custom'&&<div style={{display:'grid',gap:12,marginBlock:12}}>{settings.cues.map((cue,index)=><div key={cue.id} className="mw-video-config" style={{paddingBlock:10,borderBottom:'1px solid var(--mw-line)'}}>
              <label>镜头<select aria-label={`字幕 ${index+1} 镜头`} value={cue.shotId} disabled={mediaLocked} onChange={e=>{const s=episode.shots.find(s=>s.id===e.target.value);updateSettings({cues:settings.cues.map(c=>c.id===cue.id?{...c,shotId:s.id,inSeconds:0,outSeconds:s.durationSeconds}:c)});}}>{episode.shots.map(s=><option key={s.id} value={s.id}>镜头 {n(s.number)}</option>)}</select></label>
              {['inSeconds','outSeconds'].map(key=><label key={key}>{key==='inSeconds'?'开始':'结束'}（秒）<input aria-label={`字幕 ${index+1} ${key==='inSeconds'?'开始':'结束'}`} type="number" min="0" max={episode.shots.find(s=>s.id===cue.shotId)?.durationSeconds||7200} step="0.1" value={cue[key]} disabled={mediaLocked} onChange={e=>updateSettings({cues:settings.cues.map(c=>c.id===cue.id?{...c,[key]:Number(e.target.value)}:c)})}/></label>)}
              <label style={{flexBasis:'100%'}}>字幕内容<textarea aria-label={`字幕 ${index+1} 内容`} maxLength={500} value={cue.text} disabled={mediaLocked} style={{width:'100%',minHeight:64,boxSizing:'border-box',background:'var(--mw-control)',color:'var(--mw-text)',border:'1px solid var(--mw-line)',borderRadius:6,padding:10}} onChange={e=>updateSettings({cues:settings.cues.map(c=>c.id===cue.id?{...c,text:e.target.value}:c)})}/></label>
              <button type="button" disabled={mediaLocked} onClick={()=>updateSettings({cues:settings.cues.filter(c=>c.id!==cue.id)})}>删除字幕 {index+1}</button>
            </div>)}<button type="button" disabled={mediaLocked||settings.cues.length>=100} onClick={()=>{const s=episode.shots[0];updateSettings({cues:[...settings.cues,{id:'cue-'+crypto.randomUUID(),shotId:s.id,inSeconds:0,outSeconds:s.durationSeconds,text:''}]});}}>添加字幕</button></div>}
            {mediaConflict&&<p role="alert">远端音轨字幕已变化，本地草稿保留。载入最新设置后再编辑。</p>}
            {pendingSettings&&<p role="status">保存结果待核对。<button type="button" disabled={busy} onClick={()=>run(checkSettings)}>核对设置保存结果</button></p>}
            <div className="mw-video-config"><button type="button" disabled={mediaLocked||mediaConflict||!mediaDirty} onClick={()=>run(saveMediaSettings)}>保存音轨字幕</button><button type="button" disabled={busy||Boolean(pendingSettings)} onClick={()=>run(()=>action('mediaEditGet'))}>读取最新音轨字幕</button><button type="button" disabled={mediaLocked||(!mediaDirty&&!mediaConflict)} onClick={()=>{setMediaState(createMediaEditDraft(project.id,episode));settingsRequest.current=null;}}>放弃本地音轨字幕修改</button></div>
            {(episode.dynamic?.mediaEdits||[]).length>0&&<details><summary>音轨字幕历史（{n(episode.dynamic.mediaEdits.length)}）</summary>{[...episode.dynamic.mediaEdits].reverse().map(r=><div key={r.operationId} style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',marginBlock:8}}><span>{date(r.savedAt)} · {r.actor}</span><button type="button" disabled={mediaLocked||mediaDirty||mediaConflict} onClick={()=>{settingsRequest.current=null;setMediaState(state=>({...state,settings:structuredClone(r.settings)}));}}>载入此设置</button></div>)}</details>}
          </details>
          {(timelineDirty||timelineConflict)&&<p role="status">请先保存时间线或放弃本地时间线修改，再生成成片。</p>}
          <button disabled={mediaLocked||mediaConflict||timelineDirty||timelineConflict||!canRender||episode.render?.status==='running'} onClick={()=>run(()=>action('render',{editSettings:settings,expectedRevision:current.revision,width:exportWidth,height:exportHeight}))}>{ui(episode.render?.status==='running'?'正在合成…':'生成 MP4 成片')}</button>
          {episode.render?.error&&<p role="status">{episode.render.error} {ui('可以重试合成，已生成镜头会保留。')}</p>}
          {episode.delivery?.videoUrl&&<><video controls preload="metadata" src={episode.delivery.videoUrl}/><p>{ui('{seconds} 秒',{seconds:n(episode.delivery.durationSeconds)})} · {n(episode.delivery.width)} × {n(episode.delivery.height)}</p><a href={episode.delivery.downloadUrl} download>{ui("下载 MP4 成片")}</a>{episode.delivery.subtitleUrl&&<a href={episode.delivery.subtitleUrl} download>{ui('下载 SRT 字幕')}</a>}</>}
          {historicalFilms.length>0&&<details className="mw-delivery-history"><summary>{ui("历史成片")}</summary>{historicalFilms.map(d=><div key={d.id} style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',marginTop:10}}><span>{date(d.createdAt)} · {n(d.durationSeconds)}s</span><button type="button" aria-pressed={historyPreviewId===d.id} onClick={()=>setHistoryPreviewId(d.id)}>{ui('预览此版本')}</button><a href={d.downloadUrl||d.videoUrl} download>{ui('下载 {date} 版本',{date:date(d.createdAt)})}</a>{d.subtitleUrl&&<a href={d.subtitleUrl} download>{ui('下载此版本字幕')}</a>}<button type="button" disabled={mediaLocked||mediaDirty||mediaConflict||timelineDirty||timelineConflict||episode.render?.status==='running'} onClick={()=>run(()=>previewRestore(d.id))}>{ui('恢复此版本')}</button></div>)}</details>}
          {historicalFilms.length>0&&(timelineDirty||timelineConflict)&&<p role="status">请先保存时间线，或放弃本地修改后再恢复成片。{timelineDirty&&!timelineConflict&&<button type="button" disabled={locked} onClick={()=>setTimelineState(createTimelineDraft(project.id,episode))}>放弃本地时间线修改</button>}</p>}
          {historyPreview&&<div className="mw-history-preview"><h4>{ui('历史成片预览')} · {date(historyPreview.createdAt)}</h4><video controls preload="metadata" src={historyPreview.videoUrl}/><p>{ui('预览不会更改当前成片。')}</p><button type="button" onClick={()=>setHistoryPreviewId('')}>{ui('关闭历史预览')}</button></div>}
          {pendingRestore&&<section className="mw-video-confirm" aria-label={ui('恢复结果待核对')}><p role="status">{ui(pendingRestore.unverified?'恢复记录无法读取，请保留当前页面并核对原操作。':'恢复结果待核对，请查询原操作。')}</p>{pendingRestore.body&&<><p>{pendingRestore.body.operationId}</p><button type="button" disabled={busy} onClick={()=>run(checkRestore)}>{ui('核对恢复结果')}</button></>}</section>}
          {restoration&&!pendingRestore&&<section className="mw-video-confirm" aria-label={ui('确认恢复历史成片')}><h4>{ui('恢复历史成片')}</h4><p>{n(restoration.durationSeconds)}s · {n(restoration.settings.width)} × {n(restoration.settings.height)}</p><p>{ui('恢复该版本的镜头顺序、裁切、音轨、字幕和导出设置。当前成片及历史文件都会保留。')}</p><label><input type="checkbox" checked={restoreAcknowledged} disabled={locked} onChange={e=>setRestoreAcknowledged(e.target.checked)}/>{ui('我确认恢复此版本及其时间线设置')}</label><button type="button" disabled={locked||!restoreAcknowledged||timelineDirty||timelineConflict||mediaDirty||mediaConflict} onClick={()=>run(confirmRestore)}>{ui('确认恢复此版本')}</button><button type="button" disabled={busy} onClick={()=>setRestoration(null)}>{ui('取消恢复')}</button></section>}
        </section>
      </>}
      <ProjectSpeechPanel key={project.id} project={current} onAction={onAction}/>
    </section>
  </div>;
}
