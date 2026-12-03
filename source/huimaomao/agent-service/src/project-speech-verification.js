import {createHash} from 'node:crypto';
import {hashCanonicalJson as hash} from './security.js';
import {HttpError} from './errors.js';
import {projectVoiceCapabilities} from '../../src/mandrama/voice-capabilities.js';

const sha=/^[a-f0-9]{64}$/;
const fail=message=>{throw Object.assign(new HttpError(502,'project_speech_receipt_unverified',message),{retryable:false});};
const same=(a,b)=>hash(a??null)===hash(b??null);

// Verify the project record before showing a paid intent or accepting a RunStep.
export function verifySpeechRecord({owner,projectId,result}){
  const r=result?.receipt;
  if(result?.projectId!==projectId||result.actor!==owner||!Number.isSafeInteger(result.revision)||result.revision<1||!result.workspace||!r||r.kind!=='project-speech'||r.actor!==owner||r.projectId!==projectId||r.status!==result.status||!['estimated','approved','submitting','archiving','unknown','succeeded','failed','cancelled'].includes(r.status))fail('配音持久记录未绑定本人项目和修订');
  const original=Object.fromEntries(['kind','operationId','actor','projectId','input','prepared','quote','budgetPolicy','createdAt','expiresAt'].map(k=>[k,r[k]]));original.status='estimated';
  const p=r.prepared,input=r.input,q=r.quote,b=r.budgetPolicy,resourceOwner=result.workspace.kind==='team'?'team:'+result.workspace.teamId:owner;
  if(!p||!input||!q||!b||typeof input.text!=='string'||!input.text.trim()||input.text.length>4096||typeof input.voice!=='string'||!input.voice.trim()||input.voice.length>100||!Number.isFinite(input.speed)||input.speed<.25||input.speed>4||!['mp3','wav','flac','aac','opus'].includes(input.format)||!same(p.input,input)||p.actor!==owner||p.projectId!==projectId||p.binding?.operation!=='speech_synthesis'||p.binding.connectionId!==input.connectionId||p.binding.model!==input.model||!Number.isSafeInteger(p.binding.providerRevision)||p.binding.providerRevision<1||p.sourceTextSha256!==createHash('sha256').update(input.text).digest('hex')||p.requestSha256!==hash({owner:resourceOwner,actor:owner,projectId,binding:p.binding,input})||q.operation!=='speech_synthesis'||q.requestSha256!==p.requestSha256||q.currency!=='CNY'||!Number.isSafeInteger(q.totalMicros)||q.totalMicros<1||!q.sourceReference||b.currency!=='CNY'||!sha.test(b.ledgerProofSha256||'')||!b.scope||!Number.isSafeInteger(b.maximumMicros)||b.maximumMicros<q.totalMicros||b.maximumMicros>10_000_000||r.estimateSha256!==hash(original))fail('配音输入、接入修订、独立报价或原累计预算绑定不一致');
  return r;
}

export function verifyProjectSpeechResult({owner,tool,args,result}){
  if(tool.name==='mandrama.speech.capabilities'){
    if(result?.projectId!==args.projectId||result.actor!==owner||!Number.isSafeInteger(result.revision)||result.operation!=='speech_synthesis'||typeof result.supported!=='boolean'||!Array.isArray(result.models)||result.supported&&(!result.priceConfigured||!result.budgetConfigured||!result.paidEnabled||!result.models.length))fail('配音能力与实际就绪状态不一致');
    for(const [key,value]of Object.entries(projectVoiceCapabilities()))if(!same(result[key],value))fail('音色设计或声音克隆未绑定已接通的独立执行能力');
    return{verified:true,toolId:tool.name,toolVersion:tool.version,status:'capabilities',generated:false};
  }
  const r=verifySpeechRecord({owner,projectId:args.projectId,result}),action=tool.name.slice('mandrama.speech.'.length);
  if(r.operationId!==args.operationId||['estimate','submit'].includes(action)&&!same(r.input,args.input)||['submit','cancel'].includes(action)&&r.estimateSha256!==args.estimateSha256)fail('配音结果与原操作及明确输入不一致');
  if(action==='submit'&&(r.approval?.actor!==owner||r.approval.estimateSha256!==args.estimateSha256||r.approval.inputSha256!==hash(args.input)||r.approval.amountMicros!==r.quote.totalMicros||args.maximumCost!==r.quote.totalMicros/1e6||args.currency!=='CNY'||r.approval.currency!=='CNY'))fail('配音本人批准输入或金额未核对');
  if(r.status==='failed')throw Object.assign(new HttpError(409,'project_speech_failed','配音未完成，请核对原操作'),{retryable:false});
  if(action==='submit'&&r.status!=='succeeded')throw Object.assign(new HttpError(502,'project_speech_submission_incomplete','配音提交结果尚未核清；只查询原操作，禁止自动重投',{receipt:r,nextStep:'mandrama.speech.status'}),{retryable:false});
  if(r.status==='succeeded'){
    const o=r.output,p=r.providerReceipt,a=r.approval,res=r.reservation;
    if(!same(result.output,o)||!o?.assetId||!o.assetVersionId||!sha.test(o.sha256||'')||!Number.isSafeInteger(o.durationMs)||o.durationMs<1||!Number.isSafeInteger(o.sampleRate)||o.sampleRate<1||!Number.isSafeInteger(o.channels)||o.channels<1||p?.status!=='succeeded'||p.actor!==owner||p.projectId!==args.projectId||p.operationId!==r.operationId||p.requestSha256!==r.prepared.requestSha256||p.output?.sha256!==o.sha256||p.output.durationMs!==o.durationMs||p.output.decodeVerified!==true||a?.actor!==owner||a.estimateSha256!==r.estimateSha256||a.inputSha256!==hash(r.input)||a.amountMicros!==r.quote.totalMicros||a.currency!=='CNY'||res?.accepted!==true||res.operationId!==r.operationId||res.requestSha256!==r.prepared.requestSha256||res.estimateSha256!==r.estimateSha256||res.scope!==r.budgetPolicy.scope||res.currency!=='CNY'||!res.ledgerReceiptId||!Number.isSafeInteger(res.cumulativeTotalMicros)||res.cumulativeTotalMicros<r.quote.totalMicros||res.cumulativeTotalMicros>r.budgetPolicy.maximumMicros)fail('配音实际音频版本、解码收据或原预算预留未核对');
  }
  return{verified:true,toolId:tool.name,toolVersion:tool.version,status:r.status,generated:r.status==='succeeded',pending:['submitting','unknown','archiving'].includes(r.status)};
}
