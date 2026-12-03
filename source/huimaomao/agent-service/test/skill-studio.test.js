import test from 'node:test';
import assert from 'node:assert/strict';
import {startTestService,signedRequest} from './helpers.js';
import {hashCanonicalJson} from '../src/security.js';
import {HttpError} from '../src/errors.js';

const definition={skillKey:'project-check',name:'项目状态检查',trigger:'检查当前项目',instructions:'读取项目并列出可核对的下一步。',allowedTools:['account.get_context'],tags:['项目'],inputs:[],examples:[],stopConditions:['无权限时停止'],acceptanceCriteria:['返回真实状态'],failureRecovery:'读取原操作状态，不重投未知请求。'};
async function setup(t,overrides={}){const c=await startTestService({isSkillLearningEnabled:false,...overrides});t.after(()=>c.close());
 c.service.engine.toolClient.skillPublicationAuthority=async({owner,role,sourceActor,ownerKey})=>({sourceActor,ownerKey,allowed:true,revision:hashCanonicalJson({sourceActor,ownerKey,scope:'isolated-unit-authority'}),requester:{username:owner,role}});
 const api=async(owner,path,body,status=200,role='user')=>{const r=await signedRequest({baseUrl:c.baseUrl,config:c.config,pathname:path,owner,role,...(body===undefined?{}:{method:'POST',body})});assert.equal(r.response.status,status,JSON.stringify(r.payload));return r.payload;};
 const mutate=(owner,action,payload,status=201)=>api(owner,'/v1/skills/studio',{action,operationId:crypto.randomUUID(),...payload},status);
 return {...c,api,mutate};}

test('manual creation needs no learned-run gate, stores immutable versions/CAS receipts and restores a historical method as a new draft',async t=>{
 const c=await setup(t),owner='manual-author',body={action:'create',operationId:'create-exact-operation',expectedRevision:0,definition};
 const first=await c.api(owner,'/v1/skills/studio',body,201),id=first.record.id;assert.equal(first.record.manual,true);assert.equal(first.record.scope,'private');assert.equal(first.record.status,'draft');assert.equal(first.receipt.actor,owner);assert.equal(first.generated,false);
 assert.equal(c.service.store.getSkillEligibility(owner).completedRuns,0);assert.equal(c.config.isSkillLearningEnabled,false);
 assert.equal((await c.api(owner,'/v1/skills')).records.some(r=>r.id===id),false,'legacy automatic-learning collection stays distinct');
 await c.api(owner,'/v1/skills/drafts',{sourceRunId:'unknown',definition:first.record.definition},503);
 let p=await c.mutate(owner,'validate',{skillId:id,expectedRevision:1});assert.equal(p.validation.mode,'static_contract_validation');assert.equal(p.validation.modelExecuted,false);
 p=await c.mutate(owner,'activate',{skillId:id,expectedRevision:2});assert.equal(p.record.status,'active');
 const edit=await c.mutate(owner,'edit',{skillId:id,expectedRevision:3,definition:{...definition,instructions:'修改后的新方法'}});assert.equal(edit.record.version,2);assert.equal(edit.record.status,'draft');
 assert.equal(c.service.store.getSkill(owner,id).definition.instructions,definition.instructions);assert.equal(c.service.store.getSkill(owner,id).status,'active');
 await c.mutate(owner,'edit',{skillId:id,expectedRevision:3,definition},409);
 const before=c.service.store.getStudioFamily(first.family.id).revision,replay=await c.api(owner,'/v1/skills/studio',body,201);assert.equal(replay.reused,true);assert.equal(c.service.store.getStudioFamily(first.family.id).revision,before);
 await c.api(owner,'/v1/skills/studio',{...body,definition:{...definition,name:'不同参数'}},409);
 const receipt=await c.api(owner,'/v1/skills/studio/operation?operationId='+body.operationId);assert.deepEqual(receipt.receipt,first.receipt);
 const restored=await c.mutate(owner,'restore',{skillId:id,expectedRevision:4});assert.equal(restored.record.version,3);assert.equal(restored.record.status,'draft');assert.deepEqual(restored.record.definition,first.record.definition);
 const history=await c.api(owner,'/v1/skills/studio/history?skillId='+restored.record.id);assert.deepEqual(history.records.map(r=>r.version),[3,2,1]);
 await c.api('outsider','/v1/skills/studio/version?skillId='+id,undefined,404);
 assert.throws(()=>c.service.store.publishSkill({owner,skillId:id}),{code:'skill_studio_review_required'});
});

test('packages and typed preview are bounded pure data; forged SHA, deep input, unknown tools and policy escalation produce no saved rows',async t=>{
 const c=await setup(t),owner='package-author';
 const d={...definition,inputs:[{name:'subject',label:'对象',type:'string',required:true,default:'当前项目'},{name:'limit',label:'数量',type:'number',required:true,default:0},{name:'include',label:'包含',type:'boolean',required:true,default:false}],instructions:'检查{{subject}}，数量{{limit}}，包含{{include}}。',examples:[{input:{subject:'示例',limit:0,include:false},output:'示例预期，不是运行结果。'}]};
 const preview=await c.api(owner,'/v1/skills/studio/preview',{definition:d,values:{}});assert.match(preview.preview.instructions,/当前项目.*0.*false/);assert.equal(preview.validation.toolsExecuted,false);
 await c.api(owner,'/v1/skills/studio/preview',{definition:d,values:{limit:'0'}},422);
 const pkg={format:'huimaomao.skill.v1',definition:preview.definition,sha256:preview.sha256};
 const imported=await c.mutate(owner,'import',{package:pkg,expectedRevision:0});assert.equal(imported.record.sourcePackageSha256,pkg.sha256);
 const exported=await c.api(owner,'/v1/skills/studio/export?skillId='+imported.record.id);assert.deepEqual(exported.package,pkg);
 const required={...d,instructions:'检查{{subject}}。',examples:[],inputs:[{name:'subject',label:'对象',type:'string',required:true}]};
 await c.api(owner,'/v1/skills/studio/preview',{definition:required},422);
 const structural=await c.api(owner,'/v1/skills/studio/preview',{definition:required,structureOnly:true});assert.deepEqual(structural.preview.unresolvedInputs,['subject']);assert.equal(structural.preview.instructions,required.instructions);
 await c.api(owner,'/v1/skills/studio/preview',{definition:required,structureOnly:'true'},422);
 const renamed=await c.mutate(owner,'import',{package:pkg,newSkillKey:'imported-new-identity',expectedRevision:0});assert.equal(renamed.record.definition.skillKey,'imported-new-identity');assert.equal(renamed.record.sourcePackageSha256,pkg.sha256);assert.notEqual(renamed.record.definitionSha256,pkg.sha256);
 const count=()=>c.service.store.database.prepare('SELECT count(*) AS n FROM agent_skill_versions').get().n,before=count();
 for(const wrong of [{...pkg,sha256:'0'.repeat(64)},{...pkg,downloadUrl:'https://untrusted.invalid/code'},{format:pkg.format,sha256:pkg.sha256}])await c.mutate(owner,'import',{package:wrong,expectedRevision:0},422);
 await c.mutate(owner,'create',{definition:{...definition,skillKey:'unknown-tool',allowedTools:['not.a.tool']},expectedRevision:0},422);
 const admin=c.service.toolRegistry?.list?.({role:'admin'})?.find(t=>t.adminOnly)||c.service.engine.toolRegistry.list({role:'admin'}).find(t=>t.adminOnly);
 assert.ok(admin);await c.mutate(owner,'create',{definition:{...definition,skillKey:'admin-tool',allowedTools:[admin.name]},expectedRevision:0},422);
 await c.mutate(owner,'create',{definition:{...definition,skillKey:'wrong-risk',riskCeiling:'paid'},expectedRevision:0},422);
 const deep={};let cursor=deep;for(let i=0;i<20;i++){cursor.child={};cursor=cursor.child;}await c.api(owner,'/v1/skills/studio/preview',{definition:{...definition,inputSchema:deep}},422);
 assert.equal(count(),before);assert.equal(c.service.engine.queueStatus().active,0);
});

test('team methods recheck signed project authority for read, write and public submission; client team IDs cannot grant access',async t=>{
 const c=await setup(t),roles=new Map([['editor','editor'],['viewer','viewer'],['manager','owner']]);
 c.service.engine.toolClient.execute=async({owner,toolId,argumentsValue})=>{assert.equal(toolId,'mandrama.get');const role=roles.get(owner);if(!role)throw new HttpError(404,'project_not_found','no access');return {ok:true,result:{project:{id:argumentsValue.id,workspace:{kind:'team',teamId:argumentsValue.id==='project-b'?'b':'a',role,canWrite:role!=='viewer'}}}};};
 let p=await c.mutate('editor','create',{projectId:'project-a',visibility:'team',definition,expectedRevision:0});const id=p.record.id;assert.equal(p.record.scope,'team');assert.equal(p.record.owner,'team:a');
 const read=await c.api('viewer','/v1/skills/studio?projectId=project-a');assert.equal(read.records[0].id,id);
 await c.mutate('viewer','edit',{projectId:'project-a',skillId:id,definition,expectedRevision:1},403);
 await c.api('viewer','/v1/skills/studio/version?projectId=project-b&skillId='+id,undefined,404);
 await c.api('editor','/v1/skills/studio/version?skillId='+id,undefined,404);
 const bad=await signedRequest({baseUrl:c.baseUrl,config:c.config,pathname:'/v1/skills/studio',owner:'viewer',method:'POST',body:{action:'create',operationId:'forged-team',definition,expectedRevision:0,teamId:'a'}});assert.equal(bad.response.status,400);
 p=await c.mutate('editor','validate',{projectId:'project-a',skillId:id,expectedRevision:1});
 await c.mutate('editor','submit',{projectId:'project-a',skillId:id,expectedRevision:2,rightsConfirmed:true,allowReuse:true},403);
 p=await c.mutate('manager','submit',{projectId:'project-a',skillId:id,expectedRevision:2,rightsConfirmed:true,allowReuse:true});assert.equal(p.submission.author,'manager');
 roles.set('editor','viewer');await c.mutate('editor','edit',{projectId:'project-a',skillId:id,definition,expectedRevision:3},403);
 roles.delete('editor');await c.api('editor','/v1/skills/studio?projectId=project-a',undefined,404);
});

test('review publishes only the immutable consented snapshot; later edits stay private and withdrawal stops public reuse while explicit copies remain',async t=>{
 const c=await setup(t),owner='publisher';let p=await c.mutate(owner,'create',{definition,expectedRevision:0}),id=p.record.id;
 p=await c.mutate(owner,'validate',{skillId:id,expectedRevision:1});await c.mutate(owner,'submit',{skillId:id,expectedRevision:2,rightsConfirmed:false,allowReuse:true},422);
 const submitted=await c.mutate(owner,'submit',{skillId:id,expectedRevision:2,rightsConfirmed:true,allowReuse:true}),s=submitted.submission;
 await c.api(owner,'/v1/admin/skills/studio',undefined,403);
 const queue=await c.api('admin','/v1/admin/skills/studio',undefined,200,'admin');assert.equal(queue.records[0].source.definition.name,definition.name);
 const review={operationId:'approve-snapshot',submissionId:s.id,sourceSha256:s.sourceSha256,approve:true,note:'核对原创方法、工具和公开授权。'};
 await c.api('admin','/v1/admin/skills/studio/review',{...review,operationId:'wrong-sha',sourceSha256:'f'.repeat(64)},409,'admin');
 const published=await c.api('admin','/v1/admin/skills/studio/review',review,200,'admin'),publicId=published.record.id;assert.equal(published.record.scope,'global');assert.equal(published.record.definitionSha256,s.sourceSha256);assert.equal(published.record.author,owner);
 const publicRead=await c.api('reader','/v1/skills/studio/version?skillId='+publicId);assert.deepEqual(publicRead.record.definition,published.record.definition);
 assert.equal(publicRead.record.author,undefined);assert.equal(publicRead.record.owner,undefined);assert.equal(publicRead.record.sourceSkillId,undefined);assert.equal(publicRead.record.authorName,'创作者');assert.equal(publicRead.family.author,undefined);
 const copy=await c.mutate('reader','copy',{skillId:publicId,expectedRevision:0});assert.equal(copy.record.scope,'private');assert.equal(copy.record.sourceSkillId,publicId);
 await c.mutate(owner,'edit',{skillId:id,expectedRevision:3,definition:{...definition,instructions:'下一版私有内容'}});assert.equal((await c.api('reader','/v1/skills/studio/version?skillId='+publicId)).record.definition.instructions,definition.instructions);
 const withdrawn=await c.mutate(owner,'withdraw',{skillId:publicId,expectedRevision:published.family.revision});assert.equal(withdrawn.record.status,'revoked');
 await c.api('reader','/v1/skills/studio/version?skillId='+publicId,undefined,404);assert.equal((await c.api('reader','/v1/skills/studio/version?skillId='+copy.record.id)).record.status,'draft');
 assert.equal((await c.api(owner,'/v1/skills/studio/submissions')).records[0].status,'withdrawn');
});

test('an audit failure rolls back family, version and operation together',async t=>{
 const c=await setup(t),db=c.service.store.database,before=db.prepare('SELECT count(*) AS n FROM agent_skill_versions').get().n;
 db.exec("CREATE TEMP TRIGGER reject_studio_audit BEFORE INSERT ON agent_skill_events BEGIN SELECT RAISE(ABORT,'local studio audit refusal'); END");
 await c.mutate('atomic-author','create',{definition,expectedRevision:0},500);
 assert.equal(db.prepare('SELECT count(*) AS n FROM agent_skill_studio_families').get().n,0);assert.equal(db.prepare('SELECT count(*) AS n FROM agent_skill_studio_operations').get().n,0);assert.equal(db.prepare('SELECT count(*) AS n FROM agent_skill_versions').get().n,before);
});

test('retention purges the expired manual run context atomically and preserves live pinned inputs',async t=>{
 const c=await setup(t),owner='retention-author',store=c.service.store;c.service.engine.enqueue=()=>{};
 let p=await c.mutate(owner,'create',{definition,expectedRevision:0});const skillId=p.record.id;
 await c.mutate(owner,'validate',{skillId,expectedRevision:1});await c.mutate(owner,'activate',{skillId,expectedRevision:2});
 const conversation=store.createConversation({owner,title:'manual retention'}),runs=[];
 for(const id of ['expired','live'])runs.push((await c.api(owner,'/v1/conversations/'+conversation.id+'/messages',{content:'检查项目',idempotencyKey:'retention-'+id,skillVersionId:skillId,skillInputs:{}},202)).run);
 store.database.prepare("UPDATE agent_runs SET status='completed',updated_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(runs[0].id);
 const result=store.cleanup({retentionCutoff:'2020-01-01T00:00:00.000Z',optOutCutoff:'2020-01-01T00:00:00.000Z'});
 assert.equal(result.purgedRuns,1);assert.equal(store.database.prepare('SELECT count(*) AS n FROM agent_skill_studio_run_context').get().n,1);
 assert.equal(store.studioContextForRun(owner,runs[0].id),null);assert.ok(store.studioContextForRun(owner,runs[1].id));assert.equal(store.getSkill(owner,skillId).status,'active');
});

test('manual run inputs and version are pinned; team removal blocks pending execution but preserves only the owned historical summary',async t=>{
 const c=await setup(t),roles=new Map([['author','editor'],['runner','viewer']]),store=c.service.store,engine=c.service.engine;
 engine.toolClient.execute=async({owner,toolId,argumentsValue})=>{assert.equal(toolId,'mandrama.get');if(!roles.has(owner))throw new HttpError(404,'project_access_revoked','membership removed');return {ok:true,result:{project:{id:argumentsValue.id,workspace:{kind:'team',teamId:'a',role:roles.get(owner),canWrite:roles.get(owner)==='editor'}}}};};
 const d={...definition,inputs:[{name:'subject',label:'检查对象',type:'string',required:true}],instructions:'只检查{{subject}}，遇到权限变化停止。'};
 let p=await c.mutate('author','create',{projectId:'project-a',visibility:'team',definition:d,expectedRevision:0});const id=p.record.id;
 p=await c.mutate('author','validate',{projectId:'project-a',skillId:id,expectedRevision:1});p=await c.mutate('author','activate',{projectId:'project-a',skillId:id,expectedRevision:2});
 const conversation=store.createConversation({owner:'runner',title:'技能输入绑定',projectId:'project-a',projectVersion:'v1'});engine.enqueue=()=>{};
 const body={content:'检查项目',idempotencyKey:'pinned-manual-inputs',projectId:'project-a',projectVersion:'v1',skillVersionId:id,skillInputs:{subject:'雨夜修灯'}};
 const started=await c.api('runner','/v1/conversations/'+conversation.id+'/messages',body,202);assert.equal(started.run.skillVersionId,id);assert.deepEqual(started.run.skillInputs,body.skillInputs);assert.match(engine.skillContext('runner',started.run).instructions,/雨夜修灯/);
 const replay=await c.api('runner','/v1/conversations/'+conversation.id+'/messages',body,202);assert.equal(replay.run.id,started.run.id);
 await c.api('runner','/v1/conversations/'+conversation.id+'/messages',{...body,skillInputs:{subject:'异参'}},409);
 await c.mutate('author','edit',{projectId:'project-a',skillId:id,expectedRevision:3,definition:{...d,instructions:'新版本{{subject}}'}});assert.match(engine.skillContext('runner',started.run).instructions,/只检查雨夜修灯/);
 roles.delete('runner');await assert.rejects(engine.authorizeSkillContext('runner','user',store.getRun('runner',started.run.id)),{code:'project_access_revoked'});
 const historical=store.getRun('runner',started.run.id);assert.equal(historical.skill.name,d.name);assert.equal(historical.skill.version,1);assert.equal(historical.skill.definition,undefined);assert.equal(historical.skill.instructions,undefined);
 assert.equal(store.database.prepare('SELECT count(*) AS n FROM agent_runs WHERE owner=?').get('runner').n,1);
});

test('a member removed during an actual fixture tool dispatch cannot continue planning or resume the team skill',async t=>{
 const c=await setup(t,{isToolExecutionEnabled:true}),members=new Set(['author','runner']),store=c.service.store,engine=c.service.engine;let plans=0,tools=0,continuations=0;
 const workspace=(owner,id)=>{if(!members.has(owner))throw new HttpError(404,'project_access_revoked','membership removed');return {ok:true,result:{project:{id,workspace:{kind:'team',teamId:'a',role:owner==='author'?'editor':'viewer',canWrite:owner==='author'}}}};};
 engine.toolClient.execute=async({owner,toolId,argumentsValue})=>{if(toolId==='mandrama.get')return workspace(owner,argumentsValue.id);assert.equal(toolId,'asset.search');tools++;members.delete('runner');return {ok:true,toolId:'asset.search',toolVersion:'1',result:{status:'succeeded',items:[]}};};
 let p=await c.mutate('author','create',{projectId:'project-a',visibility:'team',definition:{...definition,allowedTools:['asset.search']},expectedRevision:0});const id=p.record.id;
 await c.mutate('author','validate',{projectId:'project-a',skillId:id,expectedRevision:1});await c.mutate('author','activate',{projectId:'project-a',skillId:id,expectedRevision:2});
 const conversation=store.createConversation({owner:'runner',title:'撤权运行',projectId:'project-a',projectVersion:'v1'});engine.enqueue=()=>{};
 const started=await c.api('runner','/v1/conversations/'+conversation.id+'/messages',{content:'检查资产',idempotencyKey:'removed-during-fixture-tool',projectId:'project-a',projectVersion:'v1',skillVersionId:id},202);
 engine.modelProvider={async createPlan(){plans++;return {model:'isolated-fixture',mode:'fixture',plan:{intent:'execute',summary:'读取资产',steps:[{title:'读取资产',toolName:'asset.search',toolVersion:'1',arguments:{query:'场景'},expectedState:{kernelCallId:'call-1',kernelIteration:1}}]}};},async continueLoop(){continuations++;throw Error('must not continue after team removal');}};
 await engine.start({owner:'runner',role:'user',runId:started.run.id,signal:new AbortController().signal});
 let run=store.getRun('runner',started.run.id);assert.equal(run.status,'failed_recoverable');assert.equal(run.error.code,'project_access_revoked');assert.equal(run.steps[0].status,'completed');
 await engine.resume({owner:'runner',role:'user',runId:run.id,signal:new AbortController().signal});assert.deepEqual({plans,tools,continuations},{plans:1,tools:1,continuations:0});
});
