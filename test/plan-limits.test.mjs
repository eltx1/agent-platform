import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {platform} from '../lib/platform.mjs';
import {subscriptionEvents} from '../lib/subscriptions.mjs';

const admin={id:'admin',handle:'owner'},member={id:'member',handle:'member'};
const day=86400000;
function fixture(t){
  const db=new DatabaseSync(':memory:');
  const previous=process.env.PLATFORM_ADMIN_ID;
  process.env.PLATFORM_ADMIN_ID=admin.id;
  t.after(()=>{
    db.close();
    if(previous===undefined)delete process.env.PLATFORM_ADMIN_ID;
    else process.env.PLATFORM_ADMIN_ID=previous;
  });
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-30T23:59:59.000Z')});
  db.exec(`
    CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE);
    INSERT INTO users VALUES ('admin','owner'),('member','member');
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT,mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE inference_uses(user TEXT,period TEXT,state TEXT);
    CREATE TABLE posts(id TEXT PRIMARY KEY,user TEXT,body TEXT);
  `);
  const app=platform(db,7);
  subscriptionEvents(db);
  return {db,app,limits:()=>app.entitlement(member.id),plans:()=>app.get('/api/plans'),
    write:(path,body)=>app.write('/api/admin/'+path,admin,body),
    list:query=>app.get('/api/admin',admin,new URLSearchParams(query))};
}
const starter={plan:'Starter',chat:7,agent:1,adfree:false};
const plus={plan:'Plus',chat:60,agent:3,adfree:true,monthly_cents:1200};
const assignment={handle:'member',plan:'Plus',days:30};

test('Starter always displays free with daily chats and preserves monthly tasks, old prices and existing quotas',t=>{
  const {db,limits,plans,write}=fixture(t);
  db.exec("INSERT INTO pricing VALUES('Starter',3800),('Plus',2500)");
  assert.deepEqual(plans().map(p=>[p.code,p.monthly_cents,p.chatPeriod,p.agentPeriod]),[
    ['Starter',0,'day','month'],['Plus',2500,'day','month'],['Studio',null,'day','month'],['Business',null,'day','month']
  ]);
  assert.ok(plans().every(p=>p.agentDaily===null));
  for(const bad of [{chatPeriod:'month'},{agentPeriod:'year'},{monthly_cents:1},{outputTokens:127},{outputTokens:32769}]){
    assert.throws(()=>write('plan',{...starter,...bad}),{status:400});
  }
  assert.equal(limits().agent,10);
  write('plan',{...starter,monthly_cents:0,outputTokens:128});
  assert.equal(limits().outputTokens,128);
  write('plan',{...starter,monthly_cents:null});
  assert.equal(db.prepare("SELECT monthly_cents FROM pricing WHERE plan='Starter'").get().monthly_cents,3800);
  const restarted=platform(db,100);
  assert.equal(restarted.entitlement(member.id).chat,7);
  assert.equal(restarted.entitlement(member.id).outputTokens,128);
  assert.equal(restarted.get('/api/plans')[0].monthly_cents,0);
});

test('optional daily safety cap coexists with monthly task limits and binds per-account overrides',t=>{
  const {write,limits,app,plans}=fixture(t);
  const submit=id=>app.compareWork('member',id,'compare','done');
  const monthly={...starter,agent:10};
  for(const bad of [{agentDaily:-1},{agentDaily:'1'},{agentDaily:0.5},{agentDaily:1000001},{agentPeriod:'day',agentDaily:2}]){
    assert.throws(()=>write('plan',{...monthly,...bad}),{status:400});
  }
  write('plan',{...monthly,agentDaily:1});
  write('quota',{handle:'member',agent:25});
  write('plan',monthly);
  assert.equal(plans()[0].agentDaily,1);
  assert.equal(limits().agent,25);
  assert.equal(limits().agentDailyResetAt,Date.now()+1000);
  assert.equal(limits().agentResetAt,Date.parse('2027-01-01'));
  assert.equal(submit('one'),submit('one'));
  assert.equal(limits().agentDailyUsed,1);
  assert.throws(()=>submit('two'),{status:429,code:'daily_task_cap'});
  t.mock.timers.tick(1000);
  assert.equal(limits().agentDailyUsed,0);
  assert.equal(limits().agentUsed,1);
  submit('two');
  write('quota',{handle:'member',agent:2});
  assert.throws(()=>submit('three'),{status:429,code:'monthly_cap'});
  write('quota',{handle:'member',agent:null});
  write('plan',{...monthly,agentDaily:null});
  submit('three');
  write('plan',{...monthly,agentDaily:0});
  assert.throws(()=>submit('four'),{status:429,code:'daily_task_cap'});
  write('plan',{...monthly,agentPeriod:'day'});
  assert.equal(limits().agentDaily,null);
  assert.equal(limits().agentUsed,2);
  write('plan',{...monthly,agentPeriod:'month'});
  assert.equal(limits().agentDaily,null);
  assert.equal(limits().agentUsed,3);
});

test('day and month boundaries, delayed draft admission, idempotence and exact refunds share one ledger',t=>{
  const {db,app,limits,write}=fixture(t);
  write('plan',{...starter,agentPeriod:'day'});
  db.exec(`
    CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner TEXT,created INTEGER);
    INSERT INTO inference_uses VALUES('member','2026-12-30','reserved'),('member','2026-12-30','rejected'),
      ('member','2026-12-30','uncertain'),('admin','2026-12-30','complete');
  `);
  const submit=id=>app.compareWork('member',id,'compare','done');
  assert.equal(submit('once'),submit('once'));
  assert.throws(()=>submit('other'),{status:429,code:'daily_task_cap'});
  assert.equal(limits().chatUsed,2);
  assert.equal(limits().agentUsed,1);
  assert.equal(limits().chatResetAt,Date.now()+1000);
  assert.equal(limits().agentResetAt,Date.now()+1000);
  t.mock.timers.tick(1000);
  assert.equal(limits().agentUsed,0);
  assert.equal(limits().chatUsed,0);
  db.prepare("INSERT INTO work VALUES('delayed','member','agent','draft','',?)").run(Date.now()-day);
  db.prepare("INSERT INTO agent_jobs VALUES('delayed','member',?)").run(Date.now());
  db.exec("INSERT INTO usage_agent VALUES('member','another','delayed','2026-12')");
  assert.equal(limits().agentUsed,1);
  db.exec("DELETE FROM usage_agent WHERE work='delayed'");
  assert.equal(limits().agentUsed,0);
  submit('other');
  write('member',assignment);
  write('plan',{...plus,chatPeriod:'month',agent:2});
  assert.equal(limits().agentUsed,2);
  assert.equal(limits().chatUsed,2);
  assert.equal(limits().agentResetAt,Date.parse('2027-01-01'));
  assert.equal(limits().chatResetAt,Date.parse('2027-01-01'));
  assert.throws(()=>submit('new'),{status:429,code:'monthly_cap'});
  write('plan',{...plus,chatPeriod:'day',agentPeriod:'day'});
  assert.equal(limits().chatUsed,0);
  assert.equal(limits().agentUsed,1);
  t.mock.timers.tick(day);
  assert.equal(limits().agentUsed,0);
  assert.equal(limits().chatUsed,0);
});

test('per-user answer and task limits inherit plan changes, reject invalid writes, and preserve old callers',t=>{
  const {write,limits,plans}=fixture(t);
  write('plan',{...plus,outputTokens:3200,chatPeriod:'month',agentPeriod:'day'});
  write('member',{...assignment,outputTokens:750,agent:0});
  assert.equal(limits().outputTokensOverride,750);
  assert.equal(limits().agent,0);
  write('plan',{...plus,chat:66});
  assert.equal(limits().outputTokens,750);
  assert.equal(limits().chat,66);
  assert.equal(limits().chatPeriod,'month');
  assert.equal(limits().agentPeriod,'day');
  assert.equal(plans().find(p=>p.code==='Plus').monthly_cents,1200);
  for(const bad of [{outputTokens:0},{outputTokens:3.5},{outputTokens:'200'},{outputTokens:90000}]){
    assert.throws(()=>write('quota',{handle:'member',agent:999,...bad}),{status:400});
    assert.equal(limits().agent,0);
  }
  write('quota',{handle:'member',chat:0});
  assert.equal(limits().outputTokens,750);
  assert.equal(limits().chat,0);
  write('quota',{handle:'member',outputTokens:null});
  assert.equal(limits().outputTokensOverride,null);
  assert.equal(limits().outputTokens,3200);
  assert.equal(limits().agent,3);
  write('plan',{...plus,outputTokens:null});
  assert.equal(limits().outputTokens,null);
});

test('admin listing is paged, matches literal prefixes and excludes private social data, IDs and user content',t=>{
  const {app,list,db,write}=fixture(t);
  assert.throws(()=>app.get('/api/admin',member,new URLSearchParams()),{status:403});
  assert.throws(()=>app.write('/api/admin/quota',member,{handle:'member',agent:1}),{status:403});
  assert.equal(list().accounts[0].enrolled,false);
  db.exec(`CREATE TABLE isolated_owners(owner TEXT PRIMARY KEY);
    INSERT INTO isolated_owners VALUES('member');
    INSERT INTO blocks VALUES('member','admin');
    INSERT INTO users VALUES('other','axfirst');
    INSERT INTO billing_sources VALUES('web','sample','other',1,'Studio',9999999999999);
  `);
  for(let n=0;n<85;n++)db.prepare('INSERT INTO users VALUES(?,?)').run('user_'+n,'a_'+String(n).padStart(3,'0'));
  const first=list({handle:'@A_'}),second=list({handle:'a_',after:first.next}),last=list({handle:'a_',after:second.next});
  const handles=[...first.accounts,...second.accounts,...last.accounts].map(u=>u.handle);
  assert.deepEqual(handles,Array.from({length:85},(_,i)=>'a_'+String(i).padStart(3,'0')));
  assert.equal(last.next,null);
  const account=list({handle:'member'}).accounts[0];
  assert.equal(account.enrolled,true);
  for(const key of ['id','blocked','work','prompt','user'])assert.equal(Object.hasOwn(account,key),false);
  assert.deepEqual(first.planCounts,{Starter:87,Plus:0,Studio:1,Business:0});
  write('member',{...assignment,handle:'axfirst',days:1});
  assert.deepEqual(list().planCounts,{Starter:87,Plus:1,Studio:0,Business:0});
  t.mock.timers.tick(day);
  assert.deepEqual(list().planCounts,{Starter:87,Plus:0,Studio:1,Business:0});
});

test('decline and approval require the current request and admin rights, with an audit trail',t=>{
  const {app,list,write,limits}=fixture(t);
  const request=plan=>app.write('/api/subscription',member,{plan});
  const decline={handle:member.handle,plan:'Plus'};
  request('Plus');
  assert.throws(()=>app.write('/api/admin/decline',member,decline),{status:403});
  request('Studio');
  assert.throws(()=>write('decline',decline),{status:409});
  assert.throws(()=>write('member',{...assignment,requested:'Plus'}),{status:409});
  assert.equal(limits().requested,'Studio');
  write('decline',{...decline,plan:'Studio'});
  assert.equal(limits().requested,null);
  assert.equal(limits().code,'Starter');
  assert.equal(list().audit[0].action,'decline');
  request('Plus');
  write('member',{...assignment,requested:'Plus'});
  assert.equal(limits().code,'Plus');
  assert.deepEqual(list().requests,[]);
});
