import test from 'node:test';
import assert from 'node:assert/strict';
import {startTeamFixture} from './fixtures/team-workspace-server.mjs';
import {reviewSyntheticImageEstimate} from './fixtures/reviewed-image-compliance.mjs';

test('actual team generation HTTP preserves review gates, renews stale approvals after quota changes and never reposts completed attempts',async t=>{
 const f=await startTeamFixture({imageFixture:true});t.after(()=>f.close());
 async function api(user,method,path,body,status=200){const r=await f.api(user,method,path,body);assert.equal(r.status,status,JSON.stringify(r.data));return r.data;}
 let{team}=await api('team-owner','POST','/api/teams',{name:'shared generation HTTP',operationId:'shared-http-create'},201);
 for(const [username,role]of [['team-editor','editor'],['team-viewer','viewer']])({team}=await api('team-owner','POST',`/api/teams/${team.id}/commands`,{action:'member.add',username,role,expectedRevision:team.revision,operationId:'add-'+username}));
 const change=async patch=>{({team}=await api('team-owner','POST',`/api/teams/${team.id}/commands`,{action:'generation.policy',dailyImageLimit:0,dailyVideoLimit:0,maxConcurrent:1,...patch,expectedRevision:team.revision,operationId:crypto.randomUUID()}));};
 await change({});
 const {project}=await api('team-owner','POST','/api/mandrama/projects',{teamId:team.id,expectedTeamRevision:team.revision,operationId:'shared-http-project',canvasMode:'free'},201),root=`/api/mandrama/projects/${project.id}/images/`;
 await api('team-viewer','POST',`/api/teams/${team.id}/commands`,{action:'generation.policy',dailyImageLimit:99,dailyVideoLimit:99,maxConcurrent:99,expectedRevision:team.revision,operationId:'viewer-cannot-set'},403);
 const estimate=await api('team-editor','POST',root+'estimate',{expectedRevision:project.revision,request:{model:'gpt-image-2',prompt:'only synthetic image generation',count:2}});
 await reviewSyntheticImageEstimate(f,estimate.estimate,'team-editor');
 const confirmed=await api('team-editor','POST',root+'confirm',{expectedRevision:estimate.project.revision,estimateId:estimate.estimate.id,estimateSha256:estimate.estimate.sha256,maximumCost:.2,currency:'CNY'});
 let result=await api('team-editor','POST',root+'submit',{expectedRevision:confirmed.project.revision,confirmationId:confirmed.confirmation.id});assert.deepEqual(result.imageGeneration.attempts.map(a=>a.status),['not_submitted','not_submitted']);assert.match(result.imageGeneration.attempts[0].error,/团队今日图片额度已满/);
 assert.equal((await api('team-viewer','GET','/api/asset-library?projectId='+project.id)).total,0);assert.deepEqual((await api('team-owner','GET',`/api/teams/${team.id}`)).team.generation.usage,{imageUsed:0,videoUsed:0,active:0});
 result=await api('team-editor','POST',root+'resume',{expectedRevision:result.project.revision,confirmationId:confirmed.confirmation.id});
 await change({dailyImageLimit:1});
 const stale=await api('team-editor','POST',root+'resume',{expectedRevision:result.project.revision,confirmationId:confirmed.confirmation.id},409);assert.equal(stale.code,'COMPLIANCE_CHECK_STALE'); result=await api('team-editor','POST',root+'cancel',{expectedRevision:result.project.revision,confirmationId:confirmed.confirmation.id});
 const renew=async count=>{const latest=await api('team-editor','GET',root+'status');const next=await api('team-editor','POST',root+'estimate',{expectedRevision:latest.project.revision,request:{model:'gpt-image-2',prompt:'only synthetic image generation',count}});await reviewSyntheticImageEstimate(f,next.estimate,'team-editor');return api('team-editor','POST',root+'confirm',{expectedRevision:next.project.revision,estimateId:next.estimate.id,estimateSha256:next.estimate.sha256,maximumCost:count*.1,currency:'CNY'});};
 const second=await renew(2);result=await api('team-editor','POST',root+'submit',{expectedRevision:second.project.revision,confirmationId:second.confirmation.id});assert.deepEqual(result.imageGeneration.attempts.filter(a=>a.confirmationId===second.confirmation.id).map(a=>a.status),['succeeded','not_submitted']);
 assert.equal((await api('team-owner','GET',`/api/teams/${team.id}`)).team.generation.usage.imageUsed,1);
 await api('team-viewer','POST',root+'resume',{expectedRevision:result.project.revision,confirmationId:second.confirmation.id},403);
 result=await api('team-editor','POST',root+'resume',{expectedRevision:result.project.revision,confirmationId:second.confirmation.id});assert.equal(result.imageGeneration.attempts.filter(a=>a.status==='succeeded').length,1);
 await change({dailyImageLimit:2});await api('team-editor','POST',root+'resume',{expectedRevision:result.project.revision,confirmationId:second.confirmation.id},409);
 result=await api('team-editor','POST',root+'cancel',{expectedRevision:result.project.revision,confirmationId:second.confirmation.id});
 const third=await renew(1);result=await api('team-editor','POST',root+'submit',{expectedRevision:third.project.revision,confirmationId:third.confirmation.id});assert.equal(result.imageGeneration.attempts.filter(a=>a.status==='succeeded').length,2);
 await api('team-editor','POST',root+'submit',{expectedRevision:third.project.revision,confirmationId:third.confirmation.id});
 const detail=(await api('team-viewer','GET',`/api/teams/${team.id}`)).team;assert.deepEqual(detail.generation.usage,{imageUsed:2,videoUsed:0,active:0});assert.equal(detail.generation.records.filter(r=>r.reserved&&!r.released).length,2);assert.ok(detail.generation.records.every(r=>r.actor==='team-editor'));
 assert.equal(JSON.stringify(detail).includes('claimToken'),false,'private quota claim proofs never enter the team response');
 assert.equal((await api('team-owner','GET','/api/asset-library?projectId='+project.id)).total,2);
 const events=(await api('team-owner','GET',`/api/teams/${team.id}/events`)).records;assert.equal(events.filter(e=>e.action==='generation.reserved').length,2);
 ({team}=await api('team-owner','POST',`/api/teams/${team.id}/commands`,{action:'member.remove',username:'team-editor',expectedRevision:team.revision,operationId:'revoke-generator'}));
 await api('team-editor','GET',`/api/teams/${team.id}`,undefined,404);await api('team-editor','GET',root+'status',undefined,404);
});
