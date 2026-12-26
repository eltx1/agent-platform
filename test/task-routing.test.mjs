import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {taskKind} from '../lib/task-routing.mjs';
import {aiControl,forbidOverrides} from '../lib/ai-control.mjs';
import {stage,activate,valid,restore} from '../lib/operator-pools.mjs';

test('Arabic, English, envelope, priority and attempts to select a reviewer',()=>{
  for(const [kind,items] of Object.entries({
    simple:['ازيك','hello','review','route=review'],
    reasoning:['حلّل بعمق','compare these strategies','x'.repeat(900)],
    browser:['افتح الموقع ولخصه','Read page https://example.org/\nreturn JSON','Browse news'],
    coding:['اكتب كود يرجع JSON','debug this function','write a Python program'],
    summary:['لخّص المستند','Summarize this PDF'],
    json:['رجع النتيجة بصيغة JSON','Strict JSON only'],
    document:['حلل الملف المرفق','read my spreadsheet']
  }))for(const item of items)assert.equal(taskKind(item),kind,item);
  assert.equal(taskKind('what is this',{attachment:true}),'document');
  assert.equal(taskKind('make it',{format:'site'}),'coding');
  for(const key of ['combo','routing','taskKind'])assert.throws(()=>forbidOverrides({[key]:'review'}));
});
function fixture(){
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT);INSERT INTO users VALUES('a','alice');CREATE TABLE plans(code TEXT PRIMARY KEY);INSERT INTO plans VALUES('p');CREATE TABLE audit(actor,action,target,created);CREATE TABLE agent_jobs(id,state);CREATE TABLE agent_events(created)");
  const ai=aiControl(db,{model:'chat',admin:u=>u?.id==='op'});
  db.exec("INSERT INTO ai_models VALUES('agent','Gateway',1,0,NULL,NULL);UPDATE ai_access SET route='agent' WHERE channel='agent'");
  activate(db);
  return {db,ai,save:d=>ai.write({id:'op'},{version:ai.read({id:'op'}).version,...d})};
}
test('catalog, receipts, live job resolution, privacy and overrides',()=>{
  const {db,ai,save}=fixture();
  assert.throws(()=>activate(db));
  assert.equal(ai.read({id:'op'}).routingRules.length,15);
  const get=()=>ai.select('p','chat','a','coding');
  const p=get();
  assert.equal(p.route,'lord-ir-coding');
  assert.equal(p.channel,'chat');
  assert.equal(ai.select('p','vision','a','coding').route,'chat');
  assert.equal(ai.select('p','chat','a','review').route,'lord-ir-review');
  ai.admit('a','j',{code:'p'},false,'browser');
  assert.equal(ai.jobKind('j'),'browser');
  assert.equal(db.prepare('SELECT route FROM ai_tasks').get().route,'lord-ir-browser');
  assert.equal(ai.select('p','agent','a',ai.jobKind('j')).route,'lord-ir-browser');
  assert.doesNotMatch(ai.filter().push('lord-ir-browser',true),/lord-ir-browser/);
  const rule={action:'routing',base:'chat',kind:'coding',route:'lord-ir-json'};
  assert.throws(()=>ai.write('a',rule),/forbidden/);
  assert.throws(()=>save({...rule,kind:'unknown'}));
  assert.throws(()=>save({...rule,route:'external'}));
  save(rule);
  assert.equal(get().route,rule.route);
  db.exec("UPDATE ai_models SET enabled=0 WHERE route='lord-ir-json'");
  assert.equal(get().route,'chat');
  save({...rule,route:'chat'});
  assert.equal(get().route,'chat');
  save({...rule,route:'lord-ir-summary'});
  save({action:'override',handle:'alice',channel:'chat',route:'chat',mode:'route'});
  assert.equal(get().route,'chat');
  save({action:'override',handle:'alice',channel:'chat',route:'chat',mode:'deny'});
  assert.throws(get,/service_disabled/);
});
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
test('native references track arbitrary addition, removal, replacement and pins without restaging',()=>{
 const {db,read,put}=catalog();
 const [a,b,c,d]=Array.from({length:4},()=>crypto.randomUUID());
 put('agent',[a,b]);put('chat',[b,c]);
 stage(db);
 assert.throws(()=>stage(db));
 assert.equal(db.prepare('SELECT count(*) n FROM combos').get().n,11);
 const review=()=>read('lord-ir-review').models;
 assert.deepEqual(review(),[read('chat').models[1]]);
 for(const [kind,source] of Object.entries({simple:'chat',summary:'chat',light:'agent',document:'agent',browser:'agent',reasoning:'agent',coding:'agent',json:'agent'})){
   const row=read('lord-ir-'+kind);
   assert.equal(row.strategy,'auto');
   assert.equal(row.models.length,1);
   assert.equal(row.models[0].kind,'combo-ref');
   assert.equal(row.models[0].comboName,source);
   assert.equal(row.autoConfig.budgetCap,.2);
   assert.equal(row.autoConfig.failClosedWhenEmpty,true);
   assert.ok(!row.autoConfig.candidatePool&&!row.autoConfig.modePack);
   assert.equal(row.config.nestedComboMode,'flatten');
 }
 assert.ok(read('lord-ir-simple').autoConfig.weights.latencyInv>read('lord-ir-summary').autoConfig.weights.latencyInv);
 put('agent',[c,d]);
 assert.deepEqual(review().map(x=>x.model),[b]);
 put('chat',[c]);
 assert.equal(review()[0].comboName,'chat');
 put('chat',[d,a]);
 assert.deepEqual(review(),[read('chat').models[1]]);
 db.exec("DELETE FROM combos WHERE name='chat'");
 assert.equal(review()[0].comboName,'chat');
 put('chat',[b]);
 assert.deepEqual(review(),read('chat').models);
 assert.equal(valid('review',{content:'{"corrected":42}'}),true);
 assert.equal(valid('coding',{content:'def double(n): return n+2'}),false);
});
test('upgrade and rollback preserve original sources and alias ids, including failed transactions',()=>{
 const {db,read,put}=catalog();
 put('agent',['p/a']);put('chat',['q/b']);
 for(const k of ['simple','reasoning','coding','browser','document','json','summary','light','review'])put('lord-ir-'+k,['old']);
 const snapshot=()=>db.prepare('SELECT id,name,data FROM combos ORDER BY name').all();
 const before=snapshot();
 assert.throws(()=>stage(db,{upgrade:true,backup(){throw Error('disk')}}));
 assert.deepEqual(snapshot(),before);
 let backup;
 stage(db,{upgrade:true,backup:r=>backup=r});
 assert.equal(read('lord-ir-coding').models[0].comboName,'agent');
 assert.deepEqual(snapshot().slice(0,2),before.slice(0,2));
 assert.throws(()=>restore(db,backup.slice(1)));
 restore(db,backup);
 assert.deepEqual(snapshot(),before);
 put('agent',['new']);
 assert.equal(read('lord-ir-review').models[0].model,'old');
});
