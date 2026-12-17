import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {setImmediate as turn} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';

const a=randomUUID(),b=randomUUID();
const shared={AGENT_BROKER_URL:'http://127.0.0.1:24190/run',AGENT_BROKER_KEY:'s'.repeat(32)};
const pilot={...shared,LORD_PRIVATE_BROWSER:'1',LORD_TENANT_KEY:'t'.repeat(32),LORD_TENANT_OWNERS:a};
function fixture(t){
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE usage_agent(user TEXT, request TEXT, work TEXT, month TEXT);`);
  db.prepare('INSERT INTO users VALUES (?),(?)').run(a,b);
  t.after(()=>db.close());
  t.mock.timers.enable({apis:['setInterval']});
  const product={entitlement:()=>({agent:20,agentUsed:0})};
  const calls=[];
  let response;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const body=JSON.parse(opts.body);
    calls.push([body.workspaceId,url,opts.headers.Authorization,opts.redirect]);
    return response?response(body):Response.json({...body,result:'local result'});
  });
  function start(env,mode='inline'){
    const routing=tenantRouting(db,env);
    const jobs=agentJobs(db,product,{mode,routing});
    function submit(id){
      const draft=jobs.draft(id,'Same input');
      jobs.enqueue(id,draft.id);
      return ()=>jobs.detail(id,draft.id).state;
    }
    return {jobs,submit,routing};
  }
  return {db,start,calls,respond:fn=>{response=fn},count:()=>db.prepare('SELECT COUNT(*) n FROM usage_agent').get().n,
    tick:async()=>{t.mock.timers.tick(1000);await turn()}};
}
test('two equal prompts use different broker endpoints and credentials based only on owner ID',async t=>{
  const f=fixture(t),{submit,jobs,routing}=f.start(pilot);
  assert.equal(routing.allowed({id:b,handle:a}),false);
  const first=submit(a);
  await f.tick();
  const second=submit(b);
  await f.tick();
  assert.equal(first(),'complete');assert.equal(second(),'complete');
  assert.deepEqual(f.calls,[[a,'http://127.0.0.1:24191/run','Bearer '+pilot.LORD_TENANT_KEY,'error'],
    [b,shared.AGENT_BROKER_URL,'Bearer '+shared.AGENT_BROKER_KEY,'error']]);
  await jobs.stop();
});
test('worker rollback between admission and dispatch cannot send an enrolled account to shared inference',async t=>{
  const f=fixture(t),web=f.start(pilot,'web');
  const state=web.submit(a);
  assert.equal(f.count(),1);
  const old=f.start(shared);
  await f.tick();
  assert.equal(state(),'cancelled');assert.equal(f.count(),0);
  assert.throws(()=>old.submit(a),{status:503});
  assert.equal(f.calls.length,0);
  assert.equal(old.routing.route(a),null);
  assert.ok(old.routing.route(b));
  assert.equal(tenantRouting(f.db,pilot).route(a).isolated,true);
  await old.jobs.stop();
});
test('an explicit non-dispatch releases a reservation, ambiguous failures never retry on another gateway',async t=>{
  const f=fixture(t),{jobs,submit}=f.start(pilot);
  for(const status of [409,503]){
    f.respond(()=>new Response('',{status,headers:{'X-Lord-Dispatch':'not-started'}}));
    const state=submit(a);await f.tick();
    assert.equal(state(),'cancelled');assert.equal(f.count(),0);
  }
  f.respond(()=>new Response('',{status:503}));
  const unknown=submit(a);await f.tick();await f.tick();
  assert.equal(unknown(),'uncertain');assert.equal(f.count(),1);
  f.respond(body=>Response.json({...body,workspaceId:b,result:'mismatched owner'}));
  const other=submit(a);await f.tick();
  assert.equal(other(),'uncertain');
  assert.equal(f.calls.length,4);
  assert.ok(f.calls.every(x=>x[1]==='http://127.0.0.1:24191/run'));
  await jobs.stop();
});
test('invalid enrollment lists and reused or missing secrets cannot start the pilot',t=>{
  const {db}=fixture(t);
  for(const LORD_TENANT_OWNERS of ['',a+',',a+',*','test.handle','../profiles']){
    assert.throws(()=>tenantRouting(db,{...pilot,LORD_TENANT_OWNERS}));
  }
  for(const LORD_TENANT_KEY of ['',shared.AGENT_BROKER_KEY,'short']){
    assert.throws(()=>tenantRouting(db,{...pilot,LORD_TENANT_KEY}));
  }
});
test('full isolation includes new registrations and persists after the switch is disabled',t=>{
  const {db}=fixture(t);
  const routing=tenantRouting(db,{...pilot,LORD_TENANT_OWNERS:'*',AGENT_BROKER_URL:undefined});
  const c=randomUUID();
  db.prepare('INSERT INTO users VALUES(?)').run(c);
  routing.remember(c);
  for(const id of [a,b,c])assert.equal(routing.route(id).isolated,true);
  const rollback=tenantRouting(db,shared);
  for(const id of [a,b,c])assert.equal(rollback.route(id),null);
});
test('disabled releases do not migrate the database and existing workers notice later enrollment',t=>{
  const {db}=fixture(t);
  const hasTable=()=>Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='isolated_owners'").get());
  assert.equal(hasTable(),false);
  const earlier=tenantRouting(db,shared);
  assert.equal(earlier.route(a).isolated,false);
  assert.equal(hasTable(),false);
  const current=tenantRouting(db,pilot);
  assert.equal(current.route(a).isolated,true);
  assert.equal(earlier.route(a),null);
  assert.equal(earlier.route(b).isolated,false);
});
