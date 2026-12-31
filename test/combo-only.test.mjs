import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {quotaSchema,guardLegacy,reserveProvider,providerReport,writeProvider} from '../lib/free-quota.mjs';

const now=1800000000000,plan='FuturePlan';
const lab={token:'a'.repeat(64),globalFallback:false,fallbackOff:false};
const target={model:'other/generation',fingerprint:'f'.repeat(64),
  routes:['chat','agent','lord-ir-light','lord-ir-review','lord-ir-coding','lord-lab','lord-ir-unknown'],
  windows:[],tariff:{input:1,output:4}};
function snapshot(db,at=now,report={targets:[target],lab}){
  db.prepare('INSERT OR REPLACE INTO evaluation_status VALUES(1,?,?)').run(at,JSON.stringify(report));
}
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE plans(code TEXT PRIMARY KEY);
    INSERT INTO plans VALUES('FuturePlan'),('Other');
    CREATE TABLE evaluation_status(id INTEGER PRIMARY KEY,at INTEGER,report TEXT);
    CREATE TABLE ai_providers(name TEXT PRIMARY KEY,enabled INTEGER);
    CREATE TABLE ai_models(route TEXT PRIMARY KEY,provider TEXT,enabled INTEGER,input INTEGER,output INTEGER);
    CREATE TABLE ai_cache_rates(route TEXT PRIMARY KEY,cached INTEGER);
    CREATE TABLE ai_access(plan TEXT,channel TEXT,route TEXT,enabled INTEGER);
    CREATE TABLE ai_routing(base TEXT,kind TEXT,route TEXT);
    CREATE TABLE ai_overrides(owner TEXT,channel TEXT,route TEXT,enabled INTEGER);
    CREATE TABLE memberships(user TEXT PRIMARY KEY,plan TEXT,until INTEGER);
    CREATE TABLE billing_sources(user TEXT,plan TEXT,until INTEGER);
    CREATE TABLE billing_priorities(plan TEXT PRIMARY KEY,priority INTEGER);
    INSERT INTO ai_providers VALUES('Gateway',1);
    INSERT INTO ai_models VALUES('chat','Gateway',1,NULL,NULL),('other/generation','Gateway',1,0,0);
    INSERT INTO ai_access VALUES('FuturePlan','chat','chat',1),('FuturePlan','vision','chat',1),
      ('FuturePlan','agent','agent',1),('Other','chat','other/generation',1);
    INSERT INTO ai_routing VALUES('agent','simple','lord-ir-light'),('chat','review','lord-ir-review');`);
  quotaSchema(db);
  snapshot(db);
  return db;
}
const preview=db=>providerReport(db,true,now);
const write=(db,changes={},live=true)=>writeProvider(db,{action:'comboOnly',plan,enabled:true,confirm:true,version:0,...changes},live,now);
const reserve=(db,p,at=now)=>reserveProvider(db,'id',p,20,77,at);
const denied={status:403,code:'service_disabled'};
const stale={status:409,code:'stale'},conflict={status:409,code:'conflict'};

test('optional policy permits only signed managed chat-completion combos for one plan, regardless of member price',t=>{
  const db=fixture(t);
  const report=preview(db);
  assert.equal(report.comboReady,true);
  assert.deepEqual(report.comboOnly,[]);
  assert.deepEqual(report.comboBlocked,[{plan:'Other',route:'other/generation'}]);
  const direct={plan,channel:'chat',route:target.model};
  assert.equal(reserve(db,direct),77);
  assert.equal(write(db),plan+'/1');
  quotaSchema(db);
  assert.deepEqual(preview(db).comboOnly,[plan]);
  for(const route of ['chat','agent','lord-ir-light','lord-ir-coding','lord-ir-review']){
    const p={...direct,route};
    assert.equal(guardLegacy(db,p,now),p);
    assert.equal(reserve(db,p),77);
  }
  for(const route of [target.model,'chat ','CHAT','lord-ir-unknown','lord-lab','lord-ir-browser','lord-test-random','']){
    for(const channel of ['chat','agent','vision','review']){
      const p={...direct,route,channel};
      assert.throws(()=>guardLegacy(db,p,now),denied);
      assert.throws(()=>reserve(db,p),denied);
    }
  }
  assert.equal(reserve(db,{...direct,plan:'Other'}),77);
  assert.equal(db.prepare('SELECT count(*) n FROM free_evidence').get().n,0);
  assert.equal(preview(db).version,1);
});

test('every invocation checks inventory freshness, identification, exact route and global fallback again',t=>{
  const db=fixture(t),p={plan,channel:'chat',route:'chat'};
  write(db);
  for(const [at,report] of [
    [now-600001],[now+60001],[now,{targets:[target],lab:{...lab,token:''}}],
    [now,{targets:[target],lab:{...lab,globalFallback:true,fallbackOff:true}}],
    [now,{targets:[target],lab:{token:lab.token}}],
    [now,{targets:[{...target,fingerprint:'missing'}],lab}],
    [now,{targets:[target,target],lab}],
    [now,{targets:[{...target,routes:['lord-lab','lord-ir-unknown']}],lab}]
  ]){
    snapshot(db,at,report);
    assert.equal(preview(db).comboReady,false);
    assert.throws(()=>reserve(db,p),denied);
    assert.throws(()=>guardLegacy(db,p,now),denied);
  }
  snapshot(db,now,{targets:[{...target,routes:['agent']}],lab});
  assert.equal(preview(db).comboReady,true);
  assert.throws(()=>reserve(db,p),denied);
  assert.equal(reserve(db,{...p,route:'agent'}),77);
  db.exec('DELETE FROM evaluation_status');
  assert.throws(()=>reserve(db,p),denied);
  assert.equal(write(db,{version:1,enabled:false}),plan+'/0');
  assert.equal(reserve(db,p),77);
  assert.throws(()=>write(db,{version:2}),stale);
});

test('enabling rechecks access, task rules, effective billing and overrides without disclosing accounts',t=>{
  const db=fixture(t);
  db.exec(`INSERT INTO ai_overrides VALUES('private-user','chat','other/generation',1),
      ('private-user','agent','disabled',0),('other-user','chat','unrelated',1);
    INSERT INTO memberships VALUES('private-user','Other',${now}),('other-user','Other',NULL);
    INSERT INTO billing_sources VALUES('private-user','FuturePlan',${now+60}),('private-user','Other',${now+90});
    INSERT INTO billing_priorities VALUES('FuturePlan',2),('Other',1);
    INSERT INTO ai_routing VALUES('chat','coding','new-route');
    INSERT INTO ai_access VALUES('Other','agent','disabled',0);`);
  const blocked=()=>preview(db).comboBlocked.filter(r=>r.plan===plan);
  assert.deepEqual(blocked(),[{plan,route:'new-route'},{plan,route:'other/generation'}]);
  assert(!JSON.stringify(preview(db).comboBlocked).includes('private-user'));
  assert.throws(()=>write(db),conflict);
  db.exec("DELETE FROM ai_routing WHERE route='new-route'");
  assert.throws(()=>write(db),conflict);
  db.exec("UPDATE memberships SET until=NULL WHERE user='private-user'");
  assert.deepEqual(blocked(),[]);
  db.exec("UPDATE ai_access SET route='alien' WHERE channel='vision'");
  assert.throws(()=>write(db),conflict);
  db.exec("UPDATE ai_access SET enabled=0 WHERE channel='vision'");
  assert.equal(write(db),plan+'/1');
});

test('strict and combo-only are mutually exclusive. Separate media calls still obey strict mode',t=>{
  const db=fixture(t);
  db.exec("INSERT INTO free_pools VALUES('one','day','requests',3,1,0,0,0)");
  write(db);
  assert.throws(()=>write(db,{action:'strict',version:1}),conflict);
  for(const channel of ['image','video']){
    const p={plan,channel,route:'direct/media'};
    assert.equal(reserve(db,p),77);
    assert.equal(guardLegacy(db,p,now),p);
  }
  assert.throws(()=>reserve(db,{plan,channel:'other',route:'direct/media'}),denied);
  write(db,{enabled:false,version:1});
  write(db,{action:'strict',version:2});
  assert.throws(()=>write(db,{version:3}),conflict);
  for(const channel of ['image','video']){
    const p={plan,channel,route:'direct/media'};
    assert.throws(()=>reserve(db,p),denied);
    assert.throws(()=>guardLegacy(db,p,now),denied);
  }
});

test('new policy requires existing plan, affirmative confirmation, live mode and fresh revision',t=>{
  const db=fixture(t);
  assert.throws(()=>write(db,{},false),{code:'upgrade_pending'});
  for(const patch of [{plan:'Unknown'},{enabled:1},{confirm:false}])assert.throws(()=>write(db,patch),{code:'invalid'});
  assert.equal(preview(db).version,0);
  write(db);
  assert.throws(()=>write(db,{enabled:false}),stale);
  assert.deepEqual(preview(db).comboOnly,[plan]);
});
