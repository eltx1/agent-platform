import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {modelBridge,modelSettings} from '../infra/tenant/pilot/host-model.mjs';
const config={CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:'fixture-key',CHAT_MODEL:'approved'};
test('host bridge accepts only fixed local model destinations',()=>{
  for(const url of ['https://fixture.test','http://localhost:8080','http://127.0.0.1:24128/v1/chat/completions?x=1'])
    assert.throws(()=>modelSettings({...config,CHAT_GATEWAY_URL:url}));
  assert.throws(()=>modelSettings({...config,CHAT_GATEWAY_KEY:''}));
});
test('only a validated task reaches the model and no secrets or redirects are sent back',async t=>{
  const calls=[];
  let response=()=>Response.json({choices:[]});
  const server=modelBridge(config,async(url,options)=>{calls.push({url,...options});return response()});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>server.close());
  const post=(changes={},headers={})=>fetch('http://127.0.0.1:'+server.address().port+'/v1/chat/completions',{
    method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({
      messages:[{role:'user',content:'offline check'}],model:'lord-pilot',...changes})});
  assert.equal((await post({model:'other'})).status,400);
  assert.equal((await post({},{origin:'https://fixture.test'})).status,403);
  assert.equal((await post({},{Authorization:'Bearer other'})).status,403);
  assert.equal(calls.length,0);
  const ok=await post({provider:'other',user:'ignored',max_tokens:99999});
  assert.equal(ok.status,200);
  assert.equal(calls[0].url,config.CHAT_GATEWAY_URL);
  assert.equal(calls[0].redirect,'error');
  assert.equal(calls[0].headers.Authorization,'Bearer fixture-key');
  assert.deepEqual(JSON.parse(calls[0].body),{model:'approved',messages:[{role:'user',content:'offline check'}],max_tokens:4096,stream:false});
  response=()=>new Response('forbidden-detail',{status:302,headers:{Location:'https://fixture.test'}});
  const fail=await post();
  assert.equal(fail.status,502);assert.equal(await fail.text(),'');
  response=()=>new Response('data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream','Set-Cookie':'private-marker'}});
  const streaming=await post({stream:true});
  assert.equal(streaming.headers.get('set-cookie'),null);
  assert.equal(await streaming.text(),'data: [DONE]\n\n');
});
