import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

// Operates existing authenticated projects and archived clips only. No provider
// estimate/confirmation/submission is part of this verifier.
export async function verifyDeliveryHistoryUI(page,{base,projectId,out,loseRestoreResponse=true,deferRestoreReceipt=false}){
  await mkdir(out,{recursive:true});
  const root='/api/mandrama/projects/'+projectId,checks=[];
  const check=(v,k)=>{assert.ok(v,k);if(!checks.includes(k))checks.push(k);};
  const get=async suffix=>{const r=await page.request.get(base+suffix);assert.equal(r.status(),200);return r.json();};
  const before=(await get(root)).project,episodeId=before.episodes[0].id,ep=root+'/episodes/'+episodeId;
  const initialDelivery=before.episodes[0].delivery;
  check(initialDelivery?.videoUrl&&before.episodes[0].shots.every(s=>before.episodes[0].dynamic.candidates.some(c=>c.shotId===s.id&&c.selected&&c.status==='succeeded')),'EXISTING_REAL_CLIPS_AND_INITIAL_FILM');
  await page.goto(base+'/?view=mandramaView&projectId='+projectId,{waitUntil:'domcontentloaded'});
  const open=async()=>{await page.getByRole('button',{name:'镜头与成片',exact:true}).click();await page.getByRole('dialog',{name:'镜头视频与成片',exact:true}).waitFor();};
  await open();const dialog=page.locator('.mw-video-production[role="dialog"]');
  const response=async(pathname,method,perform,status=200)=>{const waiting=page.waitForResponse(r=>new URL(r.url()).pathname===pathname&&r.request().method()===method);await perform();const r=await waiting;assert.equal(r.status(),status);return r.json();};
  check(await dialog.getByRole('checkbox',{name:'烧录对白字幕',exact:true}).isChecked()===(before.episodes[0].render.request.subtitlesEnabled!==false),'INITIAL_EXPORT_SETTING_MATCHES_CURRENT_FILM');
  const shotCount=before.episodes[0].shots.length;
  await dialog.getByLabel('镜头 1 入点',{exact:true}).fill('.5');await dialog.getByLabel('镜头 1 出点',{exact:true}).fill('2.5');
  const edited=await response(root+'/timeline','PUT',()=>dialog.getByRole('button',{name:'保存时间线',exact:true}).click());
  check(edited.project.episodes[0].shots[0].timelineTrim.inSeconds===.5,'NATIVE_SOURCE_TRIM_SAVED');
  await dialog.locator('.mw-timeline-row').first().getByRole('button',{name:'下移',exact:true}).click();
  const reordered=await response(root+'/timeline','PUT',()=>dialog.getByRole('button',{name:'保存时间线',exact:true}).click());
  const context=(await get(root+'/context')).project,timeline=(await get(root+'/timeline')).timeline;
  check(JSON.stringify(context.episodes[0].shots)===JSON.stringify(reordered.project.episodes[0].shots),'CONVERSATION_SEES_EXACT_EDITED_SHOTS');
  check(timeline.episodes[0].clips[1].trim.inSeconds===.5&&timeline.episodes[0].clips[1].shotId===before.episodes[0].shots[0].id,'TIMELINE_ORDER_AND_TRIM_BIND_SOURCE');
  await dialog.getByRole('checkbox',{name:'烧录对白字幕',exact:true}).uncheck();
  await response(ep+'/delivery/render','POST',()=>dialog.getByRole('button',{name:'生成 MP4 成片',exact:true}).click(),202);
  let status;for(let i=0;i<150;i++){status=await get(ep+'/delivery/status');if(status.status!=='running')break;await page.waitForTimeout(200);}
  check(status.status==='succeeded','NEW_FILM_USES_EXISTING_CLIPS');const editedFilm=status.delivery;
  const expectedDuration=before.episodes[0].shots.reduce((sum,s)=>sum+s.durationSeconds,0)-before.episodes[0].shots[0].durationSeconds+2;
  check(Math.abs(editedFilm.durationSeconds-expectedDuration)<.15,'NEW_FILM_LENGTH_MATCHES_TRIM');
  await page.reload();await open();
  check(await dialog.getByLabel('镜头 2 入点',{exact:true}).inputValue()==='0.5','RELOAD_KEEPS_EDITED_TIMELINE');
  const history=dialog.locator('.mw-delivery-history');await history.locator('summary').click();
  const rows=history.locator(':scope > div');
  const previewButton=rows.filter({has:page.locator('a[href*="'+initialDelivery.id+'"]')}).getByRole('button',{name:'预览此版本',exact:true});
  const originalRow=rows.filter({has:page.locator('a[href*="'+initialDelivery.id+'"]')});
  const beforePreview=(await get(root)).project;
  await previewButton.click();const oldPlayer=dialog.locator('.mw-history-preview video');await oldPlayer.scrollIntoViewIfNeeded();await oldPlayer.evaluate(v=>{v.muted=true;return v.play();});
  await page.waitForFunction(()=>document.querySelector('.mw-history-preview video')?.currentTime>.5);await oldPlayer.evaluate(v=>v.pause());
  check(await oldPlayer.getAttribute('src')===initialDelivery.videoUrl,'HISTORICAL_ORIGINAL_FILM_ACTUALLY_PLAYS');
  check((await get(root)).project.revision===beforePreview.revision,'HISTORY_PREVIEW_IS_READONLY');
  await dialog.getByLabel('镜头 2 入点',{exact:true}).fill('.7');check(await originalRow.getByRole('button',{name:'恢复此版本',exact:true}).isDisabled(),'UNSAVED_TIMELINE_BLOCKS_RESTORE');
  await dialog.getByRole('button',{name:'放弃本地时间线修改',exact:true}).click();
  const preview=await response(ep+'/delivery/restore-preview','GET',()=>originalRow.getByRole('button',{name:'恢复此版本',exact:true}).click());
  check(preview.restoration.renderId===initialDelivery.id&&preview.restoration.artifactHash===initialDelivery.artifactHash,'RESTORE_PREVIEW_BINDS_EXACT_ORIGINAL');
  const confirmation=dialog.getByRole('region',{name:'确认恢复历史成片',exact:true});
  check(await confirmation.getByRole('button',{name:'确认恢复此版本',exact:true}).isDisabled(),'RESTORE_REQUIRES_EXPLICIT_CONFIRMATION');
  await confirmation.getByRole('checkbox',{name:'我确认恢复此版本及其时间线设置',exact:true}).check();
  let restoreBody,restorePosts=0;
  if(loseRestoreResponse)await page.route('**'+ep+'/delivery/restore',async route=>{
    restorePosts++;restoreBody=route.request().postDataJSON();const result=await route.fetch();assert.equal(result.status(),200);await route.abort('failed');
  },{times:1});
  if(deferRestoreReceipt)await page.route('**'+ep+'/delivery/restore-receipt?*',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'isolated receipt transport unavailable'})}),{times:1});
  if(loseRestoreResponse){
    const recovering=page.waitForResponse(r=>new URL(r.url()).pathname===ep+'/delivery/restore-receipt');await confirmation.getByRole('button',{name:'确认恢复此版本',exact:true}).click();assert.equal((await recovering).status(),deferRestoreReceipt?503:200);
    if(deferRestoreReceipt){
      const pending=dialog.getByRole('region',{name:'恢复结果待核对',exact:true});await pending.waitFor();
      await pending.getByRole('button',{name:'核对恢复结果',exact:true}).waitFor();
      await page.waitForFunction(()=>!document.querySelector('.mw-video-confirm button')?.disabled);
      check(await dialog.getByLabel('镜头 1 入点',{exact:true}).isDisabled()&&await dialog.getByRole('checkbox',{name:'烧录对白字幕',exact:true}).isDisabled(),'UNKNOWN_RESTORE_FREEZES_TIMELINE_AND_MEDIA_DRAFTS');
      check(await dialog.getByRole('button',{name:'生成 MP4 成片',exact:true}).isDisabled()&&await dialog.getByRole('button',{name:'确认恢复此版本',exact:true}).count()===0,'UNKNOWN_RESTORE_HAS_NO_RENDER_OR_REPOST_ACTION');
      await page.route('**'+ep+'/delivery/restore-receipt?*',route=>route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({error:'isolated delayed receipt'})}),{times:1});
      await response(ep+'/delivery/restore-receipt','GET',()=>pending.getByRole('button',{name:'核对恢复结果',exact:true}).click(),404);
      await page.waitForFunction(()=>!document.querySelector('.mw-video-confirm button')?.disabled);
      check(await dialog.getByLabel('镜头 1 入点',{exact:true}).isDisabled()&&restorePosts===1,'NOT_FOUND_RECEIPT_DOES_NOT_AUTHORIZE_REPOST');
      for(const [locale,title,button]of [['en-US','Restore result pending verification','Check original restore result'],['ja-JP','復元結果の確認待ち','元の復元操作の結果を確認']]){
        await page.evaluate(locale=>window.HmmI18n.setLocale(locale),locale);
        await dialog.getByRole('region',{name:title,exact:true}).getByRole('button',{name:button,exact:true}).waitFor();
        check(await dialog.getByRole('region',{name:title,exact:true}).getByRole('button',{name:button,exact:true}).count()===1,'PENDING_RESTORE_LOCALE_'+locale);
      }
      await page.evaluate(()=>window.HmmI18n.setLocale('zh-CN'));
      await pending.waitFor();
      await page.setViewportSize({width:390,height:844});await pending.scrollIntoViewIfNeeded();
      check(await dialog.evaluate(n=>n.scrollWidth<=n.clientWidth),'PENDING_RESTORE_FITS_390');await dialog.screenshot({path:path.join(out,'pending-restore-390.png')});
      await page.setViewportSize({width:1440,height:1000});await page.reload();await open();
      const reloaded=dialog.getByRole('region',{name:'恢复结果待核对',exact:true});await reloaded.waitFor();
      check((await reloaded.textContent()).includes(restoreBody.operationId)&&await dialog.getByLabel('镜头 1 入点',{exact:true}).isDisabled(),'RELOAD_RETAINS_EXACT_PENDING_OPERATION_AND_BLOCKS_WRITES');
      const recovered=await response(ep+'/delivery/restore-receipt','GET',()=>reloaded.getByRole('button',{name:'核对恢复结果',exact:true}).click());
      check(recovered.receipt.operationId===restoreBody.operationId&&restorePosts===1,'RELOADED_PENDING_RESTORE_RECOVERS_BY_ORIGINAL_GET_ONLY');
      await reloaded.waitFor({state:'detached'});
    }
    check(restorePosts===1,'LOST_RESTORE_RESPONSE_RECOVERS_BY_GET_ONLY');
  }else await response(ep+'/delivery/restore','POST',()=>confirmation.getByRole('button',{name:'确认恢复此版本',exact:true}).click());
  await confirmation.waitFor({state:'detached'});
  const after=(await get(root)).project,restoredEpisode=after.episodes[0];
  check(restoredEpisode.delivery.artifactHash===initialDelivery.artifactHash&&restoredEpisode.delivery.id===initialDelivery.id,'ORIGINAL_FILM_RESTORED_WITHOUT_RENDER');
  check(JSON.stringify(restoredEpisode.shots)===JSON.stringify(before.episodes[0].shots),'ORIGINAL_SHOTS_ORDER_AND_TRIM_RESTORED_EXACT');
  check(restoredEpisode.dynamic.deliveryRestorations.length===(before.episodes[0].dynamic.deliveryRestorations?.length||0)+1,'ONE_DURABLE_RESTORE_RECEIPT');
  check(restoredEpisode.deliveryHistory.some(d=>d.id===editedFilm.id),'EDITED_FILM_RETAINED_IN_HISTORY');
  check(JSON.stringify(after.videoAttempts)===JSON.stringify(before.videoAttempts)&&JSON.stringify(after.imageGeneration)===JSON.stringify(before.imageGeneration),'NO_NEW_OR_CHANGED_PROVIDER_ATTEMPTS');
  const restoredContext=(await get(root+'/context')).project;
  check(restoredContext.episodes[0].delivery.artifactHash===initialDelivery.artifactHash&&JSON.stringify(restoredContext.episodes[0].shots)===JSON.stringify(restoredEpisode.shots),'CONVERSATION_SEES_RESTORED_FILM_AND_TIMELINE');
  const player=dialog.locator('.mw-video-export > video');await player.scrollIntoViewIfNeeded();await player.evaluate(v=>{v.muted=true;return v.play();});await page.waitForFunction(()=>document.querySelector('.mw-video-export > video')?.currentTime>.5);await player.evaluate(v=>v.pause());
  check(true,'RESTORED_NATIVE_FILM_ACTUALLY_PLAYS');
  const bytes=await(await page.request.get(base+initialDelivery.downloadUrl)).body();check(createHash('sha256').update(bytes).digest('hex')===initialDelivery.artifactHash,'RESTORED_DOWNLOAD_MATCHES_ORIGINAL_SHA');
  await writeFile(path.join(out,'original-film.mp4'),bytes);await writeFile(path.join(out,'edited-film.mp4'),await(await page.request.get(base+editedFilm.downloadUrl)).body());
  for(const width of [1440,390]){await page.setViewportSize({width,height:width===390?844:1000});await player.scrollIntoViewIfNeeded();check(await dialog.evaluate(n=>n.scrollWidth<=n.clientWidth),'HISTORY_DIALOG_FITS_'+width);await dialog.screenshot({path:path.join(out,'restored-film-'+width+'.png')});}
  await page.setViewportSize({width:1440,height:1000});await page.reload();await open();
  check(await dialog.getByRole('checkbox',{name:'烧录对白字幕',exact:true}).isChecked()===(before.episodes[0].render.request.subtitlesEnabled!==false),'RELOAD_RESTORES_ORIGINAL_EXPORT_SETTINGS');
  await writeFile(path.join(out,'before.json'),JSON.stringify(before,null,2));await writeFile(path.join(out,'after.json'),JSON.stringify(after,null,2));
  const report={ok:true,checks,sourceShotCount:shotCount,initialDelivery,editedFilm,restoration:restoredEpisode.dynamic.deliveryRestorations.at(-1),restoreBody,restorePosts,providerSubmissions:0,newRenders:1};await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));
  return report;
}

// Direct execution is deliberately isolated. Importers may supply an already
// authenticated page, but this command never accepts a production URL/project.
async function main(){
  assert.ok(process.argv.slice(2).every(arg=>arg==='--fixture'),'Only isolated fixture mode is supported');
  const {execFile}=await import('node:child_process');
  const {promisify}=await import('node:util');
  const {chromium}=await import('playwright-core');
  const {startTeamFixture}=await import('./team-workspace-server.mjs');
  const out=path.resolve(process.env.DELIVERY_HISTORY_EVIDENCE_DIR||path.join(import.meta.dirname,'../../output/playwright/hm001-version-recovery'));
  await mkdir(out,{recursive:true});
  const f=await startTeamFixture(),errors=[],blocked=[];let browser,page;
  try{
    const api=async(user,method,url,body,status=200)=>{
      const result=await f.api(user,method,url,body);
      assert.equal(result.status,status,JSON.stringify(result.data));return result.data;
    };
    let {team}=await api('team-owner','POST','/api/teams',{name:'隔离版本回退验证',operationId:'w05-team'},201);
    ({team}=await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'member.add',username:'team-editor',role:'editor',expectedRevision:team.revision,operationId:'w05-add-editor'}));
    ({team}=await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'generation.policy',dailyImageLimit:0,dailyVideoLimit:0,maxConcurrent:1,expectedRevision:team.revision,operationId:'w05-no-generation'}));
    let {project}=await api('team-editor','POST','/api/mandrama/projects',{title:'合成测试媒体的版本回退',canvasMode:'free',teamId:team.id,expectedTeamRevision:team.revision,operationId:'w05-project'},201);
    const root='/api/mandrama/projects/'+project.id;
    project=(await api('team-editor','POST',root+'/canvas-workflows',{key:'storyboard',instanceId:'w05-manual-storyboard',content:'镜头一\n镜头二',expectedRevision:project.revision})).project;
    const ep=root+'/episodes/'+project.episodes[0].id;
    const sourceFile=path.join(f.directory,'synthetic-source.mp4');
    await promisify(execFile)(process.env.FFMPEG_PATH||'ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=navy:s=320x180:r=12:d=5','-c:v','libx264','-pix_fmt','yuv420p',sourceFile],{windowsHide:true,timeout:30000});
    const source=await readFile(sourceFile),sourceSha256=createHash('sha256').update(source).digest('hex');
    const upload=await api('team-editor','POST','/api/asset-library/uploads?projectId='+project.id,{name:'合成测试视频，非AI产物',filename:'synthetic-source.mp4',mime:'video/mp4',mediaType:'video',bytes:source.length,projectId:project.id,operationId:'w05-upload'},201);
    const uploadUrl=new URL(upload.upload.url,f.base);uploadUrl.searchParams.set('projectId',project.id);assert.equal(uploadUrl.origin,f.base);
    assert.equal((await fetch(uploadUrl,{method:'PUT',headers:{Cookie:f.cookies.get('team-editor'),'Content-Type':'application/octet-stream'},body:source})).status,200);
    const {asset}=await api('team-editor','POST','/api/asset-library/uploads/complete?projectId='+project.id,{id:upload.session.id,kind:'other'},201);
    browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-proxy-server']});
    const context=await browser.newContext({viewport:{width:1440,height:1000}});
    const cookie=f.cookies.get('team-editor'),split=cookie.indexOf('=');
    await context.addCookies([{name:cookie.slice(0,split),value:cookie.slice(split+1),url:f.base,httpOnly:true,sameSite:'Lax'}]);
    page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin!==f.base||(request.method()==='POST'&&/\/shots\/[^/]+\/video$|\/video\/(confirm|estimate)$|\/images\/(submit|confirm|estimate)|\/agent\/.*messages$/.test(url.pathname))){blocked.push(url.pathname);return route.abort();}
      return route.continue();
    });
    await page.goto(f.base+'/?view=mandramaView&projectId='+project.id);
    await page.getByRole('button',{name:'镜头与成片',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'镜头视频与成片',exact:true});
    const response=async(pathname,perform,status=200)=>{
      const ready=page.waitForResponse(r=>new URL(r.url()).pathname===pathname&&r.request().method()==='POST');
      await perform();const result=await ready;assert.equal(result.status(),status);return result.json();
    };
    for(let index=0;index<2;index++){
      const shot=project.episodes[0].shots[index],card=dialog.locator('.mw-video-shot').nth(index);
      await card.getByRole('combobox',{name:`镜头 ${index+1} 已有视频素材`,exact:true}).selectOption(asset.id);
      const reference=await response(ep+'/shots/'+shot.id+'/video-reference',()=>card.getByRole('button',{name:'引用已有视频',exact:true}).click());
      assert.equal(reference.candidate.source,'asset-library-reference');assert.equal(reference.candidate.selected,false);
      project=(await response(ep+'/shots/'+shot.id+'/candidates/'+reference.candidate.id+'/select',()=>card.getByRole('button',{name:'选为定稿',exact:true}).click())).project;
    }
    await dialog.getByRole('checkbox',{name:'烧录对白字幕',exact:true}).uncheck();
    await response(ep+'/delivery/render',()=>dialog.getByRole('button',{name:'生成 MP4 成片',exact:true}).click(),202);
    let initial;
    for(let attempt=0;attempt<150;attempt++){
      initial=await api('team-editor','GET',ep+'/delivery/status');
      if(initial.status!=='running')break;await page.waitForTimeout(100);
    }
    assert.equal(initial.status,'succeeded');
    const native=await verifyDeliveryHistoryUI(page,{base:f.base,projectId:project.id,out,loseRestoreResponse:true,deferRestoreReceipt:true});
    const beforeConflict=(await api('team-editor','GET',root)).project;
    const draftInput=dialog.getByLabel('镜头 1 入点',{exact:true});await draftInput.fill('.2');
    const draftValue=await draftInput.inputValue();
    const clips=[...beforeConflict.episodes[0].shots].reverse().map(shot=>({shotId:shot.id,durationSeconds:shot.durationSeconds}));
    const concurrent=await api('team-editor','PUT',root+'/timeline',{episodeId:beforeConflict.episodes[0].id,expectedRevision:beforeConflict.revision,clips});
    const conflictResponse=page.waitForResponse(r=>new URL(r.url()).pathname===root+'/timeline'&&r.request().method()==='PUT');
    await dialog.getByRole('button',{name:'保存时间线',exact:true}).click();assert.equal((await conflictResponse).status(),409);
    assert.equal(await draftInput.inputValue(),draftValue,'failed stale write retains visible draft');
    assert.deepEqual((await api('team-editor','GET',root)).project,concurrent.project,'remote timeline wins unchanged');
    await dialog.screenshot({path:path.join(out,'conflict-draft-preserved.png')});
    const contentChanged=await api('team-editor','PUT',root+'/timeline',{episodeId:beforeConflict.episodes[0].id,expectedRevision:concurrent.project.revision,clips:clips.map((clip,index)=>({...clip,durationSeconds:index===0?4:clip.durationSeconds}))});
    await api('team-editor','GET',ep+'/delivery/restore-preview?renderId='+initial.delivery.id,undefined,409);
    const retainedFilm=await page.request.get(f.base+initial.delivery.videoUrl);
    assert.equal(retainedFilm.status(),200);assert.equal(createHash('sha256').update(await retainedFilm.body()).digest('hex'),initial.delivery.artifactHash);
    assert.deepEqual((await api('team-editor','GET',root)).project,contentChanged.project,'unrestorable old film remains a read-only preview');
    ({team}=await api('team-owner','GET','/api/teams/'+team.id));
    await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'member.remove',username:'team-editor',expectedRevision:team.revision,operationId:'w05-revoke-editor'});
    await api('team-editor','GET',ep+'/delivery/restore-receipt?operationId='+native.restoration.operationId,undefined,404);
    await api('team-editor','POST',ep+'/delivery/restore',native.restoreBody,404);
    assert.equal((await page.request.get(f.base+initial.delivery.videoUrl)).status(),404);
    assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
    assert.equal(createHash('sha256').update(await readFile(sourceFile)).digest('hex'),sourceSha256);
    const additionalChecks=['stale native timeline PUT409 preserves actual visible draft and remote saved state','changed source duration makes old version preview-only while original film SHA stays readable','removed ordinary editor cannot read restore receipt, restore or read historical film'];
    const report={ok:true,layer:'LOCAL_FIXTURE',native,additionalChecks,errors,blocked,sourceSha256,providerCalls:0,paidCalls:0,totalLocalRenders:2,productionAcceptanceClaimed:false};
    await writeFile(path.join(out,'fixture-report.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify({ok:true,checks:native.checks.length+additionalChecks.length,restorePosts:native.restorePosts,providerCalls:0,totalLocalRenders:2}));
  }catch(error){
    await writeFile(path.join(out,'failure.json'),JSON.stringify({error:error.message,errors,blocked},null,2));
    await page?.screenshot({path:path.join(out,'failure.png'),fullPage:true}).catch(()=>{});throw error;
  }finally{await browser?.close();await f.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main();
