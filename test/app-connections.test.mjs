import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {workSources} from '../lib/work-sources.mjs';
import {workTools} from '../lib/work-tools.mjs';
import {oauthApps,registration} from '../lib/app-connections.mjs';

const env={LORD_CONNECTION_KEY:'test-only'.repeat(6),LORD_GOOGLE_ID:'g',LORD_GOOGLE_SECRET:'test-secret',
  LORD_GOOGLE_ADS_DEVELOPER_TOKEN:'test-ad-application',LORD_DISCORD_ID:'d',LORD_DISCORD_SECRET:'test-secret',
  LORD_MICROSOFT_ID:'m',LORD_MICROSOFT_SECRET:'test-secret'};
const origin='https://app.example',access='test-access-1729';
const payload={onedrive:{value:[{name:'one'}]},discord:[{name:'one'}],calendar:{items:[{summary:'one'}]},
  analytics:{rows:[{dimensionValues:[{value:'one'}]}]},googleads:{results:[{campaign:{name:'one'}}]},admanager:{networks:[{displayName:'one'}]}};
function fixture(t,transport,config=env){
  const db=new DatabaseSync(':memory:');
  db.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('alice'),('bob')");
  t.after(()=>db.close());
  const accounts=workSources(db,{origin,env:config,transport});
  let allowed=true;
  const jobs={projectSessions:true,draft:(o,title,context,opt)=>{jobs.last=opt;return {id:'saved'}}};
  const tools=workTools(db,{accounts,jobs,engine:{canUse:()=>allowed,status:async()=>({work:true})}});
  const run=(data,owner='alice',session='one')=>tools.action({id:owner},session,data,()=>true);
  return {accounts,db,run,jobs,block:()=>allowed=false};
}
for(const provider of oauthApps)test(provider+' pending receipt binds independent scope, callback and session to one owner',async t=>{
  const setup=registration(provider,env);
  const calls=[];
  let mismatch=true;
  const {run,accounts,db,jobs}=fixture(t,async(url,options)=>{
    calls.push(url);
    assert.equal(options.redirect,'error');
    if(url.endsWith('/token')){
      const expected=setup.base?provider:'drive';
      assert.equal(options.body.get('redirect_uri'),origin+'/api/sources/callback/'+expected);
      assert.ok(options.body.get('code_verifier'));
      return Response.json({access_token:access,token_type:'bearer',scope:setup.scope+(mismatch?' unwanted':'')});
    }
    assert.equal(options.headers.Authorization,'Bearer '+access);
    return Response.json(payload[provider]);
  });
  const authorize=async()=>{
    const r=await run({action:'connect',provider});
    const q=new URL(r.url).searchParams;
    if(provider==='admanager')assert.equal(setup.scope,'https://www.googleapis.com/auth/admanager.readonly');
    assert.equal(q.get('scope'),setup.scope+(provider==='onedrive'?' offline_access':''));
    assert.equal(q.get('code_challenge_method'),'S256');
    assert.ok(!r.url.includes(env.LORD_GOOGLE_SECRET));
    const callback=q.get('redirect_uri').split('/').at(-1);
    const result=new URLSearchParams({code:'example',state:q.get('state')});
    await assert.rejects(accounts.callback('gmail',result),{code:'forbidden'});
    const receipt=await accounts.callback(callback,result);
    await assert.rejects(accounts.callback(callback,result),{code:'forbidden'});
    return receipt;
  };
  await assert.rejects(authorize(),{code:'scope'});
  mismatch=false;
  const receipt=await authorize(),confirm={provider,receipt,action:'confirm'};
  assert.equal(accounts.appStatus('alice')[provider].linked,false);
  await assert.rejects(run(confirm,'alice','other'),{code:'forbidden'});
  await assert.rejects(run(confirm,'bob'),{code:'forbidden'});
  await run(confirm);
  await assert.rejects(run(confirm),{code:'forbidden'});
  assert.equal(accounts.appStatus('alice')[provider].linked,true);
  const linked=accounts.appStatus('alice')[provider];
  assert.deepEqual(linked.scopes,[setup.scope,...(provider==='onedrive'?['offline_access']:[])]);
  assert.ok(linked.connected>0);
  assert.equal(linked.accessed,null);
  assert.equal(accounts.appStatus('bob')[provider].connected,undefined);
  assert.equal(accounts.status('alice').drive.linked,false);
  assert.ok(!db.prepare('SELECT credential FROM work_accounts').get().credential.includes(access));
  const req={provider,action:'snapshot',resource:'1234567890'};
  await assert.rejects(run(req,'bob'),{code:'forbidden'});
  await assert.rejects(run({...req,action:'confirmCreate'}),{code:'invalid'});
  const response=await run(req);
  assert.ok(accounts.appStatus('alice')[provider].accessed>0);
  assert.match(response.content,/one/);
  assert.equal(calls.length,3);
  const task={action:'run',role:'platform',title:'Summarize',ticket:response.ticket,request:'request-1234'};
  await assert.rejects(run(task,'bob'),{code:'stale'});
  await assert.rejects(run({...task,role:'coding'}),{code:'forbidden'});
  await run(task);
  assert.equal(jobs.last.plan.source,'connections');
  assert.equal(jobs.last.file.content,response.content);
  assert.ok(!JSON.stringify(jobs.last).includes(access));
  await run({provider,action:'disconnect'});
  await assert.rejects(run(task),{code:'stale'});
});
test('temporary consent, projection, invalidation and local deletion after plan change',async t=>{
  let answer;
  const {accounts,db,run,block}=fixture(t,async(url,options)=>{
    assert.equal(options.headers.Authorization,'Bearer '+access);
    if(answer)await answer;
    return Response.json({results:[{properties:{Title:{type:'title',title:[{plain_text:'Test'}]}},internal:access}]});
  });
  const provider='notion',save={provider,action:'authorize',access,consent:true};
  await assert.rejects(run({...save,consent:false}),{code:'invalid'});
  let release;
  answer=new Promise(r=>release=r);
  const pending=run(save);
  await run({provider,action:'disconnect'});release();
  await assert.rejects(pending,{code:'conflict'});
  assert.equal(accounts.appStatus('alice').notion.linked,false);
  await run(save);
  assert.ok(!JSON.stringify(accounts.appStatus('alice')).includes(access));
  assert.ok(!db.prepare('SELECT credential FROM work_accounts').get().credential.includes(access));
  const req={provider,action:'snapshot'};
  await assert.rejects(run(req,'bob'),{code:'forbidden'});
  const snap=await run(req);
  const activeGrant=accounts.appStatus('alice').notion;
  assert.equal(activeGrant.permission,'provider-token');
  assert.ok(activeGrant.accessed>0);
  assert.match(snap.content,/Test/);assert.ok(!snap.content.includes(access));
  answer=new Promise(r=>release=r);
  const reading=run(req);
  await new Promise(r=>setImmediate(r));
  block();
  await assert.rejects(run(req),{code:'forbidden'});
  await run({provider,action:'disconnect'});
  release();
  const ended=accounts.appStatus('alice').notion;
  assert.equal(ended.linked,false);
  assert.ok(ended.disconnected>=ended.connected);
  assert.equal(ended.accessed,activeGrant.accessed);
  assert.equal(ended.permission,undefined);
  await assert.rejects(reading,{code:'conflict'});
  assert.equal(db.prepare('SELECT count(*) n FROM work_accounts').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM work_auth').get().n,0);
});
test('smallest grant path for Sheets and Docs uses the existing Drive grant with exact MIME filters',async t=>{
  const filters=[];
  const {run,accounts}=fixture(t,async url=>{
    if(url.endsWith('/token'))return Response.json({access_token:access,token_type:'Bearer',scope:'https://www.googleapis.com/auth/drive.readonly'});
    filters.push(new URL(url).searchParams.get('q'));
    return Response.json({files:[]});
  });
  const provider='drive',q=new URL((await run({provider,action:'connect'})).url).searchParams;
  q.set('code','ok');
  await run({provider,action:'confirm',receipt:await accounts.callback(provider,q)});
  for(const kind of ['sheets','docs'])await run({provider,action:'list',kind});
  assert.deepEqual(filters,['spreadsheet','document'].map(name=>"trashed = false and (mimeType = 'application/vnd.google-apps."+name+"')"));
});
test('operator configuration and plan are distinct from an authenticated grant',async t=>{
  const {accounts,run}=fixture(t,()=>assert.fail(),{});
  assert.ok(Object.values(accounts.appStatus('alice')).every(s=>!s.configured&&!s.linked));
  await assert.rejects(run({action:'connect',provider:'calendar'}),{code:'offline'});
  await assert.rejects(run({action:'authorize',provider:'notion',consent:true,access}),{code:'forbidden'});
  await assert.rejects(run({action:'snapshot',provider:'connections'}),{code:'invalid'});
});
