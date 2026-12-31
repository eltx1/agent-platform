import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {setImmediate as turn} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {platform} from '../lib/platform.mjs';
import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {aiControl} from '../lib/ai-control.mjs';
import {studio} from '../lib/studio.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';
import {verifyResult,reopen} from '../lib/agent-verification.mjs';
import {renderSitePage,siteSourceZip} from '../lib/agent-site-artifact.mjs';
import {checkpoints} from '../lib/agent-checkpoints.mjs';
import {agentPolicy} from '../lib/agent-policy.mjs';
import {createHmac} from 'node:crypto';
import {Readable} from 'node:stream';
import {keyOf} from '../infra/tenant/pool.mjs';
import {teamReporter} from '../infra/tenant/native-work.mjs';

function reviewWorker(t,result,ask,openSite){
  const db=new DatabaseSync(':memory:');
  const owner=crypto.randomUUID();
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE);
    INSERT INTO users VALUES('${owner}','member');
    CREATE TABLE inference_uses(user,period,state);
    CREATE TABLE posts(id TEXT PRIMARY KEY,user,body);
    CREATE TABLE work(id TEXT PRIMARY KEY,user,mode,title,result,created);
    CREATE TABLE engine_permissions(plan TEXT PRIMARY KEY,version,blocked);`);
  const product=platform(db,5,null,{live:true,active:true});
  subscriptionEvents(db);
  const routing=tenantRouting(db,{LORD_PRIVATE_BROWSER:'1',LORD_TENANT_OWNERS:'*',LORD_TENANT_LIVE:'1',LORD_TENANT_KEY:'x'.repeat(48)});
  const ai=aiControl(db,{model:'local',admin:()=>false});
  t.mock.timers.enable({apis:['setInterval']});
  let count=0;
  const verify=input=>verifyResult({...input,ask,openSite,retryReview:true});
  const start=()=>agentJobs(db,product,{routing,authorize:ai.admit,verify});
  let jobs=start();
  studio(db,{jobs});
  t.after(async()=>{await jobs.stop();db.close()});
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url.endsWith('/capacity'))return Response.json({native:1,work:1,parallelTeam:1,shared:true,
      agents:0,privateSessions:0,starting:0,availableMiB:32000,canStartAgent:true,canStartPrivate:true,draining:false});
    count++;
    const r=JSON.parse(opts.body);
    if(typeof result==='function')return result({db,owner,product,ai},r);
    return Response.json({taskId:r.taskId,workspaceId:owner,result});
  });
  return {db,owner,jobs,dispatches:()=>count,reload:()=>jobs=start()};
}

test('review recovery survives a worker restart, owner checks and quota exhaustion without redispatch',async t=>{
  let plans=0,reviews=0;
  const worker=reviewWorker(t,'42',async(s,d,phase)=>{
    if(phase==='plan'){plans++;return '{"requirements":["The answer"]}'}
    if(++reviews===1)throw Object.assign(Error(),{code:'token_cap'});
    return '{"covered":true,"checks":[{"id":0,"ok":true,"quote":"42"}]}';
  });
  const {db,owner}=worker;
  let jobs=worker.jobs;
  const {id}=jobs.draft(owner,'Verify the answer to 6 times 7.',null,{requestId:'recover',run:true});
  t.mock.timers.tick(1000);await turn();
  const first=jobs.detail(owner,id);
  assert.equal(first.state,'paused');
  assert.equal(first.control.checkpoint.stage,'checked');
  assert.equal(first.result,'');
  assert.equal(checkpoints(db).read(id,'someone-else'),undefined);
  await jobs.stop();
  db.prepare("UPDATE agent_jobs SET state='running' WHERE id=?").run(id);
  jobs=worker.reload();
  assert.equal(jobs.detail(owner,id).state,'paused');
  const data={id,attempt:first.control.attempt,action:'resume',reviewed:true};
  await assert.rejects(jobs.control('someone-else',data));
  db.exec("CREATE TABLE IF NOT EXISTS task_reviews(id,owner,job,kind,detail,state,expires,created,decided)");
  db.prepare("INSERT INTO task_reviews VALUES('test',?,?,'tool','click','approved',1,1,1)").run(owner,id);
  await assert.rejects(jobs.control(owner,data),{code:'review_required'});
  await jobs.control(owner,{...data,effect:'unknown'});
  await assert.rejects(jobs.control(owner,{...data,effect:'confirmed'}));
  assert.equal(jobs.detail(owner,id).control.externalObservation.effect,'unknown');
  assert.equal(db.prepare('SELECT count(*) n FROM task_external_checks WHERE job=?').get(id).n,1);
  t.mock.timers.tick(1000);await turn();
  assert.equal(jobs.detail(owner,id).result,'42');
  assert.equal(jobs.detail(owner,id).control.externalObservation.effect,'unknown');
  assert.match(jobs.detail(owner,id).verification.resultSha256,/^[0-9a-f]{64}$/);
  assert.equal(worker.dispatches(),1);
  assert.equal(plans,1);
  assert.equal(reviews,2);
  assert.equal(checkpoints(db).read(id,owner),undefined);
  assert.throws(()=>checkpoints(db).write({id,owner,updated:first.control.attempt},'draft',{raw:'stale'}));
});

test('a partial Arabic length repair survives quota loss and worker reload without replay',async t=>{
  const phases=[];
  const raw='نور البحر\nعادت سلمى تبحث عن قاربها.\nنور البحر';
  const worker=reviewWorker(t,raw,async(_,data,phase)=>{
    phases.push(phase);
    if(phase==='plan')return JSON.stringify({requirements:['قصة من اثنتي عشرة كلمة']});
    if(phase==='prose'){
      if(data.current===9)return JSON.stringify({changes:[{from:'عادت',to:'عادت فجرا'}]});
      if(phases.length===3)throw Object.assign(Error(),{code:'token_cap'});
      return JSON.stringify({changes:[{from:'قاربها.',to:'قاربها عند المرسى.'}]});
    }
    return JSON.stringify({covered:true,checks:[{id:0,ok:true,quote:'عند المرسى.'}]});
  });
  const {db,owner,jobs}=worker;
  const {id}=jobs.draft(owner,'اكتب قصة من ١٢ كلمة. ابدأ واختم بعبارة «نور البحر».',null,{requestId:'story',run:true});
  t.mock.timers.tick(1000);await turn();
  const first=jobs.detail(owner,id);
  assert.equal(first.state,'paused');
  assert.equal(first.control.checkpoint.stage,'repair');
  assert.equal(first.verification.reason,'quota');
  assert.equal(first.verification.evidence.whitespaceWordCount,10);
  assert.equal(first.result,'');
  assert.equal(checkpoints(db).read(id,owner).raw,raw.replace('عادت','عادت فجرا'));
  assert.equal(checkpoints(db).read(id,'someone-else'),undefined);
  await jobs.stop();
  const resumed=worker.reload();
  await resumed.control(owner,{id,attempt:first.control.attempt,action:'resume',reviewed:true});
  t.mock.timers.tick(1000);await turn();
  const last=resumed.detail(owner,id);
  assert.equal(last.state,'complete');
  assert.equal(last.result,'نور البحر\nعادت فجرا سلمى تبحث عن قاربها عند المرسى.\nنور البحر');
  assert.equal(last.verification.evidence.whitespaceWordCount,12);
  assert.ok(last.verification.passed&&last.verification.repaired);
  assert.equal(worker.dispatches(),1);
  assert.deepEqual(phases,['plan','prose','prose','prose','review']);
  assert.equal(checkpoints(db).read(id,owner),undefined);
});

test('site recovery reopens the export, repairs rejected content and verifies the final ZIP',async t=>{
  const previous=process.env.AGENT_EXTENDED_PROTOCOL;
  process.env.AGENT_EXTENDED_PROTOCOL='1';
  t.after(()=>{if(previous===undefined)delete process.env.AGENT_EXTENDED_PROTOCOL;else process.env.AGENT_EXTENDED_PROTOCOL=previous});
  const title='River Reading Room, a fictional library in a riverside garden. Include a quiet reading area and a community book club.\nCreate a responsive landing page with clear sections and a call to action.';
  const spec={language:'en',theme:'citrus',brand:'River Reading Room',title:'Read by the river',
    summary:'A fictional library in a riverside garden.',button:'Explore the rooms',sections:[
      {title:'Quiet reading area',body:'Bring a book to a shaded bench.'},
      {title:'Gatherings',body:'Hours vary.'}]};
  const pages=[],audits=[];
  const worker=reviewWorker(t,JSON.stringify(spec),async(system,data,phase)=>{
    if(phase==='plan')return JSON.stringify({requirements:['Library and setting','Reading area','Club','Responsive sections','Action']});
    audits.push(data.evidence);
    if(audits.length===1)throw Error('review unavailable');
    const club='Join the community book club each week.';
    const checks=[spec.summary,spec.sections[0].title,club,'"sections"',spec.button]
      .map((quote,id)=>({id,ok:data.deliverable.includes(quote),quote:data.deliverable.includes(quote)?quote:''}));
    return JSON.stringify({covered:true,checks,edits:checks[2].ok?[]:[{id:2,from:'Hours vary.',to:club}]});
  },async html=>{pages.push(html);return true});
  const {jobs,owner}=worker;
  const {id}=jobs.draft(owner,title,null,{requestId:'site',format:'site',run:true});
  t.mock.timers.tick(1000);await turn();
  const first=jobs.detail(owner,id);
  assert.equal(first.verification.reason,'audit_offline');
  assert.equal(first.control.checkpoint.stage,'checked');
  assert.throws(()=>jobs.artifact(owner,id));
  await jobs.control(owner,{id,attempt:first.control.attempt,action:'resume',reviewed:true});
  t.mock.timers.tick(1000);await turn();
  assert.equal(worker.dispatches(),1);
  assert.equal(pages.length,3);
  assert.equal(pages[0],pages[1]);
  assert.match(pages[2],/Join the community book club/);
  assert.match(pages[2],/<a href="#details">Explore the rooms<\/a>/);
  assert.ok(audits.every(e=>e.browser&&e.viewport&&e.responsiveGrid&&e.internalButton&&e.sections===2));
  assert.deepEqual(jobs.detail(owner,id).verification.checks,[true,true,true,true,true]);
  const zip=siteSourceZip(renderSitePage(jobs.artifact(owner,id).result));
  assert.equal(reopen(zip,'index.html'),pages[2]);
});

test('a repaired draft survives an unavailable reviewer and cannot restart the edit loop',async()=>{
  let saved;
  const input={title:'Verify arithmetic',format:'txt',normalize:s=>s,raw:'Answer 41',
    checkpoint:(stage,data)=>{saved=structuredClone(data)}};
  let n=0;
  await verifyResult({...input,ask:async()=>{
    if(++n===1)return '{"requirements":["Correct number"]}';
    if(n===2)return '{"covered":true,"checks":[{"id":0,"ok":false,"quote":""}],"edits":[{"id":0,"from":"41","to":"42"}]}';
    throw Error('offline');
  }});
  assert.equal(saved.raw,'Answer 42');
  const result=await verifyResult({...input,saved,raw:saved.raw,ask:async(s,d,phase)=>{
    assert.equal(phase,'review');
    return '{"covered":true,"checks":[{"id":0,"ok":true,"quote":"42"}]}';
  }});
  assert.ok(result.report.repaired&&result.report.passed);
});

import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('a committed draft survives closing SQLite and is removed on cancellation',t=>{
  const dir=mkdtempSync(join(tmpdir(),'lord-recovery-'));
  const file=join(dir,'reopen.sqlite');
  let db=new DatabaseSync(file);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
  db.exec("CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state,updated); INSERT INTO agent_jobs VALUES('j','o','running',9)");
  checkpoints(db).write({id:'j',owner:'o',updated:9},'draft',{raw:'private'});
  db.close();
  db=new DatabaseSync(file);
  const cp=checkpoints(db);
  assert.equal(cp.read('j','o').raw,'private');
  assert.equal(cp.summary('j','o').raw,undefined);
  db.exec("UPDATE agent_jobs SET state='cancelled'");
  assert.equal(cp.read('j','o'),undefined);
});

test('a verified Python receipt survives a failed audit without re-running unchanged code or waiving a new check',async()=>{
  const code='\x60\x60\x60python\ndef double(x): return x*2\n\x60\x60\x60';
  let saved,calls=0;
  const input={title:'Write Python code and test it',raw:code,format:'txt',normalize:s=>s,
    checkpoint:(stage,x)=>{if(stage==='checked')saved=x},
    cell:async()=>{calls++;return {state:'done'}}};
  const result=await verifyResult({...input,ask:async(_,d,phase)=>{
    if(phase==='plan')return JSON.stringify({requirements:['double'],python:true,tests:'assert double(2)==4'});
    throw Object.assign(Error(),{code:'token_cap'});
  }});
  assert.equal(result.report.reason,'quota');
  assert.match(saved.cell,/^[a-f0-9]{64}$/);
  const before=structuredClone(saved);
  const ask=async()=>JSON.stringify({covered:true,checks:[{id:0,ok:true,quote:'double'}]});
  const resumed=await verifyResult({...input,saved,ask});
  assert.equal(resumed.report.passed,true);
  assert.equal(resumed.report.evidence.reusedCell,true);
  assert.equal(calls,1);
  const changed=structuredClone(before);changed.plan.tests='assert double(3)==6';
  assert.equal((await verifyResult({...input,saved:changed,ask})).report.passed,true);
  assert.equal(calls,2);
  assert.equal((await verifyResult({...input,saved:before,raw:code.replace('x*2','x+x'),ask})).report.passed,true);
  assert.equal(calls,3);
});

import {installRuntime} from '../lib/runtime-policy.mjs';

test('live plan changes control recovery across web and worker without duplicate dispatch',async t=>{
  let blocked=true;
  const worker=reviewWorker(t,'value',async(s,d,phase)=>{
    if(phase==='plan')return '{"requirements":["One value"]}';
    if(blocked)throw Object.assign(Error(),{code:'token_cap'});
    return '{"covered":true,"checks":[{"id":0,"ok":true,"quote":"value"}]}';
  });
  const {db,owner,jobs}=worker;
  installRuntime(db);
  const set=n=>db.prepare("UPDATE runtime_policy SET settings=json_set(settings,'$.resumes',?)").run(n);
  const {id}=jobs.draft(owner,'Verify the result.',null,{requestId:'limit',run:true});
  t.mock.timers.tick(1000);await turn();
  set(0);
  const task=jobs.detail(owner,id);
  assert.equal(task.control.resumeLimit,0);
  const data={id,attempt:task.control.attempt,action:'resume',reviewed:true};
  await assert.rejects(jobs.control(owner,data),{code:'conflict'});
  assert.equal(jobs.detail(owner,id).state,'paused');
  set(1);blocked=false;
  await jobs.control(owner,data);
  t.mock.timers.tick(1000);await turn();
  assert.equal(jobs.detail(owner,id).result,'value');
  assert.equal(worker.dispatches(),1);
});

test('a missing or changed review snapshot can never fall through to dispatch on resume',async t=>{
 const worker=reviewWorker(t,'42',async(_,d,phase)=>{
   if(phase==='plan')return '{"requirements":["Answer"]}';
   throw Object.assign(Error(),{code:'token_cap'});
 });
 const {owner,jobs,db}=worker;
 const {id}=jobs.draft(owner,'Verify the number 42.',null,{requestId:'pin',run:true});
 t.mock.timers.tick(1000);await turn();
 const first=jobs.detail(owner,id);
 assert.equal(first.state,'paused');assert.equal(worker.dispatches(),1);
 const data={id,attempt:first.control.attempt,action:'resume',reviewed:true};
 const snapshot=db.prepare('SELECT * FROM agent_checkpoints WHERE job=?').get(id);
 db.prepare('UPDATE agent_checkpoints SET body=? WHERE job=?').run('{"raw":"changed"}',id);
 await assert.rejects(jobs.control(owner,data),{code:'conflict'});
 db.prepare('UPDATE agent_checkpoints SET body=? WHERE job=?').run(snapshot.body,id);
 db.prepare('DELETE FROM agent_review_intent WHERE job=?').run(id); // existing upgrade
 await jobs.control(owner,data);
 db.prepare('DELETE FROM agent_checkpoints WHERE job=?').run(id);
 t.mock.timers.tick(1000);await turn();
 assert.equal(jobs.detail(owner,id).state,'uncertain');
 assert.equal(worker.dispatches(),1);
 assert.throws(()=>checkpoints(db).read(id,owner),{code:'conflict'});
 assert.equal(checkpoints(db).read(id,'another'),undefined);
 db.prepare("UPDATE agent_jobs SET state='cancelled' WHERE id=?").run(id);
 assert.equal(db.prepare('SELECT count(*) n FROM agent_review_intent').get().n,0);
});

test('lost broker acknowledgement after signed lead delivery resumes verification without reissuing paid team turns',async t=>{
  const title='Compare the two proposed product strategies, calculate the break-even point for 300 customers.';
  const result='Both choices break even at 300 customers.';
  const limits=[];
  const receive=async({db,owner,product,ai},r)=>{
    const key=crypto.randomUUID(),readerKey=crypto.randomUUID();
    const policy=agentPolicy(db,{product,live:true,key,readerKey,ai,canUse:()=>true});
    const send=(body,headers)=>{
      const req=Readable.from([Buffer.from(body)]);
      req.socket={remoteAddress:'127.0.0.1'};req.headers={host:'127.0.0.1:24417',...headers};
      return policy.serve(req);
    };
    const relay=fields=>{
      const body=JSON.stringify({owner:keyOf(owner),nonce:crypto.randomUUID(),at:Date.now(),...fields});
      return send(body,{'x-lord-signature':createHmac('sha256',key).update('lord-ai-relay/1\n'+body).digest('hex')});
    };
    const finish=teamReporter(owner,r.taskId,r.attempt,readerKey,async(_,o)=>Response.json(await send(o.body,o.headers)));
    // The administrator tightens both caps after dispatch but before the holds.
    db.exec("UPDATE runtime_policy SET settings=json_set(settings,'$.autoSpecialistOutput',256,'$.autoLeadOutput',1024)");
    for(const {ticket,role} of r.grants){
      const {call,limit}=await relay({action:'select',teamTicket:ticket,estimatedInput:500});
      limits.push(limit);
      await relay({action:'result',call,usage:{prompt_tokens:100,completion_tokens:20},detail:''});
      const lead=role===r.specialist;
      await finish(ticket,lead?result:'300 customers',{mode:lead?'lead':'session',elapsedMs:20});
    }
    throw Error('lost broker response');
  };
  const worker=reviewWorker(t,receive,async(_,d,phase)=>phase==='plan'?
    '{"requirements":["Break even comparison"]}':'{"covered":true,"checks":[{"id":0,"ok":true,"quote":"300 customers"}]}');
  const {db,owner,jobs}=worker;
  const {id}=jobs.draft(owner,title,null,{requestId:'lead-recovery',run:true});
  t.mock.timers.tick(1000);await turn();
  const first=jobs.detail(owner,id);
  assert.equal(first.state,'uncertain');
  assert.deepEqual(limits,[256,1024]);
  assert.equal(first.control.checkpoint?.stage,'draft');
  assert.equal(first.result,'');
  await jobs.stop();
  const resumed=worker.reload();
  await resumed.control(owner,{id,attempt:first.control.attempt,action:'resume',reviewed:true});
  t.mock.timers.tick(1000);await turn();
  assert.equal(resumed.detail(owner,id).result,result);
  assert.equal(worker.dispatches(),1);
  assert.equal(db.prepare('SELECT count(*) n FROM task_team_turns').get().n,2);
  assert.equal(db.prepare("SELECT count(*) n FROM token_calls WHERE status='actual'").get().n,2);
  assert.equal(checkpoints(db).read(id,owner),undefined);
});
