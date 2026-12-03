import { providerPageData } from './provider-contract.mjs';
import { providerConfigurationEditor, providerConfigurationRequest } from './provider-configuration.mjs';
const clone = value => JSON.parse(JSON.stringify(value));
const text = value => typeof value === 'string' ? value : '';
export function providerDialogDraft(data, id) {
  const raw = data.providers?.find(p => p.id === id), provider = providerPageData(data).providers.find(p => p.id === id);
  if (!raw || !provider) throw new Error('供应商已不存在，请重新读取。');
  const plugin = (data.plugins || []).find(p => p.id === id || p.pid === raw.account?.agent);
  const words=(o,k)=>text(o[k+'s']?.['zh-CN']||o[k+'s']?.zh||o[k]);
  const options = (plugin?.options || []).filter(o => /^[a-z0-9_-]{1,40}$/.test(o.key)).map(o => ({key:o.key,label:words(o,'label'),description:words(o,'description'),confirm:words(o,'confirm'),on:o.on===true,placement:o.placement==='top'?'top':'',filtersModels:o.filtersModels===true}));
  return {
    id, name:provider.name, icon:text(raw.icon), provider, values:provider.configuration?providerConfigurationEditor(provider):{name:provider.name},
    models:clone(provider.models),chosen:[...(raw.chosen||[])],none:raw.noModels===true,best:raw.bestInFamily===true,
    contexts:clone(provider.contexts),outputs:clone(provider.outputs),compacts:clone(provider.compacts),modelPrefs:{},invalid:{},rateWindows:clone(raw.rateWindows||[]),
    plugin:plugin?{pid:plugin.pid,name:plugin.name||provider.name,options}:null,
    pluginValues:Object.fromEntries(options.map(o=>[o.key,o.on])),accountAgent:text(raw.account?.agent),website:provider.configuration?.locked?.includes('website')?'':text(raw.website),
    drawIds:(raw.drawIds||[]).filter(x=>typeof x==='string'),drawNames:clone(raw.drawNames||{}),drawPicks:raw.drawPicks===true,
    filmIds:[...(raw.filmIds||[])],hiddenDrawers:[...(raw.hiddenDrawers||[])],hiddenVideomakers:[...(raw.hiddenVideomakers||[])],
    takesModelHeaders:raw.takesModelHeaders===true,keySet:raw.key?.set===true,
    sensitive:Object.fromEntries(['key','headers','extraBody','proxy','balanceToken'].map(k=>[k,{mode:'keep',value:''}])),
    base:{rateWindows:clone(raw.rateWindows||[]),chosen:[...(raw.chosen||[])],none:raw.noModels===true,best:raw.bestInFamily===true,hiddenDrawers:[...(raw.hiddenDrawers||[])],hiddenVideomakers:[...(raw.hiddenVideomakers||[])],contexts:clone(provider.contexts),outputs:clone(provider.outputs),compacts:clone(provider.compacts),pluginValues:Object.fromEntries(options.map(o=>[o.key,o.on]))},
  };
}
export const dialogFingerprint=d=>JSON.stringify([d.values,d.chosen,d.none,d.best,d.hiddenDrawers,d.hiddenVideomakers,d.contexts,d.outputs,d.compacts,d.rateWindows,d.modelPrefs,d.pluginValues,Object.fromEntries(Object.entries(d.sensitive).map(([key,entry])=>[key,{mode:entry.mode,value:entry.mode==='replace'?entry.value:''}])),d.invalid]);
export function providerDialogPlan(draft) {
  if (draft.newProvider) {
    const id=text(draft.newProvider.id).trim(), name=text(draft.newProvider.name).trim(), chat=text(draft.newProvider.chat).trim();
    if (!id || !name) throw new Error('请填写供应商标识和名称。');
    let url; try { url=new URL(chat); } catch { throw new Error('请填写完整的 HTTP 或 HTTPS 对话接口地址。'); }
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password) throw new Error('对话接口必须是有效的 HTTP 或 HTTPS 地址，且不能包含用户名或密码。');
    const models=[...new Set(text(draft.newProvider.models).split(/[\r\n,，]+/).map(model=>model.trim()).filter(Boolean))];
    if (models.some(model=>/[\s\x00-\x1f\x7f]/.test(model))) throw new Error('模型 ID 无效。');
    const body={new:true,id,name,chat,models,key:text(draft.newProvider.key)};
    return [{path:'/api/provider/save',body,label:'供应商设置',intent:{action:'provider-create',id,name}}];
  }
  if(Object.values(draft.invalid||{}).some(Boolean))throw new Error('请修正尚未有效填写的模型配置。');
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const configuration=draft.provider.configuration?providerConfigurationRequest(draft.provider,draft.values).patch:draft.values.name!==draft.name?{name:draft.values.name.trim()}:{};
  if ('name' in configuration && !configuration.name) throw new Error('请填写供应商名称。');
  if (!Array.isArray(draft.chosen)||new Set(draft.chosen).size!==draft.chosen.length||draft.chosen.some(x=>!x||/[\s\x00-\x1f\x7f]/.test(x))) throw new Error('模型 ID 无效。');
  const body={id:draft.id,...configuration};
  if(!same(draft.chosen,draft.base.chosen)||draft.none!==draft.base.none||draft.best!==draft.base.best)Object.assign(body,{models:[...draft.chosen],noModels:draft.none&&!draft.chosen.length,bestInFamily:draft.best&&!draft.chosen.length&&!draft.none});
  for(const key of ['hiddenDrawers','hiddenVideomakers'])if(!same(draft[key],draft.base[key]))body[key]=[...draft[key]];
  if(!same(draft.rateWindows,draft.base.rateWindows)){
    const clock=(s,end=false)=>{if(!/^\d{1,2}:\d{2}$/.test(s))return false;const [h,m]=s.split(':').map(Number);return m<60&&h<=24&&(h<24||end&&m===0);};
    if(draft.rateWindows.length>8||draft.rateWindows.some(w=>!clock(w.start)||!clock(w.end,true)||w.start===w.end||!Number.isFinite(w.rate)||w.rate<=0||w.rate>1000||Math.abs(w.rate*1000-Math.round(w.rate*1000))>1e-6||w.days?.some(d=>!Number.isInteger(d)||d<0||d>6)))throw new Error('计价时段格式或倍率无效。');
    body.rateWindows=clone(draft.rateWindows);
  }
  for(const key of ['contexts','outputs','compacts'])if(!same(draft[key],draft.base[key])){
    for(const value of Object.values(draft[key]))if(!Number.isSafeInteger(value)||value<=0)throw new Error('模型限制必须是正整数，留空恢复默认。');body[key]=clone(draft[key]);
  }
  for(const pref of Object.values(draft.modelPrefs)){
    if(pref.price){const parts=['input','output','cache_read','cache_write','cache_write_1h'];const valid=p=>parts.every(k=>Number.isFinite(p[k]??0)&&(p[k]??0)>=0);let above=0;if(!valid(pref.price)||(pref.price.tiers||[]).some(t=>{const bad=!Number.isSafeInteger(t.above)||t.above<=above||!valid(t);above=t.above;return bad;}))throw new Error('模型价格或分层价格无效。');}
    if(pref.efforts?.some(v=>!['none','minimal','low','medium','high','xhigh','max'].includes(v)))throw new Error('推理级别无效。');
  }
  if(Object.keys(draft.modelPrefs).length)body.modelPrefs=clone(draft.modelPrefs);
  const steps=[];
  for(const option of draft.plugin?.options||[])if(draft.pluginValues[option.key]!==draft.base.pluginValues[option.key])steps.push({path:'/api/shared/provider-option',body:{provider:draft.plugin.pid,key:option.key,on:draft.pluginValues[option.key]},label:option.label});
  for(const [field,entry]of Object.entries(draft.sensitive)){
    if(entry.mode==='keep')continue;
    if(!['replace','clear'].includes(entry.mode))throw new Error('请选择保留、更换或清除配置。');
    const request={id:draft.id,field,mode:entry.mode};
    if(entry.mode==='replace'){
      if(!entry.value.trim())throw new Error('更换配置时不能为空。');
      if(['headers','extraBody'].includes(field)){
        const obj=JSON.parse(entry.value);if(!obj||typeof obj!=='object'||Array.isArray(obj))throw new Error('请填写 JSON 对象。');
        steps.push({path:'/api/shared/provider-settings',rawBody:JSON.stringify(request).slice(0,-1)+',"value":'+entry.value+'}',label:field});continue;
      }
      if(/[\x00-\x1f\x7f]/.test(entry.value)||entry.value.length>4096)throw new Error('敏感配置格式无效。');request.value=entry.value;
    }
    steps.push({path:'/api/shared/provider-settings',body:request,label:field});
  }
  if(Object.keys(body).length>1)steps.push({path:'/api/provider/save',body,label:'供应商设置'});
  return steps;
}
