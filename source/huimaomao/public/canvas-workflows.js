import {normalizeWorkflowCompletion,MAX_WORKFLOW_INPUT_JSON} from './canvas-workflow-results.js?v=20261105-workflow-results-v1';
// One catalog is shared by homepage entry intents and the original project canvas.
export const CANVAS_WORKFLOWS = Object.freeze([
  {key:'script',title:'剧本资产管理',input:'剧本与内容',config:'剧本工作流',output:'剧本与素材',action:'保存剧本',hint:'编辑剧本并保存到当前项目的独立故事单元。'},
  {key:'storyboard',title:'分镜制作',input:'镜头描述',config:'分镜工作流',output:'分镜清单',action:'保存分镜',hint:'每行一个镜头，编辑后保存为真实分镜记录。'},
  {key:'image',title:'生图辅助',input:'画面描述',config:'生图设置',output:'生成图片',action:'生成图片',hint:'设置提示词和参考素材，使用主站生图服务。'},
  {key:'video',title:'视频优化',input:'视频与镜头描述',config:'镜头优化设置',output:'动态镜头方案',action:'保存镜头方案',hint:'整理镜头动作、时长与模型参数；支持镜头估价，不含超分或修复。'},
  {key:'style',title:'美学风格',input:'风格描述',config:'风格参数',output:'风格参考',action:'应用风格',hint:'保存色彩、材质与光影要求，连接到生图节点使用。'},
  {key:'prompt',title:'模型提示词优化',input:'原始提示词',config:'模型优化设置',output:'优化提示词',action:'优化提示词',hint:'调用已接入模型的提示词优化服务。'}
]);
const EXTRA=[{key:'character',title:'设计角色',input:'角色设定',config:'角色生成设置',output:'角色图片',action:'生成角色',hint:'保持角色设定，使用主站生成服务和参考图。'},
  {key:'previs',title:'3D预演台',input:'场景说明',config:'3D预演编辑',output:'预演画面',action:'打开3D预演',hint:'摆放物体、调整相机并保存预演画面。'}];
export function workflowForIntent(intent){const key=({story:'script',assets:'script'})[intent]||intent;return [...CANVAS_WORKFLOWS,...EXTRA].find(w=>w.key===key)||null;}
export function createWorkflowGraph(key,{id,position={x:140,y:180},content='',generationOptions={}}={}){
  const spec=workflowForIntent(key);if(!spec)throw Error('未知工作流');
  if(!id)throw Error('缺少工作流实例标识');
  const nodes=['input','config','output'].map((role,i)=>({id:`draft:${id}:${role}`,type:role==='output'&&['image','character','previs'].includes(spec.key)?'image':'text',position:{x:position.x+i*340,y:position.y},data:{userCreated:true,label:spec[role],status:'draft',stageId:'unorganized',workflow:{key:spec.key,instanceId:id,role,state:'draft',content:role==='input'?content:'',modelId:generationOptions.modelId||'gpt-image-2',ratio:generationOptions.ratio||'16:9',resolution:generationOptions.resolution||'1K',outputCount:generationOptions.outputCount||1,style:'',assetIds:[]},presentation:{summary:role==='output'?'等待工作流执行':spec.hint,prompt:role==='input'?content:''}}}));
  return {nodes,edges:nodes.slice(1).map((n,i)=>({id:`${id}:link:${i}`,source:nodes[i].id,target:n.id}))};
}
export function normalizeWorkflow(value){
  if(!value||!workflowForIntent(value.key))return undefined;
  const str=(v,n)=>String(v||'').slice(0,n);
  const proof=value.completion?.proof;
  const completion=value.completion&&proof?{kind:str(value.completion.kind,40),inputJson:str(value.completion.inputJson,MAX_WORKFLOW_INPUT_JSON),proof:{projectId:str(proof.projectId,160),instanceId:str(proof.instanceId,160),key:str(proof.key,30),episodeId:str(proof.episodeId,160),contentSha256:str(proof.contentSha256,64),revision:Number.isSafeInteger(proof.revision)?proof.revision:null,estimateId:str(proof.estimateId,160),estimateSha256:str(proof.estimateSha256,64),assets:(Array.isArray(proof.assets)?proof.assets:[]).slice(0,4).map(a=>({assetId:str(a?.assetId,160),sha256:str(a?.sha256,64),sourceType:str(a?.sourceType,40)}))}}:null;
  return normalizeWorkflowCompletion({
    key:value.key,instanceId:str(value.instanceId,160),role:['input','config','output'].includes(value.role)?value.role:'input',
    state:['draft','running','prepared','estimated','saved','returned','completed','stale','failed','uncertain'].includes(value.state)?value.state:'draft',
    content:str(value.content,12000),result:str(value.result,16000),error:str(value.error,1000),modelId:str(value.modelId,100),ratio:str(value.ratio,24),resolution:str(value.resolution,24),
    outputCount:Math.max(1,Math.min(4,Number(value.outputCount)||1)),style:str(value.style,2000),
    assetIds:(Array.isArray(value.assetIds)?value.assetIds:[]).slice(0,20).map(v=>str(v,160)),
    outputAssetIds:(Array.isArray(value.outputAssetIds)?value.outputAssetIds:[]).slice(0,4).map(v=>str(v,160)),
    runId:str(value.runId,180),episodeId:str(value.episodeId,160),pendingInput:str(value.pendingInput,MAX_WORKFLOW_INPUT_JSON),completion
  });
}
