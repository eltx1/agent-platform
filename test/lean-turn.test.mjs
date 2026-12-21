import {test} from 'node:test';
import assert from 'node:assert/strict';
import {textTurn} from '../infra/tenant/pilot/host-model.mjs';
import {configFor} from '../infra/tenant/live/network.mjs';
import {preparations} from '../infra/tenant/pool.mjs';
test('relay estimates the same tool-free payload it sends and preserves the original browser request',()=>{
  const keep=[{role:'system',content:'rules'},{role:'user',content:'question'}];
  const original={messages:[keep[0],{role:'assistant',tool_calls:[{}]},{role:'tool',content:'stale'.repeat(1200)},keep[1]],
    tools:[{type:'function'}],tool_choice:'auto',parallel_tool_calls:true};
  const filtered=textTurn(original);
  assert.deepEqual(filtered,{messages:keep});
  assert.equal(filtered.messages.at(-1),keep[1]);
  assert.ok(JSON.stringify(filtered).length<JSON.stringify(original).length/10);
  assert.equal(original.messages.length,4);
  const defs=configFor('1'.repeat(64)).agents.defaults;
  assert.equal(defs.bootstrapTotalMaxChars,12000);assert.equal(defs.bootstrapMaxChars,4000);
});
test('voice preparation cancels only unused startup and a matching real open joins',async()=>{
  const seen=[];
  let resolve;
  const prep=preparations({capacity:()=>({}),warm:(_,grants,s)=>new Promise(done=>{
    seen.push(grants);resolve=done;s.addEventListener('abort',()=>done(false));
  })});
  const plain=prep.start('same',[]);
  const talk=prep.start('same',{talk:true});
  assert.deepEqual(await plain,{ready:false});
  const open=prep.before('same',false,{talk:true});
  resolve(true);
  assert.deepEqual(await talk,{ready:true});await open;
  assert.deepEqual(seen,[[],{talk:true}]);
});

