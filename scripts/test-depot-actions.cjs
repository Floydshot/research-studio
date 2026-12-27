const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../client/depot-actions.js'), 'utf8');
const CUSTOM = 'depot-00000000-0000-4000-8000-000000000001';
const next = () => new Promise(resolve => setImmediate(resolve));
let checks = 0;
function eq(actual, expected, message) { checks++; assert.deepEqual(actual, expected, message); }

function dom() {
  const ids = new Map(), document = {activeElement:null};
  class Element {
    constructor(tag) {
      this.tagName=tag.toUpperCase();this.children=[];this.parentNode=null;this.listeners=new Map();this.attributes=new Map();this._id='';this.value='';this.textContent='';this.hidden=false;this.disabled=false;this.open=false;this.className='';this.selection=false;
      const style=new Map();
      this.style={setProperty:style.set.bind(style),removeProperty:style.delete.bind(style),getPropertyValue:key=>style.get(key)||''};
    }
    set id(value) { if(this._id)ids.delete(this._id);this._id=value;if(value)ids.set(value,this); }
    get id() { return this._id; }
    get isConnected() { let node=this;while(node){if(node===document.body||node===document.head)return true;node=node.parentNode;}return false; }
    append(...nodes) { for(const node of nodes){if(node.parentNode)node.remove();node.parentNode=this;this.children.push(node);} }
    remove() { if(this.parentNode){const siblings=this.parentNode.children;siblings.splice(siblings.indexOf(this),1);this.parentNode=null;} }
    addEventListener(name,listener) { if(!this.listeners.has(name))this.listeners.set(name,[]);this.listeners.get(name).push(listener); }
    setAttribute(key,value) { this.attributes.set(key,String(value)); }
    getAttribute(key) { return this.attributes.get(key)??null; }
    removeAttribute(key) { this.attributes.delete(key); }
    dispatch(name,extra={}) { const event={target:this,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},...extra};for(const listener of this.listeners.get(name)||[])listener(event);return event; }
    click() { if(!this.disabled)this.dispatch('click'); }
    showModal() { this.open=true; }
    close() { if(!this.open)return;this.open=false;setImmediate(()=>this.dispatch('close')); }
    focus() { document.activeElement=this; }
    select() { this.selection=true; }
    getClientRects() { if(!this.isConnected)return [];let node=this;while(node){if(node.hidden||node.tagName==='DIALOG'&&!node.open)return [];node=node.parentNode;}return [{}]; }
  }
  document.head=new Element('head');document.body=new Element('body');
  document.getElementById=id=>ids.get(id)||null;
  document.createElement=tag=>new Element(tag);
  document.createTextNode=text=>({textContent:text,parentNode:null});
  const selected=new Element('button');selected.setAttribute('role','tab');selected.setAttribute('aria-selected','true');document.body.append(selected);
  const add=new Element('button');add.id='custom-depot-open';document.body.append(add);
  const pencil=new Element('button');pencil.setAttribute('aria-label','Tech Stonks umbenennen');document.body.append(pencil);
  document.querySelector=selector=>selector==='.tabs [role="tab"][aria-selected="true"]'?selected:null;
  return {document,selected,pencil,get:id=>ids.get(id)};
}
function fixture(start={}, {mobile=false,trees}={}) {
  const html=dom(),window={
    matchMedia: () => ({matches:mobile}),
    ResearchStudioAppearance: {setFieldError(field,error) {
      field.validationHint=error;
      if(error) field.setAttribute('aria-invalid','true');
      else field.removeAttribute('aria-invalid');
    }}
  };
  let view={ready:true,projectId:'floyd',private:true,unlocked:true,view:'future',overview:true,portfolioId:'overview',depots:[{id:'tech',name:'Tech Stonks'},{id:'value',name:'Value Stonks'},{id:CUSTOM,name:'Income'}],...start};
  const calls=[];let onRename=async()=>{},onDrop=async()=>{};
  vm.runInNewContext(source,{document:html.document,window,console});
  window.DepotActions.init({getContext:()=>view,trees,onRename:async(id,name,job,tree)=>{calls.push({kind:'rename',id,name,job,tree});return onRename(id,name,job,tree);},onDrop:async(id,job)=>{calls.push({kind:'drop',id,job});return onDrop(id,job);}});
  return {...html,window,calls,view:()=>view,setView:value=>{view=value;},renameWith:fn=>{onRename=fn;},dropWith:fn=>{onDrop=fn;}};
}
function type(f,value) { f.get('depot-rename-name').value=value;f.get('depot-rename-name').dispatch('input'); }
async function save(f) { const event=f.get('depot-rename-form').dispatch('submit');await next();return event; }
async function yes(f) { f.get('depot-drop-yes').click();await next(); }
function requestDrop(f,id) {
  eq(f.window.DepotActions.rename(id,f.pencil),true,'Overview pencil opens depot editing');
  f.get('drop-depot').click();
}
const visible = node => node.getClientRects().length > 0;

(async()=>{
  const f=fixture();
  eq(Object.isFrozen(f.window.DepotActions),true,'API frozen');
  eq(Object.keys(f.window.DepotActions),['init','rename','reset','sync']);
  const trigger=f.get('drop-depot'), editor=f.get('depot-rename-dialog'), confirmation=f.get('depot-drop-dialog');
  eq(trigger.textContent,'Drop Depot','requested action copy');
  eq(visible(trigger),false,'no action outside Overview editing');
  eq(f.get('future-depot-actions'),undefined,'no footer host is needed');
  trigger.click();
  eq(confirmation.open,false,'a hidden trigger cannot open confirmation');
  eq(f.window.DepotActions.rename(CUSTOM,f.pencil),true);
  eq(visible(trigger),true,'drop shown in Overview editing');
  eq(trigger.parentNode,f.get('depot-rename-cancel').parentNode);
  eq(trigger.parentNode,f.get('depot-rename-save').parentNode);
  type(f,'Unsaved name');
  trigger.click();
  eq(editor.open,false,'editing gives way to confirmation');
  eq(confirmation.open,true);
  eq(f.get('depot-drop-title').textContent,'Are you sure?');
  eq(f.get('depot-drop-no').textContent,'No');eq(f.get('depot-drop-yes').textContent,'Yes');
  eq(f.document.activeElement,f.get('depot-drop-no'),'No receives safe initial focus');
  eq(f.get('depot-drop-name').textContent,'Income','confirmation identifies the depot opened by the pencil');
  f.get('depot-drop-no').click();
  await next();
  eq(confirmation.open,false,'No cancels');
  eq(editor.open,true,'No resumes editing');
  eq(f.get('depot-rename-name').value,'Unsaved name','reopening keeps the rename draft');
  eq(f.calls.length,0,'No does not write');
  eq(f.document.activeElement,trigger,'No restores trigger focus');
  trigger.click();
  eq(confirmation.dispatch('cancel').defaultPrevented,true);
  await next();
  eq(confirmation.open,false,'Escape behaves like No');
  eq(editor.open,true);
  eq(f.get('depot-rename-name').value,'Unsaved name');
  eq(f.calls.length,0);

  trigger.click();await yes(f);
  eq(f.calls.length,1);eq(f.calls[0].kind,'drop');eq(f.calls[0].id,CUSTOM);
  eq(f.calls[0].job.projectId,'floyd');eq(f.calls[0].job.portfolioId,CUSTOM);eq(Object.isFrozen(f.calls[0].job),true);
  eq(confirmation.open,false,'successful drop closes confirmation');
  eq(editor.open,false,'successful drop also closes editing');
  eq(f.document.activeElement,f.selected,'successful action focuses selected tab');

  f.pencil.focus();eq(f.window.DepotActions.rename('tech'),true);
  eq(f.get('depot-rename-dialog').open,true);
  eq(f.get('depot-rename-name').value,'Tech Stonks','current name prefilled');
  eq(f.get('depot-rename-name').selection,true,'current name selected');
  eq(f.document.activeElement,f.get('depot-rename-name'));
  f.get('depot-rename-cancel').click();eq(f.document.activeElement,f.pencil,'cancel returns to pencil');
  const mobile=fixture({}, {mobile:true});
  mobile.window.DepotActions.rename('tech');
  eq(mobile.document.activeElement,mobile.get('depot-rename-title'),'mobile opening leaves the keyboard closed');
  eq(mobile.get('depot-rename-title').getAttribute('autofocus'),'','native modal focuses the title first');
  eq(mobile.get('depot-rename-name').selection,false,'mobile input is not automatically selected');

  const trees=[{id:'redwood',name:'Redwood',src:'/redwood.svg'},{id:'birch',name:'Silver Birch',src:'/silver-birch.svg'},{id:'oak',name:'Oak',src:'/oak.svg'}];
  const picker=fixture({depots:[{id:'tech',name:'Tech Stonks',tree:'birch'},{id:'value',name:'Value Stonks'}]},{mobile:true,trees});
  const caption=picker.get('depot-tree-caption'), group=picker.get('depot-tree-picker'), preview=picker.get('depot-tree-preview');
  eq(picker.window.DepotActions.rename('tech',picker.pencil),true);
  eq(picker.document.activeElement,picker.get('depot-rename-title'),'tree picker keeps existing mobile focus');
  eq(caption.textContent,'Silver Birch','editor opens with the saved tree');
  eq(picker.get('depot-tree-mark').style.getPropertyValue('--depot-tree-image'),'url("/silver-birch.svg")');
  picker.get('depot-tree-next').click();eq(caption.textContent,'Oak');
  picker.get('depot-tree-next').click();eq(caption.textContent,'Redwood','next wraps to the first tree');
  picker.get('depot-tree-previous').click();eq(caption.textContent,'Oak','previous wraps to the last tree');
  eq(group.dispatch('keydown',{key:'ArrowLeft'}).defaultPrevented,true);
  eq(caption.textContent,'Silver Birch','arrow key changes the tree');
  const swipe=(endX,endY)=>{
    preview.dispatch('pointerdown',{pointerId:1,pointerType:'touch',isPrimary:true,clientX:80,clientY:45});
    preview.dispatch('pointerup',{pointerId:1,pointerType:'touch',isPrimary:true,clientX:endX,clientY:endY});
  };
  swipe(40,100);eq(caption.textContent,'Silver Birch','vertical gestures leave the tree alone');
  swipe(40,45);eq(caption.textContent,'Oak','left swipe advances the carousel');
  swipe(120,45);eq(caption.textContent,'Silver Birch','right swipe goes back');
  picker.get('depot-tree-next').click();picker.get('depot-rename-cancel').click();
  eq(picker.calls.length,0,'cancel does not save the selected tree');
  eq(picker.window.DepotActions.rename('tech',picker.pencil),true);
  eq(caption.textContent,'Silver Birch','reopening restores the saved selection');
  picker.get('depot-tree-next').click();type(picker,'Growth');
  let finishRename;
  picker.renameWith(()=>new Promise(resolve=>{finishRename=resolve;}));
  await save(picker);
  const {id:editedDepot,name:editedName,tree:editedTree,job:editScope}=picker.calls[0];
  eq([editedDepot,editedName,editedTree],['tech','Growth','oak'],'one callback submits the name and tree');
  eq(editScope.portfolioId,'tech','the third argument stays the persistence scope');
  eq(picker.get('depot-tree-next').disabled,true);
  eq(picker.get('depot-tree-previous').disabled,true);
  group.dispatch('keydown',{key:'ArrowRight'});eq(caption.textContent,'Oak','keyboard cannot change the pending choice');
  finishRename();await next();
  eq(picker.window.DepotActions.rename('value',picker.pencil),true);
  eq(caption.textContent,'Redwood','first tree is the default when no tree is saved');

  f.window.DepotActions.rename('tech');type(f,'  Mein   Wachstum  ');const event=await save(f);
  eq(event.defaultPrevented,true,'form never navigates');
  eq({kind:f.calls.at(-1).kind,id:f.calls.at(-1).id,name:f.calls.at(-1).name},{kind:'rename',id:'tech',name:'Mein Wachstum'});
  eq(f.get('depot-rename-dialog').open,false);
  f.window.DepotActions.rename('tech');type(f,'Tech Stonks');await save(f);
  eq(f.calls.at(-1).name,'Tech Stonks','own built-in name remains valid');
  for(const name of ['', '  ', 'Overview','ｏｖｅｒｖｉｅｗ','A24','Value Stonks','value stonks','Ｖａｌｕｅ　Ｓｔｏｎｋｓ','Income','<Depot>','Test\n','Hidden\u200b','x'.repeat(49)]){
    f.window.DepotActions.rename('tech');type(f,name);const before=f.calls.length;await save(f);
    eq(f.calls.length,before,'invalid/reserved/duplicate name rejected '+JSON.stringify(name));
    eq(f.get('depot-rename-name').getAttribute('aria-invalid'),'true');
    eq(f.get('depot-rename-name').validationHint,name.trim() ? 'Enter a valid depot name' : 'Enter a name');
    eq(f.get('depot-rename-error').hidden,true,'field validation leaves the form alert hidden');
    eq(f.get('depot-rename-name').value,name,'the value stays available for correction');
    type(f,'');eq(f.get('depot-rename-name').getAttribute('aria-invalid'),null,'editing dismisses the hint');
    type(f,'New name');eq(f.get('depot-rename-name').getAttribute('aria-invalid'),null,'corrected name clears mark');
    f.get('depot-rename-cancel').click();
  }
  f.window.DepotActions.rename(CUSTOM);type(f,'🚀'.repeat(48));await save(f);
  eq(f.calls.at(-1).name,'🚀'.repeat(48),'48 Unicode code points accepted');
  eq(f.window.DepotActions.rename('missing'),false,'unknown depot cannot be renamed');
  eq(f.window.DepotActions.rename('__proto__'),false,'forbidden IDs rejected');

  const ts=fixture({projectId:'ts'});
  requestDrop(ts,'value');await yes(ts);
  eq(ts.calls.map(({kind,id})=>({kind,id})),[{kind:'drop',id:'value'}],'an unlocked TS Overview retains built-in depot removal');
  for(const options of [{view:'research'},{view:'performance'},{overview:false,portfolioId:'tech'},{ready:false},{unlocked:false},{private:false},{projectId:'other'},{depots:[]}]){
    const blocked=fixture(options);
    eq(blocked.window.DepotActions.rename('tech'),false,'editing requires an available Outlook Overview '+JSON.stringify(options));
    eq(visible(blocked.get('drop-depot')),false);
    blocked.get('drop-depot').click();await yes(blocked);
    eq(blocked.calls.length,0);
  }
  const outsideSaving=fixture({saving:true});eq(outsideSaving.get('drop-depot').disabled,true,'external save disables action');eq(outsideSaving.window.DepotActions.rename('tech'),false);

  const pending=fixture();let finish;
  pending.dropWith(()=>new Promise(resolve=>{finish=resolve;}));
  requestDrop(pending,'tech');await yes(pending);
  eq(pending.get('depot-drop-yes').disabled,true);eq(pending.get('depot-drop-no').disabled,true);eq(pending.get('drop-depot').disabled,true);
  eq(pending.calls[0].job.isCurrent(),true);
  pending.get('depot-drop-yes').dispatch('click');pending.get('drop-depot').dispatch('click');await next();eq(pending.calls.length,1,'double confirmation ignored');
  pending.get('depot-drop-dialog').dispatch('cancel');eq(pending.get('depot-drop-dialog').open,true,'escape cannot interrupt an active persistence callback');
  eq(pending.window.DepotActions.rename('value'),false,'second action cannot overlap');
  pending.setView({...pending.view(),depots:pending.view().depots.filter(d=>d.id!=='tech'),portfolioId:'overview'});pending.window.DepotActions.sync();
  eq(pending.calls[0].job.isCurrent(),true,'own successful removal/navigation does not invalidate project scope');
  eq(pending.get('depot-drop-dialog').open,true,'same-project render during save waits for callback');
  finish();await next();eq(pending.get('depot-drop-dialog').open,false);eq(visible(pending.get('drop-depot')),false,'no drop action remains visible after removal');

  const stale=fixture();let failOld;
  stale.renameWith(()=>new Promise((_,reject)=>{failOld=reject;}));
  stale.window.DepotActions.rename('tech');type(stale,'Private Name');await save(stale);
  eq(stale.get('depot-rename-save').disabled,true);eq(stale.get('depot-rename-name').disabled,true);
  stale.setView({...stale.view(),projectId:'ts'});stale.window.DepotActions.sync();
  eq(stale.calls[0].job.isCurrent(),false,'project switch invalidates captured job');
  eq(stale.get('depot-rename-dialog').open,false);eq(stale.get('depot-rename-name').value,'','old private input cleared');
  failOld(new Error('old request failed'));await next();
  eq(stale.get('depot-rename-error').textContent,'','old error does not leak into next project');
  eq(stale.get('depot-rename-save').disabled,false,'new scope not left busy');

  const removed=fixture();requestDrop(removed,'tech');
  removed.setView({...removed.view(),overview:false,portfolioId:'value'});removed.window.DepotActions.sync();
  eq(removed.get('depot-drop-dialog').open,false,'leaving Overview before confirm cancels');
  await yes(removed);eq(removed.calls.length,0);
  const locked=fixture();locked.window.DepotActions.rename('tech');locked.setView({...locked.view(),unlocked:false});locked.window.DepotActions.sync();
  eq(locked.get('depot-rename-dialog').open,false,'locking closes rename');eq(locked.get('depot-rename-name').value,'');

  const fail=fixture();fail.dropWith(async()=>{throw new Error('network');});
  requestDrop(fail,'tech');await yes(fail);
  eq(fail.get('depot-drop-dialog').open,true,'drop failure never falsely closes');
  eq(fail.get('depot-drop-error').hidden,false);eq(fail.get('depot-drop-yes').disabled,false);
  fail.dropWith(async()=>{});await yes(fail);eq(fail.get('depot-drop-dialog').open,false,'failed drop can be retried');
  fail.renameWith(async()=>{throw Object.assign(new Error('validation'),{code:'name'});});
  fail.window.DepotActions.rename('tech');type(fail,'Retry');await save(fail);
  eq(fail.get('depot-rename-dialog').open,true);eq(fail.get('depot-rename-name').getAttribute('aria-invalid'),'true','callback name validation marks field');
  eq(fail.get('depot-rename-name').value,'Retry','failed rename retains input');
  fail.renameWith(async()=>{throw new Error('network');});type(fail,'Retry 2');await save(fail);
  eq(fail.get('depot-rename-error').textContent,'Could not rename the depot. Please try again.');
  eq(fail.get('depot-rename-save').disabled,false,'failed rename can be retried');
  console.log('PASS',checks,'depot action confirmation, rename, validation, retry and async project-scope checks');
})().catch(error=>{console.error(error);process.exit(1);});
