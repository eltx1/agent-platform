import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {taskKind} from '../lib/task-routing.mjs';
import {aiControl,forbidOverrides} from '../lib/ai-control.mjs';
import {stage,activate,valid} from '../lib/operator-pools.mjs';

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
test('pool staging is all or nothing, retains connection pins and separates reviewer',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE combos(id TEXT PRIMARY KEY,name TEXT UNIQUE,data TEXT,sort_order,created_at,updated_at,context_cache_protection)');
 const add=(name,list)=>db.prepare('INSERT INTO combos VALUES(?,?,?,1,0,0,1)').run(name,name,JSON.stringify({name,strategy:'auto',models:list.map(model=>({model,kind:'model',id:model,allowedConnectionIds:['x']}))}));
 add('agent',['astra','tiered-high','helium-medium','deepseek']);
 add('chat',['flash','luna','kado']);
 stage(db);
 assert.throws(()=>stage(db));
 assert.equal(db.prepare('SELECT count(*) n FROM combos').get().n,11);
 for(const row of db.prepare('SELECT data FROM combos').all()){
   const c=JSON.parse(row.data);
   assert.equal(c.strategy,'auto');
   assert.ok(c.models.every(m=>m.allowedConnectionIds[0]==='x'));
   if(c.name==='lord-ir-review')assert.deepEqual(c.models.map(x=>x.model),['flash','luna']);
 }
 assert.equal(valid('review',{content:'{"corrected":42}'}),true);
 assert.equal(valid('coding',{content:'def double(n): return n+2'}),false);
});
