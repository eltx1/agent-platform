import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {setImmediate as turn} from 'node:timers/promises';
import {readFileSync} from 'node:fs';
import {Lobster,approve} from '../lib/lobster-sdk.mjs';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {studio} from '../lib/studio.mjs';
import {workflows} from '../lib/workflows.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';
import {jobAllowed} from '../lib/agent-policy.mjs';

function fixture(t){
  t.mock.timers.enable({apis:['Date','setInterval'],now:1700000000000});
  const db=new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE usage_agent(user TEXT,request TEXT,work TEXT,month TEXT)`);
  const owner=randomUUID(),other=randomUUID(),calls=[];
  db.prepare('INSERT INTO users VALUES(?),(?)').run(owner,other);
  const old=process.env.AGENT_EXTENDED_PROTOCOL;
  process.env.AGENT_EXTENDED_PROTOCOL='1';
  const routing=tenantRouting(db,{LORD_PRIVATE_BROWSER:'1',LORD_TENANT_LIVE:'1',LORD_TENANT_OWNERS:'*',
    LORD_TENANT_KEY:'synthetic-'.repeat(4)});
  const config={resume:true,work:true,remaining:999};
  const engine={canUse:(_,key)=>config[key]===true,status:async()=>({work:config.work})};
  const product={entitlement:()=>({agent:50,agentUsed:0,tokens:{enabled:true,remaining:config.remaining}})};
  const jobs=agentJobs(db,product,{routing,mode:'web'}),worker=agentJobs(db,null,{routing,mode:'worker'});
  const desk=studio(db,{jobs,canUse:engine.canUse});
  const instance=()=>workflows(db,{jobs,desk,engine});
  let api=instance();
  const call=(data,user=owner,valid=()=>true)=>api.action({id:user},data,valid);
  const tick=async()=>{t.mock.timers.tick(1000);await turn()};
  const receipts=()=>db.prepare('SELECT count(*) n FROM usage_agent').get().n;
  t.mock.method(globalThis,'fetch',async(url,opt)=>{
    if(String(url).endsWith('/capacity'))return Response.json({native:1,work:1,agents:0,privateSessions:0,starting:0,
      availableMiB:32768,canStartAgent:true,canStartPrivate:true,draining:false,shared:true});
    const job=JSON.parse(opt.body);
    assert.equal(String(url),'http://127.0.0.1:24191/run');
    assert.equal(job.workspaceId,owner);assert.equal(job.version,3);
    assert.deepEqual(job.extra,{workflow:true});
    assert.equal(opt.headers['Idempotency-Key'],job.taskId);
    calls.push(job);
    return Response.json({workspaceId:job.workspaceId,taskId:job.taskId,result:'Stage '+calls.length+' output'});
  });
  t.after(async()=>{await worker.stop();await jobs.stop();db.close();
    if(old===undefined)delete process.env.AGENT_EXTENDED_PROTOCOL;else process.env.AGENT_EXTENDED_PROTOCOL=old});
  return {db,desk,owner,other,call,tick,calls,config,receipts,restart(){api=instance()}};
}
const start=()=>({action:'start',request:randomUUID(),recipe:'editorial',brief:'مسودة مستند عن التعليم'});
const get=id=>({action:'get',id});
const decide=({id,revision},action='approve')=>({id,revision,action});

test('pinned Lobster SDK stops at both gates, resumes only remaining stages and supports refusal',async()=>{
  const source=readFileSync(new URL('../lib/lobster-sdk.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/node:(?:child_process|fs|net|http|vm)|\beval\(|\bimport\(/);
  const calls=[];
  const pipeline=()=>new Lobster({env:{}}).pipe(()=>[calls.push(1)]).pipe(approve({prompt:'first'}))
    .pipe(()=>[calls.push(2)]).pipe(approve({prompt:'second'})).pipe(()=>[calls.push(3)]);
  const first=await pipeline().run();
  assert.equal(first.status,'needs_approval');assert.equal(first.requiresApproval.prompt,'first');
  const second=await pipeline().resume(first.requiresApproval.resumeToken,{approved:true});
  assert.equal(second.status,'needs_approval');assert.equal(second.requiresApproval.prompt,'second');
  const final=await pipeline().resume(second.requiresApproval.resumeToken,{approved:true});
  assert.deepEqual(calls,[1,2,3]);assert.equal(final.status,'ok');assert.deepEqual(final.output,[3]);
  const refusal=await pipeline().resume(first.requiresApproval.resumeToken,{approved:false});
  assert.equal(refusal.status,'cancelled');assert.deepEqual(calls,[1,2,3]);
});

test('each checkpoint survives restart, calls the owner-bound worker once and transfers only approved results',async t=>{
  const f=fixture(t),d=start();
  const x=await f.call(d),id=x.id;
  assert.equal(x.state,'queued');assert.equal(f.receipts(),1);
  await assert.rejects(f.call(decide(x)),/conflict/);
  await f.tick();f.restart();await f.tick();
  const first=await f.call(get(id));
  assert.equal(first.state,'review');assert.equal(first.steps[0].text,'Stage 1 output');
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].context,undefined);
  assert.equal((await f.call(d)).id,id);
  await assert.rejects(f.call({...d,brief:'new brief'}),/request_conflict/);
  const concurrent=await Promise.allSettled([f.call(decide(first)),f.call(decide(first))]);
  assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(f.receipts(),2);
  await f.tick();f.restart();
  assert.equal(f.calls[1].context.reply,'Stage 1 output');
  const second=await f.call(get(id));assert.equal(second.state,'review');
  assert.equal(second.stage,1);assert.ok(second.steps[0].approved);assert.equal(second.steps[1].approved,null);
  await assert.rejects(f.call(decide(first)),/conflict/);
  await f.call(decide(second));await f.tick();
  assert.equal(f.calls[2].context.reply,'Stage 2 output');
  const result=await f.call(get(id));assert.equal(result.state,'complete');
  assert.deepEqual(result.steps.map(x=>x.text),['Stage 1 output','Stage 2 output','Stage 3 output']);
  assert.equal(f.calls.length,3);assert.equal(f.receipts(),3);
  await assert.rejects(f.call(decide(result)),/conflict/);
  assert.equal(f.db.prepare('SELECT cursor FROM lord_workflows').get().cursor,null);
});

test('no token, arbitrary recipe, alternate owner or unreviewed replacement is accepted',async t=>{
  const f=fixture(t),d={...start(),recipe:'decision'};
  for(const change of [{pipeline:'something'},{token:'fake'},{recipe:'constructor'},{recipe:'x'},{brief:''},{workspaceId:f.other}]){
    await assert.rejects(f.call({...d,...change}),/invalid/);
  }
  const {id}=await f.call(d);
  await f.tick();
  const x=await f.call(get(id));const saved=f.db.prepare('SELECT cursor FROM lord_workflows').get().cursor;
  assert.ok(saved);assert.ok(!JSON.stringify(x).includes(saved));
  assert.ok(!JSON.stringify(await f.call({action:'list'})).includes(saved));
  assert.equal((await f.call({action:'list'},f.other)).items.length,0);
  for(const op of [get(id),decide(x),decide(x,'cancel')])await assert.rejects(f.call(op,f.other),/not_found/);
  await assert.rejects(f.call({...decide(x),cursor:saved}),/invalid/);
  f.db.prepare('UPDATE work SET result=? WHERE id=?').run('Changed',x.steps[0].job);
  await assert.rejects(f.call(decide(x)),/conflict/);
  const latest=await f.call(get(id));
  const closed=await f.call(decide(latest,'cancel'));assert.equal(closed.state,'closed');
  assert.equal(closed.steps[0].text,'Changed');await assert.rejects(f.call(decide(latest)),/conflict/);
  assert.equal(f.receipts(),1);assert.equal(f.calls.length,1);
});

test('a failed admission rolls back the gate and token; stale login, revoked access and unavailable brokers fail closed',async t=>{
  const f=fixture(t),d=start();
  f.config.work=false;await assert.rejects(f.call(d),/upgrade_pending/);
  f.config.work=true;const {id}=await f.call(d);await f.tick();
  const row=await f.call(get(id));
  const before=f.db.prepare('SELECT cursor FROM lord_workflows').get().cursor;
  let checks=0;
  await assert.rejects(f.call(decide(row),f.owner,()=>++checks<3),/forbidden/);
  f.config.remaining=0;
  await assert.rejects(f.call(decide(row)),/token_cap/);
  assert.equal(f.db.prepare('SELECT cursor FROM lord_workflows').get().cursor,before);
  assert.equal(f.receipts(),1);assert.equal((await f.call(get(id))).steps[0].approved,null);
  f.config.resume=false;
  assert.equal(jobAllowed(f.db,f.owner,row.steps[0].job,()=>false),false);
  await assert.rejects(f.call(decide(row)),/forbidden/);
  f.config.resume=true;f.config.remaining=500;
  await f.call(decide(row));assert.equal(f.receipts(),2);
});

test('pending sensitive step waits for the existing approval path',async t=>{
  const f=fixture(t);
  const x=await f.call({...start(),brief:'Draft a press release for our new product. Do not publish.'});
  assert.equal(x.state,'draft');assert.equal(f.receipts(),0);
  const reviews=f.desk.list(f.owner).reviews;
  assert.equal(reviews.length,1);assert.equal(reviews[0].job,x.steps[0].job);
  await assert.rejects(f.call(decide(x)),/conflict/);
  await f.tick();assert.equal(f.calls.length,0);
  f.desk.write(f.owner,{action:'approve',id:reviews[0].id});
  await f.tick();assert.equal(f.calls.length,1);
});

test('checkpoint feedback stays private, rolls back on quota failure and cannot bypass approval',async t=>{
  const f=fixture(t),{id}=await f.call({...start(),brief:'a'.repeat(1300)});
  await f.tick();
  const first=await f.call(get(id)),review={...decide(first),note:'Use two examples'.padEnd(340,'!')};
  for(const note of [true,[],null,'','\0','\ud800','b'.repeat(341)]){
    await assert.rejects(f.call({...review,note}),/invalid/);
  }
  await assert.rejects(f.call({...review,action:'cancel'}),/invalid/);
  await assert.rejects(f.call({...review,text:'replacement'}),/invalid/);
  await assert.rejects(f.call(review,f.other),/not_found/);
  f.config.remaining=0;
  await assert.rejects(f.call(review),/token_cap/);
  assert.equal((await f.call(get(id))).steps[0].note,undefined);
  f.config.remaining=500;
  await f.call(review);f.restart();await f.tick();
  assert.equal(f.calls.length,2);
  assert.ok(f.calls[1].prompt.length<=2000&&f.calls[1].prompt.endsWith(review.note));
  assert.equal(f.calls[1].context.reply,first.steps[0].text);
  const next=await f.call(get(id));
  assert.equal(next.steps[0].note,review.note);
  await assert.rejects(f.call(review),/conflict/);
  const last=await f.call({...decide(next),note:'Do not publish.'});
  await f.tick();assert.equal(f.calls.length,2);
  assert.equal(last.state,'draft');
  assert.equal(f.desk.list(f.owner).reviews[0].job,last.steps[2].job);
});
