import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {createFeatureAssetHost,assertFeatureMediaUrl,sniffFeatureMedia} from '../main-site-feature-assets.js';
import {createAssetLibraryStore} from '../asset-library-store.js';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const run={id:'run',actor:'alice',featureId:'F',featureName:'功能',projectOwner:'alice',projectId:'P',inputs:{n:1},capability:{model:'model',operation:'image_generation'},result:{urls:['https://fixture.example/result.png']}};
test('archive persists verified bytes and correct project; retry after storage failure uses original bytes, never expires upstream or duplicates assets',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'feature-asset-')),store=createAssetLibraryStore({dbPath:path.join(dir,'app.db')});await store.init();t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});await store.createProject({id:'P',owner:'alice',name:'项目'});
 let downloads=0,failUpload=true;
 const host=createFeatureAssetHost({assets:store,authorize:async r=>{assert.equal(r.projectOwner,'alice');},ensureProject:async()=>{},download:async()=>{downloads++;if(downloads>1)throw Error('URL expired');return {buffer:png,mime:'image/png'};},inspect:async()=>({width:1,height:1}),writeFileAtomically:async(dir,name,bytes)=>{try{await writeFile(path.join(dir,name),bytes,{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}},uploadDir:path.join(dir,'files'),storage:{enabled:true,uploadFile:async()=>{if(failUpload)throw Error('storage offline');return {key:'persisted'};},objectMetadata:async()=>({contentLength:png.length,key:'persisted'})}});
 await assert.rejects(host(run),/offline/);failUpload=false;const a=await host(run);assert.equal(downloads,1);assert.equal(a.assets.length,1);assert.equal(a.assets[0].projectId,'P');const b=await host(run);assert.equal(downloads,1);assert.equal(a.assets[0].id,b.assets[0].id);assert.equal((await store.findAssetById('alice',a.assets[0].id)).sha256,a.assets[0].sha256);
 await assert.rejects(host({...run,projectOwner:'bob'}));
});
test('unsafe URLs, MIME spoofing, invalid media and count mismatches are rejected; transcript is a project text artifact',async t=>{
 for(const u of ['http://public.example/a','https://127.0.0.1/a','https://[::1]/a','https://localhost/a','https://u:p@public.example/a','https://public.example:9000/a'])assert.throws(()=>assertFeatureMediaUrl(u));
 assert.throws(()=>sniffFeatureMedia(Buffer.from('<html>fake</html>'),'image'));assert.throws(()=>sniffFeatureMedia(png,'audio'));
 let downloads=0;const dir=await mkdtemp(path.join(os.tmpdir(),'feature-asset-safety-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const host=createFeatureAssetHost({assets:{},authorize:async()=>{},ensureProject:async()=>{},download:async()=>{downloads++;return {buffer:png,mime:'text/html'};},inspect:async()=>({width:1,height:1}),uploadDir:dir});
 await assert.rejects(host({...run,result:{urls:['https://127.0.0.1/a']}}));assert.equal(downloads,0);
 await assert.rejects(host(run),/MIME/);await assert.rejects(host({...run,inputs:{n:2}}),/数量/);
 const text=await host({...run,capability:{operation:'speech_recognition'},result:{text:'真正属于项目的转写文本'}});assert.equal(text.textArtifact.kind,'transcript');assert.equal(text.textArtifact.projectId,'P');assert.equal(text.assets.length,0);
});
