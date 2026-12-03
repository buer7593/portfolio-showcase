import assert from 'node:assert/strict';
import test from 'node:test';
import {startTeamFixture} from './fixtures/team-workspace-server.mjs';

test('personal canvas API retains owner isolation, saved snapshots and monotonic reset revisions',async t=>{
  const fixture=await startTeamFixture();t.after(()=>fixture.close());
  const created=await fixture.api('team-owner','POST','/api/mandrama/projects',{title:'个人画布回归',canvasMode:'free'});
  assert.equal(created.status,201);const base='/api/mandrama/projects/'+created.data.project.id;
  const empty=await fixture.api('team-owner','GET',base+'/canvas-view');assert.equal(empty.status,200);assert.equal(empty.data.revision,0);assert.equal(empty.data.canvasView,null);
  const saved=await fixture.api('team-owner','POST',base+'/canvas-operations',{expectedRevision:0,operationId:'personal:save',operations:[{type:'node.add',node:{id:'draft:personal',kind:'text',label:'个人便签',position:{x:15,y:25}}}]});assert.equal(saved.status,200);assert.equal(saved.data.canvasView.revision,1);
  const read=await fixture.api('team-owner','GET',base+'/canvas-view');assert.equal(read.data.canvasView.view.freeNodes[0].data.label,'个人便签');
  assert.equal((await fixture.api('team-editor','GET',base+'/canvas-view')).status,404);
  assert.equal((await fixture.api('team-editor','DELETE',base+'/canvas-view',{expectedRevision:1})).status,404);
  const stale=await fixture.api('team-owner','DELETE',base+'/canvas-view',{expectedRevision:0});assert.equal(stale.status,409);
  const reset=await fixture.api('team-owner','DELETE',base+'/canvas-view',{expectedRevision:1});assert.equal(reset.status,200);
  const after=await fixture.api('team-owner','GET',base+'/canvas-view');assert.equal(after.data.revision,2);assert.equal(after.data.canvasView,null);
  const history=await fixture.api('team-owner','GET',base+'/canvas-history');assert.equal(history.data.records.length,2);
});
