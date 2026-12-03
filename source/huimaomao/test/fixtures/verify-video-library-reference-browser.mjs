import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {createHash} from 'node:crypto';
import {startTeamFixture} from './team-workspace-server.mjs';
const out=path.resolve(import.meta.dirname,'../../output/video-reference-browser');await mkdir(out,{recursive:true});
const f=await startTeamFixture(),checks=[],importChecks=[],errors=[],blocked=[];let browser,page;
const check=(v,k)=>{assert.ok(v,k);checks.push(k);};
const checkImport=(v,k)=>{check(v,k);importChecks.push(k);};
try{
 const api=async(method,url,body,status=200)=>{const r=await f.api('team-editor',method,url,body);assert.equal(r.status,status,String(r.data.error?.message||r.data.error||''));return r.data;};
 let {project}=await api('POST','/api/mandrama/projects',{title:'已有视频引用与精剪',canvasMode:'free'},201);const root='/api/mandrama/projects/'+project.id;
 project=(await api('POST',root+'/canvas-workflows',{key:'storyboard',instanceId:'library-reference-browser',content:'镜头一\n镜头二',expectedRevision:project.revision})).project;
 const episodeId=project.episodes[0].id,ep=root+'/episodes/'+episodeId;
 const file=path.join(f.directory,'explicit-local-video.mp4');await promisify(execFile)('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=navy:s=320x180:r=12:d=5','-c:v','libx264','-pix_fmt','yuv420p',file],{windowsHide:true,timeout:30000});const buffer=await readFile(file);
 await writeFile(path.join(out,'import-source.mp4'),buffer);
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.setExtraHTTPHeaders({Cookie:f.cookies.get('team-editor')});page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const r=route.request(),u=new URL(r.url());if(u.origin!==f.base||r.method()==='POST'&&(/\/shots\/[^/]+\/video$|\/video\/(confirm|estimate)$|\/images\/(submit|confirm)|\/agent\/conversations\/[^/]+\/messages$/.test(u.pathname))){blocked.push(u.pathname);return route.abort();}return route.continue();});
 await page.goto(f.base+'/?view=assetLibraryView&assetProjectId='+project.id);
 await page.locator('#assetLibraryUploadInput').waitFor({state:'attached'});await page.locator('#assetLibraryNewFolderButton:not([disabled])').waitFor();
 await page.locator('#assetLibraryUploadInput').setInputFiles({name:'source.mp4',mimeType:'video/mp4',buffer});
 await page.getByRole('button',{name:'查看 source.mp4',exact:true}).waitFor();
 let asset;for(let i=0;i<100;i++){asset=(await api('GET','/api/asset-library?projectId='+project.id)).assets.find(a=>a.name==='source.mp4');if(asset?.processingStatus==='ready')break;await page.waitForTimeout(50);}
 checkImport(asset?.processingStatus==='ready'&&asset.projectId===project.id&&asset.sha256===createHash('sha256').update(buffer).digest('hex')&&asset.bytes===buffer.length&&asset.width===320&&asset.height===180&&asset.durationMs===5000,'NATIVE_UPLOAD_PRESERVES_DECODED_METADATA_AND_SOURCE_SHA');
 await page.reload();await page.getByRole('button',{name:'查看 source.mp4',exact:true}).click();
 const libraryViewer=page.locator('.asset-library-media-viewer'),libraryVideo=libraryViewer.locator('video');await libraryVideo.waitFor();
 await libraryVideo.evaluate(v=>{v.muted=true;return v.play();});await page.waitForFunction(()=>document.querySelector('.asset-library-media-viewer video')?.currentTime>.5);await libraryVideo.evaluate(v=>v.pause());checkImport(true,'ASSET_LIBRARY_ORIGINAL_VIDEO_DECODES_AND_PLAYS');
 await libraryVideo.evaluate(v=>{v.currentTime=3;return v.play();});await page.waitForFunction(()=>document.querySelector('.asset-library-media-viewer video')?.currentTime>3.2);await libraryVideo.evaluate(v=>v.pause());checkImport(true,'ASSET_LIBRARY_VIDEO_SEEKS_AND_CONTINUES_PLAYING');
 for(const width of [1440,390]){await page.setViewportSize({width,height:width===390?844:1000});checkImport(await libraryViewer.evaluate(el=>el.scrollWidth<=el.clientWidth),width+':ASSET_LIBRARY_VIDEO_VIEWER_FITS');await page.screenshot({path:path.join(out,'import-preview-'+width+'.png'),fullPage:true});}
 await libraryViewer.getByRole('button',{name:'关闭预览',exact:true}).click();await page.setViewportSize({width:1440,height:1000});
 const audioFile=path.join(f.directory,'source.wav');await promisify(execFile)('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency=440:duration=1','-c:a','pcm_s16le',audioFile],{windowsHide:true,timeout:30000});
 await page.locator('#assetLibraryUploadInput').setInputFiles({name:'source.wav',mimeType:'audio/wav',buffer:await readFile(audioFile)});
 await page.getByRole('button',{name:'查看 source.wav',exact:true}).waitFor();
 for(let i=0;i<100;i++){const audio=(await api('GET','/api/asset-library?projectId='+project.id)).assets.find(a=>a.name==='source.wav');if(audio?.processingStatus==='ready')break;await page.waitForTimeout(50);}
 await page.reload();await page.getByRole('button',{name:'查看 source.wav',exact:true}).click();
 const audio=libraryViewer.locator('audio');await audio.waitFor();await audio.evaluate(a=>a.play());await page.waitForFunction(()=>document.querySelector('.asset-library-media-viewer audio')?.currentTime>.2);await audio.evaluate(a=>a.pause());check(true,'SHARED_AUDIO_ORIGINAL_PREVIEW_REGRESSION');
 await libraryViewer.getByRole('button',{name:'关闭预览',exact:true}).click();
 await page.goto(f.base+'/?view=mandramaView&projectId='+project.id);await page.getByRole('button',{name:'镜头与成片',exact:true}).click();const dialog=page.locator('.mw-video-production');
 const response=async(pathname,method,click)=>{const ready=page.waitForResponse(r=>new URL(r.url()).pathname===pathname&&r.request().method()===method);await click();const r=await ready;check(r.status()===200,'CANONICAL_'+method+'_SUCCEEDED');const result=await r.json();if(result.project)project=result.project;return result;};
 for(let i=0;i<2;i++){
  const shot=project.episodes[0].shots[i],card=dialog.locator('.mw-video-shot').nth(i);
  await card.getByRole('combobox',{name:`镜头 ${i+1} 已有视频素材`,exact:true}).selectOption(asset.id);
  const ref=await response(ep+'/shots/'+shot.id+'/video-reference','POST',()=>card.getByRole('button',{name:'引用已有视频',exact:true}).click());check(!ref.candidate.selected&&ref.candidate.source==='asset-library-reference','REFERENCE_REMAINS_UNSELECTED_AND_NOT_GENERATED');
  checkImport(Boolean(ref.candidate.assetVersionId)&&ref.candidate.assetVersionId===ref.receipt.assetVersionId&&ref.candidate.artifactHash===asset.sha256,'REFERENCE_BINDS_IMMUTABLE_SOURCE_VERSION');
  await response(ep+'/shots/'+shot.id+'/candidates/'+ref.candidate.id+'/select','POST',()=>card.getByRole('button',{name:'选为定稿',exact:true}).click());
 }
 await dialog.locator('.mw-timeline-strip button').first().click();const preview=dialog.locator('.mw-timeline-preview video');await preview.waitFor();await preview.evaluate(v=>v.play());await page.waitForFunction(()=>document.querySelector('.mw-timeline-preview video')?.currentTime>.5);check(true,'SOURCE_VIDEO_DECODES_AND_PLAYS');await preview.evaluate(v=>v.pause());
 await dialog.getByLabel('镜头 1 入点',{exact:true}).fill('1');await dialog.getByLabel('镜头 1 出点',{exact:true}).fill('3.5');
 await preview.evaluate(v=>{v.currentTime=3.4;return v.play();});await page.waitForFunction(()=>{const v=document.querySelector('.mw-timeline-preview video');return v?.paused&&Math.abs(v.currentTime-3.5)<.03;});check(true,'TRIM_PREVIEW_STOPS_AT_SAVED_SOURCE_END');
 await response(root+'/timeline','PUT',()=>dialog.getByRole('button',{name:'保存时间线',exact:true}).click());
 const firstSnapshot=project.episodes[0].timelineHistory.at(-1).id;check(project.episodes[0].shots[0].timelineTrim.inSeconds===1,'SOURCE_TRIM_PERSISTS');
 await dialog.locator('.mw-timeline-row').first().getByRole('button',{name:'下移',exact:true}).click();await response(root+'/timeline','PUT',()=>dialog.getByRole('button',{name:'保存时间线',exact:true}).click());
 check(project.episodes[0].shots[1].timelineTrim.inSeconds===1,'REORDER_PRESERVES_TRIM_BINDING');
 const renderResponse=page.waitForResponse(r=>new URL(r.url()).pathname===ep+'/delivery/render'&&r.request().method()==='POST');await dialog.getByRole('button',{name:'生成 MP4 成片',exact:true}).click();check((await renderResponse).status()===202,'RENDER_ACCEPTED_WITHOUT_GENERATION');
 let status;for(let i=0;i<150;i++){status=await api('GET',ep+'/delivery/status');project=status.project;if(status.status!=='running')break;await page.waitForTimeout(100);}check(status.status==='succeeded'&&Math.abs(status.delivery.durationSeconds-7.5)<.15,'RENDERED_MP4_USES_SAVED_TRIM_AND_ORDER');
 await page.reload();await page.getByRole('button',{name:'镜头与成片',exact:true}).click();await dialog.getByLabel('镜头 2 入点',{exact:true}).waitFor();check(await dialog.getByLabel('镜头 2 入点',{exact:true}).inputValue()==='1','RELOAD_RESTORES_SAVED_ORDER_AND_TRIM');
 const deliveryUrl=status.delivery.videoUrl,deliveryVideo=dialog.locator('video').last();await deliveryVideo.waitFor();check(await deliveryVideo.getAttribute('src')===deliveryUrl,'DELIVERY_PLAYER_USES_PERSISTED_ARTIFACT');await deliveryVideo.evaluate(v=>{v.muted=true;return v.play();});await page.waitForFunction(()=>{const videos=document.querySelectorAll('.mw-video-production video');return videos[videos.length-1]?.currentTime>.5;});await deliveryVideo.evaluate(v=>v.pause());check(true,'RENDERED_DELIVERY_DECODES_AND_PLAYS');
 check((await page.request.get(f.base+deliveryUrl,{headers:{Range:'bytes=0-99'}})).status()===206,'RENDERED_MEDIA_SUPPORTS_RANGE');
 const deliveryResponse=await page.request.get(f.base+deliveryUrl);assert.equal(deliveryResponse.status(),200);const deliveryBytes=await deliveryResponse.body(),deliverySha256=createHash('sha256').update(deliveryBytes).digest('hex');assert.equal(deliverySha256,status.delivery.artifactHash);await writeFile(path.join(out,'delivery.mp4'),deliveryBytes);
 for(const width of [1440,390]){await page.setViewportSize({width,height:width===390?844:1000});await dialog.locator('.mw-video-timeline').scrollIntoViewIfNeeded();check(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),width+':TIMELINE_DIALOG_FITS');await page.screenshot({path:path.join(out,'video-reference-'+width+'.png'),fullPage:true});}
 await page.setViewportSize({width:1440,height:1000});const history=dialog.locator('.mw-video-timeline details');await history.locator('summary').click();
 const entries=[...project.episodes[0].timelineHistory].reverse(),index=entries.findIndex(entry=>entry.id===firstSnapshot);check(index>=0,'ORIGINAL_TIMELINE_HISTORY_RETAINED');await response(root+'/timeline/restore','POST',()=>history.getByRole('button',{name:'恢复',exact:true}).nth(index).click());
 check(project.episodes[0].shots.every(s=>!s.timelineTrim),'HISTORY_RESTORE_REMOVES_TRIM');check((await page.request.get(f.base+deliveryUrl,{headers:{Range:'bytes=0-99'}})).status()===206,'HISTORICAL_DELIVERY_REMAINS_READABLE');
 check(project.videoAttempts.length===0,'NO_SUPPLIER_ATTEMPTS_CREATED');check(errors.length===0,'NO_BROWSER_ERRORS');check(blocked.length===0,'NO_EXTERNAL_MODEL_OR_GENERATION_REQUESTS');
 await writeFile(path.join(out,'report.json'),JSON.stringify({ok:true,checks,importChecks,source:{assetId:asset.id,path:'output/video-reference-browser/import-source.mp4',sha256:asset.sha256,bytes:asset.bytes,width:asset.width,height:asset.height,durationMs:asset.durationMs},delivery:{path:'output/video-reference-browser/delivery.mp4',sha256:deliverySha256,bytes:deliveryBytes.length,width:status.delivery.width,height:status.delivery.height},modelCalls:0,mediaGenerationCalls:0,sourceVideo:'explicit local FFmpeg fixture, not AI output',deliverySeconds:status.delivery.durationSeconds,productionAcceptanceClaimed:false},null,2));console.log(JSON.stringify({ok:true,checks:checks.length,importChecks:importChecks.length,modelCalls:0,mediaGenerationCalls:0}));
}catch(error){await writeFile(path.join(out,'failure.json'),JSON.stringify({error:error.message,checks,errors,blocked},null,2));await page?.screenshot({path:path.join(out,'failure.png'),fullPage:true});throw error;}
finally{await browser?.close();await f.close();}
