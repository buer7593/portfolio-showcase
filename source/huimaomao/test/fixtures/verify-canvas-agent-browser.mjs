// Real browser, Node Agent, signed main-site gateway and SQLite. Only the model plan is a fixture.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,stat,mkdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {startTestService} from '../../agent-service/test/helpers.js';
import {createMandramaStore} from '../../mandrama-store.js';
import {reserveLoopbackPort,stopChildProcess} from '../test-server-helper.js';
const cwd=path.resolve(import.meta.dirname,'../..'),out=path.join(cwd,'output/playwright'),owner='preview-admin';
assert.equal(await stat(path.join(cwd,'.env')).catch(()=>null),null,'fixture refuses a real environment file');
await mkdir(out,{recursive:true});
await build({entryPoints:[path.join(import.meta.dirname,'canvas-agent-harness.jsx')],bundle:true,format:'esm',jsx:'automatic',outfile:path.join(out,'canvas-agent-harness.js')});
const dir=await mkdtemp(path.join(os.tmpdir(),'hmm-canvas-agent-')),dbPath=path.join(dir,'app.db');
const local=createMandramaStore({dbPath});await local.init();const project=await local.create(owner,{title:'对话与画布双向验收',canvasMode:'free',entryIntent:'assets'});local.close();
const port=await reserveLoopbackPort(),base=`http://127.0.0.1:${port}`;
let context,child,browser;const errors=[];let writes=0;
const withoutStream=process.argv.includes('--without-stream');
try{
 context=await startTestService({port:3013,mainSiteBaseUrl:base,isAgentEnabled:true,isToolExecutionEnabled:true,isPaidEnabled:false,isSkillLearningEnabled:false,isProactiveEnabled:false,agentCoreEnabled:false,
  fetchImplementation:async (url,options)=>{assert.equal(new URL(url).origin,base,'no model or external provider network');return fetch(url,options);}});
 context.service.engine.enqueue=()=>{};context.service.engine.notify=()=>{};context.service.engine.notifyBot=()=>{};
 const execute=context.service.engine.toolClient.execute.bind(context.service.engine.toolClient);
 context.service.engine.toolClient.execute=async request=>{if(request.toolId==='mandrama.canvas.update')writes++;return execute(request);};
 child=spawn(process.execPath,['server.js'],{cwd,env:{...process.env,NODE_ENV:'test',HOST:'127.0.0.1',PORT:String(port),DATA_DIR:dir,SQLITE_DB_PATH:dbPath,SITE_USERNAME:owner,SITE_PASSWORD:'preview-only-password',RATE_LIMIT_ENABLED:'0',MANDRAMA_VIDEO_PROVIDER:'mock',AGENT_ENABLED:'1',AGENT_INTERNAL_TOKEN:context.config.serviceToken,AGENT_OWNER_SECRET:context.config.hmacSecret,AGENT_TOOL_EXECUTION_ENABLED:'1',AGENT_PAID_ENABLED:'0'},stdio:['ignore','ignore','ignore'],windowsHide:true});
 for(let i=0;i<100;i++){try{if((await fetch(base+'/login')).ok)break;}catch{}await new Promise(r=>setTimeout(r,80));}
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const browserContext=await browser.newContext({viewport:{width:1440,height:1000}}),page=await browserContext.newPage();
 const login=await browserContext.request.post(base+'/api/auth/login',{data:{username:owner,password:'preview-only-password'}});assert.ok(login.ok());
 await browserContext.setExtraHTTPHeaders({Cookie:login.headers()['set-cookie'].split(';')[0]});
 const route=`${base}/api/mandrama/projects/${project.id}`;
 const initial=await browserContext.request.post(route+'/canvas-operations',{data:{expectedRevision:0,operationId:'initial:fixture',operations:[{type:'node.add',node:{id:'draft:note',kind:'text',label:'初始画布设定',summary:'真实本地项目',position:{x:80,y:140}}}]}});assert.ok(initial.ok(),await initial.text());
 const store=context.service.store,conversation=store.createConversation({owner,title:'画布编辑确认',projectId:project.id,projectVersion:'v1'});
 const run=store.createRun({owner,conversationId:conversation.id,projectId:project.id,projectVersion:'v1',goal:'把当前画布便签标题改为 Agent 修改的设定',idempotencyKey:'canvas-visible-run',maxSteps:10,maxToolCalls:10,deadlineAt:new Date(Date.now()+300000).toISOString()});
 store.transitionRun({owner,runId:run.id,from:['queued'],to:'planning'});
 const args={projectId:project.id,expectedRevision:1,operations:[{type:'node.update',id:'draft:note',fields:{label:'Agent 修改的设定'}}]};
 store.replaceRunSteps({owner,runId:run.id,modelName:'fixture-only',modelMode:'fixture-no-provider',steps:[{title:'读取当前画布',toolName:'mandrama.context.get',toolVersion:'1',arguments:{projectId:project.id}},{title:'修改画布便签',toolName:'mandrama.canvas.update',toolVersion:'1',arguments:args},{title:'读取修改后的画布',toolName:'mandrama.context.get',toolVersion:'1',arguments:{projectId:project.id}}]});
 store.transitionRun({owner,runId:run.id,from:['planning'],to:'running'});
 await context.service.engine.executePendingSteps({owner,role:'admin',runId:run.id});assert.equal(store.getRun(owner,run.id).status,'awaiting_confirmation');assert.equal(writes,0);
 const bundle=await readFile(path.join(out,'canvas-agent-harness.js'),'utf8'),css=await readFile(path.join(out,'canvas-agent-harness.css'),'utf8');
 await page.route('**/canvas-agent-check.js',r=>r.fulfill({contentType:'application/javascript',body:bundle}));
 await page.route('**/canvas-agent-check',r=>r.fulfill({contentType:'text/html',body:`<!doctype html><html lang="zh"><meta charset="utf-8"><link rel="stylesheet" href="/agent-workspace-tokens.css"><style>${css}html,body,#canvasRoot{margin:0;height:100%;width:100%;background:#101213;color:#eee;font:14px system-ui;--hm-color-warning:#c9b57c;--hm-color-agent:#ab9ac9;--hm-font-sans:system-ui}.mandrama-workbench{height:100vh!important}#projectConversationHost{position:fixed;left:14px;top:90px;bottom:70px;width:360px;z-index:40;background:#191919;border:1px solid #444;border-radius:14px;overflow:auto}@media(max-width:600px){#projectConversationHost{width:calc(100vw - 28px);top:80px;bottom:160px}}</style><div id="canvasRoot"></div><div id="projectConversationHost"></div><script>window.acceptanceProject=${JSON.stringify(project).replaceAll('<','\\u003c')}</script><script type="module" src="/canvas-agent-check.js"></script><script type="module">import {initAgentWorkspace} from '/agent-workspace.js';window.fixtureWorkspace=initAgentWorkspace({embedded:true,projectScope:{projectId:${JSON.stringify(project.id)},projectVersion:'v1',projectName:'对话与画布双向验收'}});await window.fixtureWorkspace.setActive(true);</script></html>`}));
 page.on('pageerror',e=>errors.push(e.message));
 if(withoutStream)await page.route('**/api/agent/conversations/**/stream*',r=>r.abort('connectionfailed'));
 await page.goto(base+'/canvas-agent-check');await page.getByText('画布编辑确认',{exact:true}).first().click();
 const approval=page.locator('.agent-approval-card');await approval.getByRole('button',{name:'确认执行',exact:true}).waitFor();
 await approval.getByText('修改画布',{exact:true}).waitFor();await approval.getByText('标题',{exact:true}).waitFor();
 assert.equal((await (await browserContext.request.get(route+'/context')).json()).canvasRevision,1);
 await approval.screenshot({path:path.join(out,'canvas-agent-approval-desktop.png')});
 await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await approval.screenshot({path:path.join(out,'canvas-agent-approval-mobile.png')});await page.setViewportSize({width:1440,height:1000});
 await approval.getByRole('button',{name:'确认执行',exact:true}).click();
 const deadline=Date.now()+10000;while(!['completed','failed_recoverable','failed_terminal'].includes(store.getRun(owner,run.id).status)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,80));
 assert.equal(store.getRun(owner,run.id).status,'completed',JSON.stringify(store.getRun(owner,run.id).error));assert.equal(writes,1);
 const note=page.locator('.react-flow__node[data-id="draft:note"]');await note.getByText('Agent 修改的设定',{exact:true}).waitFor();
 await note.click();const edit=page.getByRole('dialog',{name:'编辑导演便签',exact:true});await edit.getByRole('textbox',{name:'标题',exact:true}).fill('画布手工修改的设定');await edit.getByRole('button',{name:'保存便签',exact:true}).click();
 let seen;for(let i=0;i<40;i++){seen=await execute({owner,role:'admin',toolId:'mandrama.context.get',argumentsValue:{projectId:project.id}});if(seen.result.canvasView.view.freeNodes[0].data.label==='画布手工修改的设定')break;await page.waitForTimeout(100);}
 assert.equal(seen.result.canvasView.view.freeNodes[0].data.label,'画布手工修改的设定','Agent must read the actual manual canvas edit');
 await page.locator('#projectConversationHost').evaluate(el=>el.style.display='none');
 await page.getByRole('button',{name:'布局和状态',exact:true}).click();await page.getByRole('button',{name:'版本历史',exact:true}).click();
 await page.locator('.mw-canvas-versions').screenshot({path:path.join(out,'canvas-agent-history-desktop.png')});
 await page.getByRole('button',{name:'恢复画布版本 r1',exact:true}).click();await note.getByText('初始画布设定',{exact:true}).waitFor();
 const restored=await (await browserContext.request.get(route+'/context')).json();assert.ok(restored.canvasRevision>seen.result.canvasRevision);
 assert.equal(restored.canvasView.view.freeNodes[0].data.label,'初始画布设定');
 await page.screenshot({path:path.join(out,'canvas-agent-restored-desktop.png')});
 await page.reload();await note.getByText('初始画布设定',{exact:true}).waitFor();assert.deepEqual(errors,[]);
 const history=await (await browserContext.request.get(route+'/canvas-history')).json();assert.ok(history.records.some(v=>v.operation==='restore'));
 const report={ok:true,scope:'shipping canvas and Agent workspace + real signed Node/main HTTP + SQLite; model plan fixture only',streamUnavailable:withoutStream,checks:['no write before visible confirmation','one dispatch after confirmation',withoutStream?'snapshot fallback refreshes canvas automatically':'SSE refreshes canvas automatically','manual canvas edit enters Agent context','version history restores a prior snapshot into a new revision','refresh retains restored node','desktop and 390px approval fit','no page errors'],writeDispatches:writes,finalRevision:restored.canvasRevision,versionCount:history.records.length,realProviderCalls:0,paidCalls:0};
 await writeFile(path.join(out,withoutStream?'canvas-agent-fallback-report.json':'canvas-agent-report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
}catch(error){await writeFile(path.join(out,'canvas-agent-failure.json'),JSON.stringify({message:error.message,errors,writeDispatches:writes},null,2));throw error;}
finally{if(browser)await browser.close();if(context)await context.close();if(child)await stopChildProcess(child);}
