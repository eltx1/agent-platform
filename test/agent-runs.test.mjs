import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {setImmediate as nextTick} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {conversations} from '../lib/conversations.mjs';
import {stageTimings,completedTiming} from '../lib/stage-timings.mjs';
import {attemptDurations} from '../public/agent-runs.js';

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

test('the completed attempt excludes previous runs and splits dispatch, admission, execution and checks once',()=>{
  const events=[{state:'queued',created:10},{state:'queued',created:1000}];
  const phases={attempt:1150,sent:1200,returned:43580,reviewed:53340};
  const activity=[{kind:'agent-request',created:1100},{kind:'page-analysis',created:39120},
    {kind:'agent-request',created:45100}];
  const measured=attemptDurations({events,phases,activity});
  assert.deepEqual(measured,{queue:150,dispatch:50,beforeModel:37920,execution:4460,broker:null,checks:9760});
  assert.equal(Object.values(measured).reduce((n,v)=>n+(v??0),0),53340-1000);
  // Never guess the first admission from truncated logs or override an
  // explicit missing reading. A resume without dispatch has no broker time.
  for(const admitted of [null,1199,43581]){
    const result=attemptDurations({events,phases:{...phases,admitted},activity});
    assert.equal(result.broker,42380);
    assert.equal(result.execution,null);
  }
  assert.equal(attemptDurations({events,phases,activity:Array(80).fill(activity[1])}).broker,42380);
  assert.deepEqual(attemptDurations({events,phases:{attempt:1150,reviewed:53340},activity}),
    {queue:150,dispatch:null,beforeModel:null,execution:null,broker:null,checks:null});
});

test('owned result exposes only unambiguous signed relay durations and keeps the first admission past log truncation',t=>{
  const {db,jobs}=fixture(t);
  const {id}=jobs.draft('a','Measure completed run');
  db.prepare("INSERT INTO agent_jobs VALUES(?,'a','complete',10,200)").run(id);
  db.prepare("INSERT INTO agent_phases VALUES(?,20,30,140,190)").run(id);
  db.exec(`CREATE TABLE agent_activity(job TEXT,seq INTEGER PRIMARY KEY,created INTEGER,kind TEXT);
    CREATE TABLE token_calls(id TEXT PRIMARY KEY,owner TEXT,channel TEXT,created INTEGER,status TEXT);
    CREATE TABLE ai_ledger(work TEXT PRIMARY KEY,owner TEXT,channel TEXT,created INTEGER);`);
  const stages=stageTimings(db);
  const note=(at,kind='agent-request')=>db.prepare('INSERT INTO agent_activity(job,created,kind) VALUES(?,?,?)').run(id,at,kind);
  const record=(name,owner,at,paidAt)=>{
    const key=id+'/'+name;
    db.prepare("INSERT INTO token_calls VALUES(?,?,'agent',?,'actual')").run(key,owner,at);
    db.prepare("INSERT INTO ai_ledger VALUES(?,?,'agent',?)").run(key,owner,paidAt);
    stages.relay(key,{queueMs:1,policyMs:2,headerMs:4,firstMs:8,completeMs:30,toolBytes:11,
      combo:true,version:'1.2.3',nanoUSD:999});
  };
  note(15);note(50,'page-analysis');
  for(let i=0;i<90;i++)note(110,'agent-response');
  note(151);
  record('other','b',51,93);record('review','a',150,189);
  const base={attempt:20,sent:30,returned:140,reviewed:190,admitted:50};
  const phases=()=>({...jobs.detail('a',id).phases});
  assert.deepEqual(phases(),base);
  assert.deepEqual(completedTiming(db,'b',id,base),{admitted:null});
  assert.throws(()=>jobs.detail('b',id),{status:404});
  record('main','a',51,100);
  assert.deepEqual(phases(),{...base,relay:{firstMs:8,completeMs:30}});
  db.prepare("UPDATE token_calls SET status='estimated' WHERE id=?").run(id+'/main');
  assert.deepEqual(phases(),base);
  db.prepare("UPDATE token_calls SET status='actual' WHERE id=?").run(id+'/main');
  note(119);
  assert.deepEqual(phases(),base);
});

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

import {verifiedReceipt} from '../public/agent-runs.js';
import {createHash} from 'node:crypto';

test('review receipt binds to the exact visible answer, allowlists metadata and excludes personal data',async()=>{
  const result='نص خاص 🧾',resultSha256=createHash('sha256').update(result).digest('hex');
  const verification={passed:true,checks:[true],repaired:true,resultSha256,checkedAt:12345,
    spans:[[0,2]],evidence:{json:true,file:'SECRET',columns:3,lookup:'SECRET',noTools:true}};
  const task={id:'SECRET',title:'SECRET',result,verification,state:'complete'};
  const receipt=await verifiedReceipt(task);
  assert.equal(receipt.sha256,resultSha256);
  assert.deepEqual(receipt.evidence,{json:true,columns:3,noTools:true});
  assert.deepEqual(receipt.checkSpansUtf16,[[0,2]]);
  assert.doesNotMatch(JSON.stringify(receipt),/SECRET|نص|خاص/);
  for(const change of [{result:result+' '},{state:'paused'},{verification:{...verification,checks:[false]}},
    {verification:{...verification,passed:false}},{verification:{...verification,resultSha256:undefined}}])
    assert.equal(await verifiedReceipt({...task,...change}),undefined);
});

import {pageReadDraft} from '../public/agent-intent.js';
test('single public read is only an editable suggestion and has independent effort history',()=>{
  for(const prompt of ['Read only https://example.org/ using the browser. Report only the page heading.',
    'هات عنوان الصفحة https://example.org/','لخصلي مقال https://example.org/news']){
    const draft=pageReadDraft(prompt);
    assert.ok(draft.endsWith('\n'+prompt));
    assert.equal(taskShape(prompt,'txt',false),'browser');
    assert.equal(taskShape(draft,'txt',false),'reader');
    assert.equal(pageReadDraft(draft),undefined);
  }
  for(const text of ['Read only https://example.org/login and get title','Read article http://example.org/',
    'Read only https://example.org/?code=private heading','Read heading https://example.org/#secret',
    'Read heading https://localhost/','Read title https://example.org/ and https://example.com/',
    'Read https://example.org/ and submit article','Do not read https://example.org/ heading',
    'Read title https://example.org/\nUpload files'])assert.equal(pageReadDraft(text),undefined,text);
  const history=Array.from({length:6},()=>({effort:'balanced',tokens:444,shape:'reader'}));
  history.push({effort:'balanced',tokens:60000,shape:'browser'});
  assert.equal(effortRange('browser','balanced',100,history).samples,1);
  assert.ok(effortRange('browser','balanced',100,history).high>=60000);
});
