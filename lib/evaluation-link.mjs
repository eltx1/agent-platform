import {createHash,createHmac,timingSafeEqual,randomUUID} from 'node:crypto';
const sign=(secret,side,payload)=>createHmac('sha256',secret).update('lord-eval-v1/'+side+'/'+JSON.stringify(payload)).digest('hex');
const labKinds=['arabic','egyptian','reasoning','sites','tabs','invoice','coding','json','tools','sequence','delegate','recovery'];
const idOk=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const integer=(n,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const optional=(n,max)=>n===null||integer(n,max);
const invalid=(code='invalid',status=400)=>{throw Object.assign(Error(code),{code,status})};
function readRun(r){
  if(!r||!idOk(r.id)||!['running','queued','done','stopped'].includes(r.state)||![2,3].includes(r.rounds)
    ||!['pending','agent','chat','backup','exclude','insufficient'].includes(r.verdict))return;
  const out={id:r.id,state:r.state,automatic:r.automatic===true,verdict:r.verdict,rounds:r.rounds,
    chatOk:r.chatOk===true,agentOk:r.agentOk===true,byKind:{}};
  for(const k of ['updated','started','tested','graded','ms','calls','input','output','metered','nanoUSD','priced']){
    if(!integer(r[k]))return;
    out[k]=r[k];
  }
  if(out.tested>labKinds.length*r.rounds||out.graded>out.tested||out.priced>out.calls||out.metered>out.calls)return;
  for(const k of ['score','chat','agent','baseline']){
    if(!optional(r[k],100))return;
    out[k]=r[k];
  }
  out.change=out.score!=null&&out.baseline!=null?out.score-out.baseline:null;
  for(const kind of labKinds){
    const data=r.byKind?.[kind];
    if(!Array.isArray(data)||data.length!==8) return;
    const [score,n,miss,ms,cost,priced,calls,error]=data;
    if(!optional(score,100)||!integer(n,r.rounds)||!integer(miss,r.rounds-n)||!optional(ms,300000)
      ||!integer(cost)||!integer(calls,12)||!integer(priced,calls)||error!==null&&!(typeof error==='string'&&
      /^(?:http-\d{3}|unverified|identity|not-provisioned|removed|stopped|transport|timeout|interrupted)$/.test(error)))return;
    out.byKind[kind]=[score,n,miss,ms,cost,priced,calls,error];
  }
  return out;
}
// The signed router never uploads account pins, free-form responses, URLs,
// prompts or provider credentials. Still reconstruct the public admin schema.
export function readLab(raw,at){
  if(raw?.version!==1||!Array.isArray(raw.candidates)||!integer(raw.total)||!integer(raw.remaining,450))return;
  const lab={version:1,at,remaining:raw.remaining,total:raw.total,guard:raw.guard===true,armed:raw.armed===true,staging:raw.staging===true,
    exceptions:['simple','reasoning','coding','browser','document','json','review','summary','light']
      .filter(k=>Array.isArray(raw.exceptions)&&raw.exceptions.includes(k)),candidates:[]};
  for(const row of raw.candidates.slice(0,96)){
    if(!digest(row?.target)||typeof row.model!=='string'||!/^[a-z0-9][a-z0-9._:+/-]{0,222}$/i.test(row.model))continue;
    const copy={target:row.target,model:row.model,staged:row.staged===true,chat:row.chat===true,agent:row.agent===true};
    if(row.run){
      copy.run=readRun(row.run);
      if(!copy.run)continue;
    }
    const p=row.permit;
    if(p&&integer(p.until)&&integer(p.chat,1)&&integer(p.agent,1))copy.permit={chat:p.chat,agent:p.agent,until:p.until};
    lab.candidates.push(copy);
  }
  return lab;
}
const activeRun=r=>['queued','running'].includes(r?.state);
// Unmetered evaluation probes must not consume direct free-tier pools.
const routeHash=name=>createHash('sha256').update(name.toLowerCase()).digest('hex');
function protectedModels(db){
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='free_routes' AND type='table'").get())return new Set();
  const rows=db.prepare('SELECT route FROM free_routes LIMIT 4097').all();
  return rows.length>4096?null:new Set(rows.map(r=>routeHash(r.route)));
}
function labCommands(db,now=Date.now()){
  return db.prepare('SELECT target,action,id,rounds FROM benchmark_requests WHERE created>=? ORDER BY created LIMIT 16').all(now-1800000);
}
function acknowledge(db,lab,at){
  db.prepare('DELETE FROM benchmark_requests WHERE created<?').run(at-1800000);
  if(!lab)return;
  const remove=db.prepare('DELETE FROM benchmark_requests WHERE target=? AND id=? AND action=?');
  for(const {target,run} of lab.candidates){
    if(!run)continue;
    remove.run(target,run.id,'start');
    if(!activeRun(run))remove.run(target,run.id,'stop');
  }
}
export function evaluationLink(db,secret,scores=()=>[],ingest=()=>{}){
  db.exec('CREATE TABLE IF NOT EXISTS evaluation_status(id INTEGER PRIMARY KEY,at INTEGER,report TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS benchmark_requests(target TEXT PRIMARY KEY,action TEXT,id TEXT,rounds INTEGER,created INTEGER)');
  db.exec('CREATE TABLE IF NOT EXISTS benchmark_prefs(id INTEGER PRIMARY KEY,armed INTEGER NOT NULL)');
  const armLab=()=>!!db.prepare('SELECT armed FROM benchmark_prefs WHERE id=1').get()?.armed;
  function accept({request,mac}){
    const {nonce,at,report}=request??{};
    if(!secret||!Number.isSafeInteger(at)||Math.abs(Date.now()-at)>60000||typeof nonce!=='string'||!/^[a-f0-9-]{36}$/.test(nonce)||
       typeof mac!=='string'||!/^[a-f0-9]{64}$/.test(mac)||!timingSafeEqual(Buffer.from(mac),Buffer.from(sign(secret,'request',request))))return;
    if(report){
      const fields=['chat','agent','remaining','connected','removedChat','removedAgent','removedAccounts'];
      if(!fields.every(k=>Number.isSafeInteger(report[k])&&report[k]>=0))return;
      const benchmarks=[];
      for(const row of Array.isArray(report.benchmarks)?report.benchmarks.slice(0,96):[]){
        if(typeof row?.model!=='string'||!/^[a-z0-9][a-z0-9._:+/-]{0,222}$/i.test(row.model))continue;
        const grades={},retries={};
        for(const task of ['simple','reasoning','coding','browser','document','json','review','summary','light']){
          const g=row.grades?.[task];
          if(!Array.isArray(g)||g.length!==3||!Number.isInteger(g[1])||g[1]<0||g[1]>3||
              !(g[1]===0?g[0]===null:Number.isInteger(g[0])&&g[0]>=0&&g[0]<=100)||![0,1].includes(g[2]))continue;
          const reason=row.retries?.[task];
          if(typeof reason==='string'&&/^(?:http-\d{3}|timeout|transport|identity|not-provisioned|unverified)$/.test(reason))retries[task]=reason;
          grades[task]=g;
        }
        benchmarks.push({model:row.model,...(Object.keys(retries).length?{retries}:{}),agent:row.agent===true,chat:row.chat===true,grades});
      }
      const facts={};
      for(const k of ['logged','identified','history','usage']){
        const n=report.evidence?.facts?.[k];
        if(Number.isInteger(n)&&n>=0&&n<=1024)facts[k]=n;
      }
      if(report.evidence)try{ingest(report.evidence,benchmarks)}catch{}
      const lab=readLab(report.lab,at);
      const changed=db.prepare('INSERT INTO evaluation_status VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at,report=excluded.report WHERE excluded.at>evaluation_status.at')
        .run(at,JSON.stringify({...Object.fromEntries(fields.map(k=>[k,report[k]])),benchmarks,...(lab?{lab}:{}),...(Object.keys(facts).length?{facts}:{})})).changes;
      if(changed)acknowledge(db,lab,at);
    }
    let feedback=[];
    if(report)try{feedback=scores()}catch{}
    const reply={nonce,feedback};
    if(report?.lab?.version===1){
      reply.lab=labCommands(db);reply.armLab=armLab();
      const stored=protectedModels(db);
      if(stored)reply.protected=[...stored];
    }
    return {reply,mac:sign(secret,'reply',reply)};
  }
  function status(){
    const row=db.prepare('SELECT at,report FROM evaluation_status WHERE id=1').get();
    if(!row)return null;
    const value={at:row.at,...JSON.parse(row.report)};
    if(value.lab){
      value.lab.requested=armLab();
      const blocked=protectedModels(db);
      for(const row of value.lab.candidates)row.protected=!blocked||blocked.has(routeHash(row.model));
      for(const cmd of labCommands(db)){
        const entry=value.lab.candidates.find(x=>x.target===cmd.target);
        if(entry)entry.pending=cmd.action;
      }
    }
    return value;
  }
  // This endpoint is mounted behind the same product.admin check as the
  // other operator controls. Only signed inventory digests cross the bridge.
  function command(user,data){
    if(!secret)invalid('offline',503);
    if(!user?.id)invalid('forbidden',403);
    if(data?.action==='arm'||data?.action==='pause'){
      if(Object.keys(data).some(k=>!['action','acknowledged'].includes(k))||data.acknowledged!==true)invalid();
      const lab=status()?.lab;
      const armed=data.action==='arm',now=Date.now();
      if(armed&&(!lab?.staging||now-lab.at>600000))invalid('offline',503);
      db.exec('BEGIN IMMEDIATE');
      try{
        db.prepare('INSERT OR REPLACE INTO benchmark_prefs VALUES(1,?)').run(+armed);
        db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)').run(user.id,'benchmark-'+data.action,'lord-lab',now);
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e}
      return {lab:status()?.lab??null};
    }
    if(!data||typeof data!=='object'||!['start','stop','status'].includes(data.action)
       ||Object.keys(data).some(k=>!['action','target','rounds','seen','acknowledged'].includes(k)))invalid();
    if(data.action==='status')return {lab:status()?.lab??null};
    const {action,target,rounds,seen}=data;
    if(!digest(target)||!(seen===null||idOk(seen))||![2,3].includes(rounds))invalid();
    if(action==='start'&&data.acknowledged!==true)invalid();
    db.exec('BEGIN IMMEDIATE');
    try{
      const now=Date.now(),lab=status()?.lab;
      if(!lab||now-lab.at>600000)invalid('offline',503);
      const row=lab.candidates.find(r=>r.target===target);
      if(!row||seen!==(row.run?.id??null))invalid('stale',409);
      if(action==='start'&&row.protected)invalid('forbidden',403);
      const pending=labCommands(db,now);
      if(pending.some(p=>p.target===target))invalid('stale',409);
      if(pending.length>=16)invalid('too_many',429);
      if(action==='start'?activeRun(row.run):!activeRun(row.run))invalid('stale',409);
      const id=action==='start'?randomUUID():row.run.id;
      db.prepare('INSERT OR REPLACE INTO benchmark_requests(target,action,id,rounds,created) VALUES(?,?,?,?,?)')
        .run(target,action,id,action==='start'?rounds:row.run.rounds,now);
      db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)')
        .run(user.id,'benchmark-'+action,id,now);
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e}
    return {lab:status().lab};
  }
  return {accept,status,command};
}
