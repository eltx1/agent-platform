import {test} from 'node:test';
import assert from 'node:assert/strict';
import {availableParallelism} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {modelOverlap,operations,readPolicy,workerHeartbeat,brokerCapacity} from '../lib/operations.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';
import {browserAccess} from '../lib/browser-access.mjs';

const operator={id:'private-operator-id'};
const original={version:0,paused:false,parallel:null};
const secret='private-test-only-credential'.repeat(2);
const metrics={agents:3,privateSessions:2,starting:1,availableMiB:3620,
  canStartAgent:false,canStartPrivate:true,draining:false,shared:true,cpuPressure:false};

function fixture(t,{live=false}={}){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  t.mock.timers.enable({apis:['Date'],now:1700000000000});
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT);
    INSERT INTO users VALUES('private-operator-id','private-admin'),('private-member-id','private-member');
    CREATE TABLE agent_jobs(owner TEXT,state TEXT,created INTEGER,updated INTEGER);
    CREATE TABLE audit(actor TEXT,action TEXT,target TEXT,created INTEGER);`);
  const routing=tenantRouting(db,live?{LORD_PRIVATE_BROWSER:'1',LORD_TENANT_LIVE:'1',
    LORD_TENANT_OWNERS:'*',LORD_TENANT_KEY:secret}:{});
  const browser={waiting:()=>0};
  const options={admin:user=>user?.id===operator.id,routing,browser};
  const api=operations(db,options);
  const fetch=t.mock.method(globalThis,'fetch',async()=>Response.json({...metrics,
    owner:'private-owner',session:'private-cookie',ticket:'private-ticket',prompt:'private-task',key:secret}));
  const audit=()=>db.prepare('SELECT * FROM audit ORDER BY rowid').all();
  return {db,api,options,browser,fetch,routing,audit};
}

test('only the authenticated operator can inspect or change dispatch, even with forged role fields',async t=>{
  const {api,db,fetch,audit}=fixture(t,{live:true});
  for(const user of [null,{id:'private-member-id',admin:true,handle:'private-admin'}]){
    await assert.rejects(api.status(user),{status:403,code:'forbidden'});
    assert.throws(()=>api.save(user,{...original,paused:true}),{status:403,code:'forbidden'});
  }
  assert.equal(fetch.mock.callCount(),0);
  assert.deepEqual(readPolicy(db),original);
  assert.deepEqual(audit(),[]);
});

test('pause and optional concurrency ceiling persist, reject stale editors and audit each committed revision',t=>{
  const {db,api,options,audit}=fixture(t);
  assert.deepEqual(readPolicy(db),original);
  const paused={paused:true,parallel:availableParallelism(),version:1};
  assert.deepEqual(api.save(operator,{...paused,version:0}),{ok:true,policy:paused});
  const reopened=operations(db,options);
  assert.throws(()=>reopened.save(operator,original),{status:409,code:'stale_policy'});
  assert.deepEqual(readPolicy(db),paused);
  const automatic={...original,version:2};
  assert.deepEqual(reopened.save(operator,{...original,version:1}),{ok:true,policy:automatic});
  assert.deepEqual(readPolicy(db),automatic);
  assert.deepEqual(audit().map(row=>({...row,target:JSON.parse(row.target)})),
    [paused,automatic].map(target=>({actor:operator.id,action:'dispatch',target,created:Date.now()})));
});

test('invalid limits, extra settings and malformed policy fields are rejected without changing state',t=>{
  const {db,api,audit}=fixture(t);
  const invalid=[null,{},[],{version:0,paused:true},{...original,paused:'false'},
    {...original,disableIsolation:true},{...original,version:-1},{...original,version:0.5},
    ...[0,-1,0.5,'1',false,NaN,Infinity,availableParallelism()+1].map(parallel=>({...original,parallel}))];
  for(const body of invalid)assert.throws(()=>api.save(operator,body),{status:400,code:'invalid'});
  assert.deepEqual(readPolicy(db),original);
  assert.deepEqual(audit(),[]);
});

test('a failed audit insert rolls back the policy update and releases the write lock',t=>{
  const {db,api}=fixture(t);
  db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT,'audit unavailable'); END");
  assert.throws(()=>api.save(operator,{...original,paused:true}),/audit unavailable/);
  assert.deepEqual(readPolicy(db),original);
  db.exec('DROP TRIGGER fail_audit');
  assert.equal(api.save(operator,{...original,parallel:1}).policy.version,1);
});

test('heartbeat tracks applied revision, throttles redundant writes and marks stale or future timestamps offline',async t=>{
  const {api,db}=fixture(t);
  const worker=async()=>(await api.status(operator)).worker;
  assert.equal(await worker(),null);
  const first=Date.now();
  workerHeartbeat(db,original,1);
  assert.deepEqual(await worker(),{version:0,seen:first,online:true,effective:1,processors:availableParallelism()});
  t.mock.timers.tick(4999);
  workerHeartbeat(db,original,1);
  assert.equal((await worker()).seen,first);
  t.mock.timers.tick(1);
  workerHeartbeat(db,original,1);
  assert.equal((await worker()).seen,Date.now());
  const {policy}=api.save(operator,{...original,paused:true});
  assert.equal((await worker()).version,0);
  workerHeartbeat(db,policy,null);
  assert.equal((await worker()).version,1);
  assert.equal((await worker()).effective,null);
  t.mock.timers.tick(15001);
  assert.equal((await worker()).online,false);
  db.prepare('UPDATE operation_heartbeat SET seen=?').run(Date.now()+1);
  assert.equal((await worker()).online,false);
  workerHeartbeat(db,policy,null);
  assert.equal((await worker()).online,true);
});

test('no enrollment table, inactive runtime and empty queue are valid before isolation is enabled',async t=>{
  const {api,fetch}=fixture(t);
  const status=await api.status(operator);
  assert.equal(status.accounts,2);
  assert.equal(status.enrolled,0);
  assert.equal(status.automatic,false);
  assert.equal(status.runtime,null);
  assert.equal(status.browserWaiting,0);
  assert.equal(fetch.mock.callCount(),0);
  assert.deepEqual({...status.jobs},{queued:0,waitingUsers:0,deferred:0,oldest:null,running:0,uncertain:0,completedDay:0});
});

test('live health reports coverage, distinct waiting owners, browser waits and rolling totals without private data',async t=>{
  const {db,api,browser,fetch}=fixture(t,{live:true});
  db.exec("INSERT INTO users VALUES('private-new-id','private-new')");
  const insert=db.prepare('INSERT INTO agent_jobs VALUES(?,?,?,?)');
  const now=Date.now();
  for(const [owner,state,age,updated=age] of [
    ['a','queued',7000,1200],['a','queued',6500],['b','queued',6000],['c','running',9000],
    ['b','uncertain',13000],['b','complete',90000000,5000],['c','complete',96000000,86400001],['a','cancelled',9500]
  ])insert.run('private-'+owner,state,now-age,now-updated);
  browser.waiting=()=>4;
  const status=await api.status(operator);
  assert.equal(status.accounts,3);
  assert.equal(status.enrolled,3);
  assert.equal(status.automatic,true);
  assert.deepEqual(status.runtime,metrics);
  assert.deepEqual({...status.jobs},{queued:3,waitingUsers:2,deferred:1,oldest:now-7000,running:1,uncertain:1,completedDay:1});
  assert.equal(status.browserWaiting,4);
  assert.doesNotMatch(JSON.stringify(status),/private-/);
  const [url,options]=fetch.mock.calls[0].arguments;
  assert.equal(url,'http://127.0.0.1:24191/capacity');
  assert.equal(options.method,'POST');
  assert.equal(options.redirect,'error');
  assert.equal(options.headers.Authorization,'Bearer '+secret);
  assert.deepEqual(JSON.parse(options.body),{});
  browser.waiting=()=>0;
  db.exec("DELETE FROM isolated_owners WHERE owner='private-member-id'");
  const partial=await api.status(operator);
  assert.equal(partial.enrolled,2);
  assert.equal(partial.browserWaiting,0);
  db.exec('DROP TABLE isolated_owners');
  assert.equal((await api.status(operator)).automatic,false);
});

test('enrolled accounts alone do not imply automatic registration when the trigger is missing',async t=>{
  const {db,api}=fixture(t,{live:true});
  db.exec('DROP TRIGGER isolate_new_accounts');
  const status=await api.status(operator);
  assert.equal(status.enrolled,2);
  assert.equal(status.automatic,false);
});

test('a real browser wait contributes only an anonymous count and disappears on withdrawal',async t=>{
  const {db,fetch,options}=fixture(t,{live:true});
  const member={id:'private-member-id'};
  const browser=browserAccess({principal:()=>member,token:()=>'private-session',enabled:true,
    secret,origin:'https://unit.test',assets:'.'});
  const api=operations(db,{...options,browser});
  fetch.mock.mockImplementation(async url=>url.endsWith('/capacity')?Response.json(metrics):
    new Response(null,{status:409,headers:{'x-lord-reason':'capacity'}}));
  const req={},binding=browser.binding(req);
  t.after(()=>browser.drop(req));
  const {waitId,mode}=await browser.control(req,{},member,{binding,action:'private'});
  assert.equal(mode,'waiting');
  const waiting=await api.status(operator);
  assert.equal(waiting.browserWaiting,1);
  assert.equal(waiting.jobs.queued,0);
  assert.equal(JSON.stringify(waiting).includes(waitId),false);
  assert.doesNotMatch(JSON.stringify(waiting),/private-/);
  await browser.control(req,{},member,{binding,action:'cancel-wait',waitId});
  assert.equal((await api.status(operator)).browserWaiting,0);
});

test('capacity rejects bad counters, malformed flags and unavailable brokers without exposing the failure body',async t=>{
  const {routing,fetch,api}=fixture(t,{live:true});
  for(const route of [{live:true,all:true},{live:false,all:true,capacityKey:secret},{live:true,all:false,capacityKey:secret}]){
    assert.equal(await brokerCapacity(route),null);
  }
  assert.equal(fetch.mock.callCount(),0);
  for(const invalid of [{agents:'1'},{privateSessions:-1},{starting:0.5},{availableMiB:Number.MAX_SAFE_INTEGER+1},
    {canStartAgent:1},{canStartPrivate:null},{draining:'false'},{shared:1},{cpuPressure:'false'}]){
    fetch.mock.mockImplementation(async()=>Response.json({...metrics,...invalid}));
    assert.equal(await brokerCapacity(routing),null);
  }
  for(const reply of [()=>new Response('private-failure',{status:503}),()=>new Response('invalid json'),()=>{throw Error(secret)}]){
    fetch.mock.mockImplementation(async()=>reply());
    const status=await api.status(operator);
    assert.equal(status.runtime,null);
    assert.equal(status.enrolled,2);
    assert.doesNotMatch(JSON.stringify(status),/private-/);
  }
});

test('operator sees effective constraints and anonymous recent admissions separately from plan limits',async t=>{
  const {api,db,fetch}=fixture(t,{live:true});
  const {recordAdmission}=await import('../lib/operations.mjs');
  db.exec("CREATE TABLE lane_holds(owner TEXT,amount INTEGER,expires INTEGER); INSERT INTO agent_jobs VALUES('private-member-id','running',1,1),('private-member-id','running',1,1)");
  db.prepare('INSERT INTO lane_holds VALUES(?,?,?)').run('private-member-id',12288,Date.now()+30000);
  recordAdmission(db,{owner:'private-member-id'},metrics);
  const info=async()=>(await api.status(operator)).schedule;
  let row=await info();
  assert.deepEqual(row.limits,{Free:1,Plus:2,Studio:3,Business:4});
  assert.equal(row.status,'worker');
  assert.equal(row.accounts,1);assert.equal(row.peak,2);
  assert.equal(row.latest[0].held,12288);
  assert.doesNotMatch(JSON.stringify(row),/private-/);
  workerHeartbeat(db,original,4);
  db.exec('UPDATE operation_heartbeat SET processors=4');
  assert.equal((await info()).status,'unconfirmed');
  let data={...metrics,starting:0,lanes:1,native:1,work:1};
  fetch.mock.mockImplementation(async()=>Response.json(data));
  assert.equal((await info()).status,'memory');
  data.canStartAgent=true;
  assert.equal((await info()).status,'ready');
  data.cpuPressure=true;assert.equal((await info()).status,'cpu');
  t.mock.timers.tick(86400001);assert.deepEqual((await info()).latest,[]);
});
test('host test is explicit and admin-only, never accepts a credential, width, owner or workload',async t=>{
  const {api,db,fetch,audit}=fixture(t,{live:true});
  db.exec('CREATE TABLE inference_uses(state TEXT)');
  db.prepare('INSERT INTO operation_heartbeat VALUES(1,0,?,3,3)').run(Date.now());
  const ready={...metrics,agents:0,starting:0,shared:true,privateSessions:0,lanes:1,native:1,work:1,canStartAgent:true,
    diagnostic:{state:'idle',boots:[],next:0,owner:'private-operator-id',ticket:'private-ticket'}};
  fetch.mock.mockImplementation(async (url,o)=>{
    if(url.endsWith('/capacity-test')){
      assert.deepEqual(JSON.parse(o.body),{width:3});return Response.json({accepted:true},{status:202});
    }
    return Response.json(ready);
  });
  await assert.rejects(api.testCapacity({id:'fake'},{}),{status:403});
  for(const input of [{width:1},{owner:'me'},{prompt:'hi'},null])await assert.rejects(api.testCapacity(operator,input),{status:400});
  assert.equal(fetch.mock.callCount(),0);
  const s=await api.status(operator);
  assert.deepEqual(s.runtime.diagnostic,{state:'idle',boots:[],next:0});
  db.exec("INSERT INTO inference_uses VALUES('reserved')");
  await assert.rejects(api.testCapacity(operator,{}),{status:409});
  db.exec('DELETE FROM inference_uses');
  assert.deepEqual(await api.testCapacity(operator,{}),{ok:true});
  assert.equal(audit().at(-1).action,'capacity-test');assert.equal(audit().at(-1).target,'3');
  ready.diagnostic.next=Date.now()+5000;
  await assert.rejects(api.testCapacity(operator,{}),{status:409});
  assert.equal(fetch.mock.calls.filter(call=>call.arguments[0].endsWith('/capacity-test')).length,1);
});
test('only a fixed primary comparison reaches the broker with no account, prompts or model options',async t=>{
  const {api,db,fetch,audit}=fixture(t,{live:true});
  db.exec('CREATE TABLE inference_uses(state TEXT)');
  db.prepare('INSERT INTO operation_heartbeat VALUES(1,0,?,3,3)').run(Date.now());
  const diagnostic={state:'idle',boots:[],next:0};
  const ready={...metrics,agents:0,starting:0,shared:true,privateSessions:0,lanes:1,native:1,work:1,canStartAgent:true,diagnostic};
  const compare={compareBoots:true};
  let posts=0;
  fetch.mock.mockImplementation(async (url,o)=>{
    if(url.endsWith('/capacity-test')){
      assert.deepEqual(JSON.parse(o.body),compare);posts++;return Response.json({accepted:true},{status:202});
    }
    return Response.json(ready);
  });
  await assert.rejects(api.testCapacity({id:'fake'},compare),{status:403});
  for(const input of [{compareBoots:1},{...compare,owner:'me'},{...compare,width:3},[],true])
    await assert.rejects(api.testCapacity(operator,input),{status:400});
  await assert.rejects(api.testCapacity(operator,compare),{status:409});
  diagnostic.comparison={state:'passed',boots:[17000,15000,15500],owner:'a',file:'private'};
  assert.equal((await api.status(operator)).runtime.diagnostic.comparison,undefined);
  diagnostic.comparison.boots.push(17900);
  assert.deepEqual((await api.status(operator)).runtime.diagnostic.comparison,
    {state:'passed',boots:[17000,15000,15500,17900]});
  diagnostic.comparison.state='starting';
  for(const data of [compare,{}])await assert.rejects(api.testCapacity(operator,data),{status:409});
  diagnostic.comparison.state='passed';
  assert.deepEqual(await api.testCapacity(operator,compare),{ok:true});
  assert.equal(posts,1);assert.equal(audit().at(-1).action,'boot-comparison');
});

test('model overlap counts distinct tasks of one account only within measured router calls',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const now=100000000;
  assert.equal(modelOverlap(db,now),null);
  db.exec(`CREATE TABLE ai_ledger(owner,work,created,channel);
    CREATE TABLE token_calls(id,owner,channel,status,charged,created);
    CREATE TABLE relay_timings(work,completeMs);
    CREATE TABLE agent_jobs(id,owner);`);
  let seq=0;
  const add=(owner,id,held,settled,d,status='actual')=>{
    const work=id+'/'+(++seq);
    db.prepare('INSERT INTO ai_ledger VALUES(?,?,?,?)').run(owner,work,settled,'agent');
    db.prepare('INSERT INTO token_calls VALUES(?,?,?,?,?,?)').run(work,owner,'agent',status,42,held);
    db.prepare('INSERT INTO relay_timings VALUES(?,?)').run(work,d);
    db.prepare('INSERT INTO agent_jobs SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM agent_jobs WHERE id=?)').run(id,owner,id);
  };
  add('a','secret',now-2000,now-500,1400);
  add('a','secret',now-1900,now-510,1370);
  add('b','other',now-2000,now-500,1400);
  add('a','slow',now-2000,now-500,510); // holds overlap, router intervals uncertain
  add('a','estimated',now-2000,now-500,1400,'estimated');
  assert.equal(modelOverlap(db,now).width,1);
  for(const id of ['second','third','fourth'])add('a',id,now-1200,now-100,1050);
  assert.deepEqual(modelOverlap(db,now),{width:4,ms:546,at:now-1148});
  assert.deepEqual(modelOverlap(db,now+86400000),{width:0,ms:0,at:null});
});

test('only simultaneous capability probes are shared, and no result survives a failure or draining flag',async()=>{
  const {sharedCapacityRead}=await import('../lib/operations.mjs');
  let count=0;
  const read=sharedCapacityRead({},async()=>{
    count++;
    if(count===2)throw Error('probe failed');
    return {draining:count>2};
  });
  const responses=await Promise.all(Array.from({length:50},read));
  assert.ok(responses.every(x=>!x.draining));assert.equal(count,1);
  await assert.rejects(read(),/probe failed/);
  assert.equal((await read()).draining,true);assert.equal(count,3);
});
