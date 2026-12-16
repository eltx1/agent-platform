import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

const origin='https://workspace.test';
const alice={handle:'fixture.alice',password:'synthetic-test-password'};
const bob={handle:'fixture.bob',password:'different-fixture-password'};

async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'lord-tenant-auth-'));
  const path=join(dir,'test.sqlite');
  const assets=join(dir,'viewer');
  let app,url;
  async function stop(){
    if(app&&app.exitCode===null&&app.signalCode===null){
      const stopped=once(app,'exit');
      app.kill();
      await stopped;
    }
  }
  t.after(async()=>{await stop();await rm(dir,{recursive:true,force:true})});
  await mkdir(join(assets,'core'),{recursive:true});
  await writeFile(join(assets,'core','rfb.js'),'// synthetic viewer');
  // Only the application's outbound fetch is stubbed. Never contact a running broker.
  const stub=join(dir,'offline.mjs');
  await writeFile(stub,`
    globalThis.fetch=async (url,options)=>{
      const body=JSON.parse(options.body);
      if(url!=='http://127.0.0.1:24191/browser'||body.action!=='status'||
         body.workspaceId!==process.env.LORD_TENANT_OWNERS||!/^[0-9a-f]{64}$/.test(body.session))
        throw Error('Unexpected outbound request');
      return Response.json({mode:'off',paused:false});
    };
  `);
  async function start(owners){
    await stop();
    const probe=createServer().listen(0,'127.0.0.1');
    await once(probe,'listening');
    const port=probe.address().port;
    await new Promise(resolve=>probe.close(resolve));
    url='http://127.0.0.1:'+port;
    app=spawn(process.execPath,['--import',stub,'server.mjs'],{stdio:'inherit',env:{
      PORT:String(port),HOST:'127.0.0.1',APP_ORIGIN:origin,DB_PATH:path,LORD_PRIVATE_BROWSER:'1',
      LORD_TENANT_OWNERS:owners,LORD_NOVNC_ROOT:assets,LORD_TENANT_KEY:'synthetic-private-browser-test-key'
    }});
    for(let i=0;i<150&&app.exitCode===null;i++){
      try{if((await fetch(url+'/health')).ok)return}catch{}
      await delay(30);
    }
    assert.fail('Test server did not start');
  }
  async function post(route,body,cookie='',expected=200){
    const response=await fetch(url+'/api/'+route,{method:'POST',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'}});
    const data=await response.json();
    assert.equal(response.status,expected,route+' returned '+response.status+' '+(data.error||''));
    return {data,cookie:response.headers.get('set-cookie')};
  }
  async function login(route,credentials,cookie){
    const result=await post(route,credentials,cookie);
    assert.match(result.cookie,/^workspace=[0-9a-f]{64}; .*HttpOnly; .*Secure/);
    return result.cookie.split(';')[0];
  }
  async function state(cookie,account,enabled){
    const response=await fetch(url+'/api/state',{headers:{Cookie:cookie}});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    const policy=response.headers.get('content-security-policy');
    assert.match(policy,/connect-src [^;]*wss:\/\/workspace\.test\/api\/browser\/view(?:;|$)/);
    assert.doesNotMatch(policy,/wss:(?:\s|;|\/\/\*)/);
    const body=await response.json();
    assert.equal(body.user?.handle,account?.handle);
    assert.equal(body.privateBrowser,enabled);
    if(enabled){
      assert.match(body.browserBinding,/^[a-f0-9]{64}$/);
      assert.notEqual('workspace='+body.browserBinding,cookie);
    }else assert.equal(body.browserBinding,null);
    return body.browserBinding;
  }
  async function asset(cookie,expected){
    const response=await fetch(url+'/viewer/core/rfb.js',{headers:{Cookie:cookie}});
    assert.equal(response.status,expected);
    if(expected===200){
      assert.equal(response.headers.get('cache-control'),'private, no-store');
      assert.equal(await response.text(),'// synthetic viewer');
    }else await response.body.cancel();
  }
  await start('*');
  return {start,path,post,login,state,asset};
}

test('registration, reauthentication and logout bind private controls to one live session',async t=>{
  const {post,login,state,asset}=await fixture(t);
  await state('',null,false);
  await asset('',404);
  const first=await login('register',alice);
  const original=await state(first,alice,true);
  await asset(first,200);
  const otherDevice=await login('login',alice);
  const independent=await state(otherDevice,alice,true);
  assert.notEqual(independent,original);
  await post('login',{...alice,password:'wrong-fixture-password'},first,401);
  assert.equal(await state(first,alice,true),original);

  const replacement=await login('login',alice,first);
  const fresh=await state(replacement,alice,true);
  assert.notEqual(fresh,original);
  await state(first,null,false);
  await asset(first,404);
  for(const action of ['status','private','extend','resume','stop','erase']){
    await post('browser',{action,binding:original},replacement,401);
    await post('browser',{action,binding:independent},replacement,401);
  }
  const logout=await post('logout',{},replacement);
  assert.match(logout.cookie,/^workspace=; .*Max-Age=0/);
  await state(replacement,null,false);
  await asset(replacement,404);
  await post('browser',{action:'status',binding:fresh},replacement,401);
  assert.equal(await state(otherDevice,alice,true),independent);
});

test('only the allowlisted UUID can use the viewer after signup and account switching',async t=>{
  const {start,path,post,login,state,asset}=await fixture(t);
  const first=await login('register',alice);
  const db=new DatabaseSync(path,{readOnly:true});
  const {id}=db.prepare('SELECT id FROM users WHERE handle=?').get(alice.handle);
  db.close();
  await start(id);
  const binding=await state(first,alice,true);
  await asset(first,200);
  const status=await post('browser',{action:'status',binding},first);
  assert.deepEqual(status.data,{mode:'off',paused:false});
  await post('browser',{action:'status',binding,workspaceId:id},first,400);
  await post('browser',{action:'status'},first,400);

  const second=await login('register',bob,first);
  await state(first,null,false);
  await asset(first,404);
  await state(second,bob,false);
  await asset(second,404);
  await post('browser',{action:'erase',binding},second,404);
  const back=await login('login',alice,second);
  await state(second,null,false);
  assert.notEqual(await state(back,alice,true),binding);
  await post('browser',{action:'status',binding},back,401);
  const switched=await login('login',bob,back);
  await state(back,null,false);
  await state(switched,bob,false);
  await asset(switched,404);
});
