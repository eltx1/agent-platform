import {tokenBudget} from '../lib/token-budget.mjs';
import {options} from '../infra/tenant/docker.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {setImmediate as turn} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';

const snapshot={agents:0,privateSessions:0,starting:0,availableMiB:32768,
  canStartAgent:true,canStartPrivate:true,draining:false};
const denied=(status=409,reason='capacity',dispatch='not-started')=>new Response('{}',{status,
  headers:{'X-Lord-Reason':reason,'X-Lord-Dispatch':dispatch}});
function fixture(t,{parallelism=4,live=true}={}){
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE usage_agent(user TEXT,request TEXT,work TEXT,month TEXT)`);
  const owners=Array.from({length:20},()=>randomUUID());
  for(const owner of owners)db.prepare('INSERT INTO users VALUES(?)').run(owner);
  const key='test-fixture-'.repeat(4);
  const routing=tenantRouting(db,{LORD_PRIVATE_BROWSER:'1',LORD_TENANT_OWNERS:'*',
    LORD_TENANT_LIVE:live?'1':'0',LORD_TENANT_KEY:key});
  t.mock.timers.enable({apis:['Date','setInterval'],now:1700000000000});
  let probe=()=>Response.json(snapshot),calls=0;
  const tasks=[],workers=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(String(url).endsWith('/capacity')){
      calls++;
      return probe();
    }
    const job=JSON.parse(options.body),reply=Promise.withResolvers();
    tasks.push({payload:job,owner:owners.indexOf(job.workspaceId),id:job.taskId,
      finish:()=>reply.resolve(Response.json({...job,result:'success'})),
      refuse:(...args)=>reply.resolve(denied(...args))});
    return reply.promise;
  });
  function start(){
    const jobs=agentJobs(db,{entitlement:()=>({agent:100,agentUsed:0})},{routing,mode:'worker',parallelism});
    workers.push(jobs);
    return jobs;
  }
  const jobs=start();
  t.after(async()=>{
    for(const task of tasks)task.finish();
    for(const worker of workers)await worker.stop();
    db.close();
  });
  return {db,jobs,start,tasks,ownerId:owners[0],probes:()=>calls,setProbe:fn=>{probe=fn},
    policy:(paused,parallel=null)=>db.prepare('UPDATE operation_policy SET paused=?,parallel=?,version=version+1 WHERE id=1').run(+paused,parallel),
    submit:(index,title)=>{
      const id=jobs.draft(owners[index],typeof title==='string'?title:'example',null,{run:true,requestId:randomUUID()}).id;
      t.mock.timers.tick(1); // deterministic order within the first second
      return id;
    },
    state:id=>db.prepare('SELECT state FROM agent_jobs WHERE id=?').get(id).state,
    receipts:()=>db.prepare('SELECT COUNT(*) n FROM usage_agent').get().n,
    tick:async(ms=1000)=>{t.mock.timers.tick(ms);await turn()}};
}

test('parallel dispatch is fair, skips busy owners, and drains every accepted job on shutdown',async t=>{
  const f=fixture(t,{parallelism:3});
  await f.tick();
  assert.equal(f.probes(),0);
  const first=f.submit(0),second=f.submit(0);
  await f.tick();
  await f.tick();
  assert.equal(f.probes(),1);
  assert.equal(f.state(second),'queued');
  const others=[1,2,3].map(f.submit);
  await f.tick();
  await f.tick();
  await f.tick();
  assert.deepEqual(f.tasks.map(task=>task.owner),[0,1,2]);
  assert.equal(f.state(first),'running');
  f.tasks[0].finish();await turn();
  await f.tick();
  assert.equal(f.tasks[3].id,second);
  f.tasks[1].finish();await turn();
  await f.tick();
  assert.equal(f.tasks[4].owner,3);
  let stopped=false;
  const stopping=f.jobs.stop().then(()=>{stopped=true});
  await turn();
  assert.equal(stopped,false);
  f.tasks[2].finish();f.tasks[3].finish();await turn();
  assert.equal(stopped,false);
  f.tasks[4].finish();await stopping;
  assert.ok([first,second,...others].every(id=>f.state(id)==='complete'));
  assert.equal(f.receipts(),5);
});

test('an old backlog cannot monopolize dispatch even after capacity deferral or restart',async t=>{
  const f=fixture(t);
  f.policy(false,1);
  const ids=[0,0,0,1,2].map(f.submit);
  await f.tick();
  f.tasks[0].refuse();await turn();
  await f.jobs.stop();
  f.start();
  await f.tick();
  f.tasks[1].finish();await turn();
  await f.tick();
  assert.deepEqual(f.tasks.map(task=>task.owner),[0,1,2]);
  assert.equal(f.state(ids[0]),'queued');
  assert.equal(f.receipts(),5);
});

test('policy changes apply before the next claim even during an in-flight capacity check',async t=>{
  const f=fixture(t),probe=Promise.withResolvers();
  [0,1,2].map(f.submit);
  f.setProbe(()=>probe.promise);
  await f.tick();
  await f.tick();
  assert.equal(f.probes(),1);
  f.policy(true);
  probe.resolve(Response.json(snapshot));
  await turn();await f.tick();
  assert.equal(f.tasks.length,0);
  assert.equal(f.probes(),1);
  f.policy(false);
  f.setProbe(()=>Response.json({...snapshot,draining:true}));
  await f.tick();
  assert.equal(f.tasks.length,0);
  // A warm container could still be reused or reclaimed by the broker.
  f.setProbe(()=>Response.json({...snapshot,agents:1,canStartAgent:false}));
  await f.tick();
  f.policy(false,1);
  await f.tick();
  assert.equal(f.tasks.length,1);
  f.policy(false,2);
  await f.tick();
  await f.tick();
  assert.equal(f.tasks.length,2);
  f.policy(true);
  f.tasks[0].finish();await turn();
  await f.tick();
  assert.equal(f.tasks.length,2);
  f.policy(false);
  await f.tick();
  assert.equal(f.tasks.length,3);
});

test('a legacy broker with no capacity endpoint keeps the worker serial',async t=>{
  const f=fixture(t);
  f.setProbe(()=>new Response('{}',{status:404}));
  [0,1].map(f.submit);
  await f.tick();await f.tick();
  assert.equal(f.tasks.length,1);
  f.tasks[0].finish();await turn();
  await f.tick();
  assert.equal(f.tasks.length,2);
});

test('pilot workers remain serial and never probe live capacity',async t=>{
  const f=fixture(t,{live:false});
  [0,1].map(f.submit);
  await f.tick();await f.tick();
  assert.equal(f.probes(),0);
  assert.equal(f.tasks.length,1);
});

test('explicit live capacity waits survive the pilot time and retry limits with a single receipt',async t=>{
  const f=fixture(t),id=f.submit(0);
  await f.tick();
  for(let i=0;i<45;i++){
    assert.equal(f.tasks[i].id,id);
    f.tasks[i].refuse();await turn();
    assert.equal(f.state(id),'queued');
    await f.tick(31000);
  }
  assert.equal(f.tasks.length,46);
  f.tasks.at(-1).finish();await turn();
  assert.equal(f.state(id),'complete');
  assert.equal(f.receipts(),1);
});

test('shutdown during a probe cannot claim fresh work',async t=>{
  const f=fixture(t),probe=Promise.withResolvers();
  f.setProbe(()=>probe.promise);
  const id=f.submit(0);
  await f.tick();
  const stopping=f.jobs.stop();
  probe.resolve(Response.json(snapshot));
  await stopping;
  assert.equal(f.tasks.length,0);
  assert.equal(f.state(id),'queued');
});

test('live maintenance and explicit privacy waits require proof of non-dispatch before retrying',async t=>{
  const f=fixture(t);
  const id=f.submit(0);
  await f.tick();
  f.tasks[0].refuse(503,'unavailable');await turn();
  assert.equal(f.state(id),'queued');
  await f.tick(6000);
  f.tasks[1].refuse(409,'privacy-wait');await turn();
  assert.equal(f.jobs.detail(f.ownerId,id).waitingFor,'privacy-wait');
  assert.equal(f.state(id),'queued');
  await f.tick(6000);
  f.tasks[2].refuse(503,'unavailable','started');await turn();
  await f.tick(60000);
  assert.equal(f.state(id),'uncertain');
  assert.equal(f.tasks.length,3);
  assert.equal(f.receipts(),1);
  const blocked=f.submit(1);
  await f.tick();
  f.tasks[3].refuse(409,'paused');await turn();
  assert.equal(f.state(blocked),'cancelled');
  assert.equal(f.receipts(),1);
});

for(const count of [5,10,20])test(`simulated backlog of ${count} owners completes with one claim and receipt each`,async t=>{
  const f=fixture(t,{parallelism:5});
  const ids=Array.from({length:count},(_,i)=>f.submit(i));
  for(let n=0;n<count;n+=5){
    for(let k=0;k<5;k++)await f.tick();
    await f.tick();
    assert.equal(f.tasks.length,n+5);
    assert.equal(ids.filter(id=>f.state(id)==='running').length,5);
    f.tasks.slice(n).forEach(task=>task.finish());
    await turn();
  }
  assert.deepEqual(f.tasks.map(task=>task.id),ids);
  assert.ok(ids.every(id=>f.state(id)==='complete'));
  assert.equal(f.receipts(),count);
});

test('a missing, unhealthy or malformed broker never converts queued work into an uncertain run',async t=>{
  const f=fixture(t),id=f.submit(0);
  for(const probe of [()=>{throw Error('unavailable')},()=>new Response('{}',{status:503}),()=>Response.json({})]){
    f.setProbe(probe);await f.tick();
    assert.equal(f.tasks.length,0);assert.equal(f.state(id),'queued');
  }
  f.setProbe(()=>Response.json(snapshot));await f.tick();
  assert.equal(f.tasks.length,1);
  f.tasks[0].finish();await turn();
  assert.equal(f.state(id),'complete');assert.equal(f.receipts(),1);
});

function subscriber(t,plan){
  const f=fixture(t,{parallelism:6});
  f.db.exec(`CREATE TABLE memberships(user TEXT,plan TEXT,until INTEGER);
    CREATE TABLE billing_sources(user TEXT,plan TEXT,until INTEGER);
    CREATE TABLE plans(code TEXT PRIMARY KEY,agent INTEGER);
    CREATE TABLE quota_overrides(user TEXT,agent INTEGER)`);
  f.db.prepare('INSERT INTO memberships VALUES(?,?,NULL)').run(f.ownerId,plan);
  f.db.prepare('INSERT INTO plans VALUES(?,10)').run(plan);
  const meter=tokenBudget(f.db,{live:true,active:true});
  meter.override(f.ownerId,plan,1000000);
  const probe=(more={})=>f.setProbe(()=>Response.json({...snapshot,shared:true,lanes:1,native:1,work:1,...more}));
  probe();
  return {...f,meter,probe};
}
for(const [plan,count] of Object.entries({Starter:1,Plus:2,Studio:3,Business:4})){
  test(plan+' simultaneous writing tasks get distinct runtimes and release token holds',async t=>{
    const f=subscriber(t,plan);
    for(let i=0;i<5;i++)f.submit(0,'Write a short poem about winter '+i);
    for(let i=0;i<6;i++)await f.tick(1100);
    assert.equal(f.tasks.length,count);
    assert.equal(new Set(f.tasks.map(x=>x.payload.workspaceId)).size,count);
    assert.equal(f.tasks[0].payload.workspaceId,f.ownerId);
    for(const x of f.tasks.slice(1))assert.equal(x.payload.scratchFor,f.ownerId);
    const balance=()=>f.meter.balance(f.ownerId,plan).held;
    assert.ok(balance()>=(count-1)*12288);
    if(count>1){
      const id=f.tasks[1].id+'/test';
      const before=balance();
      assert.throws(()=>f.meter.hold(id,f.ownerId,{plan,channel:'agent'},100,9999999),/token_cap/);
      assert.equal(balance(),before);
      f.meter.hold(id,f.ownerId,{plan,channel:'agent'},100,300);
      assert.ok(balance()<=before-12288+400);
      f.meter.cancel(id,f.ownerId);
    }
    for(const x of f.tasks)x.finish();
    await turn();
    assert.equal(balance(),0);
    assert.equal(f.db.prepare('SELECT count(*) n FROM task_lanes').get().n,0);
  });
}
test('resource pressure, old broker, insufficient credit and shared work keep a serial queue',async t=>{
  const f=subscriber(t,'Business');
  f.submit(0,'Explain economics');f.submit(0,'Translate the word frog');
  await f.tick();
  for(const condition of [{lanes:0},{canStartAgent:false},{availableMiB:2500},{cpuPressure:true},{starting:1},{shared:false}]){
    f.probe(condition);await f.tick(1200);
    assert.equal(f.tasks.length,1);
  }
  f.probe();f.meter.override(f.ownerId,'Business',20000);await f.tick(1200);
  assert.equal(f.tasks.length,1);
  f.meter.override(f.ownerId,'Business',1000000);
  const edit=f.submit(0,'Edit my invoice.txt');
  const third=f.submit(0,'Write another poem');
  for(let i=0;i<3;i++)await f.tick(1200);
  assert.equal(f.tasks.length,2);
  assert.equal(f.state(edit),'queued');assert.equal(f.state(third),'queued');
});
test('extra runtimes cannot mount a persistent profile or open private mode',()=>{
  const key='a'.repeat(64),link={network:'isolated'};
  assert.equal(options(key,'agent','/config',null,link,true).some(v=>v.includes('type=volume')),false);
  assert.equal(options(key,'agent','/config',null,link).filter(v=>v.includes('type=volume')).length,3);
  assert.throws(()=>options(key,'private','/config',null,link,true));
});

test('automatic review and teams cannot be downgraded into plain lanes',async t=>{
  const f=subscriber(t,'Business');
  f.submit(0,'Write a short poem about winter');
  const reviewed=f.submit(0,'Solve and review a puzzle');
  for(let i=0;i<3;i++)await f.tick(1100);
  assert.equal(f.tasks.length,1);
  assert.equal(f.state(reviewed),'queued');
});

import {independentText} from '../lib/parallel-jobs.mjs';
test('tool-dependent English and Arabic tasks remain exclusive',()=>{
  for(const s of ['Write a report from Google Drive','Write a reply using Gmail','Explain the current weather in Cairo',
    'اكتب آخر أخبار مصر','اكتب بحث عن مصر من الإنترنت','اشرح اللي في المشروع','Write a letter based on earlier email'])
    assert.equal(independentText(s),false,s);
  assert.equal(independentText('اكتب قصيدة عن البحر'),true);
});

test('parallel admission actually protects the cold primary from an intervening chat',async t=>{
  const f=subscriber(t,'Plus'), plan='Plus';
  const first=f.submit(0,'Write an essay'),second=f.submit(0,'Explain gravity');
  await f.tick();await f.tick(1200);
  const holds=()=>f.db.prepare('SELECT job,amount FROM lane_holds WHERE owner=?').all(f.ownerId);
  assert.deepEqual(new Set(holds().map(r=>r.job)),new Set([first,second]));
  const cap=holds().reduce((n,r)=>n+r.amount,0);
  f.meter.override(f.ownerId,plan,cap);
  assert.throws(()=>f.meter.hold('chat',f.ownerId,{plan,channel:'chat'},128,100),/token_cap/);
  f.meter.hold(first+'/a',f.ownerId,{plan,channel:'agent'},100,300);
  assert.deepEqual(holds().map(r=>r.job),[second]);
  f.meter.cancel(first+'/a',f.ownerId);
  f.tasks[0].finish();f.tasks[1].finish();await turn();
  assert.equal(f.meter.balance(f.ownerId,plan).held,0);
});

test('only overlap cold launches after a warm agent and spare measured CPU and memory',async t=>{
  const f=subscriber(t,'Business');
  for(let i=0;i<4;i++)f.submit(0,'Write a short story about winter '+i);
  await f.tick();
  const baseline={starting:1,agents:1,cpuPressure:false,availableMiB:5120};
  for(const blocked of [{starting:2},{privateSessions:1},{availableMiB:5119},{cpuPressure:true},{cpuPressure:undefined},{canStartAgent:false}]){
    f.probe({...baseline,...blocked});await f.tick(1200);
    assert.equal(f.tasks.length,1);
  }
  f.probe(baseline);await f.tick(1200);
  assert.equal(f.tasks.length,2);
  assert.ok(f.meter.balance(f.ownerId,'Business').held>=24576);
  f.probe({...baseline,starting:2});await f.tick(1200);
  assert.equal(f.tasks.length,2);
});

test('a live worker with a ready backlog probes on startup, still obeys pause and claims once',async t=>{
  const f=fixture(t);
  await f.jobs.stop();
  const id=f.submit(0);
  f.policy(true);
  const paused=f.start();
  await turn();
  assert.equal(f.probes(),0);
  await paused.stop();
  f.policy(false);
  f.start();
  await turn(); // no timer tick needed
  assert.equal(f.probes(),1);
  assert.deepEqual(f.tasks.map(x=>x.id),[id]);
  await f.tick();
  assert.equal(f.tasks.length,1);
  f.tasks[0].finish();
  await turn();
  assert.equal(f.state(id),'complete');
});

test('an old capacity wait wakes on fresh spare capacity without another completion or extra receipt',async t=>{
  const f=fixture(t),id=f.submit(0);
  await f.tick();
  f.tasks[0].refuse();await turn();await f.tick(31000);
  f.tasks[1].refuse();await turn();
  const fresh={...snapshot,shared:true,native:1,work:1,cpuPressure:false};
  for(const condition of [{cpuPressure:true},{starting:1},{canStartAgent:false},{shared:false}]){
    f.setProbe(()=>Response.json({...fresh,...condition}));
    await f.tick(5000);
    const count=f.probes();
    await f.tick(250);
    assert.equal(f.probes(),count);
    assert.equal(f.tasks.length,2);
  }
  f.setProbe(()=>Response.json(fresh));
  await f.tick(5000);
  assert.equal(f.tasks.length,3);
  assert.equal(f.tasks[2].id,id);
  assert.equal(f.receipts(),1);
});
test('a parallel lane retries capacity early but never shortens a privacy wait',async t=>{
  const f=subscriber(t,'Plus');
  f.submit(0,'Write a poem');
  const id=f.submit(0,'Translate the word sky');
  f.probe({cpuPressure:false});
  await f.tick();await f.tick();
  f.tasks[1].refuse();await turn();await f.tick(5000);
  assert.equal(f.tasks[2].id,id);
  f.tasks[2].refuse(409,'privacy-wait');await turn();await f.tick(5000);
  assert.equal(f.tasks.length,3);
  assert.equal(f.state(id),'queued');
  assert.equal(f.receipts(),2);
});
