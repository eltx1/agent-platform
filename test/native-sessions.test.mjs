import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {studio} from '../lib/studio.mjs';
import {engine} from '../lib/engine.mjs';
import {ensureOperations} from '../lib/operations.mjs';
import {validRequest,queryNative} from '../infra/tenant/native.mjs';
import {projectSession,cleanSession} from '../infra/tenant/native-sessions.mjs';

const user={id:randomUUID()},other={id:randomUUID()},role='data',sessionGroup='a'.repeat(64);
const request={action:'session.status',role,sessionGroup,workspaceId:user.id};
const key='agent:data:openai-user:'+createHash('sha256').update(JSON.stringify(['project',user.id,role,sessionGroup])).digest('hex');
const secret='private-transition',sessionId='internal-id';
const save=(revision,setting,value)=>({...request,action:'session.change',revision,setting,value});
const serialized=Function('return ('+projectSession.toString()+')')();
function fixture(){
  const session={key,sessionId,agentId:role,status:'done',updatedAt:1710000000000,lifecycleRevision:'rev',model:secret,
    contextTokens:7000,totalTokens:500,thinkingLevels:[{id:'low',label:secret},{id:secret},{id:'high'}]};
  const branches=[{leafEntryId:'a-tip',active:true,headline:secret,messageCount:4,updatedAt:'2026-01-01T12:00:00.000Z'}];
  const history={sessionKey:key,sessionId,pendingInputs:{items:[],total:0},messages:[
    {role:'user',content:secret,timestamp:1700000000000,__openclaw:{id:'user-entry'}},
    {role:'assistant',content:secret,timestamp:1700000000010,__openclaw:{id:'assistant-entry'}},
    {role:'tool',content:secret,timestamp:1700000000020,__openclaw:{id:'tool-entry'}}]};
  const calls=[];
  async function rpc(method,p){
    calls.push([method,p]);
    if((p.sessionKey??p.key)!==key||p.agentId!==role)throw Error('wrong route');
    switch(method){
      case 'sessions.describe':return {session:structuredClone(session)};
      case 'sessions.branches.list':return {branches};
      case 'chat.history':
        if(p.sessionId!==undefined&&p.messageId===undefined)throw Error('sessionId requires messageId');
        return history;
      case 'sessions.compact':return {ok:true,key,compacted:false,kept:4};
      case 'sessions.patch':
        session.thinkingLevel=p.thinkingLevel??undefined;
        return {ok:true,key,entry:session};
      case 'sessions.rewind':
        history.messages.length=0;
        branches[0].active=false;
        return {editorText:secret,editorAttachments:[secret]};
      case 'sessions.branches.switch':
        branches[0].active=true;
        return {};
      case 'sessions.goal.clear':case 'sessions.goal.update':
        if(p.action)session.goal.status=p.action==='pause'?'paused':'complete';
        else delete session.goal;
        return {action:p.action??'clear',operationId:p.operationId,goalId:p.goalId,sessionId,status:p.action?'updated':'cleared',goal:session.goal};
      default:throw Error('unexpected operation');
    }
  }
  const read=()=>serialized(request,rpc);
  const change=async(setting,value)=>serialized(save((await read()).revision,setting,value),rpc);
  return {session,branches,history,calls,rpc,read,change};
}
test('session controls bind the actual OpenAI-compatible project key; no transcript, labels, model, caller identifiers or secrets cross Docker',async()=>{
  const f=fixture();
  const result=await f.read();
  assert.equal(result.found,true);
  assert.equal(result.editable,true);
  assert.deepEqual(result.levels,['low','high']);
  assert.equal(result.turns.length,1);
  assert.equal(result.branches.length,1);
  assert.equal(result.tokens,500);
  assert.equal(result.thinking,'default');
  assert.deepEqual(f.calls.map(x=>x[0]),['sessions.describe','sessions.branches.list','chat.history']);
  assert.deepEqual(f.calls.find(([m])=>m==='chat.history')[1],
    {sessionKey:key,agentId:role,limit:40,maxBytes:96000,maxChars:80,toolResultMaxChars:1});
  for(const value of [key,sessionGroup,sessionId,user.id,secret,'user-entry','a-tip'])assert(!JSON.stringify(result).includes(value));
  const runtime={run:async(id,fn)=>{assert.equal(id,user.id);return fn()}};
  assert.deepEqual(await queryNative(runtime,request,()=>f.read()),result);
  for(const bad of [{...result,extra:secret},{...result,role:'research'},{...result,branches:[{...result.branches[0],body:secret}]},
    {...result,turns:[{token:secret}]},{...result,level:secret},{...result,state:secret}])
    assert.throws(()=>cleanSession(bad,request),/Unverified/);
  for(const bad of [{...request,sessionKey:key},{...request,model:secret},{...request,role:'platform'},
    save(result.revision,'trim',null),save(result.revision,'goal','resume'),save(result.revision,'goal','edit'),
    save(result.revision,'rewind','user-entry'),save(result.revision,'thinking','unsupported'),save(result.revision,'command','x')])
    assert.equal(validRequest(bad),false);
  f.session.key='agent:other';
  assert.deepEqual(await f.read(),{error:'unverified'});
});
test('patches use expected incarnation, clamp to the specific advertised levels, reject stale revisions, and verify readback',async()=>{
  const f=fixture();
  const before=await f.read();
  assert.deepEqual(await f.change('thinking','medium'),{error:'conflict'});
  const updated=await f.change('thinking','high');
  assert.equal(updated.thinking,'high');
  assert.deepEqual(f.calls.find(([m])=>m==='sessions.patch')[1],{key,agentId:role,expectedSessionId:sessionId,expectedLifecycleRevision:'rev',thinkingLevel:'high'});
  assert.deepEqual(await serialized(save(before.revision,'thinking','low'),f.rpc),{error:'conflict'});
  assert.equal((await f.change('thinking','default')).thinking,'default');
  const fake=async(m,p)=>m==='sessions.patch'?{ok:true,key,entry:f.session}:f.rpc(m,p);
  assert.deepEqual(await serialized(save(before.revision,'thinking','low'),fake),{error:'unverified'});
});
test('only current returned user-turn and branch handles can move history; rewind never relays editor content',async()=>{
  const f=fixture(),first=await f.read();
  assert.deepEqual(await f.change('branch',first.branches[0].token),{error:'conflict'});
  assert.deepEqual(await f.change('rewind',first.branches[0].token),{error:'conflict'});
  const cut=await f.change('rewind',first.turns[0].token);
  assert.equal(cut.applied,true);
  assert.deepEqual(cut.turns,[]);
  assert(!JSON.stringify(cut).includes(secret));
  assert.equal((await f.change('branch',cut.branches[0].token)).branches[0].active,true);
  assert.equal(f.calls.find(([m])=>m==='sessions.rewind')[1].entryId,'user-entry');
  assert.equal(f.calls.find(([m])=>m==='sessions.branches.switch')[1].leafEntryId,'a-tip');
});
test('manual trimming cannot start a model request, clear branched work, or interrupt queued, running, paused automation or a missing history read',async()=>{
  const f=fixture();
  assert.equal((await f.change('trim','100')).applied,false);
  assert.deepEqual(f.calls.filter(([m])=>m==='sessions.compact'),[['sessions.compact',{key,agentId:role,maxLines:100}]]);
  const attempt=async()=>assert.deepEqual(await f.change('trim','50'),{error:'conflict'});
  f.session.hasActiveRun=true;await attempt();delete f.session.hasActiveRun;
  f.session.status='queued';await attempt();f.session.status='done';
  f.session.hasAutomation=true;await attempt();delete f.session.hasAutomation;
  f.session.archived=true;await attempt();delete f.session.archived;
  f.history.pendingInputs.total=1;await attempt();f.history.pendingInputs.total=0;
  f.history.inFlightRun={};await attempt();delete f.history.inFlightRun;
  f.history.sessionId='other';await attempt();f.history.sessionId=sessionId;
  f.branches.push({active:false,leafEntryId:'b',messageCount:1});await attempt();
  assert.equal(f.calls.filter(([m])=>m==='sessions.compact').length,1);
});
test('existing goals can be paused, marked complete or cleared, never created, replaced, or resumed without a billed run',async()=>{
  const f=fixture();
  f.session.goal={id:secret,status:'active',objective:secret};
  assert.deepEqual(await f.change('goal','resume'),{error:'conflict'});
  assert.equal((await f.change('goal','pause')).goal,'paused');
  assert.equal((await f.change('goal','complete')).goal,'complete');
  const cleared=await f.change('goal','clear');
  assert.equal(cleared.goal,null);
  assert(!JSON.stringify(cleared).includes(secret));
  assert.deepEqual(f.calls.filter(([m])=>m.startsWith('sessions.goal')).map(([,p])=>p.action),['pause','complete',undefined]);
});
function web(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY);CREATE TABLE plans(code TEXT PRIMARY KEY);INSERT INTO plans VALUES('tester');CREATE TABLE work(id TEXT PRIMARY KEY);CREATE TABLE agent_jobs(owner TEXT,state TEXT)");
  db.prepare('INSERT INTO users VALUES(?),(?)').run(user.id,other.id);
  ensureOperations(db);
  const f=fixture(),sent=[];
  const engineLink=engine(db,{product:{entitlement:()=>({agent:15,code:'tester'}),admin:()=>true},ai:{select(){}},
    routing:{live:true,allowed:()=>true},capacity:async()=>({native:1}),
    transport:async(url,opts)=>{
      const job=JSON.parse(opts.body);sent.push(job);
      const result=await serialized(job,f.rpc);
      return Response.json({...result,extra:secret,model:secret},{status:result.error==='conflict'?409:200});
    }});
  const desk=studio(db,{jobs:{projectSessions:true},canUse:engineLink.canUse});
  const project=desk.write(user.id,{action:'project',name:'A',memory:''}).id;
  db.prepare('INSERT INTO project_threads VALUES(?,?,?)').run(project,role,sessionGroup);
  const request={action:'session.status',role,project};
  const call=(data={},actor=user,auth=()=>true)=>desk.session(actor,{...request,...data},engineLink,auth);
  return {db,desk,engineLink,sent,project,call};
}
test('the web layer accepts project and role only; rejects cross-owner, stale, extra and unconfirmed inputs before calling the broker',async t=>{
  const w=web(t);
  await assert.rejects(w.call({},other),/not_found/);
  await assert.rejects(w.call({},user,()=>false),/forbidden/);
  for(const bad of [{sessionGroup},{workspaceId:other.id},{sessionKey:key},{model:'other'},{action:'session.change',setting:'trim',value:'50',revision:'a'.repeat(64)}])
    await assert.rejects(w.call(bad),/invalid/);
  assert.deepEqual(await w.call({role:'research'}),{role:'research',found:false});
  assert.equal(w.sent.length,0);
  const r=await w.call();
  assert.equal(r.found,true);
  assert(!JSON.stringify(r).includes(secret));
  assert.deepEqual(w.sent,[request]);
  const patch={action:'session.change',revision:r.revision,confirm:true,setting:'thinking',value:'low'};
  assert.equal((await w.call(patch)).thinking,'low');
  assert.equal(w.sent[1].confirm,undefined);
  assert.equal(w.sent[1].project,undefined);
  w.desk.write(user.id,{action:'resetSession',project:w.project,role});
  await assert.rejects(w.call(patch),/conflict/);
});
test('concurrent reset, pending work, disabled plan or specialist and a lost login fence the native call',async t=>{
  const w=web(t);
  const pending=w.call();
  assert.throws(()=>w.desk.write(user.id,{action:'resetSession',role,project:w.project}),/workspace_busy/);
  await assert.rejects(w.call(),/workspace_busy/);
  await pending;
  let checks=0;
  await assert.rejects(w.call({},user,()=>++checks<3),/forbidden/);
  w.db.exec("INSERT INTO agent_jobs VALUES('"+user.id+"','running')");
  await assert.rejects(w.call(),/workspace_busy/);
  w.db.exec("DELETE FROM agent_jobs");
  for(const feature of ['continuity',role]){
    const plan=(await w.engineLink.status(user,true)).plans[0];
    w.engineLink.change(user,{...plan,access:{...plan.access,[feature]:false}});
    await assert.rejects(w.call(),/forbidden/);
    w.engineLink.change(user,{...plan,version:plan.version+1});
  }
  assert.equal(w.sent.length,2);
});

test('project report scope requires verified transcript binding, strips unknown fields and never alters write revisions',async()=>{
  const f=fixture(),base=await f.read(),seen=[];
  const metrics={usage:{tokens:9,input:7,output:2,cacheRead:0,cacheWrite:0,recent:[{at:1710000000000,tokens:9}]},
    tools:{browser:true,sessionStatus:false}};
  const report=async(rpc,...params)=>{assert.equal(rpc,f.rpc);seen.push(params);return metrics};
  const current=await serialized(request,f.rpc,report);
  assert.deepEqual(cleanSession(current,request).metrics,metrics);
  assert.deepEqual(seen,[[key,role,sessionId]]);
  assert.equal(current.revision,base.revision);
  const change=save(current.revision,'thinking','low');
  const changed=await serialized(change,f.rpc,report);
  assert.equal(changed.thinking,'low');
  assert.equal(seen.length,1);
  assert.throws(()=>cleanSession({...changed,metrics},change),/Unverified/);
  assert.throws(()=>cleanSession({...current,metrics:{...metrics,cost:secret}},request),/Unverified/);
  f.history.sessionId='unverified';
  assert.equal((await serialized(request,f.rpc,report)).metrics,undefined);
});
test('web reports track the current browser and workspace permissions without revealing additional provider fields',async t=>{
  const w=web(t),original=w.engineLink.request;
  const usage={tokens:9,input:7,output:2,cacheRead:0,cacheWrite:0,recent:[{at:1710000000000,tokens:9}]};
  const metrics={tools:{browser:true,sessionStatus:true,raw:secret},usage:{...usage,cost:987,
    recent:[{...usage.recent[0],id:secret}]}};
  w.engineLink.request=async(...args)=>({...await original(...args),metrics});
  const r=await w.call();
  assert.deepEqual(r.metrics,{usage,tools:{browser:true,sessionStatus:true}});
  const deny=async feature=>{
    const plan=(await w.engineLink.status(user,true)).plans[0];
    w.engineLink.change(user,{...plan,access:{...plan.access,[feature]:false}});
  };
  await deny('browser');
  assert.deepEqual((await w.call()).metrics.tools,{browser:false,sessionStatus:true});
  metrics.usage.recent[0].tokens=10;
  assert.equal((await w.call()).metrics.usage,null);
  await deny('inspect');
  assert.equal((await w.call()).metrics,null);
});
