import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {startTeamFixture} from './team-workspace-server.mjs';
const f=await startTeamFixture({videoFixture:true}),out=path.resolve(import.meta.dirname,'../../output/playwright');await mkdir(out,{recursive:true});
let browser,page;const errors=[],external=[],estimates=[],submits=[];
try{
 let r=await f.api('team-editor','POST','/api/mandrama/projects',{title:'画布分镜到候选·本地夹具',canvasMode:'free',entryIntent:'assets'});assert.equal(r.status,201);let project=r.data.project;
 const root='/api/mandrama/projects/'+project.id;
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
 const cookie=f.cookies.get('team-editor'),separator=cookie.indexOf('=');await context.addCookies([{name:cookie.slice(0,separator),value:cookie.slice(separator+1),url:f.base,httpOnly:true,sameSite:'Lax'}]);page=await context.newPage();
 page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{const url=new URL(request.url());if(url.pathname.endsWith('/video/estimate'))estimates.push(request.postDataJSON());if(request.method()==='POST'&&/\/shots\/[^/]+\/video$/.test(url.pathname))submits.push(request.postDataJSON());});
 await page.route('**/*',route=>{if(new URL(route.request().url()).origin!==f.base){external.push(new URL(route.request().url()).origin);return route.abort();}return route.continue();});
 await page.goto(f.base+'/?view=mandramaView&projectId='+project.id);
 await page.locator('.mw-workflow-starters').getByRole('button',{name:'分镜制作',exact:true}).click();
 await page.locator('.react-flow__node').filter({hasText:'分镜工作流'}).click();
 const editor=page.getByRole('dialog',{name:'分镜制作',exact:true}),lines=['雨停后，角色推开窗户','阳光照亮湿润的窗台','角色望向远方，微微一笑'];await editor.getByLabel('镜头描述',{exact:true}).fill(lines.join('\n'));
 const saved=page.waitForResponse(r=>new URL(r.url()).pathname===root+'/canvas-workflows'&&r.request().method()==='POST');await editor.getByRole('button',{name:'保存分镜',exact:true}).click();
 r=await saved;assert.equal(r.status(),200);project=(await r.json()).project;assert.equal(project.episodes[0].shots.length,3);assert.equal(project.episodes[0].shots[0].motionPrompt,'');assert.equal(project.episodes[0].shots[0].purpose,lines[0]);
 await editor.getByRole('button',{name:'关闭工作流',exact:true}).click();await page.getByRole('button',{name:'镜头与成片',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'镜头视频与成片',exact:true});await dialog.getByText('本地验收模式：使用固定响应和测试素材，未调用付费模型。',{exact:true}).waitFor();
 assert.deepEqual(await dialog.locator('.mw-video-shot > p').allTextContents(),lines,'visible prompt must match the original storyboard description');
 await dialog.getByRole('checkbox',{name:'镜头 1 · 5 秒',exact:true}).check();
 const estimated=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/video/estimate'));await dialog.getByRole('button',{name:'估算所选 1 个镜头',exact:true}).click();r=await estimated;assert.equal(r.status(),200);const estimate=(await r.json()).estimate;
 assert.equal(estimate.items[0].request.prompt,lines[0]);assert.equal(estimates[0].prompt,undefined,'bridge must use the canonical shot, not inject an API-only prompt override');assert.equal(submits.length,0,'estimating must not submit');
 for(const width of [1440,390]){await page.setViewportSize({width,height:width===1440?1000:844});await dialog.locator('.mw-video-confirm').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,`storyboard-video-approval-${width}.png`)});assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true);}
 const resultResponse=page.waitForResponse(r=>r.request().method()==='POST'&&/\/shots\/[^/]+\/video$/.test(new URL(r.url()).pathname));await dialog.getByRole('button',{name:'确认费用并生成',exact:true}).click();r=await resultResponse;assert.equal(r.status(),202);const result=await r.json();project=result.project;const candidate=result.candidate;assert.equal(candidate.status,'succeeded');assert.equal(submits.length,1);
 const video=dialog.locator('.mw-video-candidate video');await video.waitFor();await video.evaluate(el=>el.load());await page.waitForFunction(()=>document.querySelector('.mw-video-candidate video')?.readyState>=1);assert.ok(await video.evaluate(el=>Number.isFinite(el.duration)&&el.duration>=4.9));
 const media=await context.request.get(f.base+candidate.outputUrl);assert.equal(media.status(),200);assert.ok((await media.body()).length>1000);
 const contextBefore=(await f.api('team-editor','GET',root+'/context')).data.project;assert.equal(contextBefore.episodes[0].shots[0].purpose,lines[0]);assert.equal(contextBefore.episodes[0].shots[0].motionPrompt,'');assert.equal(contextBefore.episodes[0].dynamic.candidates.length,1);assert.equal(contextBefore.episodes[0].dynamic.candidates[0].shotId,project.episodes[0].shots[0].id);
 await page.reload();await page.getByRole('button',{name:'镜头与成片',exact:true}).click();await dialog.locator('.mw-video-candidate video').waitFor();assert.equal(submits.length,1);assert.equal(await dialog.locator('.mw-video-shot > p').first().innerText(),lines[0]);
 for(const number of [2,3])await dialog.getByRole('checkbox',{name:`镜头 ${number} · 5 秒`,exact:true}).check();
 const batchEstimate=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/video/estimate'));await dialog.getByRole('button',{name:'估算所选 2 个镜头',exact:true}).click();r=await batchEstimate;assert.equal(r.status(),200);assert.deepEqual((await r.json()).estimate.items.map(i=>i.request.prompt),lines.slice(1));
 const shot3=project.episodes[0].shots[2],batchDone=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/shots/'+shot3.id+'/video'));await dialog.getByRole('button',{name:'确认费用并生成',exact:true}).click();r=await batchDone;assert.equal(r.status(),202);project=(await r.json()).project;assert.equal(submits.length,3);assert.equal(project.episodes[0].dynamic.candidates.length,3);
 for(let index=0;index<3;index++){
  const selected=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/select'));
  await dialog.locator('.mw-video-shot').nth(index).getByRole('button',{name:'选为定稿',exact:true}).click();r=await selected;assert.equal(r.status(),200);project=(await r.json()).project;
 }
 const rendered=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/delivery/render'));await dialog.getByRole('button',{name:'生成 MP4 成片',exact:true}).click();r=await rendered;assert.equal(r.status(),202);
 let delivery;
 for(let index=0;index<100;index++){
  const result=await f.api('team-editor','GET',root+'/episodes/'+project.episodes[0].id+'/delivery/status');assert.equal(result.status,200);
  if(result.data.status==='succeeded'){delivery=result.data.delivery;break;}assert.notEqual(result.data.status,'failed');await new Promise(resolve=>setTimeout(resolve,100));
 }
 assert.ok(delivery,'local MP4 composition must finish');assert.ok(Math.abs(delivery.durationSeconds-15)<0.2);
 const refreshed=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/delivery/status'));await dialog.getByRole('button',{name:'刷新任务状态',exact:true}).click();await refreshed;
 const finalVideo=dialog.locator('.mw-video-export video');await finalVideo.waitFor();await finalVideo.evaluate(el=>el.load());await page.waitForFunction(()=>document.querySelector('.mw-video-export video')?.readyState>=1);assert.ok(await finalVideo.evaluate(el=>el.duration>14.8));
 const downloadResponse=await context.request.get(f.base+delivery.downloadUrl);assert.equal(downloadResponse.status(),200);assert.match(downloadResponse.headers()['content-type'],/video\/mp4/);
 const download=page.waitForEvent('download');await dialog.getByRole('link',{name:'下载 MP4 成片',exact:true}).click();await(await download).saveAs(path.join(out,'storyboard-video-fixture.mp4'));
 const shot2=project.episodes[0].shots[1],ep=root+'/episodes/'+project.episodes[0].id;
 let current=(await f.api('team-editor','GET',root)).data.project;
 r=await f.api('team-editor','PATCH',ep+'/shots/'+shot2.id,{expectedRevision:current.revision,motionPrompt:'镜头缓缓推近窗台'});assert.equal(r.status,200);current=r.data.project;
 await page.reload();await page.getByRole('button',{name:'镜头与成片',exact:true}).click();await dialog.getByText('镜头缓缓推近窗台',{exact:true}).waitFor();await dialog.getByRole('checkbox',{name:'镜头 2 · 5 秒',exact:true}).check();
 const secondEstimate=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/video/estimate'));await dialog.getByRole('button',{name:'估算所选 1 个镜头',exact:true}).click();r=await secondEstimate;assert.equal(r.status(),200);assert.equal((await r.json()).estimate.items[0].request.prompt,'镜头缓缓推近窗台');assert.equal(submits.length,3);
 current=(await f.api('team-editor','GET',root)).data.project;
 r=await f.api('team-editor','PATCH',ep+'/shots/'+shot2.id,{expectedRevision:current.revision,motionPrompt:'',videoPrompt:'',purpose:''});assert.equal(r.status,200);
 await page.reload();await page.getByRole('button',{name:'镜头与成片',exact:true}).click();await dialog.getByRole('checkbox',{name:'镜头 2 · 5 秒',exact:true}).check();const beforeMissing=estimates.length;
 await dialog.getByText('所选镜头缺少视频描述，请先补充分镜内容。',{exact:true}).waitFor();assert.equal(await dialog.getByRole('button',{name:'估算所选 1 个镜头',exact:true}).isDisabled(),true);assert.equal(estimates.length,beforeMissing);
 const finalEpisode=(await f.api('team-editor','GET',root+'/context')).data.project.episodes[0],preserved=finalEpisode.dynamic.candidates;assert.equal(preserved.length,3);assert.equal(preserved[0].id,candidate.id);assert.equal(preserved[0].staleAt,undefined);assert.ok(finalEpisode.deliveryHistory.some(d=>d.id===delivery.id));
 assert.equal((await f.api('team-outsider','GET',root+'/context')).status,404);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 const report={ok:true,scope:'blank native project fixture, real page adds and saves storyboard, canonical prompt estimates, explicit local fee confirmation, three FFmpeg candidates and MP4 export; not real AI or production browser',checks:['canvas workflow added on actual blank page','storyboard descriptions saved through UI to canonical project','no fabricated motion prompt stored','production panel shows original descriptions','estimate uses canonical prompt without request override','no submission before explicit fee confirmation','1440 and 390 approval UI fits','explicit local FFmpeg candidate submission','candidate metadata and authenticated media bytes are playable','source descriptions and other shots preserved','refresh restores candidate without resubmission','remaining two descriptions are estimated and confirmed as one local batch','three candidates selected through actual UI','15 second MP4 rendered and playable in actual browser','actual MP4 download succeeds','explicit motion prompt takes precedence in UI and estimate','empty shot description disables estimate before HTTP','editing another shot preserves first candidate and historical MP4','other account cannot read source project','no browser errors or external requests'],localFixtureVideoSubmissions:3,localDeliveryDurationSeconds:delivery.durationSeconds,localDeliveryDimensions:[delivery.width,delivery.height],providerGenerationRequests:0,paidCalls:0,budgetSpentCny:0};await writeFile(path.join(out,'storyboard-video-report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
}catch(error){if(page){await writeFile(path.join(out,'storyboard-video-failure.json'),JSON.stringify({error:error.message,errors,external,estimates,submits,text:await page.locator('body').innerText()},null,2)+'\n');await page.screenshot({path:path.join(out,'storyboard-video-failure.png')});}throw error;}
finally{await browser?.close();await f.close();}
