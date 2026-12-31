import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {quotaSchema} from '../lib/free-quota.mjs';
import {priceSchema} from '../lib/price-evidence.mjs';
import {freePlan} from '../lib/subscriptions.mjs';
import {acceptanceEvidence,setupBrowserEvidence,trackedBrowserControl} from '../lib/acceptance-evidence.mjs';

const now=Date.UTC(2027,0,2,12),day=86400000;
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  return db;
}

test('an absent log and production device quality remain unknown, never an implicit pass',t=>{
  const db=fixture(t);
  db.exec('PRAGMA query_only=ON');
  assert.deepEqual(acceptanceEvidence(db,now),{connections:null,browser:null,quota:null,physicalVoice:null});
  assert.throws(()=>acceptanceEvidence(db,NaN));
});

test('only retained provider access is counted, local disconnect and current links are distinct',t=>{
  const db=fixture(t);
  db.exec(`CREATE TABLE work_accounts(owner TEXT,provider TEXT,credential TEXT,PRIMARY KEY(owner,provider));
    CREATE TABLE work_account_activity(owner TEXT,provider TEXT,connected INTEGER,accessed INTEGER,
      disconnected INTEGER,PRIMARY KEY(owner,provider));
    INSERT INTO work_accounts VALUES ('secret1','gmail','secret1'), ('secret2','gmail','secret2'),
      ('secret3','drive','secret3'), ('secret4','github','secret4'), ('secret7','gmail','secret7');
    INSERT INTO work_account_activity VALUES
      ('secret1','gmail',${now-day},${now},NULL),
      ('secret2','gmail',${now},${now-1},NULL),
      ('secret3','drive',${now-10*day},${now-7*day-1},NULL),
      ('secret4','github',${now-day},${now+1},NULL),
      ('secret5','github',${now-3*day},${now-2*day},${now-day}),
      ('secret6','drive',NULL,NULL,${now-day}),
      ('secret8','other',NULL,NULL,${now-day});
    PRAGMA query_only=ON;`);
  const summary=acceptanceEvidence(db,now);
  assert.deepEqual(summary.connections,{
    gmail:{linked:3,accessed:1,disconnected:0,accessThenDisconnect:0},
    drive:{linked:1,accessed:0,disconnected:1,accessThenDisconnect:0},
    github:{linked:1,accessed:0,disconnected:1,accessThenDisconnect:1}
  });
  assert.doesNotMatch(JSON.stringify(summary),/secret|credential|other/);
});

test('navigation evidence is not a handoff, return or a voice measurement',t=>{
  const db=fixture(t);
  db.exec(`CREATE TABLE agent_tab_opens(seq INTEGER PRIMARY KEY,created INTEGER);
    CREATE TABLE agent_tab_loads(opened INTEGER PRIMARY KEY,created INTEGER);
    INSERT INTO agent_tab_opens VALUES(1,${now-day}),(2,${now-2*day}),(3,${now-8*day}),(4,${now-day});
    INSERT INTO agent_tab_loads VALUES(1,${now}),(3,${now-day}),(4,${now+1});`);
  assert.deepEqual(acceptanceEvidence(db,now).browser,
    {tabOpened:3,tabLoaded:1,handoffs:null,privateOpened:null,returns:null,controlErrors:null});
});

test('successful control evidence never records waiting, retries, secrets or identity and expires by UTC date',async t=>{
  const db=fixture(t);
  let clock=now;
  setupBrowserEvidence(db,clock);
  let calls=0;
  const dispatch=async(action,data)=>assert.equal(await trackedBrowserControl(db,action,async()=>{
    calls++;return data;
  },()=>clock),data);
  await dispatch('handoff',{mode:'busy',paused:true});
  await dispatch('private',{mode:'waiting'});
  await dispatch('private',{mode:'private',paused:true,proof:'secret'});
  await dispatch('extend',{mode:'private',paused:true});
  await dispatch('resume',{mode:'off',paused:false});
  await dispatch('status',{mode:'off',paused:false});
  await dispatch('resume',{mode:'off',paused:true});
  const failure=error=>trackedBrowserControl(db,'handoff',()=>{calls++;throw error},()=>clock);
  for(const code of ['handoff_starting','runtime_unavailable','login']){
    const error=Object.assign(Error('secret'),{code});
    await assert.rejects(failure(error),e=>e===error);
  }
  assert.equal(calls,10);
  assert.deepEqual(acceptanceEvidence(db,clock).browser,
    {tabOpened:null,tabLoaded:null,handoffs:1,privateOpened:1,returns:1,controlErrors:2});
  clock+=7*day;
  await dispatch('private',{mode:'private',paused:true});
  assert.equal(db.prepare('SELECT count(*) n FROM browser_control_days').get().n,1);
  assert.deepEqual(acceptanceEvidence(db,clock).browser,
    {tabOpened:null,tabLoaded:null,handoffs:0,privateOpened:1,returns:0,controlErrors:0});
  db.exec('PRAGMA query_only=ON');
  await dispatch('resume',{mode:'off',paused:false});
  assert.equal(calls,12);
});

function quotaFixture(t){
  const db=fixture(t);
  quotaSchema(db);
  db.exec(`CREATE TABLE plans(code TEXT PRIMARY KEY);
    CREATE TABLE ai_ledger(work TEXT PRIMARY KEY,plan TEXT,created INTEGER);
    CREATE INDEX ai_by_date ON ai_ledger(created);
    CREATE TABLE ai_access(plan TEXT,route TEXT,enabled INTEGER);
    CREATE TABLE ai_routing(base TEXT,route TEXT);
    CREATE TABLE ai_providers(name TEXT PRIMARY KEY,enabled INTEGER);
    CREATE TABLE ai_models(route TEXT PRIMARY KEY,provider TEXT,enabled INTEGER,input INTEGER,output INTEGER);
    CREATE TABLE ai_cache_rates(route TEXT PRIMARY KEY,cached INTEGER);
    CREATE TABLE evaluation_status(id INTEGER PRIMARY KEY,at INTEGER,report TEXT);
    INSERT INTO ai_providers VALUES('vendor',1);
    INSERT INTO ai_models VALUES('future/local','vendor',1,0,0);
    INSERT INTO plans VALUES('${freePlan}'),('NewPlan');
    INSERT INTO free_plans VALUES('NewPlan');
    INSERT INTO free_pools VALUES('pool','day','requests',10,1,0,0,0);
    INSERT INTO free_routes VALUES('future/local','pool','vendor');`);
  priceSchema(db);
  const fp='f'.repeat(64);
  db.prepare("INSERT INTO free_route_binding VALUES('future/local',?)").run(fp);
  db.prepare(`INSERT INTO ai_tariffs(resolved,fingerprint,since,until,prompt,completion,cache,source,author,added)
      VALUES('future/local',?,?,?,0,0,0,'verified','secret',?)`).run(fp,now-day,now+day,now);
  db.prepare("INSERT INTO evaluation_status VALUES(1,?,?)").run(now,JSON.stringify({
    targets:[{model:'future/local',fingerprint:fp,windows:[{at:now,percent:90,reset:now+day}]}],
    lab:{token:'c'.repeat(64),fallbackOff:true,globalFallback:false}
  }));
  return db;
}

test('strict reservations, default free ledger and confirmed OmniRoute charge counts use separate denominators',t=>{
  const db=quotaFixture(t);
  for(const [id,plan,price,stamp] of [['normal',freePlan,30,now],['held',freePlan,null,now],
    ['positive','NewPlan',1,now],['noPrice',freePlan,null,now],['zero',freePlan,0,now-day],['old',freePlan,20,now-8*day]]){
    if(id!=='held')db.prepare('INSERT INTO ai_ledger VALUES(?,?,?)').run(id,plan,stamp);
    if(id!=='normal'){
      db.prepare("INSERT INTO free_evidence VALUES(?,'pool','future/local',?)").run(id,stamp);
      db.prepare("INSERT INTO free_strict_calls VALUES(?,?)").run(id,'f'.repeat(64));
    }
    if(price!==null)db.prepare("INSERT INTO ai_omni_costs VALUES(?,?,'provider',?,'future/local',?)").run(id,id,price,stamp);
  }
  const quota=acceptanceEvidence(db,now).quota;
  assert.deepEqual(quota,{plans:2,strictPlans:1,freePlanStrict:false,pools:1,protectedRoutes:1,eligibleRoutes:1,
    routeIncidents:0,chargeIncidents:0,strictHolds:4,strictPriced:2,strictPositive:1,strictNoPrice:2,
    freePlanCalls:3,freePlanProtected:2,freePlanPositive:1,freePlanNoPrice:1});
  assert.equal(acceptanceEvidence(db,now+day).quota.eligibleRoutes,0);
  db.exec(`INSERT INTO free_price_incidents VALUES('pool',${now});
    INSERT INTO free_incidents VALUES('pool',${now});
    INSERT INTO free_plans VALUES('${freePlan}');
    PRAGMA query_only=ON;`);
  const report=acceptanceEvidence(db,now);
  assert.deepEqual(report.quota,{...quota,strictPlans:2,chargeIncidents:1,routeIncidents:1,freePlanStrict:true,eligibleRoutes:0});
  assert.doesNotMatch(JSON.stringify(report),/secret|vendor|future|ffff|NewPlan/);
});

test('missing historical prices or oversized samples never certify zero exposure',t=>{
  const db=quotaFixture(t);
  db.exec(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<50001)
    INSERT INTO ai_ledger SELECT x,'${freePlan}',${now} FROM n`);
  assert.equal(acceptanceEvidence(db,now).quota.freePlanCalls,null);
  db.exec('DROP TABLE ai_omni_costs');
  const {quota}=acceptanceEvidence(db,now);
  assert.equal(quota.strictPositive,null);
  assert.equal(quota.freePlanPositive,null);
  assert.equal(quota.strictPlans,1);
});
