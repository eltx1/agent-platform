import {freePlan} from './subscriptions.mjs';
import {quotaSchema,guardLegacy,reserveProvider,settleProvider,sweepProviders} from './free-quota.mjs';
// Every provider invocation has one owner and one usage receipt. The hosted
// model relay signs input estimates and final usage. Do not accept browser
// counters or add cumulative session totals to per-invocation usage.
// Compatibility values for initial installations only. Plan discovery and
// subsequent operator settings are driven by the catalog in SQLite.
const initialCaps=new Map([[freePlan,50000],['Plus',3000000],['Studio',10000000],['Business',25000000]]);
const fail=(status,code)=>{throw Object.assign(Error(code),{status,code})};
const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000;
const inputReservation=n=>valid(n)&&n>0?n:4096;
const limit=n=>{if(!Number.isSafeInteger(n)||n<0||n>10000000000)fail(400,'invalid');return n};
export const tokenError=()=>fail(429,'token_cap');
export function checkAllowance(m,channel){
  if(!m.tokens?.enabled)return false;
  // A zero on a legacy channel is an explicit access restriction.
  if(m[channel]===0)fail(403,'service_disabled');
  if(m.tokens.remaining<1)tokenError();
  return true;
}
export function tokenBudget(db,{live=false,active=false}={}){
  db.exec(`CREATE TABLE IF NOT EXISTS token_plans(
    plan TEXT PRIMARY KEY REFERENCES plans(code),cap INTEGER NOT NULL,enabled INTEGER NOT NULL,version INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS token_periods(plan TEXT PRIMARY KEY REFERENCES plans(code),
      period TEXT NOT NULL CHECK(period IN ('day','month')));
    CREATE TABLE IF NOT EXISTS token_overrides(
    owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,plan TEXT NOT NULL,cap INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS token_supplements(
      owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      plan TEXT NOT NULL,period TEXT NOT NULL,reset_at INTEGER NOT NULL,
      amount INTEGER NOT NULL CHECK(amount>=0),revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS token_calls(
    id TEXT PRIMARY KEY,owner TEXT NOT NULL,plan TEXT NOT NULL,channel TEXT NOT NULL,created INTEGER NOT NULL,
    billable INTEGER NOT NULL,reserved INTEGER NOT NULL,charged INTEGER,status TEXT NOT NULL CHECK(status IN ('held','actual','estimated')));
    CREATE INDEX IF NOT EXISTS token_by_job ON token_calls(owner,id);
    CREATE INDEX IF NOT EXISTS token_by_owner ON token_calls(owner,created);
    CREATE INDEX IF NOT EXISTS token_by_date ON token_calls(created);
    CREATE TABLE IF NOT EXISTS token_pauses(job TEXT PRIMARY KEY,owner TEXT NOT NULL,at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS token_pause_details(
      job TEXT PRIMARY KEY REFERENCES token_pauses(job) ON DELETE CASCADE,
      at INTEGER NOT NULL,input INTEGER NOT NULL,remaining INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS chat_latency(work TEXT PRIMARY KEY,created INTEGER NOT NULL,first_ms INTEGER NOT NULL,
      total_ms INTEGER NOT NULL,prepared INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS latency_date ON chat_latency(created);
    CREATE TABLE IF NOT EXISTS chat_latency_ingress(
      work TEXT PRIMARY KEY REFERENCES chat_latency(work) ON DELETE CASCADE,
      gateway_first_ms INTEGER NOT NULL CHECK(gateway_first_ms>=0));`);
  const run=(q,...args)=>db.prepare(q).run(...args),one=(q,...args)=>db.prepare(q).get(...args);
  quotaSchema(db);
  for(const {code} of db.prepare('SELECT code FROM plans').all()){
    const original=initialCaps.has(code);
    run('INSERT OR IGNORE INTO token_plans VALUES(?,?,?,1)',code,initialCaps.get(code)??0,Number(!original||live&&active));
    // Only untouched original tiers participate in the one-time rollout.
    if(original&&live&&active)run('UPDATE token_plans SET enabled=1,version=2 WHERE plan=? AND version=1 AND enabled=0',code);
  }
  function config(plan){
    // A catalog entry may have arrived after this worker started. Expose a
    // zero budget immediately, without writing during reads or granting calls.
    const p=one(`SELECT coalesce(t.cap,0) cap,coalesce(t.enabled,1) enabled,coalesce(t.version,1) version,r.period
      FROM plans p LEFT JOIN token_plans t ON t.plan=p.code LEFT JOIN token_periods r ON r.plan=p.code
      WHERE p.code=?`,plan);
    if(!p)return null;
    return {...p,enabled:live&&!!p.enabled,period:p.period??(plan===freePlan?'day':'month')};
  }
  function savePlan(plan,d){
    if(!d||typeof d.enabled!=='boolean'||!Number.isSafeInteger(d.version))fail(400,'invalid');
    if(d.period!==undefined&&!['day','month'].includes(d.period))fail(400,'invalid');
    if(!live&&d.enabled)fail(409,'upgrade_pending');
    const cap=limit(d.cap);
    // Materialize a newly added plan in the same admin transaction. A second
    // operator with the same snapshot must still lose the version check.
    if(d.version===1)run('INSERT OR IGNORE INTO token_plans SELECT code,0,1,1 FROM plans WHERE code=?',plan);
    if(!run('UPDATE token_plans SET cap=?,enabled=?,version=version+1 WHERE plan=? AND version=?',
      cap,Number(d.enabled),plan,d.version).changes)fail(409,'stale');
    if(d.period!==undefined)run('INSERT OR REPLACE INTO token_periods VALUES(?,?)',plan,d.period);
  }
  function override(owner,plan,cap){
    if(cap===null)run('DELETE FROM token_overrides WHERE owner=?',owner);
    else if(cap!==undefined)run('INSERT OR REPLACE INTO token_overrides VALUES(?,?,?)',owner,plan,limit(cap));
  }
  function balance(owner,code,now=Date.now()){
    const cfg=config(code);
    if(!cfg)return null;
    const custom=one('SELECT cap FROM token_overrides WHERE owner=? AND plan=?',owner,code)?.cap??null;
    const base=custom??cfg.cap,dt=new Date(now),y=dt.getUTCFullYear(),m=dt.getUTCMonth(),day=dt.getUTCDate();
    const daily=cfg.period==='day',start=Date.UTC(y,m,daily?day:1);
    const resetAt=daily?start+86400000:Date.UTC(y,m+1,1);
    const row=one('SELECT amount,revision FROM token_supplements WHERE owner=? AND plan=? AND period=? AND reset_at=?',owner,code,cfg.period,resetAt);
    const supplement=cfg.enabled&&base>0?Math.min(row?.amount??0,10000000000-base):0;
    const cap=base+supplement;
    const x=one(`SELECT coalesce(sum(CASE WHEN billable=1 THEN charged ELSE 0 END),0) used,
       coalesce(sum(CASE WHEN status='held' AND billable=1 THEN reserved ELSE 0 END),0) held,
       coalesce(sum(CASE WHEN status='estimated' THEN charged ELSE 0 END),0) estimated,
       coalesce(sum(CASE WHEN channel='agent' AND billable=1 THEN charged ELSE 0 END),0) agent
       FROM token_calls WHERE owner=? AND created>=? AND created<?`,owner,start,resetAt);
    if(one("SELECT 1 FROM sqlite_schema WHERE name='lane_holds'"))
      x.held+=one('SELECT coalesce(sum(amount),0) n FROM lane_holds WHERE owner=? AND expires>?',owner,now).n;
    return {...cfg,cap,custom,resetAt,supplement,supplementVersion:row?.revision??0,...x,chat:x.used-x.agent,remaining:Math.max(0,cap-x.used-x.held)};
  }
  // Called in the operator transaction. Set a total for one period, never
  // apply an increment on replay. A pending request cannot cross a reset.
  function supplement(owner,code,data,now=Date.now()){
    const b=balance(owner,code,now);
    if(!b?.enabled||data.plan!==code||data.resetAt!==b.resetAt||data.version!==b.supplementVersion||
       data.base!==b.cap-b.supplement||data.base<=0)fail(409,'stale');
    const amount=limit(data.amount);
    limit(data.base+amount);
    run('INSERT OR REPLACE INTO token_supplements VALUES(?,?,?,?,?,?)',owner,code,b.period,b.resetAt,amount,b.supplementVersion+1);
    return {from:b.supplement,to:amount,plan:code,resetAt:b.resetAt};
  }
  function atomic(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const out=fn();db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}
  }
  // Estimate only what remains unknown before generation. Providers can
  // report more input than estimated. Record that debt instead of clipping it.
  function hold(id,owner,policy,maxOut,estimate,now=Date.now()){
    if(!live){guardLegacy(db,policy);return maxOut}
    return atomic(()=>{
      // Atomically replace this attempt's startup headroom with the usual
      // signed per-call hold. On failure ROLLBACK keeps the startup hold.
      if(policy.channel==='agent'&&id.includes('/')&&one("SELECT 1 FROM sqlite_schema WHERE name='lane_holds'"))
        run("DELETE FROM lane_holds WHERE owner=? AND job=?",owner,id.split('/')[0]);
      const b=balance(owner,policy.plan,now);
      if(!b)tokenError();
      const prompt=inputReservation(estimate);
      let output=b.enabled?Math.min(maxOut,b.remaining-prompt):maxOut;
      if(output<1)throw Object.assign(Error('token_cap'),{status:429,code:'token_cap',input:prompt,remaining:b.remaining});
      output=reserveProvider(db,id,policy,prompt,output,now);
      run("INSERT INTO token_calls VALUES(?,?,?,?,?,?,?,NULL,'held')",id,owner,policy.plan,policy.channel,now,Number(b.enabled),prompt+output);
      return output;
    });
  }
  function settle(id,owner,usage,record){
    if(!live)return record();
    return atomic(()=>{
      const row=one("SELECT reserved FROM token_calls WHERE id=? AND owner=? AND status='held'",id,owner);
      if(!row)return false;
      const input=usage?.prompt_tokens??usage?.input_tokens,output=usage?.completion_tokens??usage?.output_tokens;
      const exact=valid(input)&&valid(output)&&input+output>0;
      const total=valid(usage?.total_tokens)&&usage.total_tokens>0?usage.total_tokens:exact?input+output:null;
      const estimate=valid(usage?.estimated_tokens)&&usage.estimated_tokens>0?usage.estimated_tokens:0;
      run("UPDATE token_calls SET charged=?,status=?,billable=CASE WHEN ? THEN billable ELSE 0 END WHERE id=? AND owner=?",
        total??estimate,total?'actual':'estimated',Number(total!==null),id,owner);
      settleProvider(db,id,usage);
      record();return true;
    });
  }
  // Explicit non-dispatch only. A timeout is not evidence of non-execution.
  function cancel(id,owner){
    // Rejection releases the member's balance. A provider-side debit is
    // unverifiable, so a free-only pool must retain its reservation.
    db.exec('SAVEPOINT cancel_call');
    try{
      if(run("DELETE FROM token_calls WHERE id=? AND owner=? AND status='held'",id,owner).changes)
        settleProvider(db,id,null);
      db.exec('RELEASE cancel_call');
    }catch(error){db.exec('ROLLBACK TO cancel_call; RELEASE cancel_call');throw error}
  }
  function sweep(now=Date.now()){
    // Unconfirmed calls stay visible to the operator without billing the member.
    atomic(()=>{
      sweepProviders(db,now);
      run("UPDATE token_calls SET charged=0,billable=0,status='estimated' WHERE status='held' AND created<?",now-600000);
    });
  }
  function history(owner,days,now=Date.now()){
    if(![7,30].includes(days))fail(400,'invalid');
    const end=(Math.floor(now/86400000)+1)*86400000;
    const daily=db.prepare(`SELECT date(created/1000,'unixepoch') AS date,
      sum(CASE WHEN billable=1 AND status='actual' THEN charged ELSE 0 END) AS tokens,
      sum(CASE WHEN billable=1 AND status='actual' AND channel='agent' THEN charged ELSE 0 END) AS agent,
      sum(CASE WHEN billable=1 AND status='held' THEN reserved ELSE 0 END) AS held,
      count(*) FILTER(WHERE status='estimated') AS missing
      FROM token_calls WHERE owner=? AND created>=? AND created<?
      AND (billable=1 OR status='estimated') GROUP BY date ORDER BY date DESC`).all(owner,end-days*86400000,end);
    const totals={tokens:0,agent:0,chat:0,held:0,missing:0};
    for(const row of daily){
      row.chat=row.tokens-row.agent;
      for(const key of Object.keys(totals))totals[key]+=row[key];
    }
    return {days,daily,totals};
  }
  function receipt(owner,work){
    if(!live)return {};
    const row=one(`SELECT sum(charged) tokens,max(status='estimated') estimated FROM token_calls
      WHERE owner=? AND billable=1 AND (id=? OR (id>=? AND id<?))`,owner,work,work+'/',work+'0');
    return row.tokens!=null?{tokenUsage:row}:{};
  }
  // Store only the failed reservation's numbers. No prompts, provider names
  // or charges. A pause from an older build still has a valid generic message.
  function notePause(job,owner,at,error){
    run('INSERT OR REPLACE INTO token_pauses VALUES(?,?,?)',job,owner,at);
    if(valid(error.input)&&Number.isSafeInteger(error.remaining)&&error.remaining>=0)
      run('INSERT OR REPLACE INTO token_pause_details VALUES(?,?,?,?)',job,at,error.input,error.remaining);
  }
  function pauseInfo(owner,job,at){
    const row=one(`SELECT d.input,d.remaining FROM token_pauses p
      LEFT JOIN token_pause_details d ON d.job=p.job AND d.at=p.at
      WHERE p.job=? AND p.owner=? AND p.at=?`,job,owner,at);
    return row?{tokenPaused:true,...(row.input!=null?{pauseEstimate:{input:row.input,remaining:row.remaining}}:{})}:{};
  }
  return {config,savePlan,override,supplement,balance,hold,settle,cancel,sweep,live,receipt,history,notePause,pauseInfo};
}
