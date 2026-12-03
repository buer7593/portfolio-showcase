import React,{useState} from 'react';
import {ui,useInterfaceLocale} from '../ui/locale-react.js';
export function MarkupEditor({node,readOnly,onApply,onRemove,onClose}){
  useInterfaceLocale();const [label,setLabel]=useState(node.data.label),[text,setText]=useState(node.data.presentation?.summary||''),[width,setWidth]=useState(node.data.markup.width),[height,setHeight]=useState(node.data.markup.height),[color,setColor]=useState(node.data.markup.color);
  const style={width:'100%',boxSizing:'border-box',padding:8,color:'var(--mw-text)',background:'var(--mw-control)',border:'1px solid var(--mw-line)',borderRadius:6},valid=label.trim()&&Number.isFinite(Number(width))&&Number(width)>=100&&Number(width)<=10000&&Number.isFinite(Number(height))&&Number(height)>=80&&Number(height)<=10000;
  return <div className="mw-dialog-backdrop"><section role="dialog" aria-modal="true" aria-label={ui('编辑画布标注')} style={{position:'relative',background:'var(--mw-panel,#202020)',color:'var(--mw-text)',border:'1px solid var(--mw-line)',borderRadius:12,padding:16,width:420,maxWidth:'calc(100vw - 48px)',maxHeight:'calc(100vh - 64px)',overflow:'auto',boxSizing:'border-box'}}>
    <h3>{ui({group:'编辑编组',comment:'编辑评论',overlay:'编辑覆盖层'}[node.type])}</h3>
    {node.type==='comment'&&<p>{ui('评论作者')}：{node.data.markup.author||ui('保存后记录本人账号')}</p>}
    <fieldset disabled={readOnly} style={{border:0,padding:0,minWidth:0,display:'grid',gap:12}}>
      <label>{ui('标注标题')}<input aria-label={ui('标注标题')} maxLength={160} value={label} style={style} onChange={e=>setLabel(e.target.value)}/></label>
      {node.type!=='group'&&<label>{ui('标注内容')}<textarea aria-label={ui('标注内容')} maxLength={1200} value={text} style={{...style,minHeight:90}} onChange={e=>setText(e.target.value)}/></label>}
      <label>{ui('标注宽度')}<input aria-label={ui('标注宽度')} type="number" min={100} max={10000} value={width} style={style} onChange={e=>setWidth(e.target.value)}/></label>
      <label>{ui('标注高度')}<input aria-label={ui('标注高度')} type="number" min={80} max={10000} value={height} style={style} onChange={e=>setHeight(e.target.value)}/></label>
      <label>{ui('标注颜色')}<select aria-label={ui('标注颜色')} value={color} style={style} onChange={e=>setColor(e.target.value)}>{[['amber','琥珀'],['blue','蓝色'],['green','绿色'],['rose','玫红']].map(([v,t])=><option key={v} value={v}>{ui(t)}</option>)}</select></label>
      <button type="button" disabled={!valid} onClick={()=>onApply({label:label.trim(),text,width:Number(width),height:Number(height),color})}>{ui('应用标注编辑')}</button>
      <button type="button" onClick={onRemove}>{ui(node.type==='group'?'解散编组并保留节点':'移除此标注')}</button>
    </fieldset>
    <button type="button" onClick={onClose}>{ui('关闭标注编辑')}</button>
  </section></div>;
}
