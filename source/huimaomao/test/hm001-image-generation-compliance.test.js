import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {startTeamFixture} from './fixtures/team-workspace-server.mjs';
import {hashCanonicalJson} from '../agent-service/src/security.js';

const original={content:'original',references:'unknown',realPerson:'none'};
test('actual image gateway separates allow/review/deny from fee approval; exact original operations never redispatch',async t=>{
  const f=await startTeamFixture({imageFixture:true,agentImageToolsFixture:true});t.after(()=>f.close());
  const api=async(user,method,p,body,status=200)=>{const r=await f.api(user,method,p,body);assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
  const {project}=await api('team-editor','POST','/api/mandrama/projects',{title:'实际图片统一检查',canvasMode:'free'},201),p='/api/mandrama/projects/'+project.id+'/images/',base='/api/mandrama/generation-checks';
  const count=async()=>(await api('team-editor','GET',p+'capabilities')).fixtureDispatches;
  const estimate=async(rightsDeclaration)=>{const state=await api('team-editor','GET',p+'status');return api('team-editor','POST',p+'estimate',{expectedRevision:state.project.revision,request:{model:'gpt-image-2',prompt:'原创抽象几何背景',rightsDeclaration}});};
  const confirm=(e,status=200)=>api('team-editor','POST',p+'confirm',{expectedRevision:e.project.revision,estimateId:e.estimate.id,estimateSha256:e.estimate.sha256,maximumCost:e.estimate.quote.total,currency:e.estimate.quote.currency},status);
  for(const rights of [{...original,content:'denied'},{...original,realPerson:'present'}]){const e=await estimate(rights);assert.equal(e.estimate.compliance.check.decision,'deny');await confirm(e,422);assert.equal(await count(),0);}
  const pending=await estimate({content:'unknown',references:'unknown',realPerson:'unknown'}),check=pending.estimate.compliance;
  assert.equal(check.check.decision,'review');await confirm(pending,409);assert.equal(await count(),0);
  await api('team-owner','GET',base+'/'+check.id,undefined,404);await api('team-outsider','GET',base+'/'+check.id,undefined,404);
  const request={action:'request-review',inputSha256:check.check.inputSha256,operationId:'image-review-request'};
  await api('team-editor','POST',base+'/'+check.id+'/commands',request);
  assert.equal((await api('team-owner','GET',base)).items.find(x=>x.id===check.id).content.request.prompt,'原创抽象几何背景');
  const review={action:'review',inputSha256:check.check.inputSha256,operationId:'image-review-approve',decision:'approve',note:'核对原创几何背景与本次来源声明'};
  await api('team-editor','POST',base+'/'+check.id+'/commands',review,403);await api('team-owner','POST',base+'/'+check.id+'/commands',review);
  assert.equal(await count(),0,'review alone does not submit or approve the bill');
  const fee=await confirm(pending),body={expectedRevision:fee.project.revision,confirmationId:fee.confirmation.id};assert.equal(await count(),0);
  const result=await api('team-editor','POST',p+'submit',body);assert.equal(result.imageGeneration.attempts.length,1);assert.equal(result.imageGeneration.attempts[0].status,'succeeded');assert.equal(await count(),1);
  await api('team-editor','POST',p+'submit',body);await api('team-editor','POST',p+'reconcile',{attemptId:result.imageGeneration.attempts[0].id});assert.equal(await count(),1);
  const repeated=await api('team-owner','POST',base+'/'+check.id+'/commands',review);assert.equal(repeated.receipt.reused,true);
  const receipt=await api('team-owner','GET',base+'/operations/'+review.operationId);assert.equal(receipt.receipt.review.inputSha256,check.check.inputSha256);assert.equal(await count(),1);
  const allowed=await estimate(original);assert.equal(allowed.estimate.compliance.check.decision,'allow');assert.equal(await count(),1);
  const refId=result.imageGeneration.attempts[0].assetId,state=await api('team-editor','GET',p+'status');
  const referenced=await api('team-editor','POST',p+'estimate',{expectedRevision:state.project.revision,request:{model:'gpt-image-2',prompt:'改变抽象图背景',referenceAssetIds:[refId],rightsDeclaration:{...original,references:'authorized'}}});
  const rc=referenced.estimate.compliance;assert.equal(rc.check.decision,'review','ownership and declared permission do not become a verified license');
  await api('team-owner','GET',base+'/'+rc.id+'/references/0',undefined,404);
  await api('team-editor','POST',base+'/'+rc.id+'/commands',{...request,inputSha256:rc.check.inputSha256,operationId:'reference-review-request'});
  const response=await fetch(f.base+base+'/'+rc.id+'/references/0',{headers:{Cookie:f.cookies.get('team-owner')}});assert.equal(response.status,200);assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'),referenced.estimate.references[0].sha256);
  assert.equal((await fetch(f.base+base+'/'+rc.id+'/references/0',{headers:{Cookie:f.cookies.get('team-outsider')}})).status,404);
  assert.equal(await count(),1);
  const args={projectId:project.id,expectedRevision:referenced.project.revision,estimateId:referenced.estimate.id,estimateSha256:referenced.estimate.sha256,request:referenced.estimate.request,maximumCost:referenced.estimate.quote.total,currency:'CNY'};
  await assert.rejects(f.client.execute({owner:'team-editor',role:'user',toolId:'mandrama.image.submit',argumentsValue:args,idempotencyKey:'signed-unreviewed-submit',approval:{decision:'approve',toolId:'mandrama.image.submit',argumentsSha256:hashCanonicalJson(args)}}),e=>e.statusCode===409);
  assert.equal(await count(),1,'a signed paid approval cannot bypass the same source-review gate');
});

test('a team permission revision invalidates an approved generation check before confirmation or a provider call',async t=>{
  const f=await startTeamFixture({imageFixture:true});t.after(()=>f.close());
  const api=async(user,method,p,body,status=200)=>{const r=await f.api(user,method,p,body);assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
  let {team}=await api('team-owner','POST','/api/teams',{name:'图片权限变化',operationId:'generation-check-team'},201);
  ({team}=await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'member.add',username:'team-editor',role:'editor',expectedRevision:team.revision,operationId:'generation-check-editor'}));
  const {project}=await api('team-editor','POST','/api/mandrama/projects',{title:'权限检查来源',canvasMode:'free',teamId:team.id,expectedTeamRevision:team.revision,operationId:'generation-check-project'},201),p='/api/mandrama/projects/'+project.id+'/images/';
  const e=await api('team-editor','POST',p+'estimate',{expectedRevision:project.revision,request:{model:'gpt-image-2',prompt:'合成几何图',rightsDeclaration:original}});
  const args={expectedRevision:e.project.revision,estimateId:e.estimate.id,estimateSha256:e.estimate.sha256,maximumCost:.1,currency:'CNY'};
  ({team}=await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'member.role',username:'team-editor',role:'viewer',expectedRevision:team.revision,operationId:'generation-check-demote'}));
  await api('team-editor','POST',p+'confirm',args,403);
  ({team}=await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'member.role',username:'team-editor',role:'editor',expectedRevision:team.revision,operationId:'generation-check-restore'}));
  const stale=await api('team-editor','POST',p+'confirm',args,409);assert.equal(stale.code,'COMPLIANCE_CHECK_STALE');assert.equal((await api('team-editor','GET',p+'capabilities')).fixtureDispatches,0);
});
