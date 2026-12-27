import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {workTools} from '../lib/work-tools.mjs';
import {sources,research,pagePassages} from '../lib/work-research.mjs';
import {engine} from '../lib/engine.mjs';
import {ensureOperations} from '../lib/operations.mjs';
import {readLookup} from '../infra/tenant/native-insights.mjs';
import {queryNative,validRequest} from '../infra/tenant/native.mjs';
import {configFor,researchNetwork,stageSearchProvider} from '../infra/tenant/live/network.mjs';
import {citationReview} from '../public/research-evidence.js';

test('staged keyless provider extracts only public result rows without following links or attempting challenges',async t=>{
  const root=mkdtempSync(join(tmpdir(),'lord-public-web-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  stageSearchProvider(root+'/search',true);
  const {default:plugin}=await import(root+'/search/index.cjs');
  const cfg=configFor('1'.repeat(64),[],null,true);
  assert.deepEqual(cfg.plugins.allow,['lord-search']);
  assert.equal(cfg.tools.web.search.provider,plugin.id);
  assert.deepEqual(cfg.tools.allow,['web_search']);
  const net=researchNetwork({webSearch:true});
  assert.ok(net.peer.includes('LORD_LOOKUP_HOST=html.duckduckgo.com'));
  assert.ok(net.tenant.includes('NODE_USE_ENV_PROXY=1'));
  let tool;
  plugin.register({registerWebSearchProvider(p){tool=p.createTool()}});
  let calls=0;
  const query='ما هو السجل؟';
  let body='<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.iana.org%2F&amp;rut=x">A &amp; B</a>'+
    '<a class="result__snippet">An &#x627; <b>answer</b></a>'+
    '<a class="result__a" href="http://unsafe.org/">ignore</a><a class="result__snippet">discard</a>'+
    '<a href="https://docs.example.org/page" class="result__a">Data</a><a class="result__snippet">Details</a>';
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    assert.equal(new URL(url).origin,'https://html.duckduckgo.com');
    assert.deepEqual(Object.fromEntries(new URL(url).searchParams),{q:query,kp:'-1'});
    assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');
    calls++;
    return new Response(body,{headers:{'Content-Type':'text/html; charset=utf-8'}});
  });
  const run=()=>tool.execute({query,count:4});
  assert.deepEqual((await run()).results,[
    {title:'A & B',url:'https://www.iana.org/',snippet:'An ا answer'},
    {title:'Data',url:'https://docs.example.org/page',snippet:'Details'}
  ]);
  body='<form id="challenge-form"></form>';await assert.rejects(run(),/unavailable/);
  body='X'.repeat(524289);await assert.rejects(run(),/unavailable/);
  assert.equal(calls,3);
});

function service(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  ensureOperations(db);
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY); CREATE TABLE plans(code TEXT PRIMARY KEY); INSERT INTO plans VALUES('trial'); CREATE TABLE agent_jobs(owner TEXT, state TEXT); CREATE TABLE project_tasks(id TEXT,role TEXT)");
  const member={id:randomUUID()},leases=[],native=[],attempts=[];
  const api=engine(db,{product:{admin:()=>false,entitlement:()=>({agent:true,code:'trial'})},ai:{select(){}},
    routing:{live:true,allowed:()=>true,capacityKey:'private'},capacity:async()=>({native:1,work:1,researchBatch:1,draining:false}),
    transport:async(endpoint,init)=>{
      assert.equal(endpoint,'http://127.0.0.1:24191/native');
      const job=JSON.parse(init.body);
      assert.equal(job.workspaceId,member.id);
      const response=await queryNative({run:(_id,fn,scope)=>{leases.push(scope);return fn()}},job,
        (_key,job)=>readLookup(job,async(method,args)=>{
          assert.equal(method,'tools.invoke');
          const q=args.args.query;
          native.push(args);
          if(args.name==='web_fetch'){
            const url=args.args.url;
            return {ok:true,toolName:args.name,output:{details:{url,finalUrl:url,extractMode:'text',status:200,
              text:'Navigation '.repeat(200)+'Solar evidence from the science archive.',truncated:true}}};
          }
          await Promise.resolve();
          assert.equal(native.length,3,'all terms submitted before resolving the first query');
          if(q.startsWith('missing'))throw Error();
          const url='https://'+(q.startsWith('Solar')?'one.org':'two.org')+'/';
          return {ok:true,toolName:args.name,output:{details:{results:[{title:'Journal',url,snippet:'Study excerpt'}]}}};
        }));
      return Response.json(response);
    }});
  const tools=workTools(db,{engine:api,jobs:{projectSessions:true,draft:(owner,title,_,options)=>{
    attempts.push(options);return {id:randomUUID()};
  }}});
  const run=(data,session='mine',user=member)=>tools.action(user,session,data,()=>true);
  return {run,leases,native,attempts,db,member,canPrepare:tools.canPrepareReport};
}

test('paused and busy accounts cannot start direct scholarly requests',async t=>{
  const {run,leases,db,member}=service(t);
  const calls=[];
  t.mock.method(globalThis,'fetch',async url=>{calls.push(url);throw Error()});
  const request={action:'research',query:'Solar',deep:true,parallel:true};
  db.exec('UPDATE operation_policy SET paused=1');
  await assert.rejects(run(request),/workspace_busy/);
  db.exec('UPDATE operation_policy SET paused=0');
  db.prepare("INSERT INTO agent_jobs VALUES(?, 'running')").run(member.id);
  await assert.rejects(run(request),/workspace_busy/);
  assert.deepEqual(calls,[]);assert.deepEqual(leases,[]);
});

test('research and alternate Web Fetch passages share reviewed snapshots, protect account and session, reject stale submissions',async t=>{
  const {run,leases,native,attempts,member,canPrepare}=service(t);
  const {ticket,items,revision}=await run({action:'research',query:'Solar evidence',angles:['missing','historic'],domains:'one.org,two.org',deep:true});
  assert.deepEqual(items.map(r=>r.url),['https://one.org/','https://two.org/']);
  assert.equal(canPrepare(member.id,'mine',ticket),true);
  assert.equal(canPrepare(member.id,'other',ticket),false);
  assert.equal(canPrepare('other','mine',ticket),false);
  assert.equal(canPrepare(member.id,'mine','expired'),false);
  assert.equal(revision,0);
  assert.deepEqual(leases,[{webSearch:true}]);
  assert.deepEqual(native.map(x=>x.args.query),['Solar evidence','missing','historic'].map(q=>q+' (site:one.org OR site:two.org)'));
  const enrich={action:'enrich',index:0,ticket};
  await assert.rejects(run(enrich,'other'),/stale/);
  await assert.rejects(run(enrich,'mine',{id:randomUUID()}),/stale/);
  const best=await run(enrich);
  assert.equal(best.truncated,true);
  assert.equal(best.total,2);assert.equal(best.part,1);
  assert.match(best.text,/Solar evidence/);
  const earlier=await run({...enrich,action:'passage',part:0});
  assert.match(earlier.text,/Navigation/);
  assert.equal(earlier.revision,2);
  await assert.rejects(run({...enrich,action:'passage',part:9}),/invalid/);
  assert.deepEqual(leases,[{webSearch:true},{webTool:'fetch',hostname:'one.org'}]);
  const start={action:'run',request:randomUUID(),title:'Compare observations',role:'research',selected:[0,1],ticket};
  await assert.rejects(run({...start,revision:1}),/stale/);
  await run({...start,revision:2});
  const evidence=JSON.parse(attempts[0].file.content);
  assert.equal(evidence[0].text,earlier.text);assert.equal(evidence[0].fetched,true);
  assert.ok(!attempts[0].file.content.includes('Solar evidence'));
});
test('a full native batch interleaves distinct results while respecting the JSON byte limit',async()=>{
  const job={workspaceId:randomUUID(),action:'research.search',role:'research',query:'a',angles:['b','c']};
  for(const text of ['Study','森'.repeat(600)]){
    const output=await readLookup(job,async(_,{name,args})=>({ok:true,toolName:name,output:{details:{
      results:Array.from({length:10},(_,i)=>({url:'https://'+args.query+'.org/'+i+'x'.repeat(600),title:'研'.repeat(180),snippet:text}))
    }}}));
    assert.ok(Buffer.byteLength(JSON.stringify(output))<60000);
    assert.ok(output.items.length>10&&output.items.length<=24);
    if(text==='Study')assert.equal(output.items.length,24);
    assert.deepEqual(output.items.slice(0,3).map(x=>new URL(x.url).hostname),['a.org','b.org','c.org']);
  }
});

test('batch input, link policy and UTF-8 passages are bounded',()=>{
  const job={workspaceId:randomUUID(),action:'research.search',role:'research',query:'primary'};
  for(const angles of [null,[],['primary'],['1','1'],['1','2','3'],['\r'],['x'.repeat(851)]]){
    assert.equal(validRequest({...job,angles}),false);
  }
  assert.equal(validRequest({...job,angles:['q']}),true);
  assert.equal(validRequest({...job,angles:['q'],private:true}),false);
  const text='a'.repeat(2199)+'😀'.repeat(2000);
  const {passages}=pagePassages(text,'a');
  assert.equal(passages.join(''),text);
  assert.ok(passages.every(p=>p.isWellFormed()&&p.length<=2200));
  assert.throws(()=>pagePassages('x'.repeat(9001),'q'));
  assert.deepEqual(sources(['https://a.org/?access_token=b','https://a.private/','https://a.org/?sig=foo']
    .map(url=>({title:'Hidden',url,text:'sample'}))),[]);
});

test('DataCite sparse fields and fallback, recent and historic windows, partial failure transparency',async()=>{
  const endpoints=[];
  const out=await research({query:'Solar?',deep:true,angles:['primary studies','history']},async()=>[],{key:'',transport:async(url,opts)=>{
    const {hostname,searchParams}=new URL(url);
    assert.equal(opts.redirect,'error');
    endpoints.push({hostname,searchParams});
    if(hostname==='api.datacite.org')return Response.json({data:[null,
      {id:'10.1212/old',attributes:{title:'Missing metadata'}},
      {id:'10.1000/one',attributes:{titles:[{title:'Archive'}],url:'http://example.org',publisher:{name:'Library'},publicationYear:1994}},
      {attributes:{doi:'10.1000/two',titles:[{title:'Data'}],url:'https://trusted.edu/dataset',descriptions:[{description:'body',descriptionType:'Abstract'}]}}]});
    if(hostname==='api.crossref.org')return Response.json({message:{items:[]}});
    if(hostname.endsWith('wikipedia.org'))return Response.json({query:{search:[]}});
    return new Response(null,{status:503});
  }});
  const fields=endpoints.find(x=>x.hostname==='api.datacite.org').searchParams;
  assert.ok(fields.get('fields[dois]').includes('descriptions'));
  assert.equal(fields.get('query'),'Solar');
  const windows=endpoints.filter(x=>x.hostname==='api.crossref.org').map(x=>x.searchParams.get('filter'));
  const year=new Date().getUTCFullYear();
  assert.deepEqual(windows,['from-pub-date:'+(year-2),'until-pub-date:'+(year-3)]);
  assert.deepEqual(out.via,['datacite','datacite']);
  assert.equal(out.items[0].url,'https://doi.org/10.1000/one');
  assert.deepEqual(out.items.map(x=>x.kind),['metadata','abstract']);
  assert.equal(out.limited,true);assert.deepEqual(out.failed,['pmc']);
});

test('bilingual citations flag missing and mismatched PDF pages and uncited claims on the same line',()=>{
  const result=citationReview('Verified [1]. Another unsupported factual statement follows.\n' +
    'الدراسة [٢، ص. ٤].\nWrong page [2, p. 6]\nNo page [2]\nص ٤ [۲]\n[2] (page 4)\nWrong ID [9, p. 1]',[{}, {page:4}]);
  assert.deepEqual(result.invalid,[{line:7,id:9}]);
  assert.deepEqual(result.missing.map(x=>x.line),[1]);
  assert.deepEqual(result.pages,[{line:3,id:2,expected:4,actual:6},{line:4,id:2,expected:4,actual:null}]);
  assert.equal(result.hits[1].length,5);
  assert.equal(result.tagged,4);
});

test('citation ranges accept bilingual and overlapping lists without expanding invalid intervals or hiding page errors',()=>{
  const rows=Array.from({length:5},()=>({}));
  const out=citationReview('All sources are snippets or abstracts [1–5].\nالمصادر [١-٣، ٢، ۵].\n[2 — 3,4]',rows);
  assert.equal(out.tagged,3);
  assert.deepEqual(out.hits.map(s=>s.length),[2,3,3,2,2]);
  const invalid=citationReview('[0–3] [3-2] [1-99999] [1–6]',rows);
  assert.deepEqual(invalid.invalid.map(r=>r.id),['0–3','3-2','1-99999','1–6']);
  assert.equal(invalid.hits.flat().length,0);
  const pdf=citationReview('تجربة [١–٣، ص. ٤].\nSources [1–2]',[{}, {page:4},{page:5}]);
  assert.deepEqual(pdf.pages,[{line:1,id:3,expected:5,actual:4},{line:2,id:2,expected:4,actual:null}]);
  assert.equal(pdf.tagged,0);
});

test('public Crossref list requests share one slot across searches, recover from failure and recheck consent',async()=>{
  const starts=[],gate=Promise.withResolvers(),began=Promise.withResolvers();
  let inflight=0,peak=0,valid=true;
  const transport=async url=>{
    if(url.includes('wikipedia.org'))return Response.json({query:{search:[{title:'Solar energy',snippet:'overview',pageid:111}]}});
    if(!url.includes('crossref.org'))return Response.json({});
    starts.push(performance.now());
    peak=Math.max(peak,++inflight);
    try{
      if(starts.length===1){began.resolve();await gate.promise;return new Response(null,{status:503})}
      return Response.json({message:{items:[]}});
    }finally{inflight--}
  };
  const run=allowed=>research({query:'solar'},async()=>[],{key:'',transport,allowed});
  const a=run();
  await began.promise;
  const b=run(),cancelled=assert.rejects(run(()=>valid),/forbidden/);
  valid=false;
  gate.resolve();
  const [first,second]=await Promise.all([a,b,cancelled]);
  assert.deepEqual(first.failed,['crossref']);
  assert.deepEqual(second.failed,[]);
  assert.equal(second.items[0].url,'https://en.wikipedia.org/wiki/Solar_energy');
  assert.equal(peak,1);assert.equal(starts.length,2);
  assert.ok(starts[1]-starts[0]>=1000);
});

import {reportText} from '../public/research-evidence.js';
test('check figures only in the cited passages and export the evidence in plain text',()=>{
  const rows=[{title:'Paper',url:'file:page/13',page:13,excerpt:'Growth ١٠٫٥% from 2,300 records.'},
    {title:'Second',url:'https://example.org',excerpt:'The estimate is 89',checked:'2026-01-01'}];
  const text='الزيادة 10.5% من ٢٬٣٠٠ عينة [١، ص ١٣].\nEstimate was ٨٩ [1, p. 13].\nWrong reference [99]';
  const check=citationReview(text,rows);
  assert.deepEqual(check.numbers,[{line:2,ids:[1],values:['89']}]);
  const file=reportText(text,rows,check);
  for(const word of [text,rows[0].excerpt,rows[1].url,rows[1].checked,'Page 13','Invalid source','Figures absent'])assert.ok(file.includes(word));
  assert.equal(citationReview('Estimate 89 [2]',rows).numbers.length,0);
});

test('quote checks normalize script variants, stay with cited rows and distinguish evidence scope',()=>{
  const rows=[{title:'Study',kind:'abstract',url:'https://example.org/a',excerpt:'Total 123    samples in Cairo'},
    {title:'Other',kind:'metadata',url:'https://example.org/b',excerpt:'في القاهرة الآن'},
    {title:'Third',fetched:true,url:'https://example.org/c',excerpt:'unrelated'}];
  const text='“TOTAL ١٢٣ samples” [1].\n«في القاهرة الآن» [1].\n"في القاهرة الآن" [1, 2].';
  const r=citationReview(text,rows);
  assert.equal(r.used,2);
  assert.deepEqual(r.quotes,[{line:2,ids:[1],text:'في القاهرة الآن'}]);
  const exportText=reportText(text,rows,r);
  for(const label of ['Sources cited 2 / 3','Paper abstract','Publication metadata','Page passage','Quote absent from cited excerpts'])
    assert.ok(exportText.includes(label));
  assert.equal(citationReview('«عينة بحثية غير مطابقة» [1].\n'.repeat(500),rows).quotes.length,12);
});
test('a temporary DataCite outage receives one metadata-only retry, without full-text or provider leakage',async()=>{
  const calls=[];
  const out=await research({query:'Solar cells',deep:true},async()=>[],{key:'',transport:async(url,opts)=>{
    const u=new URL(url);
    if(u.hostname==='api.datacite.org'){
      calls.push(u.searchParams);
      assert.equal(opts.redirect,'error');
      if(calls.length===1)return new Response('private body',{status:503});
      return Response.json({data:[{id:'10.1000/solar',attributes:{titles:[{title:'PV'}],publisher:{name:'Archive'}}}]});
    }
    if(u.hostname==='api.crossref.org')return Response.json({message:{items:[]}});
    if(u.hostname.endsWith('wikipedia.org'))return Response.json({query:{search:[]}});
    return Response.json({resultList:{result:[]}});
  }});
  assert.equal(calls.length,2);assert.equal(calls[1].get('page[size]'),'3');
  assert.equal(calls[1].get('query'),calls[0].get('query'));
  assert.ok(!calls[1].get('fields[dois]').includes('descriptions'));
  assert.deepEqual(out.via,['datacite']);assert.equal(out.items[0].kind,'metadata');
  assert.deepEqual(out.failed,[]);assert.doesNotMatch(JSON.stringify(out),/private body/);
});
test('busy gateway and index denials are distinct, never replayed and contain no raw errors',async()=>{
  let count=0;
  const out=await research({query:'Solar cells',deep:true},async()=>{throw Object.assign(Error('private terms'),{status:409})},
    {key:'',transport:async url=>{
      const h=new URL(url).hostname;
      if(h==='api.datacite.org'){count++;return new Response('private details',{status:403})}
      if(h==='api.crossref.org')return Response.json({message:{items:[]}});
      if(h.endsWith('wikipedia.org'))return Response.json({query:{search:[{title:'PV',snippet:'Solar power'}]}});
      return Response.json({resultList:{result:[]}});
    }});
  assert.equal(count,1);assert.deepEqual(out.issues,{native:'busy',datacite:'denied'});
  assert.doesNotMatch(JSON.stringify(out),/private terms|private details/);
});

test('table headings are not missing citations and do not mask numerical claims or wrong references',()=>{
  const report=citationReview([
    '| Evidence | What it establishes |','| :--- | ---: |',
    '| Field work | degradation in a sample [1] |',
    'Loss was 12% | Observation','--- | ---',
    'Data [7] | Interpretation','--- | ---',
    'A long factual assertion | This is a sentence, not a heading.'
  ].join('\n'),[{text:'field work'}]);
  assert.equal(report.used,1);
  assert.deepEqual(report.missing.map(x=>x.line),[4,8]);
  assert.deepEqual(report.invalid,[{line:6,id:7}]);
});
