import test from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import {Readable} from 'node:stream';
import {platform} from '../lib/platform.mjs';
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
    CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state,created,updated);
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

test('34 direct routes share one atomic per-provider budget, block cross-plan fallback and retain usage after edits',t=>{
  const {read,save,finance,db,budget}=fixture(t);
  assert.throws(()=>finance.write(outsider,defaults),{status:403});
  for(const routes of [['chat'],['test/paid'],['missing'],['test/direct','missing']])
    assert.throws(()=>save({...defaults,routes}),{status:400});
  assert.equal(read('quota').pools.length,0);
  save({...defaults,routes:[basic.route,'test/other']});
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
  save(defaults);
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
