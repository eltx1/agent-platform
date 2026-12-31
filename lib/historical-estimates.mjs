import {priceEvidenceSQL} from './price-evidence.mjs';

// v1 windows only supplement forecasts (nanoUSD). v2 uses separate one-use
// leases for recent and archived OmniRoute operating costs (10^-10 USD).
const pad=2400,span=300000,day=86400000;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const route=s=>typeof s==='string'&&/^[a-z0-9_.:+/-]{1,128}$/i.test(s);
const model=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9._-]{0,62}\/[a-z0-9][a-z0-9._:+/-]{0,159}$/i.test(s);
function atomic(db,fn){
  db.exec('SAVEPOINT historical_estimates');
  try{const result=fn();db.exec('RELEASE historical_estimates');return result}
  catch{db.exec('ROLLBACK TO historical_estimates; RELEASE historical_estimates');return null}
}
function ledger(db,start,end){
  const {joins,quote,tariff,omniSource}=priceEvidenceSQL(db);
  return db.prepare(`SELECT l.work,l.route,l.created,l.input,l.output,l.cost,l.provider,c.status,c.charged,c.created admitted,
      m.model,m.rejected,m.fallbacks,f.model archived,i.resolved,i.fingerprint,i.receiptAt,(${quote}) quote,(${tariff}) tariff,
      ${omniSource} omni
    FROM ai_ledger l LEFT JOIN token_calls c ON c.id=l.work AND c.owner=l.owner AND c.plan=l.plan AND c.channel=l.channel
    LEFT JOIN model_observations m ON m.work=l.work LEFT JOIN finance_models f ON f.work=l.work
    LEFT JOIN ai_call_identity i ON i.work=l.work ${joins}
    WHERE l.created>=? AND l.created<? ORDER BY l.created DESC LIMIT 513`).all(start,end);
}
function eligible(l,native){
  return l.provider==='Gateway'&&l.omni==null&&(native||l.cost==null&&l.quote==null&&l.tariff==null)&&
    l.status==='actual'&&route(l.route)&&positive(l.input)&&positive(l.output)&&l.charged===l.input+l.output&&
    positive(l.admitted)&&l.admitted<=l.created&&!l.rejected&&!l.fallbacks&&l.fingerprint!=='';
}
export function historicalRequest(db,now=Date.now(),version=1,recent=false){
  if(!positive(now)||![1,2].includes(version)||version===1&&recent)return null;
  const native=version===2,id=recent?3:version;
  return atomic(db,()=>{
    db.exec(`CREATE TABLE IF NOT EXISTS historical_scan(id INTEGER PRIMARY KEY,started INTEGER,ended INTEGER,
      issued INTEGER,used INTEGER,cursor INTEGER,next INTEGER);
      CREATE TABLE IF NOT EXISTS historical_receipts(digest TEXT PRIMARY KEY,work TEXT UNIQUE REFERENCES ai_ledger(work)
      ON DELETE CASCADE,at INTEGER NOT NULL,nanoUSD INTEGER NOT NULL);`);
    const state=db.prepare('SELECT * FROM historical_scan WHERE id=?').get(id);
    if(state&&state.next>now)return null;
    const settled=now-pad-10000;
    const cutoff=native?(recent?settled:settled-span):now-1800000-pad-60000;
    const floor=recent?settled-span:now-30*day;
    const before=!recent&&state?.cursor>floor?Math.min(state.cursor,cutoff):cutoff;
    const rows=ledger(db,floor,before),candidate=rows.find(l=>eligible(l,native));
    // Archive scans rotate past unprovable calls. Fresh scans never wait for
    // the archive, even when older traffic has no matching router receipts.
    const end=candidate?candidate.created+1:0,start=candidate?Math.max(floor,end-span):0;
    const cursor=start||(rows.length===513?rows.at(-1).created:0);
    db.prepare('INSERT OR REPLACE INTO historical_scan VALUES(?,?,?,?,?,?,?)')
      .run(id,start,end,now,Number(!candidate),cursor,now+(recent||cursor?60000:3600000));
    return candidate?{start,end,...(native?{version,recent}:{})}:null;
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
export function acceptHistorical(db,report,now=Date.now()){
  const {start,end,at,count,records,version=1,recent=false}=report??{};
  const native=version===2,id=recent?3:version;
  if(![1,2].includes(version)||typeof recent!=='boolean'||recent&&!native||
    !positive(now)||!positive(at)||at>now||now-at>60000||!positive(start)||!positive(end)||
    start<now-31*day||end+pad>now-(native?5000:1800000)||end<=start||end-start>span||
    !Array.isArray(records)||records.length!==count||count>96||!records.every(r=>valid(r,start,end,native)))return;
  const ids=records.filter(r=>r.length>4).map(r=>r[6]);
  if(new Set(ids).size!==ids.length)return;
  atomic(db,()=>{
    if(!db.prepare(`UPDATE historical_scan SET used=1 WHERE id=? AND used=0 AND started=? AND ended=?
        AND issued<=? AND issued>=?`).run(id,start,end,at,now-60000).changes)return;
    // A record may be just outside the window and match a previously priced
    // neighbour on the other side. Include the second margin in the reverse join.
    const rows=ledger(db,start-2*pad,end+2*pad);
    if(rows.length>512)return;
    const matches=(l,r)=>l.route===r[0]&&l.input===r[2]&&l.output===r[3]&&Math.abs(l.created-r[1])<=pad;
    const receipt=native&&db.prepare('INSERT OR IGNORE INTO ai_omni_costs(work,digest,source,units,model,at) VALUES(?,?,?,?,?,?)');
    const claim=db.prepare('INSERT OR IGNORE INTO historical_receipts VALUES(?,?,?,?)');
    const store=db.prepare(`INSERT INTO finance_models(work,quote) VALUES(?,?)
      ON CONFLICT(work) DO UPDATE SET quote=excluded.quote WHERE finance_models.quote IS NULL`);
    for(const l of rows){
      if(l.created<start||l.created>=end||!eligible(l,native))continue;
      const choices=records.filter(r=>matches(l,r)),r=choices[0];
      if(choices.length!==1||r.length===4||r[1]>l.created||r[1]<l.admitted||
        rows.filter(o=>matches(o,r)).length!==1||l.fingerprint!=null&&l.receiptAt!==r[1]||
        [l.model,l.archived,l.resolved].some(name=>name!=null&&name!==r[4]))continue;
      if(native)receipt.run(l.work,r[6],r[7],r[5],r[4],r[1]);
      else if(claim.run(r[6],l.work,r[1],r[5]).changes&&!store.run(l.work,r[5]).changes)throw Error('quote conflict');
    }
  });
}
