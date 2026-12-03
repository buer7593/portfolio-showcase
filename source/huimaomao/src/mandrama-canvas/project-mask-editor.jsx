import React,{useEffect,useRef,useState} from 'react';
import {prepareLosslessUploadFile} from '../../public/image-upload-lossless.js';

export function ProjectMaskEditor({projectId,asset,model,instruction,api,onPrepared,onClose,onNotice}){
  const [source,setSource]=useState(null),[capability,setCapability]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('正在读取原图和当前通道…');
  const [tool,setTool]=useState('edit'),[brush,setBrush]=useState(48),[prepared,setPrepared]=useState(null);
  const [editPrompt,setEditPrompt]=useState(instruction||'');
  const mask=useRef(null),overlay=useRef(null),image=useRef(null),point=useRef(null),upload=useRef(null),locked=useRef(false);
  useEffect(()=>{let cancelled=false;
    (async()=>{try{
      const preview=await api(`/api/mandrama/projects/${encodeURIComponent(projectId)}/image-transforms/preview`,{method:'POST',body:{assetId:asset.id}});
      const caps=await api(`/api/mandrama/projects/${encodeURIComponent(projectId)}/images/capabilities`);
      if(cancelled)return;
      setSource(preview.source);setBrush(Math.max(4,Math.min(240,Math.round(preview.source.width/12))));
      const current=caps.models.find(value=>value.model===model)?.maskEditing;
      setCapability(current||{supported:false});setMessage(current?.supported?'在原图上涂红需要修改的区域，原图将保留。':'当前通道尚未支持遮罩编辑。可以绘制并保存遮罩；不会切换通道或提交生成。');
    }catch(error){if(!cancelled)setMessage(error.message);}})();
    return()=>{cancelled=true;};
  },[projectId,asset.id,model,api]);
  const url=source?`/api/asset-library/media?id=${encodeURIComponent(source.assetId)}&assetVersionId=${encodeURIComponent(source.assetVersionId)}&projectId=${encodeURIComponent(projectId)}&variant=original`:'';
  function reset(){
    if(!source||!mask.current)return;
    const context=mask.current.getContext('2d');context.globalCompositeOperation='source-over';context.fillStyle='white';context.fillRect(0,0,source.width,source.height);
    overlay.current.getContext('2d').clearRect(0,0,source.width,source.height);point.current=null;upload.current=null;setPrepared(null);
  }
  function stroke(event,start=false){
    if(!source||busy||locked.current||prepared||event.buttons===0&&!start)return;
    const canvas=overlay.current,rect=canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;
    const next={x:(event.clientX-rect.left)*source.width/rect.width,y:(event.clientY-rect.top)*source.height/rect.height};
    if(start){canvas.setPointerCapture(event.pointerId);point.current=next;}
    const previous=point.current;if(!previous)return;
    for(const [target,isOverlay] of [[mask.current,false],[canvas,true]]){
      const context=target.getContext('2d');context.globalCompositeOperation=isOverlay?(tool==='edit'?'source-over':'destination-out'):(tool==='edit'?'destination-out':'source-over');
      context.strokeStyle=isOverlay?'rgba(239,78,69,.55)':'white';context.lineWidth=brush;context.lineCap='round';context.lineJoin='round';
      context.beginPath();context.moveTo(previous.x,previous.y);context.lineTo(next.x+.01,next.y+.01);context.stroke();
    }
    point.current=next;upload.current=null;
  }
  async function importMask(event){
    let file=event.target.files?.[0];if(!file||busy||prepared)return;
    try{
      file=await prepareLosslessUploadFile(file,{pngOnly:true});
      if(file.size>4*1024*1024||file.type!=='image/png')throw Error('请选择4MB以内的PNG遮罩');
      const bitmap=await createImageBitmap(file);
      try{
        if(bitmap.width!==source.width||bitmap.height!==source.height)throw Error('遮罩像素尺寸必须与原图一致');
        const context=mask.current.getContext('2d');context.globalCompositeOperation='copy';context.drawImage(bitmap,0,0);context.globalCompositeOperation='source-over';
        const pixels=context.getImageData(0,0,source.width,source.height),preview=overlay.current.getContext('2d').createImageData(source.width,source.height);
        for(let at=0;at<pixels.data.length;at+=4){preview.data[at]=239;preview.data[at+1]=78;preview.data[at+2]=69;preview.data[at+3]=Math.round((255-pixels.data[at+3])*.55);}
        overlay.current.getContext('2d').putImageData(preview,0,0);upload.current=null;setPrepared(null);setMessage('遮罩已载入；保存时核对实际透明区域。');
      }finally{bitmap.close();}
    }catch(error){setMessage(error.message);}finally{event.target.value='';}
  }
  async function saveMask(){
    if(!source||busy||locked.current)return;
    locked.current=true;setBusy(true);
    try{
      const context=mask.current.getContext('2d'),data=context.getImageData(0,0,source.width,source.height).data;
      let edit=0,protect=0;for(let at=3;at<data.length;at+=4){if(data[at]===0)edit++;if(data[at]===255)protect++;}
      if(!edit||!protect)throw Error('请同时保留透明修改区域和不透明保护区域；不能提交空遮罩或全图重绘');
      if(!upload.current){let blob=await new Promise(resolve=>mask.current.toBlob(resolve,'image/png'));if(blob)blob=await prepareLosslessUploadFile(new File([blob],'mask.png',{type:'image/png'}),{pngOnly:true});if(!blob||blob.size>4*1024*1024)throw Error('遮罩无损压缩后仍超过4MB；不会自动缩图或降低画质，请选择较小的原图');upload.current={blob,operationId:'mask-upload-'+crypto.randomUUID()};}
      const pending=upload.current;
      if(!pending.session){const result=await api('/api/asset-library/uploads?projectId='+encodeURIComponent(projectId),{method:'POST',body:{projectId,name:'局部编辑遮罩',filename:'project-mask.png',mime:'image/png',mediaType:'image',bytes:pending.blob.size,operationId:pending.operationId}});pending.session=result.session;pending.target=result.upload.url;}
      if(!pending.assetId){
        const target=new URL(pending.target,location.origin);if(target.origin!==location.origin)throw Error('遮罩上传地址必须属于当前站点');target.searchParams.set('projectId',projectId);
        const response=await fetch(target,{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/octet-stream'},body:pending.blob});if(!response.ok)throw Error('遮罩上传尚未确认，请重试保存');
        const completed=await api('/api/asset-library/uploads/complete?projectId='+encodeURIComponent(projectId),{method:'POST',body:{id:pending.session.id,kind:'other'}});pending.assetId=completed.asset.id;
      }
      const result=await api(`/api/mandrama/projects/${encodeURIComponent(projectId)}/image-masks/prepare`,{method:'POST',body:{source:{assetId:source.assetId,assetVersionId:source.assetVersionId,sha256:source.sha256},maskAssetId:pending.assetId}});
      setPrepared(result.maskEdit);setMessage(`遮罩已保存：${result.maskStats.editablePixels} 像素可修改，${result.maskStats.protectedPixels} 像素保留。尚未提交生成。`);
    }catch(error){setMessage(error.message);}finally{locked.current=false;setBusy(false);}
  }
  async function proceed(){
    if(!prepared||!capability?.supported||busy||locked.current)return;
    locked.current=true;setBusy(true);
    try{await onPrepared(prepared,editPrompt.trim());onClose();}catch(error){setMessage(error.message);onNotice?.('局部编辑尚未完成：'+error.message);}finally{locked.current=false;setBusy(false);}
  }
  return <fieldset aria-label="项目遮罩局部编辑" disabled={busy} style={{minWidth:0,maxWidth:'100%',boxSizing:'border-box',margin:12,padding:12,border:'1px solid var(--mw-line)',borderRadius:8}}>
    <legend>遮罩局部编辑</legend>
    <p role="status">{message}</p>
    {capability&&!capability.supported&&<p>当前通道未接通遮罩编辑，保存遮罩不会提交生成，也不会自动切换供应商。</p>}
    {source&&<>
      <p>{source.width} × {source.height} · 红色为修改区域；透明PNG区域会送入编辑。模型可能影响边缘，输出保存为新候选。</p>
      <label>局部编辑指令<textarea aria-label="局部编辑指令" maxLength={30000} value={editPrompt} onChange={event=>setEditPrompt(event.target.value)} style={{width:'100%',minHeight:80,boxSizing:'border-box',resize:'vertical'}}/></label>
      <div style={{width:'100%',maxHeight:320,overflow:'auto',background:'#222'}}><div style={{position:'relative',width:'100%'}}>
        <img ref={image} src={url} alt="局部编辑原图" onLoad={reset} style={{width:'100%',height:'auto',display:'block'}}/>
        <canvas ref={overlay} width={source.width} height={source.height} aria-label="涂绘局部修改区域" onPointerDown={e=>stroke(e,true)} onPointerMove={e=>stroke(e)} onPointerUp={()=>{point.current=null;}} onPointerCancel={()=>{point.current=null;}} style={{position:'absolute',left:0,top:0,width:'100%',height:'100%',touchAction:'none',cursor:'crosshair'}}/>
      </div></div>
      <canvas ref={mask} width={source.width} height={source.height} hidden/>
      <div style={{display:'flex',flexWrap:'wrap',gap:8,marginTop:10}}>
        <button type="button" disabled={Boolean(prepared)} aria-pressed={tool==='edit'} onClick={()=>setTool('edit')}>涂绘修改区</button>
        <button type="button" disabled={Boolean(prepared)} aria-pressed={tool==='protect'} onClick={()=>setTool('protect')}>恢复保护区</button>
        <label>画笔像素<input type="range" min="4" max="240" value={brush} disabled={Boolean(prepared)} aria-label="遮罩画笔像素" onChange={event=>setBrush(Number(event.target.value))}/></label>
        <label>导入同尺寸PNG<input type="file" accept="image/png,.png" disabled={Boolean(prepared)} aria-label="导入项目遮罩" onChange={event=>void importMask(event)}/></label>
        <button type="button" onClick={reset}>清空并重新绘制</button>
        <button type="button" disabled={Boolean(prepared)} onClick={()=>void saveMask()}>保存遮罩输入</button>
        <button type="button" disabled={!prepared||!capability?.supported||!editPrompt.trim()} onClick={()=>void proceed()}>继续估价与确认</button>
      </div>
    </>}
    <button type="button" onClick={onClose}>关闭局部编辑</button>
  </fieldset>;
}
