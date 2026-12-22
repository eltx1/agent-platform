import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ensureOperations,workerHeartbeat} from '../lib/operations.mjs';
import {releasePoll,recordWorker,serviceBuild,releaseBuild} from '../lib/worker-release.mjs';

const a='a'.repeat(40),b='b'.repeat(40),c='c'.repeat(40);
test('worker revision is independent of web and requires a recent heartbeat',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());ensureOperations(db);
  const web=a.slice(0,10);
  assert.deepEqual(serviceBuild(db,a),{web});
  recordWorker(db,b);assert.deepEqual(serviceBuild(db,a),{web});
  assert.deepEqual(releaseBuild(db,a),{web:a});
  workerHeartbeat(db,{version:0},2);
  assert.deepEqual(serviceBuild(db,a),{web,worker:b.slice(0,10),aligned:false});
  assert.deepEqual(releaseBuild(db,a),{web:a,worker:b,aligned:false});
  recordWorker(db,a);
  assert.deepEqual(serviceBuild(db,a),{web,worker:web,aligned:true});
  assert.deepEqual(releaseBuild(db,a),{web:a,worker:a,aligned:true});
  assert.deepEqual(serviceBuild(db,a,Date.now()+16000),{web});
  assert.deepEqual(releaseBuild(db,a,Date.now()+16000),{web:a});
  assert.equal(serviceBuild(db,'not-an-id'),undefined);
});

test('skip unchanged, unstable, rolled back and unhealthy releases and wait for idle',async()=>{
  let time=0,target=a,busy=false,ok=true;
  const seen=[];
  const check=release=>{seen.push(release);return ok};
  const poll=releasePoll({loaded:a,read:()=>target,now:()=>time,check,
    idle:()=>!busy,close:()=>{seen.push('close');return true},swap:x=>seen.push('swap '+x)});
  await poll();
  target='../'+b;await poll();
  target=b;await poll();
  time=29000;await poll();
  target=a;time=36000;await poll();
  target=c;await poll();
  time+=30000;busy=true;await poll();
  assert.deepEqual(seen,[]);
  busy=false;ok=false;await poll();
  assert.deepEqual(seen,[c]);
  ok=true;await poll();
  assert.deepEqual(seen,[c,c,'close','swap '+c]);
});

test('a job, rollback or shutdown during health verification prevents replacement',async()=>{
  for(const event of ['job','rollback','shutdown']){
    let time=0,next=b,idle=true;
    const ready=Promise.withResolvers();
    const poll=releasePoll({loaded:a,read:()=>next,now:()=>time,idle:()=>idle,
      check:()=>ready.promise,close:()=>{assert.equal(event,'shutdown');return false},
      swap:()=>assert.fail('unexpected replacement')});
    await poll();time+=35000;
    const working=poll();
    await poll();
    if(event==='job')idle=false;
    if(event==='rollback')next=a;
    ready.resolve(true);await working;
  }
});

test('an idle Linux worker follows the ready release in place, retaining one PID',
  {skip:process.platform!=='linux'||typeof process.execve!=='function'},t=>{
    const dir=mkdtempSync(join(tmpdir(),'lord-reload-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    mkdirSync(join(dir,b,'lib'),{recursive:true});
    symlinkSync(b,join(dir,'current'));
    writeFileSync(join(dir,b,'lib/agent-worker.mjs'),"console.log('ready',process.pid);");
    const entry=join(dir,'probe.mjs');
    const module=new URL('../lib/worker-release.mjs',import.meta.url);
    writeFileSync(entry,`import {releasePoll} from '${module.href}';
      console.log('old',process.pid);
      let now=0;
      const poll=releasePoll({loaded:'${a}',rootPath:'${dir}',now:()=>now,check:async()=>true,idle:()=>true,close:()=>true});
      await poll();now=40000;await poll();throw Error('never replaced');`);
    const run=spawnSync(process.execPath,[entry],{encoding:'utf8',timeout:5000,env:{PATH:process.env.PATH}});
    assert.equal(run.status,0,run.stderr);
    assert.deepEqual(run.stdout.trim().split('\n'),['old '+run.pid,'ready '+run.pid]);
  });

test('host probe requires a stable target, real health and fresh worker, and expires old results',async t=>{
  const {hostReleaseProbe}=await import('../lib/worker-release.mjs');
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());ensureOperations(db);
  let target=a,time=Date.now(),check=async()=>true;
  const probe=hostReleaseProbe(db,{loaded:a,read:()=>target,now:()=>time,check:sha=>check(sha)});
  const expect=async state=>{await probe.poll();assert.equal(probe.status().state,state)};
  assert.equal(probe.status(),undefined);
  await expect('no-heartbeat');
  recordWorker(db,b);workerHeartbeat(db,{version:0},1);time=Date.now();
  await expect('worker-pending');
  recordWorker(db,a);
  await expect('aligned');
  time+=16000;assert.equal(probe.status().state,'worker-pending');
  time+=16000;assert.equal(probe.status().state,'stale');
  time=Date.now();target=b;await expect('web-pending');
  target=a;check=async()=>false;await expect('health-failed');
  check=async()=>{throw Error('local check unavailable')};await expect('unavailable');
  check=async()=>{target=c;return true};await expect('changed');
  target=a;check=async()=>true;await expect('aligned');
  target=b;assert.equal(probe.status().state,'changed');
});
