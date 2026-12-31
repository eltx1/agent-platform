import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {evaluationLink} from '../lib/evaluation-link.mjs';
import {historicalQuotes,exchange} from '../lib/model-evals.mjs';
import {historicalRequest,acceptHistorical,historicalSchema,historyCoverage,queueHistorical} from '../lib/historical-estimates.mjs';
import {performanceSchema} from '../lib/model-performance.mjs';
import {priceEvidenceSQL} from '../lib/price-evidence.mjs';

const now=Date.UTC(2026,10,26,12),at=now-3600000;
function fixture(t){
  const db=new DatabaseSync(':memory:'),omni=new DatabaseSync(':memory:');
  const before=process.env.CHAT_GATEWAY_KEY;
  process.env.CHAT_GATEWAY_KEY='synthetic-gateway-key';
  t.after(()=>{
    db.close();omni.close();
    if(before==null)delete process.env.CHAT_GATEWAY_KEY;
    else process.env.CHAT_GATEWAY_KEY=before;
  });
  db.exec(`CREATE TABLE ai_ledger(work TEXT PRIMARY KEY,owner,plan,channel,provider,route,input,output,cost,created);
    CREATE INDEX ai_by_date ON ai_ledger(created);
    CREATE TABLE token_calls(id TEXT PRIMARY KEY,owner,plan,channel,created,charged,status);
    CREATE TABLE finance_models(work TEXT PRIMARY KEY,model,origin,quote INTEGER);
    CREATE TABLE relay_timings(work TEXT PRIMARY KEY,nanoUSD INTEGER);
    INSERT INTO ai_ledger VALUES('one','owner','tier','chat','Gateway','dynamic-route',12,8,NULL,${at});
    INSERT INTO token_calls VALUES('one','owner','tier','chat',${at-1200},20,'actual');`);
  performanceSchema(db);
  const time=new Date(at-100).toISOString();
  omni.exec(`CREATE TABLE api_keys(id TEXT PRIMARY KEY,key_hash TEXT);
    CREATE TABLE call_logs(combo_name TEXT,timestamp TEXT,tokens_in INTEGER,tokens_out INTEGER,model TEXT,provider TEXT,
      correlation_id TEXT,api_key_id TEXT,status INTEGER,cache_source TEXT,request_type TEXT,method TEXT,path TEXT,
      usage_provenance TEXT,usage_evidence TEXT);
    CREATE INDEX idx_cl_timestamp ON call_logs(timestamp);
    CREATE INDEX idx_cl_correlation_id ON call_logs(correlation_id);
    CREATE TABLE request_cost_ledger(request_id TEXT,api_key_id TEXT,provider TEXT,model TEXT,success INTEGER,
      tokens_input INTEGER,tokens_output INTEGER,amount_usd REAL,timestamp TEXT,usage_evidence TEXT);
    CREATE INDEX idx_rcl_request_id ON request_cost_ledger(request_id);
    INSERT INTO call_logs VALUES('dynamic-route','${time}',12,8,'model','provider','correlation-X','account-secret',
      200,'upstream',NULL,'POST','/v1/chat/completions','reported',NULL);
    INSERT INTO request_cost_ledger VALUES('correlation-X','account-secret','provider','model',1,12,8,.001234567,'${time}',NULL);`);
  omni.prepare('INSERT INTO api_keys VALUES(?,?)').run('account-secret',createHash('sha256').update(process.env.CHAT_GATEWAY_KEY).digest('hex'));
  const read=()=>db.prepare('SELECT * FROM finance_models').all();
  const report=()=>historicalQuotes(omni,historicalRequest(db,now),now);
  return {db,omni,read,report};
}

test('positive signed evidence only supplements finance, with no ledger, token or identity edits',t=>{
  const {db,omni,read,report}=fixture(t);
  omni.exec(`INSERT INTO call_logs SELECT * FROM call_logs; UPDATE call_logs SET request_type='upstream_http_attempt' WHERE rowid=2`);
  const snapshot=()=>['ai_ledger','token_calls','model_observations','ai_call_identity','model_sources']
    .map(table=>db.prepare('SELECT * FROM '+table).all());
  const before=snapshot(),r=report();
  assert.equal(r.count,1);
  assert.doesNotMatch(JSON.stringify(r),/account-secret|correlation-X|synthetic-gateway-key|owner/);
  assert.equal(historicalRequest(db,now+1),null);
  acceptHistorical(db,r,now);
  assert.deepEqual(snapshot(),before);
  assert.equal(read()[0].quote,1234567);
  assert.equal(read()[0].model,null);
  const {joins,quote}=priceEvidenceSQL(db);
  assert.equal(db.prepare('SELECT '+quote+' n FROM ai_ledger l '+joins).get().n,1234567);
  db.exec('DELETE FROM finance_models');
  acceptHistorical(db,r,now+1);
  assert.equal(read().length,0);
});

test('ambiguous, cached, other customer, unsuccessful and unpriced native rows cannot establish a quote',t=>{
  const {db,omni,read,report}=fixture(t);
  for(const sql of [
    "UPDATE call_logs SET cache_source='semantic'",
    "UPDATE call_logs SET usage_provenance='estimated'",
    "UPDATE call_logs SET provider='other'",
    "UPDATE call_logs SET combo_name='other-route'",
    "UPDATE call_logs SET status=502",
    "UPDATE call_logs SET api_key_id='different';UPDATE request_cost_ledger SET api_key_id='different'",
    "UPDATE request_cost_ledger SET success=0",
    "UPDATE request_cost_ledger SET model='billable-other'",
    "UPDATE request_cost_ledger SET tokens_output=7",
    "UPDATE request_cost_ledger SET amount_usd=0",
    "UPDATE request_cost_ledger SET usage_evidence='{\"input\":{\"source\":\"estimated\"}}'",
    "INSERT INTO request_cost_ledger SELECT * FROM request_cost_ledger; UPDATE request_cost_ledger SET timestamp='2020-01-01' WHERE rowid=2",
    "INSERT INTO call_logs SELECT * FROM call_logs; UPDATE call_logs SET timestamp='2020-01-01' WHERE rowid=2",
    "INSERT INTO call_logs SELECT * FROM call_logs; UPDATE call_logs SET correlation_id='another',cache_source='semantic' WHERE rowid=2",
    "DROP INDEX idx_rcl_request_id","DELETE FROM api_keys",
    ...[at+1,at-1400].map(n=>"UPDATE call_logs SET timestamp='"+new Date(n).toISOString()+"'")
  ]){
    db.exec('SAVEPOINT trial');omni.exec('SAVEPOINT trial');omni.exec(sql);
    acceptHistorical(db,report(),now);
    assert.equal(read().length,0,sql);
    db.exec('ROLLBACK TO trial; RELEASE trial');omni.exec('ROLLBACK TO trial; RELEASE trial');
  }
});

test('reject local conflicts, priced neighbours, missing receipts, incomplete or stale payloads',t=>{
  const {db,read,report}=fixture(t);
  const r=report();
  for(const sql of [
    "INSERT INTO finance_models VALUES('one','other/model','headers',NULL)",
    "INSERT INTO ai_call_identity VALUES('one','provider/model','',1)",
    "INSERT INTO ai_call_identity VALUES('one','provider/model',lower(hex(randomblob(32))),1)",
    "UPDATE ai_ledger SET provider='Other'",
    "INSERT INTO relay_timings VALUES('one',888)",
    "UPDATE ai_ledger SET cost=0",
    "UPDATE token_calls SET status='estimated'",
    "UPDATE token_calls SET charged=30",
    "UPDATE token_calls SET owner='foreign'",
    "INSERT INTO ai_ledger SELECT 'other',owner,plan,channel,provider,route,input,output,55,created+1200 FROM ai_ledger"
  ]){
    db.exec('SAVEPOINT trial');db.exec(sql);
    acceptHistorical(db,r,now);
    assert.equal(read().some(x=>x.quote!=null),false,sql);
    db.exec('ROLLBACK TO trial; RELEASE trial');
  }
  for(const patch of [{at:now+1},{at:now-1},{count:2},{end:r.end+1},{records:[r.records[0].slice(0,-1)]}]){
    acceptHistorical(db,{...r,...patch},now);assert.equal(read().length,0);
  }
  acceptHistorical(db,r,now+60001);assert.equal(read().length,0);
});

test('no scans of live, inactive or already priced fixtures, no truncating dense windows',t=>{
  const {db,omni,report}=fixture(t);
  assert.equal(historicalRequest(omni,now),null);
  for(const sql of ["UPDATE ai_ledger SET created="+(now-15000),"UPDATE ai_ledger SET created="+(now-32*86400000),
    "INSERT INTO finance_models VALUES('one',NULL,NULL,99)","DELETE FROM token_calls"]){
    db.exec('SAVEPOINT trial');db.exec(sql);
    assert.equal(historicalRequest(db,now),null);db.exec('ROLLBACK TO trial; RELEASE trial');
  }
  for(let i=0;i<7;i++)omni.exec('INSERT INTO call_logs SELECT * FROM call_logs');
  assert.equal(report(),null);
});

test('history uses a signed side exchange and never replaces live inventory or ingests live observations',async t=>{
  const {db,omni,read}=fixture(t);
  t.mock.method(Date,'now',()=>now);
  const key=process.env.CHAT_GATEWAY_KEY;
  const link=evaluationLink(db,key,()=>[],()=>assert.fail('unexpected live ingest'));
  const send=async(_,opts)=>Response.json(link.accept(JSON.parse(opts.body)));
  const reply=await exchange(key,{historyVersion:1,chat:1,agent:1,remaining:0,connected:0,removedChat:0,
    removedAgent:0,removedAccounts:0,lab:{version:1,total:0,remaining:0,candidates:[]}},send);
  const before=link.status(),historical=historicalQuotes(omni,reply.history,now);
  assert.equal(historical.records.length,1);
  await assert.rejects(exchange('wrong-key',{historical},send));
  assert.equal(read().length,0);
  await exchange(key,{historical},send);
  assert.equal(read()[0].quote,1234567);
  assert.deepEqual(link.status(),before);
});

function nativeFixture(t){
  const {db,omni}=fixture(t);
  omni.exec(`ALTER TABLE call_logs ADD COLUMN connection_id TEXT;
    UPDATE call_logs SET connection_id='connection-secret';
    CREATE TABLE usage_history(api_key_id TEXT,provider TEXT,model TEXT,connection_id TEXT,timestamp TEXT,
      success INTEGER,tokens_input INTEGER,tokens_output INTEGER,usage_evidence TEXT,usage_provenance TEXT,
      provider_cost_usd REAL,calculated_cost_usd REAL);
    CREATE INDEX by_provider ON usage_history(provider,model,timestamp);
    INSERT INTO usage_history SELECT api_key_id,provider,model,connection_id,timestamp,
      1,tokens_in,tokens_out,usage_evidence,usage_provenance,0,0.04 FROM call_logs`);
  const report=(recent=false)=>historicalQuotes(omni,historicalRequest(db,now,2,recent),now);
  const read=()=>db.prepare('SELECT * FROM ai_omni_costs').all();
  return {db,omni,report,read};
}

test('v2 signed bridge prices explicit provider zero, overrides stale quotes and preserves the original charge',async t=>{
  const {db,omni,read}=nativeFixture(t);
  t.mock.method(Date,'now',()=>now);
  db.exec(`INSERT INTO relay_timings VALUES('one',333);
    UPDATE ai_ledger SET cost=22;
    INSERT INTO finance_models VALUES('one',NULL,NULL,555);`);
  const key=process.env.CHAT_GATEWAY_KEY;
  const link=evaluationLink(db,key,()=>[],()=>assert.fail('unexpected live ingest'));
  const send=async(_,opts)=>Response.json(link.accept(JSON.parse(opts.body)));
  const reply=await exchange(key,{historyVersion:2,chat:1,agent:1,remaining:0,connected:0,removedChat:0,
    removedAgent:0,removedAccounts:0,lab:{version:1,total:0,remaining:0,candidates:[]}},send);
  const historical=historicalQuotes(omni,reply.history,now);
  assert.equal(historical.version,2);
  assert.doesNotMatch(JSON.stringify(historical),/account-secret|connection-secret|correlation-X|synthetic-gateway-key|owner/);
  await assert.rejects(exchange('wrong-key',{historical},send));
  assert.equal(read().length,0);
  await exchange(key,{historical},send);
  assert.equal(read()[0].units,0);assert.equal(read()[0].source,'provider');
  const {joins,quote,cost,tariff}=priceEvidenceSQL(db);
  const record=db.prepare(`SELECT ${cost} effective,l.cost admission,${quote} quote,${tariff} tariff FROM ai_ledger l ${joins}`).get();
  assert.deepEqual({...record},{effective:0,admission:22,quote:null,tariff:null});
  await exchange(key,{historical},send);
  assert.equal(read().length,1);
  assert.equal(db.prepare('SELECT charged FROM token_calls').get().charged,20);
});

test('v2 accepts fresh explicit snapshots and correlated ledger amounts with 10 decimal precision',t=>{
  const {db,omni,read,report}=nativeFixture(t);
  const time=new Date(now-15100).toISOString();
  db.exec(`UPDATE ai_ledger SET created=${now-15000},route='provider/model';UPDATE token_calls SET created=${now-16000}`);
  omni.exec(`UPDATE call_logs SET timestamp='${time}',combo_name=NULL;
    UPDATE request_cost_ledger SET timestamp='${time}',amount_usd=.0000000001;
    UPDATE usage_history SET timestamp='${time}',provider_cost_usd=NULL,calculated_cost_usd=.0000000007`);
  assert.equal(historicalRequest(db,now,2),null);
  for(const [sql,source,units] of [
    ['', 'calculated',7],
    ['UPDATE usage_history SET calculated_cost_usd=0','calculated',0],
    ['UPDATE usage_history SET calculated_cost_usd=NULL','ledger',1],
    ['DROP TABLE usage_history','ledger',1],
    ['DROP TABLE request_cost_ledger','calculated',7]
  ]){
    db.exec('SAVEPOINT trial');omni.exec('SAVEPOINT trial');omni.exec(sql);
    const r=report(true);
    assert.equal(r.recent,true);
    acceptHistorical(db,{...r,recent:false},now);
    assert.equal(read().length,0);
    acceptHistorical(db,r,now);
    assert.equal(read()[0].units,units);assert.equal(read()[0].source,source);
    db.exec('ROLLBACK TO trial; RELEASE trial');omni.exec('ROLLBACK TO trial; RELEASE trial');
  }
});

test('v2 rejects missing, provisional and ambiguous zero values, malformed prices and duplicate usage',t=>{
  const {db,omni,read,report}=nativeFixture(t);
  omni.exec('UPDATE request_cost_ledger SET amount_usd=0');
  for(const sql of [
    'DELETE FROM usage_history',
    'UPDATE usage_history SET provider_cost_usd=NULL,calculated_cost_usd=NULL',
    'UPDATE usage_history SET provider_cost_usd=-1',
    'UPDATE usage_history SET provider_cost_usd=.000000000001',
    "UPDATE usage_history SET provider_cost_usd='false'",
    "UPDATE usage_history SET api_key_id='foreign'",
    "UPDATE usage_history SET connection_id='foreign'",
    "UPDATE usage_history SET model='foreign'",
    'UPDATE usage_history SET tokens_input=1',
    'UPDATE usage_history SET success=0',
    "UPDATE usage_history SET usage_provenance='estimated'",
    'INSERT INTO usage_history SELECT * FROM usage_history',
    "INSERT INTO call_logs SELECT * FROM call_logs; UPDATE call_logs SET combo_name='other',correlation_id='other' WHERE rowid=2",
    'DELETE FROM api_keys'
  ]){
    db.exec('SAVEPOINT trial');omni.exec('SAVEPOINT trial');omni.exec(sql);
    acceptHistorical(db,report(),now);
    assert.equal(read().length,0,sql);
    db.exec('ROLLBACK TO trial; RELEASE trial');omni.exec('ROLLBACK TO trial; RELEASE trial');
  }
  const r=report();
  for(const [amount,source] of [[0,'ledger'],[0,'unknown'],[-1,'provider'],[1.1,'calculated'],[null,'provider']]){
    const invalid=structuredClone(r);invalid.records[0][5]=amount;invalid.records[0][7]=source;
    acceptHistorical(db,invalid,now);assert.equal(read().length,0);
  }
});

test('admin rescans keep one lease, distinguish unanswered and empty and never borrow a recent receipt',t=>{
  const {db,omni,read}=nativeFixture(t);
  historicalSchema(db);
  const request={month:'2026-11',action:'rescanCosts',confirm:true};
  const coverage=(time=now)=>historyCoverage(db,at-50000,now,time);
  assert.throws(()=>queueHistorical(db,{...request,month:'2025-04'},now),{code:'no_history'});
  queueHistorical(db,request,now);
  assert.throws(()=>queueHistorical(db,request,now+100),{code:'scan_busy'});
  const lease=historicalRequest(db,now,2);
  assert.ok(lease);assert.equal(lease.version,2);
  assert.equal(historicalRequest(db,now+59999,2),null);
  assert.equal(coverage().streams[0].outcome,'pending');
  assert.equal(coverage(now+60001).streams[0].outcome,'unanswered');
  omni.exec('DELETE FROM call_logs');
  const empty=historicalQuotes(omni,lease,now);
  acceptHistorical(db,{...empty,recent:true},now);
  assert.equal(coverage().streams[0].outcome,'pending');
  acceptHistorical(db,empty,now);
  acceptHistorical(db,empty,now);
  assert.equal(read().length,0);
  assert.equal(coverage().streams[0].outcome,'empty');
  assert.equal(coverage().run.answered,1);
  assert.deepEqual(coverage().missingReasons,[{reason:'noLog',count:1}]);
  historicalRequest(db,now+60001,2);
  assert.equal(coverage(now+60001).run.state,'finished');
});

test('overfull windows shrink with no guessed costs, then a signed receipt resolves an earlier gap',t=>{
  const {db,omni,read}=nativeFixture(t);
  historicalSchema(db);
  queueHistorical(db,{action:'rescanCosts',month:'2026-11',confirm:true},now);
  const lease=historicalRequest(db,now,2);
  const dense={...lease,at:now,records:[],count:0,issue:'dense'};
  acceptHistorical(db,{...dense,issue:'unsupported'},now);
  const inspect=()=>historyCoverage(db,at-50000,now,now+60001);
  assert.equal(inspect().run.answered,0);
  acceptHistorical(db,dense,now);
  assert.equal(inspect().run.dense,1);
  assert.equal(inspect().missingReasons[0].reason,'dense');
  const next=historicalRequest(db,now+60001,2);
  assert.equal(next.end,lease.end);
  assert.equal(next.end-next.start,(lease.end-lease.start)/2);
  acceptHistorical(db,historicalQuotes(omni,next,now+60001),now+60001);
  const report=inspect();
  assert.equal(report.matched,1);assert.equal(report.confirmedZero,1);
  assert.equal(report.matchedUSD,'0.0000000000');
  assert.equal(report.run.matched,1);assert.equal(report.run.answered,2);
  assert.deepEqual(report.missingReasons,[]);
  assert.doesNotMatch(JSON.stringify(report),/account-secret|connection-secret|correlation-X|synthetic-gateway-key|owner/);
  assert.equal(read().length,1);
});

test('signed archive chains at most four leases, never advances a replay or the live stream, and respects cooldown',async t=>{
  const {sendHistory}=await import('../lib/model-evals.mjs');
  const {db,omni,read}=nativeFixture(t);
  let clock=now;
  t.mock.method(Date,'now',()=>clock);
  historicalSchema(db);
  const key=process.env.CHAT_GATEWAY_KEY;
  const link=evaluationLink(db,key,()=>[],()=>assert.fail('unexpected live ingest'));
  for(let i=1;i<=5;i++){
    const ts=at-i*600000;
    db.prepare("INSERT INTO ai_ledger VALUES(?,'owner','tier','chat','Gateway','dynamic-route',12,8,NULL,?)").run('task'+i,ts);
    db.prepare("INSERT INTO token_calls VALUES(?,'owner','tier','chat',?,20,'actual')").run('task'+i,ts-1200);
  }
  queueHistorical(db,{action:'rescanCosts',month:'2026-11',confirm:true},now);
  const packets=[];
  const send=async(_,opts)=>{
    const body=JSON.parse(opts.body);
    packets.push(body);
    return Response.json(link.accept(body));
  };
  const run=()=>db.prepare('SELECT * FROM historical_rescan WHERE id=1').get();
  await sendHistory(omni,key,historicalRequest(db,clock,2),send);
  assert.equal(packets.length,4);assert.equal(new Set(packets.map(x=>x.request.nonce)).size,4);
  assert.equal(run().windows,4);assert.equal(run().answered,4);
  assert.equal(read().length,1);
  assert.equal(link.accept(packets[0]).reply.history,undefined);
  assert.equal(historicalRequest(db,clock+59000,2),null);
  assert.equal(historicalRequest(db,clock,2,true),null);
  clock+=60001;
  await sendHistory(omni,key,historicalRequest(db,clock,2),send);
  assert.equal(run().windows,6);assert.equal(run().answered,6);
  assert.equal(run().state,'finished');assert.equal(run().matched,1);
  assert.equal(read().length,1);
  assert.equal(historyCoverage(db,at-4000000,now,clock).sources.missing,5);
});
