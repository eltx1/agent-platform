import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {stage} from '../lib/operator-pools.mjs';
import {exam,init,measure,reserve,finish} from '../lib/model-evals.mjs';
function catalog(){
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE combos(id TEXT PRIMARY KEY,name TEXT UNIQUE,data TEXT,sort_order,created_at,updated_at,context_cache_protection)');
 const read=name=>JSON.parse(db.prepare('SELECT data FROM combos WHERE name=?').get(name).data);
 function put(name,members){
   const models=members.map(model=>({model,kind:'model',id:crypto.randomUUID(),allowedConnectionIds:['pin']}));
   const data=JSON.stringify({name,strategy:'auto',models,config:{auto:{candidatePool:['obsolete'],modePack:'old',budgetCap:0.2}}});
   db.prepare('INSERT INTO combos VALUES(?,?,?,1,0,0,1) ON CONFLICT(name) DO UPDATE SET data=excluded.data').run(name,name,data);
 }
 return {db,read,put};
}
const now=2e12,day=86400000;
function setup(){
  const f=catalog();
  f.db.exec('PRAGMA trusted_schema=OFF;PRAGMA recursive_triggers=ON');
  f.put('chat',['a','b','c']);f.put('agent',['b','c']);stage(f.db);init(f.db);init(f.db);
  return f;
}
test('grade actual SQL on unseen rows and reject unwanted statements',()=>{
  const grade=exam('coding',32)[1],sql='SELECT COALESCE(SUM(amount),0) FROM sales WHERE paid=1 AND day>=32';
  assert.equal(grade(sql),1);
  assert.ok(grade(sql.replace('>=','>'))<1);
  for(const tail of ['; DROP TABLE sales',' or random()',' or (select 1)',' --'])assert.equal(grade(sql+tail),0);
});
test('honor pins, reject misattribution and distinguish malformed answers',async()=>{
  const m={model:'x/y',allowedConnectionIds:['p']};
  const mock=(model,content,headers={})=>async(url,o)=>{
    assert.equal(o.headers['X-OmniRoute-Connection'],'p');
    assert.equal(JSON.parse(o.body).model,'x/y');
    return Response.json({model,choices:[{message:{content}}]},{headers});
  };
  assert.equal((await measure(m,'json',11,mock('y','{"ok":true,"ids":[1,2,11]}'))).score,1);
  assert.equal((await measure(m,'json',11,mock('y','broken'))).score,0);
  await assert.rejects(measure(m,'simple',11,mock('z','OK-11')),/unverified/);
  await assert.rejects(measure(m,'simple',11,mock('y','OK-11',{'X-OmniRoute-Cache-Hit':'true'})),/unverified/);
});
test('per-task winners, balanced ties, regrade, membership reset and stale completions',()=>{
  const {db,read,put}=setup();
  const jobs=[];
  for(let j;(j=reserve(db,now));){
    jobs.push(j);
    const score=Number(j.kind==='coding'?j.m.model==='c':j.kind==='browser'?j.m.model==='b':true);
    assert.ok(finish(db,j,{score,ms:200},null,now));
  }
  assert.equal(jobs.length,27);
  assert.equal(read('lord-ir-coding').models[0].model,'c');
  assert.equal(read('lord-ir-coding').autoConfig.preserveRungOrder,true);
  assert.equal(read('lord-ir-browser').models[0].model,'b');
  assert.equal(read('lord-ir-document').models[0].comboName,'agent');
  assert.equal(read('lord-ir-review').models[0].model,'a');
  assert.equal(reserve(db,now+day-1),undefined);
  assert.ok(reserve(db,now+day));
  put('agent',['b','d']);
  assert.equal(read('lord-ir-coding').models[0].comboName,'agent');
  const j=reserve(db,now+day);
  assert.equal(j.m.model,'d');
  put('agent',['b']);
  assert.equal(finish(db,j,{score:1,ms:1},null,now+day),false);
  assert.deepEqual(read('lord-ir-review').models.map(m=>m.model),['a','c']);
});
test('errors back off, leases expire, budget bounds traffic',()=>{
  const {db}=setup(),jobs=Array.from({length:27},()=>reserve(db,now));
  assert.equal(reserve(db,now),undefined);
  const j=reserve(db,now+200001);
  assert.ok(!finish(db,jobs[0],{score:1,ms:1},null,now+200002));
  finish(db,j,null,'transport',now+200002);
  assert.equal(db.prepare("SELECT history FROM lord_eval WHERE status='retry-transport'").get().history,'[]');
  for(let i=0;i<422;i++)db.prepare('INSERT INTO lord_budget VALUES(?)').run(now);
  assert.equal(reserve(db,now+day-1),undefined);
  assert.ok(reserve(db,now+day+1));
});
test('learn service identifier per candidate, account for retries and avoid leaking messages',async()=>{
  const {db}=setup(),j=reserve(db,now);
  assert.equal(j.identity,false);
  await assert.rejects(measure(j.m,'simple',11,async()=>new Response('requires safety_identifier',{status:400})),/^Error: identity$/);
  finish(db,j,null,'identity',now);
  const next=reserve(db,now);
  assert.ok(next.identity);
  await measure(next.m,'simple',11,async(url,options)=>{
    assert.equal(JSON.parse(options.body).safety_identifier,'lord-evaluation-service-v1');
    return Response.json({model:next.m.model,choices:[{message:{content:'OK-11'}}]});
  },next.identity);
  assert.equal(db.prepare('SELECT count(*) n FROM lord_budget').get().n,2);
  await assert.rejects(measure(j.m,'simple',11,async()=>new Response('Function not found for account secret',{status:404})),/^Error: not-provisioned$/);
});

import {audit,retire,exchange} from '../lib/model-evals.mjs';
import {evaluationLink} from '../lib/evaluation-link.mjs';
function removalFixture(){
 const f=setup();
 f.db.exec(`CREATE TABLE provider_connections(id TEXT PRIMARY KEY,provider TEXT);
 CREATE TABLE proxy_assignments(scope,scope_id);
 CREATE TABLE quota_snapshots(connection_id);
 CREATE TABLE key_value(namespace,key,value);
 INSERT INTO provider_connections VALUES('google','gemini'),('a','antigravity'),('b','agy')`);
 f.put('chat',['agy/x','gemini/x','other/chat']);f.put('agent',['antigravity/x','other/agent']);
 return f;
}
test('retire once after projecting both catalogs, isolate Google and preserve pins',async()=>{
 const {db,read}=removalFixture();
 retire(db);retire(db);
 assert.deepEqual(audit(db),{chat:2,agent:1,remaining:0,connected:0,removedChat:1,removedAgent:1,removedAccounts:2});
 assert.deepEqual(read('chat').models[0].allowedConnectionIds,['pin']);
 assert.equal(db.prepare('SELECT id FROM provider_connections').get().id,'google');
 const api=evaluationLink(db,'test');
 const send=(url,o)=>{assert.equal(url,'https://lordai.net/api/ops/evaluation');return Response.json(api.accept(JSON.parse(o.body))??{})};
 await exchange('test',audit(db),send);
 assert.equal(api.status().removedAccounts,2);
 await assert.rejects(exchange('wrong',null,send));
 db.exec("INSERT INTO provider_connections VALUES('c','agy')");
 retire(db);assert.equal(audit(db).connected,1);
});
test('rollback both sources and all account changes if either pool becomes empty',()=>{
 const {db,put,read}=removalFixture();
 put('agent',['agy/only']);
 assert.throws(()=>retire(db));
 assert.equal(read('chat').models.length,3);
 assert.equal(db.prepare('SELECT count(*) n FROM provider_connections').get().n,3);
});

import {benchmarkReport} from '../lib/model-evals.mjs';
test('live benchmark snapshot excludes account pins, stale evidence and error text',async()=>{
  const {db}=setup();
  const j=reserve(db,now);finish(db,j,{score:.75,ms:2},null,now);
  const rows=benchmarkReport(db,now);
  assert.deepEqual(rows.find(r=>r.model===j.m.model).grades[j.kind],[75,1,0]);
  assert.doesNotMatch(JSON.stringify(rows),/pin|allowedConnection|history/);
  assert.equal(benchmarkReport(db,now+16*day)[0].grades[j.kind][0],null);
  const api=evaluationLink(db,'test');
  const send=(_,o)=>Response.json(api.accept(JSON.parse(o.body)));
  await exchange('test',{chat:3,agent:2,remaining:0,connected:0,removedChat:1,removedAgent:1,removedAccounts:1,benchmarks:rows},send);
  assert.deepEqual(api.status().benchmarks,rows);
});
import {routerReceipts} from '../lib/model-evals.mjs';
test('the evaluator reconciles only active catalog metrics, with no raw logs, request ids or handles',()=>{
 const {db,put}=catalog();
 put('chat',['p/q']);put('agent',['p/b']);
 const at=Date.now(),ts=new Date(at).toISOString();
 db.exec(`CREATE TABLE call_logs(model,provider,combo_name,timestamp,tokens_in,tokens_out,duration,ttft_ms,generation_ms,correlation_id,combo_execution_key,status,account);
 CREATE TABLE request_cost_ledger(request_id,amount_usd,timestamp,success);
 INSERT INTO call_logs VALUES('b','p','lord-ir-light','${ts}',23,5,1000,50,950,'private','key',200,'sensitive');
 INSERT INTO request_cost_ledger VALUES('private',0.00089,'${ts}',1)`);
 const facts=routerReceipts(db,at);
 assert.deepEqual(facts.records,[['lord-ir-light','p/b',at,23,5,50,950,890000,0,1000]]);
 assert.doesNotMatch(JSON.stringify(facts),/private|key|sensitive/);
 assert.equal(routerReceipts(db,at+3600000).records.length,0);
 db.close();
});
