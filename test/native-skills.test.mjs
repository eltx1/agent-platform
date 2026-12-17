import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {validSkills,cleanSkills,skills} from '../infra/tenant/native-skills.mjs';
import {skills as panel} from '../public/agent-skills.js';
import {DatabaseSync} from 'node:sqlite';
import {queryNative} from '../infra/tenant/native.mjs';
import {engine} from '../lib/engine.mjs';
import {ensureOperations} from '../lib/operations.mjs';

const roles=['platform','coding','marketing','research','data'];
const catalog='1password apple-notes apple-reminders bear-notes blogwatcher blucli camsnap clawhub coding-agent control-ui create-blobster create-template creative-project diagram-maker eightctl gemini gh-issues gifgrep github gog goplaces healthcheck himalaya mcporter meme-maker model-usage nano-pdf node-connect node-inspect-debugger notion obsidian openai-whisper-api openai-whisper openhue oracle ordercli peekaboo python-debugpy sag sherpa-onnx-tts skill-creator songsee sonoscli spike spotify-player summarize things-mac tmux trello visualize weather xurl'.split(' ');
const aliases={gemini:'text-assistance','openai-whisper-api':'audio-transcription','openai-whisper':'local-transcription'};
const publicIds=catalog.map(id=>aliases[id]??id);
const job=(role='platform')=>({role,action:'skills.status',workspaceId:randomUUID()});
const run=Function('return ('+skills.toString()+')')();
const secret='DO_NOT_LEAK';
const row=(name,extra={})=>({
  name,skillKey:name,bundled:true,source:'openclaw-bundled',modelVisible:true,
  eligible:true,disabled:false,blockedByAllowlist:false,blockedByAgentFilter:false,
  missing:{bins:[],anyBins:[],env:[],config:[],os:[]},description:secret,install:[{label:secret}],
  filePath:secret,configChecks:[{path:secret}],...extra
});
const report=(agentId,skills=[row('weather')])=>({agentId,skills,managedSkillsDir:secret,
  workspaceDir:'/home/node/.openclaw/workspace'+(agentId==='platform'?'':'-'+agentId)});
const item=(id,state='eligible',missing=[])=>({id,state,missing});

test('native skill check only reads the current allowed workspace and specialist',async()=>{
  for(const role of roles){
    const request=job(role),calls=[];
    const inventory=report(role,catalog.map(name=>row(name)));
    assert.equal(validSkills(request),true);
    const result=await run(request,async(method,args)=>{calls.push([method,args]);return inventory});
    assert.deepEqual(calls,[['skills.status',{agentId:role}]]);
    assert.deepEqual(cleanSkills(result),{role,items:publicIds.map(id=>item(id))});
    assert.equal(JSON.stringify(result).includes(secret),false);
    assert.equal(JSON.stringify(result).includes('.openclaw'),false);
  }
  let calls=0;
  const j=job();
  for(const bad of [null,{},[],{...j,role:'other'},{...j,role:['coding']},{...j,workspaceId:'bad'},
    {...j,action:'skills.update'},{...j,action:'skills.install'},{...j,enabled:true},{...j,source:'clawhub'},
    {...j,skillKey:'github'},{...j,sessionKey:'other'},{...j,agentId:'data'},{...j,refresh:true}]){
    assert.equal(validSkills(bad),false);
    await assert.rejects(run(bad,()=>{calls++}),/Unverified skills/);
  }
  assert.equal(calls,0);
});

test('inventory omits shadow copies, remote and unapproved skills and classifies all missing dependencies',async()=>{
  const rows=[
    row('visualize',{modelVisible:false}),row('weather',{disabled:true,eligible:false}),
    row('github',{blockedByAgentFilter:true}),row('diagram-maker',{blockedByAllowlist:true}),
    row('goplaces',{missing:{bins:[secret],anyBins:[secret],config:[secret],env:[secret],os:[secret]},missingFiles:true}),
    row('meme-maker',{eligible:false}),row('songsee',{missingFiles:true}),row('summarize',{source:'workspace'}),
    row('nano-pdf',{source:'openclaw-custodian'}),row('gifgrep',{skillKey:secret}),
    row('blogwatcher',{bundled:false}),row('creative-project'),row('control-ui',{source:'openclaw-workspace'}),row('clawhub',{source:'openclaw-managed'}),row(secret)
  ];
  const value=await run(job('research'),()=>report('research',rows));
  assert.deepEqual(cleanSkills(value),{role:'research',items:[
    item('creative-project'),item('diagram-maker','restricted'),item('github','restricted'),
    item('goplaces','missing',['software','service','settings','system','files']),
    item('meme-maker','restricted'),item('songsee','missing',['files']),item('visualize','hidden'),item('weather','disabled')
  ]});
  assert.equal(JSON.stringify(value).includes(secret),false);
  assert.deepEqual(await run(job(),()=>report('platform',[])),{role:'platform',items:[]});
});

test('skill inventory rejects malformed replies, conflicting identities and unverified broker results',async()=>{
  const j=job('data'),raw=report('data');
  for(const invalid of [null,{},report('coding'),{...raw,agentId:'coding'},{...raw,workspaceDir:'/tmp/other'},
    {...raw,skills:null},report('data',[null]),report('data',[row('weather'),row('weather')]),
    report('data',[row('weather',{modelVisible:1})]),report('data',[row('github',{missing:{}})])]){
    await assert.rejects(run(j,()=>invalid),/Unverified skills/);
  }
  await assert.rejects(run(j,()=>{throw Error(secret)}),/^Error: Unverified skills$/);
  const good={role:'coding',items:[item('weather')]};
  for(const invalid of [null,{},[],{...good,role:secret},{...good,workspace:secret},{...good,items:null},
    ...[item(secret),item('github',secret),item('github','disabled',[secret]),item('weather','eligible',['software']),
      item('weather','missing'),item('weather','missing',['system','system']),{...item('github'),env:secret}]
      .map(x=>({...good,items:[x]})),{...good,items:[item('github'),item('github')]}]){
    assert.throws(()=>cleanSkills(invalid),/Unverified skills/);
  }
});

function browser(t){
  class Element{
    constructor(tag){this.tag=tag;this.children=[];this.isConnected=true}
    setAttribute(){}
    append(...items){this.children.push(...items)}
    replaceChildren(...items){this.children=items}
    *walk(){yield this;for(const child of this.children)yield* child.walk()}
  }
  const prev=Object.getOwnPropertyDescriptor(globalThis,'document');
  globalThis.document={createElement:tag=>new Element(tag)};
  t.after(()=>{if(prev)Object.defineProperty(globalThis,'document',prev);else delete globalThis.document});
  const root=new Element('div');
  return {root,all:(tag)=>[...root.walk()].filter(n=>!tag||n.tag===tag)};
}

test('skill catalog requires an explicit read, respects access and only prepares a draft for a visible specialist skill',async t=>{
  const {root,all}=browser(t),calls=[],drafts=[],delay=Promise.withResolvers();
  const opts={
    root,active:()=>true,tr:(_,en)=>en,compose:(role,text)=>drafts.push({role,text}),
    request:async(path,body)=>{
      calls.push({path,body});
      await delay.promise;
      return {role:body.role,items:[item('github','missing',['software']),item('diagram-maker')]};
    }
  };
  panel({...opts,access:{skills:false}});
  assert.equal(root.children.length,0);
  panel({...opts,access:{skills:true,research:true,data:false}});
  const [agent]=all('select'),[load]=all('button');
  assert.deepEqual(agent.children.map(x=>x.value),['platform','research']);
  assert.equal(calls.length,0);
  const pending=load.onclick();await load.onclick();
  assert.equal(agent.disabled,true);assert.equal(calls.length,1);
  delay.resolve();await pending;
  const copy=all('button')[1];
  assert.equal(copy.textContent,'Copy draft');
  await copy.onclick();
  assert.equal(drafts.length,0);
  assert.equal(calls.length,1);
  assert.equal(all('details').length,1);
  assert.ok(all('small').some(n=>n.textContent.includes('supporting software')));
  agent.value='research';agent.onchange();
  assert.equal(all('details').length,0);
  await load.onclick();
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1],{path:'/api/agent-skills',body:{action:'skills.status',role:'research'}});
  const [query]=all('input'),filter=all('select')[1];
  query.value='github';query.oninput();assert.equal(all('details').length,0);
  query.value='';query.oninput();
  filter.value='eligible';filter.onchange();assert.equal(all('strong').some(n=>n.textContent.includes('GitHub')),false);
  assert.equal(drafts.length,0);
  await all('button')[1].onclick();
  assert.equal(calls.length,2);assert.equal(drafts.length,1);
  assert.equal(drafts[0].role,'research');assert.match(drafts[0].text,/diagram-maker/);
});

test('catalog discards stale and malformed responses and never displays a raw gateway failure',async t=>{
  const {root,all}=browser(t);
  let reply=()=>({role:'research',items:[item('weather')]}),active=true;
  panel({root,active:()=>active,access:{skills:true},tr:(ar)=>ar,request:async()=>reply()});
  const [load]=all('button');
  await load.onclick();
  assert.equal(all('details').length,0);
  reply=()=>({role:'platform',items:[item(secret)]});
  await load.onclick();
  reply=()=>{throw Error(secret)};
  await load.onclick();
  assert.ok(!all().some(n=>n.textContent?.includes(secret)));
  reply=()=>({role:'platform',items:[item('weather')]});
  const request=load.onclick();active=false;await request;
  assert.equal(all('details').length,0);
});

test('member skill access honors the workspace enrollment, plan, role and current owner across broker boundaries',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  ensureOperations(db);
  db.exec(`CREATE TABLE plans(code TEXT PRIMARY KEY); INSERT INTO plans VALUES('trial');
    CREATE TABLE agent_jobs(owner TEXT, state TEXT);`);
  const user={id:randomUUID()},admin={id:randomUUID()},calls=[];
  const member={action:'skills.status',role:'marketing'};
  const product={admin:u=>u.id===admin.id,entitlement:()=>({agent:true,code:'trial'})};
  const routing={live:true,all:true,allowed:()=>true,capacityKey:secret};
  const capacity=async()=>({native:1,draining:false});
  const runtime={run:async(owner,callback)=>{assert.equal(owner,user.id);return callback()}};
  let tamper=value=>value;
  const transport=async(url,init)=>{
    assert.equal(url,'http://127.0.0.1:24191/native');
    const data=JSON.parse(init.body);
    calls.push(data);
    const result=await queryNative(runtime,data,(_key,j)=>run(j,()=>report(j.role,catalog.map(name=>row(name)))));
    return Response.json(tamper(result));
  };
  const service=engine(db,{product,ai:{select:()=>({})},routing,transport,capacity});
  const request=(d=member,authorized=()=>true)=>service.request(user,d,'skills',authorized);
  const update=async changes=>{
    const plan=(await service.status(admin,true)).plans[0];
    service.change(admin,{...plan,access:{...plan.access,...changes}});
  };
  for(const d of [{...member,action:'skills.update'},{...member,role:'staff'},{...member,workspaceId:admin.id},{...member,enabled:true}])
    await assert.rejects(request(d),e=>e.status===400);
  await update({skills:false});
  await assert.rejects(request(),e=>e.status===403);
  await update({skills:true,marketing:false});
  await assert.rejects(request(),e=>e.status===403);
  await update({marketing:true,inspect:false,preferences:false});
  await assert.rejects(request(member,()=>false),e=>e.status===403);
  db.prepare("INSERT INTO agent_jobs VALUES(?,'running')").run(user.id);
  await assert.rejects(request(),e=>e.status===409);
  db.exec('DELETE FROM agent_jobs');
  assert.equal(calls.length,0);
  assert.deepEqual(await request(),{role:member.role,items:publicIds.map(id=>item(id))});
  assert.deepEqual(calls,[{...member,workspaceId:user.id}]);
  tamper=r=>({...r,workspaceDir:secret,items:r.items.map(x=>({...x,description:secret}))});
  assert.deepEqual(await request(),{role:member.role,items:publicIds.map(id=>item(id))});
  let authorized=true;
  tamper=r=>{authorized=false;return r};
  await assert.rejects(request(member,()=>authorized),e=>e.status===403);
  for(const mutate of [r=>({...r,role:'research'}),r=>({...r,items:[item(secret)]})]){
    tamper=mutate;
    await assert.rejects(request(),e=>e.status===502);
  }
});

test('only native bundled identities can be translated into member-safe skill names',async()=>{
  const rows=[...Object.values(aliases).map(name=>row(name)),
    row('1password',{source:'openclaw-workspace'}),row('control-ui',{source:'openclaw-managed'}),
    row('coding-agent',{skillKey:'custom'}),row('apple-notes',{bundled:false}),
    row('healthcheck',{source:'openclaw-custodian'}),row('github\n'),row('__proto__'),row('constructor')];
  assert.deepEqual(await run(job(),()=>report('platform',rows)),{role:'platform',items:[]});
  const valid=await run(job(),()=>report('platform',Object.keys(aliases).map(name=>row(name))));
  assert.deepEqual(valid.items.map(x=>x.id),Object.values(aliases));
  assert.doesNotMatch(JSON.stringify(valid),/openai|whisper|gemini/i);
  for(const id of Object.keys(aliases))assert.throws(()=>cleanSkills({role:'platform',items:[item(id)]}));
  await assert.rejects(run(job(),()=>report('platform',[row('coding-agent'),row('coding-agent',{source:'user'})])));
});

for(const lang of ['ar','en'])test('complete bundled skill menu supports review-only drafts in '+lang,async t=>{
  const {root,all}=browser(t),drafts=[];
  const tr=(ar,en)=>lang==='ar'?ar:en;
  assert.equal(catalog.length,52);
  assert.equal(new Set(publicIds).size,catalog.length);
  let calls=0;
  panel({root,active:()=>true,access:{skills:true,coding:true},tr,compose:(role,text)=>drafts.push({role,text}),
    request:async(_,data)=>{
      calls++;
      return run(job(data.role),()=>report(data.role,catalog.map(id=>row(id))));
    }});
  const agent=all('select')[0];
  agent.value='coding';agent.onchange();
  await all('button')[0].onclick();
  assert.equal(calls,1);
  assert.equal(all('details').length,catalog.length);
  assert.equal(drafts.length,0);
  const labels=all('strong').slice(1).map(x=>x.textContent);
  assert.equal(labels.length,catalog.length);
  assert.ok(labels.every(s=>s&&typeof s==='string'&&(lang==='ar'?/[ء-ي]/:/[a-z]/i).test(s)));
  assert.doesNotMatch(all().map(n=>n.textContent).join(' '),/openai|whisper|gemini|DO_NOT_LEAK/i);
  for(const control of all('button').slice(1))await control.onclick();
  assert.equal(calls,1);
  assert.equal(drafts.length,catalog.length);
  for(const id of ['1password','coding-agent','control-ui','text-assistance','clawhub','node-connect','xurl','tmux']){
    const draft=drafts[publicIds.indexOf(id)];
    assert.equal(draft.role,'coding');
    assert.match(draft.text,lang==='ar'?/دون استخدام أدوات/:/Do not use tools/);
  }
});
