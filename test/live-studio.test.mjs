import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {enableArabic} from '../lib/transform.mjs';
import {studioExample} from '../lib/studio-examples.mjs';
import {arabicVoice,installVoice} from '../lib/arabic-voice.mjs';
import {googleGrantStatus,googleRead,googleReadFailure,verifyGoogleRead} from '../public/google-session.js';

test('browser grants admit identity fields with exactly the requested service and refuse broader permissions',()=>{
  const expected='https://www.googleapis.com/auth/drive.readonly';
  for(const value of [null,undefined,{},'', 'email openid','profile','s'.repeat(5000)]){
    assert.equal(googleGrantStatus(value,expected),'missing');
  }
  for(const value of [expected,'  '+expected+' openid email profile  ', 'https://www.googleapis.com/auth/userinfo.email '+expected]){
    assert.equal(googleGrantStatus(value,expected),'ok');
  }
  for(const extra of ['drive','drive.file','gmail.readonly','gmail.compose','calendar.readonly','malformed']){
    assert.equal(googleGrantStatus(expected+' https://www.googleapis.com/auth/'+extra,expected),'unexpected');
  }
});

test('sign-in alone cannot pass service verification, no names, messages or addresses are requested',async()=>{
  for(const provider of ['drive','docs','sheets','gmail']){
    const mail=provider==='gmail';
    const endpoint=mail?'https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=messagesTotal':'https://www.googleapis.com/drive/v3/about?fields=kind';
    for(const bad of [{},{messagesTotal:-1},{kind:'other'},{messagesTotal:'23'},null]){
      await assert.rejects(verifyGoogleRead(provider,async()=>bad),/invalid/);
    }
    assert.equal(await verifyGoogleRead(provider,async url=>{
      assert.equal(url,endpoint);
      return mail?{messagesTotal:0}:{kind:'drive#about'};
    }),undefined);
    await assert.rejects(verifyGoogleRead(provider,async()=>{throw Error('scope')}),/scope/);
  }
  await assert.rejects(verifyGoogleRead('calendar',()=>assert.fail()),/provider/);
});

test('temporary Google failures expose only bounded service or scope categories',async()=>{
  const reason=async (r,key='details')=>googleReadFailure(Response.json({error:{[key]:[{reason:r}],message:'private'}},{status:403}));
  assert.equal(await reason('SERVICE_DISABLED'),'disabled');
  assert.equal(await reason('accessNotConfigured','errors'),'disabled');
  assert.equal(await reason('ACCESS_TOKEN_SCOPE_INSUFFICIENT'),'scope');
  assert.equal(await reason('insufficientPermissions','errors'),'scope');
  assert.equal(await reason('unknown'),'denied');
  assert.equal(await reason('userRateLimitExceeded','errors'),'quota');
  for(const [status,expected] of [[401,'expired'],[429,'quota'],[503,'external'],[403,'denied']]){
    assert.equal(await googleReadFailure(new Response('private',{status})),expected);
  }
  const oversized=Response.json({error:{details:[{reason:'SERVICE_DISABLED'}],message:'x'.repeat(17000)}},{status:403});
  assert.equal(await googleReadFailure(oversized),'denied');
});

async function sample(name,method='GET',range){
  const response={writeHead(status,headers){Object.assign(this,{status,headers})},end(b){this.body=b}};
  response.handled=await studioExample({method,headers:{range}},response,'/api/examples/'+name);
  return response;
}
test('public examples only serve fixed outputs and the offline app keeps its exact CSP',async()=>{
  const page=await sample('page'),zip=await sample('page.zip'),app=await sample('profit');
  assert.equal(page.status,200);assert.equal(app.status,200);
  assert.match(page.body.toString(),/ضفّة النيل/);
  assert.equal(zip.body.toString('ascii',0,2),'PK');
  const nonce=app.body.toString().match(/<script nonce="(\w+)"/)[1];
  assert.ok(app.headers['Content-Security-Policy'].includes("'nonce-"+nonce+"'"));
  assert.ok(!app.headers['Content-Security-Policy'].includes('allow-same-origin'));
  assert.match(app.body.toString(),/بيانات تجريبية/);
  assert.equal((await sample('page','HEAD')).body,undefined);
  assert.equal((await sample('private')).handled,false);
});
test('the Arabic runtime never installs partial packages or follows redirects, and backs off after failure',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'lord-speech-'));
  try{
    let calls=0;
    const request=async (url,opts)=>{
      assert.equal(url,'https://cdn.jsdelivr.net/npm/espeak-ng@1.0.2/dist/espeak-ng.js');
      assert.equal(opts.redirect,'error');
      assert.equal(opts.credentials,'omit');
      calls++;return new Response('incomplete');
    };
    await assert.rejects(installVoice(dir,request),/voice_integrity/);
    assert.deepEqual(await readdir(dir),[]);
    let time=2000;
    const voice=arabicVoice(dir,{request,now:()=>time});
    await Promise.all([voice.warm(),voice.warm()]);
    await assert.rejects(voice.speak('اختبار محلي'),/audio_unavailable/);
    assert.equal(calls,2);
    time+=61000;
    assert.equal(await voice.warm(),null);assert.equal(calls,3);
  }finally{await rm(dir,{recursive:true,force:true})}
});
test('concurrent early voice package failures clean every temporary file before rejecting',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'lord-voice-early-'));
  try{
    const attempts=Array.from({length:32},(_,i)=>installVoice(dir,async()=>{
      if(i%3===0)return new Response(new Uint8Array(0));
      if(i%3===1)return new Response(Uint8Array.of(i));
      return new Response(new ReadableStream({start(c){c.error(Error('truncated'))}}));
    }));
    const states=await Promise.allSettled(attempts);
    assert.ok(states.every(r=>r.status==='rejected'&&['voice_integrity','truncated'].includes(r.reason.message)));
    assert.deepEqual(await readdir(dir),[]);
  }finally{await rm(dir,{recursive:true,force:true})}
});
test('temporary Drive listing and exports use fixed paths and a type check on the selected file',async()=>{
  const get=async(url,options)=>{
    assert.ok(url.startsWith('https://www.googleapis.com/drive/v3/files'));
    if(url.includes('export?')){
      assert.equal(options.plain,true);
      assert.equal(new URL(url).searchParams.get('mimeType'),'text/csv');
      return 'A,B\n2,3';
    }
    if(url.includes('fields=mimeType'))return {mimeType:'application/vnd.google-apps.spreadsheet'};
    return {files:[{id:'f_10',name:'Summary'}]};
  };
  assert.equal((await googleRead('drive','a',null,get)).items[0].name,'Summary');
  assert.equal((await googleRead('sheets','','f_10',get)).body,'A,B\n2,3');
  await assert.rejects(googleRead('docs','','f_10',get),/type/);
  await assert.rejects(googleRead('docs','','../a',get),/id/);
});
test('temporary Gmail only projects header text and selected plain text, omitting attachments',async()=>{
  const message={payload:{headers:[{name:'Subject',value:'موضوع'}],parts:['','private.txt'].map(filename=>({
    filename,mimeType:'text/plain',body:{data:Buffer.from(filename||'محتوى').toString('base64url')}}))}};
  const get=async(url)=>url.includes('messages?')?{messages:[{id:'a1'}]}:message;
  assert.equal((await googleRead('gmail','',null,get)).items[0].name,'موضوع');
  assert.equal((await googleRead('gmail','','a1',get)).body,'محتوى');
});
test('temporary reports are read-only, bounded and use the selected resource',async()=>{
  await assert.rejects(googleRead('analytics','https://other/',null,()=>assert.fail()),/property/);
  const analytics=await googleRead('analytics','321',null,async(url,opts)=>{
    assert.equal(url,'https://analyticsdata.googleapis.com/v1beta/properties/321:runReport');
    assert.equal(opts.data.limit,'7');
    return {rows:[{dimensionValues:[{value:'20261227'}],metricValues:[{value:'41'}]}]};
  });
  assert.match(analytics.body,/20261227,41/);
  const calendar=await googleRead('calendar','',null,async()=>({items:[{summary:'Review'}]}));
  assert.match(calendar.body,/Review/);
  const ads=await googleRead('admanager','',null,async()=>({networks:Array(30).fill({displayName:'Report'})}));
  assert.equal(ads.body.split('\n').length,25);
  await assert.rejects(googleRead('googleads','',null,()=>assert.fail()),/provider/);
});
test('voice samples serve iOS range probes and reject unsatisfiable offsets',async()=>{
  enableArabic({warm:async()=>Buffer.from('RIFF0000WAVE')});
  const probe=await sample('voice-ar.wav','GET','bytes=0-1');
  assert.equal(probe.status,206);
  assert.equal(probe.headers['Content-Range'],'bytes 0-1/12');
  assert.equal(probe.body.toString(),'RI');
  assert.equal((await sample('voice-ar.wav','GET','bytes=30-')).status,416);
  assert.equal((await sample('voice-ar.wav','HEAD')).body,undefined);
});
