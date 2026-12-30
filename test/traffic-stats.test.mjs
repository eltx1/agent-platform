import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {init,labReport,trafficStats} from '../lib/model-evals.mjs';

const now=2e12,day=86_400_000;
function fixture(t,other=[]){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE combos(name TEXT PRIMARY KEY,data TEXT,updated_at TEXT,id TEXT);
    CREATE TABLE provider_connections(id TEXT PRIMARY KEY,provider TEXT,api_key TEXT,is_active INTEGER);
    INSERT INTO provider_connections VALUES ('pin','raw-node','old',1),('other','raw-node','other',1);
    CREATE TABLE provider_nodes(id TEXT PRIMARY KEY,prefix TEXT,base_url TEXT);
    INSERT INTO provider_nodes VALUES('raw-node','custom','https://example.invalid');
    CREATE TABLE call_logs(timestamp TEXT,connection_id TEXT,provider TEXT,model TEXT,combo_name TEXT,
                            status INTEGER,duration INTEGER,cache_source TEXT,request_type TEXT);
    CREATE INDEX traffic_window ON call_logs(combo_name,timestamp);`);
  const model={kind:'model',model:'custom/team/nested',connectionId:'pin'};
  for(const name of ['chat','agent'])db.prepare('INSERT INTO combos(name,data,updated_at) VALUES(?,?,NULL)').run(name,
    JSON.stringify({name,strategy:'auto',models:[model,...other]}));
  init(db);
  const [candidate]=labReport(db,now).candidates;
  db.prepare('UPDATE lord_binding SET since=?').run(now-2*day);
  const add=({at=now,connection='pin',provider='raw-node',served='team/nested',route='chat',
    status=200,duration=0,source='upstream',type=null}={})=>
    db.prepare('INSERT INTO call_logs VALUES(?,?,?,?,?,?,?,?,?)').run(
      typeof at==='number'?new Date(at).toISOString():at,connection,provider,served,route,status,duration,source,type);
  return {db,add,target:candidate.target,read:()=>trafficStats(db,now)};
}

test('counts only identified upstream combo attempts in the rolling day and folds qualified names',t=>{
  const {add,read,target}=fixture(t);
  add({at:now-day+1});
  add({at:now-100,route:'agent',status:503});
  add({at:now-25,served:'custom/team/nested',route:'lord-ir-coding',status:429});
  for(const item of [{at:now-day},{at:now+1},{at:'2033-05-18T03:33:19.999X'},
    {provider:'custom'},{provider:null},{connection:'other'},{connection:null},{served:'nested'},
    {served:'other/team/nested'},{route:null},{route:'lord-lab'},{route:'lord-ir-unknown'},
    {status:0},{status:null},{status:302},{status:600},{duration:-2},{source:'semantic'},
    {type:'upstream_http_attempt'}])add(item);
  assert.deepEqual([...read()],[[target,{ok:1,failed:2,last:now-25}]]);
  add();
  assert.deepEqual(read().get(target),{ok:2,failed:2,last:now});
});

test('old account generations and in-flight attempts crossing a rotation are excluded',t=>{
  const {add,read,db,target}=fixture(t);
  add({at:now-100,status:500});
  assert.equal(read().get(target).failed,1);
  db.exec("UPDATE provider_connections SET api_key='rotated' WHERE id='pin'");
  const [next]=labReport(db,now).candidates;
  assert.notEqual(next.target,target);
  db.prepare('UPDATE lord_binding SET since=? WHERE id=?').run(now-50,'pin');
  add({duration:51});
  assert.equal(read().size,0);
  add({duration:49});
  assert.deepEqual([...read()],[[next.target,{ok:1,failed:0,last:now}]]);
  db.exec("UPDATE provider_connections SET is_active=0 WHERE id='pin'");
  assert.equal(read().size,0);
});

test('ambiguous targets, unpinned endpoints and missing evidence remain unknown',t=>{
  const {db,read,add}=fixture(t,[
    {kind:'model',model:'custom/team/nested',allowedConnectionIds:['pin']},
    {kind:'model',model:'custom/free'},
    {kind:'model',model:'custom/multi',allowedConnectionIds:['other','pin']}
  ]);
  add();add({served:'free'});add({served:'multi'});
  assert.equal(read().size,0);
  db.exec('DROP TABLE call_logs');
  assert.equal(read().size,0);
});

test('an oversized window cannot turn into a partial count',t=>{
  const {db,add,read}=fixture(t);
  add();
  db.exec(`WITH RECURSIVE copies(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM copies WHERE n<50000)
    INSERT INTO call_logs SELECT call_logs.* FROM call_logs,copies`);
  assert.equal(read().size,0);
});
