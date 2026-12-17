import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {validPreferences,cleanPreferences,preferences} from '../infra/tenant/native-preferences.mjs';
import {preferences as panel} from '../public/agent-preferences.js';

const defaults={language:'auto',detail:'auto',format:'auto',tone:'auto'};
const choices={language:'ar',detail:'brief',format:'bullets',tone:'friendly'};
const sha=text=>createHash('sha256').update(text).digest('hex');
const get=(role='platform')=>({workspaceId:randomUUID(),action:'preferences.get',role});
const set=(job,result,values=choices)=>({...job,action:'preferences.set',revision:result.revision,choices:values});
// Same serialization as the private gateway bridge. No external RPCs.
const run=Function('return ('+preferences.toString()+')')();
function fixture(job,content){
  const agentId=job.role,name='USER.md';
  const workspace='/home/node/.openclaw/workspace'+(agentId==='platform'?'':'-'+agentId);
  const path=workspace+'/'+name;
  const f={content,calls:[],writes:0};
  f.read=()=>({workspace,agentId,file:f.content===undefined?
    {name,path,missing:true,expectedAbsent:true}:
    {name,path,missing:false,content:f.content,hash:sha(f.content),size:Buffer.byteLength(f.content)}});
  f.rpc=async(method,args)=>{
    f.calls.push(method);
    if(method==='agents.files.get'){
      assert.deepEqual(args,{name,agentId});
      return f.read();
    }
    assert.equal(method,'agents.files.set');
    assert.deepEqual(args,{name,agentId,expectedWorkspace:workspace,content:args.content,
      ...(f.content===undefined?{expectedMissing:true}:{expectedHash:sha(f.content)})});
    f.writes++;
    f.content=args.content;
    return {ok:true,...f.read()};
  };
  return f;
}

test('agent preferences accept only owner, role and fixed choices, with a closed response schema',()=>{
  const job=get(),ok={role:job.role,revision:'f'.repeat(64),choices},update=set(job,ok);
  assert.equal(validPreferences(job),true);
  assert.equal(validPreferences(update),true);
  for(const invalid of [null,{}, {...job,role:'staff'}, {...job,workspaceId:'other'},
    {...job,name:'SOUL.md'}, {...job,path:'USER.md'}, {...job,choices}, {...update,revision:[]},
    {...update,choices:{...choices,format:'paragraphs\ncustom prompt'}},
    {...update,choices:{...choices,language:['ar']}},{...update,choices:{...choices,note:'extra'}}])
    assert.equal(validPreferences(invalid),false);
  assert.deepEqual(cleanPreferences(ok),ok);
  for(const invalid of [{...ok,content:'private'},{...ok,choices:{...choices,secret:'x'}},{error:'path'}])
    assert.throws(()=>cleanPreferences(invalid));
  assert.deepEqual(cleanPreferences({error:'conflict'}),{error:'conflict'});
});

test('native USER.md read, atomic create, role-specific settings and readback for all agents',async()=>{
  const revisions=new Set(),workspaceId=randomUUID();
  for(const role of ['platform','coding','marketing','research','data']){
    const job={...get(role),workspaceId},f=fixture(job);
    const initial=await run(job,f.rpc);
    assert.deepEqual(initial.choices,defaults);assert.equal(f.writes,0);
    revisions.add(initial.revision);
    const result=await run(set(job,initial),f.rpc);
    assert.deepEqual(f.calls,['agents.files.get','agents.files.get','agents.files.set','agents.files.get']);
    assert.equal(f.writes,1);
    assert.notEqual(result.revision,initial.revision);
    assert.deepEqual(cleanPreferences(result),{role,revision:result.revision,choices});
    assert.match(f.content,/Prefer Arabic replies/);
    assert.deepEqual(await run(set(job,result),f.rpc),result);
    assert.equal(f.writes,1);
    assert.deepEqual(await run(set(job,initial),f.rpc),{error:'conflict'});
    assert.equal(f.writes,1);
  }
  assert.equal(revisions.size,5);
});

test('preserves existing personal bytes before and after a managed block without disclosing them',async()=>{
  const job=get('coding'),prefix='\ufeff# My private notes\r\nنص شخصي 💭 \t\r\n',suffix='\r\n# Hidden\n\n  private  \n';
  const f=fixture(job,prefix);
  const before=await run(job,f.rpc);
  assert.notEqual(before.revision,sha(prefix));
  assert.deepEqual(Object.keys(before).sort(),['choices','revision','role']);
  assert.deepEqual(await run(set(get('coding'),before),f.rpc),{error:'conflict'});
  assert.equal(f.writes,0);
  const first=await run(set(job,before),f.rpc);
  assert.ok(f.content.startsWith(prefix+'\r\n<!-- '));
  assert.ok(!f.content.match(/[^\r]\n/));
  f.content+=suffix;
  assert.deepEqual(await run(set(job,first,defaults),f.rpc),{error:'conflict'});
  assert.equal(f.writes,1);
  const fresh=await run(job,f.rpc);
  const values={language:'en',detail:'detailed',format:'paragraphs',tone:'formal'};
  const second=await run(set(job,fresh,values),f.rpc);
  assert.deepEqual(second.choices,values);
  assert.ok(f.content.startsWith(prefix+'\r\n<!-- ')&&f.content.endsWith('-->'+suffix));
  assert.equal(f.content.split('## Reply preferences').length,2);
  assert.deepEqual((await run(set(job,second,defaults),f.rpc)).choices,defaults);
  assert.ok(f.content.startsWith(prefix+'\r\n<!-- ')&&f.content.endsWith('-->'+suffix));
});

test('refuses unknown, mismatched, truncated or malformed USER.md and preserves modified blocks',async()=>{
  const job=get('data'),f=fixture(job),before=await run(job,f.rpc);
  const saved=await run(set(job,before),f.rpc),raw=f.read();
  const bad=file=>({...raw,file:{...raw.file,...file}});
  for(const payload of [undefined,{}, {...raw,agentId:'coding'}, {...raw,workspace:'/tmp'},
    bad({name:'OTHER.md'}),bad({path:'/tmp/USER.md'}),bad({size:1}),bad({hash:'a'.repeat(64)}),
    bad({missing:true}),{...fixture(job).read(),file:{...fixture(job).read().file,expectedAbsent:false}}]){
    assert.deepEqual(await run(job,async()=>payload),{error:'unverified'});
  }
  for(const value of ['a'.repeat(16385),'x\0y','\ufffd','\ud800',f.content.repeat(2),f.content.slice(2),
    f.content.replace('Prefer Arabic replies.','Private edit'),f.content.replace(' v1 ',' v2 '),
    f.content.replace(' begin -->',' begin -->\nPrivate note'),f.content.replace(' data ',' research ')]){
    f.content=value;
    assert.deepEqual(await run(set(job,saved,defaults),f.rpc),{error:'unverified'});
    assert.equal(f.writes,1);
  }
  f.content='a'.repeat(16383);
  assert.deepEqual(await run(set(job,await run(job,f.rpc)),f.rpc),{error:'unverified'});
  assert.equal(f.writes,1);
});

test('no blind retries on ambiguous writes or conflicts and no private gateway errors escape',async()=>{
  const job=get(),f=fixture(job,'private'),update=set(job,await run(job,f.rpc));
  for(const code of ['agent_file_conflict','other']){
    let attempts=0;
    const reply=await run(update,async method=>{
      if(method==='agents.files.get')return f.read();
      attempts++;throw Object.assign(Error('private file data'),{code});
    });
    assert.deepEqual(reply,{error:code==='agent_file_conflict'?'conflict':'unverified'});
    assert.equal(attempts,1);
  }
  const reply=await run(update,async(method,args)=>{
    const answer=await f.rpc(method,args);
    if(method==='agents.files.set')f.content+='\nUnexpected edit';
    return answer;
  });
  assert.deepEqual(reply,{error:'unverified'});
  assert.equal(f.writes,1);
});

test('preferences panel requires explicit read and save, discards stale results and hides blocked agents',async t=>{
  class Element{
    constructor(tag){this.tag=tag;this.isConnected=true;this.children=[]}
    append(...items){this.children.push(...items)}
    setAttribute(){}
    *tree(){yield this;for(const item of this.children)yield* item.tree()}
  }
  const previous=Object.getOwnPropertyDescriptor(globalThis,'document');
  globalThis.document={createElement:tag=>new Element(tag)};
  t.after(()=>{if(previous)Object.defineProperty(globalThis,'document',previous);else delete globalThis.document});
  const root=new Element('div'),calls=[],pending=Promise.withResolvers(),job=get(),f=fixture(job);
  let active=true,conflict=false;
  panel({root,tr:(_,en)=>en,active:()=>active,access:{coding:true,preferences:true},
    request:async(path,body)=>{
      calls.push({path,body});
      if(conflict)throw Error('conflict');
      if(calls.length===1)await pending.promise;
      return run({workspaceId:job.workspaceId,...body},f.rpc);
    }});
  const all=()=>[...root.tree()];
  const [load,save,undo]=all().filter(x=>x.tag==='button');
  const [role,language]=all().filter(x=>x.tag==='select');
  const status=all().find(x=>x.tag==='p');
  assert.deepEqual(role.children.map(x=>x.value),['platform','coding']);
  assert.equal(calls.length,0);assert.equal(save.disabled,true);
  const loading=load.onclick();load.onclick();
  assert.equal(calls.length,1);assert.equal(role.disabled,true);
  pending.resolve();await loading;
  assert.deepEqual(calls[0],{path:'/api/agent-preferences',body:{action:'preferences.get',role:'platform'}});
  language.value='ar';language.onchange();assert.equal(calls.length,1);assert.equal(role.disabled,true);
  undo.onclick();assert.equal(language.value,'auto');assert.equal(save.disabled,true);
  language.value='ar';language.onchange();await save.onclick();
  assert.equal(calls.length,2);assert.equal(f.writes,1);assert.equal(role.disabled,false);
  assert.equal(calls[1].body.action,'preferences.set');assert.equal(language.value,'ar');
  conflict=true;language.value='en';language.onchange();await save.onclick();
  assert.match(status.textContent,/Preferences changed/);assert.equal(save.disabled,true);
  active=false;load.onclick();assert.equal(calls.length,3);
  conflict=false;active=true;
  const late=load.onclick();active=false;await late;
  assert.equal(save.disabled,true);assert.equal(language.value,'auto');
});
