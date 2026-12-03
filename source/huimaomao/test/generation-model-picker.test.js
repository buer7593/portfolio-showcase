import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { GENERATION_MODEL_CATALOG, activeGenerationModel, normalizeGenerationModel, buildGenerationPayloads } from '../public/generation-submit-state.js';

function fixture(entry) {
  const elements=new Map();
  let document;
  class Element {
    constructor(){this.children=[];this.listeners={};this.dataset={};this.attrs={};this.hidden=false;}
    append(...items){this.children.push(...items);}
    replaceChildren(...items){this.children=[...items];}
    setAttribute(k,v){this.attrs[k]=v;}
    addEventListener(k,fn){(this.listeners[k]||=[]).push(fn);}
    dispatchEvent(event){for(const fn of this.listeners[event.type]||[])fn(event);}
    focus(){document.activeElement=this;}
    showModal(){this.open=true;}
    close(){this.open=false;this.dispatchEvent({type:'close'});}
    getBoundingClientRect(){return {left:100,right:900,top:100,bottom:700};}
    querySelectorAll(selector){return selector==='[data-model-id]'?this.children:[];}
    querySelector(selector){if(selector==='[aria-checked="true"]')return this.children.find(c=>c.attrs['aria-checked']==='true');return elements.get(selector);}
  }
  for(const id of ['#generationModelDialog','#generationModelTrigger','.generation-model-grid','#generationModelCount'])elements.set(id,new Element());
  const close=new Element(),cancel=new Element();
  elements.get('#generationModelDialog').querySelectorAll=()=>[close,cancel];
  document={activeElement:null,querySelector:id=>elements.get(id),createElement:tag=>Object.assign(new Element(),{tagName:tag})};
  const model=new Element();model.value='gpt-image-2.6-sunburst';model.options=GENERATION_MODEL_CATALOG.map(m=>({value:m.id}));
  let changes=0;model.addEventListener('change',()=>changes++);
  const source=readFileSync(new URL('../public/'+entry,import.meta.url),'utf8');
  const code=source.slice(source.indexOf('function initializeGenerationModelPicker() {'),source.indexOf('function toggleSizePopover() {'));
  const storage = new Map();
  const listenerStart = source.indexOf('  form.model.addEventListener("change", () => {');
  const listenerEnd = source.indexOf('  form.sizeTrigger', listenerStart);
  const listener = source.slice(listenerStart, listenerEnd);
  assert.match(listener, /localStorage.setItem/);
  vm.runInNewContext(code+'\ninitializeGenerationModelPicker(); updateGenerationModelTrigger();'+listener,{document,form:{model,sizePopover:new Element()},GENERATION_MODEL_CATALOG,activeGenerationModel,normalizeGenerationModel,GENERATION_MODEL_STORAGE_KEY:'grsai-image-model',localStorage:{setItem:(key,value)=>storage.set(key,value)},updateModelControls:()=>{},renderReferencePreview:()=>{},savedSeedreamGenerationReferences:null,isSeedream55:id=>id==="doubao-seedream-5-5-261028",isGptImage26:id=>id.startsWith('gpt-image-2.6-'),Event:class {constructor(type){this.type=type;}}});
  model.addEventListener('change', () => {
    // The real updateModelControls starts with this renderer; other parameter logic is browser-checked.
    vm.runInNewContext(code+'\nupdateGenerationModelTrigger();',{document,form:{model},GENERATION_MODEL_CATALOG,isGptImage26:id=>id.startsWith('gpt-image-2.6-')});
  });
  return {elements,model,close,cancel,storage,changes:()=>changes,document};
}
for (const entry of ['app.js','app-image-v3.js']) {
  test(entry+': activation applies once, persists, updates trigger and closes',()=>{
    const f=fixture(entry),dialog=f.elements.get('#generationModelDialog'),trigger=f.elements.get('#generationModelTrigger'),grid=f.elements.get('.generation-model-grid');
    assert.equal(grid.children.length, GENERATION_MODEL_CATALOG.length);
    for (const [index,card] of grid.children.entries()) {
      assert.equal(card.children[0].src, GENERATION_MODEL_CATALOG[index].icon);
      trigger.dispatchEvent({type:'click'});
      const before=f.changes(), changed=f.model.value!==card.dataset.modelId;
      card.dispatchEvent({type:'click'});
      assert.equal(dialog.open,false);
      assert.equal(f.model.value,card.dataset.modelId);
      assert.equal(f.changes(),before+Number(changed));
      if (changed) assert.equal(f.storage.get('grsai-image-model'),card.dataset.modelId);
      assert.equal(trigger.children[1].textContent,GENERATION_MODEL_CATALOG[index].name);
      assert.equal(trigger.children[0].src,GENERATION_MODEL_CATALOG[index].icon);
      assert.equal(f.document.activeElement,trigger);
      assert.equal(trigger.attrs['aria-expanded'],'false');
      assert.equal(buildGenerationPayloads({model:f.model.value,prompt:'offline only'},1)[0].model,card.dataset.modelId);
      card.dispatchEvent({type:'click'});
      assert.equal(f.changes(),before+Number(changed),'closed dialog cannot apply a second click');
      trigger.dispatchEvent({type:'click'});
      assert.equal(card.attrs['aria-checked'],'true','reopen restores applied model');
      f.cancel.dispatchEvent({type:'click'});
      assert.equal(f.model.value,card.dataset.modelId,'cancel never undoes applied model');
    }
  });
  test(entry+': navigation stays provisional, dismiss preserves model, unavailable options do not apply',()=>{
    const f=fixture(entry),dialog=f.elements.get('#generationModelDialog'),trigger=f.elements.get('#generationModelTrigger'),grid=f.elements.get('.generation-model-grid');
    const nav=key=>grid.dispatchEvent({type:'keydown',key,preventDefault(){}});
    for (const dismiss of [f.cancel,f.close]) {
      trigger.dispatchEvent({type:'click'});
      for (const key of ['ArrowRight','ArrowDown','ArrowLeft','ArrowUp','End','Home']) {
        nav(key);assert.equal(dialog.open,true);assert.equal(f.model.value,GENERATION_MODEL_CATALOG[0].id);assert.equal(f.changes(),0);assert.equal(f.storage.size,0);
      }
      nav('End');dismiss.dispatchEvent({type:'click'});
      trigger.dispatchEvent({type:'click'});assert.equal(grid.children[0].attrs['aria-checked'],'true');
      f.cancel.dispatchEvent({type:'click'});
    }
    trigger.dispatchEvent({type:'click'});
    f.model.options[1].disabled=true;grid.children[1].dispatchEvent({type:'click'});
    assert.equal(dialog.open,true);assert.equal(f.changes(),0);
    f.model.options.splice(1,1);grid.children[1].dispatchEvent({type:'click'});
    assert.equal(dialog.open,true);assert.equal(f.changes(),0);
  });
}

for (const entry of ['app.js', 'app-image-v3.js']) test(entry + ': outside clicks cancel without applying drafts or interfering with internal selection', () => {
  const f = fixture(entry);
  const dialog = f.elements.get('#generationModelDialog');
  const trigger = f.elements.get('#generationModelTrigger');
  const grid = f.elements.get('.generation-model-grid');
  const pointer = (type, x, y, target = dialog, button = 0) =>
    dialog.dispatchEvent({type, clientX:x, clientY:y, target, button});
  const click = (x, y, target = dialog) => {
    pointer('pointerdown', x, y, target);
    pointer('click', x, y, target);
  };

  for (const [x, y] of [[50,400], [950,400], [500,50], [500,750]]) {
    trigger.dispatchEvent({type:'click'});
    grid.dispatchEvent({type:'keydown',key:'End',preventDefault(){}});
    click(x, y);
    assert.equal(dialog.open, false, 'outside click closes from every side');
    assert.equal(f.model.value, 'gpt-image-2.6-sunburst');
    assert.equal(f.changes(), 0);
    assert.equal(trigger.attrs['aria-expanded'], 'false');
    assert.equal(f.document.activeElement, trigger);
    trigger.dispatchEvent({type:'click'});
    assert.equal(grid.children[0].attrs['aria-checked'], 'true', 'reopen discards draft');
    f.cancel.dispatchEvent({type:'click'});
  }

  trigger.dispatchEvent({type:'click'});
  click(500, 400);
  assert.equal(dialog.open, true, 'dialog interior whitespace stays open');
  for (const target of [grid.children[1], ...grid.children[1].children]) {
    click(500, 400, target);
    assert.equal(dialog.open, true, 'cards and their children stay open');
  }
  pointer('pointerdown', 500, 400, grid.children[1]);
  pointer('click', 50, 400);
  assert.equal(dialog.open, true, 'dragging out from card does not close');
  pointer('pointerdown', 50, 400);
  pointer('click', 500, 400);
  assert.equal(dialog.open, true, 'dragging in from backdrop does not close');
  pointer('pointerdown', 50, 400);
  pointer('pointercancel', 50, 400);
  pointer('click', 50, 400);
  assert.equal(dialog.open, true, 'cancelled pointer does not close');
  pointer('pointerdown', 50, 400, dialog, 2);
  pointer('click', 50, 400, dialog, 2);
  assert.equal(dialog.open, true, 'secondary button does not dismiss');
  grid.children[1].dispatchEvent({type:'click'});
  assert.equal(f.model.value, 'gpt-image-2.6-flare');
  assert.equal(f.changes(), 1, 'activation applies the exact choice once');
  assert.equal(dialog.open, false);
  assert.equal(f.document.activeElement, trigger);
});

test('parameters use an opaque contrasting surface and model dialog uses native top layer',()=>{
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  assert.match(html,/<dialog id="generationModelDialog"/);
  assert.doesNotMatch(html,/data-model-confirm/);
  assert.match(html,/data-model-dismiss/);
  assert.doesNotMatch(html,/<option value="gpt-image-2">/);
  assert.match(css,/#sizePopover\.size-popover[^}]+background: #252a33 !important/);
  const luminance=hex=>{const channels=hex.match(/../g).map(c=>parseInt(c,16)/255).map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);return channels[0]*0.2126+channels[1]*0.7152+channels[2]*0.0722;};
  for(const [fg,bg] of [['e4ebf7','252a33'],['e4ebf7','343d4c'],['ffffff','285675'],['d3dae7','343944']])assert.ok((luminance(fg)+0.05)/(luminance(bg)+0.05)>=4.5);
});
