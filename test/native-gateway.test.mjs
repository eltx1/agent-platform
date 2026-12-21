import {test} from 'node:test';
import assert from 'node:assert/strict';
import {getEventListeners} from 'node:events';
import {withGateway} from '../infra/tenant/native.mjs';

class LocalSocket extends EventTarget{
  url='ws://127.0.0.1:18789/';
  sent=[];
  send(data){this.sent.push(JSON.parse(data))}
  frame(data){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}))}
  challenge(nonce='random',ts=123){this.frame({type:'event',event:'connect.challenge',payload:{nonce,ts}})}
  hello(scopes){
    this.frame({type:'res',id:'1',ok:true,payload:{type:'hello-ok',protocol:4,
      auth:{role:'operator',scopes,deviceToken:'sensitive'},snapshot:{data:'sensitive'},
      server:{version:'2026.12.6',connId:'sensitive'},features:{methods:['sessions.list']}}});
  }
  close(){this.closed=true}
}

test('only a direct loopback challenge can receive the tenant credential, and only once',async()=>{
  for(const [url,token,scope] of [
    ['ws://127.0.0.1:18788/','test',false],['ws://example.org:18789/','test',true],
    [undefined,'  ',false],[undefined,'test','unknown']
  ]){
    const ws=new LocalSocket();
    if(url)ws.url=url;
    const pending=withGateway(ws,token,scope,assert.fail);
    ws.challenge();
    await assert.rejects(pending,/Gateway unavailable/);
    assert.equal(ws.sent.length,0);assert.ok(ws.closed);
  }
  for(const [nonce,ts] of [['  ',1],[null,1],['ok',-1],['ok','1'],['ok',1.2]]){
    const ws=new LocalSocket();
    const pending=withGateway(ws,'test',false,assert.fail);
    ws.challenge(nonce,ts);
    await assert.rejects(pending,/Gateway unavailable/);
    assert.equal(ws.sent.length,0);
  }
  const ws=new LocalSocket();
  const pending=withGateway(ws,'test',false,assert.fail);
  ws.challenge();ws.challenge();ws.hello(['operator.read']);
  await assert.rejects(pending,/Gateway unavailable/);
  assert.equal(ws.sent.length,1);
});

test('session writes request a single non-admin scope, retire listeners and omit hello credentials',async()=>{
  const ws=new LocalSocket();
  const pending=withGateway(ws,'test','operator.write',hello=>{
    assert.deepEqual(hello,{server:{version:'2026.12.6'},features:{methods:['sessions.list']}});
    return true;
  });
  ws.challenge();
  assert.deepEqual(ws.sent[0].params.scopes,['operator.write']);
  assert.deepEqual(ws.sent[0].params.client,{id:'gateway-client',platform:'linux',mode:'backend',version:'1.0.0'});
  ws.hello(['operator.write']);
  assert.equal(await pending,true);
  for(const event of ['message','error','close'])assert.equal(getEventListeners(ws,event).length,0);
  const denied=new LocalSocket();
  const deniedRequest=withGateway(denied,'test','operator.write',assert.fail);
  denied.challenge();denied.hello(['operator.read']);
  await assert.rejects(deniedRequest,/Not authorized/);
});

test('bounded native inspection accepts out-of-order results and retires pending reads on disconnect',async()=>{
  const ws=new LocalSocket(),started=Promise.withResolvers();
  const pending=withGateway(ws,'test',false,(hello,rpc)=>{
    const reads=Array.from({length:23},()=>rpc('health',{probe:false}));
    assert.throws(()=>rpc('health',{}),/Request unavailable/);
    started.resolve();
    return Promise.allSettled(reads);
  });
  ws.challenge();ws.hello(['operator.read']);
  await started.promise;
  for(const id of ['24','2'])ws.frame({type:'res',id,ok:true,payload:id});
  ws.dispatchEvent(new Event('close'));
  const results=await pending;
  assert.equal(ws.sent.length,24);
  assert.equal(results.at(-1).value,'24');assert.equal(results[0].value,'2');
  assert.ok(results.slice(1,-1).every(r=>r.status==='rejected'&&r.reason.message==='Gateway unavailable'));
});

test('handshake and sequential RPCs share a bounded deadline and never retry a timed-out mutation',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const silent=new LocalSocket();
  const start=withGateway(silent,'test',false,assert.fail);
  t.mock.timers.tick(9000);
  await assert.rejects(start,/Gateway timeout/);
  assert.ok(silent.closed);
  const ws=new LocalSocket(),first=Promise.withResolvers(),second=Promise.withResolvers();
  const pending=withGateway(ws,'test',true,async(hello,rpc)=>{
    first.resolve();
    await rpc('agents.files.get',{});
    second.resolve();
    await rpc('agents.files.set',{});
  });
  t.mock.timers.tick(8000);
  ws.challenge();ws.hello(['operator.admin']);
  await first.promise;
  t.mock.timers.tick(9000);
  ws.frame({type:'res',id:'2',ok:true,payload:{}});
  await second.promise;
  t.mock.timers.tick(7000);
  await assert.rejects(pending,/Gateway timeout/);
  assert.deepEqual(ws.sent.map(x=>x.method),['connect','agents.files.get','agents.files.set']);
  assert.ok(ws.closed);
});

test('only a startup authorization denial of a spawn proves the child was never dispatched',async()=>{
  for(const [launch,code,retryable,reason,method,expected] of [
    [true,'UNAVAILABLE',true,'startup-sidecars','tools.invoke','startup_rejected'],
    [false,'UNAVAILABLE',true,'startup-sidecars','tools.invoke'],
    [true,'UNAVAILABLE',false,'startup-sidecars','tools.invoke'],
    [true,'UNAVAILABLE',true,'busy','tools.invoke'],
    [true,'UNAVAILABLE',true,'startup-sidecars','agent.wait'],
    [true,'INVALID_REQUEST',true,'startup-sidecars','tools.invoke']
  ]){
    const ws=new LocalSocket(),started=Promise.withResolvers();
    const pending=withGateway(ws,'test','operator.write',(hello,rpc)=>{
      started.resolve();
      return rpc('tools.invoke',{name:'sessions_spawn'});
    },launch);
    ws.challenge();ws.hello(['operator.write']);
    await started.promise;
    ws.frame({type:'res',id:'2',ok:false,error:{code,retryable,details:{reason,method},message:'private'}});
    await assert.rejects(pending,e=>e.code===expected&&e.message==='RPC failed');
    assert.equal(ws.sent.length,2);
  }
});
