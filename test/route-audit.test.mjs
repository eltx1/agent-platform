import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {routeAudit} from '../lib/route-audit.mjs';

const now=1800000000000,since=now-1000;
const target={model:'future/private',fingerprint:'a'.repeat(64),routes:['chat','lord-ir-example']};
const lab={token:'b'.repeat(64),globalFallback:false,fallbackOff:false};
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE ai_ledger(work TEXT PRIMARY KEY,route TEXT,created INTEGER);
    CREATE INDEX ai_by_date ON ai_ledger(created);
    CREATE TABLE evaluation_status(id INTEGER PRIMARY KEY,at INTEGER,report TEXT);`);
  return db;
}
function inventory(db,at=now,report={lab,targets:[target]}){
  db.prepare('INSERT OR REPLACE INTO evaluation_status VALUES(1,?,?)').run(at,JSON.stringify(report));
}
test('current exact selections, resolved models and positive observations are independent call counts',t=>{
  const db=fixture(t);
  inventory(db);
  db.exec(`CREATE TABLE relay_timings(work TEXT PRIMARY KEY,combo INTEGER);
    CREATE TABLE model_observations(work TEXT PRIMARY KEY,kind TEXT,model TEXT,fallbacks INTEGER);
    INSERT INTO ai_ledger VALUES('work-secret','chat',${since}),('m2','lord-ir-example',${now}),
      ('m3','future/private',${now}),('m4','future/other',${now}),('m5','CHAT',${now}),
      ('m6','lord-ir-unknown',${now}),('m7',NULL,${now}),('past','chat',${since-1}),('next','chat',${now+1});
    INSERT INTO relay_timings VALUES('work-secret',1),('m2',0),('m3',0),('m4',1),('past',1);
    INSERT INTO model_observations VALUES('work-secret','simple','future/private',3),('m2','summary',NULL,0),
      ('m4','simple','future/other',0),('next','review','private/name',1);
    PRAGMA query_only=ON;`);
  const report=routeAudit(db,since,now);
  assert.deepEqual(report,{total:7,resolved:2,unresolved:5,comboSelections:2,directSelections:1,unknownSelections:4,
    observedCombos:2,observedFallbacks:1,inventoryFresh:true,globalFallbackOff:true,emergencyFallbackOff:false});
  assert(Object.values(report).every(x=>typeof x==='number'||typeof x==='boolean'));
  assert.doesNotMatch(JSON.stringify(report),/private|secret|future|aaaaaa|bbbbbb/);
});

test('missing or stale inventories, duplicate receipts, unsupported aliases and collisions cannot classify routes',t=>{
  const db=fixture(t);
  db.exec(`INSERT INTO ai_ledger VALUES('w','future/private',${now})`);
  function check(){
    const r=routeAudit(db,since,now);
    assert.deepEqual(r,{total:1,resolved:0,unresolved:1,comboSelections:0,directSelections:0,unknownSelections:1,
      observedCombos:null,observedFallbacks:null,inventoryFresh:false,globalFallbackOff:null,emergencyFallbackOff:null});
  }
  check();
  inventory(db,now-600001);check();
  inventory(db,now+60001);check();
  inventory(db,now,{lab:{},targets:[target]});check();
  inventory(db,now,{lab,targets:[target,target]});check();
  db.exec("UPDATE evaluation_status SET report='broken'");check();
  inventory(db,now,{lab,targets:[{...target,routes:[target.model]}]});
  assert.equal(routeAudit(db,since,now).unknownSelections,1);
  inventory(db,now-600000,{lab:{...lab,globalFallback:true,fallbackOff:true},targets:[target,
    {...target,fingerprint:'e'.repeat(64)}]});
  const r=routeAudit(db,since,now);
  assert.equal(r.directSelections,1);
  assert.equal(r.globalFallbackOff,false);
  assert.equal(r.emergencyFallbackOff,true);
});

test('archived, router and identity evidence resolve once, legacy duplicates never multiply calls',t=>{
  const db=fixture(t);
  db.exec(`CREATE TABLE finance_models(work TEXT PRIMARY KEY,model TEXT);
    CREATE TABLE ai_omni_costs(work TEXT PRIMARY KEY,model TEXT);
    CREATE TABLE ai_call_identity(work TEXT PRIMARY KEY,resolved TEXT,fingerprint TEXT);
    CREATE TABLE relay_timings(work TEXT,combo INTEGER);
    INSERT INTO ai_ledger VALUES('a','chat',${now}),('b','agent',${now}),('c','test',${now}),('d','test',${now});
    INSERT INTO finance_models VALUES('a','m1');
    INSERT INTO ai_omni_costs VALUES('a','m1'),('b','m2');
    INSERT INTO ai_call_identity VALUES('c','m3','valid'),('d','m4','');
    INSERT INTO relay_timings VALUES('a',1),('a',1);`);
  const r=routeAudit(db,now,now);
  assert.equal(r.total,4);
  assert.equal(r.resolved,3);
  assert.equal(r.unresolved,1);
  assert.equal(r.observedCombos,null);
  assert.equal(r.unknownSelections,4);
});

test('invalid and partial windows stay unavailable instead of silently dropping rows',t=>{
  const db=fixture(t);
  assert.equal(routeAudit(db,since,now).total,0);
  assert.equal(routeAudit(db,now,since),null);
  assert.equal(routeAudit(db,0,NaN),null);
  db.exec(`WITH RECURSIVE rows(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM rows WHERE n<50001)
    INSERT INTO ai_ledger SELECT n,'chat',${now} FROM rows`);
  assert.equal(routeAudit(db,since,now),null);
  db.exec('DROP TABLE ai_ledger');
  assert.equal(routeAudit(db,since,now),null);
});
