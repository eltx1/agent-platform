import {checkpoints} from '../lib/agent-checkpoints.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac,randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {setImmediate as turn} from 'node:timers/promises';
import {platform} from '../lib/platform.mjs';
import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {agentPolicy} from '../lib/agent-policy.mjs';
import {aiControl} from '../lib/ai-control.mjs';
import {studio} from '../lib/studio.mjs';
import {controls,validatePlan} from '../lib/task-controls.mjs';
import {finishPart,installTeam,teamBrief} from '../lib/team-turns.mjs';
import {keyOf} from '../infra/tenant/pool.mjs';
import {runRegistry,parallelTeam,teamReporter,subagentOperation,teamChild} from '../infra/tenant/native-work.mjs';
import {validRequest,teamObservation} from '../infra/tenant/native.mjs';
import {configFor} from '../infra/tenant/live/network.mjs';
import {teamTicketOf} from '../infra/tenant/pilot/host-model.mjs';
const lead='coding',team=['data','marketing'];
const part=role=>({role,focus:role===lead?'':'Only '+role,limit:8192,output:512});
const make=()=>({team,parts:[...team,lead].map(part)});
test('each lead owns its specialty within the same final call and the broker accepts a full brief',()=>{
  const input='س'.repeat(1500);
  for(const [role,field] of [['coding','software engineering'],['data','data analysis'],['research','research'],['marketing','marketing']]){
    const prompt=teamBrief(input,role);
    assert.ok(prompt.startsWith(input+'\n')&&prompt.length<=2000);
    assert.ok(prompt.includes('lead is the '+field));
    assert.match(prompt,/one integrated answer/);
  }
  assert.throws(()=>teamBrief(input,'platform'),/invalid/);
  assert.throws(()=>teamBrief(input+'x','data'),/invalid/);
});
test('role order, scope, limits, output and independent focus are checked before dispatch',()=>{
  const plan=make();
  validatePlan(plan,lead,()=>true);
  for(const p of [{role:'research'},{limit:0},{output:1e9},{focus:'x'.repeat(351)},{ticket:'fake'}]){
    const input=make();Object.assign(input.parts[0],p);
    assert.throws(()=>validatePlan(input,lead,()=>true));
  }
  assert.throws(()=>validatePlan({...plan,source:'gmail'},lead,()=>true));
  assert.throws(()=>validatePlan(plan,lead,key=>key!=='data'));
  assert.throws(()=>validatePlan(plan,lead,key=>key!=='team'));
});
test('gateway bootstrap reminders never hide a turn ticket and the upstream never receives one',()=>{
  const key='a'.repeat(64),body=[{role:'user',content:[{type:'text',text:'hello [[lord-team-'+key+']]'}]},
    {role:'user',content:'bootstrap reminder'}];
  assert.equal(teamTicketOf(body),key);
  assert.equal(body[0].content[0].text,'hello ');
  assert.equal(teamTicketOf(body),undefined);
});
function fixture(t,plan=make()){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE);
    INSERT INTO users VALUES('a','member'),('b','other');
    CREATE TABLE inference_uses(user,period,state);
    CREATE TABLE posts(id TEXT PRIMARY KEY,user,body);
    CREATE TABLE work(id TEXT PRIMARY KEY,user,mode,title,result,created);
    CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state,created,updated);
    CREATE TABLE agent_events(seq INTEGER PRIMARY KEY,job,created);
    CREATE TABLE agent_specialists(job TEXT PRIMARY KEY,specialist TEXT,sessionGroup TEXT);
    INSERT INTO work VALUES('j','a','agent','Check our assumptions',NULL,1);
    INSERT INTO agent_jobs VALUES('j','a','running',1,2);
    INSERT INTO agent_specialists VALUES('j','coding',NULL);`);
  const product=platform(db,5,null,{live:true,active:true});subscriptionEvents(db);
  studio(db,{});
  db.exec("INSERT INTO project_tasks(id,role) VALUES('j','coding')");
  const ai=aiControl(db,{model:'local',admin:()=>false});ai.admit('a','j',{code:'Starter'});
  const key=randomUUID(),readerKey=randomUUID(),registry=runRegistry();
  const ctl=controls(db,{live:true,transaction:fn=>fn(),owned:o=>{if(o!=='a')throw Error('not_found')},
    route:()=>({isolated:true,url:'http://127.0.0.1/run',key:'key'}),stillAllowed:()=>true,
    transport:async(_,options)=>{
      const p=JSON.parse(options.body);
      return Response.json({stopped:await registry.stop(p.workspaceId,p.taskId,p.attempt,p.part)});
    }});
  ctl.bind('j',plan);
  const grants=ctl.claim({id:'j',updated:2});
  const api=agentPolicy(db,{product,live:true,key,readerKey,ai,canUse:()=>true});
  async function post(raw,headers){
    const req=Readable.from([Buffer.from(raw)]);
    req.socket={remoteAddress:'127.0.0.1'};req.headers={host:'127.0.0.1:24417',...headers};
    return api.serve(req);
  }
  function signed(fields){
    const data=JSON.stringify({owner:keyOf('a'),nonce:randomUUID(),at:Date.now(),...fields});
    return post(data,{'x-lord-signature':createHmac('sha256',key).update('lord-ai-relay/1\n'+data).digest('hex')});
  }
  const reporter=(attempt,deliver=async post=>Response.json(await post()))=>teamReporter('a','j',attempt,readerKey,
    async(_,o)=>deliver(()=>post(o.body,o.headers),JSON.parse(o.body)));
  const invoke=(execute,abort=async()=>false,attempt=2,requested=grants)=>registry.parallel('a','j',attempt,group=>parallelTeam({
    plan:ctl.plan('j'),lead,grants:requested,group,messages:[{role:'user',content:'Review'}],
    session:role=>'user-'+role,execute,abort,finish:reporter(attempt)
  }));
  const select=(teamTicket,estimatedInput=500)=>signed({action:'select',teamTicket,estimatedInput});
  const settle=call=>signed({action:'result',call,usage:{prompt_tokens:100,completion_tokens:20},detail:''});
  const statuses=()=>ctl.info('j').control.parts.map(x=>x.state);
  return {db,ctl,product,grants,signed,registry,invoke,select,settle,reporter,statuses};
}
test('independent OpenClaw calls overlap, then combine once with metered and scoped receipts',async t=>{
  const f=fixture(t),active=[],both=Promise.withResolvers();
  const leadKey=f.grants.at(-1).ticket;
  await assert.rejects(f.select(leadKey));
  await assert.rejects(f.select(undefined));
  await assert.rejects(f.signed({owner:keyOf('b'),action:'select',teamTicket:leadKey,estimatedInput:1}));
  assert.doesNotMatch(JSON.stringify(f.ctl.info('j')),/ticket/);
  const result=f.invoke(async(role,user,msgs)=>{
    active.push(role);
    assert.equal(user,'user-'+role);
    const ticket=teamTicketOf(msgs);
    const {call,limit,browserEnabled}=await f.select(ticket,role==='data'?8100:500);
    assert.equal(browserEnabled,false);assert.equal(limit,role==='data'?92:512);
    await assert.rejects(f.select(ticket));
    if(role===lead){
      assert.match(JSON.stringify(msgs),/note-data/);
      assert.match(JSON.stringify(msgs),/note-marketing/);
    }else await both.promise;
    assert.equal((await f.settle(call)).allow,true);
    return 'note-'+role;
  });
  await turn();assert.deepEqual(active,team);assert.deepEqual(f.statuses(),['running','running','waiting']);
  both.resolve();
  assert.deepEqual(await result,{result:'note-coding'});
  assert.deepEqual(active,[...team,lead]);assert.deepEqual(f.statuses(),['done','done','done']);
  assert.equal(f.product.budget.balance('a','Starter').used,360);
  assert.deepEqual(f.ctl.info('j').control.parts.map(x=>x.used),[120,120,120]);
  assert.deepEqual(f.ctl.info('j').control.parts.map(x=>x.delivery),['session','session','lead']);
});
test('review flags are based on granted output for each role, never input, estimates or a second call',async t=>{
  const f=fixture(t),calls=[];
  const result=await f.invoke(async(role,_,msgs)=>{
    calls.push(role);
    const {call,limit}=await f.select(teamTicketOf(msgs),role==='data'?8100:500);
    const usage=role==='marketing'?{estimated_tokens:900}:{prompt_tokens:600,completion_tokens:limit};
    await f.signed({action:'result',call,detail:'',usage});
    return role===lead?'short reply ending in and':'note';
  });
  assert.deepEqual(result,{result:'short reply ending in and'});
  const parts=()=>f.ctl.info('j').control.parts;
  assert.deepEqual(parts().map(p=>p.replyLimitReached),[92,undefined,512]);
  assert.ok(parts().every(p=>!('input' in p)&&!('receipt' in p)));
  f.db.exec('UPDATE task_team_turns SET input=NULL');
  assert.deepEqual(parts().map(p=>p.replyLimitReached),[undefined,undefined,512]);
  assert.deepEqual(calls,[...team,lead]);
});
test('cancel a single role, never a sibling or a different attempt, retain the other assessment',async t=>{
  const f=fixture(t),release=Promise.withResolvers(),stops=[];
  const result=f.invoke(async(role,user,msgs)=>{
    const {call}=await f.select(teamTicketOf(msgs));
    if(role==='data')await release.promise;
    const approval=await f.settle(call);
    if(role==='data')assert.equal(approval.allow,false);
    if(role===lead){
      assert.doesNotMatch(JSON.stringify(msgs),/note-data/);
      assert.match(JSON.stringify(msgs),/note-marketing/);
    }
    return 'note-'+role;
  },async(role,user)=>{stops.push(user);release.resolve();return true});
  await turn();
  const request={action:'stop',id:'j',attempt:2,part:'data'};
  await assert.rejects(f.ctl.act('b',request));
  await assert.rejects(f.ctl.act('a',{...request,part:lead}));
  await assert.rejects(f.ctl.act('a',{...request,attempt:1}));
  assert.equal((await f.ctl.act('a',request)).stopped,true);
  assert.deepEqual(await result,{result:'note-coding'});
  assert.deepEqual(stops,['user-data']);assert.deepEqual(f.statuses(),['cancelled','done','done']);
  assert.equal(f.product.budget.balance('a','Starter').used,360);
});
test('budget refusal checkpoints the non-prefix sibling and resumption skips its paid turn',async t=>{
  const f=fixture(t),calls=[];
  async function execute(role,_,messages){
    calls.push(role);
    const {call,quota}=await f.select(teamTicketOf(messages),role==='data'?9000:500);
    if(quota)throw Error('Limit');
    await f.settle(call);return 'note-'+role;
  }
  assert.deepEqual(await f.invoke(execute),{paused:true});
  assert.deepEqual(f.statuses(),['limit','done','waiting']);
  f.ctl.paused({id:'j',owner:'a',updated:2});
  assert.deepEqual(f.ctl.info('j').control.done,['marketing']);
  await assert.rejects(f.ctl.act('a',{id:'j',attempt:2,action:'resume',reviewed:true,limits:[99999,8192,8192]}));
  await f.ctl.act('a',{id:'j',attempt:2,action:'resume',reviewed:true,limits:[16384,8192,8192]});
  assert.equal(f.ctl.plan('j').parts[0].limit,16384);
  f.db.prepare("UPDATE agent_jobs SET state='running',updated=3").run();
  const grants=f.ctl.claim({id:'j',updated:3});
  assert.deepEqual(grants.map(x=>x.role),['data','coding']);
  await assert.rejects(f.select(f.grants[0].ticket));
  assert.deepEqual(await f.invoke(execute,undefined,3,grants),{result:'note-coding'});
  assert.deepEqual(calls,['data','marketing','data','coding']);
});
test('whole-team pause keeps the owner lock until all outstanding turns settle',async t=>{
  const f=fixture(t),release=Promise.withResolvers();
  const run=f.invoke(async(role,_,msgs)=>{
    const {call}=await f.select(teamTicketOf(msgs));
    await release.promise;await f.settle(call);return role;
  });
  await turn();
  assert.equal(await f.registry.stop('a','j',2),true);
  await assert.rejects(f.registry.during('a','other',3,()=>false,()=>{}),/Busy/);
  release.resolve();assert.deepEqual(await run,{paused:true});
  assert.deepEqual(f.statuses(),['done','done','waiting']);
});

test('an unrelated owner callback cannot reserve against an ACP claim or reuse its receipt',async t=>{
  const f=fixture(t,{acp:true});
  const {acpTicket}=f.grants;
  assert.match(acpTicket,/^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(f.ctl.info('j')).includes(acpTicket));
  await assert.rejects(f.select(undefined),/forbidden/);
  await assert.rejects(f.select('f'.repeat(64)),/forbidden/);
  await assert.rejects(f.signed({owner:keyOf('b'),action:'select',teamTicket:acpTicket,estimatedInput:80}));
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM token_calls').get().n,0);
  const {call,browserEnabled}=await f.select(acpTicket);
  assert.equal(browserEnabled,false);
  await assert.rejects(f.select(acpTicket),/forbidden/);
  await f.settle(call);
  await assert.rejects(f.select(acpTicket),/forbidden/);
  assert.deepEqual({...f.db.prepare('SELECT count(*) AS n,sum(charged) AS total FROM token_calls').get()},{n:1,total:120});
  const next=f.ctl.claim({id:'j',updated:3});
  assert.notEqual(next.acpTicket,acpTicket);
  await assert.rejects(f.select(acpTicket),/forbidden/);
  assert.ok((await f.select(next.acpTicket)).call);
});

const teamHello={features:{methods:['tools.invoke','agent.wait','sessions.describe','sessions.abort']}};
const nativeTask={action:'team.spawn',role:'data',parent:'a'.repeat(64),task:'[[lord-team-'+'b'.repeat(64)+']]\nReview'};
const childRef=role=>({key:'agent:'+role+':subagent:'+randomUUID(),runId:randomUUID()});
function spawnReply({key,runId}){
  return {ok:true,source:'core',toolName:'sessions_spawn',output:{details:{
    status:'accepted',childSessionKey:key,runId,mode:'run',context:'isolated',expectsCompletionMessage:false,
    resolvedRuntime:'openclaw',resolvedModel:'pilot/lord-pilot'
  }}};
}

test('only the internal dispatcher can spawn, and only the broker can address child operations',async()=>{
  const token='a'.repeat(64);
  const cfg=configFor(token,[],null,false,false,true);
  assert.deepEqual(cfg.gateway.tools.allow,['sessions_spawn']);
  assert.deepEqual(cfg.agents.entries.delegator.tools.allow,['sessions_spawn']);
  assert.equal(cfg.agents.defaults.subagents.maxSpawnDepth,1);
  assert.deepEqual(cfg.agents.defaults.subagents.allowAgents,[]);
  assert.deepEqual(cfg.tools.subagents.tools.deny,['*']);
  for(const id of ['platform','coding','research','data','marketing'])
    assert.deepEqual(cfg.agents.entries[id].tools.allow,['session_status','browser']);
  for(const args of [[['example.org']],[[],null,'web'],[[],null,false,true]]){
    const other=configFor(token,...args);
    assert.equal(other.agents.entries.delegator,undefined);
    assert.equal(other.tools.allow.includes('sessions_spawn'),false);
  }
  for(const action of ['team.spawn','team.wait','team.stop'])
    assert.equal(validRequest({...nativeTask,action,workspaceId:randomUUID()}),false);
  await assert.rejects(subagentOperation({...nativeTask,role:'dialog'},teamHello,assert.fail),/Invalid child role/);
});

test('native RPC accepts only a quiet isolated run, its exact session and visible text, never internal fields',async()=>{
  const ref=childRef('data'),sessionId=randomUUID(),runId=ref.runId;
  const spawn=await subagentOperation(nativeTask,teamHello,async(method,params)=>{
    assert.equal(method,'tools.invoke');
    assert.equal(params.name,'sessions_spawn');
    assert.equal(params.agentId,'delegator');
    assert.equal(params.sessionKey,'agent:delegator:lord-team:'+nativeTask.parent);
    assert.equal(params.args.context,'isolated');
    assert.equal(params.args.expectsCompletionMessage,false);
    assert.equal(params.args.runTimeoutSeconds,90);
    return spawnReply(ref);
  });
  assert.deepEqual(spawn,ref);
  const job={action:'team.wait',role:'data',...ref};
  const receipt={runId,sessionId,terminalDisposition:'visible',effective:{provider:'pilot',model:'lord-pilot'},successfulToolNames:[]};
  const data={runId,status:'ok',stopReason:'stop',terminalReceipt:receipt,terminalReply:{disposition:'visible',text:'Verified'},secret:'hidden'};
  const session={sessionId,agentId:'data',key:ref.key,createdVia:'spawn',createdActor:{id:'delegator'},spawnDepth:1,subagentRole:'leaf',abortedLastRun:false};
  const read=(result=data,entry=session)=>subagentOperation(job,teamHello,async(method,params)=>{
    if(method==='agent.wait'){assert.equal(params.runId,ref.runId);return result}
    assert.equal(method,'sessions.describe');assert.equal(params.key,ref.key);
    return {session:entry};
  });
  assert.deepEqual(await read(),{text:'Verified'});
  assert.deepEqual(await read({runId,status:'timeout'}),{pending:true});
  for(const entry of [{sessionId:randomUUID()},{key:childRef('data').key},{createdActor:{id:'main'}},{spawnDepth:2},{abortedLastRun:true}])
    await assert.rejects(read(data,{...session,...entry}),/Unverified child session/);
  for(const result of [{runId:randomUUID()},{status:'error'},{terminalReceipt:{...receipt,successfulToolNames:['browser']}},
    {terminalReply:{disposition:'hidden',text:'internal'}}])
    await assert.rejects(read({...data,...result}));
  await assert.rejects(subagentOperation({...job,role:'marketing'},teamHello,assert.fail),/Invalid child reference/);
  await assert.rejects(subagentOperation(nativeTask,teamHello,async()=>spawnReply(childRef('coding'))),/Unverified spawn/);
});

test('OpenClaw terminal projection drops the abort flag but proves the exact done run and end time',async()=>{
  const {key,runId}=childRef('data'),sessionId=randomUUID(),endedAt=1797869913428;
  const job={action:'team.wait',role:'data',key,runId};
  const proof={runId,status:'ok',stopReason:'stop',endedAt,terminalReply:{disposition:'visible',text:'confirmed'},
    terminalReceipt:{runId,sessionId,terminalDisposition:'visible',effective:{provider:'pilot',model:'lord-pilot'},successfulToolNames:[]}};
  const done={key,sessionId,agentId:'data',createdVia:'spawn',createdActor:{id:'delegator'},subagentRole:'leaf',
    spawnDepth:1,status:'done',lastRunId:runId,endedAt};
  const read=(session,stages=[])=>subagentOperation(job,teamHello,async method=>
    method==='agent.wait'?proof:{session},phase=>stages.push(phase));
  const stages=[];
  assert.deepEqual(await read(done,stages),{text:'confirmed'});
  assert.equal(stages.at(-1),'completed_run');
  for(const change of [{abortedLastRun:true},{abortedLastRun:null},{status:'killed'},{status:'failed'},{status:'timeout'},
    {status:'interrupted'},{lastRunId:randomUUID()},{lastRunError:'failed'},{sessionId:randomUUID()},
    {lastRunId:randomUUID(),abortedLastRun:false},{status:'failed',abortedLastRun:false}]){
    await assert.rejects(read({...done,...change}),/Unverified child session/);
  }
  // Missing data must not be treated as success. Reveal the real proof
  // only after replaying several incomplete snapshots of the same child.
  const partial=[{lastRunId:undefined},{status:undefined},{endedAt:undefined},{endedAt:endedAt-1},{}];
  let checks=0;
  assert.deepEqual(await subagentOperation(job,teamHello,async method=>
    method==='agent.wait'?proof:{session:{...done,...partial[checks++]}}),{text:'confirmed'});
  assert.equal(checks,5);
});

test('parallel native children settle once before synthesis and expose only method and elapsed time',async t=>{
  const f=fixture(t),release=Promise.withResolvers(),children=new Map(),parent='a'.repeat(64);
  const run=f.registry.parallel('a','j',2,group=>parallelTeam({
    plan:f.ctl.plan('j'),lead,grants:f.grants,messages:[{role:'user',content:teamBrief('Review',lead)}],group,
    session:role=>role===lead?parent:'b'.repeat(64),abort:assert.fail,finish:f.reporter(2),
    invoke:async job=>{
      const {role}=job;
      if(job.action==='team.spawn'){
        assert.equal(job.parent,parent);
        assert.ok(job.task.includes('Only '+role));
        const {call}=await f.select(teamTicketOf([{role:'user',content:job.task}]));
        const ref=childRef(role);
        children.set(role,{ref,call});
        return ref;
      }
      assert.equal(job.action,'team.wait');
      const {ref,call}=children.get(role);
      assert.equal(job.runId,ref.runId);
      await release.promise;
      await f.settle(call);
      return {text:'note-'+role};
    },
    execute:async(role,user,messages)=>{
      assert.equal(role,lead);
      assert.equal(user,parent);
      assert.match(messages.at(-1).content,/lead is the software engineering/);
      assert.match(JSON.stringify(messages),/note-data/);
      assert.match(JSON.stringify(messages),/note-marketing/);
      const {call}=await f.select(teamTicketOf(messages));
      await f.settle(call);
      return 'synthesis';
    }
  }));
  await turn();
  assert.deepEqual(f.statuses(),['running','running','waiting']);
  release.resolve();
  assert.deepEqual(await run,{result:'synthesis'});
  const parts=f.ctl.info('j').control.parts;
  assert.deepEqual(parts.map(p=>p.delivery),['subagent','subagent','lead']);
  assert.ok(parts.every(p=>Number.isSafeInteger(p.elapsedMs)&&p.elapsedMs>=0&&p.used===120));
  assert.doesNotMatch(JSON.stringify(parts),/ticket|runId|sessionKey|agent:data/);
});

test('a missing feature permits independent sessions, an unknown dispatch or failed child never replays',async()=>{
  const unsupported=await subagentOperation(nativeTask,{features:{methods:[]}},assert.fail);
  const params={role:'data',parent:nativeTask.parent,prompt:[{role:'user',content:nativeTask.task}],
    abort:assert.fail,fallback:async()=>{throw Error('unexpected replay')}};
  const legacy=teamChild({...params,invoke:async()=>unsupported,fallback:async()=>'legacy'});
  assert.equal(await legacy.run(),'legacy');assert.equal(legacy.mode(),'session');
  await assert.rejects(teamChild({...params,invoke:async()=>{throw Error('connection lost')}}).run(),/connection lost/);
  const ref=childRef('data'),events=[];
  const timed=teamChild({...params,now:(()=>{let n=0;return ()=>n+=100000})(),invoke:async job=>{
    events.push(job.action);
    if(job.action==='team.spawn')return ref;
    assert.equal(job.runId,ref.runId);return {stopped:true};
  }});
  await assert.rejects(timed.run(),/timeout/);
  assert.deepEqual(events,['team.spawn','team.stop']);
});

test('a stop during registration aborts the exact child once and a paused team cannot reserve a new call',async t=>{
  const hold=Promise.withResolvers(),ref=childRef('data'),events=[];
  const child=teamChild({role:'data',parent:nativeTask.parent,prompt:[{role:'user',content:nativeTask.task}],
    abort:assert.fail,fallback:assert.fail,invoke:async job=>{
      events.push(job.action);
      if(job.action==='team.spawn')return hold.promise;
      if(job.action==='team.wait')throw Error('cancelled');
      assert.equal(job.key,ref.key);assert.equal(job.runId,ref.runId);
      return {stopped:true};
    }});
  const running=child.run(),stopping=child.stop();
  hold.resolve(ref);
  assert.equal(await stopping,true);
  await assert.rejects(running,/cancelled/);
  assert.equal(events.filter(x=>x==='team.stop').length,1);
  const f=fixture(t);
  f.db.exec("UPDATE task_controls SET pending='' WHERE job='j'");
  await assert.rejects(f.select(f.grants[0].ticket));
  assert.equal(f.product.budget.balance('a','Starter').used,0);
});

test('delayed terminal and session publication re-read one exact run without replay or a second grant',async()=>{
  const ref=childRef('data'),sessionId=randomUUID(),{runId,key}=ref;
  const actions=[];
  let calls=0,describes=0;
  const rpc=async method=>{
    if(method==='agent.wait'){
      const result={runId,status:'ok',stopReason:'stop'};
      if(++calls===1)return result;
      return {...result,terminalReceipt:{runId,sessionId,terminalDisposition:'visible',
        effective:{provider:'pilot',model:'lord-pilot'},successfulToolNames:[]},
        terminalReply:{disposition:'visible',text:'checked'}};
    }
    assert.equal(method,'sessions.describe');
    return ++describes===1?{}:{session:{key,sessionId,agentId:'data',createdVia:'spawn',
      createdActor:{id:'delegator'},subagentRole:'leaf',spawnDepth:1,abortedLastRun:false}};
  };
  const child=teamChild({role:'data',parent:nativeTask.parent,prompt:[{role:'user',content:nativeTask.task}],
    abort:assert.fail,fallback:assert.fail,invoke:async job=>{
      actions.push(job.action);
      if(job.action==='team.spawn')return ref;
      assert.equal(job.key,key);assert.equal(job.runId,runId);
      if(actions.length===2)throw Error('Gateway unavailable');
      return subagentOperation(job,teamHello,rpc);
    }});
  assert.equal(await child.run(),'checked');
  assert.deepEqual(actions,['team.spawn','team.wait','team.wait']);
  assert.equal(calls,2);assert.equal(describes,2);
});

test('persistent observation failure stops only the known child after bounded reads',async()=>{
  const ref=childRef('data'),actions=[];
  const child=teamChild({role:'data',parent:nativeTask.parent,prompt:[{role:'user',content:nativeTask.task}],
    abort:assert.fail,fallback:assert.fail,invoke:async job=>{
      actions.push(job.action);
      if(job.action==='team.spawn')return ref;
      assert.equal(job.key,ref.key);assert.equal(job.runId,ref.runId);
      return job.action==='team.stop'?{stopped:true}:{settling:true};
    }});
  await assert.rejects(child.run(),/observation unavailable/);
  assert.deepEqual(actions,['team.spawn',...Array(4).fill('team.wait'),'team.stop']);
});


test('no retry on conflicting evidence, even in an otherwise incomplete snapshot',async()=>{
  const ref=childRef('data'),sessionId=randomUUID(),job={action:'team.wait',role:'data',...ref};
  const {runId,key}=ref;
  const terminalReceipt={runId,sessionId,terminalDisposition:'visible',
    effective:{provider:'pilot',model:'lord-pilot'},successfulToolNames:[]};
  const result={runId,status:'ok',stopReason:'stop',terminalReceipt,terminalReply:{disposition:'visible',text:'private'}};
  for(const [change,phase] of [
    [{terminalReceipt:undefined,terminalReply:{disposition:'hidden'}},'reply'],
    [{stopReason:'length'},'length'],
    [{terminalReply:undefined,terminalReceipt:{...terminalReceipt,successfulToolNames:['browser']}},'receipt'],
    [{terminalReply:undefined,terminalReceipt:{...terminalReceipt,runId:randomUUID()}},'receipt'],
    [{},'session']
  ]){
    const reads=[],observed=[];
    await assert.rejects(subagentOperation(job,teamHello,async method=>{
      reads.push(method);
      if(method==='agent.wait')return {...result,...change};
      return {session:{sessionId,key,agentId:'data',createdActor:{id:'someone_else'}}};
    },step=>observed.push(step)),/Unverified child/);
    assert.equal(observed.at(-1),phase);
    assert.deepEqual(reads,phase==='session'?['agent.wait','sessions.describe']:['agent.wait']);
  }
});

test('one pre-dispatch refusal keeps the same assignment, cancellation prevents another spawn',async()=>{
  const ref=childRef('data');
  for(const cancel of [false,true]){
    const jobs=[],starting=Promise.withResolvers();
    const child=teamChild({role:'data',parent:nativeTask.parent,prompt:[{role:'user',content:nativeTask.task}],
      abort:assert.fail,fallback:assert.fail,invoke:async job=>{
        jobs.push(job);
        if(jobs.length===1){starting.resolve();return {starting:true}}
        if(job.action==='team.spawn')return ref;
        assert.equal(job.action,'team.wait');
        return {text:'received'};
      }});
    const running=child.run();
    await starting.promise;
    if(cancel){
      const stopped=child.stop();
      await assert.rejects(running,/Cancelled|unavailable/);
      assert.equal(await stopped,false);
      assert.equal(jobs.length,1);
    }else{
      assert.equal(await running,'received');
      assert.deepEqual(jobs.map(j=>j.action),['team.spawn','team.spawn','team.wait']);
      assert.deepEqual(jobs[0],jobs[1]);
    }
  }
});

test('team timing and proof failures expose only allowlisted stages and bounded numeric durations',async()=>{
  const lines=[],record=line=>lines.push(line);
  const run=metrics=>teamObservation('team.wait',async()=>({data:{text:'private'},metrics}),record);
  assert.deepEqual(await run({phase:'session',waits:3,describes:2,waitMs:71,describeMs:5,lag:'session_pending'}),{text:'private'});
  await assert.rejects(run({phase:'receipt',failure:'invalid',raw:'private'}),/Unverified/);
  await assert.rejects(run({phase:'private',failure:'unavailable',lag:'private',waitMs:'private',describes:-1}),/Gateway unavailable/);
  assert.doesNotMatch(lines.join(''),/private|raw/);
  const samples=lines.map(line=>JSON.parse(line.replace(/^lord-team /,'')));
  assert.deepEqual(samples.map(s=>s.outcome),['ok','invalid','transport']);
  assert.deepEqual(samples.map(s=>s.phase),['session','receipt',undefined]);
  assert.equal(samples[0].waitMs,71);assert.equal(samples[0].describeMs,5);
  assert.equal(samples[0].lag,'session_pending');
  assert.equal(samples[2].describes,undefined);
  assert.ok(samples.every(s=>Number.isSafeInteger(s.elapsedMs)));
});

test('concurrent sibling callbacks merge against the current plan and reject altered checkpoints before resume',async t=>{
  const f=fixture(t),original=f.ctl.plan('j');
  for(const {role,ticket} of f.grants.slice(0,2)){
    const {call}=await f.select(ticket);await f.settle(call);
    assert.equal(finishPart(f.db,'j',2,original,{attempt:2,ticket,text:role}).outcome,'done');
  }
  const saved=f.ctl.plan('j');
  assert.deepEqual(saved.checkpoint.map(x=>x.role),team);
  f.ctl.paused({id:'j',owner:'a',updated:2});
  const request={id:'j',attempt:2,action:'resume',reviewed:true};
  const change=plan=>f.db.prepare("UPDATE task_controls SET plan=? WHERE job='j'").run(JSON.stringify(plan));
  const [one,two]=saved.checkpoint;
  for(const checkpoint of [[],[one],[one,one],[one,{...two,text:'edited'}],[one,{...two,role:lead}]]){
    change({...saved,checkpoint});
    await assert.rejects(f.ctl.act('a',request),{status:409});
  }
  change(null);
  await assert.rejects(f.ctl.act('a',request),{status:409});
  change(saved);
  await f.ctl.act('a',request);
  assert.equal(f.db.prepare('SELECT count(*) n FROM task_team_turns').get().n,3);
  assert.deepEqual(f.ctl.claim({id:'j',updated:3}).map(g=>g.role),[lead]);
});
test('a metered signed lead delivery survives a lost main response, with no partial or cross-owner reuse',async t=>{
  for(const text of ['verified result','x'.repeat(3600),'y'.repeat(3601)]){
    const f=fixture(t),points=checkpoints(f.db);
    const result=await f.invoke(async(role,user,msgs)=>{
      const {call}=await f.select(teamTicketOf(msgs));await f.settle(call);
      return role===lead?text:role;
    });
    assert.deepEqual(result,{result:text});
    assert.equal(points.read('j','b'),undefined);
    assert.deepEqual(points.read('j','a'),text.length<3600?{raw:text}:undefined);
    assert.equal(f.db.prepare('SELECT count(*) n FROM token_calls').get().n,3);
    f.db.exec("UPDATE agent_jobs SET state='complete'");
    assert.equal(points.read('j','a'),undefined);
  }
});

test('old signed child receipts are pinned on first reuse and a pending stop never stores a lead draft',async t=>{
  const f=fixture(t),points=checkpoints(f.db);
  await f.invoke(async(role,_,msgs)=>{
    const {call}=await f.select(teamTicketOf(msgs));await f.settle(call);
    if(role===lead)f.db.exec("UPDATE task_controls SET pending='stop' WHERE job='j'");
    return role;
  });
  assert.equal(points.read('j','a'),undefined);
  assert.deepEqual(f.statuses(),['done','done','done']);
  f.db.exec("ALTER TABLE task_team_turns DROP COLUMN digest");
  installTeam(f.db);installTeam(f.db);
  f.db.exec("UPDATE task_controls SET pending=NULL WHERE job='j'");
  f.ctl.paused({id:'j',owner:'a',updated:2});
  await f.ctl.act('a',{id:'j',attempt:2,action:'resume',reviewed:true});
  assert.equal(f.db.prepare('SELECT count(*) n FROM task_team_turns WHERE length(digest)=64').get().n,2);
  const altered=f.ctl.plan('j');
  altered.checkpoint[0].text='different';
  f.db.prepare('UPDATE task_controls SET plan=?').run(JSON.stringify(altered));
  assert.throws(()=>f.ctl.claim({id:'j',updated:3}),{status:409});
  assert.equal(f.db.prepare('SELECT count(*) n FROM task_team_turns').get().n,3);
});

test('lower automatic role budgets constrain the complete input and output at each signed reservation',async t=>{
  const plan=make();
  for(const p of plan.parts)p.limit=32768;
  const f=fixture(t,plan);
  f.db.exec(`CREATE TABLE IF NOT EXISTS agent_adaptive(job TEXT PRIMARY KEY,level TEXT);
    INSERT INTO agent_adaptive(job,level) VALUES('j','extended');
    UPDATE runtime_policy SET settings=json_set(settings,'$.specialist',8192,'$.lead',16384)`);
  const [first,second,leader]=f.grants;
  const denied=await f.select(first.ticket,9000);
  assert.equal(denied.quota,true);
  assert.equal(f.db.prepare('SELECT count(*) n FROM token_calls').get().n,0);
  assert.equal(f.ctl.info('j').control.parts[0].available,8192);
  const child=await f.select(second.ticket,8100);
  assert.equal(child.limit,92);
  await f.settle(child.call);
  finishPart(f.db,'j',2,plan,{attempt:2,ticket:second.ticket,text:'note'});
  // A completed sibling is reusable. Simulate a separate lead reservation
  // by explicitly excluding the blocked part on a fresh attempt.
  f.ctl.paused({id:'j',owner:'a',updated:2});
  await f.ctl.act('a',{id:'j',attempt:2,action:'resume',reviewed:true});
  f.db.exec("UPDATE agent_jobs SET state='running',updated=3 WHERE id='j'");
  const retry=f.ctl.claim({id:'j',updated:3});
  assert.deepEqual(retry.map(r=>r.role),[first.role,leader.role]);
  await f.ctl.act('a',{id:'j',attempt:3,action:'stop',part:first.role});
  const synthesis=await f.select(retry[1].ticket,16300);
  assert.equal(synthesis.limit,84);
  assert.equal(f.db.prepare("SELECT reserved FROM token_calls WHERE status='held'").get().reserved,16384);
});

test('automatic role budgets keep earlier usage across a downgrade and reject an oversized lead without a hold',async t=>{
  const plan=make();
  for(const p of plan.parts)p.limit=16384;
  const f=fixture(t,plan);
  f.db.exec(`CREATE TABLE IF NOT EXISTS agent_adaptive(job TEXT PRIMARY KEY,level TEXT);
    INSERT INTO agent_adaptive(job,level) VALUES('j','complex');
    UPDATE runtime_policy SET settings=json_set(settings,'$.specialist',16384,'$.lead',16384)`);
  for(const [i,{ticket}] of f.grants.slice(0,2).entries()){
    const child=await f.select(ticket,500);
    await f.settle(child.call); // 120 actual tokens per specialist
    finishPart(f.db,'j',2,plan,{attempt:2,ticket,text:i?'saved':''});
  }
  f.ctl.paused({id:'j',owner:'a',updated:2});
  await f.ctl.act('a',{id:'j',attempt:2,action:'resume',reviewed:true});
  f.db.exec(`UPDATE agent_jobs SET state='running',updated=3 WHERE id='j';
    UPDATE runtime_policy SET settings=json_set(settings,'$.specialist',8192,'$.lead',8192)`);
  const [retry,leader]=f.ctl.claim({id:'j',updated:3});
  const child=await f.select(retry.ticket,8000);
  assert.equal(child.limit,72);
  await f.settle(child.call);
  finishPart(f.db,'j',3,f.ctl.plan('j'),{attempt:3,ticket:retry.ticket,text:'retried'});
  assert.equal((await f.select(leader.ticket,8192)).quota,true);
  assert.equal(f.db.prepare("SELECT count(*) n FROM token_calls WHERE status='held'").get().n,0);
  assert.equal(f.ctl.info('j').control.parts.at(-1).available,8192);
});

test('manual role budgets stay independent and auto upgrades cannot enlarge a planned grant',async t=>{
  const plan=make();
  plan.parts[0].limit=16384;
  const manual=fixture(t,plan);
  manual.db.exec("UPDATE runtime_policy SET settings=json_set(settings,'$.specialist',8192)");
  assert.equal((await manual.select(manual.grants[0].ticket,9000)).limit,512);
  const auto=fixture(t);
  auto.db.exec(`CREATE TABLE IF NOT EXISTS agent_adaptive(job TEXT PRIMARY KEY,level TEXT);
    INSERT INTO agent_adaptive(job,level) VALUES('j','extended');
    UPDATE runtime_policy SET settings=json_set(settings,'$.specialist',32768)`);
  assert.equal((await auto.select(auto.grants[1].ticket,8100)).limit,92);
});
