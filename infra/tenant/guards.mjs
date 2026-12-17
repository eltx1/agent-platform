import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import * as fs from 'node:fs';

// Hold a separate SQLite write lock for this process's lifetime. An OS exit
// releases the lock without leaving behind a stale PID file.
export function claimStore(dir){
  const lease=new DatabaseSync(join(dir,'broker.lock.sqlite'),{timeout:0});
  try{lease.exec('BEGIN EXCLUSIVE');return lease}
  catch{lease.close();throw Error('Runtime store already in use or unavailable')}
}

export function checkDaemon(info){
  if(!info.SecurityOptions?.includes('name=rootless')||
     String(info.CgroupVersion)!=='2'||info.CgroupDriver!=='systemd'||
     !info.DockerRootDir?.startsWith('/'))throw Error('Dedicated rootless Docker with systemd and cgroup v2 required');
}

export function runtimeMemoryMiB(mode){
  if(mode==='private')return 1280;
  if(mode==='agent')return 2560;
  throw Error('Unknown runtime mode');
}

// The broker owns one Docker store. Claim each limit synchronously before
// starting any Docker operation, even when multiple owners arrive together.
// Count the full reservation until both the workspace and its peer are gone.
export function withMemoryReservations(driver,io=fs){
  const held=new Map(),peerMiB=128,hostMiB=1024;
  const needFor=mode=>runtimeMemoryMiB(mode)+peerMiB;
  function canFit(mode){
    let required=hostMiB+needFor(mode);
    for(const amount of held.values())required+=amount;
    const raw=io.readFileSync('/proc/meminfo','utf8');
    const availableKiB=Number(raw.match(/^MemAvailable:[ \t]+(\d+)[ \t]+kB[ \t]*$/m)?.[1]);
    return Number.isSafeInteger(availableKiB)&&availableKiB>=required*1024;
  }
  return {
    ...driver,canFit,
    async start(key,mode){
      if(held.has(key))throw Error('Workspace memory already reserved');
      if(!canFit(mode))
        throw Object.assign(Error('Memory reserve'),{status:409,capacity:true});
      held.set(key,needFor(mode));
      return driver.start(key,mode);
    },
    async stop(key){
      await driver.stop(key);
      held.delete(key);
    }
  };
}

const host='/srv/agent-platform',home=host+'/agent-tenant',pilotRuntime=home+'/runtime';
const GiB=1024**3;
// Run before creating the broker database and again on each admission. The
// smaller inner reserve is valid only on the dedicated, capped filesystem.
export function checkStorage(runtime,dockerRoot,pilotDir,io=fs){
  const root=io.realpathSync(runtime);
  const dev=io.statSync(root).dev;
  if(io.statSync(dockerRoot).dev!==dev)throw Error('Runtime and Docker storage must share a filesystem');
  const disk=io.statfsSync(root);
  if(!pilotDir||(runtime!==pilotRuntime&&root!==pilotRuntime)){
    if(!(disk.bavail*disk.bsize>=8*GiB))throw Error('Disk reserve');
    return;
  }
  const mount=io.statSync(home);
  if(root!==pilotRuntime||io.realpathSync(home)!==home||!mount.isDirectory()||
     mount.uid!==process.getuid()||mount.mode&0o077||mount.dev!==dev||io.statSync(host).dev===dev||
     !io.realpathSync(dockerRoot).startsWith(home+'/'))
    throw Error('Private pilot mount required');
  const outer=io.statfsSync(host);
  if(!(outer.bavail*outer.bsize>=8*GiB))throw Error('Host disk reserve');
  if(!(disk.blocks*disk.bsize<=12*GiB&&disk.blocks>=disk.bavail&&disk.bavail*disk.bsize>=2*GiB))
    throw Error('Pilot disk cap or reserve');
}

// The broker is single-slot. Before each launch the only permitted peer
// in either internal bridge is its operator-provisioned egress service.
export function checkNetworks(networks){
  if(!Array.isArray(networks)||networks.length!==2||!networks[0]?.Id||!networks[1]?.Id||
     networks[0].Id===networks[1].Id)throw Error('Separate networks required');
  for(const role of ['agent','private']){
    const n=networks.find(n=>n.Name==='lord-'+role+'-egress');
    if(!n||n.Driver!=='bridge'||n.Internal!==true||n.EnableIPv6!==false||!n.Containers||
       Object.values(n.Containers).some(c=>c.Name!=='lord-'+role+'-proxy'))
      throw Error('Unexpected tenant network configuration');
  }
}
export const ownerLabel='net.lordai.owner';
export function checkVolume(record,key,kind){
  if(!/^[0-9a-f]{64}$/.test(key)||!['state','profile','downloads'].includes(kind)||
     record?.Name!=='lord-tenant-'+key+'-'+kind||record.Driver!=='local'||
     Object.keys(record.Options||{}).length||record.Labels?.[ownerLabel]!==key||
     record.Labels?.['net.lordai.kind']!==kind)throw Error('Unexpected volume ownership or backend');
}

// Read the container's effective kernel controls before returning a target.
// A configured limit alone is insufficient on hosts without delegation.
export function checkLimits(raw,mode='agent'){
  const [memory,swap,pids,quota,period]=raw.trim().split(/\s+/).map(Number);
  if(!(memory>0&&memory<=runtimeMemoryMiB(mode)*1024**2&&swap===0&&pids>0&&pids<=384&&
      quota>0&&period>0&&Number.isFinite(period)&&quota<=2*period))
    throw Error('Runtime limits are not enforced');
}
