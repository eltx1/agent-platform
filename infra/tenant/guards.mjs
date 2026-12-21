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

const MiB=1024**2,peerMiB=128,hostReserve=1024*MiB;
const needFor=mode=>(runtimeMemoryMiB(mode)+peerMiB)*MiB;
function slice(uid){
  if(!Number.isSafeInteger(uid)||uid<0)throw Error('Bad tenant uid');
  return '/user.slice/user-'+uid+'.slice';
}
const integer=raw=>/^\d+$/.test(raw)&&Number.isSafeInteger(+raw)?+raw:NaN;

// Docker runs under the dedicated user manager. Never accept cgroup paths
// from the caller. Match both host PIDs to their full Docker IDs at every
// measurement, including the peer. Missing or stale evidence earns no credit.
export function dockerMemoryReader(key,mode,records,io=fs,uid=process.getuid()){
  if(!/^[0-9a-f]{64}$/.test(key))throw Error('Bad tenant key');
  const root=slice(uid)+'/user@'+uid+'.service/';
  const lines=records.split('\n');
  if(lines.length!==2)throw Error('Expected runtime and peer');
  const groups=lines.map((line,i)=>{
    const [id,pid,running,name,owner,...extra]=line.split(' ');
    if(!/^[a-f0-9]{64}$/.test(id)||!(integer(pid)>0)||running!=='true'||owner!==key||
        name!==(i?'/lord-netpeer-':'/lord-tenant-')+key||extra.length)
      throw Error('Bad container identity');
    return {id,pid,limit:(i?peerMiB:runtimeMemoryMiB(mode))*MiB};
  });
  if(groups[0].id===groups[1].id||groups[0].pid===groups[1].pid)throw Error('Repeated container');
  return ()=>{
    let used=0;
    for(const {id,pid,limit} of groups){
      const record=io.readFileSync('/proc/'+pid+'/cgroup','utf8').trim();
      const path=['','app.slice/','user.slice/'].map(part=>root+part+'docker-'+id+'.scope')
        .find(expected=>record==='0::'+expected);
      if(!path)return null;
      const read=file=>io.readFileSync('/sys/fs/cgroup'+path+'/'+file,'utf8').trim();
      const anon=integer(read('memory.stat').match(/^anon\s+(\d+)$/m)?.[1]);
      const current=integer(read('memory.current'));
      if(!(current>0&&anon>=0&&anon<=limit))return null;
      // Page cache can already be included in MemAvailable. Exclude it.
      used+=Math.min(anon,current);
    }
    return used;
  };
}

// Reserve before the first await. A verified, bounded group contains burst
// growth across healthy workspaces. Charge only starts and incomplete stops
// in addition to its measured usage. Without that boundary hold each limit
// minus verified resident anonymous bytes already excluded by MemAvailable.
export function withMemoryReservations(driver,io=fs,uid=process.getuid()){
  const held=new Map(),root='/sys/fs/cgroup'+slice(uid)+'/';
  function read(path){
    try{return io.readFileSync(path,'utf8').trim()}catch{return ''}
  }
  function cpuPressure(){
    // Use dedicated-group full stalls only. A busy host or a momentary
    // burst alone is insufficient. Require more time stalled than runnable
    // across both kernel windows. Older kernels may omit this signal.
    const sample=read(root+'cpu.pressure').match(/^full avg10=(\d+(?:\.\d+)?) avg60=(\d+(?:\.\d+)?) /m);
    return Boolean(sample&&sample.slice(1).every(n=>+n>50&&+n<=100));
  }
  function memoryStatus(){
    const raw=read('/proc/meminfo');
    const available=integer(raw.match(/^MemAvailable:[ \t]+(\d+)[ \t]+kB[ \t]*$/m)?.[1])*1024;
    const total=integer(raw.match(/^MemTotal:[ \t]+(\d+)[ \t]+kB[ \t]*$/m)?.[1])*1024;
    const free=Number.isSafeInteger(available)&&!(available>total)?available:0;
    const max=integer(read(root+'memory.max')),current=integer(read(root+'memory.current'));
    const bounded=max>0&&max<=total-hostReserve&&current>0;
    let shared=bounded,pending=0,remainder=0;
    for(const h of held.values()){
      if(!h.ready){pending+=h.limit;continue}
      let used;
      try{used=h.measure?.()}catch{}
      if(!Number.isSafeInteger(used)||used<0||used>h.limit){shared=false;used=0}
      remainder+=h.limit-used;
    }
    const room=Math.min(free-hostReserve,bounded?max-current:Infinity)-pending-(shared?0:remainder);
    return {availableMiB:Math.floor(free/MiB),shared,
      canStartAgent:room>=needFor('agent'),canStartPrivate:room>=needFor('private')};
  }
  function canFit(mode){
    const memory=memoryStatus();
    return mode==='agent'?memory.canStartAgent:mode==='private'&&memory.canStartPrivate;
  }
  return {
    ...driver,canFit,memoryStatus,cpuPressure,
    async start(key,mode,hosts,signal,timing){
      if(held.has(key))throw Error('Workspace memory already reserved');
      if(cpuPressure()||!canFit(mode))
        throw Object.assign(Error('Resource pressure'),{status:409,capacity:true});
      const hold={limit:needFor(mode),ready:false};
      held.set(key,hold);
      const target=await driver.start(key,mode,hosts,signal,timing);
      try{hold.measure=await driver.memoryReader?.(key,mode)}catch{}
      hold.ready=true;
      return target;
    },
    async stop(key){
      const hold=held.get(key);
      if(hold)hold.ready=false;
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
