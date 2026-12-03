import assert from 'node:assert/strict';
import test from 'node:test';
import {AgentStore} from '../src/database.js';
import {HttpError} from '../src/errors.js';
import {startTestService,signedRequest} from './helpers.js';

const bounds={maxCalls:1,maxOutputTokens:128,maxInputBytes:131072};

test('exhausted runs retain verified writes and reject resume before queuing or changing state',async t=>{
 let requests=0;const c=await startTestService({fetchImplementation:async()=>{requests++;throw Error('UNEXPECTED_MODEL_CALL');}});t.after(()=>c.close());
 const {owner,run}=createRun(c,{key:'verified-write-at-limit'}),store=c.service.store;
 store.transitionRun({owner,runId:run.id,from:['queued'],to:'planning'});store.reserveModelCall(owner,run.id);
 store.replaceRunSteps({owner,runId:run.id,modelName:'synthetic',modelMode:'tool_calling+python_loop',steps:[{title:'已确认的写入',toolName:'mandrama.timeline.update',toolVersion:'1',arguments:{projectId:'project-a'},expectedState:{}}]});
 const step=store.getRun(owner,run.id).steps[0];store.updateStep({owner,stepId:step.id,status:'completed',actualState:{verification:{verified:true},result:{receipt:{revision:2}}}});
 c.service.engine.failRecoverably(owner,run.id,new HttpError(409,'model_call_limit_reached','已达到本次运行的模型调用上限；未发起新请求'),['planning']);
 const before=store.getRun(owner,run.id);let queued=0;c.service.engine.enqueue=()=>{queued++;};
 const response=await signedRequest({baseUrl:c.baseUrl,config:c.config,pathname:'/v1/runs/resume',method:'POST',owner,body:{runId:run.id}});
 assert.equal(response.response.status,409);assert.equal(response.payload.error.code,'model_call_limit_reached');assert.equal(queued,0);
 const foreign=await signedRequest({baseUrl:c.baseUrl,config:c.config,pathname:'/v1/runs/resume',method:'POST',owner:'someone-else',body:{runId:run.id}});assert.equal(foreign.response.status,404);assert.equal(queued,0);
 await assert.rejects(c.service.engine.resume({owner,role:'user',runId:run.id}),{code:'model_call_limit_reached'});
 const after=store.getRun(owner,run.id);assert.deepEqual(after,before);assert.equal(after.status,'failed_recoverable');assert.equal(after.steps[0].actualState.verification.verified,true);
 assert.match(after.error.nextStep,/已核验|已完成/);assert.match(after.error.nextStep,/重复/);assert.equal(after.error.retryable,false);assert.equal(requests,0);
});
function createRun(context,{key='bounded-model',limits=bounds}={}){
 const store=context.service.store,owner='bounded-owner',conversation=store.createConversation({owner,title:key,projectId:'project-a',projectVersion:'1'});
 const input={owner,conversationId:conversation.id,projectId:'project-a',projectVersion:'1',goal:'只回复就绪，不调用任何工具',idempotencyKey:key,maxSteps:4,maxToolCalls:4,deadlineAt:new Date(Date.now()+30000).toISOString(),modelLimits:limits};
 return{owner,conversation,input,run:store.createRun(input)};
}

test('signed model limits persist, cannot exceed policy, and bind the complete idempotent request',async t=>{
 const c=await startTestService();t.after(()=>c.close());c.service.engine.enqueue=()=>{};
 const owner='bounded-owner',conversation=c.service.store.createConversation({owner,title:'限额',projectId:'project-a',projectVersion:'1'}),url=`/v1/conversations/${conversation.id}/messages`;
 const body={content:'读取当前项目',projectId:'project-a',projectVersion:'1',idempotencyKey:'bounded-api-request',modelLimits:bounds};
 const api=body=>signedRequest({baseUrl:c.baseUrl,config:c.config,pathname:url,method:'POST',owner,body});
 const first=await api(body);assert.equal(first.response.status,202);assert.equal(first.payload.run.modelLimits.maxCalls,1);
 c.service.store.setRunModel({owner,runId:first.payload.run.id,modelName:'actual-resolved-model',modelMode:'tool_calling'});
 assert.equal((await api(body)).payload.run.id,first.payload.run.id,'resolving auto model cannot break identical replay');
 for(const patch of [{content:'不同的目标'},{agentModelId:c.config.complexModel},{attachmentAssetIds:['different-asset']},{modelLimits:{...bounds,maxCalls:2}}]){
  const response=await api({...body,...patch});assert.equal(response.response.status,409);assert.equal(response.payload.error.code,'idempotency_request_mismatch');
 }
 assert.equal((await api({...body,idempotencyKey:'over-policy-limit',modelLimits:{...bounds,maxCalls:129}})).response.status,400);
 const abovePolicy=await api({...body,idempotencyKey:'above-config-limit',modelLimits:{...bounds,maxCalls:c.config.modelLimits.maxCalls+1}});assert.equal(abovePolicy.response.status,422);
 assert.equal(c.service.store.listRuns(owner,conversation.id).length,1);
 const caps=await signedRequest({baseUrl:c.baseUrl,config:c.config,pathname:'/v1/capabilities',owner});assert.deepEqual(caps.payload.limits.model,c.config.modelLimits);
});

test('call reservation survives another connection and reopen; another owner cannot consume it',async t=>{
 const c=await startTestService();let reopened;t.after(async()=>{reopened?.close();await c.close();});const {owner,run}=createRun(c);c.service.store.transitionRun({owner,runId:run.id,from:['queued'],to:'planning'});
 const other=new AgentStore(c.config.databasePath);assert.equal(other.reserveModelCall(owner,run.id).callsStarted,1);other.close();
 reopened=new AgentStore(c.config.databasePath);assert.equal(reopened.getRun(owner,run.id).modelLimits.callsStarted,1);
 assert.throws(()=>reopened.reserveModelCall(owner,run.id),{code:'model_call_limit_reached'});assert.throws(()=>reopened.reserveModelCall('other-owner',run.id),{code:'run_not_found'});
 assert.equal(c.service.store.getModelLimits(owner,run.id).callsStarted,1);
});

test('input and output bounds are enforced before a model request; no slot is spent on invalid input',async t=>{
 let sent;const c=await startTestService({fetchImplementation:async(url,options)=>{sent=JSON.parse(options.body);return Response.json({id:'bounded-response',usage:{prompt_tokens:12,completion_tokens:3,total_tokens:15},choices:[]});}});t.after(()=>c.close());
 const {owner,run}=createRun(c,{limits:{...bounds,maxInputBytes:1024}});c.service.store.transitionRun({owner,runId:run.id,from:['queued'],to:'planning'});const provider=c.service.engine.modelProvider,context={owner,runId:run.id};
 await assert.rejects(provider.requestModel({model:'synthetic',messages:[{content:'a'.repeat(2048)}]},null,context),{code:'model_input_limit_reached'});
 await assert.rejects(provider.requestModel({model:'synthetic',max_tokens:-1},null,context),{code:'model_output_limit_invalid'});
 assert.equal(c.service.store.getModelLimits(owner,run.id).callsStarted,0);assert.equal(sent,undefined);
 await provider.requestModel({model:'synthetic',max_tokens:100000,max_completion_tokens:100000},null,context);assert.equal(sent.max_completion_tokens,128);assert.equal(Object.hasOwn(sent,'max_tokens'),false);
 await assert.rejects(provider.requestModel({model:'synthetic'},null,context),{code:'model_call_limit_reached'});
 const usage=c.service.store.database.prepare('SELECT COUNT(*) AS count FROM agent_token_ledger').get();assert.equal(usage.count,1);
});

test('unknown model outcome makes one request and neither automatic retry nor explicit resume replays it',async t=>{
 let calls=0;const c=await startTestService({modelApiKey:'synthetic-model-key',fetchImplementation:async()=>{calls++;throw Error('synthetic disconnected response');}});t.after(()=>c.close());const {owner,run}=createRun(c,{limits:{...bounds,maxCalls:2}});
 await c.service.engine.start({owner,role:'user',runId:run.id});const failed=c.service.store.getRun(owner,run.id);
 assert.equal(calls,1);assert.equal(failed.status,'failed_recoverable');assert.equal(failed.error.code,'model_result_unknown');assert.equal(failed.modelLimits.callsStarted,1);
 c.service.store.recoverInterruptedRuns();assert.deepEqual(c.service.store.getRun(owner,run.id),failed,'restart preserves an already failed run and its error');
 await assert.rejects(c.service.engine.resume({owner,role:'user',runId:run.id}),{code:'model_result_unknown'});assert.equal(calls,1);
 // Older deployments replaced this error on restart; the owned failure trace still forbids replay.
 c.service.store.transitionRun({owner,runId:run.id,from:['failed_recoverable'],to:'failed_recoverable',error:{code:'service_restarted',message:'Legacy restart'}});
 await assert.rejects(c.service.engine.resume({owner,role:'user',runId:run.id}),{code:'model_result_unknown'});assert.equal(calls,1);
 assert.throws(()=>c.service.store.hasUnknownModelOutcome('other-owner',run.id),{code:'run_not_found'});
});

test('restart pauses in-flight work while preserving pending confirmations and completed runs',async t=>{
 const c=await startTestService();t.after(()=>c.close());const store=c.service.store;
 const pending=createRun(c,{key:'pending-confirmation'}),active=createRun(c,{key:'in-flight'}),done=createRun(c,{key:'already-complete'});
 store.transitionRun({owner:pending.owner,runId:pending.run.id,from:['queued'],to:'awaiting_confirmation'});
 store.transitionRun({owner:active.owner,runId:active.run.id,from:['queued'],to:'running'});
 store.transitionRun({owner:done.owner,runId:done.run.id,from:['queued'],to:'completed',result:{verified:true}});
 const completed=store.getRun(done.owner,done.run.id);store.recoverInterruptedRuns();
 assert.equal(store.getRun(pending.owner,pending.run.id).status,'awaiting_confirmation');
 assert.equal(store.getRun(active.owner,active.run.id).error.code,'service_restarted');
 assert.deepEqual(store.getRun(done.owner,done.run.id),completed);
});

test('a malformed completed plan is counted and cannot cause an automatic second model request',async t=>{
 let calls=0;const c=await startTestService({modelApiKey:'synthetic-model-key',fetchImplementation:async()=>{calls++;return Response.json({id:'malformed-once',choices:[{message:{content:'this is not a plan'}}],usage:{prompt_tokens:20,completion_tokens:10,total_tokens:30}});}});t.after(()=>c.close());const {owner,run}=createRun(c);
 await c.service.engine.start({owner,role:'user',runId:run.id});const failed=c.service.store.getRun(owner,run.id);assert.equal(calls,1);assert.equal(failed.error.code,'invalid_model_json');assert.equal(failed.modelLimits.callsStarted,1);
 await assert.rejects(c.service.engine.resume({owner,role:'user',runId:run.id}),{code:'model_call_limit_reached'});assert.equal(calls,1);assert.equal(c.service.store.getRun(owner,run.id).error.code,'invalid_model_json');
});

test('a completed model request followed by kernel failure cannot fall back into another request',async t=>{
 let calls=0;const core={ensureConversation:async()=>({}),appendMessage:async()=>({}),buildContext:async()=>({context:{}}),startLoop:async({runId})=>({loop:{id:runId,iteration:0,modelRequest:{model:'synthetic'}}}),advanceLoop:async()=>{throw Object.assign(Error('synthetic core persistence failure'),{code:'core_persist_failed'});}};
 const c=await startTestService({agentCoreEnabled:true,agentCoreFallbackEnabled:true,agentCoreClient:core,modelApiKey:'synthetic-model-key',fetchImplementation:async()=>{calls++;return Response.json({id:'core-result-once',choices:[{message:{content:'ready'}}]});}});t.after(()=>c.close());const {owner,run}=createRun(c,{limits:{...bounds,maxCalls:2}});
 await c.service.engine.start({owner,role:'user',runId:run.id});assert.equal(calls,1);assert.equal(c.service.store.getRun(owner,run.id).modelLimits.callsStarted,1);
});

test('legacy runs acquire additive bounds without losing their prior records',async t=>{
 const c=await startTestService();let migrated;t.after(async()=>{migrated?.close();await c.close();});const {owner,run}=createRun(c);const db=c.service.store.database;
 db.exec('ALTER TABLE agent_runs DROP COLUMN model_limits_json');db.exec('ALTER TABLE agent_runs DROP COLUMN request_sha256');
 migrated=new AgentStore(c.config.databasePath);assert.equal(migrated.getRun(owner,run.id).goal,run.goal);assert.equal(migrated.getModelLimits(owner,run.id).trackingStartedAt,null);
 migrated.transitionRun({owner,runId:run.id,from:['queued'],to:'planning'});const next=migrated.reserveModelCall(owner,run.id);assert.equal(next.callsStarted,1);assert.ok(next.trackingStartedAt);
});

test('a disconnected continuation sends one model request and preserves verified tools',async t=>{
 let calls=0;
 const core={getLoop:async({runId})=>({loop:{id:runId,status:'awaiting_model',iteration:1,modelRequest:{model:'synthetic',messages:[]}}})};
 const c=await startTestService({agentCoreEnabled:true,agentCoreClient:core,modelApiKey:'synthetic-model-key',fetchImplementation:async()=>{calls++;throw Error('synthetic continuation disconnect');}});t.after(()=>c.close());
 const {owner,run}=createRun(c,{limits:{...bounds,maxCalls:3}}),store=c.service.store;
 store.transitionRun({owner,runId:run.id,from:['queued'],to:'planning'});
 store.replaceRunSteps({owner,runId:run.id,modelName:'synthetic',modelMode:'tool_calling+python_loop',steps:[{title:'Verified write',toolName:'mandrama.storyboard.update',toolVersion:'1',arguments:{projectId:'project-a'},expectedState:{}}]});
 const step=store.getRun(owner,run.id).steps[0];store.updateStep({owner,stepId:step.id,status:'completed',actualState:{verification:{verified:true},result:{revision:2}}});
 const before=store.getRun(owner,run.id).steps;
 await assert.rejects(c.service.engine.continueLoopWithOneRetry({owner,role:'user',runId:run.id,results:[]}),{code:'model_result_unknown',retryable:false});
 assert.equal(calls,1);assert.equal(store.getModelLimits(owner,run.id).callsStarted,1);assert.deepEqual(store.getRun(owner,run.id).steps,before);
});

test('continuation retries only errors before a model attempt, respecting explicit denial and persisted reservations',async t=>{
 for(const kind of ['attempted','non-retryable','reserved','pre-request']){
  const c=await startTestService();t.after(()=>c.close());const {owner,run}=createRun(c,{key:kind,limits:{...bounds,maxCalls:3}});c.service.store.transitionRun({owner,runId:run.id,from:['queued'],to:'planning'});
  let calls=0;const first=Object.assign(Error(kind),kind==='attempted'?{modelRequestAttempted:true}:kind==='non-retryable'?{retryable:false}:{});
  const result={plan:{intent:'answer',steps:[]}};
  c.service.engine.modelProvider.continueLoop=async()=>{calls++;if(calls===1){if(kind==='reserved')c.service.store.reserveModelCall(owner,run.id);throw first;}return result;};
  const pending=c.service.engine.continueLoopWithOneRetry({owner,role:'user',runId:run.id,results:[]});
  if(kind==='pre-request'){assert.equal(await pending,result);assert.equal(calls,2);}else{await assert.rejects(pending,error=>error===first);assert.equal(calls,1);}
 }
});

test('invalid persisted bounds fail closed, and reported output overruns stop without retry',async t=>{
 let calls=0;const c=await startTestService({modelApiKey:'synthetic-model-key',fetchImplementation:async()=>{calls++;return Response.json({id:'over-limit',usage:{prompt_tokens:10,completion_tokens:129,total_tokens:139},choices:[{message:{content:'{"intent":"answer","summary":"ready","steps":[]}'}}]});}});t.after(()=>c.close());
 const first=createRun(c,{key:'corrupt-model-bounds'});c.service.store.database.prepare('UPDATE agent_runs SET model_limits_json = ? WHERE id = ?').run('{broken',first.run.id);
 await c.service.engine.start({owner:first.owner,role:'user',runId:first.run.id}).catch(error=>assert.equal(error.code,'model_limits_corrupt'));assert.equal(calls,0);
 const second=createRun(c,{key:'output-overrun'});await c.service.engine.start({owner:second.owner,role:'user',runId:second.run.id});assert.equal(calls,1);assert.equal(c.service.store.getRun(second.owner,second.run.id).error.code,'model_output_limit_ignored');assert.equal(c.service.store.getRun(second.owner,second.run.id).modelLimits.callsStarted,1);
});

test('token readback is owned and run scoped, and unknown settlement is never reported as zero paid',async t=>{
 const c=await startTestService();t.after(()=>c.close());const first=createRun(c,{key:'usage-first'}),second=createRun(c,{key:'usage-second'});
 for(const [id,runId] of [['usage-a',first.run.id],['usage-b',second.run.id]])c.service.store.recordTokenUsage({id,owner:first.owner,runId,provider:'synthetic',model:'test',occurredAt:new Date().toISOString(),processing:{promptTokens:12,completionTokens:3,totalTokens:15},cache:{readTokens:null,writeTokens:null},settlement:{amount:null,currency:'CNY'}});
 const get=(query='',owner=first.owner)=>signedRequest({baseUrl:c.baseUrl,config:c.config,pathname:'/v1/usage/tokens'+query,owner});
 const scoped=await get('?runId='+first.run.id);assert.equal(scoped.response.status,200);assert.equal(scoped.payload.records.length,1);assert.equal(scoped.payload.records[0].runId,first.run.id);assert.equal(scoped.payload.records[0].settlement.amount,null);assert.equal(scoped.payload.summary[0].settlementKnownRecords,0);
 assert.equal((await get()).payload.records.length,2);assert.equal((await get('?runId='+first.run.id,'other-owner')).response.status,404);assert.equal((await get('?username=other-owner')).response.status,400);assert.equal((await get('?limit=0')).response.status,422);
});
