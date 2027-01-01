import {membershipFor} from './platform.mjs';
import {targetList} from './price-evidence.mjs';
import {kinds} from './task-routing.mjs';

// Provider budgets are independent of the customer's allowance. All members,
// plans and workers contend for the same pool in the token hold transaction.
// Archive scans can match 30 days of signed charges. Allow one extra
// day between reservation, completion and delivery of the last scan.
const regularWindow=2*86400000,strictWindow=31*86400000;
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const limit=n=>Number.isSafeInteger(n)&&n>=0&&n<=1e10?n:fail();
const gate=()=>fail(403,'service_disabled');
const exhausted=()=>{throw Object.assign(Error('token_cap'),{code:'token_cap',status:429,remaining:0})};
const planCodes=db=>db.prepare('SELECT code FROM plans ORDER BY rowid').all().map(r=>r.code);
// Non-model tools have no signed provider hold. Check the current plan
// immediately before dispatch, including after any asynchronous preflight.
export function freeOnlyPlan(db,plan){
  return !!(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='free_plans'").get()&&
    db.prepare('SELECT 1 FROM free_plans WHERE plan=?').get(plan));
}
export function quotaSchema(db){
  db.exec(`CREATE TABLE IF NOT EXISTS free_pools(
    pool TEXT PRIMARY KEY,period TEXT NOT NULL,unit TEXT NOT NULL,cap INTEGER NOT NULL,
    reserve INTEGER NOT NULL,paused INTEGER NOT NULL,baseline INTEGER NOT NULL,started INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS free_routes(
      route TEXT PRIMARY KEY COLLATE NOCASE,pool TEXT NOT NULL REFERENCES free_pools(pool),provider TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS free_periods(
      pool TEXT REFERENCES free_pools(pool),start INTEGER,spent INTEGER NOT NULL DEFAULT 0,
      holds INTEGER NOT NULL DEFAULT 0,uncertain INTEGER NOT NULL DEFAULT 0,
      calls INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(pool,start));
    CREATE TABLE IF NOT EXISTS free_receipts(
      id TEXT PRIMARY KEY,pool TEXT NOT NULL,start INTEGER NOT NULL,amount INTEGER NOT NULL,created INTEGER NOT NULL,
      FOREIGN KEY(pool,start) REFERENCES free_periods(pool,start));
    CREATE INDEX IF NOT EXISTS free_receipts_expire ON free_receipts(created);
    CREATE INDEX IF NOT EXISTS free_receipts_cycle ON free_receipts(pool,start);
    CREATE TABLE IF NOT EXISTS free_route_binding(
      route TEXT PRIMARY KEY COLLATE NOCASE REFERENCES free_routes(route),fingerprint TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS free_notice(pool TEXT PRIMARY KEY REFERENCES free_pools(pool),percent INTEGER NOT NULL CHECK(percent BETWEEN 0 AND 100));
    CREATE TABLE IF NOT EXISTS free_plans(plan TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS combo_only_plans(plan TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS free_disabled(pool TEXT PRIMARY KEY REFERENCES free_pools(pool));
    CREATE TABLE IF NOT EXISTS free_evidence(id TEXT PRIMARY KEY,pool TEXT,route TEXT,created INTEGER);
    CREATE INDEX IF NOT EXISTS free_evidence_date ON free_evidence(created);
    CREATE TABLE IF NOT EXISTS free_incidents(pool TEXT PRIMARY KEY,at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS free_strict_calls(
      id TEXT PRIMARY KEY REFERENCES free_evidence(id) ON DELETE CASCADE,fingerprint TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS free_price_incidents(pool TEXT PRIMARY KEY,at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS free_version(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL);
    INSERT OR IGNORE INTO free_version VALUES(1,0);`);
  // Keep the original insert shape for rolling upgrades. A small expiry
  // index avoids walking 30 days of active holds on every minute sweep.
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='free_strict_expiry'").get())return;
  db.exec('SAVEPOINT free_expiry_install');
  try{
    db.exec(`CREATE TABLE IF NOT EXISTS free_expiry(
        id TEXT PRIMARY KEY REFERENCES free_evidence(id) ON DELETE CASCADE,expires INTEGER NOT NULL) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS free_expiry_date ON free_expiry(expires);
      CREATE TRIGGER IF NOT EXISTS free_regular_expiry AFTER INSERT ON free_evidence BEGIN
        INSERT INTO free_expiry VALUES(NEW.id,NEW.created+${regularWindow});
      END;
      CREATE TRIGGER IF NOT EXISTS free_strict_expiry AFTER INSERT ON free_strict_calls BEGIN
        UPDATE free_expiry SET expires=(SELECT created FROM free_evidence WHERE id=NEW.id)+${strictWindow} WHERE id=NEW.id;
      END;
      INSERT OR IGNORE INTO free_expiry
        SELECT e.id,e.created+CASE WHEN s.id IS NULL THEN ${regularWindow} ELSE ${strictWindow} END
        FROM free_evidence e LEFT JOIN free_strict_calls s USING(id);
      RELEASE free_expiry_install`);
  }catch(e){db.exec('ROLLBACK TO free_expiry_install; RELEASE free_expiry_install');throw e}
}
function cycle(period,now){
  const d=new Date(now),y=d.getUTCFullYear(),m=d.getUTCMonth();
  const start=period==='day'?Math.floor(now/86400000)*86400000:Date.UTC(y,m,1);
  return {start,reset:period==='day'?start+86400000:Date.UTC(y,m+1,1)};
}
const baseline=(p,start)=>p.started===start?p.baseline:0;
const zero=p=>p&&p.input===0&&p.output===0&&(p.cached==null||p.cached===0);
function direct(db,route){
  if(typeof route!=='string'||route.length>128||!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_@:+.-][a-zA-Z0-9_@:+./-]*$/.test(route))return;
  const m=db.prepare('SELECT m.*,c.cached,p.enabled ready FROM ai_models m JOIN ai_providers p ON p.name=m.provider LEFT JOIN ai_cache_rates c USING(route) WHERE route=?').get(route);
  return m?.ready&&m.enabled&&zero(m)?m:null;
}
function inventory(db,now){
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='evaluation_status'").get())return;
  const snapshot=db.prepare('SELECT at,report FROM evaluation_status WHERE id=1').get();
  if(!snapshot)return;
  try{
    const {targets,lab}=JSON.parse(snapshot.report);
    if(!Array.isArray(targets)||!targets.every(t=>typeof t?.model==='string'&&typeof t.fingerprint==='string'&&
       (t.windows==null||Array.isArray(t.windows)&&t.windows.every(w=>w&&typeof w==='object'))))return;
    return {at:snapshot.at,fallbackOff:lab?.fallbackOff===true,globalFallback:lab?.globalFallback,
      identified:typeof lab?.token==='string'&&/^[a-f0-9]{64}$/.test(lab.token),
      fresh:Number.isSafeInteger(snapshot.at)&&now-snapshot.at<=600000&&snapshot.at<=now+60000,targets};
  }catch{return}
}
// This is a restriction on chat-completion destinations, not a promise
// about the price of any combo member. A signed, current inventory must
// identify the exact managed combo name. Neither staging nor test pools
// qualify. The direct-request emergency switch is separate from the global
// combo fallback, which must be explicitly off. Light is the managed Agent
// projection for simple/summary work, not itself a user task kind.
const managedCombos=new Set(['chat','agent',...['light',...kinds].map(k=>'lord-ir-'+k)]);
function comboRoutes(roster){
  const routes=new Set();
  if(!roster?.fresh||!roster.identified||roster.globalFallback!==false)return routes;
  const targets=targetList(roster.targets);
  if(targets.length!==roster.targets.length)return routes;
  for(const target of targets)for(const route of target.routes){
    if(managedCombos.has(route))routes.add(route);
  }
  return routes;
}
const comboPlan=(db,plan)=>!!db.prepare('SELECT 1 FROM combo_only_plans WHERE plan=?').get(plan);
function guardCombo(db,p,now){
  // These two generation endpoints use their own catalog. Strict direct
  // pool checks below still apply, including to image and video requests.
  if(p.channel==='image'||p.channel==='video'||!comboPlan(db,p.plan))return;
  if(!comboRoutes(inventory(db,now)).has(p.route))gate();
}
function comboPreview(db,roster,now){
  const allowed=comboRoutes(roster),blocked=new Map();
  const add=({plan,route})=>{
    if(!allowed.has(route))blocked.set(JSON.stringify([plan,route]),{plan,route});
  };
  // A rule can fall back to its base when disabled or unhealthy. Keep both
  // in the preview. Vision always uses its explicit pin, never a task rule.
  const channels=db.prepare("SELECT 1 FROM pragma_table_info('ai_access') WHERE name='channel'").get();
  const entries=db.prepare(`SELECT plan,route FROM ai_access WHERE enabled=1
    UNION SELECT a.plan,r.route FROM ai_access a JOIN ai_routing r ON a.route=r.base
      WHERE a.enabled=1 ${channels?"AND a.channel!='vision'":''}`).all();
  for(const row of entries)add(row);
  const has=name=>db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
  if(has('ai_overrides')){
    // Reuse the same active subscription precedence as invocation selection.
    // For an older schema without entitlement data, conservatively include
    // each possible plan. Never expose which account holds the override.
    const exact=has('memberships')&&has('billing_sources');
    const overrides=db.prepare(`SELECT a.plan,o.owner,o.route FROM ai_overrides o
      JOIN ai_access a ON ${channels?'a.channel=o.channel':'1'}
      WHERE o.enabled=1 AND a.enabled=1`).iterate();
    const owners=new Map();
    for(const row of overrides){
      if(allowed.has(row.route))continue;
      if(exact&&!owners.has(row.owner))owners.set(row.owner,membershipFor(db,row.owner,now).code);
      if(!exact||owners.get(row.owner)===row.plan)add(row);
    }
  }
  const comboBlocked=[...blocked.values()].sort((a,b)=>a.plan.localeCompare(b.plan)||a.route.localeCompare(b.route));
  return {comboReady:allowed.size>0,comboBlocked};
}
// A local zero policy limits the customer's charge. A strict plan also needs
// current proof for this exact upstream connection, including a zero tariff
// independently confirmed by the operator. Do not infer a free tier by name.
function strictBlocker(db,route,roster,now){
  if(!roster?.fresh||!roster.identified||!roster.targets.length)return 'inventory';
  if(!roster.fallbackOff||roster.globalFallback!==false)return 'fallback';
  const matches=roster.targets.filter(t=>t.model.toLowerCase()===route.toLowerCase());
  const target=matches[0];
  if(matches.length!==1||target.model!==route||!/^[a-f0-9]{64}$/.test(target.fingerprint)||
     !db.prepare('SELECT 1 FROM free_route_binding WHERE route=? AND fingerprint=?').get(route,target.fingerprint))return 'binding';
  if(target.incomplete||target.uncertain||target.tariff||!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='ai_tariffs'").get())return 'rate';
  const rates=db.prepare(`SELECT prompt,completion,cache,author FROM ai_tariffs WHERE resolved=? AND fingerprint=?
    AND revoked IS NULL AND since<=? AND until>? LIMIT 2`).all(route,target.fingerprint,now,now);
  const r=rates[0];
  if(rates.length!==1||!r.author||r.prompt!==0||r.completion!==0||r.cache!==0)return 'rate';
  if(!target.windows?.length||target.windows.some(w=>!Number.isFinite(w.percent)||w.percent<=0||w.percent>100||
    !Number.isSafeInteger(w.at)||w.at>now+60000||w.at<now-86400000||
    (w.reset===null?w.at<now-600000:!Number.isSafeInteger(w.reset)||w.reset<=now)))return 'quota';
  if(db.prepare('SELECT 1 FROM free_price_incidents JOIN free_routes USING(pool) WHERE route=?').get(route))return 'charge';
  return null;
}
function inspectRoute(db,route,roster){
  const old=db.prepare('SELECT fingerprint FROM free_route_binding WHERE route=?').get(route);
  const matches=roster?.targets.filter(t=>t.model.toLowerCase()===route.toLowerCase())??[];
  if(!matches.length)return old?{stale:true}:{};
  const current=matches[0];
  const unavailable=!roster.fresh||!roster.fallbackOff||matches.length!==1||!!current.uncertain||!!current.tariff||current.windows?.some(w=>w.percent<=0);
  return {fingerprint:current.fingerprint,unavailable,stale:unavailable||old?.fingerprint!==current.fingerprint};
}
function bindRoute(db,route,now,expected){
  const state=inspectRoute(db,route,inventory(db,now));
  if((expected??null)!==(state.fingerprint??null)||state.unavailable||state.stale&&!state.fingerprint)fail(409,'stale');
  if(state.fingerprint&&db.prepare(`SELECT 1 FROM free_route_binding b JOIN free_routes r USING(route)
      WHERE b.fingerprint=? AND r.pool<>(SELECT pool FROM free_routes WHERE route=?)`).get(state.fingerprint,route))fail(409,'conflict');
  if(state.fingerprint)db.prepare('INSERT OR REPLACE INTO free_route_binding VALUES(?,?)').run(route,state.fingerprint);
}
function poolFor(db,p){
  const row=p.route&&db.prepare('SELECT p.*,r.provider FROM free_routes r JOIN free_pools p USING(pool) WHERE r.route=? AND NOT EXISTS (SELECT 1 FROM free_disabled d WHERE d.pool=p.pool)').get(p.route);
  if(!row&&db.prepare('SELECT 1 FROM free_plans WHERE plan=?').get(p.plan))gate();
  return row;
}
// Used in non-metered legacy mode. A protected policy must never be
// dispatched if the signed per-invocation hold path is unavailable.
export function guardLegacy(db,p,now=Date.now()){
  guardCombo(db,p,now);
  if(poolFor(db,p))gate();
  return p;
}
export function reserveProvider(db,id,p,expected,output,now){
  guardCombo(db,p,now);
  const pool=poolFor(db,p);
  if(!pool)return output;
  const roster=inventory(db,now),verified=inspectRoute(db,p.route,roster);
  const strict=db.prepare('SELECT 1 FROM free_plans WHERE plan=?').get(p.plan);
  if(pool.paused||verified.stale||pool.provider!==p.provider||!zero(p)||direct(db,p.route)?.provider!==p.provider||
     strict&&strictBlocker(db,p.route,roster,now))gate();
  const {start}=cycle(pool.period,now);
  const key=[pool.pool,start];
  db.prepare('INSERT OR IGNORE INTO free_periods(pool,start) VALUES(?,?)').run(...key);
  const state=db.prepare('SELECT * FROM free_periods WHERE pool=? AND start=?').get(...key);
  // Never reopen a pool on a delayed/rejected/missing receipt. Refuse to
  // borrow next period's quota while an older hold has not been settled.
  if(state.uncertain||db.prepare('SELECT 1 FROM free_receipts WHERE pool=? AND start<>? LIMIT 1').get(...key))gate();
  const remaining=pool.cap-baseline(pool,start)-state.spent-state.holds;
  const reserve=pool.unit==='requests'?1:pool.reserve;
  if(remaining<reserve)exhausted();
  if(pool.unit==='tokens'){
    output=Math.min(output,reserve-expected);
    if(output<1)exhausted();
  }
  db.prepare('UPDATE free_periods SET holds=holds+?,calls=calls+1 WHERE pool=? AND start=?').run(reserve,...key);
  db.prepare('INSERT INTO free_receipts VALUES(?,?,?,?,?)').run(id,...key,reserve,now);
  db.prepare('INSERT INTO free_evidence VALUES(?,?,?,?)').run(id,pool.pool,p.route,now);
  if(strict)db.prepare('INSERT INTO free_strict_calls VALUES(?,?)').run(id,verified.fingerprint);
  return output;
}
// Observations can arrive before or after settlement. A provider returning
// any fallback or an unexpected identity is evidence of configuration drift.
// Stop future dispatches until an operator has reviewed the upstream account.
export function quotaEvidence(db){
  // A delayed charge on a strict call invalidates that connection for
  // strict traffic. An operator can acknowledge it after upstream review.
  db.exec(`CREATE TRIGGER IF NOT EXISTS free_price_incident AFTER INSERT ON ai_omni_costs
    WHEN NEW.units>0 AND EXISTS(SELECT 1 FROM free_strict_calls s JOIN free_evidence b USING(id)
      JOIN free_route_binding r ON r.route=b.route AND r.fingerprint=s.fingerprint WHERE s.id=NEW.work)
    BEGIN
      INSERT OR REPLACE INTO free_price_incidents SELECT pool,NEW.at FROM free_evidence WHERE id=NEW.work;
      UPDATE free_version SET revision=revision+1;
    END`);
  for(const event of ['INSERT','UPDATE OF model,fallbacks']){
    db.exec(`CREATE TRIGGER IF NOT EXISTS free_incident_${event==='INSERT'?'insert':'update'}
      AFTER ${event} ON model_observations
      WHEN EXISTS (SELECT 1 FROM free_evidence b WHERE b.id=NEW.work AND
        (NEW.fallbacks>0 OR (NEW.model IS NOT NULL AND b.route<>NEW.model COLLATE NOCASE)))
      BEGIN
        UPDATE free_pools SET paused=1 WHERE pool=(SELECT pool FROM free_evidence WHERE id=NEW.work);
        INSERT OR REPLACE INTO free_incidents(pool,at) SELECT pool,NEW.at FROM free_evidence WHERE id=NEW.work;
        UPDATE free_version SET revision=revision+1;
      END`);
  }
}
export function settleProvider(db,id,usage,now=Date.now()){
  const r=db.prepare('SELECT r.*,p.period,p.unit FROM free_receipts r JOIN free_pools p USING(pool) WHERE id=?').get(id);
  if(!r)return;
  const valid=x=>Number.isSafeInteger(x)&&x>=0&&x<=20000000;
  const input=usage?.prompt_tokens??usage?.input_tokens,output=usage?.completion_tokens??usage?.output_tokens;
  const sum=valid(input)&&valid(output)?input+output:null,total=usage?.total_tokens??sum;
  const known=valid(total)&&total>0&&(sum==null?input==null&&output==null:total===sum)&&
    (usage?.prompt_tokens==null||usage.input_tokens==null||usage.prompt_tokens===usage.input_tokens)&&
    (usage?.completion_tokens==null||usage.output_tokens==null||usage.completion_tokens===usage.output_tokens);
  // Custom units (including Neurons) consume the complete operator ceiling.
  // A token that is cheap in one model can have a different cost in another.
  const amount=r.unit==='tokens'&&known?total:r.amount;
  const uncertain=Number(!known||amount>r.amount);
  db.prepare('UPDATE free_periods SET holds=holds-?,spent=spent+?,uncertain=uncertain+? WHERE pool=? AND start=?')
    .run(r.amount,amount,uncertain,r.pool,r.start);
  // A call straddling a UTC reset may have been billed on either side.
  const start=cycle(r.period,now).start;
  if(start>r.start)db.prepare(`INSERT INTO free_periods(pool,start,spent,uncertain) VALUES(?,?,?,?)
    ON CONFLICT(pool,start) DO UPDATE SET spent=spent+excluded.spent,uncertain=uncertain+excluded.uncertain`)
    .run(r.pool,start,amount,uncertain);
  db.prepare('DELETE FROM free_receipts WHERE id=?').run(id);
}
export function sweepProviders(db,now){
  db.prepare('DELETE FROM free_evidence WHERE id IN (SELECT id FROM free_expiry WHERE expires<?)').run(now);
  for(const row of db.prepare('SELECT id FROM free_receipts WHERE created<? LIMIT 1000').all(now-600000))
    settleProvider(db,row.id,null,now);
}
const revision=db=>db.prepare('SELECT revision FROM free_version').get().revision;
export function providerReport(db,live,now){
  const roster=inventory(db,now);
  const strict=db.prepare('SELECT plan FROM free_plans ORDER BY plan').all().map(r=>r.plan);
  const comboOnly=db.prepare('SELECT plan FROM combo_only_plans ORDER BY plan').all().map(r=>r.plan);
  const pools=db.prepare('SELECT * FROM free_pools ORDER BY pool').all().map(p=>{
    const {start,reset}=cycle(p.period,now);
    const x=db.prepare('SELECT * FROM free_periods WHERE pool=? AND start=?').get(p.pool,start)
      ??{spent:0,holds:0,uncertain:0,calls:0};
    const targets=db.prepare('SELECT * FROM free_routes WHERE pool=? ORDER BY route').all(p.pool);
    const routes=targets.map(t=>t.route);
    const strictBlocks=routes.map(route=>({route,reason:strictBlocker(db,route,roster,now)})).filter(x=>x.reason);
    const stale=targets.some(t=>direct(db,t.route)?.provider!==t.provider||inspectRoute(db,t.route,roster).stale);
    const warning=db.prepare('SELECT percent FROM free_notice WHERE pool=?').get(p.pool)?.percent??20;
    const old=db.prepare('SELECT 1 FROM free_receipts WHERE pool=? AND start<>? LIMIT 1').get(p.pool,start);
    const opening=baseline(p,start),remaining=Math.max(0,p.cap-opening-x.spent-x.holds);
    const disabled=!!db.prepare('SELECT 1 FROM free_disabled WHERE pool=?').get(p.pool);
    const incident=db.prepare('SELECT at FROM free_incidents WHERE pool=?').get(p.pool)?.at??null;
    const state=disabled?'disabled':!live?'offline':p.paused?'paused':stale?'unverified':old||x.uncertain?'unconfirmed':
      remaining<p.reserve?'exhausted':remaining<=p.cap*warning/100?'low':'ready';
    const chargeAt=db.prepare('SELECT at FROM free_price_incidents WHERE pool=?').get(p.pool)?.at??null;
    return {...p,...x,routes,strictBlocks,chargeAt,warning,disabled,incident,baseline:opening,remaining,state,start,reset};
  });
  const available=db.prepare('SELECT route FROM ai_models WHERE route NOT IN (SELECT route FROM free_routes) ORDER BY route')
    .all().filter(x=>direct(db,x.route)).map(x=>x.route);
  // Preview routes that would be refused. Never change any plan pin.
  const eligible=new Set(pools.filter(p=>['ready','low'].includes(p.state)).flatMap(p=>p.routes.filter(route=>!p.strictBlocks.some(x=>x.route===route))));
  const affected=db.prepare(`SELECT plan,route FROM ai_access WHERE enabled=1
    UNION SELECT a.plan,r.route FROM ai_access a JOIN ai_routing r ON a.route=r.base WHERE a.enabled=1
    ORDER BY plan,route`).all().filter(x=>!eligible.has(x.route));
  const observed=roster?.targets.map(t=>({model:t.model,id:t.fingerprint.slice(0,12),windows:t.windows??[],priced:!!t.tariff}))??[];
  const bindings=Object.fromEntries((roster?.targets??[]).map(t=>[t.model.toLowerCase(),t.fingerprint]));
  return {version:revision(db),bindings,fallbackOff:roster?.fallbackOff,globalFallback:roster?.globalFallback,observed,observedAt:roster?.at??null,fresh:!!roster?.fresh,strict,plans:planCodes(db),pools,available,live,affected,
    comboOnly,...comboPreview(db,roster,now)};
}
// Called in an admin write transaction. Pool identity, calendar, metering
// method and membership cannot be edited to reset consumption mid-cycle.
export function writeProvider(db,d,live,now){
  if(!live)fail(409,'upgrade_pending');
  if(d.version!==revision(db))fail(409,'stale');
  if(d.confirm!==true)fail();
  let target;
  if(d.action==='strict'||d.action==='comboOnly'){
    if(!planCodes(db).includes(d.plan)||typeof d.enabled!=='boolean')fail();
    target=d.plan+'/'+Number(d.enabled);
    if(d.action==='comboOnly'){
      if(d.enabled){
        if(freeOnlyPlan(db,d.plan))fail(409,'conflict');
        const {comboReady,comboBlocked}=comboPreview(db,inventory(db,now),now);
        if(!comboReady)fail(409,'stale');
        if(comboBlocked.some(row=>row.plan===d.plan))fail(409,'conflict');
        db.prepare('INSERT OR IGNORE INTO combo_only_plans VALUES(?)').run(d.plan);
      }else db.prepare('DELETE FROM combo_only_plans WHERE plan=?').run(d.plan);
    }else if(d.enabled){
      if(comboPlan(db,d.plan))fail(409,'conflict');
      if(!db.prepare('SELECT 1 FROM free_pools WHERE paused=0 AND pool NOT IN (SELECT pool FROM free_disabled)').get())fail();
      db.prepare('INSERT OR IGNORE INTO free_plans VALUES(?)').run(d.plan);
    }else db.prepare('DELETE FROM free_plans WHERE plan=?').run(d.plan);
  }else{
    if(typeof d.pool!=='string'||!/^[a-z0-9][a-z0-9._-]{0,46}$/i.test(d.pool))fail();
    const pool=d.pool.toLowerCase(),p=db.prepare('SELECT * FROM free_pools WHERE pool=?').get(pool);
    if(d.action==='create'){
      if(p||!['day','month'].includes(d.period)||!['requests','tokens','units'].includes(d.unit)||
         !Array.isArray(d.routes)||!d.routes.length||d.routes.length>128||new Set(d.routes).size!==d.routes.length)fail();
      const start=cycle(d.period,now).start;
      if(start!==d.start)fail(409,'stale');
      const reserve=d.unit==='requests'?1:limit(d.reserve);
      if(!reserve||!limit(d.cap)||reserve>d.cap||limit(d.baseline)>d.cap)fail();
      db.prepare('INSERT INTO free_pools VALUES(?,?,?,?,?,0,?,?)').run(pool,d.period,d.unit,d.cap,reserve,d.baseline,start);
      for(const route of d.routes){
        const m=direct(db,route);
        if(!m||db.prepare('SELECT 1 FROM free_routes WHERE route=?').get(route))fail();
        db.prepare('INSERT INTO free_routes VALUES(?,?,?)').run(route,pool,m.provider);
        bindRoute(db,route,now,d.bindings?.[route.toLowerCase()]);
      }
      target=[pool,d.unit,d.cap,d.baseline,reserve,d.period].join('/');
    }else if(d.action==='disable'&&p){
      if(d.release!==true||db.prepare('SELECT 1 FROM free_receipts WHERE pool=?').get(pool))fail();
      db.prepare('INSERT OR IGNORE INTO free_disabled VALUES(?)').run(pool);
      target=pool;
    }else if(d.action==='update'&&p){
      if(typeof d.paused!=='boolean')fail();
      const start=cycle(p.period,now).start;
      if(start!==d.start)fail(409,'stale');
      if(limit(d.baseline)<baseline(p,start)||limit(d.cap)<p.reserve)fail();
      db.prepare('DELETE FROM free_disabled WHERE pool=?').run(pool);
      if(!d.paused){
        const roster=inventory(db,now);
        for(const {route} of db.prepare('SELECT route FROM free_routes WHERE pool=?').all(pool)){
          const state=inspectRoute(db,route,roster);
          if(state.stale){
            if(!state.fingerprint||d.rebind!==true)fail(409,'stale');
            bindRoute(db,route,now,d.bindings?.[route.toLowerCase()]);
          }
        }
        if(db.prepare('SELECT 1 FROM free_price_incidents WHERE pool=?').get(pool)){
          if(d.rebind!==true)fail(409,'stale');
          db.prepare('DELETE FROM free_price_incidents WHERE pool=?').run(pool);
        }
        db.prepare('DELETE FROM free_incidents WHERE pool=?').run(pool);
      }
      db.prepare('UPDATE free_pools SET paused=?,cap=?,baseline=?,started=? WHERE pool=?')
        .run(Number(d.paused),d.cap,d.baseline,start,pool);
      target=[pool,d.cap,d.baseline,Number(d.paused)].join('/');
    }else fail();
    if(d.warning!==undefined&&['create','update'].includes(d.action)){
      if(limit(d.warning)>100)fail();
      db.prepare('INSERT OR REPLACE INTO free_notice VALUES(?,?)').run(pool,d.warning);
      target+='/warn-'+d.warning;
    }
  }
  db.prepare('UPDATE free_version SET revision=revision+1').run();
  return target;
}
