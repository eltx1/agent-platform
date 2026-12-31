// Only this fixed projection may leave through the release monitor.
// The monitor validates the projection again before writing public status.
const status=new Set([
  'protected','incident','provider-mismatch','combo-fallback','free-unverified','direct-fallback','profile-mismatch','active-conflict','rate','exhausted',
  'present','added','missing','disabled','ambiguous','held','unverified','gated','rejected','blocked',
  'queued','testing','failed','partial','passed','budget','http-400','http-401','http-403','http-404',
  'http-429','http-500','http-502','timeout','transport','unavailable','no-candidates','pending'
]);
const kinds=['arabic','egyptian','reasoning','sites','tabs','invoice','coding','json','tools','sequence','delegate','recovery'];
const reasons=['answer','timeout','transport','interrupted','identity','not-provisioned','unverified','removed','stopped','missing'];
// Public status codes contain one fixed class only. The operator's attempt
// list, specific HTTP status and round are confined to the admin report.
const diagnostics=new Set(['failed-multiple']);
for(const kind of kinds)for(const cause of ['answer','timeout','interrupted','transport','http','missing'])
  diagnostics.add('failed-'+kind+'-'+cause);
function diagnosis(issues){
  if(issues.length!==1)return 'failed-multiple';
  const [{kind,reason}]=issues;
  const cause=reason.startsWith('http-')?'http':
    ['answer','timeout','interrupted','transport'].includes(reason)?reason:'missing';
  return 'failed-'+kind+'-'+cause;
}
export function operatorRollout(raw){
  const base=rollout(raw);
  if(!base||!Number.isSafeInteger(raw.graded)||raw.graded<base.passed||raw.graded>base.trials||
     !Array.isArray(raw.issues)||raw.issues.length!==base.trials-base.passed||base.trials>3*kinds.length)return base;
  const seen=new Set(),issues=[];
  for(const item of raw.issues){
    if(!kinds.includes(item?.kind)||![1,2,3].includes(item.round)||typeof item.reason!=='string'||
       !(reasons.includes(item.reason)||/^http-[1-5][0-9]{2}$/.test(item.reason)))return base;
    const pos=kinds.indexOf(item.kind)+(item.round-1)*kinds.length;
    if(pos>=base.trials||seen.has(pos))return base;
    seen.add(pos);
    issues.push({kind:item.kind,round:item.round,reason:item.reason});
  }
  if(base.passed+issues.filter(x=>x.reason==='answer').length!==raw.graded)return base;
  return {...base,graded:raw.graded,issues};
}
function rollout(raw,publicCode=false){
  if(raw?.revision!==1||!status.has(raw.primary)||(!status.has(raw.secondary)&&!(publicCode&&diagnostics.has(raw.secondary)))||
    !['chat','agent','secondaryChat','secondaryAgent'].every(k=>typeof raw[k]==='boolean')||
    !Number.isSafeInteger(raw.trials)||raw.trials<0||raw.trials>1000||
    !Number.isSafeInteger(raw.passed)||raw.passed<0||raw.passed>raw.trials)return null;
  const {primary,secondary,chat,agent,secondaryChat,secondaryAgent,passed,trials}=raw;
  return {revision:1,primary,secondary,chat,agent,secondaryChat,secondaryAgent,passed,trials};
}

export function safeReadiness(raw){
  if(raw?.revision!==1)return;
  const routing=rollout(raw.routing,true);
  const follow=raw.follow===true&&['queued','testing'].includes(routing?.secondary);
  return {revision:1,routing,retry:!routing&&raw.retry===true,...(follow?{follow:true}:{}),
    backfill:['complete','partial'].includes(raw.backfill)?raw.backfill:'pending',
    latency:raw.latency===true};
}

// Called only for an authenticated receipt on a live, aligned deployment.
// No provider calls, history scan, ledger, account or billing reads. A missing
// optional table cannot change whether the running revisions were verified.
export function releaseReadiness(db,web,now=Date.now()){
  const result={revision:1,routing:null,retry:false,backfill:'pending',latency:false};
  const read=(query,...params)=>{
    try{return db.prepare(query).get(...params)}catch{return null}
  };
  const start=read('SELECT observed FROM finance_web_release WHERE id=1 AND revision=?',web)?.observed;
  if(!Number.isSafeInteger(start)||start<=0||start>now)return result;
  const current=read(`SELECT json_extract(report,'$.lab.rollout') rollout FROM evaluation_status
    WHERE id=1 AND at>=? AND at<=?`,Math.max(start,now-600000),now);
  if(typeof current?.rollout==='string'){
    try{
      const report=operatorRollout(JSON.parse(current.rollout));
      result.routing=rollout(report);
      if(report?.secondary==='failed'&&report.issues?.length)result.routing.secondary=diagnosis(report.issues);
    }catch{}
  }
  result.retry=!result.routing&&now-start<95000;
  if(now-start<95000&&['queued','testing'].includes(result.routing?.secondary))result.follow=true;
  // This is scan progress only. Even an answered scan can lack price evidence.
  const scan=read(`SELECT CASE WHEN state='finished' AND windows>0 AND answered=windows AND dense=0 THEN 'complete'
    WHEN answered>0 THEN 'partial' ELSE 'pending' END progress FROM historical_rescan WHERE id=1 AND started>=?`,start);
  if(scan)result.backfill=scan.progress;
  else if(read("SELECT 1 FROM historical_probes WHERE returned>=? AND outcome IN ('answered','empty','dense') LIMIT 1",start))
    result.backfill='partial';
  result.latency=!!read(`SELECT 1 FROM chat_latency WHERE created BETWEEN ? AND ? AND created-total_ms>=?
    AND typeof(first_ms)='integer' AND typeof(total_ms)='integer' AND first_ms BETWEEN 0 AND total_ms LIMIT 1`,start,now,start);
  return result;
}
