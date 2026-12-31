import test from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import {Readable} from 'node:stream';
import {platform,membershipFor,freePlan} from '../lib/platform.mjs';
import {rememberIdentity,syncTariffs} from '../lib/price-evidence.mjs';
import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {aiControl} from '../lib/ai-control.mjs';
import {observeModel} from '../lib/model-performance.mjs';
import {financeCenter} from '../lib/finance-center.mjs';

const op={id:'admin'},outsider={id:'other'},admin=user=>user?.id===op.id;
const now=Date.now(),start=Math.floor(now/86400000)*86400000;
const basic={plan:'Starter',channel:'chat',provider:'Gateway',route:'test/direct',input:0,output:0};
const paid={...basic,input:100,output:200,plan:'Plus',route:'chat'};
const defaults={action:'create',pool:'trial',unit:'requests',period:'day',routes:[basic.route],
  cap:2,baseline:0,version:0,confirm:true,start};
function fixture(t,path=':memory:'){
  const db=new DatabaseSync(path);
  t.after(()=>db.close());
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE);
    INSERT INTO users VALUES('a','salma'),('b','omar'),('admin','owner');
    CREATE TABLE inference_uses(user,period,state);
    CREATE TABLE posts(id TEXT PRIMARY KEY,user,body);
    CREATE TABLE work(id TEXT PRIMARY KEY,user,mode,title,result,created);
    CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state,created INTEGER,updated INTEGER);
    CREATE TABLE relay_timings(work TEXT PRIMARY KEY,nanoUSD INTEGER);`);
  const {budget}=platform(db,5,null,{live:true,active:true});
  const bill=subscriptionEvents(db);
  const ai=aiControl(db,{admin,model:'chat'});
  db.exec(`INSERT INTO ai_models VALUES('test/direct','Gateway',1,0,0,0);
    INSERT INTO ai_models VALUES('test/other','Gateway',1,0,0,0);
    INSERT INTO ai_models VALUES('test/paid','Gateway',1,0,1,2);`);
  const finance=financeCenter(db,{admin,live:true});
  finance.bind(ai);
  const read=(view,more={},at=now)=>finance.read(op,{view,...more},at);
  const save=(d,at=now)=>finance.write(op,d,at);
  const call=(id,user,p=paid,usage={prompt_tokens:110,completion_tokens:40})=>{
    budget.hold(id,user,p,300,110,now);
    budget.settle(id,user,usage,()=>ai.meter(id,user,p,usage));
  };
  return {db,ai,bill,budget,finance,read,save,call};
}
function signed(t,bill){
  const previous=process.env.BILLING_ADAPTER_SECRET;
  const key=process.env.BILLING_ADAPTER_SECRET='x'.repeat(36);
  t.after(()=>{if(previous===undefined)delete process.env.BILLING_ADAPTER_SECRET;else process.env.BILLING_ADAPTER_SECRET=previous});
  return d=>{
    const ts=Math.floor(Date.now()/1000),raw=Buffer.from(JSON.stringify(d)),req=Readable.from([raw]);
    req.headers={'x-platform-time':String(ts),'x-platform-signature':createHmac('sha256',key).update(ts+'.').update(raw).digest('hex')};
    return bill(req);
  };
}
const payment={subscription:'private-sub',provider:'web',plan:'Plus',user:'a',revision:1,until:now+600000,
  settlement:{id:'private-receipt',occurred:now,currency:'USD',kind:'income',cents:1299,feeCents:30}};

test('32 reports aggregate retries and reviews once, preserve attribution, and distinguish quotes from real charges',t=>{
  const {db,call,read,finance,budget}=fixture(t);
  assert.throws(()=>finance.read(outsider),{status:403});
  for(const q of [{view:'constructor'},{month:'1999-00'},{handle:"' or 1=1"},{offset:'-1'},{task:'a/../'},{model:'<script>'}])
    assert.throws(()=>finance.read(op,q),{status:400});
  call('job/1','a',{...paid,channel:'agent'});
  call('job/2','a');
  call('job/3','a',{...paid,input:null});
  call('job-2/1','b',{...paid,input:0,output:0});
  for(const work of ['job/1','job/2','job/3','job-2/1']){
    db.prepare('INSERT INTO relay_timings VALUES(?,999000)').run(work);
    observeModel(db,work,{model:'target',provider:'vendor'},{channel:'agent',kind:'coding',job:'job'});
  }
  db.exec("INSERT INTO work VALUES('job','a','agent','never reveal body','secret text',1)");
  const account=read('account').items;
  assert.equal(account.length,2);
  assert.equal(account[0].cost,380);
  assert.equal(account[0].estimate,999);
  assert.equal(account[0].quoted,1);
  assert.equal(account[1].estimate,0);
  assert.equal(account[1].cost,0);
  assert.equal(read('task',{handle:'@SALMA'}).items[0].job,'job');
  assert.equal(read('task',{handle:'omar'}).items[0].job,'job-2');
  assert.equal(read('call',{task:'job'}).items.length,3);
  db.exec("DELETE FROM model_observations");
  assert.equal(read('model').items[0].model,'vendor/target');
  assert.equal(read('account',{model:'vendor/target'}).items.length,2);
  assert.doesNotMatch(JSON.stringify(read('call')),/never reveal body|secret text/);
  budget.hold('pending','b',basic,10,100,now);
  db.prepare("INSERT INTO ai_tasks VALUES('zero','a','Plus','chat',?)").run(now);
  db.prepare("INSERT INTO agent_jobs VALUES('zero','a','running',?,?)").run(now,now);
  assert.equal(read('call',{task:'pending'}).items[0].gaps,1);
  assert.equal(read('call',{task:'zero'}).items[0].gaps,1);
  assert.equal(read('statement').coverage.issues.receipt,2);
  budget.settle('pending','b',{total_tokens:90},()=>{});
  const missing=read('call',{task:'pending'}).items[0];
  assert.equal(missing.gaps,1);assert.equal(missing.unknown,1);assert.equal(missing.tokens,90);
});

test('32 preserves sub-microdollar precision and stable pagination',t=>{
  const {call,read}=fixture(t);
  for(let i=0;i<43;i++)call('t'+i,'a',{...paid,input:.01},{prompt_tokens:1,completion_tokens:0});
  assert.equal(read('call').items.length,40);
  assert.equal(read('call').more,true);
  assert.equal(read('call',{offset:'40'}).items.length,3);
  assert.equal(read('task',{task:'t10'}).items[0].cost,.0001);
  assert.equal(read('account').items[0].cost,.0043);
});

test('32 reconciles settlement and admission months and drills into unmatched, linked and unmetered gaps',t=>{
  const {ai,budget,call,db,read}=fixture(t);
  const pending={...paid,input:null};
  call('matched','a',pending,{estimated_tokens:20});
  call('cross-month','a',pending);
  budget.hold('open','a',pending,10,5,now);
  budget.hold('orphan','a',pending,10,5,now);
  budget.settle('orphan','a',{total_tokens:7},()=>{});
  budget.hold('timeout','a',pending,10,5,now);
  budget.settle('timeout','a',{},()=>{});
  const previous=Date.parse(new Date(now).toISOString().slice(0,7)+'-01')-1;
  db.prepare("UPDATE token_calls SET created=? WHERE id='cross-month'").run(previous);
  db.prepare("INSERT INTO ai_tasks VALUES('empty','a','Plus','chat',?)").run(now);
  db.prepare("INSERT INTO agent_jobs VALUES('empty','a','running',?,?)").run(now,now);
  const before=db.prepare('SELECT total_changes() n').get().n;
  const c=read('statement').coverage;
  assert.equal(c.ledger,ai.read(op).totals.unpriced);
  assert.equal(c.calls,6);assert.equal(c.gaps,5);
  assert.deepEqual(c.entries,{
    linked:{calls:2,gaps:1,noPrice:2},ledgerOnly:{calls:0,gaps:0,noPrice:0},
    unmatched:{calls:3,gaps:3,noPrice:3},task:{calls:1,gaps:1,noPrice:1}
  });
  assert.deepEqual(c.reasons,{identity:1,estimated:1,held:1,orphan:1,unconfirmed:1,unmetered:1});
  assert.equal(read('statement',{},previous).coverage.calls,0);
  assert.equal(read('call',{issue:'estimated'}).items[0].entry,'linked');
  assert.equal(read('call',{issue:'unconfirmed'}).items[0].entry,'unmatched');
  assert.throws(()=>read('account',{issue:'invalid'}),{status:400});
  assert.equal(db.prepare('SELECT total_changes() n').get().n,before);
});

test('32 preserves historical counts and distinguishes unreported cache reads from an observed zero',t=>{
  const {call,db,read,ai}=fixture(t);
  const input={prompt_tokens:50,completion_tokens:4},pending={...paid,input:null};
  ai.meter('old','a',pending,input);
  call('mismatch','a',pending,{...input,total_tokens:60});
  db.exec("DELETE FROM ai_usage_split WHERE work IN ('old','mismatch')");
  call('no-split','a',pending,{total_tokens:30});
  call('write','a',pending,{...input,unpriced_cache_write:true});
  call('flat','a',paid,input);
  call('explicit','a',paid,{...input,prompt_tokens_details:{cached_tokens:0}});
  call('discount','a',{...paid,cached:20},{...input,prompt_tokens_details:{cached_tokens:0}});
  call('output','a',{...paid,cached:20},{prompt_tokens:0,completion_tokens:4});
  call('hit','a',paid,{...input,prompt_tokens_details:{cached_tokens:7}});
  db.exec("DELETE FROM ai_usage_split WHERE work IN ('flat','discount','hit')");
  const s=read('statement'),c=s.coverage;
  assert.equal(c.ledger,9);assert.equal(c.cacheReported,3);assert.equal(c.entries.ledgerOnly.calls,1);
  assert.deepEqual(c.reasons,{counts:1,differentTotal:1,legacyUsage:1,blocked:1});
  assert.equal(c.issues.usage,4);assert.equal(s.amountsUSD.net,null);
  const row=read('account').items[0];
  assert.equal(row.cacheReported,3);assert.equal(row.cached,7);
  const old=read('call',{issue:'legacyUsage'}).items[0];
  assert.equal(old.tokens,54);assert.equal(old.cached,null);assert.equal(old.priceIssue,'usage');
  assert.equal(read('call',{task:'flat'}).items[0].cached,null);
  assert.equal(read('call',{task:'output'}).items[0].cached,null);
  assert.equal(read('call',{task:'explicit'}).items[0].cached,0);
  assert.equal(read('call',{task:'discount'}).items[0].cached,0);
});

test('33 binds subscription at dispatch and accounts for signed gross, fees and refunds once',async t=>{
  const {bill,read,db,ai,budget,call}=fixture(t);
  const send=signed(t,bill);
  await send(payment);await send(payment);
  await assert.rejects(send({...payment,settlement:{...payment.settlement,feeCents:-2}}),{status:400});
  await assert.rejects(send({...payment,settlement:{...payment.settlement,feeCents:4}}),{status:409});
  assert.equal(db.prepare('SELECT count(*) n FROM ai_cash').get().n,2);
  budget.hold('admitted','a',paid,2000,30,now);
  await send({...payment,revision:2,until:0,settlement:{...payment.settlement,id:'refund',kind:'refund',cents:100,feeCents:0}});
  const usage={prompt_tokens:110,completion_tokens:40};
  budget.settle('admitted','a',usage,()=>ai.meter('admitted','a',paid,usage));
  const report=read('profit');
  assert.doesNotMatch(JSON.stringify(report),/private-receipt|private-sub/);
  const x=report.items[0];
  assert.equal(x.calls,1);assert.equal(x.net,(1299-100-30)*10000-190);assert.deepEqual(x.reasons,[]);
  assert.equal(report.shared.length,0);
  call('other','b',basic);
  db.prepare("INSERT INTO ai_cash VALUES('op','expense',200,'shared',?)").run(now);
  assert.deepEqual(read('profit',{handle:'salma'}).items[0].reasons,['overhead']);
  const projected=read('profit',{handle:'salma',allocate:'tokens'}).items[0];
  assert.equal(projected.overhead,1000000);assert.equal(projected.net,x.net-1000000);
  assert.equal(read('profit',{handle:'omar'}).items[0].net,null);
  db.prepare("INSERT INTO ai_invoice_totals VALUES(1,?,32,'reconciled',?)").run(new Date(now).toISOString().slice(0,7),now);
  assert.equal(read('profit',{handle:'salma',allocate:'tokens'}).items[0].net,null);
});

test('33 incomplete settlement evidence and overlapping entitlements never imply a zero fee or an invented subscription',async t=>{
  const {bill,read,db,call}=fixture(t);
  const send=signed(t,bill);
  await send({...payment,settlement:{...payment.settlement,feeCents:undefined}});
  assert.deepEqual(read('profit').items[0].reasons,['fees']);
  db.prepare("INSERT INTO billing_sources VALUES('apple','other','a',1,'Plus',?)").run(now+30000);
  call('no-match','a');
  const result=read('profit').items;
  assert.equal(result.length,2);
  assert.equal(result.filter(r=>r.ref).length,1);
  assert.equal(result.find(r=>r.ref).calls,0);
  assert.equal(result.find(r=>!r.ref).calls,1);
  assert.ok(result.every(r=>r.net===null));
});

const day=new Date(now).toISOString().slice(0,10),month=day.slice(0,7);
const statement=(...rows)=>({action:'previewFees',month,
  csv:['provider,transaction_id,day_utc,kind,amount_usd,fee_usd',...rows].join('\r\n')});
const match=`web,private-receipt,${day},income,12.99,0.30`;
const omitted={...payment,settlement:{...payment.settlement,feeCents:undefined}};
const apply=(request,preview)=>({...request,action:'applyFees',fingerprint:preview.fingerprint,confirm:true});

test('33 monthly statement reconciles signed fees and partial contributions to the invoice with exact fractional USD',async t=>{
  const {read,bill,call,db}=fixture(t);
  assert.equal(read('statement').amountsUSD.net,null);
  const send=signed(t,bill);
  await send(payment);
  await send({...payment,revision:2,settlement:{...payment.settlement,id:'refund',kind:'refund',cents:75,feeCents:0}});
  call('account/1','a');
  call('other/1','b',{...paid,input:.01},{prompt_tokens:1,completion_tokens:0});
  const cash=db.prepare("INSERT INTO ai_cash VALUES(?,?,?,'sensitive-note',?)");
  cash.run('private-manual','income',200,now);
  cash.run('private-refund','refund',50,now);
  cash.run('private-operations','expense',100,now);
  cash.run('previous','income',2200,Date.parse(month+'-01')-1);
  const report=read('statement');
  assert.doesNotMatch(JSON.stringify(report),/private|sensitive/);
  assert.equal(report.items.length,6);
  const fee=report.items.find(x=>x.source==='fee');
  const receipt=report.items.find(x=>x.ref===fee.linked);
  assert.equal(receipt.fee,30);
  assert.equal(receipt.subscription,read('profit',{handle:'salma'}).items[0].ref);
  assert.equal(report.coverage.unassigned,1);
  assert.deepEqual(report.amountsUSD,{
    receipts:'12.24',fees:'0.30',linkedCost:'0.00019',subscriptionPartial:'11.93981',
    manual:'1.50',operating:'1.00',feeDifference:'0.00',otherCost:'0.0000000001',
    partial:'12.4398099999',known:'0.0001900001',invoice:null,discrepancy:null,invoiceRemainder:null,net:'12.4398099999'
  });
  const invoice=db.prepare("INSERT INTO ai_invoice_totals VALUES(?,?,?,'private-invoice',?)");
  invoice.run(1,month,50,now);
  assert.equal(read('statement').amountsUSD.discrepancy,'0.4998099999');
  assert.equal(read('statement').amountsUSD.net,'11.94');
  invoice.run(2,month,0,now);
  assert.equal(read('statement').amountsUSD.discrepancy,'-0.0001900001');
  assert.equal(read('statement').amountsUSD.net,'12.44');
  call('other/2','b',{...paid,input:null});
  assert.equal(read('statement').amountsUSD.discrepancy,null);
  assert.equal(read('statement').amountsUSD.invoiceRemainder,'-0.0001900001');
  assert.equal(read('statement').amountsUSD.net,'12.44');
  invoice.run(3,month,null,now);
  assert.equal(read('statement').amountsUSD.net,null);
  db.exec("UPDATE ai_cash SET cents=31 WHERE receipt LIKE 'fee/%'");
  const broken=read('statement');
  assert.equal(broken.amountsUSD.feeDifference,'0.01');
  assert.ok(broken.broken);
  assert.ok(read('profit',{handle:'salma'}).items[0].reasons.includes('broken'));
});

test('33 operator-only preview fills missing fees once, including explicit zero, without new access or gross receipts',async t=>{
  const {bill,read,save,finance,db,ai}=fixture(t);
  const send=signed(t,bill);
  await send(omitted);
  const refund={...payment,revision:2,settlement:{...omitted.settlement,id:'second',kind:'refund',cents:300}};
  await send(refund);
  const request=statement(match,`web,second,${day},refund,3,0`);
  assert.throws(()=>finance.write(outsider,request),{status:403});
  const sources=()=>db.prepare('SELECT * FROM billing_sources').all();
  const access=sources(),preview=save(request);
  assert.equal(preview.newFees,2);assert.equal(preview.feeCents,30);assert.equal(preview.conflicts,0);
  assert.doesNotMatch(JSON.stringify(preview),/private-receipt|private-sub|second/);
  assert.equal(read('statement').missingFees,2);
  assert.equal(read('statement').amountsUSD.net,null);
  assert.equal(ai.read(op,month).financials.margin,null);
  const operation=apply(request,preview);
  assert.throws(()=>save({...operation,confirm:false}),{status:400});
  assert.throws(()=>save({...operation,csv:request.csv.replace('0.30','0.31')}),{status:409});
  assert.throws(()=>finance.write(outsider,operation),{status:403});
  assert.equal(db.prepare('SELECT count(*) n FROM billing_fees').get().n,0);
  db.exec(`CREATE TRIGGER abort_last_fee BEFORE INSERT ON billing_fee_statements
    WHEN NEW.receipt='web/second' BEGIN SELECT RAISE(ABORT,'last row failed'); END`);
  assert.throws(()=>save(operation),/last row failed/);
  assert.equal(db.prepare('SELECT count(*) n FROM billing_fees').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM ai_cash').get().n,2);
  db.exec('DROP TRIGGER abort_last_fee');
  assert.deepEqual(save(operation),{ok:true});
  assert.throws(()=>save(operation),{status:409});
  assert.equal(save(request).newFees,0);
  await send(omitted);await send(refund);await send(payment);
  await assert.rejects(send({...payment,settlement:{...payment.settlement,feeCents:31}}),{status:409});
  assert.deepEqual(sources(),access);
  assert.equal(db.prepare('SELECT count(*) n FROM billing_fees').get().n,2);
  assert.equal(db.prepare('SELECT count(*) n FROM ai_cash').get().n,3);
  assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE action='finance-applyFees'").get().n,1);
  assert.equal(read('statement').amountsUSD.net,'9.69');
  assert.equal(read('statement').groups.find(x=>x.source==='settlement').imported,2);
  assert.equal(read('profit').items[0].net,9690000);
  assert.equal(ai.read(op,month).financials.margin,9690000);
});

test('33 rejects duplicate, invalid, unmatched or stale CSV as a batch and never overwrites a signed amount',async t=>{
  const {bill,save,db,read}=fixture(t);
  const send=signed(t,bill);
  await send(omitted);
  const request=statement(match);
  for(const invalid of [statement(match,match),statement(match.replace(day,month+'-32')),
    statement(match.replace('0.30','')),statement(match.replace('0.30','-2')),statement(match.replace('0.30','1e3')),
    statement(match.replace('12.99','0')),statement(match.replace('12.99','12.990')),
    statement(match.replace('private-receipt','=unsafe')),statement(...Array(201).fill(match)),{...request,csv:'x'.repeat(24001)}])
    assert.throws(()=>save(invalid),{status:400});
  const stale=apply(request,save(request));
  db.exec('UPDATE ai_version SET version=version+1');
  assert.throws(()=>save(stale),{status:409});
  const unknown=statement(match,match.replace('private-receipt','other'));
  const preview=save(unknown);
  assert.equal(preview.conflicts,1);assert.equal(preview.items[1].status,'missing');
  assert.throws(()=>save(apply(unknown,preview)),{status:409});
  await send({...payment,revision:2,settlement:{...payment.settlement,id:'other'}});
  await assert.rejects(send({...payment,revision:2,settlement:{...omitted.settlement,id:'other'}}),{status:409});
  const conflict=statement(match,match.replace('private-receipt','other').replace('0.30','0.40'));
  assert.equal(save(conflict).items[1].status,'conflict');
  assert.throws(()=>save(apply(conflict,save(conflict))),{status:409});
  assert.equal(read('statement').missingFees,1);
  assert.equal(read('statement').amountsUSD.fees,'0.30');
});

test('32 keeps separate router evidence after telemetry rotation with unknown identity and excludes known free charges',t=>{
  const {db,read,call}=fixture(t);
  call('quoted/1','a',{...paid,input:null});
  call('quoted/2','a',{...paid,input:null});
  call('quoted/3','a',basic);
  for(const work of ['quoted/1','quoted/2','quoted/3'])observeModel(db,work,{}, {channel:'agent',kind:'coding'});
  db.exec(`UPDATE model_sources SET quote=1 WHERE work='quoted/2';
    INSERT INTO relay_timings VALUES('quoted/1',375),('quoted/2',-1),('quoted/3',30000);
    DELETE FROM relay_timings;
    DELETE FROM model_observations`);
  const row=read('account').items[0],report=read('statement');
  assert.equal(row.quoted,2);assert.equal(row.priced,1);assert.equal(row.noPrice,0);
  assert.equal(row.estimate,.376);assert.equal(row.tariffed,0);
  assert.equal(report.coverage.routerUSD,'0.000000376');
  assert.equal(report.amountsUSD.net,null);
  assert.equal(report.amountsUSD.known,'0.00');
});

test('32 finance labels price evidence individually and never bills a matching registry tariff',t=>{
  const {db,read,call}=fixture(t);
  const target={model:'tenant/changing',fingerprint:'a'.repeat(64),
    tariff:{input:2,output:4,cached:2,source:'Fixture statement',from:now-10000,until:now+60000}};
  for(const work of ['adaptive/1','adaptive/2','adaptive/3']){
    call(work,'a',{...paid,input:null});
    observeModel(db,work,{provider:'tenant',model:'changing'},{channel:'agent',kind:'coding'});
    rememberIdentity(db,work,target.model,work==='adaptive/3'?'b'.repeat(64):target.fingerprint);
  }
  syncTariffs(db,[target],now);
  db.exec("INSERT INTO relay_timings VALUES('adaptive/2',9); DELETE FROM model_observations");
  const row=read('model').items[0],r=read('statement');
  assert.equal(row.model,target.model);
  assert.equal(row.quoted,1);assert.equal(row.tariffed,1);assert.equal(row.noPrice,1);
  assert.equal(row.cost,0);assert.equal(row.tariffEstimate,380);
  assert.equal(r.coverage.tariffEstimate,380);assert.equal(r.coverage.routerUSD,'0.000000009');
  assert.deepEqual(r.coverage.issues,{receipt:0,usage:0,identity:0,rate:1,cache:0});
  assert.equal(read('call').items.find(x=>x.work==='adaptive/3').priceIssue,'rate');
  assert.equal(r.amountsUSD.net,null);
  db.prepare('UPDATE ai_tariffs SET revoked=?').run(now);
  assert.equal(read('statement').coverage.noPrice,2);
});

test('33 custom plan activity and billing priority agree across member access and operator counts without assuming a price',async t=>{
  const {db,bill,read}=fixture(t),send=signed(t,bill);
  const previous=process.env.PLATFORM_ADMIN_ID;
  process.env.PLATFORM_ADMIN_ID=op.id;
  t.after(()=>{if(previous===undefined)delete process.env.PLATFORM_ADMIN_ID;else process.env.PLATFORM_ADMIN_ID=previous});
  db.exec("INSERT INTO plans VALUES('RegionalX',100,150,0)");
  const product=platform(db,5);
  const counts=()=>product.get('/api/admin',op,new URLSearchParams()).planCounts;
  assert.equal(counts().RegionalX,0);
  for(const plan of [freePlan,'Missing'])await assert.rejects(send({...payment,plan}),{status:400});
  await send({...payment,plan:'RegionalX'});
  assert.equal(counts().RegionalX,1);assert.equal(membershipFor(db,'a').code,'RegionalX');
  assert.equal(read('profit').items[0].net,12690000);
  await send({...payment,subscription:'multi',plan:'Business',until:now+60000,settlement:null});
  assert.equal(counts().Business,1);assert.equal(membershipFor(db,'a').code,'Business');
  db.exec("INSERT INTO billing_priorities VALUES('RegionalX',4)");
  platform(db,5);
  assert.equal(counts().RegionalX,1);assert.equal(product.entitlement('a').code,'RegionalX');
  db.exec("INSERT INTO memberships VALUES('a','Plus',NULL,NULL,NULL)");
  assert.equal(counts().Plus,1);assert.equal(membershipFor(db,'a').code,'Plus');
});

function verifyDirect(db){
  const fingerprint='a'.repeat(64);
  db.exec('CREATE TABLE evaluation_status(id INTEGER PRIMARY KEY,at INTEGER,report TEXT)');
  const target={model:basic.route,fingerprint,windows:[{at:now,percent:75,reset:now+300000}]};
  const report={lab:{fallbackOff:true,globalFallback:false,token:'c'.repeat(64)},targets:[target]};
  const sync=(body=report,at=now)=>db.prepare('INSERT OR REPLACE INTO evaluation_status VALUES(1,?,?)').run(at,JSON.stringify(body));
  sync();
  db.prepare(`INSERT INTO ai_tariffs(resolved,fingerprint,since,until,prompt,completion,cache,source,author,added)
    VALUES(?,?,?,?,0,0,0,'verified','admin',?)`).run(basic.route,fingerprint,now-50000,now+50000,now);
  return {report,target,sync,bindings:{[basic.route]:fingerprint}};
}

test('34 direct routes share one atomic per-provider budget, block cross-plan fallback and retain usage after edits',t=>{
  const {read,save,finance,db,budget}=fixture(t);
  assert.throws(()=>finance.write(outsider,defaults),{status:403});
  for(const routes of [['chat'],['test/paid'],['missing'],['test/direct','missing']])
    assert.throws(()=>save({...defaults,routes}),{status:400});
  assert.equal(read('quota').pools.length,0);
  const {bindings}=verifyDirect(db);
  save({...defaults,routes:[basic.route,'test/other'],bindings});
  assert.throws(()=>save(defaults),{status:409});
  save({action:'strict',plan:'Starter',enabled:true,confirm:true,version:1});
  assert.throws(()=>budget.hold('paid','a',{...basic,route:'chat'},100,10,now),{code:'service_disabled'});
  assert.throws(()=>budget.hold('alias','a',{...basic,route:'lord-ir-json'},100,10,now),{code:'service_disabled'});
  assert.throws(()=>budget.hold('media','a',{...basic,channel:'video',input:null,output:null},100,10,now),{code:'service_disabled'});
  budget.hold('task/child','a',{...basic,channel:'agent'},100,10,now);
  assert.throws(()=>budget.hold('task/child','a',basic,10,1,now));
  budget.hold('two','b',{...basic,route:'test/other',plan:'Plus'},10,1,now);
  assert.equal(read('quota').pools[0].holds,2);
  assert.throws(()=>budget.hold('block','b',basic,1,1,now),{code:'token_cap'});
  budget.settle('two','b',{total_tokens:2},()=>{});
  assert.equal(read('quota').pools[0].remaining,0);
  const edit={...defaults,action:'update',version:2,cap:4,paused:true};
  save(edit);
  assert.throws(()=>budget.hold('paused','a',basic,10,1,now),{code:'service_disabled'});
  save({...edit,version:3,paused:false});
  assert.equal(read('quota').pools[0].remaining,2);
  db.exec("UPDATE ai_models SET input=5 WHERE route='test/direct'");
  assert.equal(read('quota').pools[0].state,'unverified');
  assert.throws(()=>budget.hold('changed','b',basic,1,1,now),{code:'service_disabled'});
  assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE action LIKE 'finance-%'").get().n,4);
  const legacy=financeCenter(db,{admin,live:false});
  const fake={select:()=>basic};
  legacy.bind(fake);
  assert.throws(()=>fake.select(),{code:'service_disabled'});
});

test('34 reserve a ceiling, debit once, and stop a free pool when any usage proof is absent',t=>{
  const {read,save,budget}=fixture(t);
  save({...defaults,unit:'tokens',cap:300,baseline:30,reserve:120});
  assert.equal(budget.hold('one','a',basic,100,100,now),20);
  assert.throws(()=>budget.hold('large','a',basic,1,121,now),{code:'token_cap'});
  assert.throws(()=>budget.settle('one','a',{total_tokens:70},()=>{throw Error('rollback')}));
  assert.equal(read('quota').pools[0].holds,120);
  assert.equal(budget.settle('one','a',{total_tokens:70},()=>{}),true);
  assert.equal(budget.settle('one','a',{total_tokens:70},()=>{}),false);
  assert.equal(read('quota').pools[0].remaining,200);
  budget.hold('missing','b',basic,50,30,now);
  budget.settle('missing','b',{estimated_tokens:20},()=>{});
  assert.equal(read('quota').pools[0].state,'unconfirmed');
  assert.equal(read('quota').pools[0].spent,190);
  assert.throws(()=>budget.hold('blocked','a',basic,1,1,now),{code:'service_disabled'});
  assert.equal(budget.hold('tomorrow','a',basic,5,10,start+86400000),5);
  assert.equal(read('quota',{},start+86400000).pools[0].baseline,0);
});

test('34 provider units retain the full ceiling, including interrupted jobs and UTC rollover',t=>{
  const {read,save,budget}=fixture(t);
  save({...defaults,cap:10000,reserve:800,unit:'units'});
  budget.hold('one','a',basic,10,1,now);
  budget.settle('one','a',{total_tokens:1},()=>{});
  assert.equal(read('quota').pools[0].spent,800);
  budget.hold('held','a',basic,10,1,now);
  const reset=start+86400000;
  assert.throws(()=>budget.hold('tomorrow','a',basic,5,10,reset),{code:'service_disabled'});
  budget.sweep(reset+610000);
  const next=read('quota',{},reset).pools[0];
  assert.equal(next.spent,800);
  assert.equal(next.state,'unconfirmed');
});

test('34 a telemetry mismatch pauses subsequent paid fallback, a strict plan cannot escape via disabled or legacy routes',t=>{
  const {read,save,budget,db,ai,finance}=fixture(t);
  assert.equal(read('quota').pools.length,0);
  budget.hold('paid-ok','a',{...paid,plan:'Starter'},100,1,now);
  save({...defaults,bindings:verifyDirect(db).bindings});
  save({action:'strict',enabled:true,plan:'Starter',version:1,confirm:true});
  for(const route of ['chat','agent','lord-ir-light','test/paid','unknown/leaf']){
    assert.throws(()=>budget.hold('strict','a',{...basic,route},10,2,now),{code:'service_disabled'});
  }
  const wrapper={select:ai.select,admit:ai.admit};
  const legacy=financeCenter(db,{admin,live:false});
  legacy.bind(wrapper);
  assert.throws(()=>wrapper.admit('a','new',{code:'Starter'},false,'json'),{code:'service_disabled'});
  budget.hold('mismatch','a',basic,100,10,now);
  assert.throws(()=>save({action:'disable',pool:'trial',release:true,confirm:true,version:2}),{code:'invalid'});
  budget.settle('mismatch','a',{total_tokens:13},()=>{});
  observeModel(db,'mismatch',{provider:'other',model:'provider'},{channel:'chat',kind:'simple'});
  const stopped=read('quota');
  assert.equal(stopped.pools[0].state,'paused');assert.ok(stopped.pools[0].incident);
  assert.throws(()=>budget.hold('closed','a',basic,1,1,now),{code:'service_disabled'});
  assert.throws(()=>save({action:'disable',pool:'trial',confirm:true,version:stopped.version}),{code:'invalid'});
  save({action:'disable',pool:'trial',release:true,confirm:true,version:stopped.version});
  assert.equal(read('quota').pools[0].state,'disabled');
  assert.throws(()=>budget.hold('denied','a',basic,1,1,now),{code:'service_disabled'});
  assert.equal(budget.hold('ok','b',{...basic,plan:'Plus'},1,1,now),1);
  save({action:'strict',enabled:false,plan:'Starter',version:read('quota').version,confirm:true});
  assert.equal(budget.hold('now-ok','a',{...basic,route:'agent'},1,1,now),1);
  assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE action='finance-disable'").get().n,1);
  assert.throws(()=>finance.write(outsider,{action:'disable',pool:'trial'}),{status:403});
});

test('32 background reports read a consistent WAL snapshot and limit concurrency without taking writer slots',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'finance-read-'));
  const {db,call,finance}=fixture(t,join(directory,'db.sqlite'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  db.exec('PRAGMA journal_mode=WAL');
  call('test-worker/1','a');
  await assert.rejects(finance.readAsync(outsider),{status:403});
  const account=finance.readAsync(op,{view:'account'});
  const model=finance.readAsync(op,{view:'model'});
  const full=assert.rejects(finance.readAsync(op,{view:'account'}),{status:429});
  db.exec('BEGIN IMMEDIATE');
  try{
    db.exec('DELETE FROM ai_ledger');
    const [a,b]=await Promise.all([account,model,full]);
    assert.equal(a.items[0].calls,1);assert.equal(a.items[0].cost,190);
    assert.equal(b.items[0].route,'chat');assert.equal(b.items[0].cost,190);
  }finally{db.exec('ROLLBACK')}
  await assert.rejects(finance.readAsync(op,{month:'invalid'}),{status:400});
  assert.equal((await finance.readAsync(op,{view:'quota'})).strict.length,0);
});

test('34 signed account snapshots close a free pool on credential change and stale quota, without replenishing consumption',t=>{
  const {db,save,budget,read,call}=fixture(t);
  db.exec("CREATE TABLE evaluation_status(id INTEGER PRIMARY KEY,at INTEGER,report TEXT); INSERT INTO plans VALUES('NewTier',12,34,0)");
  const sync=(key,at=now,pct=93)=>db.prepare('INSERT OR REPLACE INTO evaluation_status VALUES(1,?,?)')
    .run(at,JSON.stringify({lab:{fallbackOff:true},targets:[{model:basic.route,fingerprint:key.repeat(64),windows:[{percent:pct,at}]}]}));
  sync('a');
  const first=read('quota').bindings;
  sync('b');
  assert.throws(()=>save({...defaults,cap:4,warning:80,bindings:first}),{status:409});
  sync('a');
  save({...defaults,cap:4,warning:80,bindings:first});
  assert.ok(read('quota').plans.includes('NewTier'));
  call('eligible','a',basic);
  assert.equal(read('quota').pools[0].state,'low');
  sync('b');
  assert.throws(()=>budget.hold('changed','a',basic,30,3,now),{status:403});
  const edit={action:'update',pool:'trial',version:1,start,cap:4,paused:false,baseline:0,confirm:true};
  assert.throws(()=>save(edit),{status:409});
  assert.throws(()=>save({...edit,rebind:true,bindings:first}),{status:409});
  save({...edit,rebind:true,bindings:read('quota').bindings});
  assert.equal(read('quota').pools[0].remaining,3);
  sync('b',now,0);
  assert.throws(()=>budget.hold('empty','a',basic,30,3,now),{status:403});
  sync('b',now-604000);
  assert.throws(()=>budget.hold('offline','a',basic,30,3,now),{status:403});
  assert.equal(read('quota').pools[0].remaining,3);
});

test('32 matched OmniRoute amounts reconcile once across dashboards, fees, forecasts, statement and invoice',async t=>{
  const {bill,read,db,ai,call}=fixture(t);
  await signed(t,bill)(payment);
  call('flow/1','a',paid);
  call('flow/2','a',{...paid,input:null});
  call('flow/3','a',{...paid,input:null});
  const month=new Date(now).toISOString().slice(0,7);
  const charge=db.prepare(`INSERT INTO ai_omni_costs(work,digest,source,units,model,at)
    VALUES(?,?,?,?,?,?)`);
  charge.run('flow/1','a'.repeat(64),'provider',0,'vendor/future',now);
  charge.run('flow/2','b'.repeat(64),'ledger',1900009,'vendor/future',now);
  charge.run('flow/3','c'.repeat(64),'calculated',20001,'vendor/cloud',now);
  db.exec("INSERT INTO relay_timings VALUES('flow/1',4800),('flow/2',9876),('flow/3',1)");
  const charges=read('call').items;
  assert.equal(charges.find(x=>x.work==='flow/1').cost,0);
  assert.equal(charges.find(x=>x.work==='flow/1').costSource,'provider');
  const task=read('task').items[0];
  assert.equal(task.cost,192.001);assert.equal(task.omni,3);
  assert.equal(task.quoted+task.tariffed+task.noPrice,0);
  const models=read('model').items;
  assert.equal(models.find(x=>x.model==='vendor/future').calls,2);
  const a=ai.read(op,month);
  assert.equal(a.usage[0].omni,3);
  for(const cost of [a.totals.costs,a.days[0].cost,a.accounts[0].cost,a.financials.cost,read('account').items[0].cost,
    read('profit').items[0].cost,read('plans').items.find(x=>x.plan===paid.plan).cost])
    assert.equal(cost,192.001);
  assert.equal(a.financials.margin,(1299-30)*10000-192.001);
  assert.equal(read('statement').amountsUSD.known,'0.000192001');
  assert.equal(read('statement').amountsUSD.net,'12.689807999');
  assert.equal(db.prepare("SELECT cost FROM ai_ledger WHERE work='flow/1'").get().cost,190);
  db.prepare("INSERT INTO ai_invoice_totals VALUES(1,?,12,'paid',?)").run(month,now);
  assert.equal(ai.read(op,month).financials.cost,120000);
  assert.equal(read('statement').amountsUSD.net,'12.57');
  assert.equal(read('profit').items[0].net,null);
  assert.equal(read('plans').items.find(x=>x.plan===paid.plan).contribution,null);
});

test('33 a price edit recalculates projections per account without changing actual receipts, fees or grants',async t=>{
  const {bill,read,db,call}=fixture(t);
  await signed(t,bill)(payment);
  call('repeat/1','a');call('repeat/2','a');call('manual','b');
  const plan=code=>read('plans').items.find(x=>x.plan===code);
  const initial=plan(paid.plan);
  assert.equal(initial.accounts,2);assert.equal(initial.calls,3);
  assert.equal(initial.unitCost,285);
  assert.deepEqual(initial.reasons,['price']);assert.equal(initial.contribution,null);
  assert.equal(plan(freePlan).price,0);
  assert.equal(plan(freePlan).unitCost,null);
  const actual=read('statement').amountsUSD;
  const put=db.prepare('INSERT OR REPLACE INTO pricing VALUES(?,?)');
  for(const price of [500,1799]){
    put.run(paid.plan,price);
    const row=plan(paid.plan);
    assert.equal(row.contribution,price*10000-285);
    assert.equal(row.ratio,row.contribution/(price*10000));
    assert.equal(read('profit').items.find(x=>x.handle==='salma').net,(1299-30)*10000-2*190);
    assert.deepEqual(read('statement').amountsUSD,actual);
  }
  db.exec("INSERT INTO plans VALUES('OnDemand',0,0,0)");
  put.run('OnDemand',80);
  assert.deepEqual(plan('OnDemand').reasons,['sample']);
  assert.equal(plan('OnDemand').contribution,null);
  assert.equal(db.prepare('SELECT count(*) n FROM ai_cash').get().n,2);
});

test('33 plan margins include token-weighted overhead and stop on gaps or ambiguous shared costs',t=>{
  const {db,read,call,budget}=fixture(t);
  db.prepare('INSERT INTO pricing VALUES(?,?)').run(paid.plan,1000);
  db.prepare("INSERT INTO ai_cash VALUES('shared','expense',200,'common',?),('desk','expense',100,'plan',?)").run(now,now);
  db.prepare("INSERT INTO ai_allocations VALUES('desk',?)").run(paid.plan);
  call('one','a');call('two','b',basic);
  const plan=code=>read('plans').items.find(x=>x.plan===code);
  assert.equal(plan(paid.plan).overhead,2000000);
  assert.equal(plan(paid.plan).contribution,7999810);
  assert.equal(plan(freePlan).contribution,-1000000);
  assert.equal(plan(freePlan).ratio,null);
  call('gap','a',{...paid,input:null});
  assert.equal(plan(paid.plan).unitCost,null);
  assert.deepEqual(plan(paid.plan).reasons,['cost']);
  budget.hold('pending','b',basic,200,100,now);
  assert.ok(plan(paid.plan).reasons.includes('allocation'));
  assert.equal(plan(freePlan).contribution,null);
});

test('34 strict protection requires a fresh bound account, quota, zero tariff and both fallback checks on every call',t=>{
  const {db,budget,save,read}=fixture(t);
  const {bindings,sync,report,target}=verifyDirect(db);
  save({...defaults,bindings});
  save({action:'strict',enabled:true,plan:basic.plan,version:1,confirm:true});
  const refused=()=>assert.throws(()=>budget.hold('blocked','a',basic,30,3,now),{code:'service_disabled'});
  db.exec('CREATE TEMP TABLE saved_rates AS SELECT * FROM ai_tariffs');
  for(const sql of [
    'DELETE FROM evaluation_status',
    "UPDATE evaluation_status SET report='no-data'",
    'DELETE FROM free_route_binding',
    'DELETE FROM ai_tariffs',
    'UPDATE ai_tariffs SET prompt=1',
    'UPDATE ai_tariffs SET cache=1',
    'UPDATE ai_tariffs SET completion=1',
    'UPDATE ai_tariffs SET author=NULL',
    'UPDATE ai_tariffs SET revoked=1',
    'UPDATE ai_tariffs SET until='+now,
    'UPDATE evaluation_status SET at='+(now-600001)
  ]){
    db.exec(sql);
    refused();assert.equal(read('quota').pools[0].holds,0);
    db.exec('DELETE FROM ai_tariffs; INSERT INTO ai_tariffs SELECT * FROM saved_rates');
    db.prepare('INSERT OR REPLACE INTO free_route_binding VALUES(?,?)').run(target.model,target.fingerprint);
    sync();
  }
  for(const lab of [{fallbackOff:false},{globalFallback:true},{globalFallback:undefined},{token:undefined}]) {
    sync({...report,lab:{...report.lab,...lab}});refused();
  }
  for(const targets of [[],[target,target],...[
    {fingerprint:'b'.repeat(64)},{model:'other/model'},{windows:[]},{uncertain:true},{tariff:{input:1}},
    {windows:[{at:now,percent:0,reset:now+1000}]},{windows:[{at:now,percent:60,reset:now}]},
    {windows:[{at:now-86400001,percent:60,reset:now+10000}]}
  ].map(x=>[{...target,...x}])]){
    sync({...report,targets});refused();
    assert.equal(read('quota').pools[0].holds,0);
  }
  sync();
  assert.deepEqual(read('quota').pools[0].strictBlocks,[]);
  assert.equal(budget.hold('valid','a',basic,30,3,now),30);
  sync({...report,lab:{...report.lab,globalFallback:true}});refused();
  assert.equal(budget.hold('other-plan','b',{...basic,plan:'Plus'},30,3,now),30);
  assert.equal(read('quota').pools[0].strictBlocks[0].reason,'fallback');
});

test('34 unbound free-only pools stay closed without an evaluator even if local prices are zero',t=>{
  const {db,budget,save}=fixture(t);
  save(defaults);
  save({action:'strict',enabled:true,plan:basic.plan,version:1,confirm:true});
  assert.throws(()=>budget.hold('missing','a',basic,100,10,now),{code:'service_disabled'});
  assert.equal(db.prepare('SELECT count(*) n FROM free_receipts').get().n,0);
  assert.equal(budget.hold('allowed','b',{...basic,plan:'Plus'},100,10,now),100);
});

test('34 a positive signed cost on a strict route stops further free-only dispatches until explicit review',t=>{
  const {db,save,call,budget,read}=fixture(t);
  const {bindings}=verifyDirect(db);
  save({...defaults,bindings});
  save({action:'strict',enabled:true,plan:basic.plan,version:1,confirm:true});
  call('metered','a',basic);
  db.prepare("INSERT INTO ai_omni_costs VALUES('metered',?,'provider',1,?,?)").run('1'.repeat(64),basic.route,now);
  const report=read('quota');
  assert.equal(report.pools[0].strictBlocks[0].reason,'charge');
  assert.throws(()=>budget.hold('blocked','a',basic,30,3,now),{code:'service_disabled'});
  const edit={...defaults,action:'update',version:report.version,paused:false,bindings};
  assert.throws(()=>save(edit),{code:'stale'});
  save({...edit,rebind:true});
  assert.equal(budget.hold('reviewed','a',basic,30,3,now),30);
});

test('administrators see only aggregate real costs and missing reasons. A month rescan is scoped, confirmed, bounded and audited',async t=>{
  const {db,finance,call,read,save}=fixture(t);
  const month=new Date(now).toISOString().slice(0,7);
  const later=now+3600000;
  const command={action:'rescanCosts',month,confirm:true};
  assert.throws(()=>finance.read(outsider,{view:'verification'}),{status:403});
  assert.throws(()=>finance.write(outsider,command,later),{status:403});
  for(const d of [{confirm:false},{month:'2026-13'},{url:'private'},{days:500}]){
    assert.throws(()=>save({...command,...d},later),{status:400});
  }
  for(const [work,rate] of [['private-priced',100],['private-gap',null],['private-quote',null],['private-stale',null]]){
    call(work,'a',{...paid,input:rate});
  }
  db.exec("UPDATE token_calls SET status='estimated' WHERE id='private-stale'; INSERT INTO relay_timings VALUES('private-quote',5)");
  const summary=read('verification',{month},later);
  assert.equal(summary.history.calls,4);assert.equal(summary.history.matchedUSD,null);
  assert.equal(summary.history.sources.quote,1);assert.equal(summary.history.sources.admission,1);
  assert.equal(summary.history.sources.missing,2);assert.equal(summary.history.eligibleNow,1);
  assert.deepEqual(summary.history.missingReasons,[{reason:'receipt',count:1},{reason:'waiting',count:1}]);
  assert.equal(summary.latency.before,null);assert.equal(summary.latency.delta,null);
  assert.doesNotMatch(JSON.stringify(summary),/private-|salma|omar|agent|Starter|Plus/);
  save(command,later);
  assert.throws(()=>save(command,later+1),{code:'scan_busy'});
  assert.equal(db.prepare("SELECT target FROM audit WHERE action='finance-rescanCosts'").get().target,month);
  assert.equal(read('verification',{month},later).history.run.state,'running');
  assert.equal(read('verification',{month},later+86400001).history.run.state,'expired');
});

test('verification compares equal elapsed windows at the actual web release or explicit UTC cutoff and excludes straddlers',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'finance-check-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const {db,finance,read}=fixture(t,join(dir,'check.sqlite'));
  const cutoff=Date.UTC(2026,10,20),end=cutoff+3600000;
  db.prepare('INSERT INTO finance_web_release VALUES(1,?,?)').run('a'.repeat(40),cutoff);
  const write=db.prepare('INSERT INTO chat_latency VALUES(?,?,?,?,?)');
  for(let i=1;i<=20;i++){
    write.run('secret-old-'+i,cutoff-1500000+i,1000*i,1100*i,i%2);
    write.run('secret-new-'+i,cutoff+1500000+i,500*i,600*i,i%2);
    db.prepare('INSERT INTO chat_latency_ingress VALUES(?,?)').run('secret-new-'+i,400*i);
  }
  write.run('crossed',cutoff+50,10,100,1);
  write.run('malformed',cutoff+50,1000,500,0);
  write.run('outside',cutoff-3700000,55000,65000,0);
  const q={month:'2026-11',view:'verification',days:'2'};
  const {latency:l}=await finance.readAsync(op,q,end);
  assert.equal(l.source,'web');assert.equal(l.cutoff,cutoff);assert.equal(l.web.revision,'aaaaaaaaaa');
  assert.equal(l.before.start,cutoff-3600000);assert.equal(l.after.end,end);
  assert.equal(l.before.count,20);assert.equal(l.after.count,20);
  assert.equal(l.before.p95,19000);assert.equal(l.after.p95,9500);
  assert.equal(l.before.totalP95,20900);assert.equal(l.after.totalP95,11400);
  assert.equal(l.before.gatewayP95,null);assert.equal(l.after.gatewayP95,7600);
  assert.equal(l.after.excluded,2);assert.equal(l.after.preparation[1].count,10);
  assert.equal(l.delta,-9500);assert.equal(l.month.count,42);
  assert.doesNotMatch(JSON.stringify(l),/secret-/);
  const manual=read('verification',{...q,cutoff:String(end-1000)},end).latency;
  assert.equal(manual.source,'manual');assert.equal(manual.delta,null);assert.equal(manual.after.p95,null);
  for(const args of [{cutoff:'123'},{cutoff:end+1},{cutoff:'not-a-date'},{days:0},{days:31}]){
    assert.throws(()=>read('verification',{...q,...args},end),{status:400});
  }
});

test('Agent P95 separates queue, dispatch, execution and review on the last attempt only',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'finance-task-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const {db,finance}=fixture(t,join(dir,'check.sqlite'));
  const cutoff=Date.UTC(2026,10,20),end=cutoff+3600000;
  db.exec(`CREATE TABLE IF NOT EXISTS agent_phases(job TEXT PRIMARY KEY,attempt INTEGER,sent INTEGER,returned INTEGER,reviewed INTEGER);
    CREATE TABLE IF NOT EXISTS agent_events(seq INTEGER PRIMARY KEY,job,state,created INTEGER);
    CREATE TABLE IF NOT EXISTS agent_activity(seq INTEGER PRIMARY KEY,job,kind,review,created INTEGER)`);
  const event=db.prepare('INSERT INTO agent_events(job,state,created) VALUES(?,?,?)');
  const put=(id,q,wait,hasCall=true)=>{
    const run=q+wait;
    db.prepare("INSERT INTO agent_jobs VALUES(?,'a','complete',?,?)").run(id,q-50000,run+800);
    event.run(id,'queued',q-50000);event.run(id,'running',q-45000);
    event.run(id,'paused',q-30000);event.run(id,'queued',q);event.run(id,'running',run);
    const receipt=db.prepare('INSERT INTO agent_activity(job,kind,created) VALUES(?,?,?)');
    receipt.run(id,'agent-request',q-43000);
    receipt.run(id,'browser-read',run+110);
    if(hasCall)receipt.run(id,'agent-request',run+200);
    db.prepare('INSERT INTO agent_phases VALUES(?,?,?,?,?)').run(id,run,run+100,run+600,run+750);
  };
  for(let i=1;i<=20;i++){
    put('private-previous-'+i,cutoff-900000,100*i);
    put('private-next-'+i,cutoff+900000,50*i,i%2===0);
  }
  put('private-retained',cutoff+10000,10);
  db.exec("UPDATE agent_phases SET sent=NULL WHERE job='private-retained'");
  put('private-cross',cutoff-25,10);
  put('private-stale',cutoff+6000,10);
  event.run('private-stale','running',cutoff+6020);
  put('private-time',cutoff+50000,10);
  db.exec("UPDATE agent_phases SET reviewed=returned-1 WHERE job='private-time'");
  const {latency:{tasks:x}}=await finance.readAsync(op,{view:'verification',month:'2026-11',cutoff},end);
  assert.equal(x.before.count,20);assert.equal(x.after.count,20);assert.equal(x.after.excluded,4);
  assert.equal(x.month.count,41);assert.equal(x.month.excluded,3);
  assert.equal(x.after.waitP95,950);assert.equal(x.after.dispatchP95,100);
  assert.equal(x.after.executionP95,500);assert.equal(x.after.reviewP95,150);
  assert.equal(x.after.modelCount,10);assert.equal(x.after.modelP95,1200);
  assert.equal(x.before.totalP95,2700);assert.equal(x.after.totalP95,1750);assert.equal(x.delta,-950);
  assert.doesNotMatch(JSON.stringify(x),/private-|salma|omar/);
});

test('33 estimates stay separate from exact profit and disappear when matched costs arrive',async t=>{
  const {bill,read,db,call}=fixture(t);
  await signed(t,bill)(payment);
  call('job','a',{...paid,input:null});
  db.exec("INSERT INTO pricing VALUES('Plus',1000)");
  const plan=()=>read('plans',{targetBps:'2500'}).items.find(x=>x.plan===paid.plan);
  const sub=()=>read('profit').items[0];
  assert.equal(plan().scenario.minimumUSD,null);
  assert.equal(sub().scenario.basis,null);
  assert.equal(sub().amountsUSD.priced,null);
  assert.equal(sub().noPrice,1);
  db.exec("INSERT INTO relay_timings VALUES('job',1500000000)");
  assert.deepEqual(plan().scenario,{basis:'routerEstimate',unitUSD:'1.50',contributionUSD:'8.50',minimumUSD:'2.00',meetsTarget:true});
  assert.equal(plan().ratio,null);
  assert.equal(plan().unitCost,null);
  assert.equal(sub().scenario.contributionUSD,'8.50');
  assert.equal(sub().amountsUSD.net,null);
  assert.equal(sub().amountsUSD.priced,null);
  assert.equal(sub().omni,0);
  assert.equal(sub().quoted,1);
  assert.equal(sub().routerUSD,'1.50');
  assert.equal(read('task').items[0].routerUSD,'1.50');
  assert.equal(read('model').items[0].pricedUSD,null);
  assert.equal(sub().noPrice,0);
  const charge=db.prepare("INSERT INTO ai_omni_costs VALUES(?,?,'provider',?,'vendor/new',?)");
  charge.run('job','a'.repeat(64),15000000001,now);
  assert.equal(sub().omni,1);
  assert.equal(sub().quoted,0);
  assert.equal(sub().amountsUSD.priced,'1.5000000001');
  assert.equal(read('account').items[0].pricedUSD,'1.5000000001');
  assert.equal(read('call').items[0].routerUSD,null);
  assert.equal(sub().amountsUSD.net,'11.1899999999');
  assert.equal(sub().amountsUSD.net,read('statement').amountsUSD.net);
  assert.deepEqual(plan().scenario,{basis:'priced',unitUSD:'1.5000000001',contributionUSD:'8.4999999999',minimumUSD:'2.01',meetsTarget:true});
  db.exec("UPDATE pricing SET monthly_cents=200 WHERE plan='Plus'");
  assert.equal((plan().ratio*100).toFixed(2),'25.00');
  assert.equal(plan().scenario.meetsTarget,false);
  db.exec("UPDATE pricing SET monthly_cents=100 WHERE plan='Plus'");
  assert.equal(sub().scenario.contributionUSD,'-0.5000000001');
  assert.equal(plan().scenario.contributionUSD,'-0.5000000001');
  assert.equal(sub().amountsUSD.net,'11.1899999999');
  call('second','a',{...paid,input:null});
  assert.equal(sub().scenario.basis,null);
  assert.equal(plan().scenario.minimumUSD,null);
  db.exec("INSERT INTO relay_timings VALUES('second',1)");
  assert.equal(plan().scenario.unitUSD,'1.5000000011');
  assert.equal(sub().amountsUSD.net,null);
  const month=new Date(now).toISOString().slice(0,7);
  db.prepare("INSERT INTO ai_invoice_totals VALUES(1,?,12,'paid',?)").run(month,now);
  assert.equal(sub().scenario.basis,null);
  assert.equal(plan().scenario.basis,null);
});

test('33 target pricing preserves fractions across accounts and token allocations, even without a list price',t=>{
  const {read,db,call}=fixture(t);
  const plan=(targetBps='0')=>read('plans',{targetBps}).items.find(x=>x.plan===paid.plan);
  for(const invalid of ['10000','-1','00','0.1','1e2','+1','25 ',null,[],1])assert.throws(()=>plan(invalid),{status:400});
  call('one','a');call('two','b');
  const charge=db.prepare("INSERT INTO ai_omni_costs VALUES(?,?,'provider',?,'vendor/new',?)");
  charge.run('one','1'.repeat(64),1,now);
  charge.run('two','2'.repeat(64),0,now);
  assert.equal(plan().scenario.minimumUSD,'0.01');
  assert.equal(plan().scenario.unitUSD,'0.0000000001');
  assert.equal(plan().scenario.contributionUSD,null);
  assert.equal(plan('9999').scenario.minimumUSD,'0.01');
  call('free-only','b',basic);
  const freeAt=targetBps=>read('plans',{targetBps}).items.find(x=>x.plan===freePlan).scenario;
  assert.equal(freeAt('0').minimumUSD,'0.00');
  assert.equal(freeAt('5000').minimumUSD,'0.01');
  db.prepare("INSERT INTO ai_cash VALUES('shared','expense',3,'common',?)").run(now);
  assert.equal(plan().scenario.minimumUSD,'0.02');
  assert.equal(plan('5000').scenario.minimumUSD,'0.03');
  assert.equal(plan().overheadUSD,'0.02');
  assert.equal(plan().omni,2);
  for(const x of read('profit',{allocate:'tokens'}).items){
    assert.equal(x.amountsUSD.overhead,'0.01');
    assert.equal(x.scenario.basis,null);
  }
});
