import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {userRequests} from '../lib/user-requests.mjs';

function fixture(){
  const db=new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT);
    INSERT INTO users VALUES('a','ali'),('b','rima');
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT,mode TEXT,result TEXT,title TEXT);
    CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner TEXT,state TEXT);
    CREATE TABLE audit(actor TEXT,action TEXT,target TEXT,created INTEGER);
    INSERT INTO work VALUES ('a1','a','reply','flagged answer','private prompt'),
      ('a2','a','agent','second answer','private file'),
      ('a3','a','agent','pending draft','x'),
      ('a4','a','chat','not AI','x'),
      ('b1','b','reply','private answer','another prompt');
    INSERT INTO agent_jobs VALUES('a2','a','complete'),('a3','a','running');
  `);
  return {db,api:userRequests(db,u=>u?.id==='admin'),user:{id:'a',handle:'ali'},admin:{id:'admin'}};
}
test('only owners can flag saved AI results and only an audited admin can see the selected answer',()=>{
  const {db,api,user,admin}=fixture();
  assert.throws(()=>api.submitFlag(null,{id:'a1'}),{status:401});
  for(const id of ['missing','a3','a4','b1'])assert.throws(()=>api.submitFlag(user,{id}),{status:404});
  for(const id of ['a1','a1','a2'])assert.ok(api.submitFlag(user,{id}).ok);
  const list=api.queue(admin);
  assert.equal(list.reports.length,2);
  assert.doesNotMatch(JSON.stringify(list),/answer|prompt|private|ali/);
  const id=list.reports.find(x=>x.mode==='reply').id;
  assert.throws(()=>api.queue(user),{status:403});
  assert.throws(()=>api.review(user,{action:'read',id}),{status:403});
  assert.deepEqual(api.review(admin,{action:'read',id}),{result:'flagged answer'});
  api.review(admin,{action:'review',id});
  assert.throws(()=>api.review(admin,{action:'read',id}),{status:404});
  assert.throws(()=>api.review(admin,{action:'review',id}),{status:409});
  assert.equal(api.queue(admin).reports.length,1);
  assert.equal(db.prepare('SELECT count(*) n FROM audit').get().n,2);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM audit').all()),/answer|prompt|private/);
  db.close();
});
test('deletion requests are owner-scoped, do not erase on submission and roll back when auditing fails',()=>{
  const {db,api,user,admin}=fixture();
  assert.throws(()=>api.status(null),{status:401});
  assert.throws(()=>api.deletion(user,{confirmHandle:'rima'}),{status:400});
  const submitted=api.deletion(user,{confirmHandle:'ali'});
  assert.deepEqual(api.deletion(user,{confirmHandle:'ali'}),submitted);
  assert.equal(api.status({id:'b',handle:'rima'}).requested,null);
  assert.equal(api.queue(admin).requests.length,1);
  const id=api.queue(admin).requests[0].id;
  assert.throws(()=>api.review(user,{action:'acknowledge',id}),{status:403});
  db.exec('DROP TABLE audit');
  assert.throws(()=>api.review(admin,{action:'acknowledge',id}));
  assert.equal(api.status(user).acknowledged,null);
  db.exec('CREATE TABLE audit(actor TEXT,action TEXT,target TEXT,created INTEGER)');
  api.review(admin,{action:'acknowledge',id});
  assert.ok(api.status(user).acknowledged>=submitted.requested);
  assert.equal(db.prepare('SELECT count(*) n FROM users').get().n,2);
  assert.equal(db.prepare('SELECT count(*) n FROM work').get().n,5);
  db.close();
});
