import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {setImmediate as turn} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {studio} from '../lib/studio.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';
import {configFor} from '../infra/tenant/live/network.mjs';

function setup(t,{live=true,native=1}={}){
  const db=new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE usage_agent(user TEXT,request TEXT,work TEXT,month TEXT)`);
  const a=randomUUID(),b=randomUUID();
  db.prepare('INSERT INTO users VALUES(?),(?)').run(a,b);
  const old=process.env.AGENT_EXTENDED_PROTOCOL;
  process.env.AGENT_EXTENDED_PROTOCOL='1';
  const routing=tenantRouting(db,{LORD_PRIVATE_BROWSER:'1',LORD_TENANT_LIVE:live?'1':'0',LORD_TENANT_OWNERS:'*',LORD_TENANT_KEY:'test-fixture-'.repeat(4)});
  t.mock.timers.enable({apis:['Date','setInterval'],now:1700000000000});
  const tasks=[],denied=new Set();
  let defer=false;
  t.mock.method(globalThis,'fetch',async(url,o)=>{
    if(url.endsWith('/capacity'))return Response.json({native,agents:0,privateSessions:0,starting:0,availableMiB:32768,
      canStartAgent:true,canStartPrivate:true,draining:false,shared:true});
    assert.ok(url.endsWith('/run'));
    const job=JSON.parse(o.body);
    tasks.push(job);
    if(defer){
      defer=false;
      return new Response('{}',{status:409,headers:{'X-Lord-Dispatch':'not-started','X-Lord-Reason':'capacity'}});
    }
    return Response.json({workspaceId:job.workspaceId,taskId:job.taskId,result:'single result'});
  });
  const jobs=agentJobs(db,{entitlement:()=>({agent:100,agentUsed:0})},{routing,mode:'worker'});
  const desk=studio(db,{jobs,canUse:(owner,feature)=>owner!==a||!denied.has(feature)});
  const project=(owner=a,memory='')=>desk.write(owner,{action:'project',name:'Project',memory}).id;
  const start=(id,extras={},owner=a)=>desk.write(owner,{action:'start',request:randomUUID(),role:'coding',title:'Review tests',project:id,...extras});
  const session=id=>db.prepare('SELECT sessionGroup FROM agent_specialists WHERE job=?').get(id).sessionGroup;
  const receipts=()=>db.prepare('SELECT count(*) AS n FROM usage_agent').get().n;
  const tick=async(ms=1000)=>{t.mock.timers.tick(ms);await turn()};
  t.after(async()=>{
    await jobs.stop();
    db.close();
    if(old===undefined)delete process.env.AGENT_EXTENDED_PROTOCOL;
    else process.env.AGENT_EXTENDED_PROTOCOL=old;
  });
  return {desk,jobs,db,a,b,project,start,session,receipts,tasks,tick,denied,defer:()=>{defer=true}};
}

test('live OpenClaw roster preserves the original workspace and scopes each specialist to its own state directory',()=>{
  const {agents}=configFor('1'.repeat(64));
  assert.equal(agents.ownership,'explicit');
  assert.equal(agents.defaults.systemAgent.agentId,'platform');
  assert.equal(agents.defaults.authInheritance.agentId,'platform');
  assert.equal(agents.entries.platform.default,undefined);
  assert.equal(agents.entries.platform.workspace,'/home/node/.openclaw/workspace');
  for(const role of ['coding','marketing','research','data']){
    assert.equal(agents.entries[role].workspace,'/home/node/.openclaw/workspace-'+role);
    assert.equal(agents.entries[role].model,undefined);
    assert.equal(agents.entries[role].tools,undefined);
  }
  assert.equal(Object.keys(agents.entries).length,5);
});

test('each specialist gets a native target, fresh by default, without changing ordinary jobs',async t=>{
  const f=setup(t),p=f.project();
  for(const role of ['coding','marketing','research','data']){
    const r=f.start(p,{role});
    await f.tick();
    const task=f.tasks.at(-1);
    assert.equal(task.taskId,r.id);
    assert.equal(task.specialist,role);
    assert.equal(task.sessionGroup,undefined);
    assert.equal(f.desk.list(f.a).recent[0].continuity,false);
  }
  f.jobs.draft(f.a,'regular task',null,{run:true,requestId:randomUUID()});
  await f.tick();
  assert.equal(f.tasks.at(-1).specialist,undefined);
  assert.equal(f.tasks.at(-1).sessionGroup,undefined);
});

test('one opt-in conversation survives subsequent turns, does not replay replies or disclose routing IDs, and stays ordered across capacity waits',async t=>{
  const f=setup(t),p=f.project(f.a,'notes'),request=randomUUID();
  const first=f.start(p,{continuity:true,request});
  const second=f.start(p,{continuity:true,title:'Continue'});
  assert.equal(f.start(p,{continuity:true,request}).id,first.id);
  assert.throws(()=>f.start(p,{request}),/request_conflict/);
  assert.equal(f.receipts(),2);
  f.defer();await f.tick();await f.tick();
  assert.equal(f.tasks.length,1);
  for(let i=0;i<5;i++)await f.tick();
  assert.deepEqual(f.tasks.map(x=>x.taskId),[first.id,first.id,second.id]);
  const group=f.tasks[0].sessionGroup;
  assert.match(group,/^[a-f0-9]{64}$/);
  for(const task of f.tasks){
    assert.equal(task.sessionGroup,group);
    assert.deepEqual(task.context,{attachment:{name:'project-memory.txt',content:'notes'}});
    assert.equal(task.project,undefined);
  }
  const listing=f.desk.list(f.a);
  assert.ok(listing.recent.every(row=>row.continuity));
  assert.ok(!JSON.stringify(listing).includes(group));
  assert.ok(!JSON.stringify(f.jobs.detail(f.a,second.id)).includes(group));
  assert.equal(f.receipts(),2);
});

test('a reset only disconnects future opted-in turns for its project and role, while editing notes disconnects all roles',t=>{
  const f=setup(t),p=f.project(),q=f.project(),other=f.project(f.b);
  const group=(project,role,owner=f.a)=>f.session(f.start(project,{role,continuity:true},owner).id);
  const coding=group(p,'coding'),data=group(p,'data'),qCoding=group(q,'coding'),otherCoding=group(other,'coding',f.b);
  assert.equal(new Set([coding,data,qCoding,otherCoding]).size,4);
  const reset={action:'resetSession',project:p,role:'coding'};
  assert.throws(()=>f.desk.write(f.b,reset),/not_found/);
  assert.equal(group(p,'coding'),coding);
  f.desk.write(f.a,reset);
  const after=group(p,'coding');
  assert.notEqual(after,coding);
  assert.equal(group(p,'data'),data);
  assert.equal(group(q,'coding'),qCoding);
  const project=f.desk.list(f.a).projects.find(x=>x.id===p);
  f.desk.write(f.a,{...project,action:'project',memory:'new notes'});
  assert.notEqual(group(p,'coding'),after);
  assert.notEqual(group(p,'data'),data);
  f.desk.write(f.a,{...f.desk.list(f.a).projects.find(x=>x.id===p),action:'forget'});
  assert.equal(f.db.prepare('SELECT 1 FROM project_threads WHERE project=?').get(p),undefined);
  assert.throws(()=>group(p,'coding'),/not_found/);
});

test('client session and agent overrides, invalid roles, cross-owner and unscoped continuity are refused before billing',t=>{
  const f=setup(t),p=f.project();
  for(const key of ['model','sessionGroup','specialist','agentId','sessionKey']){
    assert.throws(()=>f.start(p,{[key]:'untrusted'}),/forbidden/);
  }
  assert.throws(()=>f.start(p,{role:'constructor'}),/invalid/);
  assert.throws(()=>f.start(p,{continuity:'yes'}),/invalid/);
  assert.throws(()=>f.start(null,{continuity:true}),/invalid/);
  assert.throws(()=>f.start(p,{continuity:true},f.b),/not_found/);
  assert.equal(f.receipts(),0);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM project_threads').get().n,0);
});

test('changes in specialist or conversation permissions block approval, direct resubmit and scheduled jobs before charging',async t=>{
  const f=setup(t),p=f.project();
  const draft=f.start(p,{title:'Publish post',continuity:true});
  const review=f.desk.list(f.a).reviews[0],approve={action:'approve',id:review.id};
  const schedule={action:'routine',role:'data',title:'Check units',period:3600000,due:Date.now()+6000};
  f.desk.write(f.a,schedule);
  for(const feature of ['coding','continuity']){
    f.denied.add(feature);
    assert.throws(()=>f.start(p,{continuity:true}),/forbidden/);
    assert.throws(()=>f.desk.write(f.a,approve),/forbidden/);
    assert.throws(()=>f.desk.submit(f.a,draft.id),/forbidden/);
    f.denied.clear();
  }
  f.denied.add('data');
  assert.throws(()=>f.desk.write(f.a,schedule),/forbidden/);
  await f.tick(6100);
  f.desk.tick();
  assert.equal(f.desk.list(f.a).routines[0].reason,'forbidden');
  assert.equal(f.receipts(),0);
  f.desk.write(f.a,approve);
  assert.equal(f.receipts(),1);
  await f.tick();
  assert.equal(f.tasks[0].sessionGroup,f.session(draft.id));
});

test('the pilot cannot opt into project history and does not send specialist routing fields',async t=>{
  const f=setup(t,{live:false}),p=f.project();
  assert.throws(()=>f.start(p,{continuity:true}),/offline/);
  f.start(p);
  await f.tick();
  assert.equal(f.tasks[0].specialist,undefined);
  assert.equal(f.tasks[0].sessionGroup,undefined);
});

test('a host rollback after admission refunds a continuation instead of silently starting a new session',async t=>{
  const f=setup(t,{native:0}),p=f.project();
  const selected=f.start(p,{continuity:true});
  await f.tick();
  assert.equal(f.tasks.length,0);
  assert.equal(f.jobs.detail(f.a,selected.id).state,'cancelled');
  assert.equal(f.receipts(),0);
  f.start(p);
  await f.tick();
  assert.equal(f.tasks[0].specialist,undefined);
  assert.match(f.tasks[0].prompt,/software engineer/);
});
