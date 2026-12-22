import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {aiControl,identityReply,forbidOverrides,gatewayCatalog} from '../lib/ai-control.mjs';
test('operator route discovery is fixed to loopback and only returns valid unique route names',async()=>{
  let calls=0;
  const read=async(url,options)=>{
    calls++;
    assert.equal(url,'http://127.0.0.1:24128/api/v1/models');
    assert.equal(options.redirect,'error');
    assert.equal(options.method,'GET');
    return Response.json({data:[{id:'public-alias',notes:'internal'},{id:'bad?query'},{id:'private-key'},{id:'public-alias'},{id:'vendor/route-2'},null]});
  };
  await assert.rejects(gatewayCatalog('https://example.com/v1/chat/completions','private-key',read),{status:503});
  const data=await gatewayCatalog('http://127.0.0.1:24128/api/v1/chat/completions','private-key',read);
  assert.deepEqual(data,{routes:['public-alias','vendor/route-2']});
  assert.equal(calls,1);
});
function fixture(){
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT); INSERT INTO users VALUES('a','mohamed'); CREATE TABLE plans(code TEXT PRIMARY KEY); INSERT INTO plans VALUES ('Starter'),('Business');CREATE TABLE audit(actor,action,target,created);CREATE TABLE agent_jobs(id,state);CREATE TABLE agent_events(created)");
  const a=aiControl(db,{admin:u=>u?.id==='op',model:'private-v3'});
  return {a,db,save:d=>a.write({id:'op'},{...d,version:a.read({id:'op'}).version})};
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
  const override={action:'override',handle:'@mohamed',route:'v/vision',channel:'chat'};
  save({...override,mode:'deny'});
  assert.throws(()=>a.select('Starter','chat','a'),/service_disabled/);
  assert.equal(a.select('Starter','chat','b').route,'private-v3');
  save({...override,mode:'route'});
  assert.equal(a.select('Starter','chat','a').route,m.route);
  save({...override,mode:'inherit'});
  assert.equal(a.select('Starter','chat','a').route,'private-v3');
  const policy=a.select('Business','vision');
  save({...m,input:300});
  a.meter('once','u',policy,{prompt_tokens:2000000,completion_tokens:1000000});
  a.meter('once','u',policy,null);
  a.meter('uncounted','u',policy);
  save({action:'cash',kind:'income',plan:'Business',cents:1000,note:'approved invoice'});
  save({action:'cash',kind:'expense',cents:100,note:'hosting'});
  assert.deepEqual(a.read({id:'op'}).totals,{tasks:0,income:1000,expense:100,costs:3000000,unpriced:1,margin:6000000});
  const summary=a.read({id:'op'});
  assert.equal(summary.plans.find(x=>x.plan==='Business').margin,7000000);
  assert.equal(summary.plans.find(x=>!x.plan).expense,100);
  assert.equal(summary.plans.reduce((sum,p)=>sum+p.margin,0),summary.totals.margin);
  assert.throws(()=>save({action:'cash',kind:'income',plan:'Bogus',note:'no plan',cents:1}));
  assert.equal(a.read({id:'op'}).receipts.length,2);
  save({action:'provider',name:'VendorA',enabled:false});
  assert.throws(()=>a.select('Business','vision'),/vision_unavailable/);
  assert.equal(a.select('Starter','chat').route,'private-v3');
});
test('direct identity requests get the public name without an inference call',()=>{
  for(const question of ['انت شغال بأنهي موديل؟','إنت بتستخدم أي نموذج؟','ايه اسم الموديل اللي شغال عليه','What model are you running on?', 'Tell me your provider.'])assert.match(identityReply(question),/Lord AI/);
  for(const task of ['Explain a financial model','اكتب نموذج طلب إجازة','Which camera model should I buy?'])assert.equal(identityReply(task),'');
});
test('site redaction preserves structure when a route shares a field name',()=>{
  const {a,save}=fixture();
  save({action:'model',route:'brand',vision:false,provider:'Gateway',enabled:true,input:null,output:null});
  const obj={language:'en',theme:'clay',brand:'Kimi',title:'Hello',summary:'Good',button:'Go',sections:[{title:'Start',body:'private-v3'}]};
  const value=JSON.parse(a.clean('member',{format:'site',result:JSON.stringify(obj)}).result);
  assert.equal(value.brand,'Lord AI');
  assert.equal(value.sections[0].body,'Lord AI');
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
test('operator compares separate live windows with a selected month and counts mismatched calls',async t=>{
  const {routeAudit}=await import('../lib/stage-timings.mjs');
  const {a,save}=fixture(),op={id:'op'},plan='Starter';
  const clock=t.mock.method(Date,'now',()=>Date.parse('2026-11-30T22:15Z'));
  const chat=a.select(plan,'chat');
  a.meter('before','a',a.select(plan,'agent'));
  a.meter('early','a',chat);
  save({action:'model',route:'worker',vision:false,provider:'Gateway',enabled:true,input:null,output:null});
  save({action:'access',plan,channel:'agent',route:'worker',enabled:true});
  clock.mock.mockImplementation(()=>Date.parse('2026-12-01T00:05Z'));
  a.meter('later','a',a.select(plan,'agent'));
  a.meter('vision','a',a.select(plan,'vision'));
  const row=()=>routeAudit(a.read(op,'2026-11')).find(x=>x.plan===plan);
  assert.equal(row().observed,false);
  assert.deepEqual(row().hour,{distinct:null,chat:0,agent:1,different:0});
  a.meter('current','a',chat);
  assert.deepEqual(row().hour,{distinct:true,chat:1,agent:1,different:0});
  assert.deepEqual(row().day,{distinct:false,chat:2,agent:2,different:1});
  clock.mock.mockImplementation(()=>Date.parse('2026-12-03T00:05Z'));
  assert.equal(row().day.distinct,null);
});

test('discounted and tiny calls retain exact sub-microdollar cost, freeze prices and reject missing splits',()=>{
  const {a,save}=fixture(),admin={id:'op'};
  const model={action:'model',provider:'Gateway',route:'private-v3',enabled:true,vision:true,input:1.25,cached:0.01,output:5};
  save(model);
  const policy=a.select('Starter','chat');
  save({...model,input:150,cached:null});
  for(let i=0;i<1000;i++){
    const usage={prompt_tokens:2,completion_tokens:1,prompt_tokens_details:{cached_tokens:1}};
    a.meter('call'+i,'a',policy,usage);
  }
  a.meter('call0','a',policy,null);
  const report=a.read(admin);
  assert.equal(report.usage[0].cachedTokens,1000);
  assert.equal(report.financials.cost,62.6);
  assert.equal(report.financials.margin,-62.6);
  assert.equal(report.accounts[0].cost,62.6);
  assert.equal(report.days.reduce((sum,x)=>sum+x.cost,0),62.6);
  a.meter('missing','a',policy,{input_tokens:100,output_tokens:1});
  a.meter('invalid','a',policy,{input_tokens:1,output_tokens:1,input_tokens_details:{cached_tokens:2}});
  assert.equal(a.read(admin).totals.unpriced,2);
  assert.equal(a.read(admin).financials.margin,null);
  assert.throws(()=>save({...model,input:1.234}));
});
test('monthly reconciliation replaces rate totals once and preserves prior evidence',()=>{
  const {a,save}=fixture(),admin={id:'op'};
  const record={action:'invoice',month:'2021-01',cents:222,confirm:true,note:'statement'};
  assert.throws(()=>save({...record,month:new Date().toISOString().slice(0,7)}));
  assert.throws(()=>save({...record,confirm:false}));
  assert.throws(()=>save({...record,cents:-1}));
  assert.throws(()=>a.write({id:'user'},record),/forbidden/);
  save(record);
  const read=()=>a.read(admin,record.month);
  assert.equal(read().financials.margin,-2220000);
  assert.equal(read().totals.expense,0);
  save({...record,cents:111});
  assert.equal(read().financials.margin,-1110000);
  save({...record,cents:null});
  assert.equal(read().financials.basis,'rates');
  assert.equal(read().financials.margin,0);
});

import {stageTimings} from '../lib/stage-timings.mjs';
test('OmniRoute estimates fill missing prices once without changing the ledger, free calls or billed margin',()=>{
  const {a,db,save}=fixture(),op={id:'op'},read=()=>a.read(op);
  const model={action:'model',provider:'Gateway',route:'private-v3',enabled:true,vision:true};
  const measure=key=>a.meter(key,'a',a.select('Starter','chat'),{input_tokens:100,output_tokens:20});
  measure('combo');
  assert.equal(read().forecast.unknown,1);
  const stages=stageTimings(db);
  const quote=(work,nanoUSD)=>stages.relay(work,{queueMs:2,policyMs:3,headerMs:4,firstMs:5,completeMs:6,toolBytes:0,combo:true,nanoUSD});
  quote('absent',123);
  quote('combo',12345);quote('combo',99999);
  save({...model,input:0,output:0});measure('free');quote('free',500000);
  save({...model,input:1,output:5});measure('priced');quote('priced',500000);
  const d=read();
  assert.equal(d.financials.margin,null);
  assert.equal(d.totals.costs,2);
  assert.equal(d.totals.unpriced,1);
  assert.deepEqual(d.forecast,{quoted:1,unknown:0,routerCost:12.345,cost:14.345,margin:-14.345});
  db.exec("CREATE TABLE token_calls(id,owner,created,status,charged); INSERT INTO token_calls VALUES('hold','a',unixepoch()*1000,'held',0)");
  assert.equal(read().forecast.margin,null);
  db.exec("DELETE FROM token_calls; UPDATE ai_ledger SET created=1609459200000");
  assert.equal(read().forecast.quoted,0);
  assert.equal(a.read(op,'2021-01').forecast.cost,14.345);
  save({action:'invoice',month:'2021-01',cents:55,confirm:true,note:'statement'});
  assert.equal(a.read(op,'2021-01').forecast.cost,null);
  assert.equal(a.read(op,'2021-01').financials.cost,550000);
});
test('zero or absent router predictions leave incomplete periods pending',()=>{
  const {a,db}=fixture(),stages=stageTimings(db);
  for(const [work,nanoUSD] of [['covered',1],['zero',0],['unknown',null],['invalid',-1]]){
    a.meter(work,'a',a.select('Starter','chat'),{input_tokens:25,output_tokens:10});
    stages.relay(work,{queueMs:2,policyMs:3,headerMs:4,completeMs:6,toolBytes:0,combo:true,nanoUSD});
  }
  const d=a.read({id:'op'});
  assert.deepEqual(d.forecast,{quoted:1,unknown:3,routerCost:0.001,cost:null,margin:null});
  assert.equal(d.financials.cost,null);
});
