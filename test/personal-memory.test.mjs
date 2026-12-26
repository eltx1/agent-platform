import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createServer,request} from 'node:http';
import {once} from 'node:events';
import {workspace} from '../lib/lord-workspace.mjs';
import {workOperation} from '../infra/tenant/native-work.mjs';

function fixture(t,embeddings={ready:()=>false}){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('one'),('two'),('three');CREATE TABLE work(id TEXT PRIMARY KEY)");
  const state={valid:true,enabled:true};
  const w=workspace(db,{canUse:()=>state.enabled,embeddings});
  const save=(name,body,extra={},owner='one')=>w.action(owner,{action:'save',kind:'memory',name,body,enabled:true,category:'decision',...extra});
  const find=(query,action='search')=>w.action('one',{kind:'memory',query,action},()=>state.valid);
  return {w,db,state,save,find};
}

test('preview uses the exact chat selection, including title matches, bilingual stems, deduplication and the UTF-8 cap',t=>{
  const {w,save,find,state}=fixture(t);
  save('Atlas','Use the blue palette');
  save('مدة الدفع','الفواتير تُراجع أسبوعيًا');
  save('ميزانيتنا','Reserve EGP 300');
  save('Internal','Never attach',{enabled:false});
  save('Tone','Be concise',{category:'style'});
  save('Tone duplicate','Be concise',{category:'style'});
  save('Atlas','Wrong account',{},'two');
  assert.deepEqual(JSON.parse(w.memory('one','Tell me about Atlas')),['Use the blue palette','Be concise']);
  assert.deepEqual(JSON.parse(w.memory('one','budget')),['Reserve EGP 300','Be concise']);
  assert.deepEqual(JSON.parse(w.memory('one','invoices')),['الفواتير تُراجع أسبوعيًا','Be concise']);
  assert.deepEqual(JSON.parse(w.memory('one','what is the')),['Be concise']);
  assert.deepEqual(JSON.parse(w.memory('one','Internal')),['Be concise']);
  for(let i=0;i<5;i++)save('Atlas '+i,'أ'.repeat(370)+i,{category:'project'});
  const preview=find('Atlas','preview'),wire=w.memory('one','Atlas');
  assert.equal(preview.bytes,Buffer.byteLength(wire));
  assert.ok(preview.bytes<=1200&&preview.items.length<=4);
  assert.deepEqual(preview.items.map(x=>x.excerpt),JSON.parse(wire));
  assert.throws(()=>save('Unsafe','password=not-a-real-password'),/unsafe_memory/);
  state.enabled=false;
  assert.equal(w.memory('one','Atlas'),'');
  assert.throws(()=>find('Atlas','preview'),/forbidden/);
});

test('Arabic language prompts avoid retrieving a vehicle note from the prefixed form',t=>{
  const {w,save}=fixture(t);
  save('Car','Schedule maintenance on Friday');
  save('Arabic','Use Cairo dialect');
  assert.deepEqual(JSON.parse(w.memory('one','اكتب بالعربية')),['Use Cairo dialect']);
});

test('local similarity links evidence split across title and body only in explicit search',t=>{
  const {w,save,find}=fixture(t);
  save('Orion','geothermal isotope');
  save('Nysa geothermal','isotope');
  save('Aster geothermal','mountain');
  save('Unrelated','house blue');
  save('Neighbor geothermal','isotope',{},'two');
  const hits=find('Orion');
  assert.equal(hits.method,'local');
  assert.deepEqual(hits.items.map(x=>[x.name,x.match]),[['Orion','literal'],['Nysa geothermal','context']]);
  assert.deepEqual(JSON.parse(w.memory('one','Orion')),['geothermal isotope']);
});

async function embeddingFixture(t){
  const calls=[];
  const server=createServer(async (req,res)=>{
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    const {input,model}=JSON.parse(Buffer.concat(chunks));
    calls.push(input);
    assert.equal(req.url,'/v1/embeddings');
    assert.equal(req.headers.authorization,undefined);
    assert.equal(model,'embeddinggemma-300m-qat-q8_0');
    assert.ok(input.length<=4);
    const data=input.map((text,index)=>{
      const embedding=Array(768).fill(0);
      embedding[/airport|الطيران/.test(text)?0:1]=1;
      return {index,embedding};
    }).reverse();
    const response={model,data};
    if(f.onRequest)f.onRequest(response);
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(response));
  }).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  // Validate the production socket contract before forwarding to a local fixture.
  const f=fixture(t,{ready:()=>true,connect:({socketPath,...options},callback)=>{
    assert.equal(socketPath,'/run/lord-memory/embeddings.sock');
    assert.equal(options.hostname,undefined);
    return request({...options,hostname:'127.0.0.1',port:server.address().port},callback);
  }});
  f.calls=calls;
  f.save('Flight','The pilot landed at the airport.');
  f.save('Private','Never forward this private card',{enabled:false});
  f.save('Other','Never forward this other account',{},'two');
  for(let i=0;i<5;i++)f.save('General '+i,'Alternative '+i);
  return f;
}

test('dense retrieval stays on enabled owner cards, handles out-of-order vectors and never changes automatic chat',async t=>{
  const {w,calls,find}=await embeddingFixture(t);
  const query='الطيران';
  assert.equal(w.memory('one',query),'');
  assert.deepEqual(find(query,'preview'),{items:[],bytes:0});
  assert.equal(calls.length,0);
  const result=await find(query);
  assert.equal(result.method,'hybrid');
  assert.deepEqual(result.items.map(x=>[x.name,x.match]),[['Flight','vector']]);
  assert.equal(calls.length,2);
  assert.match(calls[0][0],/^task: search result/);
  assert.equal(calls.flat().filter(x=>x.startsWith('title: none | text:')).length,6);
  assert.doesNotMatch(JSON.stringify(calls),/Never forward/);
  assert.doesNotMatch(JSON.stringify(result),/embeddinggemma|socket|\b768\b/);
});

test('a simultaneous search uses local evidence and private-only accounts never call the service',async t=>{
  const {w,save,find,calls}=await embeddingFixture(t);
  const first=find('الطيران');
  const second=await find('Flight');
  assert.equal(second.method,'fallback');
  assert.deepEqual(second.items.map(x=>x.name),['Flight']);
  await first;
  const count=calls.length;
  save('Secret','My own project',{enabled:false},'three');
  const result=await w.action('three',{action:'search',kind:'memory',query:'Secret'});
  assert.equal(result.method,'local');
  assert.equal(calls.length,count);
  assert.equal(w.memory('three','Secret'),'');
});

test('mismatched, incomplete and malformed embedding replies keep honest local results, never phantom hits',async t=>{
  const f=await embeddingFixture(t);
  for(const mutate of [
    r=>{r.model='wrong'},r=>{r.data.pop()},r=>{r.data[1].index=r.data[0].index},
    r=>{r.data[0].embedding.fill(0)},r=>{r.data[0].embedding=[1]},r=>{r.data[0].embedding[2]=null}
  ]){
    f.onRequest=mutate;
    const out=await f.find('Flight');
    assert.equal(out.method,'fallback');
    assert.deepEqual(out.items.map(x=>x.match),['literal']);
  }
});

test('revocation, logout or a changed note invalidates pending search before another batch',async t=>{
  const f=await embeddingFixture(t);
  let batches=0;
  for(const change of [()=>f.state.valid=false,()=>f.state.enabled=false,()=>f.save('Delta','New note')]){
    f.state.valid=f.state.enabled=true;
    f.onRequest=change;
    await assert.rejects(f.find('الطيران'),/stale/);
    assert.equal(f.calls.length,++batches);
  }
});

test('OpenClaw search mode is reported with only an exact managed note, excluding stale and partial matches',async()=>{
  const role='platform',note='design <blue>';
  const lookup=(snippet,searchMode,score=0.84)=>workOperation({action:'memory.search',query:'palette',role},
    async()=>({agentId:role,searchMode,provider:'hidden',results:[{path:'MEMORY.md',snippet,score}]}),null,async()=>({role,note}));
  const literal=JSON.stringify(note).replace('<','\\u003c').replace('>','\\u003e');
  for(const searchMode of ['hybrid','fts-only']){
    assert.deepEqual(await lookup('private\n'+literal+'\nprivate',searchMode),{role,note,searchMode,related:true});
    assert.equal((await lookup('older note '+literal,searchMode)).related,false);
    assert.equal((await lookup(literal,searchMode,'1')).related,false);
  }
  assert.deepEqual(await lookup('private','invalid'),{role,note,related:false});
});
