import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {registerHooks} from 'node:module';
import {setImmediate as turn} from 'node:timers/promises';
import {browserAccess} from '../lib/browser-access.mjs';
import {privateBrowser} from '../public/private-browser.js';

const capacity=()=>new Response('{}',{status:409,headers:{'x-lord-reason':'capacity'}});
const ready=()=>Response.json({mode:'private',paused:true,remainingMs:210000,ticket:randomUUID()});
const off=()=>Response.json({mode:'off',paused:false});
function fixture(t){
  const sessions=new Map([['a','alpha'],['a2','alpha'],['b','beta'],['c','gamma']]);
  const calls=[],cookies=[];
  const access=browserAccess({enabled:true,secret:'fixture',assets:'.',origin:'https://unit.test',
    principal:req=>sessions.has(req)?{id:sessions.get(req)}:null,token:req=>req});
  let launch=capacity,status=off;
  t.mock.method(globalThis,'fetch',async(_,opts)=>{
    const body=JSON.parse(opts.body);
    assert.deepEqual(Object.keys(body).sort(),['action','session','workspaceId']);
    calls.push(body);
    return body.action==='private'?launch():body.action==='status'?status():off();
  });
  t.after(()=>{for(const req of ['a','a2','b','c'])access.drop(req)});
  function call(req,action='private',waitId){
    return access.control(req,{setHeader:(_,cookie)=>cookies.push(cookie)},{id:sessions.get(req)},
      {action,binding:access.binding(req),...(waitId?{waitId}:{})});
  }
  return {access,calls,cookies,call,sessions,launch:fn=>{launch=fn},status:fn=>{status=fn}};
}

test('only a confirmed shortage opens a private FIFO, retries need the same session and fresh tab nonce',async t=>{
  const f=fixture(t);
  const a=await f.call('a');
  assert.deepEqual(Object.keys(a).sort(),['mode','position','waitId']);
  assert.equal(a.mode,'waiting');assert.equal(a.position,1);
  const b=await f.call('b');
  assert.equal(b.position,2);
  assert.equal((await f.call('b','private',b.waitId)).position,2);
  assert.equal(f.access.waiting(),2);
  assert.deepEqual(f.calls.map(c=>c.action),['private','status']);
  assert.equal(f.cookies.length,0);
  await assert.rejects(f.call('a2','private',a.waitId),{code:'wait_expired'});
  await assert.rejects(f.call('a','private',b.waitId),{code:'wait_expired'});
  await assert.rejects(f.call('a'),{code:'runtime_unavailable'});
  await assert.rejects(f.call('a','resume',a.waitId),{status:400});
  assert.equal((await f.call('a','private',a.waitId)).waitId,a.waitId);
  f.launch(ready);
  const opened=await f.call('a','private',a.waitId);
  assert.ok(opened.paused&&opened.proof&&!opened.ticket);
  assert.equal(f.access.waiting(),1);
  await assert.rejects(f.call('a','private',a.waitId),{code:'wait_expired'});
  assert.equal((await f.call('b','private',b.waitId)).mode,'private');
  assert.equal(f.cookies.length,2);
  assert.equal(f.access.waiting(),0);
  assert.deepEqual(f.calls.filter(c=>c.action==='private').map(c=>c.workspaceId),['alpha','alpha','alpha','beta']);
});

test('a viewer, busy owner, ambiguous failure or ordinary conflict is never auto-retried',async t=>{
  const f=fixture(t);
  for(const fail of [()=>new Response('{}',{status:409}),()=>new Response('{}',{status:503,headers:{'x-lord-reason':'capacity'}}),()=>{throw Error('lost')}]) {
    f.launch(fail);
    await assert.rejects(f.call('a'));
    assert.equal(f.access.waiting(),0);
  }
  f.launch(capacity);
  const a=await f.call('a');
  for(const mode of ['private','busy']){
    f.status(()=>Response.json({mode,paused:true}));
    await assert.rejects(f.call('b'),{code:'runtime_unavailable'});
    assert.equal(f.access.waiting(),1);
  }
  f.launch(()=>new Response('{}',{status:409}));
  await assert.rejects(f.call('a','private',a.waitId),{code:'runtime_unavailable'});
  assert.equal(f.access.waiting(),0);
  assert.equal(f.cookies.length,0);
});

test('check status, cancel, logout and privacy controls remain available and invalidate stale retries',async t=>{
  const f=fixture(t);
  const a=await f.call('a');
  assert.equal((await f.call('a','status')).mode,'off');
  await assert.rejects(f.call('a2','cancel-wait',a.waitId),{code:'wait_expired'});
  assert.equal((await f.call('a','cancel-wait',a.waitId)).mode,'cancelled');
  assert.deepEqual(f.calls.map(c=>c.action),['private','status']);
  assert.equal(f.cookies.length,0);
  for(const action of ['stop','erase','resume','logout']){
    const p=await f.call('a');
    if(action==='logout')f.access.drop('a');else await f.call('a2',action);
    await assert.rejects(f.call('a','private',p.waitId),{code:'wait_expired'});
    assert.equal(f.access.waiting(),0);
  }
});

test('late replies cannot transfer a ticket to a cancelled, duplicated or logged-out tab',async t=>{
  const f=fixture(t);
  const a=await f.call('a');
  const deferred=Promise.withResolvers();
  f.launch(()=>deferred.promise);
  const attempt=f.call('a','private',a.waitId);
  await assert.rejects(f.call('a','private',a.waitId),{code:'runtime_unavailable'});
  await f.call('a','cancel-wait',a.waitId);
  deferred.resolve(ready());
  await assert.rejects(attempt,{code:'wait_expired'});
  f.launch(()=>{f.sessions.delete('a');return capacity()});
  await assert.rejects(f.call('a'),{status:401});
  assert.equal(f.cookies.length,0);
  assert.equal(f.access.waiting(),0);
});

test('abandoned waits expire without creating a browser or resuming an agent',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const f=fixture(t);
  const a=await f.call('a');
  t.mock.timers.tick(20000);
  const b=await f.call('b');
  t.mock.timers.tick(10001);
  assert.equal(f.access.waiting(),1);
  await assert.rejects(f.call('a','private',a.waitId),{code:'wait_expired'});
  assert.equal((await f.call('b','private',b.waitId)).position,1);
  t.mock.timers.tick(30001);
  assert.equal(f.access.waiting(),0);
  assert.deepEqual(f.calls.map(c=>c.action),['private','status','private']);
});

test('the browser waits visibly, polls only its tab, and cancels on click or binding change',async t=>{
  const hook=registerHooks({resolve(s,c,next){
    return s==='/viewer/core/rfb.js'?{shortCircuit:true,url:'data:text/javascript,export default class {}'}:next(s,c);
  }});
  t.after(()=>hook.deregister());
  t.mock.timers.enable({apis:['setTimeout']});
  class Element extends EventTarget {
    constructor(){super();this.children=[]}
    setAttribute(){}
    append(...items){this.children.push(...items)}
    after(child){this.next=child}
    querySelectorAll(){return [start]}
    showModal(){this.open=true}
    close(){this.open=false}
    replaceChildren(){}
  }
  const start=new Element();start.dataset={action:'private'};
  const els={};
  const document={createElement:()=>new Element(),getElementById:id=>els[id]??=new Element()};
  const original={document:globalThis.document,window:globalThis.window};
  Object.assign(globalThis,{document,window:new EventTarget()});
  t.after(()=>{for(const key of Object.keys(original))if(original[key]===undefined)delete globalThis[key];else globalThis[key]=original[key]});
  const calls=[],waitId=randomUUID();
  const show=privateBrowser({owner:()=>'member',language:()=>'en',request:async(_,body)=>{
    calls.push(body);
    return body.action==='private'?{mode:'waiting',waitId,position:3}:{mode:'off',paused:false};
  }});
  const state={privateBrowser:true,privateBrowserLive:true,browserBinding:'first',user:{}};
  show(state);els.openBrowser.onclick();await turn();
  await start.onclick();
  const line=els.privateStatus.next.next;
  assert.equal(line.hidden,false);assert.match(line.children[0].textContent,/position 3/);
  assert.equal(start.disabled,true);
  t.mock.timers.tick(4999);await turn();assert.equal(calls.length,2);
  t.mock.timers.tick(1);await turn();
  assert.deepEqual(calls.at(-1),{action:'private',binding:'first',waitId});
  line.children[1].onclick();
  assert.equal(line.hidden,true);
  assert.deepEqual(calls.at(-1),{action:'cancel-wait',binding:'first',waitId});
  await start.onclick();
  show({...state,browserBinding:'replacement'});
  t.mock.timers.tick(31000);await turn();
  assert.equal(els.privateBrowser.open,false);
  assert.deepEqual(calls.map(c=>c.action),['status','private','private','cancel-wait','private','cancel-wait']);
});
