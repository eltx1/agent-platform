import {priceSchema,priceEvidenceSQL,rememberIdentity,syncTariffs,targetList} from './price-evidence.mjs';
import {createHash,createHmac} from 'node:crypto';
import {recordHealth,qualitySettings,qualityLimits} from './quality-policy.mjs';
import {kinds} from './task-routing.mjs';

export function performanceSchema(db){
  priceSchema(db);
  db.exec(`CREATE TABLE IF NOT EXISTS quality_delivery(work TEXT PRIMARY KEY,model TEXT COLLATE NOCASE,at INTEGER,incident INTEGER);
    CREATE INDEX IF NOT EXISTS delivery_by_model ON quality_delivery(model,at);
    CREATE INDEX IF NOT EXISTS delivery_recent ON quality_delivery(at);
    CREATE TABLE IF NOT EXISTS model_observations(
    work TEXT PRIMARY KEY,at INTEGER NOT NULL,job TEXT,attempt INTEGER,channel TEXT,kind TEXT,model TEXT,
    rejected INTEGER,firstMs INTEGER,tps REAL,fallbacks INTEGER,saved INTEGER,
    proposed INTEGER,confirmed INTEGER,failed INTEGER,final INTEGER);
    CREATE INDEX IF NOT EXISTS model_recent ON model_observations(at);
    CREATE INDEX IF NOT EXISTS model_by_job ON model_observations(job,attempt,at);
    CREATE TABLE IF NOT EXISTS model_sources(
      work TEXT PRIMARY KEY REFERENCES model_observations(work) ON DELETE CASCADE,tag TEXT,origin TEXT,quote INTEGER)`);
}
const count=(v,max=10000000)=>Number.isSafeInteger(v)&&v>=0&&v<=max?v:null;
export function backend(t){
  if(typeof t?.provider!=='string'||!/^[a-z0-9][a-z0-9._-]{0,62}$/i.test(t.provider)||
     typeof t.model!=='string'||!/^(?:@cf\/)?[a-z0-9][a-z0-9._:+/-]{0,159}$/i.test(t.model)||
     /^(?:chat|agent|lord-ir-[a-z]+)$/i.test(t.model))return;
  // The provider alias and resolved backend are separate OmniRoute headers.
  // A backend id may itself contain a namespace (e.g. publisher/model).
  return t.provider+'/'+t.model;
}
export function observeModel(db,work,t,{channel,kind,job=null,attempt=null,child=false,rejected=false,truncated=false,tag=null}={}){
  try{
    t??={};
    const model=backend(t)??null;
    if(!['chat','agent','review','vision'].includes(channel)||!kinds.includes(kind))return;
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
    if(change.changes){
      db.prepare('INSERT OR IGNORE INTO model_sources VALUES(?,?,?,?)')
        .run(work,tag,model?'headers':'pending',!rejected&&count(t.nanoUSD,1e13)||null);
    }
    if(change.changes&&model&&db.prepare("SELECT 1 FROM sqlite_schema WHERE name='quality_breakers'").get()){
      // Require a scoped, signed upstream status. Input, safety, rate, billing and
      // ambiguous transport failures cannot disable a healthy model.
      const incident=rejected&&!truncated&&[401,404,500,502,503,504].includes(t.upstreamStatus);
      db.prepare('INSERT OR IGNORE INTO quality_delivery VALUES(?,?,?,?)').run(work,model,at,Number(incident));
      recordHealth(db,model,incident,at);
      if(change.lastInsertRowid%128===0)db.prepare('DELETE FROM quality_delivery WHERE at<?').run(at-86400000);
    }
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
  const {minSamples,scoreFloor,penaltyLimit,singleLimit}=db.prepare("SELECT 1 FROM sqlite_schema WHERE name='quality_settings'").get()?
    qualitySettings(db).health:Object.fromEntries(Object.entries(qualityLimits.health).map(([key,r])=>[key,r.initial]));
  const {joins,cost,residual,quote,tariff}=priceEvidenceSQL(db);
  const amount=`coalesce((${cost}+coalesce(${residual},0)/10000.0)/1e6,(${quote})/1e9,(${tariff})/1e6)`;
  const rows=db.prepare(`SELECT m.*,s.origin,j.state,v.report,l.input+l.output tokens,l.owner,
      ${amount} usd,${cost} cost,(${quote}) quote
    FROM model_observations m LEFT JOIN ai_ledger l USING(work)
    LEFT JOIN ai_price_proof p USING(work) LEFT JOIN model_sources s USING(work) ${joins}
    LEFT JOIN agent_jobs j ON j.id=m.job AND j.owner=l.owner
    LEFT JOIN agent_verification v ON v.job=j.id
    WHERE m.at>=? ORDER BY m.at DESC,m.rowid DESC LIMIT 20000`);
  const price=db.prepare(`SELECT CASE WHEN count(*)=count(${amount})
      THEN sum(${amount}) END usd
    FROM ai_ledger l LEFT JOIN ai_price_proof p USING(work) ${joins}
    WHERE l.owner=? AND l.work>=? AND l.work<?`);
  for(const r of rows.iterate(now-14*86400000)){
    if(!r.model){
      if(r.final&&r.job)finalized.add(r.job);
      continue;
    }
    const key=JSON.stringify([r.model,r.kind,r.channel]);
    if(!groups.has(key))groups.set(key,{model:r.model,kind:r.kind,channel:r.channel,calls:0,provisional:0,first:[],speed:[],
      callUSD:null,quotedCalls:0,tariffCalls:0,pricedCalls:0,
      completed:0,tasks:0,checked:0,accurate:0,failures:0,fallbacks:0,ok:0,bad:0,pages:0,tokens:0,metered:0,saved:0,prices:[],owners:new Set()});
    const g=groups.get(key);
    if(r.origin==='counters')g.provisional++;
    g.calls++;g.failures+=r.rejected;g.fallbacks+=r.fallbacks;g.ok+=r.confirmed;g.bad+=r.failed;
    // Call-level amounts belong to the executor. The completed-job metric
    // below includes reviewers and assistants and must never be summed here.
    if(r.usd!=null){
      g.callUSD=(g.callUSD??0)+r.usd;
      if(r.cost!=null)g.pricedCalls++;
      else if(r.quote!=null)g.quotedCalls++;
      else g.tariffCalls++;
    }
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
    if(r.kind==='browser'&&audit?.evidence?.browser===true)g.pages++;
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
    const quality=g.checked>=minSamples?g.accurate/g.checked:1;
    const reliability=g.ok+g.bad>=minSamples?g.ok/(g.ok+g.bad):1;
    const score=Math.min(quality,reliability,g.tasks>=minSamples?g.completed/g.tasks:1,
      g.calls>=minSamples?1-g.failures/g.calls:1);
    // Require several outcomes. Limit influence of any single account.
    const penalty=!g.provisional&&score<scoreFloor/100?Math.min(owners.size>=2?penaltyLimit:singleLimit,Math.round(35*(scoreFloor/100+.1-score))):0;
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
// The model process already uses this private, salted session for affinity.
// Never send a user or thread identifier to the evaluator.
export function affinity(key,owner,scope,job,route,ticket){
  const id=createHmac('sha256',key).update(JSON.stringify(
    ['lord-route-v1',owner,scope?'chat':'agent',scope||job,route,ticket||''])).digest('hex');
  return createHash('sha256').update(id).digest('hex');
}
export function reconcileReceipts(db,evidence,roster,now=Date.now()){
  const targets=targetList(evidence?.targets);
  syncTariffs(db,targets,now);
  const valid=new Set(roster.map(x=>x.model));
  const records=(evidence?.records??[]).slice(0,150).filter(r=>Array.isArray(r)&&valid.has(r[1])&&
    Number.isSafeInteger(r[2])&&r[2]<=now+2000&&r[2]>=now-1800000&&count(r[3])&&count(r[4]));
  const pins=(evidence?.pins??[]).slice(0,48).filter(r=>Array.isArray(r)&&valid.has(r[2])&&
    typeof r[0]==='string'&&/^[a-f0-9]{64}$/.test(r[0])&&Number.isSafeInteger(r[3]));
  const rows=db.prepare(`SELECT l.work,l.created,l.input,l.output,l.route,m.model,r.tag,t.completeMs
    FROM ai_ledger l JOIN model_observations m ON m.work=l.work
    LEFT JOIN model_sources r ON l.work=r.work LEFT JOIN relay_timings t ON l.work=t.work
    WHERE l.created>=? ORDER BY l.created DESC LIMIT 1024`).all(now-1800000);
  const matches=(l,r)=>l.input===r[3]&&l.output===r[4]&&
    (r[0]===null?(l.completeMs>0&&count(r[9],180000)&&Math.abs(l.completeMs-r[9])<=400&&
      Math.abs(l.created-r[2])<=900):l.route===r[0])&&
    (Math.abs(l.created-r[2])<=2400||count(r[9],180000)&&Math.abs(l.created-r[2]-r[9])<=1200);
  const set=db.prepare(`UPDATE model_observations SET model=?,firstMs=coalesce(firstMs,?),
    tps=coalesce(tps,?),fallbacks=max(fallbacks,?) WHERE work=? AND (model IS NULL OR model=?)`);
  const store=db.prepare('UPDATE model_sources SET origin=?,quote=coalesce(quote,?) WHERE work=?');
  for(const l of rows){
    const all=records.filter(r=>matches(l,r));
    if(new Set(all.map(r=>r[1])).size>1||new Set(all.map(r=>r[10]).filter(Boolean)).size>1)continue;
    const candidates=all.some(r=>r[0])?all.filter(r=>r[0]):all;
    const session=new Set(pins.filter(r=>r[0]===l.tag&&r[1]===l.route&&
      r[3]>=l.created-(l.completeMs??0)-1800&&r[3]<=l.created+1200).map(r=>r[2]));
    if(session.size>1||candidates.length>1)continue;
    const r=candidates[0];
    if(r&&rows.filter(v=>matches(v,r)).length!==1)continue;
    const model=[...session][0]??r?.[1];
    if(!model||l.model&&l.model!==model||r&&r[1]!==model)continue;
    // A model name, affinity pin or counter-only match does not identify a
    // billing account. Require one exact route receipt and its signed target.
    if(r?.[0]&&targets.some(t=>t.model===model&&t.fingerprint===r[10]))rememberIdentity(db,l.work,model,r[10],r[2]);
    const generation=count(r?.[6],180000);
    const tps=generation>=100?l.output*1000/generation:null;
    // Even a header-attributed call may have a native price or timing
    // after settlement. Preserve the stronger origin and original identity.
    if(l.model){
      if(r?.[0]){
        // A later exact receipt can reveal a fallback missing from response
        // headers. Raise the incident once, even if the receipt is replayed.
        const fallback=count(r[8],100);
        if(fallback)db.prepare('UPDATE model_observations SET fallbacks=? WHERE work=? AND model=? AND fallbacks<?')
          .run(fallback,l.work,model,fallback);
        db.prepare(`UPDATE model_sources SET quote=coalesce(quote,?),
          origin=CASE WHEN origin='counters' THEN 'ledger' ELSE origin END WHERE work=?`)
          .run(count(r[7],1e13)||null,l.work);
      }
      continue;
    }
    if(set.run(model,count(r?.[5],180000)||null,tps,count(r?.[8],100)??0,l.work,model).changes){
      store.run(session.size?'session':r?.[0]?'ledger':'counters',r?.[0]&&count(r[7],1e13)||null,l.work);
    }
  }
}
export function coverage(db){
  return db.prepare(`SELECT count(*) total,count(model) attributed,
    count(CASE WHEN origin IN ('session','ledger','counters') THEN 1 END) reconciled
    FROM model_observations m LEFT JOIN model_sources s USING(work) WHERE m.at>=?`).get(Date.now()-14*86400000);
}
