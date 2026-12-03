import React,{useEffect,useRef,useState} from 'react';

export function ProjectUpscaleEditor({projectId,asset,api,onPrepared,onClose}){
  const [source,setSource]=useState(null),[capability,setCapability]=useState(null),[magnify,setMagnify]=useState(2),[record,setRecord]=useState(null),[revision,setRevision]=useState(null),[busy,setBusy]=useState(true),[message,setMessage]=useState('正在读取原图与超分能力…');
  const pending=useRef(null),locked=useRef(false),alive=useRef(true);
  const key='hmm-image-upscale:v1:'+encodeURIComponent(projectId)+':'+encodeURIComponent(asset.id),base='/api/mandrama/projects/'+encodeURIComponent(projectId)+'/image-upscales/';
  function savePending(value){sessionStorage.setItem(key,JSON.stringify(value));pending.current=value;}
  function accept(value){
    if(!alive.current)return;
    setRecord(value.receipt);setRevision(value.revision);
    if(value.receipt?.source)setSource(value.receipt.source);
    if(value.receipt?.request)setMagnify(value.receipt.request.magnify);
    setMessage(value.status==='succeeded'?'超分结果已另存为新版本，原图保留。':value.status==='estimated'?'请核对原图、目标尺寸与本次费用。':value.status==='approved'?'本次费用已确认，尚未核对提交结果。':value.status==='cancelled'?'尚未提交的超分已取消。':'结果尚未确认，请只查询原操作。');
  }
  useEffect(()=>{
    alive.current=true;let cancelled=false;
    (async()=>{try{
      const caps=await api(base+'capabilities');if(cancelled)return;setCapability(caps);
      let saved;try{saved=JSON.parse(sessionStorage.getItem(key)||'null');}catch{}
      if(saved?.operationId){pending.current=saved;accept(await api(base+'status?operationId='+encodeURIComponent(saved.operationId)));}
      else{const preview=await api(base+'preview',{method:'POST',body:{assetId:asset.id}});if(cancelled)return;setSource(preview.source);setRevision(preview.revision);setMessage(caps.supported?'选择原图的超分倍率，再获取独立估价。':caps.reason);}
    }catch(error){if(!cancelled)setMessage('原操作或原图尚未核对：'+error.message+'；不会自动提交。');}finally{if(!cancelled)setBusy(false);}})();
    return()=>{cancelled=true;alive.current=false;};
  },[projectId,asset.id,api]);
  async function request(action,body){return api(base+action,{method:'POST',body});}
  async function estimate(){
    if(!source||!capability?.supported||record||busy||locked.current)return;
    locked.current=true;setBusy(true);
    try{
      const operationId='image-upscale-'+crypto.randomUUID();savePending({operationId,stage:'estimate'});
      accept(await request('estimate',{operationId,expectedRevision:revision,source:{assetId:source.assetId,assetVersionId:source.assetVersionId,sha256:source.sha256},magnify}));
    }catch(error){if(alive.current)setMessage('估价尚未核对：'+error.message+'；请查询原操作。');}finally{locked.current=false;if(alive.current)setBusy(false);}
  }
  async function submitApproved(value){
    savePending({operationId:value.receipt.operationId,stage:'submit'});
    accept(await request('submit',{operationId:value.receipt.operationId,expectedRevision:value.revision,estimateSha256:value.receipt.estimateSha256}));
  }
  async function confirmAndSubmit(){
    if(!record||record.status!=='estimated'||busy||locked.current)return;
    locked.current=true;setBusy(true);
    try{
      savePending({operationId:record.operationId,stage:'confirm'});
      const approved=await request('confirm',{operationId:record.operationId,expectedRevision:revision,estimateSha256:record.estimateSha256,maximumCost:record.quote.total,currency:record.quote.currency});
      if(approved.status==='approved')await submitApproved(approved);else accept(approved);
    }catch(error){if(alive.current)setMessage('结果尚未确认：'+error.message+'；请只查询原操作。');}finally{locked.current=false;if(alive.current)setBusy(false);}
  }
  async function submitAfterLostConfirmation(){
    if(record?.status!=='approved'||pending.current?.stage!=='confirm'||busy||locked.current)return;
    locked.current=true;setBusy(true);
    try{await submitApproved({receipt:record,revision});}catch(error){if(alive.current)setMessage('提交结果尚未确认：'+error.message+'；请只查询原操作。');}finally{locked.current=false;if(alive.current)setBusy(false);}
  }
  async function read(){
    if(!pending.current||busy||locked.current)return;
    locked.current=true;setBusy(true);
    try{accept(await api(base+'status?operationId='+encodeURIComponent(pending.current.operationId)));}catch(error){if(alive.current)setMessage('原操作尚未核对：'+error.message+'；不会重新提交。');}finally{locked.current=false;if(alive.current)setBusy(false);}
  }
  async function cancel(){
    if(!record||!['estimated','approved'].includes(record.status)||pending.current?.stage==='submit'||busy||locked.current)return;
    locked.current=true;setBusy(true);
    try{
      const result=await request('cancel',{operationId:record.operationId,expectedRevision:revision,estimateSha256:record.estimateSha256});accept(result);
      if(result.status==='cancelled'){sessionStorage.removeItem(key);pending.current=null;setRecord(null);}
    }catch(error){if(alive.current)setMessage('取消尚未核对：'+error.message+'；请查询原操作。');}finally{locked.current=false;if(alive.current)setBusy(false);}
  }
  const target=source?{width:source.width*magnify,height:source.height*magnify}:null,bounds=target&&target.width<=8192&&target.height<=8192&&target.width*target.height<=16777216;
  const output=record?.output,outputUrl=output?(output.url||'/api/asset-library/media?id='+encodeURIComponent(output.assetId)+'&assetVersionId='+encodeURIComponent(output.assetVersionId)+'&projectId='+encodeURIComponent(projectId)+'&variant=original'):'';
  return <fieldset aria-label="项目图片超分" disabled={busy} style={{minWidth:0,maxWidth:'100%',boxSizing:'border-box',margin:12,padding:12,border:'1px solid var(--mw-line)',borderRadius:8}}>
    <legend>图片超分</legend><p role="status">{message}</p>
    {capability?.fixture&&<p>本地合成夹具，仅验证流程；图像与金额不代表真实超分效果或收费。</p>}
    {source&&<p>原图 {source.width} × {source.height}；目标 {target.width} × {target.height}，输出另存新版本。</p>}
    <label>超分倍率<select aria-label="超分倍率" value={magnify} disabled={busy||Boolean(record)||Boolean(pending.current)||!capability?.supported} onChange={event=>setMagnify(Number(event.target.value))}><option value={2}>2 倍</option><option value={4}>4 倍</option></select></label>
    {source&&!bounds&&<p>目标超过当前图片处理范围，请选择较小倍率。</p>}
    {!record&&!pending.current&&<button type="button" disabled={!capability?.supported||!source||!bounds||busy} onClick={estimate}>获取超分估价</button>}
    {record&&<p>操作状态：{record.status} · 本次费用 {record.quote.currency} {record.quote.total}</p>}
    {record?.status==='estimated'&&<button type="button" onClick={confirmAndSubmit}>确认费用并提交超分</button>}
    {record?.status==='approved'&&pending.current?.stage==='confirm'&&<button type="button" onClick={submitAfterLostConfirmation}>提交已确认超分</button>}
    {pending.current&&<button type="button" onClick={read}>查询原超分结果</button>}
    {record&&['estimated','approved'].includes(record.status)&&pending.current?.stage!=='submit'&&<button type="button" onClick={cancel}>取消尚未提交操作</button>}
    {record?.status==='succeeded'&&output&&<><p>实际输出 {output.width} × {output.height}</p><img src={outputUrl} alt="超分新候选" style={{display:'block',width:'100%',maxHeight:280,objectFit:'contain'}}/><button type="button" onClick={()=>{sessionStorage.removeItem(key);pending.current=null;onPrepared({...output,id:output.assetId,name:(asset.name||'图片')+' · 超分',referenceUrl:outputUrl,previewUrl:outputUrl,locked:false});onClose();}}>添加为候选</button></>}
    <button type="button" onClick={onClose}>关闭超分</button>
  </fieldset>;
}
