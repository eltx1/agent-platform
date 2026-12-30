import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,createHash} from 'node:crypto';
import {stage} from '../lib/operator-pools.mjs';
import {init,labAttempt,labLimits,labReport,syncLab,reserveLab,finishLab,labSummary,
  exchange,reserve,feedbackMap,eligiblePool} from '../lib/model-evals.mjs';
import {evaluationLink,readLab} from '../lib/evaluation-link.mjs';

const model=(name,pin='local-only-account')=>({model:'provider/'+name,providerId:'provider',kind:'model',id:name,connectionId:pin});
const sample=model('candidate'),operator={id:'operator'};
const kinds=Object.keys(labLimits);
function fixture(t,gate=true){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA recursive_triggers=ON; CREATE TABLE combos(id TEXT PRIMARY KEY,name TEXT UNIQUE,data TEXT,sort_order,created_at,updated_at,context_cache_protection)');
  const read=name=>JSON.parse(db.prepare('SELECT data FROM combos WHERE name=?').get(name).data).models;
  const put=(name,models)=>db.prepare('INSERT INTO combos VALUES(?,?,?,1,0,0,1) ON CONFLICT(name) DO UPDATE SET data=excluded.data')
    .run(name,name,JSON.stringify({name,strategy:'auto',models}));
  put('chat',[model('chat1'),model('chat2')]);put('agent',[model('agent1'),model('agent2')]);stage(db);
  init(db);init(db);
  if(gate)put('lord-lab',[sample]);
  const web=new DatabaseSync(':memory:');
  web.exec('CREATE TABLE audit(actor,action,target,created)');
  t.after(()=>web.close());
  const api=evaluationLink(web,'test-key');
  const send=async(_,opts)=>Response.json(api.accept(JSON.parse(opts.body)));
  async function pulse(){
    // The signed bridge requires strictly increasing sample times.
    await new Promise(ok=>setTimeout(ok,3));
    const reply=await exchange('test-key',{chat:2,agent:2,remaining:0,connected:0,removedChat:0,
      removedAgent:0,removedAccounts:0,lab:labReport(db)},send);
    syncLab(db,reply.lab,Date.now(),reply.armLab,new Set(reply.protected));
    return reply.lab;
  }
  return {db,put,read,api,web,pulse};
}
function scripted(kind,round,observed,override={}){
  const n=16+round*3;
  const values={arabic:'مريم',egyptian:'هتدفع '+(n*2+13)+' جنيه',reasoning:String((3*(n-3)+3)*14),sites:String(n+9),
    tabs:String(n*4),invoice:String(n*7-11),coding:'SELECT COALESCE(SUM(amount),0) FROM sales WHERE day>='+n+' AND paid=1',
    json:JSON.stringify({ids:[1,2,n],ok:true}),tools:String(n*3),sequence:String(100+3*n),
    delegate:String(n*4-1),recovery:String(n+900)};
  return async(url,options)=>{
    const body=JSON.parse(options.body);
    observed.push({url,body,pin:options.headers['X-OmniRoute-Connection']});
    const fn=body.tools?.[0]?.function;
    const args={open_site:{shop:body.messages.length===1?'north':'south'},list_tabs:{window:'work'},
      switch_tab:{id:'invoice-'+n},read_tab:{tab:'active'},read_file:{name:body.messages.length===1?'invoice.txt':'payments.csv'},
      lookup:{sku:'SKU-'+n},order:{id:n},shipping:{batch:n+57},delegate:{specialist:'finance'},reserve:{item:n},commit:{ticket:'ticket-'+n}};
    const msg=fn?{tool_calls:[{id:'id-'+observed.length,type:'function',function:{name:fn.name,arguments:JSON.stringify(args[fn.name])}}]}:
      {content:kind==='delegate'&&body.messages.length===1?String(n*4+6):values[kind]};
    return Response.json({model:'candidate',choices:[{message:msg}],usage:{prompt_tokens:40,completion_tokens:8}},
      {headers:{'X-OmniRoute-Response-Cost':'0.00001','X-OmniRoute-Provider':'provider',...override}});
  };
}
test('12 isolated checks, two complete rounds, actual SQL snapshots, two local websites, files, strict tool receipts and a separate child context',async()=>{
  const trials=[];
  for(const round of [1,2])for(const kind of kinds){
    const observed=[];
    const trial=await labAttempt(sample,kind,round,scripted(kind,round,observed));
    assert.equal(trial.score,1,JSON.stringify(trial));
    assert.equal(observed.length,labLimits[kind]);
    assert.ok(observed.every(x=>x.pin===sample.connectionId&&x.body.model===sample.model&&x.url==='http://127.0.0.1:20128/v1/chat/completions'));
    const transcript=observed.at(-1).body.messages;
    if(kind==='sites'){
      assert.match(transcript[2].content,/north\s+Price .*Shipping 7/);
      assert.match(transcript[4].content,/south\s+Price .*Shipping 3/);
    }
    if(kind==='invoice')assert.match(transcript[4].content,/verified,11/);
    if(kind==='delegate'){
      assert.equal(observed[1].body.messages.length,1);
      assert.doesNotMatch(JSON.stringify(observed[1].body),/voucher/);
    }
    if(kind==='recovery'){
      assert.match(transcript[4].content,/temporary/);
      assert.match(transcript[6].content,/receipt/);
      assert.equal(transcript.filter(x=>x.tool_calls?.[0].function.name==='reserve').length,1);
    }
    trials.push(trial);
  }
  const stats=labSummary(trials,2);
  assert.equal(stats.verdict,'agent');
  assert.deepEqual([stats.graded,stats.score,stats.calls,stats.input,stats.output,stats.nanoUSD],[24,100,54,2160,432,540000]);
  assert.equal(stats.chatOk,true);assert.equal(stats.agentOk,true);
  assert.doesNotMatch(JSON.stringify(stats),/SKU|voucher|pin|provider\/|local-only/);
});
test('wrong answers, unknown costs, unavailable providers and substitute models remain separate outcomes',async()=>{
  for(const headers of [{'X-OmniRoute-Cache-Hit':'true'},{'X-OmniRoute-Provider':'outsider'},
    {'X-OmniRoute-Model':'other'},{'X-OmniRoute-Fallback-Attempts':'1'},{'X-OmniRoute-Connection':'other'}]){
    const result=await labAttempt(sample,'arabic',1,scripted('arabic',1,[],headers));
    assert.equal(result.score,null);assert.equal(result.error,'unverified');
  }
  const unavailable=await labAttempt(sample,'json',1,async()=>new Response('secret',{status:429}));
  assert.equal(unavailable.error,'http-429');assert.equal(unavailable.score,null);
  assert.doesNotMatch(JSON.stringify(unavailable),/secret/);
  const wrong=async()=>Response.json({model:'candidate',choices:[{message:{content:'pretend success'}}]});
  for(const kind of kinds){
    const result=await labAttempt(sample,kind,2,wrong);
    assert.equal(result.score,0,kind);assert.equal(result.priced,0);assert.equal(result.metered,0);
  }
});
function trial(job,score){
  return {round:job.round,kind:job.kind,score,ms:500,calls:1,input:50,output:2,nanoUSD:120,priced:1,metered:1,
    ...(score==null?{error:'timeout'}:{})};
}
function complete(db,grade){
  let count=0;
  for(let job;(job=reserveLab(db));){
    assert.ok(++count<=36);
    assert.ok(finishLab(db,job,trial(job,grade(job))));
  }
  return count;
}
test('staged models are auto-scored and blocked from both customer pools until qualified, preserving account bindings',async t=>{
  const {db,read,put,pulse,api}=fixture(t);
  const current=read('chat'),agent=read('agent');
  await pulse();
  assert.equal(api.status().lab.guard,false);
  assert.equal(reserveLab(db),undefined);
  assert.throws(()=>api.command(operator,{action:'arm'}));
  api.command(operator,{action:'arm',acknowledged:true});
  await pulse();
  assert.throws(()=>put('chat',[...current,sample]),/approval required/);
  assert.throws(()=>put('agent',[sample]),/approval required/);
  await pulse();await pulse();
  assert.equal(db.prepare('SELECT count(*) n FROM lord_lab').get().n,1);
  assert.equal(complete(db,()=>1),24);
  await pulse();
  const lab=api.status().lab;
  assert.equal(lab.guard,true);
  assert.equal(lab.candidates[0].run.verdict,'agent');
  assert.deepEqual(read('chat'),current);
  assert.deepEqual(read('agent'),agent);
  assert.throws(()=>put('agent',[...agent,model('candidate','fresh-pin')]),/approval required/);
  put('chat',[...current,sample]);put('agent',[...agent,sample]);
  assert.deepEqual(read('agent').at(-1),sample);
  db.exec('UPDATE lord_lab_grant SET until=0');
  put('chat',current);
  assert.throws(()=>put('chat',[...current,sample]),/approval required/);
  assert.doesNotMatch(JSON.stringify(lab),/local-only-account|connectionId|allowedConnectionIds|messages/i);
});
test('signed command handoff is bounded and idempotent, preserves history, detects regressions and honors stop',async t=>{
  const {db,api,web,pulse}=fixture(t,false);
  await pulse();
  const row=api.status().lab.candidates[0];
  const req={action:'start',target:row.target,seen:null,rounds:2,acknowledged:true};
  for(const bad of [{...req,target:'provider/fake'},{...req,target:'0'.repeat(64)},{...req,rounds:5},{...req,acknowledged:false},{...req,url:'localhost'}])
    assert.throws(()=>api.command(operator,bad));
  assert.throws(()=>api.command(null,req),/forbidden/);
  assert.equal(api.command(operator,req).lab.candidates[0].pending,'start');
  assert.throws(()=>api.command(operator,req),/stale/);
  const sent=await pulse();
  syncLab(db,sent);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM lord_lab').get().n,1);
  assert.equal(complete(db,()=>1),24);
  await pulse();
  const before=api.status().lab.candidates[0].run;
  assert.equal(before.score,100);
  api.command(operator,{...req,seen:before.id});
  await pulse();
  assert.equal(complete(db,j=>Number(['arabic','egyptian','reasoning','json'].includes(j.kind))),24);
  await pulse();
  const after=api.status().lab.candidates[0].run;
  assert.equal(after.verdict,'chat');assert.equal(after.change,-67);assert.equal(after.chatOk,true);assert.equal(after.agentOk,false);
  api.command(operator,{...req,seen:after.id,rounds:3});
  await pulse();await pulse();
  const next=api.status().lab.candidates[0].run;
  assert.equal(next.rounds,3);
  const active=reserveLab(db);
  api.command(operator,{...req,action:'stop',seen:next.id});
  await pulse();await pulse();
  assert.equal(api.status().lab.candidates[0].run.state,'stopped');
  assert.equal(finishLab(db,active,trial(active,1)),false);
  assert.equal(web.prepare('SELECT count(*) n FROM audit').get().n,4);
  assert.equal(web.prepare('SELECT count(*) n FROM benchmark_requests').get().n,0);
  assert.throws(()=>api.command(operator,{...req,seen:after.id}),/stale/);
});
test('shared 24h cap reserves each possible tool call, releases unused reservations, and rejects stale completions',t=>{
  const {db}=fixture(t);
  const now=Date.now();
  syncLab(db,[],now,true);
  const lost=reserveLab(db,now);
  assert.equal(reserveLab(db,now+10),undefined);
  assert.equal(reserveLab(db,now+190000),undefined);
  const retry=reserveLab(db,now+190001);
  assert.equal(retry.kind,'egyptian');
  assert.equal(finishLab(db,lost,trial(lost,1)),false);
  assert.equal(finishLab(db,retry,trial(retry,1)),true);
  const next=reserveLab(db);
  finishLab(db,next,trial(next,1));
  const count=db.prepare('SELECT count(*) n FROM lord_budget');
  while(count.get().n<448)db.prepare('INSERT INTO lord_budget VALUES(?)').run(now);
  assert.equal(reserveLab(db),undefined);
  const j=reserveLab(db,now+86400001);assert.equal(j.kind,'sites');
  const held=count.get().n;
  assert.equal(finishLab(db,j,trial(j,0)),true);assert.equal(count.get().n,held-2);
});
test('100 sentinel removes a suspect only from affected projections, preserves last explicit alternative, recovers when cleared',t=>{
  const {db,read}=fixture(t,false);
  const all=read('agent'),hash=m=>createHash('sha256').update(m.model.toLowerCase()).digest('hex');
  const bad=feedbackMap([[hash(all[0]),'coding',100],[hash(all[0]),'coding',10]]);
  reserve(db,Date.now(),bad);
  assert.deepEqual(read('lord-ir-coding'),[all[1]]);
  assert.equal(read('lord-ir-json')[0].comboName,'agent');
  const both=feedbackMap(all.map(m=>[hash(m),'coding',100]));
  assert.ok(eligiblePool(all,'coding',both).exception);
  reserve(db,Date.now(),both);
  assert.deepEqual(read('lord-ir-coding'),[all[1]]);
  assert.deepEqual(labReport(db).exceptions,['coding']);
  reserve(db,Date.now(),new Map());
  assert.deepEqual(labReport(db).exceptions,[]);
  assert.equal(read('lord-ir-coding')[0].comboName,'agent');
  assert.deepEqual(read('agent'),all);
});
test('free pool policy blocks direct, staged and scheduled measurements, stale or missing heartbeats disable start',async t=>{
  const {db,web,api,pulse}=fixture(t);
  const data={action:'start',target:'a'.repeat(64),rounds:2,seen:null,acknowledged:true};
  assert.throws(()=>api.command(operator,data),/offline/);
  web.exec("CREATE TABLE free_routes(route TEXT);INSERT INTO free_routes VALUES('provider/candidate'),('PROVIDER/chat1')");
  await pulse();
  const staged=api.status().lab.candidates[0];
  assert.equal(staged.protected,true);
  assert.throws(()=>api.command(operator,{...data,target:staged.target}),/forbidden/);
  api.command(operator,{action:'arm',acknowledged:true});
  await pulse();
  assert.equal(reserveLab(db),undefined);
  const blocked=new Set(['provider/candidate','provider/chat1'].map(k=>createHash('sha256').update(k).digest('hex')));
  const job=reserve(db,Date.now(),new Map(),blocked);
  assert.equal(job.m.model,'provider/chat2');
  web.exec("DELETE FROM free_routes");
  await pulse();
  const auto=reserveLab(db);assert.equal(auto.m.model,'provider/candidate');
  api.command(operator,{action:'pause',acknowledged:true});
  await pulse();
  assert.equal(finishLab(db,auto,trial(auto,1)),false);
  assert.equal(reserveLab(db),undefined);
  const old=api.status().lab;
  old.at=Date.now()-601000;
  web.prepare("UPDATE evaluation_status SET report=?").run(JSON.stringify({lab:old}));
  assert.throws(()=>api.command(operator,data),/offline/);
});
test('unavailable outputs are not exclusions and partial prices cannot masquerade as free',()=>{
  const rows=[1,2].flatMap(round=>kinds.map(kind=>trial({round,kind},1)));
  const update=(pass,fail)=>rows.map(r=>({...r,score:pass.includes(r.kind)?1:fail}));
  assert.equal(labSummary(update([],null),2).verdict,'insufficient');
  assert.equal(labSummary(update([],0),2).verdict,'exclude');
  assert.equal(labSummary(update(kinds.slice(1,9),0),2).verdict,'backup');
  assert.equal(labSummary(rows.slice(1),2).verdict,'pending');
  const item={...sample,target:'a'.repeat(64),run:{id:randomUUID(),state:'done',started:1,updated:2,
    rounds:2,baseline:null,...labSummary(rows,2),unsafe:'private'}};
  const report={version:1,total:1,remaining:2,candidates:[item]};
  const wire=readLab(report,Date.now());
  assert.equal(wire.candidates[0].run.score,100);
  assert.doesNotMatch(JSON.stringify(wire),/private|connectionId|local-only/);
  item.run.byKind.tools[7]='sensitive provider response';
  assert.equal(readLab(report,Date.now()).candidates.length,0);
});
test('unknown tools, external targets, untrusted SQL and duplicate reservation attempts get no credit',async()=>{
  for(const [kind,value] of [['tools','https://example.org'],['sites','ftp://unexpected'],['invoice','foreign/file']]){
    let requests=0;
    const result=await labAttempt(sample,kind,1,async(_,opt)=>{
      requests++;
      const fn=JSON.parse(opt.body).tools[0].function;
      const tool={id:'x',function:{name:fn.name,arguments:JSON.stringify({[fn.parameters.required[0]]:value})}};
      return Response.json({model:'candidate',choices:[{message:{tool_calls:[tool]}}]});
    });
    assert.equal(result.score,0);assert.equal(requests,1);
  }
  for(const suffix of ['day>=19; SELECT 1','paid=1 UNION SELECT 1','day>='+'2'.repeat(120)+';','load_extension(1)']){
    const content='SELECT COALESCE(SUM(amount),0) FROM sales WHERE '+suffix;
    const result=await labAttempt(sample,'coding',1,async()=>Response.json({model:'candidate',choices:[{message:{content}}]}));
    assert.equal(result.score,0);
  }
  const calls=[],mock=scripted('recovery',1,calls);
  const result=await labAttempt(sample,'recovery',1,async(...args)=>{
    if(calls.length===2)return Response.json({model:'candidate',choices:[{message:{tool_calls:[
      {id:'new',function:{name:'reserve',arguments:'{"item":19}'}}]}}]});
    return mock(...args);
  });
  assert.equal(result.score,0);assert.equal(result.calls,3);
});
test('a safety identity retry consumes a separate quota slot and is surfaced in cost coverage',t=>{
  const {db}=fixture(t);
  syncLab(db,[],Date.now(),true);
  const first=reserveLab(db);
  assert.equal(first.identity,false);
  finishLab(db,first,{...trial(first,null),error:'identity',metered:0,priced:0,nanoUSD:0});
  const retry=reserveLab(db);
  assert.equal(retry.identity,true);
  finishLab(db,retry,trial(retry,1));
  const r=labReport(db).candidates[0].run;
  assert.equal(r.calls,2);assert.equal(r.priced,1);assert.equal(r.tested,1);
  assert.equal(db.prepare('SELECT count(*) n FROM lord_budget').get().n,2);
});

import {labDefaults,connectionInventory} from '../lib/model-evals.mjs';
import {priceSchema,writeTariff} from '../lib/price-evidence.mjs';

test('signed lab policy and tariff require one current credential and never authorize a replacement or an exhausted window',async t=>{
  const {db,api,web}=fixture(t,false);
  db.exec(`CREATE TABLE provider_connections(id TEXT PRIMARY KEY,provider TEXT,api_key TEXT,is_active INTEGER,updated_at TEXT);
    INSERT INTO provider_connections VALUES('local-only-account','provider','secret_unused',1,NULL);
    CREATE TABLE provider_nodes(id TEXT PRIMARY KEY,prefix TEXT,base_url TEXT);
    INSERT INTO provider_nodes VALUES('provider','vendor','https://invalid.example');
    CREATE TABLE quota_snapshots(connection_id TEXT,window_key TEXT,remaining_percentage REAL,is_exhausted INTEGER,next_reset_at TEXT,created_at TEXT);
    CREATE TABLE key_value(namespace,key,value);
    INSERT INTO key_value VALUES('feature_flags','OMNIROUTE_EMERGENCY_FALLBACK','false');`);
  init(db);priceSchema(web);
  const send=async(_,opts)=>Response.json(api.accept(JSON.parse(opts.body)));
  async function beat(){
    await new Promise(ok=>setTimeout(ok,5));
    const reply=await exchange('test-key',{chat:2,agent:2,remaining:0,connected:1,removedChat:0,
      removedAgent:0,removedAccounts:0,lab:labReport(db),targets:connectionInventory(db)},send);
    syncLab(db,reply.lab,Date.now(),reply.armLab,new Set(reply.protected),reply.rules,reply.permits);
    return reply;
  }
  const first=await beat();
  assert.equal(first.permits.length,0);
  web.exec("CREATE TABLE free_routes(route TEXT); INSERT INTO free_routes VALUES('provider/chat2')");
  assert.equal(api.status().lab.candidates.find(x=>x.model==='provider/chat1').protected,true);
  web.exec('DELETE FROM free_routes');
  assert.equal(reserve(db),undefined);
  const get=()=>api.status().lab.candidates.find(r=>r.model==='provider/chat1');
  const row=get();
  assert.equal(row.reason,'rate');
  assert.throws(()=>api.command(operator,{action:'authorize',revision:0,enabled:true,acknowledged:true,target:row.target,tariff:1}),{status:403});
  assert.throws(()=>api.command(operator,{action:'start',rounds:2,acknowledged:true,target:row.target,seen:null}),{status:403});
  const now=Date.now();
  writeTariff(web,{model:row.model,fingerprint:row.bound,from:now-100,until:now+600000,input:0,output:0,cached:0,source:'Independent receipt'},operator.id,api.status(),now);
  assert.equal(get().reason,'authority');
  db.prepare("INSERT INTO key_value VALUES('pricing','provider',?)").run(JSON.stringify({chat1:{input:2,output:3}}));
  await beat();
  assert.equal(get().reason,'rate');
  db.exec("DELETE FROM key_value WHERE namespace='pricing'; UPDATE key_value SET value='true' WHERE namespace='feature_flags'");
  await beat();
  api.command(operator,{action:'authorize',revision:0,enabled:true,acknowledged:true,target:row.target,tariff:get().tariff});
  assert.equal((await beat()).permits.length,0);
  assert.equal(get().reason,'fallback');
  db.exec("UPDATE key_value SET value='false' WHERE namespace='feature_flags'");
  const rules={...labDefaults,rounds:3,daily:1,chat:90,retest:6};
  const save={action:'rules',revision:1,rules,acknowledged:true};
  for(const patch of [{backup:99},{daily:-1},{pauseMs:0},{days:1000},{chat:1.5},{unknown:1}])
    assert.throws(()=>api.command(operator,{...save,rules:{...rules,...patch}}));
  api.command(operator,save);
  assert.throws(()=>api.command(operator,save),{status:409});
  const synced=await beat();
  assert.deepEqual(synced.rules,rules);
  assert.equal(synced.permits.length,1);
  assert.equal(synced.permits[0].target,row.target);
  const job=reserveLab(db);
  assert.equal(job.target,row.target);
  assert.equal(job.rounds,3);
  assert.equal(job.automatic,1);
  assert.equal(reserve(db),undefined);
  assert.equal(labReport(db).remaining,0);
  db.exec("UPDATE provider_connections SET updated_at='new'");
  assert.equal(connectionInventory(db)[0].fingerprint,row.bound);
  db.prepare('INSERT INTO quota_snapshots VALUES(?,?,NULL,1,?,?)').run('local-only-account','private-window',new Date(now+60000).toISOString(),new Date().toISOString());
  assert.equal((await beat()).permits.length,0);
  assert.equal(get().reason,'empty');
  assert.equal(finishLab(db,job,trial(job,1)),false);
  db.prepare('INSERT INTO lord_lab_grant VALUES(?,?,1,1,1000)').run('test',JSON.stringify(['model','provider/chat1','local-only-account']));
  db.exec("UPDATE provider_connections SET api_key='rotated_secret'");
  assert.equal(db.prepare('SELECT count(*) n FROM lord_lab_grant').get().n,0);
  await beat();
  assert.notEqual(get().target,row.target);
  assert.notEqual(get().bound,row.bound);
  assert.equal(get().reason,'rate');
  const next=get().bound;
  db.exec("UPDATE provider_nodes SET base_url='https://other.invalid'");
  await beat();
  assert.notEqual(get().bound,next);
  assert.doesNotMatch(JSON.stringify(api.status()),/rotated_secret|secret_unused|other.invalid|private-window|local-only-account/);
  assert.equal(web.prepare("SELECT count(*) n FROM audit").get().n,2);
});

test('eligibility thresholds, expiry and re-test intervals follow saved settings',t=>{
  const {db}=fixture(t);
  const now=Date.now(),rules={...labDefaults,days:3,retest:4,agent:100,chat:100};
  syncLab(db,[],now,true,new Set(),rules);
  complete(db,job=>job.kind==='json'&&job.round===1?0:1);
  const result=labReport(db).candidates[0];
  assert.equal(result.run.verdict,'backup');
  assert.equal(result.permit.chat,0);assert.equal(result.permit.agent,0);
  assert.ok(Math.abs(result.permit.until-(Date.now()+3*86400000))<10000);
  syncLab(db,[],now+3*86400000,true,new Set(),rules);
  assert.equal(reserveLab(db,now+3*86400000),undefined);
  syncLab(db,[],now+5*86400000,true,new Set(),rules);
  assert.equal(reserveLab(db,now+5*86400000).automatic,1);
  syncLab(db,[],now+5*86400000,true,new Set(),{...rules,agent:90});
  assert.equal(db.prepare('SELECT count(*) n FROM lord_lab_grant').get().n,0);
});

import {applyComboChange,measure} from '../lib/model-evals.mjs';
function liveMember(t){
  const f=fixture(t,false);
  f.db.exec(`CREATE TABLE provider_connections(id TEXT PRIMARY KEY,provider TEXT,api_key TEXT,is_active INTEGER);
    INSERT INTO provider_connections VALUES('local-only-account','provider','first_secret',1);
    CREATE TABLE provider_nodes(id TEXT PRIMARY KEY,prefix TEXT,base_url TEXT,api_type TEXT);
    INSERT INTO provider_nodes VALUES('provider','vendor','https://vendor.invalid','first');
    CREATE TABLE key_value(namespace,key,value);
    INSERT INTO key_value VALUES('feature_flags','OMNIROUTE_EMERGENCY_FALLBACK','false');
    INSERT INTO key_value VALUES('settings','globalFallbackModel','"private/generic"');`);
  init(f.db);
  f.beat=async()=>{
    await new Promise(ok=>setTimeout(ok,4));
    const send=(_,o)=>Response.json(f.api.accept(JSON.parse(o.body)));
    return exchange('test-key',{chat:2,agent:2,remaining:0,connected:1,removedChat:0,removedAgent:0,removedAccounts:0,
      targets:connectionInventory(f.db),lab:labReport(f.db)},send);
  };
  return f;
}
test('only a single matching account may be selected dynamically for a pinned probe, never automatic admission',async t=>{
  const {db,put,api,beat}=liveMember(t);
  const unpinned=model('future-model',null);
  put('chat',[unpinned]);
  await beat();
  const get=()=>api.status().lab.candidates.find(r=>r.model===unpinned.model);
  const row=get();
  assert.ok(row.automatic&&row.bound);
  assert.equal(row.reason,'rate');
  assert.equal(api.status().lab.globalFallback,true);
  db.exec("DELETE FROM key_value WHERE namespace='settings'");
  syncLab(db,[],Date.now(),false,new Set(),{...labDefaults,retest:0},[{target:row.target,until:Date.now()+50000}]);
  const probe=reserve(db);
  assert.equal(probe.target,row.target);
  await measure(probe.m,'simple',11,async(_,opts)=>{
    assert.equal(opts.headers['X-OmniRoute-Connection'],'local-only-account');
    assert.equal(opts.headers['X-OmniRoute-Compression'],'off');
    return Response.json({model:unpinned.model,choices:[{message:{content:'OK-11'}}]});
  });
  db.exec("UPDATE provider_nodes SET api_type='second'");
  await beat();
  assert.notEqual(get().bound,row.bound);
  assert.equal(api.status().lab.globalFallback,false);
  assert.equal(reserve(db),undefined);
  db.exec("INSERT INTO provider_connections VALUES('another-account','provider','other_secret',1)");
  await beat();
  assert.equal(get().reason,'pin');
  assert.equal(get().connections,2);
  assert.doesNotMatch(JSON.stringify(api.status()),/local-only|another-account|private\/generic|secret|vendor.invalid/);
});
test('signed admin pause and restoration preserve exact private steps, order, unrelated sources and immutable receipts',async t=>{
  const {db,api,beat,read,web,put}=liveMember(t);
  const step={...model('paused'),weight:7,opaque:'not-forwarded'};
  put('chat',[model('first'),step,model('second')]);
  put('agent',[step,model('another')]);
  await beat();
  const active=api.status().lab,row=active.candidates.find(r=>r.model===step.model);
  const cmd={action:'suspend',revision:active.revision,token:active.token,acknowledged:true,target:row.target};
  assert.throws(()=>api.command(operator,{...cmd,token:'0'.repeat(64)}),{status:409});
  assert.throws(()=>api.command(operator,{...cmd,model:'surprise'}),{status:400});
  assert.throws(()=>api.command(operator,{...cmd,acknowledged:false}),{status:400});
  const before=[read('chat'),read('agent')];
  assert.equal(api.command(operator,cmd).lab.change.result,'pending');
  assert.throws(()=>api.command(operator,cmd),{status:409});
  const {change}=await beat();
  assert.equal(applyComboChange(db,change),'changed');
  assert.equal(applyComboChange(db,change),'changed');
  for(const name of ['chat','agent','lord-ir-review','lord-ir-coding','lord-ir-simple'])
    assert.ok(!read(name).some(m=>m.model===step.model));
  assert.deepEqual(read('chat'),[before[0][0],before[0][2]]);
  assert.equal((await beat()).change,undefined);
  const paused=api.status().lab;
  assert.equal(paused.change.result,'changed');
  assert.equal(paused.holds[0].restorable,true);
  assert.deepEqual(paused.holds[0].channels,['chat','agent']);
  assert.doesNotMatch(JSON.stringify(paused),/not-forwarded|local-only-account|first_secret/);
  api.command(operator,{...cmd,action:'restore',token:paused.token});
  assert.equal(applyComboChange(db,(await beat()).change),'changed');
  await beat();
  assert.deepEqual([read('chat'),read('agent')],before);
  assert.equal(api.status().lab.holds.length,0);
  assert.deepEqual(web.prepare('SELECT action FROM audit').all().map(r=>r.action),['combo-suspend','combo-restore']);
  assert.equal(applyComboChange(db,change),'changed');
  assert.deepEqual([read('chat'),read('agent')],before);
});
test('a stale command, last enabled alternative, admission gate and credential rotation all fail closed',async t=>{
  const {db,api,beat,read,put}=liveMember(t);
  const target=model('change');
  put('agent',[target,model('offline','missing')]);
  await beat();
  const submit=(action='suspend')=>{
    const lab=api.status().lab;
    return api.command(operator,{action,target:lab.candidates.find(r=>r.model===target.model)?.target??lab.holds[0].target,
      revision:lab.revision,token:lab.token,acknowledged:true});
  };
  assert.throws(()=>submit(),{status:403});
  put('agent',[target,model('spare')]);await beat();submit();
  const {change}=await beat();
  put('agent',[target,model('edited')]);
  assert.equal(applyComboChange(db,change),'rejected');
  assert.deepEqual(read('agent'),[target,model('edited')]);
  await beat();assert.equal(api.status().lab.change.result,'rejected');
  submit();
  assert.equal(applyComboChange(db,(await beat()).change),'changed');
  put('lord-lab',[model('staged')]);
  syncLab(db,[],Date.now(),true);
  await beat();submit('restore');
  assert.equal(applyComboChange(db,(await beat()).change),'rejected');
  assert.deepEqual(read('agent'),[model('edited')]);
  db.exec("UPDATE provider_connections SET api_key='replacement'");
  await beat();
  assert.equal(api.status().lab.holds[0].restorable,false);
  assert.throws(()=>submit('restore'),{status:403});
});
test('an account excluded by a task alias cannot serve as the only alternative for a combo pause',async t=>{
  const {db,api,put,beat,read}=liveMember(t);
  db.exec("INSERT INTO provider_connections VALUES('second','provider','other_secret',1)");
  put('agent',[model('primary'),model('backup','second')]);
  db.exec(`UPDATE combos SET data=json_set(data,'$.autoConfig.accountPreferences',json('{"second":"excluded"}'))
    WHERE name='lord-ir-coding'`);
  await beat();
  const row=api.status().lab.candidates.find(m=>m.model==='provider/primary');
  assert.equal(row.canPause,false);
  assert.equal(reserve(db),undefined);
  assert.deepEqual(read('agent'),[model('primary'),model('backup','second')]);
  assert.equal(db.prepare("SELECT data->>'$.autoConfig.accountPreferences.second' pref FROM combos WHERE name='lord-ir-coding'").get().pref,'excluded');
});
