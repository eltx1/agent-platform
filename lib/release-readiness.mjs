// Only this fixed projection may leave through the release monitor.
// The monitor validates the projection again before writing public status.
const status=new Set([
  'protected','incident','provider-mismatch','combo-fallback','free-unverified','direct-fallback','profile-mismatch','active-conflict','rate','exhausted',
  'present','added','missing','disabled','ambiguous','held','unverified','gated','rejected','blocked',
  'queued','testing','failed','partial','passed','budget','http-400','http-401','http-403','http-404',
  'http-429','http-500','http-502','timeout','transport','unavailable','no-candidates','pending'
]);
function rollout(raw){
  if(raw?.revision!==1||!status.has(raw.primary)||!status.has(raw.secondary)||
    !['chat','agent','secondaryChat','secondaryAgent'].every(k=>typeof raw[k]==='boolean')||
    !Number.isSafeInteger(raw.trials)||raw.trials<0||raw.trials>1000||
    !Number.isSafeInteger(raw.passed)||raw.passed<0||raw.passed>raw.trials)return null;
  const {primary,secondary,chat,agent,secondaryChat,secondaryAgent,passed,trials}=raw;
  return {revision:1,primary,secondary,chat,agent,secondaryChat,secondaryAgent,passed,trials};
}

export function safeReadiness(raw){
  if(raw?.revision!==1)return;
  const routing=rollout(raw.routing);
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
    try{result.routing=rollout(JSON.parse(current.rollout))}catch{}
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
