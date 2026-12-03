import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {startTeamFixture} from './fixtures/team-workspace-server.mjs';
import {hashCanonicalJson} from '../agent-service/src/security.js';
import {ToolRegistry} from '../agent-service/src/tool-registry.js';
import {verifyToolResult} from '../agent-service/src/result-validator.js';

test('delivery history: ordinary team editors reuse uploaded videos through authenticated preview, trim, render and history without generation',async t=>{
 const f=await startTeamFixture({agentLocalToolsFixture:true});t.after(()=>f.close());
 const api=async(user,method,url,body,status=200)=>{const r=await f.api(user,method,url,body);assert.equal(r.status,status,r.data.error?.message||r.data.error);return r.data;};
 let {team}=await api('team-owner','POST','/api/teams',{name:'视频引用隔离验收',operationId:'video-reference-team'},201);
 for(const [username,role] of [['team-editor','editor'],['team-viewer','viewer']])({team}=await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'member.add',username,role,expectedRevision:team.revision,operationId:'add-'+username}));
 ({team}=await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'generation.policy',dailyImageLimit:0,dailyVideoLimit:0,maxConcurrent:1,expectedRevision:team.revision,operationId:'no-paid-generations'}));
 let {project}=await api('team-editor','POST','/api/mandrama/projects',{title:'已有视频精剪',canvasMode:'free',teamId:team.id,expectedTeamRevision:team.revision,operationId:'video-ref-project'},201);
 const root='/api/mandrama/projects/'+project.id;
 project=(await api('team-editor','POST',root+'/canvas-workflows',{key:'storyboard',instanceId:'video-reference-story',content:'镜头一\n镜头二',expectedRevision:project.revision})).project;
 const episodeId=project.episodes[0].id,ep=root+'/episodes/'+episodeId;
 const file=path.join(f.directory,'explicit-local-source.mp4');
 await promisify(execFile)('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=navy:s=320x180:r=12:d=5','-c:v','libx264','-pix_fmt','yuv420p',file],{windowsHide:true,timeout:30000});
 const buffer=await readFile(file);
 const upload=await api('team-editor','POST','/api/asset-library/uploads?projectId='+project.id,{name:'明确本地测试视频',filename:'explicit-source.mp4',mime:'video/mp4',mediaType:'video',bytes:buffer.length,projectId:project.id,operationId:'fixture-video-upload',idempotencyKey:'fixture-video-upload'},201);
 const uploadUrl=new URL(upload.upload.url||upload.upload.uploadUrl,f.base);assert.equal(uploadUrl.origin,f.base);uploadUrl.searchParams.set('projectId',project.id);
 const put=await fetch(uploadUrl,{method:'PUT',headers:{Cookie:f.cookies.get('team-editor'),'Content-Type':'application/octet-stream'},body:buffer});assert.equal(put.status,200);
 const completed=await api('team-editor','POST','/api/asset-library/uploads/complete?projectId='+project.id,{id:upload.session.id,kind:'other'},201),asset=completed.asset;
 let caps;for(let i=0;i<50;i++){caps=await api('team-editor','GET',root+'/video/capabilities');if(caps.libraryVideos.some(a=>a.id===asset.id))break;await new Promise(r=>setTimeout(r,100));}
 const source=caps.libraryVideos.find(a=>a.id===asset.id);assert.ok(source,'uploaded video must become a verified source');assert.match(source.sha256,/^[a-f0-9]{64}$/);assert.equal(caps.models.length,0,'video editing cannot require an available generation provider');
 const refs=[];
 for(const shot of project.episodes[0].shots){
  const route=ep+'/shots/'+shot.id+'/video-reference',body={expectedRevision:project.revision,assetId:asset.id,assetSha256:source.sha256,operationId:'reference-'+shot.id};
  await api('team-viewer','POST',route,body,403);await api('team-outsider','POST',route,body,404);
  let result;
  if(refs.length){
   const toolId='mandrama.video.reference',argumentsValue={projectId:project.id,episodeId,shotId:shot.id,assetId:asset.id,assetSha256:source.sha256,expectedRevision:project.revision};
   const toolCall={owner:'team-editor',role:'user',toolId,argumentsValue,idempotencyKey:'agent-reference-'+shot.id};
   await assert.rejects(f.client.execute(toolCall),{code:'AGENT_APPROVAL_REQUIRED'});
   const response=await f.client.execute({...toolCall,approval:{decision:'approve',toolId,argumentsSha256:hashCanonicalJson(argumentsValue)}});result=response.result;
   const verify=response=>verifyToolResult({owner:'team-editor',tool:new ToolRegistry().get(toolId),argumentsValue,response});assert.equal(verify(response).generated,false);
   for(const patch of [r=>r.result.receipt.actor='outsider',r=>r.result.receipt.requestSha256='0'.repeat(64),r=>r.result.candidate.source='generated',r=>delete r.result.candidate,r=>delete r.result.project.revision]){const wrong=structuredClone(response);patch(wrong);assert.throws(()=>verify(wrong),{code:'video_reference_unverified'});}
  }else result=await api('team-editor','POST',route,body);
  project=result.project;refs.push(result.candidate);
  assert.equal(result.candidate.selected,false);assert.equal(result.candidate.source,'asset-library-reference');assert.equal(result.receipt.actor,'team-editor');
  if(refs.length===1){const replay=await api('team-editor','POST',route,body);assert.equal(replay.reused,true);assert.equal(replay.project.revision,project.revision);}
  project=(await api('team-editor','POST',ep+'/shots/'+shot.id+'/candidates/'+result.candidate.id+'/select',{expectedRevision:project.revision})).project;
 }
 assert.equal(project.videoAttempts.length,0);assert.equal(project.episodes[0].dynamic.confirmations.length,0);
 assert.equal((await api('team-editor','GET',ep+'/video/status')).candidates.length,2,'refresh of references cannot require generation credentials');
 const read=(url,user='team-viewer',headers={})=>fetch(f.base+url,{redirect:'manual',headers:{Cookie:f.cookies.get(user),...headers}});
 const media=await read(refs[0].outputUrl,'team-viewer',{Range:'bytes=0-99'});assert.equal(media.status,206);assert.equal((await media.arrayBuffer()).byteLength,100);
 const outsider=await read(refs[0].outputUrl,'team-outsider');assert.ok([403,404].includes(outsider.status));
 await api('team-editor','POST',ep+'/delivery/render',{expectedRevision:project.revision,width:320,height:180,subtitlesEnabled:false},202);
 let original;for(let i=0;i<150;i++){original=await api('team-editor','GET',ep+'/delivery/status');project=original.project;if(original.status!=='running')break;await new Promise(r=>setTimeout(r,100));}assert.equal(original.status,'succeeded',original.render?.error);
 const before=structuredClone(project),shots=project.episodes[0].shots;
 const clips=[...shots].reverse().map((shot,index)=>({shotId:shot.id,durationSeconds:5,...(!index?{trim:{candidateId:refs.find(c=>c.shotId===shot.id).id,inSeconds:1,outSeconds:3.5}}:{})}));
 const edited=await api('team-editor','PUT',root+'/timeline',{episodeId,expectedRevision:project.revision,clips});project=edited.project;
 assert.equal(edited.timeline.totalDurationSeconds,7.5);const snapshotId=project.episodes[0].timelineHistory.at(-1).id;
 await api('team-editor','PUT',root+'/timeline',{episodeId,expectedRevision:before.revision,clips},409);
 const render=await api('team-editor','POST',ep+'/delivery/render',{expectedRevision:project.revision,width:640,height:360,subtitlesEnabled:false},202);project=render.project;
 let status;for(let i=0;i<150;i++){status=await api('team-editor','GET',ep+'/delivery/status');project=status.project;if(status.status!=='running')break;await new Promise(r=>setTimeout(r,100));}
 assert.equal(status.status,'succeeded',status.render?.error);assert.ok(Math.abs(status.delivery.durationSeconds-7.5)<.15);assert.deepEqual(status.delivery.selectedCandidates.map(c=>c.shotId),clips.map(c=>c.shotId));
 assert.equal((await read(status.delivery.videoUrl)).status,200);
 const previewArgs={projectId:project.id,episodeId,renderId:original.delivery.id};
 const previewResponse=await f.client.execute({owner:'team-editor',role:'user',toolId:'mandrama.delivery.restore_preview',argumentsValue:previewArgs,idempotencyKey:'preview-original-film'});
 assert.equal(verifyToolResult({owner:'team-editor',tool:new ToolRegistry().get('mandrama.delivery.restore_preview'),argumentsValue:previewArgs,response:previewResponse}).generated,false);
 const preview=previewResponse.result.restoration;
 const body={expectedRevision:project.revision,renderId:original.delivery.id,artifactHash:original.delivery.artifactHash,inputSha256:original.delivery.inputSha256,operationId:'direct-history-check',restoreTimeline:true};
 await api('team-viewer','POST',ep+'/delivery/restore',body,403);await api('team-outsider','POST',ep+'/delivery/restore',body,404);
 await api('team-editor','POST',ep+'/delivery/restore',{...body,expectedRevision:0},409);
 await api('team-editor','POST',ep+'/delivery/restore',{...body,restoreTimeline:false},422);
 const argumentsValue={...previewArgs,expectedRevision:preview.expectedRevision,artifactHash:preview.artifactHash,inputSha256:preview.inputSha256,restoreTimeline:true};
 const toolId='mandrama.delivery.restore',toolCall={owner:'team-editor',role:'user',toolId,argumentsValue,idempotencyKey:'restore-original-film-agent'};
 await assert.rejects(f.client.execute(toolCall),{code:'AGENT_APPROVAL_REQUIRED'});
 const restoredResponse=await f.client.execute({...toolCall,approval:{decision:'approve',toolId,argumentsSha256:hashCanonicalJson(argumentsValue)}});
 const verified=verifyToolResult({owner:'team-editor',tool:new ToolRegistry().get(toolId),argumentsValue,response:restoredResponse});assert.equal(verified.generated,false);assert.equal(verified.current,true);
 const restored=restoredResponse.result;project=restored.project;
 assert.deepEqual(project.episodes[0].shots,before.episodes[0].shots);assert.equal(project.episodes[0].delivery.artifactHash,original.delivery.artifactHash);assert.equal(project.episodes[0].render.request.width,320);
 assert.equal(project.videoAttempts.length,0);assert.equal(project.episodes[0].dynamic.videoReferences.length,2);assert.equal(project.episodes[0].dynamic.deliveryRestorations.length,1);
 assert.equal((await read(original.delivery.videoUrl)).status,200);assert.equal((await read(status.delivery.videoUrl)).status,200,'both actual film files remain readable');
 const receipt=await api('team-editor','GET',ep+'/delivery/restore-receipt?operationId='+restored.receipt.operationId);assert.deepEqual(receipt.receipt,restored.receipt);
 const replay=await api('team-editor','POST',ep+'/delivery/restore',{...body,operationId:restored.receipt.operationId});assert.equal(replay.reused,true);assert.equal(replay.project.revision,project.revision);
 await api('team-editor','POST',ep+'/delivery/restore',{...body,operationId:restored.receipt.operationId,artifactHash:'f'.repeat(64)},409);
 const {project:context}=await api('team-editor','GET',root+'/context');assert.equal(context.episodes[0].delivery.artifactHash,original.delivery.artifactHash);
 ({team}=await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'member.remove',username:'team-editor',expectedRevision:team.revision,operationId:'remove-film-history-editor'}));
 await api('team-editor','GET',ep+'/delivery/restore-receipt?operationId='+restored.receipt.operationId,undefined,404);assert.equal((await read(original.delivery.videoUrl,'team-editor')).status,404);
});
