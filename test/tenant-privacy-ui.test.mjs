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
function fixture(t,{ar=false,live=true}={}){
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
  const props={document:{getElementById:id=>els[id],createElement:tag=>new Element(tag)},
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
