import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {diagnostics,cleanDiagnostics,validDiagnostics} from '../infra/tenant/native-diagnostics.mjs';
import {withGateway,queryNative} from '../infra/tenant/native.mjs';
import {keyOf} from '../infra/tenant/pool.mjs';
import {projectDiagnostics} from '../lib/diagnostics.mjs';
import {engine} from '../lib/engine.mjs';
import {ensureOperations} from '../lib/operations.mjs';
import {diagnostics as panel} from '../public/agent-diagnostics.js';

const job={workspaceId:randomUUID(),action:'diagnostics'},secret='private-tenant-data';
const isolated=Function('return ('+diagnostics.toString()+')')();
const agent={agentId:'platform'};
const data={
  health:{ok:true,coreReady:false,recentCrashes:[{detectedAtMs:123,reason:secret}],childRuntime:{available:true,execPath:secret}},
  status:{eventLoop:{degraded:true,delayMaxMs:234.8},processMemory:{rssBytes:67108864,heapUsedBytes:98765},sessions:[secret]},
  'diagnostics.lanes':{lanes:[{lane:'main',activeCount:2,queuedCount:4,maxConcurrent:3},{lane:'cron',queuedCount:1},
    {lane:'subagent',queuedCount:0},{lane:secret,queuedCount:2}],dynamic:{queuedLaneCount:3}},
  'diagnostics.stability':{events:[{error:secret}],count:10,dropped:45,
    summary:{byType:{'diagnostic.memory.pressure':2,'model.call.error':1},payloadLarge:{rejected:3}}},
  'doctor.memory.status':{...agent,health:{status:'ready'},embedding:{checked:false,ok:false,error:secret}},
  'backup.status':{targets:[{target:secret,latest:{status:'failed',createdAt:99,error:secret},latestOk:{status:'ok',createdAt:30}},
    {target:secret,latest:{status:'ok',createdAt:110,pushFailed:true}},{target:secret,latest:{status:'ok',createdAt:50}}],
    schedules:[{enabled:true,nextRunAtMs:1234},{enabled:false,nextRunAtMs:101}]},
  'hooks.status':{hooks:[{loadable:true,enabledByConfig:true,filePath:secret},{loadable:false,enabledByConfig:true}]},
  'tts.status':{enabled:false,providerStates:[{configured:true,id:secret},{configured:false}]},
  'webSearch.status':{...agent,route:{kind:'disabled'},providers:[{available:false,configured:true,id:secret},{available:true,configured:true}]}
};
const read=method=>data[method];
const hello={uptimeMs:54321,updateReported:true};

test('only fixed read methods execute and only bounded diagnostic counters leave a tenant',async()=>{
  const calls=[];
  const report=await isolated(job,(method,params)=>{calls.push([method,params]);return read(method)},hello);
  assert.deepEqual(calls,[['health',{probe:false}],['status',{includeChannelSummary:false,includeCliProjection:false}],
    ['diagnostics.lanes',{}],['diagnostics.stability',{limit:1}],['doctor.memory.status',agent],
    ['backup.status',{}],['hooks.status',agent],['tts.status',{}],['webSearch.status',agent]]);
  assert.deepEqual(projectDiagnostics(cleanDiagnostics(report)),report);
  assert.ok(!JSON.stringify(report).includes(secret));
  assert.deepEqual(report.metrics,{
    healthy:true,coreReady:false,childReady:true,loopDegraded:true,updateReported:true,
    memoryReady:true,embeddingsReady:null,searchRouted:false,ttsEnabled:false,
    uptimeMs:54321,rssBytes:67108864,heapBytes:98765,lagMs:235,crashes:1,lastCrashAt:123,
    mainActive:2,mainQueued:4,mainLimit:3,cronQueued:1,subQueued:0,waitingLanes:3,
    events:10,dropped:45,pressure:2,modelFailures:1,rejected:3,backupTargets:3,backupFailures:2,
    backupSchedules:1,lastBackupAt:50,nextBackupAt:1234,readyHooks:1,blockedHooks:1,ttsProviders:1,searchProviders:1
  });
});

test('unavailable readings stay unknown and invalid or extra parameters never reach a gateway',async()=>{
  for(const bad of [null,{},[],{...job,workspaceId:'x'},{...job,probe:true},{...job,action:'update.status'}]){
    assert.equal(validDiagnostics(bad),false);
    let count=0;
    await assert.rejects(isolated(bad,()=>count++));
    assert.equal(count,0);
  }
  await assert.rejects(isolated(job,()=>{throw Error(secret)}),/Diagnostics unavailable/);
  const report=projectDiagnostics(await isolated(job,method=>{
    if(method==='health')return {ok:false};
    if(method==='doctor.memory.status'||method==='webSearch.status')return {...read(method),agentId:'wrong'};
    if(method==='backup.status')return {targets:[],schedules:[]};
    throw Error(secret);
  }));
  assert.equal(report.metrics.backupTargets,0);
  assert.equal(report.metrics.healthy,false);
  for(const key of ['updateReported','memoryReady','embeddingsReady','searchRouted','searchProviders','coreReady',
    'crashes','lastBackupAt','nextBackupAt','mainQueued','events','dropped','pressure'])assert.equal(report.metrics[key],null);
  for(const patch of [{extra:secret},{version:2},{checkedAt:0},...[{events:secret},{healthy:0},{mainQueued:-1},
    {updateReported:false},{extra:secret},{backupFailures:1},{pressure:1}].map(p=>({metrics:{...report.metrics,...p}}))]){
    const value={...report,...patch};
    assert.throws(()=>cleanDiagnostics(value));
    assert.throws(()=>projectDiagnostics(value),e=>e.status===502&&e.code==='unverified');
  }
});

test('gateway hello forwards only uptime and update presence to operator.read diagnostics',async()=>{
  class Socket extends EventTarget{
    frame(data){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}))}
    send(raw){
      const {method,id,params}=JSON.parse(raw);
      if(method==='connect')this.scopes=params.scopes;
      const payload=method==='connect'?{type:'hello-ok',protocol:4,auth:{role:'operator',scopes:this.scopes,deviceToken:secret},
        snapshot:{...hello,configPath:secret,updateAvailable:{latestVersion:secret,repositoryUrl:secret}}}:read(method);
      queueMicrotask(()=>this.frame({type:'res',id,ok:true,payload}));
    }
    close(){this.closed=true}
  }
  const socket=new Socket();
  const pending=withGateway(socket,'test',false,(view,rpc)=>{
    assert.ok(!JSON.stringify(view).includes(secret));
    return isolated(job,rpc,view);
  });
  socket.frame({type:'event',event:'connect.challenge',payload:{nonce:'challenge',ts:123}});
  const result=await pending;
  assert.equal(result.metrics.uptimeMs,54321);assert.equal(result.metrics.updateReported,true);
  assert.deepEqual(socket.scopes,['operator.read']);assert.ok(socket.closed);
});

test('diagnostic checks are admin-only, scoped to the caller and discarded after revocation',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE plans(code TEXT PRIMARY KEY); CREATE TABLE agent_jobs(owner TEXT,state TEXT)');
  ensureOperations(db);
  const admin={id:job.workspaceId},member={id:randomUUID()},calls=[];
  let revoke=false,eligible=true;
  const service=engine(db,{
    product:{admin:u=>eligible&&u.id===admin.id,entitlement:()=>({code:'plan'})},
    routing:{live:true,allowed:()=>true,capacityKey:'test'},capacity:async()=>({native:1}),
    transport:async(url,options)=>{
      const command=JSON.parse(options.body);calls.push(command);
      const result=await queryNative({run:(id,fn)=>{assert.equal(id,admin.id);return fn()}},command,(key,request)=>{
        assert.equal(key,keyOf(admin.id));
        return isolated(request,read,hello);
      });
      if(revoke)eligible=false;
      return Response.json(result);
    }
  });
  const check=(u,extra={})=>service.request(u,{action:'diagnostics',...extra},'diagnostics');
  await assert.rejects(check(member),e=>e.status===403);
  await assert.rejects(check(admin,{workspaceId:member.id}),e=>e.status===400);
  assert.equal(calls.length,0);
  const result=await check(admin);assert.equal(result.metrics.mainQueued,4);
  assert.deepEqual(calls,[job]);
  revoke=true;
  await assert.rejects(check(admin),e=>e.status===403);
});

test('diagnostic panel renders localized actions only on demand and discards previous results',async t=>{
  class Element{
    constructor(tag){this.tag=tag;this.isConnected=true;this.children=[]}
    setAttribute(){}
    append(...items){this.children.push(...items)}
    replaceChildren(...items){this.children=items}
    text(){return (this.textContent||'')+this.children.map(n=>n.text()).join(' ')}
    button(){return this.tag==='button'?this:this.children.map(n=>n.button()).find(Boolean)}
  }
  const previous=globalThis.document;
  t.after(()=>{if(previous)globalThis.document=previous;else delete globalThis.document});
  globalThis.document={createElement:tag=>new Element(tag)};
  for(const ar of [true,false]){
    let count=0,active=true;
    const root=new Element('div');
    panel({root,tr:(a,b)=>ar?a:b,active:()=>active,request:(path,body)=>{
      assert.equal(path,'/api/admin/engine/diagnostics');assert.deepEqual(body,{action:'diagnostics'});
      count++;
      if(count===2)throw Error(secret);
      if(count===3)active=false;
      return isolated(job,read,hello);
    }});
    assert.equal(count,0);
    await root.button().onclick();
    assert.ok(root.text().includes(ar?'راجع وجهات النسخ':'Review failed backup'));
    assert.ok(root.text().includes('64 MiB'));
    await root.button().onclick();
    assert.ok(!root.text().includes(secret));assert.ok(!root.text().includes('64 MiB'));
    await root.button().onclick();assert.ok(!root.text().includes('64 MiB'));
    await root.button().onclick();assert.equal(count,3);
  }
});
