import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {setImmediate as turn} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {platform} from '../lib/platform.mjs';
import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {aiControl} from '../lib/ai-control.mjs';
import {studio} from '../lib/studio.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';
import {verifyResult} from '../lib/agent-verification.mjs';
import {checkpoints} from '../lib/agent-checkpoints.mjs';

test('review recovery survives a worker restart, owner checks and quota exhaustion without redispatch',async t=>{
  const db=new DatabaseSync(':memory:');
  const owner=crypto.randomUUID();
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE);
    INSERT INTO users VALUES('${owner}','member');
    CREATE TABLE inference_uses(user,period,state);
    CREATE TABLE posts(id TEXT PRIMARY KEY,user,body);
    CREATE TABLE work(id TEXT PRIMARY KEY,user,mode,title,result,created);
    CREATE TABLE engine_permissions(plan TEXT PRIMARY KEY,version,blocked);`);
  const product=platform(db,5,null,{live:true,active:true});
  subscriptionEvents(db);
  const routing=tenantRouting(db,{LORD_PRIVATE_BROWSER:'1',LORD_TENANT_OWNERS:'*',LORD_TENANT_LIVE:'1',LORD_TENANT_KEY:'x'.repeat(48)});
  const ai=aiControl(db,{model:'local',admin:()=>false});
  t.mock.timers.enable({apis:['setInterval']});
  let count=0,plans=0,reviews=0;
  const verify=input=>verifyResult({...input,ask:async(s,d,phase)=>{
    if(phase==='plan'){plans++;return '{"requirements":["The answer"]}'}
    if(++reviews===1)throw Object.assign(Error(),{code:'token_cap'});
    return '{"covered":true,"checks":[{"id":0,"ok":true,"quote":"42"}]}';
  }});
  const start=()=>agentJobs(db,product,{routing,authorize:ai.admit,verify});
  let jobs=start();
  studio(db,{jobs});
  t.after(async()=>{await jobs.stop();db.close()});
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url.endsWith('/capacity'))return Response.json({native:1,work:1,parallelTeam:1,shared:true,
      agents:0,privateSessions:0,starting:0,availableMiB:32000,canStartAgent:true,canStartPrivate:true,draining:false});
    count++;
    const r=JSON.parse(opts.body);
    return Response.json({taskId:r.taskId,workspaceId:owner,result:'42'});
  });
  const {id}=jobs.draft(owner,'Verify the answer to 6 times 7.',null,{requestId:'recover',run:true});
  t.mock.timers.tick(1000);await turn();
  const first=jobs.detail(owner,id);
  assert.equal(first.state,'paused');
  assert.equal(first.control.checkpoint.stage,'checked');
  assert.equal(first.result,'');
  assert.equal(checkpoints(db).read(id,'someone-else'),undefined);
  await jobs.stop();
  db.prepare("UPDATE agent_jobs SET state='running' WHERE id=?").run(id);
  jobs=start();
  assert.equal(jobs.detail(owner,id).state,'paused');
  const data={id,attempt:first.control.attempt,action:'resume',reviewed:true};
  await assert.rejects(jobs.control('someone-else',data));
  db.exec("CREATE TABLE IF NOT EXISTS task_reviews(id,owner,job,kind,detail,state,expires,created,decided)");
  db.prepare("INSERT INTO task_reviews VALUES('test',?,?,'tool','click','approved',1,1,1)").run(owner,id);
  await assert.rejects(jobs.control(owner,data),{code:'review_required'});
  await jobs.control(owner,{...data,effect:'unknown'});
  await assert.rejects(jobs.control(owner,{...data,effect:'confirmed'}));
  t.mock.timers.tick(1000);await turn();
  assert.equal(jobs.detail(owner,id).result,'42');
  assert.equal(count,1);
  assert.equal(plans,1);
  assert.equal(reviews,2);
  assert.equal(checkpoints(db).read(id,owner),undefined);
  assert.throws(()=>checkpoints(db).write({id,owner,updated:first.control.attempt},'draft',{raw:'stale'}));
});

test('a repaired draft survives an unavailable reviewer and cannot restart the edit loop',async()=>{
  let saved;
  const input={title:'Verify arithmetic',format:'txt',normalize:s=>s,raw:'Answer 41',
    checkpoint:(stage,data)=>{saved=structuredClone(data)}};
  let n=0;
  await verifyResult({...input,ask:async()=>{
    if(++n===1)return '{"requirements":["Correct number"]}';
    if(n===2)return '{"covered":true,"checks":[{"id":0,"ok":false,"quote":""}],"edits":[{"id":0,"from":"41","to":"42"}]}';
    throw Error('offline');
  }});
  assert.equal(saved.raw,'Answer 42');
  const result=await verifyResult({...input,saved,raw:saved.raw,ask:async(s,d,phase)=>{
    assert.equal(phase,'review');
    return '{"covered":true,"checks":[{"id":0,"ok":true,"quote":"42"}]}';
  }});
  assert.ok(result.report.repaired&&result.report.passed);
});

import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('a committed draft survives closing SQLite and is removed on cancellation',t=>{
  const dir=mkdtempSync(join(tmpdir(),'lord-recovery-'));
  const file=join(dir,'reopen.sqlite');
  let db=new DatabaseSync(file);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
  db.exec("CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state,updated); INSERT INTO agent_jobs VALUES('j','o','running',9)");
  checkpoints(db).write({id:'j',owner:'o',updated:9},'draft',{raw:'private'});
  db.close();
  db=new DatabaseSync(file);
  const cp=checkpoints(db);
  assert.equal(cp.read('j','o').raw,'private');
  assert.equal(cp.summary('j','o').raw,undefined);
  db.exec("UPDATE agent_jobs SET state='cancelled'");
  assert.equal(cp.read('j','o'),undefined);
});
