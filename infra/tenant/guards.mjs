import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';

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
export function checkLimits(raw){
  const [memory,swap,pids,quota,period]=raw.trim().split(/\s+/).map(Number);
  if(!(memory>0&&memory<=2560*1024**2&&swap===0&&pids>0&&pids<=384&&
      quota>0&&period>0&&Number.isFinite(period)&&quota<=2*period))
    throw Error('Runtime limits are not enforced');
}
