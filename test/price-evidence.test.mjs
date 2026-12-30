import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {aiControl} from '../lib/ai-control.mjs';
import {performanceSchema,observeModel,reconcileReceipts,performanceReport} from '../lib/model-performance.mjs';
import {activeTariffs,priceEvidenceSQL,syncTariffs,tariffRegistry} from '../lib/price-evidence.mjs';
import {qualityCenter} from '../lib/quality-center.mjs';
import {compareRequest} from '../public/ai-admin.js';

const op={id:'owner'},query={plan:'PlanX',channel:'chat',kind:'simple',route:'pool-b'};
const target={model:'tenant/provider/version',fingerprint:'a'.repeat(64),routes:['pool-a','pool-b']};
const other={...target,fingerprint:'b'.repeat(64),routes:['pool-b']};
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT);
    INSERT INTO users VALUES ('owner','boss'),('u','member');
    CREATE TABLE plans(code TEXT PRIMARY KEY);
    INSERT INTO plans VALUES ('PlanX');
    CREATE TABLE agent_jobs(id,state,updated,owner);
    CREATE TABLE agent_events(created);
    CREATE TABLE agent_verification(job,report);
    CREATE TABLE work(id TEXT PRIMARY KEY,created);
    CREATE TABLE relay_timings(work TEXT PRIMARY KEY,nanoUSD INTEGER,completeMs INTEGER);
    CREATE TABLE audit(actor,action,target,created);`);
  const admin=u=>u?.id===op.id,ai=aiControl(db,{admin,model:'pool-a'});
  performanceSchema(db);
  db.exec("INSERT INTO ai_models VALUES('pool-b','Gateway',1,0,NULL,NULL)");
  let now=Date.now()+500;
  const snapshot={at:now,targets:[target,other]};
  const center=qualityCenter(db,{admin,catalog:()=>snapshot,clock:()=>now});
  const read=()=>ai.read(op);
  const price={input:2,output:5,cached:1,source:'ABC receipt 24',from:now-10000,until:now+60000};
  const save=(d,revision=db.prepare('SELECT count(*) n FROM quality_history').get().n)=>center.write(op,{...d,revision});
  function add(work,{timing={},usage={},policy={},fingerprint=target.fingerprint,withReceipt=true,route='pool-a'}={}){
    const u={prompt_tokens:1000,completion_tokens:100,prompt_tokens_details:{cached_tokens:50},...usage};
    ai.meter(work,'u',{...ai.select(query.plan,'chat','u'),route,...policy},u);
    observeModel(db,work,timing,{channel:'chat',kind:'simple'});
    db.prepare("INSERT INTO relay_timings VALUES(?,NULL,700)").run(work);
    const created=db.prepare('SELECT created FROM ai_ledger WHERE work=?').get(work).created;
    const r=[route,target.model,created,u.prompt_tokens,u.completion_tokens,200,500,null,0,700,fingerprint];
    if(withReceipt)ingest([r]);
    return r;
  }
  const ingest=(records,targets=snapshot.targets)=>reconcileReceipts(db,{records,targets},[target],now);
  const amounts=()=>{
    const {joins,quote,tariff}=priceEvidenceSQL(db);
    return db.prepare(`SELECT l.work,l.cost,${quote} quote,${tariff} tariff FROM ai_ledger l ${joins} ORDER BY l.work`).all().map(x=>[x.work,x.cost,x.quote,x.tariff]);
  };
  return {db,ai,center,now,price,snapshot,save,read,add,ingest,amounts,advance:ms=>now+=ms};
}

test('32 · connection tariffs, router quotes and admission prices are mutually exclusive and estimates cannot change a ledger',t=>{
  const {db,ai,price,save,add,read,amounts}=fixture(t);
  add('a',{timing:{provider:'tenant',model:'provider/version'}});
  add('b',{usage:{completion_tokens:101},timing:{nanoUSD:1}});
  add('c',{usage:{completion_tokens:102},timing:{nanoUSD:1},policy:{input:0,output:0}});
  add('d',{usage:{completion_tokens:103},timing:{nanoUSD:10}});
  db.exec("UPDATE relay_timings SET nanoUSD=-1 WHERE work='b'; UPDATE relay_timings SET nanoUSD=9 WHERE work='d'");
  const original=db.prepare('SELECT * FROM ai_ledger').all();
  save({action:'tariff',...target,...price});
  ai.meter('a','u',ai.select('PlanX','chat','u'),{}); // no second split
  assert.deepEqual(amounts(),[['a',null,null,2450],['b',null,1,null],['c',0,null,null],['d',null,9,null]]);
  const report=read();
  assert.equal(report.financials.margin,null);
  assert.equal(report.totals.costs,0);
  assert.equal(report.totals.unpriced,3);
  assert.deepEqual(report.forecast,{quoted:2,unknown:0,routerCost:.01,repriced:1,tariffCost:2450,cost:2450.01,margin:-2450.01});
  assert.equal(compareRequest(report.reference,{input:1000,cached:50,output:100})[0].usd,.00245);
  const [group]=performanceReport(db);
  assert.equal(group.pricedCalls,1);assert.equal(group.tariffCalls,1);assert.equal(group.quotedCalls,2);
  assert.ok(Math.abs(group.callUSD-.00245001)<1e-12);
  db.exec("DELETE FROM model_observations WHERE work='a'");
  assert.equal(read().forecast.tariffCost,2450);
  save({action:'tariff-revoke',id:1});
  assert.equal(read().forecast.unknown,1);
  assert.deepEqual(db.prepare('SELECT * FROM ai_ledger').all(),original);
});
test('32 · no account guessing, no discount without split, no cache-write guess, no conflicting evidence',t=>{
  const {price,save,add,ingest,amounts,db}=fixture(t);
  save({action:'tariff',...target,...price});
  add('a',{fingerprint:other.fingerprint});
  add('b',{usage:{prompt_tokens:1001,prompt_tokens_details:{}}});
  add('c',{usage:{prompt_tokens:1002,prompt_tokens_details:{cache_write_tokens:1}}});
  add('d',{usage:{prompt_tokens:1003,input_tokens_details:{cached_tokens:20}}});
  add('e',{usage:{prompt_tokens:1004},fingerprint:'c'.repeat(64)});
  const r=add('f',{usage:{prompt_tokens:1005},withReceipt:false});
  ingest([[null,...r.slice(1)]]);
  assert.equal(db.prepare("SELECT origin FROM model_sources WHERE work='f'").get().origin,'counters');
  assert.ok(amounts().every(x=>x[3]===null));
  ingest([r]);assert.equal(amounts().at(-1)[3],2460);
  assert.equal(db.prepare("SELECT origin FROM model_sources WHERE work='f'").get().origin,'ledger');
  ingest([[...r.slice(0,10),other.fingerprint]]);
  assert.ok(amounts().every(x=>x[3]===null));
  const s=add('g',{usage:{prompt_tokens:1006},withReceipt:false});
  ingest([s,[...s.slice(0,10),other.fingerprint]]);
  assert.equal(amounts().at(-1)[3],null);
  add('h',{usage:{prompt_tokens:1007,prompt_tokens_details:{cached_tokens:0}}});
  assert.equal(amounts().at(-1)[3],2514);
});
test('32 · tariff edits require real targets, a dated source, current revision, explicit rates and non-overlap',t=>{
  const {db,price,center,save,snapshot,advance,now,add,amounts}=fixture(t);
  const d={action:'tariff',...target,...price};
  assert.throws(()=>center.write({id:'u'},{revision:0,...d}),/forbidden/);
  for(const bad of [{fingerprint:'d'.repeat(64)},{model:'wrong/model'},{input:-1},{cached:null},{source:' '},{source:'?key=secret'},{output:0.00001},{until:d.from}]){
    assert.throws(()=>save({...d,...bad}),/invalid/);
  }
  save(d);assert.throws(()=>save(d,0),/conflict/);assert.throws(()=>save(d),/conflict/);
  save({...d,from:d.until,until:d.until+1});
  assert.equal(activeTariffs(db,d.until)[0].id,2);
  assert.equal(activeTariffs(db,d.until+1).length,0);
  advance(600001);
  assert.throws(()=>save({...d,...other}),/invalid/);
  assert.equal(tariffRegistry(db,snapshot,now+600001).live,false);
  save({action:'tariff-revoke',id:1});
  assert.throws(()=>save({action:'tariff-revoke',id:1}),/conflict/);
  add('z');
  save({...d,input:0,output:0,cached:0});
  assert.equal(amounts()[0][3],0);
});
test('32 · automatic leases renew without duplicates, expire on outages, split at a price change, and respect revocation and manual terms',t=>{
  const {db,now,price,save}=fixture(t);
  const pulse=(at,from,extra={})=>syncTariffs(db,[{...target,tariff:{...price,from,until:at+600000,...extra}}],at);
  const rows=()=>db.prepare('SELECT * FROM ai_tariffs ORDER BY id').all();
  assert.equal(pulse(now,now,{input:0,output:0,cached:0}),0);
  assert.equal(pulse(now,now),1);
  assert.equal(pulse(now,now),0);
  assert.equal(pulse(now+1000,now),1);
  assert.equal(rows()[0].until,now+601000);
  pulse(now+2000,now+2000,{output:8});
  assert.equal(rows().length,2);
  assert.equal(rows()[0].until,now+2000);
  assert.equal(activeTariffs(db,now+2000)[0].output,8);
  pulse(now+603000,now+2000,{output:8});
  assert.equal(activeTariffs(db,now+602500).length,0);
  assert.equal(activeTariffs(db,now+603000)[0].output,8);
  pulse(now+604000,now+604000);
  assert.equal(rows().length,4);
  save({action:'tariff-revoke',id:4});
  pulse(now+605000,now+604000);
  assert.equal(activeTariffs(db,now+605000).length,0);
  save({action:'tariff',...target,...price,from:now+605000,until:now+2605000,output:3});
  pulse(now+1300000,now+1300000,{output:10});
  assert.equal(activeTariffs(db,now+1300000)[0].output,3);
});
test('37 · read-only replay keeps per-member evidence, denominators, known free prices and matched savings separate',t=>{
  const {db,price,center,save,add,advance}=fixture(t);
  save({action:'tariff',...target,...price});
  save({action:'tariff',...other,...price,input:0,output:0,cached:0});
  add('a');
  add('b',{usage:{prompt_tokens:1200},timing:{nanoUSD:500000}});
  add('c',{usage:{prompt_tokens:1400,prompt_tokens_details:{}},route:'pool-b'});
  add('d',{usage:{prompt_tokens:1800,unpriced_cache_write:true}});
  const total=()=>db.prepare('SELECT total_changes() n').get().n,before=total();
  const r=center.simulate(op,query);
  assert.equal(r.samples,3);assert.equal(r.unchanged,1);
  assert.equal(r.comparable,0);assert.equal(r.newUSD,null);
  assert.equal(r.history[0].calls,3);assert.equal(r.history[0].unknown,1);
  const [paid,free]=r.targets;
  assert.equal(paid.candidate,2);assert.equal(paid.comparable,2);
  assert.equal(paid.newUSD,.0053);assert.equal(paid.oldUSD,.00295);
  assert.equal(paid.quotedPairs,1);assert.equal(paid.tariffPairs,1);
  assert.equal(free.candidate,3);assert.equal(free.comparable,2);
  assert.equal(free.oldUSD,paid.oldUSD);assert.equal(free.newUSD,0);
  advance(600001);assert.deepEqual(center.simulate(op,query).targets,[]);
  assert.equal(total(),before);
});
test('33 · missing fees keep reported and forecast margins pending even with priced inference',t=>{
  const {read,db,add}=fixture(t);
  db.exec(`CREATE TABLE billing_receipts(receipt TEXT PRIMARY KEY);
    CREATE TABLE billing_fees(receipt TEXT PRIMARY KEY,cents INTEGER);
    INSERT INTO billing_receipts VALUES ('one');
    INSERT INTO ai_cash VALUES ('one','income',100,'posted',unixepoch()*1000);`);
  assert.equal(read().financials.margin,null);
  assert.equal(read().financials.missingFees,1);
  add('inference',{timing:{nanoUSD:1000}});
  assert.equal(read().forecast.cost,1);
  assert.equal(read().forecast.margin,null);
  db.exec("INSERT INTO billing_fees VALUES('one',0)");
  assert.equal(read().forecast.margin,999999);
});

import {stage} from '../lib/operator-pools.mjs';
import {evaluationLink} from '../lib/evaluation-link.mjs';
import {init,exchange,benchmarkReport,routerReceipts,connectionInventory} from '../lib/model-evals.mjs';

test('32 and 37 · signed OmniRoute inventory and native call receipt flow into a live connection estimate and replay',async t=>{
  const {db,add,read,amounts}=fixture(t);
  const router=new DatabaseSync(':memory:');
  t.after(()=>router.close());
  router.exec(`CREATE TABLE combos(id TEXT PRIMARY KEY,name TEXT UNIQUE,data TEXT,sort_order,created_at,updated_at,context_cache_protection);
    CREATE TABLE provider_connections(id TEXT PRIMARY KEY,provider TEXT,api_key TEXT,is_active INTEGER);
    INSERT INTO provider_connections VALUES('private_id','tenant','private_token',1);
    CREATE TABLE key_value(namespace TEXT,key TEXT,value TEXT);
    INSERT INTO key_value VALUES('pricing','tenant','{"provider/version":{"input":2,"cached":1,"output":5}}');
    CREATE TABLE call_logs(connection_id,model,provider,combo_name,timestamp,tokens_in,tokens_out,duration,
      ttft_ms,generation_ms,correlation_id,combo_execution_key,status);`);
  for(const name of ['chat','agent']){
    const models=[{model:target.model,kind:'model',id:'model-one',connectionId:'private_id'}];
    router.prepare('INSERT INTO combos VALUES(?,?,?,1,0,0,1)').run(name,name,JSON.stringify({name,strategy:'auto',models}));
  }
  stage(router);init(router);
  const targets=connectionInventory(router);
  const [item]=targets;
  assert.equal(item.tariff?.input,2);
  const call=add('sample',{route:'chat',withReceipt:false});
  router.prepare(`INSERT INTO call_logs VALUES('private_id','provider/version','tenant','chat',?,1000,100,700,
    200,500,'private_req','private_exec',200)`).run(new Date(call[2]).toISOString());
  const report={chat:1,agent:1,remaining:0,connected:1,removedChat:0,removedAgent:0,removedAccounts:0,
    benchmarks:benchmarkReport(router),evidence:routerReceipts(router),targets};
  assert.equal(report.evidence.records[0][10],item.fingerprint);
  const link=evaluationLink(db,'test-only',()=>[],(facts,roster)=>reconcileReceipts(db,facts,roster));
  await exchange('test-only',report,async(_,o)=>Response.json(link.accept(JSON.parse(o.body))));
  assert.doesNotMatch(JSON.stringify(link.status()),/private_/);
  assert.equal(link.status().targets[0].fingerprint,item.fingerprint);
  assert.deepEqual(amounts(),[['sample',null,null,2450]]);
  assert.equal(read().forecast.tariffCost,2450);
  assert.equal(read().financials.margin,null);
  db.exec("INSERT INTO ai_models VALUES('agent','Gateway',1,0,NULL,NULL)");
  const center=qualityCenter(db,{admin:u=>u===op,catalog:link.status});
  const replay=center.simulate(op,{...query,route:'agent'});
  assert.equal(replay.targets[0].source,'OmniRoute / pricing');
  assert.equal(replay.targets[0].oldUSD,.00245);
  assert.equal(replay.targets[0].newUSD,.00245);
});
