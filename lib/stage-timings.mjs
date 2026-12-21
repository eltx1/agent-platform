// No message bodies, URLs, handles or request identifiers in this table.
export function stageTimings(db){
  db.exec(`CREATE TABLE IF NOT EXISTS operation_times(
    id INTEGER PRIMARY KEY, stage TEXT NOT NULL, created INTEGER NOT NULL, ms INTEGER NOT NULL, ok INTEGER NOT NULL);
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
      record(x.channel==='agent'?'relay.agent':'relay.chat',x.ms);
    for(const x of rows(`SELECT e.created started,
        (SELECT created FROM agent_events p WHERE p.job=e.job AND p.seq<e.seq AND p.state='queued' ORDER BY p.seq DESC LIMIT 1) queued,
        (SELECT created FROM agent_events p WHERE p.job=e.job AND p.seq>e.seq ORDER BY p.seq LIMIT 1) ended,
        (SELECT created FROM agent_activity a WHERE a.job=e.job AND a.created>=e.created AND a.kind IN ('agent-request','page-analysis') ORDER BY a.seq LIMIT 1) admitted
        FROM agent_events e WHERE e.created>=? AND e.created<? AND e.state='running'`)){
      if(x.queued!=null)record('agent.queue',x.started-x.queued);
      if(x.admitted!=null&&(x.ended==null||x.admitted<=x.ended))record('agent.start',x.admitted-x.started);
      if(x.ended!=null)record('agent.attempt',x.ended-x.started);
    }
    return [...aggregate].map(([stage,{values,failed}])=>{
      values.sort((a,b)=>a-b);
      const pick=p=>values[Math.ceil(values.length*p)-1]??null;
      return {stage,count:values.length,failed,median:pick(.5),p95:pick(.95)};
    });
  }
  return {measure,report};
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
