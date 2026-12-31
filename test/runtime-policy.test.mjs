import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {runtimeFor,runtimeAdmin,runtimeFields,installRuntime} from '../lib/runtime-policy.mjs';
import {jobLimit} from '../lib/parallel-jobs.mjs';
import {chatOutputBudget} from '../lib/chat-inference.mjs';
import {possibleDisagreements} from '../public/research-evidence.js';
import {sourceWatch} from '../lib/source-watch.mjs';
function setup(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(`CREATE TABLE users(id PRIMARY KEY,handle);INSERT INTO users VALUES('u','test'),('v','other');
 CREATE TABLE plans(code PRIMARY KEY); INSERT INTO plans VALUES('Future');
 CREATE TABLE memberships(user,plan,until);INSERT INTO memberships VALUES('u','Future',null),('v','Future',null);
 CREATE TABLE audit(actor,action,target,created)`);
 installRuntime(db);return db;
}
function update(db,changes){
 const {revision,plan,...base}=runtimeFor(db,'Future');
 return {action:'update',plan,revision,settings:{...base,...changes}};
}
test('future plan: dynamic dispatch budgets, atomic conflict, invalid ceilings and durable admin history',t=>{
 const db=setup(t),data=update(db,{parallel:5,lead:8192,reply:3072,attachmentReply:8000});
 runtimeAdmin(db,'admin',data);installRuntime(db);
 assert.equal(jobLimit('Future',db),5);
 assert.equal(chatOutputBudget({},'Future',false,runtimeFor(db,'Future')),3072);
 assert.equal(chatOutputBudget({CHAT_MAX_OUTPUT_TOKENS:'6000'},'Future',true,runtimeFor(db,'Future')),6000);
 assert.throws(()=>runtimeAdmin(db,'other',data),{status:409});
 for(const changes of [{parallel:100},{partCeiling:8192,lead:16384},{lead:9000},{history:-1},{reserve:'0'}])
  assert.throws(()=>runtimeAdmin(db,'admin',update(db,changes)),{status:400});
 assert.equal(db.prepare('SELECT count(*) n FROM audit').get().n,1);
 assert.equal(Object.keys(data.settings).length,Object.keys(runtimeFields).length);
 db.exec("INSERT INTO plans VALUES('Next')");
 const {revision,plan,...settings}=runtimeFor(db,'Next');
 runtimeAdmin(db,'admin',{action:'update',plan,revision,settings:{...settings,parallel:6}});
 assert.equal(jobLimit('Next',db),6);
});
test('comparison marks matching numeric claims from separate sources in both languages for review',()=>{
 const claims=(a,b,host='two.org')=>possibleDisagreements([{url:'https://one.org',text:a},{url:'https://'+host,text:b}]);
 assert.equal(claims('Inflation is 6.5%.','Inflation was 5.5%.').length,1);
 assert.equal(claims('النمو ٨٪','النمو 9%').length,1);
 assert.equal(claims('النمو ٨٪','النمو 8%').length,0);
 assert.equal(claims('Reserve 7 kg','Reserve 8 kg','www.one.org').length,0);
 assert.equal(claims('Reserve 7 kg','Reserve 8 USD').length,0);
});
test('source monitoring checks permissions, rejects private URLs, notifies only on a relevant difference and protects newer notices',async t=>{
 const db=setup(t);let clock=0,content='Price 7 USD.\nTime 3',calls=0,allowed=true;
 const engine={canUse:()=>allowed,authorizeResearch:()=>true,request:async(u,q,kind)=>{
  calls++;assert.equal(kind,'lookup');assert.equal(q.action,'research.fetch');return {url:q.query,text:content};
 }};
 const w=sourceWatch(db,engine,()=>clock),u={id:'u'},v={id:'v'};
 const opts={action:'create',url:'https://example.org/item',topic:'price',period:3600000};
 for(const url of ['http://abc.com','https://127.0.0.1','https://abc.com/?token=secret','https://x.lordai.net/'])assert.throws(()=>w.action(u,{...opts,url}),{status:400});
 w.action(u,opts);assert.throws(()=>w.action(u,opts),{status:409});
 const next=async()=>{clock+=3600000;await w.tick();return w.action(u,{action:'list'}).items[0]};
 await next();assert.equal(w.unread('u'),0);
 content='TIME 4\nPRICE   7 USD.';await next();assert.equal(w.unread('u'),0);
 content='Price 8 USD.';const item=await next();
 assert.equal(w.unread('u'),1);assert.equal(item.change.added[0],'price 8 usd.');
 const receipt={action:'read',id:item.id,version:item.version};
 assert.throws(()=>w.action(v,receipt),{status:409});
 content='Price 9 USD.';let v2=await next();assert.throws(()=>w.action(u,receipt),{status:409});
 w.action(u,{...receipt,version:v2.version});assert.equal(w.unread('u'),0);
 allowed=false;assert.equal((await next()).status,'disabled');assert.equal(calls,4);
 allowed=true;runtimeAdmin(db,'admin',update(db,{watchLimit:0}));await next();assert.equal(calls,4);
 w.action(u,{...receipt,action:'remove',version:v2.version});assert.equal(w.action(u,{action:'list'}).items.length,0);
});
