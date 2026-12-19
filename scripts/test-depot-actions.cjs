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
    constructor(tag) { this.tagName=tag.toUpperCase();this.children=[];this.parentNode=null;this.listeners=new Map();this.attributes=new Map();this._id='';this.value='';this.textContent='';this.hidden=false;this.disabled=false;this.open=false;this.className='';this.selection=false; }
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
    close() { if(!this.open)return;this.open=false;this.dispatch('close'); }
    focus() { document.activeElement=this; }
    select() { this.selection=true; }
    getClientRects() { if(!this.isConnected)return [];let node=this;while(node){if(node.hidden)return [];node=node.parentNode;}return [{}]; }
  }
  document.head=new Element('head');document.body=new Element('body');
  document.getElementById=id=>ids.get(id)||null;
  document.createElement=tag=>new Element(tag);
  document.createTextNode=text=>({textContent:text,parentNode:null});
  const host=new Element('div');host.id='future-depot-actions';document.body.append(host);
  const selected=new Element('button');selected.setAttribute('role','tab');selected.setAttribute('aria-selected','true');document.body.append(selected);
  const add=new Element('button');add.id='custom-depot-open';document.body.append(add);
  const pencil=new Element('button');pencil.setAttribute('aria-label','Tech Stonks umbenennen');document.body.append(pencil);
  document.querySelector=selector=>selector==='.tabs [role="tab"][aria-selected="true"]'?selected:null;
  return {document,host,selected,pencil,get:id=>ids.get(id)};
}
function fixture(start={}, {mobile=false}={}) {
  const html=dom(),window={
    matchMedia: () => ({matches:mobile}),
    ResearchStudioAppearance: {setFieldError(field,error) {
      field.validationHint=error;
      if(error) field.setAttribute('aria-invalid','true');
      else field.removeAttribute('aria-invalid');
    }}
  };
  let view={ready:true,projectId:'floyd',private:true,unlocked:true,view:'future',portfolioId:'tech',depots:[{id:'tech',name:'Tech Stonks'},{id:'value',name:'Value Stonks'},{id:CUSTOM,name:'Income'}],...start};
  const calls=[];let onRename=async()=>{},onDrop=async()=>{};
  vm.runInNewContext(source,{document:html.document,window,console});
  window.DepotActions.init({getContext:()=>view,onRename:async(id,name,job)=>{calls.push({kind:'rename',id,name,job});return onRename(id,name,job);},onDrop:async(id,job)=>{calls.push({kind:'drop',id,job});return onDrop(id,job);}});
  return {...html,window,calls,view:()=>view,setView:value=>{view=value;},renameWith:fn=>{onRename=fn;},dropWith:fn=>{onDrop=fn;}};
}
function type(f,value) { f.get('depot-rename-name').value=value;f.get('depot-rename-name').dispatch('input'); }
async function save(f) { const event=f.get('depot-rename-form').dispatch('submit');await next();return event; }
async function yes(f) { f.get('depot-drop-yes').click();await next(); }

(async()=>{
  const f=fixture();
  eq(Object.isFrozen(f.window.DepotActions),true,'API frozen');
  eq(Object.keys(f.window.DepotActions),['init','rename','reset','sync']);
  eq(f.get('drop-depot').textContent,'drop depot','requested action copy');
  eq(f.get('drop-depot').hidden,false,'drop available in one unlocked Outlook depot');
  eq(f.host.hidden,false);
  eq(f.get('drop-depot').getAttribute('aria-label'),'Remove Tech Stonks');
  f.get('drop-depot').click();
  eq(f.get('depot-drop-dialog').open,true);
  eq(f.get('depot-drop-title').textContent,'are you sure?','exact confirmation title');
  eq(f.get('depot-drop-no').textContent,'No');eq(f.get('depot-drop-yes').textContent,'Yes');
  eq(f.document.activeElement,f.get('depot-drop-no'),'No receives safe initial focus');
  eq(f.get('depot-drop-name').textContent,'Tech Stonks','accessible target identity');
  f.get('depot-drop-no').click();
  eq(f.get('depot-drop-dialog').open,false,'No cancels');
  eq(f.calls.length,0,'No does not write');
  eq(f.document.activeElement,f.get('drop-depot'),'No restores trigger focus');
  f.get('drop-depot').click();
  eq(f.get('depot-drop-dialog').dispatch('cancel').defaultPrevented,true);
  eq(f.get('depot-drop-dialog').open,false,'Escape behaves like No');
  eq(f.calls.length,0);

  f.get('drop-depot').click();await yes(f);
  eq(f.calls.length,1);eq(f.calls[0].kind,'drop');eq(f.calls[0].id,'tech');
  eq(f.calls[0].job.projectId,'floyd');eq(f.calls[0].job.portfolioId,'tech');eq(Object.isFrozen(f.calls[0].job),true);
  eq(f.get('depot-drop-dialog').open,false,'successful drop closes');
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
    eq(f.get('depot-rename-name').validationHint,name.trim() ? 'Enter a valid portfolio name' : 'Enter a name');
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

  for(const options of [{projectId:'open',private:false,unlocked:true},{projectId:'ts',private:true,unlocked:true}]){
    const valid=fixture(options);eq(valid.get('drop-depot').hidden,false,'local Open and unlocked TS both supported');
    valid.get('drop-depot').click();await yes(valid);eq(valid.calls.length,1);
  }
  for(const options of [{view:'research'},{ready:false},{unlocked:false},{private:false},{projectId:'other'},{portfolioId:'overview'},{overview:true},{depots:[]}]){
    const blocked=fixture(options);eq(blocked.get('drop-depot').hidden,true,'action hidden without a single editable Outlook depot '+JSON.stringify(options));
    if(options.view==='research'||options.ready===false||options.unlocked===false||options.private===false||options.projectId==='other'||options.depots)eq(blocked.window.DepotActions.rename('tech'),false);
  }
  const overview=fixture({portfolioId:'overview'});eq(overview.window.DepotActions.rename(CUSTOM),true,'Overview pencil can rename another depot');overview.get('depot-rename-cancel').click();
  const outsideSaving=fixture({saving:true});eq(outsideSaving.get('drop-depot').disabled,true,'external save disables action');eq(outsideSaving.window.DepotActions.rename('tech'),false);

  const pending=fixture();let finish;
  pending.dropWith(()=>new Promise(resolve=>{finish=resolve;}));
  pending.get('drop-depot').click();await yes(pending);
  eq(pending.get('depot-drop-yes').disabled,true);eq(pending.get('depot-drop-no').disabled,true);eq(pending.get('drop-depot').disabled,true);
  eq(pending.calls[0].job.isCurrent(),true);
  pending.get('depot-drop-yes').dispatch('click');pending.get('drop-depot').dispatch('click');await next();eq(pending.calls.length,1,'double confirmation ignored');
  pending.get('depot-drop-dialog').dispatch('cancel');eq(pending.get('depot-drop-dialog').open,true,'escape cannot interrupt an active persistence callback');
  eq(pending.window.DepotActions.rename('value'),false,'second action cannot overlap');
  pending.setView({...pending.view(),depots:pending.view().depots.filter(d=>d.id!=='tech'),portfolioId:'overview'});pending.window.DepotActions.sync();
  eq(pending.calls[0].job.isCurrent(),true,'own successful removal/navigation does not invalidate project scope');
  eq(pending.get('depot-drop-dialog').open,true,'same-project render during save waits for callback');
  finish();await next();eq(pending.get('depot-drop-dialog').open,false);eq(pending.get('drop-depot').hidden,true,'Overview has no drop action after navigation');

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

  const removed=fixture();removed.get('drop-depot').click();removed.setView({...removed.view(),portfolioId:'value'});removed.window.DepotActions.sync();
  eq(removed.get('depot-drop-dialog').open,false,'switching selected depot before confirm cancels');eq(removed.calls.length,0);
  const locked=fixture();locked.window.DepotActions.rename('tech');locked.setView({...locked.view(),unlocked:false});locked.window.DepotActions.sync();
  eq(locked.get('depot-rename-dialog').open,false,'locking closes rename');eq(locked.get('depot-rename-name').value,'');

  const fail=fixture();fail.dropWith(async()=>{throw new Error('network');});
  fail.get('drop-depot').click();await yes(fail);
  eq(fail.get('depot-drop-dialog').open,true,'drop failure never falsely closes');
  eq(fail.get('depot-drop-error').hidden,false);eq(fail.get('depot-drop-yes').disabled,false);
  fail.dropWith(async()=>{});await yes(fail);eq(fail.get('depot-drop-dialog').open,false,'failed drop can be retried');
  fail.renameWith(async()=>{throw Object.assign(new Error('validation'),{code:'name'});});
  fail.window.DepotActions.rename('tech');type(fail,'Retry');await save(fail);
  eq(fail.get('depot-rename-dialog').open,true);eq(fail.get('depot-rename-name').getAttribute('aria-invalid'),'true','callback name validation marks field');
  eq(fail.get('depot-rename-name').value,'Retry','failed rename retains input');
  fail.renameWith(async()=>{throw new Error('network');});type(fail,'Retry 2');await save(fail);
  eq(fail.get('depot-rename-error').textContent,'Could not rename the portfolio. Please try again.');
  eq(fail.get('depot-rename-save').disabled,false,'failed rename can be retried');
  console.log('PASS',checks,'depot action confirmation, rename, validation, retry and async project-scope checks');
})().catch(error=>{console.error(error);process.exit(1);});
