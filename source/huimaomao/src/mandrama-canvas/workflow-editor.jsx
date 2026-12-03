import {ui,useInterfaceLocale} from '../ui/locale-react.js';
import React,{useState} from 'react';
import {workflowForIntent} from '../../public/canvas-workflows.js';
import './workflow-editor.css';
export function WorkflowEditor({node,onSave,onRun,onClose,onPrevis,onPick,onAgent,readOnly=false}){
  useInterfaceLocale();
  const spec=workflowForIntent(node.data.workflow.key);
  const [form,setForm]=useState({...node.data.workflow});
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[approved,setApproved]=useState(false);
  const change=(key,value)=>{if(!readOnly)setForm(f=>({...f,[key]:value}));};
  const paid=['image','character','prompt'].includes(spec.key);
  const unresolved=['running','uncertain'].includes(node.data.workflow.state);
  async function execute(action){if(readOnly)return;setBusy(true);setError('');try{const result=await onRun({...form,action});if(result)setForm(f=>({...f,...result}));}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <div className="mw-dialog-backdrop" onPointerDown={e=>{if(e.target===e.currentTarget&&!busy)onClose();}} onKeyDown={e=>{if(e.key==='Escape'&&!busy)onClose();}}>
    <section className="mw-workflow-editor" role="dialog" aria-modal="true" aria-label={ui(spec.title)}>
      <header><div><small>{ui('当前项目工作流')}</small><h2>{ui(spec.title)}</h2></div><button onClick={onClose} disabled={busy} aria-label={ui('关闭工作流')}>×</button></header>
      {readOnly&&<p role="status">{ui('只读')}</p>}
      <fieldset disabled={busy||readOnly} style={{border:0,padding:0,margin:0,minWidth:0}}>
      <p>{ui(spec.hint)}</p>
      <label>{ui(spec.input)}<textarea aria-label={ui(spec.input)} rows={7} value={form.content} maxLength={12000} onChange={e=>change('content',e.target.value)}/></label>
      {['image','character','prompt'].includes(spec.key)&&<div className="mw-workflow-fields"><label>{ui('模型')}<select value={form.modelId} onChange={e=>change('modelId',e.target.value)}><option value="gpt-image-2">GPT Image 2</option><option value="nano-banana-pro">Nano Banana Pro</option><option value="nano-banana">Nano Banana</option></select></label><label>{ui('比例')}<select value={form.ratio} onChange={e=>change('ratio',e.target.value)}>{['1:1','16:9','9:16','4:3','3:4'].map(r=><option key={r}>{r}</option>)}</select></label><label>{ui('清晰度')}<select value={form.resolution} onChange={e=>change('resolution',e.target.value)}>{['1K','2K','4K'].map(r=><option key={r}>{r}</option>)}</select></label></div>}
      {['image','character','style'].includes(spec.key)&&<label>{ui('美学风格')}<textarea rows={2} value={form.style} onChange={e=>change('style',e.target.value)}/></label>}
      {['image','character','video','script'].includes(spec.key)&&<button disabled={busy} onClick={async()=>{setError('');try{const assets=await onPick();change('assetIds',assets.map(a=>a.id));}catch(e){setError(e.message);}}}>引用项目素材（{form.assetIds?.length||0}）</button>}
      {form.result&&<label>{ui('执行结果')}<textarea readOnly rows={5} value={form.result}/></label>}
      {paid&&<label className="mw-workflow-consent"><input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)}/>确认使用当前模型执行本次任务，可能产生费用</label>}
      {error&&<p role="alert">{error}</p>}
      <footer><button disabled={busy} onClick={()=>onSave(form)}>{ui('保存到画布')}</button><button disabled={busy} onClick={()=>onAgent(form)}>{ui('交给 Agent 继续')}</button>{spec.key==='previs'?<button disabled={busy} onClick={()=>onPrevis(form)}>{ui('打开3D预演')}</button>:<button disabled={busy||unresolved||(paid&&!approved)||!form.content.trim()} onClick={()=>execute('run')}>{busy?ui('正在执行…'):ui(spec.action)}</button>}{spec.key==='video'&&<button disabled={busy||unresolved||!form.episodeId} onClick={()=>execute('estimate')}>{ui('估算动态费用')}</button>}{unresolved&&<button disabled={busy} onClick={()=>execute('check')}>{ui('核对原工作流结果')}</button>}</footer>
      </fieldset>
    </section>
  </div>;
}
