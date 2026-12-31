import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {quotaSchema,quotaEvidence,sweepProviders} from '../lib/free-quota.mjs';
import {performanceSchema,observeModel,reconcileReceipts} from '../lib/model-performance.mjs';
import {ensureOperations} from '../lib/operations.mjs';
import {engine} from '../lib/engine.mjs';
import {workTools} from '../lib/work-tools.mjs';

const day=86400000,model='future/route',fp='f'.repeat(64);
function database(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY);
    INSERT INTO users VALUES('owner');
    CREATE TABLE plans(code TEXT PRIMARY KEY);
    INSERT INTO plans VALUES('DynamicPlan'),('Other');
    CREATE TABLE agent_jobs(owner,state);
    CREATE TABLE ai_ledger(work TEXT PRIMARY KEY,input,output,created,route);
    CREATE TABLE relay_timings(work TEXT PRIMARY KEY,completeMs);`);
  return db;
}
function service(t){
  const db=database(t),calls=[],user={id:'owner'};
  quotaSchema(db);
  ensureOperations(db);
  const settings={code:'DynamicPlan',keyReads:0};
  const gateway=engine(db,{product:{entitlement:()=>({agent:true,code:settings.code})},ai:{select(){}},
    routing:{live:true,allowed:()=>true,capacityKey:'fixture'},
    capacity:async()=>{settings.onCapacity?.();return {native:1,work:1}},
    transport:async(_url,opts)=>{
      const {action}=JSON.parse(opts.body);
      calls.push(action);
      if(action==='research.xcheck'){
        settings.onCheck?.();
        return Response.json({configured:true});
      }
      if(action==='research.x')return Response.json({text:'ok',truncated:false,urls:[]});
      return Response.json({items:[{url:'https://a.org/native',title:'Primary',text:'Evidence'}]});
    }});
  const tools=workTools(db,{engine:gateway,braveKey:()=>{settings.keyReads++;return 'fixture'},
    measure:(name,fn)=>{settings.onStart?.(name);return fn()}});
  const strict=()=>db.exec("INSERT OR IGNORE INTO free_plans VALUES('DynamicPlan')");
  const send=d=>tools.action(user,'session',d,()=>true);
  return {db,calls,settings,strict,send,gateway,user};
}

test('strict research keeps public results, never sends the configured Brave credential and notices a later plan change',async t=>{
  const {settings,strict,send,calls}=service(t),sent=[];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    sent.push([new URL(url).hostname,opts.headers['X-Subscription-Token']]);
    return Response.json({web:{results:[{url:'https://a.org/brave',title:'Secondary',description:'Evidence'}]}});
  });
  const run=()=>send({action:'research',query:'topic',domains:'a.org',deep:true,allowMetered:true,key:'untrusted'});
  strict();
  assert.deepEqual((await run()).via,['native']);
  assert.deepEqual(sent,[]);
  assert.equal(settings.keyReads,0);
  settings.code='Other';
  assert.deepEqual((await run()).via,['native','brave']);
  settings.onStart=name=>{if(name==='research.brave')settings.code='DynamicPlan'};
  assert.deepEqual((await run()).via,['native']);
  assert.deepEqual(sent,[['api.search.brave.com','fixture']]);
  assert.deepEqual(calls,['research.search','research.search','research.search']);
});

test('X is blocked at admission, after availability, and after capacity without using a consent ID or daily attempt',async t=>{
  for(const stage of ['start','check','capacity']){
    const {db,calls,settings,strict,send}=service(t);
    const query={action:'lookup',mode:'x',query:'topic',consent:true,request:randomUUID()};
    if(stage==='start')strict();
    if(stage==='check')settings.onCheck=strict;
    if(stage==='capacity')settings.onCheck=()=>{settings.onCapacity=strict};
    await assert.rejects(send(query),{code:'service_disabled'});
    assert.deepEqual(calls,stage==='start'?[]:['research.xcheck']);
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'x_lookup_%'").get().n,0);
    settings.code='Other';
    assert.equal((await send(query)).text,'ok');
    await assert.rejects(send(query),{code:'x_duplicate'});
    assert.equal(db.prepare('SELECT calls FROM x_lookup_calls').get().calls,1);
    assert.equal(calls.filter(v=>v==='research.x').length,1);
  }
});

test('direct X engine calls cannot skip the confirmation reservation',async t=>{
  const {gateway,user,calls}=service(t);
  await assert.rejects(gateway.request(user,{role:'research',action:'research.x',query:'topic'},'lookup'),{code:'forbidden'});
  assert.deepEqual(calls,[]);
});

function evidence(db,now){
  performanceSchema(db);
  quotaSchema(db);
  quotaEvidence(db);
  db.exec(`INSERT INTO free_pools VALUES('pool','day','requests',100,1,0,0,0);
    INSERT INTO free_routes VALUES('future/route','pool','future');
    INSERT INTO free_route_binding VALUES('future/route','${fp}');`);
  db.prepare('INSERT INTO ai_ledger VALUES(?,?,?,?,?)').run('work',10,2,now,model);
  db.exec("INSERT INTO relay_timings VALUES('work',700)");
}
test('an exact later fallback pauses even a header-attributed pool, ambiguous matches and replay do not cause incidents',t=>{
  const db=database(t),now=Date.now();
  evidence(db,now);
  db.prepare('INSERT INTO free_evidence VALUES(?,?,?,?)').run('work','pool',model,now);
  observeModel(db,'work',{provider:'future',model:'route'},{channel:'agent',kind:'simple'});
  const receipt=[model,model,now,10,2,5,100,null,1,700,fp];
  const ingest=(...records)=>reconcileReceipts(db,{records},[{model}],now);
  const state=()=>db.prepare('SELECT paused,revision,fallbacks FROM free_pools,free_version,model_observations').get();
  ingest(receipt,receipt);
  ingest([null,...receipt.slice(1)]);
  assert.deepEqual({...state()},{paused:0,revision:0,fallbacks:0});
  ingest(receipt);
  assert.deepEqual({...state()},{paused:1,revision:1,fallbacks:1});
  db.exec('UPDATE free_pools SET paused=0');
  ingest(receipt);
  assert.deepEqual({...state()},{paused:0,revision:1,fallbacks:1});
});

test('old strict references survive migration until archive settlement, rotated connections are isolated, all IDs expire',t=>{
  const db=database(t),now=Date.now();
  db.exec(`CREATE TABLE free_evidence(id TEXT PRIMARY KEY,pool TEXT,route TEXT,created INTEGER);
    CREATE TABLE free_strict_calls(id TEXT PRIMARY KEY REFERENCES free_evidence(id) ON DELETE CASCADE,fingerprint TEXT NOT NULL);`);
  for(const id of ['work','regular','rotated']){
    db.prepare('INSERT INTO free_evidence VALUES(?,?,?,?)').run(id,'pool',model,now);
    if(id!=='regular')db.prepare('INSERT INTO free_strict_calls VALUES(?,?)').run(id,id==='work'?fp:'a'.repeat(64));
  }
  evidence(db,now);
  quotaSchema(db);
  sweepProviders(db,now+30*day);
  assert.deepEqual(db.prepare('SELECT id FROM free_evidence ORDER BY id').all().map(r=>r.id),['rotated','work']);
  const price=id=>db.prepare("INSERT INTO ai_omni_costs VALUES(?,?,'provider',1,?,?)").run(id,id,model,now);
  db.prepare('INSERT INTO ai_ledger VALUES(?,?,?,?,?)').run('rotated',11,3,now,model);
  price('rotated');
  assert.equal(db.prepare('SELECT count(*) n FROM free_price_incidents').get().n,0);
  price('work');
  assert.equal(db.prepare('SELECT pool FROM free_price_incidents').get().pool,'pool');
  sweepProviders(db,now+31*day+1);
  for(const table of ['free_evidence','free_strict_calls','free_expiry'])
    assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0);
});

test('new strict receipts keep their original deadline through policy changes without extending other holds',t=>{
  const db=database(t),now=Date.now();
  evidence(db,now);
  const add=db.prepare('INSERT INTO free_evidence VALUES(?,?,?,?)');
  for(const id of ['strict','regular'])add.run(id,'pool',model,now);
  db.prepare('INSERT INTO free_strict_calls VALUES(?,?)').run('strict',fp);
  db.exec("INSERT INTO free_plans VALUES('DynamicPlan'); DELETE FROM free_plans");
  quotaSchema(db);
  sweepProviders(db,now+2*day+1);
  assert.deepEqual(db.prepare('SELECT id FROM free_evidence').all().map(r=>r.id),['strict']);
  assert.equal(db.prepare('SELECT expires FROM free_expiry').get().expires,now+31*day);
  sweepProviders(db,now+31*day+1);
  assert.equal(db.prepare('SELECT count(*) n FROM free_expiry').get().n,0);
});
