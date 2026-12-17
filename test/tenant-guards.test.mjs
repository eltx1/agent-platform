import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {checkDaemon,checkStorage,checkNetworks,checkVolume,checkLimits,claimStore} from '../infra/tenant/guards.mjs';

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
  for(const value of ['max 0 384 200000 100000','2684354561 0 384 2 1','256 0 max 2 1','256 0 384 max 1','256 0 384 3 1','256 1 384 2 1',''])
    assert.throws(()=>checkLimits(value));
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
