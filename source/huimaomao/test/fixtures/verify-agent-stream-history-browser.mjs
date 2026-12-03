import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const output=path.resolve(import.meta.dirname,'../../output/agent-stream-history-browser');
await mkdir(output,{recursive:true});
const checks=[],errors=[],posts=[];let browser,fixture,lines,page,replays=0;
const check=(value,label)=>{assert.ok(value,label);checks.push(label);};
const finished={id:'run-latest',conversationId:'conversation-1',status:'completed',
 createdAt:'2026-10-29T01:00:00Z',updatedAt:'2026-10-29T01:01:00Z',
 messages:[{id:'user',role:'user',content:'修改时间线并添加便签。'},
 {id:'answer',role:'assistant',content:'已核验完成，历史进度不应覆盖此结果。'}],
 steps:[{id:'write',title:'已核验写入',toolName:'mandrama.timeline.update',status:'completed'}]};
const history=[
 ['run.created',{id:'older-run',status:'planning',createdAt:'2026-10-29T00:00:00Z'},'older-run'],
 ['run.created',{id:'run-latest',status:'planning',createdAt:finished.createdAt},'run-latest'],
 ['plan.updated',{id:'run-latest',status:'running',steps:[],messages:[]},'run-latest'],
 ['step.started',{id:'write',status:'running',title:'旧进度'},'run-latest'],
 ['approval.required',{id:'old-approval',stepId:'write',toolName:'mandrama.timeline.update'},'run-latest']
];
try {
 fixture=spawn(process.execPath,[fileURLToPath(new URL('./agent-workspace-browser-server.js',import.meta.url))],
  {windowsHide:true,env:{...process.env,AGENT_FIXTURE_PORT:'0'},stdio:['ignore','pipe','pipe']});
 fixture.stderr.resume();lines=createInterface({input:fixture.stdout});
 const [{port}]=await Promise.race([once(lines,'line').then(([line])=>[JSON.parse(line)]),once(fixture,'exit').then(()=>{throw Error('FIXTURE_START_FAILED');})]);
 const origin='http://127.0.0.1:'+port;
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
 await page.route('**/api/agent/conversations/*/messages*',route=>{
  assert.equal(route.request().method(),'GET');
  return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({messages:finished.messages,latestRun:finished})});
 });
 await page.route('**/api/agent/conversations/*/stream*',async route=>{
  replays++;await new Promise(resolve=>setTimeout(resolve,120));
  const body=history.map(([type,payload,runId],i)=>`id: ${replays*100+i}\nevent: ${type}\ndata: ${JSON.stringify({type,payload,runId,createdAt:'2026-10-29T01:00:01Z'})}\n\n`).join('');
  await route.fulfill({status:200,contentType:'text/event-stream',body});
 });
 const host=()=>page.locator('#projectConversationHost .agent-workspace-root');
 const state=()=>host().evaluate(el=>el.agentWorkspaceController.getState());
 const open=async()=>{
  await page.goto(origin+'/project',{waitUntil:'domcontentloaded'});
  await page.locator('.agent-project-recent-card').first().click();
  await page.waitForFunction(()=>document.querySelector('#projectConversationHost .agent-workspace-root')?.agentWorkspaceController.getState().activeRun?.status==='completed');
 };
 for(const width of [1440,390]) {
  await page.setViewportSize({width,height:width===390?844:1000});
  const before=replays;await open();
  await page.waitForFunction(()=>document.querySelector('.agent-workspace-root')?.textContent.includes('已核验完成，历史进度不应覆盖此结果。'));
  const deadline=Date.now()+8000;
  while(replays<before+2&&Date.now()<deadline)await page.waitForTimeout(40);
  check(replays>=before+2,`${width}: browser actually reconnects the event stream`);
  await page.waitForTimeout(200);
  check((await state()).activeRun.status==='completed',`${width}: snapshot remains completed after stream history and reconnect read`);
  check(await host().getByText('已核验完成，历史进度不应覆盖此结果。',{exact:true}).isVisible(),`${width}: final answer remains visible`);
  check(await host().getByRole('button',{name:'停止任务',exact:true}).count()===0,`${width}: historical progress cannot restore a cancel button`);
  check(await host().locator('.agent-approval-card').count()===0,`${width}: an old approval cannot reappear`);
  check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${width}: no horizontal overflow`);
  await page.screenshot({path:path.join(output,'completed-history-'+width+'.png'),fullPage:true});
 }
 check(errors.length===0,'no browser errors');
 check(posts.every(p=>p.endsWith('/read')),'replaying progress dispatches no model, approval or business request');
 await writeFile(path.join(output,'report.json'),JSON.stringify({ok:true,checks,replays,posts,errors,modelRequests:0,mediaRequests:0,readAndStreamAreExplicitFixtures:true},null,2)+'\n');
 console.log(JSON.stringify({ok:true,checks,replays,modelRequests:0,mediaRequests:0}));
} catch(error) {
 await writeFile(path.join(output,'report.json'),JSON.stringify({ok:false,checks,replays,error:error.message,modelRequests:0,mediaRequests:0},null,2)+'\n');
 throw error;
} finally {
 await browser?.close();lines?.close();
 if(fixture&&fixture.exitCode===null){const done=once(fixture,'exit');fixture.kill('SIGTERM');await done;}
}
