import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sessionMetrics,cleanMetrics} from '../infra/tenant/native-session-metrics.mjs';

const run=Function('return ('+sessionMetrics.toString()+')')();
const role='research',key='agent:'+role+':openai-user:'+'a'.repeat(64),sessionId='private-session';
const start=1720000000000,secret='private-agent-data';
const missing={usage:null,tools:null};
const report=n=>({sessionId,model:secret,points:Array.from({length:n},(_,i)=>({
  timestamp:start+i,input:2,output:3,cacheRead:4,cacheWrite:5,totalTokens:i+1,
  cumulativeTokens:(i+1)*(i+2)/2,cost:1.75,cumulativeCost:1.75*(i+1),provider:secret
}))});
const catalog=(...tools)=>({agentId:role,notices:[{message:secret}],groups:[
  {label:secret,tools:tools.map(t=>({source:'core',description:secret,rawDescription:secret,...t}))}
]});
const both=catalog({id:'session_status'},{id:'browser',source:'plugin',pluginId:'browser'},{id:secret});
const available={browser:true,sessionStatus:true};
const inspect=(usage,tools)=>run(method=>method==='tools.effective'?tools:usage,key,role,sessionId);

test('serialized metrics read only the two scoped endpoints and return counts and flags without identities or costs',async()=>{
  const calls=[];
  const value=await run(async(method,params)=>{
    calls.push([method,params]);
    return method==='tools.effective'?both:report(200);
  },key,role,sessionId);
  assert.deepEqual(calls,[['sessions.usage.timeseries',{key,agentId:role}],['tools.effective',{sessionKey:key,agentId:role}]]);
  assert.deepEqual(value,{usage:{tokens:20100,input:400,output:600,cacheRead:800,cacheWrite:1000,
    recent:Array.from({length:12},(_,i)=>({at:start+188+i,tokens:189+i}))},tools:available});
  const verified=cleanMetrics(value);
  assert.deepEqual(verified,value);
  assert.notEqual(verified.usage.recent[0],value.usage.recent[0]);
  assert.notEqual(verified.tools,value.tools);
});

test('untrusted keys, identities or roles cause no reads',async()=>{
  let calls=0;
  for(const args of [[key,'data',sessionId],[key.slice(0,-1),role,sessionId],[key,role,''],
    [key,role,undefined],[key,role,'x'.repeat(513)],[key.replace(role,'platform'),'platform',sessionId]])
    assert.deepEqual(await run(()=>calls++,...args),missing);
  assert.equal(calls,0);
});

test('independent RPC failures preserve the other projection and never return error text',async()=>{
  const bad=()=>{throw Error(secret)};
  const one=await run(m=>m==='tools.effective'?both:bad(),key,role,sessionId);
  assert.deepEqual(cleanMetrics(one),{usage:null,tools:available});
  const two=await run(async m=>m==='tools.effective'?bad():report(1),key,role,sessionId);
  assert.deepEqual(cleanMetrics(two),{usage:{tokens:1,input:2,output:3,cacheRead:4,cacheWrite:5,
    recent:[{at:start,tokens:1}]},tools:null});
  assert.deepEqual(cleanMetrics(await run(bad,key,role,sessionId)),missing);
  assert.deepEqual(await inspect(undefined,undefined),missing);
});

test('stale, unordered, oversized, inconsistent or invalid usage is unavailable even for a valid tool report',async()=>{
  const broken=[];
  for(const patch of [{timestamp:0},{timestamp:start-1},{timestamp:8640000000000001},{totalTokens:1.5},
    {input:-1},{output:'4'},{cacheRead:null},{cacheWrite:undefined},{cumulativeTokens:55},
    {input:Number.MAX_SAFE_INTEGER},{totalTokens:Number.MAX_SAFE_INTEGER,cumulativeTokens:undefined}]){
    const sample=report(2);
    Object.assign(sample.points[1],patch);
    broken.push(sample);
  }
  for(const value of [{...report(1),sessionId:'other'},{points:report(1).points},report(0),report(201),
    {sessionId,points:[null]},...broken])
    assert.deepEqual(await inspect(value,both),{usage:null,tools:available});
});

test('only trusted tools count and a session denial overrides availability',async()=>{
  for(const value of [catalog(),catalog({id:'browser',deniedBySession:true},{id:'session_status',deniedBySession:true}),
    catalog({id:'browser',source:'plugin',pluginId:'unrelated'},{id:'session_status',source:'mcp'})])
    assert.deepEqual((await inspect(null,value)).tools,{browser:false,sessionStatus:false});
  assert.deepEqual((await inspect(null,catalog({id:'browser'}))).tools,{browser:true,sessionStatus:false});
  for(const value of [{...both,agentId:'data'},{agentId:role,groups:[null]},catalog({id:'browser',deniedBySession:'true'}),
    catalog({id:'browser'},{id:'browser'}),catalog({id:'other',source:'unknown'})]){
    const result=await inspect(report(1),value);
    assert.equal(result.tools,null);
    assert.equal(result.usage.tokens,1);
  }
});

test('Docker validation rejects malformed records, extra fields, inflated counts and out-of-order samples',async()=>{
  const valid=await inspect(report(2),both);
  const {usage,tools}=valid,[first,second]=usage.recent;
  const invalid=[null,[],{}, {usage}, {tools}, {...valid,model:secret},
    ...[{}, {...tools,browser:1},{...tools,pluginId:secret},{...tools,sessionStatus:null}].map(tools=>({usage,tools})),
    ...[{input:-1},{output:2.5},{cacheWrite:'5'},{cacheRead:NaN},{tokens:Infinity},{tokens:4},{tokens:2},{sessionId},
       {recent:null},{recent:[]},{recent:Array(13).fill(first)},{recent:[second,first]},
       {recent:[{...first,at:0},second]},{recent:[{...first,at:8640000000000001},second]},
       {recent:[{...first,tokens:-1},second]},{recent:[{...first,prompt:secret},second]}]
      .map(patch=>({usage:{...usage,...patch},tools}))];
  for(const value of invalid)assert.throws(()=>cleanMetrics(value),/Unverified session metrics/);
});
