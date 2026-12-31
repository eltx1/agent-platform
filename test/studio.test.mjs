import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {platform} from '../lib/platform.mjs';
import {studio} from '../lib/studio.mjs';
import {connections} from '../lib/connections.mjs';
import {agentJobs} from '../lib/agent-jobs.mjs';

function setup(t){
  const old=process.env.AGENT_EXTENDED_PROTOCOL;
  process.env.AGENT_EXTENDED_PROTOCOL='1';
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE); INSERT INTO users VALUES('a','amy'),('b','bob'); CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT,mode TEXT,title TEXT,result TEXT,created INTEGER);CREATE TABLE inference_uses(user TEXT,period TEXT,state TEXT); CREATE TABLE posts(id TEXT PRIMARY KEY,user TEXT,body TEXT);");
  const app=platform(db,7),jobs=agentJobs(db,app,{mode:'web',routing:{online:true,remember(){},route(){return true}}});
  subscriptionEvents(db);
  let clock=Date.now();
  const desk=studio(db,{jobs,now:()=>clock});
  t.after(()=>{db.close();if(old==null)delete process.env.AGENT_EXTENDED_PROTOCOL;else process.env.AGENT_EXTENDED_PROTOCOL=old});
  return {desk,db,app,now:()=>clock,tick:ms=>{clock+=ms;desk.tick()}};
}
test('project notes are owner scoped, applied on admission, and removed for future use',t=>{
  const {desk,db}=setup(t);
  const project=desk.write('a',{action:'project',name:'Project',memory:'Private'}).id;
  const launch={action:'start',request:'first',role:'coding',project,title:'Review the tests'};
  assert.throws(()=>desk.write('b',launch),/not_found/);
  assert.equal(desk.list('b').projects.length,0);
  const a=desk.write('a',launch);
  assert.equal(a.id,desk.write('a',launch).id);
  assert.equal(JSON.parse(db.prepare('SELECT context FROM agent_options WHERE job=?').get(a.id).context).attachment.content,'Private');
  const p=desk.list('a').projects[0];desk.write('a',{...p,action:'forget'});
  assert.throws(()=>desk.write('a',launch),/not_found/);
});
test('a scheduled task coalesces missed intervals, skips overlaps and follows account limits',t=>{
  const {desk,db,app,now,tick}=setup(t);
  const r=desk.write('a',{action:'routine',role:'data',title:'Summarize',period:3600000,due:now()+2000});
  tick(10);assert.equal(app.entitlement('a').agentUsed,0);
  tick(86400000);tick(3600000);tick(1);
  assert.equal(app.entitlement('a').agentUsed,1);
  assert.equal(desk.list('a').routines[0].reason,'overlap');
  assert.throws(()=>desk.write('b',{action:'remove',id:r.id}),/not_found/);
  db.exec("UPDATE agent_jobs SET state='complete'; UPDATE plans SET agent=1");
  tick(3600000);
  assert.equal(desk.list('a').routines[0].active,0);
  assert.equal(desk.list('a').recent.length,1);
});
test('review is immutable, expires, and one owner confirmation admits one job',t=>{
  const {desk,app,tick}=setup(t);
  const launch={action:'start',title:'انشر التقرير',request:'abc',role:'marketing'};
  const r=desk.write('a',launch);
  assert.equal(r.review,true);
  assert.equal(desk.submit('a',r.id).review,true);
  const id=desk.list('a').reviews[0].id;
  assert.throws(()=>desk.write('b',{action:'approve',id}),/stale/);
  tick(86400001);
  assert.throws(()=>desk.write('a',{action:'approve',id}),/stale/);
  desk.submit('a',r.id);
  const approval={action:'approve',id:desk.list('a').reviews[0].id};
  assert.equal(app.entitlement('a').agentUsed,0);
  desk.write('a',approval);
  assert.throws(()=>desk.write('a',approval),/stale/);
  assert.equal(app.entitlement('a').agentUsed,1);
});
test('GitHub callback is single use and session bound, vault never returns credentials',async t=>{
  const {db}=setup(t),seen=[];
  const links=connections(db,{origin:'https://lordai.net',client:'test',secret:'dummy',transport:async(url,options)=>{
    seen.push([url,options.headers.Authorization]);
    return Response.json(url.endsWith('/access_token')?{access_token:'private-test',token_type:'bearer',scope:'read:user'}:url.endsWith('/user')?{login:'one'}:[{private:true},{full_name:'one/repo'}]);
  }});
  const q=new URL((await links.action('a','session',{action:'connect'})).url).searchParams;
  q.set('code','abc');
  await assert.rejects(links.finish('a','different',q),/forbidden/);
  await links.finish('a','session',q);
  await assert.rejects(links.finish('a','session',q),/forbidden/);
  assert.equal(links.status('b').login,null);
  assert.doesNotMatch(db.prepare('SELECT credential FROM gh_accounts').get().credential,/private-test/);
  assert.deepEqual((await links.action('a','session',{action:'repos'})).items,[{name:'one/repo'}]);
  assert.equal(seen.at(-1)[1],'Bearer private-test');
  await links.action('a','session',{action:'disconnect'});
  await assert.rejects(links.action('a','session',{action:'repos'}),/forbidden/);
});

import {workspace} from '../lib/lord-workspace.mjs';
test('Project Brain pins only owned drafts, excludes stale versions and derives live project progress once per new request',t=>{
  const {desk,db}=setup(t);
  const library=workspace(db,{canUse:()=>true,desk});
  const draft={kind:'draft',action:'save',name:'report',category:'txt',body:'March revenue'};
  const pin=library.action('a',draft);
  const p={action:'project',name:'Migration',memory:'Summary',brain:{goals:'Ship',progress:'Testing',services:'Drive',open:'Fix CSS',preferences:'Arabic',files:'plan',decisions:'OVH',fixes:'utf8',recall:true,drafts:[pin]}};
  assert.throws(()=>desk.write('b',p),/stale/);
  assert.throws(()=>desk.write('a',{...p,brain:{services:'password=bad'}}),/unsafe_memory/);
  const project=desk.write('a',p).id;
  const second=desk.write('a',{...p,name:'Other',brain:{goals:'Elsewhere',recall:true}}).id;
  const launch={action:'start',role:'coding',title:'Continue',project,request:'req1'};
  const submit=(args)=>desk.write('a',{...launch,...args});
  const first=submit({});
  const context=id=>JSON.parse(JSON.parse(db.prepare('SELECT context FROM agent_options WHERE job=?').get(id).context).attachment.content);
  const a=context(first.id);
  assert.equal(a.notes.goals,'Ship');assert.equal(a.linkedFiles[0].excerpt,'March revenue');
  assert.equal(a.lastCompleted,undefined);
  assert.equal(first.id,submit({}).id);
  db.prepare("UPDATE work SET result='Build finished' WHERE id=?").run(first.id);
  db.prepare("UPDATE agent_jobs SET state='complete' WHERE id=?").run(first.id);
  assert.equal(first.id,submit({}).id);
  library.action('a',{...draft,...pin,body:'April unapproved'});
  const other=submit({project:second,request:'other'});
  assert.equal(context(other.id).notes.goals,'Elsewhere');
  assert.equal(context(other.id).lastCompleted,undefined);
  const next=submit({request:'req2'});
  const b=context(next.id);
  assert.equal(b.lastCompleted[0].excerpt,'Build finished');
  assert.equal(b.pending,undefined);
  assert.equal(b.linkedFiles,undefined);
  const p1=desk.list('a').projects.find(x=>x.id===project);
  assert.equal(p1.brain.fixes,'utf8');
  const preview={action:'brainPreview',id:project,updated:p1.updated};
  assert.equal(JSON.parse(desk.write('a',preview).content).pending[0].brief,'Continue');
  assert.throws(()=>desk.write('b',preview),/not_found/);
  assert.throws(()=>desk.write('a',{...p1,action:'project',memory:'"'.repeat(5500),
    brain:Object.fromEntries(['decisions','goals','fixes','files','preferences','open','services','progress'].map(k=>[k,'想'.repeat(650)]))}),/too_large/);
  desk.write('a',{...p1,action:'project',brain:null,memory:''});
  assert.equal(desk.list('a').projects.find(x=>x.id===project).brain,undefined);
  assert.throws(()=>desk.write('a',{...p1,action:'project'}),/stale/);
  assert.equal(desk.list('b').projects.length,0);
});

test('project recap survives a full queue, guards changing work and never forwards old approvals',t=>{
  const {desk,db,app,now}=setup(t);
  const p=desk.write('a',{action:'project',name:'Accounts',memory:'',brain:{recall:true}}).id;
  const prep=()=>desk.write('a',{action:'brainPreview',id:p,updated:now()});
  const start={action:'start',title:'Check report',role:'data',project:p,request:'base'};
  const {id}=desk.write('a',start);
  db.prepare("UPDATE work SET result=? WHERE id=?").run('Reviewed\n'+'a'.repeat(3000)+'\nNext step: check August',id);
  db.prepare("UPDATE agent_jobs SET state='complete',updated=? WHERE id=?").run(now()-100,id);
  const initial=prep();
  for(let i=0;i<22;i++){
    db.prepare("INSERT INTO work VALUES(?,'a','agent','Check pending data','private partial',?)").run('item-'+i,now());
    db.prepare("INSERT INTO agent_jobs VALUES(?,'a',?,?,?)").run('item-'+i,i===0?'uncertain':'queued',now(),now()+i);
    db.prepare("INSERT INTO project_tasks VALUES(?,?,'data',NULL)").run('item-'+i,p);
  }
  const review=desk.write('a',{...start,request:'review',title:'Send private destination'});
  assert.ok(review.review);
  const active=prep(),ctx=JSON.parse(active.content);
  assert.equal(ctx.awaitingApproval,1);
  assert.equal(ctx.pending.length,4);
  assert.equal(ctx.pending[0].state,'uncertain');
  assert.equal(ctx.lastCompleted[0].role,'data');
  assert.match(ctx.lastCompleted[0].excerpt,/^Reviewed[\s\S]*Next step: check August$/);
  assert.ok(ctx.lastCompleted[0].excerpt.length<=750);
  assert.doesNotMatch(active.content,/private partial|private destination|^Act as a/);
  const run={...start,title:'نكمل',request:'recap',projectStamp:initial.stamp};
  const before=app.entitlement('a').agentUsed;
  assert.throws(()=>desk.write('a',run),/stale/);
  assert.equal(app.entitlement('a').agentUsed,before);
  db.prepare("UPDATE agent_jobs SET state='cancelled' WHERE id LIKE 'item-%'").run();
  run.projectStamp=prep().stamp;
  assert.throws(()=>desk.write('b',run),/not_found/);
  const resumed=desk.write('a',run);
  assert.equal(desk.write('a',run).id,resumed.id);
  assert.equal(desk.list('a').reviews[0].state,'pending');
  assert.equal(desk.list('a').reviews[0].job,review.id);
  assert.equal(app.entitlement('a').agentUsed,before+1);
});

test('legacy notes, names and past answers containing credentials stay out of project context',t=>{
  const {desk,db,now}=setup(t);
  const project={action:'project',name:'Data',memory:'',brain:{recall:true}};
  for(const key of ['name','memory'])assert.throws(()=>desk.write('a',{...project,[key]:'api_key=private'}),/unsafe_memory/);
  const {id}=desk.write('a',project);
  const job=desk.write('a',{action:'start',project:id,role:'coding',title:'Status',request:'latest'});
  db.prepare("UPDATE work SET result='Done. password=excluded' WHERE id=?").run(job.id);
  db.prepare("UPDATE agent_jobs SET state='complete' WHERE id=?").run(job.id);
  const preview={action:'brainPreview',id,updated:now()};
  assert.equal(JSON.parse(desk.write('a',preview).content).lastCompleted,undefined);
  db.prepare("UPDATE projects SET memory='secret=old' WHERE id=?").run(id);
  assert.throws(()=>desk.write('a',preview),/unsafe_memory/);
});

test('repeat uses only a completed owned task, deduplicates submission and stops on uncertain effects',t=>{
 const {desk,db,now,tick}=setup(t);
 const {id}=desk.write('a',{action:'start',request:'sample',role:'coding',title:'Review files'});
 const cmd={action:'repeat',source:id,role:'coding',request:'repeat-operation',due:now()+1000,period:3600000,title:'Check source changes'};
 assert.throws(()=>desk.write('a',cmd),{status:404});
 db.prepare("UPDATE agent_jobs SET state='complete' WHERE id=?").run(id);
 assert.equal(desk.list('a').repeatable[0].title,'Review files');
 assert.throws(()=>desk.write('b',cmd),{status:404});
 const routine=desk.write('a',cmd);
 assert.deepEqual(desk.write('a',cmd),routine);
 assert.throws(()=>desk.write('a',{...cmd,title:'Post changes'}),{status:409});
 tick(1001);const last=desk.list('a').routines[0].last;assert.ok(last);
 db.prepare("UPDATE agent_jobs SET state='uncertain' WHERE id=?").run(last);
 tick(3600000);assert.equal(desk.list('a').routines[0].reason,'review');
 assert.throws(()=>desk.write('a',{action:'resume',id:routine.id}),{status:409});
 desk.write('a',{action:'resume',id:routine.id,checked:last});
 assert.equal(desk.list('a').routines[0].active,1);
});
