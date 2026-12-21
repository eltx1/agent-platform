import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import net from 'node:net';
import http from 'node:http';
import { randomUUID } from 'node:crypto';

test('accounts, private results, public posts and origin checks', async t => {
  const dir=await mkdtemp(join(tmpdir(),'workspace-test-'));
  const portProbe=net.createServer();portProbe.listen(0,'127.0.0.1');await once(portProbe,'listening');
  const port=portProbe.address().port;await new Promise(ok=>portProbe.close(ok));
  const url='http://127.0.0.1:'+port;
  let called=0,recoveries=0,uncertainCalls=0;const sent=[];
  const upstream=http.createServer(async(req,res)=>{
    assert.equal(req.headers.authorization,'Bearer test-pilot-key');
    let body='';for await(const chunk of req) body+=chunk;
    const payload=JSON.parse(body);
    assert.equal(payload.max_tokens,4096);
    if(payload.messages.at(-1).content==='Recover the answer'){
      assert.equal(payload.stream,true);
      if(++recoveries===1){res.writeHead(429);res.end();return;}
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      res.write('data: {"choices":[{"delta":{"content":"first "}}]}\r\n\r\n');
      res.write('data: {"choices":[{"delta":{"content":"second"},"finish_reason":"length"}]}\n\n');
      res.end('data: [DONE]\n\n');return;
    }
    if(payload.messages.at(-1).content==='Unconfirmed result'){
      assert.equal(payload.stream,true);uncertainCalls++;
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      res.end('data: {"choices":[{"delta":{"content":"Partial reply"}}]}\n\n');return;
    }
    called++;sent.push(JSON.parse(body).messages);
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{content:'integration result'}}]}));
  });
  upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
  t.after(()=>upstream.close());
  const app=spawn(process.execPath,['server.mjs'],{env:{...process.env,VIDEO_R2_BUCKET:'',VIDEO_R2_ACCOUNT_ID:'',VIDEO_R2_ACCESS_KEY_ID:'',VIDEO_R2_SECRET_ACCESS_KEY:'',VIDEO_EDGE_SECRET:'',HOST:'127.0.0.1',DB_PATH:join(dir,'test.sqlite'),APP_ORIGIN:url,PORT:String(port),SIGNUP_CODE:'pilot',CHAT_GATEWAY_URL:'http://127.0.0.1:'+upstream.address().port,CHAT_GATEWAY_KEY:'test-pilot-key',CHAT_MODEL:'test',CHAT_DAILY_TURNS:'1',CHAT_GATEWAY_STREAM:'1',CHAT_MAX_OUTPUT_TOKENS:'4096'}});
  t.after(async()=>{if(app.exitCode===null){const end=once(app,'exit');app.kill();await end}await rm(dir,{recursive:true,force:true})});
  for(let i=0;i<100;i++){try {if((await fetch(url+'/health')).ok)break}catch{}await new Promise(ok=>setTimeout(ok,30))}
  const post=(path,body,cookie='',origin=url)=>fetch(url+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)});
  const state=async cookie=>(await fetch(url+'/api/state',{headers:{Cookie:cookie}})).json();
  async function signup(handle){
    const r=await post('/api/register',{handle,password:'long-secret-demo'});
    assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];
  }
  // Exercise public signup even on hosts with an old SIGNUP_CODE in their environment.
  const a=await signup('salma'),b=await signup('omar');
  const navigation=await fetch(url+'/',{method:'POST',headers:{'Sec-Fetch-Dest':'document','Content-Type':'application/x-www-form-urlencoded','Accept':'text/html'},body:'unused=true',redirect:'manual'});
  assert.equal(navigation.status,303);
  assert.equal(navigation.headers.get('location'),'/');
  assert.equal(navigation.headers.get('set-cookie'),null);
  const unchanged=await fetch(url+'/api/login',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'text/html'},body:'unused=true',redirect:'manual'});
  assert.equal(unchanged.status,403);
  assert.equal(unchanged.headers.get('set-cookie'),null);
  assert.equal((await fetch(url+'/api/admin/ai/routes',{headers:{Cookie:a}})).status,403);
  const guestHome=await fetch(url);
  const memberHome=await fetch(url,{headers:{Cookie:a}});
  assert.match(guestHome.headers.get('cache-control'),/no-store/);
  assert.equal(memberHome.headers.get('vary'),'Cookie, Accept-Language');
  assert.match(await guestHome.text(),/<section id="landing" aria-labelledby="guestTitle">/);
  assert.match(await memberHome.text(),/<section id="landing" hidden/);
  assert.equal((await state(a)).user.admin,false);
  assert.equal((await state(a)).wallet,true);
  const walletFor=cookie=>fetch(url+'/api/member-wallet',{headers:{Cookie:cookie}});
  const firstWallet=await (await walletFor(a)).json(),secondWallet=await (await walletFor(b)).json();
  assert.ok(firstWallet.id && secondWallet.id);
  assert.notEqual(firstWallet.id,secondWallet.id);
  assert.equal(firstWallet.earnings.amountMinor,0);
  assert.equal((await walletFor('')).status,401);
  assert.equal((await fetch(url+'/api/admin/creator-rewards',{headers:{Cookie:a}})).status,403);
  assert.equal((await post('/api/videos/prepare',{request:randomUUID(),type:'video/mp4',bytes:32},a)).status,503);
  assert.equal((await fetch(url+'/api/videos/delivery-info?post=test',{headers:{Cookie:a}})).status,403);
  assert.equal((await post('/api/admin/creator-rewards/settle',{period:'2025-01'},b)).status,403);
  assert.equal((await post('/api/work',{mode:'compare',title:'Private comparison',left:'a\nb\nb',right:'b\nc'},a)).status,201);
  assert.deepEqual(JSON.parse((await state(a)).work[0].result),{added:['c'],removed:['a'],common:['b']});
  assert.deepEqual((await state(b)).work,[]);
  assert.equal((await fetch(url+'/api/admin/ai',{headers:{Cookie:a}})).status,403);
  assert.equal((await post('/api/chat',{title:'force',model:'my-route',requestId:randomUUID()},a)).status,403);
  const rootPost=await fetch(url+'/',{method:'POST',redirect:'manual',headers:{'sec-fetch-mode':'navigate','sec-fetch-dest':'document'}});
  // Fetch supplies its own mode. A non-navigation must never reach an action.
  assert.ok([303,403].includes(rootPost.status));
  assert.equal((await post('/_local/agent-policy',{action:'select'},a)).status,403);
  const turn={title:'one turn',requestId:randomUUID()};
  assert.equal((await post('/api/chat',turn,a)).status,201);
  assert.equal((await post('/api/chat',turn,a)).status,200);
  assert.equal((await post('/api/chat',{...turn,requestId:randomUUID()},a)).status,429);
  assert.equal(called,1);
  assert.equal((await state(a)).work[0].result,'integration result');
  {
    const call=(obj,cookie=a)=>post('/api/lord',obj,cookie);
    const id=(await state(a)).work[0].id;
    const share={action:'share',confirm:true,preview:'integration result',id,hours:1};
    assert.equal((await call(share,b)).status,404);
    assert.equal((await call({...share,preview:'unseen'})).status,409);
    const r=await call(share);assert.equal(r.status,200);
    const link=await r.json();
    const view=(cookie='')=>post('/api/public-result',{key:link.key},cookie);
    for(const cookie of ['',a,b,'workspace=invalid; edge=verified']){
      const answer=await view(cookie);
      assert.equal(answer.headers.has('set-cookie'),false);
      assert.equal(answer.headers.get('cache-control'),'no-store');
      assert.deepEqual(await answer.json(),{result:'integration result',expires:link.expires});
    }
    assert.equal((await post('/api/public-result',{key:link.key},b,'https://elsewhere.invalid')).status,403);
    assert.equal((await post('/api/public-result',{key:link.key,extra:'x'.repeat(550)},a)).status,413);
    assert.equal((await call({action:'revoke',id:link.id},b)).status,404);
    assert.equal((await call({action:'revoke',id:link.id})).status,200);
    assert.equal((await view()).status,404);
    assert.equal((await view(a)).status,404);
    const doc={kind:'draft',action:'save',name:'Report',category:'pptx',body:'First slide\nAn idea\n---\nثاني شريحة\nهنا'};
    const out=await call(doc);assert.equal(out.status,200);
    const saved=await out.json();
    const download=cookie=>fetch(url+'/api/lord/file?id='+saved.id+'&revision=1',{headers:{Cookie:cookie}});
    assert.equal((await download(b)).status,404);
    const deck=await download(a);
    assert.equal(deck.status,200);
    assert.match(deck.headers.get('content-type'),/presentationml/);
    assert.ok(Buffer.from(await deck.arrayBuffer()).includes('ppt/slides/slide2.xml'));
    assert.equal((await call({...doc,...saved})).status,200);
    assert.equal((await download(a)).status,409);
    assert.equal((await call({...doc,...saved})).status,409);
    const estimate=await (await call({action:'estimate',channel:'chat',bytes:30,calls:1})).json();
    assert.ok(estimate.input>0&&estimate.output>0);assert.equal(estimate.usd,null);
    assert.equal(estimate.route,undefined);assert.equal(called,1);
    for(const path of ['/result','/api/shared-result']){
      const page=await fetch(url+path,{redirect:'error'});assert.equal(page.status,200);
      assert.match(page.headers.get('content-type'),/^text\/html/);
      assert.equal(page.headers.get('referrer-policy'),'no-referrer');
      assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
      assert.match(await page.text(),/noindex/);
    }
  }
  assert.equal((await state(b)).work.length,0);
  assert.equal((await post('/api/posts',{body:'wrong origin'},a,'https://elsewhere.invalid')).status,403);
  assert.equal((await post('/api/posts',{body:'test'},'')).status,401);
  assert.equal((await post('/api/posts',{body:'Public note'},b)).status,201);
  const feed=await (await fetch(url+'/api/posts')).json();
  assert.deepEqual(feed.map(p=>[p.handle,p.body]),[['omar','Public note']]);
  // Raise only this test account's cap to exercise a live contextual reply.
  const {DatabaseSync}=await import('node:sqlite');
  const probe=new DatabaseSync(join(dir,'test.sqlite'));
  probe.prepare("INSERT INTO quota_overrides(user,chat,agent) SELECT id,3,NULL FROM users WHERE handle='salma'").run();
  probe.close();
  const legacyThreads=(await state(a)).threads;
  assert.equal(legacyThreads.length,1);
  const thread=legacyThreads[0].id;
  const readThread=cookie=>fetch(url+'/api/conversation?id='+thread,{headers:{Cookie:cookie}});
  assert.equal((await readThread(b)).status,404);
  assert.equal((await (await readThread(a)).json()).entries[0].result,'integration result');
  assert.equal((await post('/api/work',{mode:'chat',title:'draft',thread},b)).status,404);
  assert.equal((await post('/api/work',{mode:'chat',title:'follow up',thread},a)).status,201);
  assert.equal((await (await readThread(a)).json()).entries.length,2);
  assert.equal((await post('/api/chat',{thread,title:'second turn',requestId:randomUUID()},a)).status,201);
  assert.equal(sent.at(-1)[0].role,'system');
  assert.deepEqual(sent.at(-1).slice(1),[{role:'user',content:'one turn'},{role:'assistant',content:'integration result'},{role:'user',content:'second turn'}]);
  const file={name:'private-ledger.csv',content:'item,qty\ninvoice,2'};
  const withFile={thread,title:'Check the ledger',file,requestId:randomUUID()};
  const admitted=await post('/api/chat',withFile,a);
  assert.equal(admitted.status,201);
  const {id:messageId}=await admitted.json();
  assert.ok(sent.at(-1).at(-1).content.includes('private-ledger.csv'));
  assert.equal((await post('/api/chat',{...withFile,file:{...file,content:'changed'}},a)).status,409);
  assert.equal(called,3);
  const get=(path,cookie)=>fetch(url+path,{headers:{Cookie:cookie}});
  const filePath='/api/chat-file?id='+messageId;
  assert.deepEqual(await (await get(filePath,a)).json(),file);
  assert.equal((await get(filePath,b)).status,404);
  const search='/api/conversations/search?q=private-ledger';
  assert.deepEqual((await (await get(search,a)).json()).map(row=>row.id),[thread]);
  assert.deepEqual(await (await get(search,b)).json(),[]);
  const privateDraft=await post('/api/work',{mode:'chat',title:'Private draft',file},b);
  assert.equal(privateDraft.status,201);
  const draft=await privateDraft.json();
  assert.equal((await get('/api/conversation?id='+thread+'&before='+draft.id,a)).status,404);
  assert.equal((await get('/api/conversation?id='+thread+'&focus='+draft.id,a)).status,404);
  assert.equal((await get('/api/conversation?id='+draft.thread,b)).status,200);
  for(let i=0;i<51;i++){
    const response=await post('/api/work',{mode:'chat',thread,title:'Older page test '+i},a);
    assert.equal(response.status,201);
  }
  const page=await (await readThread(a)).json();
  assert.equal(page.entries.length,50);
  const older=await (await get('/api/conversation?id='+thread+'&before='+page.before,a)).json();
  assert.equal(older.before,null);
  assert.equal(new Set([...older.entries,...page.entries].map(e=>e.id)).size,55);
  const focus=await (await get('/api/conversation?id='+thread+'&focus='+messageId,a)).json();
  assert.equal(focus.entries.at(-1).filename,file.name);
  await post('/api/conversation/edit',{id:thread,title:'My project'},a);
  assert.equal((await state(a)).threads[0].title,'My project');
  await post('/api/conversation/edit',{id:thread,archive:true},a);
  assert.equal((await state(a)).threads.length,0);
  assert.equal((await post('/api/conversation/edit',{id:thread,restore:true},b)).status,404);
  await post('/api/conversation/edit',{id:thread,restore:true},a);
  assert.equal((await state(a)).threads.length,1);
  assert.equal((await post('/api/logout',{},a)).status,200);
  assert.equal((await state(a)).user,null);
  assert.equal((await post('/api/login',{handle:'salma',password:'bad-pass-123'})).status,401);
  assert.equal((await post('/api/login',{handle:'salma',password:'long-secret-demo'})).status,200);
  const sendStream=(cookie,body)=>fetch(url+'/api/chat',{method:'POST',headers:{Origin:url,'Content-Type':'application/json',Cookie:cookie,Accept:'application/x-ndjson'},body:JSON.stringify(body)});
  const status=(cookie,id)=>get('/api/chat/status?id='+encodeURIComponent(id),cookie).then(r=>r.json());
  const frames=async response=>(await response.text()).trim().split('\n').map(JSON.parse);
  const recovery={title:'Recover the answer',requestId:randomUUID()};
  const rejected=await sendStream(b,recovery);
  assert.ok(rejected.headers.get('content-type').startsWith('application/x-ndjson'));
  assert.deepEqual((await frames(rejected)).at(-1),{type:'error',code:'provider_rejected'});
  assert.equal((await state(b)).user.membership.chatUsed,0);
  assert.equal((await status(b,recovery.requestId)).state,'rejected');
  assert.deepEqual(await status('',recovery.requestId),{error:'login'});
  const c=await signup('layla');
  assert.deepEqual(await status(c,recovery.requestId),{state:'missing'});
  assert.equal((await sendStream(b,{...recovery,title:'Edited prompt'})).status,409);
  assert.equal(recoveries,1);
  const recovered=await frames(await sendStream(b,recovery));
  assert.equal(recovered.filter(f=>f.type==='delta').map(f=>f.delta).join(''),'first second');
  const completed=recovered.at(-1);
  assert.equal(completed.type,'done');
  assert.equal(completed.truncated,true);
  assert.equal((await status(b,recovery.requestId)).id,completed.id);
  assert.equal((await state(b)).user.membership.chatUsed,1);
  const history=(await (await get('/api/conversation?id='+completed.thread,b)).json()).entries.at(-1);
  assert.equal(history.result,'first second');
  assert.equal(history.truncated,1);
  assert.equal((await sendStream(b,recovery)).status,200);
  assert.equal(recoveries,2);
  const uncertain={title:'Unconfirmed result',requestId:randomUUID()};
  const incomplete=await frames(await sendStream(c,uncertain));
  assert.deepEqual(incomplete.at(-1),{type:'error',code:'provider_failed'});
  assert.equal((await status(c,uncertain.requestId)).state,'uncertain');
  assert.equal((await state(c)).user.membership.chatUsed,1);
  assert.deepEqual(await (await sendStream(c,uncertain)).json(),{error:'inference_uncertain'});
  assert.equal(uncertainCalls,1);

});
