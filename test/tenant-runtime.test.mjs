import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pool,keyOf} from '../infra/tenant/pool.mjs';
import {options} from '../infra/tenant/docker.mjs';
import {browserAccess} from '../lib/browser-access.mjs';

function setup(options={}){
  const paused=new Set(),log=[];
  let time=0;
  const driver={
    paused:k=>paused.has(k),
    pause(k,on){on?paused.add(k):paused.delete(k)},
    start(k,mode){log.push([mode,k]);return {k,mode}},
    stop(k){log.push(['stop',k])},
    erase(k){log.push(['erase',k])}
  };
  const start=()=>pool(driver,{now:()=>time,idle:60000,...options});
  return {start,driver,log,advance:n=>{time+=n},p:start()};
}
test('a handoff during startup returns a pre-admission conflict without pausing or replaying the job',async()=>{
  const {p,driver}=setup(),starting=Promise.withResolvers(),boot=Promise.withResolvers(),ready=Promise.withResolvers(),done=Promise.withResolvers();
  driver.start=()=>{starting.resolve();return boot.promise};
  let invoked=0;
  const run=p.run('member',async()=>{invoked++;ready.resolve();await done.promise});
  await starting.promise;
  assert.throws(()=>p.handoff('member'),e=>e.status===409&&e.starting===true);
  assert.equal(driver.paused(keyOf('member')),false);
  boot.resolve({});await ready.promise;
  assert.deepEqual(p.handoff('member'),{mode:'busy',paused:true});
  done.resolve();await run;await p.drain();
  assert.equal(invoked,1);
});
test('only an active owner agent can be watched and handoff discards late pixels before private sign-in',async()=>{
  const {p,driver}=setup(),ready=Promise.withResolvers(),done=Promise.withResolvers(),capture=Promise.withResolvers();
  driver.observe=async k=>{assert.equal(k,keyOf('member'));return 'pixels'};
  await assert.rejects(p.observe('member'));
  const run=p.run('member',async()=>{ready.resolve();await done.promise});
  await ready.promise;
  assert.equal(await p.observe('member'),'pixels');
  await assert.rejects(p.observe('another'));
  driver.observe=()=>capture.promise;
  const late=p.observe('member');
  assert.deepEqual(p.handoff('member'),{paused:true,mode:'busy'});
  capture.resolve('late pixels');await assert.rejects(late);
  await assert.rejects(p.control('member','private','session'));
  done.resolve();await run;
  await assert.rejects(p.run('member',()=>{}));
  const ticket=await p.control('member','private','session');
  assert.equal(ticket.paused,true);
  await assert.rejects(p.observe('member'));
  assert.throws(()=>p.handoff('member'));
  await p.control('member','resume','session');await p.drain();
});
test('isolated storage and gateway configuration never mounted in the manual viewer',()=>{
  const a=keyOf('userA'),b=keyOf('userB');
  for(const bad of ['../bad','',null,{},'a/b'])assert.throws(()=>keyOf(bad));
  const args=options(a,'agent','/tenant.json').join(' ');
  const linked=options(a,'agent','/tenant.json',null,{network:'isolated'}).join(' ');
  assert.doesNotMatch(linked,/NODE_(?:DISABLE_)?COMPILE_CACHE/);
  assert.match(linked,/OPENCLAW_SKIP_CANVAS_HOST=1/);
  const view=options(a,'private').join(' ');
  for(const m of ['profile','downloads']){
    assert.ok(args.includes(a+'-'+m));assert.ok(view.includes(a+'-'+m));
    assert.ok(!options(b,'agent','/tenant.json').join(' ').includes(a));
  }
  for(const flags of [args,view])assert.ok(flags.includes(a+'-profile,dst=/opt/lord/runtime/browser'));
  assert.ok(args.includes('dst=/opt/lord/lord.json,readonly'));
  assert.ok(args.includes('OPENCLAW_STATE_DIR=/home/node/.openclaw'));
  assert.match(args,/--entrypoint \/usr\/local\/bin\/agent\.sh/);
  assert.doesNotMatch(args,/ -p |--publish|--network host|docker\.sock/);
  assert.ok(args.includes(a+'-state'));
  assert.doesNotMatch(view,/GATEWAY|lord\.json|-state|18789|docker\.sock|--privileged|--publish/);
  assert.throws(()=>options(a,'agent','/x,ro=false'));
});
test('exclusive handoff, owner/session binding, replay prevention and persistent pause',async()=>{
  const {p,start,log,advance}=setup();
  const a=keyOf('a');
  await p.run('a',async t=>assert.equal(t.k,a));
  const {ticket}=await p.control('a','private','s');
  assert.deepEqual(log,[['agent',a],['stop',a],['private',a]]);
  for(const [id,session] of [['b','s'],['a','other']])assert.throws(()=>p.connect(id,session,ticket,assert.fail));
  let closed=0;
  p.connect('a','s',ticket,()=>({close(){closed++}}));
  assert.throws(()=>p.connect('a','s',ticket,assert.fail));
  await assert.rejects(p.run('a',assert.fail));
  await assert.rejects(p.run('b',assert.fail));
  advance(60001);await p.sweep();assert.equal(closed,1);
  const q=start();
  await assert.rejects(q.run('a',assert.fail));
  await q.run('b',async t=>assert.equal(t.k,keyOf('b')));
  await q.control('a','erase','s');
  assert.deepEqual(log.at(-1),['erase',a]);
  await assert.rejects(q.run('a',assert.fail));
  await q.control('a','resume','s');
  await q.run('a',async t=>assert.equal(t.k,a));
  assert.deepEqual(log.slice(-2),[['stop',keyOf('b')],['agent',a]]);
});
test('a running task cannot be swept or overlapped by private control',async()=>{
  const {p,advance}=setup();
  await p.run('a',async()=>{
    advance(999999);await p.sweep();
    await assert.rejects(p.control('a','private','s'));
    await assert.rejects(p.control('a','erase','s'));
    await assert.rejects(p.run('b',assert.fail));
  });
  assert.equal(p.status('a').mode,'agent');
  await p.sweep();assert.equal(p.status('a').mode,'agent');
  advance(60001);await p.sweep();assert.equal(p.status('a').mode,'off');
});
test('startup and failed shutdown cannot silently re-enable agent observation',async()=>{
  const {driver,p}=setup();
  driver.start=()=>{throw Error('no capacity')};
  await assert.rejects(p.control('a','private','s'));
  assert.equal(p.status('a').paused,true);
  await assert.rejects(p.run('a',assert.fail));
  driver.start=()=>({});
  const {ticket}=await p.control('a','private','s');
  driver.stop=()=>{throw Error('still active')};
  await assert.rejects(p.control('a','resume','s'));
  assert.throws(()=>p.connect('a','s',ticket,assert.fail));
  await assert.rejects(p.run('a',assert.fail));
});
test('unused tickets expire exactly at 45s and free the slot for another owner',async()=>{
  const {p,advance,log}=setup();
  const first=await p.control('a','private','s');
  advance(45000);
  assert.throws(()=>p.connect('a','s',first.ticket,assert.fail));
  await p.run('b',async t=>assert.equal(t.k,keyOf('b')));
  assert.deepEqual(log.slice(-2),[['stop',keyOf('a')],['agent',keyOf('b')]]);
  assert.deepEqual(p.status('a'),{mode:'off',paused:true});
});
test('only the connected initiating session can explicitly extend, never past 15 minutes',async()=>{
  const {p,advance}=setup({idle:300000});
  const {ticket}=await p.control('a','private','s');
  await assert.rejects(p.control('a','extend','s'),{status:409});
  advance(40000);
  let closed=0;
  p.connect('a','s',ticket,()=>({close(){closed++}}));
  assert.equal(p.status('a').remainingMs,300000);
  for(const action of ['resume','private','extend']){
    await assert.rejects(p.control('a',action,'other'),{status:409});
  }
  assert.equal(closed,0);
  advance(290000);
  assert.equal(p.status('a').remainingMs,10000);
  assert.equal((await p.control('a','extend','s')).remainingMs,300000);
  advance(290000);
  assert.equal((await p.control('a','extend','s')).remainingMs,280000);
  advance(279999);
  assert.equal((await p.control('a','extend','s')).remainingMs,1);
  advance(1);
  await assert.rejects(p.control('a','extend','s'),{status:409});
  assert.equal(closed,1);
  assert.deepEqual(p.status('a'),{mode:'off',paused:true});
});
test('checks and disconnects never renew a lease or allow a stale extension',async()=>{
  const {p,advance}=setup();
  const {ticket}=await p.control('a','private','s');
  let disconnect;
  p.connect('a','s',ticket,(_,gone)=>{disconnect=gone;return {close(){}}});
  advance(50000);
  assert.equal(p.status('a').remainingMs,10000);
  disconnect();
  await assert.rejects(p.control('a','extend','s'),{status:409});
  advance(10000);
  await p.sweep();
  assert.deepEqual(p.status('a'),{mode:'off',paused:true});
});
test('a deadline closes the connection even between sweeps and an old deadline cannot close a new viewer',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {p,advance}=setup();
  let closed=0;
  const open=()=>({close(){closed++}});
  p.connect('a','s',(await p.control('a','private','s')).ticket,open);
  advance(50000);t.mock.timers.tick(50000);
  await p.control('a','stop','other');
  p.connect('a','s2',(await p.control('a','private','s2')).ticket,open);
  advance(10000);t.mock.timers.tick(10000);
  assert.equal(closed,1);
  advance(50000);t.mock.timers.tick(50000);
  assert.equal(closed,2);
  await p.drain();
  assert.equal(p.status('a').paused,true);
});
test('simultaneous admissions share a strict capacity and shutdown waits for a running task',async()=>{
  const {p,driver,log}=setup();
  const started=Promise.withResolvers(),proceed=Promise.withResolvers();
  driver.start=async(k,mode)=>{started.resolve();await proceed.promise;return {k,mode}};
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  const running=p.run('a',async()=>{entered.resolve();await release.promise});
  await started.promise;
  await assert.rejects(p.run('b',assert.fail),{status:409});
  await assert.rejects(p.run('a',assert.fail),{status:409});
  proceed.resolve();
  await entered.promise;
  const draining=p.drain();
  await assert.rejects(p.control('b','private','s'),{status:409});
  assert.deepEqual(log,[]);
  release.resolve();
  await Promise.all([draining,running]);
  assert.deepEqual(log,[['stop',keyOf('a')]]);
});
test('one failed cleanup cannot strand another workspace or falsely report a stop',async()=>{
  const {p,advance,driver}=setup({max:2});
  await p.run('a',async()=>{});
  await p.run('b',async()=>{});
  advance(60000);
  const stop=driver.stop;
  driver.stop=k=>{if(k===keyOf('a'))throw Error('unavailable');stop(k)};
  await assert.rejects(p.sweep(),AggregateError);
  assert.equal(p.status('a').mode,'busy');
  assert.equal(p.status('b').mode,'off');
  driver.stop=stop;
  await p.sweep();
  assert.equal(p.status('a').mode,'off');
});
test('draining revokes a private screen before waiting for a different running owner',async()=>{
  const {p,advance}=setup({max:2,idle:600000});
  let closed=0;
  const {ticket,remainingMs}=await p.control('a','private','s');
  assert.equal(remainingMs,300000);
  p.connect('a','s',ticket,()=>({close(){closed++}}));
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  const task=p.run('b',async()=>{entered.resolve();await release.promise});
  await entered.promise;
  advance(1000);
  const work=p.drain();
  assert.equal(closed,1);
  assert.equal(work,p.drain());
  await assert.rejects(p.run('a',assert.fail),{status:409});
  release.resolve();
  await Promise.all([work,task]);
});
test('the idle timer prevents stale agent reuse even before the next sweep',async()=>{
  const {p,advance,log}=setup();
  await p.run('a',async()=>{});
  advance(59999);
  await p.run('a',async()=>{});
  assert.equal(log.length,1);
  advance(60000);
  await p.run('a',async()=>{});
  const a=keyOf('a');
  assert.deepEqual(log,[['agent',a],['stop',a],['agent',a]]);
});
test('paused storage errors do not open the private browser or allow a running private desktop to become an agent',async()=>{
  const {p,driver,log}=setup();
  const original=driver.paused;
  driver.paused=()=>false;
  await assert.rejects(p.control('a','private','s'));
  await assert.rejects(p.control('a','erase','s'));
  assert.equal(log.length,0);
  driver.paused=original;
  const {ticket}=await p.control('a','private','s');
  driver.paused=()=>false;
  assert.throws(()=>p.connect('a','s',ticket,assert.fail));
  await assert.rejects(p.run('a',assert.fail));
  assert.equal(p.status('a').mode,'busy');
  await p.drain();
});
test('browser control accepts only server identity and rejects arbitrary request fields',async t=>{
  const u={id:'owner-a'};
  const access=browserAccess({principal:()=>u,token:()=> 'test-only',origin:'https://example.test',
    enabled:true,assets:'.',secret:'test-fixture'});
  const res={setHeader(){}};
  t.mock.method(globalThis,'fetch',async(_,opts)=>{
    const data=JSON.parse(opts.body);
    assert.deepEqual(Object.keys(data).sort(),['action','session','workspaceId']);
    assert.equal(data.workspaceId,u.id);assert.match(data.session,/^[a-f0-9]{64}$/);
    return Response.json({mode:'off',paused:true});
  });
  const binding=access.binding({});
  for(const key of ['workspaceId','token','session','cookie','password','url'])
    await assert.rejects(access.control({},res,u,{action:'status',binding,[key]:'other'}),{status:400});
  assert.deepEqual(await access.control({},res,u,{action:'status',binding}),{mode:'off',paused:true});
  assert.equal(fetch.mock.calls.length,1);
});
test('only a used, unscoped workspace gets extra idle time when another launch still fits',async()=>{
  const {driver,p,advance,log}=setup({max:5,usedPlainIdle:120000});
  let room=true;
  driver.memoryStatus=()=>({canStartAgent:room});
  await p.run('active',()=>1,[]);
  await p.run('granted',()=>1,['example.org']);
  assert.equal(await p.warm('speculative',[]),true);
  advance(60000);await p.sweep();
  assert.equal(p.capacity().agents,1);
  await p.run('active',()=>2,[]);
  assert.equal(log.filter(([m,k])=>m==='agent'&&k===keyOf('active')).length,1);
  advance(60000);room=false;await p.sweep();
  assert.equal(p.capacity().agents,0);
  room=true;await p.run('active',()=>3,[]);
  advance(120000);await p.sweep();assert.equal(p.capacity().agents,0);
  await p.drain();
});
test('extra idle time requires two real turns, measured headroom and recent use',async()=>{
  const {driver,p,advance}=setup({max:5,usedPlainIdle:120000,returningIdle:300000});
  driver.memoryStatus=()=>({canStartAgent:true,shared:true});
  for(const id of ['first','second','third']){
    await p.run(id,()=>1,[]);await p.run(id,()=>2,[]);advance(10);
  }
  await p.run('one',()=>1,[]);
  advance(120000);await p.sweep();
  assert.equal(p.capacity().agents,2);assert.equal(p.status('first').mode,'off');
  assert.equal(p.reusePlain('third'),true);
  advance(180000);await p.sweep();assert.equal(p.capacity().agents,0);
  await p.run('member',()=>1,[]);await p.run('member',()=>1,[]);
  driver.memoryStatus=()=>({canStartAgent:true,shared:false});
  advance(120000);await p.sweep();assert.equal(p.capacity().agents,0);
  await p.drain();
});
import {capacityScope,capacityTest,previousBoot,currentBoot,isDiagnostic} from '../infra/tenant/pool.mjs';
const settled=()=>new Promise(resolve=>setImmediate(resolve));
test('capacity diagnostic uses only disposable peers and measures actual turn overlap, bounded by room',async()=>{
  const {p,driver,log}=setup({max:4});
  const release=Promise.withResolvers(),seen=new Set();
  let room=true,turns=0,now=10000;
  driver.memoryStatus=()=>({canStartAgent:room,shared:true,availableMiB:4800});
  driver.start=(k,mode,hosts)=>{
    assert.equal(hosts,capacityScope);assert.equal(mode,'agent');
    seen.add(k);if(seen.size===3)room=false;
    now+=500;
    return {async complete(req){
      assert.equal(req.model,'openclaw/platform');turns++;
      now+=15;await release.promise;
      return 'Lord AI isolated model check passed.';
    }};
  };
  const check=capacityTest(p,()=>now);
  assert.equal(check.start(5),false);assert.equal(check.start(4),true);
  assert.equal(check.start(2),false);await settled();
  assert.equal(check.snapshot().state,'testing');assert.equal(turns,3);
  now+=170;release.resolve();await settled();
  const result=check.snapshot();
  assert.equal(result.state,'limited');assert.equal(result.completed,3);
  assert.equal(result.overlapMs,185);
  assert.deepEqual(result.boots,[500,500,500]);
  assert.equal(log.filter(x=>x[0]==='stop').length,3);
  assert.equal(p.capacity().agents,0);
  room=true;assert.equal(check.start(4),false);
  assert.doesNotMatch(JSON.stringify(result),/platform|user|owner|[a-f0-9]{64}/);
  await p.drain();
});
test('capacity test fails closed during real work, on pressure, wrong local reply and launch failures',async()=>{
  const {driver,p}=setup({max:3});
  driver.memoryStatus=()=>({canStartAgent:true,shared:true,availableMiB:6500});
  const check=capacityTest(p);
  const done=Promise.withResolvers(),r=p.run('real',()=>done.promise);
  await settled();assert.equal(check.start(2),false);
  done.resolve();await r;
  driver.cpuPressure=()=>true;assert.equal(check.start(2),false);driver.cpuPressure=()=>false;
  driver.start=()=>({complete:async()=> 'unverified'});
  assert.equal(check.start(2),true);await settled();
  assert.equal(check.snapshot().state,'failed');
  assert.equal(p.capacity().agents,1);assert.equal(p.status('real').mode,'agent');
  let n=0;driver.start=()=>{if(n++)throw Error('test');return {}};
  const second=capacityTest(p);
  assert.equal(second.start(2),true);await settled();
  assert.equal(second.snapshot().state,'failed');
  assert.equal(p.capacity().agents,1);
  await p.drain();
});
test('full test succeeds only after overlapping checks and both successful stops',async()=>{
  const {driver,p}=setup({max:2});let clock=0;
  driver.memoryStatus=()=>({canStartAgent:true,shared:true,availableMiB:6500});
  driver.start=()=>({complete:async()=>{await settled();clock+=7;return 'Lord AI isolated model check passed.'}});
  const check=capacityTest(p,()=>clock);
  assert.equal(check.start(2),true);
  for(let i=0;i<5;i++)await settled();
  assert.equal(check.snapshot().state,'passed');assert.equal(check.snapshot().overlapMs,7);
  assert.equal(p.capacity().agents,0);
});

test('primary comparison balances launch order and isolates four identities without sending turns',async()=>{
  const {driver,p,log}=setup({max:1});
  let elapsed=500,now=10000,turns=0;
  const scopes=[],ids=new Set();
  driver.memoryStatus=()=>({canStartAgent:true,shared:true,availableMiB:5100});
  driver.stop=k=>{elapsed+=55;log.push(['stop',k])};
  driver.start=(k,mode,scope)=>{
    assert.equal(mode,'agent');
    assert.ok(isDiagnostic(scope));
    assert.ok(Object.isFrozen(scope)&&scope.scratch);
    assert.equal(isDiagnostic(JSON.parse(JSON.stringify(scope))),false);
    scopes.push(scope);ids.add(k);elapsed+=scope===previousBoot?180:150;
    return {complete:()=>turns++};
  };
  const check=capacityTest(p,()=>now,()=>elapsed);
  assert.equal(check.compare(),true);
  assert.equal(check.start(2),false);assert.equal(check.compare(),false);
  await settled();
  const d=check.snapshot();
  assert.equal(d.state,'idle');assert.equal(d.comparison.state,'passed');
  assert.deepEqual(d.comparison.boots,[180,150,150,180]);
  assert.equal(scopes[0],previousBoot);assert.equal(scopes[1],currentBoot);
  assert.equal(scopes[2],currentBoot);assert.equal(scopes[3],previousBoot);
  assert.equal(ids.size,4);assert.equal(turns,0);assert.equal(log.length,4);
  assert.equal(p.capacity().agents,0);
  d.comparison.boots.length=0;
  assert.equal(check.snapshot().comparison.boots.length,4);
  assert.equal(check.compare(),false);assert.equal(check.start(2),false);
  now+=300001;driver.cpuPressure=()=>true;assert.equal(check.compare(),false);
  driver.cpuPressure=()=>false;
  driver.stop=()=>{throw Error('cleanup rejected')};
  assert.equal(check.compare(),true);await settled();
  assert.equal(check.snapshot().comparison.state,'failed');
  driver.stop=()=>{};await p.drain();
});
test('startup probe never evicts warm accounts and defers subsequent boots under pressure',async()=>{
  const {driver,p}=setup({max:1});
  let room=true;
  driver.memoryStatus=()=>({canStartAgent:room,shared:true,availableMiB:4000});
  await p.warm('existing',[]);
  const check=capacityTest(p);
  assert.equal(check.compare(),true);await settled();
  assert.equal(p.status('existing').mode,'agent');
  assert.equal(check.snapshot().comparison.state,'failed');
  await p.drain();
  const other=setup({max:1});
  other.driver.memoryStatus=driver.memoryStatus;
  other.driver.start=()=>{room=false;return {}};
  const probe=capacityTest(other.p);
  assert.equal(probe.compare(),true);await settled();
  assert.equal(probe.snapshot().comparison.boots.length,1);
  assert.equal(probe.snapshot().comparison.state,'limited');
  assert.equal(other.p.capacity().agents,0);
});

const reopenProof=(session,ticket)=>createHash('sha256').update('private-view-proof:'+session+':'+ticket).digest('hex');
test('explicit re-entry retains the same paused private desktop, never its old ticket or a new lease',async()=>{
  const {p,advance,log}=setup({idle:300000});
  const first=await p.control('a','private','s');
  let desktop,drop,closed=0;
  p.connect('a','s',first.ticket,(target,gone)=>{desktop=target;drop=gone;return {close(){closed++}}});
  advance(70000);
  await assert.rejects(p.control('a','private','s'),{status:409});
  drop();
  await assert.rejects(p.control('a','private','wrong'),{status:409});
  await assert.rejects(p.observe('a'));
  await assert.rejects(p.run('a',assert.fail));
  await assert.rejects(p.control('a','private','s'),{status:409});
  const next=await p.control('a','private','s',reopenProof('s',first.ticket));
  assert.equal(next.remainingMs,230000);
  assert.notEqual(first.ticket,next.ticket);
  assert.throws(()=>p.connect('a','s',first.ticket,assert.fail));
  assert.throws(()=>p.connect('a','wrong',next.ticket,assert.fail));
  advance(10000);
  p.connect('a','s',next.ticket,target=>{assert.equal(target,desktop);return {close(){closed++}}});
  drop();
  assert.equal(p.status('a').remainingMs,220000);
  assert.deepEqual(log,[['private',keyOf('a')]]);
  await assert.rejects(p.control('a','private','s'),{status:409});
  advance(220000);
  await p.sweep();
  assert.equal(closed,1);
  assert.deepEqual(p.status('a'),{mode:'off',paused:true});
});
test('a reissued private ticket expires independently at 45 seconds and keeps the agent paused',async()=>{
  const {p,advance}=setup({idle:300000});
  const first=await p.control('a','private','s');
  let drop;
  p.connect('a','s',first.ticket,(_,gone)=>{drop=gone;return {close(){}}});
  advance(90000);drop();
  const replacement=await p.control('a','private','s',reopenProof('s',first.ticket));
  advance(45000);
  assert.throws(()=>p.connect('a','s',replacement.ticket,assert.fail));
  await p.sweep();
  assert.deepEqual(p.status('a'),{mode:'off',paused:true});
});
test('only the exact previous viewer can close a half-open connection and a late close cannot free its successor',async()=>{
  const {p,log}=setup();
  const {ticket}=await p.control('a','private','s');
  const proof=reopenProof('s',ticket);
  let stale,closed=0;
  p.connect('a','s',ticket,(_,gone)=>{stale=gone;return {close(){closed++}}});
  await assert.rejects(p.control('a','private','other',proof),{status:409});
  await assert.rejects(p.control('a','private','s','a'.repeat(64)),{status:409});
  assert.equal(closed,0);
  const next=await p.control('a','private','s',proof);
  assert.equal(closed,1);
  await assert.rejects(p.control('a','private','s',proof),{status:409});
  p.connect('a','s',next.ticket,()=>({close(){closed++}}));
  stale();
  await assert.rejects(p.control('a','private','s',proof),{status:409});
  await p.control('a','extend','s');
  assert.equal(log.length,1);
  await p.drain();
  assert.equal(closed,2);
});
