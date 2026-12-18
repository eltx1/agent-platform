import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash,createHmac} from 'node:crypto';
import {once,EventEmitter} from 'node:events';
import {liveOutput} from '../lib/openclaw-live.mjs';
import {previewStream} from '../infra/tenant/native-work.mjs';
import {readNative,nativeFrames} from '../infra/tenant/gateway.mjs';
import {modelBridge,liveCompletion} from '../infra/tenant/pilot/host-model.mjs';

const frame=(delta,finish_reason=null)=>'data: '+JSON.stringify({choices:[{index:0,delta,finish_reason}]})+'\r\n\r\n';
const end='data: [DONE]\r\n\r\n';
const token=id=>createHash('sha256').update('lord-runtime-v1:'+id).digest('hex');
const mock=()=>Object.assign(new EventEmitter(),{text:'',writeHead(){this.headersSent=true},write(s){this.text+=s;return true},end(s){this.finished=true;if(s)this.write(s)}});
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
  assert.match(tail,/DONE/);assert.equal(turn.usage.prompt_tokens,11);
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
