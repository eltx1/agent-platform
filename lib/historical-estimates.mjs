import {createHash} from 'node:crypto';
import {priceEvidenceSQL} from './price-evidence.mjs';
import {readGatewaySpend} from './gateway-spend.mjs';

// v1 windows only supplement forecasts (nanoUSD). v2 uses separate one-use
// leases for recent and archived OmniRoute operating costs (10^-10 USD).
const pad=2400,span=300000,day=86400000;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const monthOf=at=>new Date(at).toISOString().slice(0,7);
// Positive monthly evidence only enables the optional indexed join. Never
// divide an aggregate among calls or create another lease to find estimates.
function estimateMonths(db,now){
  const months=process.env.LORD_ARCHIVE_LEDGER_ESTIMATES!=='0'&&readGatewaySpend(db,now)?.months;
  return new Set(Array.isArray(months)?months.filter(x=>positive(x?.ledger?.priced)&&Number(x.ledger.usd)>0)
    .map(x=>x.month):[]);
}
const route=s=>typeof s==='string'&&/^(?=.{1,128}$)(?:[a-z0-9._-]+\/@cf\/)?[a-z0-9_.:+/-]+$/i.test(s);
const model=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9._-]{0,62}\/(?:@cf\/)?[a-z0-9][a-z0-9._:+/-]{0,159}$/i.test(s);
function atomic(db,fn){
  db.exec('SAVEPOINT historical_estimates');
  try{const result=fn();db.exec('RELEASE historical_estimates');return result}
  catch{db.exec('ROLLBACK TO historical_estimates; RELEASE historical_estimates');return null}
}
export function historicalSchema(db){
  db.exec(`CREATE TABLE IF NOT EXISTS historical_scan(id INTEGER PRIMARY KEY,started INTEGER,ended INTEGER,
      issued INTEGER,used INTEGER,cursor INTEGER,next INTEGER);
    CREATE TABLE IF NOT EXISTS historical_receipts(digest TEXT PRIMARY KEY,work TEXT UNIQUE REFERENCES ai_ledger(work)
      ON DELETE CASCADE,at INTEGER NOT NULL,nanoUSD INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS historical_ledger_estimates(
      work TEXT PRIMARY KEY REFERENCES ai_ledger(work) ON DELETE CASCADE,
      correlation TEXT UNIQUE NOT NULL,trace TEXT UNIQUE NOT NULL,at INTEGER NOT NULL,
      nanoUSD INTEGER NOT NULL CHECK(typeof(nanoUSD)='integer' AND nanoUSD BETWEEN 1 AND 10000000000000));
    CREATE TABLE IF NOT EXISTS historical_outcomes(
      work TEXT PRIMARY KEY REFERENCES ai_ledger(work) ON DELETE CASCADE, checked INTEGER NOT NULL, reason TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS historical_probes(id INTEGER PRIMARY KEY,issued INTEGER,started INTEGER,ended INTEGER,
      returned INTEGER,records INTEGER,matched INTEGER,outcome TEXT,run INTEGER);
    CREATE TABLE IF NOT EXISTS historical_rescan(id INTEGER PRIMARY KEY CHECK(id=1),month TEXT,started INTEGER,
      floor INTEGER,ceiling INTEGER,cursor INTEGER,width INTEGER,expires INTEGER,windows INTEGER,answered INTEGER,
      dense INTEGER,matched INTEGER,state TEXT);`);
}
const maxWindows=512;
function range(start,end,now){
  const floor=Math.max(start,now-30*day),ceiling=Math.min(end,now-pad-10000-span);
  return ceiling>floor?{floor,ceiling}:null;
}
// A manual request reprioritises the existing evaluator. It never contacts
// providers or allocates extra leases. There is one active run per deployment.
export function queueHistorical(db,d,now){
  const fail=(status,code)=>{throw Object.assign(Error(code),{status,code})};
  if(Object.keys(d).length!==3||d.action!=='rescanCosts'||d.confirm!==true||typeof d.month!=='string'||
    !/^20\d{2}-(0[1-9]|1[0-2])$/.test(d.month))fail(400,'invalid');
  const start=Date.parse(d.month+'-01'),date=new Date(start);
  const window=range(start,date.setUTCMonth(date.getUTCMonth()+1),now);
  if(!window)fail(409,'no_history');
  const prior=db.prepare('SELECT * FROM historical_rescan WHERE id=1').get();
  if(prior&&(prior.started>now-60000||prior.state==='running'&&prior.expires>now))fail(409,'scan_busy');
  db.prepare(`INSERT OR REPLACE INTO historical_rescan VALUES(1,?,?,?,?,?,?,?,0,0,0,0,'running')`)
    .run(d.month,now,window.floor,window.ceiling,window.ceiling,span,now+day);
  db.prepare('UPDATE historical_scan SET next=min(next,max(?,issued+60000)) WHERE id=2').run(now);
  return d.month;
}
function ledger(db,start,end,stream=false){
  const {joins,quote,tariff,omniSource,ledgerEstimate,cached,blocked}=priceEvidenceSQL(db);
  const query=db.prepare(`SELECT l.work,l.route,l.created,l.input,l.output,l.cost,l.provider,c.status,c.charged,c.created admitted,
      m.model,m.rejected,m.fallbacks,f.model archived,coalesce(s.origin,f.origin) origin,
      ${cached} cached,${blocked} blocked,i.resolved,i.fingerprint,i.receiptAt,(${quote}) quote,(${tariff}) tariff,
      ${omniSource} omni${stream?",o.units,h.reason,h.checked,("+ledgerEstimate+") ledgerEstimate":""}
    FROM ai_ledger l LEFT JOIN token_calls c ON c.id=l.work AND c.owner=l.owner AND c.plan=l.plan AND c.channel=l.channel
    LEFT JOIN model_observations m ON m.work=l.work LEFT JOIN finance_models f ON f.work=l.work
    LEFT JOIN model_sources s ON s.work=l.work LEFT JOIN ai_call_identity i ON i.work=l.work ${joins}
    ${stream?'LEFT JOIN historical_outcomes h ON h.work=l.work LEFT JOIN ai_omni_costs o ON o.work=l.work':''}
    WHERE l.created>=? AND l.created<? ${stream?'':'ORDER BY l.created DESC LIMIT 513'}`);
  return stream?query.iterate(start,end):query.all(start,end);
}
function ineligible(l){
  if(l.provider!=='Gateway'||!route(l.route))return 'route';
  if(l.status!=='actual')return 'receipt';
  if(!positive(l.input)||!positive(l.output))return 'counts';
  if(l.charged!==l.input+l.output)return 'differentTotal';
  if(!positive(l.admitted)||l.admitted>l.created)return 'timing';
  if(l.rejected||l.fallbacks)return 'fallback';
  if(l.fingerprint==='')return 'identity';
}
function eligible(l,native){
  return l.omni==null&&(native||l.cost==null&&l.quote==null&&l.tariff==null)&&!ineligible(l);
}
// Without a logical router record a matching provider/model must already
// be known locally. Never infer one from a session pin or token counters.
function retainedName(l){
  if(l.blocked)return;
  const name=l.resolved??l.model??l.archived;
  if(!model(name)||[l.model,l.archived,l.resolved].some(x=>x!=null&&x!==name))return;
  if(l.fingerprint!=null){
    if(/^[0-9a-f]{64}$/.test(l.fingerprint)&&positive(l.receiptAt)&&l.receiptAt>=l.admitted&&l.receiptAt<=l.created)return name;
    return;
  }
  if(['headers','ledger'].includes(l.origin))return name;
}
const digest=s=>createHash('sha256').update(s).digest('hex');
function retainedQuote(l,rows,records,retained){
  const name=retainedName(l);
  if(!name)return;
  const same=(at,input,output)=>l.input===input&&l.output===output&&Math.abs(l.created-at)<=pad;
  if(records.some(([,at,a,b])=>same(at,a,b)))return;
  const choices=retained.filter(([at,a,b])=>same(at,a,b));
  if(choices.length!==1)return;
  const [at,a,b,tag,cache,nano,trace]=choices[0];
  if(at<l.admitted||at>l.created||monthOf(at)!==monthOf(l.created)||
     tag!==digest('lord-retained-model/'+name)||cache!=null&&l.cached!=null&&cache!==l.cached||
     l.fingerprint&&Math.abs(l.receiptAt-at)>pad||
     rows.some(x=>x.work!==l.work&&x.input===a&&x.output===b&&Math.abs(x.created-at)<=pad))return;
  // Keep the original trace digest for cross-window deduplication. No
  // logical correlation ID exists, so use a separate domain for that slot.
  return {work:l.work,correlation:digest('lord-retained-quote/'+trace),trace,at,nano};
}
export function historyCoverage(db,start,end,now){
  const sources={provider:0,calculated:0,ledger:0,admission:0,quote:0,tariff:0,missing:0};
  const reasons=new Map();
  let calls=0,confirmedZero=0,eligibleNow=0,reviewed=0,matchedUnits=0n;
  let estimates=0,estimateNano=0n;
  for(const row of ledger(db,start,end,true)){
    calls++;
    if(row.omni!=null){
      sources[row.omni]++;
      matchedUnits+=BigInt(row.units);
      if(row.units===0)confirmedZero++;
      continue;
    }
    if(row.cost!=null){sources.admission++;continue}
    if(row.quote!=null){
      sources.quote++;
      if(row.ledgerEstimate!=null){estimates++;estimateNano+=BigInt(row.ledgerEstimate)}
      continue;
    }
    if(row.tariff!=null){sources.tariff++;continue}
    sources.missing++;
    const blocked=ineligible(row)??(row.created<now-30*day?'expired':row.created>=now-pad-10000?'settling':null);
    if(!blocked)eligibleNow++;
    if(row.checked!=null)reviewed++;
    const reason=blocked??row.reason??'waiting';
    reasons.set(reason,(reasons.get(reason)??0)+1);
  }
  const scans=db.prepare('SELECT id,issued,next FROM historical_scan WHERE id IN (2,3)').all();
  const probes=db.prepare('SELECT id,issued,started,ended,returned,records,matched,outcome FROM historical_probes WHERE id IN (2,3)').all();
  const streams=scans.map(({id,issued,next})=>{
    const probe=probes.find(p=>p.id===id);
    const outcome=probe?.outcome==='pending'&&probe.issued<=now-60000?'unanswered':probe?.outcome??'idle';
    return {recent:id===3,heartbeat:issued,next,start:probe?.started,end:probe?.ended,returned:probe?.returned,
      records:probe?.records,matched:probe?.matched,outcome};
  });
  const run=db.prepare('SELECT month,started,floor,ceiling,expires,windows,answered,dense,matched,state FROM historical_rescan WHERE id=1').get();
  if(run?.state==='running'&&run.expires<=now)run.state='expired';
  const matched=sources.provider+sources.calculated+sources.ledger;
  const matchedUSD=matched?String(matchedUnits/10000000000n)+'.'+String(matchedUnits%10000000000n).padStart(10,'0'):null;
  return {calls,sources,matched,matchedUSD,confirmedZero,eligibleNow,reviewed,
    ledgerEstimates:{count:estimates,usd:estimates?String(estimateNano/1000000000n)+'.'+String(estimateNano%1000000000n).padStart(9,'0'):null},
    missingReasons:Array.from(reasons,([reason,count])=>({reason,count})).sort((a,b)=>b.count-a.count||a.reason.localeCompare(b.reason)),
    range:range(start,end,now),streams,run:run??null,maxWindows};
}
export function historicalRequest(db,now=Date.now(),version=1,recent=false){
  return nextWindow(db,now,version,recent,false);
}
function nextWindow(db,now,version,recent,continuing){
  if(!positive(now)||![1,2].includes(version)||version===1&&recent)return null;
  const native=version===2,id=recent?3:version;
  return atomic(db,()=>{
    historicalSchema(db);
    const state=db.prepare('SELECT * FROM historical_scan WHERE id=?').get(id);
    if(!continuing&&state&&state.next>now)return null;
    const settled=now-pad-10000;
    const cutoff=native?(recent?settled:settled-span):now-1800000-pad-60000;
    let run=id===2&&db.prepare("SELECT * FROM historical_rescan WHERE id=1 AND state='running'").get();
    if(run){
      const done=run.expires<=now?'expired':run.cursor<=Math.max(run.floor,now-30*day)?'finished':
        run.windows>=maxWindows?'limit':null;
      if(done){
        db.prepare('UPDATE historical_rescan SET state=? WHERE id=1').run(done);
        run=null;
      }
    }
    if(continuing&&!run)return null;
    const floor=run?Math.max(run.floor,now-30*day):recent?settled-span:now-30*day;
    const before=run?Math.min(run.cursor,cutoff):!recent&&state?.cursor>floor?Math.min(state.cursor,cutoff):cutoff;
    const rows=ledger(db,floor,before),candidate=rows.find(l=>eligible(l,native));
    // Archive scans rotate past unprovable calls. Fresh scans never wait for
    // the archive, even when older traffic has no matching router receipts.
    const end=candidate?candidate.created+1:0,start=candidate?Math.max(floor,end-(run?.width||span)):0;
    const cursor=start||(rows.length===513?rows.at(-1).created:0);
    if(run)db.prepare('UPDATE historical_rescan SET cursor=?,windows=windows+?,state=? WHERE id=1')
      .run(cursor,Number(!!candidate),cursor?'running':'finished');
    if(native&&candidate)db.prepare(`INSERT OR REPLACE INTO historical_probes VALUES(?,?,?,?,NULL,NULL,NULL,'pending',?)`)
      .run(id,now,start,end,run?.started??null);
    db.prepare('INSERT OR REPLACE INTO historical_scan VALUES(?,?,?,?,?,?,?)')
      .run(id,start,end,now,Number(!candidate),run?state?.cursor??0:cursor,now+(recent||cursor||run?60000:3600000));
    if(!candidate)return null;
    const months=id===2&&estimateMonths(db,now);
    const estimate=months?.size&&rows.some(l=>l.created>=start&&l.created<end&&eligible(l,false)&&months.has(monthOf(l.created)));
    const retained=estimate&&rows.some(l=>l.created>=start&&l.created<end&&eligible(l,false)&&
      months.has(monthOf(l.created))&&retainedName(l));
    return {start,end,...(native?{version,recent}:{}),...(estimate?{ledgerEstimates:true}:{}),
      ...(retained?{retainedEstimates:true}:{})};
  });
}
function valid(r,start,end,native){
  if(!Array.isArray(r)||!route(r[0])||!Number.isSafeInteger(r[1])||r[1]<start-pad||r[1]>=end+pad||
     !positive(r[2])||!positive(r[3]))return false;
  if(r.length===4)return true;
  if(!model(r[4])||typeof r[6]!=='string'||!/^[a-f0-9]{64}$/.test(r[6]))return false;
  if(!native)return r.length===7&&positive(r[5])&&r[5]<=1e13;
  return r.length===8&&Number.isSafeInteger(r[5])&&r[5]>=0&&r[5]<=1e14&&
    (['provider','calculated'].includes(r[7])||r[7]==='ledger'&&r[5]>0);
}
// Called only after evaluation-link has authenticated the complete signed payload.
// Never change an identity, usage record, admission price, tariff or user balance.
export function acceptHistorical(db,report,now=Date.now(),continuation=false){
  const {start,end,at,count,records,version=1,recent=false,issue}=report??{};
  const native=version===2,id=recent?3:version;
  if(![1,2].includes(version)||typeof recent!=='boolean'||recent&&!native||
    issue!==undefined&&(!native||issue!=='dense'||count!==0)||
    !positive(now)||!positive(at)||at>now||now-at>60000||!positive(start)||!positive(end)||
    start<now-31*day||end+pad>now-(native?5000:1800000)||end<=start||end-start>span||
    !Array.isArray(records)||records.length!==count||count>96||!records.every(r=>valid(r,start,end,native)))return;
  const ids=records.filter(r=>r.length>4).map(r=>r[6]);
  const estimates=new Map();
  if(report.estimates!==undefined){
    if(id!==2||!Array.isArray(report.estimates)||report.estimates.length>count)return;
    for(const x of report.estimates){
      if(!Array.isArray(x)||x.length!==5)return;
      const [index,name,nano,correlation,trace]=x;
      if(!Number.isSafeInteger(index)||records[index]?.length!==4||estimates.has(index)||
        !model(name)||!positive(nano)||nano>1e13||
        ![correlation,trace].every(d=>typeof d==='string'&&/^[a-f0-9]{64}$/.test(d)))return;
      ids.push(correlation,trace);
      estimates.set(index,x);
    }
  }
  const retained=report.retained===undefined?[]:report.retained;
  if(!Array.isArray(retained)||retained.length>96||retained.length&&(id!==2||issue))return;
  for(const x of retained){
    if(!Array.isArray(x)||x.length!==7)return;
    const [time,input,output,tag,cache,nano,trace]=x;
    if(!positive(time)||time<start-pad||time>=end+pad||!positive(input)||!positive(output)||
       cache!==null&&(!Number.isSafeInteger(cache)||cache<0||cache>input)||
       !positive(nano)||nano>1e13||![tag,trace].every(d=>typeof d==='string'&&/^[a-f0-9]{64}$/.test(d)))return;
    ids.push(trace);
  }
  if(new Set(ids).size!==ids.length)return;
  return atomic(db,()=>{
    if(!db.prepare(`UPDATE historical_scan SET used=1 WHERE id=? AND used=0 AND started=? AND ended=?
        AND issued<=? AND issued>=?`).run(id,start,end,at,now-60000).changes)return;
    // A record may be just outside the window and match a previously priced
    // neighbour on the other side. Include the second margin in the reverse join.
    const rows=ledger(db,start-2*pad,end+2*pad);
    const dense=issue==='dense'||rows.length>512;
    if(dense&&!native)return;
    let matched=0;
    const remember=native&&db.prepare('INSERT OR REPLACE INTO historical_outcomes VALUES(?,?,?)');
    const matches=(l,r)=>l.route===r[0]&&l.input===r[2]&&l.output===r[3]&&Math.abs(l.created-r[1])<=pad;
    const receipt=native&&db.prepare('INSERT OR IGNORE INTO ai_omni_costs(work,digest,source,units,model,at) VALUES(?,?,?,?,?,?)');
    // A stale or disabled forecast must not discard exact receipts arriving
    // in the same signed response. Check the local month at the UTC boundary.
    const hasForecast=estimates.size||retained.length;
    const months=hasForecast&&estimateMonths(db,now);
    const forecast=hasForecast&&db.prepare(`INSERT OR IGNORE INTO historical_ledger_estimates
      (work,correlation,trace,at,nanoUSD) SELECT :work,:correlation,:trace,:at,:nano WHERE
      NOT EXISTS(SELECT 1 FROM ai_omni_costs WHERE digest IN (:correlation,:trace)) AND
      NOT EXISTS(SELECT 1 FROM historical_receipts WHERE digest IN (:correlation,:trace)) AND
      NOT EXISTS(SELECT 1 FROM historical_ledger_estimates WHERE correlation=:trace OR trace=:correlation)`);
    const supersede=db.prepare('DELETE FROM historical_ledger_estimates WHERE work=? OR correlation=? OR trace=?');
    const claim=db.prepare('INSERT OR IGNORE INTO historical_receipts VALUES(?,?,?,?)');
    const store=db.prepare(`INSERT INTO finance_models(work,quote) VALUES(?,?)
      ON CONFLICT(work) DO UPDATE SET quote=excluded.quote WHERE finance_models.quote IS NULL`);
    for(const l of rows){
      if(l.created<start||l.created>=end||!eligible(l,native))continue;
      const choices=records.filter(r=>matches(l,r)),r=choices[0];
      const hint=months?.size&&months.has(monthOf(l.created))?estimates.get(records.indexOf(r)):null;
      const reason=dense?'dense':!r?'noLog':choices.length!==1||rows.filter(o=>matches(o,r)).length!==1?'ambiguous':
        r.length===4&&!hint?'noEvidence':r[1]>l.created||r[1]<l.admitted?'timing':
        l.fingerprint!=null&&l.receiptAt!==r[1]||[l.model,l.archived,l.resolved].some(name=>name!=null&&name!==(hint?.[1]??r[4]))?'identity':null;
      if(reason==='noLog'&&retained.length&&months?.has(monthOf(l.created))&&eligible(l,false)){
        const item=retainedQuote(l,rows,records,retained);
        if(item){
          if(!forecast.run(item).changes)remember.run(l.work,now,'duplicate');
          continue;
        }
      }
      if(reason){if(native)remember.run(l.work,now,reason);continue}
      if(hint){
        // A forecast cannot trigger quota incidents, claim a native digest
        // or prevent later receipt recovery. It never counts as matched.
        if(l.cost==null&&l.quote==null&&l.tariff==null&&
          !forecast.run({work:l.work,correlation:hint[3],trace:hint[4],at:r[1],nano:hint[2]}).changes)
          remember.run(l.work,now,'duplicate');
        continue;
      }
      if(native){
        if(receipt.run(l.work,r[6],r[7],r[5],r[4],r[1]).changes){
          supersede.run(l.work,r[6],r[6]);
          matched++;
        }
        else remember.run(l.work,now,'duplicate');
      }else if(claim.run(r[6],l.work,r[1],r[5]).changes){
        supersede.run(l.work,r[6],r[6]);
        if(!store.run(l.work,r[5]).changes)throw Error('quote conflict');
      }
    }
    if(native){
      const probe=db.prepare(`UPDATE historical_probes SET returned=?,records=?,matched=?,outcome=?
        WHERE id=? AND started=? AND ended=? AND outcome='pending' RETURNING run`)
        .get(now,count,matched,dense?'dense':count?'answered':'empty',id,start,end);
      if(probe?.run){
        // Retry an overfull window from its upper edge. Stop subdividing
        // once the two mandatory ambiguity margins dominate the query.
        const shrink=dense&&end-start>2*pad;
        db.prepare(`UPDATE historical_rescan SET answered=answered+1,matched=matched+?,dense=dense+?,
          cursor=?,width=? WHERE id=1 AND started=? AND state='running'`)
          .run(matched,Number(dense),shrink?end:start,shrink?Math.ceil((end-start)/2):span,probe.run);
        // A signed answer releases exactly one lease. Chain at most four
        // windows of the same explicit scan before the normal cooldown.
        // A replay, recent packet or stale run cannot advance this cursor.
        if(continuation===true&&id===2&&db.prepare(`SELECT 1 FROM historical_rescan
          WHERE id=1 AND started=? AND state='running' AND windows%4<>0 AND expires>?`).get(probe.run,now))
          return nextWindow(db,now,2,false,true);
      }
    }
  });
}
