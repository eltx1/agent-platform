import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {collaboration} from '../lib/collaboration.mjs';
import {installRuntime,runtimeAdmin} from '../lib/runtime-policy.mjs';

function setup(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE NOT NULL);
    CREATE TABLE plans(code TEXT PRIMARY KEY);
    CREATE TABLE audit(actor TEXT,action TEXT,target TEXT,created INTEGER);
    CREATE TABLE memberships(user TEXT PRIMARY KEY,plan TEXT,until INTEGER);
    INSERT INTO plans VALUES ('custom'),('small');`);
  for(const name of ['owner','editor','viewer','peer','outsider']){
    db.prepare('INSERT INTO users VALUES(?,?)').run('id-'+name,name);
    db.prepare('INSERT INTO memberships VALUES(?,?,NULL)').run('id-'+name,name==='owner'?'custom':'small');
  }
  installRuntime(db,{});
  const {action}=collaboration(db);
  const set=(settings,plan='custom')=>{
    const row=db.prepare('SELECT revision,settings FROM runtime_policy WHERE plan=?').get(plan);
    runtimeAdmin(db,'admin',{plan,action:'update',revision:row.revision,settings:{...JSON.parse(row.settings),...settings}});
  };
  const api=(handle,key,data={})=>action({id:'id-'+handle,handle},{action:key,...data});
  const {space}=api('owner','create',{name:'تحرير'});
  const call=(handle,key,params)=>api(handle,key,{space,...params});
  const invite=(handle,role)=>{
    call('owner','invite',{handle,role});
    return call(handle,'list').invitations[0].id;
  };
  const join=(handle,role)=>{
    const invitation=invite(handle,role);
    call(handle,'accept',{invitation,role});
    return invitation;
  };
  const publish=(user='owner')=>call(user,'save',{title:'دفعة',body:'سطر\nثان',base:0}).doc;
  return {db,space,call,invite,join,publish,set};
}
test('invites are account-bound, role-bound and invalidated by revocation or leaving',t=>{
  const {call,invite,publish}=setup(t);
  const doc=publish(),invitation=invite('viewer','viewer');
  for(const action of ['workspace','read'])assert.throws(()=>call('viewer',action,{doc}),/not_found/);
  assert.throws(()=>call('outsider','accept',{invitation,role:'viewer'}),/not_found/);
  assert.throws(()=>call('owner','invite',{handle:'@VIEWER',role:'editor'}),/already_invited/);
  call('owner','role',{member:invitation,role:'editor'});
  assert.throws(()=>call('viewer','accept',{invitation,role:'viewer'}),/conflict/);
  call('owner','revoke',{member:invitation});
  const second=invite('viewer','viewer');
  assert.throws(()=>call('viewer','accept',{invitation,role:'editor'}),/not_found/);
  call('viewer','accept',{invitation:second,role:'viewer'});
  assert.equal(call('viewer','read',{doc}).version.title,'دفعة');
  for(const action of ['role','invite','delete','revoke','save','restore','review'])
    assert.throws(()=>call('viewer',action,{doc}),/forbidden/);
  call('owner','role',{member:second,role:'editor'});
  call('viewer','save',{doc,base:1,title:'New',body:'body'});
  call('owner','revoke',{member:second});
  assert.throws(()=>call('viewer','read',{doc}),/not_found/);
  const third=invite('viewer','viewer');
  call('viewer','accept',{invitation:third,role:'viewer'});
  call('viewer','leave');
  assert.throws(()=>call('viewer','read',{doc}),/not_found/);
  const declined=invite('viewer','editor');
  call('viewer','decline',{invitation:declined});
  assert.throws(()=>call('viewer','accept',{invitation:declined,role:'editor'}),/not_found/);
});

test('authorization is scoped to each requested workspace and document',t=>{
  const {call,publish,join}=setup(t);
  const doc=publish(),member=join('editor','editor');
  const {space}=call('outsider','create',{name:'x'});
  assert.throws(()=>call('outsider','revoke',{member,space}),/not_found/);
  for(const action of ['read','review','save','restore'])
    assert.throws(()=>call('outsider',action,{doc,space,base:1}),/not_found/);
  assert.equal(call('editor','read',{doc}).version.rev,1);
  assert.deepEqual(call('outsider','workspace',{space}).docs.items,[]);
});

test('concurrent edits preserve existing versions, review is bound to head and cannot be self-authored',t=>{
  const {call,join,publish}=setup(t);
  join('editor','editor');join('peer','reviewer');
  const doc=publish(),approval={doc,decision:'approved',base:1};
  assert.throws(()=>call('owner','review',approval),/self_review/);
  assert.throws(()=>call('editor','review',approval),/forbidden/);
  assert.throws(()=>call('peer','review',{...approval,decision:'changes'}),/invalid/);
  assert.throws(()=>call('peer','review',{...approval,line:3}),/invalid/);
  call('peer','review',{...approval,decision:'changes',comment:'راجع السطر',line:2});
  const edit={doc,title:'second',body:'new',base:1};
  call('editor','save',edit);
  assert.throws(()=>call('owner','save',{...edit,body:'lost update'}),/conflict/);
  assert.throws(()=>call('peer','review',approval),/conflict/);
  const {version,history}=call('peer','read',{doc});
  assert.equal(version.decision,null);
  assert.equal(version.body,'new');
  assert.equal(history.items[1].decision,'changes');
  assert.equal(call('peer','read',{doc,rev:1}).version.comment,'راجع السطر');
  call('owner','review',{...approval,base:2});
  assert.throws(()=>call('peer','review',{...approval,base:2}),/conflict/);
  assert.throws(()=>call('owner','restore',{doc,base:1,rev:1}),/conflict/);
  call('editor','restore',{doc,base:2,rev:1});
  const restored=call('owner','read',{doc});
  assert.equal(restored.head,3);
  assert.equal(restored.version.restored,1);
  assert.equal(restored.version.decision,null);
  assert.equal(restored.version.body,'سطر\nثان');
  assert.throws(()=>call('owner','review',{...approval,base:3}),/self_review/);
  call('peer','review',{...approval,base:3});
  assert.equal(call('owner','read',{doc,rev:2}).version.decision,'approved');
});

test('owner runtime changes update storage across workspaces, reserved seats and quota; no partial writes',t=>{
  const {call,set,invite,publish,db}=setup(t);
  set({workspaces:1,teamSeats:2,teamStorageKB:16});
  set({teamStorageKB:1024},'small');
  const invitation=invite('editor','editor');
  assert.throws(()=>invite('peer','reviewer'),/seat_limit/);
  assert.throws(()=>call('owner','create',{name:'extra'}),/workspace_limit/);
  call('editor','accept',{invitation,role:'editor'});
  const doc=publish('editor');
  const edit={doc,base:1,title:'نص',body:'أ'.repeat(9000)};
  assert.throws(()=>call('editor','save',edit),/storage_limit/);
  assert.equal(call('editor','read',{doc}).head,1);
  set({teamSeats:3,teamStorageKB:32,workspaces:2});
  invite('peer','reviewer');
  call('editor','save',edit);
  const {space}=call('owner','create',{name:'extra'});
  assert.throws(()=>call('owner','save',{...edit,space,doc:undefined,base:0}),/storage_limit/);
  assert.throws(()=>call('owner','delete',{name:'wrong'}),/invalid/);
  call('owner','delete',{name:'تحرير'});
  assert.equal(call('owner','list').bytes,0);
  assert.equal(db.prepare('SELECT count(*) n FROM team_members').get().n,0);
  call('owner','save',{...edit,space,doc:undefined,base:0});
});

test('a revision insertion fault rolls back the compare-and-swap, and history pages never expose content',t=>{
  const {db,call,publish}=setup(t);
  const doc=publish();
  db.exec(`CREATE TRIGGER reject_version BEFORE INSERT ON team_versions BEGIN SELECT RAISE(ABORT,'fixture failure'); END;`);
  assert.throws(()=>call('owner','save',{doc,base:1,title:'v2',body:'1'}),/fixture failure/);
  db.exec('DROP TRIGGER reject_version');
  for(let i=1;i<=28;i++)call('owner','save',{doc,base:i,title:'title',body:String(i)});
  const {history}=call('owner','read',{doc});
  assert(history.more);assert(!('body' in history.items[0]));
  const older=call('owner','read',{doc,offset:history.items.length});
  assert.deepEqual(older.history.items.map(x=>x.rev),[4,3,2,1]);
});
