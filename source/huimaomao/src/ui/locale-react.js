import {useEffect,useState} from 'react';

export function ui(key,params={}){
  const runtime=globalThis.window?.HmmI18n;
  return runtime?runtime.t(key,params):String(key??'').replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g,(match,name)=>Object.hasOwn(params,name)?String(params[name]):match);
}
// Locale updates trigger a normal render, preserving all editor state and keys.
export function useInterfaceLocale(){
  const [locale,setLocale]=useState(()=>globalThis.window?.HmmI18n?.getLocale()||'zh-CN');
  useEffect(()=>{const change=e=>{if(['zh-CN','en-US','ja-JP'].includes(e.detail?.locale))setLocale(e.detail.locale);};window.addEventListener('hmm-locale-change',change);return()=>window.removeEventListener('hmm-locale-change',change);},[]);
  return locale;
}
