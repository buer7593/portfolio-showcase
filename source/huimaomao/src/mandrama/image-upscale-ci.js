import {createHash} from 'node:crypto';
import {buildCiPicOperations} from '../../cos-storage.js';
import {workflowHash} from './video-workflow.js';

const CATEGORY='ci-project-upscale';
const PNG=Buffer.from([137,80,78,71,13,10,26,10]);
const MAX_INPUT=5*1024*1024,MAX_OUTPUT=64*1024*1024;
const digest=buffer=>createHash('sha256').update(buffer).digest('hex');
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode,code:'PROJECT_CI_UPSCALE',expose:true});
const identity=value=>workflowHash({owner:value.owner,projectId:value.projectId,operationId:value.operationId,binding:value.binding,sourceSha256:value.sourceSha256,target:value.target,magnify:value.magnify});
function receiptFiles(value){const id=identity(value);return{sourceFile:id+value.extension,resultFile:id+'.png'};}

/** Uses the already configured CI storage only. No conversion, pre-scaling,
 * auto-orientation, generation fallback or retry occurs in this adapter. */
export function createCiProjectUpscaleProcessor({storage,enabled,inspectImage,revision=1}){
  function executorId(){
    if(!['bucket','region','prefix'].every(key=>typeof storage?.[key]==='string'&&storage[key].length>0))throw fail(503,'超分存储目标身份未绑定，不能使用历史报价或收据');
    return'tencent-ci-project-upscale:'+workflowHash({bucket:storage.bucket,region:storage.region,prefix:storage.prefix}).slice(0,40);
  }
  function resolve(){
    if(!(typeof enabled==='function'?enabled():enabled)||!storage?.enabled||typeof inspectImage!=='function')throw fail(503,'当前图片超分执行器或实际解码器未就绪');
    return{operation:'image_upscale',executorId:executorId(),revision};
  }
  function checkReceipt(receipt){
    if(!receipt||receipt.kind!=='project-ci-upscale'||receipt.category!==CATEGORY||typeof receipt.owner!=='string'||typeof receipt.projectId!=='string'||typeof receipt.operationId!=='string'||!['.png','.jpg'].includes(receipt.extension)||![2,4].includes(receipt.magnify)||!/^[a-f0-9]{64}$/.test(receipt.sourceSha256||'')||receipt.binding?.operation!=='image_upscale'||receipt.binding.executorId!==executorId()||!Number.isSafeInteger(receipt.binding.revision)||receipt.binding.revision<1||!Number.isSafeInteger(receipt.target?.width)||!Number.isSafeInteger(receipt.target?.height)||receipt.target.width<1||receipt.target.height<1||receipt.target.width>8192||receipt.target.height>8192||receipt.target.width*receipt.target.height>16*1024*1024)throw fail(409,'原超分结果收据或存储身份无效');
    const files=receiptFiles(receipt);
    if(files.sourceFile!==receipt.sourceFile||files.resultFile!==receipt.resultFile)throw fail(409,'原超分对象与操作绑定不一致');
  }
  return{
    resolve:async()=>resolve(),
    async submit({owner,projectId,operationId,binding,source,target,magnify}){
      if(workflowHash(binding)!==workflowHash(resolve()))throw fail(409,'当前超分执行器修订已变化');
      const buffer=source?.buffer,mime=source?.mime;
      if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>MAX_INPUT||!['image/png','image/jpeg'].includes(mime)||digest(buffer)!==source.binding?.sha256||![2,4].includes(magnify))throw fail(422,'超分仅接受5MiB以内的实际PNG或JPEG原图，不能先缩小原图');
      const actual=await inspectImage(buffer,mime);
      if(!Number.isSafeInteger(actual?.width)||!Number.isSafeInteger(actual?.height)||actual.width<1||actual.height<1||actual.width!==source.binding.width||actual.height!==source.binding.height||target?.width!==actual.width*magnify||target?.height!==actual.height*magnify||target.width>8192||target.height>8192||target.width*target.height>16*1024*1024)throw fail(422,'实际原图与超分目标尺寸不一致');
      const receipt={kind:'project-ci-upscale',owner,projectId,operationId,binding,sourceSha256:digest(buffer),target,magnify,category:CATEGORY,extension:mime==='image/png'?'.png':'.jpg'};
      Object.assign(receipt,receiptFiles(receipt));checkReceipt(receipt);
      // Never overwrite a prior operation's source/result and trigger it again.
      if(await storage.objectExists(CATEGORY,receipt.sourceFile)||await storage.objectExists(CATEGORY,receipt.resultFile))throw fail(409,'超分原操作对象已存在，请查询原结果');
      if(workflowHash(binding)!==workflowHash(resolve()))throw fail(409,'超分执行器或存储目标在核验期间发生变化');
      await storage.uploadBuffer({category:CATEGORY,file:receipt.sourceFile,buffer,contentType:mime,
        picOperations:buildCiPicOperations([{key:storage.keyFor(CATEGORY,receipt.resultFile),rule:'ci-process=AISuperResolution&magnify='+magnify}])});
      return receipt;
    },
    async inspectOutput(receipt){
      checkReceipt(receipt);
      if(!storage?.enabled)throw fail(503,'原超分对象存储暂不可读；不会重新处理');
      const metadata=await storage.objectMetadata(CATEGORY,receipt.resultFile);
      if(!Number.isSafeInteger(metadata?.contentLength)||metadata.contentLength<1||metadata.contentLength>MAX_OUTPUT||typeof metadata.etag!=='string'||!metadata.etag)throw fail(502,'超分原结果为空、超过64MiB或缺少对象版本校验');
      const result=await storage.getObjectRangeBuffer(CATEGORY,receipt.resultFile,0,MAX_OUTPUT);
      const buffer=result?.buffer;
      if(!Buffer.isBuffer(buffer)||buffer.length!==metadata.contentLength||!buffer.subarray(0,8).equals(PNG))throw fail(502,'超分原结果不是受支持的PNG或实际长度不一致');
      const after=await storage.objectMetadata(CATEGORY,receipt.resultFile);
      if(!after||after.contentLength!==metadata.contentLength||after.etag!==metadata.etag)throw fail(409,'读取期间原超分结果发生变化');
      const decoded=await inspectImage(buffer,'image/png');
      if(decoded.width!==receipt.target.width||decoded.height!==receipt.target.height)throw fail(502,'超分实际解码尺寸与确认目标不一致');
      return{buffer,width:decoded.width,height:decoded.height,mime:'image/png',sha256:digest(buffer)};
    }
  };
}
