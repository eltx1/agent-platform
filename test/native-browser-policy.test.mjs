import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {modelBridge} from '../infra/tenant/pilot/host-model.mjs';
import {configFor} from '../infra/tenant/live/network.mjs';

test('the pinned agent gets the direct browser tool without a generic dispatcher',()=>{
  const config=configFor('a'.repeat(64));
  assert.equal(config.tools.toolSearch,false);
  assert.equal(config.tools.codeMode,false);
  assert.deepEqual(config.tools.allow,['session_status','browser']);
  assert.ok(config.browser.enabled&&!config.browser.noSandbox&&!config.browser.evaluateEnabled);
  assert.equal(config.browser.ssrfPolicy.dangerouslyAllowPrivateNetwork,false);
});

async function harness(t){
  const env={CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:'fixture',CHAT_MODEL:'synthetic'};
  const state={enabled:true,requests:[],decisions:[],revoked:false};
  const policy=async d=>{
    if(d.action==='select')return {route:'synthetic',limit:512,call:'owner',browserEnabled:state.enabled};
    state.decisions.push(d);
    return state.revoked?{allow:false,stopped:true}:{allow:true};
  };
  const server=modelBridge(env,async(url,options)=>{
    state.requests.push(JSON.parse(options.body));
    const message={role:'assistant',tool_calls:[{type:'function',id:'vendor/hidden',function:{name:'browser',arguments:JSON.stringify(state.args)}}]};
    return Response.json({choices:[{message}],usage:{prompt_tokens:11,completion_tokens:2}});
  },{policy,now:()=>0});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>server.close());
  state.post=async(args,history=[])=>{
    state.args=args;
    const spec={name:'browser',parameters:{type:'object',properties:{action:{enum:['status','open','importprofile','upload']}}}};
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/v1/chat/completions',{
      method:'POST',headers:{'x-lord-owner':'b'.repeat(64),'content-type':'application/json'},
      body:JSON.stringify({model:'lord-pilot',messages:[{role:'user',content:'a task'},...history],
        tools:[{type:'function',function:spec},{type:'function',function:{name:'dispatch_action'}}],tool_choice:'auto',parallel_tool_calls:true})
    });
    assert.equal(response.status,200);
    return (await response.json()).choices[0].message;
  };
  return state;
}
test('browser-disabled jobs cannot send stale tool output or dispatch provider-supplied actions',async t=>{
  const state=await harness(t);
  state.enabled=false;
  const reply=await state.post({action:'snapshot'},[
    {role:'assistant',tool_calls:[{id:'prior-id'}]},{role:'tool',tool_call_id:'prior-id',content:'private data'}
  ]);
  assert.equal(reply.tool_calls,undefined);
  assert.doesNotMatch(JSON.stringify(state.requests[0]),/private data|prior-id|tools|tool_choice|parallel_tool_calls/);
  assert.equal(state.decisions[0].detail,'');
  assert.equal(state.decisions[0].usage.prompt_tokens,11);
});
test('the actual browser call is labelled for read tracking, approval and mid-call revocation',async t=>{
  const state=await harness(t);
  const reply=await state.post({action:'status'});
  assert.equal(state.requests[0].tools.length,1);
  assert.deepEqual(state.requests[0].tools[0].function.parameters.properties.action.enum,['status','open']);
  assert.equal(reply.tool_calls[0].function.name,'browser');
  assert.doesNotMatch(reply.tool_calls[0].id,/vendor/);
  assert.equal(state.decisions[0].browser,true);
  assert.equal(state.decisions[0].detail,'');
  const step={action:'open',targetUrl:'https://example.com/'};
  await state.post(step);
  assert.deepEqual(JSON.parse(state.decisions[1].detail),[step]);
  assert.equal(state.decisions[1].browser,true);
  state.revoked=true;
  const blocked=await state.post({action:'tabs'});
  assert.equal(blocked.tool_calls,undefined);
  assert.equal(state.decisions[2].browser,true);
});
test('browser dispatch confines the target, profile, scheme and operation before requesting approval',async t=>{
  const state=await harness(t);
  const warn=t.mock.method(console,'warn',()=>{});
  const invalid=[
    {action:'importprofile'},{action:'tabs',profile:'user'},{action:'tabs',target:'node'},
    {action:'status',node:'other'},{action:'snapshot',dashboard:'other'},
    {action:'act',request:{kind:'evaluate',fn:'null'}},{action:'act',kind:'batch',actions:[]},
    {action:'open',targetUrl:'https://user:pass@example.com/'},{action:'open',url:'http://example.com/'},
    {action:'open',url:'https://127.1/'},{action:'open',url:'https://web.internal/'},
    {action:'open',url:'https://example.com/',targetUrl:'https://another.example.com/'},
    {action:'screenshot',path:'/tmp/other'},{action:'upload',paths:['/home/node/file']}
  ];
  for(const args of invalid){
    const response=await state.post(args);
    assert.equal(response.tool_calls,undefined);
    assert.equal(state.decisions.at(-1).detail,'');
    assert.equal(state.decisions.at(-1).browser,undefined);
  }
  assert.equal(warn.mock.callCount(),invalid.length);
});

import {taskHosts} from '../infra/tenant/live/network.mjs';
import {pool} from '../infra/tenant/pool.mjs';

test('only bounded direct HTTPS hosts in this task can receive an exact navigation grant',()=>{
  const hosts=taskHosts('اقرأ https://www.iana.org/help/example-domains و https://Docs.Example.com/ لخص https://www.iana.org/a');
  assert.deepEqual(hosts,['docs.example.com','www.iana.org']);
  assert.deepEqual(taskHosts('Read page https://www.iana.org/help/example-domains\nHeading?'),[]);
  assert.deepEqual(taskHosts('http://example.org https://127.1/ https://internal.local https://a.lordai.net https://host.invalid/ https://secret@example.com/ https://example.net:1234/ https://*.example.org/ https://[::1]'),[]);
  assert.equal(taskHosts(Array.from({length:12},(_,i)=>'https://h'+i+'.example.org/').join(' ')).length,8);
  const policy=configFor('b'.repeat(64),hosts).browser.ssrfPolicy;
  assert.deepEqual(policy,{dangerouslyAllowPrivateNetwork:false,allowedHostnames:hosts});
  for(const bad of [['*'],['127.0.0.1'],['internal.local'],['*.example.com'],['lordai.net']])
    assert.throws(()=>configFor('c'.repeat(64),bad));
});
test('warm browser scopes do not survive a change of task hosts, diagnostics never widen them',async()=>{
  const starts=[];
  const runtime=pool({paused:()=>false,async start(k,mode,hosts){starts.push(hosts);return {}},async stop(){}});
  const task=hosts=>runtime.run('owner',async()=>{},hosts);
  await task(['a.example.org']);await task(['a.example.org']);await task();
  await task(['b.example.org']);await task([]);await task([]);
  assert.deepEqual(starts,[['a.example.org'],['b.example.org'],[]]);
  await runtime.drain();
});

test('routine OpenClaw setup and scrolling stay passive while clicks and input require a decision',async t=>{
  const h=await harness(t);
  for(const args of [{action:'start'},{action:'focus',targetId:'a'},{action:'act',request:{kind:'scrollIntoView',ref:'b'}},
    {action:'act',kind:'wait',timeMs:800}]){
    await h.post(args);assert.equal(h.decisions.at(-1).detail,'');
  }
  for(const args of [{action:'act',kind:'click',ref:'b'},{action:'act',request:{kind:'type',text:'test'}},
    {action:'act',kind:'wait',timeMs:200,request:{kind:'click',ref:'x'}}]){
    await h.post(args);assert.deepEqual(JSON.parse(h.decisions.at(-1).detail),[args]);
  }
});
