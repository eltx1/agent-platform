import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import http from 'node:http';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {modelBridge} from '../infra/tenant/pilot/host-model.mjs';
import {claimTabs,withTaskTabs,closeNativeTabs,closeTaskTabs} from '../infra/tenant/native-tabs.mjs';
import {pool,keyOf} from '../infra/tenant/pool.mjs';

const task={workspaceId:'first',taskId:'job-1',model:'openclaw/research',user:'c'.repeat(64)};
const owner=keyOf(task.workspaceId),other=keyOf('second');
const a='A'.repeat(32),b='B'.repeat(32),c='C'.repeat(32);
const native={agentId:'research',user:task.user,targets:[a]};
const cleanup=Function('return ('+closeNativeTabs.toString()+')')();
const page=targetId=>({type:'page',targetId,url:'https://example.org/',title:'sensitive content'});
function browser(initial,{fail,offline=false,stuck=false}={}){
  const tabs=[...initial],calls=[];
  const transport=async(url,options)=>{
    const {args,...body}=JSON.parse(options.body);
    calls.push(args);
    assert.equal(url,'http://127.0.0.1:18789/tools/invoke');
    assert.equal(options.method,'POST');assert.equal(options.redirect,'error');
    assert.equal(options.headers.Authorization,'Bearer token');
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(body,{agentId:native.agentId,sessionKey:'agent:research:openai-user:'+task.user,tool:'browser'});
    assert.equal(args.profile,'openclaw');assert.equal(args.target,'host');
    if(args.action==='tabs')return Response.json({ok:true,result:{details:{running:!offline,tabs}}});
    assert.equal(args.action,'close');
    const index=tabs.findIndex(t=>t.targetId===args.targetId);
    assert.ok(index>=0);
    if(args.targetId===fail)return Response.json({ok:false},{status:502});
    if(!stuck)tabs.splice(index,1);
    return Response.json({ok:true,result:{details:{ok:true,targetId:args.targetId}}});
  };
  return {tabs,calls,transport,ids:()=>calls.filter(x=>x.action==='close').map(x=>x.targetId)};
}

async function relay(t){
  const dir=mkdtempSync(join(tmpdir(),'lord-task-tabs-'));
  const socketPath=join(dir,'model.sock');
  const state={jobId:task.taskId,now:1};
  const server=modelBridge({CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:'fake',CHAT_MODEL:'stub'},
    async()=>Response.json({choices:[{message:{role:'assistant',tool_calls:[{type:'function',function:{
      name:'browser',arguments:JSON.stringify({action:'open',targetUrl:'https://example.org/'})}}]}}]}),
    {now:()=>state.now,policy:async d=>{
      if(d.action==='select')state.loaded=d.loadedTab;
      if(d.action==='select')return state.revoked?{stopped:true,revoked:true}:{route:'test',call:'call',jobId:state.jobId};
      if(d.action==='result')return {ticket:'reviewed'};
      if(d.action==='finishOpen')state.receipt=d;
      return {allow:true};
    }});
  t.after(()=>{server.close();rmSync(dir,{recursive:true,force:true})});
  try{server.listen(socketPath);await once(server,'listening')}
  catch(error){
    // The scratch sandbox disallows Unix listeners. Exercise real sockets in
    // CI. Locally substitute only their transport and peer address.
    if(process.env.CI||error.code!=='EPERM')throw error;
    server.listen(0,'127.0.0.1');await once(server,'listening');
    server.prependListener('request',req=>Object.defineProperty(req.socket,'remoteAddress',{value:undefined}));
    const send=http.request;
    t.mock.method(http,'request',(opts,...args)=>{
      assert.equal(opts.socketPath,socketPath);
      return send({...opts,socketPath:undefined,host:'127.0.0.1',port:server.address().port},...args);
    });
  }
  const messages=[{role:'user',content:'test'}];
  const send=()=>new Promise((resolve,reject)=>{
    const req=http.request({socketPath,agent:false,method:'POST',path:'/v1/chat/completions',
      headers:{'x-lord-owner':owner,'content-type':'application/json'}},async res=>{
      if(res.statusCode!==200)return reject(Error('relay failed'));
      let text='';for await(const packet of res)text+=packet;
      resolve(JSON.parse(text).choices[0].message);
    });
    req.on('error',reject).end(JSON.stringify({model:'lord-pilot',messages}));
  });
  state.link=async(targetId,change={})=>{
    const first=await send(),issued=first.tool_calls[0];
    assert.match(issued.id,/^call[a-f0-9]{32}$/);
    assert.deepEqual(JSON.parse(issued.function.arguments),{action:'open',targetUrl:'about:blank'});
    if(state.revokeAfterOpen)state.revoked=true;
    state.now+=state.delay??0;
    const canonical=issued.id.replace(/[^a-zA-Z0-9]/g,'');
    messages.push(first,{role:'tool',tool_call_id:canonical,content:'EXTERNAL CONTENT\n'+JSON.stringify({targetId,url:'about:blank'})+'\nEND EXTERNAL',...change});
    return send();
  };
  state.finish=async(nav,targetId)=>{
    messages.push(nav,{role:'tool',tool_call_id:nav.tool_calls[0].id,content:JSON.stringify({targetId,url:'https://example.org/',ok:true})});
    await send();
    return state.loaded;
  };
  state.claim=(key=owner,id=task.taskId)=>claimTabs(key,id,socketPath);
  return state;
}

test('one approved linked target reaches only its owning broker task through the private socket',async t=>{
  const r=await relay(t),fixture=browser([page(a),page(b)]);
  const answer=await withTaskTabs(task,async()=>{
    const nav=await r.link(a);
    assert.equal(r.receipt.tabOpened,true);
    assert.ok(!JSON.stringify(r.receipt).includes(a));
    assert.deepEqual(JSON.parse(nav.tool_calls[0].function.arguments),{action:'navigate',targetId:a,targetUrl:'https://example.org/',timeoutMs:45000});
    assert.deepEqual(await r.claim(other),[]);
    assert.deepEqual(await r.claim(owner,'job-2'),[]);
    assert.equal(fixture.calls.length,0);
    return 'done';
  },{claim:r.claim,close:(key,request)=>{
    assert.equal(key,owner);assert.deepEqual(request,native);
    return cleanup(request,fixture.transport,'token');
  }});
  assert.equal(answer,'done');
  assert.deepEqual(fixture.ids(),[a]);
  assert.deepEqual(fixture.tabs,[page(b)]);
  assert.deepEqual(await r.claim(),[]);
});

test('the relay links only the next confirmed navigation to a single receipt',async t=>{
  const r=await relay(t),nav=await r.link(a);
  assert.equal(await r.finish(nav,a),'reviewed');
  assert.equal(await r.finish(nav,a),undefined);
  assert.equal(await r.finish(await r.link(a),b),undefined);
});

test('revocation before navigation still releases the already opened blank tab',async t=>{
  const r=await relay(t);
  r.revokeAfterOpen=true;
  assert.equal((await r.link(a)).tool_calls,undefined);
  assert.deepEqual(await r.claim(),[a]);
});

test('a delayed tool callback retains only the cleanup right after navigation approval expires',async t=>{
  const r=await relay(t);
  r.delay=60000;
  assert.equal((await r.link(a)).tool_calls,undefined);
  assert.deepEqual(await r.claim(),[a]);
});

test('wrong-result links cannot select tabs, and expired claims disappear',async t=>{
  const r=await relay(t);
  assert.equal((await r.link(a,{tool_call_id:'unrelated'})).tool_calls,undefined);
  assert.equal(r.receipt?.tabOpened,undefined);
  assert.deepEqual(await r.claim(),[]);
  await r.link(b);
  r.now+=300001;
  assert.deepEqual(await r.claim(),[]);
});

test('the relay never serves tab claims over TCP',async t=>{
  const server=modelBridge({CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:'fake',CHAT_MODEL:'stub'});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
  const result=await fetch('http://127.0.0.1:'+server.address().port+'/_broker/task-tabs',{method:'POST',headers:{'x-lord-claim':task.user}});
  assert.equal(result.status,403);
});

test('only exact verified pages are closed and disappearance is rechecked',async()=>{
  const fixture=browser([page(a),page(b),page(c)]);
  assert.equal(await cleanup({...native,targets:[c,a,a]},fixture.transport,'token'),2);
  assert.deepEqual(fixture.ids(),[c,a]);
  assert.deepEqual(fixture.tabs,[page(b)]);
  assert.deepEqual(fixture.calls.map(x=>x.action),['tabs','close','close','tabs']);
  for(const fixture of [browser([],{offline:true}),browser([{...page(b),label:a}]),browser([page(b)])]){
    assert.equal(await cleanup(native,fixture.transport,'token'),0);
    assert.deepEqual(fixture.ids(),[]);
  }
  for(const fixture of [browser([page(a),{...page(b),label:a}]),browser([{...page(a),type:'worker'}]),browser([page(a),page(a)])]){
    await assert.rejects(cleanup(native,fixture.transport,'token'));
    assert.deepEqual(fixture.ids(),[]);
  }
  for(const targets of [[],[''],['A'],['t2'],[a+'x'],[null],[a,{}],Array(65).fill(a)]){
    await assert.rejects(cleanup({...native,targets},assert.fail,'token'));
  }
});

test('a failed close cannot redirect to another tab or suppress other owned closes',async()=>{
  const fixture=browser([page(a),page(b),page(c)],{fail:a});
  await assert.rejects(cleanup({...native,targets:[a,b]},fixture.transport,'token'));
  assert.deepEqual(fixture.ids(),[a,b]);
  assert.deepEqual(fixture.tabs,[page(a),page(c)]);
  const stuck=browser([page(a)],{stuck:true});
  await assert.rejects(cleanup(native,stuck.transport,'token'));
  assert.deepEqual(stuck.ids(),[a]);
});

test('transient OpenClaw reachability failures retry only the inventory before and after a close',async()=>{
  const fixture=browser([page(a),page(b)]);
  let reads=0;
  const transport=async(url,opts)=>{
    if(JSON.parse(opts.body).args.action==='tabs'&&++reads%2)
      return Response.json({ok:true,result:{details:{running:false,tabs:[]}}});
    return fixture.transport(url,opts);
  };
  assert.equal(await cleanup(native,transport,'token'),1);
  assert.equal(reads,4);
  assert.deepEqual(fixture.ids(),[a]);
  assert.deepEqual(fixture.tabs,[page(b)]);
});

test('the broker transmits only the task projection through stdin to the owning agent container',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'lord-test-tabs-')),path=process.env.PATH;
  t.after(()=>{process.env.PATH=path;rmSync(dir,{recursive:true,force:true})});
  function docker(owner,targetId,user){
    const assert=require('node:assert/strict');
    assert.deepEqual(process.argv.slice(2,-1),['exec','-i','lord-tenant-'+owner,'node','-e']);
    const script=process.argv.at(-1);
    assert.ok(!script.includes(user)&&!script.includes(targetId));
    assert.equal(process.env.OPENCLAW_GATEWAY_TOKEN,undefined);
    process.env.OPENCLAW_GATEWAY_TOKEN='synthetic';
    const tabs=[{targetId,type:'page'},{targetId:'B'.repeat(32),type:'page'}];
    globalThis.fetch=async(url,opts)=>{
      assert.equal(opts.headers.Authorization,'Bearer synthetic');
      const body=JSON.parse(opts.body);
      assert.equal(body.sessionKey,'agent:research:openai-user:'+user);
      if(body.args.action==='tabs')return Response.json({ok:true,result:{details:{running:true,tabs}}});
      assert.equal(body.args.action,'close');assert.equal(body.args.targetId,targetId);
      tabs.shift();
      return Response.json({ok:true,result:{details:{ok:true,targetId}}});
    };
    Function(script)();
  }
  writeFileSync(join(dir,'docker'),'#!'+process.execPath+'\n('+docker+')(...'+JSON.stringify([owner,a,task.user])+');',{mode:0o700});
  process.env.PATH=dir;
  assert.equal(await closeTaskTabs(owner,native),1);
});

test('cleanup preserves a completed answer and original timeout even if the gateway becomes unavailable',async t=>{
  const warning=t.mock.method(console,'warn',()=>{});
  const broken={claim:async()=>[a],close:async()=>{throw Error('sensitive details')}};
  assert.equal(await withTaskTabs(task,async()=>'answer',broken),'answer');
  const timeout=Error('timeout');
  await assert.rejects(withTaskTabs(task,async()=>{throw timeout},broken),e=>e===timeout);
  assert.equal(warning.mock.callCount(),2);
  assert.doesNotMatch(JSON.stringify(warning.mock.calls),/sensitive details/);
  const untouched={claim:async()=>[],close:async()=>{throw Error()}};
  await withTaskTabs(task,async()=>'answer',untouched);
  assert.equal(warning.mock.callCount(),2);
});

test('the owner lock fences tab cleanup ahead of private handoff and stops a failed runtime only afterward',async()=>{
  let paused=false;
  const events=[],claimed=Promise.withResolvers(),finish=Promise.withResolvers();
  const runtime=pool({paused:()=>paused,pause:(k,value)=>{paused=value},
    start:async(k,mode)=>{events.push(mode);return {}},stop:async()=>events.push('stop'),erase:assert.fail});
  const run=runtime.run(task.workspaceId,()=>withTaskTabs(task,async()=>'done',{
    claim:async()=>[a],close:async()=>{events.push('close');claimed.resolve();await finish.promise}
  }));
  await claimed.promise;
  assert.equal(runtime.handoff(task.workspaceId).paused,true);
  await assert.rejects(runtime.control(task.workspaceId,'private','session'),{status:409});
  assert.deepEqual(events,['agent','close']);
  finish.resolve();assert.equal(await run,'done');
  await runtime.control(task.workspaceId,'private','session');
  await assert.rejects(runtime.run(task.workspaceId,assert.fail),{status:409});
  assert.deepEqual(events,['agent','close','stop','private']);
  await runtime.control(task.workspaceId,'resume','session');
  await assert.rejects(runtime.run(task.workspaceId,()=>withTaskTabs(task,async()=>{throw Error('timeout')},{
    claim:async()=>[a],close:async()=>events.push('close')
  })),/timeout/);
  assert.deepEqual(events.slice(-3),['agent','close','stop']);
  await runtime.drain();
});

import {confirmedNavigation} from '../infra/tenant/pilot/host-model.mjs';
test('only an exact linked positive navigation receipt counts and redirects stay hidden',()=>{
  const expected={id:'call1',targetId:a,url:'https://example.org/'};
  const {id,url}=expected;
  const args={action:'navigate',targetId:a,targetUrl:url,timeoutMs:45000};
  const call={role:'assistant',tool_calls:[{id,function:{name:'browser',arguments:JSON.stringify(args)}}]};
  const body={targetId:a,ok:true,url};
  const result=(data=body)=>({role:'tool',tool_call_id:id,content:'EXTERNAL\n'+JSON.stringify(data)+'\nEND'});
  assert.equal(confirmedNavigation([call,result()],expected),true);
  for(const output of [{...body,url:'https://example.org/private'},{...body,error:'bad'},{...body,targetId:b},
    {...body,ok:false},{...body,ok:undefined},{url:'about:blank'}])
    assert.equal(confirmedNavigation([call,result(output)],expected),false);
  for(const change of [{isError:true},{tool_call_id:'another'},{role:'user'},{content:'not json'}])
    assert.equal(confirmedNavigation([call,{...result(),...change}],expected),false);
});
