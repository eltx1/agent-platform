import {features} from './engine.mjs';
import {membershipFor} from './platform.mjs';
import {taskKind,kinds} from './task-routing.mjs';
import {modelCost} from './model-cost.mjs';
import {qualitySchema,blockedRoute} from './quality-policy.mjs';
const minute=60000,day=1440*minute;
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const percentile=(values,p)=>values.length?values.sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]:null;
const reasons=new Set(['word_count','review','mismatch','quota','sandbox','audit_cut','audit_offline','audit_format']);
function reason(row){
  if(row.state==='cancelled')return 'cancelled';
  if(row.reason&&reasons.has(row.reason))return row.reason;
  if(row.state==='paused')return row.quota?'quota':'paused';
  if(row.state==='queued')return ['capacity','maintenance','privacy-wait'].includes(row.wait)?row.wait:'turn';
  if(row.incident)return row.incident;
  if(!row.sent)return 'preparation';
  return row.returned?'verification':'provider_unconfirmed';
}
export function capacityReport(db,{jobs,runtime,schedule,policy,worker},now){
  // Overlap is measured only between recorded entry and exit events.
  // Incomplete histories and freshly queued tasks are not successes.
  const events=db.prepare(`SELECT job,e.state,e.created,j.owner,e.seq FROM agent_events e JOIN agent_jobs j ON j.id=e.job
    WHERE e.created>=? AND e.created<=? ORDER BY e.created DESC,e.seq DESC LIMIT 20001`).all(now-day,now);
  const running=new Map(),owners=new Map(),time=[];
  let peakJobs=0,peakUsers=0;
  for(const e of events.slice(0,20000).reverse()){
    if(running.has(e.job)){
      const n=owners.get(e.owner)-1;
      if(!n)owners.delete(e.owner);else owners.set(e.owner,n);
      if(e.state==='complete')time.push(e.created-running.get(e.job));
      running.delete(e.job);
    }
    if(e.state==='running'){
      running.set(e.job,e.created);owners.set(e.owner,1+(owners.get(e.owner)||0));
      peakJobs=Math.max(peakJobs,running.size);peakUsers=Math.max(peakUsers,owners.size);
    }
  }
  const ceiling=schedule.workerCeiling;
  const spare=policy.paused||!worker?.online||runtime?.draining||runtime?.cpuPressure||runtime?.canStartAgent===false?0:
    !ceiling||!runtime||!Number.isFinite(runtime.availableMiB)||schedule.status==='unconfirmed'?null:
    schedule.status!=='ready'?0:Math.min(Math.max(0,ceiling-jobs.running),Math.max(0,Math.floor(runtime.availableMiB/2688)));
  return {peakJobs,peakUsers,partial:events.length>20000,p50:percentile(time,.5),p95:percentile(time,.95),samples:time.length,
    running:jobs.running,waiting:jobs.waitingUsers,queued:jobs.queued,completed:jobs.completedDay,
    ceiling,spare,availableMiB:runtime?.availableMiB??null,status:schedule.status,
    oldest:jobs.oldest==null?null:Math.max(0,now-jobs.oldest),measured:runtime?.diagnostic?.state??null};
}
export function qualityCenter(db,{admin,catalog=()=>null,entitlement=membershipFor,clock=Date.now}){
  qualitySchema(db);
  db.exec(`CREATE INDEX IF NOT EXISTS agent_event_recent ON agent_events(created);
    CREATE INDEX IF NOT EXISTS quality_jobs_recent ON agent_jobs(updated);
    CREATE INDEX IF NOT EXISTS quality_ledger_recent ON ai_ledger(created);
    CREATE INDEX IF NOT EXISTS quality_work_recent ON work(created);`);
  const rows=(q,...v)=>db.prepare(q).all(...v),one=(q,...v)=>db.prepare(q).get(...v),run=(q,...v)=>db.prepare(q).run(...v);
  const guard=user=>{if(!admin(user))fail(403,'forbidden')};
  const version=()=>one('SELECT coalesce(max(revision),0) n FROM quality_history').n;
  const userId=h=>typeof h==='string'&&h.length<=64&&one('SELECT id FROM users WHERE handle=?',h.trim().replace(/^@/,'').toLowerCase())?.id||fail();
  function feedback(user,d){
    if(!user||typeof d?.id!=='string'||d.id.length>64||!Number.isInteger(d.score)||d.score<0||d.score>5)fail();
    const w=one(`SELECT w.id,w.mode,w.title,k.kind,coalesce(e.effort,'balanced') effort,o.format,
        o.context IS NOT NULL attached FROM work w LEFT JOIN agent_jobs j ON j.id=w.id AND j.owner=w.user
        LEFT JOIN task_effort e ON e.job=w.id LEFT JOIN agent_options o ON o.job=w.id LEFT JOIN ai_task_kind k ON k.job=w.id
        WHERE w.user=? AND w.id=? AND length(w.result)>0 AND (w.mode='reply' OR (w.mode='agent' AND j.state='complete'))`,user.id,d.id);
    if(!w)fail(404,'not_found');
    if(d.score===0){run('DELETE FROM quality_ratings WHERE work=?',w.id);return {score:0}}
    const agent=w.mode==='agent';
    // A reviewer or a child must never receive the lead's rating.
    const observed=one(`SELECT m.kind,CASE WHEN coalesce(s.origin,'')!='counters' THEN m.model END model
      FROM model_observations m LEFT JOIN model_sources s USING(work)
      WHERE ${agent?'m.job=?':'m.work=?'} AND m.final=1 ORDER BY m.at DESC,m.rowid DESC LIMIT 1`,w.id);
    const kind=observed?.kind||w.kind||taskKind(w.title,{attachment:!!w.attached,format:w.format});
    run(`INSERT INTO quality_ratings VALUES(?,?,?,?,?,?,?) ON CONFLICT(work) DO UPDATE SET
      score=excluded.score,model=coalesce(quality_ratings.model,excluded.model)`,
      w.id,d.score,agent?'agent':'chat',kind,agent?w.effort:'chat',observed?.model??null,clock());
    return {score:d.score};
  }
  function rated(id){
    const row=one('SELECT score FROM quality_ratings WHERE work=?',id);
    return row?{satisfaction:row.score}:{};
  }
  function inventory(now,snapshot=catalog()){
    const map=new Map();
    function entry(model){
      const k=model.toLowerCase();
      if(!map.has(k))map.set(k,{model,calls:0,rejections:0,last:null,until:null,source:null});
      return map.get(k);
    }
    for(const m of snapshot?.benchmarks??[])entry(m.model);
    for(const m of rows("SELECT route FROM ai_models WHERE instr(route,'/')>0"))entry(m.route);
    for(const r of rows('SELECT model,count(*) calls,sum(incident) rejections,max(at) last FROM quality_delivery WHERE at>=? GROUP BY model ORDER BY last DESC LIMIT 150',now-day))Object.assign(entry(r.model),r);
    for(const r of rows('SELECT model,until,source FROM quality_breakers WHERE until>?',now))Object.assign(entry(r.model),r);
    return [...map.values()].sort((a,b)=>(b.until||0)-(a.until||0)||b.rejections-a.rejections||b.calls-a.calls);
  }
  function abuse(now){
    // Independent signals from completed submissions and the free meter.
    // Counts only. No IP, prompt, cross-account matching or automatic ban.
    const list=rows(`WITH submits AS (
      SELECT user, max(n) burst,sum(repeats) repeats FROM (
        SELECT user,slot,sum(cnt) n,max(cnt) repeats FROM (
          SELECT user,created/300000 slot,title,count(*) cnt FROM
          (SELECT user,created,title FROM work WHERE mode IN ('agent','reply') AND created BETWEEN ? AND ? ORDER BY created DESC LIMIT 5000)
          GROUP BY user,slot,title) GROUP BY user,slot HAVING sum(cnt)>=20 OR max(cnt)>=8) GROUP BY user),
      usage AS (SELECT owner,count(*) calls,sum(coalesce(charged,reserved)) tokens FROM token_calls
        WHERE plan='Starter' AND created BETWEEN ? AND ? GROUP BY owner HAVING count(*)>=100),
      candidates AS (SELECT user FROM submits UNION SELECT owner FROM usage UNION SELECT owner FROM quality_free_hold WHERE until>?)
      SELECT u.id,u.handle,s.burst,s.repeats,m.calls,m.tokens,h.until FROM candidates c JOIN users u ON u.id=c.user
      LEFT JOIN submits s USING(user) LEFT JOIN usage m ON m.owner=u.id LEFT JOIN quality_free_hold h ON h.owner=u.id
      ORDER BY h.until DESC,s.burst DESC,m.calls DESC LIMIT 150`,now-60*minute,now,now-10*minute,now,now);
    return list.filter(r=>entitlement(db,r.id,now).code==='Starter'||r.until>now).map(({id,...r})=>r);
  }
  function failureReport(now){
    const failures=rows(`SELECT j.id,j.updated,j.state,p.sent,p.returned,c.stage,w.reason wait,
      CASE WHEN json_valid(v.report) THEN json_extract(v.report,'$.reason') END reason,t.at quota,
      i.reason incident,k.kind
      FROM agent_jobs j LEFT JOIN agent_phases p ON p.job=j.id LEFT JOIN agent_wait w ON w.job=j.id
      LEFT JOIN agent_verification v ON v.job=j.id LEFT JOIN agent_checkpoints c ON c.job=j.id
      LEFT JOIN token_pauses t ON t.job=j.id LEFT JOIN quality_incidents i ON i.job=j.id
      LEFT JOIN ai_task_kind k ON k.job=j.id
      WHERE j.updated BETWEEN ? AND ? AND j.state IN ('uncertain','paused','cancelled','queued')
      ORDER BY j.updated DESC LIMIT 5001`,now-7*day,now);
    const groups=new Map();
    for(const r of failures.slice(0,5000)){
      const why=reason(r),stage=r.stage||(r.state==='queued'?'queue':r.returned?'review':!r.sent?'preparation':'execution');
      const k=JSON.stringify([r.state,why,stage,r.kind]);
      if(!groups.has(k))groups.set(k,{state:r.state,why,stage,kind:r.kind,n:0,last:r.updated,job:r.id});
      groups.get(k).n++;
    }
    return {groups:[...groups.values()].sort((a,b)=>b.n-a.n),partial:failures.length>5000};
  }
  function simulate(user,d){
    guard(user);
    if(!kinds.includes(d?.kind)||!['agent','chat'].includes(d.channel)||typeof d.route!=='string'||typeof d.plan!=='string')fail();
    const base=one('SELECT route FROM ai_access WHERE plan=? AND channel=? AND enabled=1',d.plan,d.channel);
    const model=one(`SELECT m.*,cr.cached/100.0 cached FROM ai_models m JOIN ai_providers p ON p.name=m.provider
      LEFT JOIN ai_cache_rates cr USING(route) WHERE m.enabled=1 AND p.enabled=1 AND m.route=?`,d.route);
    if(!base||!model)fail();
    const now=clock();
    const calls=rows(`SELECT l.input,l.output,l.cost,p.residual,p.hit,l.route,a.owner pinned,coalesce(m.kind,k.kind) kind
      FROM ai_ledger l LEFT JOIN ai_price_proof p USING(work) LEFT JOIN model_observations m USING(work)
      LEFT JOIN ai_task_kind k ON k.job=substr(l.work,1,instr(l.work,'/')-1)
      LEFT JOIN ai_overrides a ON a.owner=l.owner AND a.channel=l.channel
      WHERE l.plan=? AND l.channel=? AND l.created BETWEEN ? AND ? ORDER BY l.created DESC LIMIT 5001`,d.plan,d.channel,now-14*day,now);
    const result={samples:0,pinned:0,unknownKind:0,unchanged:0,comparable:0,partial:calls.length>5000,oldUSD:0,newUSD:0,
      held:blockedRoute(db,d.route,now),base:base.route};
    for(const c of calls.slice(0,5000)){
      if(!c.kind){result.unknownKind++;continue}
      if(c.kind!==d.kind)continue;
      if(c.pinned){result.pinned++;continue}
      if(c.route===model.route){result.unchanged++;continue}
      result.samples++;
      const price=modelCost(model,{prompt_tokens_details:{cached_tokens:c.hit}},c.input,c.output);
      if(!price||c.cost==null)continue;
      result.comparable++;
      result.oldUSD+=(c.cost+(c.residual??0)/10000)/1e6;
      result.newUSD+=(price.micro+price.residual/10000)/1e6;
    }
    if(!result.comparable)result.oldUSD=result.newUSD=null;
    return result;
  }
  function read(user,status){
    guard(user);
    const now=clock();
    const snapshot=catalog();
    return {now,revision:version(),models:inventory(now,snapshot),abuse:abuse(now),failures:failureReport(now),
      evaluator:{at:snapshot?.at??null,exceptions:snapshot?.lab?.exceptions??[]},
      capacity:capacityReport(db,status,now),features,
      flags:rows("SELECT f.plan,f.feature,f.percent,u.handle FROM quality_flags f LEFT JOIN users u ON u.id=f.owner ORDER BY plan,feature,handle"),
      history:rows('SELECT revision,action,target,change,created FROM quality_history ORDER BY revision DESC LIMIT 20'),
      ratings:rows(`SELECT channel,kind,mode,model,count(*) n,round(avg(score),2) avg,sum(score<=2) low
        FROM quality_ratings WHERE created>=? GROUP BY channel,kind,mode,model ORDER BY n DESC LIMIT 300`,now-30*day)};
  }
  function write(user,d){
    guard(user);
    const now=clock();
    db.exec('BEGIN IMMEDIATE');
    try{
      if(d?.revision!==version())fail(409,'conflict');
      let target,change;
      if(d.action==='flag'){
        if(!features.includes(d.feature)||typeof d.plan!=='string'||!one('SELECT code FROM plans WHERE code=?',d.plan))fail();
        if(d.handle!=null&&typeof d.handle!=='string')fail();
        const owner=d.handle?userId(d.handle):'';
        if(d.percent===null)run('DELETE FROM quality_flags WHERE plan=? AND feature=? AND owner=?',d.plan,d.feature,owner);
        else{
          if(!Number.isInteger(d.percent)||d.percent<0||d.percent>100||owner&&![0,100].includes(d.percent))fail();
          run('INSERT OR REPLACE INTO quality_flags VALUES(?,?,?,?)',d.plan,d.feature,owner,d.percent);
        }
        target=[d.plan,d.feature,owner?d.handle.trim().replace(/^@/,'').toLowerCase():'*'].join(' / ');change=d.percent==null?'reset':d.percent+'%';
      }else if(d.action==='hold'){
        const owner=userId(d.handle);
        if(![0,15,60].includes(d.minutes)||d.minutes&&(!abuse(now).some(r=>r.handle===d.handle)||entitlement(db,owner,now).code!=='Starter'||admin({id:owner})))fail();
        if(d.minutes)run('INSERT OR REPLACE INTO quality_free_hold VALUES(?,?)',owner,now+d.minutes*minute);
        else run('DELETE FROM quality_free_hold WHERE owner=?',owner);
        target=d.handle;change=d.minutes+'m';
      }else if(d.action==='model'){
        if(![0,10,30,60].includes(d.minutes)||!inventory(now).some(m=>m.model===d.model))fail();
        if(d.minutes&&!blockedRoute(db,d.model,now)&&one('SELECT count(*) n FROM quality_breakers WHERE until>?',now).n>=96)fail();
        run("INSERT OR REPLACE INTO quality_breakers VALUES(?,?,'manual',?)",d.model,d.minutes?now+d.minutes*minute:now,now);
        target=d.model;change=d.minutes+'m';
      }else fail();
      run('INSERT INTO quality_history(actor,action,target,change,created) VALUES(?,?,?,?,?)',user.id,d.action,target,change,now);
      db.exec('COMMIT');return {ok:true,revision:version()};
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  return {read,write,simulate,rated,feedback};
}
