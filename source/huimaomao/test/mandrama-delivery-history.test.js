import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createMandramaStore,createEpisode} from '../mandrama-store.js';
import {createMandramaProductionService,productionFingerprint} from '../src/mandrama/production-service.js';
import {shotFingerprint} from '../src/mandrama/video-workflow.js';
import {verifyToolResult} from '../agent-service/src/result-validator.js';
import {ToolRegistry} from '../agent-service/src/tool-registry.js';

const sha=buffer=>createHash('sha256').update(buffer).digest('hex');
async function setup(t){
  const dir=await mkdtemp(path.join(os.tmpdir(),'hmm-delivery-history-'));
  const ffmpeg=process.env.FFMPEG_PATH||'ffmpeg',ffprobe=process.env.FFPROBE_PATH||'ffprobe';
  const files=[];
  for(const color of ['red','blue']){
    const file=path.join(dir,color+'.mp4');await promisify(execFile)(ffmpeg,['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i',`color=c=${color}:s=320x180:r=12:d=3`,'-c:v','libx264','-pix_fmt','yuv420p',file],{windowsHide:true,timeout:30000});
    files.push({file,artifactHash:sha(await readFile(file))});
  }
  const store=createMandramaStore({dbPath:':memory:'});await store.init();
  t.after(async()=>{store.close();assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep));await rm(dir,{recursive:true});});
  let project=await store.create('owner',{canvasMode:'free',title:'真实本地媒体成片历史'});
  project=await store.save({...project,episodes:[createEpisode({id:'ep',shots:[{id:'s1',action:'保留镜头一',durationSeconds:3},{id:'s2',action:'保留镜头二',durationSeconds:3}]})]},{expectedRevision:project.revision});
  const ep=project.episodes[0];ep.dynamic.candidates=ep.shots.flatMap((s,i)=>[0,1].map(v=>({id:`candidate-${s.id}-${v}`,operationId:`op-${s.id}-${v}`,shotId:s.id,shotSha256:shotFingerprint(s),status:'succeeded',selected:v===0,outputUrl:'/local-fixture/'+s.id+'.mp4',durationSeconds:3,artifactHash:files[(i+v)%2].artifactHash})));
  project=await store.save(project,{expectedRevision:project.revision});
  const calls={opens:0,submit:0,authorize:0};let denied=false,beforeOpen;
  const provider={open:async(owner,operationId,expected)=>{calls.opens++;await beforeOpen?.();assert.equal(owner,'owner');const m=/^op-s([12])-([01])$/.exec(operationId);assert.ok(m);const source=files[(Number(m[1])-1+Number(m[2]))%2];assert.equal(expected,sha(await readFile(source.file)));return source;}};
  const service=createMandramaProductionService({store,rootDir:path.join(dir,'renders'),ffmpegPath:ffmpeg,ffprobePath:ffprobe,provider:async()=>provider,authorizeWrite:async()=>{calls.authorize++;if(denied)throw Object.assign(Error('membership revoked'),{statusCode:403});}});
  const run=(action,body={},owner='owner')=>service.run({owner,user:{username:'actual-editor'},projectId:project.id,episodeId:'ep',action,body});
  async function render(width=320){
    const p=await store.findById('owner',project.id);await run('render',{expectedRevision:p.revision,width,height:180,subtitlesEnabled:false});
    let result;for(let i=0;i<160;i++){result=await run('deliveryStatus');if(result.status!=='running')break;await new Promise(r=>setTimeout(r,50));}
    assert.equal(result.status,'succeeded',result.render?.error);return result;
  }
  const original=await render();
  async function editAndRender(){
    let p=await store.findById('owner',project.id);const ep=p.episodes[0];
    ep.deliveryHistory.push(ep.delivery);ep.delivery=null;ep.render.status='stale';ep.shots.reverse().forEach((s,i)=>s.number=i+1);
    for(const c of ep.dynamic.candidates)c.selected=c.id.endsWith('-1');
    ep.shots[0].timelineTrim={candidateId:'candidate-s2-1',inSeconds:.5,outSeconds:2};
    await store.save(p,{expectedRevision:p.revision});return render(640);
  }
  const edited=await editAndRender();
  const preview=(await run('deliveryRestorePreview',{renderId:original.delivery.id})).restoration;
  const body={expectedRevision:preview.expectedRevision,renderId:preview.renderId,artifactHash:preview.artifactHash,inputSha256:preview.inputSha256,operationId:'restore-original-film',restoreTimeline:true};
  return {store,project,service,run,original,edited,body,files,calls,deny:()=>denied=true,onOpen:callback=>{beforeOpen=callback;}};
}

test('whole film restore returns original candidates/order/trims/settings with real original media, durable actor receipt and zero generation',async t=>{
  const c=await setup(t),restored=await c.run('deliveryRestore',c.body),ep=restored.project.episodes[0];
  assert.equal(restored.generated,false);assert.equal(restored.receipt.actor,'actual-editor');assert.equal(restored.receipt.revision,c.body.expectedRevision+1);
  assert.deepEqual(ep.shots.map(s=>s.id),['s1','s2']);assert.ok(ep.shots.every(s=>!s.timelineTrim));
  assert.deepEqual(ep.dynamic.candidates.filter(x=>x.selected).map(x=>x.id),['candidate-s1-0','candidate-s2-0']);
  assert.equal(ep.delivery.artifactHash,c.original.delivery.artifactHash);assert.equal(ep.render.request.width,320);assert.equal(productionFingerprint(ep,ep.render.request),ep.delivery.inputSha256);
  assert.ok(ep.deliveryHistory.some(x=>x.id===c.edited.delivery.id));assert.equal(ep.timelineHistory.length,1);
  assert.equal((await c.run('deliveryStatus')).status,'succeeded');
  const media=await c.service.media({owner:'owner',projectId:c.project.id,episodeId:'ep',file:c.original.delivery.id+'.mp4'});assert.equal(sha(await readFile(media.file)),c.original.delivery.artifactHash);
  assert.equal(c.calls.authorize,1);assert.equal(c.calls.submit,0);assert.equal(ep.dynamic.deliveryRestorations.length,1);
  const readback=await c.run('deliveryRestoreReceipt',{operationId:c.body.operationId});assert.deepEqual(readback.receipt,restored.receipt);
  const replay=await c.run('deliveryRestore',c.body);assert.equal(replay.reused,true);assert.equal(replay.project.revision,restored.project.revision);
  await assert.rejects(c.run('deliveryRestore',{...c.body,artifactHash:'f'.repeat(64)}),{statusCode:409});
  const args={projectId:c.project.id,episodeId:'ep',...c.body};delete args.operationId;
  const tool=new ToolRegistry().get('mandrama.delivery.restore'),response={ok:true,result:restored};
  assert.equal(verifyToolResult({owner:'actual-editor',tool,argumentsValue:args,response}).generated,false);
  for(const mutate of [r=>r.result.receipt.actor='other',r=>r.result.receipt.artifactHash='0'.repeat(64),r=>r.result.project.episodes[0].dynamic.deliveryRestorations=[]]){
    const wrong=structuredClone(response);mutate(wrong);assert.throws(()=>verifyToolResult({owner:'actual-editor',tool,argumentsValue:args,response:wrong}),{code:'delivery_restore_unverified'});
  }
});

test('stale CAS, changed source, wrong digests, missing ack, foreign owner and revocation reject without changing current film',async t=>{
  const c=await setup(t),before=await c.store.findById('owner',c.project.id);
  for(const patch of [{expectedRevision:0},{artifactHash:'f'.repeat(64)},{inputSha256:'a'.repeat(64)},{restoreTimeline:false},{path:'foreign'}])await assert.rejects(c.run('deliveryRestore',{...c.body,...patch}));
  await assert.rejects(c.run('deliveryRestore',c.body,'outsider'),{statusCode:404});
  assert.deepEqual(await c.store.findById('owner',c.project.id),before);
  c.deny();await assert.rejects(c.run('deliveryRestore',c.body),{statusCode:403});assert.deepEqual(await c.store.findById('owner',c.project.id),before);
  const changed=structuredClone(before);changed.episodes[0].shots[0].action='actual new shot content';await c.store.save(changed,{expectedRevision:before.revision});
  await assert.rejects(c.run('deliveryRestorePreview',{renderId:c.original.delivery.id}),{statusCode:409});
  assert.equal((await c.store.findById('owner',c.project.id)).episodes[0].delivery.id,c.edited.delivery.id);
});

test('corrupt historical film is refused before the write; current version and all history remain',async t=>{
  const c=await setup(t),before=await c.store.findById('owner',c.project.id);
  const artifact=await c.service.media({owner:'owner',projectId:c.project.id,episodeId:'ep',file:c.original.delivery.id+'.mp4'});
  await writeFile(artifact.file,'deliberately corrupted local fixture');
  await assert.rejects(c.run('deliveryRestore',c.body),{statusCode:409});assert.deepEqual(await c.store.findById('owner',c.project.id),before);assert.equal(c.calls.authorize,0);
});

test('concurrent same-operation restores create one receipt and recover the other response by a read',async t=>{
  const c=await setup(t),results=await Promise.allSettled([c.run('deliveryRestore',c.body),c.run('deliveryRestore',c.body)]);
  assert.ok(results.some(r=>r.status==='fulfilled'));
  for(const r of results.filter(r=>r.status==='rejected'))assert.equal(r.reason.statusCode,409);
  const readback=await c.run('deliveryRestoreReceipt',{operationId:c.body.operationId});
  assert.equal(readback.project.episodes[0].dynamic.deliveryRestorations.length,1);
  assert.equal(readback.project.revision,c.body.expectedRevision+1);
  assert.equal((await c.run('deliveryRestore',c.body)).reused,true);
});

test('missing historical film or source clip refuses restore while retaining the current playable film',async t=>{
  for(const missing of ['historical-film','source-clip']){
    const c=await setup(t),before=await c.store.findById('owner',c.project.id);
    const current=await c.service.media({owner:'owner',projectId:c.project.id,episodeId:'ep',file:c.edited.delivery.id+'.mp4'});
    const target=missing==='source-clip'?c.files[0]:await c.service.media({owner:'owner',projectId:c.project.id,episodeId:'ep',file:c.original.delivery.id+'.mp4'});
    await rm(target.file);
    await assert.rejects(c.run('deliveryRestore',c.body),{code:'ENOENT'});
    assert.deepEqual(await c.store.findById('owner',c.project.id),before);
    assert.equal(sha(await readFile(current.file)),c.edited.delivery.artifactHash);
    assert.equal(c.calls.authorize,0,'missing bytes fail before authorization to commit');
  }
});

test('membership revoked during asynchronous media verification cannot commit a restore',async t=>{
  const c=await setup(t),before=await c.store.findById('owner',c.project.id);
  c.onOpen(()=>c.deny());
  await assert.rejects(c.run('deliveryRestore',c.body),{statusCode:403});
  assert.deepEqual(await c.store.findById('owner',c.project.id),before);
  assert.equal(c.calls.authorize,1);
});

test('a concurrent project write during media verification wins and cannot be overwritten by restore',async t=>{
  const c=await setup(t);let concurrent;
  c.onOpen(async()=>{
    c.onOpen(null);
    const current=await c.store.findById('owner',c.project.id);
    current.title='另一页面已保存的标题';concurrent=await c.store.save(current,{expectedRevision:current.revision});
  });
  await assert.rejects(c.run('deliveryRestore',c.body),{statusCode:409});
  assert.deepEqual(await c.store.findById('owner',c.project.id),concurrent);
  assert.equal(concurrent.episodes[0].dynamic.deliveryRestorations?.length||0,0);
  const media=await c.service.media({owner:'owner',projectId:c.project.id,episodeId:'ep',file:c.edited.delivery.id+'.mp4'});
  assert.equal(sha(await readFile(media.file)),c.edited.delivery.artifactHash);
});
