// OpenClaw v2026.12.6. Only allow a current admin's own workspace, selected
// by the web service. The broker has no generic gateway RPC endpoint.
export function validDiagnostics(job){
  return exact(job,['action','workspaceId'])&&job.action==='diagnostics'&&
    typeof job.workspaceId==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.workspaceId);
}

const flags='healthy coreReady childReady loopDegraded updateReported memoryReady embeddingsReady searchRouted ttsEnabled'.split(' ');
const counts=('uptimeMs rssBytes heapBytes lagMs crashes lastCrashAt mainActive mainQueued mainLimit cronQueued subQueued waitingLanes '+
  'events dropped pressure modelFailures rejected backupTargets backupFailures backupSchedules lastBackupAt nextBackupAt '+
  'readyHooks blockedHooks ttsProviders searchProviders').split(' ');
const exact=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
export function cleanDiagnostics(data){
  const {version,checkedAt,metrics:m}=data||{};
  const keys=[...flags,...counts];
  if(!exact(data,['version','checkedAt','metrics'])||version!==1||
     !Number.isSafeInteger(checkedAt)||checkedAt<=0||checkedAt>8640000000000000||
     !exact(m,keys)||!flags.every(k=>m[k]===null||typeof m[k]==='boolean')||
     !counts.every(k=>m[k]===null||Number.isSafeInteger(m[k])&&m[k]>=0&&m[k]<=8640000000000000)||
     !keys.some(k=>m[k]!==null)||m.updateReported===false||
     m.backupFailures!==null&&(m.backupTargets===null||m.backupFailures>m.backupTargets)||
     ['pressure','modelFailures','rejected'].some(k=>m[k]!==null&&(m.events===null||m[k]>m.events)))
    throw Error('Unverified gateway diagnostics');
  return {version,checkedAt,metrics:Object.fromEntries(keys.map(k=>[k,m[k]]))};
}

// Serialized as a standalone function in the isolated tenant. No raw event,
// path, identity, model, backup destination or gateway error leaves the tenant.
export async function diagnostics(job,rpc,hello){
  if(job?.action!=='diagnostics'||typeof job.workspaceId!=='string'||
     !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.workspaceId)||Object.keys(job).length!==2)
    throw Error('Invalid diagnostic request');
  const read=async(method,params={})=>{try{return await rpc(method,params)}catch{return null}};
  const agent={agentId:'platform'};
  const [health,status,queue,buffer,memory,backup,hooks,speech,search]=await Promise.all([
    read('health',{probe:false}),read('status',{includeChannelSummary:false,includeCliProjection:false}),
    read('diagnostics.lanes'),read('diagnostics.stability',{limit:1}),
    read('doctor.memory.status',agent),read('backup.status'),read('hooks.status',agent),
    read('tts.status'),read('webSearch.status',agent)
  ]);
  const num=n=>Number.isSafeInteger(n)&&n>=0&&n<=8640000000000000?n:null;
  const bool=b=>typeof b==='boolean'?b:null;
  const rows=(list,valid)=>Array.isArray(list)&&list.length<=10000&&list.every(x=>x&&typeof x==='object'&&!Array.isArray(x)&&valid(x))?list:null;
  const latest=values=>values?.length?Math.max(...values):null;
  const loop=status?.eventLoop??health?.eventLoop;
  const crashes=rows(health?.recentCrashes??status?.recentCrashes,c=>num(c.detectedAtMs)>0);
  const lanes=rows(queue?.lanes,l=>typeof l.lane==='string'&&num(l.queuedCount)!==null);
  const lane=name=>lanes?.find(l=>l.lane===name);
  const main=lane('main');
  // The summary covers all retained events. Limit the raw event array to one.
  const events=num(buffer?.count),byType=buffer?.summary?.byType;
  const eventCount=name=>events!==null&&byType&&typeof byType==='object'&&!Array.isArray(byType)?
    num(Object.hasOwn(byType,name)?byType[name]:0):null;
  const mem=memory?.agentId==='platform'?memory:null;
  const targets=rows(backup?.targets,t=>['ok','failed'].includes(t.latest?.status)&&num(t.latest.createdAt)>0&&
    (t.latest.pushFailed===undefined||t.latest.pushFailed===true));
  const schedules=rows(backup?.schedules,s=>bool(s.enabled)!==null);
  const next=schedules?.filter(s=>s.enabled&&num(s.nextRunAtMs)>0).map(s=>s.nextRunAtMs);
  const ok=targets?.map(t=>t.latest.status==='ok'?t.latest:t.latestOk)
    .filter(r=>r?.status==='ok'&&!r.pushFailed&&num(r.createdAt)>0).map(r=>r.createdAt);
  const entries=rows(hooks?.hooks,h=>bool(h.loadable)!==null&&bool(h.enabledByConfig)!==null);
  const web=search?.agentId==='platform'?search:null;
  const route=web?.route?.kind;
  const metrics={
    healthy:bool(health?.ok),coreReady:bool(health?.coreReady),
    childReady:bool(health?.childRuntime?.available??status?.childRuntime?.available),
    uptimeMs:num(hello?.uptimeMs),updateReported:hello?.updateReported===true?true:null,
    rssBytes:num(status?.processMemory?.rssBytes),heapBytes:num(status?.processMemory?.heapUsedBytes),
    loopDegraded:bool(loop?.degraded),lagMs:Number.isFinite(loop?.delayMaxMs)&&loop.delayMaxMs>=0?num(Math.round(loop.delayMaxMs)):null,
    crashes:crashes?.length??null,lastCrashAt:latest(crashes?.map(c=>c.detectedAtMs)),
    mainActive:num(main?.activeCount),mainQueued:num(main?.queuedCount),mainLimit:num(main?.maxConcurrent),
    cronQueued:num(lane('cron')?.queuedCount),subQueued:num(lane('subagent')?.queuedCount),
    waitingLanes:queue?.dynamic===null?0:num(queue?.dynamic?.queuedLaneCount),
    events,dropped:num(buffer?.dropped),pressure:eventCount('diagnostic.memory.pressure'),
    modelFailures:eventCount('model.call.error'),rejected:events===null?null:num(buffer?.summary?.payloadLarge?.rejected),
    backupTargets:targets?.length??null,backupFailures:targets?.filter(t=>t.latest.status==='failed'||t.latest.pushFailed).length??null,
    backupSchedules:schedules?.filter(s=>s.enabled).length??null,lastBackupAt:latest(ok),nextBackupAt:next?.length?Math.min(...next):null,
    memoryReady:mem?.health?.status==='ready'?true:['degraded','unavailable'].includes(mem?.health?.status)?false:null,
    embeddingsReady:mem?.embedding?.checked===false?null:bool(mem?.embedding?.ok),
    readyHooks:entries?.filter(h=>h.loadable).length??null,blockedHooks:entries?.filter(h=>h.enabledByConfig&&!h.loadable).length??null,
    ttsEnabled:bool(speech?.enabled),
    ttsProviders:rows(speech?.providerStates,p=>bool(p.configured)!==null)?.filter(p=>p.configured).length??null,
    searchRouted:['managed','external','native'].includes(route)?true:['disabled','unavailable'].includes(route)?false:null,
    searchProviders:rows(web?.providers,p=>bool(p.available)!==null&&bool(p.configured)!==null)?.filter(p=>p.available&&p.configured).length??null
  };
  if(Object.values(metrics).every(v=>v===null))throw Error('Diagnostics unavailable');
  return {version:1,checkedAt:Date.now(),metrics};
}
