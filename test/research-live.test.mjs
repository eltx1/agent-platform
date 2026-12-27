import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {research} from '../lib/work-research.mjs';
import {queryNative} from '../infra/tenant/native.mjs';
import {configFor} from '../infra/tenant/live/network.mjs';
import {workOperation} from '../infra/tenant/native-work.mjs';

const opt={query:'ما هي الطاقة',parallel:true,domains:'one.org, two.org'};
const rows=['one.org','two.org','other.org'].map(host=>({url:'https://'+host,title:host,text:'example'}));
test('www filters work with mixed case and Arabic commas and never broaden suffixes',async()=>{
  const checked=[];
  const hits=['one.org','www.two.org','blog.two.org','otherone.org','one.org.evil.org','www.org']
    .map(host=>({url:'https://'+host,title:host,text:'evidence'}));
  const search=domains=>research({query:'سؤال',domains},async q=>{checked.push(q);return hits},
    {key:'',transport:async()=>assert.fail('no external calls expected')});
  const data=await search('www.ONE.org،one.org  WWW.two.org');
  assert.deepEqual(data.items.map(x=>x.title),['one.org','www.two.org','blog.two.org']);
  assert.equal(checked[0],'سؤال (site:one.org OR site:two.org)');
  assert.deepEqual((await search('www.org')).items.map(x=>x.title),['www.org']);
  for(const input of ['www..org','https://one.org','a.org,b.org,c.org,d.org,e.org,f.org'])
    await assert.rejects(search(input),/invalid/);
  assert.equal(checked.length,2);
});
const items=rows.map(x=>({...x,excerpts:['web','content']}));
const envelope=(id,result)=>JSON.stringify({jsonrpc:'2.0',result,id});
function mcp(calls,finish){
  return async (url,opts)=>{
    const msg=JSON.parse(opts.body),{id,method}=msg;
    calls.push({msg,url,headers:opts.headers,redirect:opts.redirect});
    if(method==='initialize')return new Response(envelope(id,{protocolVersion:'2025-06-18'}),
      {headers:{'Mcp-Session-Id':'provider-session'}});
    if(method==='notifications/initialized')return new Response(null,{status:202});
    return finish(id);
  };
}
test('web_search has a dedicated runtime and native results take priority without third-party requests',async()=>{
  let scope;
  const runtime={run:async(owner,fn,mode)=>{scope=mode;return fn()}};
  const job={workspaceId:randomUUID(),action:'research.search',query:opt.query,role:'research'};
  const result=await queryNative(runtime,job,(_,d)=>workOperation(d,async(method,args)=>{
    assert.equal(method,'tools.invoke');
    assert.deepEqual(args,{name:'web_search',agentId:'research',args:{query:job.query,count:10}});
    return {ok:true,toolName:'web_search',output:{details:{results:rows.map(r=>({...r,description:r.text}))}}};
  }));
  assert.deepEqual(scope,{webSearch:true});
  const token='1'.repeat(64),config=configFor(token,[],undefined,true);
  assert.deepEqual(config.tools.allow,['web_search']);
  assert.equal(config.browser.enabled,false);
  assert.equal(configFor(token).tools.allow.includes('web_search'),false);
  assert.throws(()=>configFor(token,['one.org'],undefined,true));
  let calls=0;
  const data=await research(opt,async()=>result.items,{key:'',transport:async()=>{calls++}});
  assert.equal(calls,0);
  assert.equal(data.items.length,2);
  assert.equal(data.parallelUsed,false);
  assert.equal(data.limited,false);
});
test('Parallel opt-in only transmits search terms, accepts fragmented SSE and filters untrusted evidence',async()=>{
  const calls=[];
  const transport=mcp(calls,id=>{
    const body=': ping\r\n\r\ndata: '+envelope('different',{})+'\r\n\r\ndata: '+envelope(id,{structuredContent:{results:
      [...items,{url:'http://one.org',title:'bad',excerpts:['bad']}]}})+'\r\n\r\n';
    const bytes=Buffer.from(body);
    return new Response(new ReadableStream({start(c){c.enqueue(bytes.subarray(0,51));c.enqueue(bytes.subarray(51))}}),
      {headers:{'Content-Type':'text/event-stream; charset=utf-8'}});
  });
  const data=await research({...opt,session:'never-forward'},async()=>[],{transport,key:''});
  assert.equal(data.parallelUsed,true);
  assert.equal(data.limited,false);
  assert.deepEqual(data.items.map(i=>i.title),['one.org','two.org']);
  assert.ok(data.items.every(i=>i.text==='web content'));
  assert.equal(calls.length,3);
  assert.ok(calls.every(x=>x.url==='https://mcp.parallel.ai/mcp'&&x.redirect==='error'&&!x.headers.Authorization));
  assert.equal(calls[2].headers['MCP-Session-Id'],'provider-session');
  assert.equal(calls[2].headers['MCP-Protocol-Version'],'2025-06-18');
  const q=opt.query+' (site:one.org OR site:two.org)';
  assert.deepEqual(calls[2].msg.params,{name:'web_search',arguments:{objective:q,search_queries:[q]}});
});
test('supports JSON text and drops mismatched responses, errors, oversized bodies and revoked permissions',async()=>{
  const run=(finish,allowed=()=>true)=>research(opt,async()=>[],{key:'',transport:mcp([],finish),allowed});
  const good=id=>new Response(envelope(id,{content:[{type:'text',text:JSON.stringify({results:items})}]}));
  assert.equal((await run(good)).items.length,2);
  for(const response of [()=>good('wrong'),()=>new Response('x'.repeat(530000)),
    id=>new Response(envelope(id,{isError:true,structuredContent:{results:items}}))]){
    await assert.rejects(run(response),/no_sources/);
  }
  let active=true;
  await assert.rejects(run(id=>{active=false;return good(id)},()=>active),/forbidden/);
  const calls=[];
  await assert.rejects(research({...opt,parallel:false},async()=>[],{key:'',transport:mcp(calls,good)}),/no_sources/);
  assert.equal(calls.length,0);
});
test('unusable web results cannot turn an index-only search into a success for general web',async()=>{
  const data=await research({query:'topic'},async()=>[{...rows[0],url:'http://one.org'}],{key:'',transport:async url=>{
    if(url.includes('wikipedia.org'))return Response.json({query:{search:[{title:'summary',snippet:'ok',pageid:1}]}});
    return new Response(null,{status:503});
  }});
  assert.equal(data.limited,true);
  assert.equal(data.items.length,1);
  assert.equal(data.parallelUsed,false);
});

import {diverseSelection,citationReview} from '../public/research-evidence.js';
test('deep research preserves early work, a late recent result, and individual retrieval labels without adding model context',async()=>{
  const native=async()=>[
    ...[2012,2015,2019,2025].map(date=>({title:'Update '+date,url:'https://one.org/p'+date,date,text:'publication'})),
    {url:'https://two.org/memo?utm_source=a',title:'one copy',text:'findings'},
    {url:'https://www.two.org/memo?utm_source=b',title:'same work',text:'summary'}
  ];
  const seen=[];
  const read=period=>research({...opt,parallel:false,deep:true,period},native,
    {key:'',measure:async(name,fn)=>{seen.push(name);return fn()}});
  const recent=await read('recent'),old=await read('archive');
  assert.equal(recent.items[0].date,'2025');
  assert.equal(old.items[0].date,'2012');
  assert.equal(recent.items.length,4);
  assert.ok(recent.via.every(x=>x==='native'));
  assert.ok(!recent.items.some(x=>'via' in x));
  assert.deepEqual(seen,['research.native','research.native']);
});
test('opted-in Parallel starts while a slow scholarly response is pending and the last authorization check still wins',async()=>{
  let active=true;
  const gate=Promise.withResolvers(),terms=[],seen=[];
  const external=mcp(terms,id=>{
    gate.resolve();
    return Response.json({id,jsonrpc:'2.0',result:{structuredContent:{results:items}}});
  });
  const transport=async(url,opts)=>{
    if(url.includes('mcp.parallel.ai'))return external(url,opts);
    if(url.includes('crossref.org'))await gate.promise;
    return Response.json({});
  };
  const out=await research({query:'topic',deep:true,parallel:true},async()=>[],{
    key:'',transport,allowed:()=>active,measure:async(name,fn)=>{seen.push(name);return fn()}
  });
  assert.ok(out.parallelUsed);
  assert.deepEqual(out.via,['parallel','parallel','parallel']);
  assert.ok(['native','crossref','pmc','datacite','parallel'].every(x=>seen.includes('research.'+x)));
  assert.equal(terms.length,3);
  await assert.rejects(research({query:'topic',deep:true,parallel:true},async()=>{active=false;return []},
    {key:'',transport,allowed:()=>active}),/forbidden/);
  assert.equal(terms.length,3);
});
test('balanced selection and Arabic citation review are deterministic, bounded and preserve original indices',()=>{
  const sources=[{url:'https://one.org',date:'1990'},{url:'https://www.one.org',date:'2000'},{url:'https://two.org',date:''},
    {url:'https://three.org',date:'2024-12-12'},{url:'https://four.org',date:'2025'}];
  assert.deepEqual([...diverseSelection(sources,true,3)],[0,4,2]);
  assert.deepEqual([...diverseSelection(sources,false,3)],[0,2,3]);
  const out=citationReview('# تقرير\nمقارنة النسب [١، ۲] [1]\nThis sentence lacks any numbered evidence.\nClaim [99]\nملاحظة [٥]',sources);
  assert.equal(out.tagged,2);
  assert.deepEqual(out.invalid,[{id:99,line:4}]);
  assert.deepEqual(out.missing.map(x=>x.line),[3]);
  assert.deepEqual(out.hits.map(x=>x.length),[1,1,0,0,1]);
  assert.equal(out.hits[4][0].line,5);
});

test('slow optional sources stop after diverse answers, keep earlier hits and disclose timeouts',async()=>{
  const cancelled=[];
  const transport=async (url,{signal})=>{
    const host=new URL(url).hostname;
    if(host==='en.wikipedia.org')return Response.json({query:{search:[{title:'Evidence',snippet:'Index sample'}]}});
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>{cancelled.push(host);reject(signal.reason)}));
  };
  const result=await research({query:'sample',deep:true},async()=>rows,{transport,key:'',indexGraceMs:40});
  assert.ok(result.via.includes('wiki'));
  assert.ok(result.via.includes('native'));
  for(const index of ['datacite','pmc','crossref'])assert.equal(result.issues[index],'timeout');
  assert.equal(cancelled.length,3);
});
test('a sparse web result waits for index evidence',async()=>{
  const transport=async (url,{signal})=>{
    if(url.includes('crossref.org'))return Response.json({message:{items:[]}});
    await new Promise(r=>setTimeout(r,35));
    assert.equal(signal.aborted,false);
    return Response.json({query:{search:[{title:'Evidence',snippet:'Index sample'}]}});
  };
  const r=await research({query:'sample'},async()=>rows.slice(0,1),{key:'',transport,indexGraceMs:1});
  assert.deepEqual(r.via,['native','wiki']);
});
