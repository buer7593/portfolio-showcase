import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createMandramaStore} from '../mandrama-store.js';
import {applyCanvasStoryWorkflow} from '../src/mandrama-canvas/workflow-project.js';
import {createMandramaVideoWorkflow,videoPromptForShot} from '../src/mandrama/video-workflow.js';

test('video prompt uses explicit motion first and otherwise the existing storyboard description with shot directions',()=>{
 assert.equal(videoPromptForShot({motionPrompt:'  动态描述  ',videoPrompt:'兼容描述',action:'动作',purpose:'分镜'}),'动态描述');
 assert.equal(videoPromptForShot({motionPrompt:' ',videoPrompt:'兼容描述',purpose:'分镜'}),'兼容描述');
 assert.equal(videoPromptForShot({action:'转身',purpose:'镜头目的',framing:'近景',camera:'推进',dialogue:'你好'}),'转身；近景；推进；你好');
 assert.equal(videoPromptForShot({purpose:'角色推开窗户',framing:'全景',camera:'固定'}),'角色推开窗户；全景；固定');
 assert.equal(videoPromptForShot({purpose:' \n ',motionPrompt:' '}),'');
});

test('canonical canvas storyboard can be estimated without a fabricated prompt and keeps source, account quote and approval boundaries',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'hmm-storyboard-prompt-')),store=createMandramaStore({dbPath:path.join(dir,'app.db')});await store.init();
 t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});
 let project=await store.create('owner',{title:'分镜描述桥接',canvasMode:'free'});
 const content='角色推开窗户\n雨水沿屋檐滑落';
 project=await store.save(applyCanvasStoryWorkflow(project,{key:'storyboard',instanceId:'storyboard-prompt-test',content}),{expectedRevision:project.revision});
 const ep=project.episodes[0],original=structuredClone(ep.shots),seen=[];let posts=0;
 const video={prepare:async(_owner,input)=>({...input,provider:'local-fixture',connectionId:'fixture',model:'fixture-video',providerRevision:1}),validate:async(_owner,input)=>seen.push(structuredClone(input)),submit:async()=>{posts++;},get:async()=>null};
 const workflow=createMandramaVideoWorkflow({store,video,prices:{'fixture-video':0.1},references:async()=>[]});
 const input={expectedRevision:project.revision,shotIds:ep.shots.map(s=>s.id)};
 const result=await workflow.estimate('owner',project.id,ep.id,input);
 assert.deepEqual(result.estimate.items.map(i=>i.request.prompt),content.split('\n'));assert.equal(result.estimate.items.length,2);
 assert.deepEqual(result.project.episodes[0].shots,original);assert.equal(result.project.episodes[0].script.content,content);
 assert.equal(result.project.episodes[0].dynamic.confirmations.length,0);assert.equal(posts,0);
 await assert.rejects(workflow.estimate('owner',project.id,ep.id,{...input,expectedRevision:result.project.revision,prompt:''}),{statusCode:422});
 const before=await store.findById('owner',project.id);
 const real={...video,prepare:async(_owner,input)=>({...input,provider:'model-relay',providerId:'apimart',connectionId:'fixture',model:'fixture-video',providerRevision:1})};
 await assert.rejects(createMandramaVideoWorkflow({store,video:real,references:async()=>[]}).estimate('owner',project.id,ep.id,{...input,expectedRevision:before.revision}),{statusCode:503});
 assert.deepEqual(await store.findById('owner',project.id),before);assert.equal(posts,0,'valid prompt cannot bypass an unverified real account quote');
});
