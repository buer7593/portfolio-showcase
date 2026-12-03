import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {startTeamFixture,fixturePassword,teamFixturePng} from './team-workspace-server.mjs';

export async function verifyFolderUI(page,{base,projectId,png,out}){
 const library=()=>page.locator('.asset-library-page:not([hidden])');
 const folder=name=>page.getByRole('button',{name:'打开文件夹 '+name,exact:true});
 const changed=()=>page.waitForResponse(r=>r.url().includes('/api/asset-library?')&&r.status()===200);
 const create=async name=>{
  await page.locator('#assetLibraryNewFolderButton').click();
  const dialog=page.getByRole('dialog',{name:'新建文件夹',exact:true});
  await dialog.getByRole('textbox').fill(name);const loaded=changed();
  await dialog.getByRole('button',{name:'创建文件夹',exact:true}).click();await loaded;
  await page.locator('.asset-library-category-row.active strong').filter({hasText:name}).waitFor();
  return page.locator('.asset-library-category-row.active').getAttribute('data-group-id');
 };
 const manage=async(name,action)=>{
  await page.getByLabel('管理文件夹 '+name,{exact:true}).click();
  await page.getByRole('button',{name:action+'文件夹 '+name,exact:true}).click();
 };
 await page.goto(base+'/?view=assetLibraryView&assetProjectId='+projectId);
 await page.locator('#assetLibraryNewFolderButton:not([disabled])').waitFor();
 const root=await create('场景资料'),child=await create('雨夜'),grand=await create('镜头参考');
 assert.equal(await folder('场景资料 / 雨夜 / 镜头参考').count(),1);
 await page.getByRole('button',{name:'收起文件夹 场景资料',exact:true}).click();
 assert.equal(await folder('场景资料 / 雨夜').count(),0);
 await page.getByRole('button',{name:'展开文件夹 场景资料',exact:true}).click();
 await folder('场景资料 / 雨夜 / 镜头参考').waitFor();
 let loaded=changed();await page.locator('#assetLibraryFolderRootButton').click();await loaded;
 const destination=await create('成片资料');
 await manage('雨夜','移动');const move=page.getByRole('dialog',{name:'移动文件夹',exact:true});
 const options=await move.getByLabel('目标文件夹').locator('option').evaluateAll(els=>els.map(e=>e.value));
 assert.ok(!options.includes(child)&&!options.includes(grand));assert.ok(options.includes(root)&&options.includes(destination));
 await move.getByLabel('目标文件夹').selectOption(destination);loaded=changed();
 await move.getByRole('button',{name:'移动文件夹',exact:true}).click();await loaded;
 await folder('成片资料 / 雨夜 / 镜头参考').waitFor();
 await manage('雨夜','重命名');const rename=page.getByRole('dialog',{name:'重命名文件夹',exact:true});
 await rename.getByRole('textbox').fill('雨夜定稿');loaded=changed();await rename.getByRole('button',{name:'保存名称',exact:true}).click();await loaded;
 await folder('成片资料 / 雨夜定稿 / 镜头参考').waitFor();
 await page.reload();await folder('成片资料 / 雨夜定稿 / 镜头参考').waitFor();
 loaded=changed();await folder('成片资料 / 雨夜定稿').click();await loaded;
 await page.locator('#assetLibraryUploadInput').setInputFiles({name:'synthetic-folder-fixture.png',mimeType:'image/png',buffer:png});
 await page.getByText('synthetic-folder-fixture.png',{exact:true}).first().waitFor();
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:width===1440?1000:844});
  if(width===390){
   await page.locator('.asset-library-mobile-tree-toggle').click();
   await page.waitForFunction(()=>Math.abs(document.querySelector('.asset-library-tree').getBoundingClientRect().x)<1);
  }
  await folder('成片资料 / 雨夜定稿').waitFor({state:'visible'});
  if(width===390)assert.equal(await folder('成片资料 / 雨夜定稿').evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),true,'mobile folder must be clickable below account header');
  await page.screenshot({path:path.join(out,'folders-active-'+width+'.png')});
  if(width===390){
   await page.getByRole('button',{name:'关闭项目和文件夹目录',exact:true}).click();
   await page.waitForFunction(()=>document.querySelector('.asset-library-tree').getBoundingClientRect().right<=0);
   assert.equal(await library().evaluate(el=>el.classList.contains('asset-library-tree-open')),false);
   await page.locator('.asset-library-mobile-tree-toggle').click();await page.keyboard.press('Escape');
   await page.waitForFunction(()=>document.querySelector('.asset-library-tree').getBoundingClientRect().right<=0);
   assert.equal(await library().evaluate(el=>el.classList.contains('asset-library-tree-open')),false);
   await page.locator('.asset-library-mobile-tree-toggle').click();loaded=changed();await folder('成片资料 / 雨夜定稿').click();await loaded;
   await page.waitForFunction(()=>document.querySelector('.asset-library-tree').getBoundingClientRect().right<=0);
   assert.equal(await library().evaluate(el=>el.classList.contains('asset-library-tree-open')),false);
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 }
 await page.setViewportSize({width:1440,height:1000});
 await manage('雨夜定稿','删除');const remove=page.getByRole('dialog',{name:'删除文件夹',exact:true});
 assert.match(await remove.innerText(),/直属素材将进入回收站.*30 天.*子文件夹将移到项目根目录/s);
 loaded=changed();await remove.getByRole('button',{name:'删除文件夹',exact:true}).click();await loaded;
 await folder('镜头参考').waitFor();assert.equal(await folder('成片资料 / 雨夜定稿').count(),0);
 loaded=changed();await page.locator('#assetLibraryTrashButton').click();await loaded;
 await folder('雨夜定稿').waitFor();await page.getByText('synthetic-folder-fixture.png',{exact:true}).first().waitFor();
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:width===1440?1000:844});
  if(width===390){
   if(!await library().evaluate(el=>el.classList.contains('asset-library-tree-open')))await page.locator('.asset-library-mobile-tree-toggle').click();
   await page.waitForFunction(()=>Math.abs(document.querySelector('.asset-library-tree').getBoundingClientRect().x)<1);
  }
  await folder('雨夜定稿').waitFor({state:'visible'});
  if(width===390)assert.equal(await folder('雨夜定稿').evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),true,'trash folder must be clickable below account header');
  await page.screenshot({path:path.join(out,'folders-trash-'+width+'.png')});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 }
 await page.setViewportSize({width:1440,height:1000});
 await manage('雨夜定稿','恢复');await folder('雨夜定稿').waitFor({state:'detached'});
 loaded=changed();await page.locator('#assetLibraryBackButton').click();await loaded;
 await folder('成片资料 / 雨夜定稿').waitFor();await folder('镜头参考').waitFor();
 loaded=changed();await folder('成片资料 / 雨夜定稿').click();await loaded;
 await page.getByText('synthetic-folder-fixture.png',{exact:true}).first().waitFor();
 await page.screenshot({path:path.join(out,'folders-restored.png')});
 assert.equal((await library().count()),1);
 return {root,child,grand,destination,projectId};
}

async function main(){
 const out=path.resolve(import.meta.dirname,'../../output/asset-folders-browser');await mkdir(out,{recursive:true});
 const f=await startTeamFixture();let browser,lastPage;
 try{
  const call=async(user,method,url,body,status=200)=>{const r=await f.api(user,method,url,body);assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
  let {team}=await call('team-owner','POST','/api/teams',{name:'文件夹浏览器团队',seatLimit:3,projectLimit:1,operationId:'folder-browser-team'},201);
  for(const [username,role]of [['team-editor','editor'],['team-viewer','viewer']])({team}=await call('team-owner','POST',`/api/teams/${team.id}/commands`,{action:'member.add',username,role,expectedRevision:team.revision,operationId:'add-'+username}));
  const {project}=await call('team-owner','POST','/api/mandrama/projects',{teamId:team.id,expectedTeamRevision:team.revision,operationId:'folder-browser-project',title:'文件夹浏览器项目',canvasMode:'free'},201);
  browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  const errors=[],external=[],generation=[];
  const pageFor=async username=>{
   const context=await browser.newContext({viewport:{width:1440,height:1000}});
   const login=await context.request.post(f.base+'/api/auth/login',{data:{username,password:fixturePassword}});assert.equal(login.status(),200);
   const page=await context.newPage();lastPage=page;page.on('pageerror',error=>errors.push(error.message));
   page.on('request',r=>{if(r.method()==='POST'&&/\/generate|\/image-generation|\/video-generation|\/agent\/runs/.test(r.url()))generation.push(new URL(r.url()).pathname);});
   await page.route('**/*',route=>{const url=route.request().url();if(/^https?:/.test(url)&&!url.startsWith(f.base+'/')){external.push(new URL(url).origin);return route.abort();}return route.continue();});
   return page;
  };
  const page=await pageFor('team-editor');const folders=await verifyFolderUI(page,{base:f.base,projectId:project.id,png:teamFixturePng,out});
  const viewer=await pageFor('team-viewer');await viewer.goto(f.base+'/?view=assetLibraryView&assetProjectId='+project.id);
  await viewer.locator('#viewSubtitle').filter({hasText:'只读'}).waitFor();assert.equal(await viewer.locator('#assetLibraryNewFolderButton').isDisabled(),true);
  await viewer.getByLabel('管理文件夹 雨夜定稿',{exact:true}).click();assert.equal(await viewer.getByRole('button',{name:'移动文件夹 雨夜定稿',exact:true}).isDisabled(),true);
  assert.equal(await viewer.getByRole('button',{name:'删除文件夹 雨夜定稿',exact:true}).isDisabled(),true);
  await viewer.screenshot({path:path.join(out,'folders-viewer.png')});
  assert.equal((await f.api('team-viewer','PATCH','/api/asset-library/groups',{id:folders.child,name:'禁止'},{'x-hmm-project-id':project.id})).status,403);
  assert.equal((await f.api('team-outsider','GET','/api/asset-library?projectId='+project.id)).status,404);
  ({team}=await call('team-owner','GET','/api/teams/'+team.id));await call('team-owner','POST',`/api/teams/${team.id}/commands`,{action:'member.remove',username:'team-editor',expectedRevision:team.revision,operationId:'revoke-browser-editor'});
  assert.equal((await f.api('team-editor','GET','/api/asset-library?projectId='+project.id)).status,404);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(generation,[]);
  const report={ok:true,scope:'isolated real Chrome + authenticated HTTP + SQLite; synthetic upload only',checks:['visible three-level folder tree','collapse without orphan resurrection','move picker excludes self and descendants','move and rename persist after reload','native upload into selected folder','accurate 30-day deletion explanation','children promoted to root','trash retains team context with active project','restore folder and same-batch asset','readonly UI and direct 403','outsider and revoked member 404','1440/390 active and trash fit'],providerGenerationRequests:0,paidCalls:0,folders};
  await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
 }catch(error){if(lastPage){await lastPage.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});await writeFile(path.join(out,'failure.json'),JSON.stringify({error:error.message,text:await lastPage.locator('body').innerText().catch(()=> '')},null,2));}throw error;}
 finally{await browser?.close();await f.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main();
