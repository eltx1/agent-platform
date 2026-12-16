import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {preferredLanguage} from '../public/language.js';

test('ordered browser locales use the first supported language and fall back to English',()=>{
  assert.equal(preferredLanguage(['fr-FR','AR-EG','en-US']),'ar');
  assert.equal(preferredLanguage(['en-GB','ar']),'en');
  assert.equal(preferredLanguage(['arbitrary','fr','de']),'en');
  assert.equal(preferredLanguage([]),'en');
});

test('initial language follows account, guest choice, browser preference, then English',async t=>{
  const probe=createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const origin='http://127.0.0.1:'+port;
  const web=spawn(process.execPath,['server.mjs'],{env:{PORT:String(port),APP_ORIGIN:origin,DB_PATH:':memory:'},stdio:'inherit'});
  t.after(async()=>{
    if(web.exitCode===null&&web.signalCode===null){
      const stopped=once(web,'exit');web.kill();await stopped;
    }
  });
  for(let i=0;i<100;i++){
    try{if((await fetch(origin+'/health')).ok)break;}catch{}
    await delay(30);
  }

  async function home(expected,accept='',cookie=''){
    const response=await fetch(origin,{headers:{'Accept-Language':accept,Cookie:cookie}});
    assert.equal(response.status,200);
    const vary=response.headers.get('vary').toLowerCase().split(/\s*,\s*/);
    assert.ok(vary.includes('cookie')&&vary.includes('accept-language'));
    assert.equal(response.headers.get('content-language'),expected);
    const html=await response.text();
    assert.ok(html.includes(expected==='ar'?'سلّم المهمة':'Put your Agent'));
    assert.ok(html.includes(expected==='ar'?'خطة إطلاق النشرة':'Newsletter launch plan'));
    const tag=html.match(/<html\b[^>]*>/i)?.[0];
    assert.match(tag,new RegExp('\\blang="'+expected+'"'));
    assert.match(tag,new RegExp('\\bdir="'+(expected==='ar'?'rtl':'ltr')+'"'));
  }
  await home('en');
  await home('en','fr-FR,ar;q=0');
  await home('ar','fr-FR,en-US;q=0.3,ar-EG;q=0.9');
  await home('en','ar-SA;q=0.2,en-GB;q=0.8');
  await home('ar','en-US','lord_language=ar');
  await home('en','ar-EG','lord_language=en');

  const post=(path,data,cookie='')=>fetch(origin+path,{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(data)});
  async function signup(handle){
    const r=await post('/api/register',{handle,password:'local-test-pass'});
    assert.equal(r.status,200);
    return r.headers.get('set-cookie').split(';')[0];
  }
  const save=async(cookie,language)=>(await post('/api/preferences/language',{language},cookie)).status;
  const saved=async cookie=>(await (await fetch(origin+'/api/state',{headers:{Cookie:cookie}})).json()).user.language;
  assert.equal(await save('','ar'),401);
  const a=await signup('first.member'),b=await signup('second');
  assert.equal((await post('/api/preferences/language',{language:'en',handle:'second'},a)).status,409);
  assert.equal(await saved(a),null);
  await home('ar','en-US',a+'; lord_language=ar');
  assert.equal(await save(a,'ar'),200);
  assert.equal(await saved(b),null);
  assert.equal(await save(b,'en'),200);
  assert.equal(await save(a,'fr'),400);
  assert.equal(await saved(a),'ar');
  assert.equal(await saved(b),'en');
  await home('ar','en-US',a+'; lord_language=en');
  await home('en','ar-EG',b+'; lord_language=ar');
  for(const handle of ['.alice','alice.','al..ice','f@site.net','x.', 'a'.repeat(33)]){
    assert.equal((await post('/api/register',{handle,password:'local-test-pass'})).status,400,handle);
  }
  const dotted={handle:'First.Member',password:'local-test-pass'};
  assert.equal((await post('/api/register',dotted)).status,409);
  const login=await post('/api/login',dotted);
  assert.equal(login.status,200);
  assert.equal(await saved(login.headers.get('set-cookie').split(';')[0]),'ar');
  const separate=await signup('firstmember');
  assert.equal(await saved(separate),null);
});
