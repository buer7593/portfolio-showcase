import test from 'node:test';
import {reviewedSyntheticImageCompliance} from './fixtures/reviewed-image-compliance.mjs';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createUserStore} from '../user-store.js';
import {createMandramaStore,createEpisode} from '../mandrama-store.js';
import {createProjectImageWorkflow,createMandramaVideoWorkflow,workflowHash} from '../src/mandrama/video-workflow.js';
const owner={username:'owner'},editor={username:'editor'};
async function fixture(t){
 const directory=await mkdtemp(path.join(os.tmpdir(),'hmm-team-generation-')),dbPath=path.join(directory,'app.db'),users=createUserStore({dbPath,reservedUsernames:['owner','editor','viewer']}),store=createMandramaStore({dbPath});await users.init();await store.init();
 const connections=[];t.after(async()=>{for(const connection of connections)connection.close();users.close();store.close();assert.equal(path.dirname(directory),path.resolve(os.tmpdir()));assert.ok(path.basename(directory).startsWith('hmm-team-generation-'));await rm(directory,{recursive:true,force:true});});
 let team=users.teams.create(owner,{name:'shared quota',operationId:'create'});
 for(const [username,role]of [['editor','editor'],['viewer','viewer']])team=users.teams.mutate(owner,team.id,{action:'member.add',username,role,expectedRevision:team.revision,operationId:'add-'+username});
 const update=patch=>{team=users.teams.mutate(owner,team.id,{action:'generation.policy',dailyImageLimit:100,dailyVideoLimit:20,maxConcurrent:4,...patch,expectedRevision:team.revision,operationId:'policy-'+crypto.randomUUID()});return team;};
 const read=()=>users.teams.detail(owner,team.id).generation;
 const reserve=(actor,input)=>{const claim=users.teams.reserveGeneration(actor,team.id,input);return{release:()=>users.teams.releaseGeneration(actor,team.id,{kind:input.kind,attemptId:input.attemptId,claimToken:claim.claimToken})};};
 return {dbPath,users,store,connections,reserve,get team(){return team;},update,read};
}
async function image(f,actor=owner,{unknown=false,count=1,safeRejectOnce=false}={}){
 const project=await f.store.create(f.team.ownerKey,{canvasMode:'free'}),binding={model:'fixture-image',providerId:'fixture',providerRevision:1};let posts=0,safeRejected=false;
 const quote={schemaVersion:1,quoteId:'synthetic-quota-only',bindingSha256:workflowHash(binding),currency:'CNY',sourceReference:'isolated fixture only',verifiedAt:'2026-01-01T00:00:00Z',expiresAt:'2099-01-01T00:00:00Z',rates:[{resolution:'2K',ratio:'1:1',unitPricePerImage:.1}]};
 const workflow=createProjectImageWorkflow({store:f.store,compliance:reviewedSyntheticImageCompliance(f.store),provider:{resolve:async()=>binding,submit:async()=>{if(safeRejectOnce&&!safeRejected){safeRejected=true;throw Object.assign(Error('local validation before IO'),{safeNoSubmission:true});}posts++;if(unknown)throw Error('uncertain fixture transport');return{id:'fixture-task',status:'succeeded',results:[{url:'https://fixture.invalid/output'}]};}},prices:{'gpt-image-2':quote},resolveReferences:async()=>[],authorize:()=>f.users.teams.requireAccess(actor,f.team.id,'write'),reserveGeneration:input=>f.reserve(actor,input),archive:async({attempt})=>({id:'asset-'+attempt.id,sha256:'a'.repeat(64)})});
 const run=(action,body)=>workflow.run({owner:f.team.ownerKey,actor:actor.username,projectId:project.id,action,body});
 const estimated=await run('estimate',{expectedRevision:project.revision,request:{model:'gpt-image-2',prompt:'synthetic quota image',count}}),confirmed=await run('confirm',{expectedRevision:estimated.project.revision,estimateId:estimated.estimate.id,estimateSha256:estimated.estimate.sha256,maximumCost:count*.1,currency:'CNY'});
 return{project,run,confirmed,posts:()=>posts,async submit(){return run('submit',{expectedRevision:confirmed.project.revision,confirmationId:confirmed.confirmation.id});}};
}
test('quota policy is versioned and idempotent, cannot be changed by editors or outside administrators',async t=>{
 const f=await fixture(t),before=f.read();assert.deepEqual(before.policy,{dailyImageLimit:100,dailyVideoLimit:20,maxConcurrent:4});
 const body={action:'generation.policy',dailyImageLimit:2,dailyVideoLimit:1,maxConcurrent:1,expectedRevision:f.team.revision,operationId:'stable-generation-policy'};
 const changed=f.users.teams.mutate(owner,f.team.id,body);assert.equal(changed.revision,f.team.revision+1);assert.equal(f.users.teams.mutate(owner,f.team.id,body).reused,true);
 const events=f.users.teams.events(owner,f.team.id).length;
 for(const patch of [{dailyImageLimit:-1},{dailyVideoLimit:1.5},{maxConcurrent:101},{currency:'CNY'}])assert.throws(()=>f.users.teams.mutate(owner,f.team.id,{...body,...patch,expectedRevision:changed.revision,operationId:crypto.randomUUID()}));
 assert.equal(f.users.teams.events(owner,f.team.id).length,events);
 assert.throws(()=>f.users.teams.mutate(editor,f.team.id,{...body,expectedRevision:changed.revision,operationId:'editor-policy'}),{statusCode:403});
 assert.throws(()=>f.users.teams.detail({username:'outsider',role:'admin'},f.team.id),{statusCode:404});
 assert.equal(f.users.teams.detail({username:'viewer'},f.team.id).generation.policy.dailyImageLimit,2);
});
test('a batch stops at the shared daily cap; only explicit resume after a policy change dispatches the remaining slot',async t=>{
 const f=await fixture(t);f.update({dailyImageLimit:1});const a=await image(f,editor,{count:2});
 let result=await a.submit();assert.deepEqual(result.imageGeneration.attempts.map(a=>a.status),['succeeded','not_submitted']);assert.equal(a.posts(),1);assert.deepEqual(f.read().usage,{imageUsed:1,videoUsed:0,active:0});
 await a.submit();assert.equal(a.posts(),1);assert.match(result.imageGeneration.attempts[1].error,/团队今日图片额度已满/);
 f.update({dailyImageLimit:2});result=await a.run('resume',{expectedRevision:result.project.revision,confirmationId:a.confirmed.confirmation.id});assert.ok(result.imageGeneration.attempts.every(a=>a.status==='succeeded'));assert.equal(a.posts(),2);assert.equal(f.read().usage.imageUsed,2);
 f.update({dailyImageLimit:0});const b=await image(f);const stopped=await b.submit();assert.equal(b.posts(),0);assert.equal(stopped.imageGeneration.attempts[0].status,'not_submitted');
 await b.run('cancel',{expectedRevision:stopped.project.revision,confirmationId:b.confirmed.confirmation.id});assert.equal(f.read().usage.imageUsed,2);
});
test('an uncertain image occupies concurrency across members and restarts; original receipt recovery releases it without a repost',async t=>{
 const f=await fixture(t);f.update({maxConcurrent:1});const a=await image(f,owner,{unknown:true}),first=await a.submit();assert.equal(first.imageGeneration.attempts[0].status,'unknown');
 const secondConnection=createUserStore({dbPath:f.dbPath,reservedUsernames:['owner']});await secondConnection.init();f.connections.push(secondConnection);assert.equal(secondConnection.teams.detail(owner,f.team.id).generation.usage.active,1);
 const b=await image(f,editor),blocked=await b.submit();assert.equal(b.posts(),0);assert.equal(blocked.imageGeneration.attempts[0].status,'not_submitted');assert.match(blocked.imageGeneration.attempts[0].error,/同时生成数/);
 const attempt=first.imageGeneration.attempts[0];await f.store.saveImageReceipt(f.team.ownerKey,a.project.id,attempt.id,'submit',{id:'existing-fixture-task',status:'succeeded',results:[{url:'https://fixture.invalid/original'}]});
 await a.run('reconcile',{attemptId:attempt.id});assert.equal(a.posts(),1);assert.equal(f.read().usage.active,0);
 await b.run('resume',{expectedRevision:blocked.project.revision,confirmationId:b.confirmed.confirmation.id});assert.equal(b.posts(),1);assert.deepEqual(f.read().usage,{imageUsed:2,videoUsed:0,active:0});
});
test('atomic reservations on two account connections cannot overbook a shared slot or change actor, project or arguments',async t=>{
 const f=await fixture(t);f.update({maxConcurrent:1});const other=createUserStore({dbPath:f.dbPath,reservedUsernames:['owner','editor']});await other.init();f.connections.push(other);
 async function prepared(actor){let p=await f.store.create(f.team.ownerKey,{canvasMode:'free'});const a={id:'imi-'+crypto.randomUUID().replaceAll('-','').padEnd(40,'a'),actor:actor.username,status:'submitting',teamQuotaRequired:true,quotaReservationPending:true,requestSha256:'b'.repeat(64),createdAt:new Date().toISOString()};p=await f.store.save({...p,imageGeneration:{attempts:[a]}},{expectedRevision:p.revision});return{owner:f.team.ownerKey,projectId:p.id,kind:'image',attemptId:a.id,requestSha256:a.requestSha256};}
 const a=await prepared(owner),b=await prepared(editor),claim=f.users.teams.reserveGeneration(owner,f.team.id,a);
 assert.throws(()=>other.teams.reserveGeneration(editor,f.team.id,b),{statusCode:429});assert.throws(()=>other.teams.reserveGeneration(owner,f.team.id,a),{statusCode:409});
 assert.throws(()=>other.teams.reserveGeneration(editor,f.team.id,a),{statusCode:409});assert.throws(()=>other.teams.reserveGeneration(owner,f.team.id,{...a,requestSha256:'c'.repeat(64)}),{statusCode:409});
 assert.equal(f.read().usage.active,1);assert.equal(f.users.teams.events(owner,f.team.id).filter(e=>e.action==='generation.reserved').length,1);
 const release={kind:a.kind,attemptId:a.attemptId,claimToken:claim.claimToken};assert.throws(()=>other.teams.releaseGeneration(editor,f.team.id,release),{statusCode:409});
 other.teams.releaseGeneration(owner,f.team.id,release);const newer=f.users.teams.reserveGeneration(owner,f.team.id,a);assert.notEqual(newer.claimToken,claim.claimToken);
 assert.throws(()=>other.teams.releaseGeneration(owner,f.team.id,release),{statusCode:409});assert.equal(f.read().usage.active,1,'stale claim cannot free a later reservation');
});
test('video submissions share concurrency with images; quota rejection does not submit or consume a daily video slot',async t=>{
 const f=await fixture(t);f.update({dailyVideoLimit:1,maxConcurrent:1});const a=await image(f,owner,{unknown:true});await a.submit();
 let p=await f.store.create(f.team.ownerKey,{canvasMode:'free'});p=await f.store.save({...p,episodes:[createEpisode({id:'ep',shots:[{id:'shot',number:1,durationSeconds:5,action:'fixture movement'}]})]},{expectedRevision:p.revision});
 const binding={providerId:'fixture',providerRevision:1,connectionId:'fixture',model:'synthetic-video'},quote={schemaVersion:1,quoteId:'fixture-video-quote',...binding,currency:'CNY',sourceReference:'isolated quota video fixture',verifiedAt:'2026-01-01T00:00:00Z',expiresAt:'2099-01-01T00:00:00Z',rates:[{resolution:'720p',mode:'text',ratio:'16:9',generateAudio:false,unitPricePerSecond:.1}]};let posts=0;
 const video={prepare:async(_owner,request)=>({...request,...binding}),validate:async()=>{},submit:async()=>{posts++;},get:async()=>null};
 const workflow=createMandramaVideoWorkflow({store:f.store,video,prices:{'fixture/synthetic-video':quote},references:async()=>[],actor:'editor',reserveGeneration:input=>f.reserve(editor,input)});
 const estimated=await workflow.estimate(f.team.ownerKey,p.id,'ep',{expectedRevision:p.revision,shotIds:['shot'],mode:'text',duration:5,ratio:'16:9',resolution:'720p',generateAudio:false}),confirmed=await workflow.confirm(f.team.ownerKey,p.id,'ep',{expectedRevision:estimated.project.revision,estimateId:estimated.estimate.id,estimateSha256:estimated.estimate.sha256});
 const result=await workflow.submit(f.team.ownerKey,p.id,'ep','shot',{expectedRevision:confirmed.project.revision,confirmationId:confirmed.confirmation.id});assert.equal(posts,0);assert.equal(result.project.videoAttempts[0].status,'failed');assert.equal(result.project.videoAttempts[0].safeNoSubmission,true);assert.equal(f.read().usage.videoUsed,0);assert.equal(f.read().usage.active,1);
});
test('pre-quota unknown records remain occupied across days and safe failures do not count as paid attempts',async t=>{
 const f=await fixture(t);let p=await f.store.create(f.team.ownerKey,{canvasMode:'free'});const yesterday=new Date(Date.now()-86400000).toISOString();
 await f.store.save({...p,videoAttempts:[{id:'legacy-video',submittedBy:'owner',status:'unknown',createdAt:yesterday},{id:'legacy-safe',submittedBy:'owner',status:'failed',safeNoSubmission:true,createdAt:new Date().toISOString()},{id:'missing-ledger',submittedBy:'owner',status:'unknown',teamQuotaRequired:true,quotaReservationPending:false,createdAt:yesterday},{id:'not-dispatched-yet',submittedBy:'owner',status:'reserved',teamQuotaRequired:true,quotaReservationPending:true,createdAt:yesterday}]},{expectedRevision:p.revision});
 assert.deepEqual(f.read().usage,{imageUsed:0,videoUsed:0,active:2});f.update({maxConcurrent:1});const a=await image(f);await a.submit();assert.equal(a.posts(),0);
});
test('known pre-IO rejection releases its claim; explicit retry reclaims the same operation',async t=>{
 const f=await fixture(t);f.update({dailyImageLimit:1,maxConcurrent:1});const a=await image(f,owner,{safeRejectOnce:true});let result=await a.submit();
 assert.equal(a.posts(),0);assert.equal(result.imageGeneration.attempts[0].status,'not_submitted');assert.deepEqual(f.read().usage,{imageUsed:0,videoUsed:0,active:0});
 result=await a.run('resume',{expectedRevision:result.project.revision,confirmationId:a.confirmed.confirmation.id});assert.equal(a.posts(),1);assert.equal(result.imageGeneration.attempts[0].status,'succeeded');assert.equal(f.read().usage.imageUsed,1);
 const events=f.users.teams.events(owner,f.team.id);assert.equal(events.filter(e=>e.action==='generation.released').length,1);assert.equal(events.filter(e=>e.action==='generation.reserved').length,2);
});
test('a queued team video reserves a shared slot and its original successful status releases image concurrency',async t=>{
 const f=await fixture(t);f.update({maxConcurrent:1,dailyVideoLimit:1});let project=await f.store.create(f.team.ownerKey,{canvasMode:'free'});project=await f.store.save({...project,episodes:[createEpisode({id:'ep',shots:[{id:'shot',number:1,durationSeconds:5,action:'fixture movement'}]})]},{expectedRevision:project.revision});
 const binding={providerId:'fixture',providerRevision:1,connectionId:'fixture',model:'synthetic-video'},quote={schemaVersion:1,quoteId:'fixture-shared-video',...binding,currency:'CNY',sourceReference:'isolated fixture',verifiedAt:'2026-01-01T00:00:00Z',expiresAt:'2099-01-01T00:00:00Z',rates:[{resolution:'720p',mode:'text',ratio:'16:9',generateAudio:false,unitPricePerSecond:.1}]};let posts=0,task=null;
 const workflow=createMandramaVideoWorkflow({store:f.store,video:{prepare:async(_owner,r)=>({...r,...binding}),validate:async()=>{},submit:async()=>{posts++;task={status:'queued'};},get:async()=>task},prices:{'fixture/synthetic-video':quote},references:async()=>[],actor:'owner',reserveGeneration:input=>f.reserve(owner,input)});
 const estimate=await workflow.estimate(f.team.ownerKey,project.id,'ep',{expectedRevision:project.revision,shotIds:['shot'],mode:'text',duration:5,ratio:'16:9',resolution:'720p',generateAudio:false}),confirmed=await workflow.confirm(f.team.ownerKey,project.id,'ep',{expectedRevision:estimate.project.revision,estimateId:estimate.estimate.id,estimateSha256:estimate.estimate.sha256});
 const args={expectedRevision:confirmed.project.revision,confirmationId:confirmed.confirmation.id};await workflow.submit(f.team.ownerKey,project.id,'ep','shot',args);assert.equal(posts,1);assert.deepEqual(f.read().usage,{imageUsed:0,videoUsed:1,active:1});
 await workflow.submit(f.team.ownerKey,project.id,'ep','shot',args);assert.equal(posts,1);
 const a=await image(f,editor),blocked=await a.submit();assert.equal(a.posts(),0);
 task={status:'succeeded',videoUrl:'/api/fixture-original-video',artifactHash:'a'.repeat(64)};await workflow.status(f.team.ownerKey,project.id,'ep');assert.equal(f.read().usage.active,0);
 await a.run('resume',{expectedRevision:blocked.project.revision,confirmationId:a.confirmed.confirmation.id});assert.equal(a.posts(),1);assert.deepEqual(f.read().usage,{imageUsed:1,videoUsed:1,active:0});
});
