import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {workspace} from '../lib/lord-workspace.mjs';
import {memberSessions} from '../lib/member-sessions.mjs';
import {stageTimings,routeAudit,receiptSeparation} from '../lib/stage-timings.mjs';
import {research} from '../lib/work-research.mjs';

function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('a'),('b');CREATE TABLE sessions(token TEXT PRIMARY KEY,user TEXT,expires INTEGER);CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT,title TEXT,result TEXT,mode TEXT,created INTEGER);CREATE TABLE agent_jobs(id TEXT,owner TEXT,state TEXT);CREATE TABLE agent_options(job TEXT,format TEXT);CREATE TABLE ai_models(route TEXT);CREATE TABLE ai_ledger(owner TEXT,channel TEXT,route TEXT,work TEXT,created INTEGER);");
  return db;
}
test('member renewals have absolute bounds, revocation is account-scoped and legacy sessions never extend',t=>{
  const db=fixture(t),s=memberSessions(db),day=86400000;
  assert.equal(s.start('a1','a','Android',false,0),90*86400);
  s.start('a2','a','iPhone',false,0);s.start('admin','b','',true,0);
  assert.equal(s.touch('admin','b',true,5*day),undefined);
  assert.equal(s.list('admin','b',5*day)[0].expires,7*day);
  assert.equal(s.others('a1','b',day).length,0);
  assert.deepEqual(s.others('a1','a',day),['a2']);
  assert.equal(s.touch('a2','a',false,17*day),undefined);
  assert.equal(s.touch('a1','a',false,70*day),90*86400);
  assert.equal(s.touch('a1','a',false,120*day),60*86400);
  assert.equal(s.touch('a1','a',false,180*day),undefined);
  assert.equal(s.list('a1','a',180*day).length,0);
  db.prepare("INSERT INTO sessions VALUES('old','a',?)").run(day*10);
  assert.equal(s.touch('old','a',false,day),undefined);
});
test('memory is opt-in and owner-scoped, preserves revision, permissions, deletion and contextual recall',t=>{
  const db=fixture(t);
  let enabled=true;
  const w=workspace(db,{canUse:()=>enabled});
  const draft={action:'save',kind:'memory',category:'decision',name:'Decision',body:'Revenue reporting is weekly'};
  const saved=w.action('a',draft);
  const read={kind:'memory',id:saved.id,action:'read'};
  assert.equal(w.memory('a','Revenue'),'');
  assert.throws(()=>w.action('b',read),/not_found/);
  const updated=w.action('a',{...draft,...saved,enabled:true});
  assert.ok(w.memory('a','Revenue').includes('weekly'));
  assert.equal(w.memory('a','coffee'),'');assert.equal(w.memory('b','Revenue'),'');
  assert.throws(()=>w.action('a',{...draft,...saved}),/stale/);
  enabled=false;
  assert.equal(w.memory('a','Revenue'),'');
  assert.throws(()=>w.action('a',draft),/forbidden/);
  w.action('a',{...read,action:'delete',revision:updated.revision});
  assert.throws(()=>w.action('a',read),/not_found/);
});
test('stage report pairs each attempt and signed receipt, separates unknown from overlapping aliases',async t=>{
  const db=fixture(t);
  db.exec('CREATE TABLE agent_events(job TEXT,seq INTEGER,created INTEGER,state TEXT);CREATE TABLE agent_activity(job TEXT,seq INTEGER,created INTEGER,kind TEXT);CREATE TABLE token_calls(id TEXT,owner TEXT,created INTEGER,channel TEXT,status TEXT)');
  const stage=stageTimings(db),now=Date.parse('2026-12-10');
  db.exec("INSERT INTO agent_events VALUES('j',1,"+now+",'queued'),('j',2,"+(now+10)+",'running'),('j',3,"+(now+130)+",'complete');INSERT INTO agent_activity VALUES('j',1,"+(now+60)+",'agent-request')");
  assert.equal(receiptSeparation(db,'a'),null);
  db.prepare("INSERT INTO token_calls VALUES('i','a',?,'agent','actual')").run(now+60);
  db.prepare("INSERT INTO ai_ledger VALUES('a','agent','worker','i',?),('a','chat','dialog','c',?)").run(now+120,now);
  assert.equal(receiptSeparation(db,'a'),true);
  const times=Object.fromEntries(stage.report('2026-12').map(r=>[r.stage,r.median]));
  assert.deepEqual(times,{'relay.agent':60,'agent.queue':10,'agent.start':50,'agent.attempt':120});
  await assert.rejects(stage.measure('python',async()=>{throw Error('no')}),/no/);
  assert.equal(db.prepare('SELECT ok FROM operation_times').get().ok,0);
  const rule=(channel,route)=>({plan:'Basic',channel,route,enabled:1,calls:1});
  const [r]=routeAudit({rules:[rule('chat','c'),rule('agent','a')],usage:[rule('agent','c'),rule('chat','c')]});
  assert.equal(r.configured,true);assert.equal(r.observed,false);
});
test('deep mode broadens the live queries, interleaves scholarly providers, preserves HTTPS and historical sorting',async()=>{
  const queries=[],hosts=[];
  const native=async q=>{queries.push(q);return [{title:q,text:'body',url:'https://host'+queries.length+'.org',date:'2025'}]};
  const transport=async url=>{
    const name=new URL(url).hostname;hosts.push(name);
    if(name==='api.datacite.org')return Response.json({data:[{attributes:{doi:'x',titles:[{title:'History'}],publicationYear:1992,publisher:'University'}}]});
    if(name==='www.ebi.ac.uk')return Response.json({resultList:{result:[{source:'MED',id:234,title:'Paper',abstractText:'Findings',pubYear:2015}]}});
    return Response.json({});
  };
  const r=await research({query:'water',deep:true,angles:['origins','evidence'],period:'archive'},native,{key:'',transport});
  assert.deepEqual(queries,['water','origins','evidence']);
  assert.equal(r.items[0].date,'1992');assert.ok(r.items.some(i=>i.url.startsWith('https://europepmc.org/')));
  assert.ok(hosts.includes('api.crossref.org'));
  await assert.rejects(research({query:'q',deep:true,angles:['a','b','c']},native),/invalid/);
});
