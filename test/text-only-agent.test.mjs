import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac,randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
import {agentPolicy} from '../lib/agent-policy.mjs';
import {keyOf} from '../infra/tenant/pool.mjs';
import {modelBridge} from '../infra/tenant/pilot/host-model.mjs';

function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state);
    INSERT INTO agent_jobs VALUES('job','a','running');
    CREATE TABLE ai_tasks(job,owner);INSERT INTO ai_tasks VALUES('job','a');
    CREATE TABLE work(id TEXT PRIMARY KEY,title);INSERT INTO work VALUES('job','');
    CREATE TABLE task_controls(job,attempt,plan);INSERT INTO task_controls VALUES('job',1,NULL);
    CREATE TABLE task_reviews(id,owner,job,kind,detail,state,expires,created,decided);`);
  const key=randomUUID(),owner=keyOf('a'),holds=[],bills=[];
  const api=agentPolicy(db,{key,live:true,repository:{},ai:{select:()=>({route:'private'}),meter:receipt=>bills.push(receipt)},
    product:{entitlement:()=>({code:'Starter'}),budget:{live:true,
      hold:(id,user,p,n,input)=>{holds.push(input);return n},
      settle:(id,user,usage,record)=>{record();return true},cancel(){}}}});
  async function signed(fields){
    const body=JSON.stringify({owner,nonce:randomUUID(),at:Date.now(),...fields});
    const mac=createHmac('sha256',key).update('lord-ai-relay/1\n'+body).digest('hex');
    return api.serve(Object.assign(Readable.from([Buffer.from(body)]),{socket:{remoteAddress:'127.0.0.1'},
      headers:{host:'127.0.0.1:24417','x-lord-signature':mac}}));
  }
  const set=title=>db.prepare("UPDATE work SET title=? WHERE id='job'").run(title);
  const select=(title,other={})=>{set(title);return signed({action:'select',bindBrowser:true,textInput:120,estimatedInput:902,...other})};
  return {db,signed,select,set,holds,bills,owner};
}

test('only explicit owner text instructions opt out of browser, with no approval or navigation grant',async t=>{
  const f=fixture(t);
  for(const title of ['Return only READY. No tools.','Answer without tools','NO TOOLS: say OK','رد بدون أدوات','من غير أدوات، رد بكلمة','اكتب فقط (من غير ادوات)',
    'اختبار حسابي بدون أي أدوات. اشترينا ٣ وحدات بسعر ١٧ جنيهًا للوحدة وخصم ٦ جنيهات. ما الإجمالي؟',
    'رد دون استخدام أي أدوات','من غير اي ادوات، رد بكلمة','Calculate 4+5 without any tools.']){
    const {call,browserEnabled}=await f.select(title);
    assert.equal(browserEnabled,false,title);
    assert.equal(f.holds.at(-1),120);
    assert.deepEqual(await f.signed({action:'result',call,browser:true,detail:'open'}),{allow:false,stopped:true});
    await assert.rejects(f.signed({action:'finishOpen',call}),/forbidden/);
  }
  assert.equal(f.db.prepare('SELECT count(*) n FROM task_reviews').get().n,0);
  for(const title of ['Check this','Translate “no tools”','Explain no toolshed','No tools are installed','اشرح "بدون أدوات"',
    'اشرح «بدون أي أدوات»','طريقة بدون أي أدوات كهربائية','How do I fix a desk without any tools at home?','بدون أدواتنا تقدر تقرأ الصفحة؟']){
    const result=await f.select(title,{prompt:'No tools.',browserEnabled:false});
    assert.equal(result.browserEnabled,undefined,title);
    assert.equal(f.holds.at(-1),902);
  }
  for(const input of [undefined,12,999,100.5,'80']){
    assert.equal((await f.select('Reply without tools',{textInput:input})).browserEnabled,false);
    assert.equal(f.holds.at(-1),902);
  }
});

test('pending and approved browser work, guided page reads, GitHub and restricted gates take precedence',async t=>{
  const f=fixture(t);
  const title='Summarize. No tools.';
  await assert.rejects(f.select('Read page https://example.com/\n'+title),/forbidden/);
  f.db.exec("INSERT INTO task_reviews VALUES('r','a','job','tool','check','pending',0,1,NULL)");
  assert.equal((await f.select(title)).stopped,true);
  assert.equal(f.holds.length,0);
  f.db.exec("UPDATE task_reviews SET state='approved'");
  const approved=await f.select(title);
  assert.equal(approved.browserEnabled,undefined);
  assert.equal(f.holds.at(-1),902);
  await assert.rejects(f.signed({action:'finishOpen',call:approved.call,ticket:'r',url:'https://example.com/'}),/forbidden/);
  f.db.exec('DELETE FROM task_reviews');
  const plan=value=>f.db.prepare('UPDATE task_controls SET plan=?').run(JSON.stringify(value));
  plan({repository:'owner/project',source:'github'});
  assert.equal((await f.select(title)).repository,true);
  assert.equal(f.holds.at(-1),902);
  plan({acp:true});
  await assert.rejects(f.select(title),/forbidden/);
});

test('actual relay strips schemas and stale tool results for opted-out jobs, and keeps full reservations when tools remain',async t=>{
  const f=fixture(t),requests=[],estimates=[];
  const server=modelBridge({CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:'test',CHAT_MODEL:'base'},
    async(_,opts)=>{
      requests.push(JSON.parse(opts.body));
      return Response.json({choices:[{message:{content:'ok'}}],usage:{prompt_tokens:13,completion_tokens:2}});
    },{policy:data=>{if(data.action==='select')estimates.push(data);return f.signed(data)}});
  for(const title of ['Reply without tools','Check this']){
    f.set(title);
    const body={model:'lord-pilot',messages:[{role:'assistant',tool_calls:[{id:'old'}]},
      {role:'tool',tool_call_id:'old',content:'stale secret'},{role:'user',content:title}],
      tools:[{type:'function',function:{name:'browser',description:'x'.repeat(1024)}}],tool_choice:'auto',parallel_tool_calls:true};
    const req=Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]),{method:'POST',url:'/v1/chat/completions',
      headers:{'content-type':'application/json','x-lord-owner':f.owner}});
    const res=Object.assign(new EventEmitter(),{writeHead(status){this.status=status;return this},end(){}});
    await server.listeners('request')[0](req,res);
    assert.equal(res.status,200);
  }
  assert.doesNotMatch(JSON.stringify(requests[0]),/"tools"|"tool_calls"|"parallel_tool_calls"|"tool_choice"|stale secret/);
  assert.equal(requests[1].tools[0].function.name,'browser');
  assert.ok(estimates[0].textInput<estimates[0].estimatedInput);
  assert.deepEqual(f.holds,[estimates[0].textInput,estimates[1].estimatedInput]);
  assert.equal(f.bills.length,2);
});

test('closed arithmetic does not send the browser schema, but mixed instructions keep it',async t=>{
  const f=fixture(t);
  for(const title of ['Calculate 19 × 19 + 2. Return only the number.', 'احسبلي ١٩ × ١٩ + ٢، الناتج بس', 'What is (5+3)/4?', '٢ + ٥']){
    assert.equal((await f.select(title)).browserEnabled,false,title);
    assert.equal(f.holds.at(-1),120);
  }
  for(const title of ['Calculate 19 × 19 + 2. Then check example.com','احسب ٤+٥ وافتح الموقع','Visit 1-2.example.test','3/4 of today’s price','open https://example.com/a/2+4']){
    assert.equal((await f.select(title)).browserEnabled,undefined,title);
    assert.equal(f.holds.at(-1),902);
  }
});

import {plainInput} from '../lib/effort.mjs';
import {tokenBudget} from '../lib/token-budget.mjs';
test('reserve from stable metered first turns, preserve owner, route, freshness, headroom and actual billing',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const title='Compute 22 * 3', now=Date.now();
  const estimate=(n=5600)=>plainInput(db,'a','fresh','light',title,n,now);
  assert.equal(estimate(),5600);
  db.exec(`CREATE TABLE plans(code TEXT PRIMARY KEY); INSERT INTO plans VALUES('Starter');
    CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('a');
    CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state);
    CREATE TABLE ai_task_kind(job TEXT PRIMARY KEY,kind);
    CREATE TABLE ai_ledger(work TEXT PRIMARY KEY,owner,route,channel,input,created);
    CREATE TABLE relay_timings(work TEXT PRIMARY KEY,toolBytes);
    CREATE TABLE agent_adaptive(job TEXT PRIMARY KEY);INSERT INTO agent_adaptive VALUES('fresh');
    CREATE TABLE agent_activity(job,kind);
    CREATE TABLE agent_options(job TEXT PRIMARY KEY);`);
  const budget=tokenBudget(db,{live:true,active:true});
  for(let i=0;i<5;i++){
    assert.equal(estimate(),5600);
    const job='prev'+i, work=job+'/x';
    db.prepare("INSERT INTO agent_jobs VALUES(?,'a','complete')").run(job);
    db.prepare("INSERT INTO ai_task_kind VALUES(?,'simple')").run(job);
    db.prepare("INSERT INTO agent_adaptive VALUES(?)").run(job);
    db.prepare("INSERT INTO agent_activity VALUES(?,'agent-request'),(?,'agent-response')").run(job,job);
    db.prepare("INSERT INTO relay_timings VALUES(?,0)").run(work);
    db.prepare("INSERT INTO ai_ledger VALUES(?,'a','light','agent',?,?)").run(work,3670+i,now-i);
    db.prepare("INSERT INTO token_calls VALUES(?,'a','Starter','agent',0,1,6000,3680,'actual')").run(work);
  }
  assert.equal(estimate(),4760);
  assert.equal(estimate(7000),7000);
  for(const change of [
    "UPDATE ai_ledger SET owner='b'","UPDATE ai_ledger SET route='other'","UPDATE ai_ledger SET created=1",
    "UPDATE ai_ledger SET input=3900 WHERE work='prev1/x';UPDATE ai_ledger SET input=3040 WHERE work='prev2/x'",
    "UPDATE relay_timings SET toolBytes=42","UPDATE token_calls SET status='estimated'",
    "INSERT INTO agent_options VALUES('fresh')","INSERT INTO agent_activity VALUES('fresh','page-read')",
    "DELETE FROM agent_adaptive WHERE job='fresh'","UPDATE agent_jobs SET state='paused'"]){
    db.exec('SAVEPOINT check_sample;'+change);
    assert.equal(estimate(),5600,change);
    db.exec('ROLLBACK TO check_sample;RELEASE check_sample');
  }
  budget.override('a','Starter',5000);
  const policy={plan:'Starter',channel:'agent'};
  assert.throws(()=>budget.hold('raw','a',policy,1536,5600,now),/token_cap/);
  assert.equal(budget.hold('ok','a',policy,1536,estimate(),now),240);
  assert.equal(budget.balance('a','Starter',now).remaining,0);
  budget.settle('ok','a',{prompt_tokens:3690,completion_tokens:2},()=>{});
  assert.equal(budget.balance('a','Starter',now).remaining,1308);
});

import {instructionsSchema,saveInstructions} from '../lib/chat-extras.mjs';
test('the agent uses current account preferences without enabling tools or leaking style into repository work',async t=>{
  const f=fixture(t);
  f.db.exec("CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('a')");
  instructionsSchema(f.db);
  saveInstructions(f.db,'a',{tone:'direct',detail:'auto',body:'Prefer metric',version:0});
  const style=await f.select('Answer without tools');
  assert.equal(style.browserEnabled,false);
  assert.match(style.presentation,/Prefer metric/);
  assert.ok(f.holds.at(-1)>120);
  f.db.prepare('UPDATE task_controls SET plan=?').run(JSON.stringify({repository:'owner/project',source:'github'}));
  assert.equal((await f.select('Read repository')).presentation,undefined);
});

test('separate signed runtimes charge the right job and retire immediately on completion',async t=>{
  const f=fixture(t),scratch=randomUUID(),owner=keyOf(scratch);
  const {laneSchema}=await import('../lib/parallel-jobs.mjs');
  laneSchema(f.db);
  f.db.exec(`INSERT INTO agent_jobs VALUES('other','a','running');
    INSERT INTO ai_tasks VALUES('other','a');
    INSERT INTO work VALUES('other','Write a short poem');
    INSERT INTO task_controls VALUES('other',2,NULL)`);
  f.db.prepare("INSERT INTO task_lanes VALUES('other','a',?)").run(scratch);
  const first=await f.select('Example');
  const extra=await f.select('Example',{owner});
  assert.equal(extra.browserEnabled,false);
  assert.equal(extra.jobId,'other');assert.equal(first.jobId,'job');
  const result={action:'result',call:extra.call,usage:{total_tokens:29}};
  await assert.rejects(f.signed(result),/forbidden/);
  await f.signed({...result,owner});
  await f.signed({...result,call:first.call});
  assert.deepEqual(f.bills,['other/'+extra.call,'job/'+first.call]);
  f.db.exec("UPDATE agent_jobs SET state='complete' WHERE id='other'");
  await assert.rejects(f.select('Example',{owner}),/forbidden/);
});
