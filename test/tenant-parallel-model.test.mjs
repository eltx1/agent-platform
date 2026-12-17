import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {setImmediate as turn} from 'node:timers/promises';
import {modelBridge} from '../infra/tenant/pilot/host-model.mjs';

const config={CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',
  CHAT_GATEWAY_KEY:'fixture-key',CHAT_MODEL:'approved'};

// A separate HTTP socket per peer, as used by pilot/peer.mjs on the host UDS.
// Only the local model transport and the rolling clock are simulated.
async function fixture(t,parallelism){
  const calls=[];
  function transport(url,{signal,body}){
    const {messages}=JSON.parse(body);
    const name=messages[0].content;
    const reply=Promise.withResolvers();
    signal.addEventListener('abort',()=>reply.reject(signal.reason),{once:true});
    calls.push({name,signal,finish:()=>reply.resolve(Response.json({name}))});
    return reply.promise;
  }
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1700000000000});
  const server=modelBridge(config,transport,{parallelism,now:()=>Date.now()});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{
    server.closeAllConnections();
    server.close();
  });
  async function send(name){
    const read=Promise.withResolvers();
    server.prependOnceListener('request',(req,res)=>req.once('end',()=>read.resolve(res)));
    const done=Promise.withResolvers();
    const req=request({host:'127.0.0.1',port:server.address().port,method:'POST',
      path:'/v1/chat/completions',agent:false,headers:{'Content-Type':'application/json'}},
      res=>{
        let body='';
        res.setEncoding('utf8');
        res.on('data',chunk=>{body+=chunk});
        res.once('end',()=>done.resolve({status:res.statusCode,body}));
      });
    req.on('error',()=>done.resolve({status:0}));
    req.end(JSON.stringify({model:'lord-pilot',messages:[{role:'user',content:name}]}));
    const response=await read.promise;
    await turn();
    return {result:done.promise,async close(){
      const closed=once(response,'close');
      req.destroy();
      await closed;
      await turn();
    }};
  }
  return {server,calls,send,names:()=>calls.map(c=>c.name),tick:async ms=>{t.mock.timers.tick(ms);await turn()}};
}
const success=name=>({status:200,body:JSON.stringify({name})});

test('overlapping model requests complete independently and wait in first-ready order',async t=>{
  const f=await fixture(t,2);
  assert.equal(f.server.maxConnections,8);
  assert.equal(f.server.maxRequestsPerSocket,1);
  const a=await f.send('a'),b=await f.send('b'),c=await f.send('c'),d=await f.send('d');
  assert.deepEqual(f.names(),['a','b']);
  f.calls[1].finish();
  assert.deepEqual(await b.result,success('b'));
  assert.deepEqual(f.names(),['a','b','c']);
  f.calls[0].finish();
  assert.deepEqual(await a.result,success('a'));
  assert.deepEqual(f.names(),['a','b','c','d']);
  f.calls[3].finish();f.calls[2].finish();
  assert.deepEqual(await d.result,success('d'));
  assert.deepEqual(await c.result,success('c'));
});

test('disconnect removes queued work and aborts only the active caller that left',async t=>{
  const f=await fixture(t,2);
  const a=await f.send('a'),b=await f.send('b'),cancelled=await f.send('cancelled'),d=await f.send('d');
  await cancelled.close();
  assert.deepEqual(f.names(),['a','b']);
  await a.close();
  assert.equal(f.calls[0].signal.aborted,true);
  assert.equal(f.calls[1].signal.aborted,false);
  assert.deepEqual(f.names(),['a','b','d']);
  f.calls[1].finish();f.calls[2].finish();
  assert.deepEqual(await d.result,success('d'));
  assert.deepEqual(await b.result,success('b'));
});

test('the 25th call waits for the rolling minute and retains the original 91s deadline',async t=>{
  const f=await fixture(t,3);
  for(let i=0;i<24;i++){
    const first=await f.send(String(i));
    f.calls[i].finish();
    assert.deepEqual(await first.result,success(String(i)));
  }
  const delayed=await f.send('delayed'),cancelled=await f.send('cancelled'),last=await f.send('last');
  await cancelled.close();
  await f.tick(59999);
  assert.equal(f.calls.length,24);
  await f.tick(1);
  assert.deepEqual(f.names().slice(24),['delayed','last']);
  f.calls[25].finish();
  assert.deepEqual(await last.result,success('last'));
  await f.tick(30999);
  assert.equal(f.calls[24].signal.aborted,false);
  await f.tick(1);
  assert.equal(f.calls[24].signal.aborted,true);
  assert.equal((await delayed.result).status,504);
});

test('queued requests timing out never start a new upstream after their peer deadline',async t=>{
  const f=await fixture(t,1);
  const a=await f.send('a'),b=await f.send('b');
  await f.tick(91000);
  assert.equal((await a.result).status,504);
  assert.equal((await b.result).status,504);
  assert.deepEqual(f.names(),['a']);
  const c=await f.send('c');
  f.calls[1].finish();
  assert.deepEqual(await c.result,success('c'));
});
