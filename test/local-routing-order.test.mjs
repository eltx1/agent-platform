import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {stage} from '../lib/operator-pools.mjs';
import {qualificationRequest,applyRouteOrder,routeOrder,init,labReport,connectionInventory,applyComboChange,labAttempt,labLimits,exchange,syncLab,reserveLab,finishLab} from '../lib/model-evals.mjs';
import {priceSchema} from '../lib/price-evidence.mjs';
import {historicalSchema} from '../lib/historical-estimates.mjs';
import {evaluationLink} from '../lib/evaluation-link.mjs';
const {requested,existing,candidate}=routeOrder;
function setup(t){
 let when=requested-10000;
 t.mock.method(Date,'now',()=>when);
 const db=new DatabaseSync(':memory:'),web=new DatabaseSync(':memory:');
 t.after(()=>{db.close();web.close()});
 db.exec(`PRAGMA recursive_triggers=ON; PRAGMA trusted_schema=OFF;
 CREATE TABLE combos(id TEXT PRIMARY KEY,name TEXT UNIQUE,data TEXT,sort_order,created_at,updated_at,context_cache_protection);
 CREATE TABLE provider_connections(id TEXT PRIMARY KEY,provider TEXT,name TEXT,is_active INTEGER,provider_specific_data TEXT);
 CREATE TABLE key_value(namespace,key,value);
 INSERT INTO key_value VALUES('feature_flags','OMNIROUTE_EMERGENCY_FALLBACK','false');
 INSERT INTO provider_connections VALUES ('pin1','openai','API',1,NULL),('pin2','local','eligible',1,NULL),
 ('pin3','cloudflare-ai','Lord Free',1,'{"accountId":"private-fixture-name","plan":"Workers Free"}');`);
 const put=(name,models)=>db.prepare('INSERT OR REPLACE INTO combos VALUES(?,?,?,1,0,0,1)').run(name,name,JSON.stringify({name,strategy:'auto',models}));
 const read=name=>JSON.parse(db.prepare('SELECT data FROM combos WHERE name=?').get(name).data);
 const step=(model,connectionId)=>({kind:'model',model,connectionId,allowedConnectionIds:[connectionId],id:crypto.randomUUID(),weight:1});
 put('chat',[step(existing,'pin1'),step('local/extra','pin2')]);put('agent',[step('local/core','pin2')]);
 stage(db);init(db);labReport(db,when);when=requested+1100;
 web.exec('CREATE TABLE audit(actor,action,target,created)');
 priceSchema(web);historicalSchema(web);
 const api=evaluationLink(web,'demo');
 async function pulse(){
  when+=1000;
  const report={chat:2,agent:1,remaining:0,connected:3,removedChat:0,removedAgent:0,removedAccounts:0,orderVersion:1,lab:labReport(db),targets:connectionInventory(db)};
  const signed=await exchange('demo',report,async(_,o)=>Response.json(api.accept(JSON.parse(o.body))));
  assert.equal(signed.orderVersion,1);
  syncLab(db,signed.lab,when,false,new Set(signed.protected),signed.rules,signed.permits);
  applyRouteOrder(db,new Set(signed.protected),when);
  return signed;
 }
 const status=()=>labReport(db).rollout;
 return {db,web,read,pulse,api,status,put,advance:ms=>{when+=ms}};
}
test('one signed local rollout clones only the named Chat step and respects a later pause',async t=>{
 const {db,read,status,pulse}=setup(t);
 const before=read('chat');
 await pulse();
 const a=read('agent').models;
 assert.equal(a.length,2);
 assert.deepEqual({...a[1],id:before.models[0].id},before.models[0]);
 assert.notEqual(a[1].id,before.models[0].id);
 assert.deepEqual(read('chat'),before);assert.ok(status().agent&&status().chat);
 const report=labReport(db);
 const row=report.candidates.find(r=>r.model===existing);
 assert.equal(applyComboChange(db,{id:crypto.randomUUID(),action:'suspend',token:report.token,target:row.target,until:Date.now()+50000}),'changed');
 await pulse();
 assert.equal(status().agent,false);assert.equal(status().chat,false);
});
test('approval gates, paused models, disabled and ambiguous connections are not overridden',t=>{
 const {db,read,put,status}=setup(t);
 put('lord-lab',[]);db.exec("UPDATE lord_lab_policy SET armed=1; INSERT INTO provider_connections VALUES ('another','cloudflare-ai','Other',1,NULL)");
 applyRouteOrder(db,new Set());
 assert.equal(status().primary,'gated');assert.equal(status().secondary,'ambiguous');
 assert.equal(read('agent').models.length,1);
});
for(const [why,sql] of [
 ['disabled',"UPDATE provider_connections SET is_active=0 WHERE id='pin3'"],
 ['unverified',"UPDATE provider_connections SET name='Lord Paid' WHERE id='pin3'"],
 ['unverified',`UPDATE provider_connections SET name='Lord Free',provider_specific_data='{"accountId":"private-fixture-name"}' WHERE id='pin3'`],
 ['missing',"DELETE FROM provider_connections WHERE id='pin3'"],
 ['direct-fallback',"UPDATE key_value SET value='true'"],
 ['unverified',"UPDATE provider_connections SET name='generic' WHERE id='pin3'"],
 ['unverified',`UPDATE provider_connections SET provider_specific_data='{"plan":"paid","accountId":"private-fixture-name"}' WHERE id='pin3'`],
 ['rate',`INSERT INTO key_value VALUES('pricing','cf','{"@cf/qwen/qwen3.8-27b":{"input":2,"output":3,"cached":1}}')`]
])test('unavailable secondary leaves the primary usable and sends no probe: '+why,t=>{
 const {db,status}=setup(t);db.exec(sql);applyRouteOrder(db,new Set());
 assert.equal(status().secondary,why);assert.equal(status().agent,true);
 assert.equal(reserveLab(db),undefined);
});
test('a qualified generation enters only the channels it passed and never creates a billing tariff',async t=>{
 const {db,web,api,read,status,pulse}=setup(t);
 await pulse();assert.equal(status().secondary,'queued');
 const {permits}=await pulse();assert.equal(permits.length,1);
 assert.equal(status().secondary,'testing');assert.equal(api.status().lab.rollout.agent,true);
 assert.equal(JSON.stringify(api.status()).includes('private-fixture-name'),false);
 assert.equal(JSON.stringify(api.status()).includes('pin3'),false);
 for(let i=0;i<Object.keys(labLimits).length*2;i++){
  const job=reserveLab(db);assert.ok(job);
  assert.equal(job.m.model,candidate);
  assert.equal(finishLab(db,job,{kind:job.kind,round:job.round,score:job.kind==='tools'?0:1,ms:20,input:100,output:4,calls:1,metered:1,nanoUSD:0,priced:0}),true);
  applyRouteOrder(db,new Set());
 }
 assert.equal(status().secondary,'partial');assert.equal(status().secondaryChat,true);assert.equal(status().secondaryAgent,false);
 assert.equal(read('chat').models.at(-1).connectionId,'pin3');
 assert.equal(db.prepare("SELECT count(*) n FROM lord_eval_ok").get().n,0);
 assert.equal(web.prepare('SELECT count(*) n FROM ai_tariffs').get().n,0);
 await pulse();assert.equal(read('chat').models.length,3);
});
test('signed approval cannot be replayed against rotated credentials or a protected pool',async t=>{
 const {db,web,pulse,status}=setup(t);
 await pulse();web.exec("CREATE TABLE free_routes(route TEXT);INSERT INTO free_routes VALUES('"+candidate+"')");
 assert.equal((await pulse()).permits.length,0);
 assert.equal(status().secondary,'blocked');assert.equal(reserveLab(db),undefined);
});
test('actual selected provider alias and selected-connection header must match for Workers',async()=>{
 const m={model:candidate,providerId:'cloudflare-ai',connectionId:'x'};
 const request=selected=>async()=>Response.json({model:candidate.slice(3),choices:[{message:{content:'مريم'}}]},
  {headers:{'X-OmniRoute-Provider':'cf',...(selected?{'X-OmniRoute-Selected-Connection-Id':selected}:{})}});
 assert.equal((await labAttempt(m,'arabic',1,request('x'))).score,1);
 assert.equal((await labAttempt(m,'arabic',1,request('y'))).error,'unverified');
 assert.equal((await labAttempt(m,'arabic',1,request())).error,'unverified');
});

test('a single unpinned primary is constrained to the current account even if a second is added later',async t=>{
 const {db,put,read,pulse,status}=setup(t);
 put('chat',[{kind:'model',id:crypto.randomUUID(),model:existing}]);
 await pulse();
 db.exec("INSERT INTO provider_connections VALUES ('new','openai','new',1,NULL)");
 assert.equal(read('agent').models.at(-1).connectionId,'pin1');
 assert.deepEqual(read('agent').models.at(-1).allowedConnectionIds,['pin1']);
 assert.equal(status().agent,true);
});
test('an armed lab starts only the requested qualification and retries a previously busy scan',async t=>{
 const {db,web,put,pulse,status}=setup(t);
 put('lord-lab',[]);web.exec("INSERT OR REPLACE INTO benchmark_prefs VALUES(1,1)");
 web.exec("INSERT OR REPLACE INTO historical_rescan VALUES(1,'2026-12',"+Date.now()+",1,2,1,100,"+(Date.now()+9000)+",0,0,0,0,'running')");
 await pulse();assert.equal(web.prepare("SELECT scan FROM release_check_order").get().scan,0);
 web.exec("DELETE FROM historical_rescan");
 await pulse();
 assert.equal(status().secondary,'testing');
 assert.equal(db.prepare("SELECT count(*) n FROM lord_lab").get().n,1);
 assert.equal(web.prepare("SELECT scan FROM release_check_order").get().scan,1);
});

test('an unavailable endpoint consumes no further probes after the first definitive failure',async t=>{
 const {db,pulse,status}=setup(t);
 await pulse();await pulse();
 const trial=reserveLab(db);
 assert.equal(finishLab(db,trial,{kind:trial.kind,round:trial.round,score:null,error:'not-provisioned',calls:1}),true);
 applyRouteOrder(db,new Set());
 assert.equal(status().secondary,'blocked');
 assert.equal(reserveLab(db),undefined);
 assert.equal(db.prepare("SELECT count(*) n FROM lord_eval_ok").get().n,0);
});

test('a custom endpoint with the same public prefix cannot obtain the credited primary assignment',async t=>{
 const {db,pulse,status}=setup(t);
 db.exec(`UPDATE provider_connections SET provider_specific_data='{"baseUrl":"https://elsewhere.invalid"}' WHERE id='pin1'`);
 await pulse();assert.equal(status().primary,'unverified');assert.equal(status().agent,false);
});

test('a previously blocked combo extension is checked only once and keeps direct-call safeguards unchanged',async t=>{
 const {db,pulse,status,put,read}=setup(t);
 db.exec(`UPDATE key_value SET value='true';
   INSERT INTO lord_route_order(revision,primaryStatus,secondary,created) VALUES(1,'blocked','ambiguous',1)`);
 await pulse();
 assert.equal(status().primary,'added');assert.equal(status().agent,true);
 assert.equal(db.prepare("SELECT value FROM key_value WHERE namespace='feature_flags'").get().value,'true');
 assert.equal(db.prepare('SELECT count(*) n FROM lord_order_review').get().n,1);
 put('agent',[read('agent').models[0]]);
 await pulse();assert.equal(status().agent,false);
});
test('a nonempty global combo fallback still blocks the primary extension',async t=>{
 const {db,status,pulse}=setup(t);
 db.exec(`INSERT INTO key_value VALUES('settings','globalFallbackModel','"other/paid"')`);
 await pulse();assert.equal(status().primary,'combo-fallback');assert.equal(status().agent,false);
});
test('router emergency transition strings are not valid successful trials',async()=>{
 const r=await labAttempt({model:existing},'arabic',1,async()=>Response.json({
   model:existing,choices:[{message:{content:'مريم'}}]
 },{headers:{'X-OmniRoute-Emergency-Fallback':'from=one; to=another'}}));
 assert.equal(r.error,'unverified');
});

function existingChatCheck(t,explicit=true){
 const env=setup(t),{db,put,read}=env;
 const cf={kind:'model',model:candidate,providerId:'cloudflare-ai',connectionId:'pin3',allowedConnectionIds:['pin3'],weight:0,id:crypto.randomUUID()};
 put('chat',[...read('chat').models,cf]);
 db.exec(`UPDATE key_value SET value='true';
   ALTER TABLE provider_connections ADD COLUMN created_at TEXT;
   UPDATE provider_connections SET created_at='2026-12-23T02:10:00.000Z' WHERE id='pin3';
   INSERT INTO provider_connections VALUES ('archived','cloudflare-ai','old',0,'{"accountId":"11111111111111111111111111111111"}','2026-12-07T15:00:00Z');
   INSERT INTO lord_route_order(revision,primaryStatus,secondary,created) VALUES(1,'blocked','ambiguous',1)`);
 if(!explicit){
   db.exec(`UPDATE provider_connections SET name='Lord AI Workers Free',provider_specific_data='{"accountId":"abcdef1234567890abcdef1234567890"}' WHERE id='pin3'`);
   labReport(db);db.prepare('UPDATE lord_binding SET since=? WHERE id=?').run(requested-5000,'pin3');
 }
 return env;
}

test('the signed review can qualify the existing Chat pin without changing global failover or selecting a retired account',async t=>{
 const {db,read,pulse,status}=existingChatCheck(t,false);
 const previous=read('chat');
 await pulse();
 assert.equal(status().primary,'added');assert.equal(status().secondary,'queued');
 const reply=await pulse();assert.equal(reply.permits.length,1);
 assert.equal(status().secondary,'testing');
 const isolated=db.prepare('SELECT * FROM lord_test_pool').get();
 const combo=read(isolated.name);
 assert.equal(combo.strategy,'priority');assert.equal(combo.models.length,1);
 assert.deepEqual(combo.models[0].allowedConnectionIds,['pin3']);
 for(let i=0;i<2*Object.keys(labLimits).length;i++){
   const job=reserveLab(db);assert.ok(job);
   const opts=qualificationRequest(db,job,{headers:{'X-OmniRoute-Connection':'pin3'},body:JSON.stringify({model:candidate,messages:[]})});
   assert.equal(JSON.parse(opts.body).model,isolated.name);
   assert.equal(opts.headers['X-Route-Model'],isolated.name);
   finishLab(db,job,{kind:job.kind,round:job.round,score:1,ms:20,input:30,output:1,calls:1,priced:0,nanoUSD:0,metered:1});
   applyRouteOrder(db,new Set());
 }
 assert.equal(status().secondary,'passed');
 assert.equal(status().secondaryAgent,true);
 assert.deepEqual(read('chat'),previous);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_test_pool').get().n,0);
 assert.equal(db.prepare('SELECT count(*) n FROM combos WHERE name=?').get(isolated.name).n,0);
 assert.equal(db.prepare("SELECT value FROM key_value WHERE namespace='feature_flags'").get().value,'true');
});

test('a changed test combo can neither be used nor deleted by cleanup',async t=>{
 const {db,put,pulse}=existingChatCheck(t);
 await pulse();await pulse();
 const job=reserveLab(db),{name}=db.prepare("SELECT name FROM lord_test_pool").get();
 put(name,[]);
 assert.throws(()=>qualificationRequest(db,job,{headers:{'X-OmniRoute-Connection':'pin3'},body:JSON.stringify({model:candidate})}));
 applyRouteOrder(db,new Set());
 assert.equal(db.prepare("SELECT count(*) n FROM combos WHERE name=?").get(name).n,1);
});

test('a second active native account never enters an isolated test',async t=>{
 const {db,pulse,status}=existingChatCheck(t);
 db.exec("UPDATE provider_connections SET is_active=1 WHERE id='archived'");
 await pulse();
 assert.equal(status().secondary,'ambiguous');assert.equal(reserveLab(db),undefined);
});
test('the same Cloudflare account behind both keys is not the attested separate installation',async t=>{
 const {db,pulse,status}=existingChatCheck(t,false);
 db.exec(`UPDATE provider_connections SET provider_specific_data='{"accountId":"abcdef1234567890abcdef1234567890"}' WHERE id='archived'`);
 await pulse();assert.equal(status().secondary,'free-unverified');assert.equal(reserveLab(db),undefined);
});

test('the prior qualification survives removal of an isolated candidate without exposing content or repeating a call',async t=>{
 const {db,api,pulse,status}=setup(t);
 await pulse();await pulse();
 for(let i=0;i<2*Object.keys(labLimits).length;i++){
   const job=reserveLab(db);
   const gap=job.kind==='reasoning'&&job.round===2;
   finishLab(db,job,{kind:job.kind,round:job.round,score:gap?null:1,ms:20,input:30,output:1,calls:1,priced:0,nanoUSD:0,metered:1,
     ...(gap?{error:'timeout',details:'not part of the release summary'}:{})});
   applyRouteOrder(db,new Set());
 }
 await pulse();
 const r=api.status().lab.rollout;
 assert.equal(r.secondary,'failed');assert.equal(r.passed,23);assert.equal(r.graded,23);
 assert.deepEqual(r.issues,[{kind:'reasoning',round:2,reason:'timeout'}]);
 assert.equal(JSON.stringify(r).includes('details'),false);
 assert.equal(reserveLab(db),undefined);
 assert.equal(status().secondaryAgent,false);
});

async function missingEvidence(t,{kind='reasoning',error='http-503',score=null}={}){
 const env=existingChatCheck(t,false),{db,pulse,status}=env;
 await pulse();await pulse();
 for(let i=0;i<2*Object.keys(labLimits).length;i++){
   const job=reserveLab(db);
   const gap=job.kind===kind&&job.round===2;
   const value={kind:job.kind,round:job.round,score:gap?score:1,ms:20,input:30,output:1,calls:1,priced:0,nanoUSD:0,metered:1};
   if(gap&&error)value.error=error;
   finishLab(db,job,value);applyRouteOrder(db,new Set());
 }
 return env;
}
test('re-measure a single missing read-only HTTP outcome without superseding the original run or extending grants',async t=>{
 const {db,pulse,read,status}=await missingEvidence(t);
 const original=db.prepare('SELECT * FROM lord_lab').get();
 const until=db.prepare('SELECT until FROM lord_lab_grant').get().until;
 assert.equal(status().secondary,'failed');
 const chat=read('chat');
 await pulse();
 assert.equal(status().recheck.state,'pending');
 assert.equal(reserveLab(db),undefined);
 await pulse();
 const job=reserveLab(db);
 assert.equal(job.kind,'reasoning');assert.equal(job.round,2);assert.equal(job.slots.length,1);
 assert.equal(reserveLab(db),undefined);
 assert.equal(finishLab(db,job,{kind:job.kind,round:job.round,score:1,calls:1,ms:2,metered:1,priced:0,nanoUSD:0,input:4,output:1}),true);
 applyRouteOrder(db,new Set());
 assert.equal(status().secondary,'passed');assert.equal(status().secondaryAgent,true);
 assert.equal(status().passed,24);assert.equal(status().graded,24);
 assert.equal(status().recheck.originalPassed,23);assert.equal(status().recheck.state,'completed');
 assert.deepEqual(read('chat'),chat);
 assert.equal(read('agent').models.filter(m=>m.model===candidate).length,1);
 assert.deepEqual(db.prepare('SELECT * FROM lord_lab WHERE id=?').get(original.id),original);
 assert.equal(db.prepare('SELECT until FROM lord_lab_grant').get().until,until);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_budget').get().n,25);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_test_pool').get().n,0);
 await pulse();assert.equal(reserveLab(db),undefined);
});
for(const [name,opts] of [
 ['bad score',{error:null,score:0}],['tool turn',{kind:'delegate'}],['unknown delivery',{error:'transport'}],
 ['timeout',{error:'timeout'}],['unexpected status',{error:'http-501'}]
])test('no supplemental request for '+name,async t=>{
 const {db,pulse,status}=await missingEvidence(t,opts);await pulse();await pulse();
 assert.equal(status().recheck,undefined);assert.equal(reserveLab(db),undefined);
 assert.equal(db.prepare("SELECT count(*) n FROM lord_test_pool").get().n,0);
});
test('a second HTTP failure remains visible and cannot re-arm the request',async t=>{
 const {db,pulse,status}=await missingEvidence(t);
 await pulse();await pulse();
 const job=reserveLab(db);
 finishLab(db,job,{kind:job.kind,round:job.round,score:null,error:'http-502',calls:1,ms:2,metered:0,priced:0,nanoUSD:0,input:0,output:0});
 applyRouteOrder(db,new Set());
 assert.equal(status().secondary,'failed');assert.equal(status().recheck.reason,'http-503');
 assert.equal(status().issues[0].reason,'http-502');
 for(let i=0;i<3;i++)await pulse();
 assert.equal(status().secondaryAgent,false);assert.equal(reserveLab(db),undefined);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_lab').get().n,2);
});
test('a changed account or missing permit cannot pick up the original evidence',async t=>{
 const {db,pulse,status}=await missingEvidence(t);
 db.exec("UPDATE provider_connections SET is_active=0 WHERE id='pin3'");
 await pulse();await pulse();
 assert.equal(status().recheck,undefined);assert.equal(reserveLab(db),undefined);
 assert.equal(status().secondaryAgent,false);
});
test('a lost supplemental lease records a stop and never dispatches another request',async t=>{
 const {db,pulse,status}=await missingEvidence(t);
 await pulse();await pulse();
 const job=reserveLab(db);assert.ok(job);
 db.prepare('UPDATE lord_lab SET lease=? WHERE id=?').run(Date.now()-1,job.id);
 assert.equal(reserveLab(db),undefined);applyRouteOrder(db,new Set());
 await pulse();assert.equal(status().recheck.state,'stopped');
 assert.equal(status().secondaryAgent,false);assert.equal(reserveLab(db),undefined);
});

async function repeatedReasoningFailure(t,first='http-502',last='http-502',wait=9*3600000){
 const s=await missingEvidence(t,{error:first});
 const {db,pulse,advance}=s;
 await pulse();await pulse();
 const job=reserveLab(db);
 assert.equal(job.kind,'reasoning');assert.equal(job.round,2);
 finishLab(db,job,{kind:job.kind,round:job.round,score:null,error:last,calls:1,ms:2,metered:0,priced:0,nanoUSD:0,input:0,output:0});
 applyRouteOrder(db,new Set());
 assert.equal(s.status().secondary,'failed');
 assert.equal(s.status().recheck.state,'completed');
 advance(wait);
 return s;
}
test('a fresh signed requalification after both 502s remeasures every trial and adds only the verified Agent binding once',async t=>{
 const {db,web,pulse,status,read,advance,api,put}=await repeatedReasoningFailure(t);
 const original=db.prepare('SELECT * FROM lord_lab ORDER BY rowid').all();
 const oldChat=read('chat'),agent=read('agent');
 assert.equal(original.length,2);
 const before=db.prepare('SELECT count(*) n FROM lord_budget').get().n;
 await pulse();
 assert.equal(status().secondary,'queued');assert.equal(status().trials,0);
 assert.equal(status().recheck,undefined);assert.equal(reserveLab(db),undefined);
 const r=await pulse();
 assert.equal(r.permits.length,1);
 assert.equal(status().secondary,'testing');
 const requalification=db.prepare('SELECT * FROM lord_lab_requalification').get();
 const isolated=db.prepare('SELECT * FROM lord_test_pool').get();
 assert.equal(requalification.previous,original[1].id);
 for(let i=0;i<2*Object.keys(labLimits).length;i++){
   if(i%5===4){advance(98000);init(db);await pulse()}
   const job=reserveLab(db);
   assert.ok(job);assert.equal(job.id,requalification.run);
   assert.equal(job.round,Math.floor(i/Object.keys(labLimits).length)+1);
   assert.equal(job.kind,Object.keys(labLimits)[i%Object.keys(labLimits).length]);
   assert.equal(status().secondaryAgent,false);
   let trial={kind:job.kind,round:job.round,score:1,ms:5,input:10,output:2,calls:labLimits[job.kind],
     metered:labLimits[job.kind],priced:0,nanoUSD:0};
   if(job.kind==='reasoning'){
     let seen;
     trial=await labAttempt(job.m,job.kind,job.round,async(url,opts)=>{
       seen=qualificationRequest(db,job,opts);
       return Response.json({model:candidate,choices:[{message:{content:job.round===1?'714':'840'}}],
          usage:{prompt_tokens:10,completion_tokens:3}},
          {headers:{'X-OmniRoute-Provider':'cf','X-OmniRoute-Selected-Connection-Id':'pin3'}});
     });
     assert.equal(seen.headers['X-Route-Model'],isolated.name);
     assert.equal(seen.headers.Connection,'close');assert.equal(seen.headers['X-OmniRoute-Connection'],'pin3');
     const body=JSON.parse(seen.body);
     assert.equal(body.model,isolated.name);assert.equal(body.max_tokens,1536);
     assert.match(body.messages[0].content,/Exactly 2 artists/);assert.equal(trial.score,1);
   }
   assert.equal(finishLab(db,job,trial),true);
   applyRouteOrder(db,new Set());
 }
 await pulse();
 assert.equal(api.status().lab.rollout.secondary,'passed');
 assert.equal(status().secondaryAgent,true);assert.equal(status().passed,24);assert.equal(status().trials,24);
 assert.equal(status().recheck,undefined);
 assert.deepEqual(db.prepare('SELECT * FROM lord_lab ORDER BY rowid LIMIT 2').all(),original);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_budget').get().n,before+2*Object.values(labLimits).reduce((a,b)=>a+b));
 assert.equal(web.prepare('SELECT count(*) n FROM ai_tariffs').get().n,0);
 assert.deepEqual(read('chat'),oldChat);
 assert.deepEqual(read('agent').models.slice(0,-1),agent.models);
 assert.deepEqual(read('agent').models.at(-1).allowedConnectionIds,['pin3']);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_test_pool').get().n,0);
 put('agent',agent.models);
 init(db);await pulse();
 assert.equal(status().secondaryAgent,false);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_lab').get().n,3);
 assert.equal(reserveLab(db),undefined);
});
test('a failed fresh run cannot request a second follow-up or reuse the first grade',async t=>{
 const {db,pulse,status}=await repeatedReasoningFailure(t);
 await pulse();await pulse();
 for(let i=0;i<2*Object.keys(labLimits).length;i++){
   const job=reserveLab(db);
   const gap=job.kind==='reasoning'&&job.round===2;
   finishLab(db,job,{kind:job.kind,round:job.round,score:gap?null:1,ms:2,calls:1,metered:1,priced:0,nanoUSD:0,input:4,output:1,
     ...(gap?{error:'http-502'}:{})});
   applyRouteOrder(db,new Set());
 }
 for(let i=0;i<3;i++){init(db);await pulse()}
 assert.equal(status().secondary,'failed');assert.equal(status().secondaryAgent,false);
 assert.equal(status().passed,23);assert.equal(status().recheck,undefined);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_lab').get().n,3);assert.equal(reserveLab(db),undefined);
});
test('a different initial transient cannot trigger the separately requested full test',async t=>{
 const {db,pulse,status}=await repeatedReasoningFailure(t,'http-503');
 await pulse();await pulse();
 assert.equal(status().secondary,'failed');
 assert.equal(db.prepare('SELECT count(*) n FROM lord_lab_requalification').get().n,0);
 assert.equal(reserveLab(db),undefined);
});
test('the fresh trial waits for rolling allowance and never dispatches after withdrawal of Chat',async t=>{
 const {db,pulse,read,put,status}=await repeatedReasoningFailure(t);
 await pulse();
 const fill=db.prepare('INSERT INTO lord_budget(at) VALUES(?)');
 for(let i=0;i<400;i++)fill.run(Date.now());
 await pulse();assert.equal(status().secondary,'budget');assert.equal(reserveLab(db),undefined);
 db.exec('DELETE FROM lord_budget');
 await pulse();await pulse();
 const job=reserveLab(db);
 assert.equal(job.kind,'arabic');
 put('chat',read('chat').models.filter(m=>m.model!==candidate));
 assert.throws(()=>qualificationRequest(db,job,{headers:{'X-OmniRoute-Connection':'pin3'},body:JSON.stringify({model:candidate})}));
 await pulse();
 assert.equal(status().secondary,'blocked');assert.equal(status().secondaryChat,false);assert.equal(status().secondaryAgent,false);
 assert.equal(reserveLab(db),undefined);
});

const currentGrant=db=>db.prepare('SELECT * FROM lord_lab_grant WHERE target=(SELECT target FROM lord_route_order WHERE revision=?)')
  .get(routeOrder.revision);
const invoiceMiss=job=>({kind:job.kind,round:job.round,score:job.kind==='invoice'&&job.round===2?0:1,
  ms:5,input:10,output:2,calls:labLimits[job.kind],metered:labLimits[job.kind],priced:0,nanoUSD:0});
test('a 95% aggregate cannot open the Agent gate after an ordered 50% invoice result',async t=>{
 const {db,pulse,status,read,put}=await repeatedReasoningFailure(t);
 const chat=read('chat'),agent=read('agent');
 await pulse();await pulse();
 for(let i=0;i<2*Object.keys(labLimits).length;i++){
   const job=reserveLab(db);
   assert.equal(finishLab(db,job,invoiceMiss(job)),true);
   // The write and the ordered decision happen in separate transactions.
   if(i===23)assert.equal(currentGrant(db).agent,0);
   applyRouteOrder(db,new Set());
 }
 assert.equal(status().secondary,'partial');
 assert.deepEqual(status().issues,[{kind:'invoice',round:2,reason:'answer'}]);
 assert.equal(status().graded,24);assert.equal(status().passed,23);
 const row=labReport(db).candidates.find(r=>r.model===candidate);
 assert.equal(row.run.agent,95);assert.equal(row.run.agentOk,true);
 assert.equal(row.run.byKind.invoice[0],50);
 assert.equal(row.permit.chat,1);assert.equal(row.permit.agent,0);
 const issued=currentGrant(db);
 db.prepare('UPDATE lord_lab_grant SET agent=1 WHERE target=?').run(issued.target);
 init(db);
 assert.deepEqual(currentGrant(db),issued);
 assert.deepEqual(read('chat'),chat);assert.deepEqual(read('agent'),agent);
 put('lord-lab',[]);db.exec('UPDATE lord_lab_policy SET armed=1');
 assert.throws(()=>put('agent',[...agent.models,chat.models.find(m=>m.model===candidate)]),/approval required/);
 assert.deepEqual(read('agent'),agent);
 assert.equal(reserveLab(db),undefined);
});

test('tighten only the Agent bit of an already-issued partial grant, without mutating evidence, membership or expiry',async t=>{
 const {db,status,advance}=await missingEvidence(t,{kind:'invoice',error:null,score:0});
 assert.equal(status().secondary,'partial');
 const expected=currentGrant(db);
 assert.equal(expected.agent,0);assert.equal(expected.chat,1);
 db.exec('UPDATE lord_lab_grant SET agent=1');
 const snapshot=()=>['lord_lab','lord_route_order','lord_budget','lord_binding','combos'].map(name=>
   db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all());
 const before=snapshot();
 advance(25*3600000); // Expired deployment orders cannot issue more calls.
 init(db);init(db);
 assert.deepEqual(currentGrant(db),expected);
 assert.deepEqual(snapshot(),before);
 assert.equal(status().secondaryAgent,false);assert.equal(status().secondaryChat,true);
});

for(const [reason,change] of [
 ['expiry changed',"UPDATE lord_lab_grant SET until=until+1"],
 ['different signature',"UPDATE lord_lab_grant SET signature='[]'"],
 ['rotated generation',"UPDATE lord_binding SET epoch='updated' WHERE id='pin3'"],
 ['incomplete record',"UPDATE lord_lab SET trials='[]'"],
 ['wrong order step',"UPDATE lord_route_order SET step=json_set(step,'$.connectionId','another')"],
 ['newer test queued',`INSERT INTO lord_lab(id,target,suite,rounds,state,started,updated)
    SELECT 'manual',target,suite,rounds,'queued',started+1,updated FROM lord_lab`]
])test('do not infer ownership of an old Agent grant when '+reason,async t=>{
 const {db}=await missingEvidence(t,{kind:'invoice',error:null,score:0});
 db.exec('UPDATE lord_lab_grant SET agent=1; '+change);
 const before=currentGrant(db);assert.equal(before.agent,1);
 init(db);
 assert.deepEqual(currentGrant(db),before);
});

test('a later ordinary test of the same pin retains the ordinary policy and cannot be rewritten by the older order',async t=>{
 const {db,advance,status}=await missingEvidence(t,{kind:'invoice',error:null,score:0});
 const first=currentGrant(db),id=crypto.randomUUID();
 assert.equal(first.agent,0);
 db.exec("UPDATE key_value SET value='false' WHERE key='OMNIROUTE_EMERGENCY_FALLBACK'");
 advance(5000);
 const target=first.target;
 syncLab(db,[{id,target,action:'start',rounds:2}],Date.now(),false,new Set(),undefined,[{target,until:Date.now()+90000}]);
 for(let i=0;i<2*Object.keys(labLimits).length;i++){
   const job=reserveLab(db);assert.equal(job.id,id);
   assert.equal(finishLab(db,job,invoiceMiss(job)),true);
 }
 const ordinary=currentGrant(db);
 assert.equal(ordinary.agent,1);assert.equal(ordinary.chat,1);
 init(db);
 assert.deepEqual(currentGrant(db),ordinary);
 assert.equal(status().secondary,'partial');assert.equal(status().secondaryAgent,false);
});

async function earlierFileMiss(t,round=1){
 const env=await repeatedReasoningFailure(t,'http-502','http-502',8.25*3600000);
 const {db,pulse,advance,status}=env;
 await pulse();await pulse();
 for(let i=0;i<2*Object.keys(labLimits).length;i++){
   const job=reserveLab(db),miss=job.kind==='invoice'&&job.round===round;
   assert.equal(finishLab(db,job,{...invoiceMiss(job),score:miss?0:1}),true);
   applyRouteOrder(db,new Set());
 }
 init(db);await pulse();
 assert.equal(status().secondary,'partial');
 assert.equal(status().graded,24);assert.equal(status().passed,23);
 assert.equal(currentGrant(db).agent,0);assert.equal(reserveLab(db),undefined);
 advance(3600000);
 return env;
}

test('the invoice review starts from zero, requires two genuine read steps per invoice and appends the free pin just once',async t=>{
 const {db,pulse,status,advance,read,web,put}=await earlierFileMiss(t);
 const chat=read('chat'),agent=read('agent');
 const history=db.prepare('SELECT * FROM lord_lab ORDER BY rowid LIMIT 3');
 const previous=history.all(),used=db.prepare('SELECT count(*) n FROM lord_budget').get().n;
 const parent=db.prepare('SELECT * FROM lord_lab_requalification').get();
 await pulse();
 assert.equal(status().secondary,'queued');assert.equal(status().trials,0);
 assert.equal(reserveLab(db),undefined);assert.equal(currentGrant(db),undefined);
 const review=db.prepare('SELECT * FROM lord_lab_file_review').get();
 assert.equal(review.previous,parent.run);
 const isolated=db.prepare('SELECT * FROM lord_test_pool').get();
 assert.deepEqual(read(isolated.name).models[0].allowedConnectionIds,['pin3']);
 assert.equal((await pulse()).permits.length,1);
 for(let i=0;i<24;i++){
   if(i%5===4){advance(97000);init(db);await pulse()}
   const job=reserveLab(db);
   assert.equal(job.id,review.run);assert.equal(status().secondaryAgent,false);
   let trial={...invoiceMiss(job),score:1};
   if(job.kind==='invoice'){
     const transcript=[];
     trial=await labAttempt(job.m,job.kind,job.round,async(url,options)=>{
       const sent=qualificationRequest(db,job,options),body=JSON.parse(sent.body);
       assert.equal(sent.headers['X-Route-Model'],isolated.name);
       assert.equal(sent.headers['X-OmniRoute-Connection'],'pin3');
       assert.equal(body.model,isolated.name);
       transcript.push(body.messages);
       const name=['invoice.txt','payments.csv'][transcript.length-1];
       const receipt={id:'receipt-'+transcript.length,type:'function',function:{name:'read_file',arguments:JSON.stringify({name})}};
       const message=name?{tool_calls:[receipt]}:{content:job.round===1?'122':'143'};
       return Response.json({model:candidate,choices:[{message}],usage:{prompt_tokens:10,completion_tokens:3}},
         {headers:{'X-OmniRoute-Provider':'cf','X-OmniRoute-Selected-Connection-Id':'pin3'}});
     });
     assert.equal(trial.score,1);assert.equal(trial.calls,3);
     const n=16+3*job.round;
     assert.equal(transcript[2][2].content,'Invoice A-'+n+'\nGross EGP '+n*7+'\nVAT included.');
     assert.equal(transcript[2][4].content,'id,status,paid\nA-0,verified,50\nA-'+n+',verified,11\nA-'+n+',pending,60');
     assert.doesNotMatch(transcript[0][0].content,/\d/);
   }
   assert.equal(finishLab(db,job,trial),true);
   applyRouteOrder(db,new Set());
 }
 assert.equal(status().secondary,'passed');assert.equal(status().passed,24);
 assert.deepEqual(history.all(),previous);
 assert.deepEqual(db.prepare('SELECT * FROM lord_lab_requalification').get(),parent);
 assert.deepEqual(read('chat'),chat);
 assert.deepEqual(read('agent').models.slice(0,-1),agent.models);
 assert.deepEqual(read('agent').models.at(-1).allowedConnectionIds,['pin3']);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_budget').get().n,used+54);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_test_pool').get().n,0);
 assert.equal(web.prepare('SELECT count(*) n FROM ai_tariffs').get().n,0);
 put('agent',agent.models);init(db);await pulse();
 assert.equal(status().secondaryAgent,false);assert.equal(reserveLab(db),undefined);
});
test('a repeated invoice miss keeps Chat intact, denies Agent and cannot re-arm another test',async t=>{
 const {db,pulse,status,read}=await earlierFileMiss(t);
 const chat=read('chat'),agent=read('agent');
 await pulse();await pulse();
 for(let i=0;i<24;i++){
   const job=reserveLab(db);
   assert.equal(finishLab(db,job,{...invoiceMiss(job),score:job.kind==='invoice'&&job.round===1?0:1}),true);
   applyRouteOrder(db,new Set());
 }
 for(let i=0;i<3;i++){init(db);await pulse()}
 assert.equal(status().secondary,'partial');assert.equal(status().passed,23);
 assert.equal(currentGrant(db).agent,0);assert.equal(reserveLab(db),undefined);
 assert.deepEqual(read('chat'),chat);assert.deepEqual(read('agent'),agent);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_lab').get().n,4);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_test_pool').get().n,0);
});
test('the new file review requires the full budget and stops on an unexpected identity challenge',async t=>{
 const {db,pulse,status,read}=await earlierFileMiss(t);
 const chat=read('chat'),agent=read('agent');
 await pulse();
 const start=db.prepare('SELECT count(*) n FROM lord_budget').get().n;
 for(let i=start;i<397;i++)db.prepare('INSERT INTO lord_budget(at) VALUES(?)').run(Date.now());
 await pulse();
 assert.equal(status().secondary,'budget');assert.equal(reserveLab(db),undefined);
 db.exec('DELETE FROM lord_budget WHERE rowid=(SELECT max(rowid) FROM lord_budget)');
 await pulse();await pulse();
 const job=reserveLab(db);
 assert.equal(job.kind,'arabic');
 finishLab(db,job,{...invoiceMiss(job),score:null,error:'identity',input:0,output:0,metered:0});
 applyRouteOrder(db,new Set());
 init(db);await pulse();await pulse();
 assert.equal(status().secondary,'blocked');assert.equal(reserveLab(db),undefined);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_budget').get().n,397);
 assert.deepEqual(read('chat'),chat);assert.deepEqual(read('agent'),agent);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_test_pool').get().n,0);
});
for(const [name,sql] of [
 ['another round',''],
 ['revoked approval','DELETE FROM lord_lab_grant'],
 ['paid tariff',`INSERT INTO key_value VALUES('pricing','cf','{"@cf/qwen/qwen3.8-27b":{"input":1,"output":2,"cached":1}}')`],
 ['changed account',"UPDATE lord_binding SET epoch='changed' WHERE id='pin3'"],
 ['global fallback',`INSERT INTO key_value VALUES('settings','globalFallbackModel','"other/model"')`]
])test('the file review refuses '+name,async t=>{
 const {db,pulse,status}=await earlierFileMiss(t,sql?1:2);
 if(sql)db.exec(sql);
 init(db);await pulse();await pulse();
 assert.equal(status().secondary,'partial');assert.equal(status().secondaryAgent,false);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_lab_file_review').get().n,0);
 assert.equal(db.prepare('SELECT count(*) n FROM lord_test_pool').get().n,0);
 assert.equal(reserveLab(db),undefined);
});
