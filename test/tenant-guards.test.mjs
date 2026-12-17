import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {checkDaemon,checkStorage,checkNetworks,checkVolume,checkLimits,claimStore,withMemoryReservations} from '../infra/tenant/guards.mjs';
import {pool,keyOf} from '../infra/tenant/pool.mjs';

test('a second broker cannot clean up an active broker’s containers',t=>{
  const dir=mkdtempSync(join(tmpdir(),'lord-lease-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const first=claimStore(dir);
  try{assert.throws(()=>claimStore(dir),/already in use/)}finally{first.close()}
  claimStore(dir).close();
});
test('require rootless Docker and delegated, effective CPU, RAM, swap and process limits',()=>{
  const daemon={SecurityOptions:['name=rootless'],CgroupDriver:'systemd',CgroupVersion:'2',DockerRootDir:'/local'};
  checkDaemon(daemon);
  for(const patch of [{CgroupDriver:'none'},{SecurityOptions:['name=seccomp']},{CgroupVersion:'1'}])
    assert.throws(()=>checkDaemon({...daemon,...patch}));
  checkLimits('2684354560\n0\n384\n200000 100000');
  checkLimits('1342177280 0 384 2 1','private');
  assert.throws(()=>checkLimits('1342177281 0 384 2 1','private'));
  for(const value of ['max 0 384 200000 100000','2684354561 0 384 2 1','256 0 max 2 1','256 0 384 max 1','256 0 384 3 1','256 1 384 2 1',''])
    assert.throws(()=>checkLimits(value));
});
const capacity={status:409,capacity:true};
function memory(availableKiB){
  return {readFileSync:path=>{
    assert.equal(path,'/proc/meminfo');
    return 'MemTotal:    8000000 kB\nMemAvailable:    '+availableKiB()+' kB\n';
  }};
}
test('live memory admission protects the host reserve and each forwarding peer',async()=>{
  let free;
  const driver=withMemoryReservations({start(){},stop(){}},memory(()=>free));
  for(const [mode,limit] of [['private',1280],['agent',2560]]){
    const minimum=(limit+128+1024)*1024;
    for(free of [undefined,'',Infinity,minimum-1])await assert.rejects(driver.start('a',mode),capacity);
    free=minimum;
    await driver.start('a',mode);
    await driver.stop('a');
  }
});
test('two overlapping starts cannot spend the same free RAM and the first owner keeps its reservation',async()=>{
  const entered=Promise.withResolvers(),ready=Promise.withResolvers(),starts=[];
  const threshold=(1024+2*(2560+128))*1024;
  let free=threshold-1;
  const driver=withMemoryReservations({
    paused:()=>false,
    async start(k){
      starts.push(k);
      if(k===keyOf('a')){entered.resolve();await ready.promise}
    },
    stop(){}
  },memory(()=>free));
  const runtime=pool(driver,{max:2});
  const running=runtime.run('a',()=>{});
  await entered.promise;
  await assert.rejects(runtime.run('b',assert.fail),capacity);
  ready.resolve();
  await running;
  // The first task is finished, so it is safe to stop its idle container
  // and admit the next owner immediately, without a five-minute wait.
  await runtime.run('b',()=>{});
  assert.deepEqual(starts,[keyOf('a'),keyOf('b')]);
  assert.equal(runtime.status('a').mode,'off');
  free=threshold;
  await runtime.run('a',()=>{});
  assert.equal(runtime.status('b').mode,'agent');
  await runtime.drain();
});
test('memory pressure never evicts another owner’s live private desktop',async()=>{
  const paused=new Set();
  const runtime=pool(withMemoryReservations({
    paused:k=>paused.has(k),pause:(k,on)=>on?paused.add(k):paused.delete(k),
    start:()=>({}),stop(){}
  },memory(()=>4096*1024)),{max:2});
  await runtime.control('a','private','s');
  await assert.rejects(runtime.run('b',assert.fail),capacity);
  assert.equal(runtime.status('a').mode,'private');
  await runtime.control('a','resume','s');
  await runtime.run('b',()=>{});
  await runtime.drain();
});
test('failed startup holds its reservation through pending and failed cleanup until a successful stop',async()=>{
  const blocked=Promise.withResolvers();
  let first=true;
  const driver=withMemoryReservations({
    start(k){if(k==='a')throw Error('Partial launch')},
    stop(k){if(k==='a'&&first){first=false;return blocked.promise}}
  },memory(()=>(1024+2*(1280+128))*1024-1));
  await assert.rejects(driver.start('a','private'),/Partial launch/);
  const stopping=driver.stop('a');
  await assert.rejects(driver.start('b','private'),capacity);
  blocked.reject(Error('Peer still running'));
  await assert.rejects(stopping,/Peer still running/);
  await assert.rejects(driver.start('b','private'),capacity);
  await driver.stop('a');
  await driver.start('b','private');
  await driver.stop('b');
});
test('internal bridges reject unexpected peers, wrong roles and public routing',()=>{
  const networks=['agent','private'].map(role=>({Id:role,Name:'lord-'+role+'-egress',Internal:true,EnableIPv6:false,
    Driver:'bridge',Containers:{id:{Name:'lord-'+role+'-proxy'}}}));
  checkNetworks(networks);
  for(const patch of [{Id:'private'},{Driver:'host'},{Internal:false},{EnableIPv6:true},{Containers:{x:{Name:'other'}}},
    {Containers:{x:{Name:'lord-private-proxy'}}}])assert.throws(()=>checkNetworks([{...networks[0],...patch},networks[1]]));
});
test('only locally managed volumes with matching owner and purpose can be attached or erased',()=>{
  const a='a'.repeat(64);
  const profile={Name:'lord-tenant-'+a+'-profile',Driver:'local',Options:null,
    Labels:{'net.lordai.owner':a,'net.lordai.kind':'profile'}};
  checkVolume(profile,a,'profile');
  for(const patch of [{Labels:{}},{Driver:'remote'},{Options:{type:'bind'}},{Name:profile.Name+'-other'}])
    assert.throws(()=>checkVolume({...profile,...patch},a,'profile'));
  assert.throws(()=>checkVolume(profile,a,'state'));
  assert.throws(()=>checkVolume(profile,'b'.repeat(64),'profile'));
});

const host='/srv/agent-platform',home=host+'/agent-tenant',runtime=home+'/runtime';
const pilot=home+'/pilot',docker=home+'/.local/share/docker';
const blocksPerGiB=1024**3/4096;
function storage(){
  const dirs={
    [host]:{dev:1},[home]:{dev:2,isDirectory:()=>true,uid:process.getuid(),mode:0o700},
    [runtime]:{dev:2},[docker]:{dev:2}
  };
  const outer={bsize:4096,bavail:8*blocksPerGiB};
  const inner={bsize:4096,blocks:12*blocksPerGiB,bavail:2*blocksPerGiB};
  const links={};
  const io={statSync:p=>dirs[p],realpathSync:p=>links[p]??p,statfsSync:p=>p===host?outer:inner};
  return {dirs,outer,inner,links,io};
}
test('mounted pilot enforces distinct host and tenant reserves and a hard filesystem capacity ceiling',()=>{
  const {io,outer,inner}=storage();
  const check=()=>checkStorage(runtime,docker,pilot,io);
  check();
  outer.bavail--;
  assert.throws(check,/Host disk reserve/);
  outer.bavail++;
  inner.blocks++;
  assert.throws(check,/Pilot disk cap/);
  inner.blocks--;
  inner.bavail--;
  assert.throws(check,/Pilot disk cap/);
});
test('the capped volume must be mounted at the private home and contain the runtime and daemon',()=>{
  for(const alter of [
    ({dirs})=>dirs[host].dev=2,({dirs})=>dirs[home].dev=3,({dirs})=>dirs[docker].dev=3,
    ({dirs})=>dirs[home].mode=0o755,({dirs})=>dirs[home].uid++,
    ({links})=>links[runtime]='/elsewhere',({links})=>links[home]='/elsewhere',
    ({links})=>links[docker]=home+'-other/docker'
  ]){
    const setup=storage();
    setup.inner.bavail=9*blocksPerGiB;
    setup.dirs['/elsewhere']={dev:2};
    alter(setup);
    assert.throws(()=>checkStorage(runtime,docker,pilot,setup.io),/Private pilot mount|share a filesystem/);
  }
});
test('outside the mounted single-owner pilot the original 8 GiB floor still applies',()=>{
  const {dirs,inner,io}=storage();
  const other=runtime+'-other';
  dirs[other]={dev:2};
  for(const [root,mode] of [[runtime,undefined],[other,pilot],[other,undefined]]){
    inner.bavail=8*blocksPerGiB-1;
    assert.throws(()=>checkStorage(root,docker,mode,io),/Disk reserve/);
    inner.bavail++;
    checkStorage(root,docker,mode,io);
  }
  dirs[docker].dev=1;
  assert.throws(()=>checkStorage(other,docker,undefined,io),/share a filesystem/);
});
