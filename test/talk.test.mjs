import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {talkRegistry} from '../infra/tenant/gateway.mjs';
import {keyOf} from '../infra/tenant/pool.mjs';

const call={workspaceId:'a',talk:'a'.repeat(64),op:'open',language:'ar',scope:null,dialog:true};
const voice={...call,scope:'b'.repeat(64),messages:[{role:'user',content:'أهلا'}]};
function fixture(t,opts={}){
  const sent=[],leases=new Set();
  const runtime={async run(owner,fn,grants){
    assert.deepEqual(grants,{talk:true});leases.add(owner);
    try{return await fn(owner)}finally{leases.delete(owner)}
  }};
  const registry=talkRegistry(runtime,{...opts,pipeFor:key=>{
    assert.equal(key,keyOf('a'));
    const closed=Promise.withResolvers();
    return {done:closed.promise,stop:closed.resolve,async command(cmd){
      sent.push(cmd.op);
      return {ok:true,text:cmd.text};
    }};
  }});
  t.after(registry.shutdown);
  const control=(op,more={})=>registry.control({...call,op,...more});
  return {...registry,control,sent,leases};
}
test('one Talk lease is bound to owner, browser call, thread and dialog route',async t=>{
  const {control,turn,sent,leases}=fixture(t);
  assert.equal((await control('open')).ready,true);
  for(const [op,d] of [['open',{}],['ping',{workspaceId:'b'}],['close',{talk:'f'.repeat(64)}],['audio',{audio:'*'.repeat(100)}],['gateway',{}]])
    await assert.rejects(control(op,d),{status:409});
  const result=[];
  await turn(voice,async(owner,send)=>{assert.equal(owner,'a');send('نص ');send('الرد.');send(' تمام')},text=>result.push(text));
  assert.equal(result.join(''),'نص الرد. تمام');
  assert.deepEqual(sent,['open','user','delta','delta']);
  for(const change of [{scope:'e'.repeat(64)},{dialog:false},{workspaceId:'b'},{talk:'c'.repeat(64)}])
    await assert.rejects(turn({...voice,...change},()=>assert.fail(),()=>{}),{status:409});
  await control('interrupt');await control('end');await control('close');await wait(5);
  assert.equal(leases.size,0);
  await assert.rejects(control('ping'),{status:409});
});
test('an immediate reconnect uses a fresh call and rejects prior controls and turns',async t=>{
  const {control,turn,sent}=fixture(t);
  const next={talk:'e'.repeat(64),language:'en'};
  await control('open');await control('close');
  assert.equal((await control('open',next)).ready,true);
  for(const op of ['interrupt','ping','close','end'])await assert.rejects(control(op),{status:409});
  await assert.rejects(turn(voice,()=>assert.fail(),()=>{}),{status:409});
  await control('close',next);
  assert.deepEqual(sent,['open','close','open','close']);
});
test('abandoned Talk sessions close even with no browser and release the tenant',async t=>{
  const {control,leases,sent}=fixture(t,{idle:12});
  await control('open');await wait(55);
  assert.deepEqual(sent,['open','close']);assert.equal(leases.size,0);
});
test('closing Talk while an accepted turn settles keeps its lease and blocks overlap',async t=>{
  const {turn,leases,control}=fixture(t);
  await control('open');
  const started=Promise.withResolvers(),done=Promise.withResolvers();
  const pending=turn(voice,async()=>{started.resolve();await done.promise},()=>{});
  await started.promise;
  await assert.rejects(turn(voice,()=>assert.fail(),()=>{}),{status:409});
  await control('close');await wait(5);assert.equal(leases.size,1);
  done.resolve();await pending;await wait(5);
  assert.equal(leases.size,0);
});
