import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {pairing,page,exchange,receiver} from '../lib/nim-pair.mjs';
import {enroll,probe,plan,configure} from '../lib/operator-models.mjs';

const sample='nvapi-'+'x'.repeat(38);
const id=pairing({id:'test'},'fixture');
test('pairing is personal, session locked and never offers an unpaired input',async()=>{
  assert.notEqual(id,pairing({id:'test'},'fixture2'));
  assert.notEqual(id,pairing({id:'test2'},'fixture'));
  assert.throws(()=>pairing(null,''));
  assert.doesNotMatch(page(id,null).body,/<input|<script/);
  assert.doesNotMatch(page(id,'"><script>').body,/<input|<script/);
  await assert.rejects(exchange('/tmp',id,{key:sample}));
  await assert.rejects(exchange('/tmp','../other'));
});
test('one sealed, authenticated form delivery, no replay or plaintext',async t=>{
  const dir=mkdtempSync('/tmp/lord-nim-');
  const accepted=[];
  const srv=receiver(b=>accepted.push(b.toString()),10000);
  t.after(()=>{srv.close();rmSync(dir,{force:true,recursive:true})});
  srv.listen(dir+'/nim-'+id+'.sock');
  try{await once(srv,'listening')}catch(e){if(['EPERM','EACCES'].includes(e.code))return t.skip('Unix sockets unavailable locally');throw e}
  const pub=await exchange(dir,id);
  const ui=page(id,pub);
  assert.match(ui.body,/type="password"/);
  assert.ok(!ui.body.includes(sample));
  assert.equal(await exchange(dir,pairing({id:'test'},'wrong')),null);
  const key=await webcrypto.subtle.importKey('spki',Buffer.from(pub,'base64'),{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']);
  const box=async s=>({box:Buffer.from(await webcrypto.subtle.encrypt({name:'RSA-OAEP'},key,Buffer.from(s))).toString('base64')});
  assert.equal(await exchange(dir,id,await box('not a key')),null);
  const body=await box(sample);
  assert.equal(await exchange(dir,id,body),'accepted');
  assert.equal(await exchange(dir,id,body),null);
  assert.deepEqual(accepted,[sample]);
});
const step=model=>({model,id:model.replaceAll('/','-'),providerId:model.split('/')[0],kind:'model',weight:0});
function combos(){
  return [{id:'a',name:'agent',strategy:'fill-first',models:['agy/gemini-4-hydrogen-tiered-high','openai/gpt-6.2-astra'].map(step)},
    {id:'b',name:'chat',strategy:'priority',models:['agy/gemini-3-flash','openai/gpt-6-luna','cf/example',
      ...['sonar','tiered-high','tiered-xhigh','high','medium','low','xhigh'].map(l=>'agy/gemini-4-hydrogen-'+l)].map(step)}];
}
test('replace only obsolete routes and add Kimi exactly once between Helium and Astra',()=>{
  const original=combos(),a=plan(original,'helium');
  assert.deepEqual(a.next[1].models.slice(0,3),original[1].models.slice(0,3));
  assert.equal(a.next[1].models.length,9);
  assert.equal(a.next[1].models.filter(m=>m.model.includes('helium')).length,6);
  const b=plan(a.next,'kimi');
  assert.deepEqual(b.next[0].models.map(m=>m.model),['agy/gemini-helium-tiered-high','nvidia/moonshotai/kimi-k3.1-pro','openai/gpt-6.2-astra']);
  assert.deepEqual(b.next[1],a.next[1]);
  assert.throws(()=>plan(b.next,'kimi'));
  assert.throws(()=>plan(original,'kimi'));
});
const login=()=>new Response('',{headers:{'Set-Cookie':'auth_token=local-session; HttpOnly'}});
test('reject stale snapshots, check persistence and restore the first combo if the second fails',async()=>{
  const current=combos();let writes=0;
  const send=async(url,opts)=>{
    assert.equal(opts.redirect,'error');
    if(url.endsWith('auth/login'))return login();
    assert.equal(opts.headers.Cookie,'auth_token=local-session');
    if(opts.method==='GET')return Response.json({combos:current});
    writes++;
    if(url.endsWith('/b'))return new Response('',{status:409});
    Object.assign(current[0],JSON.parse(opts.body));return Response.json({});
  };
  await assert.rejects(configure('helium','stale','test',send));
  assert.equal(writes,0);
  const {revision}=await configure('helium',null,'test',send);
  await assert.rejects(configure('helium',revision,'test',send));
  assert.deepEqual(current,combos());
  assert.equal(writes,3);
});
test('save once only at the intended router, without leaking the input in receipts',async()=>{
  const connections=[];
  const send=async(url,opts)=>{
    assert.equal(opts.redirect,'error');
    if(url.includes('integrate.api.nvidia.com')){
      assert.equal(url,'https://integrate.api.nvidia.com/v1/models');
      assert.equal(opts.headers.Cookie,undefined);
      assert.equal(opts.headers.Authorization,'Bearer '+sample);
      return Response.json({data:[{id:'moonshotai/kimi-k3.1-pro'}]});
    }
    assert.equal(new URL(url).origin,'http://127.0.0.1:20128');
    if(url.endsWith('login'))return login();
    if(opts.method==='GET')return Response.json({connections,total:connections.length});
    const body=JSON.parse(opts.body);
    assert.equal(body.apiKey,sample);
    connections.push({...body,id:'new',isActive:true});
    return Response.json({connection:connections[0]});
  };
  const input=Buffer.from(sample);
  assert.deepEqual(await enroll(input,'test',send),{nvidia:'saved',active:true});
  assert.ok(input.every(b=>b===0));
  await assert.rejects(enroll(Buffer.from(sample),'test',send));
  assert.equal(connections.length,1);
});
test('real route probes require the intended function and a correct numerical response',async()=>{
  const env={CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:'fixture'};
  const send=async(url,o)=>{
    assert.equal(url,env.CHAT_GATEWAY_URL);
    const answer=JSON.parse(o.body).model.startsWith('nvidia/')?42:24;
    return Response.json({choices:[{message:{tool_calls:[{function:{name:'report_total',arguments:JSON.stringify({total:answer})}}]}}]});
  };
  assert.equal((await probe('kimi',env,send)).tool,true);
  assert.equal((await probe('helium',env,send)).tool,false);
  await assert.rejects(probe('kimi',{...env,CHAT_GATEWAY_URL:'https://example.com'},send));
});
test('Lightning only adds a third chat choice, after both primary routes and before Cloudflare',async()=>{
  const current=plan(combos(),'helium').next;
  const before=structuredClone(current);
  let writes=0,active=false;
  const send=async(url,opts)=>{
    if(url.endsWith('/auth/login'))return login();
    if(url.endsWith('/providers?provider=nvidia'))return Response.json({connections:[{provider:'nvidia',isActive:active}]});
    if(opts.method==='GET')return Response.json({combos:current});
    assert.equal(opts.method,'PUT');
    assert.ok(url.endsWith('/combos/b'));
    writes++;
    Object.assign(current[1],JSON.parse(opts.body));
    return Response.json({});
  };
  await assert.rejects(configure('lightning',null,'test',send));
  active=true;
  const {revision}=await configure('lightning',null,'test',send);
  await assert.rejects(configure('lightning','stale','test',send));
  assert.equal(writes,0);
  await configure('lightning',revision,'test',send);
  assert.deepEqual(current[0],before[0]);
  const [added]=current[1].models.slice(2);
  assert.equal(added.model,'nvidia/nvidia/nemotron-3.5-lightning-30b-a3b');
  assert.equal(added.providerId,'nvidia');
  await assert.rejects(configure('lightning',revision,'test',send));
  assert.equal(writes,1);
  current[1].models.splice(2,1);
  assert.deepEqual(current,before);
  current[1].models.push(added);
  assert.throws(()=>plan(current,'lightning'));
});
test('ordinary chat checks require a completed contextual Arabic answer without tools',async()=>{
  const env={CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:'fixture'};
  const check=(content,finish_reason='stop')=>async(url,o)=>{
    const input=JSON.parse(o.body);
    assert.equal(input.tools,undefined);
    assert.equal(input.messages.length,3);
    return Response.json({choices:[{message:{content},finish_reason}]});
  };
  assert.equal((await probe('lightning',env,check('هتدفع ١٨٥ جنيه بالشحن.'))).answer,true);
  assert.equal((await probe('chat',env,check('الإجمالي 185 جنيه.'))).answer,true);
  assert.equal((await probe('chat',env,check('الإجمالي 265 جنيه.'))).answer,false);
  assert.equal((await probe('chat',env,check('الإجمالي 185 جنيه.','length'))).answer,false);
});

function expandedCombos(){
  const routes=plan(combos(),'helium').next;
  routes[0].models.push(step('agy/gemini-helium-medium'),step('openai/gpt-5.4-mini'));
  routes[1].models.splice(2,0,step('nvidia/nvidia/nemotron-3.5-lightning-30b-a3b'));
  routes[1].models[0].weight=7;
  routes[1].models.at(-6).connectionId='fixture';
  return routes;
}
test('chat priorities are reversible with expanded agent fallbacks and retain provider metadata',()=>{
  const routes=expandedCombos(),before=structuredClone(routes);
  const preview=plan(routes,'chat-helium');
  const [agent,chat]=preview.next;
  assert.deepEqual(routes,before);
  assert.deepEqual(agent,routes[0]);
  assert.deepEqual(chat.models[0],before[1].models.at(-6));
  assert.deepEqual(chat.models[1],before[1].models[1]);
  assert.deepEqual(chat.models[2],before[1].models[2]);
  const luna=plan(preview.next,'chat-luna').next;
  assert.deepEqual(luna[1].models[0],routes[1].models[1]);
  assert.deepEqual(luna[1].models[1],chat.models[0]);
  assert.deepEqual(plan(luna,'chat-flash').next,before);
  for(const name of ['unknown','chat-kimi','constructor'])assert.throws(()=>plan(routes,name));
  routes[1].models.unshift(step('other/untested'));
  assert.throws(()=>plan(routes,'chat-luna'));
  routes[1].models.shift();
  routes[1].models.push({...chat.models[0],id:'duplicate'});
  assert.throws(()=>plan(routes,'chat-helium'));
});
test('status never writes and applying a current plan changes chat once, without rewriting agent',async()=>{
  const routes=expandedCombos(),old=structuredClone(routes);
  let writes=0;
  const send=async(url,opts)=>{
    if(url.endsWith('login'))return login();
    if(opts.method==='GET')return Response.json({combos:routes});
    assert.equal(opts.method,'PUT');
    assert.ok(url.endsWith('/combos/b'));
    Object.assign(routes[1],JSON.parse(opts.body));
    writes++;
    return Response.json({});
  };
  const run=(mode,rev)=>configure(mode,rev,'fixture',send);
  const {revision,current}=await run('status');
  assert.equal(current[0][2],4);
  assert.equal(current[1][3],'agy/gemini-3-flash');
  await assert.rejects(run('status',revision));
  await assert.rejects(run('chat-luna','stale'));
  assert.equal(writes,0);
  const saved=await run('chat-helium',revision);
  assert.deepEqual((await run('status')).current,saved.saved);
  await run('chat-helium',saved.revision);
  assert.equal(writes,1);
  assert.deepEqual(routes[0],old[0]);
  await run('chat-flash',saved.revision);
  assert.deepEqual(routes,old);
});

test('Kimi selection needs a verified active NVIDIA connection even at preview',async()=>{
  const routes=plan(combos(),'helium').next;
  let active=false;
  const send=async(url,opts)=>{
    if(url.endsWith('login'))return login();
    assert.equal(opts.method,'GET');
    if(url.endsWith('/providers?provider=nvidia'))return Response.json({connections:[{provider:'nvidia',isActive:active}]});
    return Response.json({combos:routes});
  };
  await assert.rejects(configure('kimi',null,'fixture',send));
  active=true;
  assert.equal((await configure('kimi',null,'fixture',send)).preview[0][4],'nvidia/moonshotai/kimi-k3.1-pro');
});

test('NIM pair preserves existing slots, rejects duplicates and can be safely undone',async()=>{
  const routes=expandedCombos(),before=structuredClone(routes);
  let active=false,writes=0;
  const send=async(url,opts)=>{
    if(url.endsWith('login'))return login();
    if(url.endsWith('/providers?provider=nvidia'))return Response.json({connections:[{provider:'nvidia',isActive:active}]});
    if(opts.method==='GET')return Response.json({combos:routes});
    assert.equal(opts.method,'PUT');
    assert.ok(url.endsWith('/combos/b'));
    Object.assign(routes[1],JSON.parse(opts.body));
    writes++;
    return Response.json({});
  };
  const run=(mode,rev)=>configure(mode,rev,'fixture',send);
  await assert.rejects(run('chat-nim'));
  active=true;
  const {revision}=await run('chat-nim');
  await assert.rejects(run('chat-nim','stale'));
  assert.equal(writes,0);
  const saved=await run('chat-nim',revision);
  assert.equal(writes,1);
  assert.deepEqual(routes[0],before[0]);
  const models=routes[1].models.slice();
  assert.deepEqual(models.splice(2,2).map(m=>m.model),['nvidia/z-ai/glm-5.3-flash','nvidia/moonshotai/kimi-k3.1-pro']);
  assert.deepEqual(models,before[1].models);
  await assert.rejects(run('chat-nim'));
  assert.doesNotThrow(()=>plan(routes,'chat-luna'));
  const drift=structuredClone(routes);
  drift[1].models[2].weight=9;
  assert.throws(()=>plan(drift,'undo-chat-nim'));
  await run('undo-chat-nim',saved.revision);
  assert.deepEqual(routes,before);
});
