import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {communities} from '../lib/communities.mjs';
import {platform} from '../lib/platform.mjs';
import {postExtras} from '../lib/post-extras.mjs';

function fixture(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE);
    INSERT INTO users VALUES('a','amy'),('b','bea'),('c','cam');
    CREATE TABLE posts(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),body TEXT,created INTEGER);`);
  const groups=communities(db),social=platform(db,5),extras=postExtras(db,undefined,groups);
  const a={id:'a'},b={id:'b'},c={id:'c'};
  const write=(path,user,body)=>groups.write('/api/community/'+path,user,body);
  const group=write('create',a,{name:'Cairo'}).id;
  const info=user=>groups.get('/api/community',user,new URLSearchParams({id:group}));
  const feed=(community,user)=>social.get('/api/posts',user,new URLSearchParams(community?{community}:{}));
  return {a,b,c,group,info,write,db,feed,social,groups,extras};
}

test('public groups list, membership and ownership changes preserve a single owner',t=>{
  const {a,b,c,group,info,write,groups}=fixture(t);
  assert.equal(info(null).role,null);
  assert.equal(groups.get('/api/communities',null,new URLSearchParams({search:'air'})).items[0].id,group);
  assert.throws(()=>write('create',b,{name:'cairo'}),{status:409});
  assert.throws(()=>write('join',null,{community:group}),{status:401});
  write('join',b,{community:group});write('join',b,{community:group});
  assert.equal(info(b).members,2);
  assert.throws(()=>write('leave',a,{community:group}),{status:409});
  assert.throws(()=>write('role',b,{community:group,handle:'amy',role:'member'}),{status:403});
  assert.throws(()=>write('transfer',a,{community:group,handle:'cam'}),{status:404});
  assert.equal(info(a).role,'owner');
  write('role',a,{community:group,handle:'bea',role:'moderator'});
  assert.equal(info(b).role,'moderator');
  write('transfer',a,{community:group,handle:'@Bea'});
  assert.equal(info(a).role,'moderator');assert.equal(info(b).role,'owner');
  write('leave',a,{community:group});assert.equal(info(a).role,null);
  assert.throws(()=>write('role',c,{community:group,handle:'bea',role:'member'}),{status:403});
});

test('publication is atomic, scoped, public, and respects member and moderation rights',t=>{
  const {a,b,c,write,db,group,feed,social,extras}=fixture(t);
  assert.throws(()=>extras.publish(b,{body:'Rejected',parts:['Part'],community:group}),{status:403});
  assert.equal(db.prepare('SELECT count(*) n FROM posts').get().n,0);
  const other=write('create',b,{name:'Other'}).id;
  extras.publish(b,{body:'Other post',community:other});
  const payload={body:'Thread',parts:['Part'],community:group,requestId:randomUUID()};
  const {id}=extras.publish(a,payload);
  assert.equal(extras.publish(a,payload).id,id);
  assert.equal(db.prepare('SELECT count(*) n FROM community_posts WHERE community=?').get(group).n,2);
  assert.deepEqual(feed(group,null).map(x=>x.id),[id]);
  assert.equal(feed(null,null).length,2);
  social.write('/api/block',a,{handle:'cam',on:true});assert.deepEqual(feed(group,c),[]);
  write('join',b,{community:group});
  assert.throws(()=>write('remove-post',b,{community:group,post:id}),{status:403});
  assert.throws(()=>write('remove-post',b,{community:other,post:id}),{status:404});
  write('role',a,{community:group,handle:'bea',role:'moderator'});
  write('remove-post',b,{community:group,post:id});
  assert.deepEqual(feed(group,null),[]);
  assert.equal(db.prepare('SELECT count(*) n FROM community_posts WHERE community=?').get(group).n,0);
  assert.ok(feed(null,null).some(x=>x.id===id));
});
