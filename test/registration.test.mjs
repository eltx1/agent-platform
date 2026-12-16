import assert from 'node:assert/strict';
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

async function fixture(t){
  const probe=createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const url='http://127.0.0.1:'+port;
  const dir=await mkdtemp(join(tmpdir(),'lord-signup-'));
  const path=join(dir,'test.sqlite');
  const app=spawn(process.execPath,['server.mjs'],{stdio:'inherit',
    env:{PORT:String(port),HOST:'127.0.0.1',APP_ORIGIN:url,DB_PATH:path}});
  let db;
  t.after(async()=>{
    db?.close();
    if(app.exitCode===null&&app.signalCode===null){
      const stopped=once(app,'exit');app.kill();await stopped;
    }
    await rm(dir,{recursive:true,force:true});
  });
  for(let i=0;i<100;i++){
    try{if((await fetch(url+'/health')).ok)break;}catch{}
    await delay(30);
  }
  db=new DatabaseSync(path);
  const counts=()=>db.prepare('SELECT (SELECT count(*) FROM users) users,(SELECT count(*) FROM sessions) sessions').get();
  async function post(route,body,{origin=url,type='application/json',cookie=''}={}){
    const headers={'Content-Type':type,Cookie:cookie};
    if(origin!==null)headers.Origin=origin;
    const res=await fetch(url+route,{method:'POST',headers,body:JSON.stringify(body)});
    if(res.status===403){
      const reason=!origin?'missing':origin==='null'?'opaque':origin!==url?'mismatch':'format';
      assert.equal(res.headers.get('x-lord-request-error'),reason);
    }
    return {status:res.status,body:await res.json(),cookie:res.headers.get('set-cookie')};
  }
  return {db,counts,post};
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
