import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {AgentStore} from '../src/database.js';
import {hashCanonicalJson} from '../src/security.js';

const definition={skillKey:'legacy-method',name:'旧原创方法',trigger:'核对项目',instructions:'只报告真实结果',allowedTools:['account.get_context'],inputs:[],examples:[],tags:[],stopConditions:['无权限停止'],acceptanceCriteria:['真实结果'],failureRecovery:'只读原操作'};
const authority={sourceActor:'author',ownerKey:'author',allowed:true,revision:'a'.repeat(64),requester:{username:'reviewer',role:'admin'}};
function fixture(t){const directory=fs.mkdtempSync(path.join(os.tmpdir(),'hmm-skill-compliance-')),databasePath=path.join(directory,'agent.db');let store=new AgentStore(databasePath);t.after(()=>{store.close();assert.equal(path.dirname(directory),path.resolve(os.tmpdir()));assert.ok(path.basename(directory).startsWith('hmm-skill-compliance-'));fs.rmSync(directory,{recursive:true});});return{get store(){return store;},reopen(){store.close();store=new AgentStore(databasePath);}};}
function ready(store){let r=store.createStudioVersion({actor:'author',ownerKey:'author',visibility:'private',expectedRevision:0,definition});return store.setStudioStatus({actor:'author',ownerKey:'author',skillId:r.record.id,expectedRevision:r.family.revision,from:['draft'],to:'validated'});}
const operation=(store,id,fn)=>store.mutateStudio({actor:'author',operationId:id,requestSha256:hashCanonicalJson({id}),action:'submit'},fn);

test('v9 upgrade preserves old pending snapshots, requires new review evidence and persists a current rejection across reopen',t=>{
  const f=fixture(t),conversation=f.store.createConversation({owner:'author',title:'保留的原对话'}),r=ready(f.store);
  const submitted=operation(f.store,'migration-submit',()=>f.store.submitStudioSkill({actor:'author',ownerKey:'author',skillId:r.record.id,expectedRevision:r.family.revision,authority}));
  f.store.database.exec('DROP TABLE agent_skill_studio_compliance; DELETE FROM schema_migrations WHERE version>=10');f.reopen();
  assert.equal(f.store.database.prepare('SELECT title FROM agent_conversations WHERE id=?').get(conversation.id).title,'保留的原对话');
  const old=f.store.getStudioSubmission(submitted.submission.id);assert.equal(old.compliance,undefined);assert.equal(old.sourceSha256,submitted.record.definitionSha256);
  const review={actor:'reviewer',submissionId:old.id,sourceSha256:old.sourceSha256,approve:true,note:'旧申请不能自动补成批准',authority};
  assert.throws(()=>operation(f.store,'legacy-approve',()=>f.store.reviewStudioSkill(review)),{code:'COMPLIANCE_CHECK_STALE'});
  assert.equal(f.store.database.prepare("SELECT count(*) AS n FROM agent_skill_studio_families WHERE visibility='global'").get().n,0);
  operation(f.store,'legacy-reject',()=>f.store.reviewStudioSkill({...review,approve:false,note:'当前审核明确退回，请重新确认后送审'}));f.reopen();
  const rejected=f.store.getStudioSubmission(old.id);assert.equal(rejected.status,'rejected');assert.equal(rejected.compliance.review.decision,'reject');assert.equal(rejected.compliance.review.assessmentSource,'human');
  assert.equal(f.store.getSkill('author',r.record.id).definitionSha256,old.sourceSha256);assert.equal(f.store.database.prepare('SELECT count(*) AS n FROM schema_migrations WHERE version=10').get().n,1);
});

test('submission audit failure rolls back consent/check rows, family revision and original-operation receipt together',t=>{
  const f=fixture(t),r=ready(f.store);
  f.store.database.exec("CREATE TEMP TRIGGER refuse_submission BEFORE INSERT ON agent_skill_events WHEN NEW.operation='submitted' BEGIN SELECT RAISE(ABORT,'synthetic submission audit refusal'); END");
  assert.throws(()=>operation(f.store,'failed-submission',()=>f.store.submitStudioSkill({actor:'author',ownerKey:'author',skillId:r.record.id,expectedRevision:r.family.revision,authority})),/synthetic submission audit refusal/);
  for(const table of ['agent_skill_studio_compliance','agent_skill_studio_submissions','agent_skill_studio_operations'])assert.equal(f.store.database.prepare('SELECT count(*) AS n FROM '+table).get().n,0,table);
  assert.equal(f.store.getStudioFamily(r.family.id).revision,r.family.revision);assert.equal(f.store.getSkill('author',r.record.id).definitionSha256,r.record.definitionSha256);
});
