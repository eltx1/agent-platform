import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {githubSetup} from '../lib/github-setup.mjs';
import {workSources} from '../lib/work-sources.mjs';

function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES('member')");
  const origin='https://lordai.net',env={LORD_CONNECTION_KEY:'x'.repeat(64)};
  const data={owner:{id:224790819},external_url:origin+'/',slug:'lord-ai-workspace',permissions:{contents:'write',pull_requests:'write',metadata:'read'},
    client_id:'Iv1.example12345678',client_secret:'synthetic-client-secret-123456789',pem:'discard-pem',webhook_secret:'discard-hook'};
  let calls=0,now=0;
  const opts={origin,env,now:()=>now,transport:async(url,options)=>{
    assert.equal(url,'https://api.github.com/app-manifests/fake123456789/conversions');
    assert.equal(options.method,'POST');assert.equal(options.redirect,'error');calls++;
    return Response.json(data,{status:201});
  }};
  const setup=githubSetup(db,opts);
  const html=setup.start('admin');
  const state=html.match(/\?state=([a-f0-9]{64})/)[1];
  const params=new URLSearchParams({state,code:'fake123456789'});
  return {db,opts,data,setup,params,html,calls:()=>calls,expire:()=>now=900001};
}
test('GitHub setup requests only contents and pull requests for writing and shares no credentials with members',async t=>{
  const {db,opts,data,html,setup,params,calls}=fixture(t);
  const manifest=JSON.parse(html.match(/name="manifest" value="([^"]+)"/)[1].replaceAll('&quot;','"'));
  assert.deepEqual(manifest.default_permissions,{contents:'write',pull_requests:'write',metadata:'read'});
  assert.equal(manifest.hook_attributes.active,false);
  assert.equal(manifest.redirect_url,'https://lordai.net/api/admin/github-setup/return');
  assert.deepEqual(manifest.callback_urls,['https://lordai.net/api/sources/callback/github']);
  const sources=workSources(db,{...opts,registered:setup.client});
  assert.equal(sources.status('member').github.configured,false);
  await setup.finish('admin',params,()=>true);
  assert.equal(calls(),1);
  assert.equal(githubSetup(db,opts).client().client,data.client_id);
  assert.deepEqual(sources.status('member').github,{configured:true,linked:false,install:'https://github.com/apps/lord-ai-workspace/installations/new'});
  const {url}=await sources.action('member','s',{action:'connect',provider:'github'});
  assert.equal(new URL(url).searchParams.get('client_id'),data.client_id);
  const stored=Buffer.from(db.prepare('select sealed from github_registration').get().sealed).toString();
  for(const value of [data.client_secret,data.pem,data.webhook_secret])
    assert.ok(!(url+stored+setup.start('admin')+JSON.stringify(sources.status('member'))).includes(value));
  assert.equal(githubSetup(db,{...opts,env:{LORD_CONNECTION_KEY:'y'.repeat(64)}}).client(),null);
  await assert.rejects(setup.finish('admin',params,()=>true));assert.equal(calls(),1);
});
test('session binding, expiration, parameter ambiguity and admin checks apply before exchange',async t=>{
  const {setup,params,calls,expire}=fixture(t);
  await assert.rejects(setup.finish('other',params,()=>true));
  await assert.rejects(setup.finish('admin',params,()=>false));
  await assert.rejects(setup.finish('admin',new URLSearchParams(params+'&state=extra'),()=>true));
  expire();await assert.rejects(setup.finish('admin',params,()=>true));assert.equal(calls(),0);
});
for(const bad of [{owner:{id:3}},{permissions:{contents:'write'}},{permissions:{contents:'write',pull_requests:'write',issues:'write'}},{external_url:'https://other.example'}])
  test('reject unsafe registration '+Object.keys(bad)[0]+JSON.stringify(bad),async t=>{
    const {data,setup,params,calls}=fixture(t);Object.assign(data,bad);
    await assert.rejects(setup.finish('admin',params,()=>true));assert.equal(setup.client(),null);
    await assert.rejects(setup.finish('admin',params,()=>true));assert.equal(calls(),1);
  });
test('recheck admin after exchange and leave manual configuration alone',async t=>{
  const {setup,params,opts}=fixture(t);let n=0;
  await assert.rejects(setup.finish('admin',params,()=>++n===1));
  assert.equal(setup.client(),null);
  opts.env.LORD_GITHUB_APP_ID='manual';assert.doesNotMatch(setup.start('admin'),/<form/);
});

test('manual installation requires a configured application and a safe slug, separate from Google',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE users(id TEXT PRIMARY KEY)');
  const env={LORD_CONNECTION_KEY:'x'.repeat(64),LORD_GITHUB_APP_SLUG:'example-team-app'};
  const src=workSources(db,{origin:'https://lordai.net',env,googleRegistered:()=>({client:'demo',secret:'hidden'})});
  assert.equal(src.status('member').github.install,undefined);
  assert.equal(src.status('member').drive.configured,true);
  assert.equal(src.status('member').gmail.configured,true);
  assert.equal(JSON.stringify(src.status('member')).includes('hidden'),false);
  env.LORD_GITHUB_APP_ID='example';
  env.LORD_GITHUB_APP_SECRET='secret';
  assert.equal(src.status('member').github.install,'https://github.com/apps/example-team-app/installations/new');
  env.LORD_GITHUB_APP_SLUG='fake/../../bad';
  assert.equal(src.status('member').github.install,undefined);
  env.LORD_GOOGLE_ID='partial';
  assert.equal(src.status('member').gmail.configured,false);
});
