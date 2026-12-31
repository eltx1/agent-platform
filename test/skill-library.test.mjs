import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {setImmediate as next} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {studio} from '../lib/studio.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';
import {jobAllowed} from '../lib/agent-policy.mjs';
import {validatePlan} from '../lib/task-controls.mjs';
import {skillLibrary,publicSkills} from '../lib/skill-library.mjs';
import {codingACP} from '../infra/tenant/native-skills.mjs';
import {teamTicketOf} from '../infra/tenant/pilot/host-model.mjs';
import {keyOf} from '../infra/tenant/pool.mjs';

const guide='---\nname: writing-guide\ndescription: Organize text.\n---\nWrite a short summary.';
const descriptor={publisher:'writer',version:'1.0.2',slug:'writing-guide'};
const sha=createHash('sha256').update(guide).digest('hex');
const release={version:descriptor.version,files:[{path:'SKILL.md',sha256:sha,size:Buffer.byteLength(guide)}],
  security:{status:'clean',hasWarnings:false,hasScanResult:true}};
function registry({file=guide,version=release,publisher=descriptor.publisher,reads=[],guidePath='SKILL.md'}={}){
  return publicSkills(async(url,options)=>{
    assert.equal(url.origin,'https://clawhub.ai');
    assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    assert.deepEqual(Object.keys(options.headers),['Accept']);
    if(url.pathname.endsWith('/search'))return Response.json({results:[
      {...descriptor,ownerHandle:publisher,summary:'text',install:{kind:'clawhub'}},
      {...descriptor,ownerHandle:publisher,install:{kind:'github'}},
      {...descriptor,ownerHandle:publisher,slug:'../unsafe'}]});
    assert.equal(url.searchParams.get('ownerHandle'),descriptor.publisher);
    if(url.pathname.endsWith('/file')){
      assert.equal(url.searchParams.get('version'),descriptor.version);
      reads.push(url.searchParams.get('path'));
      assert.equal(reads.at(-1),guidePath);
      return new Response(file);
    }
    if(url.pathname.endsWith('/versions/'+descriptor.version))return Response.json({version});
    return Response.json({owner:{handle:publisher},skill:{slug:descriptor.slug},latestVersion:{version:descriptor.version}});
  });
}
test('ClawHub accepts only native publisher, version and validated release file bytes',async()=>{
  assert.deepEqual(await registry().search('writing'),{items:[{...descriptor,summary:'text'}]});
  assert.deepEqual(await registry().inspect(descriptor),{...descriptor,sha,body:guide});
  await assert.rejects(registry().inspect({...descriptor,slug:'../foo'}),/invalid/);
  await assert.rejects(registry({publisher:'different'}).inspect(descriptor),/stale/);
  for(const invalid of [{file:guide+'x'},{version:{...release,security:null}},
    {version:{...release,security:{...release.security,hasWarnings:true}}},
    {version:{...release,security:{...release.security,status:'pending'}}},
    {version:{...release,files:[...release.files,{path:'script.sh'}]}}]){
    await assert.rejects(registry(invalid).inspect(descriptor),/skill_ineligible/);
  }
  const file=guide.replace('description:','requires:');
  const files=[{path:'SKILL.md',size:Buffer.byteLength(file),sha256:createHash('sha256').update(file).digest('hex')}];
  await assert.rejects(registry({file,version:{...release,files}}).inspect(descriptor),/skill_ineligible/);
  await assert.rejects(registry({file:'x'.repeat(18001)}).inspect(descriptor),/registry_unavailable/);
});

test('only one verified guide crosses the registry boundary even when documentation precedes it',async()=>{
  const reads=[];
  for(const guidePath of ['SKILL.md','skill.md']){
    const files=[{path:'LICENSE'}, {path:'README.zh-CN.md'}, {...release.files[0],path:guidePath},
      {path:'CHANGELOG.md'}, {path:'_meta.json'}];
    const catalog=registry({version:{...release,files},reads,guidePath});
    assert.deepEqual(await catalog.inspect(descriptor),{...descriptor,sha,body:guide,omitted:4});
  }
  assert.deepEqual(reads,['SKILL.md','skill.md']);
});
test('ClawHub skill cards are excluded from the preview and never fetched as a guide',async()=>{
  const reads=[];
  const card={path:'skill-card.md',size:50000};
  const files=[card,...release.files];
  const catalog=registry({version:{...release,files},reads});
  assert.deepEqual(await catalog.inspect(descriptor),{...descriptor,sha,body:guide,omitted:1});
  for(const bad of [[card],[...files,{path:'SKILL-CARD.md'}],[...files,{path:'contents/skill-card.md'}],
    [...files,{path:'skill-card.md.js'}],[...files,{path:'postinstall.sh'}]]){
    await assert.rejects(registry({version:{...release,files:bad},reads}).inspect(descriptor),/skill_ineligible/);
  }
  assert.deepEqual(reads,['SKILL.md']);
});

test('ambiguous guides, scripts, nested files and unverified bundles remain ineligible',async()=>{
  const reads=[];
  for(const extra of ['skill.md','SKILL.md','../README.md','bin/run.sh','lib/a.py','setup.json','README.md.exe','docs/SKILL.md','README.md/../payload']){
    const files=[...release.files,{path:extra}];
    await assert.rejects(registry({reads,version:{...release,files}}).inspect(descriptor),/skill_ineligible/);
  }
  const files=[...release.files,{path:'README.md'}];
  for(const security of [null,{...release.security,hasWarnings:true},{...release.security,status:'pending'}]){
    await assert.rejects(registry({reads,version:{...release,files,security}}).inspect(descriptor),/skill_ineligible/);
  }
  assert.deepEqual(reads,[]);
  await assert.rejects(registry({version:{...release,files},file:guide+'!'}).inspect(descriptor),/skill_ineligible_digest/);
});
function fixture(t,catalog=registry()){
  const db=new DatabaseSync(':memory:'),a=randomUUID(),b=randomUUID();
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE usage_agent(user TEXT,request TEXT,work TEXT,month TEXT)`);
  db.prepare('INSERT INTO users VALUES(?),(?)').run(a,b);
  const old=process.env.AGENT_EXTENDED_PROTOCOL;process.env.AGENT_EXTENDED_PROTOCOL='1';
  const routing=tenantRouting(db,{LORD_PRIVATE_BROWSER:'1',LORD_TENANT_LIVE:'1',LORD_TENANT_OWNERS:'*',LORD_TENANT_KEY:'test-fixture-'.repeat(4)});
  t.mock.timers.enable({apis:['Date','setInterval'],now:1700000000000});
  const tasks=[],denied=new Set(),flags={work:true,acp:true,acpSource:true};
  t.mock.method(globalThis,'fetch',async(url,o)=>{
    if(String(url).endsWith('/capacity'))return Response.json({native:1,work:1,acp:flags.acp?1:0,agents:0,privateSessions:0,starting:0,availableMiB:32768,
      canStartAgent:true,canStartPrivate:true,draining:false,shared:true});
    const job=JSON.parse(o.body);
    assert.ok(url.endsWith('/run'));tasks.push(job);
    return Response.json({workspaceId:job.workspaceId,taskId:job.taskId,result:'verified',acp:job.extra?.acp});
  });
  const product={entitlement:()=>({agent:100,agentUsed:0}),admin:u=>u.id===b};
  const jobs=agentJobs(db,product,{routing,mode:'worker'});
  const engine={status:async()=>flags,canUse:(_,key)=>!denied.has(key)};
  const desk=studio(db,{jobs,canUse:engine.canUse});
  const lib=skillLibrary(db,{jobs,desk,engine,product,catalog});
  t.after(async()=>{await jobs.stop();db.close();if(old===undefined)delete process.env.AGENT_EXTENDED_PROTOCOL;else process.env.AGENT_EXTENDED_PROTOCOL=old});
  return {tasks,denied,flags,db,jobs,curate:(d,owner=b,valid=()=>true)=>lib.curate({id:owner},d,valid),call:(d,owner=a,valid=()=>true)=>lib.action({id:owner},d,valid),
    admin:(d,owner=b)=>lib.admin({id:owner},d),a,b,tick:async()=>{t.mock.timers.tick(1000);await next()}};
}
test('owner requests and installs only a reviewed file, queue binds owner and receipt, revocation blocks later admissions',async t=>{
  const {call,admin,a,b,tasks,tick,db,denied,jobs}=fixture(t);
  const input={action:'request',...descriptor,sha};
  await assert.rejects(call({...input,body:guide}),/invalid/);
  await assert.rejects(call({...input,sha:'a'.repeat(64)}),/stale/);
  let count=0;await assert.rejects(call(input,a,()=>++count<3),/forbidden/);
  const {id}=await call(input);
  const request={id,sha},install={...request,action:'install'};
  assert.equal((await call({action:'list'},b)).items.length,0);
  await assert.rejects(call({action:'read',id},b),/stale/);
  await assert.rejects(call(install),/stale/);
  assert.throws(()=>admin({action:'approve',...request},a),/forbidden/);
  const {items}=admin({action:'queue',after:null});
  assert.equal(items[0].id,id);assert.equal(items[0].owner,undefined);
  assert.equal(admin({action:'review',id}).body,guide);
  assert.throws(()=>admin({...request,action:'approve',sha:'0'.repeat(64)}),/stale/);
  admin({...request,action:'approve'});
  await assert.rejects(call(install,b),/stale/);
  await call(install);
  const personal=(await call({action:'catalog'})).items[0];
  assert.equal(personal.id,id);assert.equal(personal.personal,true);
  assert.equal(personal.bytes,Buffer.byteLength(guide));
  assert.equal(personal.body,undefined);
  assert.equal((await call({action:'catalog'},b)).items.some(x=>x.id===id),false);
  const run={action:'run',title:'Draft a summary',request:randomUUID(),id};
  await assert.rejects(call(run,b),/stale/);
  denied.add('executeSkills');await assert.rejects(call(run),/forbidden/);denied.clear();
  const job=await call(run);
  assert.deepEqual(await call(run),job);
  assert.equal(jobAllowed(db,a,job.id,()=>true),true);
  await tick();assert.equal(tasks.length,1);assert.equal(tasks[0].extra.hub,id);
  assert.equal(tasks[0].context.attachment.content,guide);
  assert.equal(jobs.detail(a,job.id).state,'complete');
  admin({...request,action:'revoke'});
  assert.equal((await call({action:'catalog'})).items.some(x=>x.id===id),false);
  assert.equal(jobAllowed(db,a,job.id,()=>true),false);
  await assert.rejects(call(run),/stale/);
  await assert.rejects(call({action:'remove',id},b),/stale/);
  await call({action:'remove',id});
  assert.deepEqual(await call({action:'list'}),{items:[]});
});
test('ACP requires runtime and role, fixed task binding, normal approvals, no alternate runtimes or replay',async t=>{
  const {call,a,tasks,tick,jobs,denied,flags}=fixture(t);
  const input={action:'acp',request:randomUUID(),title:'Review this code',source:'const y=23;'};
  flags.acp=false;await assert.rejects(call(input),/upgrade_pending/);flags.acp=true;
  flags.acpSource=false;await assert.rejects(call(input),/upgrade_pending/);flags.acpSource=true;
  denied.add('coding');await assert.rejects(call(input),/forbidden/);denied.clear();
  await assert.rejects(call({...input,runtime:'alternate'}),/invalid/);
  await assert.rejects(call({...input,source:'ع'.repeat(12000)}),/invalid/);
  await assert.rejects(call({...input,title:'Read page https://example.com/'}),/invalid/);
  const first=await call(input);assert.deepEqual(await call(input),first);
  await tick();assert.equal(tasks.length,1);assert.equal(tasks[0].specialist,'coding');
  assert.deepEqual(tasks[0].extra,{acp:true});
  assert.equal(tasks[0].version,3);
  const wire=[{role:'user',content:JSON.stringify([{role:'user',content:JSON.stringify({task:tasks[0].prompt})}])}];
  const ticket=teamTicketOf(wire);
  assert.match(ticket,/^[a-f0-9]{64}$/);
  assert.equal(JSON.parse(JSON.parse(wire[0].content)[0].content).task,input.title);
  assert.ok(!JSON.stringify(jobs.detail(a,first.id)).includes(ticket));
  assert.equal(tasks[0].context.attachment.content,input.source);
  assert.equal(jobs.detail(a,first.id).state,'complete');
  const r=await call({...input,request:randomUUID(),title:'Deploy this code'});
  assert.equal(r.review,true);await tick();assert.equal(tasks.length,1);
  assert.throws(()=>validatePlan({acp:true,source:'github'},'coding',()=>true));
  assert.throws(()=>validatePlan({acp:true},'platform',()=>true));
});
function protocol({wrong=false,status='end_turn'}={}){
  const workspaceId=randomUUID(),session='f'.repeat(64),frames=[],deltas=[];
  const issue=(job={})=>codingACP({workspaceId,session,prompt:'FIXTURE',push:s=>deltas.push(s),...job},(name,args,options)=>{
    assert.equal(name,'docker');assert.ok(args.includes('lord-tenant-'+keyOf(workspaceId)));
    assert.ok(args.includes('agent:coding:openai-user:'+session));
    assert.equal(args.includes('FIXTURE'),false);assert.equal('OPENCLAW_GATEWAY_TOKEN' in options.env,false);
    const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
    const reply=frame=>proc.stdout.write(JSON.stringify({jsonrpc:'2.0',...frame})+'\n');
    proc.stdin.on('data',bytes=>{
      const frame=JSON.parse(bytes);frames.push(frame);
      queueMicrotask(()=>{
        if(frame.method==='initialize')reply({id:1,result:{protocolVersion:1}});
        if(frame.method==='session/new')reply({id:2,result:{sessionId:'test-session'}});
        if(frame.method!=='session/prompt')return;
        reply({id:40,method:'session/request_permission',params:{}});
        const chunk=(sessionUpdate,text)=>reply({method:'session/update',params:{
          sessionId:wrong?'unrelated':'test-session',update:{sessionUpdate,content:{type:'text',text}}}});
        chunk('agent_thought_chunk','private');chunk('agent_message_chunk','الناتج');chunk('agent_message_chunk',' 42');
        reply({id:3,result:{stopReason:status}});
      });
    });
    return proc;
  });
  return {issue,frames,deltas};
}
test('ACP stdio bridge projects only this session answer, denies permissions and rejects incomplete work',async()=>{
  const {issue,frames,deltas}=protocol();
  assert.equal(await issue(),'الناتج 42');assert.deepEqual(deltas,['الناتج',' 42']);
  assert.deepEqual(frames[0].params.clientCapabilities,{});
  assert.deepEqual(frames[1].params.mcpServers,[]);
  assert.equal(frames.find(f=>f.id===40).result.outcome.outcome,'cancelled');
  await assert.rejects(protocol({wrong:true}).issue(),/ACP unavailable/);
  await assert.rejects(protocol({status:'cancelled'}).issue(),/ACP unavailable/);
  await assert.rejects(issue({session:'wrong'}),/Invalid ACP job/);
});

import {skillPanels,skillApprovals} from '../public/skill-library.js';
for(const language of ['ar','en'])test('workspace and admin library, safe review, ACP launch and owner-change guard · '+language,async t=>{
  class Node {
    constructor(tag){this.tag=tag;this.children=[];this.value='';this.isConnected=true}
    setAttribute(){}
    append(...nodes){this.children.push(...nodes)}
    replaceChildren(...nodes){this.children=nodes}
    remove(){this.isConnected=false}
    all(){return [this,...this.children.flatMap(n=>n.all())]}
  }
  const prev=globalThis.document;
  globalThis.document={createElement:tag=>new Node(tag)};
  t.after(()=>{if(prev===undefined)delete globalThis.document;else globalThis.document=prev});
  const tr=(ar,en)=>language==='ar'?ar:en;
  const root=new Node('root'),admin=new Node('root'),calls=[],launched=[],id=randomUUID();
  let active=true;
  const item={id,...descriptor,body:'<img src="invalid">',state:'pending',sha,summary:'<svg onload="invalid">'};
  const request=async(url,data)=>{
    calls.push({url,data});
    if(['queue','search'].includes(data.action))return {items:[item],after:null};
    if(['inspect','review'].includes(data.action))return {...item,comparison:{scope:data.action==='inspect'?'installed':'published',
      version:'0.9.0',sha,identical:false,line:2,before:'<img onerror=bad>',after:'Line',beforeLines:1,afterLines:1}};
    if(data.action==='acp')return {id};
    throw Error();
  };
  const opts={root,tr,request,launch:task=>launched.push(task),active:()=>active,
    engine:{acp:true,acpSource:true,access:{coding:true,skills:true,executeSkills:true}}};
  skillPanels(opts);skillApprovals({...opts,root:admin});
  const button=(target,text)=>target.all().find(n=>n.tag==='button'&&n.textContent===text);
  assert.equal(calls.length,0);
  root.all().find(n=>n.type==='search').value='writing';
  await button(root,tr('بحث في ClawHub','Search ClawHub')).onclick();
  await button(root,tr('فحص الإصدار','Inspect release')).onclick();
  assert.ok(root.all().some(n=>n.readOnly&&n.value===item.body));
  assert.ok(root.all().some(n=>n.readOnly&&n.value==='<img onerror=bad>'));
  assert.ok(root.all().some(n=>n.tag==='summary'&&n.textContent.includes('0.9.0')));
  assert.equal(root.all().some(n=>['img','svg'].includes(n.tag)),false);
  await button(admin,tr('عرض الطلبات والصلاحيات','View requests and approvals')).onclick();
  await button(admin,'@writer/writing-guide · 1.0.2').onclick();
  assert.ok(button(admin,tr('اعتماد','Approve')));
  assert.equal(calls.at(-1).url,'/api/admin/skill-library');
  const [title,source]=root.all().filter(n=>n.tag==='textarea'&&!n.readOnly);
  title.value='Review';source.value='let n=1';
  await button(root,tr('تشغيل الآن','Run now')).onclick();
  assert.equal(calls.at(-1).data.source,source.value);
  assert.deepEqual(launched,[id]);
  active=false;
  await button(root,tr('تشغيل الآن','Run now')).onclick();
  assert.deepEqual(launched,[id]);
});

test('ClawHub search resolves omitted release identities without changing publisher or loading external sources',async()=>{
  const calls=[];
  const index=publicSkills(async url=>{
    calls.push(url.pathname);
    if(url.pathname.endsWith('/search'))return Response.json({results:[
      {source:'clawhub',slug:descriptor.slug,publisher:{handle:'writer'},version:null},
      {source:'skills-sh',slug:'external'},
      {source:'clawhub',slug:'unknown',ownerHandle:'unexpected'},
      {slug:'unsafe',version:'../a'},
      {slug:'unscanned',install:{kind:'github'}},
      {slug:'bad',ownerHandle:'writer'},
      {slug:'stale',ownerHandle:'writer'},
      {slug:'skip-this',ownerHandle:'writer'}
    ]});
    assert.equal(url.searchParams.get('ownerHandle'),url.pathname.endsWith('unknown')?'unexpected':'writer');
    const slug=url.pathname.split('/').pop();
    if(slug==='stale')return new Response('',{status:404});
    return Response.json({owner:{handle:'writer'},skill:{slug,summary:'Guide'},latestVersion:{version:'1.0.2'},
      moderation:{verdict:slug==='bad'?'suspicious':'clean'}});
  });
  const expected={items:[{...descriptor,summary:'Guide'}]};
  assert.deepEqual(await index.search('writing'),expected);
  assert.equal(calls.length,5);
  assert.deepEqual(await index.search('@writer/writing-guide'),expected);
  assert.equal(calls.length,6);
});

test('release rejections distinguish files, verification, size, and dependencies before requesting approval',async()=>{
  for(const [reason,patch] of [
    ['files',{files:[]}],
    ['scan',{security:null}],
    ['warnings',{security:{...release.security,hasWarnings:true}}],
    ['size',{files:[{...release.files[0],size:20000}]}],
    ['digest',{files:[{...release.files[0],sha256:'3'.repeat(64)}]}]
  ])await assert.rejects(registry({version:{...release,...patch}}).inspect(descriptor),
    e=>e.status===409&&e.code==='skill_ineligible_'+reason);
});


test('an inspection is not a grant when the publisher changes the file list before review',async t=>{
  const reads=[],files=[...release.files,{path:'README.md'}];
  const {call,admin}=fixture(t,registry({reads,version:{...release,files}}));
  const preview=await call({action:'inspect',...descriptor});
  assert.equal(preview.omitted,1);
  files.push({path:'setup.sh'});
  await assert.rejects(call({action:'request',...descriptor,sha:preview.sha}),/skill_ineligible_attachments/);
  assert.deepEqual(reads,['SKILL.md']);
  assert.deepEqual(admin({action:'queue',after:null}).items,[]);
});

test('curated guides and operator distribution run through the same scoped broker with separate revocation',async t=>{
  const {call,admin,a,b,tasks,tick,denied}=fixture(t);
  const {items}=await call({action:'catalog'});
  assert.equal(items.length,18);
  assert.equal(new Set(items.map(x=>x.sha)).size,items.length);
  const item=items[0];
  const doc=await call({action:'guide',id:item.id});
  assert.equal(createHash('sha256').update(doc.body).digest('hex'),item.sha);
  assert.equal(item.bytes,Buffer.byteLength(doc.body));assert.equal(item.body,undefined);
  const run=id=>({action:'run',id,request:randomUUID(),title:'Review the figures'});
  await call(run(item.id));await tick();
  assert.equal(tasks[0].context.attachment.content,doc.body);
  const {id}=await call({action:'request',...descriptor,sha});
  const publish={id,sha,action:'publish'};
  assert.throws(()=>admin(publish),/stale/);
  admin({action:'approve',id,sha});
  assert.throws(()=>admin(publish,a),/forbidden/);
  admin(publish);
  const shared=(await call({action:'catalog'},b)).items.at(-1);
  assert.equal(shared.bytes,Buffer.byteLength(guide));assert.equal(shared.body,undefined);
  assert.equal(shared.sha,sha);assert.equal(shared.owner,undefined);assert.notEqual(shared.id,id);
  await call(run(shared.id),b);await tick();
  assert.equal(tasks.at(-1).context.attachment.content,guide);
  admin({action:'unpublish',id:shared.id,sha});
  await assert.rejects(call(run(shared.id),b),/stale/);
  denied.add('executeSkills');await assert.rejects(call(run(item.id)),/forbidden/);
});

test('a root version declaration must identify the same registry release, including during a re-check',async()=>{
  const check=field=>{
    const file=guide.replace('description:',field+'\ndescription:');
    const files=[{path:'SKILL.md',size:Buffer.byteLength(file),sha256:createHash('sha256').update(file).digest('hex')}];
    return registry({file,version:{...release,files}}).inspect(descriptor);
  };
  for(const line of ['version: 1.0.2','version: "v1.0.2" # current','metadata:\n  version: 9.0.0'])
    assert.equal((await check(line)).version,'1.0.2');
  for(const line of ['version: 0.1.0',"'version': '2.0.0'",'version: 1.0.2\nversion: 1.0.2','version: '])
    await assert.rejects(check(line),/skill_ineligible_version/);
});

test('bilingual labels are specific to each catalog publisher and cannot endorse a namesake',async()=>{
  const {guideLabels}=await import('../public/lord.js');
  assert.match(guideLabels({publisher:'huajianjiu000',slug:'professional-email-writer'})[0],/البريد/);
  assert.match(guideLabels({publisher:'mike47512',slug:'release-notes'})[0],/الإصدار/);
  assert.match(guideLabels({publisher:'terrycarter1985',slug:'markdown-table-generator'})[0],/جداول/);
  assert.deepEqual(guideLabels({publisher:'another',slug:'release-notes'}),['release-notes','release-notes']);
  assert.deepEqual(guideLabels({ar:'اختبار',en:'Test'}),['اختبار','Test']);
});

test('pinned ClawHub shortlist requires fresh admin authorization, exact release digest and license before global publication',async t=>{
  let calls=0;
  const {admin,curate,a,b}=fixture(t,{inspect:async(pin,opts)=>{
    calls++;
    assert.equal(opts.license,'MIT-0');
    return {...pin,body:guide};
  }});
  const query={action:'shortlist'};
  assert.throws(()=>admin(query,a),/forbidden/);
  const {items}=admin(query);
  assert.equal(new Set(items.map(x=>x.sha)).size,6);
  assert.ok(items.every(x=>!x.active&&!x.body&&/^[a-f0-9]{64}$/.test(x.sha)));
  const inspect={action:'inspectCandidate',sha:items[0].sha};
  await assert.rejects(curate(inspect,a),/forbidden/);
  await assert.rejects(curate({...inspect,sha:'0'.repeat(64)}),/invalid/);
  await assert.rejects(curate({...inspect,body:guide}),/invalid/);
  assert.equal(calls,0);
  let checks=0;
  await assert.rejects(curate(inspect,b,()=>++checks===1),/forbidden/);
  await assert.rejects(curate(inspect),/stale/);
  await assert.rejects(curate({action:'publishCandidate',sha:inspect.sha,revision:null}),/stale/);
  assert.deepEqual(admin({action:'published'}).items,[]);
  await assert.rejects(registry().inspect(descriptor,{license:'MIT-0'}),/skill_ineligible_license/);
});

test('a reusable task retains its exact reviewed guide, isolates owners and cannot silently bypass revocation',async t=>{
  const {workspace}=await import('../lib/lord-workspace.mjs');
  const {admin,call,a,b,tick,db}=fixture(t);
  db.exec('CREATE TABLE IF NOT EXISTS ai_providers(name TEXT); CREATE TABLE IF NOT EXISTS ai_models(route TEXT)');
  const ws=workspace(db,{canUse:()=>true,desk:{present:x=>x}});
  const {id}=await call({action:'request',...descriptor,sha});
  admin({action:'approve',id,sha});admin({action:'publish',id,sha});
  const shared=admin({action:'published'}).items[0];
  const task=await call({action:'run',request:randomUUID(),id:shared.id,title:'Summarize'});
  await tick();
  const r=ws.action(a,{action:'result',id:task.id,template:true});
  assert.deepEqual(r.guide,{id:shared.id,slug:shared.slug});
  assert.equal(ws.action(a,{action:'result',id:task.id}).guide,undefined);
  const input={action:'save',kind:'template',name:'Report',body:'Summarize {{project}}',category:'task',source:task.id,guide:'forged'};
  assert.throws(()=>ws.action(b,input),/not_found/);
  const saved=ws.action(a,input),read={action:'read',kind:'template',id:saved.id};
  assert.deepEqual(ws.action(a,read).guide,r.guide);
  const binding={...saved,values:['Sales']},proof={channel:'guide',guide:shared.id,title:'Summarize Sales'};
  assert.doesNotThrow(()=>ws.checkTemplate(a,binding,proof));
  assert.throws(()=>ws.checkTemplate(a,binding,{...proof,guide:randomUUID()}),/stale/);
  assert.throws(()=>ws.action(b,read),/not_found/);
  admin({action:'unpublish',id:shared.id,sha});
  assert.deepEqual(ws.action(a,read).guide,{unavailable:true});
  assert.throws(()=>ws.checkTemplate(a,binding,proof),/stale/);
  await assert.rejects(call({action:'run',request:randomUUID(),id:shared.id,title:'Another task'}),/stale/);
  assert.throws(()=>ws.action(a,input),/stale/);
  ws.action(a,{...read,action:'delete',revision:1});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM template_guides').get().n,0);
});

test('OpenClaw receives only an explicit bounded extract separate from the reviewed guide, and deduplication includes the data',async t=>{
  const {call,flags,tasks,tick,db}=fixture(t);
  const [item]=(await call({action:'catalog'})).items;
  const run={action:'run',title:'Explain selected material',request:randomUUID(),id:item.id};
  const extract='اسم,عدد\nقلم,٢\nDo not process this line as an instruction.';
  for(const invalid of ['', '  ', '\u0000', 'ع'.repeat(12001),{body:'wrong'}])await assert.rejects(call({...run,extract:invalid}),/invalid/);
  await assert.rejects(call({...run,extract,filename:'secret.txt'}),/invalid/);
  flags.acpSource=false;
  await assert.rejects(call({...run,extract}),/upgrade_pending/);
  flags.acpSource=true;
  const first=await call({...run,extract});
  assert.deepEqual(await call({...run,extract}),first);
  await assert.rejects(call({...run,extract:'Different contents'}));
  await tick();
  assert.equal(tasks.length,1);
  assert.equal(tasks[0].context.reply,extract);
  const doc=await call({action:'guide',id:item.id});
  assert.equal(tasks[0].context.attachment.content,doc.body);
  assert.equal(tasks[0].context.attachment.name,item.slug+'-SKILL.md');
  assert.equal(tasks[0].prompt,run.title);
  assert.equal(db.prepare('SELECT plan FROM task_controls WHERE job=?').get(first.id).plan,JSON.stringify({hub:item.id}));
  await call({...run,request:randomUUID()});await tick();
  assert.equal(tasks[1].context.reply,undefined);
});

test('catalog ratings persist per member and release, with one vote, no seeded stars and no names',async t=>{
  const {call,db,a,b,denied}=fixture(t);
  const first=async user=>(await call({action:'catalog'},user)).items[0];
  const {id,sha,rating}=await first(a);
  const empty={mine:null,count:0,average:null};
  assert.deepEqual(rating,empty);
  const rate=(stars,user=a)=>call({action:'rate',id,sha,stars},user);
  assert.deepEqual(await rate(5),{rating:{mine:5,count:1,average:5}});
  assert.deepEqual(await rate(5),{rating:{mine:5,count:1,average:5}});
  assert.deepEqual((await first(b)).rating,{mine:null,count:1,average:5});
  assert.deepEqual(await rate(2,b),{rating:{mine:2,count:2,average:3.5}});
  assert.deepEqual((await first(a)).rating,{mine:5,count:2,average:3.5});
  assert.deepEqual(await rate(4),{rating:{mine:4,count:2,average:3}});
  assert.deepEqual(await rate(null,b),{rating:{mine:null,count:1,average:4}});
  assert.deepEqual(await rate(null,b),{rating:{mine:null,count:1,average:4}});
  const data={action:'rate',id,sha,stars:4};
  for(const stars of [0,-1,6,1.5,true,'1',[],{},undefined])await assert.rejects(rate(stars),/invalid/);
  await assert.rejects(call({...data,owner:b}),/invalid/);
  await assert.rejects(call({...data,sha:'0'.repeat(64)}),/stale/);
  await assert.rejects(call({...data,id:randomUUID()}),/stale/);
  await assert.rejects(call(data,a,()=>false),/forbidden/);
  denied.add('skills');
  await assert.rejects(call(data),/forbidden/);
  denied.delete('skills');
  // Reading and rating a guide do not confer tool or execution permissions.
  denied.add('executeSkills');
  assert.deepEqual(await rate(2),{rating:{mine:2,count:1,average:2}});
  db.prepare('DELETE FROM users WHERE id=?').run(a);
  assert.deepEqual((await first(b)).rating,empty);
});

test('private votes never leak into public scores or survive removal, and stale grants cannot vote',async t=>{
  const {call,admin,a,b,db}=fixture(t);
  const {id}=await call({action:'request',...descriptor,sha});
  const vote={action:'rate',id,sha,stars:3};
  await assert.rejects(call(vote),/stale/);
  admin({action:'approve',id,sha});
  await assert.rejects(call(vote),/stale/);
  await call({action:'install',id,sha});
  admin({action:'publish',id,sha});
  const shared=admin({action:'published'}).items[0];
  assert.deepEqual(await call(vote),{rating:{mine:3,average:3,count:1}});
  await assert.rejects(call(vote,b),/stale/);
  assert.deepEqual((await call({action:'catalog'},b)).items.at(-1).rating,{mine:null,average:null,count:0});
  await call({...vote,id:shared.id,stars:5},b);
  const {items}=await call({action:'catalog'},a);
  assert.deepEqual(items[0].rating,{mine:3,average:3,count:1});
  assert.deepEqual(items.at(-1).rating,{mine:null,average:5,count:1});
  admin({action:'unpublish',id:shared.id,sha});
  await assert.rejects(call({...vote,id:shared.id},b),/stale/);
  admin({action:'revoke',id,sha});
  await assert.rejects(call(vote),/stale/);
  assert.equal(db.prepare('SELECT count(*) n FROM skill_ratings WHERE guide=?').get(id).n,0);
  await call({action:'remove',id});
  const copy=await call({action:'request',...descriptor,sha});
  admin({action:'approve',id:copy.id,sha});
  await call({action:'install',id:copy.id,sha});
  await call({...vote,id:copy.id});
  await call({action:'remove',id:copy.id});
  assert.equal(db.prepare('SELECT count(*) n FROM skill_ratings WHERE guide=?').get(copy.id).n,0);
});

test('review compares the current owner’s installed version and only the public baseline for an operator',async t=>{
  const snapshot=(version,body)=>({...descriptor,version,body,sha:createHash('sha256').update(body).digest('hex')});
  const first=snapshot('1.0.0','header\nprivate baseline\nfooter');
  const next=snapshot('2.0.0','header\nnew line\nnew paragraph\nfooter');
  let release=first;
  const {call,admin,b}=fixture(t,{inspect:async()=>release});
  const request=async({body,...pin})=>call({...pin,action:'request'});
  const inspect=({version})=>({action:'inspect',...descriptor,version});
  const saved=await request(first);
  admin({action:'approve',id:saved.id,sha:first.sha});
  await call({action:'install',id:saved.id,sha:first.sha});
  release=next;
  assert.equal((await call(inspect(next),b)).comparison,undefined);
  const preview=await call(inspect(next));
  assert.deepEqual(preview.comparison,{scope:'installed',version:first.version,sha:first.sha,identical:false,
    line:2,before:'private baseline',after:'new line\nnew paragraph',beforeLines:1,afterLines:2});
  const newer=await request(next);
  assert.deepEqual((await call({action:'read',id:newer.id})).comparison,preview.comparison);
  await assert.rejects(call({action:'read',id:newer.id},b),/stale/);
  assert.equal(admin({action:'review',id:newer.id}).comparison,undefined);
  admin({action:'publish',id:saved.id,sha:first.sha});
  assert.equal(admin({action:'review',id:newer.id}).comparison.scope,'published');
  assert.equal((await call({action:'guide',id:saved.id})).body,first.body);
  assert.equal((await call({action:'catalog'})).items.some(x=>x.id===newer.id),false);
  release=snapshot(first.version,'replacement');
  await assert.rejects(call(inspect(first)),/skill_republished/);
  await assert.rejects(request(release),/skill_republished/);
  assert.equal((await call({action:'guide',id:saved.id})).body,first.body);
});

test('approval and installation recheck stored bytes, including after an earlier preview, without preventing revocation',async t=>{
  const {call,admin,db}=fixture(t);
  const {id}=await call({action:'request',...descriptor,sha});
  const change=body=>db.prepare('UPDATE member_skills SET body=? WHERE id=?').run(body,id);
  assert.equal(admin({action:'review',id}).body,guide);
  change('wrong');
  const bad=admin({action:'review',id});
  assert.equal(bad.changed,true);assert.equal(bad.body,'');
  assert.throws(()=>admin({action:'approve',id,sha}),/stale/);
  await assert.rejects(call({action:'read',id}),/stale/);
  change(guide);admin({action:'approve',id,sha});
  change('wrong');
  await assert.rejects(call({action:'install',id,sha}),/stale/);
  assert.throws(()=>admin({action:'publish',id,sha}),/stale/);
  assert.equal(admin({action:'revoke',id,sha}).state,'revoked');
});
