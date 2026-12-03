import { PROVIDER_CONFIGURATION_FIELDS } from './provider-configuration.mjs';
import { providerDialogDraft, providerDialogPlan, dialogFingerprint } from './provider-dialog-contract.mjs';
import { parseAccountDirectory } from './account-contract.mjs';
import { parseQuotaDirectory } from './quota-contract.mjs';
import { providerAuthPanel } from './provider-auth-panel.mjs';
import { providerIconSource } from './provider-icon.mjs';

// Native-editor semantics: stage form/model/plugin edits; save once at footer.
export function createProviderSettingsDialog({doc,win=doc.defaultView,root,h,store,client,onClose}) {
  let dialog,title,header,body,footer,message,id=null,draft=null,baseline='',revision='',opener,disposed=false,busy=false,seq=0,discard=false,expanded=false,modelSettings=false,creating=false;
  let accounts=[],quotas=[],mode='picked',advancedOpen=false,afterDiscard=null,auth=null;
  const note=text=>h('p',{className:'provider-hint',text});
const plain=value=>typeof value==='string'?value:'';
  const button=(text,run,attrs={})=>{const n=h('button',{type:'button',className:'button',text,...attrs});n.addEventListener('click',e=>{e.stopPropagation?.();run(e);});return n;};
  const field=(label,...children)=>h('div',{className:'provider-form-row'},h('label',{className:'provider-field-label',text:label}),h('div',{className:'provider-field-content'},...children));
  function input(name,value,change,type='text'){const n=h('input',{type,'data-provider-field':name,'aria-label':name,...(type==='password'?{autocomplete:'new-password'}:{})});n.value=String(value??'');n.addEventListener('input',()=>change(type==='checkbox'?n.checked:n.value));return n;}
  function select(name,value,options,change){const n=h('select',{'aria-label':name,'data-provider-field':name});for(const [v,text]of options)n.append(h('option',{value:v,text}));n.value=String(value);n.addEventListener('change',()=>change(n.value));return n;}
  const dirty=()=>draft&&(creating?JSON.stringify(draft.newProvider):dialogFingerprint(draft))!==baseline;
  function status(text,error=false){message.textContent=text;message.classList.toggle('error',error);if(error&&draft)message.append(button('重新读取并放弃草稿',()=>reloadRetry().then(()=>status('已重新读取')).catch(e=>status(errorText(e),true)),{disabled:busy}));}
  const errorText=e=>e?.status===412?'配置已被其他页面修改，请重新读取后再保存。':e?.code==='ABORTED'||e?.code==='INTERNAL_ERROR'?'请求结果不确定，请重新读取核对，不要重复提交。':e?.message?.startsWith('The ')?'服务器未能完成请求，请重新读取核对。':e?.message||'请求失败。';
  function finish(){if(id===null&&!creating)return;auth?.dispose();auth=null;id=null;creating=false;draft=null;baseline='';discard=false;++seq;body.replaceChildren();footer.replaceChildren();root.classList.toggle('provider-modal-open',false);if(store.getState().draft?.action==='provider-create')void store.closeDraft();onClose();if(!disposed&&opener?.isConnected)opener.focus();}
  function close(force=false){if(!dialog?.open||busy)return false;if(!force&&dirty()){discard=true;drawFooter();return false;}dialog.close();finish();return true;}
  function ensure(){
    if(dialog)return;title=h('h2',{id:'provider-settings-title'});header=h('div',{className:'dialog-header'});body=h('div',{className:'provider-settings-body'});footer=h('div',{className:'provider-settings-footer'});message=h('div',{className:'provider-dialog-status',role:'status','aria-live':'polite'});
    dialog=h('dialog',{className:'editor-dialog provider-settings-dialog provider-native-form','aria-labelledby':'provider-settings-title'},header,body,message,footer);
    dialog.addEventListener('cancel',e=>{e.preventDefault();close();});dialog.addEventListener('close',()=>{if(!dialog.open)finish();});
    let outsideDown=false;const outside=e=>{if(e.target!==dialog)return false;const r=dialog.getBoundingClientRect?.();return !r||e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom;};
    dialog.addEventListener('pointerdown',e=>{outsideDown=outside(e);});dialog.addEventListener('click',e=>{if(outsideDown&&outside(e))close();outsideDown=false;});root.append(dialog);
  }
  async function load(keep=false){
    const token=seq;const rows=await Promise.all([client.get('/api/providers'),client.get('/api/shared/accounts'),client.get('/api/shared/quotas')]);
    if(disposed||token!==seq||id===null)return;
    if(rows.some(r=>r.revision!==rows[0].revision))throw new Error('读取期间配置发生变化，请重新读取。');
    revision=rows[0].revision;accounts=parseAccountDirectory(rows[1].data).accounts;quotas=parseQuotaDirectory(rows[2].data).quotas;
    const current=providerDialogDraft(rows[0].data,id);
    if(!keep){creating=false;draft=current;baseline=dialogFingerprint(draft);mode=draft.chosen.length?'picked':draft.none?'none':draft.best?'best':'list';}
    else{draft.provider.off=current.provider.off;draft.models=current.models;}
    draw();
  }
  const reloadRetry=()=>creating?loadCreate(draft?.targetName||''):load();
  async function loadCreate(preset=''){
    const token=seq;const rows=await Promise.all([client.get('/api/providers'),client.get('/api/shared/capabilities')]);
    if(disposed||token!==seq||id!==null)return;
    revision=rows[0].revision;
    draft={newProvider:{id:'',name:plain(preset),chat:'',models:'',key:''},targetName:plain(preset)};
    baseline=JSON.stringify(draft.newProvider);
    draw();
  }
  async function action(path,payload,activity=false){
    if(busy)return;busy=true;drawFooter();status('处理中…');
    try{const r=await client.mutate(path,payload,{revision});revision=r.revision;await load(true);if(!activity)await store.refresh();
      const results=r.data?.results;status(results?results.map(x=>(x.model||x.id||'模型')+'：'+(x.ok?'通过':('失败'+(x.status?' '+x.status:'')))).join('；'):path.endsWith('/test')?'测试已结束。':'已更新');
    }catch(e){status(errorText(e),true);}finally{busy=false;draw();}
  }
  async function save(){
    if(busy||!draft)return;let steps;try{if(!creating&&mode==='picked'&&!draft.chosen.length)throw new Error('请先选择至少一个模型，或选择“仅看用量”。');steps=providerDialogPlan(draft);}catch(e){status(errorText(e),true);return;}
    const expected=JSON.parse(JSON.stringify(draft));busy=true;drawFooter();status('正在保存…');let done=0;
    try{for(const step of steps){const r=await client.mutate(step.path,step.rawBody??step.body,{revision,...(step.rawBody?{rawJSON:true}:{})});revision=r.revision;done++;if(step.path==='/api/shared/provider-settings'&&r.data?.applied!==true)throw new Error('敏感设置提交结果不明确，请重新读取核对。');}
      if(creating){if(store.getState().draft)await store.closeDraft();await store.refresh();busy=false;close(true);return;}
      await load();
      const pending=providerDialogPlan(expected).filter(s=>s.path!=='/api/shared/provider-settings');
      for(const step of pending){
        if(step.path==='/api/shared/provider-option'&&draft.pluginValues[step.body.key]!==step.body.on)throw new Error('插件选项保存后的回显不一致，请核对。');
        if(step.path==='/api/provider/save')for(const [key,value]of Object.entries(step.body)){
          if(key==='id')continue;
          const actual=key==='models'?draft.chosen:key==='noModels'?draft.none:key==='bestInFamily'?draft.best:['rateWindows','hiddenDrawers','hiddenVideomakers','contexts','outputs','compacts'].includes(key)?draft[key]:key==='modelPrefs'?null:draft.provider.configuration?.values[key];
          if(key==='modelPrefs'){for(const [mid,pref]of Object.entries(value)){const m=draft.models.find(m=>m.id===(pref.id||mid));if(!m)throw new Error('模型保存后未在列表中找到。');for(const [field,v]of Object.entries(pref)){let matches=true;if(field==='name')matches=v?m.name===v:!m.default;else if(field==='ownImages')matches=!m.imageSet;else if(field==='images')matches=m.images===v;else if(field==='ownPrice')matches=!m.price;else if(field==='price')matches=['input','output','cache_read','cache_write','cache_write_1h'].every(k=>(m.price?.[k]??0)===(v[k]??0))&&JSON.stringify(m.price?.tiers||[])===JSON.stringify(v.tiers||[]);else if(field==='efforts')matches=!v.length||JSON.stringify(m.kept||m.efforts||[])===JSON.stringify((m.efforts||v).filter(x=>v.includes(x)));else if(field==='headers')matches=!!m.headersSet===(Object.keys(v).length>0);else if(['api','same','kind'].includes(field))matches=(m[field]||'')===v;else if(field==='reasonless')matches=m.reasonless===v;if(!matches)throw new Error('模型设置保存后的回显不一致：'+field);}}}
          else if(JSON.stringify(actual)!==JSON.stringify(value))throw new Error('设置保存后的回显不一致：'+key);
        }
      }
      await store.refresh();busy=false;close(true);
    }catch(e){busy=false;status((done?`已有 ${done} 项提交，请重新读取核对。`:'')+errorText(e),true);drawFooter();}
  }
  function drawFooter(){
    if(!footer)return;
    body?.setAttribute('aria-busy',String(busy));
    for(const child of body?.children||[])if(child.tagName?.toLowerCase()==='fieldset')child.disabled=busy;
    if(discard){footer.replaceChildren(note('设置尚未保存，是否放弃更改？'),button('继续编辑',()=>{discard=false;afterDiscard=null;drawFooter();}),button('放弃更改',()=>{const next=afterDiscard;afterDiscard=null;if(close(true))next?.();},{'data-provider-action':'discard'}));return;}
    footer.replaceChildren(creating?h('span',{className:'grow'}):button('移除',()=>store.openDraft('provider-delete',id),{className:'button quiet danger',disabled:busy}),h('span',{className:'grow'}),button('取消',()=>close(),{disabled:busy}),button(busy?'处理中…':creating?'创建供应商':'保存',save,{className:'button primary',disabled:busy||!draft,'data-provider-action':'save'}));
  }
  const ownsAccount=a=>a.provider===id||a.provider==='plugin:'+id;
  function accountField(){
    const box=h('div',{className:'provider-account-card'});
    for(const a of accounts.filter(ownsAccount)){
      const cb=input('account:'+a.id,'',()=>action('/api/shared/accounts/'+(a.on&&!a.paused?'off':'on'),{account:a.id}),'checkbox');cb.checked=!!a.on&&!a.paused;cb.disabled=!a.manageable||busy;
      const q=quotas.find(q=>q.provider===a.provider&&q.account===a.id);
      const readings=(q?.windows||[]).map(w=>h('div',{className:'provider-account-quota'},h('span',{text:w.name}),h('progress',{max:100,value:w.used??(w.remaining==null?0:100-w.remaining),'aria-label':w.name}),h('span',{text:(w.display?w.display+' · ':'')+(w.unlimited?'不限额':w.used!=null?`已用 ${w.used}%`:w.remaining!=null?`剩余 ${w.remaining}%`:'未知')+(w.resetsAt?' · '+new Date(w.resetsAt).toLocaleString('zh-CN')+' 重置':'')})));
      if(q?.balance)readings.push(note('余额 '+q.balance));
      if(!readings.length)readings.push(note(q?.error?'额度读取失败；保留上次有效读数。':'暂无读数。'));
      if(q?.refreshable)readings.push(button('刷新额度',()=>action('/api/shared/quotas/refresh',{account:a.id},true),{'aria-label':'刷新额度 '+a.id,disabled:busy}));
      box.append(h('div',{className:'provider-account-line'},cb,h('div',{},h('div',{},h('span',{text:a.alias||a.user||a.id}),h('span',{className:'provider-plan',text:a.plan||q?.plan||'套餐未提供'})),...readings)));
    }
    if(!auth)auth=providerAuthPanel({h,doc,win,client,agent:draft.accountAgent,plugin:draft.plugin,revision:()=>revision,onRevision:value=>{revision=value;},onSaved:async()=>{await load(true);await store.refresh();},onError:e=>status(errorText(e),true)});
    box.append(button('添加另一个账号',()=>auth.open(),{className:'button quiet'}),auth.element);
    return field('账号',box,note('网关使用勾选的服务器账号；多个账号按路由分配。本机登录保持不变。'));
  }
  function configControl(f){
    if(f.type==='enum'||f.type==='bool')return select(f.id,draft.values[f.id],f.options,v=>{draft.values[f.id]=v;});
    if(['list','headers'].includes(f.type)){const n=h('textarea',{'aria-label':f.label,'data-provider-field':f.id,rows:2});n.value=draft.values[f.id];n.addEventListener('input',()=>{draft.values[f.id]=n.value;});return n;}
    return input(f.id,draft.values[f.id],v=>{draft.values[f.id]=v;},f.type==='url'?'url':['number','integer','nullable'].includes(f.type)?'number':'text');
  }
  function modelsField(){
    const box=h('div',{}),tabs=h('div',{className:'provider-segments'});
    const noAPI=m=>{const api=draft.modelPrefs[m.id]?.api;if(api===undefined||!draft.provider.speaks.length)return m.noAPI===true;const apis=api?[api]:m.auto||[];return apis.length>0&&!apis.some(a=>draft.provider.speaks.includes(a));};
    for(const [key,label]of [['list','供应商列表'],['picked','仅所选'],['best','每系最新'],['none','仅看用量']])tabs.append(button(label,()=>{if(key!=='picked'){draft.chosen=[];draft.none=key==='none';draft.best=key==='best';}else{draft.best=false;draft.none=!draft.chosen.length;}mode=key;draw();},{className:'button '+(mode===key?'selected':''),'data-provider-mode':key,'aria-pressed':String(mode===key)}));
    const choose=ids=>{draft.chosen=[...ids];draft.none=!ids.length;draft.best=false;mode=ids.length?'picked':'none';draw();};
    box.append(tabs,h('div',{className:'provider-model-tools'},button('全选',()=>choose(draft.models.filter(m=>!noAPI(m)).map(m=>m.id))),button('全不选',()=>choose([])),button('只选免费',()=>choose(draft.models.filter(m=>!noAPI(m)&&(m.free||m.zero)).map(m=>m.id)))));
    const chips=h('div',{className:'provider-model-chips'}),models=draft.models;
    const automatic=models.filter(m=>!noAPI(m)&&(mode!=='best'||m.best)).slice(0,24).map(m=>m.id);
    const selected=draft.chosen.length?draft.chosen:['list','best'].includes(mode)?automatic:[];
    const visible=expanded?models:models.filter(m=>selected.includes(m.id));
    for(const m of visible){
      const on=selected.includes(m.id);
      chips.append(button((on?'✓ ':'')+m.name+(m.free||m.zero?' · 免费':''),()=>choose(on?selected.filter(x=>x!==m.id):[...selected,m.id]),{className:'button provider-model-chip '+(on?'selected':'')+(['list','best'].includes(mode)?' automatic':''),'data-provider-model':m.id,disabled:noAPI(m),'aria-pressed':String(on)}));
    }
    if(expanded||models.length>visible.length)chips.append(button(expanded?'收起':'显示其余 '+(models.length-visible.length)+' 个',()=>{expanded=!expanded;draw();}));
    const typed=input('model-id','',()=>{});typed.placeholder='添加模型 ID…';
    box.append(chips,h('div',{className:'provider-model-tools'},typed,button('添加模型',()=>{const v=typed.value.trim();if(!v||/[\s\x00-\x1f]/.test(v))return status('请输入有效模型 ID。',true);if(!draft.models.some(m=>m.id===v))draft.models.push({id:v,name:v,on:false});choose([...new Set([...draft.chosen,v])]);}),button('重新获取模型',()=>action('/api/provider/models',{id},true),{disabled:busy}),button('测试模型',()=>action('/api/provider/test',{id,test:draft.chosen.length?draft.chosen:draft.models.filter(m=>m.on).slice(0,1).map(m=>m.id)},true),{disabled:busy}),button('模型设置',()=>{modelSettings=!modelSettings;draw();})));
    if('unlisted'in draft.values){const cb=input('unlisted','',v=>{draft.values.unlisted=String(v);},'checkbox');cb.checked=draft.values.unlisted==='true';box.append(h('label',{className:'provider-inline-check'},cb,h('span',{text:'只通过路由分组使用'})));}
    box.append(note(mode==='none'?'只展示额度与用量，不向 Agent 或路由提供模型。':mode==='best'?'Agent 看到每个系列最新的模型，最多 24 个；供应商上架新版时自动更新。':'Agent 看到的是已勾选的模型。模型设置在点击保存后生效。'));
    for(const o of draft.plugin?.options||[])if(o.filtersModels&&draft.base.pluginValues[o.key])box.append(note('当前列表受插件选项“'+o.label+'”过滤；保存开关后重新获取列表。'));
    if(modelSettings)for(const [key,label]of [['contexts','全部模型上下文'],['outputs','全部模型输出上限'],['compacts','全部模型压缩阈值']])box.append(field(label,input(key+':*',draft[key]['*']??'',v=>{if(v==='')delete draft[key]['*'];else draft[key]['*']=Number(v);},'number')));
    if(modelSettings)for(const m of draft.models){
      const controls=h('details',{className:'provider-model-settings'},h('summary',{text:m.name}));
      controls.append(field('显示名称',input('model-name:'+m.id,draft.modelPrefs[m.id]?.name??m.name,v=>{draft.modelPrefs[m.id]={...draft.modelPrefs[m.id],name:v};})));
      controls.append(field('图像输入',select('model-images:'+m.id,draft.modelPrefs[m.id]?.ownImages?'auto':draft.modelPrefs[m.id]?.images??(m.imageSet?String(m.images):'auto'),[['auto','自动'],['true','支持'],['false','不支持']],v=>{const pref=draft.modelPrefs[m.id]={...draft.modelPrefs[m.id]};delete pref.images;delete pref.ownImages;if(v==='auto')pref.ownImages=true;else pref.images=v==='true';})));
      controls.append(field('推理级别',input('model-efforts:'+m.id,(draft.modelPrefs[m.id]?.efforts??m.kept??m.efforts??[]).join(', '),v=>{draft.modelPrefs[m.id]={...draft.modelPrefs[m.id],efforts:v.split(/[,，\s]+/).filter(Boolean)};})));
      controls.append(field('不发送推理参数',select('model-reasonless:'+m.id,draft.modelPrefs[m.id]?.reasonless??m.reasonless,[['false','关闭'],['true','开启']],v=>{draft.modelPrefs[m.id]={...draft.modelPrefs[m.id],reasonless:v==='true'};})));
      if(draft.provider.speaks.length>1)controls.append(field('接口协议',select('model-api:'+m.id,draft.modelPrefs[m.id]?.api??m.api??'',[['','自动'],...draft.provider.speaks.map(api=>[api,api])],v=>{draft.modelPrefs[m.id]={...draft.modelPrefs[m.id],api:v};})));
      controls.append(field('归并模型',input('model-same:'+m.id,draft.modelPrefs[m.id]?.same??m.same??'',v=>{draft.modelPrefs[m.id]={...draft.modelPrefs[m.id],same:v};})));
      if(m.ids)controls.append(field('上游模型 ID',input('model-vendor:'+m.id,draft.modelPrefs[m.id]?.id??m.vendor??'',v=>{draft.modelPrefs[m.id]={...draft.modelPrefs[m.id],id:v};})));
      if(draft.provider.marksKinds)controls.append(field('生成类型',select('model-kind:'+m.id,draft.modelPrefs[m.id]?.kind??m.kind??'',[['','自动'],['image','图像'],['video','视频']],v=>{draft.modelPrefs[m.id]={...draft.modelPrefs[m.id],kind:v};})));
      controls.append(priceField(m));
      if(draft.takesModelHeaders){const mode=select('model-headers-mode:'+m.id,'keep',[['keep','保留当前值'],['replace','更换'],['clear','清除']],v=>{delete draft.invalid['headers:'+m.id];if(v==='keep')delete draft.modelPrefs[m.id]?.headers;else if(v==='clear')draft.modelPrefs[m.id]={...draft.modelPrefs[m.id],headers:{}};else if(!draft.modelPrefs[m.id]?.headers)draft.invalid['headers:'+m.id]=true;});const value=input('model-headers:'+m.id,'',v=>{try{const headers=JSON.parse(v);if(!headers||Array.isArray(headers)||typeof headers!=='object'||Object.values(headers).some(x=>typeof x!=='string'||/[\r\n\x00]/.test(x)))throw Error();mode.value='replace';draft.modelPrefs[m.id]={...draft.modelPrefs[m.id],headers};delete draft.invalid['headers:'+m.id];}catch{draft.invalid['headers:'+m.id]=true;status('模型 Headers 需要 JSON 字符串对象。',true);}});controls.append(field('模型 Headers',mode,value,note(m.headersSet?'已设置；旧值不回填，未编辑时保留。':'未设置；旧值不回填，未编辑时保留。')));}
      for(const [key,label]of [['contexts','上下文'],['outputs','最大输出'],['compacts','压缩阈值']])controls.append(field(label,input(key+':'+m.id,draft[key][m.id]??'',v=>{if(v==='')delete draft[key][m.id];else draft[key][m.id]=Number(v);},'number')));
      controls.append(button('恢复默认',()=>{draft.modelPrefs[m.id]={name:'',efforts:[],reasonless:false,ownImages:true,api:'',same:'',ownPrice:true,...(m.ids?{id:''}:{}),...(draft.takesModelHeaders?{headers:{}}:{})};for(const key of ['contexts','outputs','compacts'])delete draft[key][m.id];draw();}));
      box.append(controls);
    }
    return field('模型',box);
  }
  function priceField(m){
    const pref=()=>draft.modelPrefs[m.id]??{},box=h('div',{className:'provider-price-settings'});
    const current=()=>pref().ownPrice?null:pref().price??m.price??null;
    box.append(select('model-price-mode:'+m.id,current()?'custom':'list',[['list','供应商标价'],['custom','自定义价格']],v=>{const x=draft.modelPrefs[m.id]={...pref()};delete x.price;delete x.ownPrice;if(v==='list')x.ownPrice=true;else x.price=JSON.parse(JSON.stringify(m.price||m.list||{input:0,output:0,cache_read:0,cache_write:0,cache_write_1h:0}));draw();}));
    if(current())for(const [key,label]of [['input','输入'],['output','输出'],['cache_read','缓存读取'],['cache_write','缓存写入'],['cache_write_1h','一小时缓存写入']])box.append(field(label+' / 百万 tokens',input('price:'+m.id+':'+key,current()[key]??0,v=>{const price=JSON.parse(JSON.stringify(current()));price[key]=Number(v);draft.modelPrefs[m.id]={...pref(),price};},'number')));
    if(current()){const tiers=h('textarea',{'aria-label':'长上下文分层价格',rows:3});tiers.value=JSON.stringify(current().tiers||[]);tiers.addEventListener('input',()=>{try{const value=JSON.parse(tiers.value);if(!Array.isArray(value))throw Error();draft.modelPrefs[m.id]={...pref(),price:{...current(),tiers:value}};delete draft.invalid['tiers:'+m.id];tiers.setCustomValidity?.('');}catch{draft.invalid['tiers:'+m.id]=true;tiers.setCustomValidity?.('请填写分层价格 JSON 数组。');}});box.append(field('分层价格',tiers));}
    return field('价格',box);
  }
  function mediaField(kind){const image=kind==='image',ids=image?draft.drawIds:draft.filmIds,key=image?'hiddenDrawers':'hiddenVideomakers',box=h('div',{className:'provider-model-chips'});for(const mid of ids){const on=!draft[key].includes(mid);box.append(button((on?'✓ ':'')+(image?draft.drawNames[mid]||mid:mid),()=>{draft[key]=on?[...draft[key],mid]:draft[key].filter(x=>x!==mid);draw();},{className:'button provider-model-chip '+(on?'selected':''),'data-provider-media':mid,'aria-pressed':String(on)}));}return field(image?'图像模型':'视频模型',box,note('只列出已勾选的模型；此设置与对话模型独立，在保存后生效。'));}
  function rateWindowsField(){const box=h('div',{className:'provider-rate-windows'});for(const [i,w]of draft.rateWindows.entries()){const row=h('div',{className:'provider-rate-window'});const days=h('div',{className:'provider-model-tools'});for(const [day,label]of ['日','一','二','三','四','五','六'].entries()){const cb=input('rate-day:'+i+':'+day,'',on=>{const selected=w.days?.length?[...w.days]:[0,1,2,3,4,5,6];if(!on&&selected.length===1&&selected[0]===day){cb.checked=true;status('每个时段至少选择一天；停用时请移除此时段。',true);return;}w.days=on?[...new Set([...selected,day])]:selected.filter(d=>d!==day);},'checkbox');cb.checked=!w.days?.length||w.days.includes(day);days.append(h('label',{},cb,h('span',{text:label})));}row.append(days,h('div',{className:'provider-model-tools'},input('rate-start:'+i,w.start,v=>{w.start=v;}),h('span',{text:'—'}),input('rate-end:'+i,w.end,v=>{w.end=v;}),input('rate:'+i,w.rate,v=>{w.rate=Number(v);},'number'),button('移除',()=>{draft.rateWindows.splice(i,1);draw();})));box.append(row);}box.append(button('添加计价时段',()=>{draft.rateWindows.push({start:'00:00',end:'24:00',rate:1});draw();},{disabled:draft.rateWindows.length>=8}),note('按服务器时区计价；多个时段重叠时，以第一个命中时段为准。'));return field('计价时段',box);}
  function pluginField(top=false){const box=h('div',{});for(const o of draft.plugin.options.filter(o=>(o.placement==='top')===top)){const n=select('option:'+o.key,draft.pluginValues[o.key],[['false','关闭'],['true','开启']],v=>{if(v==='true'&&o.confirm&&!win.confirm?.(o.confirm)){n.value=String(draft.pluginValues[o.key]);return;}draft.pluginValues[o.key]=v==='true';});box.append(h('div',{className:'provider-plugin-option'},h('div',{},h('span',{text:o.label}),note(o.description)),n));}return box.children.length?field('插件选项',box,note('插件声明并读取这些设置，更改在保存后生效。')):null;}
  function sensitiveInput(key,entry){const n=input('sensitive:'+key,entry.value,value=>{entry.value=value;},key==='balanceToken'?'password':'text');n.disabled=entry.mode!=='replace';n.autocomplete='new-password';return n;}
  function draw(){
    if(!draft)return;title.textContent=draft.name;
    if(creating){
      dialog.classList.toggle('provider-create-dialog',true);
      title.textContent='新建供应商';
      header.replaceChildren(title,h('span',{className:'grow'}),button('关闭',()=>close(),{'aria-label':'关闭新建供应商'}));
      const n=h('textarea',{'aria-label':'模型标识','data-provider-field':'models',rows:4});n.value=draft.newProvider.models;n.addEventListener('input',()=>{draft.newProvider.models=n.value;});
      const modelsField=field('模型标识',n,note('每行一个模型 ID，也可用逗号分隔。留空表示保存后再刷新目录。'));
      body.replaceChildren(h('fieldset',{className:'provider-form-fields',disabled:busy},h('p',{className:'provider-hint',text:'按 Magpie 的新供应商流程创建。供应商设置保存到服务器；密钥仅提交本次输入，不回显。'}),
        field('供应商标识',input('id',draft.newProvider.id,v=>{draft.newProvider.id=v;})),
        field('显示名称',input('name',draft.newProvider.name,v=>{draft.newProvider.name=v;})),
        field('对话接口地址',input('chat',draft.newProvider.chat,v=>{draft.newProvider.chat=v;},'url')),
        modelsField,
        field('供应商密钥',input('key',draft.newProvider.key,v=>{draft.newProvider.key=v;},'password'),note('仅用于本次创建请求；保存后不回显。')),
        note('支持 OpenAI 兼容接口；模型可以稍后在供应商设置中选择。')));
      drawFooter();return;
    }
    dialog.classList.toggle('provider-create-dialog',false);
    const site=/^https?:\/\//.test(draft.website)?h('a',{href:draft.website,target:'_blank',rel:'noopener noreferrer',text:new URL(draft.website).host+' ↗'}):null;
    const icon=h('img',{className:'provider-dialog-icon',src:providerIconSource(draft.icon,id),alt:''});icon.addEventListener('error',()=>{icon.src='./icons/generic.svg';},{once:true});
    header.replaceChildren(...[icon,title,h('span',{className:'grow'}),site,button('',()=>action('/api/provider/'+(draft.provider.off?'on':'off'),{id}),{'aria-label':'供应商启用状态','aria-pressed':String(!draft.provider.off),disabled:busy,className:'button provider-toggle '+(draft.provider.off?'off':'on')}),button('关闭',()=>close(),{'aria-label':'关闭供应商设置'})].filter(Boolean));
    const items=[],isAccount=!!draft.accountAgent||accounts.some(ownsAccount);
    if(isAccount){items.push(accountField());if(draft.plugin)items.push(field('运行方式',note('社区 '+draft.plugin.name+' 插件，使用服务器保存的账号。网关请求由插件处理。')));}
    const basic=['name','chat','responses','anthropic','gemini','decide','baseAPI'];
    for(const f of PROVIDER_CONFIGURATION_FIELDS.filter(f=>basic.includes(f.id)&&f.id in draft.values)){if(isAccount&&f.id==='name')continue;items.push(field(f.label,configControl(f)));}
    if(!isAccount){const value=draft.sensitive.key;items.push(field('API 密钥',note(draft.keySet?'已设置；不显示旧密钥正文。':'尚未设置 API 密钥。'),input('key',value.value,v=>{value.value=v;value.mode=v?'replace':'keep';},'password')));}
    if(draft.plugin)items.push(pluginField(true));
    const routing=['routing','affinity','sink'];if(accounts.filter(a=>ownsAccount(a)&&a.on&&!a.paused).length>1)for(const f of PROVIDER_CONFIGURATION_FIELDS.filter(f=>routing.includes(f.id)&&f.id in draft.values))items.push(field(f.label,configControl(f)));
    items.push(modelsField());if(draft.drawIds.length)items.push(mediaField('image'));if(draft.filmIds.length)items.push(mediaField('video'));if(draft.plugin)items.push(pluginField());
    const advanced=h('details',{className:'provider-advanced'},h('summary',{text:'高级'}));advanced.open=advancedOpen;advanced.addEventListener('toggle',()=>{advancedOpen=advanced.open;});
    for(const f of PROVIDER_CONFIGURATION_FIELDS.filter(f=>!basic.includes(f.id)&&f.id!=='unlisted'&&!routing.includes(f.id)&&f.id in draft.values))advanced.append(field(f.label,configControl(f),f.hint?note(f.hint):null));
    advanced.append(rateWindowsField());
    for(const [key,label]of [['headers','自定义 Headers'],['extraBody','Extra Body'],['proxy','代理'],['balanceToken','余额令牌']]){const v=draft.sensitive[key];advanced.append(field(label,select('sensitive-mode:'+key,v.mode,[['keep','保留当前值'],['replace','更换'],['clear','清除']],mode=>{v.mode=mode;draw();}),sensitiveInput(key,v),note('旧值不回填；保留时不提交此字段。')));}
    items.push(advanced);const scroll=body.scrollTop||0;body.replaceChildren(h('fieldset',{className:'provider-form-fields',disabled:busy},...items));body.scrollTop=scroll;drawFooter();
  }
  async function open(providerId,trigger){if(disposed||busy)return;if(dialog?.open&&dirty()){discard=true;drawFooter();return;}ensure();id=providerId;opener=trigger;draft=null;baseline='';discard=false;modelSettings=false;expanded=false;advancedOpen=false;++seq;header.replaceChildren(title,button('关闭',()=>close(),{'aria-label':'关闭供应商设置'}));body.replaceChildren(note('正在读取当前设置…'));status('');drawFooter();root.classList.toggle('provider-modal-open',true);if(!dialog.open)dialog.showModal();try{await load();}catch(e){status(errorText(e),true);body.replaceChildren(button('重新读取',()=>load().catch(e=>status(errorText(e),true))));}}
  async function create(trigger,preset=''){if(disposed||busy)return;if(dialog?.open&&creating&&dirty()){discard=true;drawFooter();return;}ensure();creating=true;id=null;opener=trigger;draft=null;baseline='';discard=false;modelSettings=false;expanded=false;advancedOpen=false;++seq;header.replaceChildren(h('h2',{text:'新建供应商'}),button('关闭',()=>close(),{'aria-label':'关闭新建供应商'}));body.replaceChildren(note('正在读取当前设置…'));status('');drawFooter();root.classList.toggle('provider-modal-open',true);if(!dialog.open)dialog.showModal();try{await loadCreate(preset);}catch(e){status(errorText(e),true);body.replaceChildren(button('重新读取',()=>loadCreate(preset).catch(e=>status(errorText(e),true))));}}
  const unload=e=>{if(dirty()){e.preventDefault();e.returnValue='';}};win?.addEventListener?.('beforeunload',unload);
  return{open,create,close,refresh(state){if(id!==null&&(state.page!=='providers'||state.view.status==='ready'&&!state.view.data.providers?.some(p=>p.id===id)))close(true);},dispose(){disposed=true;busy=false;close(true);dialog?.remove?.();win?.removeEventListener?.('beforeunload',unload);}};
}
