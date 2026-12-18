import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,createHmac} from 'node:crypto';
import {Readable} from 'node:stream';
import {setImmediate as turn} from 'node:timers/promises';
import {platform} from '../lib/platform.mjs';
import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {studio} from '../lib/studio.mjs';
import {engine} from '../lib/engine.mjs';
import {aiControl} from '../lib/ai-control.mjs';
import {agentPolicy} from '../lib/agent-policy.mjs';
import {keyOf} from '../infra/tenant/pool.mjs';

function setup(t){
  t.mock.timers.enable({apis:['Date','setInterval'],now:1700000000000});
  const db=new DatabaseSync(':memory:'),owner=randomUUID(),key='fixture';
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT);
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT,mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE inference_uses(user TEXT,period TEXT,state TEXT);
    CREATE TABLE posts(id TEXT PRIMARY KEY,user TEXT,body TEXT)`);
  db.prepare("INSERT INTO users VALUES(?,'owner')").run(owner);
  const product=platform(db,5);
  subscriptionEvents(db);
  const ai=aiControl(db,{admin:product.admin,model:'synthetic'});
  const routing={live:true,all:true,online:true,capacityKey:'fixture',allowed:()=>true,remember(){},
    route:()=>({url:'http://127.0.0.1:24191/run',key,isolated:true})};
  const {canUse}=engine(db,{product,ai,routing});
  const jobs=agentJobs(db,product,{mode:'web',routing,authorize:ai.admit});
  const worker=agentJobs(db,null,{mode:'worker',routing});
  const desk=studio(db,{jobs,canUse});
  const bridge=agentPolicy(db,{product,ai,key,live:true,canUse,browserEnabled:u=>canUse(u,'browser')});
  const project=desk.write(owner,{action:'project',name:'Temporary',memory:''}).id;
  const start=(continuity=true)=>desk.write(owner,{action:'start',title:'Summarize',role:'research',
    request:randomUUID(),project,continuity}).id;
  const restrict=(blocked,plan='Starter')=>db.prepare('INSERT OR REPLACE INTO engine_permissions VALUES(?,1,?)')
    .run(plan,JSON.stringify(blocked));
  const running=()=>{const id=start();db.prepare("UPDATE agent_jobs SET state='running' WHERE id=?").run(id);return id};
  const invoke=data=>{
    const raw=JSON.stringify({at:Date.now(),nonce:randomUUID(),owner:keyOf(owner),...data});
    const req=Readable.from([Buffer.from(raw)]);
    req.socket={remoteAddress:'127.0.0.1'};
    req.headers={host:'127.0.0.1:24417','x-lord-signature':createHmac('sha256',key).update('lord-ai-relay/1\n'+raw).digest('hex')};
    return bridge.serve(req);
  };
  const delivered=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url.endsWith('/capacity'))return Response.json({native:1,agents:0,privateSessions:0,starting:0,
      availableMiB:8192,canStartAgent:true,canStartPrivate:true,draining:false});
    const task=JSON.parse(options.body);
    delivered.push(task.taskId);
    return Response.json({taskId:task.taskId,workspaceId:task.workspaceId,result:'done'});
  });
  t.after(async()=>{await worker.stop();await jobs.stop();db.close()});
  return {db,owner,bridge,invoke,restrict,start,running,delivered,
    used:()=>product.entitlement(owner).agentUsed,
    state:id=>jobs.detail(owner,id).state,
    approve:id=>desk.write(owner,{action:'approve',id}),
    count:()=>db.prepare('SELECT count(*) n FROM ai_ledger').get().n,
    tick:async()=>{t.mock.timers.tick(1000);await turn()}};
}

test('the detached worker rechecks the active plan and refunds only work cancelled before launch',async t=>{
  const f=setup(t),thread=f.start();
  t.mock.timers.tick(1);
  const fresh=f.start(false);
  assert.equal(f.used(),2);
  f.restrict(['continuity']);
  await f.tick();
  assert.equal(f.state(thread),'cancelled');
  assert.equal(f.used(),1);
  await f.tick();
  assert.equal(f.state(fresh),'complete');
  const blocked=f.start(false);
  f.restrict(['research']);
  await f.tick();
  assert.equal(f.state(blocked),'cancelled');
  assert.deepEqual(f.delivered,[fresh]);
  assert.equal(f.used(),1);
  f.db.prepare("INSERT INTO billing_sources VALUES ('web','sub',?,1,'Business',?)").run(f.owner,Date.now()+600);
  const expired=f.start();
  await f.tick();
  assert.equal(f.state(expired),'cancelled');
  assert.equal(f.used(),1);
  f.db.prepare("INSERT INTO memberships VALUES (?,'Plus',NULL,NULL,NULL)").run(f.owner);
  const paid=f.start();
  await f.tick();
  assert.deepEqual(f.delivered,[fresh,paid]);
  assert.equal(f.used(),2);
});

test('role revocation blocks further select and suppresses in-flight replies while retaining their metered usage',async t=>{
  const f=setup(t);
  f.running();
  const {call}=await f.invoke({action:'select'});
  f.restrict(['research']);
  const revoked={allow:false,stopped:true,revoked:true};
  assert.deepEqual(await f.invoke({action:'select'}),revoked);
  const result={action:'result',call,detail:'',usage:{prompt_tokens:5,completion_tokens:3}};
  assert.deepEqual(await f.invoke(result),revoked);
  assert.equal(f.count(),1);
  assert.equal(f.used(),1);
  await assert.rejects(f.invoke(result),/forbidden/);
  assert.equal(f.count(),1);
});

test('a continuity change halts an already reviewed browser action and invalidates a pending ticket',async t=>{
  const f=setup(t),id=f.running();
  for(const approve of [true,false]){
    f.restrict([]);
    const {call}=await f.invoke({action:'select'});
    const {ticket}=await f.invoke({action:'result',call,browser:true,detail:'review'});
    if(approve)f.approve(ticket);
    f.restrict(['continuity']);
    const check={action:'decision',ticket,call};
    assert.deepEqual(await f.invoke(check),{allow:false,stopped:true,revoked:true});
    assert.equal(f.bridge.pending(f.owner,id),null);
    await assert.rejects(f.invoke(check),/forbidden/);
    t.mock.timers.tick(1);
  }
  assert.equal(f.count(),2);
  assert.ok(!f.bridge.activity(f.owner,id).some(x=>x.kind==='browser-released'));
});

const address='https://www.iana.org/help/example-domains';
async function open(f,id,opts={}){
  const {call,jobId}=await f.invoke({action:'select',bindBrowser:true});
  assert.equal(jobId,id);
  const detail=JSON.stringify([{action:opts.action??'open',targetUrl:address}]);
  const {ticket}=await f.invoke({action:'result',call,browser:true,detail});
  f.approve(ticket);
  assert.deepEqual(await f.invoke({action:'decision',call,ticket}),{allow:true});
  const next=await f.invoke({action:'select',bindBrowser:opts.bind??true});
  assert.equal(next.jobId,opts.bind===false?undefined:id);
  return {action:'finishOpen',call:next.call,ticket,url:address};
}
test('the native blank tab step consumes one approved job and exact URL without duplicating inference',async t=>{
  const f=setup(t),id=f.running();
  const first=await open(f,id);
  assert.deepEqual(await f.invoke(first),{allow:true});
  await assert.rejects(f.invoke(first),/forbidden/);
  assert.equal(f.count(),1);
  const more=await f.invoke({action:'select',bindBrowser:true});
  await assert.rejects(f.invoke({...first,call:more.call}),/forbidden/);
  assert.equal(f.count(),1);
});
test('a changed URL, ticket, different action, unbound selection, timeout or lost permission invalidates tab completion',async t=>{
  const f=setup(t),id=f.running();
  for(const change of [{url:'https://example.org/'},{ticket:randomUUID()}]){
    const next=await open(f,id);
    await assert.rejects(f.invoke({...next,...change}),/forbidden/);
    await assert.rejects(f.invoke(next),/forbidden/);
  }
  for(const options of [{action:'navigate'},{bind:false}]){
    await assert.rejects(f.invoke(await open(f,id,options)),/forbidden/);
  }
  const stale=await open(f,id);
  t.mock.timers.tick(45000);
  await assert.rejects(f.invoke(stale),/forbidden/);
  for(const feature of ['browser','continuity','research']){
    const next=await open(f,id);
    f.restrict([feature]);
    assert.equal((await f.invoke(next)).allow,false);
    f.restrict([]);
    await assert.rejects(f.invoke(next),/forbidden/);
  }
});

test('the relay carries the original ticket and reviewed destination through an OpenClaw blank-tab result',async t=>{
  const {modelBridge}=await import('../infra/tenant/pilot/host-model.mjs');
  const {once}=await import('node:events');
  const request=globalThis.fetch;
  const f=setup(t);
  f.running();
  let upstream=0,reviews=0;
  const relay=modelBridge({
    CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:'fixture',CHAT_MODEL:'synthetic'
  },async()=>{
    upstream++;
    const open={name:'browser',arguments:JSON.stringify({action:'open',targetUrl:address})};
    const message={role:'assistant',tool_calls:[{type:'function',id:'synthetic',function:open}]};
    return Response.json({choices:[{message}],usage:{prompt_tokens:17,completion_tokens:4}});
  },{policy:async d=>{
    const result=await f.invoke(d);
    if(result.ticket){reviews++;f.approve(result.ticket)}
    return result;
  }});
  relay.listen(0,'127.0.0.1');await once(relay,'listening');
  t.after(()=>relay.close());
  const history=[{role:'user',content:'Open '+address}];
  async function complete(){
    const res=await request('http://127.0.0.1:'+relay.address().port+'/v1/chat/completions',{
      method:'POST',headers:{'Content-Type':'application/json','x-lord-owner':keyOf(f.owner)},
      body:JSON.stringify({model:'lord-pilot',messages:history})});
    assert.equal(res.status,200);
    return (await res.json()).choices[0].message;
  }
  const first=await complete(),blank=first.tool_calls[0];
  assert.deepEqual(JSON.parse(blank.function.arguments),{action:'open',targetUrl:'about:blank'});
  history.push(first,{role:'tool',tool_call_id:blank.id,content:JSON.stringify({url:'about:blank',targetId:'TAB1'})});
  const next=await complete();
  assert.deepEqual(JSON.parse(next.tool_calls[0].function.arguments),{action:'navigate',targetId:'TAB1',targetUrl:address,timeoutMs:45000});
  assert.equal(reviews,1);
  assert.equal(upstream,1);
  assert.equal(f.count(),1);
});

test('a resume blocks browser access and old completion callbacks for the same job',async t=>{
  const f=setup(t),id=f.running();
  f.db.prepare('INSERT INTO task_controls(job,attempt) VALUES(?,1)').run(id);
  const selected=await f.invoke({action:'select'});
  f.db.prepare('UPDATE task_controls SET attempt=2,plan=? WHERE job=?').run(JSON.stringify({resume:true}),id);
  await assert.rejects(f.invoke({action:'result',call:selected.call,browser:true,detail:'review'}),/forbidden/);
  const current=await f.invoke({action:'select'});
  assert.equal(current.browserEnabled,false);
  f.restrict(['resume']);
  assert.equal((await f.invoke({action:'select'})).revoked,true);
});
