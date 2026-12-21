import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {alignAgent,editChat,reorder,inspectCombos} from '../lib/operator-routing.mjs';
import {aiControl,answerFilter} from '../lib/ai-control.mjs';

const combo=()=>({id:'test',name:'chat',strategy:'cost-optimized',
  models:['cf/one','cf/two','agy/flash','agy/other','openai/light','openai/other'].map((model,i)=>({
    id:'m'+i,kind:'model',model,weight:i,allowedConnectionIds:['pin'+i]}))});

test('reordering preserves pins, strategy rollback and exact order of all remaining routes',()=>{
  const c=combo(),n=reorder(c,2,4);
  assert.deepEqual(n.models.map(x=>x.id),['m2','m4','m0','m1','m3','m5']);
  assert.deepEqual({...c,...reorder({...c,...n},2,4,true)},c);
  assert.throws(()=>reorder(c,0,4));
  assert.throws(()=>reorder(c,2,3));
  assert.throws(()=>reorder({...c,name:'agent'},2,4));
  assert.throws(()=>reorder({...c,strategy:'auto'},2,4));
});
test('operator checks revision, uses loopback only and verifies persisted combo before reporting',async()=>{
  const original=combo();
  let current=structuredClone(original),writes=0;
  const send=async(url,opt)=>{
    assert.equal(opt.redirect,'error');
    assert.equal(new URL(url).origin,'http://127.0.0.1:20128');
    if(url.endsWith('/auth/login')){
      assert.equal(opt.method,'POST');
      assert.equal(opt.headers.Cookie,undefined);
      return new Response('',{headers:{'Set-Cookie':'auth_token=session; HttpOnly'}});
    }
    assert.equal(opt.headers.Cookie,'auth_token=session');
    if(opt.method==='GET')return Response.json({combos:[current]});
    assert.equal(url,'http://127.0.0.1:20128/api/combos/test');
    assert.equal(opt.method,'PUT');
    writes++;
    const patch=JSON.parse(opt.body);
    assert.deepEqual(Object.keys(patch).sort(),['models','strategy']);
    current={...current,...patch};
    return Response.json(current);
  };
  const run=(mode,...rest)=>editChat('fixture',[mode,'2','4',...rest],send);
  const pre=await run('check');
  assert.equal(writes,0);
  await assert.rejects(run('apply','stale'));
  assert.equal(writes,0);
  const {revision}=await run('apply',pre.before);
  assert.equal(writes,1);
  assert.equal(current.strategy,'priority');
  await assert.rejects(run('apply',pre.before));
  await run('undo',revision);
  assert.deepEqual(current,original);
  await assert.rejects(editChat('fixture',['check','2','4'],async()=>Response.json({mfa:true})));
});
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("CREATE TABLE plans(code TEXT PRIMARY KEY); INSERT INTO plans VALUES ('a'),('b'),('c'); CREATE TABLE users(id TEXT PRIMARY KEY);CREATE TABLE audit(actor,action,target,created)");
  const ai=aiControl(db,{admin:()=>false,model:'chat'});
  db.exec("UPDATE ai_access SET enabled=0 WHERE channel='agent' AND plan='b'");
  return {db,ai};
}
test('only enabled agent rules move and the operator can roll back without changing chat, vision or user limits',t=>{
  const {ai,db}=fixture(t);
  assert.equal(alignAgent(db,'check').plans,2);
  assert.equal(ai.select('a','agent').route,'chat');
  alignAgent(db,'apply');
  assert.equal(ai.select('a','agent').route,'agent');
  assert.throws(()=>ai.select('b','agent'),/service_disabled/);
  assert.equal(ai.select('a','vision').route,'chat');
  assert.equal(ai.select('c','chat').route,'chat');
  const phrase='A travel agent opened a chat.';
  assert.equal(answerFilter(db,'Write a story').push(phrase,true),phrase);
  assert.throws(()=>alignAgent(db,'apply'));
  alignAgent(db,'undo');
  assert.equal(ai.select('a','agent').route,'chat');
  assert.equal(db.prepare('SELECT count(*) n FROM audit').get().n,2);
});
test('abort on an admin change or failed audit with no partial routing writes',t=>{
  const {db,ai}=fixture(t);
  db.exec("UPDATE ai_version SET version=3");
  assert.throws(()=>alignAgent(db,'apply'));
  db.exec("UPDATE ai_version SET version=0; DROP TABLE audit");
  assert.throws(()=>alignAgent(db,'apply'));
  assert.equal(ai.select('c','agent').route,'chat');
  assert.equal(db.prepare("SELECT count(*) n FROM ai_models WHERE route='agent'").get().n,0);
});
test('loopback combo inventory reports overlap without exposing any route member or connection',async()=>{
  const chat=combo(),agent={...combo(),name:'agent',id:'test2',strategy:'priority'};
  agent.models.reverse();
  const combos=[chat,agent];
  const send=async(url,opt)=>{
    assert.equal(opt.redirect,'error');
    if(url==='http://127.0.0.1:20128/api/auth/login'){
      assert.equal(opt.method,'POST');
      return new Response('',{headers:{'Set-Cookie':'auth_token=session; HttpOnly'}});
    }
    assert.equal(url,'http://127.0.0.1:20128/api/combos');
    assert.equal(opt.method,'GET');
    return Response.json({combos});
  };
  const data=await inspectCombos('test-only',send);
  assert.deepEqual(data,{distinct:true,chat:{strategy:'cost-optimized',entries:6,direct:6,pinned:6},
    agent:{strategy:'priority',entries:6,direct:6,pinned:6},sameFirst:false,sharedDirect:6});
  combos.push(chat);
  await assert.rejects(inspectCombos('test-only',send));
  await assert.rejects(editChat('test-only',['inventory'],send));
});
