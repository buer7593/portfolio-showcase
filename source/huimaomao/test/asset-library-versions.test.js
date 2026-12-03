import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {createAssetLibraryStore} from '../asset-library-store.js';
import {DatabaseSync} from '../sqlite.js';
import {startTeamFixture,teamFixturePng} from './fixtures/team-workspace-server.mjs';

const command=(action,expectedRevision,extra={})=>({action,expectedRevision,operationId:randomUUID(),...extra});
async function fixture(t){
 const dir=await mkdtemp(path.join(os.tmpdir(),'hmm-asset-version-')),dbPath=path.join(dir,'app.db'),store=createAssetLibraryStore({dbPath});await store.init();
 t.after(async()=>{store.close();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));assert.ok(path.basename(dir).startsWith('hmm-asset-version-'));await rm(dir,{recursive:true,force:true});});
 for(const owner of ['alice','bob'])for(const suffix of ['p','q'])await store.createProject({id:owner+suffix,owner,name:owner+suffix});
 for(const [id,owner,projectId,mediaType]of [['a','alice','alicep','image'],['b','alice','alicep','image'],['c','alice','alicep','image'],['foreign','bob','bobp','image'],['cross','alice','aliceq','image'],['sound','alice','alicep','audio']]){
  await store.createAsset({id,owner,projectId,name:id,mediaType,kind:'other',sourceType:'upload',cosObject:'local/'+id+'.png',referenceUrl:'/api/asset-library/media?id='+id,bytes:10,sha256:createHash('sha256').update(id).digest('hex'),processingStatus:'ready'});
 }
 return {store,dbPath,dir};
}

test('immutable asset lineage selects and rolls back atomically, while pinned IDs and bytes stay fixed',async t=>{
 const {store}=await fixture(t),actor={actor:'alice'};
 const original=await store.findAssetById('alice','a');assert.equal((await store.assetVersions('alice','a')).revision,0);
 const append=command('append',0,{targetAssetId:'b',label:'新版',note:'保留原图'}),linked=await store.mutateAssetVersion('alice','a',append,actor);
 assert.equal(linked.revision,1);assert.equal(linked.versions.length,2);assert.equal(linked.versions[0].asset.id,'b');assert.ok(linked.versions[0].isCurrent);assert.equal(linked.versions[1].createdBy,'alice');
 const replay=await store.mutateAssetVersion('alice','a',append,actor);assert.equal(replay.replayed,true);assert.equal(replay.revision,1);
 assert.equal((await store.assetVersions('alice','b')).events.length,1);
 await assert.rejects(store.mutateAssetVersion('alice','a',{...append,note:'不同请求'},actor),{statusCode:409});
 await assert.rejects(store.mutateAssetVersion('alice','a',command('append',0,{targetAssetId:'c'}),actor),{statusCode:409});
 assert.deepEqual((await store.listAssets('alice',{projectId:'alicep'})).assets.map(a=>a.id).sort(),['b','c','sound']);
 assert.equal((await store.listAssets('alice',{projectId:'alicep',includeVersionHistory:true})).total,4);
 const pinned=await store.findAssetById('alice','a');assert.equal(pinned.sha256,original.sha256);assert.equal(pinned.cosObject,original.cosObject);
 const old=linked.versions.find(v=>v.asset.id==='a');
 const selected=await store.mutateAssetVersion('alice','b',command('select',1,{versionId:old.id}),actor);assert.equal(selected.revision,2);assert.ok(selected.versions.find(v=>v.id===old.id).isCurrent);
 const history=await store.assetVersions('alice','a');assert.equal(history.events[0].action,'select');assert.equal(history.events[0].actor,'alice');
 assert.deepEqual((await store.listAssets('alice',{projectId:'alicep'})).assets.map(a=>a.id).sort(),['a','c','sound']);
 await assert.rejects(store.updateAsset('alice','a',{sha256:'0'.repeat(64)}),{statusCode:409});
 await assert.rejects(store.updateAsset('alice','a',{cosObject:'local/replaced.png'}),{statusCode:409});
 await assert.rejects(store.updateAsset('alice','a',{projectId:'aliceq'}),{statusCode:409});
 assert.equal((await store.updateAsset('alice','a',{name:'可整理名称',notes:'仍保留旧版本原图'})).name,'可整理名称');
 assert.equal((await store.assetVersions('alice','a')).versions.find(v=>v.id===old.id).snapshot.name,'a');
 const op=command('select',2,{versionId:linked.versions[0].id});const concurrent=await Promise.allSettled([store.mutateAssetVersion('alice','a',op,actor),store.mutateAssetVersion('alice','a',command('append',2,{targetAssetId:'c'}),actor)]);
 assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1);assert.equal(concurrent.find(r=>r.status==='rejected').reason.statusCode,409);
});

test('version scope, retention and source drift fail closed without migrating legacy assets',async t=>{
 const {store,dbPath,dir}=await fixture(t),actor={actor:'alice'};
 for(const [target,status]of [['foreign',404],['cross',422],['sound',422]])await assert.rejects(store.mutateAssetVersion('alice','a',command('append',0,{targetAssetId:target}),actor),{statusCode:status});
 assert.equal((await store.assetVersions('alice','a')).revision,0);
 const family=await store.mutateAssetVersion('alice','a',command('append',0,{targetAssetId:'b'}),actor),old=family.versions.find(v=>v.asset.id==='a');
 assert.equal(await store.assetVersions('bob','a'),null);assert.equal(await store.assetVersionMedia('bob','a',old.id),null);
 assert.equal(await store.assetVersionMedia('alice','b',old.id),null);
 await store.softDeleteAsset('alice','a',{now:'2026-01-01T00:00:00.000Z'});
 assert.ok((await store.assetVersionMedia('alice','a',old.id)).deletedAt);
 await assert.rejects(store.mutateAssetVersion('alice','b',command('select',1,{versionId:old.id}),actor),{statusCode:409});
 await assert.rejects(store.purgeAsset('alice','a'),{statusCode:409});
 assert.ok(!(await store.listExpiredAssets({now:'2027-01-01T00:00:00.000Z'})).some(a=>a.id==='a'));
 await store.softDeleteProject('alice','alicep');await assert.rejects(store.purgeProject('alice','alicep'),{statusCode:409});await store.restoreProject('alice','alicep');
 const db=new DatabaseSync(dbPath);const snapshot=db.prepare('SELECT snapshotJson FROM asset_library_versions WHERE id=?').get(old.id).snapshotJson;
 db.prepare('UPDATE asset_library_versions SET snapshotJson=? WHERE id=?').run(snapshot.replace('"name":"a"','"name":"tampered"'),old.id);
 await assert.rejects(store.assetVersions('alice','b'),{statusCode:409});db.prepare('UPDATE asset_library_versions SET snapshotJson=? WHERE id=?').run(snapshot,old.id);db.close();
 // Actual prior reader loads the additive database without knowing or rewriting version tables.
 const previous=execFileSync('git',['show','4d40db9e021dbeb1d3d8d1f95b57f0bad6232c34:asset-library-store.js'],{encoding:'utf8'});
 const legacyPath=path.join(dir,'previous-asset-store.mjs'),base=new URL('../',import.meta.url);
 await writeFile(legacyPath,previous.replaceAll('"./media-protection-state.js"',JSON.stringify(new URL('media-protection-state.js',base).href)).replaceAll('"./sqlite.js"',JSON.stringify(new URL('sqlite.js',base).href)));
 const oldModule=await import(pathToFileURL(legacyPath).href),legacy=oldModule.createAssetLibraryStore({dbPath});await legacy.init();
 try{assert.equal((await legacy.findAssetById('alice','b')).sha256,family.versions[0].asset.sha256);assert.ok((await legacy.listAssets('alice',{projectId:'alicep'})).total>=3);}finally{legacy.close();}
 assert.equal((await store.assetVersions('alice','b')).revision,1);
});

test('verified source sealing and version creation share one rollback boundary',async t=>{
 const {store}=await fixture(t),actor={actor:'alice'};
 const hashes=[];
 for(const id of ['a','b']){const existing=await store.findAssetById('alice',id);hashes.push(existing.sha256);await store.updateAsset('alice',id,{sha256:''});}
 const sources=await Promise.all(['a','b'].map(id=>store.findAssetById('alice',id)));
 const proofs=sources.map((source,i)=>({...source,verifiedSha256:hashes[i]}));
 await assert.rejects(store.mutateAssetVersion('alice','a',command('append',1,{targetAssetId:'b'}),{...actor,verifiedSources:proofs}),{statusCode:409});
 await assert.rejects(store.mutateAssetVersion('alice','a',command('append',0,{targetAssetId:'b'}),{...actor,verifiedSources:[proofs[0],{...proofs[1],cosObject:'local/raced.png'}]}),{statusCode:409});
 assert.equal((await store.findAssetById('alice','a')).sha256,'');assert.equal((await store.findAssetById('alice','b')).sha256,'');assert.equal((await store.assetVersions('alice','a')).revision,0);
 const linked=await store.mutateAssetVersion('alice','a',command('append',0,{targetAssetId:'b'}),{...actor,verifiedSources:proofs});assert.equal(linked.versions.length,2);
 assert.deepEqual(linked.versions.map(v=>v.asset.sha256).sort(),hashes.sort());
 await store.createGroup({id:'version-folder',owner:'alice',projectId:'alicep',kind:'other',name:'版本文件夹'});await store.updateAsset('alice','b',{groupId:'version-folder',categoryId:'version-folder'});
 await assert.rejects(store.updateGroup('alice','version-folder',{projectId:'aliceq'}),{statusCode:409});
 assert.equal((await store.findAssetById('alice','b')).projectId,'alicep');assert.equal((await store.listProjects('alice')).find(p=>p.id==='alicep').assetCount,3);
 const old=linked.versions.find(v=>v.asset.id==='a');await store.mutateAssetVersion('alice','b',command('select',1,{versionId:old.id}),actor);
 const repeated=await store.assetVersionOperation('alice','a',{action:'append',targetAssetId:'b',expectedRevision:0,operationId:linked.operationReceipt.operationId},actor);
 assert.equal(repeated.revision,2);assert.equal(repeated.operationReceipt.revision,1);assert.equal(repeated.versions.length,2);
});

test('append and rollback retain the current folder and category instead of losing the logical asset',async t=>{
 const {store}=await fixture(t),actor={actor:'alice'};
 for(const id of ['scene-a','scene-b'])await store.createGroup({id,owner:'alice',projectId:'alicep',name:id,kind:'scene'});
 await store.updateAsset('alice','a',{kind:'scene',groupId:'scene-a',categoryId:'scene-a'});
 const linked=await store.mutateAssetVersion('alice','a',command('append',0,{targetAssetId:'b'}),actor);
 assert.equal((await store.findAssetById('alice','b')).groupId,'scene-a');assert.equal((await store.findAssetById('alice','b')).kind,'scene');
 assert.equal((await store.listAssets('alice',{projectId:'alicep',groupId:'scene-a',kind:'scene'})).total,1);
 await store.updateAsset('alice','b',{groupId:'scene-b',categoryId:'scene-b'});
 await store.mutateAssetVersion('alice','a',command('select',1,{versionId:linked.versions.find(v=>v.asset.id==='a').id}),actor);
 assert.equal((await store.findAssetById('alice','a')).groupId,'scene-b');assert.equal((await store.listAssets('alice',{groupId:'scene-b',kind:'scene'})).total,1);
 assert.equal((await store.listAssets('alice',{groupId:'scene-a',kind:'scene'})).total,0);
});

test('real authenticated HTTP versions preserve selected references across rollback and revoke all historic media',async t=>{
 const f=await startTeamFixture();t.after(()=>f.close());
 const api=async(user,method,url,body,status=200,headers)=>{const r=await f.api(user,method,url,body,headers);assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
 let {team}=await api('team-owner','POST','/api/teams',{name:'素材版本验收',seatLimit:3,projectLimit:1,operationId:'version-team'},201);
 for(const [username,role]of [['team-editor','editor'],['team-viewer','viewer']])({team}=await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'member.add',username,role,expectedRevision:team.revision,operationId:'add-'+username}));
 const {project}=await api('team-owner','POST','/api/mandrama/projects',{teamId:team.id,expectedTeamRevision:team.revision,operationId:'version-project',title:'素材版本项目',canvasMode:'free'},201),headers={'x-hmm-project-id':project.id};
 const assets=[];
 for(const index of [1,2]){
  const png=Buffer.concat([teamFixturePng,Buffer.from('synthetic-version-'+index)]),upload=await api('team-editor','POST','/api/asset-library/uploads',{name:'synthetic-v'+index+'.png',bytes:png.length,mime:'image/png',mediaType:'image',projectId:project.id,operationId:'version-upload-'+index,idempotencyKey:'version-upload-'+index},201,headers);
  const put=await fetch(f.base+(upload.upload.uploadUrl||upload.upload.url),{method:'PUT',headers:{Cookie:f.cookies.get('team-editor'),'content-type':'image/png'},body:png});assert.equal(put.status,200,await put.text());
  const done=await api('team-editor','POST','/api/asset-library/uploads/complete',{id:upload.session.id,kind:'other'},201,headers);assets.push(done.asset||done.assets[0]);
 }
 const root='/api/asset-library/versions?id='+assets[0].id;
 const linked=await api('team-editor','POST',root,command('append',0,{targetAssetId:assets[1].id}),200,headers),history=linked.history;
 for(const version of history.versions)assets[assets.findIndex(a=>a.id===version.asset.id)]=version.asset;
 assert.equal(history.versions.length,2);assert.equal(history.revision,1);
 const selection=await api('team-viewer','POST','/api/asset-library/selection',{context:'image-studio',ids:[assets[0].id]},200,headers);assert.equal(selection.assets[0].sha256,assets[0].sha256);assert.ok(selection.assets[0].assetVersionId);
 assert.equal((await api('team-viewer','GET','/api/asset-library?projectId='+project.id,undefined,200,headers)).total,1);
 const before=await fetch(f.base+history.versions[1].asset.originalUrl,{headers:{Cookie:f.cookies.get('team-viewer')}});assert.equal(before.status,200);assert.equal(createHash('sha256').update(Buffer.from(await before.arrayBuffer())).digest('hex'),assets[0].sha256);
 await api('team-viewer','POST',root,command('select',1,{versionId:history.versions[1].id}),403,headers);
 await api('team-outsider','GET',root,undefined,404,headers);
 await api('team-editor','POST',root,command('select',1,{versionId:history.versions[1].id}),200,headers);
 assert.equal((await api('team-viewer','GET',root,undefined,200,headers)).history.currentVersionId,history.versions[1].id);
 assert.equal((await api('team-viewer','POST','/api/asset-library/selection',{context:'image-studio',ids:[assets[1].id]},200,headers)).assets[0].sha256,assets[1].sha256);
 ({team}=await api('team-owner','GET','/api/teams/'+team.id));await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'member.remove',username:'team-viewer',expectedRevision:team.revision,operationId:'revoke-version-viewer'});
 await api('team-viewer','GET',root,undefined,404,headers);
 assert.equal((await fetch(f.base+history.versions[1].asset.originalUrl,{headers:{Cookie:f.cookies.get('team-viewer')}})).status,404);
});
