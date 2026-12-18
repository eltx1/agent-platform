// The web release ships without broker code. Validate the entire projection
// separately, refusing unfamiliar fields rather than reflecting gateway data.
const flags='healthy coreReady childReady loopDegraded updateReported memoryReady embeddingsReady searchRouted ttsEnabled'.split(' ');
const counts=('uptimeMs rssBytes heapBytes lagMs crashes lastCrashAt mainActive mainQueued mainLimit cronQueued subQueued waitingLanes '+
  'events dropped pressure modelFailures rejected backupTargets backupFailures backupSchedules lastBackupAt nextBackupAt '+
  'readyHooks blockedHooks ttsProviders searchProviders').split(' ');
const exact=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
export function projectDiagnostics(data){
  const {version,checkedAt,metrics:m}=data||{};
  const keys=[...flags,...counts];
  if(!exact(data,['version','checkedAt','metrics'])||version!==1||
     !Number.isSafeInteger(checkedAt)||checkedAt<=0||checkedAt>8640000000000000||
     !exact(m,keys)||!flags.every(k=>m[k]===null||typeof m[k]==='boolean')||
     !counts.every(k=>m[k]===null||Number.isSafeInteger(m[k])&&m[k]>=0&&m[k]<=8640000000000000)||
     !keys.some(k=>m[k]!==null)||m.updateReported===false||
     m.backupFailures!==null&&(m.backupTargets===null||m.backupFailures>m.backupTargets)||
     ['pressure','modelFailures','rejected'].some(k=>m[k]!==null&&(m.events===null||m[k]>m.events)))
    throw Object.assign(Error('unverified'),{status:502,code:'unverified'});
  return {version,checkedAt,metrics:Object.fromEntries(keys.map(k=>[k,m[k]]))};
}
