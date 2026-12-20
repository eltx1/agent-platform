import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluate} from '../lib/arabic-chat-eval.mjs';

const env={CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:'private-fixture'};
const response=(content,finish_reason='stop',extras={})=>Response.json({
  choices:[{finish_reason,message:{role:'assistant',content,...extras}}]
});

test('the same three fixed, tool-free Egyptian Arabic checks run once on each explicit target',async()=>{
  const seen=[],lines=[];
  const ok=await evaluate('compare',env,async(url,opts)=>{
    seen.push({url,opts,body:JSON.parse(opts.body)});
    return response(['١٤٩',' 185\n','كريم'][(seen.length-1)%3]);
  },s=>lines.push(s));
  assert.equal(ok,true);
  assert.equal(seen.length,12);
  assert.equal(lines.length,4);
  const models=['agy/gemini-3-flash','openai/gpt-6-luna','agy/gemini-helium-tiered-high','nvidia/nvidia/nemotron-3.5-lightning-30b-a3b'];
  for(const [i,{url,opts,body}] of seen.entries()){
    assert.equal(url,env.CHAT_GATEWAY_URL);
    assert.equal(opts.method,'POST');
    assert.equal(opts.redirect,'error');
    assert.ok(opts.signal instanceof AbortSignal);
    assert.equal(opts.headers.Authorization,'Bearer '+env.CHAT_GATEWAY_KEY);
    assert.deepEqual(body,{model:models[Math.floor(i/3)],stream:false,max_tokens:640,messages:seen[i%3].body.messages});
    assert.deepEqual(body.messages.map(m=>m.role),i%3===1?['user','assistant','user']:['user']);
    assert.doesNotMatch(opts.body,/private-fixture/);
  }
  for(const line of lines)assert.match(line,/^(flash|luna|helium|lightning) cart=pass\/\d+ms update=pass\/\d+ms order=pass\/\d+ms 3\/3$/);
});

test('reject unknown targets and remote or credentialless gateways before sending anything',async()=>{
  let calls=0;
  const send=async()=>{calls++};
  for(const target of ['chat','constructor','__proto__',undefined])
    await assert.rejects(evaluate(target,env,send));
  for(const bad of [{CHAT_GATEWAY_KEY:''},{CHAT_GATEWAY_URL:'https://example.org'},{CHAT_GATEWAY_URL:env.CHAT_GATEWAY_URL+'?key=other'}])
    await assert.rejects(evaluate('compare',{...env,...bad},send));
  assert.equal(calls,0);
});

test('a wrong or incomplete response cannot pass by including the expected answer',async()=>{
  const lines=[],replies=[response('149 أو 265'),response('185','length'),response('كريم','stop',{tool_calls:[{}]})];
  assert.equal(await evaluate('flash',env,async()=>replies.shift(),s=>lines.push(s)),false);
  assert.equal(lines.length,1);
  assert.match(lines[0],/^flash cart=fail\/\d+ms update=incomplete\/\d+ms order=incomplete\/\d+ms 0\/3$/);
});

test('errors, provider output and secrets stay private, with no retries',async()=>{
  let calls=0;
  const lines=[];
  const send=async()=>{
    if(++calls===1)throw Error('private-fixture');
    if(calls===2)return new Response('private-fixture',{status:429});
    return response('private-fixture');
  };
  assert.equal(await evaluate('luna',env,send,s=>lines.push(s)),false);
  assert.equal(calls,3);
  assert.equal(lines.length,1);
  assert.match(lines[0],/^luna cart=error\/\d+ms update=http429\/\d+ms order=fail\/\d+ms 0\/3$/);
});
