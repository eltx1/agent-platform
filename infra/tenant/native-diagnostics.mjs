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
// Mirrored at the host boundary in native-diagnostics.mjs. Never trust a
// browser-supplied gateway method, account name, device ID or permission.
export function pairingInput(d){
  if(!d||typeof d!=='object'||Array.isArray(d)||!Object.hasOwn(d,'action'))return false;
  if(d.action==='pairing.list')return Object.keys(d).length===1;
  return d.action==='pairing.decide'&&Object.keys(d).length===3&&Object.hasOwn(d,'ref')&&
    typeof d.ref==='string'&&/^[a-f0-9]{64}$/.test(d.ref)&&Object.hasOwn(d,'decision')&&
    ['start','stop','acceptDM','dismissDM','acceptDevice','rejectDevice','allowStatus','rejectStatus','revoke'].includes(d.decision);
}
export function cleanPairing(data,request){
  const bad=()=>{throw Error('Unverified pairing state')};
  const allowed={
    channel:['start','stop'],dm:['acceptDM','dismissDM'],device:['acceptDevice','rejectDevice'],
    surface:['allowStatus','rejectStatus'],paired:['revoke']
  };
  const states={channel:['missing','stopped','running','disabled','unavailable'],dm:['waiting'],device:['waiting'],
    surface:['status','restricted'],paired:['connected','offline','unknown']};
  if(request.action==='pairing.decide'){
    if(data?.ref!==request.ref||data.decision!==request.decision||data.confirmed!==true)bad();
    return {ref:request.ref,decision:request.decision,confirmed:true};
  }
  if(!Array.isArray(data?.rows)||data.rows.length>96||!Array.isArray(data.unavailable)||
    data.unavailable.length>5||!data.unavailable.every(x=>['channels','requests','devices','nodes','online'].includes(x)))bad();
  const refs=new Set();
  const rows=data.rows.map(({ref,kind,channel,hint,state,actions})=>{
    if(typeof ref!=='string'||!/^[a-f0-9]{64}$/.test(ref)||refs.has(ref)||
       typeof kind!=='string'||!Object.hasOwn(allowed,kind)||!states[kind].includes(state)||
       !(['channel','dm'].includes(kind)?['telegram','slack'].includes(channel):channel===null)||
       typeof hint!=='string'||!/^(?:[0-9a-f]{10}|[A-Z0-9]{4}|-)$/.test(hint)||
       !Array.isArray(actions)||actions.length>2||!actions.every(a=>allowed[kind].includes(a))||
       actions.includes('start')&&state!=='stopped'||actions.includes('stop')&&state!=='running'||
       actions.includes('allowStatus')&&state!=='status')bad();
    refs.add(ref);
    return {ref,kind,channel,hint,state,actions:[...new Set(actions)]};
  });
  return {rows,unavailable:[...new Set(data.unavailable)]};
}

// Serialized into the tenant alongside pairingInput. The gateway transport
// carries operator.pairing + read, with write only for device.status, and
// admin only for fixed start/stop on a provisioned, owner-local DM channel or
// an initial node-only device approval (v2026.12.6 authorizePairingDecision).
export async function nativePairing(job,rpc,valid){
  const fail=()=>{throw Error('Unverified pairing state')};
  const {workspaceId,...intent}=job;
  if(typeof workspaceId!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(workspaceId)||!valid(intent))fail();
  const decision=intent.decision;
  const read=async(method,params={})=>{try{return await rpc(method,params)}catch{return null}};
  const items=a=>Array.isArray(a)&&a.length<=250&&a.every(x=>x&&typeof x==='object'&&!Array.isArray(x));
  const list=v=>items(v?.pending)&&items(v.paired);
  const [channels,pair,devices,nodes,online]=await Promise.all([
    read('channels.status',{probe:false}),read('channels.pairing.list'),read('device.pair.list'),read('node.pair.list'),read('node.list')
  ]);
  const unavailable=[],rows=[],targets=[];
  const sha=async value=>Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(JSON.stringify(value)))).toString('hex');
  const add=async(kind,channel,state,hint,actions,details,target)=>{
    if(rows.length>=96)fail();
    const ref=await sha([workspaceId,kind,channel,state,details]);
    if(rows.some(x=>x.ref===ref))fail();
    rows.push({ref,kind,channel,state,hint,actions});
    if(decision&&ref===intent.ref&&actions.includes(decision))targets.push(target);
  };
  const account=id=>typeof id==='string'&&/^[a-z0-9_-]{1,64}$/.test(id);
  const id=s=>typeof s==='string'&&/^[A-Za-z0-9._:-]{1,160}$/.test(s);
  const usable=items(pair?.accounts)&&items(pair.requests);
  if(!usable)unavailable.push('requests');
  const available=Array.isArray(channels?.channelOrder)&&channels.channelAccounts&&
    (!channels.warnings||Array.isArray(channels.warnings)&&!channels.warnings.length);
  if(!available)unavailable.push('channels');
  for(const channel of ['telegram','slack']){
    const records=available?(channels.channelOrder.includes(channel)?channels.channelAccounts[channel]:[]):null;
    if(!items(records)||records.length===0){
      await add('channel',channel,items(records)?'missing':'unavailable','-',[],[],null);
      continue;
    }
    for(const a of records){
      if(!account(a.accountId))fail();
      const accountId=a.accountId,base={channel,accountId};
      const safeDM=usable&&pair.accounts.filter(x=>x.channel===channel&&x.accountId===accountId).length===1;
      const state=a.configured===false?'missing':a.configured!==true?'unavailable':a.running===true?'running':
        a.enabled===false?'disabled':a.running===false?'stopped':'unavailable';
      const actions=state==='running'?['stop']:state==='stopped'&&safeDM?['start']:[];
      await add('channel',channel,state,(await sha([workspaceId,channel,accountId])).slice(0,10),actions,
        [accountId,safeDM,a.lastStartAt??null,a.lastStopAt??null],base);
      if(!safeDM)continue;
      for(const p of pair.requests.filter(x=>x.channel===channel&&x.accountId===accountId)){
        if(!id(p.requestId)||typeof p.senderId!=='string'||!(channel==='telegram'?/^\d{4,20}$/:/^[UW][A-Z0-9]{5,20}$/).test(p.senderId)||
           !(Date.parse(p.expiresAt)>Date.now()))continue;
        await add('dm',channel,'waiting',p.senderId.slice(-4),state==='running'?['acceptDM','dismissDM']:['dismissDM'],
          [accountId,p.requestId,p.senderId,p.expiresAt],{...base,requestId:p.requestId,senderId:p.senderId});
      }
    }
  }
  if(!list(devices))unavailable.push('devices');
  if(!list(nodes))unavailable.push('nodes');
  if(!items(online?.nodes))unavailable.push('online');
  const onlineFor=key=>online?.nodes?.find?.(n=>n.nodeId===key);
  const deviceId=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s)&&onlineFor(s)?.gatewayLocal!==true;
  const onlyNode=d=>(d.role==='node'||d.roles?.[0]==='node')&&
    (d.role===undefined||d.role==='node')&&(d.roles===undefined||Array.isArray(d.roles)&&d.roles.length===1&&d.roles[0]==='node')&&
    (d.scopes===undefined||Array.isArray(d.scopes)&&d.scopes.length===0)&&!d.managedBy;
  if(list(devices)&&items(online?.nodes)){
    for(const d of devices.pending){
      if(!deviceId(d.deviceId)||!onlyNode(d)||!id(d.requestId)||d.isRepair||d.silent||
         devices.paired.some(p=>p.deviceId===d.deviceId))continue;
      await add('device',null,'waiting',d.deviceId.slice(-10),['acceptDevice','rejectDevice'],
        [d.requestId,d.deviceId,d.ts,d.publicKey],{requestId:d.requestId,deviceId:d.deviceId});
    }
    for(const d of devices.paired){
      if(!deviceId(d.deviceId)||!onlyNode(d))continue;
      const info=onlineFor(d.deviceId);
      const active=info?.connected===true?'connected':info?.connected===false?'offline':'unknown';
      await add('paired',null,active,d.deviceId.slice(-10),['revoke'],
        [d.deviceId,d.approvedAtMs,d.createdAtMs,d.nodeSurface?.approvedAtMs],{nodeId:d.deviceId});
    }
    if(list(nodes))for(const n of nodes.pending){
      if(!deviceId(n.nodeId)||!id(n.requestId)||!devices.paired.some(d=>d.deviceId===n.nodeId&&onlyNode(d)))continue;
      // Restrict upgrades to a status-only device. Never approve a mixed set,
      // camera, screen, location, execution, host or an unreviewed scope.
      const safe=Array.isArray(n.commands)&&n.commands.length===1&&n.commands[0]==='device.status'&&
        [undefined,'device'].includes(n.caps?.[0])&&(!n.caps||Array.isArray(n.caps)&&n.caps.length<=1)&&
        (!n.permissions||!Object.keys(n.permissions).length)&&!n.sessionHost&&!n.silent&&
        Array.isArray(n.requiredApproveScopes)&&n.requiredApproveScopes.every(x=>['operator.pairing','operator.write'].includes(x));
      await add('surface',null,safe?'status':'restricted',n.nodeId.slice(-10),safe?['allowStatus','rejectStatus']:['rejectStatus'],
        [n.nodeId,n.requestId,n.ts,n.commands,n.caps,n.permissions,n.requiredApproveScopes],{requestId:n.requestId,nodeId:n.nodeId});
    }
  }
  if(!decision)return {rows,unavailable};
  if(targets.length!==1)fail();
  const target=targets[0],{requestId,accountId,channel,senderId,nodeId,deviceId:device}=target;
  let ok=false;
  if(decision==='start'||decision==='stop'){
    const a=await rpc('channels.'+decision,{channel,accountId});
    ok=a?.channel===channel&&a.accountId===accountId&&a[decision==='start'?'started':'stopped']===true;
  }else if(decision==='acceptDM'||decision==='dismissDM'){
    const a=await rpc(decision==='acceptDM'?'channels.pairing.approve':'channels.pairing.dismiss',{channel,accountId,requestId});
    ok=a?.requestId===requestId&&a.senderId===senderId;
  }else if(decision==='acceptDevice'||decision==='rejectDevice'){
    const a=await rpc(decision==='acceptDevice'?'device.pair.approve':'device.pair.reject',{requestId});
    ok=a?.requestId===requestId&&(decision==='acceptDevice'?a.device?.deviceId===device&&onlyNode(a.device):a.deviceId===device);
  }else if(decision==='revoke'){
    ok=(await rpc('node.pair.remove',{nodeId}))?.nodeId===nodeId;
  }else if(decision==='allowStatus'||decision==='rejectStatus'){
    const a=await rpc(decision==='allowStatus'?'node.pair.approve':'node.pair.reject',{requestId});
    ok=a?.requestId===requestId&&(decision==='allowStatus'?a.node?.nodeId===nodeId:a.nodeId===nodeId);
  }
  if(!ok)fail();
  return {confirmed:true,ref:intent.ref,decision};
}
