import {createHash} from 'node:crypto';
import {kinds} from './task-routing.mjs';

export function performanceSchema(db){
  db.exec(`CREATE TABLE IF NOT EXISTS model_observations(
    work TEXT PRIMARY KEY,at INTEGER NOT NULL,job TEXT,attempt INTEGER,channel TEXT,kind TEXT,model TEXT,
    rejected INTEGER,firstMs INTEGER,tps REAL,fallbacks INTEGER,saved INTEGER,
    proposed INTEGER,confirmed INTEGER,failed INTEGER,final INTEGER);
    CREATE INDEX IF NOT EXISTS model_recent ON model_observations(at);
    CREATE INDEX IF NOT EXISTS model_by_job ON model_observations(job,attempt,at)`);
}
const count=(v,max=10000000)=>Number.isSafeInteger(v)&&v>=0&&v<=max?v:null;
export function backend(t){
  if(typeof t?.provider!=='string'||!/^[a-z0-9][a-z0-9._-]{0,62}$/i.test(t.provider)||
     typeof t.model!=='string'||!/^[a-z0-9][a-z0-9._:+/-]{0,159}$/i.test(t.model)||
     /^(?:chat|agent|lord-ir-[a-z]+)$/i.test(t.model))return;
  // The provider alias and resolved backend are separate OmniRoute headers.
  // A backend id may itself contain a namespace (e.g. publisher/model).
  return t.provider+'/'+t.model;
}
export function observeModel(db,work,t,{channel,kind,job=null,attempt=null,child=false,rejected=false,truncated=false}={}){
  try{
    const model=backend(t);
    if(!model||!['chat','agent','review','vision'].includes(channel)||!kinds.includes(kind))return;
    const at=Date.now();
    const duration=t.completeMs-t.firstMs;
    const output=!rejected&&db.prepare('SELECT output FROM ai_ledger WHERE work=?').get(work)?.output;
    const rate=t.tps??(t.streamed&&duration>=100&&output>0?output*1000/duration:null);
    const proposed=count(t.toolCount,4)||0;
    const final=!child&&!rejected&&!truncated&&!proposed&&!t.invalidTool&&channel!=='review';
    const change=db.prepare('INSERT OR IGNORE INTO model_observations VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(work,at,job,attempt,channel,kind,model,Number(rejected||truncated),
        t.streamed?count(t.firstMs,180000):null,Number.isFinite(rate)&&rate>0&&rate<100000?rate:null,
        count(t.fallbacks,100)??0,count(t.contextSaved)??0,proposed,0,t.invalidTool?1:0,Number(final));
    if(change.changes&&change.lastInsertRowid%128===0)db.prepare('DELETE FROM model_observations WHERE at<?').run(at-14*86400000);
    if(!change.changes||child||!job||!attempt||!Array.isArray(t.toolResults)||!t.toolResults.length||
       t.toolResults.length>4||!t.toolResults.every(x=>typeof x==='boolean'))return;
    // Only attribute a full set of explicit receipts to the immediately
    // preceding call in the same sequential attempt. Never infer from HTTP 200.
    db.prepare(`UPDATE model_observations SET confirmed=?,failed=?
      WHERE rowid=(SELECT rowid FROM model_observations WHERE job=? AND attempt=? AND work<>?
        ORDER BY at DESC,rowid DESC LIMIT 1) AND proposed=? AND confirmed=0 AND failed=0`)
      .run(t.toolResults.filter(Boolean).length,t.toolResults.filter(x=>!x).length,job,attempt,work,t.toolResults.length);
  }catch{} // Never disturb quota settlement.
}
function median(xs){
  return xs.length?xs.sort((a,b)=>a-b)[Math.floor((xs.length-1)/2)]:null;
}
export function performanceReport(db,now=Date.now()){
  const groups=new Map(),finalized=new Set();
  const rows=db.prepare(`SELECT m.*,j.state,v.report,l.input+l.output tokens,l.owner,
      coalesce((l.cost+coalesce(p.residual,0)/10000.0)/1e6,t.nanoUSD/1e9) usd
    FROM model_observations m LEFT JOIN ai_ledger l USING(work)
    LEFT JOIN ai_price_proof p USING(work) LEFT JOIN relay_timings t USING(work)
    LEFT JOIN agent_jobs j ON j.id=m.job AND j.owner=l.owner
    LEFT JOIN agent_verification v ON v.job=j.id
    WHERE m.at>=? ORDER BY m.at DESC,m.rowid DESC LIMIT 20000`);
  const price=db.prepare(`SELECT CASE WHEN count(*)=count(coalesce(l.cost,t.nanoUSD))
    THEN sum(coalesce((l.cost+coalesce(p.residual,0)/10000.0)/1e6,t.nanoUSD/1e9)) END usd
    FROM ai_ledger l LEFT JOIN ai_price_proof p USING(work) LEFT JOIN relay_timings t USING(work)
    WHERE l.owner=? AND l.work>=? AND l.work<?`);
  for(const r of rows.iterate(now-14*86400000)){
    const key=JSON.stringify([r.model,r.kind,r.channel]);
    if(!groups.has(key))groups.set(key,{model:r.model,kind:r.kind,channel:r.channel,calls:0,first:[],speed:[],
      completed:0,tasks:0,checked:0,accurate:0,failures:0,fallbacks:0,ok:0,bad:0,tokens:0,metered:0,saved:0,prices:[],owners:new Set()});
    const g=groups.get(key);
    g.calls++;g.failures+=r.rejected;g.fallbacks+=r.fallbacks;g.ok+=r.confirmed;g.bad+=r.failed;
    g.saved+=r.saved;
    if(r.tokens!=null){g.tokens+=r.tokens;g.metered++}
    if(r.firstMs!=null)g.first.push(r.firstMs);
    if(r.tps!=null)g.speed.push(r.tps);
    if(r.rejected){if(!r.job)g.tasks++;continue}
    if(!r.final||r.job&&finalized.has(r.job))continue;
    if(r.job)finalized.add(r.job);
    const audit=r.report?JSON.parse(r.report):null;
    // Do not penalize an outage, pause, rejected approval or exhausted balance.
    if(r.job&&r.state!=='complete'&&audit?.reason!=='mismatch')continue;
    g.tasks++;if(r.owner)g.owners.add(r.owner);
    if(audit?.checks?.length&&(audit.passed||audit.reason==='mismatch')){
      g.checked++;
      if(audit.passed&&!audit.repaired)g.accurate++;
    }
    if(!r.job||r.state==='complete'){
      g.completed++;
      const cost=r.job?price.get(r.owner,r.job+'/',r.job+'0').usd:r.usd;
      if(cost!=null)g.prices.push(cost);
    }else g.failures++;
  }
  return [...groups.values()].map(({prices,first,speed,owners,...g})=>{
    const quality=g.checked>=5?g.accurate/g.checked:1;
    const reliability=g.ok+g.bad>=5?g.ok/(g.ok+g.bad):1;
    const score=Math.min(quality,reliability,g.tasks>=5?g.completed/g.tasks:1,
      g.calls>=5?1-g.failures/g.calls:1);
    // Require several outcomes. Limit influence of any single account.
    const penalty=score<.8?Math.min(owners.size>=2?25:8,Math.round(35*(.9-score))):0;
    return {...g,penalty,firstMs:median(first),tps:median(speed),priced:prices.length,
      cost:prices.length?prices.reduce((a,b)=>a+b,0)/prices.length:null};
  });
}
export function signals(rows){
  // These are the same projections as operator-pools. A Chat coding
  // request and an Agent coding request both use the coding pool.
  const scores=new Map();
  for(const x of rows){
    if(!x.penalty||x.channel==='vision')continue;
    const kind=x.channel==='agent'&&['simple','summary'].includes(x.kind)?'light':x.kind;
    const tag=createHash('sha256').update(x.model.toLowerCase()).digest('hex');
    const key=tag+kind;
    if((scores.get(key)?.[2]??0)<x.penalty)scores.set(key,[tag,kind,x.penalty]);
  }
  return [...scores.values()].slice(0,256);
}
