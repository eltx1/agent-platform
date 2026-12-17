import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {setImmediate as turn} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';

const one=randomUUID(), two=randomUUID();
const capacity=(status=409,reason='capacity',dispatch='not-started')=>new Response('{}',{
  status,headers:{'X-Lord-Reason':reason,'X-Lord-Dispatch':dispatch}
});
const success=task=>Response.json({...task,result:'complete'});
function fixture(t,owners='*'){
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE usage_agent(user TEXT,request TEXT,work TEXT,month TEXT)`);
  db.prepare('INSERT INTO users VALUES (?),(?)').run(one,two);
  t.mock.timers.enable({apis:['Date','setInterval'],now:1700000000000});
  const calls=[],workers=[];
  let reply=()=>capacity();
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const task=JSON.parse(opts.body);
    calls.push({id:task.taskId,owner:task.workspaceId,key:opts.headers['Idempotency-Key'],url});
    return reply(task);
  });
  function start(selection=owners){
    const routing=tenantRouting(db,{
      LORD_PRIVATE_BROWSER:'1',LORD_TENANT_KEY:'a'.repeat(32),LORD_TENANT_OWNERS:selection,
      AGENT_BROKER_URL:'http://127.0.0.1:24190/run',AGENT_BROKER_KEY:'b'.repeat(32)
    });
    const jobs=agentJobs(db,{entitlement:()=>({agent:20,agentUsed:0})},{routing,mode:'worker'});
    workers.push(jobs);
    return jobs;
  }
  const jobs=start();
  t.after(async()=>{for(const worker of workers)await worker.stop();db.close()});
  return {jobs,start,calls,respond:fn=>{reply=fn},
    submit:(user=one,requestId=randomUUID())=>jobs.draft(user,'task',null,{run:true,requestId}).id,
    count:()=>db.prepare('SELECT COUNT(*) n FROM usage_agent').get().n,
    state:(id,user=one)=>jobs.detail(user,id).state,
    tick:async(ms=1000)=>{t.mock.timers.tick(ms);await turn()}};
}

test('capacity delay leaves other users runnable and preserves a single charge, task and idempotency key',async t=>{
  const f=fixture(t),id=f.submit(one,'once');
  await f.tick();
  assert.equal(f.state(id),'queued');
  assert.equal(f.submit(one,'once'),id);
  assert.equal(f.count(),1);
  f.respond(success);
  const second=f.submit(two);
  await f.tick();
  assert.equal(f.state(second,two),'complete');
  await f.tick(3000);
  assert.equal(f.calls.length,2);
  await f.tick();
  assert.equal(f.state(id),'complete');
  assert.deepEqual(f.calls.map(c=>c.id),[id,second,id]);
  assert.ok(f.calls.every(c=>c.key===c.id&&c.url==='http://127.0.0.1:24191/run'));
  assert.equal(f.count(),2);
});

test('a waiting user can cancel and recover quota once across worker restart',async t=>{
  const f=fixture(t),id=f.submit();
  await f.tick();
  await f.jobs.stop();
  const next=f.start();
  await f.tick();
  assert.equal(f.calls.length,1);
  assert.throws(()=>next.cancel(two,id),{status:404});
  next.cancel(one,id);
  next.cancel(one,id);
  await f.tick(60000);
  assert.equal(f.state(id),'cancelled');
  assert.equal(f.count(),0);
  assert.equal(f.calls.length,1);
});

test('paused owner and unavailable service do not requeue',async t=>{
  const f=fixture(t);
  for(const response of [()=>capacity(409,'paused'),()=>capacity(503)]){
    f.respond(response);
    const id=f.submit();
    await f.tick();
    assert.equal(f.state(id),'cancelled');
  }
  assert.equal(f.count(),0);
});
test('capacity retries are disabled for both routes during a one-owner pilot',async t=>{
  const f=fixture(t,one);
  for(const owner of [one,two]){
    const id=f.submit(owner);
    await f.tick();
    assert.equal(f.state(id,owner),'cancelled');
  }
  assert.equal(f.count(),0);
  assert.equal(f.calls.length,2);
});

test('started, mismatched or ambiguous outcomes never cause a retry or refund',async t=>{
  const f=fixture(t);
  for(const response of [()=>capacity(409,'capacity','started'),()=>{throw Error('connection lost')},
    task=>success({...task,workspaceId:two})]){
    f.respond(response);
    const id=f.submit();
    await f.tick();
    assert.equal(f.state(id),'uncertain');
  }
  await f.tick(60000);
  assert.equal(f.calls.length,3);
  assert.equal(f.count(),3);
});

test('a stale capacity reply cannot restart an interrupted dispatch',async t=>{
  const f=fixture(t),pending=Promise.withResolvers();
  f.respond(()=>pending.promise);
  const id=f.submit();
  await f.tick();
  assert.equal(f.state(id),'running');
  f.start();
  pending.resolve(capacity());
  await turn();
  await f.tick(30000);
  assert.equal(f.state(id),'uncertain');
  assert.equal(f.count(),1);
  assert.equal(f.calls.length,1);
});

test('delayed jobs expire without replay after an extended outage',async t=>{
  const f=fixture(t),id=f.submit();
  await f.tick();
  await f.jobs.stop();
  await f.tick(17*60000);
  f.start();
  await f.tick();
  assert.equal(f.calls.length,1);
  assert.equal(f.state(id),'cancelled');
  assert.equal(f.count(),0);
});

test('sustained capacity pressure backs off and eventually refunds the reservation',async t=>{
  const f=fixture(t),id=f.submit();
  await f.tick();
  for(let i=0;i<6;i++)await f.tick(5000);
  assert.equal(f.calls.length,7);
  await f.tick(29000);
  assert.equal(f.calls.length,7);
  await f.tick();
  assert.equal(f.calls.length,8);
  for(let i=0;i<34;i++)await f.tick(30000);
  assert.equal(f.state(id),'cancelled');
  assert.ok(f.calls.length<=40);
  assert.equal(f.count(),0);
});
