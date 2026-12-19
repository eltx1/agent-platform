import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {googleSetup} from '../lib/google-setup.mjs';
import {workSources} from '../lib/work-sources.mjs';

function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES('member')");
  let now=0;
  const opts={origin:'https://lordai.net',now:()=>now,env:{LORD_CONNECTION_KEY:'x'.repeat(40),GOOGLE_CLIENT_ID:'login-only'}};
  const setup=googleSetup(db,opts),{body,nonce}=setup.start('admin','first');
  const data={state:body.match(/state:'([a-f0-9]{64})'/)[1],client:'123456-a123456789.apps.googleusercontent.com',secret:'GOCSPX-synthetic-client-secret',approved:true};
  return {db,opts,setup,data,body,nonce,expire:()=>now=900001};
}

test('Google setup shows both callback URLs and separates read and extra consent scopes',t=>{
  const {body,nonce}=fixture(t);
  for(const p of ['gmail','drive'])assert.ok(body.includes('https://lordai.net/api/sources/callback/'+p));
  for(const s of ['gmail.readonly','gmail.compose','drive.readonly','drive.file'])assert.ok(body.includes('https://www.googleapis.com/auth/'+s));
  assert.ok(body.includes('<script nonce="'+nonce+'"'));
  assert.match(body,/type="password"[^>]*autocomplete="new-password"/);
  assert.match(body,/form autocomplete="off" method="post"/);
  assert.doesNotMatch(body,/login-only|<input[^>]+name=/);
});
test('Google credentials persist sealed, enable individual authorization and never leak to clients',async t=>{
  const {db,opts,setup,data}=fixture(t);
  const sources=workSources(db,{...opts,googleRegistered:setup.client});
  assert.equal(sources.status('member').gmail.configured,false);
  setup.finish('admin','first',data);
  const fresh=googleSetup(db,opts);
  assert.deepEqual(fresh.client(),{client:data.client,secret:data.secret});
  const saved=fresh.start('admin','second').body;
  const sealed=Buffer.from(db.prepare('SELECT sealed FROM google_registration').get().sealed).toString();
  const status=sources.status('member');
  assert.doesNotMatch(saved,/<form/);
  for(const provider of ['gmail','drive']){
    assert.deepEqual(status[provider],{configured:true,linked:false});
    const {url}=await sources.action('member','session',{action:'connect',provider});
    assert.equal(new URL(url).searchParams.get('client_id'),data.client);
    assert.ok(!(JSON.stringify(status)+url+saved+sealed).includes(data.secret));
  }
  assert.ok(!(sealed+saved).includes(data.client));
  assert.equal(opts.env.GOOGLE_CLIENT_ID,'login-only');
  assert.throws(()=>setup.finish('admin','first',data));
  opts.env.LORD_CONNECTION_KEY='z'.repeat(40);
  assert.equal(fresh.client(),null);
  assert.doesNotMatch(fresh.start('admin','second').body,/<form/);
});
test('Google setup requires original session, owner, single-use state and explicit approval',t=>{
  const {setup,data,expire}=fixture(t);
  assert.throws(()=>setup.start('admin',''));
  assert.throws(()=>setup.finish('other','first',data));
  assert.throws(()=>setup.finish('admin','other',data));
  assert.throws(()=>setup.finish('admin','first',{...data,approved:false}));
  assert.throws(()=>setup.finish('admin','first',data));
  const next=setup.start('admin','first').body.match(/state:'([a-f0-9]{64})'/)[1];
  expire();assert.throws(()=>setup.finish('admin','first',{...data,state:next}));
  assert.equal(setup.client(),null);
});
test('Google setup cannot override a manual or partial registration, change origin or use a short key',t=>{
  const {db,opts,data}=fixture(t);
  for(const changes of [{env:{LORD_GOOGLE_ID:'manual'}},{env:{LORD_GOOGLE_SECRET:'manual'}},{origin:'https://other.example'},{env:{LORD_CONNECTION_KEY:'short'}}]){
    const setup=googleSetup(db,{...opts,...changes,env:{...opts.env,...changes.env}});
    assert.doesNotMatch(setup.start('admin','first').body,/<form/);
    assert.throws(()=>setup.finish('admin','first',data));
  }
  const setup=googleSetup(db,opts),state=setup.start('admin','first').body.match(/state:'([a-f0-9]{64})'/)[1];
  opts.env.LORD_GOOGLE_ID='manual';
  assert.throws(()=>setup.finish('admin','first',{...data,state}));
  assert.equal(db.prepare('select count(*) n from google_registration').get().n,0);
});
for(const bad of [{client:'wrong'},{secret:'invalid'},{secret:'GOCSPX-test\nanother-credential'},{extra:true}]){
  test('Google setup rejects malformed '+Object.keys(bad)[0]+' input',t=>{
    const {setup,data}=fixture(t);
    assert.throws(()=>setup.finish('admin','first',{...data,...bad}));
    assert.equal(setup.client(),null);
  });
}
