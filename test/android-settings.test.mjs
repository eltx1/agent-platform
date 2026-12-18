import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {androidSettings} from '../lib/android-settings.mjs';
test('Android policy only accepts a complete revision from an admin and logs atomic changes',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE audit(actor,action,target,created)');
  const admin={id:'owner'},policy=androidSettings(db,u=>u.id==='owner');
  const original=policy.get();
  assert.deepEqual(original,{version:0,analytics:true,screens:true,notifications:true});
  for(const user of [null,{id:'member'}]){
    assert.throws(()=>policy.read(user),{status:403});
    assert.throws(()=>policy.write(user,original),{status:403});
  }
  for(const patch of [{notifications:1},{version:-1},{analytics:false},{url:'http://invalid.test'}])
    assert.throws(()=>policy.write(admin,{...original,...patch}),{status:400});
  const off=policy.write(admin,{...original,analytics:false,screens:false});
  assert.throws(()=>policy.write(admin,original),{status:409});
  assert.deepEqual(policy.get(),{...off,version:1,notifications:true,analytics:false,screens:false});
  assert.equal(db.prepare('SELECT target FROM audit').get().target,'v1 notifications');
  db.exec('DROP TABLE audit');
  assert.throws(()=>policy.write(admin,{...off,notifications:false}));
  assert.deepEqual(policy.read(admin),off);db.close();
});
