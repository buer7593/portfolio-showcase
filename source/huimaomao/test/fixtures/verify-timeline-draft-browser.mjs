import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {startTeamFixture} from './team-workspace-server.mjs';

const f=await startTeamFixture({videoFixture:true}),out=path.resolve(import.meta.dirname,'../../output/playwright');
await mkdir(out,{recursive:true});let browser,page;
const errors=[],external=[],writes=[],network=[];
try{
 const api=async(method,url,body,status=200)=>{const r=await f.api('team-editor',method,url,body);assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
 let r=await f.api('team-editor','POST','/api/mandrama/projects',{title:'时间线未保存草稿验收',canvasMode:'free'});assert.equal(r.status,201);let project=r.data.project;
 const root='/api/mandrama/projects/'+project.id;
 project=(await api('POST',root+'/canvas-workflows',{key:'storyboard',instanceId:'timeline-draft-story',content:'窗外的雨渐渐停下\n角色推开窗户',expectedRevision:project.revision})).project;
 const episodeId=project.episodes[0].id;assert.ok(project.episodes[0].shots.length>=2);
 const ep=root+'/episodes/'+episodeId,shotId=project.episodes[0].shots[0].id;
 assert.equal((await api('GET',root+'/video/capabilities')).fixture,true,'test video must come from explicit local fixture');
 const estimate=await api('POST',ep+'/video/estimate',{expectedRevision:project.revision,shotIds:[shotId],prompt:'Explicit local video fixture for trim controls only.',duration:5});project=estimate.project;
 const confirmed=await api('POST',ep+'/video/confirm',{expectedRevision:project.revision,estimateId:estimate.estimate.id,estimateSha256:estimate.estimate.sha256});project=confirmed.project;
 const submitted=await api('POST',ep+'/shots/'+shotId+'/video',{expectedRevision:project.revision,confirmationId:confirmed.confirmation.id},202);project=submitted.project;
 const candidateId=submitted.candidate.id;
 project=(await api('POST',ep+'/shots/'+shotId+'/candidates/'+candidateId+'/select',{expectedRevision:project.revision})).project;
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.setExtraHTTPHeaders({Cookie:f.cookies.get('team-editor')});page=await context.newPage();
 page.on('pageerror',e=>errors.push(e.message));page.on('request',request=>{if(request.method()==='PUT'&&new URL(request.url()).pathname===root+'/timeline')writes.push(request.postDataJSON());});
 page.on('response',r=>{if(new URL(r.url()).pathname.startsWith(root))network.push({path:new URL(r.url()).pathname,status:r.status()});});
 await page.route('**/*',route=>{if(new URL(route.request().url()).origin!==f.base){external.push(new URL(route.request().url()).origin);return route.abort();}return route.continue();});
 await page.goto(f.base+'/?view=mandramaView&projectId='+project.id);
 await page.getByRole('button',{name:'镜头与成片',exact:true}).click();
 const dialog=page.locator('.mw-video-production'),duration=dialog.locator('.mw-timeline-row').first().locator('input[type="number"]').first();
 async function refresh(){
  const refreshed=page.waitForResponse(r=>new URL(r.url()).pathname===root+'/episodes/'+episodeId+'/delivery/status',{timeout:10000});
  await dialog.getByRole('button',{name:'刷新任务状态',exact:true}).click();
  const response=await refreshed;assert.equal(response.status(),200);assert.equal((await response.json()).project.revision,project.revision);
  await page.waitForFunction(()=>!document.querySelector('.mw-video-config button')?.disabled);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 }
 const save=dialog.getByRole('button',{name:'保存时间线',exact:true});
 async function saveTimeline(status=200){
  const saved=page.waitForResponse(r=>new URL(r.url()).pathname===root+'/timeline'&&r.request().method()==='PUT');await save.click();
  const response=await saved;assert.equal(response.status(),status);const body=await response.json();if(body.project)project=body.project;
  await page.waitForFunction(()=>!document.querySelector('.mw-video-config button')?.disabled);return body;
 }
 const inPoint=dialog.getByLabel('镜头 1 入点',{exact:true}),outPoint=dialog.getByLabel('镜头 1 出点',{exact:true});
 await inPoint.fill('1.2');await outPoint.fill('4.5');
 project=(await api('PATCH',root,{expectedRevision:project.revision,title:'裁切草稿保留'})).project;await refresh();
 assert.equal(await inPoint.inputValue(),'1.2');assert.equal(await outPoint.inputValue(),'4.5');
 await saveTimeline();assert.deepEqual(project.episodes[0].shots[0].timelineTrim,{candidateId,inSeconds:1.2,outSeconds:4.5});assert.equal(project.episodes[0].dynamic.candidates.length,1);
 await dialog.getByRole('button',{name:'清除裁切',exact:true}).click();await saveTimeline();
 await duration.fill('7');project=(await api('PATCH',root,{expectedRevision:project.revision,title:'仅更新项目名，不修改时间线'})).project;
 await refresh();assert.equal(await duration.inputValue(),'7','background project revision must not erase an unsaved timeline edit');
 await saveTimeline();assert.equal(project.episodes[0].shots[0].durationSeconds,7);assert.equal(writes.at(-1).expectedRevision,project.revision-1);
 // Remote timeline writes must not be silently overwritten using the newest
 // background project revision while a local draft belongs to an older edit.
 await duration.fill('9');
 project=(await api('PUT',root+'/timeline',{episodeId,expectedRevision:project.revision,clips:project.episodes[0].shots.map((s,i)=>({shotId:s.id,durationSeconds:i?Number(s.durationSeconds):8}))})).project;
 const countBeforeConflict=writes.length;await refresh();
 const warning=dialog.getByRole('alert');await warning.waitFor();assert.equal(await duration.inputValue(),'9');assert.equal(await save.isDisabled(),true);assert.equal(writes.length,countBeforeConflict);
 await page.evaluate(()=>window.HmmI18n.setLocale('en-US'));await warning.getByText('The remote timeline changed. Your local edits are preserved. Load the latest timeline before editing again.',{exact:false}).waitFor();assert.equal(await duration.inputValue(),'9');
 for(const width of [1440,390]){await page.setViewportSize({width,height:width===1440?1000:844});await warning.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,`timeline-draft-conflict-${width}.png`)});assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true);}
 await page.setViewportSize({width:1440,height:1000});await page.evaluate(()=>window.HmmI18n.setLocale('zh-CN'));
 await dialog.getByRole('button',{name:'放弃本地修改并载入最新时间线',exact:true}).click();assert.equal(await duration.inputValue(),'8');assert.equal(await warning.count(),0);assert.equal(await save.isEnabled(),true);
 project=(await api('PUT',root+'/timeline',{episodeId,expectedRevision:project.revision,clips:project.episodes[0].shots.map((s,i)=>({shotId:s.id,durationSeconds:i?Number(s.durationSeconds):9}))})).project;
 await refresh();assert.equal(await duration.inputValue(),'9','clean editor follows remote changes');
 await duration.fill('11');project=(await api('PATCH',root,{expectedRevision:project.revision,title:'并发修订阻止陈旧保存'})).project;
 await saveTimeline(409);assert.equal(await duration.inputValue(),'11');assert.equal((await api('GET',root)).project.episodes[0].shots[0].durationSeconds,9);
 await refresh();assert.equal(await duration.inputValue(),'11');await saveTimeline();assert.equal(project.episodes[0].shots[0].durationSeconds,11);
 const firstId=project.episodes[0].shots[0].id;await dialog.locator('.mw-timeline-row').first().getByRole('button',{name:'下移',exact:true}).click();
 project=(await api('PATCH',root,{expectedRevision:project.revision,title:'顺序草稿保留'})).project;await refresh();assert.equal(await dialog.getByLabel('镜头 2 时长',{exact:true}).inputValue(),'11');await saveTimeline();assert.equal(project.episodes[0].shots[1].id,firstId);
 await page.reload();await page.getByRole('button',{name:'镜头与成片',exact:true}).click();await dialog.getByLabel('镜头 2 时长',{exact:true}).waitFor();assert.equal(await dialog.getByLabel('镜头 2 时长',{exact:true}).inputValue(),'11');
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 const report={ok:true,scope:'actual shipping project page, authenticated isolated HTTP and SQLite; one explicitly local FFmpeg video, no real provider requests',checks:['reproduced old revision-driven loss of unsaved duration','unsaved source in/out points survive unrelated project revision','trim save preserves original candidate','unsaved duration survives unrelated project revision readback','save binds observed revision and persists canonical timeline','remote timeline edit preserves local draft and disables overwrite','conflict shown in English without losing draft','1440 and 390 conflict UI fits','explicit discard loads latest remote timeline','clean editor follows remote timeline','stale save returns 409 without replacing canonical timeline or local draft','refresh after stale save preserves draft and allows retry','unsaved reorder survives unrelated project revision','saved order and duration survive page reload'],timelinePutRequests:writes.length,localFixtureVideoSubmissions:1,providerGenerationRequests:0,paidCalls:0};
 await writeFile(path.join(out,'timeline-draft-report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
}catch(error){if(page){await writeFile(path.join(out,'timeline-draft-failure.json'),JSON.stringify({error:error.message,errors,external,writes,network,text:await page.locator('body').innerText()},null,2)+'\n');await page.screenshot({path:path.join(out,'timeline-draft-failure.png')});}throw error;}
finally{await browser?.close();await f.close();}
