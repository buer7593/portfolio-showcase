import test from 'node:test';
import assert from 'node:assert/strict';
import {createAssetLibraryStore} from '../asset-library-store.js';
import {startTeamFixture,teamFixturePng} from './fixtures/team-workspace-server.mjs';

test('owned legacy asset projects support scoped reads, writes and trash without exposing another owner',async t=>{
 const f=await startTeamFixture();t.after(()=>f.close());
 const owner='team-owner',other='team-outsider';
 async function ok(user,method,path,body,expected=200,headers){const result=await f.api(user,method,path,body,headers);assert.equal(result.status,expected,JSON.stringify(result.data));return result.data;}
 const project=(await ok(owner,'POST','/api/asset-library/projects',{name:'旧资产项目'},201)).project;
 const foreign=(await ok(other,'POST','/api/asset-library/projects',{name:'他人资产项目'},201)).project;
 const store=createAssetLibraryStore({dbPath:f.dbPath});
 await store.init();
 try{
  for(const [id,username,projectId] of [['legacy-one',owner,project.id],['legacy-two',owner,project.id],['foreign-one',other,foreign.id]]){
   await store.createAsset({id,owner:username,projectId,name:id,kind:'scene',referenceUrl:`/api/stored-reference?file=${id}.png`});
  }
 }finally{await store.close();}
 const headers={'x-hmm-project-id':project.id};
 await t.test('first selected project, pagination and header scope remain readable',async()=>{
  const first=await ok(owner,'GET',`/api/asset-library?projectId=${project.id}&limit=1&offset=0`);
  const second=await ok(owner,'GET',`/api/asset-library?projectId=${project.id}&limit=1&offset=1`);
  assert.equal(first.total,2);assert.equal(second.total,2);
  assert.equal(first.assets.length,1);assert.equal(second.assets.length,1);
  assert.notEqual(first.assets[0].id,second.assets[0].id);
  assert.ok(first.projects.some(p=>p.id===project.id));
  const scoped=await ok(owner,'GET','/api/asset-library',undefined,200,headers);
  assert.equal(scoped.total,2);assert.ok(scoped.assets.every(a=>a.owner===owner));
  await ok(owner,'GET',`/api/asset-library/groups?projectId=${project.id}`);
 });
 await t.test('metadata editing and a real local upload use the owned project',async()=>{
  const renamed=await ok(owner,'PATCH','/api/asset-library',{id:'legacy-one',name:'修改后的资产'},200,headers);
  assert.equal(renamed.asset.name,'修改后的资产');
  const png=teamFixturePng;
  const upload=await ok(owner,'POST','/api/asset-library/uploads',{name:'legacy.png',bytes:png.length,mime:'image/png',mediaType:'image',kind:'scene',projectId:project.id,idempotencyKey:'legacy-upload'},201,headers);
  const uploaded=await fetch(f.base+(upload.upload.uploadUrl||upload.upload.url),{method:upload.upload.method||'PUT',headers:{Cookie:f.cookies.get(owner),'content-type':'image/png'},body:png});
  assert.equal(uploaded.status,200);
  const completed=await ok(owner,'POST','/api/asset-library/uploads/complete',{id:upload.session.id,kind:'scene'},201,headers);
  const asset=completed.asset||completed.assets?.[0];assert.equal(asset.projectId,project.id);
  assert.equal((await fetch(f.base+`/api/asset-library/media?id=${asset.id}&variant=original`,{method:'HEAD',headers:{Cookie:f.cookies.get(owner)}})).status,200);
 });
 await t.test('unknown and foreign projects reject query and header access',async()=>{
  for(const id of [foreign.id,'asset-project-does-not-exist']){
   assert.equal((await f.api(owner,'GET',`/api/asset-library?projectId=${id}`)).status,404);
   assert.equal((await f.api(owner,'PATCH','/api/asset-library',{id:'legacy-one',name:'forbidden'},{'x-hmm-project-id':id})).status,404);
  }
  assert.equal((await f.api(other,'GET',`/api/asset-library?projectId=${project.id}`)).status,404);
  assert.equal((await f.api(owner,'GET',`/api/asset-library?projectId=${project.id}&teamId=missing-team`)).status,404);
 });
 await t.test('trashed projects stay out of active results and can be restored',async()=>{
  await ok(owner,'DELETE',`/api/asset-library/projects?id=${project.id}`,{},200,headers);
  const active=await ok(owner,'GET',`/api/asset-library?projectId=${project.id}`);
  assert.equal(active.total,0);assert.ok(!active.projects.some(p=>p.id===project.id));
  const trash=await ok(owner,'GET',`/api/asset-library?scope=trash&projectId=${project.id}`);
  assert.equal(trash.total,3);
  assert.equal((await f.api(owner,'PATCH','/api/asset-library/projects',{id:project.id,name:'不能修改回收站'},headers)).status,404);
  await ok(owner,'POST','/api/asset-library/projects',{action:'restore',id:project.id},200,headers);
  assert.equal((await ok(owner,'GET',`/api/asset-library?projectId=${project.id}`)).total,3);
 });
});
