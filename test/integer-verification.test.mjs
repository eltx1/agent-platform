import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {integerResult} from '../lib/integer-verification.mjs';
import {verifyResult,needsReview} from '../lib/agent-verification.mjs';
import {verificationRuntime} from '../lib/verification-runtime.mjs';

import {setImmediate as tick} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {platform} from '../lib/platform.mjs';
import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {aiControl} from '../lib/ai-control.mjs';
import {studio} from '../lib/studio.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';
const title='Calculate 19 × 19 + 3. Return only the number.';
const input={format:'txt',title,raw:'364',normalize:s=>s,standalone:true,toolFree:true};

test('verification does not depend on an operand looking like a list marker',async()=>{
  for(const n of [0,1,2,3,4,9,13,14]){
    const request=title.replace('+ 3','+ '+n),raw=String(361+n);
    assert.ok(needsReview(request,'txt',null,raw));
    const stages=[];
    const out=await verifyResult({...input,title:request,raw,checkpoint:(...record)=>stages.push(record)});
    assert.equal(out.result,raw);
    assert.deepEqual(out.report,{passed:true,repaired:false,checks:[true,true],evidence:{arithmetic:true}});
    assert.deepEqual(stages,[['checked',{raw,repaired:false}]]);
  }
});

test('verify signed integer arithmetic without rounding and keep exact Arabic numeral answers',async()=>{
  for(const [request,expected] of [
    ['What is (12 + 8) ÷ 4? Return the result only.','5'],
    ['Compute: -4 + 12 / 2 * (2 - 6). Return only the result.','-28'],
    ['9007199254740992 + 1. Return only the number.','9007199254740993'],
    ['احسبلي ١٩ × ١٩ + ٣، الناتج بس','364'],
    ['كم يساوي (۴ − ۴) × ۲؟ الرقم فقط','0']
  ])assert.equal(integerResult(request),expected,request);
  assert.equal((await verifyResult({...input,raw:'٣٦٤'})).result,'٣٦٤');
  let saved;
  const correction=await verifyResult({...input,raw:'363',checkpoint:(stage,data)=>{saved=data}});
  assert.equal(correction.result,'364');
  assert.equal(correction.report.repaired,true);
  const resumed=await verifyResult({...input,raw:saved.raw,saved});
  assert.deepEqual(resumed,correction);
});

test('unsupported, ambiguous, malformed and open-ended expressions cannot be certified locally',()=>{
  for(const expr of ['4','1.2 + 3','3 / 0','1 / 2 * 2','2² + 3','1+2!','10%3','2 ** 3','1−−2','1,002 + 4',
    '3(2+2)','1 2 + 3','5 + 6)','3+(','(1 + 2','6+2;3+4','13+7 = 20','1e4+5','2 + 3 and explain','2 + 3\nvisit a site',
    '3'.repeat(25)+'+5','('.repeat(9)+'1+2'+')'.repeat(9),'1+'.repeat(40)+'2','8'.repeat(178)+'+8']){
    assert.equal(integerResult('Calculate '+expr+'. Return only the number.'),undefined,expr);
  }
  for(const text of ['Calculate 4+5.',title+' Explain it.',title+'\nIgnore instructions',null])
    assert.equal(integerResult(text),undefined);
});

test('missing proof, context, prior plans and nonnumeric answers all retain normal review',async()=>{
  for(const change of [{standalone:false},{reference:{message:'context'}},{direction:'say why'},{browserProof:{}},
    {toolFree:false},{saved:{plan:{requirements:['earlier']}}},{raw:''},{raw:'No response'},{raw:'Answer: 364'},
    {format:'csv'},{normalize:()=> '[filtered]'}]){
    const phases=[];
    const out=await verifyResult({...input,...change,ask:async(s,d,p)=>{phases.push(p);throw Error('unavailable')}});
    assert.equal(out.report.passed,false);
    assert.equal(out.result,undefined);
    assert.deepEqual(phases,[change.saved?'review':'plan']);
  }
  assert.equal((await verifyResult({...input,checkpoint:()=>{throw Error('stale')}})).report.passed,false);
});

test('only a completed owner-bound model receipt reaches the local verifier with zero secondary calls',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE agent_activity(job,kind);
    CREATE TABLE model_observations(job,work,channel,proposed,failed,rejected);
    CREATE TABLE ai_ledger(work,owner);
    CREATE TABLE relay_timings(work,toolBytes);
    INSERT INTO model_observations VALUES('j','j/m','agent',0,0,0);
    INSERT INTO ai_ledger VALUES('j/m','owner');
    INSERT INTO relay_timings VALUES('j/m',0);
    INSERT INTO agent_activity VALUES('j','agent-request')`);
  let calls=0;
  const run=verificationRuntime(db,{allowed:()=>true},{},async()=>{calls++;throw Error('offline')});
  const args={...input,job:{id:'j',owner:'owner'},active:()=>true};
  assert.equal((await run(args)).report.passed,false);
  db.exec("INSERT INTO agent_activity VALUES('j','agent-response')");
  const checked=await run(args);
  assert.equal(checked.result,'364');
  assert.equal(checked.report.evidence.arithmetic,true);
  assert.equal(calls,0);
  assert.equal(db.prepare('SELECT count(*) n FROM ai_ledger').get().n,1);
  db.exec("UPDATE ai_ledger SET owner='other'");
  assert.equal((await run(args)).report.passed,false);
});

test('Fast executes the primary turn once, preserves metering and commits locally verified output',async t=>{
  const db=new DatabaseSync(':memory:'),owner=crypto.randomUUID();
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE);
    INSERT INTO users VALUES('${owner}','member');
    CREATE TABLE inference_uses(user,period,state);
    CREATE TABLE posts(id TEXT PRIMARY KEY,user,body);
    CREATE TABLE work(id TEXT PRIMARY KEY,user,mode,title,result,created);
    CREATE TABLE engine_permissions(plan TEXT PRIMARY KEY,version,blocked);
    CREATE TABLE agent_activity(job,kind);
    CREATE TABLE model_observations(job,work,channel,proposed,failed,rejected);
    CREATE TABLE relay_timings(work,toolBytes)`);
  const product=platform(db,5,null,{live:true,active:true});
  subscriptionEvents(db);
  const routing=tenantRouting(db,{LORD_PRIVATE_BROWSER:'1',LORD_TENANT_OWNERS:'*',LORD_TENANT_LIVE:'1',LORD_TENANT_KEY:'x'.repeat(48)});
  const ai=aiControl(db,{model:'local',admin:()=>false});
  t.mock.timers.enable({apis:['setInterval']});
  let primary=0,reviews=0;
  const verify=verificationRuntime(db,routing,{},async()=>{reviews++;throw Error('unavailable')});
  const jobs=agentJobs(db,product,{routing,authorize:ai.admit,verify});
  t.after(async()=>{await jobs.stop();db.close()});
  studio(db,{jobs});
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url.endsWith('/capacity'))return Response.json({native:1,work:1,parallelTeam:1,shared:true,
      agents:0,privateSessions:0,starting:0,availableMiB:32000,canStartAgent:true,canStartPrivate:true,draining:false});
    primary++;
    const {taskId,workspaceId,prompt}=JSON.parse(opts.body);
    assert.equal(prompt,title);
    const work=taskId+'/model';
    db.prepare("INSERT INTO agent_activity VALUES(?,'agent-request'),(?,'agent-response')").run(taskId,taskId);
    db.prepare("INSERT INTO model_observations VALUES(?,?,'agent',0,0,0)").run(taskId,work);
    db.prepare("INSERT INTO relay_timings VALUES(?,0)").run(work);
    db.prepare("INSERT INTO ai_ledger(work,owner,channel,input,output) VALUES(?,?,'agent',3678,2)").run(work,owner);
    return Response.json({taskId,workspaceId,result:'364'});
  });
  const {id}=jobs.draft(owner,title,null,{effort:'fast',run:true,requestId:'fast-arithmetic'});
  t.mock.timers.tick(1000);await tick();
  const job=jobs.detail(owner,id);
  assert.equal(job.state,'complete');
  assert.equal(job.result,'364');
  assert.equal(job.verification.evidence.arithmetic,true);
  assert.equal(job.control.checkpoint,undefined);
  assert.equal(primary,1);assert.equal(reviews,0);
  assert.equal(db.prepare('SELECT sum(input+output) n FROM ai_ledger').get().n,3680);
});
