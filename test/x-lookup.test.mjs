import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {stageXProvider,configFor} from '../infra/tenant/live/network.mjs';
import {readLookup,lookupScope,projectLookup} from '../infra/tenant/native-insights.mjs';
import {lookupResult} from '../lib/web-lookup.mjs';

const query='أخبار الطاقة',key='xai-'+randomBytes(32).toString('hex');
const job={role:'research',action:'research.x',query,workspaceId:randomUUID()};
const result={status:'completed',usage:{server_side_tool_usage_details:{x_search_calls:1}},
  citations:['https://x.com/i/status/123?utm_source=tracking','https://fake.x.com.evil.org','https://evil@x.com/'],
  output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'ملخّص البحث',
    annotations:[{type:'url_citation',url:'https://twitter.com/account/status/123#section'}]}]}]};

// Run the exact staged CommonJS bytes with a synthetic lease and no native
// fetch, file, network or process primitives exposed by the test harness.
function isolated(t,respond=()=>Response.json(result),lease={key,queryHash:lookupScope(job).queryHash}){
  const root=mkdtempSync(join(tmpdir(),'lord-x-tool-')),dir=join(root,'search');
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  stageXProvider(dir);
  const cfg=configFor('f'.repeat(64),[],null,'x',false,false,key);
  const source=readFileSync(dir+'/index.cjs','utf8'),manifest=JSON.parse(readFileSync(dir+'/openclaw.plugin.json'));
  assert(!source.includes(key)&&!JSON.stringify(cfg).includes(key));
  assert.deepEqual(manifest.contracts.tools,cfg.tools.allow);
  assert.deepEqual(cfg.plugins.allow,[manifest.id]);
  const calls=[];
  let used=false;
  const fs={
    readFileSync(path,encoding){
      assert.equal(path,'/run/lord-x-lease');assert.equal(encoding,'utf8');
      return JSON.stringify(lease);
    },
    writeFileSync(path,marker,opts){
      assert.equal(path,'/tmp/lord-x-used');assert.equal(marker,'1');assert.equal(opts.flag,'wx');
      if(used)throw Error('Already used');
      used=true;
    }
  };
  function load(){
    const module={};
    runInNewContext(source,{
      module,AbortSignal,Buffer,URL,
      require:id=>id==='node:fs'?fs:id==='node:crypto'?{createHash}:assert.fail('Unexpected import'),
      fetch:async(url,init)=>{
        calls.push({url,init});
        return respond();
      }
    });
    let tool;
    module.exports.register({registerTool:t=>{tool=t}});
    assert.equal(tool.name,'lord_x_search');
    assert.equal(tool.resultContentSource,'network');
    return tool;
  }
  return {tool:load(),load,calls};
}

test('X tool sends only the confirmed query and one bounded x_search request, projects direct citations, rejects replay',async t=>{
  const {tool,load,calls}=isolated(t);
  await assert.rejects(tool.execute('a',{query:'different query'}));
  await assert.rejects(tool.execute('a',{query,model:'other'}));
  await assert.rejects(tool.execute('a',{query},AbortSignal.abort()));
  assert.equal(calls.length,0);
  const data=await readLookup(job,async(method,req)=>{
    assert.equal(method,'tools.invoke');
    assert.deepEqual(req,{agentId:'research',name:tool.name,args:{query}});
    return {ok:true,toolName:req.name,output:await tool.execute('a',req.args)};
  });
  const projected=lookupResult(job,projectLookup(job,data));
  assert.equal(projected.text,'ملخّص البحث');
  assert.deepEqual(projected.urls,['https://x.com/i/status/123','https://twitter.com/account/status/123']);
  assert(!JSON.stringify(projected).includes(key));
  await assert.rejects(load().execute('b',{query}));
  assert.equal(calls.length,1);
  const [{url,init}]=calls;
  assert.equal(url,'https://api.grok.com/v1/responses');
  assert.equal(init.method,'POST');assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');
  assert.equal(init.headers.Authorization,'Bearer '+key);
  assert.deepEqual(JSON.parse(init.body),{model:'grok-4.7',input:[{role:'user',content:query}],tools:[{type:'x_search'}],
    max_turns:1,max_output_tokens:1200,parallel_tool_calls:false,store:false});
});

test('X tool fails closed without the exact lease, successful X tool use or a complete sanitized response',async t=>{
  for(const lease of [{},{key:'bad',queryHash:lookupScope(job).queryHash},{key,queryHash:'0'.repeat(64)}]){
    const {tool,calls}=isolated(t,assert.fail,lease);
    await assert.rejects(tool.execute('a',{query}),{message:'X search unavailable'});
    assert.equal(calls.length,0);
  }
  for(const respond of [
    ()=>Response.json({...result,usage:{}}),
    ()=>Response.json({...result,usage:{server_side_tool_usage_details:{x_search_calls:0}}}),
    ()=>Response.json({...result,status:'incomplete'}),
    ()=>Response.json({...result,error:{message:key}}),
    ()=>Response.json({...result,output:[{type:'message',role:'assistant',content:[{type:'output_text',text:key}]}]}),
    ()=>Response.json({...result,unrelated:'0'.repeat(256000)}),
    ()=>new Response(key,{status:429}),()=>{throw Error(key)}
  ]){
    const {tool,calls}=isolated(t,respond);
    await assert.rejects(tool.execute('a',{query}),{message:'X search unavailable'});
    await assert.rejects(tool.execute('a',{query}));
    assert.equal(calls.length,1);
  }
});

test('X tool accepts completed X calls when older responses omit usage counters',async t=>{
  const {tool}=isolated(t,()=>Response.json({...result,usage:undefined,
    output:[{type:'custom_tool_call',name:'x_semantic_search',status:'completed'},...result.output]}));
  const answer=await tool.execute('a',{query});
  assert.equal(answer.details.content,'ملخّص البحث');
});

test('the account-specific X lease is destroyed before the next unscoped gateway call',async()=>{
  const {pool}=await import('../infra/tenant/pool.mjs');
  const events=[];
  const runtime=pool({paused:()=>false,start:async(_,__,scope)=>{events.push(scope?.webTool||'plain');return {}},stop:async()=>events.push('off')});
  const request=async()=>runtime.run(job.workspaceId,()=>({result:1}),lookupScope(job));
  assert.deepEqual(await request(),{result:1});
  assert.equal(runtime.status(job.workspaceId).mode,'off');
  assert.deepEqual(events,['x','off']);
  await runtime.run(job.workspaceId,()=>true);
  assert.deepEqual(events,['x','off','plain']);
  await assert.rejects(runtime.run(job.workspaceId,()=>{throw Error('timer')},lookupScope(job)),/timer/);
  assert.deepEqual(events,['x','off','plain','off','x','off']);
  assert.equal(runtime.status(job.workspaceId).mode,'off');
});
