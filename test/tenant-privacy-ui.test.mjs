import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {privateBrowser} from '../public/private-browser.js';

// The real noVNC module is served by the authenticated web route. Substitute
// only that dependency, keeping the actual modal, state transitions and keys.
const fixtureUrl='data:text/javascript,'+encodeURIComponent(`
  export default class Viewer extends EventTarget {
    constructor(){super();Viewer.current=this;this.sent=[]}
    sendKey(...args){this.sent.push(args)}
    focus(){this.focused=true}
    disconnect(){this.disconnected=true}
  }
`);
const {default:Viewer}=await import(fixtureUrl);
const hook=registerHooks({resolve(specifier,context,next){
  return specifier==='/viewer/core/rfb.js'?{shortCircuit:true,url:fixtureUrl}:next(specifier,context);
}});
test.after(()=>hook.deregister());

class Element extends EventTarget{
  constructor(tag){super();this.tag=tag;this.children=[];this.style={};this.attrs={}}
  setAttribute(name,value){this.attrs[name]=value}
  removeAttribute(name){delete this.attrs[name]}
  querySelectorAll(){return this.controls}
  showModal(){this.open=true}
  close(){this.open=false;this.dispatchEvent(new Event('close'))}
  append(...children){for(const child of children){child.parent=this;this.children.push(child)}}
  after(child){this.parent.append(child)}
  remove(){this.parent.children=this.parent.children.filter(child=>child!==this);this.parent=null}
  replaceChildren(){for(const child of [...this.children])child.remove()}
  scrollIntoView(){}
  get isConnected(){return this.tag==='dialog'||this.parent?.isConnected}
  *tree(){yield this;for(const child of this.children)yield* child.tree()}
}
function fixture(t,{ar=false,live=true,respond}={}){
  const dialog=new Element('dialog');
  const els={privateBrowser:dialog};
  for(const id of ['privateScreen','privateStatus','openBrowser','browserToolLabel','closeBrowser','privateTitle','privateInfo']){
    els[id]=new Element('div');
    dialog.append(els[id]);
  }
  const actions={};
  for(const action of ['private','status','resume','stop','extend','erase']){
    const button=actions[action]=new Element('button');
    button.dataset={action};dialog.append(button);
  }
  dialog.controls=Object.values(actions);
  const props={document:Object.assign(new EventTarget(),{getElementById:id=>els[id],createElement:tag=>new Element(tag)}),
    window:new EventTarget(),location:{host:'test.invalid'},confirm:()=>true};
  for(const [name,value] of Object.entries(props)){
    const original=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>{if(original)Object.defineProperty(globalThis,name,original);else delete globalThis[name]});
  }
  const owner='fixture';
  const state={privateBrowser:true,privateBrowserLive:live,user:{handle:owner},browserBinding:'binding'};
  const current={mode:'private',paused:true,proof:'c'.repeat(64),remainingMs:300000};
  const calls=[];
  const show=privateBrowser({
    owner:()=>owner,language:()=>ar?'ar':'en',
    request:async(path,body)=>{
      calls.push({path,body});
      const reply=respond?.(body,calls.length);
      if(reply)return reply;
      if(body.action!=='private')return {mode:'off',paused:false};
      if(current.fail)throw Error(current.fail);
      return current;
    }
  });
  show(state);
  els.openBrowser.onclick();
  t.after(()=>els.closeBrowser.onclick());
  const find=text=>[...dialog.tree()].find(node=>node.textContent===text);
  return {els,actions,dialog,calls,find,state,show,current};
}

test('no touch input before the agent pause and viewer handshake, or after a binding change',async t=>{
  const {els,actions,find,show,state,current,dialog,calls}=fixture(t);
  await Promise.resolve();
  current.paused=false;
  await actions.private.onclick();
  assert.equal(find('Keyboard'),undefined);
  assert.match(els.privateStatus.textContent,/Status unavailable/);
  current.paused=true;
  await actions.private.onclick();
  const view=Viewer.current;
  assert.equal(els.privateScreen.inert,true);
  assert.equal(find('Keyboard'),undefined);
  view.dispatchEvent(new Event('connect'));
  assert.equal(els.privateScreen.inert,false);
  assert.match(els.privateStatus.textContent,/Agent stopped/);
  find('Address bar').onclick();
  assert.deepEqual(view.sent,[[0xffe3,'ControlLeft',true],[108,'KeyL'],[0xffe3,'ControlLeft',false]]);
  find('Keyboard').onclick();
  assert.ok([...dialog.tree()].every(e=>!['input','textarea'].includes(e.tag)));
  const callCount=calls.length;
  find('⇧').onclick();
  find('A').onclick();
  find('a').onclick();
  find('⌫').onclick();
  find('↵').onclick();
  assert.deepEqual(view.sent.slice(3),[[65,null],[97,null],[0xff08,'Backspace'],[0xff0d,'Enter']]);
  assert.equal(calls.length,callCount);
  const stale=find('a');
  show({...state,browserBinding:'other-login'});
  assert.equal(dialog.open,false);
  assert.equal(view.disconnected,true);
  assert.equal(find('Keyboard'),undefined);
  stale.onclick();
  assert.equal(view.sent.length,7);
});

test('Arabic labels, no stale taps past the lease, and no automatic resume on disconnect',async t=>{
  let now=100;
  t.mock.method(Date,'now',()=>now);
  const {els,actions,find,calls}=fixture(t,{ar:true});
  await Promise.resolve();
  await actions.private.onclick();
  const view=Viewer.current;
  view.dispatchEvent(new Event('connect'));
  assert.match(els.privateInfo.textContent,/HTTPS/);
  find('لوحة المفاتيح').onclick();
  find('عربي').onclick();
  find('س').onclick();
  assert.deepEqual(view.sent,[[0x01000633,null]]);
  now+=300001;
  find('س').onclick();
  assert.equal(view.sent.length,1);
  view.dispatchEvent(new Event('disconnect'));
  assert.equal(find('لوحة المفاتيح'),undefined);
  assert.equal(els.privateScreen.inert,true);
  assert.deepEqual(calls.map(c=>c.body.action),['status','private']);
});

test('pilot does not advertise public browsing and a failed live launch accepts no input',async t=>{
  const {els,actions,current,show,state,find}=fixture(t,{live:false});
  await Promise.resolve();
  assert.doesNotMatch(els.privateInfo.textContent,/public HTTPS/);
  await actions.private.onclick();
  Viewer.current.dispatchEvent(new Event('connect'));
  assert.equal(find('Keyboard'),undefined);
  show({...state,privateBrowserLive:true});
  current.fail='runtime_unavailable';
  els.openBrowser.onclick();
  await Promise.resolve();
  await actions.private.onclick();
  assert.match(els.privateStatus.textContent,/Browser unavailable/);
  assert.equal(find('Keyboard'),undefined);
  assert.equal(els.privateScreen.inert,true);
});

test('task takeover isolates first, stops a single attempt and returns only after explicit handback',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  const {els,actions,calls,find,dialog}=fixture(t,{respond:({action},count)=>{
    if(action==='handoff')return {mode:'busy',paused:true};
    if(action==='stop')return {requested:true};
    if(action==='status'&&count>1)return {mode:'off',paused:true};
  }});
  await flush();
  els.closeBrowser.onclick();
  let returned;
  els.openBrowser.addEventListener('return-task',event=>{returned=event.detail});
  els.openBrowser.dispatchEvent(new CustomEvent('take-task',{detail:{id:'live-job',attempt:331}}));
  await flush();
  assert.deepEqual(calls.map(c=>c.body.action),['status','handoff','stop']);
  assert.deepEqual(calls[1].body,{action:'handoff',binding:'binding',task:'live-job',attempt:331});
  assert.deepEqual(calls.at(-1),{path:'/api/agent/control',body:{id:'live-job',attempt:331,action:'stop'}});
  assert.equal(find('Keyboard'),undefined);
  t.mock.timers.tick(1801);
  for(let i=0;i<5;i++)await flush();
  assert.deepEqual(calls.map(c=>c.body.action),['status','handoff','stop','status','private']);
  assert.equal(els.privateScreen.inert,true);
  Viewer.current.dispatchEvent(new Event('connect'));
  assert.ok(find('Keyboard'));
  assert.equal(returned,undefined);
  assert.equal(actions.resume.textContent,'Return control and view task');
  await actions.resume.onclick();
  assert.equal(returned,'live-job');
  assert.equal(dialog.open,false);
  assert.equal(Viewer.current.disconnected,true);
  assert.equal(calls.at(-1).body.action,'resume');
});

test('uncertain handoff cannot stop a task or expose a private keyboard',async t=>{
  const {els,calls,find}=fixture(t,{respond:({action})=>action==='handoff'?{paused:false,mode:'busy'}:null});
  await Promise.resolve();
  els.closeBrowser.onclick();
  els.openBrowser.dispatchEvent(new CustomEvent('take-task',{detail:{id:'live-job',attempt:331}}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls.map(c=>c.body.action),['status','handoff']);
  assert.equal(find('Keyboard'),undefined);
  assert.equal(els.privateScreen.inert,true);
});

test('local zoom, background privacy and explicit re-entry do not send keys or resume the agent',async t=>{
  const {els,actions,find,calls}=fixture(t);
  await Promise.resolve();
  await actions.private.onclick();
  const view=Viewer.current;
  view.dispatchEvent(new Event('connect'));
  find('Enlarge').onclick();
  assert.equal(view.scaleViewport,false);
  assert.equal(view.clipViewport,true);
  assert.equal(view.dragViewport,true);
  find('Pan screen').onclick();
  assert.equal(view.dragViewport,false);
  find('Fit screen').onclick();
  assert.equal(view.scaleViewport,true);
  assert.equal(view.clipViewport,false);
  document.hidden=true;document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(view.viewOnly,true);
  assert.equal(els.privateScreen.hidden,true);
  document.hidden=false;document.dispatchEvent(new Event('visibilitychange'));
  find('Address bar').onclick();
  assert.equal(view.sent.length,0);
  find('Show private screen').onclick();
  assert.equal(view.viewOnly,false);assert.equal(els.privateScreen.hidden,false);
  assert.deepEqual(calls.map(c=>c.body.action),['status','private']);
});

test('manual concealment disables keyboard and screen without ending or resuming the session',async t=>{
  const {els,actions,find,calls}=fixture(t);
  await Promise.resolve();
  await actions.private.onclick();
  const view=Viewer.current;
  view.dispatchEvent(new Event('connect'));
  find('Hide private screen').onclick();
  assert.equal(view.viewOnly,true);
  assert.equal(els.privateScreen.hidden,true);
  assert.equal(find('Keyboard').parent.parent.hidden,true);
  find('Address bar').onclick();
  assert.deepEqual(view.sent,[]);
  find('Show private screen').onclick();
  assert.equal(els.privateScreen.inert,false);
  assert.equal(find('Keyboard').parent.parent.hidden,false);
  assert.equal(view.viewOnly,false);
  assert.deepEqual(calls.map(c=>c.body.action),['status','private']);
});

test('hiding withdraws a queued sign-in or late wait ID and never retries on return',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const queued={mode:'waiting',waitId:'11223344-1122-3344-5566-112233445566',position:3};
  let defer=false,resolve;
  const {actions,find,calls,els}=fixture(t,{respond:({action})=>{
    if(action==='private')return defer?new Promise(r=>resolve=r):queued;
  }});
  const hide=value=>{document.hidden=value;document.dispatchEvent(new Event('visibilitychange'))};
  await Promise.resolve();
  await actions.private.onclick();
  hide(true);hide(false);
  assert.match(els.privateStatus.textContent,/Opening interrupted/);
  t.mock.timers.tick(6000);
  assert.deepEqual(calls.map(c=>c.body.action),['status','private','cancel-wait']);
  defer=true;
  const opening=actions.private.onclick();
  await new Promise(r=>setImmediate(r));
  hide(true);hide(false);resolve(queued);await opening;
  assert.deepEqual(calls.at(-1).body,{action:'cancel-wait',binding:'binding',waitId:queued.waitId});
  assert.equal(calls.length,5);
  const previous=Viewer.current,late=actions.private.onclick();
  await new Promise(r=>setImmediate(r));
  hide(true);hide(false);
  resolve({mode:'private',paused:true,proof:'d'.repeat(64),remainingMs:300000});
  await late;
  t.mock.timers.tick(31000);
  assert.equal(Viewer.current,previous);
  assert.equal(find('Keyboard'),undefined);
  assert.equal(calls.length,6);
});


test('preview cannot authorize handoff before the first response or after its expiry',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let reply;
  const {find,calls,els}=fixture(t,{respond:({action})=>action==='watch'?new Promise(r=>reply=r):null});
  await Promise.resolve();
  const watch=find('Watch agent').onclick(),handoff=find('Take over after task');
  assert.equal(handoff.disabled,true);
  await handoff.onclick();
  assert.equal(calls.length,2);
  reply({task:'task',attempt:180,preparing:true});await watch;
  assert.equal(handoff.disabled,false);
  t.mock.timers.tick(4300);
  assert.equal(handoff.disabled,true);
  await handoff.onclick();
  assert.deepEqual(calls.map(c=>c.body.action),['status','watch','watch']);
  window.dispatchEvent(new Event('offline'));
  reply({task:'task',attempt:180,frame:'late'});
  await new Promise(r=>setImmediate(r));
  assert.equal(els.privateScreen.children.length,0);
  assert.match(els.privateStatus.textContent,/Connection lost/);
});
test('offline retains the tab proof solely for an explicit reopening with the same binding',async t=>{
  const {actions,calls,current,show,state,els}=fixture(t);
  await Promise.resolve();
  await actions.private.onclick();
  Viewer.current.dispatchEvent(new Event('connect'));
  window.dispatchEvent(new Event('offline'));
  assert.equal(calls.length,2);
  await actions.status.onclick();
  assert.equal(calls.at(-1).body.reopen,undefined);
  await actions.private.onclick();
  assert.equal(calls.at(-1).body.reopen,current.proof);
  Viewer.current.dispatchEvent(new Event('connect'));
  show({...state,browserBinding:'other'});els.openBrowser.onclick();
  await Promise.resolve();
  await actions.private.onclick();
  assert.equal(calls.at(-1).body.reopen,undefined);
});
