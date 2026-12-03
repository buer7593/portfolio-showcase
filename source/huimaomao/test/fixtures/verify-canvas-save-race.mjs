// Isolated local HTTP/database; hold only the first canvas save response.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {createMandramaStore} from '../../mandrama-store.js';
import {reserveLoopbackPort,stopChildProcess} from '../../test/test-server-helper.js';
const cwd=path.resolve(import.meta.dirname,'../..'),out=path.join(cwd,'output/playwright');
assert.equal(await stat(path.join(cwd,'.env')).catch(()=>null),null,'must not load real environment');
await build({entryPoints:[path.join(import.meta.dirname,'canvas-save-race-harness.jsx')],bundle:true,format:'esm',jsx:'automatic',outfile:path.join(out,'canvas-save-race-harness.js')});
const dir=await mkdtemp(path.join(os.tmpdir(),'hmm-canvas-save-race-')),dbPath=path.join(dir,'app.db');
const store=createMandramaStore({dbPath});await store.init();
const project=await store.create('preview-admin',{title:'画布并发保存验收',canvasMode:'free',entryIntent:'assets'});
const note=(id,label,x)=>({id:'draft:text:'+id,type:'text',position:{x,y:100},data:{userCreated:true,label,draftRevision:1,presentation:{summary:'本地并发验收笔记'}}});
await store.saveCanvasView('preview-admin',project.id,{projectRevision:project.revision,freeNodes:[note('one','保留第一节点',80),note('two','保留第二节点',500)],nodes:[],viewport:{x:60,y:60,zoom:1}},{expectedRevision:0});store.close();
const port=await reserveLoopbackPort(),base=`http://127.0.0.1:${port}`;
const child=spawn(process.execPath,['server.js'],{cwd,env:{...process.env,NODE_ENV:'test',HOST:'127.0.0.1',PORT:String(port),DATA_DIR:dir,SQLITE_DB_PATH:dbPath,SITE_USERNAME:'preview-admin',SITE_PASSWORD:'preview-only-password',MANDRAMA_VIDEO_PROVIDER:'mock',RATE_LIMIT_ENABLED:'0'},stdio:['ignore','ignore','ignore'],windowsHide:true});
let browser,releaseFirst;const errors=[],saves=[];
try{
 for(let i=0;i<100;i++){try{if((await fetch(base+'/login')).ok)break;}catch{}await new Promise(r=>setTimeout(r,80));}
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:960}}),page=await context.newPage();
 const login=await context.request.post(base+'/api/auth/login',{data:{username:'preview-admin',password:'preview-only-password'}});assert.ok(login.ok());
 await context.setExtraHTTPHeaders({Cookie:login.headers()['set-cookie'].split(';')[0]});
 const bundle=await readFile(path.join(out,'canvas-save-race-harness.js'),'utf8'),css=await readFile(path.join(out,'canvas-save-race-harness.css'),'utf8');
 await page.route('**/canvas-race.js',route=>route.fulfill({contentType:'application/javascript',body:bundle}));
 await page.route('**/canvas-race',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="zh"><meta charset="utf-8"><style>${css}html,body,#root{margin:0;width:100%;height:100%;background:#101213;color:#eee;font:14px system-ui;--hm-color-warning:#c9b57c;--hm-color-agent:#ab9ac9;--hm-font-sans:system-ui}.mandrama-workbench{height:100vh!important}</style><div id="root"></div><script>window.acceptanceProject=${JSON.stringify(project).replaceAll('<','\\u003c')}</script><script type="module" src="/canvas-race.js"></script></html>`}));
 let firstStarted;const started=new Promise(r=>firstStarted=r),held=new Promise(r=>releaseFirst=r);
 await page.route('**/canvas-view',async route=>{
   if(route.request().method()!=='PUT')return route.continue();
   saves.push(route.request().postDataJSON());
   if(saves.length===1){firstStarted();await held;}
   await route.continue();
 });
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(base+'/canvas-race');await page.getByText('保留第一节点',{exact:true}).waitFor();
 await page.waitForTimeout(250);
 async function pan(dx,dy){
   const p=await page.evaluate(()=>{const pane=document.querySelector('.react-flow__pane'),b=pane.getBoundingClientRect();for(const yr of [.85,.65,.45])for(const xr of [.85,.65,.45]){const x=b.x+b.width*xr,y=b.y+b.height*yr;if(document.elementFromPoint(x,y)===pane)return{x,y};}});
   assert.ok(p,'blank canvas is visible');await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(p.x+dx,p.y+dy,{steps:8});await page.mouse.up();
 }
 await pan(-60,-30);await started;
 const before=await page.locator('.react-flow__viewport').evaluate(el=>el.style.transform);
 await pan(-100,-50);
 const after=await page.locator('.react-flow__viewport').evaluate(el=>el.style.transform);assert.notEqual(after,before);
 releaseFirst();
 const deadline=Date.now()+5000;
 while(Date.now()<deadline&&saves.length<2)await page.waitForTimeout(100);
 const result=await context.request.get(`${base}/api/mandrama/projects/${project.id}/context`);const data=await result.json();assert.ok(result.ok(),JSON.stringify({status:result.status(),data}));
 const latest=saves.at(-1).view;
 const report={ok:saves.length>=2,scope:'actual shipping canvas + isolated authenticated HTTP/database',saveCount:saves.length,expectedLaterViewport:after,firstViewport:saves[0].view.viewport,readbackViewport:data.canvasView.view.viewport,revision:data.canvasView.revision,noteCount:data.canvasView.view.freeNodes.length,realProviderCalls:0,paidCalls:0,errors};
 await page.screenshot({path:path.join(out,'canvas-save-race-desktop.png')});
 await writeFile(path.join(out,'canvas-save-race-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
 assert.ok(saves.length>=2,'viewport changed during save must remain dirty and trigger another save');
 assert.deepEqual(data.canvasView.view.viewport,latest.viewport);assert.equal(data.canvasView.view.freeNodes.length,2);assert.deepEqual(errors,[]);
 await page.reload();await page.getByText('保留第一节点',{exact:true}).waitFor();await page.waitForTimeout(300);
 assert.equal(await page.locator('.react-flow__viewport').evaluate(el=>el.style.transform),after,'refresh must restore the later viewport');
 report.refreshRestoresLaterViewport=true;
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(out,'canvas-save-race-mobile.png')});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no mobile page overflow');
 report.mobilePageFits=true;assert.deepEqual(errors,[]);await writeFile(path.join(out,'canvas-save-race-report.json'),JSON.stringify(report,null,2));
}finally{releaseFirst?.();if(browser)await browser.close();await stopChildProcess(child);}
