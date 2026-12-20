import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {setImmediate as next} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {studio} from '../lib/studio.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';
import {jobAllowed} from '../lib/agent-policy.mjs';
import {validatePlan} from '../lib/task-controls.mjs';
import {skillLibrary,publicSkills} from '../lib/skill-library.mjs';
import {codingACP} from '../infra/tenant/native-skills.mjs';
import {keyOf} from '../infra/tenant/pool.mjs';

const guide='---\nname: writing-guide\ndescription: Organize text.\n---\nWrite a short summary.';
const descriptor={publisher:'writer',version:'1.0.2',slug:'writing-guide'};
const sha=createHash('sha256').update(guide).digest('hex');
const release={version:descriptor.version,files:[{path:'SKILL.md',sha256:sha,size:Buffer.byteLength(guide)}],
  security:{status:'clean',hasWarnings:false,hasScanResult:true}};
function registry({file=guide,version=release,publisher=descriptor.publisher}={}){
  return publicSkills(async(url,options)=>{
    assert.equal(url.origin,'https://clawhub.ai');
    assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    assert.deepEqual(Object.keys(options.headers),['Accept']);
    if(url.pathname.endsWith('/search'))return Response.json({results:[
      {...descriptor,ownerHandle:publisher,summary:'text',install:{kind:'clawhub'}},
      {...descriptor,ownerHandle:publisher,install:{kind:'github'}},
      {...descriptor,ownerHandle:publisher,slug:'../unsafe'}]});
    assert.equal(url.searchParams.get('ownerHandle'),descriptor.publisher);
    if(url.pathname.endsWith('/file')){
      assert.equal(url.searchParams.get('version'),descriptor.version);
      assert.equal(url.searchParams.get('path'),'SKILL.md');
      return new Response(file);
    }
    if(url.pathname.endsWith('/versions/'+descriptor.version))return Response.json({version});
    return Response.json({owner:{handle:publisher},skill:{slug:descriptor.slug},latestVersion:{version:descriptor.version}});
  });
}
test('ClawHub accepts only native publisher, version and validated release file bytes',async()=>{
  assert.deepEqual(await registry().search('writing'),{items:[{...descriptor,summary:'text'}]});
  assert.deepEqual(await registry().inspect(descriptor),{...descriptor,sha,body:guide});
  await assert.rejects(registry().inspect({...descriptor,slug:'../foo'}),/invalid/);
  await assert.rejects(registry({publisher:'different'}).inspect(descriptor),/stale/);
  for(const invalid of [{file:guide+'x'},{version:{...release,security:null}},
    {version:{...release,security:{...release.security,hasWarnings:true}}},
    {version:{...release,security:{...release.security,status:'pending'}}},
    {version:{...release,files:[...release.files,{path:'script.sh'}]}}]){
    await assert.rejects(registry(invalid).inspect(descriptor),/skill_ineligible/);
  }
  const file=guide.replace('description:','requires:');
  const files=[{path:'SKILL.md',size:Buffer.byteLength(file),sha256:createHash('sha256').update(file).digest('hex')}];
  await assert.rejects(registry({file,version:{...release,files}}).inspect(descriptor),/skill_ineligible/);
  await assert.rejects(registry({file:'x'.repeat(18001)}).inspect(descriptor),/registry_unavailable/);
});

function fixture(t){
  const db=new DatabaseSync(':memory:'),a=randomUUID(),b=randomUUID();
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE usage_agent(user TEXT,request TEXT,work TEXT,month TEXT)`);
  db.prepare('INSERT INTO users VALUES(?),(?)').run(a,b);
  const old=process.env.AGENT_EXTENDED_PROTOCOL;process.env.AGENT_EXTENDED_PROTOCOL='1';
  const routing=tenantRouting(db,{LORD_PRIVATE_BROWSER:'1',LORD_TENANT_LIVE:'1',LORD_TENANT_OWNERS:'*',LORD_TENANT_KEY:'test-fixture-'.repeat(4)});
  t.mock.timers.enable({apis:['Date','setInterval'],now:1700000000000});
  const tasks=[],denied=new Set(),flags={work:true,acp:true};
  t.mock.method(globalThis,'fetch',async(url,o)=>{
    if(String(url).endsWith('/capacity'))return Response.json({native:1,work:1,acp:flags.acp?1:0,agents:0,privateSessions:0,starting:0,availableMiB:32768,
      canStartAgent:true,canStartPrivate:true,draining:false,shared:true});
    const job=JSON.parse(o.body);
    assert.ok(url.endsWith('/run'));tasks.push(job);
    return Response.json({workspaceId:job.workspaceId,taskId:job.taskId,result:'verified',acp:job.extra?.acp});
  });
  const product={entitlement:()=>({agent:100,agentUsed:0}),admin:u=>u.id===b};
  const jobs=agentJobs(db,product,{routing,mode:'worker'});
  const engine={status:async()=>flags,canUse:(_,key)=>!denied.has(key)};
  const desk=studio(db,{jobs,canUse:engine.canUse});
  const lib=skillLibrary(db,{jobs,desk,engine,product,catalog:registry()});
  t.after(async()=>{await jobs.stop();db.close();if(old===undefined)delete process.env.AGENT_EXTENDED_PROTOCOL;else process.env.AGENT_EXTENDED_PROTOCOL=old});
  return {tasks,denied,flags,db,jobs,call:(d,owner=a,valid=()=>true)=>lib.action({id:owner},d,valid),
    admin:(d,owner=b)=>lib.admin({id:owner},d),a,b,tick:async()=>{t.mock.timers.tick(1000);await next()}};
}
test('owner requests and installs only a reviewed file, queue binds owner and receipt, revocation blocks later admissions',async t=>{
  const {call,admin,a,b,tasks,tick,db,denied,jobs}=fixture(t);
  const input={action:'request',...descriptor,sha};
  await assert.rejects(call({...input,body:guide}),/invalid/);
  await assert.rejects(call({...input,sha:'a'.repeat(64)}),/stale/);
  let count=0;await assert.rejects(call(input,a,()=>++count<3),/forbidden/);
  const {id}=await call(input);
  const request={id,sha},install={...request,action:'install'};
  assert.equal((await call({action:'list'},b)).items.length,0);
  await assert.rejects(call({action:'read',id},b),/stale/);
  await assert.rejects(call(install),/stale/);
  assert.throws(()=>admin({action:'approve',...request},a),/forbidden/);
  const {items}=admin({action:'queue',after:null});
  assert.equal(items[0].id,id);assert.equal(items[0].owner,undefined);
  assert.equal(admin({action:'review',id}).body,guide);
  assert.throws(()=>admin({...request,action:'approve',sha:'0'.repeat(64)}),/stale/);
  admin({...request,action:'approve'});
  await assert.rejects(call(install,b),/stale/);
  await call(install);
  const run={action:'run',title:'Draft a summary',request:randomUUID(),id};
  await assert.rejects(call(run,b),/stale/);
  denied.add('executeSkills');await assert.rejects(call(run),/forbidden/);denied.clear();
  const job=await call(run);
  assert.deepEqual(await call(run),job);
  assert.equal(jobAllowed(db,a,job.id,()=>true),true);
  await tick();assert.equal(tasks.length,1);assert.equal(tasks[0].extra.hub,id);
  assert.equal(tasks[0].context.attachment.content,guide);
  assert.equal(jobs.detail(a,job.id).state,'complete');
  admin({...request,action:'revoke'});
  assert.equal(jobAllowed(db,a,job.id,()=>true),false);
  await assert.rejects(call(run),/stale/);
  await assert.rejects(call({action:'remove',id},b),/stale/);
  await call({action:'remove',id});
  assert.deepEqual(await call({action:'list'}),{items:[]});
});
test('ACP requires runtime and role, fixed task binding, normal approvals, no alternate runtimes or replay',async t=>{
  const {call,a,tasks,tick,jobs,denied,flags}=fixture(t);
  const input={action:'acp',request:randomUUID(),title:'Review this code',source:'const y=23;'};
  flags.acp=false;await assert.rejects(call(input),/upgrade_pending/);flags.acp=true;
  denied.add('coding');await assert.rejects(call(input),/forbidden/);denied.clear();
  await assert.rejects(call({...input,runtime:'alternate'}),/invalid/);
  await assert.rejects(call({...input,source:'ع'.repeat(12000)}),/invalid/);
  await assert.rejects(call({...input,title:'Read page https://example.com/'}),/invalid/);
  const first=await call(input);assert.deepEqual(await call(input),first);
  await tick();assert.equal(tasks.length,1);assert.equal(tasks[0].specialist,'coding');
  assert.deepEqual(tasks[0].extra,{acp:true});
  assert.equal(tasks[0].context.attachment.content,input.source);
  assert.equal(jobs.detail(a,first.id).state,'complete');
  const r=await call({...input,request:randomUUID(),title:'Deploy this code'});
  assert.equal(r.review,true);await tick();assert.equal(tasks.length,1);
  assert.throws(()=>validatePlan({acp:true,source:'github'},'coding',()=>true));
  assert.throws(()=>validatePlan({acp:true},'platform',()=>true));
});
function protocol({wrong=false,status='end_turn'}={}){
  const workspaceId=randomUUID(),session='f'.repeat(64),frames=[],deltas=[];
  const issue=(job={})=>codingACP({workspaceId,session,prompt:'FIXTURE',push:s=>deltas.push(s),...job},(name,args,options)=>{
    assert.equal(name,'docker');assert.ok(args.includes('lord-tenant-'+keyOf(workspaceId)));
    assert.ok(args.includes('agent:coding:openai-user:'+session));
    assert.equal(args.includes('FIXTURE'),false);assert.equal('OPENCLAW_GATEWAY_TOKEN' in options.env,false);
    const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
    const reply=frame=>proc.stdout.write(JSON.stringify({jsonrpc:'2.0',...frame})+'\n');
    proc.stdin.on('data',bytes=>{
      const frame=JSON.parse(bytes);frames.push(frame);
      queueMicrotask(()=>{
        if(frame.method==='initialize')reply({id:1,result:{protocolVersion:1}});
        if(frame.method==='session/new')reply({id:2,result:{sessionId:'test-session'}});
        if(frame.method!=='session/prompt')return;
        reply({id:40,method:'session/request_permission',params:{}});
        const chunk=(sessionUpdate,text)=>reply({method:'session/update',params:{
          sessionId:wrong?'unrelated':'test-session',update:{sessionUpdate,content:{type:'text',text}}}});
        chunk('agent_thought_chunk','private');chunk('agent_message_chunk','الناتج');chunk('agent_message_chunk',' 42');
        reply({id:3,result:{stopReason:status}});
      });
    });
    return proc;
  });
  return {issue,frames,deltas};
}
test('ACP stdio bridge projects only this session answer, denies permissions and rejects incomplete work',async()=>{
  const {issue,frames,deltas}=protocol();
  assert.equal(await issue(),'الناتج 42');assert.deepEqual(deltas,['الناتج',' 42']);
  assert.deepEqual(frames[0].params.clientCapabilities,{});
  assert.deepEqual(frames[1].params.mcpServers,[]);
  assert.equal(frames.find(f=>f.id===40).result.outcome.outcome,'cancelled');
  await assert.rejects(protocol({wrong:true}).issue(),/ACP unavailable/);
  await assert.rejects(protocol({status:'cancelled'}).issue(),/ACP unavailable/);
  await assert.rejects(issue({session:'wrong'}),/Invalid ACP job/);
});
