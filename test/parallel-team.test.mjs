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
import {keyOf} from '../infra/tenant/pool.mjs';
import {runRegistry,parallelTeam,teamReporter} from '../infra/tenant/native-work.mjs';
import {teamTicketOf} from '../infra/tenant/pilot/host-model.mjs';
const lead='coding',team=['data','marketing'];
const part=role=>({role,focus:role===lead?'':'Only '+role,limit:8192,output:512});
const make=()=>({team,parts:[...team,lead].map(part)});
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
  const reporter=attempt=>teamReporter('a','j',attempt,readerKey,async(_,o)=>Response.json(await post(o.body,o.headers)));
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
