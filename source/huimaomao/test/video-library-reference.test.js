import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createMandramaStore,createEpisode} from '../mandrama-store.js';
import {createMandramaProductionService} from '../src/mandrama/production-service.js';

async function setup(t,options={}){
 const store=createMandramaStore({dbPath:':memory:'});await store.init();t.after(()=>store.close());
 let project=await store.create('owner',{canvasMode:'free',title:'引用已有视频'});
 project=await store.save({...project,episodes:[createEpisode({id:'ep',shots:[{id:'shot',action:'原镜头',durationSeconds:4}]})]},{expectedRevision:project.revision});
 const buffer=Buffer.from('explicit isolated media resolver fixture'),sha256=createHash('sha256').update(buffer).digest('hex');let source={assetId:'owned-video',assetVersionId:'version-owned-video',sha256,bytes:buffer.length,durationSeconds:5,width:640,height:360,buffer},providers=0;
 const service=createMandramaProductionService({store,rootDir:process.cwd(),authorizeWrite:options.authorizeWrite,provider:async()=>{providers++;throw Error('UNEXPECTED_PROVIDER');},resolveVideoAsset:async(owner,id,context)=>{assert.equal(owner,'owner');assert.equal(context.projectId,project.id);if(id!=='owned-video'||!source)throw Object.assign(Error('missing asset'),{statusCode:404});if(context.assetVersionId!==undefined)assert.equal(context.assetVersionId,source.assetVersionId);await options.onResolve?.();return source;}});
 const request={expectedRevision:project.revision,shotId:'shot',assetId:'owned-video',assetSha256:sha256,operationId:'reference-intent-1'};
 return{store,project,request,sha256,buffer,service,run:body=>service.run({owner:'owner',user:{username:'actor'},projectId:project.id,episodeId:'ep',action:'reference',body}),setSource:v=>source=v,source:()=>source,providers:()=>providers};
}
test('owned video references persist a distinct source and receipt without a supplier call or automatic selection',async t=>{
 const c=await setup(t),result=await c.run(c.request),saved=await c.store.findById('owner',c.project.id);
 assert.equal(result.receipt.kind,'video-library-reference');assert.equal(result.receipt.actor,'actor');assert.equal(result.receipt.assetSha256,c.sha256);assert.equal(result.receipt.revision,c.project.revision+1);
 assert.equal(saved.episodes[0].dynamic.candidates.length,1);assert.equal(result.candidate.source,'asset-library-reference');assert.equal(result.candidate.selected,false);assert.equal(result.candidate.assetId,'owned-video');assert.equal(result.candidate.artifactHash,c.sha256);
 assert.equal(saved.videoAttempts.length,0);assert.equal(c.providers(),0);
 const replay=await c.run(c.request);assert.equal(replay.reused,true);assert.equal(replay.project.revision,saved.revision);
 await assert.rejects(c.run({...c.request,assetId:'different'}),{statusCode:409});
 assert.equal((await c.store.findById('owner',c.project.id)).revision,saved.revision);
});
test('video references reject foreign project ownership, source drift, invalid fields and stale revisions without writes',async t=>{
 const c=await setup(t);
 await assert.rejects(c.service.run({owner:'outsider',projectId:c.project.id,episodeId:'ep',action:'reference',body:c.request}),{statusCode:404});
 for(const patch of [{assetSha256:'f'.repeat(64)},{expectedRevision:0},{sourceUrl:'https://example.invalid/video.mp4'},{assetId:'foreign-video'}])await assert.rejects(c.run({...c.request,...patch}));
 assert.equal((await c.store.findById('owner',c.project.id)).revision,c.project.revision);assert.equal(c.providers(),0);
});
test('parallel reference submissions cannot duplicate the candidate or reset the original receipt',async t=>{
 const c=await setup(t),results=await Promise.allSettled([c.run(c.request),c.run(c.request)]);
 assert.ok(results.some(r=>r.status==='fulfilled'));
 const replay=await c.run(c.request);assert.equal(replay.reused,true);assert.equal(replay.project.episodes[0].dynamic.candidates.length,1);assert.equal(replay.project.episodes[0].dynamic.videoReferences.length,1);assert.equal(c.providers(),0);
});
test('reference preview revalidates the source hash and revocation without opening a provider operation',async t=>{
 const c=await setup(t),result=await c.run(c.request),input={owner:'owner',projectId:c.project.id,episodeId:'ep',file:result.candidate.id+'.mp4'};
 assert.deepEqual((await c.service.media(input)).buffer,c.buffer);
 c.setSource({...c.source(),sha256:'f'.repeat(64)});await assert.rejects(c.service.media(input),{statusCode:409});
 c.setSource(null);await assert.rejects(c.service.media(input),{statusCode:404});assert.equal(c.providers(),0);
});

test('reference content type is pinned and short sources cannot silently stretch a shot',async t=>{
 const c=await setup(t);c.setSource({...c.source(),durationSeconds:3});await assert.rejects(c.run(c.request),{statusCode:422});
 c.setSource({...c.source(),durationSeconds:5,mime:'video/webm'});const result=await c.run(c.request);assert.ok(result.candidate.outputUrl.endsWith('.webm'));
 const input={owner:'owner',projectId:c.project.id,episodeId:'ep',file:result.candidate.id+'.webm'};assert.equal((await c.service.media(input)).mime,'video/webm');
 await assert.rejects(c.service.media({...input,file:result.candidate.id+'.mp4'}),{statusCode:404});assert.equal(c.providers(),0);
});

test('video reference rechecks write authority after asynchronous source validation',async t=>{
 let allowed=true;
 const c=await setup(t,{onResolve:async()=>{allowed=false;},authorizeWrite:async()=>{if(!allowed)throw Object.assign(Error('revoked while validating'),{statusCode:403});}});
 await assert.rejects(c.run(c.request),{statusCode:403});
 const unchanged=await c.store.findById('owner',c.project.id);assert.equal(unchanged.revision,c.project.revision);assert.equal(unchanged.videoAttempts.length,0);assert.equal(c.providers(),0);
});
