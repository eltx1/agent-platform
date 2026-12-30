import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {platform} from '../lib/platform.mjs';
import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {aiControl} from '../lib/ai-control.mjs';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {engine,engineAccess} from '../lib/engine.mjs';
import {observeModel,performanceSchema} from '../lib/model-performance.mjs';
import {healthFeedback,hashModel,recordHealth,blockedRoute} from '../lib/quality-policy.mjs';
import {qualityCenter} from '../lib/quality-center.mjs';
const root={id:'op'},user={id:'one'},admin=u=>u?.id===root.id;
const runtime={jobs:{running:2,queued:4,waitingUsers:3,completedDay:7},runtime:{availableMiB:8300,canStartAgent:true},policy:{},worker:{online:true},schedule:{workerCeiling:6,status:'ready'}};
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE);
    INSERT INTO users VALUES('one','salma'),('two','kareem'),('op','owner');
    CREATE TABLE inference_uses(user,period,state);
    CREATE TABLE posts(id TEXT PRIMARY KEY,user,body);
    CREATE TABLE work(id TEXT PRIMARY KEY,user,mode,title,result,created);`);
  const product=platform(db,5,null,{live:true,active:true});
  subscriptionEvents(db);
  const ai=aiControl(db,{admin,model:'chat'});
  agentJobs(db,product,{mode:'web',routing:{online:false}});
  engine(db,{product,ai,routing:{live:false}});
  performanceSchema(db);
  db.exec("INSERT INTO ai_models VALUES('vendor/next','Gateway',1,0,50,100);UPDATE ai_models SET input=100,output=200 WHERE route='chat';");
  let now=Date.now();
  const center=qualityCenter(db,{admin,clock:()=>now,catalog:()=>({benchmarks:[{model:'vendor/broken'}]})});
  const read=()=>center.read(root,runtime);
  const save=(data,revision=read().revision)=>center.write(root,{...data,revision});
  const work=(id,mode='agent',owner='one',at=now)=>db.prepare("INSERT INTO work VALUES(?,?,?,'sensitive title','sensitive answer',?)").run(id,owner,mode,at);
  return {center,read,save,work,ai,db,now,advance:ms=>now+=ms};
}
test('independent model incidents require real identity and four consecutive rejections, quarantine expires and signed pool hints override normal penalties',t=>{
  const {ai,db,save,read}=fixture(t);
  const send=(i,rejected=true,truncated=false,upstreamStatus=503)=>observeModel(db,'job'+i,{provider:'vendor',model:'next',upstreamStatus},{channel:'agent',kind:'coding',rejected,truncated});
  for(const status of [null,400,402,403,413,422,429])for(let j=0;j<4;j++)send(status+'-'+j,true,false,status);
  assert.equal(healthFeedback(db,[]).length,0);
  for(let i=0;i<4;i++)send(i,false,true);
  send(4);send(4);send(5);send(6);
  assert.equal(healthFeedback(db,[]).length,0);
  send(7);
  const tag=hashModel('vendor/next');
  const hints=healthFeedback(db,[[tag,'coding',15]]);
  assert.equal(hints.length,9);
  assert.ok(hints.every(([id,k,n])=>id===tag&&n===100));
  assert.equal(healthFeedback(db,[],Date.now()+601000).length,0);
  assert.equal(read().models.find(r=>r.model==='vendor/next').source,'automatic');
  db.exec("INSERT INTO ai_routing VALUES('chat','coding','vendor/next')");
  assert.equal(ai.select('Starter','agent','one','coding').route,'chat');
  save({action:'model',model:'vendor/next',minutes:0});
  assert.equal(ai.select('Starter','agent','one','coding').route,'vendor/next');
  db.exec("INSERT INTO ai_overrides VALUES('one','agent','vendor/next',1)");
  save({action:'model',model:'vendor/next',minutes:10});
  assert.throws(()=>ai.select('Starter','agent','one','coding'),/offline/);
});
test('routing comparison preserves pins and does not change plan, cost, flags, balance or routing state',t=>{
  const {db,ai,center,advance}=fixture(t);
  for(const [id,owner] of [['a','one'],['b','one'],['c','two']]){
    ai.meter(id,owner,ai.select('Starter','chat',owner),id==='b'?{}:{prompt_tokens:1000,completion_tokens:200});
    observeModel(db,id,{}, {channel:'chat',kind:'simple'});
  }
  advance(200);
  db.exec("INSERT INTO ai_overrides VALUES('two','chat','chat',1)");
  const count=()=>db.prepare('SELECT total_changes() n').get().n,before=count();
  const query={plan:'Starter',channel:'chat',kind:'simple',route:'vendor/next'};
  assert.throws(()=>center.simulate(user,query),/forbidden/);
  const r=center.simulate(root,query);
  assert.equal(r.pinned,1);assert.equal(r.samples,2);assert.equal(r.comparable,1);
  assert.ok(r.oldUSD>0&&r.oldUSD===r.newUSD*2);
  assert.equal(count(),before);
});
test('free burst is reviewable, never an automatic ban or a paid lockout',t=>{
  const {db,ai,read,work,save,now}=fixture(t);
  for(let i=0;i<8;i++)work('r'+i,'reply','one',Math.floor(now/300000)*300000);
  const signal=read().abuse[0];
  assert.equal(signal.repeats,8);
  assert.doesNotMatch(JSON.stringify(read()),/sensitive/);
  assert.equal(ai.select('Starter','agent','one').route,'chat');
  assert.throws(()=>save({action:'hold',handle:'kareem',minutes:15}),/invalid/);
  save({action:'hold',handle:'salma',minutes:15});
  assert.throws(()=>ai.select('Starter','agent','one'),/too_many/);
  assert.equal(ai.select('Business','agent','one').route,'chat');
  db.exec('UPDATE quality_free_hold SET until=0');
  assert.equal(ai.select('Starter','agent','one').route,'chat');
});
test('measured event overlap separates users and jobs, does not sell capacity during pressure',t=>{
  const {db,work,read,now,center}=fixture(t);
  for(const [id,owner] of [['a','one'],['b','one'],['c','two']]){
    work(id,'agent',owner);db.prepare("INSERT INTO agent_jobs VALUES(?,?,'running',?,?)").run(id,owner,now-4000,now-4000);
  }
  db.prepare("UPDATE agent_jobs SET state='complete',updated=?").run(now-1000);
  const c=read().capacity;
  assert.deepEqual([c.peakJobs,c.peakUsers,c.p95,c.spare],[3,2,3000,3]);
  assert.equal(center.read(root,{...runtime,runtime:{cpuPressure:true}}).capacity.spare,0);
  assert.equal(center.read(root,{...runtime,runtime:null}).capacity.spare,null);
  for(const [status,want] of [['unconfirmed',null],['memory',0],['starting',0],['serial',0]])
    assert.equal(center.read(root,{...runtime,schedule:{...runtime.schedule,status}}).capacity.spare,want);
});
test('failures are attributed to the last verified stage without reading account content',t=>{
  const {db,work,read,now}=fixture(t);
  work('j');db.prepare("INSERT INTO agent_jobs VALUES('j','one','uncertain',?,?)").run(now,now);
  db.exec(`INSERT INTO agent_phases VALUES('j',3,4,5,NULL);
    INSERT INTO agent_verification VALUES('j','{"reason":"audit_offline"}')`);
  const r=read().failures.groups[0];
  assert.deepEqual([r.stage,r.why,r.n],['review','audit_offline',1]);
  assert.doesNotMatch(JSON.stringify(read()),/sensitive/);
});
test('feature rollout is stable and bounded by plan rights. Reject stale and non-operator changes',t=>{
  const {db,center,save,read}=fixture(t);
  const flag={action:'flag',plan:'Starter',feature:'coding',percent:0};
  assert.throws(()=>center.write(user,flag),/forbidden/);
  assert.throws(()=>center.read(user,runtime),/forbidden/);
  save(flag);
  assert.throws(()=>save(flag,0),/conflict/);
  const has=id=>engineAccess(db,'Starter',id).coding;
  assert.equal(has('one'),false);
  save({...flag,percent:100,handle:'salma'});
  assert.equal(has('one'),true);assert.equal(has('two'),false);
  db.exec(`INSERT INTO engine_permissions VALUES('Starter',1,'["coding"]')`);
  assert.equal(has('one'),false);
  db.exec('DELETE FROM engine_permissions');
  save({...flag,percent:50});
  const ids=Array.from({length:120},(_,i)=>'synthetic'+i),a=ids.map(has);
  assert.deepEqual(ids.map(has),a);
  assert.equal(new Set(a).size,2);
  save({...flag,percent:null,handle:'salma'});
  assert.equal(read().flags.length,1);
});
test('per-owner satisfaction supports edits, removal and mode attribution without disclosing the provider',t=>{
  const {db,center,work,read,now}=fixture(t);
  work('j');work('msg','reply');work('other','reply','two');
  db.prepare("INSERT INTO agent_jobs VALUES('j','one','uncertain',?,?)").run(now,now);
  const rate=(id,score)=>center.feedback(user,{id,score,model:'fake',mode:'fake'});
  assert.throws(()=>rate('other',3),/not_found/);assert.throws(()=>rate('j',3),/not_found/);
  db.exec("UPDATE agent_jobs SET state='complete';INSERT INTO task_effort VALUES('j','deep','code')");
  observeModel(db,'j/first',{provider:'vendor',model:'lead'},{job:'j',channel:'agent',kind:'coding'});
  observeModel(db,'j/second',{provider:'vendor',model:'child'},{job:'j',channel:'agent',kind:'coding',child:true});
  rate('msg',4);rate('j',2);rate('j',5);
  assert.deepEqual(center.rated('j'),{satisfaction:5});
  const row=read().ratings.find(r=>r.mode==='deep');
  assert.deepEqual([row.kind,row.model,row.n,row.avg],['coding','vendor/lead',1,5]);
  assert.throws(()=>rate('msg',6),/invalid/);
  rate('msg',0);assert.equal(read().ratings.length,1);
});

test('quality settings persist across instances and require an authorized, revisioned and atomic change',t=>{
  const {read,save,center,db}=fixture(t);
  const before=read(),action='policy',group='health';
  const changes={rejections:3,windowMinutes:2,cooldownMinutes:19};
  assert.throws(()=>center.write(user,{action,group,changes,revision:before.revision}),/forbidden/);
  for(const d of [
    {group,changes:{rejections:1}},{group,changes:{windowMinutes:0}},
    {group,changes:{rejections:3,cooldownMinutes:1441}},
    {group,changes:{cooldownMinutes:'15'}},{group,changes:{rejections:2.5}},
    {group,changes:{toString:1}},{group:'__proto__',changes:null},
    {group:'capacity',changes:{perJobMiB:1}},
    {group:'abuse',changes:{lookbackMinutes:2,bucketMinutes:4}}
  ])assert.throws(()=>save({action,...d}),/invalid/);
  assert.deepEqual(read().settings,before.settings);
  assert.equal(read().revision,before.revision);
  save({action,group,changes});
  assert.throws(()=>save({action,group,changes:null},before.revision),/conflict/);
  const other=qualityCenter(db,{admin}).read(root,runtime);
  assert.deepEqual(other.settings.health,{...before.settings.health,...changes});
  assert.equal(other.history[0].target,'health');
  assert.match(other.history[0].change,/rejections 4 → 3/);
  assert.equal(db.prepare('SELECT actor FROM quality_history').get().actor,root.id);
  save({action,group:'capacity',changes:{headroomMiB:4096}});
  save({action,group,changes:null});
  assert.deepEqual(read().settings.health,before.settings.health);
  assert.equal(read().settings.capacity.headroomMiB,4096);
});

test('consecutive attributed incidents obey the configured window and preserve active expiry after edits',t=>{
  const {save,db,now}=fixture(t),model='other/model';
  save({action:'policy',group:'health',changes:{rejections:2,windowMinutes:1,cooldownMinutes:3}});
  function signal(offset,incident){
    db.prepare('INSERT INTO quality_delivery VALUES(?,?,?,?)').run('id'+offset,model,now+offset,Number(incident));
    recordHealth(db,model,incident,now+offset);
  }
  signal(-60000,true);
  signal(0,true);
  assert.equal(blockedRoute(db,model,now),false);
  signal(1,false);
  signal(2,true);
  assert.equal(blockedRoute(db,model,now+2),false);
  signal(3,true);
  assert.equal(blockedRoute(db,model,now+3),true);
  save({action:'policy',group:'health',changes:null});
  assert.equal(blockedRoute(db,model,now+180002),true);
  assert.equal(blockedRoute(db,model,now+180003),false);
  signal(180004,true);
  assert.equal(blockedRoute(db,model,now+180004),false);
});

test('free review signals use configured time buckets and call windows without auto-blocking or affecting paid access',t=>{
  const {read,save,db,now,work,ai,advance}=fixture(t);
  const when=Math.floor(now/60000)*60000;
  for(const [id,at] of [['a',when],['b',when-1]])work(id,'reply','one',at);
  const call=db.prepare("INSERT INTO token_calls VALUES(?,'two',?,'chat',?,1,50,50,'actual')");
  const plan=read().freePlan;
  call.run('x',plan,now);
  call.run('y',plan,now-61000);
  save({action:'policy',group:'abuse',changes:{holdMinutes:9,bucketMinutes:1,lookbackMinutes:3,
    submissions:4,duplicates:2,calls:2,callWindowMinutes:1}});
  assert.deepEqual(read().abuse,[]);
  work('c','reply','one',when);
  call.run('z',plan,now);
  assert.deepEqual(read().abuse.map(x=>x.handle).sort(),['kareem','salma']);
  assert.equal(ai.select(plan,'chat','one').route,'chat');
  assert.throws(()=>save({action:'hold',handle:'salma',minutes:1441}),/invalid/);
  save({action:'hold',handle:'salma',minutes:read().settings.abuse.holdMinutes});
  assert.equal(read().abuse.find(x=>x.handle==='salma').until,now+9*60000);
  assert.throws(()=>ai.select(plan,'chat','one'),/too_many/);
  db.exec("INSERT INTO memberships(user,plan) VALUES('one','Plus'),('two','Plus')");
  assert.equal(ai.select('Plus','chat','one').route,'chat');
  assert.throws(()=>save({action:'hold',handle:'kareem',minutes:9}),/invalid/);
  save({action:'hold',handle:'salma',minutes:0});
  advance(10*60000);
  assert.deepEqual(read().abuse,[]);
});

test('capacity controls change the estimate and event window, keeping scheduler safeguards intact',t=>{
  const {read,save,db,work,now,center}=fixture(t);
  const old=now-7200000;
  work('old','agent','one',old);
  db.prepare("INSERT INTO agent_jobs VALUES('old','one','running',?,?)").run(old,old);
  db.prepare("UPDATE agent_jobs SET state='complete',updated=? WHERE id='old'").run(old+1000);
  assert.equal(read().capacity.samples,1);
  const scheduler=db.prepare('SELECT * FROM operation_policy').all();
  save({action:'policy',group:'capacity',changes:{windowHours:1,perJobMiB:4096,headroomMiB:1024}});
  const c=read().capacity;
  assert.deepEqual([c.spare,c.samples,c.p95,c.peakUsers],[1,0,null,0]);
  assert.deepEqual(db.prepare('SELECT * FROM operation_policy').all(),scheduler);
  assert.equal(center.read(root,{...runtime,runtime:null}).capacity.spare,null);
  assert.equal(center.read(root,{...runtime,policy:{paused:true}}).capacity.spare,0);
  save({action:'policy',group:'capacity',changes:{headroomMiB:10000}});
  assert.equal(read().capacity.spare,0);
});
