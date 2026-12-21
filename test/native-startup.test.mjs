import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readyForDispatch,probeCore} from '../infra/tenant/gateway.mjs';
import {prepareVolumes,startupCheck,coldDeadline,startProbeArgs} from '../infra/tenant/docker.mjs';
const k='f'.repeat(64),container='b'.repeat(64);
test('initial cold start can recover a single confirmed exit without a second dispatch',async()=>{
  let state='running',starts=0,verified=0;
  const check=startupCheck(k,container,async args=>{
    assert.equal(args.at(-1),container);
    if(args[0]==='start'){starts++;return container}
    return state+' 1 false '+k;
  },()=>verified++);
  assert.equal(await check(53000),false);assert.equal(starts,0);
  state='exited';assert.equal(await check(47000),true);
  assert.equal(starts,1);assert.equal(verified,1);
  await assert.rejects(check(40000));assert.equal(starts,1);
});
test('startup refuses a foreign container or an uncertain state and keeps the original deadline',async()=>{
  for(const [reply,remaining] of [['exited 1 false '+container,41000],['paused 0 false '+k,43000],
    ['exited 0 false '+k,5000],['unknown state',45000]]){
    let started=false;
    const check=startupCheck(k,container,async args=>{if(args[0]==='start')started=true;return reply},assert.fail);
    await assert.rejects(check(remaining));assert.equal(started,false);
  }
});

test('a recovered container must pass network and limit verification before a request',async()=>{
  let started=0;
  const check=startupCheck(k,container,async args=>{
    if(args[0]==='start'){started++;return container}
    return 'exited 1 false '+k;
  },async()=>{throw Error('limits not confirmed')});
  await assert.rejects(check(44000),/limits not confirmed/);
  await assert.rejects(check(30000));assert.equal(started,1);
});

test('the private gateway must be ready for chat before admitting a task',()=>{
  const probe=Function('return ('+readyForDispatch.toString()+')')();
  for(const [code,body] of [[200,{ok:true}],[200,{ready:true,coreReady:false}],
    [503,{ready:false,coreReady:false}],[503,{ready:false}],[404,{coreReady:true}],[200,null]]){
    assert.equal(probe(code,body),false);
  }
  assert.equal(probe(200,{ready:true,coreReady:true}),true);
  assert.equal(probe(200,{ready:true}),true);
  assert.equal(probe(503,{ready:false,coreReady:true}),true);
});

test('independent agent volumes are verified in parallel, and failure waits for every operation',async()=>{
  const pending=new Map();
  const seen=[];
  let ended=false;
  const done=prepareVolumes(kind=>{
    seen.push(kind);
    const result=Promise.withResolvers();
    pending.set(kind,result);
    return result.promise;
  }).finally(()=>{ended=true;});
  const observed=assert.rejects(done,/invalid volume/);
  assert.deepEqual(seen,['state','profile','downloads']);
  pending.get('profile').reject(Error('invalid volume'));
  pending.get('state').resolve();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(ended,false);
  pending.get('downloads').resolve();
  await observed;
  assert.equal(ended,true);
  await prepareVolumes(async()=>{});
});

test('the embedded health client polls for real readiness and yields to host recovery',async()=>{
  const poll=Function('return ('+probeCore.toString()+')')();
  let elapsed=0,calls=0;
  const sleep=async ms=>{elapsed+=ms};
  const send=async(url,opts)=>{
    assert.equal(url,'http://127.0.0.1:18789/readyz');
    assert.equal(opts.redirect,'error');
    if(++calls===1)throw Error('connection refused');
    return Response.json({ready:true,coreReady:calls===4});
  };
  assert.equal(await poll(readyForDispatch,send,sleep,()=>elapsed),true);
  assert.equal(calls,4);
  await assert.rejects(poll(readyForDispatch,send,sleep,()=>elapsed),/Core not ready/);
  assert.ok(elapsed>=4400&&elapsed<4700);
});
test('the OVH cold deadline counts setup, allows a slow first boot and keeps Docker health checks',()=>{
  assert.equal(coldDeadline(true,1000,3500),85000);
  assert.equal(coldDeadline(true,1000,30000),85000);
  assert.equal(coldDeadline(false,1000,3500),63500);
  for(const versions of ['','1.43 1.50','1.51 1.42','1.5 1.49','1.44 x','1.50 1.51 1.52']){
    assert.deepEqual(startProbeArgs(versions),[]);
  }
  assert.deepEqual(startProbeArgs('1.44 1.50'),['--health-start-period=84s','--health-start-interval=30s']);
});
