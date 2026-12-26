import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {setImmediate as nextTick} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {conversations} from '../lib/conversations.mjs';

function fixture(t,{online=false,legacy=false,verify=null}={}){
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
  return {db,jobs:agentJobs(db,product,{verify}),usage,chats};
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
