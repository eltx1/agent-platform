import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {monitor} from '../lib/monitor.mjs';
import {operations} from '../lib/operations.mjs';

const root={id:'secret-admin'};
const admin=u=>u?.id===root.id;
function fixture(t,{live=true}={}){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE audit(actor TEXT,action TEXT,target TEXT,created INTEGER);
    CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE agent_jobs(id TEXT, owner TEXT,state TEXT,created INTEGER,updated INTEGER);
    CREATE TABLE agent_wait(job TEXT,reason TEXT);`);
  let time=1700000000000;
  const logs=[];
  const snapshot={automatic:true,accounts:7,enrolled:7,policy:{paused:false},worker:{online:true},
    runtime:{availableMiB:3000,cpuPressure:false,credentials:'secret-credential'},sessions:'secret-session'};
  const options={admin,operatorId:root.id,live,autoStart:false,now:()=>time,
    status:async u=>{assert.ok(admin(u));return snapshot},log:msg=>logs.push(msg)};
  const service=monitor(db,options);
  const read=()=>service.read(root);
  const write=data=>service.write(root,data);
  const step=async(ms=15000)=>{time+=ms;await service.sample();return read()};
  return {db,snapshot,service,logs,step,read,write,options};
}
const names=data=>data.items.map(x=>x.signal).sort();

test('monitor rejects guests and forged roles, validates policy strictly and rolls back failed audit writes',t=>{
  const {service,db,read,write}=fixture(t);
  const settings={...read().policy,action:'settings',errorLimit:12};
  for(const u of [null,{id:'other',admin:true}]){
    assert.throws(()=>service.read(u),{status:403});
    assert.throws(()=>service.write(u,settings),{status:403});
  }
  for(const data of [null,{},[],{action:'ack',id:0},{...settings,webhook:'https://example.org/'},
    {...settings,version:-1},{...settings,errorLimit:0},{...settings,memoryMiB:'500'},
    {...settings,waitSeconds:1.5},{...settings,waitSeconds:86401}]){
    assert.throws(()=>write(data),{status:400});
  }
  db.exec("CREATE TRIGGER no_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT,'error'); END");
  assert.throws(()=>write(settings),/error/);
  assert.equal(read().policy.version,0);
  db.exec('DROP TRIGGER no_audit');
  assert.equal(write(settings).policy.version,1);
  assert.throws(()=>write(settings),{status:409});
  assert.equal(db.prepare("SELECT count(*) AS n FROM audit WHERE action='alert-settings'").get().n,1);
});

test('incidents deduplicate, survive restarts and stay open after acknowledgment until observed recovery',async t=>{
  const {db,snapshot,logs,step,read,write,options}=fixture(t);
  assert.ok(read().stale);
  assert.equal((await step()).stale,false);
  snapshot.worker.online=false;
  snapshot.runtime.availableMiB=900;
  snapshot.runtime.cpuPressure=true;
  assert.equal((await step()).open,0);
  const opening=await step();
  assert.deepEqual(names(opening),['cpu','memory','worker']);
  assert.equal(opening.critical,1);
  const id=opening.items[0].id;
  assert.equal(write({action:'ack',id}).unread,2);
  assert.throws(()=>write({action:'ack',id}),{status:409});
  assert.equal((await step()).open,3);
  const restarted=monitor(db,options);
  await restarted.sample();
  assert.equal(restarted.read(root).items[0].id,id);
  assert.equal(restarted.read(root).unread,2);
  assert.equal(logs.length,3);
  snapshot.worker.online=true;
  snapshot.runtime={availableMiB:2200,cpuPressure:false};
  assert.equal((await step()).open,0);
  assert.equal(read().history.length,3);
  assert.equal(logs.length,6);
  assert.throws(()=>write({action:'ack',id}),{status:409});
  assert.doesNotMatch(JSON.stringify([read(),logs]),/secret-/);
  snapshot.worker.online=false;
  await step();
  const recurrence=await step();
  assert.notEqual(recurrence.items[0].id,id);
  assert.equal(recurrence.unread,1);
});

test('broker and status outages cannot falsely clear memory warnings or leak provider exception details',async t=>{
  const {db,snapshot,step,options,logs}=fixture(t);
  snapshot.runtime.availableMiB=100;
  await step();await step();
  snapshot.runtime=null;
  await step();
  assert.deepEqual(names(await step()),['broker','memory']);
  const offline=monitor(db,{...options,status:async()=>{throw Error('secret-provider')}});
  await offline.sample();
  assert.deepEqual(names(offline.read(root)),['broker','memory','telemetry']);
  assert.doesNotMatch(JSON.stringify([logs,offline.read(root)]),/secret-/);
  snapshot.runtime={availableMiB:6000};
  snapshot.automatic=false;
  assert.deepEqual(names(await step()),['isolation']);
  snapshot.automatic=true;snapshot.enrolled=6;
  assert.equal((await step()).items[0].value,1);
  snapshot.enrolled=7;
  assert.equal((await step()).open,0);
});

test('critical isolation alert uses live operations aggregates and never discloses identities',async t=>{
  const {db,options}=fixture(t);
  db.exec("INSERT INTO users VALUES('secret-tenant')");
  const control=operations(db,{admin,routing:{},browser:{waiting:()=>0}});
  const service=monitor(db,{...options,status:control.status});
  await service.sample();
  assert.deepEqual(names(service.read(root)),['isolation']);
  assert.doesNotMatch(JSON.stringify(service.read(root)),/secret-/);
});

test('queue warnings exclude private login and a deliberate pause, uncertain tasks age out after one hour',async t=>{
  const {db,snapshot,step,options}=fixture(t);
  const time=options.now();
  const insert=db.prepare("INSERT INTO agent_jobs VALUES(?,'secret-member',?,?,?)");
  insert.run('secret-auth','queued',time-600000,time);
  db.exec("INSERT INTO agent_wait VALUES('secret-auth','privacy-wait')");
  assert.equal((await step()).open,0);
  insert.run('secret-work','queued',time-360000,time);
  insert.run('secret-check','uncertain',time,time);
  const data=await step();
  assert.deepEqual(names(data),['queue','uncertain']);
  assert.doesNotMatch(JSON.stringify(data),/secret-/);
  snapshot.policy.paused=true;
  assert.deepEqual(names(await step()),['uncertain']);
  assert.equal((await step(3600000)).open,0);
});

test('error bursts are bounded per minute, non-live mode skips tenant signals, history remains finite',async t=>{
  const {service,read,write,step,db}=fixture(t,{live:false});
  write({action:'settings',...read().policy,errorLimit:2});
  for(let i=0;i<105;i++){
    service.failure();
    assert.equal((await step()).open,0);
    service.failure();
    assert.deepEqual(names(await step()),['errors']);
    assert.equal((await step(60000)).open,0);
  }
  assert.equal(read().history.length,30);
  assert.equal(db.prepare('SELECT count(*) AS n FROM monitor_incidents').get().n,100);
});

test('automatic sampling without page views, staleness and stoppage',async t=>{
  t.mock.timers.enable({apis:['setInterval']});
  const {db,options,snapshot,step}=fixture(t);
  let calls=0;
  const service=monitor(db,{...options,autoStart:true,status:async()=>{calls++;return snapshot}});
  await Promise.resolve();
  assert.equal(calls,1);
  assert.equal(service.read(root).stale,false);
  await step(46000);
  assert.equal(service.read(root).stale,true);
  snapshot.enrolled=0;
  t.mock.timers.tick(15000);
  await Promise.resolve();
  assert.equal(calls,2);
  assert.equal(service.read(root).critical,1);
  service.stop();
  t.mock.timers.tick(15000);
  assert.equal(calls,2);
});

test('duplicate samples are coalesced and late results after shutdown are discarded',async t=>{
  const {db,options,snapshot}=fixture(t);
  let resolve,calls=0;
  const service=monitor(db,{...options,status:()=>new Promise(done=>{calls++;resolve=done})});
  const pending=service.sample();
  await service.sample();
  assert.equal(calls,1);
  service.stop();
  resolve({...snapshot,enrolled:0});
  await pending;
  assert.equal(service.read(root).open,0);
  assert.equal(service.read(root).checked,null);
});

test('an open admin panel reports lost connectivity, alerts only after repeated failures and stops on navigation',async t=>{
  const {watchMonitor}=await import('../public/monitor.js');
  t.mock.timers.enable({apis:['setTimeout']});
  const sent=[],reports=[];
  const prior=Object.getOwnPropertyDescriptors(globalThis);
  class MockNotification {
    static permission='granted';
    static requestPermission(){}
    constructor(title,details){sent.push({title,...details})}
  }
  for(const [k,value] of Object.entries({window:{isSecureContext:true,Notification:MockNotification},
    Notification:MockNotification,localStorage:{getItem:()=>'on'}})){
    Object.defineProperty(globalThis,k,{value,configurable:true});
    t.after(()=>{if(prior[k])Object.defineProperty(globalThis,k,prior[k]);else delete globalThis[k]});
  }
  let active=true,attempts=0;
  watchMonitor({root:{},active:()=>active,tr:(ar,en)=>en,notify:()=>{},onChange:x=>reports.push(x),
    request:async()=>{attempts++;throw Error('secret-network')}});
  await Promise.resolve();
  assert.equal(reports.at(-1).stale,true);
  assert.equal(sent.length,0);
  t.mock.timers.tick(15000);
  await Promise.resolve();
  assert.equal(sent.length,1);
  assert.match(sent[0].body,/connection/);
  assert.doesNotMatch(JSON.stringify([sent,reports]),/secret-/);
  t.mock.timers.tick(15000);
  await Promise.resolve();
  assert.equal(sent.length,1);
  active=false;
  t.mock.timers.tick(15000);
  assert.equal(attempts,3);
});
