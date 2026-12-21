import test from 'node:test';
import assert from 'node:assert/strict';
import {receiveChat,possibleStatusOnly} from '../public/chat-delivery.js';
import {liveCompletion,modelDeadline} from '../infra/tenant/pilot/host-model.mjs';

test('read-only recovery finds a committed response after disconnection with one POST',async()=>{
  let sent=0,reads=0;
  const reply=await receiveChat({
    submit:async()=>{sent++;throw new TypeError('network')},active:()=>true,pause:async()=>{},
    lookup:async()=>++reads===1?{state:'reserved'}:{state:'complete',id:'w',thread:'t',title:'private'}
  });
  assert.deepEqual(reply,{type:'done',id:'w',thread:'t'});
  assert.equal(sent,1);assert.equal(reads,2);
});
test('recovery is finite, stops on account changes and preserves explicit limits',async()=>{
  let reads=0;
  const normal={active:()=>true,submit:async()=>{throw Error('network')},pause:async()=>{},
    lookup:async()=>{reads++;return {state:'reserved'}}};
  await assert.rejects(receiveChat(normal),/inference_pending/);
  assert.equal(reads,5);
  await assert.rejects(receiveChat({...normal,active:()=>false}),/provider_failed/);
  await assert.rejects(receiveChat({...normal,submit:async()=>{throw Error('token_cap')}}),/token_cap/);
  assert.equal(reads,5);
  let current=true;
  await assert.rejects(receiveChat({...normal,active:()=>current,lookup:async()=>{
    current=false;return {state:'complete',id:'w',thread:'t'};
  }}),/provider_failed/);
  for(const [state,code] of [['uncertain','inference_uncertain'],['rejected','provider_rejected'],['missing','chat_missing']]){
    await assert.rejects(receiveChat({...normal,lookup:async()=>({state})}),new RegExp(code));
  }
});
test('silent connection times out and checks status without reissuing the request',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const events=[];
  const answer=receiveChat({submit:signal=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason));
  }),active:()=>true,notice:x=>events.push(x),lookup:async()=>({state:'complete',thread:'x',id:'w'})});
  t.mock.timers.tick(32000);
  assert.equal((await answer).id,'w');
  assert.deepEqual(events,['slow','checking']);
});
test('relay times out on keepalive alone and respects parent cancellation and approval boundaries',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const ac=new AbortController();
  const chat=modelDeadline(ac.signal,true),agent=modelDeadline(ac.signal,false),closed=modelDeadline(ac.signal,true);
  closed.close();
  t.mock.timers.tick(39999);
  assert(!chat.signal.aborted);
  t.mock.timers.tick(1);
  assert(chat.signal.aborted);
  assert(!agent.signal.aborted);
  agent.progress();
  t.mock.timers.tick(34999);
  assert(!agent.signal.aborted);
  t.mock.timers.tick(1);
  assert(agent.signal.aborted);
  assert(!closed.signal.aborted);
  ac.abort();
  assert(closed.signal.aborted);
});
test('only useful text or tool data can renew the model timer',async()=>{
  const chunks=[{model:'keepalive',choices:[]},{usage:{total_tokens:5}},
    {choices:[{delta:{role:'assistant'}}]},{choices:[{delta:{content:' '}}]},
    {choices:[{delta:{content:'hello'}}]},{choices:[{delta:{},finish_reason:'stop'}]}];
  const body=chunks.map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')+'data: [DONE]\n\n';
  let n=0;
  await liveCompletion(new Response(body),{headersSent:true,write(){}},()=>n++);
  assert.equal(n,1);
});

test('broken JSON triggers only read-only recovery, and a busy thread is not a missing send',async()=>{
  let posts=0,reads=0;
  const reply=await receiveChat({active:()=>true,submit:async()=>{posts++;JSON.parse('<html>')},
    lookup:async()=>{reads++;return {state:'complete',thread:'t',id:'saved'}}});
  assert.equal(reply.id,'saved');
  await assert.rejects(receiveChat({active:()=>true,submit:async()=>{posts++;throw Error('inference_pending')},
    lookup:async()=>{reads++;return {state:'missing'}}}),/inference_pending/);
  assert.equal(posts,2);
  assert.equal(reads,2);
});

test('a possible progress-only reply is distinguished from a result without rewriting either',()=>{
  for(const text of ['Checking the calculation.', 'I’m checking the numbers…','جاري الحساب', 'براجع الأرقام...','One moment please!'])
    assert.equal(possibleStatusOnly(text),true,text);
  for(const text of ['Checking the calculation.\n15%', '15%', 'براجع الأرقام. النتيجة ١٥٪', 'Checking account', 'The calculation.', 'قمر', 'Calculating a mean requires a sum.', null])
    assert.equal(possibleStatusOnly(text),false,text);
});
