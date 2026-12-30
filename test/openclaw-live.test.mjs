import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {once,EventEmitter} from 'node:events';
import {agentPolicy} from '../lib/agent-policy.mjs';
import {liveOutput} from '../lib/openclaw-live.mjs';
import {previewStream} from '../infra/tenant/native-work.mjs';
import {readNative,nativeFrames} from '../infra/tenant/gateway.mjs';
import {modelBridge,liveCompletion,openClawUsage} from '../infra/tenant/pilot/host-model.mjs';

const frame=(delta,finish_reason=null)=>'data: '+JSON.stringify({choices:[{index:0,delta,finish_reason}]})+'\r\n\r\n';
const end='data: [DONE]\r\n\r\n';
const token=id=>createHash('sha256').update('lord-runtime-v1:'+id).digest('hex');
const mock=()=>Object.assign(new EventEmitter(),{text:'',writeHead(){this.headersSent=true},write(s){this.text+=s;return true},end(s){this.finished=true;if(s)this.write(s)}});
test('native receipts retain provider totals and cached input without leaking private metadata',()=>{
  assert.deepEqual(openClawUsage({input_tokens:12,output_tokens:8,total_tokens:23,provider:'hidden',prompt_tokens_details:{cached_tokens:5,secret:'hidden'}}),
    {prompt_tokens:12,completion_tokens:8,total_tokens:23,prompt_tokens_details:{cached_tokens:5}});
  assert.equal(openClawUsage({input_tokens:-1,output_tokens:0}),undefined);
});
test('native output arrives before completion across split Arabic bytes, excludes reasoning and rejects interruption',async()=>{
  let input;
  const data=new ReadableStream({start(c){input=c}});
  let output='';
  const done=readNative(new Response(data,{headers:{'Content-Type':'text/event-stream'}}),s=>output+=s);
  for(const c of Buffer.from(frame({reasoning_content:'private',content:'أهلًا'})))input.enqueue(Uint8Array.of(c));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(output,'أهلًا');
  input.enqueue(Buffer.from(frame({content:' محمد'},'stop')+end));input.close();
  assert.equal((await done).answer,'أهلًا محمد');
  await assert.rejects(readNative(new Response(frame({content:'partial'}),{headers:{'Content-Type':'text/event-stream'}}),()=>{}));
});
test('gateway stdout is framed and never finalizes on truncated data',()=>{
  let text='';
  const frames=nativeFrames(s=>text+=s);
  for(const c of Buffer.from('{"delta":"عربي"}\n'))frames.add(Uint8Array.of(c));
  assert.equal(text,'عربي');assert.throws(()=>frames.finish());
  frames.add(Buffer.from('{"done":true}\n'));assert.equal(frames.finish(),text);
  assert.throws(()=>frames.add(Buffer.from('{}\n')));
});
test('upstream fragments never release tool arguments before policy review',async()=>{
  const r=mock();
  const data=await liveCompletion(new Response(frame({content:'Checking…'})+
    frame({tool_calls:[{index:0,type:'function',function:{name:'browser',arguments:'{"action":'}}]})+
    frame({tool_calls:[{index:0,function:{arguments:'"snapshot"}'}}]},'tool_calls')+end),r);
  assert.match(r.text,/Checking/);assert.doesNotMatch(r.text,/browser|snapshot/);
  const tool=data.choices[0].message.tool_calls[0];
  assert.equal(tool.function.arguments,'{"action":"snapshot"}');
  data.finish({content:'Denied'});assert.doesNotMatch(r.text,/snapshot/);
  await assert.rejects(liveCompletion(new Response(frame({content:'hello'})),mock()));
});
test('chat admission is scoped and private. First relay delta is visible before transport closes',async t=>{
  const out=liveOutput(null);
  const args={owner:'a',thread:'t',policy:{route:'route-secret'},limit:100,valid:()=>true};
  const turn=out.reserve(args),scope=turn.scope;
  assert.throws(()=>out.reserve(args));assert.notEqual(out.reserve({...args,thread:'other'}).scope,scope);
  assert.throws(()=>out.chatPolicy({action:'chat.select',scope,owner:token('b')}));
  let control;
  const server=modelBridge({CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:'fixture',CHAT_MODEL:'test'},async(_,o)=>{
    const body=JSON.parse(o.body);
    assert.equal(body.stream,true);assert.equal(body.max_tokens,100);assert.equal(body.tools,undefined);
    assert.equal(body.model,'route-secret');
    return new Response(new ReadableStream({start(c){control=c;c.enqueue(Buffer.from(frame({content:'First'})))}}),{headers:{'Content-Type':'text/event-stream'}});
  },{policy:async data=>out.chatPolicy(data)});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close()});
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/v1/chat/completions',{method:'POST',
    headers:{'Content-Type':'application/json','x-lord-chat':scope,'x-lord-owner':token('a')},signal:AbortSignal.timeout(3000),
    body:JSON.stringify({stream:true,model:'lord-pilot',tools:[{type:'function',function:{name:'browser'}}],messages:[{role:'user',content:'hello'}]})});
  const reader=res.body.getReader();
  const first=Buffer.from((await reader.read()).value).toString();
  assert.match(first,/First/);assert.doesNotMatch(first,/secret|DONE/);
  control.enqueue(Buffer.from(frame({content:' two'},'stop')+'data: {"usage":{"prompt_tokens":11,"completion_tokens":2}}\n\n'+end));control.close();
  let tail='';for(;;){const {done,value}=await reader.read();if(done)break;tail+=Buffer.from(value).toString()}
  assert.match(tail,/DONE/);assert.match(tail,/"total_tokens":13/);assert.equal(turn.usage.prompt_tokens,11);
  assert.throws(()=>out.chatPolicy({action:'chat.select',scope,owner:token('a')}));
  turn.release();assert.equal(out.reserve(args).scope,scope);
});
test('owner and attempt scoped previews reconnect without repeating work. Stale callbacks are rejected',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec("CREATE TABLE work(id,user,title); INSERT INTO work VALUES('job','owner','report')");
  const out=liveOutput(db),j={job:'job',owner:'owner'};
  const d={job:'job',text:'A visible first step is ready. Next chunk ',index:0,attempt:7};
  assert.throws(()=>out.accept(j,8,d));assert.throws(()=>out.accept({...j,owner:'other'},7,d));
  const res=mock();
  out.subscribe({},res,'owner','job',7,()=>true);
  out.accept(j,7,d);assert.match(res.text,/visible/);assert.throws(()=>out.accept(j,7,d));
  res.emit('close');const next=mock();let valid=true;
  out.subscribe({},next,'owner','job',7,()=>valid);assert.match(next.text,/visible/);
  valid=false;out.accept(j,7,{...d,index:1,text:'private detail',end:true});
  assert.doesNotMatch(next.text,/private detail/);assert.ok(next.finished);
  const stale=mock();out.subscribe({},stale,'owner','job',8,()=>true);
  assert.doesNotMatch(stale.text,/visible/);stale.emit('close');
});
test('preview channel signs task, owner and attempt and does not expose a credential',async()=>{
  const calls=[];
  const p=previewStream('owner','job',17,'fixed-key',async(url,o)=>{
    calls.push(o);
    return Response.json({ok:true});
  });
  p.push('abc');p.push('مرحبا');p.end();
  assert.equal(calls.length,1);
  const {body,headers}=calls[0],d=JSON.parse(body);
  assert.equal(d.owner,token('owner'));assert.equal(d.attempt,17);assert.equal(d.text,'abcمرحبا');
  assert.ok(!body.includes('fixed-key'));
  assert.equal(headers['x-lord-signature'],createHmac('sha256','fixed-key').update('lord-reader/1\n'+body).digest('hex'));
});

test('live activity is scoped by attempt and owner, coalesces on backpressure and can exclude previews',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec("CREATE TABLE work(id,user,title); INSERT INTO work VALUES('job','owner','report')");
  const out=liveOutput(db),job={owner:'owner',job:'job'},res=mock();
  assert.throws(()=>out.subscribe({url:'/stream?attempt=6'},res,'owner','job',7,()=>true),/forbidden/);
  assert.ok(!res.headersSent);
  let valid=true;
  out.subscribe({url:'/stream?attempt=7&activityOnly=1'},res,'owner','job',7,()=>valid);
  out.changed(job,6);out.changed({...job,owner:'someone-else'},7);
  out.accept(job,7,{job:'job',index:0,attempt:7,end:true,text:'Private draft preview'});
  assert.equal(res.text,': connected\n\n');
  const write=res.write;
  res.write=s=>{write.call(res,s);return false};
  out.changed(job,7);out.changed(job,7);out.changed(job,7);
  assert.equal(res.text,': connected\n\nevent: activity\ndata: {"attempt":7}\n\n');
  res.write=write;res.emit('drain');
  assert.equal(res.text.match(/event: activity/g).length,2);
  valid=false;out.changed(job,7);
  assert.ok(res.finished);assert.equal(res.text.match(/event: activity/g).length,2);
  assert.doesNotMatch(res.text,/Private|owner|job/);
});

function signedRelay(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec(`CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state);
    CREATE TABLE ai_tasks(job,owner);
    CREATE TABLE work(id,user,title);
    CREATE TABLE task_controls(job,attempt,plan);
    CREATE TABLE task_reviews(id TEXT PRIMARY KEY,owner,job,kind,detail,state,expires,created,decided);
    INSERT INTO agent_jobs VALUES('j','owner','running');
    INSERT INTO ai_tasks VALUES('j','owner');
    INSERT INTO work VALUES('j','owner','task');
    INSERT INTO task_controls VALUES('j',7,NULL);`);
  const output=liveOutput(db),res=mock();
  const repository={async tool(_owner,_job,args){
    if(args.cancel)db.exec('UPDATE task_controls SET attempt=8');
    if(args.fail)throw Error('failed');
    return {content:'private data'};
  }};
  const access=agentPolicy(db,{live:true,key:'fixture',readerKey:'reader',output,repository,
    product:{entitlement:()=>({code:'free'})},ai:{select:()=>({route:'test'}),meter(){}}});
  output.subscribe({},res,'owner','j',7,()=>db.prepare('SELECT attempt FROM task_controls').get().attempt===7);
  t.after(()=>res.emit('close'));
  const send=(payload,{key='fixture',reader=false}={})=>{
    const body=Buffer.from(JSON.stringify({...payload,owner:token('owner'),nonce:randomUUID(),at:Date.now()}));
    const mac=createHmac('sha256',key).update(reader?'lord-reader/1\n':'lord-ai-relay/1\n').update(body).digest('hex');
    const req=Object.assign([body],{socket:{remoteAddress:'127.0.0.1'},
      headers:{host:'127.0.0.1:24417','x-lord-signature':mac,'x-lord-reader':reader?'1':'0'}});
    return access.serve(req);
  };
  const decide=(id,state)=>db.prepare('UPDATE task_reviews SET state=?,decided=? WHERE id=?').run(state,Date.now(),id);
  const count=()=>res.text.match(/event: activity/g)?.length||0;
  return {db,res,access,send,count,decide};
}
for(const state of ['approved','declined'])test('signed browser review is live, private and respects '+state,async t=>{
  const {send,res,access,count,decide}=signedRelay(t);
  await assert.rejects(send({action:'select'},{key:'invalid'}),/forbidden/);
  assert.equal(count(),0);
  const {call}=await send({action:'select'});
  const {ticket}=await send({action:'result',call,browser:true,detail:'private approval detail'});
  assert.equal(count(),2);
  assert.equal(access.pending('owner','j').id,ticket);assert.equal(access.pending('other','j'),null);
  const check=()=>send({action:'decision',call,ticket});
  assert.deepEqual(await check(),{waiting:true});assert.equal(count(),2);
  decide(ticket,state);
  assert.deepEqual(await check(),state==='approved'?{allow:true}:{allow:false,stopped:true});
  assert.equal(count(),3);assert.equal(access.pending('owner','j'),null);
  const codes=['agent-request','browser-review',state];
  if(state==='approved')codes.push('browser-released');
  assert.deepEqual(access.activity('owner','j').map(x=>x.kind),codes);
  assert.deepEqual(access.activity('other','j'),[]);
  assert.doesNotMatch(res.text,/private|ticket|detail|call|approved|declined/);
  await assert.rejects(check(),/forbidden/);
});
test('a signed page review cannot release a page under a different attempt',async t=>{
  const {db,send,count,decide}=signedRelay(t);
  db.prepare('UPDATE work SET title=?').run('Read page https://example.org/account\nSummarize this');
  const page=data=>send({job:'j',...data},{key:'reader',reader:true});
  const {ticket}=await page({action:'begin'});
  assert.equal(count(),1);
  decide(ticket,'approved');db.exec('UPDATE task_controls SET attempt=8');
  await assert.rejects(page({action:'permit',ticket}),/forbidden/);
  assert.equal(count(),1);
});
test('repository milestones reflect successful signed operations only and exclude content and paths',async t=>{
  const {db,send,res,access,count}=signedRelay(t);
  db.prepare('UPDATE task_controls SET plan=?').run(JSON.stringify({repository:'example/repo'}));
  const apply=(action,extra={})=>send({action:'repository',attempt:7,job:'j',args:{action,path:'private.js',...extra}});
  const actions=['list','read','stage','restore'];
  for(const name of actions)await apply(name);
  await assert.rejects(apply('stage',{fail:true}),/failed/);
  await apply('unknown');
  await assert.rejects(apply('read',{cancel:true}),/forbidden/);
  assert.equal(count(),4);
  const events=access.activity('owner','j');
  assert.deepEqual(events.map(x=>x.kind),actions.map(name=>'repository-'+name));
  assert.deepEqual(access.activity('other','j'),[]);
  assert.doesNotMatch(res.text+JSON.stringify(events),/private|unknown|example|args/);
});

test('a JPEG is attached once by the private relay, never by the workspace or another owner',async t=>{
  const out=liveOutput(null),images=['data:image/jpeg;base64,/9j/AAAA/9k='];
  const args={owner:'a',thread:'picture',policy:{route:'vision-private'},limit:50,valid:()=>true,images};
  const turn=out.reserve(args),scope=turn.scope;
  const select={action:'chat.select',scope,owner:token('a'),imageRelay:1};
  assert.throws(()=>out.chatPolicy({...select,imageRelay:undefined}));
  assert.throws(()=>out.chatPolicy({...select,owner:token('b')}));
  const second=out.reserve({...args,thread:'parallel'});
  assert.throws(()=>out.reserve({...args,thread:'limit'}));
  second.release();
  const plain=out.reserve({...args,thread:'plain',images:undefined});
  assert.equal(out.chatPolicy({...select,scope:plain.scope}).images,undefined);
  plain.release();
  let sent;
  const server=modelBridge({CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:'fixture',CHAT_MODEL:'test'},async(_,o)=>{
    sent=JSON.parse(o.body);
    return new Response(frame({content:'أحمر'},'stop')+end,{headers:{'Content-Type':'text/event-stream'}});
  },{policy:async data=>out.chatPolicy(data)});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close()});
  const ask=messages=>fetch('http://127.0.0.1:'+server.address().port+'/v1/chat/completions',{method:'POST',
    headers:{'Content-Type':'application/json','x-lord-chat':scope,'x-lord-owner':token('a')},
    signal:AbortSignal.timeout(3000),body:JSON.stringify({stream:true,model:'lord-pilot',tools:[{}],messages})});
  const earlier={role:'user',content:'earlier'};
  const answer=await (await ask([earlier,{role:'assistant',content:'ok'},{role:'user',content:'اللون؟'}])).text();
  assert.match(answer,/أحمر/);assert.doesNotMatch(answer,/jpeg|vision-private/);
  assert.equal(sent.tools,undefined);assert.equal(sent.model,'vision-private');
  assert.deepEqual(sent.messages[0],earlier);
  assert.deepEqual(sent.messages.at(-1).content,[{type:'text',text:'اللون؟'},{type:'image_url',image_url:{url:images[0]}}]);
  assert.equal(turn.confirmed,true);
  assert.throws(()=>out.chatPolicy(select));turn.release();
  sent=null;
  const retry=out.reserve(args);
  const failed=await ask([earlier,{role:'user',content:[{type:'image_url',image_url:{url:'https://invalid.example/'}}]}]);
  assert.equal(failed.ok,false);await failed.text();
  assert.equal(sent,null);assert.equal(retry.confirmed,false);retry.release();
});

test('scoped upstream outages report health without cancelling an uncertain debit',async t=>{
  const out=liveOutput(null),observed=[];
  let status=503;
  const server=modelBridge({CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:'fixture',CHAT_MODEL:'test'},
    async()=>new Response('private',{status,headers:{'x-omniroute-provider':'vendor','x-omniroute-model':'next'}}),
    {policy:async data=>out.chatPolicy(data)});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close()});
  for(status of [503,413,429,404]){
    const turn=out.reserve({owner:'a',thread:'t',policy:{route:'chat'},limit:100,valid:()=>true,
      outage:t=>observed.push(['outage',t.upstreamStatus,t.model]),
      cancel:t=>observed.push(['cancel',t.upstreamStatus,t.model])});
    const result=await fetch('http://127.0.0.1:'+server.address().port+'/v1/chat/completions',{method:'POST',
      headers:{'Content-Type':'application/json','x-lord-chat':turn.scope,'x-lord-owner':token('a')},
      body:JSON.stringify({model:'lord-pilot',messages:[{role:'user',content:'hello'}]})});
    assert.equal(result.status,502);
    assert.equal(turn.rejected,status!==503);
    assert.equal(turn.confirmed,false);
    assert.deepEqual(observed.at(-1),[status===503?'outage':'cancel',status,'next']);
    turn.release();
  }
});
