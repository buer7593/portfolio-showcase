import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {featureHash,featureError} from './main-site-feature-schema.js';

const money=n=>Number.isSafeInteger(n)&&n>=0&&n<=1_000_000_000_000;
const currencies=new Set(['CNY','USD']);
const terminal=new Set(['succeeded','failed','not_submitted']);
const id=value=>typeof value==='string'&&/^[A-Za-z0-9._:-]{1,180}$/.test(value);
export function quoteFeatureMedia({capability,inputs={},rates,now=Date.now()}={}){
 const matches=(Array.isArray(rates)?rates:[]).filter(r=>r&&r.providerId===capability.providerId&&r.connectionId===capability.connectionId&&r.providerRevision===capability.providerRevision&&r.model===capability.model&&r.operation===capability.operation&&(!r.capabilityId||r.capabilityId===capability.id)&&Object.entries(r.when||{}).every(([k,v])=>inputs[k]===v));
 if(matches.length!==1)throw featureError('FEATURE_PRICE_REQUIRED','缺少唯一匹配的有效账户报价，请管理员核对价格证据',409);
 const rate=matches[0];
 if(!id(rate.id)||!currencies.has(rate.currency)||!money(rate.unitMicros)||!rate.sourceReference||typeof rate.sourceReference!=='string'||rate.sourceReference.length>500||!Number.isFinite(Date.parse(rate.verifiedAt))||Date.parse(rate.verifiedAt)>now||!Number.isFinite(Date.parse(rate.expiresAt))||Date.parse(rate.expiresAt)<=now)throw featureError('FEATURE_PRICE_REQUIRED','价格证据无效或已过期，未提交',409);
 let units;
 if(rate.unit==='request')units=1;
 else if(rate.unit==='image'&&capability.operation==='image_generation')units=inputs.n??inputs.numImages??1;
 else if(rate.unit==='second'&&capability.operation==='video_generation')units=Number(inputs.duration??inputs.duration_seconds);
 else if(rate.unit==='character'&&capability.operation==='speech_synthesis'&&typeof inputs.input==='string')units=[...inputs.input].length;
 if(!Number.isSafeInteger(units)||units<1||units>100000||!money(rate.unitMicros*units))throw featureError('FEATURE_PRICE_REQUIRED','当前参数缺少可靠的报价单位或价格计算依据，未提交',409);
 return {quoteId:rate.id,currency:rate.currency,unit:rate.unit,units,unitMicros:rate.unitMicros,totalMicros:rate.unitMicros*units,sourceReference:rate.sourceReference,verifiedAt:rate.verifiedAt,expiresAt:rate.expiresAt,rateSha256:featureHash(rate),costKind:'estimate',actualCostMicros:null};
}

/** Exposure is a conservative project budget hold, never a user wallet debit. */
export function createFeatureMediaLedger({dbPath,now=()=>Date.now()}={}){
 let db;
 const get=(sql,...args)=>db.prepare(sql).get(...args),decode=row=>row?JSON.parse(row.json):null;
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}};
 const event=(runId,kind,value)=>db.prepare('INSERT INTO feature_media_events(runId,kind,json,createdAt) VALUES(?,?,?,?)').run(runId,kind,JSON.stringify(value),new Date(now()).toISOString());
 const row=id=>decode(get('SELECT json FROM feature_media_runs WHERE id=?',id));
 function save(r){r.revision=(r.revision||0)+1;r.updatedAt=new Date(now()).toISOString();db.prepare('UPDATE feature_media_runs SET status=?,exposureMicros=?,json=? WHERE id=?').run(r.status,r.exposureMicros,JSON.stringify(r),r.id);return r;}
 const api={
  async initialize(){if(db)return;if(dbPath!==':memory:')await mkdir(path.dirname(path.resolve(dbPath)),{recursive:true});db=new DatabaseSync(dbPath);db.exec(`PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS feature_media_estimates(id TEXT PRIMARY KEY,actor TEXT NOT NULL,featureId TEXT NOT NULL,expires INTEGER NOT NULL,json TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS feature_media_runs(id TEXT PRIMARY KEY,actor TEXT NOT NULL,featureId TEXT NOT NULL,requestId TEXT NOT NULL,estimateId TEXT NOT NULL UNIQUE,projectOwner TEXT NOT NULL,projectId TEXT NOT NULL,currency TEXT NOT NULL,status TEXT NOT NULL,exposureMicros INTEGER NOT NULL,json TEXT NOT NULL,UNIQUE(actor,featureId,requestId));
   CREATE INDEX IF NOT EXISTS feature_media_project_budget ON feature_media_runs(projectOwner,projectId,currency);
   CREATE TABLE IF NOT EXISTS feature_media_events(id INTEGER PRIMARY KEY,runId TEXT NOT NULL,kind TEXT NOT NULL,json TEXT NOT NULL,createdAt TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS feature_media_budget_baselines(projectOwner TEXT NOT NULL,projectId TEXT NOT NULL,currency TEXT NOT NULL,openingMicros INTEGER NOT NULL,proofSha256 TEXT NOT NULL,PRIMARY KEY(projectOwner,projectId,currency));
   CREATE TRIGGER IF NOT EXISTS feature_media_budget_baselines_no_update BEFORE UPDATE ON feature_media_budget_baselines BEGIN SELECT RAISE(ABORT,'immutable opening evidence');END;
   CREATE TRIGGER IF NOT EXISTS feature_media_budget_baselines_no_delete BEFORE DELETE ON feature_media_budget_baselines BEGIN SELECT RAISE(ABORT,'immutable opening evidence');END;
   CREATE TRIGGER IF NOT EXISTS feature_media_events_no_update BEFORE UPDATE ON feature_media_events BEGIN SELECT RAISE(ABORT,'append-only ledger');END;
   CREATE TRIGGER IF NOT EXISTS feature_media_events_no_delete BEFORE DELETE ON feature_media_events BEGIN SELECT RAISE(ABORT,'append-only ledger');END;`);},
  estimate(input){
   if(typeof input.actor!=='string'||!input.actor.trim()||input.actor.length>80||!id(input.featureId)||!id(input.projectId)||!input.projectOwner||!money(input.quote?.totalMicros))throw featureError('FEATURE_ESTIMATE','项目估价上下文无效');
   const e={...input,id:randomUUID(),inputHash:featureHash(input.inputs),createdAt:new Date(now()).toISOString(),expiresAt:Math.min(Date.parse(input.quote.expiresAt),now()+10*60*1000)};e.sha256=featureHash(e);
   db.prepare('INSERT INTO feature_media_estimates VALUES(?,?,?,?,?)').run(e.id,e.actor,e.featureId,e.expiresAt,JSON.stringify(e));return e;
  },
  getEstimate(estimateId,actor,featureId){const e=decode(get('SELECT json FROM feature_media_estimates WHERE id=? AND actor=? AND featureId=?',estimateId,actor,featureId));if(!e)throw featureError('FEATURE_ESTIMATE','估价不存在或无权使用',404);return e;},
  exposure(owner,projectId,currency){const opening=get('SELECT openingMicros FROM feature_media_budget_baselines WHERE projectOwner=? AND projectId=? AND currency=?',owner,projectId,currency)?.openingMicros||0;const value=opening+get('SELECT COALESCE(SUM(exposureMicros),0) total FROM feature_media_runs WHERE projectOwner=? AND projectId=? AND currency=?',owner,projectId,currency).total;if(!Number.isSafeInteger(value)||value<0)throw featureError('FEATURE_LEDGER','项目累计费用需人工核对',409);return value;},
  budget(e,p){
   if(!p||p.owner!==e.projectOwner||p.projectId!==e.projectId||p.currency!==e.quote.currency||!money(p.limitMicros)||!money(p.openingExposureMicros)||!/^([a-f0-9]{64})$/.test(p.proofSha256||'')||!/^([a-f0-9]{64})$/.test(p.openingProofSha256||''))throw featureError('FEATURE_BUDGET_REQUIRED','缺少项目预算或原累计占用的核对证据；不能默认从零开始',409);
   if(get('SELECT id FROM feature_media_runs WHERE projectOwner=? AND projectId=? AND currency<>? LIMIT 1',e.projectOwner,e.projectId,p.currency))throw featureError('FEATURE_BUDGET_REQUIRED','项目账本币种冲突，禁止隐式换汇',409);
   const baseline=get('SELECT openingMicros,proofSha256 FROM feature_media_budget_baselines WHERE projectOwner=? AND projectId=? AND currency=?',e.projectOwner,e.projectId,p.currency);
   if(baseline&&(baseline.openingMicros!==p.openingExposureMicros||baseline.proofSha256!==p.openingProofSha256))throw featureError('FEATURE_BUDGET_BASELINE','期初费用凭证与原账本冲突，不能重置累计占用',409);
   const exposureMicros=api.exposure(e.projectOwner,e.projectId,p.currency)+(baseline?0:p.openingExposureMicros);
   if(exposureMicros+e.quote.totalMicros>p.limitMicros)throw featureError('FEATURE_BUDGET_EXCEEDED','项目预算不足；未知费用和未核对金额仍占用预算',409);
   return {limitMicros:p.limitMicros,openingExposureMicros:p.openingExposureMicros,exposureMicros,remainingMicros:p.limitMicros-exposureMicros,currency:p.currency};
  },
  prior(actor,featureId,requestId){return decode(get('SELECT json FROM feature_media_runs WHERE actor=? AND featureId=? AND requestId=?',actor,featureId,requestId));},
  reserve(input){return tx(()=>{
   const e=api.getEstimate(input.estimateId,input.actor,input.featureId),hash=featureHash(input.inputs);
   if(input.estimateSha256!==e.sha256||input.maximumCostMicros!==e.quote.totalMicros||input.currency!==e.quote.currency||input.feeConfirmed!==true)throw featureError('FEATURE_CONFIRMATION','请确认与估价一致的金额、币种和费用证据',409);
   if(e.projectId!==input.projectId||e.capability.id!==input.capabilityId||e.inputHash!==hash)throw featureError('FEATURE_CONFIRMATION','项目、模型或参数已变化，请重新估价确认',409);
   if(!id(input.requestId)||input.requestId.length<8)throw featureError('FEATURE_REQUEST_ID','请求编号无效');
   const old=api.prior(input.actor,input.featureId,input.requestId);
   if(old){if(old.estimateId!==e.id||old.inputHash!==hash)throw featureError('FEATURE_IDEMPOTENCY','请求编号已被不同项目、模型或输入使用',409);return {fresh:false,run:old};}
   if(get('SELECT id FROM feature_media_runs WHERE estimateId=?',e.id))throw featureError('FEATURE_IDEMPOTENCY','本次确认已提交，请查询原请求，不能更换请求编号重发',409);
   if(e.expiresAt<=now())throw featureError('FEATURE_ESTIMATE_EXPIRED','估价已过期，请重新确认',409);
   const p=input.policy;
   const budget=api.budget(e,p);
   db.prepare('INSERT OR IGNORE INTO feature_media_budget_baselines VALUES(?,?,?,?,?)').run(e.projectOwner,e.projectId,p.currency,p.openingExposureMicros,p.openingProofSha256);
   const upscale=e.capability.operation==='image_upscale';
   const run={...e,id:'feature-media-'+randomUUID(),estimateId:e.id,estimateSha256:e.sha256,requestId:input.requestId,status:'reserved',quote:e.quote,exposureMicros:e.quote.totalMicros,actualCostMicros:null,settlementStatus:'reserved',budgetProofSha256:p.proofSha256,
    ...(upscale?{cumulativeReservedMicros:budget.exposureMicros+e.quote.totalMicros}:{}),quotaKind:upscale||e.capability.operation==='image_generation'?'image':e.capability.operation==='video_generation'?'video':'audio',quotaUnits:e.capability.operation==='image_generation'?(e.inputs.n??e.inputs.numImages??1):1,revision:1,createdAt:new Date(now()).toISOString()};delete run.sha256;
   db.prepare('INSERT INTO feature_media_runs VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(run.id,run.actor,run.featureId,run.requestId,e.id,run.projectOwner,run.projectId,p.currency,run.status,run.exposureMicros,JSON.stringify(run));event(run.id,'reserved',{amountMicros:run.exposureMicros,currency:p.currency,estimateSha256:e.sha256,budgetProofSha256:p.proofSha256});return {fresh:true,run};
  });},
  get(runId,actor,featureId){const r=row(runId);if(!r||r.actor!==actor||r.featureId!==featureId)throw featureError('FEATURE_TASK_NOT_FOUND','任务不存在或无权访问',404);return r;},
  list(actor,featureId){return db.prepare('SELECT json FROM feature_media_runs WHERE actor=? AND featureId=? ORDER BY rowid DESC LIMIT 20').all(actor,featureId).map(decode);},
  artifact(runId,featureId){const r=row(runId);if(!r||r.featureId!==featureId||r.status!=='succeeded')throw featureError('FEATURE_ARTIFACT','项目产物不存在',404);return r;},
  projectArtifacts(owner,projectId){return db.prepare("SELECT json FROM feature_media_runs WHERE projectOwner=? AND projectId=? AND status='succeeded' ORDER BY rowid DESC LIMIT 200").all(owner,projectId).map(decode);},
  update(runId,change){return tx(()=>{const r=row(runId);if(!r)throw featureError('FEATURE_TASK_NOT_FOUND','任务不存在',404);if(terminal.has(r.status))return r;if(change.resultReceipt&&r.resultReceipt){if(featureHash(change.resultReceipt)!==featureHash(r.resultReceipt))throw featureError('FEATURE_RESULT_IMMUTABLE','原生成结果已保存，不能用新轮询结果覆盖',409);return r;}const allowed=['status','resultReceipt','assets','textArtifact','error','upstreamTaskId','safeNoSubmission'];if(Object.keys(change).some(k=>!allowed.includes(k)))throw featureError('FEATURE_LEDGER','不允许变更原始任务绑定');if(change.status==='running'&&!['reserved','submitting','running'].includes(r.status))return r;return save({...r,...change});});},
  releaseUnsubmitted(runId,proof){return tx(()=>{const r=row(runId);if(!r||!['reserved','submitting'].includes(r.status)||proof?.safeNoSubmission!==true)throw featureError('FEATURE_LEDGER','没有明确未提交证据，不能释放预算',409);r.status='not_submitted';r.error='未向上游提交，可重新估价后发起新操作';r.safeNoSubmission=true;r.exposureMicros=0;r.settlementStatus='released';event(r.id,'released_before_submission',{reason:String(proof.reason||'local rejection').slice(0,200)});return save(r);});},
  settle(runId,evidence){return tx(()=>{
   const r=row(runId);if(!r||!id(evidence?.receiptId)||!/^([a-f0-9]{64})$/.test(evidence?.sha256||'')||!evidence.sourceReference||evidence.requestId!==r.requestId||evidence.currency!==r.quote.currency||!money(evidence.amountMicros))throw featureError('FEATURE_SETTLEMENT','缺少与原请求对应的实付核对证据',409);
   const hash=featureHash(evidence),prior=get("SELECT json FROM feature_media_events WHERE runId=? AND kind='settled'",runId);
   if(prior){if(JSON.parse(prior.json).evidenceSha256!==hash)throw featureError('FEATURE_SETTLEMENT','结算证据与原记录冲突',409);return r;}
   // Record real overruns truthfully; future reservations see the larger exposure.
   r.actualCostMicros=evidence.amountMicros;r.exposureMicros=evidence.amountMicros;r.settlementStatus='settled';event(runId,'settled',{...evidence,evidenceSha256:hash});return save(r);
  });},
  markEstimate(runId){return tx(()=>{const r=row(runId);if(r.settlementStatus==='reserved'){r.settlementStatus='awaiting_reconciliation';event(runId,'awaiting_reconciliation',{estimatedMicros:r.quote.totalMicros,actualCostMicros:null});return save(r);}return r;});},
  claimWork(runId,kind){return tx(()=>{const r=row(runId);if(!r||terminal.has(r.status)||(r.workLease?.expiresAt>now()))return null;const token=randomUUID();r.workLease={kind,token,expiresAt:now()+120000};save(r);return token;});},
  releaseWork(runId,token){return tx(()=>{const r=row(runId);if(r?.workLease?.token===token){delete r.workLease;save(r);}});},
  events(runId){return db.prepare('SELECT kind,json,createdAt FROM feature_media_events WHERE runId=? ORDER BY id').all(runId).map(r=>({...r,value:JSON.parse(r.json)}));},
  close(){db?.close();db=null;}
 };return api;
}
