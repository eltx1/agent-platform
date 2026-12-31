import {jobLimit} from './parallel-jobs.mjs';
import {releaseBuild} from './worker-release.mjs';
// The web process reads aggregate health only. Runtime commands, user IDs,
// sessions and the operating system's Docker socket stay out of the admin API.
import {availableParallelism} from 'node:os';
const fail=(status,code)=>{throw Object.assign(Error(code),{status,code})};
export function ensureOperations(db){
  db.exec(`CREATE TABLE IF NOT EXISTS operation_policy(
    id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL,
    paused INTEGER NOT NULL CHECK(paused IN(0,1)), parallel INTEGER CHECK(parallel>0)
  );
  CREATE TABLE IF NOT EXISTS concurrency_events(
    seq INTEGER PRIMARY KEY, accepted INTEGER NOT NULL, width INTEGER NOT NULL, held INTEGER NOT NULL,
    available INTEGER NOT NULL);
  INSERT OR IGNORE INTO operation_policy VALUES(1,0,0,NULL);
  CREATE TABLE IF NOT EXISTS operation_heartbeat(
    id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, seen INTEGER NOT NULL,
    effective INTEGER, processors INTEGER NOT NULL
  );`);
}
// Called in the worker's claim transaction. A lane is reserved here, it
// may still be starting. This is not evidence of simultaneous model replies.
export function recordAdmission(db,job,capacity){
  const {width}=db.prepare("SELECT count(*) width FROM agent_jobs WHERE owner=? AND state='running'").get(job.owner);
  const now=Date.now();
  const {held}=db.prepare('SELECT coalesce(sum(amount),0) held FROM lane_holds WHERE owner=? AND expires>?').get(job.owner,now);
  db.prepare('INSERT INTO concurrency_events(accepted,width,held,available) VALUES (?,?,?,?)')
    .run(now,width,held,capacity.availableMiB);
  db.exec('DELETE FROM concurrency_events WHERE seq <= (SELECT max(seq)-128 FROM concurrency_events)');
}
// The token hold precedes the upstream request. The ledger is written
// after the response. For measured duration d, [settled-d, held+d] is
// inside the request regardless of delays on either side. Allow for ms
// rounding and discard ambiguous samples. Never expose owner or job IDs.
export function modelOverlap(db,now){
  const since=now-86400000;
  let rows;
  try{
    rows=db.prepare(`WITH recent AS MATERIALIZED (
        SELECT owner,work,created FROM ai_ledger WHERE created>=? AND created<=?
        AND channel='agent' ORDER BY created DESC LIMIT 2048)
      SELECT r.owner,j.id,c.created AS held,r.created AS settled,t.completeMs AS d
      FROM recent r JOIN relay_timings t ON t.work=r.work
      JOIN token_calls c ON c.id=r.work AND c.owner=r.owner
      JOIN agent_jobs j ON j.id=substr(r.work,1,instr(r.work,'/')-1) AND j.owner=r.owner
      WHERE c.channel='agent' AND c.status='actual' AND c.charged>0`).all(since,now);
  }catch{return null} // no relay on installations without live accounting
  const groups=new Map();
  for(const {owner,id,held,settled,d} of rows){
    if(!Number.isSafeInteger(d)||d<5||d>180000||settled-held<d-2)continue;
    const start=Math.max(since,settled-d+2),end=held+d-2;
    if(end<=start)continue;
    if(!groups.has(owner))groups.set(owner,[]);
    groups.get(owner).push([start,id,1],[end,id,-1]);
  }
  let width=0,ms=0,at=null;
  for(const events of groups.values()){
    const active=new Map();
    let previous;
    for(const [time,id,delta] of events.sort((a,b)=>a[0]-b[0]||a[2]-b[2])){
      const span=time-previous;
      if(span>0&&active.size>0&&(active.size>width||active.size===width&&span>ms)){
        width=active.size;ms=span;at=previous;
      }
      const n=(active.get(id)??0)+delta;
      if(n)active.set(id,n);else active.delete(id);
      previous=time;
    }
  }
  return {width,ms,at};
}
export function scheduling(db,runtime,policy,worker,now){
  const codes=db.prepare("SELECT 1 FROM sqlite_schema WHERE name='plans'").get()?db.prepare('SELECT code FROM plans ORDER BY rowid').all().map(p=>p.code):['Free','Plus','Studio','Business'];
  const limits=Object.fromEntries(codes.map(code=>[code,jobLimit(code,db)]));
  const {accounts,peak}=db.prepare(`SELECT count(*) accounts,coalesce(max(width),0) peak FROM (
    SELECT count(*) width FROM agent_jobs WHERE state='running' GROUP BY owner HAVING count(*)>1)`).get();
  const latest=db.prepare('SELECT accepted,width,held,available FROM concurrency_events WHERE accepted>=? ORDER BY seq DESC LIMIT 5').all(now-86400000);
  const workerCeiling=worker?.online&&worker.version===policy.version?Math.min(worker.processors,policy.parallel??worker.processors):null;
  const status=policy.paused?'paused':!workerCeiling?'worker':workerCeiling<2?'serial':
    !runtime||runtime.lanes!==1||!runtime.native||!runtime.work?'unconfirmed':
    runtime.draining?'draining':runtime.cpuPressure?'cpu':!runtime.shared||!runtime.canStartAgent||runtime.availableMiB<2688?'memory':
    runtime.starting>0?'starting':'ready';
  return {limits,workerCeiling,status,accounts,peak,latest,modelOverlap:modelOverlap(db,now)};
}
export function readPolicy(db){
  const {version,paused,parallel}=db.prepare('SELECT version,paused,parallel FROM operation_policy WHERE id=1').get();
  return {version,paused:Boolean(paused),parallel};
}
export function workerHeartbeat(db,policy,effectiveParallel){
  const now=Date.now();
  const prior=db.prepare('SELECT * FROM operation_heartbeat WHERE id=1').get();
  if(prior&&prior.version===policy.version&&prior.effective===effectiveParallel&&
    now>=prior.seen&&now-prior.seen<5000)return;
  db.prepare('INSERT OR REPLACE INTO operation_heartbeat VALUES(1,?,?,?,?)')
    .run(policy.version,now,effectiveParallel,availableParallelism());
}
// Plain chat and voice need the same account-independent feature probe.
// Share only a pending read. No admission decisions or previously resolved
// results are reused. Worker claims and diagnostic samples stay separate.
export function sharedCapacityRead(routing,read=brokerCapacity){
  let pending;
  return ()=>pending??=read(routing).finally(()=>{pending=undefined});
}
export async function brokerCapacity(routing,{allowLegacy=false,bootSamples=false}={}){
  if(!routing.live||!routing.all)return null;
  try{
    const key=routing.capacityKey;
    if(!key)return null;
    const response=await fetch('http://127.0.0.1:24191/capacity',{
      method:'POST',body:bootSamples?'{"bootSamples":true}':'{}',redirect:'error',signal:AbortSignal.timeout(1500),
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'}});
    if(!response.ok){
      await response.body?.cancel();
      return allowLegacy&&response.status===404?{legacy:true}:null;
    }
    const data=await response.json();
    const result={};
    for(const field of ['agents','privateSessions','starting','availableMiB']){
      if(!Number.isSafeInteger(data[field])||data[field]<0)return null;
      result[field]=data[field];
    }
    for(const field of ['canStartAgent','canStartPrivate','draining']){
      if(typeof data[field]!=='boolean')return null;
      result[field]=data[field];
    }
    for(const field of ['shared','cpuPressure'])if(Object.hasOwn(data,field)&&typeof data[field]!=='boolean')return null;
    if(allowLegacy&&data.cpuPressure===false)result.pressureMeasured=true;
    const d=data.diagnostic;
    if(d&&['idle','starting','testing','cleanup','passed','limited','failed'].includes(d.state)&&
       Array.isArray(d.boots)&&d.boots.length<=4&&d.boots.every(n=>Number.isSafeInteger(n)&&n>=0&&n<180000)){
      const check={state:d.state,boots:d.boots};
      for(const field of ['started','finished','next','width','completed','overlapMs','minMiB'])
        if(Number.isSafeInteger(d[field])&&d[field]>=0)check[field]=d[field];
      const c=d.comparison;
      if(c&&['idle','starting','passed','limited','failed'].includes(c.state)&&
          Array.isArray(c.boots)&&c.boots.length<=4&&c.boots.every(n=>Number.isSafeInteger(n)&&n>=0&&n<180000)&&
          (c.state!=='passed'||c.boots.length===4)){
        check.comparison={state:c.state,boots:c.boots};
        for(const field of ['started','finished'])if(Number.isSafeInteger(c[field])&&c[field]>=0)check.comparison[field]=c[field];
      }
      result.diagnostic=check;
    }
    if(bootSamples&&Array.isArray(data.boots))result.boots=data.boots.slice(-64);
    return {...result,...(data.taskQuestions===1?{taskQuestions:1}:{}),...(data.temporaryRelay===1?{temporaryRelay:1}:{}),...(data.lanes===1?{lanes:1}:{}),...(data.researchBatch===1?{researchBatch:1}:{}),...(data.python===1?{python:1}:{}),...(data.parallelTeam===1?{parallelTeam:1}:{}),...(data.acp===1?{acp:1}:{}),...(data.talk===1?{talk:1}:{}),...(data.generate===1?{generate:1}:{}),...(data.dialog===1?{dialog:1}:{}),...(data.imageRelay===1?{imageRelay:1}:{}),...(data.repository===1?{repository:1}:{}),...(data.realtime===1?{realtime:1}:{}),...(data.work===1?{work:1}:{}),...(data.native===1?{native:1}:{}),shared:data.shared===true,cpuPressure:data.cpuPressure===true};
  }catch{return null}
}
export function operations(db,{admin,routing,browser,hostProbe}){
  ensureOperations(db);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const check=u=>{if(!admin(u))fail(403,'forbidden')};
  async function status(user){
    check(user);
    const runtime=await brokerCapacity(routing);
    const now=Date.now();
    const accounts=one('SELECT count(*) n FROM users').n;
    const ownersTable=one("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='isolated_owners'");
    const enrolled=ownersTable?
      one('SELECT count(*) n FROM users JOIN isolated_owners ON owner=users.id').n:0;
    const automatic=Boolean(ownersTable&&routing.live&&routing.all&&one("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='isolate_new_accounts' AND tbl_name='users'"));
    const jobs=one(`SELECT count(*) FILTER(WHERE state='queued') queued,
      count(DISTINCT owner) FILTER(WHERE state='queued') waitingUsers,
      count(*) FILTER(WHERE state='queued' AND updated>created) deferred,
      min(created) FILTER(WHERE state='queued') oldest,
      count(*) FILTER(WHERE state='running') running,
      count(*) FILTER(WHERE state='uncertain') uncertain,
      count(*) FILTER(WHERE state='complete' AND updated>=?) completedDay
      FROM agent_jobs`,now-86400000);
    const worker=one('SELECT version,seen,effective,processors FROM operation_heartbeat WHERE id=1');
    const build=releaseBuild(db);
    const policy=readPolicy(db),health=worker?{...worker,online:worker.seen<=now&&now-worker.seen<=15000}:null;
    return {...(build?{build,hostCheck:hostProbe?.status()}:{}),now,accounts,enrolled,automatic,policy,runtime,jobs,
      schedule:scheduling(db,runtime,policy,health,now),browserWaiting:browser.waiting(),worker:health};
  }
  function save(user,data){
    check(user);
    if(!data||!Number.isSafeInteger(data.version)||data.version<0||
      typeof data.paused!=='boolean'||Object.keys(data).some(k=>!['version','paused','parallel'].includes(k))||
      (data.parallel!==null&&(!Number.isSafeInteger(data.parallel)||data.parallel<1||data.parallel>availableParallelism())))
      fail(400,'invalid');
    db.exec('BEGIN IMMEDIATE');
    try{
      const result=db.prepare('UPDATE operation_policy SET paused=?,parallel=?,version=version+1 WHERE id=1 AND version=?')
        .run(Number(data.paused),data.parallel,data.version);
      if(!result.changes)fail(409,'stale_policy');
      const policy=readPolicy(db);
      db.prepare("INSERT INTO audit(actor,action,target,created) VALUES(?,'dispatch',?,?)")
        .run(user.id,JSON.stringify(policy),Date.now());
      db.exec('COMMIT');
      return {ok:true,policy};
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  async function testCapacity(user,data){
    check(user);
    const compare=data?.compareBoots===true;
    if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==(compare?1:0))fail(400,'invalid');
    const {schedule,jobs,runtime}=await status(user);
    if(!runtime?.diagnostic||schedule.status!=='ready'||runtime.privateSessions||jobs.running||jobs.queued||
       (compare&&!runtime.diagnostic.comparison)||runtime.diagnostic.comparison?.state==='starting'||
       ['starting','testing','cleanup'].includes(runtime.diagnostic.state)||runtime.diagnostic.next>Date.now())fail(409,'busy');
    // Recheck after fetching the broker measurement. The broker guards
    // resources again immediately before each disposable launch.
    if(one("SELECT 1 FROM inference_uses WHERE state='reserved'")||
       one("SELECT 1 FROM agent_jobs WHERE state IN ('queued','running')"))fail(409,'busy');
    const width=Math.min(4,schedule.workerCeiling);
    const r=await fetch('http://127.0.0.1:24191/capacity-test',{
      method:'POST',body:JSON.stringify(compare?{compareBoots:true}:{width}),redirect:'error',signal:AbortSignal.timeout(3000),
      headers:{Authorization:'Bearer '+routing.capacityKey,'Content-Type':'application/json'}}).catch(()=>null);
    if(r?.status!==202)fail(409,'busy');
    db.prepare("INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)")
      .run(user.id,compare?'boot-comparison':'capacity-test',compare?'primary':String(width),Date.now());
    return {ok:true};
  }
  return {status,save,testCapacity};
}
