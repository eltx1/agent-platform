import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {evaluationLink} from '../lib/evaluation-link.mjs';
import {applyComboChange,connectionInventory,exchange,finishLab,init,labDefaults,labLimits,labReport,
  labSummary,reserveLab,routeOrder,syncLab} from '../lib/model-evals.mjs';
import {stage} from '../lib/operator-pools.mjs';
import {priceSchema,writeTariff} from '../lib/price-evidence.mjs';

const target='b'.repeat(64),token='a'.repeat(64),bound='c'.repeat(64),operator={id:'operator'};
const command={action:'admitChat',target,token,revision:1,acknowledged:true};
async function setup(t,{legacy=false,experiment=false}={}){
  let clock=routeOrder.requested+15000,admin=operator.id;
  t.mock.method(Date,'now',()=>clock);
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE audit(actor,action,target,created); CREATE TABLE free_routes(route TEXT)');
  if(legacy)db.exec(`CREATE TABLE combo_request(slot INTEGER PRIMARY KEY,id TEXT,target TEXT,token TEXT,until INTEGER,result TEXT);
    INSERT INTO combo_request VALUES(1,'old','target','token',9999999999999,NULL)`);
  priceSchema(db);
  const api=evaluationLink(db,'demo',undefined,undefined,user=>user.id===admin);
  const model=experiment?routeOrder.candidate:'lab/some-future-version';
  const rules={...labDefaults},rounds=rules.rounds;
  const trials=Array.from({length:rounds},()=>Object.keys(labLimits).map(kind=>({
    kind,score:1,calls:1,nanoUSD:0,priced:0,metered:1,ms:2,input:1,output:1
  }))).flat();
  const run={id:randomUUID(),state:'done',started:clock-500,updated:clock,rounds,baseline:null,
    ...labSummary(trials,rounds,rules)};
  const row={target,model,staged:true,chat:false,agent:false,bound,usable:[],connections:1,automatic:false,
    admit:['chat','agent'],permit:{chat:1,agent:1,until:clock+86400000*rules.days},run};
  const inventory={model,fingerprint:bound,windows:[{at:clock,reset:null,percent:70}],routes:['lord-lab']};
  const lab={version:1,token,guard:true,armed:true,staging:true,fallbackOff:true,globalFallback:false,
    remaining:1,rules,total:1,candidates:[row],holds:[]};
  const report={chat:2,agent:1,remaining:0,connected:1,removedChat:0,removedAgent:0,removedAccounts:0,lab,targets:[inventory]};
  if(experiment){
    report.orderVersion=routeOrder.revision;
    row.ordered=true;
    lab.rollout={revision:1,primary:'present',secondary:'testing',chat:true,agent:true,
      secondaryChat:false,secondaryAgent:false,trials:1,passed:1};
  }
  const pulse=async(payload=report,advance=1)=>{
    clock+=advance;
    return exchange('demo',payload,(_,o)=>Response.json(api.accept(JSON.parse(o.body))));
  };
  await pulse();
  api.command(operator,{action:'arm',acknowledged:true});
  const status=()=>api.status().lab;
  if(!experiment){
    writeTariff(db,{model,fingerprint:bound,from:clock-1000,until:clock+900000,input:0,output:0,cached:0,
      source:'Free tier confirmation'},operator.id,api.status(),clock);
    api.command(operator,{action:'authorize',target,tariff:status().candidates[0].tariff,
      acknowledged:true,revision:0,enabled:true});
  }
  const queue=(patch={},user=operator)=>api.command(user,{...command,...patch});
  return {api,db,pulse,report,lab,row,inventory,queue,status,rotate:()=>{admin='other'},advance:n=>{clock+=n}};
}

for(const [action,channel] of [['admitChat','chat'],['admitAgent','agent']]){
  test(action+' preserves a private, authenticated command through dispatch and signed acknowledgment',async t=>{
    const {pulse,queue,lab,row,status,db}=await setup(t,{legacy:true});
    assert.equal(status().change.result,'rejected');
    assert.deepEqual(status().candidates[0].admit,['chat','agent']);
    assert.equal(queue({action}).lab.change.result,'pending');
    assert.throws(()=>queue(),{status:409});
    assert.equal((await pulse(undefined,0)).change,undefined);
    const reply=await pulse();
    const {id,until}=reply.change;
    assert.deepEqual(reply.change,{action,id,until,target,token});
    assert.equal(reply.permits[0].admission,true);
    assert.equal((await pulse()).change.id,id);
    assert.equal(status().change.result,'pending');
    assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE action=? AND actor=?").get('combo-'+action,operator.id).n,1);
    row[channel]=true;
    row.staged=false;
    row.usable=[channel];
    lab.token='f'.repeat(64);
    lab.receipt={id,result:'changed'};
    assert.equal((await pulse()).change,undefined);
    assert.equal(status().change.result,'changed');
    assert.equal(status().candidates[0].admit.includes(channel),false);
    assert.throws(()=>queue({action,token:lab.token}),{status:403});
  });
}

test('requires a current operator, exact acknowledgement, fresh revision and token, and no competing tests',async t=>{
  const {queue,api,row,status,pulse}=await setup(t);
  for(const patch of [{acknowledged:false},{confirm:true},{model:'override'},{action:'admitAll'}])
    assert.throws(()=>queue(patch),{status:400});
  assert.throws(()=>queue({},{id:'another-user'}),{status:403});
  assert.throws(()=>queue({revision:0}),{status:409});
  assert.throws(()=>queue({token:'e'.repeat(64)}),{status:409});
  api.command(operator,{action:'start',target,seen:row.run.id,rounds:2,acknowledged:true});
  assert.equal(status().candidates[0].pending,'start');
  assert.throws(()=>queue(),{status:403});
  assert.ok(!(await pulse()).permits[0].admission);
});

test('stale, ambiguous, unsupported and incomplete evidence cannot create admission authority',async t=>{
  const {report,pulse,status,queue,advance}=await setup(t);
  for(const patch of [
    (s,r)=>{delete r.admit},(s,r)=>{r.admit=['chat','unsupported']},(s,r)=>{r.admit=['chat','chat']},
    (s,r)=>{r.admit=['agent']},(s,r)=>{r.automatic=true},(s,r)=>{r.incident=true},(s,r)=>{r.connections=2},
    (s,r)=>{r.run.chatOk=false},(s,r)=>{r.run.chat=10},(s,r)=>{r.run.nanoUSD=1},
    (s,r)=>{r.run.graded--},(s,r)=>{r.run.state='running'},(s,r)=>{r.run.byKind.invoice[4]=1},
    (s,r)=>{r.run.byKind.tools[7]='unverified'},(s,r)=>{r.run.calls=0},(s,r)=>{r.run.score=null},
    (s,r)=>{r.permit.chat=0},(s,r)=>{r.permit.until=Date.now()-1},(s,r)=>{r.run.updated++},
    s=>{s.lab.rules.days--},s=>{s.lab.guard=false},s=>{s.lab.total++},s=>{s.lab.armed=false},
    s=>{s.lab.fallbackOff=false},s=>{s.lab.globalFallback=true},s=>{s.targets.push(s.targets[0])},
    s=>{s.targets[0].incomplete=true},s=>{s.targets[0].uncertain=true},s=>{s.targets[0].tariff={}},
    s=>{s.targets[0].windows[0].percent=0},s=>{s.targets[0].windows[0].reset=Date.now()-1},
    (s,r)=>{s.lab.holds=[{target,model:r.model,at:Date.now(),channels:['agent']}]},
    (s,r)=>{s.lab.total++;s.lab.candidates.push({...r,target:'f'.repeat(64)})}
  ]){
    const sample=structuredClone(report);
    patch(sample,sample.lab.candidates[0]);
    await pulse(sample);
    assert.ok(!status().candidates[0]?.admit?.includes('chat'),String(patch));
    assert.throws(()=>queue(),{status:403},String(patch));
  }
  await pulse();
  advance(600001);
  assert.throws(()=>queue(),{status:503});
});

test('direct route, credential and alias reservations take precedence over signed grades',async t=>{
  const {db,queue,status,row}=await setup(t);
  for(const route of ['chat','lord-ir-simple',row.model]){
    db.prepare('INSERT INTO free_routes VALUES(?)').run(route);
    assert.throws(()=>queue(),{status:403});
    if(route!==row.model)assert.deepEqual(status().candidates[0].admit,['agent']);
    db.exec('DELETE FROM free_routes');
  }
  db.exec('CREATE TABLE free_route_binding(fingerprint TEXT)');
  db.prepare('INSERT INTO free_route_binding VALUES(?)').run(bound);
  assert.throws(()=>queue(),{status:403});
});

for(const [cause,revoke] of Object.entries({
  'operator rotation':f=>f.rotate(),
  'pause':f=>f.api.command(operator,{action:'pause',acknowledged:true}),
  'tariff revocation':f=>f.db.exec('UPDATE ai_tariffs SET revoked=1'),
  'conflicting paid price':f=>f.db.exec(`INSERT INTO ai_tariffs(resolved,fingerprint,since,until,prompt,completion,cache,source,author,added)
    SELECT resolved,fingerprint,since,until,1,0,0,source,author,added FROM ai_tariffs`),
  'new authorization revision':f=>f.api.command(operator,{action:'rules',rules:labDefaults,revision:1,acknowledged:true}),
  'replacement test':f=>{f.row.run.id=randomUUID()},
  'token drift':f=>{f.lab.token='e'.repeat(64)},
  'quota exhaustion':f=>{f.inventory.windows[0].percent=0},
  'withdrawn channel':f=>{f.row.admit=[]},
  'removed approval':f=>f.db.exec('DELETE FROM benchmark_authority'),
  'missing admission snapshot':f=>f.db.exec('DELETE FROM combo_admission'),
  'missing lab':f=>{delete f.report.lab}
})){
  test('dispatch refuses '+cause,async t=>{
    const f=await setup(t);
    f.queue();
    assert.throws(()=>f.api.command(operator,{action:'start',target,seen:f.row.run.id,rounds:2,acknowledged:true}),{status:409});
    revoke(f);
    assert.equal((await f.pulse()).change,undefined);
    assert.equal(f.db.prepare('SELECT result FROM combo_request').get().result,'rejected');
  });
}

test('a temporary release probe cannot mint a regular approved combo permit',async t=>{
  const {queue,pulse,status}=await setup(t,{experiment:true});
  const reply=await pulse();
  assert.equal(reply.permits[0].target,target);
  assert.equal(reply.permits[0].admission,undefined);
  assert.deepEqual(status().candidates[0].admit,[]);
  assert.throws(()=>queue({revision:0}),{status:403});
});

test('two isolated stores move a qualified pin into one selected channel at a time and reconcile signed receipts',async t=>{
  let now=routeOrder.expires+60000;
  t.mock.method(Date,'now',()=>now);
  const router=new DatabaseSync(':memory:'),web=new DatabaseSync(':memory:');
  t.after(()=>{router.close();web.close()});
  router.exec(`CREATE TABLE combos(id TEXT PRIMARY KEY,name TEXT UNIQUE,data TEXT,sort_order,created_at,updated_at,context_cache_protection);
    CREATE TABLE provider_connections(id TEXT PRIMARY KEY,provider TEXT,is_active INTEGER);
    CREATE TABLE key_value(namespace,key,value);
    INSERT INTO provider_connections VALUES('live-pin','base',1),('private-pin','candidate',1);
    INSERT INTO key_value VALUES('feature_flags','OMNIROUTE_EMERGENCY_FALLBACK','false');`);
  const put=(name,model,pin)=>{
    const step={id:randomUUID(),model,kind:'model',weight:1,connectionId:pin,allowedConnectionIds:[pin]};
    router.prepare('INSERT INTO combos VALUES(?,?,?,1,0,0,1)').run(name,name,JSON.stringify({name,strategy:'auto',models:[step]}));
  };
  put('chat','base/conversation','live-pin');
  put('agent','base/automation','live-pin');
  stage(router);
  const model='candidate/new-model';
  put('lord-lab',model,'private-pin');
  init(router);
  web.exec('CREATE TABLE audit(actor,action,target,created)');
  priceSchema(web);
  const api=evaluationLink(web,'demo',undefined,undefined,u=>u.id===operator.id);
  const get=()=>api.status().lab.candidates.find(r=>r.model===model);
  async function pulse(){
    now+=100;
    const report={chat:1,agent:1,remaining:0,connected:2,removedChat:0,removedAgent:0,removedAccounts:0,
      targets:connectionInventory(router),lab:labReport(router)};
    const reply=await exchange('demo',report,(_,o)=>Response.json(api.accept(JSON.parse(o.body))));
    const blocked=new Set(reply.protected);
    syncLab(router,reply.lab,now,reply.armLab,blocked,reply.rules,reply.permits);
    if(reply.change)return applyComboChange(router,reply.change,now,blocked);
  }
  await pulse();
  const {target,bound}=get();
  writeTariff(web,{model,fingerprint:bound,from:now-1000,until:now+900000,input:0,output:0,cached:0,
    source:'Free tier confirmation'},operator.id,api.status(),now);
  api.command(operator,{action:'authorize',target,tariff:get().tariff,revision:0,acknowledged:true,enabled:true});
  api.command(operator,{action:'arm',acknowledged:true});
  await pulse();
  for(let i=0;i<labDefaults.rounds*Object.keys(labLimits).length;i++){
    const job=reserveLab(router);
    assert.equal(job.target,target);
    assert.ok(finishLab(router,job,{kind:job.kind,round:job.round,score:1,calls:1,ms:5,
      input:1,output:1,metered:1,priced:0,nanoUSD:0}));
  }
  await pulse();
  assert.deepEqual(get().admit,['chat','agent']);
  for(const action of ['admitAgent','admitChat']){
    const {revision,token}=api.status().lab;
    api.command(operator,{target,token,revision,action,acknowledged:true});
    assert.equal(await pulse(),'changed');
    assert.equal(api.status().lab.change.result,'pending');
    assert.equal(await pulse(),undefined);
    assert.equal(api.status().lab.change.result,'changed');
    assert.equal(get().staged,false);
    assert.equal(get().agent,true);
    assert.equal(get().chat,action==='admitChat');
    assert.doesNotMatch(JSON.stringify(api.status()),/private-pin|live-pin/);
  }
  assert.deepEqual(get().admit,[]);
});
