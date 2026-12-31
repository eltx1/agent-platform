import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {platform} from '../lib/platform.mjs';
import {subscriptionEvents,recordFee} from '../lib/subscriptions.mjs';
import {aiControl} from '../lib/ai-control.mjs';
import {financeCenter} from '../lib/finance-center.mjs';
import {ensureOperations} from '../lib/operations.mjs';
import {operatingSummary} from '../lib/operating-summary.mjs';

const now=Date.UTC(2027,0,1,1),dec=Date.UTC(2026,11,31,21),cutoff=now-1200000;
function fixture(t,path=':memory:'){
  const db=new DatabaseSync(path);
  t.after(()=>db.close());
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE);
    INSERT INTO users VALUES('u','private-handle'),('b','private-owner');
    CREATE TABLE inference_uses(user,period,state);
    CREATE TABLE posts(id TEXT PRIMARY KEY,user,body);
    CREATE TABLE work(id TEXT PRIMARY KEY,user,mode,title,result,created);
    CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state,created INTEGER,updated INTEGER);
    CREATE TABLE agent_phases(job TEXT PRIMARY KEY,attempt INTEGER,sent INTEGER,returned INTEGER,reviewed INTEGER);
    CREATE TABLE agent_events(seq INTEGER PRIMARY KEY,job,state,created INTEGER);
    CREATE TABLE agent_activity(seq INTEGER PRIMARY KEY,job,kind,review,created INTEGER);`);
  const admin=user=>user?.id==='admin';
  platform(db,5,null,{live:true,active:true});
  subscriptionEvents(db);
  aiControl(db,{admin,model:'chat'});
  const finance=financeCenter(db,{admin,live:true});
  ensureOperations(db);
  const ledger=(name,price,created=dec)=>db.prepare(`INSERT INTO ai_ledger
    VALUES(?,'u','Plus','chat','private-provider','private-route',12,18,?,?)`).run(name,price,created);
  const cash=(id,kind,cents,created=dec)=>db.prepare("INSERT INTO ai_cash VALUES(?,?,?,'private-note',?)")
    .run(id,kind,cents,created);
  return {db,ledger,cash,finance};
}

test('private summary reconciles two UTC months, exact receipts, unknowns, quote and tariff without leaking row data',t=>{
  const {db,ledger,finance}=fixture(t);
  for(const [i,source] of ['provider','calculated','ledger'].entries()){
    const id='private-'+source;
    ledger(id,80000);
    db.prepare('INSERT INTO ai_omni_costs VALUES(?,?,?,?,?,?)').run(id,'private-digest-'+i,source,i?i*99:0,'private-model',dec);
  }
  ledger('admission',2);
  db.exec("INSERT INTO ai_price_proof VALUES('admission',7,0,0,0,NULL)");
  ledger('quote',null);
  db.exec("INSERT INTO finance_models VALUES('quote',NULL,NULL,1999)");
  ledger('tariff',null);
  db.exec(`INSERT INTO ai_usage_split VALUES('tariff',NULL,0);
    INSERT INTO ai_call_identity VALUES('tariff','private-model','private-key',${dec});
    INSERT INTO ai_tariffs VALUES(1,'private-model','private-key',${dec-100},${dec+100},10000,20000,10000,
      'private-source',NULL,${dec},NULL,NULL)`);
  ledger('missing',null);
  ledger('new',0,Date.UTC(2027,0,1));
  ledger('future',999,now+1);
  const data=operatingSummary(db,now);
  assert.doesNotMatch(JSON.stringify(data),/private-|Plus|Starter/);
  const [old,current]=data.months;
  assert.deepEqual([old.month,old.closed,current.month,current.closed],['2026-12',true,'2027-01',false]);
  assert.deepEqual(old.ledger,{
    calls:7,provider:1,calculated:1,ledger:1,admission:1,quote:1,tariff:1,missing:1,matched:3,confirmedZero:1,
    matchedUSD:'0.0000000297',pricedUSD:'0.0000020304',routerEstimateUSD:'0.000001999',tariffEstimateUSD:'0.0000480000'
  });
  assert.equal(old.cash.netUSD,null);
  assert.equal(old.ledger.pricedUSD,finance.read({id:'admin'}, {view:'statement',month:'2026-12'},now).amountsUSD.known);
  assert.equal(current.ledger.calls,1);
  assert.equal(current.ledger.pricedUSD,'0.00');
  assert.equal(current.ledger.matchedUSD,null);
  assert.equal(current.ledger.confirmedZero,0);
  const rolling=operatingSummary(db,Date.UTC(2027,2,15));
  assert.deepEqual(rolling.months.map(x=>x.month),['2027-02','2027-03']);
  assert.equal(rolling.months[0].cash.netUSD,null);
});

test('payment fees, refunds and expenses are counted once, and incomplete settlement holds back net',t=>{
  const {db,cash,ledger}=fixture(t);
  cash('private-payment','income',1700);
  cash('refund','refund',160);
  cash('expense','expense',100);
  db.exec(`INSERT INTO billing_sources VALUES('web','private-subscription','u',1,'Plus',${dec+1000});
    INSERT INTO billing_receipts VALUES('web','private-subscription',1,'private-payment');
    INSERT INTO ai_allocations VALUES('private-payment','Plus')`);
  ledger('priced',270000);
  const month=()=>operatingSummary(db,now).months[0];
  assert.equal(month().gaps.missingFees,1);
  assert.equal(month().cash.netUSD,null);
  recordFee(db,'private-payment',25,'web','Plus',dec);
  assert.deepEqual(month().cash,{entries:4,salesUSD:'17.00',refundsUSD:'1.60',feesUSD:'0.25',operatingUSD:'1.00',
    invoiceUSD:null,netUSD:'13.88'});
  ledger('unpriced',null);
  assert.equal(month().cash.netUSD,null);
  db.prepare("INSERT INTO ai_invoice_totals VALUES(1,'2026-12',100,'private-note',?)").run(dec);
  assert.equal(month().cash.netUSD,'13.15');
  assert.equal(month().ledger.missing,1);
  db.exec("UPDATE ai_cash SET cents=50 WHERE receipt='fee/private-payment'");
  assert.equal(month().cash.netUSD,null);
  assert.ok(month().gaps.broken);
  assert.doesNotMatch(JSON.stringify(month()),/private-|Plus|web/);
});

test('prior and live release periods isolate straddlers, reject idle evidence and return observed peak concurrency',t=>{
  const {db}=fixture(t);
  assert.equal(operatingSummary(db,now).timing.release,null);
  db.prepare('INSERT INTO finance_web_release VALUES(1,?,?)').run('private-prior',dec);
  db.prepare('UPDATE finance_web_release SET revision=?,observed=?').run('private-live',cutoff);
  const chat=db.prepare('INSERT INTO chat_latency VALUES(?,?,?,?,?)');
  for(let i=1;i<=20;i++){
    chat.run('private-before-'+i,cutoff-60000+i,1000*i,1200*i,0);
    chat.run('private-after-'+i,cutoff+60000+i,500*i,700*i,1);
  }
  chat.run('crosses',cutoff+1,20,100,0);
  chat.run('bad',cutoff+10,100,1,0);
  chat.run('stale',now-8*86400000,99999,99999,0);
  const event=db.prepare('INSERT INTO agent_events(job,state,created) VALUES(?,?,?)');
  const put=(id,user,start)=>{
    db.prepare("INSERT INTO agent_jobs VALUES(?,?,'complete',?,?)").run(id,user,start,start+800);
    event.run(id,'queued',start);event.run(id,'running',start+100);event.run(id,'complete',start+800);
    db.prepare('INSERT INTO agent_phases VALUES(?,?,?,?,?)').run(id,start+100,start+200,start+600,start+750);
    db.prepare("INSERT INTO agent_activity(job,kind,created) VALUES(?,'agent-request',?)").run(id,start+400);
  };
  put('private-job1','u',cutoff-20000);
  put('private-job2','u',cutoff+1000);
  put('private-job3','u',cutoff+1100);
  put('private-job4','b',cutoff+1200);
  db.prepare("INSERT INTO operation_heartbeat VALUES(1,0,?,2,6)").run(now-5000);
  const {timing,capacity}=operatingSummary(db,now);
  assert.equal(timing.week.chat.count,41);
  assert.equal(timing.previous.chat.count,20);
  assert.equal(timing.previous.chat.p95,19000);
  assert.equal(timing.previous.chat.median,10500);
  assert.equal(timing.release.chat.median,5250);
  assert.equal(timing.release.chat.count,20);
  assert.equal(timing.release.chat.p95,9500);
  assert.equal(timing.release.chat.prepared.count,20);
  assert.equal(timing.release.chat.excluded,2);
  assert.equal(timing.previous.agent.count,1);
  assert.equal(timing.release.agent.count,3);
  assert.equal(timing.release.agent.modelP95,400);
  assert.equal(timing.release.agent.totalP95,800);
  assert.equal(capacity.peakJobs,3);
  assert.equal(capacity.peakUsers,2);
  assert.equal(capacity.workerLimit,2);
  assert.equal(capacity.workerCeiling,6);
  db.exec("UPDATE operation_heartbeat SET effective=NULL;UPDATE operation_policy SET parallel=4");
  assert.equal(operatingSummary(db,now).capacity.workerCeiling,4);
  assert.equal(operatingSummary(db,now).capacity.workerLimit,null);
  assert.equal(operatingSummary(db,now+20000).capacity.workerCeiling,null);
  db.exec("UPDATE operation_policy SET paused=1");
  assert.equal(operatingSummary(db,now).capacity.workerCeiling,null);
  assert.equal(operatingSummary(db,now+20000).capacity.workerLimit,null);
  assert.doesNotMatch(JSON.stringify({timing,capacity}),/private-/);
});

test('summary runs from a separate read-only connection without installing schema or changing usage',t=>{
  const dir=mkdtempSync(join(tmpdir(),'lord-private-report-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const path=join(dir,'test.sqlite');
  const {db,ledger}=fixture(t,path);
  ledger('private-unknown',null);
  db.prepare("INSERT INTO ai_tasks VALUES('gap','u','Plus','chat',?)").run(dec);
  db.prepare("INSERT INTO agent_jobs VALUES('gap','u','complete',?,?)").run(dec,dec+1);
  const reader=new DatabaseSync(path,{readOnly:true});
  t.after(()=>reader.close());
  reader.exec('PRAGMA query_only=ON');
  const before=reader.prepare('SELECT total_changes() n').get().n;
  const data=operatingSummary(reader,now);
  assert.equal(data.months[0].gaps.unmetered,1);
  assert.equal(data.months[0].ledger.calls,1);
  assert.equal(data.months[0].ledger.pricedUSD,null);
  assert.equal(data.timing.week.chat.p95,null);
  assert.equal(reader.prepare('SELECT total_changes() n').get().n,before);
  assert.equal(reader.isTransaction,false);
  assert.ok(Buffer.byteLength(JSON.stringify(data))<4096);
});

test('only admins can read a fixed aggregate operations snapshot through the existing finance worker',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'lord-ops-snapshot-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const {finance,ledger,db,cash}=fixture(t,join(dir,'test.sqlite'));
  ledger('private-measurement',333);
  cash('private-funding','income',299);
  const before=db.prepare('SELECT total_changes() n').get().n;
  const q={view:'operationsSnapshot'},admin={id:'admin'};
  for(const denied of [null,{id:'u'}]){
    assert.throws(()=>finance.read(denied,q,now),{status:403});
    await assert.rejects(finance.readAsync(denied,q,now),{status:403});
  }
  await assert.rejects(finance.readAsync(admin,{...q,handle:'private-handle'},now),{status:400});
  const report=await finance.readAsync(admin,q,now);
  assert.deepEqual(report,finance.read(admin,q,now));
  assert.equal(report.view,q.view);
  assert.equal(report.version,1);
  assert.equal(report.months[0].ledger.pricedUSD,'0.000333');
  assert.equal(report.months[0].cash.netUSD,'2.989667');
  assert.equal(report.acceptance.physicalVoice,null);
  assert.equal(report.acceptance.quota.freePlanStrict,false);
  assert.equal(db.prepare('SELECT total_changes() n').get().n,before);
  assert.doesNotMatch(JSON.stringify(report),/private-|Starter|Plus/);
});

test('key basis uses exact units and cash once, isolates months and never declares realized net',t=>{
  const {db,ledger,cash}=fixture(t);
  ledger('missing',null);
  ledger('known',1e6);
  cash('payment','income',1234);cash('money-back','refund',111);cash('expense','expense',22);
  const meter={count:4,priced:4,failed:0,unpriced:0,usd:'0.1234567899'};
  const gateway={at:now-2000,months:[{month:'2026-12',ledger:meter}]};
  const read=()=>operatingSummary(db,now,gateway).months;
  const [prior,current]=read();
  assert.equal(prior.cash.netUSD,null);
  assert.deepEqual(prior.keyEstimate,{at:now-2000,rows:4,usd:'0.1234567899',balanceUSD:'10.8865432101'});
  assert.equal(current.keyEstimate,null);
  meter.unpriced=1;meter.count++;
  assert.equal(read()[0].keyEstimate,null);
  meter.unpriced=0;meter.count--;
  db.prepare("INSERT INTO ai_invoice_totals VALUES(1,'2026-12',200,'private-note',?)").run(dec);
  assert.equal(read()[0].keyEstimate,null);
  assert.equal(read()[0].cash.netUSD,'9.01');
});
