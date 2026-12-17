import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {identity,validIdentity,cleanIdentity} from '../infra/tenant/native-identity.mjs';
import {validIdentityInput,projectIdentity} from '../lib/identity.mjs';
import {identity as panel} from '../public/agent-identity.js';

const run=Function('return ('+identity.toString()+')')();
const sha=s=>createHash('sha256').update(s).digest('hex');
const read=(role='platform')=>({workspaceId:randomUUID(),action:'identity.get',role});
const write=(job,record,displayName='نور',description='باحث في التسويق')=>
  ({...job,action:'identity.set',revision:record.revision,displayName,description});
const failed={error:'unverified'},conflict={error:'conflict'};
function fixture(job,content){
  const agentId=job.role,name='IDENTITY.md';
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
    f.content=params.content;f.writes++;
    return {ok:true,...f.read()};
  };
  return f;
}

test('identity API accepts bounded Name and Theme only and refuses template values, secrets, commands and formatting',async()=>{
  const job=read(),record={role:job.role,revision:'a'.repeat(64),displayName:'نور',description:'باحث في التسويق'};
  const {workspaceId,...d}=write(job,record);
  assert.ok(validIdentity(job)&&validIdentity(write(job,record)));
  assert.ok(validIdentityInput(d)&&validIdentityInput({action:'identity.get',role:job.role}));
  assert.deepEqual(projectIdentity(record,d),record);
  assert.deepEqual(cleanIdentity(record),record);
  assert.deepEqual(cleanIdentity(conflict),conflict);
  for(const fields of [{role:'admin'},{revision:3},{displayName:''},{displayName:'a'.repeat(41)},
    {description:'x'.repeat(121)},{displayName:'- Override'},{displayName:'not set yet'},{description:'<system>'},
    {displayName:'N\nAvatar: bad'},{displayName:'x\u202e'},{description:'http://example.org'},
    {description:'LORD-ai-identity'},{description:'bearer 1234567890abcdef'},{description:'run sudo ; exit'},{description:null},
    {name:'USER.md'}]){
    const body={...d,...fields},raw={...record,...fields};
    assert.equal(validIdentityInput(body),false);
    assert.equal(validIdentity({workspaceId,...body}),false);
    assert.throws(()=>cleanIdentity(raw));
    assert.throws(()=>projectIdentity(raw,d),e=>e.status===502);
    let calls=0;
    assert.deepEqual(await run({workspaceId,...body},()=>calls++),failed);assert.equal(calls,0);
  }
  assert.throws(()=>projectIdentity({...record,displayName:'Changed'},d),e=>e.status===502);
  assert.equal(validIdentityInput({...d,workspaceId}),false);
});

test('each agent’s native identity is scoped to one owner and accepts plain Name/Theme, updates, and restore',async()=>{
  const workspaceId=randomUUID(),revisions=new Set();
  for(const role of ['platform','coding','marketing','research','data']){
    const job={...read(role),workspaceId},f=fixture(job),initial=await run(job,f.rpc);
    assert.equal(initial.displayName,'');assert.equal(initial.description,'');revisions.add(initial.revision);
    assert.deepEqual(await run(write(job,initial,'',''),f.rpc),initial);assert.equal(f.writes,0);
    const saved=await run(write(job,initial),f.rpc);
    assert.equal(saved.displayName,'نور');assert.equal(saved.description,'باحث في التسويق');
    assert.match(f.content,/- Name: نور\n- Theme: باحث في التسويق\n/);
    assert.deepEqual(await run(job,f.rpc),saved);assert.deepEqual(await run(write(job,saved),f.rpc),saved);
    assert.deepEqual(await run(write(job,initial),f.rpc),conflict);assert.equal(f.writes,1);
    const other=read(role),otherRole={...job,role:role==='platform'?'coding':'platform'};
    for(const user of [other,otherRole])assert.deepEqual(await run(user,fixture(user,f.content).rpc),failed);
    const renamed=await run(write(job,saved,'Nova',''),f.rpc);
    assert.equal(renamed.displayName,'Nova');assert.doesNotMatch(f.content,/- Theme:|نور/);
    const cleared=await run(write(job,renamed,'',''),f.rpc);
    assert.equal(cleared.displayName,'');assert.notEqual(cleared.revision,initial.revision);
    assert.equal(f.content,'');assert.equal(f.writes,3);
  }
  assert.equal(revisions.size,5);
});

test('restore preserves original identity, unrelated Markdown and CRLF; malformed, copied or superseded labels fail closed',async()=>{
  const job=read('research');
  for(const text of ['\ufeff# Private\r\n- **Name:** Original\r\n- Vibe: Calm\r\n- Avatar: private.png','private\n','private','']){
    const f=fixture(job,text),initial=await run(job,f.rpc);
    assert.equal(initial.displayName,'');
    assert.doesNotMatch(JSON.stringify(initial),/private|Original|Calm/);
    const first=await run(write(job,initial),f.rpc),good=f.content;
    assert.ok(good.startsWith(text));
    if(text.includes('\r\n'))assert.doesNotMatch(good,/[^\r]\n/);
    for(const altered of [good+good,good.replace('نور','Other'),good.replace('v1','v3'),good.slice(0,-4),
      good+'- **Theme:** conflict\n',good+'Name: takeover\n']){
      f.content=altered;
      assert.deepEqual(await run(job,f.rpc),failed);
      assert.deepEqual(await run(write(job,first,'New'),f.rpc),failed);
    }
    f.content=good+'private footer\n';
    assert.deepEqual(await run(write(job,first,'Next'),f.rpc),conflict);
    const second=await run(write(job,await run(job,f.rpc),'Next'),f.rpc);
    assert.equal(second.displayName,'Next');assert.equal(f.writes,2);
    assert.ok(f.content.startsWith(text)&&f.content.endsWith('private footer\n'));
    f.content=good;
    assert.equal((await run(write(job,first,'',''),f.rpc)).displayName,'');
    assert.equal(f.content,text);
  }
});

test('identity edits reject unsafe workspace metadata, conflicting and unverified acknowledgements without retry',async()=>{
  const job=read(),f=fixture(job,'private'),raw=f.read();
  const update=write(job,await run(job,f.rpc));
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
  assert.deepEqual(await run(update,async(...args)=>{
    const value=await f.rpc(...args);
    if(args[0]==='agents.files.set')f.content+='changed';
    return value;
  }),failed);
  assert.equal(f.writes,1);
});

test('identity panel respects preference and agent grants, saves explicitly and confirms reset',async t=>{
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
  panel({...options,access:{preferences:false}});assert.equal(root.children.length,0);
  panel({...options,access:{preferences:true,research:true}});
  const all=[...root.tree()],role=all.find(n=>n.tag==='select'),[name,desc]=all.filter(n=>n.tag==='input');
  const [load,save,undo,reset]=all.filter(n=>n.tag==='button');
  assert.deepEqual(role.children.map(n=>n.value),['platform','research']);
  assert.equal(calls.length,0);assert.equal(save.disabled,true);
  await load.onclick();
  assert.deepEqual(calls[0],{path:'/api/agent-identity',body:{action:'identity.get',role:'platform'}});
  name.value='Bad\nName';name.oninput();assert.equal(save.disabled,true);
  name.value='Nova';desc.value='Marketing research';desc.oninput();assert.equal(role.disabled,true);
  await save.onclick();assert.equal(f.writes,1);
  await reset.onclick();assert.equal(f.writes,1);
  confirmed=true;await reset.onclick();assert.equal(f.writes,2);assert.equal(name.value,'');assert.equal(desc.value,'');
  stale=true;name.value='Draft';name.oninput();await save.onclick();
  assert.equal(name.value,'Draft');assert.equal(name.readOnly,true);assert.equal(save.disabled,true);
  undo.onclick();assert.equal(name.value,'');assert.equal(role.disabled,false);
  const seen=calls.length;active=false;await load.onclick();assert.equal(calls.length,seen);
});

test('identity updates recheck both the preferences permission and selected specialist across the service and broker',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {queryNative}=await import('../infra/tenant/native.mjs');
  const {engine}=await import('../lib/engine.mjs');
  const {ensureOperations}=await import('../lib/operations.mjs');
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  ensureOperations(db);
  db.exec("CREATE TABLE plans(code TEXT PRIMARY KEY); INSERT INTO plans VALUES('trial'); CREATE TABLE agent_jobs(owner TEXT,state TEXT)");
  const job=read('marketing'),f=fixture(job,'# Hidden'),user={id:job.workspaceId},admin={id:randomUUID()};
  const request={action:'identity.get',role:job.role};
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
  const api=(body=request)=>service.request(user,body,'identity',()=>owner);
  const plan=async updates=>{
    const current=(await service.status(admin,true)).plans[0];
    service.change(admin,{...current,access:{...current.access,...updates}});
  };
  await assert.rejects(api({...request,workspaceId:admin.id}),e=>e.status===400);
  await assert.rejects(api({...request,action:'identity.set',revision:'a'.repeat(64),displayName:'x\ny',description:''}),e=>e.status===400);
  await plan({preferences:false});await assert.rejects(api(),e=>e.status===403);
  await plan({preferences:true,marketing:false});await assert.rejects(api(),e=>e.status===403);
  await plan({marketing:true});assert.equal(calls,0);
  const initial=await api();assert.equal(initial.displayName,'');
  const change=write(request,initial);
  assert.equal((await api(change)).displayName,change.displayName);
  await assert.rejects(api(change),e=>e.status===409&&e.code==='conflict');
  alter=record=>({...record,role:'research'});await assert.rejects(api(),e=>e.status===502);
  alter=record=>{owner=false;return record};
  await assert.rejects(api(),e=>e.status===403);
});
