import {modelCost} from './model-cost.mjs';

// A missing price must never erase whether a quote could have been calculated.
// Both sidecars follow the ledger's lifetime. Model observations rotate earlier.
export function priceSchema(db){
  db.exec(`CREATE TABLE IF NOT EXISTS ai_usage_split(
      work TEXT PRIMARY KEY REFERENCES ai_ledger(work) ON DELETE CASCADE,
      cacheRead INTEGER, blocked INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS ai_omni_costs(
      work TEXT PRIMARY KEY REFERENCES ai_ledger(work) ON DELETE CASCADE,
      digest TEXT UNIQUE NOT NULL, source TEXT NOT NULL CHECK(source IN ('provider','calculated','ledger')),
      units INTEGER NOT NULL CHECK(typeof(units)='integer' AND units BETWEEN 0 AND 100000000000000),
      model TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS ai_call_identity(
      work TEXT PRIMARY KEY REFERENCES ai_ledger(work) ON DELETE CASCADE,
      resolved TEXT NOT NULL, fingerprint TEXT NOT NULL, receiptAt INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS ai_identity_lookup ON ai_call_identity(resolved,fingerprint);
    CREATE TABLE IF NOT EXISTS ai_tariffs(
      id INTEGER PRIMARY KEY, resolved TEXT NOT NULL, fingerprint TEXT NOT NULL,
      since INTEGER NOT NULL, until INTEGER NOT NULL CHECK(until>since),
      prompt INTEGER NOT NULL, completion INTEGER NOT NULL, cache INTEGER NOT NULL,
      source TEXT NOT NULL, author TEXT, added INTEGER NOT NULL, revoked INTEGER, observed INTEGER);
    CREATE INDEX IF NOT EXISTS ai_tariff_lookup ON ai_tariffs(resolved,fingerprint,since,until) WHERE revoked IS NULL;`);
}
export function rememberUsage(db,work,usage,input,output){
  // Reuse the billing validator to reject conflicting splits and cache writes.
  // The flat zero policy validates the token data only. No price is persisted.
  const eligible=modelCost({input:0,output:0},usage,input,output);
  const hit=usage?.prompt_tokens_details?.cached_tokens??usage?.input_tokens_details?.cached_tokens??null;
  db.prepare('INSERT INTO ai_usage_split(work,cacheRead,blocked) VALUES(?,?,?)')
    .run(work,eligible?hit:null,Number(!eligible));
}

const validModel=model=>typeof model==='string'&&/^[a-z0-9][a-z0-9._-]{0,62}\/(?:@cf\/)?[a-z0-9][a-z0-9._:+/-]{0,159}$/i.test(model);
const validKey=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
// A second authenticated but conflicting receipt invalidates the attribution
// permanently. Neither connection can be assumed for that invocation.
export function rememberIdentity(db,work,model,key,at=null){
  if(!validModel(model)||!validKey(key))return;
  db.prepare(`INSERT INTO ai_call_identity(work,resolved,fingerprint,receiptAt)
    SELECT work,?,?,coalesce(?,created) FROM ai_ledger WHERE work=?
    ON CONFLICT(work) DO UPDATE SET fingerprint='' WHERE fingerprint!=excluded.fingerprint OR resolved!=excluded.resolved`).run(model,key,at,work);
}

// SQL used by operational forecasts and finance. The caller aliases the
// settled call as l. Never multiply ledger rows with a legacy telemetry join.
export function priceEvidenceSQL(db){
  const joins=[],values=[];
  let hasRelay=false;
  const fields=table=>db.prepare('SELECT lower(name) name,pk FROM pragma_table_info(?)').all(table);
  for(const [table,column,alias] of [
    ['relay_timings','nanoUSD','auto_relay'],
    ['model_sources','quote','auto_source'],
    ['finance_models','quote','auto_kept']
  ]){
    const cols=fields(table);
    if(!cols.some(c=>c.name===column.toLowerCase())||!cols.some(c=>c.name==='work'&&c.pk===1)||cols.some(c=>c.pk>1))continue;
    joins.push('LEFT JOIN '+table+' '+alias+' ON '+alias+'.work=l.work');
    if(table==='relay_timings')hasRelay=true;
    const n=alias+'.'+column;
    values.push("CASE WHEN typeof("+n+")='integer' AND "+n+" BETWEEN 1 AND 10000000000000 THEN "+n+" END");
  }
  // A signed OmniRoute receipt supersedes an admission rate without rewriting
  // admission, budgets or immutable cash entries. Split its integer 10^-10 USD
  // amount in exactly the same units as the existing price proof.
  const omniJoin=fields('ai_omni_costs').length?'LEFT JOIN ai_omni_costs auto_omni ON auto_omni.work=l.work':'';
  if(omniJoin)joins.push(omniJoin);
  const omniSource=omniJoin?'auto_omni.source':'NULL',omniModel=omniJoin?'auto_omni.model':'NULL';
  const cost=omniJoin?'coalesce(auto_omni.units/10000,l.cost)':'l.cost';
  const residual=omniJoin?'coalesce(auto_omni.units%10000,p.residual)':'p.residual';
  // The router and its archive can describe the same receipt. Consume one value.
  const value=values.length>1?'coalesce('+values.join(',')+')':values[0]??'NULL';
  let quote='CASE WHEN '+cost+' IS NULL THEN '+value+' END';
  let tariff='NULL',tariffId='NULL',fingerprint='NULL',cached='NULL',blocked='NULL',resolved='NULL';
  if(fields('ai_usage_split').length&&fields('ai_ledger').some(x=>x.name==='created')){
    joins.push(`LEFT JOIN ai_usage_split auto_split ON auto_split.work=l.work
      LEFT JOIN ai_call_identity auto_id ON auto_id.work=l.work
      LEFT JOIN ai_tariffs auto_rate ON auto_rate.id=(
        SELECT id FROM ai_tariffs WHERE resolved=auto_id.resolved AND fingerprint=auto_id.fingerprint
          AND revoked IS NULL AND since<=min(l.created,auto_id.receiptAt)
          AND until>max(l.created,auto_id.receiptAt) ORDER BY since DESC LIMIT 1)`);
    fingerprint="nullif(auto_id.fingerprint,'')";
    resolved="CASE WHEN auto_id.fingerprint!='' THEN auto_id.resolved END";
    cached='auto_split.cacheRead';
    blocked='auto_split.blocked';
    // Estimate in microUSD. Integer 1/10000 USD per million matches modelCost.
    // A discounted cache requires an observed split, including explicit zero.
    tariff=`CASE WHEN ${cost} IS NULL AND (${value}) IS NULL AND auto_rate.id IS NOT NULL
      AND auto_split.blocked=0 AND (l.input=0 OR auto_rate.prompt=auto_rate.cache OR auto_split.cacheRead IS NOT NULL)
      THEN (l.input*auto_rate.prompt+l.output*auto_rate.completion+
        coalesce(auto_split.cacheRead,0)*(auto_rate.cache-auto_rate.prompt))/10000.0 END`;
    tariffId='auto_rate.id';
  }
  // A unique but unlinked router ledger match is the last forecasting
  // option. Never include it in cost, residual, quota evidence or net cash.
  let ledgerEstimate='NULL';
  if(fields('historical_ledger_estimates').length){
    joins.push('LEFT JOIN historical_ledger_estimates auto_estimate ON auto_estimate.work=l.work');
    ledgerEstimate=`CASE WHEN auto_estimate.nanoUSD IS NOT NULL AND ${cost} IS NULL
      AND (${value}) IS NULL AND (${tariff}) IS NULL THEN auto_estimate.nanoUSD END`;
    quote='coalesce('+quote+','+ledgerEstimate+')';
  }
  return {joins:joins.join(' '),cost,residual,omniJoin,omniSource,omniModel,quote,ledgerEstimate,tariff,tariffId,fingerprint,cached,blocked,resolved,hasRelay};
}

const time=n=>Number.isSafeInteger(n)&&n>=0&&n<=253402300799999;
const identity=m=>JSON.stringify([m.model,m.fingerprint]);
export function targetList(items){
  const targets=new Map();
  if(Array.isArray(items))for(const item of items.slice(0,256)){
    if(!validModel(item?.model)||!validKey(item.fingerprint))continue;
    const routes=Array.isArray(item.routes)?item.routes.filter(v=>typeof v==='string'&&/^[\w.:+/-]{1,224}$/.test(v)).slice(0,128):[];
    const key=identity(item);
    // Conflicting duplicate records cannot establish a trusted tariff.
    targets.set(key,targets.has(key)?null:{model:item.model,fingerprint:item.fingerprint,routes,tariff:item.tariff});
  }
  return [...targets.values()].filter(Boolean);
}
function units(usd){
  if(typeof usd!=='number'||usd<0||usd>1e6)return;
  const n=Math.round(usd*10000);
  if(n/10000===usd)return n;
}
function normalized(t){
  if(!t||!time(t.from)||!time(t.until)||t.until<=t.from||typeof t.source!=='string')return;
  const source=t.source.trim();
  if(!/^[\p{L}\p{N}\p{M} _./:()\-#]{3,120}$/u.test(source))return;
  const rates=[t.input,t.output,t.cached].map(units);
  if(rates.some(n=>n==null))return;
  return [t.from,t.until,...rates,source];
}
function add(db,target,rate,author,now,observed=null){
  // Atomic exclusion, even across evaluator and operator processes. Half-open
  // terms allow back-to-back tariff changes. A live sync cannot resurrect a
  // retracted estimate. Corrected terms require an explicit administrator.
  const {model,fingerprint}=target;
  return db.prepare(`INSERT INTO ai_tariffs(resolved,fingerprint,since,until,prompt,completion,cache,source,author,added,observed)
    SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(
      SELECT 1 FROM ai_tariffs WHERE resolved=? AND fingerprint=?
      AND since<? AND until>? AND (revoked IS NULL OR ? IS NULL))`)
    .run(model,fingerprint,...rate,author,now,observed,model,fingerprint,rate[1],rate[0],author);
}
// Import only the signed evaluator's time-bounded observation. A live rate
// can renew its own lease, never cover an outage or rewrite a manual term.
export function syncTariffs(db,items,now=Date.now()){
  const list=targetList(items).filter(t=>t.tariff);
  if(!list.length)return 0;
  const previous=db.prepare(`SELECT * FROM ai_tariffs WHERE resolved=? AND fingerprint=?
    AND author IS NULL ORDER BY since DESC,id DESC LIMIT 1`);
  const shorten=db.prepare('UPDATE ai_tariffs SET until=? WHERE id=? AND revoked IS NULL');
  const extend=db.prepare(`UPDATE ai_tariffs SET until=? WHERE id=? AND revoked IS NULL AND NOT EXISTS(
    SELECT 1 FROM ai_tariffs WHERE resolved=? AND fingerprint=? AND id!=? AND since<? AND until>?)`);
  let changed=0;
  db.exec('SAVEPOINT sync_tariffs');
  try{
    for(const t of list){
      const rate=normalized(t.tariff);
      if(!rate)continue;
      const [from,until,a,b,c,source]=rate;
      if(!a&&!b&&!c||from>now+60000||until<=now||until>now+660000)continue;
      const old=previous.get(t.model,t.fingerprint);
      if(old&&old.observed>from)continue; // out-of-order pulse
      if(old?.observed===from){
        if(old.revoked!=null||until<=old.until||old.source!==source||
           old.prompt!==a||old.completion!==b||old.cache!==c)continue;
        if(old.until>=now){
          changed+=extend.run(until,old.id,t.model,t.fingerprint,old.id,until,old.until).changes;
          continue;
        }
        // The evaluator continued but this installation missed its renewals.
        // Resume prospectively while preserving the gap and the observation ID.
        rate[0]=now;
      }else if(old&&old.until>from&&old.revoked==null){
        if(from<=old.since)continue;
        shorten.run(from,old.id);
      }
      changed+=add(db,t,rate,null,now,from).changes;
    }
    db.exec('RELEASE sync_tariffs');
    return changed;
  }catch(e){db.exec('ROLLBACK TO sync_tariffs; RELEASE sync_tariffs');throw e}
}
const columns=`id,resolved model,fingerprint,since "from",until,prompt/10000.0 input,completion/10000.0 output,
    cache/10000.0 cached,source,author IS NULL automatic,added,revoked`;
export function activeTariffs(db,now){
  return db.prepare('SELECT '+columns+' FROM ai_tariffs WHERE revoked IS NULL AND since<=? AND until>? ORDER BY resolved,fingerprint').all(now,now);
}
function live(snapshot,now){
  return time(snapshot?.at)&&snapshot.at>=now-600000&&snapshot.at<=now+60000;
}
export function tariffRegistry(db,snapshot,now){
  const targets=new Map();
  if(live(snapshot,now))for(const {model,fingerprint,routes} of targetList(snapshot.targets))
    targets.set(identity({model,fingerprint}),{model,fingerprint,routes});
  // Operators can still document an expired connection using a real receipt.
  for(const row of db.prepare(`SELECT resolved model,fingerprint FROM ai_call_identity WHERE fingerprint!=''
    GROUP BY resolved,fingerprint ORDER BY max(rowid) DESC LIMIT 256`).all()){
    if(!targets.has(identity(row)))targets.set(identity(row),{...row,routes:[]});
  }
  const history=db.prepare('SELECT '+columns+' FROM ai_tariffs ORDER BY revoked IS NULL DESC, until>? DESC, id DESC LIMIT 501').all(now);
  return {targets:[...targets.values()],live:live(snapshot,now),history:history.slice(0,500),partial:history.length>500};
}
const invalid=(code='invalid',status=400)=>{throw Object.assign(Error(code),{code,status})};
export function writeTariff(db,d,actor,snapshot,now){
  if(d.action==='tariff-revoke'){
    if(!Number.isSafeInteger(d.id))invalid();
    const row=db.prepare(`UPDATE ai_tariffs SET revoked=? WHERE id=? AND revoked IS NULL RETURNING resolved,fingerprint`).get(now,d.id);
    if(!row)invalid('conflict',409);
    return {target:row.resolved+' / '+row.fingerprint.slice(0,12),change:'#'+d.id};
  }
  if(!validModel(d.model)||!validKey(d.fingerprint))invalid();
  const observed=db.prepare('SELECT 1 FROM ai_call_identity WHERE resolved=? AND fingerprint=? LIMIT 1').get(d.model,d.fingerprint);
  if(!observed&&!(live(snapshot,now)&&targetList(snapshot.targets).some(r=>identity(r)===identity(d))))invalid();
  const rate=normalized(d);
  if(!rate)invalid();
  const inserted=add(db,d,rate,actor,now);
  if(!inserted.changes)invalid('conflict',409);
  return {target:d.model+' / '+d.fingerprint.slice(0,12),change:'#'+inserted.lastInsertRowid};
}
