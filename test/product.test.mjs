import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac,randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import http from 'node:http';
import {once} from 'node:events';
import {platform} from '../lib/platform.mjs';
import {wallet} from '../lib/wallet.mjs';
import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {agentJobs} from '../lib/agent-jobs.mjs';

function fixture(){
  const db=new DatabaseSync(':memory:');db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT);
    INSERT INTO users VALUES('a','salma'),('b','omar'),('c','manager');
    CREATE TABLE posts(id TEXT PRIMARY KEY,user TEXT,body TEXT,created INTEGER);
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT,mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE inference_uses(user TEXT,period TEXT,state TEXT DEFAULT 'complete');
    INSERT INTO posts VALUES('p','b','Hello',1);`);
  const product=platform(db,2);
  const bill=subscriptionEvents(db);
  return {db,product,bill,a:{id:'a'},b:{id:'b'},admin:{id:'c'}};
}

test('plan changes, overrides, expiry, cross-account social controls and ad-free delivery',()=>{
  process.env.PLATFORM_ADMIN_ID='c';
  const {db,product:p,a,b,admin}=fixture(),q=new URLSearchParams();
  assert.throws(()=>p.write('/api/admin/plan',a,{plan:'Starter',chat:999,agent:999}),{status:403});
  p.write('/api/subscription',a,{plan:'Plus'});
  assert.equal(p.entitlement(a.id).code,'Starter');
  p.write('/api/admin/member',admin,{handle:'salma',plan:'Plus',days:30,agent:1});
  assert.equal(p.entitlement(a.id).requested,null);
  const id=p.compareWork(a.id,'unique','Compare','{}');
  assert.equal(id,p.compareWork(a.id,'unique','Compare','{}'));
  assert.throws(()=>p.compareWork(a.id,'second','Compare','{}'),{status:429});
  p.write('/api/admin/plan',admin,{plan:'Plus',chat:42,agent:4,adfree:true});
  assert.equal(p.entitlement(a.id).chat,42);assert.equal(p.entitlement(a.id).agent,1);
  p.write('/api/admin/placement',admin,{surface:'android',enabled:true,title:'Pilot sponsor',url:'https://example.org'});
  const surface=new URLSearchParams({surface:'android'});
  assert.equal(p.get('/api/placement',a,surface).ad,null);
  assert.equal(p.get('/api/placement',b,surface).ad.title,'Pilot sponsor');
  p.adEvent(b,{surface:'android',kind:'view'});
  p.adEvent(a,{surface:'android',kind:'view'});
  assert.equal(p.get('/api/admin',admin,q).adStats[0].total,1);
  assert.throws(()=>p.write('/api/admin/placement',admin,{surface:'ios',enabled:true,url:'javascript:alert(1)',title:'x'}),{status:400});
  p.write('/api/like',a,{post:'p',on:true});p.write('/api/like',a,{post:'p',on:true});
  p.write('/api/follow',a,{handle:'omar',on:true});p.write('/api/reply',a,{post:'p',body:'Reply'});
  p.write('/api/repost',a,{post:'p',on:true});
  assert.equal(p.get('/api/posts',a,new URLSearchParams({feed:'following'}))[0].likes,1);
  p.write('/api/block',a,{handle:'omar',on:true});assert.equal(p.get('/api/posts',a,q).length,0);
  p.write('/api/report',b,{post:'p'});p.write('/api/admin/moderate',admin,{post:'p',hide:true});
  assert.equal(p.get('/api/posts',null,q).length,0);
  const expiry=p.entitlement(a.id).until;
  p.write('/api/admin/quota',admin,{handle:'salma',chat:9});
  assert.equal(p.entitlement(a.id).until,expiry);
  assert.equal(p.entitlement(a.id).chat,9);
  db.prepare('UPDATE memberships SET until=0').run();assert.equal(p.entitlement(a.id).code,'Starter');
});

test('subscription adapter enforces HMAC, owner binding, expiry and monotonic revisions',async()=>{
  const {db,bill,product}=fixture();
  process.env.BILLING_ADAPTER_SECRET='s'.repeat(32);
  const ts=Math.floor(Date.now()/1000).toString();
  const event={user:'a',subscription:'test',provider:'apple',until:Date.now()+60000,plan:'Plus',revision:1};
  function send(d,key=process.env.BILLING_ADAPTER_SECRET){
    const raw=Buffer.from(JSON.stringify(d));const req=Readable.from([raw]);
    req.headers={'x-platform-time':ts,'x-platform-signature':createHmac('sha256',key).update(ts+'.').update(raw).digest('hex')};
    return bill(req);
  }
  await assert.rejects(send(event,'bad'),{status:403});
  event.settlement={kind:'income',currency:'USD',cents:1200,id:'receipt1',occurred:Date.now()};
  product.write('/api/subscription',{id:'a'},{plan:'Plus'});
  await send(event);await send(event);
  assert.equal(product.entitlement('a').requested,null);
  assert.equal(db.prepare('SELECT sum(cents) AS n FROM ai_cash').get().n,1200);
  assert.equal(db.prepare('SELECT plan FROM ai_allocations').get().plan,'Plus');
  await assert.rejects(send({...event,settlement:{...event.settlement,cents:300}}),{status:409});
  await assert.rejects(send({...event,settlement:{...event.settlement,currency:'EUR'}}),{status:400});
  assert.equal(product.entitlement('a').code,'Plus');
  await assert.rejects(send({...event,user:'b'}),{status:409});
  await send({...event,revision:2,until:0});await send(event);
  assert.equal(product.entitlement('a').code,'Starter');
  const own=()=>product.get('/api/subscriptions',{id:'a'});
  assert.deepEqual(own().active,[]);
  assert.equal(own().payments.length,1);
  assert.equal(own().payments[0].cents,1200);
  assert.deepEqual(product.get('/api/subscriptions',{id:'b'},new URLSearchParams('user=a')),{active:[],payments:[]});
  assert.throws(()=>product.get('/api/subscriptions',null),{status:401});
  process.env.PLATFORM_ADMIN_ID='c';
  const summary=()=>product.get('/api/admin',{id:'c'},new URLSearchParams()).subscriptions;
  const refund={...event,revision:3,until:0,settlement:{...event.settlement,kind:'refund',id:'r2',cents:500}};
  await send(refund);await send(refund);
  assert.equal(summary().subscribers,0);
  const channel=summary().channels.find(x=>x.provider==='apple');
  assert.equal(channel.refunded,500);
  assert.equal(channel.sales,1200);
  assert.equal(own().payments.length,2);
  assert.ok(!JSON.stringify(own()).includes('receipt1'));
  await send({...event,revision:4,settlement:null});
  await send({...event,provider:'google',settlement:null});
  product.write('/api/admin/member',{id:'c'},{handle:'salma',plan:'Studio',days:2});
  const stats=summary();
  assert.equal(stats.subscribers,1);
  assert.equal(stats.endingSoon,1);
  assert.equal(stats.overlaps,1);
  assert.equal(stats.overridden,1);
  assert.equal(own().active.length,2);
  assert.equal(own().payments.length,2);
});

test('demo transfers deduplicate and cannot overdraw',()=>{
  process.env.DEMO_WALLET='1';const {db,a,b}=fixture();const w=wallet(db);
  const transfer={request:randomUUID(),amount:75,handle:'omar'};
  w.send(a,transfer);w.send(a,transfer);
  assert.equal(w.get(a).balance,25);assert.equal(w.get(b).balance,175);
  assert.throws(()=>w.send(a,{...transfer,request:randomUUID()}),{status:409});
});

test('isolated broker contract admits once and returns results only for matching workspace',async t=>{
  const {db,product}=fixture();
  let calls=0;
  const broker=http.createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    const job=JSON.parse(body);calls++;
    assert.equal(req.headers.authorization,'Bearer stub');
    assert.equal(job.workspaceId,'a');
    res.end(JSON.stringify({...job,result:'Complete'}));
  });
  broker.listen(0,'127.0.0.1');await once(broker,'listening');t.after(()=>broker.close());
  process.env.AGENT_BROKER_URL='http://127.0.0.1:'+broker.address().port;
  process.env.AGENT_BROKER_KEY='stub';
  const worker=agentJobs(db,product);
  db.exec("INSERT INTO work VALUES('draft','a','agent','task','',1)");
  assert.throws(()=>worker.enqueue('b','draft'),{status:404});
  worker.enqueue('a','draft');worker.enqueue('a','draft');
  for(let i=0;i<100 && db.prepare('SELECT state FROM agent_jobs').get().state!=='complete';i++)await new Promise(done=>setTimeout(done,35));
  assert.equal(db.prepare('SELECT result FROM work').get().result,'Complete');
  assert.equal(product.entitlement('a').agentUsed,1);assert.equal(calls,1);
});

test('direct messages stay inside the participant pair and honor blocking',async()=>{
  const {messaging}=await import('../lib/messages.mjs');
  const {db,product,a,b,admin}=fixture();const dm=messaging(db);
  const msg={handle:'omar',body:'private note',request:randomUUID()};
  dm.send(a,msg);dm.send(a,msg);
  assert.equal(dm.thread(b,'salma').length,1);
  assert.deepEqual(dm.thread(admin,'omar'),[]);
  assert.equal(dm.inbox(b)[0].handle,'salma');
  product.write('/api/block',b,{handle:'salma',on:true});
  assert.throws(()=>dm.send(a,{...msg,request:randomUUID()}),{status:404});
});

test('photo and poll publication stays atomic; votes are private and unique',async()=>{
  const {postExtras}=await import('../lib/post-extras.mjs');
  const {readFileSync}=await import('node:fs');
  const {db,a,b,product}=fixture();const extras=postExtras(db);
  const png=readFileSync(new URL('../public/icon-192.png',import.meta.url));
  const data={body:'Vote',photo:png.toString('base64'),alt:'Logo',choices:['Yes','No']};
  const post=extras.publish(b,data).id;
  assert.ok(extras.photo(null,post).length);
  assert.throws(()=>extras.publish(b,{...data,choices:['Same','Same']}),{status:400});
  assert.throws(()=>extras.publish(b,{...data,photo:Buffer.from('broken').toString('base64')}),{status:400});
  extras.vote(a,{post,choice:0});extras.vote(a,{post,choice:1});
  const [record]=extras.decorate([{id:post}],a);assert.equal(record.poll.myVote,0);assert.equal(record.poll.votes[0].n,1);
  product.write('/api/block',a,{handle:'omar',on:true});
  assert.throws(()=>extras.photo(a,post),{status:404});
});
