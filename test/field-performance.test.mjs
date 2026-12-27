import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {performanceSchema,observeModel,performanceReport,signals} from '../lib/model-performance.mjs';
import {evaluationLink} from '../lib/evaluation-link.mjs';
import {exchange,ranking,feedbackMap,reserve,finish,init} from '../lib/model-evals.mjs';
import {stage} from '../lib/operator-pools.mjs';
function setup(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec(`CREATE TABLE ai_ledger(work TEXT PRIMARY KEY,input,output,cost,owner);
 CREATE TABLE ai_price_proof(work TEXT PRIMARY KEY,residual);
 CREATE TABLE relay_timings(work TEXT PRIMARY KEY,nanoUSD);
 CREATE TABLE agent_verification(job TEXT PRIMARY KEY,report);
 CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state)`);
 performanceSchema(db);
 return db;
}
const timing={provider:'provider',model:'model',firstMs:500,completeMs:1000,fallbacks:2,streamed:true};
test('only final agent gets completion and first-pass credit. Include whole review cost and match tool receipts once',t=>{
 const db=setup(t);
 const meta={job:'j',attempt:5,kind:'coding',channel:'agent'};
 db.exec(`INSERT INTO agent_jobs VALUES('j','private-id','complete');
 INSERT INTO agent_verification VALUES('j','{"passed":true,"checks":[true],"repaired":true}');
 INSERT INTO ai_ledger VALUES('j/1',400,100,1200,'private-id'),('j/2',600,150,2200,'private-id'),('j/review',500,100,NULL,'private-id');
 INSERT INTO relay_timings VALUES('j/review',600000)`);
 observeModel(db,'j/1',{...timing,toolCount:2},meta);
 for(let i=0;i<2;i++)observeModel(db,'j/2',{...timing,toolResults:[true,false]},meta);
 const rows=performanceReport(db),[r]=rows;
 assert.equal(r.calls,2);assert.equal(r.ok,1);assert.equal(r.bad,1);
 assert.equal(r.completed,1);assert.equal(r.accurate,0);assert.equal(r.checked,1);
 assert.equal(r.cost,.004);assert.equal(r.tps,200);assert.equal(r.tokens,1250);assert.equal(r.fallbacks,4);
 assert.doesNotMatch(JSON.stringify(rows),/private-id|j\//);
 db.exec('DELETE FROM relay_timings');
 assert.equal(performanceReport(db)[0].cost,null);
 assert.deepEqual(performanceReport(db,Date.now()+15*86400000),[]);
});
test('signed feedback can demote one task only, with sparse evidence ignored and fallbacks retained',async t=>{
 const db=setup(t);
 for(let i=0;i<6;i++){
   const job='w'+i,work=job+'/c';
   db.prepare("INSERT INTO ai_ledger VALUES(?,3,4,NULL,'a')").run(work);
   db.prepare("INSERT INTO agent_jobs VALUES(?,'a','uncertain')").run(job);
   db.prepare('INSERT INTO agent_verification VALUES(?,?)').run(job,JSON.stringify({checks:[false],reason:'mismatch'}));
   observeModel(db,work,timing,{job,channel:'agent',kind:'coding'});
   if(i<4)assert.deepEqual(signals(performanceReport(db)),[]);
 }
 const link=evaluationLink(db,'key',()=>signals(performanceReport(db)));
 const report={chat:2,agent:2,remaining:0,connected:0,removedChat:0,removedAgent:0,removedAccounts:0};
 const reply=await exchange('key',report,async(_,o)=>Response.json(link.accept(JSON.parse(o.body))));
 const scores=feedbackMap(reply.feedback);assert.equal(scores.size,1);
 assert.equal(feedbackMap([['bad','coding',100]]).size,0);
 db.exec('CREATE TABLE combos(id TEXT PRIMARY KEY,name TEXT UNIQUE,data TEXT,sort_order,created_at,updated_at,context_cache_protection)');
 const models=['provider/model','new/any'].map(model=>({id:model,kind:'model',model}));
 for(const name of ['chat','agent'])db.prepare('INSERT INTO combos VALUES(?,?,?,1,0,0,1)').run(name,name,JSON.stringify({name,strategy:'auto',models}));
 stage(db);init(db);
 const stats=new Map(),now=Date.now();
 for(let j;(j=reserve(db,now));){
   const sample={score:1,ms:100,at:now};
   stats.set(j.target+j.kind,[sample]);finish(db,j,sample,null,now);
 }
 const chosen=ranking(models,stats,'coding',now,scores);
 assert.deepEqual(chosen.models,[models[1],models[0]]);
 assert.equal(ranking(models,stats,'simple',now,scores),null);
});
test('feedback mirrors active aliases, including Chat code and the light Agent pool',()=>{
 const base={model:'catalog/id',channel:'chat',penalty:8};
 const rows=signals([{...base,kind:'coding'},{...base,kind:'coding',channel:'agent',penalty:10},
   {...base,kind:'summary'},{...base,kind:'summary',channel:'agent'},{...base,kind:'coding',channel:'vision',penalty:25}]);
 assert.deepEqual(rows.map(([,k,p])=>[k,p]),[['coding',10],['summary',8],['light',8]]);
});

import {reconcileReceipts,affinity,coverage} from '../lib/model-performance.mjs';
import {routerHeaders} from '../infra/tenant/pilot/host-model.mjs';
import {createHash} from 'node:crypto';
test('SSE without model headers is pending until independently corroborated. Refuse ambiguous, stale or foreign joins.',t=>{
 const db=setup(t);
 const at=Date.now(),route='lord-ir-coding',model='provider/target', roster=[{model},{model:'unrelated'}];
 db.exec('ALTER TABLE ai_ledger ADD COLUMN route;ALTER TABLE ai_ledger ADD COLUMN created;ALTER TABLE relay_timings ADD COLUMN completeMs');
 const tag=affinity('key','tenant',null,'id',route);
 assert.equal(tag,createHash('sha256').update(routerHeaders('key','tenant',null,{jobId:'id',route})['X-Session-Id']).digest('hex'));
 function add(id){
  db.prepare('INSERT INTO ai_ledger VALUES(?,4000,25,NULL,?,?,?)').run(id,id,route,at);
  db.prepare('INSERT INTO relay_timings VALUES(?,NULL,900)').run(id);
  observeModel(db,id,{streamed:true,firstMs:401,completeMs:900},{kind:'coding',channel:'chat',tag});
 }
 add('first');assert.equal(coverage(db).attributed,0);
 const r=[route,model,at,4000,25,400,500,760000,2,850];
 const apply=(records=[],pins=[])=>reconcileReceipts(db,{records,pins},roster,at);
 for(const x of [[r,r],[[route,model,at,3000,25]],[[route,model,at-4000,4000,25]],[['agent',model,at,4000,25]]]){
   apply(x);assert.equal(performanceReport(db).length,0);
 }
 apply([r],[[tag,route,'unrelated',at]]);assert.equal(performanceReport(db).length,0);
 add('second');apply([r]);assert.equal(performanceReport(db).length,0);
 db.exec("UPDATE ai_ledger SET created=0 WHERE work='second'");
 apply([r]);apply([r]);
 const [m]=performanceReport(db);
 assert.equal(m.calls,1);assert.equal(m.firstMs,401);assert.equal(m.cost,.00076);assert.equal(m.fallbacks,2);
 assert.equal(coverage(db).attributed,1);assert.equal(coverage(db).reconciled,1);
});
