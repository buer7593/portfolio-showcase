import { initialModelRelaySelection } from '../../public/model-relay-route-definitions.js';
import React,{useEffect,useRef,useState} from 'react';
import {ui,useInterfaceLocale} from '../ui/locale-react.js';

export function ProjectSpeechPanel({project,onAction}){
  useInterfaceLocale();
  const [caps,setCaps]=useState(null),[input,setInput]=useState({connectionId:'',model:'',text:'',voice:'alloy',speed:1,format:'wav'}),[record,setRecord]=useState(null),[revision,setRevision]=useState(project.revision),[busy,setBusy]=useState(true),[message,setMessage]=useState(''),[pending,setPending]=useState(null);
  const modelSelection=useRef({projectId:project.id,explicit:false});
  const alive=useRef(true),locked=useRef(false),pendingRef=useRef(null),key='hmm-project-speech:v1:'+encodeURIComponent(project.id),readOnly=project.workspace?.canWrite===false;
  function remember(value){sessionStorage.setItem(key,JSON.stringify(value));pendingRef.current=value;setPending(value);}
  async function request(action,payload={}){return onAction({projectId:project.id,action:'speech'+action,payload});}
  function accept(value){
    if(!alive.current)return;
    const r=value.receipt;
    if(value.projectId!==project.id||!r||r.operationId!==pendingRef.current?.operationId||r.actor!==value.actor)throw Error(ui('配音结果尚未核对，请查询原操作。'));
    remember({...pendingRef.current,uncertain:false});
    setRecord(r);setRevision(value.revision);setInput(r.input);
    setMessage(r.status==='succeeded'?'配音已另存为独立音频版本，可试听或下载。':r.status==='estimated'?'请核对完整配音输入与本次费用。':r.status==='approved'?'费用已确认，尚未核对提交结果。':r.status==='cancelled'?'尚未提交的配音已取消。':'请查询原配音结果，不会自动重新提交。');
  }
  useEffect(()=>{
    alive.current=true;let disposed=false;if(modelSelection.current.projectId!==project.id)modelSelection.current={projectId:project.id,explicit:false};
    (async()=>{try{
      const value=await request('Capabilities');if(disposed)return;setCaps(value);setRevision(value.revision);
      const saved=JSON.parse(sessionStorage.getItem(key)||'null'),prior=[...(project.speechOperations||[])].reverse().find(r=>r.actor===value.actor&&!['succeeded','cancelled','failed'].includes(r.status));
      const recovery=saved?.operationId?saved:prior?{operationId:prior.operationId,stage:'recover'}:null;
      if(recovery){remember(recovery);const value=await request('Status',{operationId:recovery.operationId});if(disposed)return;accept(value);}
      else{const first=initialModelRelaySelection(value);if(!modelSelection.current.explicit)setInput(v=>first?({...v,connectionId:first.connectionId,model:first.model,format:first.formats.includes('wav')?'wav':first.formats[0]}):({...v,connectionId:'',model:''}));setMessage(value.supported?(value.defaultUnavailable?'已配置的默认配音模型当前不可用，请人工选择；不会自动切换。':''):value.reason);}
    }catch(error){if(!disposed){setMessage(error.message);if(!pendingRef.current&&sessionStorage.getItem(key)){pendingRef.current={stage:'unverified'};setPending({stage:'unverified'});}}}finally{if(!disposed)setBusy(false);}})();
    return()=>{disposed=true;alive.current=false;};
  },[project.id,onAction]);
  async function run(fn){if(locked.current)return;locked.current=true;setBusy(true);try{await fn();}catch(error){if(alive.current)setMessage(ui('配音结果尚未核对，请查询原操作。')+' '+error.message);}finally{locked.current=false;if(alive.current)setBusy(false);}}
  async function estimate(){
    const current=await request('Capabilities');if(!current.supported)throw Error(current.reason);setCaps(current);
    const operationId='speech-'+crypto.randomUUID();remember({operationId,stage:'estimate',uncertain:true});
    accept(await request('Estimate',{operationId,expectedRevision:current.revision,input}));
  }
  async function submit(value){remember({operationId:value.receipt.operationId,stage:'submit',uncertain:true});accept(await request('Submit',{operationId:value.receipt.operationId,expectedRevision:value.revision,estimateSha256:value.receipt.estimateSha256}));}
  async function confirm(){
    remember({operationId:record.operationId,stage:'confirm',uncertain:true});
    const value=await request('Confirm',{operationId:record.operationId,expectedRevision:revision,estimateSha256:record.estimateSha256,input:record.input,maximumCost:record.quote.totalMicros/1e6,currency:'CNY'});
    if(value.status==='approved')await submit(value);else accept(value);
  }
  async function cancel(){
    remember({operationId:record.operationId,stage:'cancel',uncertain:true});
    const value=await request('Cancel',{operationId:record.operationId,expectedRevision:revision,estimateSha256:record.estimateSha256});accept(value);
  }
  function reset(){sessionStorage.removeItem(key);pendingRef.current=null;setPending(null);setRecord(null);setMessage('');}
  const frozen=busy||readOnly||Boolean(record)||Boolean(pending),model=caps?.models?.find(m=>m.connectionId===input.connectionId&&m.model===input.model),valid=Boolean(model&&input.text.trim()&&input.voice.trim()&&Number.isFinite(input.speed)&&input.speed>=.25&&input.speed<=4);
  const control={width:'100%',boxSizing:'border-box',padding:8,background:'var(--mw-control)',color:'var(--mw-text)',border:'1px solid var(--mw-line)',borderRadius:6},output=record?.output;
  return <section aria-label={ui('项目文字配音')} onChangeCapture={()=>{modelSelection.current.explicit=true;}} style={{marginBlock:16,padding:14,border:'1px solid var(--mw-line)',borderRadius:10,minWidth:0,overflowWrap:'anywhere'}}>
    <h3>{ui('文字配音')}</h3><p>{ui('输入本次配音原文；获取独立估价后，由本人确认完整输入和费用。')}</p>
    {caps?.voiceDesign?.supported===false&&<p role="status" aria-label={ui('音色设计状态')}>{ui(caps.voiceDesign.reason)}</p>}
    {caps?.voiceClone?.supported===false&&<p role="status" aria-label={ui('声音克隆状态')}>{ui(caps.voiceClone.reason)}</p>}
    {caps?.fixture&&<p>{ui('本地验收模式：使用固定响应和测试素材，未调用付费模型。')}</p>}
    {message&&<p role="status">{ui(message)}</p>}
    <fieldset disabled={frozen} style={{border:0,padding:0,minWidth:0,display:'grid',gap:10}}>
      {caps?.defaultConfigured&&!caps.defaultUnavailable&&<p role="status">{ui('默认配音模型来自主站用途路由；本次仍可人工选择其他已配置模型。')}</p>}
      <label>{ui('配音模型')}<select aria-label={ui('配音模型')} value={model?JSON.stringify([input.connectionId,input.model]):''} style={control} onChange={e=>{const [connectionId,model]=JSON.parse(e.target.value),m=caps.models.find(v=>v.connectionId===connectionId&&v.model===model);setInput(v=>({...v,connectionId,model,format:m.formats.includes(v.format)?v.format:m.formats[0]}));}}><option value="" disabled>{ui('选择已配置模型')}</option>{caps?.models?.map(m=><option key={JSON.stringify([m.connectionId,m.model])} value={JSON.stringify([m.connectionId,m.model])}>{m.label}</option>)}</select></label>
      <label>{ui('配音原文')}<textarea aria-label={ui('配音原文')} value={input.text} maxLength={4096} style={{...control,minHeight:110,resize:'vertical'}} onChange={e=>setInput(v=>({...v,text:e.target.value}))}/></label>
      <label>{ui('音色')}<input aria-label={ui('音色')} value={input.voice} maxLength={100} style={control} onChange={e=>setInput(v=>({...v,voice:e.target.value}))}/></label>
      <label>{ui('语速')}<input aria-label={ui('语速')} type="number" min="0.25" max="4" step="0.05" value={input.speed} style={control} onChange={e=>setInput(v=>({...v,speed:Number(e.target.value)}))}/></label>
      <label>{ui('音频格式')}<select aria-label={ui('音频格式')} value={input.format} style={control} onChange={e=>setInput(v=>({...v,format:e.target.value}))}>{(model?.formats||[input.format]).map(f=><option key={f} value={f}>{f}</option>)}</select></label>
    </fieldset>
    {!record&&!pending&&<button type="button" disabled={busy||readOnly||!caps?.supported||!valid} onClick={()=>run(estimate)}>{ui('获取配音估价')}</button>}
    {record&&<><p>{ui('配音模型')} {record.input.model}</p><p>{ui('本次配音费用')} <strong>{record.quote.currency} {(record.quote.totalMicros/1e6).toFixed(6)}</strong> · {ui('操作状态')} {record.status}</p></>}
    {record?.status==='estimated'&&!pending?.uncertain&&<button type="button" disabled={busy||readOnly} onClick={()=>run(confirm)}>{ui('确认输入和费用并生成配音')}</button>}
    {record?.status==='approved'&&pending?.stage==='confirm'&&!pending?.uncertain&&<button type="button" disabled={busy||readOnly} onClick={()=>run(()=>submit({receipt:record,revision}))}>{ui('提交已确认配音')}</button>}
    {pending?.operationId&&<button type="button" disabled={busy} onClick={()=>run(()=>request('Status',{operationId:pending.operationId}).then(accept))}>{ui('查询原配音结果')}</button>}
    {record&&['estimated','approved'].includes(record.status)&&!pending?.uncertain&&!['submit','recover','unverified'].includes(pending?.stage)&&<button type="button" disabled={busy||readOnly} onClick={()=>run(cancel)}>{ui('取消尚未提交的配音')}</button>}
    {record?.status==='succeeded'&&output&&<div><audio aria-label={ui('配音试听')} controls preload="metadata" src={output.url} style={{width:'100%'}}/><a href={output.url} download>{ui('下载配音')}</a><p>{ui('音频版本')} {output.assetVersionId}</p></div>}
    {record&&['succeeded','cancelled'].includes(record.status)&&<button type="button" disabled={busy||readOnly} onClick={reset}>{ui('开始新的配音')}</button>}
  </section>;
}
