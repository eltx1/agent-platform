import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readLookup,lookupScope,projectLookup} from '../infra/tenant/native-insights.mjs';
import {queryNative,validRequest} from '../infra/tenant/native.mjs';
import {configFor,researchNetwork} from '../infra/tenant/live/network.mjs';
import {lookup,validLookupRequest,lookupResult} from '../lib/web-lookup.mjs';
import {engine} from '../lib/engine.mjs';
import {workTools} from '../lib/work-tools.mjs';
import {ensureOperations} from '../lib/operations.mjs';

const uid=randomUUID(),member={id:uid},secret='excluded',url='https://www.iana.org/';
const op=(mode,query)=>({action:'research.'+mode,role:'research',query});
const job=(mode,query)=>({...op(mode,query),workspaceId:uid});
const fetchJob=job('fetch',url),query='صناعة الطاقة';
const frame=s=>'<<<EXTERNAL_UNTRUSTED_CONTENT id="776622114466ccda">>>\nSource: Web Fetch\n---\n'+s+'\n<<<END_EXTERNAL_UNTRUSTED_CONTENT id="776622114466ccda">>>';
const page={url,finalUrl:url,title:'Registry',text:frame('Some text'),status:200,extractMode:'text',spill:{path:secret}};
const search={results:[{url,title:frame('Registry'),snippet:frame('Some text'),published:'2024',token:secret}]};
const userLookup=(mode,query)=>({action:'lookup',mode,query});
function mocked(data,fn=()=>{}){
  return async(method,args)=>{
    assert.equal(method,'tools.invoke');assert.equal(args.agentId,'research');
    assert.deepEqual(Object.keys(args).sort(),['agentId','args','name']);fn(args.name,args.args);
    return {ok:true,toolName:args.name,output:{details:{...data,model:secret},content:[secret]}};
  };
}
function setup(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  ensureOperations(db);
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); CREATE TABLE plans(code TEXT PRIMARY KEY); INSERT INTO plans VALUES('trial'); CREATE TABLE agent_jobs(owner TEXT, state TEXT);");
  db.prepare('INSERT INTO users(id) VALUES(?)').run(uid);
  return db;
}

test('rejects non-public, credential-bearing, ambiguous or local destinations before RPC at both boundaries',async()=>{
  for(const raw of ['http://a.org/','https://127.0.0.1/','https://[::1]/','https://u:p@a.org/','https://169.254.169.254/',
    'https://2130706433/','https://localhost/','https://one.home/','https://api.lordai.net/','https://a.org:8080/',
    'https://a.org./','https://a.org/#hash','https://a.org/?api_key=secret','https://a.org/?access_%74oken=one','https://a.org/\\x',
    'https://metadata.google.internal/','https://a.org/x\n','https://a.org/../','https://a.org/'+'x'.repeat(701)]){
    assert.equal(validLookupRequest(op('fetch',raw)),false,raw);
    assert.equal(validRequest(job('fetch',raw)),false,raw);
  }
  for(const patch of [{role:'platform'},{url},{query:123},{headers:{}},{action:'research.private'},{query:' '}]){
    assert.equal(validRequest({...fetchJob,...patch}),false);
    assert.equal(validLookupRequest({...op('fetch',url),...patch}),false);
  }
  assert.equal(validRequest(fetchJob),true);assert.equal(validLookupRequest(op('fetch',url)),true);
  assert.throws(()=>researchNetwork({webTool:'fetch',hostname:'127.0.0.1'}));
});

test('three one-tool policies preserve the internal network boundary, no X billing by default',async()=>{
  const token='a'.repeat(64);
  for(const [mode,host,name] of [['web','mcp.parallel.ai','web_search'],['fetch','www.iana.org','web_fetch'],['x','api.grok.com','lord_x_search']]){
    const scope=lookupScope(job(mode,mode==='fetch'?url:query));
    const net=researchNetwork(scope);
    assert.ok(net.peer.includes('LORD_LOOKUP_HOST='+host));assert.ok(net.tenant.includes('HTTPS_PROXY=http://lord-browser-proxy:3128'));
    const cfg=configFor(token,[],undefined,mode,false,false,'xai-'+token);
    assert.deepEqual(cfg.tools.allow,[name]);assert.equal(cfg.browser.enabled,false);
    assert.equal(cfg.tools.web.fetch.enabled,mode==='fetch');
    if(mode==='fetch'){
      assert(net.tenant.includes('NODE_USE_ENV_PROXY=1'));
      assert.equal(cfg.tools.web.fetch.maxRedirects,0);
      assert.equal(cfg.tools.web.fetch.useTrustedEnvProxy,true);
      assert.equal(cfg.tools.web.fetch.ssrfPolicy.dangerouslyAllowPrivateNetwork,false);
    }
    if(mode==='x'){
      assert.deepEqual(cfg.plugins.allow,['lord-x']);
      assert.deepEqual(Object.keys(cfg.agents.entries),['research']);
      assert(net.tenant.includes('NODE_USE_ENV_PROXY=1'));
    }
    assert(!JSON.stringify(cfg).includes('xai-'));
    assert.throws(()=>configFor(token,['site.org'],null,mode));
  }
  assert.throws(()=>configFor(token,[],null,'x'));
  for(const j of [job('xcheck','status'),job('x',query)])
    assert.deepEqual(await queryNative({run:assert.fail},j),{configured:false});
});

test('pinned tools.invoke adapters project the selected operation only and reject redirects, metadata and forged tool receipts',async()=>{
  const run=(0,eval)('('+readLookup.toString()+')');
  const fetch=await run(fetchJob,mocked(page,(name,args)=>{
    assert.equal(name,'web_fetch');assert.deepEqual(args,{url,extractMode:'text',maxChars:9000});
  }));
  assert.deepEqual(fetch,{url,title:'Registry',text:'Some text',truncated:false});
  for(const patch of [{finalUrl:'https://other.org/'},{status:301},{error:'denied'}])
    await assert.rejects(run(fetchJob,mocked({...page,...patch})));
  await assert.rejects(run(fetchJob,async()=>({ok:true,toolName:'web_search',output:{details:page}})));
  const j=job('x',query);
  const x=await run(j,mocked({query,content:'Based on the posts',citations:['https://x.com/i/status/123','https://fake.x.com.bad.org/','javascript:bad()']},
    (name,args)=>{assert.equal(name,'lord_x_search');assert.deepEqual(args,{query})}));
  assert.deepEqual(lookupResult(j,projectLookup(j,x)),{text:'Based on the posts',truncated:false,urls:['https://x.com/i/status/123']});
  assert.throws(()=>lookupResult(fetchJob,{...fetch,url:'https://unrelated.org/'}));
  assert.throws(()=>projectLookup(fetchJob,{...fetch,url:'https://unrelated.org/'}));
});

test('work tools through real web policy and broker selection to scoped research RPC, with post-call revocation',async t=>{
  const db=setup(t),calls=[];
  let valid=true;
  const service=engine(db,{product:{admin:()=>false,entitlement:()=>({agent:true,code:'trial'})},ai:{select(){}},
    routing:{live:true,allowed:()=>true,capacityKey:secret},capacity:async()=>({native:1,work:1,draining:false}),
    transport:async(endpoint,init)=>{
      assert.equal(endpoint,'http://127.0.0.1:24191/native');assert.equal(init.redirect,'error');
      const sent=JSON.parse(init.body);
      assert.equal(sent.workspaceId,uid);
      const data=await queryNative({run:(owner,fn,scope)=>{assert.equal(owner,uid);calls.push(scope);return fn()}},
        sent,(_k,j)=>readLookup(j,mocked(j.action==='research.fetch'?page:search)));
      if(calls.length===3)valid=false;
      return Response.json({...data,private:secret});
    }});
  const action=d=>workTools(db,{engine:service}).action(member,'session',d,()=>valid);
  const w=userLookup('web',query);
  await assert.rejects(action({...w,workspaceId:randomUUID()}),e=>e.status===400);
  db.prepare("INSERT INTO agent_jobs(owner,state) VALUES(?,'running')").run(uid);
  await assert.rejects(action(w),e=>e.status===409);db.exec('DELETE FROM agent_jobs');
  assert.deepEqual(await action(w),{via:'gateway',items:[{title:'Registry',url,text:'Some text',date:'2024'}]});
  const f=await action(userLookup('fetch',url));
  assert.equal(f.text,'Some text');assert(!JSON.stringify(f).includes(secret));
  await assert.rejects(action(w),e=>e.status===403);
  assert.deepEqual(calls,[{webTool:'web'},{webTool:'fetch',hostname:'www.iana.org'},{webTool:'web'}]);
});

test('no hidden X request, owner-specific confirmation and persistent daily attempt limit',async t=>{
  const db=setup(t);let count=0;
  const e={canUse:()=>true,allowsMeteredResearch:()=>true,request:async(_u,d,_kind,_valid,reserve)=>{
    if(d.action==='research.xcheck')return {configured:true};
    reserve();
    return {text:'ok '+(++count)};
  }};
  const call=props=>lookup(db,e,member,{...userLookup('x',query),...props},()=>true,assert.fail);
  for(const patch of [{},{consent:false},{consent:true,workspaceId:uid}])await assert.rejects(call(patch),e=>e.status===400);
  assert.equal(count,0);
  for(let i=0;i<5;i++)await call({consent:true});
  await assert.rejects(call({consent:true}),e=>e.code==='x_limit');assert.equal(count,5);
  db.prepare('DELETE FROM users WHERE id=?').run(uid);
  assert.equal(db.prepare('SELECT count(*) AS n FROM x_lookup_calls').get().n,0);
});

test('keyless fallback uses the selected service only after a missing provider and reports provenance',async t=>{
  const db=setup(t),calls=[];
  const transport=async(endpoint,init)=>{
    assert.equal(endpoint,'https://mcp.parallel.ai/mcp');assert.equal(init.redirect,'error');
    const {id,method,params}=JSON.parse(init.body);calls.push(method);
    if(!id)return new Response(null,{status:202});
    if(method==='tools/call')assert.deepEqual(params.arguments.search_queries,[query]);
    const result=method==='initialize'?{protocolVersion:'2025-11-25'}:{structuredContent:{results:[{title:'Registry',url,excerpts:['safe']}]}};
    return Response.json({jsonrpc:'2.0',id,result});
  };
  const call=status=>lookup(db,{canUse:()=>true,request:async()=>{throw Object.assign(Error(),{status})}},member,userLookup('web',query),()=>true,transport);
  for(const status of [400,403,409,503])await assert.rejects(call(status));
  assert.deepEqual(calls,[]);
  assert.deepEqual(await call(502),{via:'platform',items:[{title:'Registry',url,text:'safe',date:''}]});
  assert.deepEqual(calls,['initialize','notifications/initialized','tools/call']);
});

test('disposable managed search provider uses one host, scoped MCP state, fragmented events and no prompts beyond the query',async t=>{
  const {stageSearchProvider}=await import('../infra/tenant/live/network.mjs');
  const {mkdtempSync,readFileSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const root=mkdtempSync(join(tmpdir(),'research-adapter-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const path=join(root,'provider');
  stageSearchProvider(path);
  const {default:plugin}=await import(path+'/index.cjs');
  const manifest=JSON.parse(readFileSync(path+'/openclaw.plugin.json'));
  const cfg=configFor('a'.repeat(64),[],null,'web');
  assert.equal(cfg.tools.web.search.provider,plugin.id);
  assert.deepEqual(manifest.contracts.webSearchProviders,[plugin.id]);
  let tool;
  plugin.register({registerWebSearchProvider(provider){
    assert.equal(provider.id,plugin.id);assert.equal(provider.requiresCredential,false);
    tool=provider.createTool();
  }});
  const calls=[];
  t.mock.method(globalThis,'fetch',async(endpoint,init)=>{
    assert.equal(endpoint,'https://mcp.parallel.ai/mcp');assert.equal(init.redirect,'error');
    const {method,params,id}=JSON.parse(init.body);
    calls.push(method);
    if(method==='initialize')return Response.json({jsonrpc:'2.0',id,result:{protocolVersion:'2025-11-25'}},{headers:{'Mcp-Session-Id':'bound'}});
    assert.equal(init.headers['MCP-Session-Id'],'bound');
    assert.equal(init.headers.authorization,undefined);
    if(method==='notifications/initialized')return new Response(null,{status:202});
    assert.deepEqual(params,{name:'web_search',arguments:{objective:query,search_queries:[query]}});
    const result={structuredContent:{results:[{title:'Test',url,excerpts:['public','data'],secret}]}};
    const bytes=Buffer.from('data: '+JSON.stringify({jsonrpc:'2.0',id,result})+'\n\n');
    return new Response(new ReadableStream({start(c){c.enqueue(bytes.subarray(0,8));c.enqueue(bytes.subarray(8));c.close()}}),
      {headers:{'Content-Type':'text/event-stream'}});
  });
  const result=await tool.execute({query,count:2},{signal:AbortSignal.timeout(5000)});
  assert.deepEqual(result.results,[{title:'Test',url,snippet:'public data',published:''}]);
  assert.deepEqual(calls,['initialize','notifications/initialized','tools/call']);
  await assert.rejects(tool.execute({query:''}));
});
