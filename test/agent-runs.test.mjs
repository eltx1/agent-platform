import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {setImmediate as nextTick} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {conversations} from '../lib/conversations.mjs';

function fixture(t,{online=false,legacy=false,verify=null,routing}={}){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  t.mock.timers.enable({apis:['setInterval']});
  for(const [key,value] of Object.entries({AGENT_BROKER_KEY:'local-test',AGENT_BROKER_URL:'http://127.0.0.1'})){
    const previous=process.env[key];
    if(online)process.env[key]=value;else delete process.env[key];
    t.after(()=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous;});
  }
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY);
    INSERT INTO users VALUES ('a'),('b');
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT NOT NULL REFERENCES users(id),mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE usage_agent(user TEXT NOT NULL,request TEXT NOT NULL,work TEXT,month TEXT,PRIMARY KEY(user,request));
  `);
  const usage=user=>db.prepare('SELECT count(*) n FROM usage_agent WHERE user=?').get(user).n;
  const product={entitlement:user=>({agent:1,agentUsed:usage(user)})};
  if(legacy)db.exec(`
    INSERT INTO work VALUES ('old','a','agent','Older task','',10);
    CREATE TABLE agent_jobs(id TEXT PRIMARY KEY REFERENCES work(id),owner TEXT NOT NULL REFERENCES users(id),state TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL);
    INSERT INTO agent_jobs VALUES ('old','a','running',15,20);
    INSERT INTO usage_agent VALUES ('a','reservation','old','2025-01');
  `);
  const chats=conversations(db);
  return {db,jobs:agentJobs(db,product,{verify,routing}),usage,chats};
}

test('owner-only history paginates across equal timestamps and older drafts',t=>{
  const {db,jobs}=fixture(t);
  for(let i=0;i<31;i++)jobs.draft('a','Task '+i);
  const other=jobs.draft('b','Another account').id;
  db.exec("UPDATE work SET created=10");
  const first=jobs.list('a');const second=jobs.list('a',first.next);
  assert.equal(first.items.length,20);assert.equal(second.items.length,11);assert.equal(second.next,null);
  const ids=[...first.items,...second.items].map(item=>item.id);
  assert.equal(new Set(ids).size,31);assert.ok(!ids.includes(other));
  assert.throws(()=>jobs.list('a',other),{status:404});
  assert.throws(()=>jobs.detail('b',ids[0]),{status:404});
  assert.throws(()=>jobs.enqueue('a',ids[0]),{status:503});
});

test('only a selected entry belonging to the draft owner can be linked',t=>{
  const {jobs,chats,db}=fixture(t);
  const {thread,id:entry}=chats.saveDraft('a',null,'Private chat');
  const {id}=jobs.draft('a','Edited task',entry);
  assert.deepEqual({...jobs.detail('a',id).source},{thread,title:'Private chat',archived:0,entry});
  assert.throws(()=>jobs.draft('b','Forged reference',entry),{status:404});
  assert.throws(()=>jobs.draft('a','Forged type',id),{status:404});
  db.prepare('UPDATE conversations SET archived=1 WHERE id=?').run(thread);
  assert.equal(jobs.detail('a',id).source.archived,1);
  assert.throws(()=>jobs.draft('a','Archived entry',entry),{status:404});
  assert.equal(jobs.list('b').items.length,0);
});

test('cancel before dispatch refunds once, records one event, and never calls a broker',t=>{
  const {jobs,usage}=fixture(t,{online:true});
  const fetchMock=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected dispatch');});
  const {id}=jobs.draft('a','Report');
  const second=jobs.draft('a','Follow-up').id;
  jobs.enqueue('a',id);jobs.enqueue('a',id);
  assert.throws(()=>jobs.enqueue('a',second),{status:429});
  assert.throws(()=>jobs.cancel('b',id),{status:404});
  jobs.cancel('a',id);jobs.cancel('a',id);
  assert.deepEqual(jobs.detail('a',id).events.map(e=>e.state),['draft','queued','cancelled']);
  assert.equal(usage('a'),0);
  assert.throws(()=>jobs.enqueue('a',id),{code:'task_cancelled'});
  t.mock.timers.tick(1000);
  assert.equal(fetchMock.mock.callCount(),0);
  jobs.enqueue('a',second);assert.equal(usage('a'),1);
});

test('once claimed, a run cannot be cancelled; completion is consistent and private',async t=>{
  const {jobs,usage}=fixture(t,{online:true});
  let release;
  const {id}=jobs.draft('a','Prepare a result');
  const fetchMock=t.mock.method(globalThis,'fetch',()=>new Promise(resolve=>{release=resolve;}));
  jobs.enqueue('a',id);
  t.mock.timers.tick(1000);
  assert.equal(jobs.detail('a',id).state,'running');
  assert.throws(()=>jobs.cancel('a',id),{code:'cannot_cancel'});
  release(Response.json({taskId:id,workspaceId:'a',result:'Test result'}));
  await nextTick();
  const run=jobs.detail('a',id);
  assert.equal(run.result,'Test result');
  assert.deepEqual(run.events.map(e=>e.state),['draft','queued','running','complete']);
  jobs.enqueue('a',id);t.mock.timers.tick(1000);
  assert.equal(fetchMock.mock.callCount(),1);assert.equal(usage('a'),1);
  assert.throws(()=>jobs.detail('b',id),{status:404});
});

test('legacy in-flight run survives restart with a truthful timeline and retains its reservation',t=>{
  const {jobs,usage}=fixture(t,{legacy:true});
  const run=jobs.detail('a','old');
  assert.equal(run.state,'uncertain');
  assert.deepEqual(run.events.map(e=>e.state),['draft','running','uncertain']);
  assert.equal(run.events[1].created,20);
  assert.throws(()=>jobs.cancel('a','old'),{code:'cannot_cancel'});
  assert.equal(usage('a'),1);
});

test('review gate holds a draft, persists owner-only evidence and never repeats dispatch',async t=>{
  let finish;
  const {jobs}=fixture(t,{online:true,verify:()=>new Promise(resolve=>{finish=resolve})});
  const {id}=jobs.draft('a','Return JSON only');
  const calls=t.mock.method(globalThis,'fetch',async()=>Response.json({taskId:id,workspaceId:'a',result:'wrong'}));
  jobs.enqueue('a',id);
  t.mock.timers.tick(1000);
  await nextTick();
  assert.equal(jobs.detail('a',id).state,'running');
  assert.throws(()=>jobs.artifact('a',id));
  finish({report:{passed:false,reason:'mismatch',checks:[false]}});
  await nextTick();
  const detail=jobs.detail('a',id);
  assert.equal(detail.state,'uncertain');
  assert.equal(detail.verification.reason,'mismatch');
  assert.throws(()=>jobs.detail('b',id));
  assert.throws(()=>jobs.artifact('a',id));
  assert.equal(calls.mock.callCount(),1);
});

import {recentCosts,strategy} from '../lib/effort.mjs';
import {effortRange,taskShape} from '../public/agent-intent.js';
test('effort is a closed choice bound to the owner, draft, idempotency key and all charged calls',t=>{
  const {db,jobs}=fixture(t,{online:true});
  const req={requestId:'test-01',effort:'deep',run:true};
  const {id}=jobs.draft('a','short',null,req);
  assert.equal(jobs.detail('a',id).effort,'deep');
  const estimate=jobs.detail('a',id).estimate;
  assert.deepEqual({...estimate},effortRange('short','deep',5));
  assert.equal(jobs.draft('a','short',null,req).id,id);
  assert.throws(()=>jobs.draft('a','short',null,{...req,effort:'fast'}),/request_conflict/);
  assert.throws(()=>jobs.draft('a','short',null,{effort:'admin'}),/invalid/);
  db.exec("CREATE TABLE token_calls(id TEXT PRIMARY KEY,owner,billable,status,charged);UPDATE agent_jobs SET state='complete'");
  for(const [suffix,user,n] of [['1','a',3050],['2','a',4200],['3','b',99999]])
    db.prepare("INSERT INTO token_calls VALUES(?,?,1,'actual',?)").run(id+'/'+suffix,user,n);
  assert.deepEqual(recentCosts(db,'b'),[]);
  assert.equal(recentCosts(db,'a')[0].tokens,7250);
  assert.deepEqual(jobs.detail('a',id).estimate,estimate);
});
test('estimates account for mode, workload, selected file and task-level history',()=>{
  assert.equal(strategy('fast').team,false);
  assert.equal(strategy('balanced').audit,false);
  assert.equal(strategy('deep').audit,true);
  assert.equal(strategy('max').strong,true);
  assert.equal(taskShape('اقرأ الصفحة https://example.org/','txt',false),'web');
  assert.ok(effortRange('multi','max',100).high>effortRange('multi','fast',100).high);
  assert.ok(effortRange('file','balanced',24000).high>effortRange('file','balanced',120).high);
  const a=Array.from({length:6},()=>({shape:'multi',effort:'max',tokens:105419}));
  assert.equal(effortRange('short','max',0,a).samples,0);
  assert.ok(effortRange('multi','max',100,a).high>90000);
});

test('expired guided reads offer a fresh draft only to the owner and only for standalone reads',t=>{
  const {db,jobs,usage}=fixture(t,{routing:{live:true,all:false,route:()=>null}});
  const title='Read page https://example.org/\nWhat is the title?';
  const {id}=jobs.draft('a',title);
  assert.equal(jobs.detail('a',id).canPreparePageRead,undefined);
  db.prepare("INSERT INTO agent_jobs VALUES(?,'a','uncertain',1,2)").run(id);
  assert.equal(jobs.detail('a',id).canPreparePageRead,true);
  assert.throws(()=>jobs.detail('b',id),{status:404});
  db.prepare("UPDATE agent_jobs SET state='paused' WHERE id=?").run(id);
  assert.equal(jobs.detail('a',id).canPreparePageRead,true);
  for(const value of ['Open https://example.org/\nSubmit this form',title.replace('org/','org/login')]){
    db.prepare('UPDATE work SET title=? WHERE id=?').run(value,id);
    assert.equal(jobs.detail('a',id).canPreparePageRead,undefined);
  }
  db.prepare('UPDATE work SET title=? WHERE id=?').run(title,id);
  db.prepare('INSERT INTO task_controls(job,attempt) VALUES(?,2)').run(id);
  assert.equal(jobs.detail('a',id).canPreparePageRead,undefined);
  assert.equal(usage('a'),0);
});
