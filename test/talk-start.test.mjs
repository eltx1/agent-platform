import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {talkStarts} from '../lib/talk-start.mjs';

test('slow Talk preparation uses one dispatch, one caller and one claim',async()=>{
  const q=talkStarts({wait:7}),pending=Promise.withResolvers();
  let opened=0;
  const start=q.begin('owner','login',()=>{opened++;return pending.promise},()=>assert.fail());
  await assert.rejects(q.poll('owner','login'),{status:409});
  assert.deepEqual(await start,{preparing:true});
  await assert.rejects(q.poll('owner','other'),{status:409});
  await assert.rejects(q.poll('other','login'),{status:409});
  await assert.rejects(q.begin('owner','new',()=>assert.fail()),{status:409});
  assert.equal(q.cancel('owner','other'),false);
  pending.resolve({ready:true});
  assert.deepEqual(await q.poll('owner','login'),{ready:true});
  assert.equal(opened,1);
  await assert.rejects(q.poll('owner','login'),{status:409});
});
test('explicit end and lost contact both clean up a late gateway session exactly once',async()=>{
  for(const end of [false,true]){
    const q=talkStarts({wait:5,grace:8}),pending=Promise.withResolvers();
    let closed=0;
    await q.begin('owner','key',()=>pending.promise,()=>closed++);
    if(end)assert.ok(q.cancel('owner','key'));
    pending.resolve({ready:true});
    await wait(40);
    assert.equal(closed,1);
    await assert.rejects(q.poll('owner','key'),{status:409});
  }
});
test('immediate successes and rejections free the pending slot',async()=>{
  const q=talkStarts();
  await assert.rejects(q.begin('a','call',()=>{throw Error('offline')}),/offline/);
  assert.deepEqual(await q.begin('a','new',()=>({ready:true})),{ready:true});
});
