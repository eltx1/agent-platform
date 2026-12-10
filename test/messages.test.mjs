import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {messaging} from '../lib/messages.mjs';

function fixture(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT NOT NULL);
    INSERT INTO users VALUES('a','alice'),('b','bob'),('c','cam');
    CREATE TABLE blocks(user TEXT,target TEXT,PRIMARY KEY(user,target));`);
  const dm=messaging(db),alice={id:'a'},bob={id:'b'},cam={id:'c'};
  const send=(user,handle,body,request=randomUUID())=>dm.send(user,{handle,body,request}).id;
  const page=(user,peer,params={})=>dm.history(user,new URLSearchParams({peer,...params}));
  return {db,dm,alice,bob,cam,send,page};
}

test('inbox counts unread only for recipients and receipts move forward despite stale devices and retries',t=>{
  const {dm,alice,bob,send,page}=fixture(t),key=randomUUID();
  const first=send(alice,'bob','hello',key);
  assert.equal(send(alice,'bob','hello',key),first);
  assert.throws(()=>send(alice,'bob','modified',key),{status:409});
  const second=send(alice,'bob','how are you?');
  const reply=send(bob,'alice','well');
  assert.equal(dm.inbox(bob)[0].unread,2);
  assert.equal(dm.inbox(bob)[0].preview,'well');
  assert.equal(dm.inbox(alice)[0].unread,1);
  assert.equal(page(alice,'bob').readThrough,null);
  dm.read(bob,{handle:'alice',through:second});
  dm.read(bob,{handle:'alice',through:first});
  assert.equal(dm.inbox(bob)[0].unread,0);
  assert.equal(dm.inbox(alice)[0].unread,1);
  const result=page(alice,'bob');
  assert.equal(result.readThrough,second);
  assert.deepEqual(result.messages.map(m=>[m.id,m.seen]),[[first,1],[second,1],[reply,0]]);
  assert.throws(()=>dm.read(bob,{handle:'alice',through:reply}),{status:404});
});

test('older and newer history have stable bounded pagination including many same-time messages',t=>{
  const {db,dm,alice,bob,send,page}=fixture(t);
  const ids=Array.from({length:83},(_,i)=>send(alice,'bob','Message '+i));
  db.exec('UPDATE direct_messages SET created=1');
  const latest=page(bob,'alice'),older=page(bob,'alice',{before:latest.messages[0].id});
  const oldest=page(bob,'alice',{before:older.messages[0].id});
  assert.deepEqual([...oldest.messages,...older.messages,...latest.messages].map(m=>m.id),ids);
  assert.equal(latest.more,true);assert.equal(older.more,true);assert.equal(oldest.more,false);
  const tail=page(bob,'alice',{after:ids[0]});assert.equal(tail.more,true);
  assert.deepEqual(tail.messages.map(m=>m.id),ids.slice(1,41));
  assert.deepEqual(page(bob,'alice',{after:ids.at(-1)}).messages,[]);
  assert.throws(()=>page(bob,'alice',{before:ids[1],after:ids[3]}),{status:400});
  assert.equal(dm.inbox(bob)[0].unread,83);
});

test('blocks in either direction remove previews, conversation history, cursors and receipt access',t=>{
  const {db,dm,alice,bob,cam,send,page}=fixture(t);
  const secret=send(alice,'bob','pair only');
  const other=send(cam,'alice','another pair');
  assert.throws(()=>page(cam,'alice',{before:secret}),{status:404});
  assert.throws(()=>dm.read(alice,{handle:'bob',through:other}),{status:404});
  assert.deepEqual(page(cam,'bob').messages,[]);
  db.prepare('INSERT INTO blocks VALUES(?,?)').run('b','a');
  assert.deepEqual(dm.inbox(bob),[]);
  assert.deepEqual(dm.inbox(alice).map(row=>row.handle),['cam']);
  for(const [user,handle] of [[alice,'bob'],[bob,'alice']]){
    assert.throws(()=>page(user,handle),{status:404});
    assert.throws(()=>dm.thread(user,handle),{status:404});
    assert.throws(()=>dm.read(user,{handle,through:secret}),{status:404});
    assert.throws(()=>send(user,handle,'reject'),{status:404});
  }
});
