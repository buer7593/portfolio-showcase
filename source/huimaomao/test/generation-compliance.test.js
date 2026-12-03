import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from '../sqlite.js';
import {createGenerationComplianceRepository,createProjectGenerationCompliance} from '../src/mandrama/generation-compliance.js';
import {createComplianceCheck,complianceSha256} from '../src/mandrama/compliance.js';

function fixture(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'hmm-generation-check-')),file=path.join(directory,'audit.db');let db=new DatabaseSync(file),reviewer={username:'reviewer',role:'admin',revision:'reviewer-1'};
  const repository=createGenerationComplianceRepository({requireDb:()=>db,transact:fn=>{db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}}});repository.init();
  const service=createProjectGenerationCompliance({repository,authority:async()=>({allowed:true,revision:'fixture-actor-1'}),reviewerFor:async()=>reviewer,intentExists:async()=>true});
  t.after(()=>{db.close();assert.equal(path.dirname(directory),path.resolve(os.tmpdir()));assert.ok(path.basename(directory).startsWith('hmm-generation-check-'));fs.rmSync(directory,{recursive:true});});
  return {repository,service,get db(){return db;},setReviewer(value){reviewer=value;},reopen(){db.close();db=new DatabaseSync(file);repository.init();}};
}
const user={username:'author',role:'user'},admin={username:'reviewer',role:'admin'};
const estimate=()=>({id:'estimate-fixture',request:{model:'gpt-image-2',prompt:'合成几何背景',rightsDeclaration:{content:'unknown',references:'unknown',realPerson:'unknown'}},binding:{model:'synthetic'},references:[],subjectSnapshot:null});
async function prepared(f){const e=estimate();e.compliance=await f.service.prepare({owner:'author',actor:'author',projectId:'fixture-project',estimate:e,user});return e;}
async function approved(f,e){const id=e.compliance.id,inputSha256=e.compliance.check.inputSha256;await f.service.command(id,user,{action:'request-review',operationId:'source-request',inputSha256});await f.service.command(id,admin,{action:'review',operationId:'source-review',inputSha256,decision:'approve',note:'仅核对隔离合成输入'});}

test('a later reviewer authority revision does not revive an old approval after demotion and restoration',async t=>{
  const f=fixture(t),e=await prepared(f);await approved(f,e);await f.service.assertAllowed({owner:'author',actor:'author',projectId:'fixture-project',estimate:e,user});
  for(const reviewer of [{username:'reviewer',role:'user',revision:'reviewer-2'},{username:'reviewer',role:'admin',revision:'reviewer-3'}]){
    f.setReviewer(reviewer);assert.equal((await f.service.get(e.compliance.id,user)).stale,true);await assert.rejects(f.service.assertAllowed({owner:'author',actor:'author',projectId:'fixture-project',estimate:e,user}),{code:'COMPLIANCE_REVIEW_REQUIRED'});
  }
});
test('stored original and reviewed inputs remain reconstructible after reopening without duplicate rows',async t=>{
  const f=fixture(t),e=await prepared(f);await approved(f,e);f.reopen();const row=f.repository.get(e.compliance.id);
  assert.equal(complianceSha256(row.input),row.check.inputSha256);assert.equal(complianceSha256(JSON.parse(row.reviewInputJson)),row.review.inputSha256);assert.equal(row.review.reviewerRevision,'reviewer-1');
  assert.equal((await f.service.operation(admin,'source-review')).review.inputSha256,row.check.inputSha256);assert.equal(f.db.prepare('SELECT count(*) AS n FROM mandrama_generation_compliance').get().n,1);
});
test('a historical ruleset cannot be approved or used under the current rules',async t=>{
  const f=fixture(t),e=await prepared(f),row=f.repository.get(e.compliance.id),old=createComplianceCheck(row.input,{rulesetVersion:'historical-fixture-rules'});
  f.db.prepare('UPDATE mandrama_generation_compliance SET id=?,checkJson=? WHERE id=?').run(old.checkId,JSON.stringify(old),row.id);e.compliance={id:old.checkId,check:old};
  assert.equal((await f.service.get(old.checkId,user)).stale,true);await assert.rejects(f.service.command(old.checkId,user,{action:'request-review',inputSha256:old.inputSha256,operationId:'stale-rules-request'}),{statusCode:409});
  await assert.rejects(f.service.assertAllowed({owner:'author',actor:'author',projectId:'fixture-project',estimate:e,user}),{code:'COMPLIANCE_CHECK_STALE'});
});
test('review transaction failure preserves the private check and creates no successful operation receipt',async t=>{
  const f=fixture(t),e=await prepared(f);
  assert.throws(()=>f.repository.command({actor:'author',operationId:'failed-review',id:e.compliance.id,args:{},change:row=>{f.db.prepare("UPDATE mandrama_generation_compliance SET state='submitted' WHERE id=?").run(row.id);throw Error('synthetic audit failure');}}),/synthetic audit failure/);
  assert.equal(f.repository.get(e.compliance.id).state,'private');assert.throws(()=>f.repository.operation('author','failed-review'),{statusCode:404});
});
