import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as turn} from 'node:timers/promises';
import {pool,keyOf} from '../infra/tenant/pool.mjs';
import {withMemoryReservations,dockerMemoryReader} from '../infra/tenant/guards.mjs';

const uid=1001,MiB=1024**2,root='/sys/fs/cgroup/user.slice/user-1001.slice/';
const capacity={status:409,capacity:true};
function fixture(){
  const host={total:131072,free:100000,max:90000,current:100,pressure:'',anon:0};
  const io={readFileSync(path){
    if(path==='/proc/meminfo')
      return 'MemTotal: '+host.total*1024+' kB\nMemAvailable: '+host.free*1024+' kB\n';
    if(path===root+'memory.max')return host.max==='max'?'max':String(host.max*MiB);
    if(path===root+'memory.current')return String(host.current*MiB);
    if(path===root+'cpu.pressure')return host.pressure;
    throw Error('Unexpected path');
  }};
  const paused=new Set(),stopped=[];
  const base={
    paused:k=>paused.has(k),pause:(k,on)=>on?paused.add(k):paused.delete(k),
    start(){return {}},stop(k){stopped.push(k)},
    memoryReader(){return ()=>host.anon*MiB}
  };
  const driver=withMemoryReservations(base,io,uid);
  return {host,base,driver,stopped,live:()=>pool(driver,{max:null})};
}

test('a count-free pool requires the resource guard',()=>{
  assert.throws(()=>pool({},{max:null}),/Bad limits/);
  assert.throws(()=>pool({canFit:()=>true},{max:null}),/Bad limits/);
});

for(const count of [5,10,20])test(count+' simulated simultaneous owners with ample memory and with pressure',async t=>{
  const {host,base,live}=fixture();
  const pending=Promise.withResolvers(),finish=Promise.withResolvers();
  base.start=()=>pending.promise;
  const p=live();
  t.after(async()=>{pending.resolve({});finish.resolve();await p.drain()});
  const jobs=Array.from({length:count},(_,i)=>i%2?
    p.control('private-'+i,'private','s'+i):p.run('agent-'+i,()=>finish.promise));
  await turn();
  assert.equal(p.capacity().starting,count);
  pending.resolve({});
  await turn();
  assert.deepEqual(p.capacity(),{agents:Math.ceil(count/2),privateSessions:Math.floor(count/2),
    starting:0,availableMiB:host.free,shared:true,cpuPressure:false,
    canStartAgent:true,canStartPrivate:true,draining:false});
  host.current=host.max-100;
  await assert.rejects(p.run('next',assert.fail),capacity);
  assert.equal(p.capacity().canStartPrivate,false);
  assert.equal(p.capacity().privateSessions,Math.floor(count/2));
  const stop=p.drain();
  assert.equal(p.capacity().draining,true);
  assert.equal(p.capacity().canStartAgent,false);
  finish.resolve();
  await Promise.all([...jobs,stop]);
});

test('healthy workspaces consume actual group usage and not a fixed lifetime reservation',async()=>{
  const {host,base,live}=fixture();
  Object.assign(host,{total:12000,free:6000,max:6000,current:100,anon:350});
  base.start=()=>{host.current+=400;host.free-=400;return {}};
  const p=live();
  for(let i=0;i<5;i++)await p.run('owner-'+i,()=>{});
  assert.equal(p.capacity().agents,5);
  assert.equal(p.capacity().canStartAgent,true);
  host.free=3000;
  assert.equal(p.capacity().canStartAgent,false);
  assert.equal(p.capacity().canStartPrivate,true);
  host.free=5000;
  host.current=5000;
  assert.equal(p.capacity().canStartPrivate,false);
  host.current=2100;
  assert.equal(p.capacity().canStartAgent,true);
  for(const max of ['max',undefined,12000]){
    host.max=max;
    assert.equal(p.capacity().shared,false);
    assert.equal(p.capacity().canStartPrivate,false);
  }
  await p.drain();
});

test('concurrent startup, failed shutdown and stale evidence never release a full hold',async()=>{
  const {host,base,driver}=fixture();
  Object.assign(host,{free:5000,max:5000,current:100});
  const ready=Promise.withResolvers();
  base.start=()=>ready.promise;
  base.stop=()=>{throw Error('partial stop')};
  const first=driver.start('a','agent');
  await assert.rejects(driver.start('b','agent'),capacity);
  ready.resolve({});
  await first;
  assert.equal(driver.canFit('agent'),true);
  host.anon=undefined;
  assert.equal(driver.memoryStatus().shared,false);
  assert.equal(driver.canFit('agent'),false);
  host.anon=100;
  assert.equal(driver.canFit('agent'),true);
  await assert.rejects(driver.stop('a'),/partial stop/);
  assert.equal(driver.canFit('agent'),false);
  base.stop=()=>{};
  await driver.stop('a');
  assert.equal(driver.canFit('agent'),true);
});

test('unbounded group credits only fresh, verified usage',async()=>{
  const {host,driver}=fixture();
  host.max='max';
  host.free=1024+2688+1408-512;
  await driver.start('a','agent');
  assert.equal(driver.memoryStatus().shared,false);
  host.anon=512;
  assert.equal(driver.canFit('private'),true);
  for(const amount of [511,2689,-1,NaN,Infinity]){
    host.anon=amount;
    assert.equal(driver.canFit('private'),false);
  }
  host.free=undefined;
  assert.equal(driver.memoryStatus().availableMiB,0);
  assert.equal(driver.canFit('private'),false);
  await driver.stop('a');
});

test('multiple idle agents may be reclaimed without interrupting a viewer or a running agent',async t=>{
  const {host,live,stopped}=fixture();
  host.max='max';
  const p=live();
  const finish=Promise.withResolvers();
  t.after(async()=>{finish.resolve();await p.drain()});
  await p.run('idle1',()=>{});
  await p.run('idle2',()=>{});
  await p.control('viewer','private','s');
  const active=p.run('busy',()=>finish.promise);
  await turn();
  host.free=1024+1408+2*2688;
  await p.run('new',()=>{});
  assert.deepEqual(stopped,[keyOf('idle1'),keyOf('idle2')]);
  assert.equal(p.status('viewer').mode,'private');
  assert.equal(p.status('busy').mode,'busy');
  finish.resolve();
  await active;
});

test('CPU guard ignores a short spike, defers fresh work on sustained full stalls and never evicts',async()=>{
  const {host,live,stopped}=fixture();
  const p=live();
  host.pressure='full avg10=91.00 avg60=10.15 avg300=0.00 total=5000';
  await p.run('a',()=>{});
  host.pressure='full avg10=92.00 avg60=65.00 avg300=20.00 total=6000';
  assert.equal(p.capacity().cpuPressure,true);
  assert.equal(p.capacity().canStartAgent,false);
  await assert.rejects(p.run('b',assert.fail),capacity);
  assert.deepEqual(stopped,[]);
  host.pressure='';
  await p.run('b',()=>{});
  await p.drain();
});

test('anonymous memory credit binds both Docker IDs, names, labels and PIDs under the dedicated cgroup',()=>{
  const k=keyOf('owner'),a='a'.repeat(64),b='b'.repeat(64);
  const records=a+' 42 true /lord-tenant-'+k+' '+k+'\n'+b+' 49 true /lord-netpeer-'+k+' '+k;
  const scope=id=>root+'user@1001.service/app.slice/docker-'+id+'.scope';
  const group=id=>'0::'+scope(id).slice('/sys/fs/cgroup'.length)+'\n';
  const paths={
    '/proc/42/cgroup':group(a),'/proc/49/cgroup':group(b),
    [scope(a)+'/memory.stat']:'anon 1000\nfile 5000\nanon_thp 0\n',
    [scope(a)+'/memory.current']:'6000\n',
    [scope(b)+'/memory.stat']:'anon 500\nfile 4000\n',
    [scope(b)+'/memory.current']:'4500\n'
  };
  const reader=s=>dockerMemoryReader(k,'agent',s,{readFileSync:p=>paths[p]},uid);
  for(const bad of [records.replace(a,b),records.replace('42','49'),records.replace('true','false'),
    records.replace(k,keyOf('other')),records.replace('42','../42'),records.split('\n')[0]])
    assert.throws(()=>reader(bad));
  const measure=reader(records);
  assert.equal(measure(),1500);
  for(const stale of [group(a),group(b).replace('1001','1002'),group(b).replace('app.slice','..'),'0::/']){
    paths['/proc/49/cgroup']=stale;
    assert.equal(measure(),null);
  }
});
