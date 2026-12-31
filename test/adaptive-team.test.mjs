import test from 'node:test';
import assert from 'node:assert/strict';
import {adaptivePlan} from '../lib/adaptive-team.mjs';
import {validatePlan} from '../lib/task-controls.mjs';
const access={team:true,research:true,data:true,coding:true,marketing:true};
const opt={ready:true,remaining:100000,access};
const pair='Compare the two proposed product strategies, calculate the break-even point for 300 customers.';
const extended='قارن المنافسين في قطاع التعليم المصري، احسب ميزانية التشغيل، اكتب خطة تسويق، صمم معمارية التطبيق';
test('simple and sequential work do not gain children',()=>{
  assert.equal(adaptivePlan('ازيك',opt).level,'simple');
  assert.equal(adaptivePlan('راجع الخطة',opt).level,'advanced');
  for(const s of [pair.replace(',',' then'),pair+' no tools',pair+' without a team',extended+' بدون فريق',
      extended+' وانشرها',extended+' https://example.org','Write code, debug the code, test the code. '.repeat(12),
      'Translate this: '+pair,'Act as a researcher. '+pair])assert.equal(adaptivePlan(s,opt).plan,undefined,s);
});
test('roles follow independent tasks, narrow focus, bounded outputs and lead synthesis',()=>{
  const small=adaptivePlan(pair,opt);
  assert.equal(small.level,'complex');assert.equal(small.lead,'research');
  assert.deepEqual(small.plan.team,['data']);
  const large=adaptivePlan(extended,opt);
  assert.equal(large.level,'extended');
  assert.deepEqual(large.plan.team,['data','marketing','coding']);
  assert.equal(large.plan.parts.at(-1).focus,'');
  assert.equal(large.plan.parts[0].output,512);
  validatePlan(large.plan,large.lead,k=>access[k]);
});
test('missing permissions, depleted budgets, pressure and legacy brokers keep a single reviewed task',()=>{
  for(const x of [{remaining:50000},{pressure:true},{access:{...access,coding:false}},{access:{...access,team:false}},{ready:false}]){
    assert.deepEqual(adaptivePlan(extended,{...opt,...x}),{level:'advanced'});
  }
});

import {DatabaseSync} from 'node:sqlite';
import {setImmediate as turn} from 'node:timers/promises';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {platform} from '../lib/platform.mjs';
import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {aiControl} from '../lib/ai-control.mjs';
import {studio} from '../lib/studio.mjs';
import {tenantRouting} from '../lib/tenant-routing.mjs';
import {parallelTeam,runRegistry} from '../infra/tenant/native-work.mjs';

test('ordinary queue admission binds signed v4 turns once on supported live brokers',async t=>{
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
  const jobs=agentJobs(db,product,{routing,authorize:ai.admit,verify:async()=>{throw Error('no result yet')}});
  studio(db,{jobs});
  t.after(async()=>{await jobs.stop();db.close()});
  const requests=[];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url.endsWith('/capacity'))return Response.json({native:1,work:1,parallelTeam:1,shared:true,
      agents:0,privateSessions:0,starting:0,availableMiB:32000,canStartAgent:true,canStartPrivate:true,draining:false});
    const r=JSON.parse(opts.body);
    requests.push(r);
    return Response.json({taskId:r.taskId,workspaceId:owner,paused:true,checkpoint:[]});
  });
  const submit=()=>jobs.draft(owner,pair,null,{requestId:'auto1',run:true});
  const {id}=submit();
  t.mock.timers.tick(1000);await turn();
  assert.equal(requests.length,1);
  const req=requests[0];
  assert.equal(req.version,4);
  assert.equal(req.specialist,'research');
  assert.equal(req.grants.length,2);
  validatePlan(req.extra,req.specialist,k=>access[k]);
  assert.equal(req.format,'txt');
  assert.equal(req.context,undefined);
  const calls=[];
  const result=await runRegistry().parallel(owner,id,req.attempt,group=>parallelTeam({
    group,plan:req.extra,lead:req.specialist,grants:req.grants,messages:[{role:'user',content:req.prompt}],
    session:r=>'session-'+r,abort:async()=>false,finish:async()=>({outcome:'done'}),
    execute:async(role,user,prompt)=>{
      calls.push(role);
      if(role==='research')assert.match(JSON.stringify(prompt),/data analysis complete/);
      return role+' analysis complete';
    }
  }));
  assert.deepEqual(calls,['data','research']);
  assert.equal(result.result,'research analysis complete');
  assert.equal(submit().id,id);
  assert.equal(db.prepare('SELECT count(*) n FROM task_team_turns').get().n,2);
  assert.equal(db.prepare('SELECT level FROM agent_adaptive').get().level,'complex');
  assert.equal(db.prepare('SELECT title FROM work WHERE id=?').get(id).title,pair);
});

test('team planner cannot exceed a newly reduced per-role ceiling',()=>{
  const policy={partCeiling:8192,lead:16384,specialist:8192};
  assert.deepEqual(adaptivePlan(pair,{...opt,policy}),{level:'advanced'});
  policy.lead=8192;
  assert.equal(adaptivePlan(pair,{...opt,policy}).level,'complex');
  policy.maxTeam=1;
  assert.deepEqual(adaptivePlan(pair,{...opt,policy}),{level:'advanced'});
});
