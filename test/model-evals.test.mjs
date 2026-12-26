import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {stage} from '../lib/operator-pools.mjs';
import {exam,init,measure,reserve,finish} from '../lib/model-evals.mjs';
function catalog(){
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE combos(id TEXT PRIMARY KEY,name TEXT UNIQUE,data TEXT,sort_order,created_at,updated_at,context_cache_protection)');
 const read=name=>JSON.parse(db.prepare('SELECT data FROM combos WHERE name=?').get(name).data);
 function put(name,members){
   const models=members.map(model=>({model,kind:'model',id:crypto.randomUUID(),allowedConnectionIds:['pin']}));
   const data=JSON.stringify({name,strategy:'auto',models,config:{auto:{candidatePool:['obsolete'],modePack:'old',budgetCap:0.2}}});
   db.prepare('INSERT INTO combos VALUES(?,?,?,1,0,0,1) ON CONFLICT(name) DO UPDATE SET data=excluded.data').run(name,name,data);
 }
 return {db,read,put};
}
const now=2e12,day=86400000;
function setup(){
  const f=catalog();
  f.db.exec('PRAGMA trusted_schema=OFF;PRAGMA recursive_triggers=ON');
  f.put('chat',['a','b','c']);f.put('agent',['b','c']);stage(f.db);init(f.db);init(f.db);
  return f;
}
test('grade actual SQL on unseen rows and reject unwanted statements',()=>{
  const grade=exam('coding',32)[1],sql='SELECT COALESCE(SUM(amount),0) FROM sales WHERE paid=1 AND day>=32';
  assert.equal(grade(sql),1);
  assert.ok(grade(sql.replace('>=','>'))<1);
  for(const tail of ['; DROP TABLE sales',' or random()',' or (select 1)',' --'])assert.equal(grade(sql+tail),0);
});
test('honor pins, reject misattribution and distinguish malformed answers',async()=>{
  const m={model:'x/y',allowedConnectionIds:['p']};
  const mock=(model,content,headers={})=>async(url,o)=>{
    assert.equal(o.headers['X-OmniRoute-Connection'],'p');
    assert.equal(JSON.parse(o.body).model,'x/y');
    return Response.json({model,choices:[{message:{content}}]},{headers});
  };
  assert.equal((await measure(m,'json',11,mock('y','{"ok":true,"ids":[1,2,11]}'))).score,1);
  assert.equal((await measure(m,'json',11,mock('y','broken'))).score,0);
  await assert.rejects(measure(m,'simple',11,mock('z','OK-11')),/unverified/);
  await assert.rejects(measure(m,'simple',11,mock('y','OK-11',{'X-OmniRoute-Cache-Hit':'true'})),/unverified/);
});
test('per-task winners, balanced ties, regrade, membership reset and stale completions',()=>{
  const {db,read,put}=setup();
  const jobs=[];
  for(let j;(j=reserve(db,now));){
    jobs.push(j);
    const score=Number(j.kind==='coding'?j.m.model==='c':j.kind==='browser'?j.m.model==='b':true);
    assert.ok(finish(db,j,{score,ms:200},null,now));
  }
  assert.equal(jobs.length,27);
  assert.equal(read('lord-ir-coding').models[0].model,'c');
  assert.equal(read('lord-ir-coding').autoConfig.preserveRungOrder,true);
  assert.equal(read('lord-ir-browser').models[0].model,'b');
  assert.equal(read('lord-ir-document').models[0].comboName,'agent');
  assert.equal(read('lord-ir-review').models[0].model,'a');
  assert.equal(reserve(db,now+day-1),undefined);
  assert.ok(reserve(db,now+day));
  put('agent',['b','d']);
  assert.equal(read('lord-ir-coding').models[0].comboName,'agent');
  const j=reserve(db,now+day);
  assert.equal(j.m.model,'d');
  put('agent',['b']);
  assert.equal(finish(db,j,{score:1,ms:1},null,now+day),false);
  assert.deepEqual(read('lord-ir-review').models.map(m=>m.model),['a','c']);
});
test('errors back off, leases expire, budget bounds traffic',()=>{
  const {db}=setup(),jobs=Array.from({length:27},()=>reserve(db,now));
  assert.equal(reserve(db,now),undefined);
  const j=reserve(db,now+120001);
  assert.ok(!finish(db,jobs[0],{score:1,ms:1},null,now+120002));
  finish(db,j,null,'transport',now+120002);
  assert.equal(db.prepare("SELECT history FROM lord_eval WHERE status='retry-transport'").get().history,'[]');
  for(let i=0;i<422;i++)db.prepare('INSERT INTO lord_budget VALUES(?)').run(now);
  assert.equal(reserve(db,now+day-1),undefined);
  assert.ok(reserve(db,now+day+1));
});
