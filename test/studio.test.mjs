import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {platform} from '../lib/platform.mjs';
import {studio} from '../lib/studio.mjs';
import {connections} from '../lib/connections.mjs';
import {agentJobs} from '../lib/agent-jobs.mjs';

function setup(t){
  const old=process.env.AGENT_EXTENDED_PROTOCOL;
  process.env.AGENT_EXTENDED_PROTOCOL='1';
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE); INSERT INTO users VALUES('a','amy'),('b','bob'); CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT,mode TEXT,title TEXT,result TEXT,created INTEGER);CREATE TABLE inference_uses(user TEXT,period TEXT,state TEXT); CREATE TABLE posts(id TEXT PRIMARY KEY,user TEXT,body TEXT);");
  const app=platform(db,7),jobs=agentJobs(db,app,{mode:'web',routing:{online:true,remember(){},route(){return true}}});
  subscriptionEvents(db);
  let clock=Date.now();
  const desk=studio(db,{jobs,now:()=>clock});
  t.after(()=>{db.close();if(old==null)delete process.env.AGENT_EXTENDED_PROTOCOL;else process.env.AGENT_EXTENDED_PROTOCOL=old});
  return {desk,db,app,now:()=>clock,tick:ms=>{clock+=ms;desk.tick()}};
}
test('project notes are owner scoped, applied on admission, and removed for future use',t=>{
  const {desk,db}=setup(t);
  const project=desk.write('a',{action:'project',name:'Project',memory:'Private'}).id;
  const launch={action:'start',request:'first',role:'coding',project,title:'Review the tests'};
  assert.throws(()=>desk.write('b',launch),/not_found/);
  assert.equal(desk.list('b').projects.length,0);
  const a=desk.write('a',launch);
  assert.equal(a.id,desk.write('a',launch).id);
  assert.equal(JSON.parse(db.prepare('SELECT context FROM agent_options WHERE job=?').get(a.id).context).attachment.content,'Private');
  const p=desk.list('a').projects[0];desk.write('a',{...p,action:'forget'});
  assert.throws(()=>desk.write('a',launch),/not_found/);
});
test('a scheduled task coalesces missed intervals, skips overlaps and follows account limits',t=>{
  const {desk,db,app,now,tick}=setup(t);
  const r=desk.write('a',{action:'routine',role:'data',title:'Summarize',period:3600000,due:now()+2000});
  tick(10);assert.equal(app.entitlement('a').agentUsed,0);
  tick(86400000);tick(3600000);tick(1);
  assert.equal(app.entitlement('a').agentUsed,1);
  assert.equal(desk.list('a').routines[0].reason,'overlap');
  assert.throws(()=>desk.write('b',{action:'remove',id:r.id}),/not_found/);
  db.exec("UPDATE agent_jobs SET state='complete'; UPDATE plans SET agent=1");
  tick(3600000);
  assert.equal(desk.list('a').routines[0].active,0);
  assert.equal(desk.list('a').recent.length,1);
});
test('review is immutable, expires, and one owner confirmation admits one job',t=>{
  const {desk,app,tick}=setup(t);
  const launch={action:'start',title:'انشر التقرير',request:'abc',role:'marketing'};
  const r=desk.write('a',launch);
  assert.equal(r.review,true);
  assert.equal(desk.submit('a',r.id).review,true);
  const id=desk.list('a').reviews[0].id;
  assert.throws(()=>desk.write('b',{action:'approve',id}),/stale/);
  tick(86400001);
  assert.throws(()=>desk.write('a',{action:'approve',id}),/stale/);
  desk.submit('a',r.id);
  const approval={action:'approve',id:desk.list('a').reviews[0].id};
  assert.equal(app.entitlement('a').agentUsed,0);
  desk.write('a',approval);
  assert.throws(()=>desk.write('a',approval),/stale/);
  assert.equal(app.entitlement('a').agentUsed,1);
});
test('GitHub callback is single use and session bound, vault never returns credentials',async t=>{
  const {db}=setup(t),seen=[];
  const links=connections(db,{origin:'https://lordai.net',client:'test',secret:'dummy',transport:async(url,options)=>{
    seen.push([url,options.headers.Authorization]);
    return Response.json(url.endsWith('/access_token')?{access_token:'private-test',token_type:'bearer',scope:'read:user'}:url.endsWith('/user')?{login:'one'}:[{private:true},{full_name:'one/repo'}]);
  }});
  const q=new URL((await links.action('a','session',{action:'connect'})).url).searchParams;
  q.set('code','abc');
  await assert.rejects(links.finish('a','different',q),/forbidden/);
  await links.finish('a','session',q);
  await assert.rejects(links.finish('a','session',q),/forbidden/);
  assert.equal(links.status('b').login,null);
  assert.doesNotMatch(db.prepare('SELECT credential FROM gh_accounts').get().credential,/private-test/);
  assert.deepEqual((await links.action('a','session',{action:'repos'})).items,[{name:'one/repo'}]);
  assert.equal(seen.at(-1)[1],'Bearer private-test');
  await links.action('a','session',{action:'disconnect'});
  await assert.rejects(links.action('a','session',{action:'repos'}),/forbidden/);
});
