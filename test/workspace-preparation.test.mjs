import assert from 'node:assert/strict';
import {test} from 'node:test';
import {sharesPreparation,retryPreparation,composerWarmup,lowAgentBalance,workspaceRoute,changesWorkspace} from '../public/workspace-preparation.js';
test('a direct workspace visit prepares, while other routes avoid speculative launches',()=>{
  for(const hash of ['','#agent'])assert.equal(workspaceRoute(hash),true);
  for(const hash of ['#signup','#login','#social','#admin','#agent-workspace','#tools','#plans'])assert.equal(workspaceRoute(hash),false);
});
test('discard stale readiness for a changed grant without discarding it on inspection',()=>{
  for(const mode of ['web','fetch','x'])assert.equal(changesWorkspace('/api/work-tools',{action:'lookup',mode}),true);
  for(const action of ['research','enrich'])assert.equal(changesWorkspace('/api/work-tools',{action}),true);
  for(const action of ['private','stop','erase','handoff'])assert.equal(changesWorkspace('/api/browser',{action}),true);
  assert.equal(changesWorkspace('/api/browser',{action:'status'}),false);
  assert.equal(changesWorkspace('/api/work-tools',{action:'lookup',mode:'xcheck'}),false);
  assert.equal(changesWorkspace('/api/work-tools',{action:'run',team:['research']}),false);
  for(const tool of ['web_search','web_fetch'])assert.equal(changesWorkspace('/api/custom-agents',{action:'run',tool}),true);
  assert.equal(changesWorkspace('/api/custom-agents',{action:'run',tool:null}),false);
  assert.equal(changesWorkspace('/api/custom-agents',{action:'read',tool:'web_fetch'}),false);
  assert.equal(changesWorkspace('/api/studio',{action:'start',title:'Review HTTPS://example.org/'}),true);
  assert.equal(changesWorkspace('/api/studio',{action:'start',title:'General writing'}),false);
  assert.equal(changesWorkspace('/api/work',{mode:'agent',run:true,title:'Read https://example.org/'}),true);
  assert.equal(changesWorkspace('/api/work',{mode:'agent',run:false,title:'Read https://example.org/'}),false);
  assert.equal(changesWorkspace('/api/state'),false);
});
test('early budget advice is restricted to metered agent tasks and never blocks local comparisons or chat',()=>{
  const b={remaining:3737,enabled:true};
  assert.equal(lowAgentBalance(b,'agent',''),true);
  assert.equal(lowAgentBalance({...b,remaining:0},'agent',''),true);
  assert.equal(lowAgentBalance({...b,remaining:4100},'agent',''),false);
  assert.equal(lowAgentBalance({...b,enabled:false},'agent',''),false);
  for(const mode of ['compare','reconcile'])assert.equal(lowAgentBalance(b,'agent',mode),false);
  assert.equal(lowAgentBalance(b,'chat',''),false);
  assert.equal(lowAgentBalance(null,'agent',''),false);
});

function fixture(){
  const pending=[];
  let available=true,runs=0;
  const opts={retried:false,eligible:()=>available,run:()=>{runs++},random:()=>0.5,now:()=>0,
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

test('intent after a deferred selection keeps the original backoff and only one attempt',()=>{
  const a=fixture();
  let focused=false,clock=100;
  const wake=retryPreparation({ready:false,retry:true},{...a.opts,eligible:()=>focused,now:()=>clock});
  assert.equal(a.pending.length,0);
  clock+=4000;focused=true;
  for(let i=0;i<60;i++)wake();
  assert.deepEqual(a.pending.map(p=>p.ms),[6000]);
  focused=false;
  clock+=6000;
  a.pending.pop().fn();
  assert.equal(a.runs(),0);
  focused=true;
  wake();wake();
  assert.equal(a.runs(),1);
  assert.equal(a.pending.length,0);
});

test('late focus cannot revive denied, failed or exhausted preparations',()=>{
  const {opts}=fixture();
  for(const reply of [null,{}, {ready:false}, {ready:true,retry:true}])
    assert.equal(retryPreparation(reply,opts),undefined);
  assert.equal(retryPreparation({ready:false,retry:true},{...opts,retried:true}),undefined);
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

import {workspaceArrival} from '../public/workspace-preparation.js';
test('visible workspace starts once per arrival with bounded return and no hidden or guest preparation',()=>{
  let ms=0;
  const enter=workspaceArrival(()=>ms);
  assert.equal(enter(undefined,true),false);
  assert.equal(enter('one',false),false);
  assert.equal(enter('one',true),true);
  assert.equal(enter('one',true),false);
  enter('one',false);
  ms=8000;assert.equal(enter('one',true),false);
  ms=200000;assert.equal(enter('one',true),false);
  enter('one',false);
  assert.equal(enter('one',true),true);
  assert.equal(enter('two',true),true);
  assert.equal(enter(null,true),false);
  assert.equal(enter('two',true),true);
});

test('agent arrival has its own short debounce and a mode change cancels it',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const warmup=composerWarmup();
  let calls=0;
  const plan=mode=>warmup.plan(()=>true,()=>calls++,mode);
  plan('agent');
  t.mock.timers.tick(259);
  assert.equal(calls,0);
  plan('chat');
  t.mock.timers.tick(300);
  assert.equal(calls,0);
  plan('agent');
  t.mock.timers.tick(260);
  assert.equal(calls,1);
  t.mock.timers.tick(1500);
  assert.equal(calls,1);
});

test('new chat shares the early zero-grant launch with Talk, unknown and legacy threads keep their mic window',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const warmup=composerWarmup();
  let valid=true,started=0;
  const plan=thread=>warmup.plan(()=>valid,()=>started++,'chat',thread);
  plan(null);t.mock.timers.tick(259);assert.equal(started,0);
  t.mock.timers.tick(1);assert.equal(started,1);
  plan(null);valid=false;t.mock.timers.tick(260);assert.equal(started,1);
  valid=true;
  for(const thread of [undefined,'existing']){
    plan(thread);t.mock.timers.tick(1399);assert.equal(started,1);
    warmup.stop();t.mock.timers.tick(1);assert.equal(started,1);
  }
});
test('only a plain new conversation and its own agent may share a launch',()=>{
 const x={owner:'m',mode:'agent',thread:null,until:500};
 assert.equal(sharesPreparation(x,'m','chat',null,400),true);
 for(const y of [{...x,owner:'b'},{...x,skip:true},{...x,until:400},{...x,mode:'voice'},{...x,thread:'old'}])
   assert.equal(sharesPreparation(y,'m','chat',null,400),false);
 assert.equal(sharesPreparation({...x,mode:'chat',ready:true},'m','agent',null,400),true);
 assert.equal(sharesPreparation(x,'m','chat','existing',400),false);
});

test('a real draft gets an earlier bounded deferral retry, with the same eligibility checks',()=>{
  const a=fixture();
  retryPreparation({ready:false,retry:true},{...a.opts,composing:true});
  assert.equal(a.pending[0].ms,3500);
  a.hide();a.pending[0].fn();
  assert.equal(a.runs(),0);
});

test('typing after a deferred selection advances exactly one retry from the original deferral',()=>{
  const a=fixture(),cancelled=[];
  let clock=1000;
  const wake=retryPreparation({ready:false,retry:true},{...a.opts,now:()=>clock,cancel:id=>cancelled.push(id)});
  const selection=a.pending[0];
  assert.equal(selection.ms,10000);
  clock+=2000;
  wake(false);
  assert.equal(a.pending.length,1);
  for(let i=0;i<60;i++)wake(true);
  assert.deepEqual(cancelled,[1]);
  assert.deepEqual(a.pending.map(p=>p.ms),[10000,1500]);
  // A callback that was already enqueued when cancelled must be harmless.
  selection.fn();
  assert.equal(a.runs(),0);
  clock+=1500;
  a.pending.at(-1).fn();
  selection.fn();
  wake(true);
  assert.equal(a.runs(),1);
});

test('late input can consume a due retry immediately, while hidden composers never dispatch',()=>{
  for(const hidden of [true,false]){
    const a=fixture();
    let clock=0;
    const wake=retryPreparation({ready:false,retry:true},{...a.opts,now:()=>clock,cancel:()=>{}});
    clock=5000;
    if(hidden)a.hide();
    wake(true);
    assert.equal(a.runs(),hidden?0:1);
    a.pending[0].fn();
    assert.equal(a.runs(),hidden?0:1);
  }
});

test('repeated renders keep the earliest warmup but the newest account guard and handler',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const warmup=composerWarmup(),called=[];
  let eligible=true;
  const plan=(id,thread=null)=>warmup.plan(()=>eligible,()=>called.push(id),'agent',thread);
  plan('stale');t.mock.timers.tick(230);plan('fresh');
  t.mock.timers.tick(30);assert.deepEqual(called,['fresh']);
  plan('new');t.mock.timers.tick(230);plan('thread','second');
  t.mock.timers.tick(30);assert.deepEqual(called,['fresh']);
  eligible=false;t.mock.timers.tick(500);
  assert.deepEqual(called,['fresh']);
});
