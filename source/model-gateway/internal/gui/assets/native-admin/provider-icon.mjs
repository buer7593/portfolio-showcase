const png=new Set(['crush','zcode','alma','hanako','cindy','lody','typesafe','atomcode','snow','mlx-serve','mothx','zoo-code','kimi-code-desktop']);
export function providerIconSource(name,id=''){
 if(/^file:[0-9a-f]{16}\.(png|jpg|gif|webp|ico|svg)$/.test(name||''))return '/api/icons/'+name.slice(5);
 if(!name)name=id.startsWith('workbuddy')?'workbuddy-color':id==='codex'?'codex':id==='openai'?'openai':'generic';
 if(name==='generic'||!/^[a-zA-Z0-9_-]{1,80}$/.test(name))return './icons/generic.svg';
 return '/icons/'+name+(png.has(name)?'.png':'.svg');
}
