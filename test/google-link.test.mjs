import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import net from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import {registrationPolicy} from '../lib/registration-policy.mjs';
import {generateKeyPairSync,sign} from 'node:crypto';

test('password settings link a verified Google identity to the same workspace, not an existing separate account', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'workspace-google-link-'));
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const key={...publicKey.export({format:'jwk'}),kid:'fixture',alg:'RS256',use:'sig'};
  const preload=join(dir,'google-keys.mjs');
  await writeFile(preload,`const fetchOrig=globalThis.fetch;globalThis.fetch=(url,...args)=>String(url)==='https://www.googleapis.com/oauth2/v3/certs'?Promise.resolve(Response.json({keys:${JSON.stringify([key])}})):fetchOrig(url,...args);`);
  const probe=net.createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(ok=>probe.close(ok));
  const url='http://127.0.0.1:'+port;
  // Simulate a deployment that explicitly permits password enrollment.
  const seed=new DatabaseSync(join(dir,'test.sqlite'));
  seed.exec('CREATE TABLE audit(id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,target TEXT NOT NULL,created INTEGER NOT NULL)');
  registrationPolicy(seed,false).set('fixture',{passwordSignup:true,revision:0});
  seed.close();
  const app=spawn(process.execPath,['--import',preload,'server.mjs'],{env:{...process.env,
    HOST:'127.0.0.1', DB_PATH:join(dir,'test.sqlite'), APP_ORIGIN:url, PORT:String(port), GOOGLE_CLIENT_ID:'local-client'}});
  t.after(async()=>{if(app.exitCode===null){const end=once(app,'exit');app.kill();await end}await rm(dir,{recursive:true,force:true})});
  let ready=false;
  for(let i=0;i<200;i++){
    assert.equal(app.exitCode,null,'Local test application stopped before readiness');
    try {if((await fetch(url+'/health',{signal:AbortSignal.timeout(1000)})).ok){ready=true;break}}catch{}
    await new Promise(ok=>setTimeout(ok,50));
  }
  assert.ok(ready,'Local test application did not become ready');
  const post=(path,body,cookie='',origin=url)=>fetch(url+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)});
  const state=async cookie=>(await fetch(url+'/api/state',{headers:{Cookie:cookie}})).json();
  const extract=r=>r.headers.get('set-cookie')?.split(';')[0];
  const pw='isolated-test-secret';
  const start='/api/auth/google-link/start',complete='/api/auth/google-link/complete',google='/api/auth/google';
  const enc=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  function credential(sub,nonce){
    const now=Math.floor(Date.now()/1000);
    const message=enc({kid:key.kid,alg:key.alg})+'.'+enc({iss:'https://accounts.google.com',aud:'local-client',iat:now,exp:now+600,email:'same@example.org',email_verified:true,sub,nonce});
    return message+'.'+sign('RSA-SHA256',Buffer.from(message),privateKey).toString('base64url');
  }
  async function signIn(subject,signup=false){
    const verifier='d'.repeat(64);
    const {nonce}=await (await post(google+'/start',{verifier})).json();
    return post(google,{credential:credential(subject,nonce),verifier,signup});
  }
  const register=handle=>post('/api/register',{handle,password:pw});
  const a=extract(await register('localowner'));
  const a2=extract(await post('/api/login',{handle:'localowner',password:pw}));
  const b=extract(await register('otherowner'));
  const unlinked=await signIn('separate');
  assert.equal(unlinked.status,409);
  assert.equal((await unlinked.json()).error,'google_new');
  const separate=extract(await signIn('separate',true));
  assert.equal((await state(a)).googleLink,'available');
  assert.equal((await state(separate)).googleLink,'linked');
  assert.equal((await post(start,{password:pw})).status,401);
  assert.equal((await post(start,{password:pw},a,'https://wrong.invalid')).status,403);
  assert.equal((await post(start,{password:'incorrect-password'},a)).status,401);
  assert.equal((await post('/api/work',{mode:'compare',title:'Keep this intact',left:'x',right:'y'},a)).status,201);
  const {nonce}=await (await post(start,{password:pw},a)).json();
  assert.match(nonce,/^link_[a-f0-9]{64}$/);
  assert.equal((await post(complete,{credential:credential('brand-new',nonce)},a2)).status,401);
  assert.equal((await post(complete,{credential:credential('brand-new')},a)).status,401);
  assert.equal((await post(complete,{credential:credential('brand-new',nonce)},a)).status,200);
  assert.equal((await post(complete,{credential:credential('brand-new',nonce)},a)).status,401);
  assert.equal((await post(google,{credential:credential('brand-new',nonce)})).status,401);
  const signedIn=extract(await signIn('brand-new'));
  assert.equal((await state(signedIn)).user.handle,'localowner');
  assert.equal((await state(signedIn)).work[0].title,'Keep this intact');
  assert.equal((await post('/api/login',{handle:'localowner',password:pw})).status,200);
  const conflict=await (await post(start,{password:pw},b)).json();
  const response=await post(complete,{credential:credential('separate',conflict.nonce)},b);
  assert.equal(response.status,409);assert.equal((await response.json()).error,'google_conflict');
  assert.notEqual((await state(separate)).user.handle,'otherowner');
  assert.equal((await state(b)).googleLink,'available');
});
