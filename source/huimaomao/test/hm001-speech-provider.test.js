import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,mkdir,readFile,writeFile,rm,unlink} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createModelRelayStore} from '../model-relay-store.js';
import {createAudioSourceInspector} from '../src/mandrama/audio-source-inspector.js';
import {createProjectSpeechProvider} from '../src/mandrama/speech-provider.js';

const exec=promisify(execFile),sha=b=>createHash('sha256').update(b).digest('hex');
const ctx={owner:'fixture-owner',actor:'speech-actor',projectId:'speech-project'};
const request={connectionId:'speech-fixture',model:'gpt-4o-mini-tts',text:'  雨停了。\n灯亮了。  ',voice:'alloy',speed:1.25,format:'wav'};
async function setup(t,options={}){
  const directory=await mkdtemp(path.join(os.tmpdir(),'hmm-speech-provider-'));
  const store=createModelRelayStore({dbPath:path.join(directory,'relay.db'),encrypt:async value=>({envelope:'fixture:'+value,fingerprint:'fixture'}),decrypt:async()=> 'fixture-only-speech-key'});await store.initialize();
  t.after(async()=>{store.close();assert.equal(path.dirname(directory),path.resolve(os.tmpdir()));assert.ok(path.basename(directory).startsWith('hmm-speech-provider-'));await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  const config={id:'apimart',displayName:'Isolated TTS catalog',enabled:true,connections:[{id:'speech-fixture',displayName:'Explicit fixture only',enabled:true,compatibilityMode:'apimart',baseUrl:'https://api.apimart.ai/v1',apiKey:'REPLACE_WITH_YOUR_VALUE',models:[{id:'fixture-tts',upstreamModel:request.model,modality:'audio',adapterId:'apimart',enabled:true,operations:['speech_synthesis']}]}]};
  const apply=async()=>{const draft=await store.saveProviderDraft(config,{expectedRevision:(await store.listBundle()).providers.find(p=>p.id==='apimart')?.revision||1});return store.applyProvider('apimart',{expectedRevision:draft.revision});};
  await apply();const sourceFile=path.join(directory,'explicit-synthetic-response.wav');
  await exec('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','sine=frequency=660:duration=1:sample_rate=48000','-c:a','pcm_s16le',sourceFile],{windowsHide:true,timeout:30000});const bytes=await readFile(sourceFile);
  const inspector=createAudioSourceInspector({runCommand:async(binary,args,{timeoutMs}={})=>(await exec(binary,args,{windowsHide:true,timeout:timeoutMs||30000})).stdout});
  const calls=[],gates=[];let denied=false,decodeUnavailable=false;
  const deps={relayStore:store,rootDir:path.join(directory,'private'),authorize:async value=>{if(value.owner!==ctx.owner||value.projectId!==ctx.projectId||denied)throw Object.assign(Error('no current project access'),{statusCode:404});},
    approveExecution:options.noGate?undefined:async value=>{gates.push(value);await options.gate?.(value);return{approved:true,actor:value.actor,projectId:value.projectId,operationId:value.operationId,requestSha256:value.requestSha256};},
    inspectAudio:async value=>{if(decodeUnavailable)throw Object.assign(Error('decoder unavailable'),{statusCode:503});return inspector.inspectBuffer(value);},
    fetch:async(url,init)=>{assert.equal(url,'https://api.apimart.ai/v1/audio/speech','mock replaces the registered endpoint; never a network request');calls.push({url,body:JSON.parse(init.body)});if(options.networkFailure)throw Error('fixture-only-speech-key must never leak');return new Response(options.invalidOutput?Buffer.from('{"error":"not audio"}'):bytes,{headers:{'content-type':'audio/wav'}});}};
  const provider=createProjectSpeechProvider(deps);
  const opDir=id=>path.join(deps.rootDir,sha(ctx.owner),sha(ctx.projectId),sha(id));
  return{provider,deps,store,bytes,calls,gates,apply,opDir,deny:()=>{denied=true;},allow:()=>{denied=false;},decoderUnavailable:value=>{decodeUnavailable=value;}};
}

test('C15 prepare freezes exact text, voice, speed, format and applied model; invalid input and fallback requests make no call',async t=>{
  const f=await setup(t),prepared=await f.provider.prepare(ctx,request);
  assert.deepEqual(prepared.input,request);assert.equal(prepared.sourceTextSha256,sha(request.text));assert.equal(prepared.binding.operation,'speech_synthesis');assert.equal(prepared.binding.providerId,'apimart');
  for(const patch of [{connectionId:''},{model:'unconfigured-model'},{text:'\0bad'},{text:'x'.repeat(4097)},{voice:''},{speed:0},{speed:NaN},{format:'pcm'},{format:'constructor'},{url:'https://other.invalid'}])await assert.rejects(f.provider.prepare(ctx,{...request,...patch}));
  assert.equal(f.calls.length,0);assert.equal(f.gates.length,0);assert.doesNotMatch(JSON.stringify(prepared),/fixture-only-speech-key|api\.apimart/);
});

test('C15 missing host approval/quote/budget gate cannot dispatch or create an operation',async t=>{
  const f=await setup(t,{noGate:true}),prepared=await f.provider.prepare(ctx,request);
  await assert.rejects(f.provider.submit(ctx,'speech-missing-gate',prepared),{statusCode:503});assert.equal(f.calls.length,0);
  await assert.rejects(f.provider.get(ctx,'speech-missing-gate'),{statusCode:404});
});

test('C15 exact registered TTS request archives actual decoded bytes and stays scoped to project, actor and original operation',async t=>{
  const f=await setup(t),prepared=await f.provider.prepare(ctx,request),id='speech-success';
  const done=await f.provider.submit(ctx,id,prepared);assert.equal(done.status,'succeeded');assert.equal(done.relayReceiptPending,false);
  assert.deepEqual(f.calls[0].body,{model:request.model,input:request.text,voice:request.voice,speed:request.speed,response_format:request.format});
  assert.equal(done.output.sha256,sha(f.bytes));assert.deepEqual([done.output.durationMs,done.output.sampleRate,done.output.channels],[1000,48000,1]);
  assert.ok((await f.provider.open(ctx,id)).buffer.equals(f.bytes));
  const restarted=createProjectSpeechProvider(f.deps);assert.equal((await restarted.submit(ctx,id,prepared)).output.sha256,sha(f.bytes));assert.equal(f.calls.length,1);assert.equal(f.gates.length,1);
  await assert.rejects(restarted.submit(ctx,id,await restarted.prepare(ctx,{...request,text:'different approved input'})),{statusCode:409});
  await assert.rejects(restarted.get({...ctx,actor:'another-actor'},id),{statusCode:403});await assert.rejects(restarted.get({...ctx,projectId:'another-project'},id),{statusCode:404});
  f.deny();await assert.rejects(restarted.get(ctx,id),{statusCode:404});f.allow();assert.equal((await restarted.get(ctx,id)).status,'succeeded');
  assert.doesNotMatch(JSON.stringify(done),/fixture-only-speech-key|response\.audio|private|api\.apimart/);
  const evidence=path.resolve('output/verification/hm001-speech-provider');await mkdir(evidence,{recursive:true});
  await writeFile(path.join(evidence,'synthetic-response.wav'),f.bytes);
  await writeFile(path.join(evidence,'executor-success.json'),JSON.stringify({ok:true,layer:'LOCAL_EXECUTOR_FIXTURE_ONLY',prepared,result:done,dispatchedBody:f.calls[0].body,postCount:f.calls.length,gateCalls:f.gates.length,actualProviderCalls:0,actualModelCalls:0,paidCalls:0,speechQualityAccepted:false,note:'Fixed FFmpeg test tone; not actual TTS or a production account quote/budget approval.'},null,2)+'\n');
});

test('C15 changed applied provider revision invalidates a frozen request before dispatch',async t=>{
  const f=await setup(t),prepared=await f.provider.prepare(ctx,request);await f.apply();
  await assert.rejects(f.provider.submit(ctx,'speech-stale-revision',prepared),{statusCode:409});assert.equal(f.calls.length,0);assert.equal(f.gates.length,0);
});

test('C15 uncertain network response recovers only the same operation, including after executor recreation',async t=>{
  const f=await setup(t,{networkFailure:true}),prepared=await f.provider.prepare(ctx,request),id='speech-network-unknown';
  assert.equal((await f.provider.submit(ctx,id,prepared)).status,'unknown');
  const restarted=createProjectSpeechProvider(f.deps);assert.equal((await restarted.get(ctx,id)).status,'unknown');assert.equal((await restarted.submit(ctx,id,prepared)).status,'unknown');
  assert.equal(f.calls.length,1);assert.equal(f.gates.length,1);assert.doesNotMatch(JSON.stringify(await restarted.get(ctx,id)),/fixture-only-speech-key/);
});

test('C15 synchronous audio survives a local relay receipt failure without another POST',async t=>{
  const f=await setup(t),prepared=await f.provider.prepare(ctx,request),id='speech-receipt-failure';
  const finish=f.store.finishMediaOperation;f.store.finishMediaOperation=async()=>{throw Error('local audit unavailable');};
  const result=await f.provider.submit(ctx,id,prepared);assert.equal(result.status,'succeeded');assert.equal(result.relayReceiptPending,true);assert.equal(result.output.sha256,sha(f.bytes));
  f.store.finishMediaOperation=finish;
  await finish(result.operationTaskId,{status:'succeeded'},{actor:ctx.actor});
  assert.equal((await f.provider.get(ctx,id)).relayReceiptPending,false);
  await unlink(path.join(f.opDir(id),'artifact.json'));
  assert.equal((await createProjectSpeechProvider(f.deps).get(ctx,id)).output.sha256,sha(f.bytes));assert.equal(f.calls.length,1);assert.equal(f.gates.length,1);
});

test('C15 decoder outage keeps the synchronous response for a later read without resubmission',async t=>{
  const f=await setup(t),prepared=await f.provider.prepare(ctx,request),id='speech-decoder-outage';f.decoderUnavailable(true);
  await assert.rejects(f.provider.submit(ctx,id,prepared),{statusCode:503});f.decoderUnavailable(false);
  assert.equal((await f.provider.get(ctx,id)).status,'succeeded');assert.equal((await f.provider.submit(ctx,id,prepared)).status,'succeeded');assert.equal(f.calls.length,1);assert.equal(f.gates.length,1);
});

test('C15 audio MIME without real decoded audio cannot become a speech result',async t=>{
  const f=await setup(t,{invalidOutput:true}),prepared=await f.provider.prepare(ctx,request),id='speech-fake-audio';
  const result=await f.provider.submit(ctx,id,prepared);assert.equal(result.status,'failed');assert.equal(result.error.code,'SPEECH_OUTPUT_INVALID');assert.equal(result.error.safeNoSubmission,false);
  await assert.rejects(f.provider.open(ctx,id),{statusCode:409});assert.equal((await f.provider.submit(ctx,id,prepared)).status,'failed');assert.equal(f.calls.length,1);
});

test('C15 concurrent same-operation calls share one exclusive claim and one dispatch',async t=>{
  let release,entered;const waiting=new Promise(r=>{release=r;}),started=new Promise(r=>{entered=r;});
  const f=await setup(t,{gate:async()=>{entered();await waiting;}}),prepared=await f.provider.prepare(ctx,request),id='speech-concurrent';
  const first=f.provider.submit(ctx,id,prepared);await started;
  assert.equal((await f.provider.submit(ctx,id,prepared)).status,'unknown');release();assert.equal((await first).status,'succeeded');
  assert.equal(f.calls.length,1);assert.equal(f.gates.length,1);
});

test('C15 artifact drift refuses a previously successful result without reposting',async t=>{
  const f=await setup(t),prepared=await f.provider.prepare(ctx,request),id='speech-artifact-drift';await f.provider.submit(ctx,id,prepared);
  const changed=Buffer.from(f.bytes);changed[changed.length-1]^=1;await writeFile(path.join(f.opDir(id),'response.audio'),changed);
  await assert.rejects(f.provider.get(ctx,id),{statusCode:409});assert.equal(f.calls.length,1);
});

test('C15 caller draft edits during approval cannot alter the frozen dispatched request',async t=>{
  let release,entered;const waiting=new Promise(r=>{release=r;}),started=new Promise(r=>{entered=r;});
  const f=await setup(t,{gate:async value=>{value.prepared.input.text='host callback copy';entered();await waiting;}}),prepared=await f.provider.prepare(ctx,request),id='speech-frozen-draft';
  const pending=f.provider.submit(ctx,id,prepared);await started;prepared.input.text='caller changed draft';release();
  const result=await pending;assert.equal(result.status,'succeeded');assert.equal(f.calls[0].body.input,request.text);assert.equal(result.sourceTextSha256,sha(request.text));
});

test('C15 provider revision changes during approval are rejected before dispatch',async t=>{
  let f;f=await setup(t,{gate:async()=>f.apply()});const prepared=await f.provider.prepare(ctx,request),id='speech-gate-drift';
  const result=await f.provider.submit(ctx,id,prepared);assert.equal(result.status,'failed');assert.equal(result.error.safeNoSubmission,true);assert.equal(f.calls.length,0);assert.equal(f.gates.length,1);
});

test('C15 revoked project access during approval cannot dispatch and does not claim a refund',async t=>{
  let f;f=await setup(t,{gate:async()=>f.deny()});const prepared=await f.provider.prepare(ctx,request),id='speech-gate-revoked';
  await assert.rejects(f.provider.submit(ctx,id,prepared),{statusCode:404});assert.equal(f.calls.length,0);f.allow();
  const result=await f.provider.get(ctx,id);assert.equal(result.status,'failed');assert.equal(result.error.safeNoSubmission,true);assert.equal(result.refunded,undefined);
});
