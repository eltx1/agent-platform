import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {generateKeyPairSync,sign} from 'node:crypto';
import {googleSignIn} from '../lib/google-signin.mjs';
import {googleConfiguration} from '../lib/lord-google.mjs';

test('Only the canonical host defaults to Lord Firebase, with direct-client and recovery overrides',()=>{
  const origin='https://lordai.net';
  const config=googleConfiguration(origin,{});
  assert.match(config.clientId,/^480979524885-.*\.apps\.googleusercontent\.com$/);
  assert.equal(config.firebase.projectId,'lord-ai-c7113');
  assert.equal(config.firebase.authDomain,'lord-ai-c7113.firebaseapp.com');
  assert.deepEqual(googleConfiguration('https://lordai.net.invalid',{}),{clientId:''});
  assert.deepEqual(googleConfiguration(origin,{LORD_FIREBASE_GOOGLE:'0'}),{clientId:''});
  assert.deepEqual(googleConfiguration(origin,{GOOGLE_CLIENT_ID:'direct'}),{clientId:'direct'});
});

test('Firebase requires recent verified Google auth, checks proof and uses the same account across clients',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, handle TEXT UNIQUE, salt TEXT, hash TEXT);
    INSERT INTO users VALUES('old','member','salt','hash');
    CREATE TABLE sessions(token TEXT PRIMARY KEY,user TEXT,expires INTEGER);
    INSERT INTO sessions VALUES('owner','old',9000000000000)`);
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const now=Math.floor(Date.now()/1000);
  const google={sign_in_provider:'google.com',identities:{'google.com':['12345']}};
  const claims={iss:'https://securetoken.google.com/test',aud:'test',sub:'firebase-uid',auth_time:now,
    iat:now,exp:now+3600,email_verified:true,firebase:google};
  const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const token=(overrides={})=>{
    const message=encode({alg:'RS256',kid:'fixture'})+'.'+encode({...claims,...overrides});
    return message+'.'+sign('RSA-SHA256',Buffer.from(message),privateKey).toString('base64url');
  };
  const verifier='1'.repeat(64);
  let calls=0;
  const login=googleSignIn(db,'web',async url=>{
    calls++;
    assert.equal(url,'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
    return Response.json({fixture:publicKey.export({format:'pem',type:'spki'})});
  },[],'test');
  const issue=(overrides={},nonce=login.begin(verifier))=>({provider:'firebase-google',nonce,idToken:token(overrides)});
  for(const bad of [{iss:'accounts.google.com'},{aud:'other'},{email_verified:false},{exp:now-1},
    {auth_time:now-15},{auth_time:now+40},{auth_time:now-125},{iat:now+60},{auth_time:null},{sub:''},
    {firebase:{...google,tenant:'another'}},{firebase:{...google,sign_in_provider:'password'}},
    {firebase:{...google,identities:{'google.com':['a','b']}}},{firebase:{}}]){
    await assert.rejects(login(issue(bad),verifier),{status:401});
  }
  const valid=issue();
  await assert.rejects(login({...valid,idToken:valid.idToken+'x'},verifier),{status:401});
  await assert.rejects(login(valid,'2'.repeat(64)),{status:401});
  await assert.rejects(login(valid,verifier,undefined,false),{code:'google_new'});
  await assert.rejects(login(valid,verifier,()=>{throw Error('rollback')}),/rollback/);
  const race=await Promise.allSettled([login(valid,verifier),login(issue(),verifier)]);
  assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
  const id=race.find(x=>x.status==='fulfilled').value;
  assert.equal(db.prepare('SELECT subject FROM google_accounts WHERE user=?').get(id).subject,'12345');
  await assert.rejects(login(issue({iat:now+1}),verifier),{status:401});
  assert.equal(await login(issue({auth_time:now+1,iat:now+1}),verifier,undefined,false),id);
  const challenge=login.beginLink('old','owner');
  await assert.rejects(login.completeLink('old','owner',issue({},challenge)),{status:401});
  const other={firebase:{...google,identities:{'google.com':['67890']}}};
  const link=issue(other,challenge);
  await assert.rejects(login.completeLink('old','bad-session',link),{status:401});
  await assert.rejects(login(link,verifier),{status:401});
  await login.completeLink('old','owner',link);
  assert.equal(await login(issue({...other,auth_time:now+1,iat:now+1}),verifier,undefined,false),'old');
  assert.equal(db.prepare("SELECT hash FROM users WHERE id='old'").get().hash,'hash');
  assert.equal(calls,1);
  await assert.rejects(googleSignIn(db,'other')(valid,verifier),{status:401});
});
