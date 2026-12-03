import test from 'node:test';
import assert from 'node:assert/strict';
import {startTeamFixture} from './fixtures/team-workspace-server.mjs';

test('targeted storyboard HTTP writes retain project permissions, revision checks and server facts',async()=>{
  const f=await startTeamFixture();
  try{
    const owner='team-owner';
    let r=await f.api(owner,'POST','/api/mandrama/projects',{title:'Targeted edit guards',canvasMode:'free'});assert.equal(r.status,201);
    let project=r.data.project;const root='/api/mandrama/projects/'+project.id;
    r=await f.api(owner,'POST',root+'/canvas-workflows',{key:'storyboard',instanceId:'patch-guards',content:'Original scene',expectedRevision:project.revision});assert.equal(r.status,200);project=r.data.project;
    const url=root+'/episodes/'+project.episodes[0].id+'/storyboard';
    r=await f.api(owner,'PUT',url,{expectedRevision:project.revision,shots:[{id:'a',action:'Original A',durationSeconds:3},{id:'b',action:'Original B',durationSeconds:3}]});assert.equal(r.status,200);project=r.data.project;
    const revision=project.revision,original=structuredClone(project.episodes[0]);
    const body=shots=>({patchMode:'merge',expectedRevision:revision,shots});
    for(const [request,status] of [
      [body([{id:'a',staticApprovedBy:'forged'}]),422],
      [body([{id:'unknown',action:'New'}]),422],
      [body([{id:'a',assetIds:['not-owned-project-asset']}]),404],
      [{...body([{id:'a',action:'New'}]),expectedRevision:revision-1},409]
    ]){
      r=await f.api(owner,'PUT',url,request);assert.equal(r.status,status,JSON.stringify(r.data));
      const unchanged=(await f.api(owner,'GET',root)).data.project;assert.equal(unchanged.revision,revision);assert.deepEqual(unchanged.episodes[0],original);
    }
    r=await f.api('team-outsider','PUT',url,body([{id:'a',action:'Intrusion'}]));assert.ok([403,404].includes(r.status),JSON.stringify(r.data));
    r=await f.api(owner,'PUT',url,body([{id:'a',action:'Edited A'}]));assert.equal(r.status,200,JSON.stringify(r.data));
    assert.deepEqual(r.data.changedShotIds,['a']);assert.equal(r.data.project.episodes[0].shots[0].action,'Edited A');assert.deepEqual(r.data.project.episodes[0].shots[1],original.shots[1]);
  }finally{await f.close();}
});
