import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac,randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {platform} from '../lib/platform.mjs';
import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {checkAllowance} from '../lib/token-budget.mjs';
import {agentPolicy} from '../lib/agent-policy.mjs';
import {liveOutput,chatScope} from '../lib/openclaw-live.mjs';
import {aiControl} from '../lib/ai-control.mjs';
import {keyOf,pool} from '../infra/tenant/pool.mjs';
import {studio} from '../lib/studio.mjs';

const admin={id:'op',handle:'operator'},user={id:'a',handle:'member'};
const chat={plan:'Starter',channel:'chat'},agent={...chat,channel:'agent'};
function fixture(t,active=true){
  const db=new DatabaseSync(':memory:');
  const previous=process.env.PLATFORM_ADMIN_ID;
  process.env.PLATFORM_ADMIN_ID=admin.id;
  t.after(()=>{
    db.close();
    if(previous===undefined)delete process.env.PLATFORM_ADMIN_ID;
    else process.env.PLATFORM_ADMIN_ID=previous;
  });
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE);
    INSERT INTO users VALUES('op','operator'),('a','member'),('b','other');
    CREATE TABLE inference_uses(user,period,state);
    CREATE TABLE posts(id TEXT PRIMARY KEY,user,body);
    CREATE TABLE work(id TEXT PRIMARY KEY,user,mode,title,result,created);
    CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state,created,updated);`);
  const product=platform(db,5,null,{live:true,active});
  subscriptionEvents(db);
  const b=product.budget;
  const set=(cap,enabled=true,version=b.config('Starter').version)=>product.write('/api/admin/plan',admin,
    {plan:'Starter',chat:5,agent:10,adfree:false,tokens:{enabled,cap,version}});
  const balance=(owner='a',plan='Starter',now)=>b.balance(owner,plan,now);
  return {db,b,product,set,balance};
}
test('counts remain in force until an operator switches a plan. Shadow data is never billed retroactively',t=>{
  const {b,product,set,balance}=fixture(t,false);
  const items=product.get('/api/plans');
  assert.deepEqual(items.map(x=>x.tokens.period),['day','month','month','month']);
  assert.equal(checkAllowance(product.entitlement('a'),'agent'),false);
  b.hold('old','a',chat,512,60);b.settle('old','a',{total_tokens:75},()=>{});
  assert.throws(()=>product.write('/api/admin/plan',user,{...chat,tokens:{cap:1,enabled:true,version:1}}),/forbidden/);
  set(800);assert.equal(balance().remaining,800);
  assert.throws(()=>set(100,true,1),/stale/);
  for(const bad of [-1,0.5,1e11,'5'])assert.throws(()=>set(bad),/invalid/);
  assert.equal(balance().cap,800);
  assert.throws(()=>product.write('/api/admin/plan',admin,{plan:'Starter',chat:-1,agent:2,tokens:{enabled:true,cap:10,version:2}}));
  assert.equal(balance().cap,800);
  set(0);assert.throws(()=>checkAllowance(product.entitlement('a'),'chat'),/token_cap/);
  set(100);
  product.write('/api/admin/quota',admin,{handle:'member',tokenCap:40,agent:0});
  assert.equal(product.entitlement('a').tokens.remaining,40);
  assert.throws(()=>checkAllowance(product.entitlement('a'),'agent'),/service_disabled/);
  assert.equal(balance('b').remaining,100);
  product.write('/api/admin/member',admin,{handle:'member',plan:'Studio',days:2});
  assert.equal(product.entitlement('a').tokens.custom,null);
});
test('one owner balance spans agent steps, chat, images and reservations with idempotent settlement',t=>{
  const {b,set,balance}=fixture(t);set(1000);
  assert.equal(b.hold('j/1','a',agent,500,100),500);
  assert.equal(b.hold('one','a',chat,500,225),175);
  assert.equal(balance().held,1000);
  assert.throws(()=>b.hold('j/2','a',agent,10,1),/token_cap/);
  assert.equal(balance('b').held,0);
  assert.equal(b.settle('j/1','b',{total_tokens:2},()=>assert.fail()),false);
  const usage={prompt_tokens:180,completion_tokens:30,total_tokens:210};
  assert.throws(()=>b.settle('j/1','a',usage,()=>{throw Error('rollback')}));
  assert.equal(balance().held,1000);
  let calls=0;
  for(let i=0;i<2;i++)b.settle('j/1','a',usage,()=>calls++);
  assert.equal(calls,1);
  b.settle('one','a',{input_tokens:90,output_tokens:10},()=>{});
  b.hold('j/2','a',agent,200,100);b.settle('j/2','a',{total_tokens:222},()=>{});
  b.hold('img','a',{...chat,channel:'vision'},100,200);b.settle('img','a',{total_tokens:150},()=>{});
  const x=balance();
  assert.equal(x.remaining,318);assert.equal(x.used,682);assert.equal(x.chat,250);assert.equal(x.agent,432);
  const history=b.history('a',7);
  assert.deepEqual(history.totals,{tokens:682,chat:250,agent:432,held:0,missing:0});
  assert.equal(history.daily[0].tokens,682);
  assert.deepEqual(b.history('b',30).daily,[]);
  assert.throws(()=>b.history('a',8),/invalid/);
  assert.equal(b.receipt('a','j').tokenUsage.tokens,432);assert.deepEqual(b.receipt('b','j'),{});
});
test('activating deployed plans skips manually disabled plans and preserves administrator reset cycles',t=>{
  const {db,b,product}=fixture(t,false);
  product.write('/api/admin/plan',admin,{plan:'Plus',chat:50,agent:100,adfree:true,tokens:{cap:9000,period:'day',enabled:false,version:1}});
  const next=platform(db,5,null,{live:true,active:true});
  assert.ok(next.budget.config('Starter').enabled);
  assert.equal(next.budget.config('Plus').enabled,false);
  assert.equal(next.budget.config('Plus').period,'day');
  assert.throws(()=>b.savePlan('Plus',{cap:500,period:'week',enabled:true,version:2}),/invalid/);
});
test('UTC day and month boundaries and late settlement stay with admission time',t=>{
  const {b,balance}=fixture(t);
  const now=Date.parse('2026-12-30T23:59:59Z');
  b.hold('one','a',chat,100,10,now);
  b.settle('one','a',{total_tokens:40},()=>{});
  assert.equal(balance('a','Starter',now).used,40);
  assert.equal(balance('a','Starter',now+1000).used,0);
  assert.equal(balance('a','Studio',now+1000).used,40);
  assert.equal(balance('a','Studio',now+86401000).used,0);
});
test('release explicit cancellations and label missing receipts. Overshoot is never hidden',t=>{
  const {b,balance,set}=fixture(t);set(500);
  b.hold('never','a',chat,100,50);b.cancel('never','a');
  assert.equal(balance().held,0);
  b.hold('stale','a',chat,100,50);b.sweep(Date.now()+600001);
  b.hold('missing','a',chat,100,50);b.settle('missing','a',{estimated_tokens:75},()=>{});
  assert.equal(b.history('a',7).totals.missing,2);
  assert.equal(b.history('a',7).totals.tokens,0);
  assert.equal(balance().estimated,75);assert.equal(balance().used,0);assert.equal(balance().held,0);
  b.hold('exact','a',chat,100,50);b.settle('exact','a',{prompt_tokens:490,completion_tokens:10,total_tokens:600},()=>{});
  assert.equal(balance().used,600);assert.equal(balance().remaining,0);
  assert.throws(()=>b.hold('last','a',agent,10,1),/token_cap/);
});
test('signed OpenClaw chat and multiple task calls share a limit, pause safely and reconcile with admin costs',async t=>{
  const {db,b,balance,product,set}=fixture(t);set(600);
  db.exec("INSERT INTO work VALUES('j','a','agent','prepare a summary',NULL,1); INSERT INTO agent_jobs VALUES('j','a','running',1,2)");
  studio(db,{});
  const ai=aiControl(db,{model:'local',admin:product.admin});
  ai.admit('a','j',{code:'Starter'});
  const key=randomUUID(),output=liveOutput(db);
  const api=agentPolicy(db,{product,live:true,key,output,ai});
  function signed(fields){
    const data=JSON.stringify({owner:keyOf('a'),nonce:randomUUID(),at:Date.now(),...fields});
    const req=Readable.from([Buffer.from(data)]);
    req.socket={remoteAddress:'127.0.0.1'};
    req.headers={host:'127.0.0.1:24417','x-lord-signature':createHmac('sha256',key).update('lord-ai-relay/1\n'+data).digest('hex')};
    return api.serve(req);
  }
  const policy=ai.select('Starter','chat','a');
  const turn=output.reserve({owner:'a',thread:'first',policy,limit:800,valid:()=>true,
    admit:n=>b.hold('one','a',policy,800,n),record:u=>b.settle('one','a',u,()=>ai.meter('one','a',policy,u))});
  const scope=turn.scope;
  assert.equal(scope,chatScope('a','first'));assert.notEqual(scope,chatScope('b','first'));
  const c=await signed({scope,action:'chat.select',estimatedInput:200});
  assert.equal(c.limit,400);
  const result={scope,action:'chat.result',call:c.call,usage:{prompt_tokens:90,completion_tokens:10}};
  await signed(result);await assert.rejects(signed(result));assert.ok(turn.confirmed);turn.release();
  for(const expected of [400,200]){
    const {call,limit}=await signed({action:'select',estimatedInput:100});
    assert.equal(limit,expected);
    await signed({action:'result',call,detail:'',usage:{prompt_tokens:180,completion_tokens:20}});
  }
  assert.equal(balance().remaining,100);
  assert.equal((await signed({action:'select',estimatedInput:110})).quota,true);
  assert.equal(db.prepare('SELECT state FROM agent_jobs').get().state,'paused');
  const pausedAt=db.prepare('SELECT updated FROM agent_jobs').get().updated;
  assert.deepEqual(b.pauseInfo('a','j',pausedAt),{tokenPaused:true,pauseEstimate:{input:110,remaining:100}});
  assert.deepEqual(b.pauseInfo('b','j',pausedAt),{});
  assert.deepEqual(b.pauseInfo('a','j',pausedAt+1),{});
  assert.equal(balance().remaining,100);
  assert.equal(balance().held,0);
  db.prepare('INSERT OR REPLACE INTO token_pauses VALUES(?,?,?)').run('j','a',pausedAt+1);
  assert.deepEqual(b.pauseInfo('a','j',pausedAt+1),{tokenPaused:true});
  assert.equal(db.prepare('SELECT count(*) n FROM ai_ledger').get().n,3);
  const add=db.prepare('INSERT INTO chat_latency VALUES(?,?,?,?,?)');
  for(const ms of [100,200,300,800,6000])add.run(String(ms),Date.now(),ms,ms+100,Number(ms<300));
  const at=db.prepare("SELECT created FROM token_calls WHERE id='one'").get().created;
  db.prepare("UPDATE chat_latency SET work='one',created=? WHERE work='300'").run(at+300);
  const ingress=db.prepare('INSERT INTO chat_latency_ingress VALUES(?,?)');
  ingress.run('100',70);ingress.run('one',250);ingress.run('800',900);
  const report=ai.read(admin);
  assert.equal(report.performance[0].ingressCount,2);
  assert.equal(report.performance[0].firstGatewayText,70);
  assert.equal(report.performance[1].gatewayToServerOutput,50);
  assert.equal(report.performance[2].ingressCount,1);
  assert.equal(report.performance[2].gatewayToServerOutput,30);
  assert.equal(report.performance[0].paired,1);
  assert.equal(report.performance[0].beforeRelay,100);
  assert.equal(report.performance[0].afterRelay,200);
  assert.equal(report.performance[2].beforeRelay,null);
  assert.equal(report.days[0].tokens,500);
  assert.equal(report.days[0].margin,report.totals.margin);
  assert.equal(report.performance[0].median,300);assert.equal(report.performance[0].p95,6000);
  assert.equal(report.performance[2].count,2);
  assert.throws(()=>ai.read(user),/forbidden/);
});
test('speculative startup reuses only the exact scope and cannot evict another user, a browser or an active task',async()=>{
  const launches=[],paused=new Set(),driver={
    paused:k=>paused.has(k),pause(k,on){on?paused.add(k):paused.delete(k)},
    start(k,mode,hosts){launches.push([k,mode,hosts]);return {}},stop(){}
  };
  const p=pool(driver,{max:1});
  const scope={chat:chatScope('a','1')};
  assert.ok(await p.warm('a',scope));assert.equal(await p.warm('b',[]),false);
  await p.run('a',async()=>assert.equal(await p.warm('a',scope),false),scope);
  assert.equal(launches.length,1);
  assert.ok(await p.warm('a',{chat:chatScope('a','2')}));
  assert.equal(launches.length,2);
  await p.run('a',async()=>{},['example.com']);
  assert.equal(await p.warm('a',scope),false);
  await p.control('a','private','session-a');
  assert.equal(await p.warm('a',scope),false);
  await p.drain();
});

test('operator-only supplement expires on reset, cannot stack on retry and preserves restrictions, reservations and plan caps',t=>{
  const {db,b,product,set,balance}=fixture(t);set(50000);
  const path='/api/admin/supplement',resetAt=balance().resetAt;
  const request={handle:'member',plan:'Starter',base:50000,amount:250000,resetAt,version:0};
  const apply=(data={},actor=admin)=>product.write(path,actor,{...request,...data});
  assert.throws(()=>apply({},user),/forbidden/);
  assert.throws(()=>apply({amount:-1}),/invalid/);
  assert.throws(()=>apply({resetAt:resetAt-1}),/stale/);
  assert.throws(()=>apply({plan:'Business'}),/stale/);
  b.hold('task','a',agent,200,800);
  apply();
  assert.equal(balance().remaining,299000);
  assert.equal(balance().custom,null);
  assert.equal(balance('b').cap,50000);
  assert.throws(()=>apply(),/stale/);
  assert.equal(balance().cap,300000);
  const audit=db.prepare("SELECT * FROM audit WHERE action='supplement'").all();
  assert.equal(audit.length,1);assert.equal(audit[0].actor,'op');
  assert.equal(JSON.parse(audit[0].target).to,250000);
  assert.equal(balance('a','Starter',resetAt).cap,50000);
  assert.equal(balance('a','Starter',resetAt).supplement,0);
  apply({version:1,amount:0});
  assert.equal(balance().remaining,49000);
  assert.throws(()=>apply({amount:50000}),/stale/);
  set(0);
  assert.equal(balance().remaining,0);
  assert.throws(()=>apply({version:2,base:0}),/stale/);
});

test('new catalog plans have a zero live allowance until an operator sets a versioned budget',t=>{
  const {db,b,product}=fixture(t),plan='RegionalX';
  const before=product.get('/api/plans').map(p=>p.tokens);
  db.prepare('INSERT INTO plans VALUES(?,25,10,1)').run(plan);
  db.prepare('INSERT INTO plan_limits(plan,agent_period) VALUES(?,?)').run(plan,'month');
  db.prepare("INSERT INTO memberships(user,plan) VALUES('a',?)").run(plan);
  const changes=()=>db.prepare('SELECT total_changes() n').get().n;
  const initial=changes();
  const cfg=product.get('/api/plans').find(x=>x.code===plan).tokens;
  assert.deepEqual(cfg,{enabled:true,cap:0,version:1,period:'month'});
  assert.equal(b.config('Unknown'),null);
  assert.equal(changes(),initial);
  for(const channel of ['chat','agent']){
    assert.throws(()=>checkAllowance(product.entitlement('a'),channel),/token_cap/);
    assert.throws(()=>b.hold('denied','a',{plan,channel},25,10),/token_cap/);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM token_calls').get().n,0);
  const change={plan,chat:25,agent:10,adfree:true,tokens:{...cfg,period:'day',cap:100}};
  assert.throws(()=>product.write('/api/admin/plan',user,change),/forbidden/);
  assert.throws(()=>product.write('/api/admin/plan',admin,{...change,agent:-1}),/invalid/);
  assert.deepEqual(b.config(plan),cfg);
  product.write('/api/admin/plan',admin,change);
  assert.throws(()=>product.write('/api/admin/plan',admin,change),/stale/);
  assert.deepEqual(b.config(plan),{enabled:true,cap:100,version:2,period:'day'});
  assert.equal(b.hold('custom','a',{plan,channel:'chat'},200,30),70);
  b.settle('custom','a',{total_tokens:60},()=>{});
  assert.equal(product.entitlement('a').tokens.remaining,40);
  const next=platform(db,5,null,{live:true,active:true});
  assert.deepEqual(next.budget.config(plan),b.config(plan));
  assert.equal(next.entitlement('a').tokens.remaining,40);
  assert.deepEqual(next.get('/api/plans').filter(p=>p.code!==plan).map(p=>p.tokens),before);
});

test('catalog migration preserves custom periods, existing allocations and explicit count-based plans',t=>{
  const {db}=fixture(t);
  db.exec(`INSERT INTO plans VALUES('Special',15,1,1),('Current',15,1,1),('Legacy',15,1,1);
    INSERT INTO token_plans VALUES('Current',900,1,7),('Legacy',111,0,1);
    INSERT INTO token_periods VALUES('Current','day');`);
  const {budget}=platform(db,5,null,{live:true,active:true});
  assert.deepEqual(budget.config('Special'),{enabled:true,cap:0,version:1,period:'month'});
  assert.deepEqual(budget.config('Current'),{enabled:true,cap:900,version:7,period:'day'});
  assert.deepEqual(budget.config('Legacy'),{enabled:false,cap:111,version:1,period:'month'});
  assert.throws(()=>budget.hold('special','a',{plan:'Special',channel:'agent'},100,10),/token_cap/);
  assert.throws(()=>budget.savePlan('Unknown',{enabled:true,cap:100,version:1}),/stale/);
  assert.equal(budget.config('Unknown'),null);
});

test('usage stays in the admission day across UTC year-end and the journey is counted once',t=>{
  const {b,set,balance}=fixture(t);set(1000);
  const start=Date.UTC(2027,0,1);
  b.hold('old','a',chat,200,10,start-100);
  b.hold('team','a',agent,150,20,start+10);
  b.settle('team','a',{total_tokens:140},()=>{});
  b.settle('old','a',{total_tokens:100},()=>{});
  assert.equal(balance('a','Starter',start-1).used,100);
  assert.equal(balance('a','Starter',start+100).used,140);
  const {daily,totals}=b.history('a',7,start+100);
  assert.equal(totals.tokens,240);
  assert.deepEqual(daily.map(r=>[r.date,r.tokens]),[['2027-01-01',140],['2026-12-31',100]]);
});
