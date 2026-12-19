import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {insights,validInsights,cleanInsights} from '../infra/tenant/native-insights.mjs';
import {queryNative} from '../infra/tenant/native.mjs';
import {projectInsights} from '../lib/insights.mjs';
import {engine} from '../lib/engine.mjs';
import {ensureOperations} from '../lib/operations.mjs';
import {insights as panel} from '../public/agent-insights.js';

const job=(days=7)=>({workspaceId:randomUUID(),action:'insights',days});
const run=Function('return ('+insights.toString()+')')();
const secret='no-secret-must-escape';
const day=offset=>new Date(Date.now()-86400000*offset).toISOString().slice(0,10);
function gateway(days=7){
  const totals={totalTokens:12,input:6,output:3,cacheRead:2,cacheWrite:1,totalCost:secret,missingCostByModel:{[secret]:1}};
  return {
    'usage.cost':{days,cacheStatus:{status:'fresh'},totals,daily:[
      {...totals,date:day(0),totalTokens:4},{...totals,date:day(days-1),totalTokens:8}]},
    'sessions.usage':{startDate:day(days-1),endDate:day(0),sessions:[{key:secret,label:secret}],
      aggregates:{tools:{totalCalls:10,uniqueTools:3,tools:[
        {name:'browser',count:3,args:secret},{name:'session_status',count:1},{name:secret,count:6}
      ]},byAgent:[{agentId:secret}]}},
    'channels.status':{channelOrder:['a','b','c'],channelAccounts:{
      a:[{configured:true,running:true,accountId:secret},{configured:true,running:true}],
      b:[{configured:true,running:false}],c:[{configured:false,running:true}]}},
    'node.list':{nodes:[{paired:true,connected:false,name:secret},{paired:true,connected:true,nodeId:secret}]},
    'tts.status':{enabled:false,provider:secret,prefsPath:secret,providerStates:[{id:secret,configured:true}]},
    'webSearch.status':{agentId:'platform',enabled:true,model:{id:secret},route:{kind:'managed',provider:secret},
      providers:[{id:secret,available:true,configured:true,credentialPath:secret}]}
  };
}
test('native owner insights issue six bounded read calls without probes, identifiers, prices, provider names or session text',async()=>{
  for(const days of [7,30]){
    const calls={},replies=gateway(days),j=job(days);
    assert.equal(validInsights(j),true);
    const data=await run(j,async(method,params)=>{
      assert.equal(Object.hasOwn(calls,method),false);calls[method]=params;
      return replies[method];
    });
    const range={agentScope:'all',mode:'utc',startDate:day(days-1),endDate:day(0)};
    assert.deepEqual(calls,{'usage.cost':range,'sessions.usage':{...range,limit:1,includeContextWeight:false},
      'channels.status':{probe:false},'node.list':{},'tts.status':{},'webSearch.status':{agentId:'platform'}});
    assert.equal(JSON.stringify(data).includes(secret),false);
    assert.deepEqual(data,{days,usage:{tokens:12,input:6,output:3,cacheRead:2,cacheWrite:1,
      daily:[{date:day(days-1),tokens:8},{date:day(0),tokens:4}]},
      tools:{calls:10,browser:3,sessionStatus:1},channels:{configured:2,running:1},
      nodes:{paired:2,connected:1},voice:{enabled:false,configured:true},search:'managed'});
    assert.deepEqual(cleanInsights(data),data);
    assert.deepEqual(projectInsights(data,days),data);
  }
});

test('usage requests cannot target a session, RPC, workspace path, admin override or arbitrary range',async()=>{
  let calls=0;
  const j=job();
  for(const invalid of [null,{},[],job(1),job('7'),job(90),{...j,action:'usage.cost'},{...j,workspaceId:secret},
    {...j,admin:true},{...j,agentId:'platform'},{...j,sessionKey:secret},{...j,probe:true},{...j,startDate:day(1)}]){
    assert.equal(validInsights(invalid),false);
    await assert.rejects(run(invalid,()=>{calls++}),/Unverified insights/);
  }
  assert.equal(calls,0);
  await assert.rejects(run(j,()=>{throw Error(secret)}),/^Error: Unverified insights$/);
});

test('partial, stale or unsupported responses remain unavailable and never turn into zero readings',async()=>{
  for(const state of ['partial','stale','refreshing']){
    const replies=gateway();
    replies['usage.cost'].cacheStatus.status=state;
    replies['sessions.usage'].partial={reason:'time-budget',message:secret};
    replies['channels.status'].warnings=[secret];
    replies['webSearch.status'].agentId='other';
    delete replies['tts.status'].providerStates[0].configured;
    assert.deepEqual(await run(job(),m=>replies[m]),{days:7,usage:null,tools:null,channels:null,
      nodes:{paired:2,connected:1},voice:null,search:null});
  }
  const replies=gateway();
  replies['usage.cost'].daily[0].date=day(10);
  replies['sessions.usage'].aggregates.tools.totalCalls++;
  replies['webSearch.status'].providers[0].configured=false;
  replies['node.list'].nodes=[{}];
  const partial=await run(job(),m=>replies[m]);
  assert.equal(partial.search,'unavailable');assert.equal(partial.usage,null);
  assert.equal(partial.nodes,null);assert.equal(partial.tools,null);
  replies['webSearch.status'].route.kind='native';
  replies['webSearch.status'].enabled=false;
  assert.equal((await run(job(),m=>replies[m])).search,'disabled');
  const zero=await run(job(),m=>m==='node.list'?{nodes:[]}:null);
  assert.deepEqual(zero.nodes,{paired:0,connected:0});
  assert.equal(zero.channels,null);
  assert.deepEqual(projectInsights(cleanInsights(zero),7),zero);
});

test('web and broker reject inconsistent totals, unknown states, invalid dates and hidden text',async()=>{
  const replies=gateway(),data=await run(job(),m=>replies[m]);
  const extra={...data,session:secret,usage:{...data.usage,provider:secret},tools:{...data.tools,detail:secret}};
  assert.throws(()=>cleanInsights(extra));
  assert.deepEqual(projectInsights(extra,7),data);
  assert.throws(()=>projectInsights(data,30),e=>e.status===502&&e.code==='unverified');
  const daily=data.usage.daily;
  for(const invalid of [null,[],{}, {days:7,usage:null,tools:null,channels:null,nodes:null,voice:null,search:null},
    {...data,days:999},{...data,search:secret},{...data,voice:{enabled:'true',configured:false}},
    {...data,tools:{calls:2,browser:2,sessionStatus:1}},{...data,channels:{configured:1,running:2}},
    {...data,nodes:{paired:-1,connected:0}},...[
      {tokens:11},{output:-1},{input:0.5},{cacheRead:secret},{cacheWrite:Number.MAX_SAFE_INTEGER+1},
      {daily:[...daily].reverse()},{daily:[daily[0],{date:daily[0].date,tokens:4}]},
      {daily:[{date:'2025-02-31',tokens:12}]},{daily:[{date:secret,tokens:12}]}]
      .map(x=>({...data,usage:{...data.usage,...x}}))]){
    assert.throws(()=>cleanInsights(invalid));
    assert.throws(()=>projectInsights(invalid,7),e=>e.status===502&&e.code==='unverified');
  }
});

test('insights UI waits for a click, switches date windows, handles missing data and ignores responses after sign-out',async t=>{
  class Element{
    constructor(tag){this.tag=tag;this.children=[];this.isConnected=true}
    append(...items){this.children.push(...items)}
    replaceChildren(...items){this.children=items}
    setAttribute(){}
    *walk(){yield this;for(const child of this.children)yield* child.walk()}
  }
  const prev=Object.getOwnPropertyDescriptor(globalThis,'document');
  globalThis.document={createElement:tag=>new Element(tag)};
  t.after(()=>{if(prev)Object.defineProperty(globalThis,'document',prev);else delete globalThis.document});
  const root=new Element('div'),calls=[];
  const all=tag=>[...root.walk()].filter(x=>!tag||x.tag===tag);
  let active=true,missing=false;
  panel({root,tr:(_,en)=>en,active:()=>active,request:async(path,body)=>{
    calls.push({path,body});const g=gateway(body.days);
    if(missing)delete g['usage.cost'];
    return run(job(body.days),m=>g[m]);
  }});
  const read=all('button').find(n=>n.textContent==='Engine report'),[select]=all('select');
  assert.equal(calls.length,0);
  const pending=read.onclick();await read.onclick();await pending;
  assert.deepEqual(calls,[{path:'/api/agent-insights',body:{action:'insights',days:7}}]);
  assert.deepEqual(all('meter').map(m=>m.value),[4,8]);
  assert.equal(all().some(n=>n.textContent?.includes(secret)),false);
  select.value='30';select.onchange();
  assert.equal(all('meter').length,0);
  missing=true;await read.onclick();
  assert.equal(calls[1].body.days,30);assert.match(all('p')[0].textContent,/unavailable/);
  missing=false;const late=read.onclick();active=false;await late;
  assert.equal(all('meter').length,0);
});

test('member and admin see only their own workspace report under the same inspect policy',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  ensureOperations(db);
  db.exec("CREATE TABLE plans(code TEXT PRIMARY KEY); INSERT INTO plans VALUES('trial'); CREATE TABLE agent_jobs(owner TEXT, state TEXT);");
  const member={id:randomUUID()},admin={id:randomUUID()},calls=[];
  const product={admin:u=>u.id===admin.id,entitlement:()=>({agent:true,code:'trial'})};
  let allowed=true,authorized=true;
  const routing={live:true,all:true,allowed:()=>allowed,capacityKey:secret};
  const capacity=async()=>({native:1,draining:false});
  let tamper=v=>v;
  const transport=async(url,init)=>{
    assert.equal(url,'http://127.0.0.1:24191/native');
    const q=JSON.parse(init.body);
    const runtime={run:(owner,fn)=>{calls.push(owner);return fn()}};
    const result=await queryNative(runtime,q,(_key,j)=>run(j,m=>gateway(j.days)[m]));
    return Response.json(tamper(result));
  };
  const service=engine(db,{product,ai:{select:()=>({})},routing,transport,capacity});
  const data={action:'insights',days:7};
  const request=(user,payload=data)=>service.request(user,payload,'insights',()=>authorized);
  const inspect=async on=>{
    const plan=(await service.status(admin,true)).plans[0];
    service.change(admin,{...plan,access:{...plan.access,inspect:on}});
  };
  for(const user of [member,admin]){
    for(const invalid of [{...data,agentId:'platform'},{...data,days:'30'},{...data,role:'admin'},
      {...data,workspaceId:admin.id},{...data,owner:member.id},{...data,action:'usage.status'}])
      await assert.rejects(request(user,invalid),e=>e.status===400);
  }
  await inspect(false);
  for(const user of [member,admin])await assert.rejects(request(user),e=>e.status===403);
  await inspect(true);
  allowed=false;await assert.rejects(request(admin),e=>e.status===403);allowed=true;
  db.prepare("INSERT INTO agent_jobs VALUES(?,'queued')").run(member.id);
  await assert.rejects(request(member),e=>e.status===409);
  assert.equal(calls.length,0);
  assert.equal((await request(admin)).usage.tokens,12);
  db.exec('DELETE FROM agent_jobs');
  assert.equal((await request(member,{...data,days:30})).usage.tokens,12);
  assert.deepEqual(calls,[admin.id,member.id]);
  tamper=r=>({...r,days:30});await assert.rejects(request(member),e=>e.status===502);
  tamper=r=>{authorized=false;return r};await assert.rejects(request(admin),e=>e.status===403);
});
