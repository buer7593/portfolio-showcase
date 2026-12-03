import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright-core';
import {startTeamFixture,fixturePassword} from './team-workspace-server.mjs';

// Explicit synthetic media for software verification, never labelled as AI output.
export function versionFixturePng([red,green,blue]){
 const width=240,height=144,raw=Buffer.alloc((width*3+1)*height);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const at=y*(width*3+1)+1+x*3;raw[at]=red;raw[at+1]=green;raw[at+2]=blue;}
 const crc=bytes=>{let n=0xffffffff;for(const b of bytes){n^=b;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);}return(n^0xffffffff)>>>0;};
 const chunk=(name,data)=>{const type=Buffer.from(name),len=Buffer.alloc(4),sum=Buffer.alloc(4);len.writeUInt32BE(data.length);sum.writeUInt32BE(crc(Buffer.concat([type,data])));return Buffer.concat([len,type,data,sum]);};
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}

export async function versionMediaFixtures(out){
 await mkdir(out,{recursive:true});const result=[];
 for(const [mediaType,extension]of [['video','mp4'],['audio','wav']])for(const index of [0,1]){
  const name=`synthetic-version-${mediaType}-${index+1}.${extension}`,file=path.join(out,name);
  if(!await stat(file).catch(()=>null)){
   const input=mediaType==='video'?['-f','lavfi','-i',`color=c=${index?'0xae693a':'0x286491'}:s=240x144:d=1`,'-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart']:['-f','lavfi','-i',`sine=frequency=${index?660:440}:duration=0.6`,'-c:a','pcm_s16le'];
   execFileSync(process.env.FFMPEG_PATH||'ffmpeg',['-nostdin','-hide_banner','-loglevel','error',...input,file],{windowsHide:true,timeout:30000,stdio:['ignore','pipe','pipe']});
  }
  const buffer=await readFile(file);result.push({name,mediaType,mimeType:mediaType==='video'?'video/mp4':'audio/wav',buffer,sha256:createHash('sha256').update(buffer).digest('hex')});
 }
 return result;
}

export async function verifyOtherVersionMedia(page,{base,projectId,out,fixtures,http=page.request}){
 const headers={'x-hmm-project-id':projectId,Origin:base},report=[];
 const dialog=page.getByRole('dialog',{name:'素材版本',exact:true});if(await dialog.isVisible())await dialog.getByRole('button',{name:'关闭素材版本',exact:true}).click();
 for(const mediaType of ['video','audio']){
  const pair=fixtures.filter(f=>f.mediaType===mediaType);
  for(const fixture of pair){await page.locator('#assetLibraryUploadInput').setInputFiles({name:fixture.name,mimeType:fixture.mimeType,buffer:fixture.buffer});await page.getByText(fixture.name,{exact:true}).first().waitFor();}
  const response=await http.get(base+'/api/asset-library?projectId='+projectId,{headers});assert.equal(response.status(),200);const assets=(await response.json()).assets;
  const original=assets.find(a=>a.name===pair[0].name),candidate=assets.find(a=>a.name===pair[1].name);assert.ok(original&&candidate);
  await page.getByRole('button',{name:'素材版本 '+original.name,exact:true}).click();await dialog.getByRole('status').filter({hasText:'可比较和切换版本'}).waitFor();
  await dialog.getByLabel('新版本素材',{exact:true}).selectOption(candidate.id);await dialog.getByLabel('版本名称',{exact:true}).fill(mediaType+'替代版');
  await dialog.getByRole('button',{name:'添加为新版本',exact:true}).click();await dialog.getByText(`v2 · ${mediaType}替代版 · 当前版本`,{exact:true}).waitFor();
  assert.equal(await dialog.locator(mediaType).count(),2);await page.waitForFunction(type=>[...document.querySelectorAll('dialog[open] '+type)].length===2&&[...document.querySelectorAll('dialog[open] '+type)].every(el=>el.readyState>=1&&el.duration>0),mediaType);
  const playback=await dialog.locator(mediaType).first().evaluate(async el=>{el.muted=true;await el.play();const result={duration:el.duration,playing:!el.paused};el.pause();return result;});assert.ok(playback.playing&&playback.duration>0);
  for(const width of [1440,390]){await page.setViewportSize({width,height:width===1440?1000:844});await dialog.evaluate(el=>el.scrollTop=0);assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true);await dialog.screenshot({path:path.join(out,`version-${mediaType}-${width}.png`)});}
  await page.setViewportSize({width:1440,height:1000});await dialog.getByRole('button',{name:'设为当前 v1',exact:true}).click();await dialog.getByText('v1 · 初始版本 · 当前版本',{exact:true}).waitFor();
  const historyResponse=await http.get(base+'/api/asset-library/versions?id='+original.id,{headers});assert.equal(historyResponse.status(),200);const {history}=await historyResponse.json();assert.equal(history.revision,2);
  for(const version of history.versions){const fixture=pair.find(f=>f.name===version.asset.name),r=await http.get(base+version.asset.originalUrl,{headers});assert.equal(r.status(),200);assert.equal(createHash('sha256').update(await r.body()).digest('hex'),fixture.sha256);}
  report.push({mediaType,assets:history.versions.map(v=>({id:v.asset.id,sha256:v.asset.sha256,versionId:v.id})),playback,rollbackRevision:history.revision});
  await dialog.getByRole('button',{name:'关闭素材版本',exact:true}).click();
 }
 return report;
}

export async function verifyVersionUI(page,{base,projectId,out,simulateLostResponse=false,http=page.request}){
 const headers={'x-hmm-project-id':projectId,Origin:base},root='/api/mandrama/projects/'+projectId;
 const get=async suffix=>{const r=await http.get(base+suffix,{headers});assert.equal(r.status(),200,await r.text());return r.json();};
 await page.goto(base+'/?view=assetLibraryView&assetProjectId='+projectId);
 await page.locator('#assetLibraryNewFolderButton:not([disabled])').waitFor();
 const pngs=[versionFixturePng([40,100,145]),versionFixturePng([174,105,58])],names=['synthetic-version-blue.png','synthetic-version-amber.png'];
 for(let i=0;i<2;i++){
  await page.locator('#assetLibraryUploadInput').setInputFiles({name:names[i],mimeType:'image/png',buffer:pngs[i]});
  await page.getByText(names[i],{exact:true}).first().waitFor();
 }
 const library=await get('/api/asset-library?projectId='+projectId),assets=names.map(name=>library.assets.find(a=>a.name===name));assert.ok(assets.every(a=>a?.id));
 const originalHashes=pngs.map(png=>createHash('sha256').update(png).digest('hex'));
 let {project}=await get(root);
 const workflow=await http.post(base+root+'/canvas-workflows',{headers,data:{key:'storyboard',instanceId:'version-pin-manual-story',content:'合成色块版本引用验证，不调用模型',expectedRevision:project.revision}});assert.equal(workflow.status(),200,await workflow.text());project=(await workflow.json()).project;
 const episode=project.episodes[0],shot=episode.shots[0];
 const selected={...assets[0],sha256:originalHashes[0],referenceUrl:'/api/asset-library/media?id='+assets[0].id+'&variant=original',previewUrl:'/api/asset-library/media?id='+assets[0].id+'&variant=original'};
 const bound=await http.put(base+root+'/episodes/'+episode.id+'/shots/'+shot.id+'/static',{headers,data:{expectedRevision:project.revision,candidate:selected,prompt:'合成色块原版本固定引用'}});assert.equal(bound.status(),200,await bound.text());
 const pinned=(await bound.json()).project;
 await page.getByRole('button',{name:'素材版本 '+names[0],exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'素材版本',exact:true});
 await dialog.getByRole('status').filter({hasText:'可比较和切换版本'}).waitFor();
 await dialog.getByLabel('新版本素材',{exact:true}).selectOption(assets[1].id);
 await dialog.getByLabel('版本名称',{exact:true}).fill('暖色定稿');await dialog.getByLabel('版本修改说明',{exact:true}).fill('明确的合成色块，仅供版本测试');
 let lost=0;
 const matcher='**/api/asset-library/versions?id='+assets[0].id;
 if(simulateLostResponse)await page.route(matcher,async route=>{
  if(route.request().method()==='POST'&&!lost){lost++;await route.fetch();await route.abort('failed');}
  else await route.continue();
 });
 await dialog.getByRole('button',{name:'添加为新版本',exact:true}).click();
 await dialog.getByRole('status').filter({hasText:simulateLostResponse?'已核对到本次操作收据':'当前版本已更新'}).waitFor();
 if(simulateLostResponse)await page.unroute(matcher);
 await dialog.getByText('v2 · 暖色定稿 · 当前版本',{exact:true}).waitFor();
 for(const image of await dialog.getByRole('img').all()){await image.evaluate(el=>el.decode());assert.equal(await image.evaluate(el=>el.naturalWidth),240);}
 let history=(await get('/api/asset-library/versions?id='+assets[0].id)).history;
 assert.equal(history.versions.length,2);assert.equal(history.events.length,1);assert.equal(history.versions[0].asset.sha256,originalHashes[1]);
 let current=await get('/api/asset-library?projectId='+projectId);assert.equal(current.total,1);assert.equal(current.assets[0].id,assets[1].id);
 assert.deepEqual((await get(root)).project,pinned,'changing asset family must not alter saved static frame, project revision or prompts');
 await dialog.getByRole('button',{name:'关闭素材版本',exact:true}).click();
 await page.goto(base+'/?view=mandramaView&projectId='+projectId);await page.getByRole('button',{name:'适应所有节点',exact:true}).click();
 await page.locator('.react-flow__node[data-id="roughcut-shot:'+encodeURIComponent(shot.id)+'"]').click();
 const staticDialog=page.getByRole('dialog',{name:'静态分镜提示词与候选',exact:true});await staticDialog.getByRole('button',{name:'从资产库选择静态候选',exact:true}).click();
 const picker=page.locator('#assetLibraryPickerDialog');await picker.locator('.asset-library-picker-status').filter({hasText:/找到|没有符合/}).waitFor();
 assert.equal(await picker.getByRole('button',{name:'选择 '+names[1],exact:true}).count(),1);assert.equal(await picker.getByRole('button',{name:'选择 '+names[0],exact:true}).count(),0);
 await picker.screenshot({path:path.join(out,'native-picker-current-only.png')});await picker.getByRole('button',{name:'取消',exact:true}).click();await staticDialog.locator('header>button').click();
 assert.deepEqual((await get(root)).project,pinned);
 await page.goto(base+'/?view=assetLibraryView&assetProjectId='+projectId);await page.getByRole('button',{name:'素材版本 '+names[1],exact:true}).click();await dialog.getByText('v2 · 暖色定稿 · 当前版本',{exact:true}).waitFor();
 for(const image of await dialog.getByRole('img').all())await image.evaluate(el=>el.decode());
 assert.equal(await dialog.getByText('版本预览已加载',{exact:true}).count(),2);
 if(simulateLostResponse){
  const original=history.versions.find(v=>v.asset.id===assets[0].id).asset.originalUrl,failureUrl=base+original+'&qaPreviewUnavailable=1';
  await page.route(failureUrl,route=>route.fulfill({status:503,body:'synthetic preview unavailable'}));
  await dialog.getByLabel('左侧比较版本',{exact:true}).selectOption('1');
  await dialog.getByRole('img').first().evaluate((el,url)=>{el.src=url;},failureUrl);
  await dialog.getByRole('button',{name:'重试左侧版本预览',exact:true}).click();
  for(const image of await dialog.getByRole('img').all())await image.evaluate(el=>el.decode());
  assert.equal(await dialog.getByText('版本预览已加载',{exact:true}).count(),2);await page.unroute(failureUrl);
  await dialog.getByLabel('左侧比较版本',{exact:true}).selectOption('2');for(const image of await dialog.getByRole('img').all())await image.evaluate(el=>el.decode());
 }
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:width===1440?1000:844});await dialog.evaluate(el=>el.scrollTop=0);
  assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await dialog.screenshot({path:path.join(out,'version-compare-'+width+'.png')});
 }
 await page.setViewportSize({width:1440,height:1000});
 await dialog.getByRole('button',{name:'设为当前 v1',exact:true}).click();await dialog.getByText('v1 · 初始版本 · 当前版本',{exact:true}).waitFor();
 history=(await get('/api/asset-library/versions?id='+assets[0].id)).history;assert.equal(history.revision,2);assert.equal(history.versions.length,2);assert.equal(history.events.length,2);
 assert.deepEqual((await get(root)).project,pinned);
 current=await get('/api/asset-library?projectId='+projectId);assert.equal(current.assets[0].id,assets[0].id);
 const context=await get(root+'/context');assert.equal(context.project.episodes[0].shots[0].staticFrame.id,assets[0].id);assert.equal(context.project.episodes[0].shots[0].staticFrame.sha256,originalHashes[0]);
 const pick=await http.post(base+'/api/asset-library/selection',{headers,data:{context:'image-studio',ids:[assets[1].id]}});assert.equal(pick.status(),200);assert.equal((await pick.json()).assets[0].sha256,originalHashes[1]);
 const old=history.versions.find(v=>v.asset.id===assets[1].id);
 const removed=await http.delete(base+'/api/asset-library?id='+assets[1].id,{headers});assert.equal(removed.status(),200);
 assert.equal((await http.get(base+'/api/asset-library/media?id='+assets[1].id)).status(),404);
 const retained=await http.get(base+old.asset.originalUrl);assert.equal(retained.status(),200);assert.equal(createHash('sha256').update(await retained.body()).digest('hex'),originalHashes[1]);
 await dialog.getByRole('button',{name:'刷新版本',exact:true}).click();await dialog.getByRole('status').filter({hasText:'版本记录已刷新'}).waitFor();assert.equal(await dialog.getByRole('button',{name:'设为当前 v2',exact:true}).isDisabled(),true);
 await dialog.getByRole('button',{name:'关闭素材版本',exact:true}).click();await page.reload();await page.getByRole('button',{name:'素材版本 '+names[0],exact:true}).click();await dialog.getByText('v1 · 初始版本 · 当前版本',{exact:true}).waitFor();
 await dialog.screenshot({path:path.join(out,'version-rollback-persisted.png')});
 return {projectId,assets:assets.map((a,i)=>({id:a.id,name:a.name,sha256:originalHashes[i]})),history,pinnedProject:pinned,lostResponseCount:lost};
}

async function main(){
 const out=path.resolve(import.meta.dirname,'../../output/asset-versions-browser');await mkdir(out,{recursive:true});const f=await startTeamFixture();let browser,page;
 try{
  const api=async(user,method,url,body,status=200)=>{const r=await f.api(user,method,url,body);assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
  let {team}=await api('team-owner','POST','/api/teams',{name:'素材版本浏览器团队',seatLimit:3,projectLimit:1,operationId:'version-browser-team'},201);
  for(const [username,role]of [['team-editor','editor'],['team-viewer','viewer']])({team}=await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'member.add',username,role,expectedRevision:team.revision,operationId:'add-'+username}));
  const {project}=await api('team-owner','POST','/api/mandrama/projects',{teamId:team.id,expectedTeamRevision:team.revision,operationId:'version-browser-project',title:'素材版本浏览器项目',canvasMode:'free'},201);
  browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});const errors=[],external=[],generation=[];
  const pageFor=async user=>{const context=await browser.newContext({viewport:{width:1440,height:1000}});assert.equal((await context.request.post(f.base+'/api/auth/login',{data:{username:user,password:fixturePassword}})).status(),200);const current=await context.newPage();page=current;current.on('pageerror',e=>errors.push(e.message));
   await current.route('**/*',route=>{const r=route.request(),u=new URL(r.url());if(/^https?:/.test(r.url())&&u.origin!==f.base){external.push(u.origin);return route.abort();}if(r.method()==='POST'&&/\/images\/(submit|confirm|estimate)|\/video\/|\/agent\/.*messages/.test(u.pathname)){generation.push(u.pathname);return route.abort();}return route.continue();});return current;};
  const editor=await pageFor('team-editor'),http=Object.fromEntries(['get','post','put','delete'].map(method=>[method,(url,options={})=>editor.request[method](url,{...options,headers:{Cookie:f.cookies.get('team-editor'),...options.headers}})])),result=await verifyVersionUI(editor,{base:f.base,projectId:project.id,out,simulateLostResponse:true,http});
  result.otherMedia=await verifyOtherVersionMedia(editor,{base:f.base,projectId:project.id,out,fixtures:await versionMediaFixtures(out),http});
  const viewer=await pageFor('team-viewer');await viewer.goto(f.base+'/?view=assetLibraryView&assetProjectId='+project.id);await viewer.getByRole('button',{name:'素材版本 '+result.assets[0].name,exact:true}).click();
  const dialog=viewer.getByRole('dialog',{name:'素材版本',exact:true});await dialog.getByText('v1 · 初始版本 · 当前版本',{exact:true}).waitFor();
  assert.equal(await dialog.getByRole('button',{name:'添加为新版本',exact:true}).isDisabled(),true);assert.equal(await dialog.getByRole('button',{name:'设为当前 v2',exact:true}).isDisabled(),true);
  for(const img of await dialog.getByRole('img').all())await img.evaluate(el=>el.decode());await dialog.screenshot({path:path.join(out,'version-viewer.png')});
  const root='/api/asset-library/versions?id='+result.assets[0].id,headers={'x-hmm-project-id':project.id};assert.equal((await f.api('team-viewer','POST',root,{action:'select',versionId:result.history.versions[0].id,expectedRevision:2,operationId:'viewer-denied'},headers)).status,403);
  assert.equal((await f.api('team-outsider','GET',root,undefined,headers)).status,404);
  ({team}=await api('team-owner','GET','/api/teams/'+team.id));await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'member.remove',username:'team-viewer',expectedRevision:team.revision,operationId:'revoke-version-browser'});
  assert.equal((await f.api('team-viewer','GET',root,undefined,headers)).status,404);assert.equal((await viewer.request.get(f.base+result.history.versions[0].asset.originalUrl,{headers:{Cookie:f.cookies.get('team-viewer')}})).status(),404);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(generation,[]);
  const report={ok:true,scope:'actual Chrome, ordinary editor/viewer + HTTP + temporary SQLite; synthetic PNG/video/audio, manual storyboard, no AI media',checks:['native uploads and append','lost successful response reconciles receipt without duplicate','two original images decode and match SHA','preview failure displays retry and loads original after native retry','default list changes to current only','native static candidate picker lists current version while saved frame remains original','manual static frame/project/context unchanged across switch and rollback','old reference can still select old immutable ID/SHA','trashed historical original remains version-readable','trashed version cannot become current','rollback persists after refresh','readonly UI/403, outsider404 and revoked historic media404','1440/390 compare fit','two synthetic videos play, retain original SHA and roll back','two synthetic audio files play, retain original SHA and roll back'],providerCalls:0,paidCalls:0,...result};
  await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({ok:true,checks:report.checks.length,providerCalls:0,paidCalls:0}));
 }catch(error){if(page){await page.screenshot({path:path.join(out,'failure.png'),fullPage:true}).catch(()=>{});await writeFile(path.join(out,'failure.json'),JSON.stringify({error:error.message,text:await page.locator('body').innerText().catch(()=> '')},null,2));}throw error;}
 finally{await browser?.close();await f.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main();
