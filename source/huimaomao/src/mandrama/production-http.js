import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';

export function createProductionHttp({service,readJson,sendJson,ownerOf}) {
  return async function handleProduction(req,res,url,user) {
    const match=/^\/api\/mandrama\/projects\/([^/]+)(?:\/episodes\/([^/]+))?\/(.+)$/.exec(url.pathname);
    if(!match)return false;
    const projectId=decodeURIComponent(match[1]),episodeId=match[2]?decodeURIComponent(match[2]):'',suffix=match[3],owner=ownerOf(user);
    let action,fields={};
    if(!episodeId&&suffix==='video/capabilities'&&req.method==='GET')action='capabilities';
    else if(episodeId){
      if(suffix==='video/status'&&req.method==='GET')action='status';
      if(suffix==='video/estimate'&&req.method==='POST')action='estimate';
      if(suffix==='video/confirm'&&req.method==='POST')action='confirm';
      if(suffix==='delivery/render'&&req.method==='POST')action='render';
      if(suffix==='delivery/status'&&req.method==='GET')action='deliveryStatus';
      if(suffix==='delivery/restore-preview'&&req.method==='GET'){action='deliveryRestorePreview';fields={renderId:url.searchParams.get('renderId')||''};}
      if(suffix==='delivery/restore'&&req.method==='POST')action='deliveryRestore';
      if(suffix==='delivery/edit-settings'&&req.method==='GET'){action='mediaEditGet';fields=url.searchParams.has('operationId')?{operationId:url.searchParams.get('operationId')}:{};}
      if(suffix==='delivery/edit-settings'&&req.method==='POST')action='mediaEditSave';
      if(suffix==='delivery/restore-receipt'&&req.method==='GET'){action='deliveryRestoreReceipt';fields={operationId:url.searchParams.get('operationId')||''};}
      const shot=/^shots\/([^/]+)\/video$/.exec(suffix),candidate=/^shots\/([^/]+)\/candidates\/([^/]+)\/select$/.exec(suffix),reference=/^shots\/([^/]+)\/video-reference$/.exec(suffix);
      if(shot&&req.method==='POST'){action='submit';fields={shotId:decodeURIComponent(shot[1])};}
      if(reference&&req.method==='POST'){action='reference';fields={shotId:decodeURIComponent(reference[1])};}
      if(candidate&&req.method==='POST'){action='select';fields={shotId:decodeURIComponent(candidate[1]),candidateId:decodeURIComponent(candidate[2])};}
      if(suffix==='media'&&['GET','HEAD'].includes(req.method)&&url.searchParams.get('file')!=='roughcut.mp4'){
        const file=url.searchParams.get('file')||'',artifact=await service.media({owner,user,projectId,episodeId,file});
        const buffer=Buffer.isBuffer(artifact.buffer)?artifact.buffer:null;
        const info=buffer?{size:buffer.length}:await stat(artifact.file),headers={'Content-Type':artifact.mime||'video/mp4','Accept-Ranges':'bytes','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
        if(url.searchParams.get('download')==='1')headers['Content-Disposition']=`attachment; filename="${file}"`;
        let start=0,end=info.size-1,status=200;
        if(req.headers.range){
          const range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
          if(!range||(!range[1]&&!range[2])){res.writeHead(416,{'Content-Range':`bytes */${info.size}`});res.end();return true;}
          if(range[1]){start=Number(range[1]);if(range[2])end=Math.min(end,Number(range[2]));}
          else start=Math.max(0,info.size-Number(range[2]));
          if(!Number.isSafeInteger(start)||start<0||start>=info.size||end<start){res.writeHead(416,{'Content-Range':`bytes */${info.size}`});res.end();return true;}
          status=206;headers['Content-Range']=`bytes ${start}-${end}/${info.size}`;
        }
        headers['Content-Length']=end-start+1;res.writeHead(status,headers);
        if(req.method==='HEAD')res.end();else if(buffer)res.end(buffer.subarray(start,end+1));else{const stream=createReadStream(artifact.file,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);}return true;
      }
    }
    if(!action)return false;
    const body=req.method==='POST'?await readJson(req,{limitBytes:512*1024}):{};
    const result=await service.run({owner,user,projectId,episodeId,action,body:{...body,...fields}});
    sendJson(res,['submit','render'].includes(action)?202:200,result);return true;
  };
}

export function productionToolAction(toolId) {
  return ({'mandrama.video.capabilities':'capabilities','mandrama.video.status':'status','mandrama.video.estimate':'estimate','mandrama.video.submit':'generate','mandrama.video.select':'select','mandrama.video.reference':'reference','mandrama.delivery.render':'render','mandrama.delivery.status':'deliveryStatus','mandrama.delivery.restore_preview':'deliveryRestorePreview','mandrama.delivery.restore':'deliveryRestore','mandrama.delivery.edit_get':'mediaEditGet','mandrama.delivery.edit_save':'mediaEditSave'})[toolId]||null;
}
