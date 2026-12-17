import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {Readable} from 'node:stream';
import {keyOf} from '../infra/tenant/pool.mjs';
import {modelBridge} from '../infra/tenant/pilot/host-model.mjs';
import {agentPolicy} from '../lib/agent-policy.mjs';
import {aiControl} from '../lib/ai-control.mjs';
import {studio} from '../lib/studio.mjs';
test('trusted relay binds usage and exact actions to one owner and one live task',async t=>{
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES('a'),('b'); CREATE TABLE work(id TEXT PRIMARY KEY); INSERT INTO work VALUES('j'); CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state); INSERT INTO agent_jobs VALUES('j','a','running'); CREATE TABLE plans(code TEXT PRIMARY KEY); INSERT INTO plans VALUES('Starter')");
  const desk=studio(db,{}),ai=aiControl(db,{admin:()=>false,model:'operator'});
  ai.admit('a','j',{code:'Starter'});
  const key='test-key',owner=keyOf('a');
  const api=agentPolicy(db,{key,live:true,ai,product:{entitlement:()=>({code:'Starter',outputTokens:2500})}});
  const signed=(values,secret=key,nonce=randomUUID(),at=Date.now())=>{
    const raw=JSON.stringify({owner,at,nonce,...values});
    const req=Readable.from([Buffer.from(raw)]);
    req.socket={remoteAddress:'127.0.0.1'};
    req.headers={host:'127.0.0.1:24417','x-lord-signature':createHmac('sha256',secret).update('lord-ai-relay/1\n'+raw).digest('hex')};
    return api.serve(req);
  };
  const nonce=randomUUID();
  await assert.rejects(signed({action:'select'},'false'),/forbidden/);
  await assert.rejects(signed({action:'select',owner:keyOf('b')}),/forbidden/);
  const selected=await signed({action:'select'},key,nonce);
  await assert.rejects(signed({action:'select'},key,nonce),/forbidden/);
  assert.equal(selected.limit,2500);
  const {call}=selected;
  const {ticket}=await signed({action:'result',call,detail:'click button 1'});
  const check={action:'decision',call,ticket};
  assert.deepEqual(await signed(check),{waiting:true});
  assert.throws(()=>desk.write('b',{action:'approve',id:ticket}),/stale/);
  desk.write('a',{action:'approve',id:ticket});
  assert.deepEqual(await signed(check),{allow:true});
  await assert.rejects(signed(check),/forbidden/);
  const {call:second}=await signed({action:'select'});
  db.exec("UPDATE agent_jobs SET state='complete'");
  await assert.rejects(signed({action:'result',call:second}),/forbidden/);
  t.after(()=>db.close());
});
test('protected relay never releases tool fragments until approval and does not forward route IDs',async t=>{
  let allow=false,detail,action='act';
  const config={CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:'fixture-key',CHAT_MODEL:'base'};
  const policy=async d=>{
    if(d.action==='select')return {route:'operator-only',limit:1536,call:'call'};
    if(d.action==='result'){detail=d.detail;return d.detail?{ticket:'123'}:{allow:true}}
    return {allow};
  };
  const server=modelBridge(config,async(url,opts)=>{
    const body=JSON.parse(opts.body);
    assert.equal(body.model,'operator-only');assert.equal(body.max_tokens,1536);assert.equal(body.stream,false);
    return Response.json({choices:[{message:{tool_calls:[{id:'test',type:'function',function:{name:'browser',arguments:JSON.stringify({action,ref:'row1'})}}]}}]});
  },{policy});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
  const send=()=>fetch('http://127.0.0.1:'+server.address().port+'/v1/chat/completions',{method:'POST',headers:{'content-type':'application/json','x-lord-owner':keyOf('a')},body:JSON.stringify({model:'lord-pilot',messages:[{role:'user',content:'test'}],stream:true})});
  const denied=await send();assert.equal(denied.status,502);
  assert.equal(await denied.text(),'');assert.match(detail,/row1/);
  allow=true;const approved=await send(),data=await approved.text();
  assert.equal(approved.status,200);assert.match(data,/row1/);assert.doesNotMatch(data,/operator-only/);
  action='snapshot';const read=await send();assert.equal(read.status,200);assert.equal(detail,'');
});
