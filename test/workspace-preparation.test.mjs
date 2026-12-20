import assert from 'node:assert/strict';
import {test} from 'node:test';
import {retryPreparation,composerWarmup} from '../public/workspace-preparation.js';

function fixture(){
  const pending=[];
  let available=true,runs=0;
  const opts={retried:false,eligible:()=>available,run:()=>{runs++},random:()=>0.5,
    schedule:(fn,ms)=>pending.push({fn,ms})};
  return {opts,pending,hide:()=>{available=false},runs:()=>runs};
}

test('only explicit transient deferral retries once with bounded backoff',()=>{
  const a=fixture();
  for(const reply of [null,{ready:false},{ready:true,retry:true},{ready:false,retry:1}])
    retryPreparation(reply,a.opts);
  assert.equal(a.pending.length,0);
  retryPreparation({ready:false,retry:true},a.opts);
  assert.equal(a.pending.length,1);
  assert.equal(a.pending[0].ms,10000);
  assert.equal(a.runs(),0);
  a.pending.pop().fn();
  assert.equal(a.runs(),1);
  retryPreparation({ready:false,retry:true},{...a.opts,retried:true});
  assert.equal(a.pending.length,0);
});

test('no retry when the original composer is no longer eligible',()=>{
  const a=fixture();
  retryPreparation({ready:false,retry:true},a.opts);
  a.hide();
  a.pending.pop().fn();
  assert.equal(a.runs(),0);
  retryPreparation({ready:false,retry:true},a.opts);
  assert.equal(a.pending.length,0);
});

test('Chat selection schedules one early preparation but yields to voice, focus and account changes',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const warmup=composerWarmup();
  let valid=true,started=0;
  const plan=()=>warmup.plan(()=>valid,()=>started++);
  plan();plan();
  t.mock.timers.tick(1399);
  assert.equal(started,0);
  t.mock.timers.tick(1);
  assert.equal(started,1);
  plan();warmup.stop();
  t.mock.timers.tick(3000);
  plan();valid=false;
  t.mock.timers.tick(3000);
  assert.equal(started,1);
});
