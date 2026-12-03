import {WORKFLOW_RESULT_KINDS} from './canvas-node-capabilities.js?v=20261105-workflow-results-v1';
const terminal=new Set(['prepared','estimated','saved','returned','completed']);
const states={'script-saved':'saved','shots-saved':'saved','shot-plan-saved':'saved','constraints-prepared':'prepared','estimate':'estimated','text-returned':'returned','image-generated':'completed','previs-saved':'saved'};
const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const MAX_WORKFLOW_INPUT_JSON=48000;
function validProof(kind,p){
  if(!p?.projectId||!p.instanceId||!p.key)return false;
  if(['script-saved','shots-saved','shot-plan-saved'].includes(kind))return Boolean(p.episodeId&&sha(p.contentSha256)&&Number.isSafeInteger(p.revision));
  if(kind==='estimate')return Boolean(p.episodeId&&p.estimateId&&sha(p.estimateSha256));
  if(['image-generated','previs-saved'].includes(kind))return Array.isArray(p.assets)&&p.assets.length>0&&p.assets.every(a=>a.assetId&&sha(a.sha256)&&(kind!=='image-generated'||a.sourceType==='generation'));
  return true;
}
export function workflowInput(input){return {key:input.key,content:String(input.content||'').slice(0,12000),style:String(input.style||'').slice(0,2000),modelId:String(input.modelId||'').slice(0,100),ratio:String(input.ratio||'').slice(0,24),resolution:String(input.resolution||'').slice(0,24),outputCount:Math.max(1,Math.min(4,Number(input.outputCount)||1)),assetIds:(input.assetIds||[]).slice(0,20).map(v=>String(v).slice(0,160))};}
export function resetWorkflowResult(workflow,instanceId,content=workflow.content){return {...workflow,instanceId,content,state:'draft',result:'',error:'',assetIds:[],outputAssetIds:[],completion:null,pendingInput:'',runId:'',episodeId:''};}
export function pendingWorkflowInput(workflow){
  if(!workflow.pendingInput)return null;
  try{const input=JSON.parse(workflow.pendingInput);if(input.key!==workflow.key||JSON.stringify(workflowInput(input))!==workflow.pendingInput)throw Error();return input;}
  catch{throw Error('原工作流输入记录无法读取，请保留记录并核对原操作');}
}
export function normalizeWorkflowCompletion(workflow){
  const c=workflow.completion;
  if(!c){return {...workflow,state:terminal.has(workflow.state)?'uncertain':workflow.state};}
  const allowed=c.kind===WORKFLOW_RESULT_KINDS[workflow.key]||c.kind==='estimate'&&workflow.key==='video';
  const valid=allowed&&Boolean(String(workflow.result||'').trim())&&typeof c.inputJson==='string'&&c.inputJson.length<=MAX_WORKFLOW_INPUT_JSON&&validProof(c.kind,c.proof)&&c.proof.instanceId===workflow.instanceId&&c.proof.key===workflow.key;
  if(!valid)return {...workflow,completion:null,state:'uncertain'};
  if(c.inputJson!==JSON.stringify(workflowInput(workflow)))return {...workflow,state:['running','uncertain'].includes(workflow.state)?workflow.state:'stale'};
  return terminal.has(workflow.state)?{...workflow,state:states[c.kind]}:workflow;
}
export function completeWorkflowResult(input,result){
  const kind=result?.kind,proof=result?.proof;
  if(!(kind===WORKFLOW_RESULT_KINDS[input.key]||kind==='estimate'&&input.key==='video')||!states[kind]||!String(result.result||'').trim()||!validProof(kind,proof)||proof?.projectId!==input.projectId||proof?.instanceId!==input.instanceId||proof?.key!==input.key)throw Error('工作流结果缺少匹配的产物记录，请核对原操作');
  if(['script-saved','shots-saved','shot-plan-saved'].includes(kind)&&(!proof.episodeId||!sha(proof.contentSha256)||!Number.isSafeInteger(proof.revision)))throw Error('工作流结果缺少匹配的产物记录，请核对原操作');
  if(kind==='estimate'&&(!proof.episodeId||!proof.estimateId||!sha(proof.estimateSha256)))throw Error('工作流结果缺少匹配的产物记录，请核对原操作');
  if(['image-generated','previs-saved'].includes(kind)&&(!Array.isArray(proof.assets)||!proof.assets.length||proof.assets.some(a=>!a.assetId||!sha(a.sha256)||(kind==='image-generated'&&a.sourceType!=='generation'))))throw Error('工作流结果缺少匹配的产物记录，请核对原操作');
  return {...result,state:states[kind],completion:{kind,inputJson:JSON.stringify(workflowInput(input)),proof:structuredClone(proof)},pendingInput:'',outputAssetIds:(proof.assets||[]).map(a=>a.assetId)};
}
// Canvas metadata cannot promote a prepared plan to an authoritative result.
export function verifiedWorkflowState(workflow,project){
  const w=normalizeWorkflowCompletion(workflow);if(!terminal.has(w.state))return w;
  const c=w.completion,p=c?.proof;if(!p||p.projectId!==project.id)return {...w,state:'uncertain'};
  const ep=project.episodes?.find(e=>e.id===p.episodeId);
  let valid=true;
  if(['script-saved','shots-saved','shot-plan-saved'].includes(c.kind))valid=project.canvasWorkflowBindings?.[w.instanceId]===ep?.id&&ep?.script?.sha256===p.contentSha256;
  if(c.kind==='estimate')valid=Boolean(ep?.dynamic?.estimates?.some(e=>e.id===p.estimateId&&e.sha256===p.estimateSha256));
  if(['image-generated','previs-saved'].includes(c.kind)){
    const assets=[...(project.freeAssets||[]),...(project.episodes||[]).flatMap(e=>e.assets||[])];
    valid=Array.isArray(p.assets)&&p.assets.length>0&&p.assets.every(binding=>assets.some(a=>(a.id===binding.assetId||a.libraryAssetId===binding.assetId)&&a.sha256===binding.sha256&&a.projectId===project.id&&(c.kind!=='image-generated'||a.sourceType==='generation')));
  }
  return valid?w:{...w,state:'uncertain'};
}
