// Server-owned authorizations stay inside the provider editor. No desktop
// credential is copied, no uncertain start is replayed, and callback values
// live only in their input until sent directly to the same-origin handler.
export function providerAuthPanel({h,doc,win,client,agent,plugin,revision,onRevision,onSaved,onError}) {
  const root=h('div',{className:'provider-auth-panel'});
  let open=false,busy=false,disposed=false,methods=[],operations=[],flow=null,prompt=null,inputs={},selected=null;
  const pluginMode=!!plugin;
  const base=pluginMode?'/api/shared/plugin-auth':'/api/shared/signins';
  const button=(text,run)=>{const n=h('button',{type:'button',className:'button',text,disabled:busy});n.addEventListener('click',()=>run().catch(onError));return n;};
  const text=value=>typeof value==='string'?value:'';
  function draw(){
    if(disposed)return;root.replaceChildren();if(!open)return;
    root.append(h('p',{className:'provider-hint',text:'授权保存到此服务器。回调地址只提交到本弹窗，不要发到聊天。'}));
    if(!flow&&!prompt&&!selected){
      for(const method of methods)root.append(button(method.label||method.name||'开始授权',()=>begin(method)));
      for(const op of operations.filter(op=>['waiting','running','installing','uncertain'].includes(op.state)))root.append(button('查看已有授权 · '+op.state,()=>read(op.operation)));
      if(!methods.length)root.append(h('p',{text:'此供应商当前未声明可用登录方式。请检查服务器插件状态。'}));
    }else if(prompt){
      root.append(h('p',{text:prompt.message||'完成授权信息'}));
      if(prompt.type==='select')for(const o of prompt.options||[])root.append(button(o.label||o.value,()=>answer(o.value)));
      else{const input=h('input',{type:prompt.secret?'password':'text','aria-label':prompt.message||'授权输入',autocomplete:'off',placeholder:prompt.placeholder||''});root.append(input,button('下一步',()=>answer(input.value)));}
    }else if(selected&&!flow){
      const key=h('input',{type:'password','aria-label':selected.label||'API 密钥',autocomplete:'new-password',placeholder:selected.placeholder||''});
      root.append(key,button('提交密钥',async()=>{const value=key.value;key.value='';await work(()=>start(value));}));
    }else{
      const labels={waiting:'等待官方授权',running:'正在授权',installing:'准备授权',done:'账号已保存',succeeded:'账号已保存',failed:'授权失败',uncertain:'结果不确定，请回读核对',canceled:'授权已取消'};
      root.append(h('p',{role:'status',text:labels[flow.state]||flow.state}));
      const url=flow.url||flow.deviceURL;
      if(url){try{const u=new URL(url);if(u.protocol==='https:'&&!u.username&&!u.password)root.append(h('a',{href:u.href,target:'_blank',rel:'noopener noreferrer',text:'打开官方授权页面 ↗'}));}catch{}}
      if(flow.deviceCode)root.append(h('code',{text:flow.deviceCode}));
      if(flow.instructions)root.append(h('p',{text:flow.instructions}));
      if(flow.pasteCallback||flow.pasteCode){const callback=h('input',{type:'password','aria-label':flow.pasteCode?'授权码':'完整 localhost 回调地址',autocomplete:'off'});root.append(callback,button('提交回调',async()=>{const value=callback.value;callback.value='';if(!value)return;await work(async()=>{await mutate(base+'/'+flow.operation+'/callback',{url:value});await read(flow.operation);});}));}
      root.append(button('刷新授权状态',()=>read(flow.operation)));
      if(['waiting','running','installing'].includes(flow.state))root.append(button('取消授权',()=>work(async()=>{await mutate(base+'/'+flow.operation+'/cancel',{});await read(flow.operation);})));
      if(['failed','canceled','done','succeeded'].includes(flow.state))root.append(button('返回登录方式',async()=>{flow=null;selected=null;await load();}));
    }
    root.append(button('收起授权',async()=>{open=false;draw();}));
  }
  async function get(path){const r=await client.get(path);if(disposed)return null;onRevision(r.revision);return r.data;}
  async function mutate(path,body){const r=await client.mutate(path,body,{revision:revision()});if(disposed)return null;onRevision(r.revision);return r.data;}
  async function work(run){if(busy||disposed)return;busy=true;draw();try{await run();}finally{busy=false;draw();}}
  async function load(){const data=await get(base);if(!data)return;
    if(pluginMode){const p=data.providers?.find(p=>p.id===plugin.pid);methods=p?.methods||[];operations=(data.operations||[]).filter(o=>o.provider===plugin.pid);}
    else{methods=(data.methods||[]).filter(m=>m.agent===agent&&m.available);operations=(data.signins||[]).filter(o=>o.agent===agent);}
    draw();
  }
  async function begin(method){await work(async()=>{selected=method;inputs={};prompt=null;flow=null;if(pluginMode)await nextPrompt();else await start();});}
  async function nextPrompt(){const r=await mutate('/api/plugin-signin/prompt',{provider:plugin.pid,method:selected.index,inputs});if(!r)return;if(r.error)throw Error('授权输入校验失败，请检查后重试。');if(r.prompt){prompt=r.prompt;return;}prompt=null;if(selected.type!=='api'||selected.keyless)await start();}
  async function answer(value){await work(async()=>{const r=await mutate('/api/plugin-signin/prompt',{provider:plugin.pid,method:selected.index,inputs,key:prompt.key,value});if(!r)return;if(r.error)throw Error('授权输入校验失败，请检查后重试。');inputs=r.inputs||inputs;await nextPrompt();});}
  async function start(key=''){
    const operation=win.crypto?.randomUUID?.().replaceAll('-','');if(!operation)throw Error('浏览器无法生成授权操作标识。');
    // Keep the identity on network errors so a retry is a status read only.
    flow={operation,state:'uncertain'};
    const body=pluginMode?{operation,provider:plugin.pid,method:selected.index,inputs,key,confirmed:true}:{operation,agent};
    const r=await mutate(pluginMode?base+'/start':base,body);if(!r)return;flow=r.authorization||r;await read(operation);
  }
  async function read(operation){const r=await get(base+'/'+operation);if(!r)return;flow=r.authorization||r;prompt=null;if(['done','succeeded'].includes(flow.state))await onSaved();draw();}
  return{element:root,async open(){open=true;try{await work(load);}catch(e){onError(e);}},dispose(){disposed=true;root.replaceChildren();}};
}
