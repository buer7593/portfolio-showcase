import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {AgentCoreClient} from '../src/agent-core-client.js';
import {ModelProvider} from '../src/model-provider.js';
import {ToolRegistry} from '../src/tool-registry.js';
import {loadConfig} from '../src/config.js';

async function fixture(t) {
 const child=spawn('python',['-u',fileURLToPath(new URL('../../test/fixtures/core-message-contract-server.py',import.meta.url))],{windowsHide:true,stdio:['pipe','pipe','pipe']});
 child.stderr.resume();
 const lines=createInterface({input:child.stdout});
 const timer=setTimeout(()=>child.kill(),10000);
 const ready=await Promise.race([once(lines,'line').then(([line])=>JSON.parse(line)),once(child,'exit').then(()=>{throw Error('KERNEL_FIXTURE_START_FAILED');})]);
 clearTimeout(timer);
 t.after(async()=>{const exited=once(child,'exit');child.stdin.end();await exited;lines.close();});
 const config=loadConfig({AGENT_INTERNAL_TOKEN:'test-service-token-1234567890',
  AGENT_OWNER_SECRET:'test-signing-secret-that-is-at-least-32-characters',
  AGENT_MODEL_API_KEY:'fixture-only',AGENT_CORE_ENABLED:'1',AGENT_CORE_FALLBACK_ENABLED:'0'});
 return {config,baseUrl:ready.baseUrl};
}

test('real kernel keeps signed account role separate from user and assistant message roles',async t=>{
 const {config,baseUrl}=await fixture(t),seen=[];
 const client=new AgentCoreClient({config,fetchImplementation:async(url,options)=>{
  seen.push({role:options.headers['x-agent-role'],body:JSON.parse(options.body)});
  return fetch(baseUrl+new URL(url).pathname,options);
 }});
 const identity={owner:'wire-owner',role:'admin'};
 await client.ensureConversation({...identity,conversationId:'wire-conversation',projectId:'project-wire'});
 await client.appendMessage({...identity,conversationId:'wire-conversation',messageId:'user-message',messageRole:'user',content:'read then continue'});
 await client.appendMessage({...identity,conversationId:'wire-conversation',messageId:'assistant-message',messageRole:'assistant',content:'verified final answer'});
 const result=await client.buildContext({...identity,conversationId:'wire-conversation',projectId:'project-wire'});
 assert.deepEqual(result.context.messages.map(m=>m.role),['user','assistant']);
 assert.equal(seen[1].role,'admin');assert.equal(seen[1].body.role,'user');
 assert.equal(seen[2].role,'admin');assert.equal(seen[2].body.role,'assistant');
 await assert.rejects(client.appendMessage({owner:'other-owner',role:'admin',conversationId:'wire-conversation',messageId:'cross-owner',messageRole:'user',content:'forbidden'}));
 const count=seen.length;
 assert.throws(()=>client.appendMessage({...identity,conversationId:'wire-conversation',messageRole:'admin',content:'invalid'}),{code:'invalid_message_role'});
 assert.equal(seen.length,count);
});

test('real kernel and Node provider continue from a read through a write to a final answer',async t=>{
 const {config,baseUrl}=await fixture(t),requests=[];
 const provider=new ModelProvider({config,toolRegistry:new ToolRegistry(),fetchImplementation:async(url,options)=>{
  if(new URL(url).port==='3014')return fetch(baseUrl+new URL(url).pathname,options);
  const body=JSON.parse(options.body);requests.push(body);
  assert.match(body.messages[0].content,/displays an approval card/);
  assert.match(body.messages[0].content,/runtime pauses before dispatch/);
  assert.match(body.messages[0].content,/mandrama\.canvas\.update/);
  if(requests.length===1)return Response.json({choices:[{message:{role:'assistant',content:null,tool_calls:[{id:'context-call',type:'function',function:{name:'grsai_mandrama_d_context_d_get',arguments:JSON.stringify({projectId:'project-loop'})}}]}}]});
  assert.ok(body.messages.some(m=>m.role==='tool'));
  if(requests.length===2)return Response.json({choices:[{message:{role:'assistant',content:null,tool_calls:[{id:'write-call',type:'function',function:{name:'grsai_mandrama_d_canvas_d_update',arguments:JSON.stringify({projectId:'project-loop',expectedRevision:0,operations:[]})}}]}}]});
  return Response.json({choices:[{message:{role:'assistant',content:'Both tools were verified.'}}]});
 }});
 const identity={owner:'loop-owner',role:'user',runId:'real-http-loop'};
 const first=await provider.createPlan({...identity,goal:'Use mandrama.context.get then mandrama.canvas.update and verify the result.',conversationId:'loop-conversation',projectId:'project-loop',projectVersion:'1',isComplex:false});
 assert.equal(first.mode,'tool_calling+python_loop');
 assert.equal(first.plan.steps[0].toolName,'mandrama.context.get');
 const second=await provider.continueLoop({...identity,results:[{callId:first.plan.steps[0].expectedState.kernelCallId,result:{ok:true,revision:1}}]});
 assert.equal(second.plan.steps[0].toolName,'mandrama.canvas.update');
 assert.equal(second.loopStatus,'awaiting_tools');
 const final=await provider.continueLoop({...identity,results:[{callId:second.plan.steps[0].expectedState.kernelCallId,result:{ok:true,verified:true}}]});
 assert.equal(final.loopStatus,'completed');assert.equal(final.finalText,'Both tools were verified.');
 assert.equal(requests.length,3);assert.equal(provider.lastCoreMode,'active_loop');
});
