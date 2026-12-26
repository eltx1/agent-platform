import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {workSources} from '../lib/work-sources.mjs';
import {workTools} from '../lib/work-tools.mjs';

const read=p=>'https://www.googleapis.com/auth/'+p+'.readonly';
const write=p=>'https://www.googleapis.com/auth/'+(p==='gmail'?'gmail.compose':'drive.file');
const proposal={action:'previewCreate',title:'عنوان التقرير',body:'السطر الأول\nMore text'};
const approval=ticket=>({action:'confirmCreate',approved:true,ticket});
function fixture(t,p){
  t.mock.timers.enable({apis:['Date'],now:1700000000000});
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('one'),('two')");
  t.after(()=>{db.close();t.mock.timers.reset()});
  let sequence=0;
  const f={out:[],expires:3600,refreshes:0,session:true,access:true};
  const env={LORD_CONNECTION_KEY:'x'.repeat(32),LORD_GOOGLE_ID:'google-id',LORD_GOOGLE_SECRET:'google-secret'};
  const transport=async(url,{method,headers,body})=>{
    if(url==='https://oauth2.googleapis.com/token'){
      const refresh=body.get('grant_type')==='refresh_token';
      if(refresh)f.refreshes++;
      return Response.json({token_type:'Bearer',access_token:'access-'+(++sequence),expires_in:f.expires,
        ...(refresh?{scope:f.refreshScope}:{refresh_token:'refresh-only',scope:f.grant})});
    }
    if(url.includes('/about?')||url.includes('/profile?')){
      const identity=f.mismatch&&headers.Authorization==='Bearer access-2'?'other':'same';
      const emailAddress=identity+'@example.org';
      return Response.json({emailAddress,user:{permissionId:identity,emailAddress}});
    }
    if(method!=='POST'){
      f.reads=(f.reads||0)+1;
      if(f.unavailable||!f.out.length)throw Error();
      const marker=f.out.at(-1).marker;
      if(url.includes('example-id?'))return Response.json({id:'example-id',message:{id:'msg',labelIds:f.invalid?['SENT']:['DRAFT']},
        trashed:false,appProperties:{lordOperation:f.invalid?'wrong':marker}});
      if(!new URL(url).searchParams.get('q')?.includes(marker))throw Error();
      return Response.json({[p==='gmail'?'drafts':'files']:f.ambiguous?[{id:'a'},{id:'b'}]:[{id:'example-id'}]});
    }
    const marker=p==='gmail'?Buffer.from(JSON.parse(body).message.raw,'base64url').toString().match(/Message-ID: <([a-f0-9]+)@lordai.net>/)[1]:
      JSON.parse(body.split('\r\n\r\n')[1].split('\r\n')[0]).appProperties.lordOperation;
    assert.match(marker,/^[a-f0-9]{48}$/);
    f.out.push({url,body,headers,marker});
    if(f.lost)throw Error('response lost');
    return Response.json({id:'example-id'});
  };
  const account=workSources(db,{env,origin:'https://lordai.net',transport});
  const tools=workTools(db,{accounts:account,engine:{canUse:()=>f.access}});
  f.run=(data,owner='one',session='tab')=>tools.action({id:owner},session,{provider:p,...data},()=>f.session);
  f.status=()=>account.status('one')[p];
  f.link=async(create=false,grant)=>{
    const q=new URL((await f.run({action:'connect',create})).url).searchParams;
    const scopes=create?[read(p),write(p)]:[read(p)];
    assert.equal(q.get('scope'),scopes.join(' '));
    assert.equal(q.get('include_granted_scopes'),'false');
    f.grant=grant??scopes.reverse().join(' ');
    q.set('code','sample');
    const receipt=await account.callback(p,q);
    await f.run({action:'confirm',receipt});
  };
  return f;
}

for(const p of ['gmail','drive']){
  test(p+' preserves read-only access and requires opt-in on the same Google account',async t=>{
    const f=fixture(t,p);
    await assert.rejects(f.link(true),/forbidden/);
    await f.link();
    assert.equal(f.status().create,false);
    assert.deepEqual(await f.run({action:'verify'}),{ok:true,create:false});
    await assert.rejects(f.run({action:'verify'},'two'),/forbidden/);
    await assert.rejects(f.run(proposal),/forbidden/);
    f.mismatch=true;
    await assert.rejects(f.link(true),/identity/);
    await assert.rejects(f.link(true,read(p)),/scope/);
    await assert.rejects(f.link(true,read(p)+' '+write(p)+' other'),/scope/);
    assert.equal(f.status().create,false);
    assert.equal(f.out.length,0);
  });
  test(p+' approval is bound to reviewed text, account, session, permission and expiration',async t=>{
    const f=fixture(t,p);
    await f.link();await f.link(true);
    assert.equal(f.status().create,true);
    for(const invalid of [{title:'Title\r\nBcc: another@host'},{body:'\x00'},{title:'\u202eTitle'},{body:'x'.repeat(12001)}]){
      await assert.rejects(f.run({...proposal,...invalid}),/invalid/);
    }
    const preview=await f.run(proposal);
    assert.equal(preview.email,'same@example.org');
    assert.equal(preview.body,proposal.body);
    const d=approval(preview.ticket);
    await assert.rejects(f.run(d,'two'),/forbidden/);
    await assert.rejects(f.run(d,'one','other-tab'),/stale/);
    await assert.rejects(f.run({...d,approved:false}),/stale/);
    await assert.rejects(f.run({...d,title:'changed'}),/stale/);
    f.access=false;await assert.rejects(f.run(d),/forbidden/);
    f.access=true;f.session=false;await assert.rejects(f.run(d),/forbidden/);
    f.session=true;t.mock.timers.tick(300001);await assert.rejects(f.run(d),/stale/);
    const next=approval((await f.run(proposal)).ticket);
    await f.run({action:'disconnect'});await f.link();await f.link(true);
    await assert.rejects(f.run(next),/stale/);
    assert.equal(f.out.length,0);
  });
  test(p+' consent survives token refresh; concurrent approvals create once without sending or sharing',async t=>{
    const f=fixture(t,p);await f.link();f.expires=90;await f.link(true);
    const d=approval((await f.run(proposal)).ticket);
    t.mock.timers.tick(40000);
    const calls=await Promise.allSettled([f.run(d),f.run(d)]);
    assert.equal(calls.filter(c=>c.status==='fulfilled'&&c.value.created).length,1);
    assert.equal(f.refreshes,1);assert.equal(f.out.length,1);
    const {url,body,headers}=f.out[0];
    assert.equal(headers.Authorization,'Bearer access-3');
    if(p==='gmail'){
      assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/drafts');
      const raw=Buffer.from(JSON.parse(body).message.raw,'base64url').toString();
      const [head,encoded]=raw.split('\r\n\r\n');
      assert.ok(head.startsWith('Subject: =?UTF-8?B?'+Buffer.from(proposal.title).toString('base64')+'?='));
      assert.doesNotMatch(head,/^(?:To|Cc|Bcc):/im);
      assert.equal(Buffer.from(encoded,'base64').toString(),proposal.body.replace('\n','\r\n'));
    }else{
      assert.equal(url,'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id');
      const boundary=headers['Content-Type'].split('boundary=')[1];
      const [,meta,part]=body.split('--'+boundary);
      assert.deepEqual(JSON.parse(meta.split('\r\n\r\n')[1]),{name:proposal.title,mimeType:'text/plain',appProperties:{lordOperation:f.out[0].marker}});
      assert.equal(part.split('\r\n\r\n')[1],proposal.body+'\r\n');
    }
  });
  test(p+' cannot replay a lost provider acknowledgement or reuse an older preview',async t=>{
    const f=fixture(t,p);await f.link();await f.link(true);
    const old=approval((await f.run(proposal)).ticket);
    const d=approval((await f.run({...proposal,body:'changed'})).ticket);
    await assert.rejects(f.run(old),/stale/);
    f.lost=true;f.unavailable=true;
    await assert.rejects(f.run(d),/external_failed/);
    await assert.rejects(f.run(d),/stale/);
    assert.equal(f.out.length,1);
  });

  test(p+' reconciles a lost POST, then verifies identical requests without writing again',async t=>{
    const f=fixture(t,p);await f.link();await f.link(true);
    f.lost=true;
    const save=async()=>f.run(approval((await f.run(proposal)).ticket));
    f.ambiguous=true;await assert.rejects(save(),/unconfirmed/);
    f.ambiguous=false;
    assert.deepEqual(await save(),{created:false,verified:true,existing:true});
    f.invalid=true;await assert.rejects(save(),/unconfirmed/);
    assert.equal(f.out.length,1);
    assert.equal(f.reads,4);
  });
}
