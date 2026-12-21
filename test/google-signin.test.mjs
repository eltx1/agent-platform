import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {generateKeyPairSync,sign} from 'node:crypto';
import {googleSignIn} from '../lib/google-signin.mjs';

test('Google sign-in verifies credentials and keeps identities distinct',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY, handle TEXT UNIQUE, salt TEXT, hash TEXT); INSERT INTO users VALUES('existing','member','salt','password-hash')");
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const key={...publicKey.export({format:'jwk'}),kid:'fixture',alg:'RS256',use:'sig'};
  const now=Math.floor(Date.now()/1000);
  const claims={iss:'https://accounts.google.com',aud:'test-client',sub:'123',iat:now,exp:now+600,email:'member@example.org',email_verified:true};
  const encode=data=>Buffer.from(JSON.stringify(data)).toString('base64url');
  function credential(overrides={}){
    const message=encode({kid:key.kid,alg:key.alg})+'.'+encode({...claims,...overrides});
    return message+'.'+sign('RSA-SHA256',Buffer.from(message),privateKey).toString('base64url');
  }
  let calls=0;
  const login=googleSignIn(db,'test-client',async()=>{
    calls++;
    return Response.json({keys:[key]});
  },['mobile-client']);
  const verifier='1'.repeat(64);
  const issue=(changes={})=>credential({nonce:login.begin(verifier),...changes});
  for(const changes of [{iss:'other'},{aud:'other'},{exp:now-1},{sub:''},{azp:'other'},{azp:'mobile-client',aud:'other'},{email_verified:false},{email_verified:undefined},{nonce:undefined},{nonce:'link_'+'a'.repeat(64)}]){
    await assert.rejects(login(issue(changes),verifier),{status:401});
  }
  await assert.rejects(login(credential().split('.').slice(0,2).join('.')+'.invalid'),{status:401});
  assert.equal(db.prepare('SELECT count(*) AS total FROM users').get().total,1);
  const [first,again]=await Promise.all([login(issue(),verifier),login(issue({email:'new@example.org',azp:'mobile-client'}),verifier)]);
  assert.equal(first,again);
  assert.notEqual(first,'existing');
  assert.notEqual(first,await login(issue({sub:'456'}),verifier));
  const failed=issue({sub:'should-rollback'});
  await assert.rejects(login(failed,verifier,()=>{throw Error('session failed')}),/session failed/);
  assert.equal(db.prepare("SELECT * FROM google_accounts WHERE subject='should-rollback'").get(),undefined);
  assert.ok(await login(failed,verifier));
  const replay=issue();
  await assert.rejects(login(replay,'2'.repeat(64)),{status:401});
  const race=await Promise.allSettled([login(replay,verifier),login(replay,verifier)]);
  assert.deepEqual(race.map(x=>x.status).sort(),['fulfilled','rejected']);
  const expired=issue();
  db.exec('UPDATE google_login_challenges SET expires=1');
  await assert.rejects(login(expired,verifier),{status:401});
  assert.equal(calls,1);
  const account=db.prepare('SELECT handle,hash FROM users WHERE id=?').get(first);
  assert.match(account.handle,/^member_[a-f0-9]{16}$/);
  assert.equal(account.hash,'');
  await assert.rejects(googleSignIn(db,'')(credential()),{status:503});
});
