import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {agentPolicy} from '../lib/agent-policy.mjs';
import {randomUUID,createHash,createHmac} from 'node:crypto';
import {setImmediate as turn} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';
import {runRegistry} from '../infra/tenant/native-work.mjs';

test('stopping skill startup is scoped and preserves any completed team roles',async()=>{
  const r=runRegistry(),start=Promise.withResolvers(),checkpoint=[{role:'coding',text:'done'}];
  const calls=[];
  const held=r.prepare('owner','task',42,{
    checkpoint,launch:async fn=>{await start.promise;return fn({})},
    read:()=>calls.push('guide'),dispatch:()=>calls.push('turn')
  });
  assert.equal(await r.stop('other','task',42),false);
  assert.equal(await r.stop('owner','different',42),false);
  assert.equal(await r.stop('owner','task',41),false);
  assert.equal(await r.stop('owner','task',42),true);
  await assert.rejects(r.during('owner','next',43,()=>true,()=>1),/Busy/);
  start.resolve();
  assert.deepEqual(await held,{paused:true,checkpoint});
  assert.deepEqual(calls,[]);
  assert.equal(await r.stop('owner','task',42),false);
});

test('a failed guide lookup only becomes a pause after a confirmed preparation stop',async()=>{
  const r=runRegistry(),guide=Promise.withResolvers();
  const options={launch:fn=>fn({}),read:()=>guide.promise,dispatch:()=>assert.fail('unexpected turn')};
  const held=r.prepare('owner','task',1,options);
  assert.equal(await r.stop('owner','task',1),true);
  guide.reject(Error('guide unavailable'));
  assert.deepEqual(await held,{paused:true,checkpoint:[]});
  await assert.rejects(r.prepare('owner','task',2,options),/guide unavailable/);
  assert.equal(await r.stop('owner','task',2),false);
});

test('a skill already dispatched still requires a native abort receipt',async()=>{
  const r=runRegistry(),done=Promise.withResolvers();
  let aborts=0;
  const held=r.prepare('owner','task',1,{
    launch:fn=>fn({}),read:()=>({guide:'ready'}),
    dispatch:()=>r.during('owner','task',1,()=>{aborts++;return false},()=>done.promise)
  });
  await turn();
  assert.equal(await r.stop('owner','task',1),false);
  assert.equal(aborts,1);
  done.resolve('delivered');
  assert.deepEqual(await held,{result:'delivered'});
});

test('a cold regular run can stop before dispatch without touching any running session',async()=>{
  const r=runRegistry(),start=Promise.withResolvers();
  const held=r.prepare('member','task',72,{launch:async fn=>{await start.promise;return fn({})},
    dispatch:()=>assert.fail('unexpected dispatch')});
  assert.equal(await r.stop('member','task',71),false);
  assert.equal(await r.stop('member','task',72),true);
  start.resolve();
  assert.deepEqual(await held,{paused:true,checkpoint:[]});
  const next=r.prepare('member','task',73,{launch:fn=>fn({}),
    dispatch:()=>r.during('member','task',73,()=>false,()=> 'ok')});
  assert.equal(await r.stop('member','task',72),false);
  assert.deepEqual(await next,{result:'ok'});
});

for(const phase of ['resumed-analysis','guide','pre-model','plain-stop','already-admitted','old-worker','old-worker-admitted'])test('skill control during '+phase+' is attempt-bound and spends one credit',async t=>{
  const db=new DatabaseSync(':memory:'),owner=randomUUID();
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE usage_agent(user TEXT,request TEXT,work TEXT,month TEXT)`);
  db.prepare('INSERT INTO users VALUES(?)').run(owner);
  const old=process.env.AGENT_EXTENDED_PROTOCOL;
  process.env.AGENT_EXTENDED_PROTOCOL='1';
  const routing=tenantRouting(db,{LORD_PRIVATE_BROWSER:'1',LORD_TENANT_LIVE:'1',LORD_TENANT_OWNERS:'*',LORD_TENANT_KEY:'test-fixture-'.repeat(4)});
  t.mock.timers.enable({apis:['Date','setInterval'],now:1700000000000});
  const r=runRegistry(),guide=Promise.withResolvers(),tasks=[],sent=[];
  let select;
  const confirmed=[],oldWorker=phase.startsWith('old-worker'),already=phase.endsWith('admitted');
  t.mock.method(globalThis,'fetch',async(url,o)=>{
    if(String(url).endsWith('/capacity'))return Response.json({native:1,work:1,agents:0,privateSessions:0,starting:0,
      availableMiB:32768,canStartAgent:true,canStartPrivate:true,draining:false,shared:true});
    const job=JSON.parse(o.body),{workspaceId,taskId,attempt}=job;
    if(String(url).endsWith('/stop')){
      if(phase!=='guide')return Response.json({stopped:false},{status:409});
      return Response.json({stopped:await r.stop(workspaceId,taskId,attempt)});
    }
    tasks.push(job);
    if(phase!=='guide'){
      if(!already)await guide.promise;
      const result=await select();
      confirmed.push(result.stopped===true);
      if(already)await guide.promise;
      if(!result.stopped)sent.push(job.extra.direction);
      return Response.json({workspaceId,taskId,result:result.stopped?'old gateway refused':'delivered'});
    }
    const out=await r.prepare(workspaceId,taskId,attempt,{
      launch:fn=>fn({}),read:()=>guide.promise,
      dispatch:()=>r.during(workspaceId,taskId,attempt,()=>false,()=>{
        sent.push(job.extra.direction);return 'delivered';
      })
    });
    return Response.json({workspaceId,taskId,...out});
  });
  const jobs=agentJobs(db,{entitlement:()=>({agent:100,agentUsed:0})},{routing,mode:'worker'});
  t.after(async()=>{
    guide.resolve({guide:'ready'});await jobs.stop();db.close();
    if(old===undefined)delete process.env.AGENT_EXTENDED_PROTOCOL;else process.env.AGENT_EXTENDED_PROTOCOL=old;
  });
  const tick=async()=>{t.mock.timers.tick(1000);await turn()};
  const resuming=phase==='resumed-analysis';
  const {id}=jobs.draft(owner,'Draw a diagram',null,{run:true,requestId:'first',plan:resuming?{resume:true}:{skill:'diagram-maker'}});
  if(phase!=='guide'){
    db.exec('CREATE TABLE IF NOT EXISTS ai_tasks(job,owner); CREATE TABLE IF NOT EXISTS task_reviews(id TEXT PRIMARY KEY,owner,job,kind,detail,state,expires,created,decided)');
    db.prepare('INSERT INTO ai_tasks(job,owner) VALUES(?,?)').run(id,owner);
    const access=agentPolicy(db,{blockedTurn:oldWorker?jobs.blockedTurn:null,live:true,key:'fixture',product:{entitlement:()=>({code:'test'})},ai:{select:()=>({route:'test'})}});
    select=()=>{
      const who=createHash('sha256').update('lord-runtime-v1:'+owner).digest('hex');
      const body=Buffer.from(JSON.stringify({owner:who,action:'select',nonce:randomUUID(),at:Date.now()}));
      const mac=createHmac('sha256','fixture').update('lord-ai-relay/1\n').update(body).digest('hex');
      return access.serve(Object.assign([body],{socket:{remoteAddress:'127.0.0.1'},headers:{host:'127.0.0.1:24417','x-lord-signature':mac}}));
    };
  }
  await tick();
  const req={id,attempt:jobs.detail(owner,id).control.attempt,action:'steer',direction:'Change labels'};
  if(oldWorker)db.prepare('DELETE FROM task_skill_gates WHERE job=?').run(id);
  if(already){
    assert.deepEqual(confirmed,[false]);
    await assert.rejects(jobs.control(owner,req),/stop_unconfirmed/);
    assert.equal(jobs.detail(owner,id).control.stopping,undefined);
    guide.resolve();await turn();
    assert.equal(jobs.detail(owner,id).state,'complete');
    return;
  }
  if(phase==='plain-stop'||oldWorker)Object.assign(req,{action:'stop',direction:''});
  await jobs.control(owner,req);
  assert.equal(jobs.detail(owner,id).control.stopping,true);
  await assert.rejects(jobs.control(owner,req),/conflict/);
  assert.equal(jobs.detail(owner,id).state,'running');
  guide.resolve({guide:'ready'});await turn();
  if(phase==='plain-stop'||oldWorker){
    assert.equal(jobs.detail(owner,id).state,'paused');
    assert.deepEqual(confirmed,[true]);
    assert.deepEqual(sent,[]);
    assert.equal(jobs.detail(owner,id).control.stopping,undefined);
    await jobs.control(owner,{...req,action:'resume',direction:'Change labels',reviewed:true});
  }
  assert.equal(jobs.detail(owner,id).state,'queued');
  assert.deepEqual(sent,[]);
  await tick();
  assert.equal(jobs.detail(owner,id).state,'complete');
  assert.deepEqual(sent,['Change labels']);
  if(phase==='pre-model')assert.deepEqual(confirmed,[true,false]);
  assert.equal(tasks[1].taskId,id);
  assert.equal(tasks[1].extra.skill,resuming?undefined:'diagram-maker');
  assert.notEqual(tasks[1].attempt,req.attempt);
  assert.equal(db.prepare('SELECT count(*) n FROM usage_agent').get().n,1);
});

test('a native refusal permits a new explicit stop on the same open attempt only',async()=>{
  const r=runRegistry(),done=Promise.withResolvers();
  let calls=0;
  const result=r.during('a','job',73,()=>++calls===2,()=>done.promise);
  assert.deepEqual(await Promise.all([r.stop('a','job',73),r.stop('a','job',73)]),[false,false]);
  assert.equal(calls,1);
  assert.equal(await r.stop('a','job',72),false);
  assert.equal(await r.stop('a','job',73),true);
  assert.equal(calls,2);
  done.resolve('ignored');
  assert.deepEqual(await result,{paused:true});
  assert.equal(await r.stop('a','job',73),false);
});
