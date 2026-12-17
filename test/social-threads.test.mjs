import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {platform} from '../lib/platform.mjs';
import {postExtras} from '../lib/post-extras.mjs';

function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE);
    INSERT INTO users VALUES('a','amy'),('b','bea'),('c','cam');
    CREATE TABLE posts(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),body TEXT,created INTEGER);`);
  const social=platform(db,5),extras=postExtras(db);
  const a={id:'a'}, b={id:'b'}, c={id:'c'};
  const timeline=(mode,user)=>extras.decorate(social.get('/api/posts',user,new URLSearchParams({feed:mode})),user);
  const open=(id,user)=>extras.decorate(social.get('/api/thread',user,new URLSearchParams({post:id})),user);
  return {a,b,c,timeline,open,social,extras,db};
}

test('a thread is published atomically and reads in order from any part',t=>{
  const {a,b,timeline,open,extras,db,social}=fixture(t);
  const payload={body:'Opening',parts:['Middle','Closing'],requestId:randomUUID()};
  const {id}=extras.publish(a,payload);
  assert.equal(extras.publish(a,payload).id,id);
  assert.throws(()=>extras.publish(a,{...payload,body:'Different'}),{status:409});
  assert.throws(()=>extras.publish(a,{body:'Incomplete',parts:['Valid','  ']}),{status:400});
  assert.equal(db.prepare('SELECT count(*) n FROM posts').get().n,3);
  assert.deepEqual(timeline('all',b).map(p=>p.id),[id]);
  const child=open(id,b)[2].id;
  assert.deepEqual(open(child,b).map(p=>[p.body,p.thread.position]),[['Opening',1],['Middle',2],['Closing',3]]);
  social.write('/api/bookmark',b,{post:child,on:true});
  assert.deepEqual(timeline('saved',b).map(p=>p.id),[child]);
  db.prepare('INSERT INTO hidden_posts VALUES(?)').run(id);
  assert.throws(()=>open(child,b),{status:404});
  assert.deepEqual(timeline('saved',b),[]);
  assert.throws(()=>social.write('/api/reply',b,{post:child,body:'Hello'}),{status:404});
});

test('quoted text is resolved again on each read and respects hidden roots and reciprocal blocks',t=>{
  const {a,b,c,open,timeline,extras,social,db}=fixture(t);
  const source=extras.publish(a,{body:'Thread',parts:['Quoted part']}).id;
  const child=open(source,c)[1].id;
  const quote=extras.publish(b,{body:'Comment',quote:child}).id;
  assert.deepEqual({...open(quote,c)[0].quote},{id:child,handle:'amy',body:'Quoted part'});
  social.write('/api/block',a,{handle:'cam',on:true});
  assert.deepEqual(open(quote,c)[0].quote,{unavailable:true});
  assert.throws(()=>extras.publish(c,{body:'Try quote',quote:child}),{status:404});
  assert.throws(()=>social.get('/api/replies',c,new URLSearchParams({post:child})),{status:404});
  assert.throws(()=>social.get('/api/profile',c,new URLSearchParams({handle:'amy'})),{status:404});
  assert.throws(()=>social.write('/api/like',c,{post:child,on:true}),{status:404});
  db.prepare('INSERT INTO hidden_posts VALUES(?)').run(source);
  assert.deepEqual(open(quote,null)[0].quote,{unavailable:true});
  assert.deepEqual(timeline('discover',null).map(p=>p.id),[quote]);
});

test('discover balances recency, follows and bounded engagement without duplicate reposts',t=>{
  const {a,b,c,extras,social,db,timeline}=fixture(t);
  const old=extras.publish(b,{body:'Helpful'}).id;
  const fresh=extras.publish(c,{body:'New post'}).id;
  extras.publish(a,{body:'My own post'});
  db.prepare('UPDATE posts SET created=? WHERE id=?').run(Date.now()-86400000,old);
  social.write('/api/follow',a,{handle:'bea',on:true});
  social.write('/api/repost',c,{post:old,on:true});
  assert.deepEqual(timeline('discover',a).map(p=>p.id),[old,fresh]);
  assert.equal(timeline('discover',null)[0].following,0);
  social.write('/api/block',b,{handle:'amy',on:true});
  assert.deepEqual(timeline('discover',a).map(p=>p.id),[fresh]);
});

test('discovery diversifies repeated authors and hides my reports',t=>{
  const {a,b,c,extras,social,timeline}=fixture(t);
  for(let i=0;i<8;i++)extras.publish(b,{body:'Notes '+i});
  const other=extras.publish(c,{body:'Another voice'}).id;
  assert.equal(timeline('discover',a).slice(0,2).some(x=>x.id===other),true);
  social.write('/api/report',a,{post:other});
  assert.equal(timeline('discover',a).some(x=>x.id===other),false);
});

test('community threads and the discovery feed enforce the group filter within public visibility',t=>{
  const {a,b,c,db,social}=fixture(t);
  db.exec('CREATE TABLE community_posts(post TEXT PRIMARY KEY REFERENCES posts(id),community TEXT NOT NULL)');
  const communities={attach(user,id,community){
    if(user.id!=='a')throw Object.assign(new Error('forbidden'),{status:403});
    db.prepare('INSERT INTO community_posts VALUES(?,?)').run(id,community);
  }};
  const extras=postExtras(db,null,communities);
  const payload={body:'Community update',parts:['Details'],community:'g1',requestId:randomUUID()};
  const root=extras.publish(a,payload).id;
  extras.publish(b,{body:'Public note'});extras.publish(a,{body:'Other group',community:'g2'});
  assert.throws(()=>extras.publish(a,{...payload,community:'g2'}),{status:409});
  assert.throws(()=>extras.publish(c,{body:'Outside',parts:['Extra'],community:'g1'}),{status:403});
  assert.equal(db.prepare('SELECT count(*) n FROM community_posts WHERE community=?').get('g1').n,2);
  social.write('/api/repost',b,{post:root,on:true});
  const feed=mode=>social.get('/api/posts',c,new URLSearchParams({feed:mode,community:'g1'}));
  assert.deepEqual(feed('all').map(p=>p.id),[root]);assert.deepEqual(feed('discover').map(p=>p.id),[root]);
  social.write('/api/block',a,{handle:'cam',on:true});
  assert.deepEqual(feed('all'),[]);assert.deepEqual(feed('discover'),[]);
});
