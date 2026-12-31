import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {stage} from '../lib/operator-pools.mjs';
import {applyRouteOrder,routeOrder,init,labReport,connectionInventory,applyComboChange,labAttempt,labLimits,exchange,syncLab,reserveLab,finishLab} from '../lib/model-evals.mjs';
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
 return {db,web,read,pulse,api,status,put};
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
 ['blocked',"UPDATE key_value SET value='true'"],
 ['unverified',"UPDATE provider_connections SET name='generic' WHERE id='pin3'"],
 ['unverified',`UPDATE provider_connections SET provider_specific_data='{"plan":"paid","accountId":"private-fixture-name"}' WHERE id='pin3'`],
 ['blocked',`INSERT INTO key_value VALUES('pricing','cf','{"@cf/qwen/qwen3.8-27b":{"input":2,"output":3,"cached":1}}')`]
])test('unavailable secondary leaves the primary usable and sends no probe: '+why,t=>{
 const {db,status}=setup(t);db.exec(sql);applyRouteOrder(db,new Set());
 assert.equal(status().secondary,why);assert.equal(status().agent,!sql.includes('UPDATE key_value'));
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
