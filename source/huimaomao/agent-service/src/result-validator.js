import { HttpError } from "./errors.js";
import { hashCanonicalJson } from "./security.js";
import {verifyProjectSpeechResult} from './project-speech-verification.js';
import {verifyElementViews} from './element-views-verification.js';

const FAILURE_STATUSES = new Set([
  "failed",
  "failure",
  "error",
  "cancelled",
  "canceled",
  "violation",
  "rejected",
]);

function verifyProjectImageResult({owner,tool,args,result}) {
  const fail=(message)=>{throw Object.assign(new HttpError(502,'project_image_receipt_unverified',message),{retryable:false});};
  if(tool.name.startsWith('mandrama.image.upscale_')){
    if(result.projectId!==args.projectId||!Number.isSafeInteger(result.revision)||result.revision<1||result.actor!==owner)fail('超分结果未绑定本人项目和修订');
    const action=tool.name.slice('mandrama.image.upscale_'.length);
    if(action==='capabilities'){
      if(result.operation!=='image_upscale'||typeof result.supported!=='boolean'||hashCanonicalJson(result.magnifications)!==hashCanonicalJson([2,4])||result.supported&&(!result.priceConfigured||!result.paidEnabled||result.binding?.operation!=='image_upscale'))fail('超分能力与实际就绪状态不一致');
      return{verified:true,toolId:tool.name,toolVersion:tool.version,status:'capabilities',generated:false};
    }
    if(action==='preview'){
      const s=result.source;if(!s||s.actor!==owner||s.projectId!==args.projectId||s.assetId!==args.assetId||!s.assetVersionId||!/^[a-f0-9]{64}$/.test(s.sha256||'')||!Number.isSafeInteger(s.width)||!Number.isSafeInteger(s.height)||s.width<1||s.height<1)fail('超分原图未绑定实际版本和尺寸');
      return{verified:true,toolId:tool.name,toolVersion:tool.version,status:'source_verified',generated:false};
    }
    const r=result.receipt;
    if(!r||r.kind!=='project-image-upscale'||r.actor!==owner||r.projectId!==args.projectId||r.operationId!==args.operationId||!['estimated','approved','submitting','unknown','archiving','succeeded','failed','cancelled'].includes(r.status)||r.status!==result.status||![2,4].includes(r.request?.magnify)||hashCanonicalJson(r.request.source)!==hashCanonicalJson({assetId:r.source?.assetId,assetVersionId:r.source?.assetVersionId,sha256:r.source?.sha256})||r.requestSha256!==hashCanonicalJson({actor:owner,projectId:args.projectId,request:r.request})||r.target?.width!==r.source.width*r.request.magnify||r.target?.height!==r.source.height*r.request.magnify||r.binding?.operation!=='image_upscale'||r.quote?.bindingSha256!==hashCanonicalJson(r.binding)||r.quote?.sourceSha256!==r.source.sha256||hashCanonicalJson(r.quote?.target)!==hashCanonicalJson(r.target)||r.quote?.currency!=='CNY')fail('超分持久记录与原图/目标/报价不一致');
    const original=Object.fromEntries(['operationId','kind','actor','projectId','request','requestSha256','source','target','binding','quote','budgetPolicy','createdAt','expiresAt'].map(key=>[key,r[key]]));
    original.status='estimated';
    if(r.estimateSha256!==hashCanonicalJson(original))fail('超分估价原始SHA不匹配');
    if(action==='estimate'&&hashCanonicalJson(r.request)!==hashCanonicalJson({source:args.source,magnify:args.magnify}))fail('超分估价输入不匹配');
    if(['submit','cancel'].includes(action)&&args.estimateSha256!==r.estimateSha256)fail('超分批准与原估价不一致');
    if(action==='submit'&&(r.approval?.actor!==owner||r.approval.estimateSha256!==args.estimateSha256||r.approval.amount!==args.maximumCost||args.currency!==r.quote.currency||args.maximumCost!==r.quote.total))fail('超分本人批准金额未核对');
    if(r.status==='failed')throw Object.assign(new HttpError(409,'project_upscale_failed','超分未完成，请核对原操作'),{retryable:false});
    if(r.status==='succeeded'){
      const o=result.output;if(!o||hashCanonicalJson(o)!==hashCanonicalJson(r.output)||!o.assetId||!o.assetVersionId||o.assetId===r.source.assetId||o.assetVersionId===r.source.assetVersionId||!/^[a-f0-9]{64}$/.test(o.sha256||'')||o.width!==r.target.width||o.height!==r.target.height||o.sourceType!=='derived')fail('超分独立成果版本、SHA或实际尺寸未核对');
    }
    return{verified:true,toolId:tool.name,toolVersion:tool.version,status:r.status,generated:r.status==='succeeded',pending:['submitting','unknown','archiving'].includes(r.status)};
  }
  if(tool.name==='mandrama.image.mask_prepare'){
    const edit=result.maskEdit,stats=result.maskStats;
    if(result.projectId!==args.projectId||result.actor!==owner||!Number.isSafeInteger(result.revision)||result.providerCalls!==0||!edit||hashCanonicalJson(edit.source)!==hashCanonicalJson(args.source)||edit.mask?.assetId!==args.maskAssetId||!edit.mask.assetVersionId||!/^[a-f0-9]{64}$/.test(edit.mask.sha256)||edit.source.assetId===edit.mask.assetId||!Number.isSafeInteger(edit.width)||!Number.isSafeInteger(edit.height)||edit.width<1||edit.height<1||edit.width>8192||edit.height>8192||edit.width*edit.height>16777216||edit.alphaSemantics!=='zero-edits'||hashCanonicalJson(edit)!==result.bindingSha256||!Number.isSafeInteger(stats?.editablePixels)||stats.editablePixels<1||!Number.isSafeInteger(stats.protectedPixels)||stats.protectedPixels<1||stats.editablePixels+stats.protectedPixels>edit.width*edit.height)fail('原图和遮罩的不可变版本、尺寸及实际透明区域未核对');
    return {verified:true,toolId:tool.name,toolVersion:tool.version,status:'verified',successCheck:tool.successCheck};
  }
  if(tool.name.startsWith('mandrama.image.transform')){
    if(result.projectId!==args.projectId||!Number.isSafeInteger(result.revision)||result.providerCalls!==0)fail('图片编辑结果未绑定项目及修订');
    if(tool.name==='mandrama.image.transform_preview'){
      const s=result.source;if(!s||s.assetId!==args.assetId||s.projectId!==args.projectId||s.actor!==owner||!s.assetVersionId||!/^[a-f0-9]{64}$/.test(s.sha256||'')||!(s.width>0&&s.height>0))fail('原图预览缺少本人不可变版本与SHA');
      return {verified:true,toolId:tool.name,toolVersion:tool.version,status:'source_verified',generated:false};
    }
    const r=result.receipt;
    if(!r||r.actor!==owner||r.projectId!==args.projectId||r.operationId!==args.operationId||r.kind!=='project-image-transform'||!['processing','succeeded','failed'].includes(r.status)||r.status!==result.status||r.providerCalls!==0)fail('图片编辑持久收据不匹配');
    if(tool.name==='mandrama.image.transform'){
      const {projectId,...request}=args;
      if(hashCanonicalJson(r.request)!==hashCanonicalJson(request)||r.requestSha256!==hashCanonicalJson({actor:owner,projectId,request}))fail('图片编辑批准输入与收据不同');
    }
    if(r.status==='failed')throw Object.assign(new HttpError(409,'image_transform_failed','图片编辑失败，原图保留；只查询原操作收据'),{retryable:false});
    if(r.status==='succeeded'){
      const o=result.output,c=r.request.crop,swapped=[90,270].includes(r.request.rotation);
      if(!o||hashCanonicalJson(o)!==hashCanonicalJson(r.output)||!o.assetVersionId||!o.assetId||!/^[a-f0-9]{64}$/.test(o.sha256||'')||o.width!==(swapped?c.height:c.width)||o.height!==(swapped?c.width:c.height)||o.sourceType!=='derived')fail('图片编辑输出版本、SHA或实际尺寸不匹配');
    }
    return {verified:true,toolId:tool.name,toolVersion:tool.version,status:r.status,generated:r.status==='succeeded',pending:r.status==='processing'};
  }
  if(result.projectId!==args.projectId||!Number.isSafeInteger(result.revision??0))fail('项目生图结果未绑定当前项目及修订');
  const action=tool.name.slice('mandrama.image.'.length);
  if(['capabilities','status','estimate'].includes(action)){
    if(action==='capabilities'){
      if(!Array.isArray(result.models))fail('项目生图能力目录缺失');
    }else{
      if(owner&&result.actor!==owner)fail('项目生图结果账号不一致');
      const e=result.estimate;
      if(action==='estimate'&&!e)fail('项目生图估价缺失');
      if(e){const {sha256,...snapshot}=e;if(hashCanonicalJson(snapshot)!==sha256||e.id!== (args.estimateId??e.id))fail('项目生图估价摘要不匹配');}
      if(action==='estimate'&&args.request?.maskEdit&&(hashCanonicalJson(e.sourceRequest?.maskEdit)!==hashCanonicalJson(args.request.maskEdit)||e.binding?.operation!=='image_mask_edit'||e.binding.maskProtocol!=='alpha-png-v1'))fail('遮罩估价未绑定精确原图/遮罩版本和遮罩协议');
    }
    return {verified:true,toolId:tool.name,toolVersion:tool.version,status:'verified',successCheck:tool.successCheck};
  }
  const receipt=result.receipt,attempts=result.attempts,paid=['submit','resume'].includes(action);
  if(!receipt||receipt.kind!=='project-image-attempts'||receipt.action!==action||receipt.projectId!==args.projectId
    ||(owner&&receipt.actor!==owner)||receipt.actor!==result.actor||!Array.isArray(attempts)||!attempts.length
    ||receipt.quantity!==attempts.length||receipt.attemptsSha256!==hashCanonicalJson(attempts)
    ||!Array.isArray(receipt.attemptIds)||hashCanonicalJson(receipt.attemptIds)!==hashCanonicalJson(attempts.map(a=>a.id))
    ||new Set(receipt.attemptIds).size!==attempts.length||!['CNY','USD','platform-credit'].includes(receipt.currency))fail('项目生图未返回匹配的持久操作收据');
  if(attempts.some(a=>!/^imi-[a-f0-9]{40}$/.test(a.id)||a.confirmationId!==receipt.confirmationId||a.estimateId!==receipt.estimateId
    ||a.requestSha256!==receipt.requestSha256||a.currency!==receipt.currency||!Number.isFinite(a.amount)||a.amount<=0
    ||!['not_submitted','submitting','unknown','queued','running','archiving','succeeded','failed','cancelled'].includes(a.status)
    ||(paid&&a.actor!==owner)||!Number.isSafeInteger(a.index)||a.index<0
    ||(a.status==='succeeded'&&(!a.assetId||!/^[a-f0-9]{64}$/.test(a.artifactSha256)))))fail('项目生图操作或入库成果证据不完整');
  if(receipt.maskInputSha256||args.request?.maskEdit){
    if(!/^[a-f0-9]{64}$/.test(receipt.maskInputSha256)||args.request?.maskEdit&&receipt.maskInputSha256!==hashCanonicalJson(args.request.maskEdit)||attempts.some(a=>a.maskInputSha256!==receipt.maskInputSha256||a.status==='succeeded'&&!a.assetVersionId))fail('局部编辑未返回已绑定遮罩的独立成果版本');
  }
  const amount=attempts.reduce((sum,a)=>sum+Math.round(a.amount*1e6),0)/1e6;
  if(receipt.amount!==amount)fail('项目生图收据金额不一致');
  if(paid&&(receipt.estimateId!==args.estimateId||receipt.estimateSha256!==args.estimateSha256
    ||receipt.requestSha256!==hashCanonicalJson(args.request)||receipt.currency!==args.currency||amount!==args.maximumCost
    ||attempts.length!==(action==='submit'?args.request.count:args.attemptIds.length)))fail('费用批准与实际图片批次不一致');
  if(action==='resume'&&(receipt.confirmationId!==args.confirmationId||hashCanonicalJson([...receipt.attemptIds].sort())!==hashCanonicalJson([...args.attemptIds].sort())))fail('继续生成的图片集合与批准不一致');
  if(action==='reconcile'&&(attempts.length!==1||attempts[0].id!==args.attemptId))fail('未返回被查询的原生图操作');
  if(action==='cancel'&&(receipt.confirmationId!==args.confirmationId||attempts.some(a=>a.status==='not_submitted')||result.status!=='updated'))fail('尚未提交的图片未完成取消');
  if(action!=='cancel'&&attempts.some(a=>['not_submitted','submitting','unknown','failed','cancelled'].includes(a.status))){
    throw Object.assign(new HttpError(502,'project_image_submission_incomplete','图片批次结果未完成；保留原收据，查询原操作或明确批准尚未提交的图片，禁止自动重投',{
      receipt,attempts,unresolvedAttemptIds:result.unresolvedAttemptIds||[],nextStep:'查询 mandrama.image.status / reconcile；不要重新提交已登记的图片'
    }),{retryable:false});
  }
  const pending=attempts.some(a=>a.status!=='succeeded');
  const expectedStatus=action==='cancel'?'updated':pending?'pending':'succeeded';
  if(result.status!==expectedStatus)fail('项目生图结果状态与持久操作不一致');
  return {verified:true,toolId:tool.name,toolVersion:tool.version,successCheck:tool.successCheck,status:result.status,
    generated:!pending&&action!=='cancel',pending:action!=='cancel'&&pending,batchIncomplete:Boolean(result.unresolvedAttemptIds?.length)};
}

export function verifyToolResult({ owner, tool, argumentsValue = {}, response }) {
  if (!response || response.ok !== true) {
    throw new HttpError(502, "unverified_tool_result", "Tool result was not verified");
  }
  if (response.toolId && response.toolId !== tool.name) {
    throw new HttpError(502, "tool_identity_mismatch", "Tool result identity mismatch");
  }
  if (
    response.toolVersion != null &&
    String(response.toolVersion) !== String(tool.version)
  ) {
    throw new HttpError(502, "tool_version_mismatch", "Tool result version mismatch");
  }
  if (!("result" in response) || response.result == null) {
    throw new HttpError(502, "tool_result_missing", "Tool returned no business result");
  }

  const result = response.result;
  if(tool.name.startsWith('mandrama.elements.views_'))return verifyElementViews({owner,tool,args:argumentsValue,result});
  if(tool.name==='mandrama.delivery.edit_get'){
    const ep=result.project?.episodes?.find(e=>e.id===argumentsValue.episodeId);
    if(result.project?.id!==argumentsValue.projectId||!ep||result.settings?.schemaVersion!==1||!Array.isArray(result.history))throw new HttpError(502,'media_edit_read_unverified','音轨字幕读取未返回匹配项目与设置');
    return {verified:true,toolId:tool.name,toolVersion:tool.version,status:'read',generated:false};
  }
  if(tool.name==='mandrama.delivery.edit_save'){
    const args=argumentsValue,r=result.receipt,ep=result.project?.episodes?.find(e=>e.id===args.episodeId),stored=ep?.dynamic?.mediaEdits?.find(v=>v.operationId===r?.operationId);
    const expected={actor:owner,projectId:args.projectId,episodeId:args.episodeId,expectedRevision:args.expectedRevision,settings:args.settings,operationId:r?.operationId};
    const normalized={...args.settings,cues:args.settings.cues.map(c=>({...c,text:c.text.trim()}))};
    // A native save may pin the approved asset/SHA to its immutable version.
    // The complete enriched settings must still match both durable copies.
    if(normalized.soundtrack&&!normalized.soundtrack.assetVersionId&&typeof r?.settings?.soundtrack?.assetVersionId==='string')normalized.soundtrack={...normalized.soundtrack,assetVersionId:r.settings.soundtrack.assetVersionId};
    const current=hashCanonicalJson(ep?.dynamic?.editSettings||{})===hashCanonicalJson(normalized);
    if(!r?.operationId||r.kind!=='media-edit-settings'||r.actor!==owner||r.projectId!==args.projectId||r.episodeId!==args.episodeId||r.revision!==args.expectedRevision+1
      ||r.requestSha256!==hashCanonicalJson(expected)||r.settingsSha256!==hashCanonicalJson(normalized)||hashCanonicalJson(r.settings)!==r.settingsSha256
      ||hashCanonicalJson(stored||{})!==hashCanonicalJson(r)||result.project?.id!==args.projectId||!Number.isSafeInteger(result.project.revision)||result.project.revision<r.revision
      ||result.generated!==false||(!result.reused&&!current))throw new HttpError(502,'media_edit_save_unverified','音轨字幕保存未返回匹配账号、参数、版本及持久收据');
    return {verified:true,toolId:tool.name,toolVersion:tool.version,status:'saved',generated:false,current};
  }
  if(tool.name==='mandrama.delivery.restore_preview'){
    const r=result.restoration,args=argumentsValue;
    if(r?.projectId!==args.projectId||r?.episodeId!==args.episodeId||r?.renderId!==args.renderId||!Number.isSafeInteger(r?.expectedRevision)
      ||!/^[a-f0-9]{64}$/.test(r?.artifactHash||'')||!/^[a-f0-9]{64}$/.test(r?.inputSha256||'')||r.requiresConfirmation!==true||!r.timeline?.length||!r.settings?.clips?.length)throw new HttpError(502,'delivery_restore_preview_unverified','成片恢复预览未返回匹配的项目、版本和输入摘要');
    return {verified:true,toolId:tool.name,toolVersion:tool.version,status:'previewed',generated:false};
  }
  if(tool.name==='mandrama.delivery.restore'){
    const args=argumentsValue,r=result.receipt,ep=result.project?.episodes?.find(e=>e.id===args.episodeId),stored=ep?.dynamic?.deliveryRestorations?.find(v=>v.operationId===r?.operationId);
    const body={...args};delete body.projectId;delete body.episodeId;
    const expected={actor:owner,projectId:args.projectId,episodeId:args.episodeId,...body,operationId:r?.operationId};
    const current=ep?.delivery?.id===args.renderId&&ep.delivery.artifactHash===args.artifactHash&&ep.delivery.inputSha256===args.inputSha256;
    if(!r?.operationId||r.kind!=='delivery-version-restore'||r.actor!==owner||r.projectId!==args.projectId||r.episodeId!==args.episodeId||r.renderId!==args.renderId
      ||r.artifactHash!==args.artifactHash||r.inputSha256!==args.inputSha256||r.revision!==args.expectedRevision+1||r.requestSha256!==hashCanonicalJson(expected)
      ||hashCanonicalJson(stored||{})!==hashCanonicalJson(r)||result.project?.id!==args.projectId||!Number.isSafeInteger(result.project.revision)||result.project.revision<r.revision
      ||result.generated!==false||(!result.reused&&!current))throw new HttpError(502,'delivery_restore_unverified','成片恢复未返回匹配账号、输入、版本及持久收据');
    return {verified:true,toolId:tool.name,toolVersion:tool.version,successCheck:tool.successCheck,status:'restored',generated:false,current};
  }
  if(tool.name==='mandrama.video.reference'){
    const args=argumentsValue,receipt=result.receipt,candidate=result.candidate;
    const episode=result.project?.episodes?.find(e=>e.id===args.episodeId),stored=episode?.dynamic?.videoReferences?.find(r=>r.operationId===receipt?.operationId);
    const expected={actor:owner,projectId:args.projectId,episodeId:args.episodeId,shotId:args.shotId,assetId:args.assetId,assetSha256:args.assetSha256,expectedRevision:args.expectedRevision,operationId:receipt?.operationId};
    if(!receipt?.operationId||!candidate||receipt.kind!=='video-library-reference'||receipt.actor!==owner||receipt.projectId!==args.projectId||receipt.episodeId!==args.episodeId
      ||receipt.shotId!==args.shotId||receipt.assetId!==args.assetId||receipt.assetSha256!==args.assetSha256||receipt.revision!==args.expectedRevision+1
      ||receipt.requestSha256!==hashCanonicalJson(expected)||stored?.requestSha256!==receipt.requestSha256||result.project?.id!==args.projectId||!Number.isSafeInteger(result.project.revision)||result.project.revision<receipt.revision
      ||candidate?.id!==receipt.candidateId||candidate.source!=='asset-library-reference'||candidate.status!=='succeeded'||candidate.shotId!==args.shotId||candidate.assetId!==args.assetId||candidate.artifactHash!==args.assetSha256
      ||!episode?.dynamic?.candidates?.some(c=>c.id===candidate.id&&c.assetId===args.assetId&&c.artifactHash===args.assetSha256))throw new HttpError(502,'video_reference_unverified','视频引用未返回匹配的已归档素材和持久收据');
    return {verified:true,successCheck:tool.successCheck,toolId:tool.name,toolVersion:tool.version,status:'referenced',generated:false};
  }
  if(tool.name.startsWith('mandrama.speech.'))return verifyProjectSpeechResult({owner,tool,args:argumentsValue,result});
  if(tool.name.startsWith('mandrama.image.'))return verifyProjectImageResult({owner,tool,args:argumentsValue,result});
  if (["mandrama.canvas.update", "mandrama.canvas.restore"].includes(tool.name)) {
    const action = tool.name.endsWith("restore") ? "restore" : "update";
    const expected = { action, expectedRevision: argumentsValue.expectedRevision,
      ...(action === "update" ? { operations: argumentsValue.operations } : { targetRevision: argumentsValue.targetRevision }) };
    if (result.canvasView?.projectId !== argumentsValue.projectId || result.canvasView?.revision !== argumentsValue.expectedRevision + 1
        || result.canvasView?.view?.schemaVersion !== 1 || result.receipt?.revision !== result.canvasView.revision
        || result.receipt?.operation !== action || result.receipt?.argumentsSha256 !== hashCanonicalJson(expected)
        || typeof result.receipt?.operationId !== "string" || !result.receipt.operationId) {
      throw new HttpError(502, "canvas_receipt_unverified", "画布工具未返回匹配项目、参数和版本的持久收据");
    }
    const failMarkup=()=>{throw Object.assign(new HttpError(502,'canvas_markup_unverified','画布编组、评论或覆盖层未返回匹配的实际数据与作者'),{retryable:false});};
    const created=new Map();
    for(const op of action==='update'?argumentsValue.operations:[]){if(op.type==='node.add')created.set(op.node.id,structuredClone(op.node));else if(op.type==='node.remove')created.delete(op.id);else if(op.type==='node.update'&&created.has(op.id)){const node=created.get(op.id);created.set(op.id,{...node,...op.fields,...(op.fields.markup?{markup:{...node.markup,...op.fields.markup}}:{})});}}
    for(const expectedNode of created.values())if(['group','comment','overlay'].includes(expectedNode.kind)){
      const node=result.canvasView.view.freeNodes?.find(n=>n.id===expectedNode.id);
      if(!node||node.type!==expectedNode.kind||node.data.label!==expectedNode.label||node.data.presentation.summary!==(expectedNode.summary||'')||result.receipt.actor!==owner||node.type==='comment'&&(node.data.markup.author!==owner||!Number.isFinite(Date.parse(node.data.markup.createdAt))))failMarkup();
      for(const [key,value]of Object.entries(expectedNode.markup||{}))if(hashCanonicalJson(node.data.markup[key])!==hashCanonicalJson(value))failMarkup();
    }
    for(const op of action==='update'?argumentsValue.operations:[]){
      const node=result.canvasView.view.freeNodes?.find(n=>n.id===(op.node?.id||op.id));
      if(op.type==='node.update'&&node?.type==='comment'&&(op.fields.label!==undefined||op.fields.summary!==undefined||op.fields.markup?.targetNodeId!==undefined)&&node.data.markup.author!==owner)failMarkup();
    }
    return{verified:true,toolId:tool.name,toolVersion:tool.version,status:action==='update'?'saved':'restored',generated:false,successCheck:tool.successCheck};
  }
  if (tool.name === "mcp.call" && (result.status !== "succeeded" || !result.id
      || result.projectId !== argumentsValue.projectId || result.serverId !== argumentsValue.serverId
      || result.revision !== argumentsValue.expectedRevision || result.toolName !== argumentsValue.toolName || !result.result)) {
    throw new HttpError(502, "mcp_receipt_unverified", "MCP 调用未返回匹配的持久成功收据");
  }
  const status = String(result?.status || "").toLowerCase();
  if (status && FAILURE_STATUSES.has(status)) {
    throw new HttpError(
      502,
      "business_state_failed",
      `Tool returned a failed business state: ${status}`,
    );
  }

  if (tool.name === "image.generate") {
    const expectedCount = Math.max(1, Math.min(4, Number(argumentsValue.count) || 1));
    if (
      status !== "succeeded" ||
      Number(result.count) !== expectedCount ||
      !Array.isArray(result.historyIds) ||
      result.historyIds.length !== expectedCount ||
      result.historyIds.some((value) => !String(value || "").trim()) ||
      !Array.isArray(result.results) ||
      result.results.length !== expectedCount
    ) {
      throw new HttpError(
        502,
        "paid_generation_not_persisted",
        "Paid generation did not return the complete persisted batch",
      );
    }
  } else if (tool.riskLevel !== "read") {
    const isNonEmptyObject =
      result && typeof result === "object" && !Array.isArray(result)
        ? Object.keys(result).length > 0
        : false;
    const isNonEmptyValue = typeof result === "string" && result.trim().length > 0;
    const isNonEmptyArray = Array.isArray(result) && result.length > 0;
    if (!isNonEmptyObject && !isNonEmptyValue && !isNonEmptyArray) {
      throw new HttpError(
        502,
        "business_state_missing",
        "Write tool returned no persisted business state",
      );
    }
  }

  return {
    verified: true,
    successCheck: tool.successCheck || "business_http_2xx_and_persisted_state",
    toolId: tool.name,
    toolVersion: tool.version,
    status: status || "verified",
  };
}

