import assert from 'node:assert/strict';
import { scryptSync } from 'node:crypto';
import { registrationPolicy } from '../lib/registration-policy.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const credentials={handle:'local.member',password:'local-test-pass'};

async function waitForServer(app,url){
  // CI starts many fixtures concurrently. Never proceed to credential checks
  // or create the SQLite file if the child hasn't actually finished startup.
  const timeout=20000,deadline=performance.now()+timeout;
  let last;
  for(;;){
    if(app.exitCode!==null||app.signalCode!==null){
      throw new Error(`Registration server exited before readiness (${app.signalCode??'code '+app.exitCode})`);
    }
    const remaining=Math.ceil(deadline-performance.now());
    if(remaining<=0)throw new Error(`Registration server not ready after ${timeout} ms`,{cause:last});
    try{
      const response=await fetch(url+'/health',{
        redirect:'error',signal:AbortSignal.timeout(Math.min(1000,remaining))
      });
      const health=await response.json();
      if(response.status===200&&health?.status==='ok')return;
      last=new Error(`Unexpected /health response (HTTP ${response.status})`);
    }catch(error){last=error}
    await delay(Math.max(0,Math.min(50,deadline-performance.now())));
  }
}

async function fixture(t,env={}){
  const probe=createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const url='http://127.0.0.1:'+port;
  const dir=await mkdtemp(join(tmpdir(),'lord-signup-'));
  const path=join(dir,'test.sqlite');
  const app=spawn(process.execPath,['server.mjs'],{stdio:'inherit',
    env:{...env,PORT:String(port),HOST:'127.0.0.1',APP_ORIGIN:url,DB_PATH:path}});
  let db;
  t.after(async()=>{
    db?.close();
    if(app.pid!==undefined&&app.exitCode===null&&app.signalCode===null){
      const stopped=once(app,'exit');app.kill();await stopped;
    }
    await rm(dir,{recursive:true,force:true});
  });
  await once(app,'spawn');
  await waitForServer(app,url);
  db=new DatabaseSync(path);
  const counts=()=>db.prepare('SELECT (SELECT count(*) FROM users) users,(SELECT count(*) FROM sessions) sessions').get();
  async function post(route,body,{origin=url,type='application/json',cookie=''}={}){
    const headers={'Content-Type':type,Cookie:cookie};
    if(origin!==null)headers.Origin=origin;
    const res=await fetch(url+route,{method:'POST',headers,body:JSON.stringify(body)});
    if(res.status===403&&route!=='/api/admin/registration'&&(origin!==url||type!=='application/json')){
      const reason=!origin?'missing':origin==='null'?'opaque':origin!==url?'mismatch':'format';
      assert.equal(res.headers.get('x-lord-request-error'),reason);
    }
    return {status:res.status,body:await res.json(),cookie:res.headers.get('set-cookie')};
  }
  const get=async(route,cookie='')=>fetch(url+route,{headers:{Cookie:cookie}});
  return {db,counts,post,get};
}

test('connection checks require the same origin and JSON as credentials and never create accounts or sessions',async t=>{
  const {post,counts}=await fixture(t);
  for(const path of ['/api/register','/api/login']){
    for(const body of [{check:true},credentials]){
      for(const options of [{origin:'https://example.invalid'},{origin:'null'},{origin:null},{type:'text/plain'}]){
        assert.deepEqual(await post(path,body,options),{status:403,body:{error:'origin'},cookie:null});
      }
    }
    for(const body of [null,[],{check:'true'},{check:null},{check:true,language:null},
      {check:true,...credentials},{check:false,...credentials}]){
      assert.deepEqual(await post(path,body),{status:400,body:{error:'invalid'},cookie:null});
    }
    assert.deepEqual(await post(path,{check:true}),{status:200,body:{ok:true,ready:true},cookie:null});
  }
  assert.deepEqual({...counts()},{users:0,sessions:0});
});

test('the bounded check budget cannot use up signup or login attempts',async t=>{
  const {post,counts}=await fixture(t);
  for(let i=0;i<60;i++)assert.equal((await post('/api/register',{check:true})).status,200);
  assert.deepEqual(await post('/api/login',{check:true}),{status:429,body:{error:'too_many'},cookie:null});
  assert.equal((await post('/api/register',credentials)).status,200);
  assert.equal((await post('/api/login',credentials)).status,200);
  assert.deepEqual({...counts()},{users:1,sessions:2});
});

test('failed session creation rolls back signup, and a retry creates exactly one account',async t=>{
  const {db,post,counts}=await fixture(t);
  db.exec("CREATE TRIGGER reject_session BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'test failure'); END");
  assert.deepEqual(await post('/api/register',credentials),{status:500,body:{error:'server_error'},cookie:null});
  assert.deepEqual({...counts()},{users:0,sessions:0});
  db.exec('DROP TRIGGER reject_session');
  const signup=await post('/api/register',credentials);
  assert.equal(signup.status,200);
  assert.match(signup.cookie,/^workspace=[a-f0-9]{64};/);
  const cookie=signup.cookie.split(';')[0];
  assert.deepEqual(await post('/api/register',credentials),{status:409,body:{error:'handle_used'},cookie:null});
  assert.deepEqual(await post('/api/login',{check:true},{cookie}),{status:200,body:{ok:true,ready:true},cookie:null});
  for(const language of [null,'fr'])assert.equal((await post('/api/preferences/language',{language},{cookie})).status,400);
  assert.equal(db.prepare('SELECT count(*) n FROM account_languages').get().n,0);
  assert.deepEqual({...counts()},{users:1,sessions:1});
});

test('active editing renews a member cookie and single-device logout never discloses a session or logs out siblings',async t=>{
  const {post,db}=await fixture(t);
  const day=86400000;
  const first=await post('/api/register',credentials);
  assert.match(first.cookie,/HttpOnly; SameSite=Lax; Max-Age=7776000/);
  const one=first.cookie.split(';')[0];
  const when=Date.now()-20*day;
  db.prepare('UPDATE signins SET started=?,last_seen=?').run(when,when);
  db.prepare('UPDATE sessions SET expires=?').run(when+90*day);
  const active=await post('/api/lord',{action:'list',kind:'memory'},{cookie:one});
  assert.equal(active.status,200);
  assert.ok(active.cookie.startsWith(one+';'));
  assert.match(active.cookie,/Max-Age=7776000/);
  const two=(await post('/api/login',credentials)).cookie.split(';')[0];
  const three=(await post('/api/login',credentials)).cookie.split(';')[0];
  const other=(await post('/api/register',{...credentials,handle:'second.member'})).cookie.split(';')[0];
  const accounts=(cookie,data={action:'list'})=>post('/api/account/sessions',data,{cookie});
  const {body:{items}}=await accounts(one);
  assert.equal(items.length,3);
  assert.ok(items[0].current&&!items[0].deviceId);
  const stored=db.prepare('SELECT token FROM sessions').all().map(x=>x.token);
  for(const raw of [one,two,three,other,...stored])assert.ok(!JSON.stringify(items).includes(raw));
  const revoke={action:'revoke',deviceId:items[1].deviceId,confirm:true};
  assert.equal((await accounts(other,revoke)).status,404);
  assert.equal((await accounts(two,revoke)).status,404);
  assert.equal((await accounts(one,{...revoke,confirm:false})).status,400);
  assert.equal((await accounts(one,revoke)).body.items.length,2);
  assert.equal((await accounts(one,revoke)).status,404);
  assert.deepEqual([(await accounts(two)).status,(await accounts(three)).status].sort(),[200,401]);
  assert.equal((await accounts(other)).body.items.length,1);
  assert.equal((await accounts(one,{action:'revokeOthers',confirm:true})).body.items.length,1);
  assert.equal((await accounts(two)).status,401);
  assert.equal((await accounts(three)).status,401);
});

test('Google-only defaults survive loss of configuration. Explicit choice persists when Google returns',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('CREATE TABLE audit(actor,action,target,created)');
    assert.deepEqual(registrationPolicy(db,false).get(),{passwordSignup:true,revision:0});
    assert.deepEqual(registrationPolicy(db,true).get(),{passwordSignup:false,revision:1});
    const disabled=registrationPolicy(db,false);
    assert.deepEqual(disabled.get(),{passwordSignup:false,revision:1});
    disabled.set('owner',{passwordSignup:true,revision:1});
    assert.deepEqual(registrationPolicy(db,true).get(),{passwordSignup:true,revision:2});
  }finally{db.close()}
});

test('only the admin may change ordinary signup. Existing logins work and updates are audited and revision checked',async t=>{
  const {db,counts,get,post}=await fixture(t,{GOOGLE_CLIENT_ID:'local-client',PLATFORM_ADMIN_ID:'owner'});
  const path='/api/admin/registration';
  const signup=()=>post('/api/register',credentials);
  const salt='fixture';
  db.prepare('INSERT INTO users(id,handle,salt,hash) VALUES(?,?,?,?)')
    .run('owner','owner',salt,scryptSync(credentials.password,salt,64).toString('hex'));
  const login=async(handle='owner')=>(await post('/api/login',{...credentials,handle})).cookie.split(';')[0];
  const change={passwordSignup:true,revision:1};
  assert.equal((await get(path)).status,403);
  assert.equal((await post(path,change)).status,403);
  assert.deepEqual(await signup(),{status:403,body:{error:'signup_closed'},cookie:null});
  assert.equal((await (await get('/api/state')).json()).passwordSignup,false);
  assert.deepEqual({...counts()},{users:1,sessions:0});
  const admin={cookie:await login()};
  assert.deepEqual(await (await get(path,admin.cookie)).json(),{passwordSignup:false,revision:1});
  assert.equal((await post(path,change,{...admin,origin:'https://example.invalid'})).status,403);
  assert.equal((await post(path,{...change,passwordSignup:'true'},admin)).status,400);
  const race=await Promise.all([post(path,change,admin),post(path,change,admin)]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const member=(await signup()).cookie.split(';')[0];
  assert.equal((await get(path,member)).status,403);
  const close={passwordSignup:false,revision:2};
  assert.equal((await post(path,close,{cookie:member})).status,403);
  assert.equal((await post(path,close,admin)).status,200);
  assert.equal((await signup()).status,403);
  assert.match(await login(credentials.handle),/^workspace=/);
  assert.equal((await (await get('/api/state',member)).json()).user.handle,credentials.handle);
  assert.deepEqual(db.prepare("SELECT actor,target FROM audit WHERE action='password-signup' ORDER BY id").all()
    .map(row=>({...row})),[{actor:'owner',target:'on'},{actor:'owner',target:'off'}]);
});

test('the administrator can pause all new accounts without a Google client and reopen enrollment',async t=>{
  const {db,get,post}=await fixture(t,{PLATFORM_ADMIN_ID:'owner'});
  const path='/api/admin/registration';
  db.prepare('INSERT INTO users(id,handle,salt,hash) VALUES(?,?,?,?)')
    .run('owner','owner','salt',scryptSync(credentials.password,'salt',64).toString('hex'));
  const owner=()=>post('/api/login',{...credentials,handle:'owner'});
  const admin={cookie:(await owner()).cookie.split(';')[0]};
  assert.deepEqual(await (await get(path,admin.cookie)).json(),{passwordSignup:true,revision:0});
  assert.equal((await post(path,{passwordSignup:false,revision:0},admin)).status,200);
  assert.equal((await post('/api/register',credentials)).status,403);
  assert.equal((await owner()).status,200);
  assert.equal((await post(path,{passwordSignup:true,revision:1},admin)).status,200);
  assert.equal((await post('/api/register',credentials)).status,200);
});
