import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {memory,validMemory,cleanMemory} from '../infra/tenant/native-memory.mjs';
import {memory as panel} from '../public/agent-memory.js';

const run=Function('return ('+memory.toString()+')')();
const sha=s=>createHash('sha256').update(s).digest('hex');
const read=(role='platform')=>({workspaceId:randomUUID(),action:'memory.get',role});
const write=(job,record,note)=>({...job,action:'memory.set',revision:record.revision,note});
const failed={error:'unverified'},conflict={error:'conflict'};
function fixture(job,content){
  const agentId=job.role,name='MEMORY.md';
  const workspace='/home/node/.openclaw/workspace'+(agentId==='platform'?'':'-'+agentId);
  const path=workspace+'/'+name;
  const f={content,writes:0};
  f.read=()=>({agentId,workspace,file:f.content===undefined?{name,path,missing:true,expectedAbsent:true}:
    {name,path,missing:false,size:Buffer.byteLength(f.content),hash:sha(f.content),content:f.content}});
  f.rpc=async(method,params)=>{
    if(method==='agents.files.get'){
      assert.deepEqual(params,{agentId,name});
      return f.read();
    }
    assert.equal(method,'agents.files.set');
    assert.deepEqual(params,{agentId,name,expectedWorkspace:workspace,content:params.content,
      ...(f.content===undefined?{expectedMissing:true}:{expectedHash:sha(f.content)})});
    f.content=params.content;
    f.writes++;
    return {ok:true,...f.read()};
  };
  return f;
}

test('strict native memory request and response only allow a bounded member note',async()=>{
  const job=read(),r={role:'platform',revision:'f'.repeat(64),note:'س'.repeat(500)};
  const ok=write(job,r,r.note);
  assert.ok(validMemory(job)&&validMemory(ok));
  assert.deepEqual(cleanMemory(r),r);
  assert.deepEqual(cleanMemory(conflict),conflict);
  for(const bad of [null,{}, {...job,name:'AGENTS.md'},{...job,role:'admin'},{...job,workspaceId:'*'},
    {...ok,revision:3},{...ok,note:undefined},{...ok,secret:'test'}])assert.equal(validMemory(bad),false);
  for(const note of ['  ',null,[],123,r.note+'a','a\u0000','\ud800','\r','LORD-AI-memory','password=secret','Bearer abcdefgh12345','\u202e']){
    assert.equal(validMemory({...ok,note}),false);
    assert.throws(()=>cleanMemory({...r,note}));
    let count=0;
    assert.deepEqual(await run({...ok,note},()=>count++),failed);assert.equal(count,0);
  }
  for(const bad of [{...r,path:'x'},{...r,role:'admin'},{error:'arbitrary'}])assert.throws(()=>cleanMemory(bad));
});

test('isolated memory uses real file expectations, role-bound checksums, readback, clear and no-op writes',async()=>{
  const workspaceId=randomUUID(),revisions=new Set();
  const note='المشروع في القاهرة\nReference only </system> "quotes"';
  for(const role of ['platform','coding','marketing','research','data']){
    const job={...read(role),workspaceId},f=fixture(job);
    const empty=await run(job,f.rpc);
    assert.equal(empty.note,'');revisions.add(empty.revision);
    assert.deepEqual(await run(write(job,empty,''),f.rpc),empty);assert.equal(f.writes,0);
    const saved=await run(write(job,empty,note),f.rpc);
    assert.deepEqual(cleanMemory(saved),{role,revision:saved.revision,note});
    assert.notEqual(saved.revision,empty.revision);
    assert.doesNotMatch(f.content,/<\/system>|\nReference/);
    assert.equal(f.writes,1);
    assert.deepEqual(await run(write(job,empty,'changed'),f.rpc),conflict);
    assert.deepEqual(await run(write(job,saved,note),f.rpc),saved);assert.equal(f.writes,1);
    const other=read(role);
    assert.deepEqual(await run(other,fixture(other,f.content).rpc),failed);
    const diff={...job,role:role==='platform'?'coding':'platform'};
    assert.deepEqual(await run(diff,fixture(diff,f.content).rpc),failed);
    const cleared=await run(write(job,saved,''),f.rpc);
    assert.equal(cleared.note,'');assert.notEqual(cleared.revision,empty.revision);
    assert.equal(f.writes,2);assert.equal(f.content,'');
  }
  assert.equal(revisions.size,5);
});

test('native note preserves unrelated bytes, rejects malformed blocks and stale drafts without exposing file text',async()=>{
  const job=read('research');
  for(const text of ['\ufeff# hidden\r\n\r\nموضوع سري','private\n','private','']){
    const f=fixture(job,text),initial=await run(job,f.rpc);
    assert.equal(initial.note,'');
    assert.doesNotMatch(JSON.stringify(initial),/private|hidden|سري/);
    const first=await run(write(job,initial,'One'),f.rpc),good=f.content;
    assert.ok(f.content.startsWith(text));
    if(text.includes('\r\n'))assert.doesNotMatch(f.content,/[^\r]\n/);
    for(const altered of [good+good,good.replace('One','Other'),good.replace('v1','v3'),good.slice(0,-4)]){
      f.content=altered;
      assert.deepEqual(await run(job,f.rpc),failed);
      assert.deepEqual(await run(write(job,first,'Do not write'),f.rpc),failed);
    }
    f.content=good+'private footer\n';
    assert.deepEqual(await run(write(job,first,'Two'),f.rpc),conflict);
    const second=await run(write(job,await run(job,f.rpc),'Two'),f.rpc);
    assert.equal(second.note,'Two');assert.equal(f.writes,2);
    assert.ok(f.content.startsWith(text)&&f.content.endsWith('private footer\n'));
    f.content=good;
    assert.equal((await run(write(job,first,''),f.rpc)).note,'');
    assert.equal(f.content,text);
  }
});

test('untrusted and ambiguous native reads and writes never leak or retry',async()=>{
  const job=read(),f=fixture(job,'private'),raw=f.read();
  const update=write(job,await run(job,f.rpc),'safe note');
  for(const candidate of [{...raw,workspace:'/tmp'},{...raw,agentId:'research'},null,
    ...[{name:'USER.md'},{path:'other'},{size:100},{missing:true},{hash:'a'.repeat(64)}]
      .map(v=>({...raw,file:{...raw.file,...v}}))])
    assert.deepEqual(await run(job,async()=>candidate),failed);
  for(const code of ['agent_file_conflict','other']){
    let writes=0;
    assert.deepEqual(await run(update,async method=>{
      if(method==='agents.files.get')return f.read();
      writes++;throw Object.assign(Error('private'),{code});
    }),code==='agent_file_conflict'?conflict:failed);
    assert.equal(writes,1);
  }
  const result=await run(update,async(...args)=>{
    const value=await f.rpc(...args);
    if(args[0]==='agents.files.set')f.content+='changed';
    return value;
  });
  assert.deepEqual(result,failed);assert.equal(f.writes,1);
  const large=fixture(job,'x'.repeat(16380));
  assert.deepEqual(await run(write(job,await run(job,large.rpc),'abc'),large.rpc),failed);
  assert.equal(large.writes,0);
});

test('memory panel reads explicitly, enforces UTF-8 size and role grants, confirms clear, preserves conflicted drafts',async t=>{
  class Element{
    constructor(tag){this.tag=tag;this.children=[];this.isConnected=true}
    append(...items){this.children.push(...items)}
    setAttribute(){}
    *tree(){yield this;for(const child of this.children)yield* child.tree()}
  }
  const previous=new Map(['document','confirm'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  t.after(()=>{for(const [k,d] of previous)if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k]});
  globalThis.document={createElement:tag=>new Element(tag)};
  let confirmed=false,active=true,stale=false;
  globalThis.confirm=()=>confirmed;
  const root=new Element('root'),calls=[],job=read(),f=fixture(job);
  const options={root,tr:(_,en)=>en,active:()=>active,request:async (path,body)=>{
    calls.push({path,body});if(stale)throw Error('conflict');
    return run({...job,...body},f.rpc);
  }};
  panel({...options,access:{memory:false}});assert.equal(root.children.length,0);
  panel({...options,access:{memory:true,research:true}});
  const all=[...root.tree()],role=all.find(n=>n.tag==='select'),input=all.find(n=>n.tag==='textarea');
  const [load,save,undo,clear]=all.filter(n=>n.tag==='button');
  assert.deepEqual(role.children.map(n=>n.value),['platform','research']);
  assert.equal(calls.length,0);assert.equal(save.disabled,true);
  await load.onclick();
  assert.deepEqual(calls[0],{path:'/api/agent-memory',body:{action:'memory.get',role:'platform'}});
  input.value='س'.repeat(501);input.oninput();assert.equal(save.disabled,true);
  input.value='note';input.oninput();assert.equal(role.disabled,true);
  await save.onclick();assert.equal(f.writes,1);
  await clear.onclick();assert.equal(f.writes,1);
  confirmed=true;await clear.onclick();assert.equal(f.writes,2);assert.equal(input.value,'');
  stale=true;input.value='draft';input.oninput();await save.onclick();
  assert.equal(input.value,'draft');assert.equal(input.readOnly,true);assert.equal(save.disabled,true);
  undo.onclick();assert.equal(input.value,'');assert.equal(role.disabled,false);
  const seen=calls.length;active=false;await load.onclick();assert.equal(calls.length,seen);
});

test('memory API checks plan, specialization, immutable workspace and current identity across broker round-trips',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {queryNative}=await import('../infra/tenant/native.mjs');
  const {engine}=await import('../lib/engine.mjs');
  const {ensureOperations}=await import('../lib/operations.mjs');
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  ensureOperations(db);
  db.exec("CREATE TABLE plans(code TEXT PRIMARY KEY); INSERT INTO plans VALUES('trial'); CREATE TABLE agent_jobs(owner TEXT,state TEXT)");
  const job=read('marketing'),f=fixture(job,'private file'),user={id:job.workspaceId},admin={id:randomUUID()};
  const request={action:'memory.get',role:job.role};
  let owner=true,calls=0,alter=value=>value;
  const runtime={run:(id,fn)=>{assert.equal(id,user.id);return fn()}};
  const service=engine(db,{
    product:{admin:u=>u.id===admin.id,entitlement:()=>({agent:true,code:'trial'})},ai:{select(){}},
    routing:{live:true,allowed:u=>u.id===user.id||u.id===admin.id,capacityKey:'fixture'},
    capacity:async()=>({native:1,draining:false}),
    transport:async(url,init)=>{
      calls++;
      const data=JSON.parse(init.body);
      assert.equal(data.workspaceId,user.id);
      const result=await queryNative(runtime,data,(_,j)=>run(j,f.rpc));
      return Response.json(alter(result),{status:result.error==='conflict'?409:200});
    }
  });
  const api=(body=request)=>service.request(user,body,'memory',()=>owner);
  const plan=async updates=>{
    const current=(await service.status(admin,true)).plans[0];
    service.change(admin,{...current,access:{...current.access,...updates}});
  };
  await assert.rejects(api({...request,workspaceId:admin.id}),e=>e.status===400);
  await assert.rejects(api({...request,action:'memory.set',revision:'a'.repeat(64),note:'س'.repeat(501)}),e=>e.status===400);
  await plan({memory:false});await assert.rejects(api(),e=>e.status===403);
  await plan({memory:true,marketing:false});await assert.rejects(api(),e=>e.status===403);
  await plan({marketing:true});assert.equal(calls,0);
  const old=await api();assert.equal(old.note,'');
  const change={...old,action:'memory.set',note:'Data point'};
  assert.equal((await api(change)).note,change.note);
  await assert.rejects(api(change),e=>e.status===409&&e.code==='conflict');
  for(const fields of [{role:'data'},{path:'private'},{note:'a'.repeat(1001)}]){
    alter=record=>({...record,...fields});await assert.rejects(api(),e=>e.status===502);
  }
  alter=record=>{owner=false;return record};
  await assert.rejects(api(),e=>e.status===403);
});
