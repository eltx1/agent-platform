const relayFields=['queueMs','policyMs','headerMs','firstMs','completeMs','toolBytes'];
const bootFields=['retire_ms','scope_change_ms','admission_ms','launch_ms','preflight_ms','volumes_ms','network_ms','container_ms','verify_ms','gateway_ms','total_ms'];
const bounded=(n,max=180000)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const release=v=>typeof v==='string'&&/^v?\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v);

// Called for an owned, completed job. The public activity timeline is
// truncated and can lose the first admission of a long or multi-step run.
export function completedTiming(db,owner,job,{sent,returned}){
  const timing={admitted:null};
  if(sent==null||returned==null||returned<sent)return timing;
  try{
    const admissions=db.prepare(`SELECT a.created FROM agent_activity a
      JOIN agent_jobs j ON j.id=a.job AND j.owner=?
      WHERE a.job=? AND a.kind IN ('agent-request','page-analysis')
      AND a.created BETWEEN ? AND ? ORDER BY a.seq LIMIT 2`).all(owner,job,sent,returned);
    timing.admitted=admissions[0]?.created??null;
    // Only attribute a single settled call. A second request, a missing
    // receipt or a post-run verification call cannot stand in for the first.
    if(admissions.length!==1)return timing;
    const calls=db.prepare(`SELECT t.created,t.status,r.firstMs,r.completeMs FROM token_calls t
      LEFT JOIN ai_ledger l ON l.work=t.id AND l.owner=t.owner AND l.channel=t.channel
        AND l.created BETWEEN t.created AND ?
      LEFT JOIN relay_timings r ON r.work=l.work
      WHERE t.owner=? AND t.channel='agent' AND t.id>=? AND t.id<?
        AND t.created BETWEEN ? AND ? LIMIT 2`).all(returned,owner,job+'/',job+'0',sent,returned);
    if(calls.length===1&&calls[0].status==='actual'&&calls[0].created>=timing.admitted){
      const {firstMs,completeMs}=calls[0];
      if(bounded(completeMs)&&completeMs<=returned-timing.admitted)
        timing.relay={completeMs,...(bounded(firstMs,completeMs)?{firstMs}:{})};
    }
  }catch{/* Older stores can lack activity or signed relay telemetry. */}
  return timing;
}

// Exact nearest ranks, keeping only frequencies of distinct, bounded readings.
function distribution(fields){
  const bins=fields.map(field=>({field,n:0,values:new Map()}));
  function add(row){
    for(const bin of bins){
      const value=row[bin.field];
      if(!bounded(value,bin.field==='toolBytes'?524288:180000))continue;
      bin.values.set(value,(bin.values.get(value)??0)+1);
      bin.n++;
    }
  }
  function metrics(){
    return Object.fromEntries(bins.map(({field,n,values})=>{
      let seen=0,median=null,p95=null;
      for(const value of [...values.keys()].sort((a,b)=>a-b)){
        seen+=values.get(value);
        if(seen>=Math.ceil(n*.5))median??=value;
        if(seen>=Math.ceil(n*.95)){p95=value;break}
      }
      return [field,{count:n,median,p95}];
    }));
  }
  return {add,metrics};
}
function bootReport(boots){
  if(!Array.isArray(boots))return null;
  const stats=distribution(bootFields);
  let ready=0,failed=0;
  for(const row of boots.slice(-64)){
    if(typeof row?.ready!=='boolean'||!bounded(row.total_ms))continue;
    if(!row.ready){failed++;continue}
    ready++;
    stats.add(Object.fromEntries(bootFields.filter(k=>bounded(row[k],row.total_ms)).map(k=>[k,row[k]])));
  }
  return ready+failed?{count:ready+failed,ready,failed,metrics:stats.metrics()}:null;
}

// No message bodies, URLs, handles or upstream identifiers. Only relay
// measurements carry an internal reference to an already settled ledger row.
export function stageTimings(db){
  db.exec(`CREATE TABLE IF NOT EXISTS operation_times(
    id INTEGER PRIMARY KEY, stage TEXT NOT NULL, created INTEGER NOT NULL, ms INTEGER NOT NULL, ok INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS relay_timings(
      work TEXT PRIMARY KEY REFERENCES ai_ledger(work) ON DELETE CASCADE,
      queueMs INTEGER NOT NULL, policyMs INTEGER NOT NULL, headerMs INTEGER NOT NULL,
      firstMs INTEGER, completeMs INTEGER NOT NULL, toolBytes INTEGER NOT NULL,
      combo INTEGER NOT NULL, version TEXT, nanoUSD INTEGER) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS operation_times_date ON operation_times(created);
    CREATE INDEX IF NOT EXISTS agent_transition_date ON agent_events(created)`);
  const log=db.prepare('INSERT INTO operation_times(stage,created,ms,ok) VALUES(?,?,?,?)');
  let nextClean=0;
  async function measure(stage,operation){
    if(!stage)return operation();
    const start=performance.now();
    let ok=false;
    try{
      const value=await operation();ok=value?.ready!==false;return value;
    }finally{
      try{
        const now=Date.now();
        log.run(stage,now,Math.round(performance.now()-start),Number(ok));
        if(now>nextClean){
          db.prepare('DELETE FROM operation_times WHERE created<?').run(now-30*86400000);
          nextClean=now+3600000;
        }
      }catch{/* Telemetry cannot change completion or trigger a retry. */}
    }
  }
  // Synchronous and best effort, called only after the signed result callback.
  // A missing sample must not block a model response or repeat a settlement.
  function relay(work,timing){
    try{
      if(!timing||typeof work!=='string')return;
      const {queueMs,policyMs,headerMs,firstMs,completeMs,toolBytes,combo,version,nanoUSD}=timing;
      if(!bounded(queueMs)||!bounded(policyMs)||!bounded(headerMs)||!bounded(completeMs)||
        headerMs>completeMs||!bounded(toolBytes,524288)||typeof combo!=='boolean'||
        firstMs!=null&&(!bounded(firstMs)||firstMs<headerMs||firstMs>completeMs))return;
      db.prepare(`INSERT INTO relay_timings(work,queueMs,policyMs,headerMs,firstMs,completeMs,toolBytes,combo,version,nanoUSD)
        SELECT work,?,?,?,?,?,?,?,?,? FROM ai_ledger WHERE work=? AND channel IN ('chat','agent','vision')
        ON CONFLICT(work) DO NOTHING`).run(queueMs,policyMs,headerMs,firstMs??null,completeMs,toolBytes,
          Number(combo),release(version)?version:null,bounded(nanoUSD,1e13)&&nanoUSD>0?nanoUSD:null,work);
    }catch{/* Settlement and job state are independent of telemetry. */}
  }
  function router(month){
    const start=Date.parse(month+'-01'),end=new Date(start);
    end.setUTCMonth(end.getUTCMonth()+1);
    const groups=new Map();
    try{
      const rows=db.prepare(`SELECT l.channel,t.queueMs,t.policyMs,t.headerMs,t.firstMs,t.completeMs,
        t.toolBytes,t.combo,t.version,t.nanoUSD FROM ai_ledger l JOIN relay_timings t ON t.work=l.work
        WHERE l.created>=? AND l.created<? AND l.channel IN ('chat','agent','vision')`).iterate(start,+end);
      for(const row of rows){
        if(!groups.has(row.channel))groups.set(row.channel,{count:0,combo:0,estimatedCalls:0,nanoUSD:0,
          versions:new Map(),stats:distribution(relayFields)});
        const g=groups.get(row.channel);
        g.stats.add(row);
        g.count++;
        if(row.combo===1)g.combo++;
        if(release(row.version))g.versions.set(row.version,(g.versions.get(row.version)??0)+1);
        if(bounded(row.nanoUSD,1e13)&&row.nanoUSD>0){g.estimatedCalls++;g.nanoUSD+=row.nanoUSD}
      }
    }catch{return []}
    return [...groups].map(([channel,{count,combo,versions,stats,estimatedCalls,nanoUSD}])=>({
      channel,count,combo,versions:[...versions].map(([version,count])=>({version,count})).sort((a,b)=>b.count-a.count),
      estimatedCalls,nanoUSD:estimatedCalls&&Number.isSafeInteger(nanoUSD)?nanoUSD:null,metrics:stats.metrics()
    }));
  }
  function report(month){
    const start=Date.parse(month+'-01'),end=new Date(start);
    end.setUTCMonth(end.getUTCMonth()+1);
    const aggregate=new Map();
    function record(stage,ms,ok=1){
      if(ms==null||ms<0)return;
      if(!aggregate.has(stage))aggregate.set(stage,{values:[],failed:0});
      const group=aggregate.get(stage);
      if(ok)group.values.push(ms);else group.failed++;
    }
    const rows=q=>db.prepare(q).iterate(start,+end);
    for(const x of rows('SELECT stage,ms,ok FROM operation_times WHERE created>=? AND created<?'))record(x.stage,x.ms,x.ok);
    for(const x of rows(`SELECT t.channel,l.created-t.created ms FROM token_calls t
      JOIN ai_ledger l ON t.id=l.work AND t.owner=l.owner WHERE t.created>=? AND t.created<? AND t.status='actual'`))
      record(x.channel==='agent'?'relay.agent':x.channel==='vision'?'relay.vision':'relay.chat',x.ms);
    for(const x of rows(`SELECT e.created started,
        (SELECT created FROM agent_events p WHERE p.job=e.job AND p.seq<e.seq AND p.state='queued' ORDER BY p.seq DESC LIMIT 1) queued,
        (SELECT created FROM agent_events p WHERE p.job=e.job AND p.seq>e.seq ORDER BY p.seq LIMIT 1) ended,
        (SELECT created FROM agent_activity a WHERE a.job=e.job AND a.created>=e.created AND a.kind IN ('agent-request','page-analysis') ORDER BY a.seq LIMIT 1) admitted
        FROM agent_events e WHERE e.created>=? AND e.created<? AND e.state='running'`)){
      if(x.queued!=null)record('agent.queue',x.started-x.queued);
      if(x.admitted!=null&&(x.ended==null||x.admitted<=x.ended))record('agent.start',x.admitted-x.started);
      if(x.ended!=null)record('agent.attempt',x.ended-x.started);
    }
    if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='agent_phases'").get()){
      for(const x of rows(`SELECT p.*,
        (SELECT max(e.created) FROM agent_events e WHERE e.job=p.job AND e.state='queued' AND e.created<=p.attempt) queued,
        (SELECT a.created FROM agent_activity a WHERE a.job=p.job AND a.created>=p.sent
          AND (p.returned IS NULL OR a.created<=p.returned) AND a.kind IN ('page-analysis','agent-request')
          ORDER BY a.seq LIMIT 1) admitted
        FROM agent_phases p WHERE p.attempt>=? AND p.attempt<?`)){
        if(x.sent!=null)record('agent.dispatch',x.sent-x.attempt);
        if(x.sent!=null&&x.admitted!=null)record('agent.beforeModel',x.admitted-x.sent);
        if(x.queued!=null&&x.admitted!=null)record('agent.execution',x.admitted-x.queued);
        if(x.returned!=null&&x.admitted!=null)record('agent.inference',x.returned-x.admitted);
        if(x.reviewed!=null&&x.returned!=null)record('agent.checks',x.reviewed-x.returned);
      }
    }
    return [...aggregate].map(([stage,{values,failed}])=>{
      values.sort((a,b)=>a-b);
      const pick=p=>values[Math.ceil(values.length*p)-1]??null;
      return {stage,count:values.length,failed,median:pick(.5),p95:pick(.95)};
    });
  }
  return {measure,report,relay,router,bootReport};
}
export function routeAudit(report){
  const enabled=report.rules.filter(r=>r.enabled);
  return [...new Set(enabled.map(r=>r.plan))].map(plan=>{
    const current=channel=>enabled.find(r=>r.plan===plan&&r.channel===channel)?.route??null;
    const chat=current('chat'),agent=current('agent');
    function audit(rows,field){
      const grouped=channel=>rows.filter(r=>r.channel===channel&&r.plan===plan&&r[field]>0);
      const a=grouped('chat'),b=grouped('agent');
      const count=list=>list.reduce((n,r)=>n+r[field],0);
      const names=new Set(a.map(x=>x.route));
      const known=[...a,...b].every(x=>x.route);
      return {distinct:a.length&&b.length&&known?!b.some(x=>names.has(x.route)):null,
        chat:count(a),agent:count(b),
        different:chat&&agent&&known?count(a.filter(x=>x.route!==chat))+count(b.filter(x=>x.route!==agent)):null};
    }
    return {plan,chat,agent,configured:chat&&agent?chat!==agent:null,
      observed:audit(report.usage,'calls').distinct,
      hour:audit(report.recentRoutes??[],'hourCalls'),day:audit(report.recentRoutes??[],'calls')};
  });
}
export function receiptSeparation(db,owner){
  const read=channel=>db.prepare('SELECT route FROM ai_ledger WHERE owner=? AND channel=? ORDER BY created DESC LIMIT 1').get(owner,channel)?.route;
  const a=read('chat'),b=read('agent');
  return a&&b?a!==b:null;
}
