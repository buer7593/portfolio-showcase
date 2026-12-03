import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';

async function fixture(t,{bulk=false}={}){
  const root=path.resolve(import.meta.dirname,'../public');
  const server=http.createServer(async(req,res)=>{const file=path.resolve(root,req.url==='/'?'monitor.html':req.url.split('?')[0].slice(1));if(!file.startsWith(root+path.sep))return res.writeHead(404).end();try{res.setHeader('Content-Type',{'.html':'text/html','.js':'application/javascript','.css':'text/css'}[path.extname(file)]||'application/octet-stream');res.end(await readFile(file));}catch{res.writeHead(404).end();}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
  const browser=await chromium.launch({channel:'chrome',headless:true});t.after(()=>browser.close());const page=await browser.newPage();
  const control={fail:false,hold:false,release:null,requests:0,heads:0,lastCursor:null};
  await page.addInitScript(()=>{const schedule=window.setInterval;window.setInterval=(fn,ms,...args)=>{if(ms===60000)window.__adminAutoRefresh=()=>fn(...args);return schedule(fn,ms,...args);};});
  const task=(projectKey,title,id)=>({taskKey:`HM-20261104-${id}`,title,namespace:'HM',projectKey,module:'测试',stage:'deployment',status:'deployed',completionState:'completed',revision:1,priority:'medium',riskLevel:'low',createdAt:'2026-11-04T00:00:00Z',updatedAt:'2026-11-04T00:00:00Z'});
  await page.route('**/api/admin/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/api/admin/task-projects')return route.fulfill({json:{items:[{projectKey:'alpha',name:'项目甲',totalCount:80},{projectKey:'beta',name:'项目乙',totalCount:80}]}});
    if(url.pathname==='/api/admin/tasks'){
      const key=url.searchParams.get('projectKey')||'alpha';
      if(url.searchParams.get('completion')==='unfinished')return route.fulfill({json:{items:[],total:0}});
      if(url.searchParams.has('cursor')){control.requests++;control.lastCursor=url.searchParams.get('cursor');if(control.hold)await new Promise(resolve=>control.release=resolve);if(control.fail)return route.fulfill({status:503,json:{error:'历史暂时不可用'}});if(bulk){const third=control.lastCursor==='third-page',start=third?1100:1050;return route.fulfill({json:{items:Array.from({length:50},(_,i)=>task(key,'历史任务'+(start+i),String(start+i))),total:control.heads>1?151:150,nextCursor:third?null:'third-page'}});} return route.fulfill({json:{items:[task(key,'旧项目追加记录','902')],total:80,nextCursor:null}});}
      control.heads++;if(bulk){const items=Array.from({length:50},(_,i)=>task(key,'历史任务'+(1000+i),String(1000+i)));if(control.heads>1){items.pop();items.unshift(task(key,'新增历史任务','999'));}return route.fulfill({json:{items,total:control.heads>1?151:150,nextCursor:'next-page'}});}
      return route.fulfill({json:{items:[task(key,key==='alpha'?'甲历史任务':'乙历史任务','901')],total:80,nextCursor:'next-page'}});
    }
    return route.fulfill({json:{items:[],users:[],invites:[],providers:[],routes:[],config:{}}});
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/#tasks`);await page.waitForFunction(()=>!document.querySelector('#refreshButton').disabled);
  return{page,control};
}

test('历史搜索明确匹配数、总数和继续加载范围',async t=>{
  const{page}=await fixture(t);await page.locator('#taskSearch').fill('不存在的任务');
  await page.waitForFunction(()=>document.querySelector('.task-history-heading').textContent.includes('已加载 0 条匹配记录'));
  assert.match(await page.locator('.task-history-heading').innerText(),/已加载.*0.*80/s);
  assert.match(await page.locator('.task-history-group').innerText(),/已加载记录/);
});

test('历史分页失败在列表原位提示并可直接重试',async t=>{
  const{page,control}=await fixture(t);control.fail=true;await page.locator('.task-history-more').click();
  await page.locator('.task-history-group [role="alert"]').waitFor();
  assert.match(await page.locator('.task-history-group [role="alert"]').innerText(),/历史暂时不可用/);
  control.fail=false;await page.getByRole('button',{name:'重试加载',exact:true}).click();await page.getByRole('button',{name:'旧项目追加记录',exact:true}).waitFor();
  assert.equal(await page.locator('.task-history-group [role="alert"]').count(),0);
});

test('切换项目后忽略旧分页响应',async t=>{
  const{page,control}=await fixture(t);control.hold=true;await page.locator('.task-history-more').click();
  await page.waitForFunction(()=>document.querySelector('.task-history-more').disabled);
  await page.getByRole('button',{name:/项目乙/}).click();await page.getByRole('button',{name:'乙历史任务',exact:true}).waitFor();
  assert.ok(control.release);const response=page.waitForResponse(r=>new URL(r.url()).searchParams.has('cursor'));control.hold=false;control.release();
  await(await response).finished();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.locator('.task-history-more').count(),1,'旧响应不得覆盖新项目的分页游标');
  assert.equal(await page.getByRole('button',{name:'乙历史任务',exact:true}).count(),1);
  assert.equal(await page.getByRole('button',{name:'旧项目追加记录',exact:true}).count(),0);
});


test('自动刷新保留已加载100条、当前搜索和旧游标，并合入新历史',{timeout:30000},async t=>{
 const {page,control}=await fixture(t,{bulk:true});await page.locator('.task-history-more').click();await page.waitForFunction(()=>document.querySelector('.task-history-heading').textContent.includes('已加载 100 条'));
 await page.locator('#taskSearch').fill('历史任务1099');await page.getByRole('button',{name:'历史任务1099',exact:true}).waitFor();await page.evaluate(async()=>{await window.__adminAutoRefresh();});
 assert.equal(await page.locator('#taskSearch').inputValue(),'历史任务1099');await page.getByRole('button',{name:'历史任务1099',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'历史任务1099',exact:true}).count(),1);assert.match(await page.locator('.task-history-heading').innerText(),/已加载 1 条.*151/s);
 await page.locator('#taskSearch').fill('');await page.waitForFunction(()=>document.querySelector('.task-history-heading').textContent.includes('已加载 101 条'));await page.locator('.task-history-more').click();await page.waitForFunction(()=>document.querySelector('.task-history-heading').textContent.includes('已加载 151 条'));assert.equal(control.lastCursor,'third-page');
});
test('自动刷新不吞掉分页失败与重试入口',{timeout:30000},async t=>{
 const {page,control}=await fixture(t);control.fail=true;await page.locator('.task-history-more').click();await page.getByRole('button',{name:'重试加载',exact:true}).waitFor();await page.evaluate(async()=>{await window.__adminAutoRefresh();});
 assert.match(await page.locator('.task-history-group [role="alert"]').innerText(),/历史暂时不可用/);control.fail=false;await page.getByRole('button',{name:'重试加载',exact:true}).click();await page.getByRole('button',{name:'旧项目追加记录',exact:true}).waitFor();
});
test('自动刷新不取消同项目正在读取的后续页',{timeout:30000},async t=>{
 const {page,control}=await fixture(t);control.hold=true;await page.locator('.task-history-more').click();await page.evaluate(async()=>{await window.__adminAutoRefresh();});assert.equal(await page.locator('.task-history-more').isDisabled(),true);
 assert.ok(control.release);control.hold=false;control.release();await page.getByRole('button',{name:'旧项目追加记录',exact:true}).waitFor();
});
