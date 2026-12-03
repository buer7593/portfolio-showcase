import {createProjectImageUpscaleWorkflow} from './image-upscale-workflow.js';

const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode,code:'PROJECT_UPSCALE_UNAVAILABLE',expose:true});

/** The host supplies verified account pricing and the existing cumulative budget
 * adapter. Missing billing remains unavailable; it never starts a fresh ledger. */
export function createProjectImageUpscaleRuntime({store,host,processor,billing,authorize,paidEnabled,fixture=false}){
  async function projectFor(owner,projectId){
    const project=await store.findById(owner,projectId);
    if(!project||project.status==='archived')throw fail(404,'项目不存在或无权访问');
    return project;
  }
  const billingReady=policy=>Boolean(policy?.currency==='CNY'&&typeof policy.scope==='string'&&policy.scope.length>0&&Number.isSafeInteger(policy.maximumMicros)&&policy.maximumMicros>0&&typeof billing.quoteFor==='function'&&typeof billing.reserveBudget==='function');
  const perMagnificationPricing=typeof billing?.supportedMagnifications==='function';
  const paidReady=()=>Boolean(typeof paidEnabled==='function'?paidEnabled():paidEnabled);
  const workflow=budgetPolicy=>createProjectImageUpscaleWorkflow({store,prepareSource:host.prepareSource,processor,
    quoteFor:billing?.quoteFor,budgetPolicy,reserveBudget:billing?.reserveBudget,
    authorize:async context=>{await authorize(context);if(context.paid&&!paidReady())throw fail(503,'当前付费执行尚未开启，超分未提交');},
    archive:async args=>{const project=await host.commit(args);return project.imageUpscales.find(record=>record.operationId===args.record.operationId).output;}});
  return{async run({owner,actor,projectId,action,body={}}){
    await authorize({owner,actor,projectId,write:!['capabilities','status'].includes(action),paid:false});
    const project=await projectFor(owner,projectId);
    if(action==='capabilities'){
      let binding=null,reason='';
      try{binding=await processor.resolve();}catch{reason='当前图片超分处理器尚未就绪。';}
      const budgetPolicy=billing?.budgetPolicy;
      let magnifications=perMagnificationPricing?[]:[2,4];
      if(perMagnificationPricing&&binding&&billingReady(budgetPolicy)){
        magnifications=await billing.supportedMagnifications({binding});
      }
      const priceConfigured=billingReady(budgetPolicy)&&magnifications.length>0,paidEnabled=paidReady();
      if(!priceConfigured)reason='当前项目的图片超分尚未接通，暂时无法执行。缺少独立报价或原累计预算记录。';
      else if(!paidEnabled)reason='当前付费执行尚未开启，可读取参数和原操作结果。';
      return{projectId,revision:project.revision,actor,operation:'image_upscale',supported:Boolean(binding&&priceConfigured&&paidEnabled),binding,magnifications,priceConfigured,paidEnabled,reason,fixture};
    }
    if(action==='preview'){
      if(!body||Array.isArray(body)||Object.keys(body).some(key=>key!=='assetId')||typeof body.assetId!=='string'||!/^[A-Za-z0-9._:-]{1,160}$/.test(body.assetId))throw fail(422,'请选择当前项目的原图');
      const source=await host.prepareSource({owner,actor,project,assetId:body.assetId,pin:true});
      return{projectId,revision:project.revision,actor,source:source.binding,fixture};
    }
    const budgetPolicy=['status','cancel'].includes(action)?null:billing?.budgetPolicy;
    if(!['status','cancel'].includes(action)&&!perMagnificationPricing&&!billingReady(budgetPolicy))throw fail(503,'当前项目超分缺少独立报价或原累计预算记录，未提交');
    return{...await workflow(budgetPolicy).run({owner,actor,projectId,action,body}),fixture};
  }};
}
