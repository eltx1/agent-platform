import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {checkDaemon,checkNetworks,checkVolume,checkLimits,claimStore} from '../infra/tenant/guards.mjs';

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
