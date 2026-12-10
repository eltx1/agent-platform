import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {platform} from '../lib/platform.mjs';
import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {memberWallet} from '../lib/member-wallet.mjs';
import {creatorRewards} from '../lib/creator-rewards.mjs';

function setup(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE);
    INSERT INTO users VALUES('a','admin'),('b','bea'),('c','cam'),('v','viewer'),('w','other');
    CREATE TABLE posts(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),body TEXT,created INTEGER);`);
  platform(db,5);subscriptionEvents(db);
  const wallet=memberWallet(db);
  const a={id:'a'},b={id:'b'},c={id:'c'},v={id:'v'},w={id:'w'};
  let ts=Date.UTC(2026,11,12);
  const rewards=creatorRewards(db,{wallet,isAdmin:u=>u.id==='a',now:()=>ts});
  const admin=(path,data)=>rewards.write('/api/admin/creator-rewards/'+path,a,data);
  const apply=user=>rewards.write('/api/creator-rewards/apply',user,{});
  const get=(user,period='2026-12')=>rewards.get('/api/creator-rewards',user,new URLSearchParams({period}));
  const preview=(period='2026-12')=>rewards.get('/api/admin/creator-rewards',a,new URLSearchParams({period})).pool;
  const issue=(user,post)=>rewards.decorateFeed([{id:post}],user)[0].rewardToken;
  const record=(user,post,token)=>rewards.write('/api/creator-rewards/impression',user,{post,token});
  const tick=(delta=1100)=>{ts+=delta;};
  const nextMonth=()=>{ts=Date.UTC(2027,0,1);};
  const publish=(u,id)=>db.prepare('INSERT INTO posts VALUES(?,?,?,?)').run(id,u.id,'Body '+id,ts);
  const paid=u=>db.prepare("INSERT OR REPLACE INTO billing_sources VALUES('web',?,?,1,'Plus',?)").run(u.id,u.id,ts+86400000*31);
  const enroll=(u,handle)=>{apply(u);admin('review',{handle,status:'approved'});};
  const fund=(budget=101)=>admin('fund',{period:'2026-12',amountMinor:budget,confirm:true});
  const hit=(u,post)=>{const token=issue(u,post);assert.ok(token);tick();record(u,post,token);};
  admin('rules',{enabled:true,minPosts:1,minFollowers:0});
  return {db,wallet,rewards,a,b,c,v,w,admin,apply,get,preview,issue,record,tick,nextMonth,publish,paid,enroll,fund,hit};
}

test('enrollment is reviewed and verified billing is required for awardable audience',t=>{
  const f=setup(t);
  assert.throws(()=>f.apply(f.b),{code:'reward_ineligible'});
  f.publish(f.b,'p1');f.apply(f.b);
  assert.equal(f.get(f.b).status,'pending');
  assert.throws(()=>f.rewards.write('/api/admin/creator-rewards/review',f.b,{handle:'bea',status:'approved'}),{status:403});
  assert.throws(()=>f.rewards.get('/api/admin/creator-rewards',f.v,new URLSearchParams()),{status:403});
  f.paid(f.v);f.fund();assert.equal(f.issue(f.v,'p1'),undefined);
  f.admin('review',{handle:'bea',status:'approved'});
  f.db.prepare("INSERT INTO memberships(user,plan) VALUES('w','Plus')").run();
  assert.equal(f.issue(f.w,'p1'),undefined);
  assert.equal(f.issue(null,'p1'),undefined);
  f.paid(f.b);assert.equal(f.issue(f.b,'p1'),undefined);
  assert.ok(f.issue(f.v,'p1'));
  f.admin('rules',{enabled:false,minPosts:0,minFollowers:0});
  assert.equal(f.issue(f.v,'p1'),undefined);
});

test('signed impressions reject immediate, expired and cross-user claims; moderation re-evaluates provisional views',t=>{
  const f=setup(t);f.publish(f.b,'p1');f.publish(f.b,'p2');f.enroll(f.b,'bea');f.fund();f.paid(f.v);f.paid(f.w);
  const token=f.issue(f.v,'p1');f.record(f.v,'p1',token);assert.equal(f.get(f.b).views,0);
  f.tick();f.record(f.w,'p1',token);f.record(f.v,'p2',token);assert.equal(f.get(f.b).views,0);
  f.record(f.v,'p1',token);f.record(f.v,'p1',token);assert.equal(f.get(f.b).views,1);
  const expired=f.issue(f.v,'p2');f.tick(900001);f.record(f.v,'p2',expired);assert.equal(f.get(f.b).views,1);
  f.db.exec("INSERT INTO blocks VALUES('b','v')");
  assert.equal(f.get(f.b).views,0);f.db.exec("DELETE FROM blocks");
  f.db.exec("INSERT INTO hidden_posts VALUES('p1')");assert.equal(f.preview().views,0);
  f.hit(f.w,'p2');assert.equal(f.preview().views,1);
  f.admin('review',{handle:'bea',status:'suspended'});assert.equal(f.preview().views,0);
});

test('one audience account counts towards at most twenty posts per creator and month',t=>{
  const f=setup(t);f.publish(f.b,'p0');f.enroll(f.b,'bea');f.fund();f.paid(f.v);
  for(let i=1;i<=23;i++){f.publish(f.b,'x'+i);f.hit(f.v,'x'+i);}
  assert.equal(f.get(f.b).views,20);
});

test('admin confirmation settles exact cents once into backed member wallets and freezes post breakdowns',t=>{
  const f=setup(t);f.publish(f.b,'p1');f.publish(f.c,'p2');f.enroll(f.b,'bea');f.enroll(f.c,'cam');
  f.fund(5);f.fund(5);assert.equal(f.wallet.poolBalance('2026-12'),5);
  assert.throws(()=>f.fund(9),{code:'reward_funded'});
  f.paid(f.v);f.paid(f.w);f.hit(f.v,'p1');f.hit(f.w,'p1');f.hit(f.v,'p2');
  const pay={period:'2026-12',digest:f.preview().digest,confirm:true};
  assert.throws(()=>f.admin('settle',pay),{status:400});f.nextMonth();
  assert.throws(()=>f.admin('settle',{...pay,confirm:false}),{status:400});
  f.db.exec("INSERT INTO blocks VALUES('v','b')");
  assert.throws(()=>f.admin('settle',pay),{code:'reward_preview_changed'});f.db.exec('DELETE FROM blocks');
  f.admin('settle',pay);f.admin('settle',pay);
  assert.equal(f.wallet.poolBalance('2026-12'),0);
  assert.equal(f.wallet.get(f.b).earnings.amountMinor,3);assert.equal(f.wallet.get(f.c).earnings.amountMinor,2);
  f.db.exec("INSERT INTO hidden_posts VALUES('p1')");
  const receipt=f.get(f.b);assert.equal(receipt.views,2);assert.equal(receipt.amountMinor,3);
  assert.equal(receipt.breakdown[0].title,null);assert.equal(receipt.breakdown[0].views,2);
});

test('closing an unused period releases the full budget once',t=>{
  const f=setup(t);f.fund();const pay={period:'2026-12',digest:f.preview().digest,confirm:true};
  f.nextMonth();f.admin('settle',pay);f.admin('settle',pay);
  assert.equal(f.wallet.poolBalance('2026-12'),0);assert.equal(f.get(f.b).amountMinor,0);
  assert.equal(f.db.prepare("SELECT count(*) n FROM creator_usd_journal WHERE kind='release'").get().n,1);
});

test('observer counts only an uninterrupted second in the foreground and stops cleanly on navigation',async t=>{
  const {observeRewardCard,stopRewardObservers}=await import('../public/creator-rewards.js');
  let callback;
  class Observer {
    constructor(fn){callback=fn;}
    observe(){}
    unobserve(){}
    disconnect(){}
  }
  const doc=new EventTarget();doc.visibilityState='visible';
  t.mock.timers.enable({apis:['setTimeout']});
  globalThis.window={IntersectionObserver:Observer};globalThis.IntersectionObserver=Observer;globalThis.document=doc;
  t.after(()=>{stopRewardObservers();delete globalThis.IntersectionObserver;delete globalThis.window;delete globalThis.document;});
  const card={isConnected:true},requests=[];
  const observe=()=>observeRewardCard(card,{id:'p',rewardToken:'signed'},async(path,d)=>{requests.push([path,d.post]);});
  const visibility=ratio=>callback([{target:card,isIntersecting:ratio>0,intersectionRatio:ratio}]);
  observe();visibility(.4);t.mock.timers.tick(2000);assert.equal(requests.length,0);
  visibility(.8);t.mock.timers.tick(600);visibility(.2);t.mock.timers.tick(500);assert.equal(requests.length,0);
  visibility(.8);t.mock.timers.tick(800);doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(2000);assert.equal(requests.length,0);
  doc.visibilityState='visible';doc.dispatchEvent(new Event('visibilitychange'));t.mock.timers.tick(1000);
  assert.deepEqual(requests,[['/api/creator-rewards/impression','p']]);
  observe();visibility(.9);stopRewardObservers();t.mock.timers.tick(1000);assert.equal(requests.length,1);
});
