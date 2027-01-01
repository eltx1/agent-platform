import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {setImmediate as turn} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {studio} from '../lib/studio.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';
import {workTools} from '../lib/work-tools.mjs';
import {workSources} from '../lib/work-sources.mjs';
import {rankMemory,research,sources} from '../lib/work-research.mjs';
import {validatePlan} from '../lib/task-controls.mjs';
import {runRegistry,collaborate,workOperation} from '../infra/tenant/native-work.mjs';
import {skills} from '../infra/tenant/native-skills.mjs';

function fixture(t,accounts={action:async()=>({name:'notes.txt',content:'selected only'})}){
  const db=new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE usage_agent(user TEXT,request TEXT,work TEXT,month TEXT)`);
  const a=randomUUID(),b=randomUUID();
  db.prepare('INSERT INTO users VALUES(?),(?)').run(a,b);
  const old=process.env.AGENT_EXTENDED_PROTOCOL;
  process.env.AGENT_EXTENDED_PROTOCOL='1';
  const routing=tenantRouting(db,{LORD_PRIVATE_BROWSER:'1',LORD_TENANT_LIVE:'1',LORD_TENANT_OWNERS:'*',LORD_TENANT_KEY:'test-fixture-'.repeat(4)});
  t.mock.timers.enable({apis:['Date','setInterval'],now:1700000000000});
  const tasks=[],denied=new Set();
  let hold=true,resolve;
  t.mock.method(globalThis,'fetch',async(url,o)=>{
    if(String(url).endsWith('/capacity'))return Response.json({native:1,work:1,agents:0,privateSessions:0,starting:0,availableMiB:32768,
      canStartAgent:true,canStartPrivate:true,draining:false,shared:true});
    const job=JSON.parse(o.body);
    if(String(url).endsWith('/stop')){
      assert.equal(job.taskId,tasks[0].taskId);
      resolve({paused:true});
      return Response.json({stopped:true});
    }
    assert.ok(url.endsWith('/run'));tasks.push(job);
    const out=hold?await new Promise(r=>resolve=r):{result:'verified'};
    return Response.json({workspaceId:job.workspaceId,taskId:job.taskId,...out});
  });
  const jobs=agentJobs(db,{entitlement:()=>({agent:100,agentUsed:0})},{routing,mode:'worker'});
  const engine={status:async()=>({work:true}),canUse:(_,k)=>!denied.has(k)};
  const desk=studio(db,{jobs,canUse:engine.canUse});
  const tools=workTools(db,{jobs,desk,engine,accounts});
  const run=(d,o=a,s='origin')=>tools.action({id:o},s,d,()=>true);
  const receipts=()=>db.prepare('SELECT count(*) AS n FROM usage_agent').get().n;
  const tick=async()=>{t.mock.timers.tick(1000);await turn()};
  t.after(async()=>{resolve?.({paused:true});await jobs.stop();db.close();
    if(old===undefined)delete process.env.AGENT_EXTENDED_PROTOCOL;else process.env.AGENT_EXTENDED_PROTOCOL=old});
  return {desk,jobs,db,a,b,run,receipts,tasks,tick,denied,release:()=>hold=false};
}
test('a confirmed stop is owner and attempt bound, resume spends no second credit',async t=>{
  const f=fixture(t),{jobs,a,b}=f;
  const {id}=jobs.draft(a,'Please analyze',null,{run:true,requestId:'first'});
  await f.tick();
  const {attempt}=jobs.detail(a,id).control;
  const req={id,attempt,action:'stop'};
  await assert.rejects(jobs.control(b,req),/not_found/);
  await assert.rejects(jobs.control(a,{...req,attempt:attempt-1}),/conflict/);
  await jobs.control(a,req);await turn();
  assert.equal(jobs.detail(a,id).state,'paused');
  const resume={...req,action:'resume'};
  await assert.rejects(jobs.control(a,resume),/review_required/);
  await jobs.control(a,{...resume,reviewed:true});
  await assert.rejects(jobs.control(a,{...resume,reviewed:true}),/conflict/);
  f.release();await f.tick();
  assert.equal(jobs.detail(a,id).state,'complete');
  assert.equal(f.tasks[1].taskId,id);assert.equal(f.tasks[1].extra.resume,true);
  assert.equal(f.receipts(),1);
});
test('redirect waits for stop and carries the new direction into the same job',async t=>{
  const f=fixture(t),{jobs,a}=f;
  const {id}=jobs.draft(a,'First brief',null,{run:true,requestId:'redirect'});
  await f.tick();
  await jobs.control(a,{id,action:'steer',direction:'Change audience',attempt:jobs.detail(a,id).control.attempt});
  await turn();assert.equal(jobs.detail(a,id).state,'queued');
  f.release();await f.tick();
  assert.equal(f.tasks[1].extra.direction,'Change audience');
  assert.equal(f.receipts(),1);
});
test('a late abort cannot escape its execution lock or stop another account',async()=>{
  const r=runRegistry(),abort=Promise.withResolvers(),done=Promise.withResolvers();
  const result=r.during('a','one',3,()=>abort.promise,()=>done.promise);
  assert.equal(await r.stop('b','one',3),false);
  const stopped=r.stop('a','one',3);
  done.resolve('in flight');await turn();
  await assert.rejects(r.during('a','two',5,()=>true,()=>1),/Busy/);
  abort.resolve(true);assert.equal(await stopped,true);assert.deepEqual(await result,{paused:true});
  assert.equal(await r.stop('a','one',3),false);
});
test('gateway stop is scoped to an OpenAI user session and requires positive acknowledgement',async()=>{
  const session='a'.repeat(64),job={role:'coding',action:'run.stop',session};
  const r=await workOperation(job,async(method,params)=>{
    assert.equal(method,'sessions.abort');assert.equal(params.key,'agent:coding:openai-user:'+session);
    return {ok:true,status:'no-active-run'};
  });
  assert.equal(r.stopped,false);
});
test('a stopped team resumes from completed role outputs and synthesizes once',async()=>{
  const calls=[];
  const task={roles:['coding','data'],lead:'research',session:r=>r||'main',messages:[],
    turn:async r=>{calls.push(r);return calls.length===2?{paused:true}:{result:'from '+r}}};
  const first=await collaborate(task);
  assert.deepEqual(first.checkpoint,[{role:'coding',text:'from coding'}]);
  assert.deepEqual(await collaborate({...task,checkpoint:first.checkpoint}),{result:'from research'});
  assert.deepEqual(calls,['coding','data','data','research']);
});
test('team permissions, replay and skill allowlist apply before queuing',async t=>{
  const f=fixture(t);
  const input={action:'run',role:'coding',team:['research','data'],request:randomUUID(),title:'Review conversions'};
  f.denied.add('research');await assert.rejects(f.run(input),/forbidden/);
  f.denied.clear();const task=await f.run(input);
  assert.equal((await f.run(input)).id,task.id);
  await assert.rejects(f.run({...input,skill:'tmux'}),/invalid/);
  assert.throws(()=>validatePlan({team:['data','data']},'coding',()=>true));
  f.release();await f.tick();
  assert.equal(f.tasks[0].version,3);assert.deepEqual(f.tasks[0].extra.team,input.team);assert.equal(f.receipts(),1);
});
test('skill files must be eligible bundled entries from the active agent',async()=>{
  const skill='diagram-maker',role='platform',workspaceId=randomUUID(),filePath='/skills/diagram-maker/SKILL.md';
  const entry={name:skill,skillKey:skill,source:'openclaw-bundled',bundled:true,modelVisible:true,eligible:true,
    disabled:false,blockedByAllowlist:false,blockedByAgentFilter:false,filePath,missing:{bins:[],anyBins:[],env:[],config:[],os:[]}};
  const job={action:'run.guide',role,skill,workspaceId};
  const rpc=async method=>method==='skills.status'?{skills:[entry],agentId:role,workspaceDir:'/home/node/.openclaw/workspace'}:
    {name:skill,path:filePath,content:'Approved guide'};
  assert.deepEqual(await workOperation(job,rpc,skills),{guide:'Approved guide'});
  entry.source='workspace';await assert.rejects(workOperation(job,rpc,skills));
});
test('project memory normalizes Arabic, never searches a different owner or deleted project',async t=>{
  const f=fixture(t);
  const {id}=f.desk.write(f.a,{action:'project',name:'Test',memory:'أَرباح الشركة\nمراجعة الربع'});
  const input={action:'memory',project:id,query:'ارباح الشركه'};
  assert.deepEqual((await f.run(input)).matches,['أَرباح الشركة']);
  await assert.rejects(f.run(input,f.b),/not_found/);
  f.desk.write(f.a,{action:'forget',id,updated:f.desk.list(f.a).projects[0].updated});
  await assert.rejects(f.run(input),/not_found/);
  assert.deepEqual(rankMemory('x',''),[]);
});
test('agent memory never sends old index snippets or arbitrary file content to the caller',async()=>{
  const role='research',note='Current';
  const out=await workOperation({role,action:'memory.search',query:'old'},async()=>({agentId:role,
    results:[{score:1,path:'MEMORY.md',snippet:'old secret'},{score:1,path:'private',snippet:note}]}),null,async()=>({role,note}));
  assert.deepEqual(out,{role,note,related:false});
});
test('preview is owner/session bound and becomes only a selected context attachment',async t=>{
  const f=fixture(t);
  const {ticket}=await f.run({action:'read',provider:'gmail'});
  const input={ticket,role:'platform',title:'Summarize',action:'run',request:randomUUID()};
  await assert.rejects(f.run(input,f.b),/stale/);
  await assert.rejects(f.run(input,f.a,'other'),/stale/);
  f.release();await f.run(input);await f.tick();
  assert.equal(f.tasks[0].context.attachment.content,'selected only');
  assert.equal(f.tasks[0].extra.source,'gmail');
});
test('search filters origins, never follows results, preserves evidence despite one provider failure',async()=>{
  const rows=['https://a.org/main','https://a.org/main#top','https://b.org/item','http://bad.org','https://x:y@bad.org','https://a.org.evil.test'].map(url=>({url,text:'<b>text</b>',title:'Title'}));
  assert.equal(sources(rows).length,2);
  const r=await research({query:'topic',domains:'a.org, b.org'},async()=>rows,{key:'fake',allowMetered:()=>true,transport:async()=>{throw Error()}});
  assert.deepEqual(r.failed,['brave']);
  assert.equal(r.items.length,2);assert.equal(r.items[0].text,'text');
});
test('research excerpts come only from the selected source snapshot for the task owner',t=>{
  const {a,b,jobs,db}=fixture(t);
  const source={title:'Report',url:'https://one.org/study',checked:'2026-12-20'};
  const plan={source:'research',sources:[source]};
  const file={name:'sources.json',content:JSON.stringify([{...source,text:'Selected excerpt',index:1}])};
  const {id}=jobs.draft(a,'Read report',null,{requestId:'review-evidence',plan,file});
  assert.equal(jobs.detail(a,id).control.sources[0].excerpt,'Selected excerpt');
  assert.throws(()=>jobs.detail(b,id),/not_found/);
  const revise=db.prepare('UPDATE agent_options SET context=? WHERE job=?');
  for(const content of ['invalid',JSON.stringify([{...source,index:1,url:'https://two.org',text:'Other material'}])]){
    revise.run(JSON.stringify({attachment:{name:'sources.json',content}}),id);
    assert.deepEqual(jobs.detail(a,id).control.sources,[source]);
  }
  const ordinary=jobs.draft(a,'Ordinary file',null,{requestId:'plain-file',file});
  assert.ok(!JSON.stringify(jobs.detail(a,ordinary.id)).includes('Selected excerpt'));
});
test('Crossref fallback identifies different real publication hosts without fetching deposited links',async()=>{
  const requested=[];
  const fixtures=[
    ['https://university.edu/research/one','https://doi.org/10.0000/one'],
    ['https://library.gov/research/two','https://doi.org/10.0000/two'],
    ['https://private:password@unsafe.org/item','https://doi.org/10.0000/three'],
  ];
  const r=await research({query:'Research preservation'},async()=>[],{key:'',transport:async url=>{
    const endpoint=new URL(url);requested.push(endpoint.hostname);
    if(endpoint.hostname!=='api.crossref.org')throw Error();
    assert.ok(endpoint.searchParams.get('select').split(',').includes('resource'));
    return Response.json({message:{items:fixtures.map(([primary,URL],i)=>({URL,title:['Study '+i],
      publisher:'Independent publication '+i,resource:{primary:{URL:primary}}}))}});
  }});
  assert.equal(r.limited,true);
  assert.deepEqual(r.items.map(x=>x.url),[fixtures[0][0],fixtures[1][0],fixtures[2][1]]);
  assert.deepEqual(requested.sort(),['api.crossref.org','en.wikipedia.org']);
});
for(const p of ['gmail','drive','github'])test(p+' OAuth requires a single-use state and original session, with encrypted credentials',async t=>{
  const f=fixture(t);
  const env={LORD_GOOGLE_ID:'a',LORD_GOOGLE_SECRET:'b',LORD_GITHUB_APP_ID:'c',LORD_GITHUB_APP_SECRET:'d',LORD_CONNECTION_KEY:'x'.repeat(40)};
  let status=0;
  const service=workSources(f.db,{origin:'https://lordai.net',env,transport:async(url,{headers})=>{
    if(url.endsWith('token'))return Response.json({access_token:'private-value',token_type:'bearer',scope:p==='github'?'':'https://www.googleapis.com/auth/'+p+'.readonly'});
    assert.equal(headers.Authorization,'Bearer private-value');
    if(status===200)return Response.json({installations:null});
    if(status)return new Response('do not echo',{status});
    if(url==='https://api.github.com/user/installations?per_page=1')return Response.json({total_count:2,installations:[{id:1}]});
    if(url==='https://api.github.com/user/installations?per_page=30&page=1')
      return Response.json({total_count:2,installations:[{id:1,account:{login:'example'}},{id:2,account:{login:'hidden'},suspended_at:'today'}]});
    if(url==='https://api.github.com/user/installations/1/repositories?per_page=30&page=1')
      return Response.json({total_count:33,repositories:[{full_name:'example/project',owner:{email:'private'}}]});
    if(p==='drive')return url.includes('fields=')?Response.json({name:'Report',mimeType:'application/vnd.google-apps.document'}):new Response('content');
    if(p==='gmail')return Response.json({payload:{headers:[],mimeType:'text/plain',body:{data:Buffer.from('content').toString('base64url')}}});
    return Response.json({type:'file',encoding:'base64',path:'src/main.js',size:7,content:Buffer.from('content').toString('base64')});
  }});
  const act=(action,d={},s='first')=>service.action(f.a,s,{action,provider:p,...d});
  const q=new URL((await act('connect')).url).searchParams;
  assert.ok(q.get('code_challenge'));q.set('code','example');
  const receipt=await service.callback(p,q);
  await assert.rejects(service.callback(p,q),/forbidden/);
  await assert.rejects(act('confirm',{receipt},'wrong'),/forbidden/);
  await act('confirm',{receipt});await assert.rejects(act('confirm',{receipt}),/forbidden/);
  assert.equal(service.status(f.b)[p].linked,false);
  const grant=service.status(f.a)[p];
  assert.ok(grant.connected>0);
  if(p==='github'){
    assert.equal(grant.permission,'installation');
    status=200;
    await assert.rejects(act('verify'),/external_failed/);
    assert.equal(service.status(f.a)[p].accessed,null);
    status=0;
  }
  else assert.deepEqual(grant.scopes,['https://www.googleapis.com/auth/'+p+'.readonly']);
  assert.doesNotMatch(f.db.prepare('SELECT credential FROM work_accounts').get().credential,/private-value/);
  assert.equal((await act('read',{id:p==='github'?'src/main.js':'abc',repo:'org/repo'})).content,'content');
  if(p==='github'){
    assert.deepEqual(await act('verify'),{ok:true,installations:2});
    assert.deepEqual(await act('list'),{items:[{installation:1,name:'example'}],installations:true,more:false});
    assert.deepEqual(await act('list',{installation:1}),{items:[{id:'example/project',name:'example/project'}],more:true});
    await assert.rejects(act('list',{installation:'1/example'}),/invalid/);
    await assert.rejects(act('list',{page:0}),/invalid/);
    await assert.rejects(service.action(f.b,'first',{action:'verify',provider:p}),/forbidden/);
  }
  if(p==='github')await assert.rejects(act('read',{id:'../x',repo:'org/repo'}),/invalid/);
  const prior=service.status(f.a)[p].accessed;
  for(const [code,reason] of [[401,'reconnect'],[403,'access_denied'],[503,'external_failed']]){
    status=code;
    await assert.rejects(act('verify'),e=>e.code===reason&&e.message===reason);
    assert.equal(service.status(f.a)[p].accessed,prior);
    assert.equal(service.status(f.a)[p].linked,true);
  }
  await act('disconnect');assert.equal(service.status(f.a)[p].linked,false);
  const ended=service.status(f.a)[p];
  assert.ok(ended.disconnected>0&&ended.accessed>0);
  assert.equal(service.status(f.b)[p].disconnected,undefined);
});
for(const provider of ['gmail','drive','github'])test(provider+' refusal clears the owner preview and fences late reads across sessions',async t=>{
  const delayed=Promise.withResolvers();
  const f=fixture(t,{async action(owner,session,d){
    if(d.action==='verify')throw Object.assign(Error('reconnect'),{code:'reconnect'});
    return d.delayed?delayed.promise:{name:'notes.txt',content:'selected only'};
  }});
  const {ticket}=await f.run({action:'read',provider});
  const later=f.run({action:'read',provider,delayed:true});
  const other=f.run({action:'read',provider,delayed:true},f.b);
  const independent=f.run({action:'read',provider:provider==='gmail'?'drive':'gmail',delayed:true});
  await assert.rejects(f.run({action:'verify',provider},f.a,'other'),/reconnect/);
  const input={ticket,role:'platform',title:'Summarize',action:'run',request:randomUUID()};
  await assert.rejects(f.run(input),/stale/);
  delayed.resolve({name:'notes.txt',content:'old'});
  await assert.rejects(later,/stale/);
  assert.ok((await other).ticket);
  assert.ok((await independent).ticket);
  assert.equal(f.tasks.length,0);
});
