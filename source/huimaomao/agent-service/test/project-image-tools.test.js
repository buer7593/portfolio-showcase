import test from 'node:test';
import assert from 'node:assert/strict';
import {ToolRegistry} from '../src/tool-registry.js';
import {verifyToolResult} from '../src/result-validator.js';
import {inspectProjectImageIntent} from '../src/tool-client.js';
import {hashCanonicalJson as hash} from '../src/security.js';
import {RunEngine} from '../src/run-engine.js';

function fixture(){
 const owner='editor',registry=new ToolRegistry(),request={model:'gpt-image-2',prompt:'fixture',count:2,ratio:'1:1',resolution:'2K',referenceAssetIds:[],kind:'other',name:''};
 const compliance={id:'fixture-check',check:{inputSha256:'a'.repeat(64)},currentCheck:{inputSha256:'a'.repeat(64),decision:'allow'},state:'private',stale:false};
 const estimate={id:'estimate-1',actor:owner,request,compliance:{id:compliance.id,check:compliance.check},quote:{total:.25,currency:'USD',sourceReference:'isolated test account quote',expiresAt:'2099-01-01T00:00:00Z'},expiresAt:'2099-01-01T00:00:00Z'};estimate.sha256=hash(estimate);
 const args={projectId:'p1',expectedRevision:2,estimateId:estimate.id,estimateSha256:estimate.sha256,request,maximumCost:.25,currency:'USD'};
 const attempts=Array.from({length:2},(_,index)=>({id:'imi-'+String(index).repeat(40),confirmationId:'c1',estimateId:estimate.id,actor:owner,index,requestSha256:hash(request),amount:.125,currency:'USD',status:'succeeded',assetId:'asset-'+index,artifactSha256:'a'.repeat(64)}));
 const result={status:'succeeded',projectId:'p1',revision:4,actor:owner,attempts,unresolvedAttemptIds:[],receipt:{kind:'project-image-attempts',action:'submit',actor:owner,projectId:'p1',estimateId:estimate.id,estimateSha256:estimate.sha256,requestSha256:hash(request),confirmationId:'c1',quantity:2,amount:.25,currency:'USD',attemptIds:attempts.map(a=>a.id),attemptsSha256:hash(attempts)}};
 const status={projectId:'p1',revision:2,actor:owner,workspace:{canWrite:true},estimate,compliance,confirmations:[],attempts:[]};
 const inspect=()=>inspectProjectImageIntent({owner,role:'user',run:{projectId:'p1'},toolName:'mandrama.image.submit',argumentsValue:args,toolClient:{async execute(){return{ok:true,result:status};}}});
 return{owner,registry,request,estimate,args,attempts,result,status,inspect};
}

test('source preflight blocks missing, pending, denied and stale checks before a native fee approval',async()=>{
  for(const change of [f=>{delete f.status.compliance;},f=>{f.status.compliance.currentCheck.decision='review';},f=>{f.status.compliance.currentCheck.decision='deny';f.status.compliance.state='approved';},f=>{f.status.compliance.stale=true;}]){const f=fixture();change(f);await assert.rejects(f.inspect(),{code:'image_source_review_required'});}
});
test('project image verifier distinguishes durable pending submissions, incomplete batches and generated artifacts',()=>{
 const f=fixture(),verify=()=>verifyToolResult({owner:f.owner,tool:f.registry.get('mandrama.image.submit'),argumentsValue:f.args,response:{ok:true,result:f.result}});
 assert.equal(verify().generated,true);
 f.attempts[0].status='running';f.result.status='pending';f.result.receipt.attemptsSha256=hash(f.attempts);assert.equal(verify().generated,false);assert.equal(verify().pending,true);
 for(const status of ['unknown','submitting','not_submitted','failed','cancelled']){
  f.attempts[0].status=status;f.result.receipt.attemptsSha256=hash(f.attempts);
  assert.throws(verify,e=>e.retryable===false&&e.details.receipt.confirmationId==='c1'&&e.details.attempts[0].status===status);
 }
 f.attempts[0].status='succeeded';delete f.attempts[0].artifactSha256;f.result.status='succeeded';f.result.receipt.attemptsSha256=hash(f.attempts);
 assert.throws(verify,{code:'project_image_receipt_unverified'});
});
test('fee preflight reads authoritative currency, actor, expiry and exact unsubmitted resume set',async()=>{
 const f=fixture();assert.deepEqual((await f.inspect()).costLimit,{currency:'USD',maximum:.25,quantity:2,batches:1,basis:'per_batch',estimateId:f.estimate.id,estimateSha256:f.estimate.sha256,sourceReference:f.estimate.quote.sourceReference});
 f.status.actor='other';await assert.rejects(f.inspect(),{code:'image_project_denied'});f.status.actor=f.owner;
 f.estimate.quote.total=.01;await assert.rejects(f.inspect(),{code:'image_estimate_changed'});f.estimate.quote.total=.25;
 f.status.revision=3;await assert.rejects(f.inspect(),{code:'image_estimate_stale'});f.status.revision=2;
 const pending=f.attempts[1];pending.status='not_submitted';f.status.attempts=f.attempts;f.status.confirmations=[{id:'c1',actor:f.owner,estimateId:f.estimate.id}];
 const input={owner:f.owner,role:'user',run:{projectId:'p1'},toolName:'mandrama.image.resume',argumentsValue:{...f.args,confirmationId:'c1',attemptIds:[pending.id],maximumCost:.125},toolClient:{async execute(){return{ok:true,result:f.status};}}};
 assert.equal((await inspectProjectImageIntent(input)).costLimit.maximum,.125);
 await assert.rejects(inspectProjectImageIntent({...input,argumentsValue:{...input.argumentsValue,attemptIds:f.attempts.map(a=>a.id)}}),{code:'image_resume_set_changed'});
});
test('paid policy and expired image approvals block dispatch; resume and cancel receipts bind exact IDs',async()=>{
 const f=fixture();let reads=0;
 const store={updateStep(){},addTrace(){},getApprovedStep(){return{expiresAt:'2000-01-01T00:00:00Z'};}};
 const config={isPaidEnabled:false},engine=new RunEngine({config,store,modelProvider:{},toolRegistry:f.registry,toolClient:{async execute(){reads++;}},logger:{error(){}}});
 engine.skillContext=()=>({});const input={owner:f.owner,role:'user',run:{id:'r1',projectId:'p1'},step:{id:'s1',toolName:'mandrama.image.submit',arguments:f.args}};
 await assert.rejects(engine.executeStep(input),{code:'paid_tools_disabled'});config.isPaidEnabled=true;await assert.rejects(engine.executeStep(input),{code:'image_approval_expired'});assert.equal(reads,0);
 f.result.receipt.action='resume';f.result.attempts=[f.attempts[1]];f.result.receipt.quantity=1;f.result.receipt.amount=.125;f.result.receipt.attemptIds=[f.attempts[1].id];f.result.receipt.attemptsSha256=hash(f.result.attempts);
 const args={...f.args,maximumCost:.125,confirmationId:'c1',attemptIds:[f.attempts[1].id]};
 assert.equal(verifyToolResult({owner:f.owner,tool:f.registry.get('mandrama.image.resume'),argumentsValue:args,response:{ok:true,result:f.result}}).generated,true);
 assert.throws(()=>verifyToolResult({owner:f.owner,tool:f.registry.get('mandrama.image.resume'),argumentsValue:{...args,attemptIds:[f.attempts[0].id]},response:{ok:true,result:f.result}}),{code:'project_image_receipt_unverified'});
});
