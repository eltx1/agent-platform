import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {aiControl,forbidOverrides} from '../lib/ai-control.mjs';
function fixture(){
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE plans(code TEXT PRIMARY KEY); INSERT INTO plans VALUES ('Starter'),('Business');CREATE TABLE audit(actor,action,target,created);CREATE TABLE agent_jobs(id,state)");
  const a=aiControl(db,{admin:u=>u?.id==='op',model:'private-v3'});
  return {a,save:d=>a.write({id:'op'},{...d,version:a.read({id:'op'}).version})};
}
test('only operator can change routes, rates and view usage, stale writes cannot override policy',()=>{
  const {a,save}=fixture();
  assert.throws(()=>a.read('member'),/forbidden/);
  assert.throws(()=>a.write('member',{}),/forbidden/);
  for(const key of ['model','provider','ModelID','system','route','messages','max_tokens'])assert.throws(()=>forbidOverrides({[key]:'x'}),/forbidden/);
  assert.equal(a.select('Starter','vision').route,'private-v3');
  save({action:'access',plan:'Starter',channel:'vision',route:'private-v3',enabled:false});
  assert.throws(()=>a.select('Starter','vision'),/vision_unavailable/);
  save({action:'provider',name:'VendorA',enabled:true});
  const m={action:'model',route:'v/vision',vision:true,provider:'VendorA',enabled:true,input:50,output:200};
  save(m);
  assert.throws(()=>a.write({id:'op'},{version:0,...m}),/stale/);
  save({action:'access',plan:'Business',channel:'vision',route:m.route,enabled:true});
  const policy=a.select('Business','vision');
  save({...m,input:300});
  a.meter('once','u',policy,{prompt_tokens:2000000,completion_tokens:1000000});
  a.meter('once','u',policy,null);
  a.meter('uncounted','u',policy);
  save({action:'cash',kind:'income',cents:1000,note:'approved invoice'});
  save({action:'cash',kind:'expense',cents:100,note:'hosting'});
  assert.deepEqual(a.read({id:'op'}).totals,{tasks:0,income:1000,expense:100,costs:3000000,unpriced:1,margin:6000000});
  save({action:'provider',name:'VendorA',enabled:false});
  assert.throws(()=>a.select('Business','vision'),/vision_unavailable/);
  assert.equal(a.select('Starter','chat').route,'private-v3');
});
test('identity filter handles split tokens, unicode, completed artifacts and privileged reads',()=>{
  const {a}=fixture();
  for(const name of ['private-v3','KiMi','Ｋｉｍｉ','open**claw','hydro gen','DeepSeek']){
    const f=a.filter('member');
    assert.equal([...name].map(s=>f.push(s)).join('')+f.push('',true),'Lord AI');
  }
  assert.equal(a.clean('member',{result:'Hi Kimi!'}).result,'Hi Lord AI!');
  assert.equal(a.clean({id:'op'},{result:'Hi Kimi!'}).result,'Hi Kimi!');
});
