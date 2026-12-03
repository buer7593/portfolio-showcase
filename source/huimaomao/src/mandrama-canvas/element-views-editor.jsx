import React,{useEffect,useRef,useState} from 'react';
import {ui,useInterfaceLocale} from '../ui/locale-react.js';

const ref=s=>({assetId:s.assetId,assetVersionId:s.assetVersionId,sha256:s.sha256});
export function ElementViewsEditor({projectId,asset,kind,readOnly,api,pick,onClose,onSaved}){
  useInterfaceLocale();
  const [source,setSource]=useState(null),[views,setViews]=useState([]),[record,setRecord]=useState(null),[revision,setRevision]=useState(null),[reviewed,setReviewed]=useState(false),[busy,setBusy]=useState(true),[pending,setPending]=useState(null),[message,setMessage]=useState(''),[conflict,setConflict]=useState(false);
  const alive=useRef(true),locked=useRef(false),operation=useRef(null),key='hmm-element-views:v1:'+encodeURIComponent(projectId)+':'+encodeURIComponent(asset.id),base='/api/mandrama/projects/'+encodeURIComponent(projectId);
  function accept(value){
    if(!alive.current)return;const r=value.receipt;if(value.projectId!==projectId||r?.source?.assetId!==asset.id||r.operationId!==operation.current||r.generated!==false)throw Error(ui('多视角保存结果尚未核对，请查询原操作。'));
    sessionStorage.removeItem(key);operation.current=null;setPending(null);setSource(ref(r.source));setRecord(r);setViews(r.views.map(v=>({label:v.label,binding:ref(v.image),url:v.image.url})));setRevision(value.revision);setReviewed(false);setMessage('实际视角图片已绑定，原图和身份锁保留。');onSaved?.();
  }
  useEffect(()=>{
    alive.current=true;let disposed=false;
    (async()=>{try{
      const saved=JSON.parse(sessionStorage.getItem(key)||'null');
      if(saved?.operationId){operation.current=saved.operationId;setPending(saved.operationId);accept(await api(base+'/element-views?operationId='+encodeURIComponent(saved.operationId)));return;}
      const value=await api(base+'/element-views?sourceAssetId='+encodeURIComponent(asset.id));if(disposed)return;setRevision(value.revision);
      const last=value.sets.at(-1);if(last){setRecord(last);setViews(last.views.map(v=>({label:v.label,binding:ref(v.image),url:v.image.url})));}
      if(readOnly){setSource(last?.source||null);return;}
      if(asset.identityLock)setSource(ref(asset.identityLock));
      else{const preview=await api(base+'/image-transforms/preview',{method:'POST',body:{assetId:asset.id}});if(!disposed){setSource(ref(preview.source));setRevision(preview.revision);}}
    }catch(error){if(!disposed)setMessage(error.message);}finally{if(!disposed)setBusy(false);}})();return()=>{disposed=true;alive.current=false;};
  },[projectId,asset.id,api]);
  async function run(fn){if(locked.current)return;locked.current=true;setBusy(true);try{await fn();}catch(error){if(alive.current)setMessage(error.message);}finally{locked.current=false;if(alive.current)setBusy(false);}}
  async function choose(){
    const selected=await pick();if(!alive.current)return;const assets=Array.isArray(selected)?selected:selected?.assets||[],next=[...views];
    for(const item of assets){
      if(next.length>=6)break;
      const value=await api(base+'/image-transforms/preview',{method:'POST',body:{assetId:item.libraryAssetId||item.id||item.assetId}});if(!alive.current)return;
      const binding=ref(value.source);if(next.some(v=>v.binding.sha256===binding.sha256))continue;
      next.push({label:(item.name||item.title||ui('视角')+' '+(next.length+1)).slice(0,40),binding,url:'/api/asset-library/media?'+new URLSearchParams({id:binding.assetId,assetVersionId:binding.assetVersionId,projectId,variant:'original'})});setRevision(value.revision);
    }
    setViews(next);setReviewed(false);
  }
  async function save(){
    const operationId='element-views-'+crypto.randomUUID(),body={operationId,expectedRevision:revision,kind,source,views:views.map(({label,binding})=>({label,binding})),identityReviewed:reviewed};
    sessionStorage.setItem(key,JSON.stringify({operationId}));operation.current=operationId;setPending(operationId);
    try{accept(await api(base+'/element-views',{method:'POST',body}));}
    catch(error){
      if([400,403,404,409,422].includes(error.status)){sessionStorage.removeItem(key);operation.current=null;setPending(null);setConflict(error.status===409);setReviewed(false);throw error;}
      throw Error(ui('多视角保存结果尚未核对，请查询原操作。'));
    }
  }
  const disabled=busy||readOnly||Boolean(record)||Boolean(pending),url=source?'/api/asset-library/media?'+new URLSearchParams({id:source.assetId,assetVersionId:source.assetVersionId,projectId,variant:'original'}):'';
  return <fieldset aria-label={ui('实际多视角图片')} style={{margin:12,padding:12,minWidth:0,maxWidth:'100%',boxSizing:'border-box',border:'1px solid var(--mw-line)',borderRadius:8,overflowWrap:'anywhere'}}>
    <legend>{ui('实际多视角图片')}</legend><p>{ui('绑定已经生成或导入的视角图片；保存会核对实际原版，不生成新图片或替换母版。')}</p>
    {message&&<p role="status">{ui(message)}</p>}
    {source&&<a href={url} target="_blank" rel="noopener">{ui('查看当前原图版本')}</a>}
    {views.map((v,i)=><div key={v.binding.assetVersionId} style={{marginBlock:12}}><label>{ui('视角名称')}<input aria-label={ui('视角名称')+' '+(i+1)} value={v.label} maxLength={40} disabled={disabled} style={{width:'100%',boxSizing:'border-box'}} onChange={e=>{setViews(a=>a.map((v,j)=>j===i?{...v,label:e.target.value}:v));setReviewed(false);}}/></label><img src={v.url} alt={v.label} style={{display:'block',width:'100%',maxHeight:160,objectFit:'contain'}}/><a href={v.url} download>{ui('下载原版视角')}</a>{!record&&<button type="button" disabled={disabled} onClick={()=>{setViews(a=>a.filter((_,j)=>j!==i));setReviewed(false);}}>{ui('移除此视角绑定')}</button>}</div>)}
    {!record&&!pending&&<><button type="button" disabled={disabled||views.length>=6||!pick} onClick={()=>run(choose)}>{ui('选择已有视角图片')}</button><label style={{display:'block',marginBlock:10}}><input type="checkbox" checked={reviewed} disabled={disabled} onChange={e=>setReviewed(e.target.checked)}/>{ui('我已核对这些实际图片与原图的主体及视角对应关系')}</label><button type="button" disabled={disabled||conflict||!reviewed||!source||!views.length||views.some(v=>!v.label.trim())} onClick={()=>run(save)}>{ui('保存实际视角绑定')}</button></>}
    {conflict&&<button type="button" disabled={busy||readOnly} onClick={()=>run(async()=>{const value=await api(base+'/element-views?sourceAssetId='+encodeURIComponent(asset.id));setRevision(value.revision);setConflict(false);setReviewed(false);})}>{ui('刷新项目版本并保留草稿')}</button>}
    {pending&&<button type="button" disabled={busy} onClick={()=>run(()=>api(base+'/element-views?operationId='+encodeURIComponent(pending)).then(accept))}>{ui('查询原视角保存结果')}</button>}
    {record&&<><p>{ui('已保存的视角集合')} · {record.views.length}</p>{!readOnly&&<button type="button" disabled={busy} onClick={()=>{if(!source)setSource(ref(record.source));setRecord(null);setReviewed(false);setMessage('');}}>{ui('追加新的视角版本')}</button>}</>}
    <button type="button" disabled={busy} onClick={onClose}>{ui('关闭多视角绑定')}</button>
  </fieldset>;
}
