const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode,expose:true});
const same=(a,b)=>['id','projectId','assetVersionId','sha256','bytes','width','height','mime'].every(key=>a[key]===b[key]);

// Only the immutable binding is stored in an estimate. Decoded source bytes
// remain private and are loaded from that exact version immediately before use.
export function createProjectImageReferenceHost({prepareSource,authorize=async()=>{}}){
  function validateIds(ids){
    if(!Array.isArray(ids)||ids.length>4||ids.some(id=>typeof id!=='string'||!id)||new Set(ids).size!==ids.length)throw fail(422,'参考素材编号无效或重复');
  }
  function reference(prepared){
    const {binding,mime}=prepared;
    return {id:binding.assetId,projectId:binding.projectId,assetVersionId:binding.assetVersionId,sha256:binding.sha256,bytes:binding.bytes,width:binding.width,height:binding.height,mime};
  }
  return{
    async resolve({owner,actor,projectId,ids,identity}){
      validateIds(ids);await authorize();const references=[];
      for(const assetId of ids){
        const source=await prepareSource({owner,actor,project:{id:projectId},assetId,pin:true});
        if(source.binding.assetId!==assetId)throw fail(409,'参考素材版本已变化，请重新选择');
        references.push(reference(source));
      }
      for(const subject of identity?.subjects||[]){
        if(!references.some(ref=>ref.id===subject.assetId&&ref.assetVersionId===subject.assetVersionId&&ref.sha256===subject.sha256))throw fail(409,'主体原版已不可用，请重新核验母版');
      }
      await authorize();return references;
    },
    async readApproved({owner,actor,projectId,ids,references}){
      validateIds(ids);await authorize();
      if(!Array.isArray(references)||references.length!==ids.length)throw fail(409,'参考素材缺少已批准的不可变版本，请重新估价');
      const inputs=[];
      for(const [index,assetId] of ids.entries()){
        const approved=references[index];
        if(!approved||approved.id!==assetId||approved.projectId!==projectId||typeof approved.assetVersionId!=='string'||!/^[A-Za-z0-9._:-]{1,200}$/.test(approved.assetVersionId)||!/^[a-f0-9]{64}$/.test(approved.sha256||''))throw fail(409,'参考素材与已批准的项目或版本不一致，请重新估价');
        const prepared=await prepareSource({owner,actor,project:{id:projectId},assetId,assetVersionId:approved.assetVersionId,sha256:approved.sha256});
        const actual=reference(prepared);
        if(!same(approved,actual))throw fail(409,'参考图片与已批准的实际尺寸或格式不一致');
        inputs.push({...actual,buffer:prepared.buffer});
      }
      await authorize();return inputs;
    }
  };
}
