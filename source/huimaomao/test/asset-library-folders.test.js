import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createAssetLibraryStore} from '../asset-library-store.js';
import {assetFolderRows,assetFolderMoveTargets} from '../public/asset-library-state.js';
import {startTeamFixture,teamFixturePng} from './fixtures/team-workspace-server.mjs';

test('folder paths, collapse and move targets tolerate orphaned legacy data without duplicate rows',()=>{
 const groups=[{id:'a',name:'角色',projectId:'p'},{id:'b',name:'主角',projectId:'p',parentGroupId:'a'},
  {id:'c',name:'正面',projectId:'p',parentGroupId:'b'},{id:'d',name:'场景',projectId:'p'},
  {id:'e',name:'孤立',projectId:'p',parentGroupId:'missing'},
  {id:'x',name:'旧循环1',projectId:'p',parentGroupId:'y'},{id:'y',name:'旧循环2',projectId:'p',parentGroupId:'x'},
  {id:'private',name:'别的项目',projectId:'other'},{id:'trash',name:'已删除',projectId:'p',deletedAt:'2026-10-01'}];
 const rows=assetFolderRows(groups);assert.equal(new Set(rows.map(r=>r.category.id)).size,groups.length);
 assert.equal(rows.find(r=>r.category.id==='c').path,'角色 / 主角 / 正面');
 assert.equal(rows.find(r=>r.category.id==='c').depth,2);
 const collapsed=assetFolderRows(groups,new Set(['a']));assert.ok(collapsed.some(r=>r.category.id==='a'));
 assert.ok(!collapsed.some(r=>['b','c'].includes(r.category.id)));
 assert.deepEqual(assetFolderMoveTargets(groups,groups[0]).map(r=>r.category.id),['d','e','x','y']);
});

test('folder CAS, partial moves, trash batches and missing-parent restoration preserve unrelated assets',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'hmm-folder-store-')),store=createAssetLibraryStore({dbPath:path.join(dir,'app.db')});
 t.after(async()=>{store.close();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));assert.ok(path.basename(dir).startsWith('hmm-folder-store-'));await rm(dir,{recursive:true,force:true});});await store.init();
 for(const id of ['p','q'])await store.createProject({id,owner:'alice',name:id});
 for(const [id,parent] of [['a',''],['b','a'],['c','b'],['d','']])await store.createGroup({id,owner:'alice',projectId:'p',name:id,kind:'scene',parentGroupId:parent});
 const b=await store.findGroupById('alice','b');
 const moved=await store.updateGroup('alice','b',{name:undefined,kind:undefined,projectId:undefined,parentGroupId:'d'},{expectedUpdatedAt:b.updatedAt});
 assert.equal(moved.name,'b');assert.equal(moved.kind,'scene');assert.equal(moved.projectId,'p');assert.equal(moved.parentGroupId,'d');assert.ok(moved.updatedAt>b.updatedAt);
 for(const operation of [()=>store.updateGroup('alice','b',{name:'stale'},{expectedUpdatedAt:b.updatedAt}),()=>store.softDeleteGroup('alice','b',{expectedUpdatedAt:b.updatedAt})])await assert.rejects(operation,{statusCode:409});
 assert.equal((await store.findGroupById('alice','b')).name,'b');
 await assert.rejects(store.updateGroup('alice','d',{parentGroupId:'c'}),/cycle/);
 await assert.rejects(store.updateGroup('alice','d',{parentGroupId:'d'}),/own parent/);
 await assert.rejects(store.updateGroup('alice','b',{projectId:'q'}),/children cannot move/);
 assert.equal(await store.updateGroup('bob','b',{name:'foreign'}),null);
 for(const id of ['live','old'])await store.createAsset({id,owner:'alice',projectId:'p',groupId:'b',kind:'scene',name:id,sourceType:'upload',referenceUrl:'/api/stored-reference?file='+id+'.png'});
 await store.softDeleteAsset('alice','old',{now:'2026-10-01T00:00:00.000Z'});
 const trashed=await store.softDeleteGroup('alice','b',{expectedUpdatedAt:moved.updatedAt,now:'2026-10-02T00:00:00.000Z'});
 assert.equal(trashed.assetCount,2);assert.equal((await store.findGroupById('alice','c')).parentGroupId,'');
 assert.ok((await store.findAssetById('alice','live',{scope:'all'})).deletedAt);
 await store.softDeleteGroup('alice','d');
 await assert.rejects(store.restoreGroup('alice','b',{expectedUpdatedAt:moved.updatedAt}),{statusCode:409});
 const restored=await store.restoreGroup('alice','b',{expectedUpdatedAt:trashed.updatedAt});assert.equal(restored.parentGroupId,'');
 assert.ok(!(await store.findAssetById('alice','live')).deletedAt);
 assert.ok((await store.findAssetById('alice','old',{scope:'all'})).deletedAt,'assets trashed before folder deletion remain trashed');
 await store.softDeleteGroup('alice','b');await store.softDeleteProject('alice','p');
 await assert.rejects(store.restoreGroup('alice','b'),{statusCode:409});
});

test('authenticated folder writes enforce version, project, role and revocation through real HTTP',async t=>{
 const f=await startTeamFixture();t.after(()=>f.close());
 const call=async(user,method,url,body,status=200,headers)=>{const r=await f.api(user,method,url,body,headers);assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
 let {team}=await call('team-owner','POST','/api/teams',{name:'文件夹验收',seatLimit:3,projectLimit:2,operationId:'folder-team'},201);
 for(const [username,role] of [['team-editor','editor'],['team-viewer','viewer']])({team}=await call('team-owner','POST',`/api/teams/${team.id}/commands`,{action:'member.add',username,role,expectedRevision:team.revision,operationId:'add-'+username}));
 const {project}=await call('team-owner','POST','/api/mandrama/projects',{teamId:team.id,expectedTeamRevision:team.revision,operationId:'folders-project',title:'文件夹共享项目',canvasMode:'free'},201);
 const headers={'x-hmm-project-id':project.id},url='/api/asset-library/groups';
 let {group:a}=await call('team-editor','POST',url,{projectId:project.id,name:'场景',kind:'scene'},201,headers);
 const {group:b}=await call('team-editor','POST',url,{projectId:project.id,name:'夜景',kind:'scene',parentGroupId:a.id},201,headers);
 await call('team-editor','PATCH',url,{id:a.id,parentGroupId:b.id},422,headers);
 const personal=(await call('team-outsider','POST','/api/mandrama/projects',{title:'外部项目',canvasMode:'free'},201)).project;
 const foreign=(await call('team-outsider','POST',url,{projectId:personal.id,name:'私人',kind:'scene'},201)).group;
 await call('team-editor','PATCH',url,{id:b.id,parentGroupId:foreign.id},422,headers);
 for(const [method,body] of [['POST',{projectId:project.id,name:'禁止'}],['PATCH',{id:a.id,name:'禁止'}],['DELETE',{id:a.id}],['POST',{id:a.id,action:'restore'}]])await call('team-viewer',method,url,body,403,headers);
 await call('team-outsider','GET',url+'?projectId='+project.id,undefined,404,headers);
 const old=a.updatedAt;({group:a}=await call('team-editor','PATCH',url,{id:a.id,name:'场景新版',expectedUpdatedAt:old},200,headers));
 await call('team-editor','PATCH',url,{id:a.id,name:'旧覆盖',expectedUpdatedAt:old},409,headers);
 assert.equal(a.kind,'scene');assert.equal(a.projectId,project.id);
 const upload=await call('team-editor','POST','/api/asset-library/uploads',{name:'synthetic-folder-fixture.png',bytes:teamFixturePng.length,mime:'image/png',mediaType:'image',kind:'scene',projectId:project.id,groupId:a.id,operationId:'folder-fixture',idempotencyKey:'folder-fixture'},201,headers);
 const put=await fetch(f.base+(upload.upload.uploadUrl||upload.upload.url),{method:'PUT',headers:{Cookie:f.cookies.get('team-editor'),'content-type':'image/png'},body:teamFixturePng});assert.equal(put.status,200,await put.text());
 const complete=await call('team-editor','POST','/api/asset-library/uploads/complete',{id:upload.session.id,kind:'scene'},201,headers),asset=complete.asset||complete.assets?.[0];assert.ok(asset?.id);
 ({group:a}=await call('team-editor','DELETE',url,{id:a.id,expectedUpdatedAt:a.updatedAt},200,headers));
 const trash=await call('team-viewer','GET','/api/asset-library?scope=trash',undefined,200,headers);
 assert.ok(trash.groups.some(g=>g.id===a.id));assert.ok(trash.assets.some(g=>g.id===asset.id));
 assert.equal((await call('team-viewer','GET',url+'?projectId='+project.id,undefined,200,headers)).groups.find(g=>g.id===b.id).parentGroupId,'');
 await call('team-editor','POST',url,{action:'restore',id:a.id,expectedUpdatedAt:old},409,headers);
 await call('team-editor','POST',url,{action:'restore',id:a.id,expectedUpdatedAt:a.updatedAt},200,headers);
 const restored=await call('team-viewer','GET','/api/asset-library?projectId='+project.id,undefined,200,headers);assert.ok(restored.assets.some(g=>g.id===asset.id));
 ({team}=await call('team-owner','GET','/api/teams/'+team.id));
 await call('team-owner','POST',`/api/teams/${team.id}/commands`,{action:'member.remove',username:'team-editor',expectedRevision:team.revision,operationId:'folder-revoke'});
 await call('team-editor','PATCH',url,{id:a.id,name:'撤销后'},404,headers);
});
