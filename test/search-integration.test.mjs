import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {Server} from 'node:http';
import {registerHooks} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {Readable} from 'node:stream';
import {keyOf} from '../infra/tenant/pool.mjs';
import {readLookup} from '../infra/tenant/native-insights.mjs';

// Resolve only the two process boundaries below. Both HTTP handlers, the real
// SQLite check, native validation, scope selection and projections still run.
const nativeURL=new URL('../infra/tenant/native.mjs',import.meta.url).href;
const brokerURL=new URL('../infra/broker.mjs',import.meta.url).href;
const origin='https://search.test',url='https://www.iana.org/',query='طاقة الرياح';
const approved=new Set(),calls=[],lookups=[];
let native,afterCheck,gate;
export const xConfigured=k=>approved.has(k);
export const validRequest=j=>native.validRequest(j);
export const lookupScope=j=>native.lookupScope(j);
export const dockerPool=()=>({
  capacity:()=>({agents:0,privateSessions:0,starting:0,availableMiB:8192,
    canStartAgent:true,canStartPrivate:true,draining:false}),
  run:(owner,fn,scope)=>{lookups.push({owner,scope});return fn()}
});
export async function queryNative(runtime,job){
  const result=await native.queryNative(runtime,job,(k,j)=>readLookup(j,async(method,args)=>{
    calls.push({k,method,...args});
    if(gate){gate.entered.resolve();await gate.release.promise}
    if(j.query==='timeout')throw Error('Synthetic provider timeout');
    const details={
      web_search:{results:[{url,title:'Registry',snippet:'Public source',raw:'private'}]},
      web_fetch:{url,finalUrl:url,status:200,extractMode:'text',title:'Registry',text:'Public page'},
      lord_x_search:{query:j.query,content:'ملخص',citations:['https://x.com/i/status/42','https://other.org/']}
    }[args.name];
    return {ok:true,toolName:args.name,output:{details,private:'ignored'}};
  }));
  if(job.action==='research.xcheck')afterCheck?.();
  return result;
}

async function post(handler,path,payload,headers){
  const req=Readable.from([Buffer.from(payload)]);
  Object.assign(req,{url:path,method:'POST',headers,socket:{remoteAddress:'127.0.0.1'}});
  const res=new EventEmitter(),out=new Headers();
  res.setHeader=(k,v)=>out.set(k,v);
  res.writeHead=(code,h)=>{res.status=code;res.headersSent=true;for(const [k,v] of Object.entries(h))out.set(k,v)};
  res.end=body=>{res.body=body;res.emit('finish')};
  await handler(req,res);
  return new Response(res.body,{status:res.status,headers:out});
}

async function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'lord-search-')),path=join(root,'test.sqlite');
  const old=process.env,listeners=process.listeners('SIGTERM');
  process.env={APP_ORIGIN:origin,DB_PATH:path,CHAT_MODEL:'fixture',AGENT_WORKER_MODE:'external',
    LORD_PRIVATE_BROWSER:'1',LORD_NOVNC_ROOT:root,LORD_TENANT_LIVE:'1',LORD_TENANT_KEY:randomUUID(),
    LORD_TENANT_OWNERS:'*',LORD_RUNTIME_MODE:'tenant',LORD_RUNTIME_NETWORKS:'per-owner'};
  let db;
  t.after(()=>{
    for(const listener of process.listeners('SIGTERM'))if(!listeners.includes(listener))process.off('SIGTERM',listener);
    process.env=old;db?.close();rmSync(root,{recursive:true,force:true});
  });
  t.mock.timers.enable({apis:['Date','setInterval'],now:Date.parse('2026-12-20T23:30Z')});
  const handlers=new Map(),unexpected=[];
  t.mock.method(Server.prototype,'listen',function(port){handlers.set(port,this.listeners('request')[0]);return this});
  t.mock.method(globalThis,'fetch',async(endpoint,opts)=>{
    if(!['http://127.0.0.1:24191/capacity','http://127.0.0.1:24191/native'].includes(endpoint)){
      unexpected.push(endpoint);throw Error('Outside fixture');
    }
    return post(handlers.get(24191),new URL(endpoint).pathname,opts.body,{authorization:opts.headers.Authorization});
  });
  t.after(()=>assert.deepEqual(unexpected,[]));
  const hook=registerHooks({resolve(specifier,context,next){
    if(context.parentURL===brokerURL&&['./tenant/docker.mjs','./tenant/native.mjs'].includes(specifier)||
      context.parentURL===nativeURL&&specifier==='./live/network.mjs')return {shortCircuit:true,url:import.meta.url};
    return next(specifier,context);
  }});
  try{
    native=await import(nativeURL);
    await import(brokerURL);
    await import('../server.mjs');
  }finally{hook.deregister()}
  db=new DatabaseSync(path);
  const call=(route,data,cookie='')=>post(handlers.get(4173),'/api/'+route,JSON.stringify(data),
    {origin,'content-type':'application/json',cookie});
  async function member(handle){
    const res=await call('register',{handle,password:randomUUID()});
    assert.equal(res.status,200);
    const cookie=res.headers.get('set-cookie').split(';')[0];
    const {id}=db.prepare('SELECT id FROM users WHERE handle=?').get(handle);
    async function search(data,expected=200){
      const r=await call('work-tools',{action:'lookup',...data},cookie);
      const body=await r.json();
      assert.equal(r.status,expected,JSON.stringify(body));
      assert.equal(r.headers.get('cache-control'),'no-store');
      return body;
    }
    const debit=()=>db.prepare('SELECT calls FROM x_lookup_calls WHERE owner=?').get(id)?.calls??0;
    return {id,k:keyOf(id),search,debit,logout:()=>call('logout',{},cookie)};
  }
  return {member};
}
const confirmed=()=>({mode:'x',query,consent:true,request:randomUUID()});

test('isolated web API through the OpenClaw broker with offline tools',async t=>{
  const {member}=await fixture(t);
  await t.test('search, independent fetch, owner-only setup and explicit X consent',async()=>{
    const a=await member('first'),b=await member('second');
    approved.add(a.k);
    assert.deepEqual(await a.search({mode:'web',query}),{via:'gateway',items:[{url,title:'Registry',text:'Public source',date:''}]});
    assert.equal(calls.length,1);
    assert.deepEqual(await a.search({mode:'fetch',query:url}),{url,title:'Registry',text:'Public page',truncated:false});
    assert.deepEqual(await a.search({mode:'xcheck',query:'status'}),{configured:true});
    await a.search({mode:'x',query},400);
    await a.search({mode:'x',query,consent:true,request:'bad'},400);
    await b.search({mode:'x',query,consent:true,workspaceId:a.id},400);
    assert.deepEqual(await b.search({mode:'x',query,consent:true}),{configured:false});
    assert.deepEqual(lookups,[{owner:a.id,scope:{webTool:'web'}},{owner:a.id,scope:{webTool:'fetch',hostname:'www.iana.org'}}]);
    assert.deepEqual(calls.map(c=>[c.k,c.method,c.agentId,c.name]),['web_search','web_fetch'].map(n=>[a.k,'tools.invoke','research',n]));
  });
  await t.test('removal between check and dispatch takes no attempt',async()=>{
    const a=await member('rotation');
    approved.add(a.k);
    afterCheck=()=>approved.delete(a.k);
    const n=calls.length;
    try{assert.deepEqual(await a.search({mode:'x',query,consent:true}),{configured:false})}
    finally{afterCheck=null}
    assert.equal(calls.length,n);
    assert.equal(a.debit(),0);
  });
  await t.test('a replay is scoped to the owner and distinct confirmations get new leases',async()=>{
    const a=await member('alice'),b=await member('bob'),request=confirmed(),n=calls.length;
    approved.add(a.k);approved.add(b.k);
    const expected={text:'ملخص',urls:['https://x.com/i/status/42'],truncated:false};
    assert.deepEqual(await a.search(request),expected);
    assert.deepEqual(await a.search(request,409),{error:'x_duplicate'});
    assert.deepEqual(await a.search({...request,query:'changed'},409),{error:'x_duplicate'});
    assert.deepEqual(await b.search(request),expected);
    assert.deepEqual(await a.search(confirmed()),expected);
    assert.deepEqual([a.debit(),b.debit()],[2,1]);
    assert.deepEqual(calls.slice(n).map(c=>[c.k,c.name,c.args]),[a.k,b.k,a.k].map(k=>[k,'lord_x_search',{query}]));
    assert.equal(new Set(lookups.slice(n).map(v=>v.scope.lease)).size,3);
    for(const {scope} of lookups.slice(n))assert.equal(scope.queryHash,createHash('sha256').update(query).digest('hex'));
  });
  await t.test('a simultaneous retry cannot spend twice or retrieve results after logout',async()=>{
    const a=await member('overlap'),request=confirmed(),n=calls.length;
    approved.add(a.k);
    gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};
    const first=a.search(request,403);
    try{
      await Promise.race([gate.entered.promise,first.then(()=>assert.fail('Provider was not called'))]);
      assert.deepEqual(await a.search(request,409),{error:'workspace_busy'});
      assert.equal((await a.logout()).status,200);
    }finally{gate.release.resolve();gate=null}
    assert.deepEqual(await first,{error:'forbidden'});
    assert.equal(calls.length,n+1);
    assert.equal(a.debit(),1);
  });
  await t.test('uncertain results count once and cannot be retried across the UTC reset',async()=>{
    const a=await member('timeout'),request={...confirmed(),query:'timeout'},n=calls.length;
    approved.add(a.k);
    await a.search(request,502);
    assert.equal(a.debit(),1);
    for(let i=0;i<4;i++)await a.search(confirmed());
    t.mock.timers.tick(61000);
    assert.deepEqual(await a.search(confirmed(),429),{error:'x_limit'});
    assert.equal(a.debit(),5);
    t.mock.timers.setTime(Date.parse('2026-12-21T00:01Z'));
    assert.deepEqual(await a.search(request,409),{error:'x_duplicate'});
    await a.search(confirmed());
    assert.equal(a.debit(),1);
    assert.equal(calls.length,n+6);
  });
});
