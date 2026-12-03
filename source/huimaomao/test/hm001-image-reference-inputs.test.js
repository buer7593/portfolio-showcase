import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {deflateSync} from 'node:zlib';
import test from 'node:test';
import {reviewedSyntheticImageCompliance,reviewSyntheticImageEstimate} from './fixtures/reviewed-image-compliance.mjs';
import {startTeamFixture} from './fixtures/team-workspace-server.mjs';
import {hashCanonicalJson} from '../agent-service/src/security.js';
import {createProjectImageReferenceHost} from '../src/mandrama/project-image-references.js';
import {createMandramaStore} from '../mandrama-store.js';
import {createProjectImageWorkflow,workflowHash} from '../src/mandrama/video-workflow.js';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function png(corrupt=false){
 const crc=bytes=>{let n=0xffffffff;for(const b of bytes){n^=b;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);}return(n^0xffffffff)>>>0;};
 const chunk=(name,data)=>{const type=Buffer.from(name),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(data.length);sum.writeUInt32BE(crc(Buffer.concat([type,data])));return Buffer.concat([size,type,data,sum]);};
 const header=Buffer.alloc(13);header.writeUInt32BE(12);header.writeUInt32BE(8,4);header[8]=8;header[9]=6;
 const raw=Buffer.alloc(49*8);for(let y=0;y<8;y++)for(let x=0;x<12;x++){const at=y*49+x*4+1;raw[at]=x*20;raw[at+1]=y*30;raw[at+2]=80;raw[at+3]=255;}
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',corrupt?Buffer.from('corrupt-deflate-image-data'):deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
async function fixture(t){
 const f=await startTeamFixture({imageFixture:true,agentImageToolsFixture:true});t.after(()=>f.close());
 const api=async(method,url,body,status=200)=>{const r=await f.api('team-owner',method,url,body);assert.equal(r.status,status,r.data.error||'unexpected HTTP status');if(r.data.estimate)await reviewSyntheticImageEstimate(f,r.data.estimate,'team-owner');return r.data;};
 const {project}=await api('POST','/api/mandrama/projects',{title:'C02 immutable references',canvasMode:'free'},201);
 const {project:other}=await api('POST','/api/mandrama/projects',{title:'C02 same actor other project',canvasMode:'free'},201);
 const root='/api/mandrama/projects/'+project.id;
 const upload=async(name,bytes)=>{
  const started=await api('POST','/api/asset-library/uploads?projectId='+project.id,{projectId:project.id,name,filename:name,mime:'image/png',mediaType:'image',bytes:bytes.length,operationId:name},201);
  const url=new URL(started.upload.url,f.base);assert.equal(url.origin,f.base);url.searchParams.set('projectId',project.id);
  assert.equal((await fetch(url,{method:'PUT',headers:{Cookie:f.cookies.get('team-owner'),'content-type':'application/octet-stream'},body:bytes})).status,200);
  return(await api('POST','/api/asset-library/uploads/complete?projectId='+project.id,{id:started.session.id,kind:'other',sha256:sha(bytes)},201)).asset;
 };
 const estimate=async(assetId,{projectId=project.id,status=200}={})=>api('POST','/api/mandrama/projects/'+projectId+'/images/estimate',{expectedRevision:1,request:{model:'gpt-image-2',prompt:'local synthetic reference validation only',referenceAssetIds:[assetId]}},status);
 return{f,api,project,other,root,upload,estimate};
}

test('C02 ordinary image estimates reject a same-owner reference from another project before saving',async t=>{
 const x=await fixture(t),asset=await x.upload('c02-project-reference.png',png());
 await x.estimate(asset.id,{projectId:x.other.id,status:404});
 assert.equal((await x.api('GET','/api/mandrama/projects/'+x.other.id)).project.revision,1);
});

test('C02 ordinary image estimates decode pixels instead of trusting an uploaded SHA and PNG header',async t=>{
 const x=await fixture(t),asset=await x.upload('c02-corrupt-reference.png',png(true));
 await x.estimate(asset.id,{status:422});
 assert.equal((await x.api('GET',x.root)).project.revision,1);
});

test('C02 HTTP and signed Agent estimates bind a reusable decoded version; byte drift after approval never dispatches',async t=>{
 const x=await fixture(t),bytes=png(),asset=await x.upload('c02-approved-reference.png',bytes);
 const e=(await x.estimate(asset.id)).estimate,ref=e.references[0];
 assert.deepEqual({id:ref.id,projectId:ref.projectId,sha256:ref.sha256,bytes:ref.bytes,width:ref.width,height:ref.height,mime:ref.mime},{id:asset.id,projectId:x.project.id,sha256:sha(bytes),bytes:bytes.length,width:12,height:8,mime:'image/png'});
 assert.ok(ref.assetVersionId);assert.equal(JSON.stringify(e).includes('buffer'),false);
 const toolArgs={projectId:x.project.id,expectedRevision:2,request:e.request};
 const result=await x.f.client.execute({owner:'team-owner',role:'admin',toolId:'mandrama.image.estimate',argumentsValue:toolArgs,idempotencyKey:'reference-version-agent',approval:{decision:'approve',toolId:'mandrama.image.estimate',argumentsSha256:hashCanonicalJson(toolArgs)}});
 assert.equal(result.ok,true);assert.deepEqual(result.result.estimate.references,[ref]);
 const foreignArgs={...toolArgs,projectId:x.other.id,expectedRevision:1};
 await assert.rejects(x.f.client.execute({owner:'team-owner',role:'admin',toolId:'mandrama.image.estimate',argumentsValue:foreignArgs,idempotencyKey:'reference-project-agent',approval:{decision:'approve',toolId:'mandrama.image.estimate',argumentsSha256:hashCanonicalJson(foreignArgs)}}),{statusCode:404});
 const confirmation=await x.api('POST',x.root+'/images/confirm',{expectedRevision:3,estimateId:e.id,estimateSha256:e.sha256,maximumCost:e.quote.total,currency:e.quote.currency});
 const file=asset.referenceFile;assert.equal(path.basename(file),file);
 const changed=Buffer.from(bytes);changed[changed.length-1]^=1;
 await writeFile(path.join(x.f.directory,'asset-library-uploads',file),changed);
 await x.api('POST',x.root+'/images/submit',{expectedRevision:confirmation.project.revision,confirmationId:confirmation.confirmation.id},409);
 const status=await x.api('GET',x.root+'/images/status');assert.equal(status.imageGeneration.attempts.length,0);
 await writeFile(path.join(x.f.directory,'asset-library-uploads',file),bytes);
 const submission={expectedRevision:status.project.revision,confirmationId:confirmation.confirmation.id};
 const completed=await x.api('POST',x.root+'/images/submit',submission);
 assert.equal(completed.imageGeneration.attempts.length,1);assert.equal(completed.imageGeneration.attempts[0].status,'succeeded');
 const replay=await x.api('POST',x.root+'/images/submit',submission);assert.deepEqual(replay.imageGeneration.attempts,completed.imageGeneration.attempts);
});

test('C02 final input read uses the approved version and rejects missing bindings, changed dimensions and revoked access',async()=>{
 const bytes=png(),binding={projectId:'project',assetId:'asset',assetVersionId:'version-original',sha256:sha(bytes),bytes:bytes.length,width:12,height:8,actor:'actor'};
 let permission=true,drift=false,reads=0;
 const host=createProjectImageReferenceHost({authorize:async()=>{if(!permission)throw Object.assign(Error('revoked'),{statusCode:404});},prepareSource:async input=>{
   reads++;assert.equal(input.assetId,'asset');assert.equal(input.project.id,'project');
   if(!input.pin){assert.equal(input.assetVersionId,'version-original');assert.equal(input.sha256,sha(bytes));}
   return{binding:{...binding,...(drift?{width:10}:{})},mime:'image/png',buffer:bytes};
 }});
 const args={owner:'owner',actor:'actor',projectId:'project',ids:['asset']};
 const references=await host.resolve(args),actual=await host.readApproved({...args,references});
 assert.deepEqual(actual[0].buffer,bytes);assert.equal(actual[0].assetVersionId,'version-original');
 for(const patched of [undefined,[],[{...references[0],projectId:'another-project'}],[{...references[0],id:'another-asset'}],[{...references[0],assetVersionId:''}]]){
  const before=reads;await assert.rejects(host.readApproved({...args,references:patched}),{statusCode:409});assert.equal(reads,before);
 }
 drift=true;await assert.rejects(host.readApproved({...args,references}),{statusCode:409});
 permission=false;const before=reads;await assert.rejects(host.readApproved({...args,references}),{statusCode:404});assert.equal(reads,before);
});

test('C02 last-moment reference failure is known unsubmitted, releases synthetic quota and only explicit resume can dispatch',async t=>{
 const store=createMandramaStore({dbPath:':memory:'});await store.init();t.after(()=>store.close());
 const project=await store.create('team:reference-fixture',{canvasMode:'free'}),bytes=png();
 let drift=false,reservations=0,releases=0,supplierPosts=0,received;
 const source={projectId:project.id,assetId:'source',assetVersionId:'version-original',sha256:sha(bytes),bytes:bytes.length,width:12,height:8};
 const host=createProjectImageReferenceHost({prepareSource:async({pin,assetVersionId})=>{
  if(!pin)assert.equal(assetVersionId,source.assetVersionId);
  return{binding:{...source,...(!pin&&drift?{width:11}:{})},mime:'image/png',buffer:bytes};
 }});
 const binding={routeId:'fixture-image',providerId:'isolated-fixture',model:'no-model-call'};
 const quote={schemaVersion:1,quoteId:'synthetic-only',bindingSha256:workflowHash(binding),currency:'CNY',sourceReference:'synthetic test only',verifiedAt:'2026-01-01T00:00:00Z',expiresAt:'2099-01-01T00:00:00Z',rates:[{resolution:'2K',ratio:'1:1',unitPricePerImage:.1}]};
 const common={owner:project.owner,actor:'actor',projectId:project.id};
 const workflow=createProjectImageWorkflow({store,compliance:reviewedSyntheticImageCompliance(store),prices:{'gpt-image-2':quote},resolveReferences:(owner,ids,identity)=>host.resolve({...common,owner,ids,identity}),
  reserveGeneration:async()=>{reservations++;if(reservations===1)drift=true;return{release:async()=>releases++};},
  provider:{resolve:async()=>binding,submit:async input=>{
    try{await host.readApproved({...common,ids:input.request.referenceAssetIds,references:input.references});}catch(error){error.safeNoSubmission=true;throw error;}
    supplierPosts++;received=structuredClone(input.references);input.references[0].sha256='0'.repeat(64);
    return{id:'local-task',status:'succeeded'};
  }},archive:async()=>({id:'local-output',sha256:'a'.repeat(64)})});
 const run=(action,body)=>workflow.run({...common,action,body});
 const estimated=await run('estimate',{expectedRevision:1,request:{model:'gpt-image-2',prompt:'synthetic only',referenceAssetIds:['source']}}),e=estimated.estimate;
 const confirmed=await run('confirm',{expectedRevision:estimated.project.revision,estimateId:e.id,estimateSha256:e.sha256,maximumCost:.1,currency:'CNY'});
 const originalSubmit={expectedRevision:confirmed.project.revision,confirmationId:confirmed.confirmation.id};
 let result=await run('submit',originalSubmit);
 assert.equal(result.imageGeneration.attempts[0].status,'not_submitted');assert.equal(result.imageGeneration.attempts[0].safeNoSubmission,true);assert.equal(supplierPosts,0);assert.equal(releases,1);
 await run('submit',originalSubmit);assert.equal(reservations,1,'original submit replay never dispatches');
 drift=false;result=await run('resume',{expectedRevision:result.project.revision,confirmationId:confirmed.confirmation.id});
 assert.equal(result.imageGeneration.attempts[0].status,'succeeded');assert.equal(supplierPosts,1);assert.equal(reservations,2);
 assert.deepEqual(received,e.references);assert.deepEqual(result.imageGeneration.estimates[0].references,e.references,'provider receives a copy of the approved snapshot');
});
