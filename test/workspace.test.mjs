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
  let called=0;
  const upstream=http.createServer(async(req,res)=>{
    assert.equal(req.headers.authorization,'Bearer test-pilot-key');
    let body='';for await(const chunk of req) body+=chunk;
    assert.equal(JSON.parse(body).max_tokens,768);
    called++;
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{content:'integration result'}}]}));
  });
  upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
  t.after(()=>upstream.close());
  const app=spawn(process.execPath,['server.mjs'],{env:{...process.env,HOST:'127.0.0.1',DB_PATH:join(dir,'test.sqlite'),APP_ORIGIN:url,PORT:String(port),SIGNUP_CODE:'pilot',CHAT_GATEWAY_URL:'http://127.0.0.1:'+upstream.address().port,CHAT_GATEWAY_KEY:'test-pilot-key',CHAT_MODEL:'test',CHAT_DAILY_TURNS:'1'}});
  t.after(async()=>{if(app.exitCode===null){const end=once(app,'exit');app.kill();await end}await rm(dir,{recursive:true,force:true})});
  for(let i=0;i<100;i++){try {if((await fetch(url+'/health')).ok)break}catch{}await new Promise(ok=>setTimeout(ok,30))}
  const post=(path,body,cookie='',origin=url)=>fetch(url+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)});
  const state=async cookie=>(await fetch(url+'/api/state',{headers:{Cookie:cookie}})).json();
  async function signup(handle){
    const r=await post('/api/register',{handle,password:'long-secret-demo',code:'pilot'});
    assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];
  }
  assert.equal((await post('/api/register',{handle:'user0',password:'long-secret-demo'})).status,403);
  const a=await signup('salma'),b=await signup('omar');
  assert.equal((await post('/api/work',{mode:'compare',title:'Private comparison',left:'a\nb\nb',right:'b\nc'},a)).status,201);
  assert.deepEqual(JSON.parse((await state(a)).work[0].result),{added:['c'],removed:['a'],common:['b']});
  assert.deepEqual((await state(b)).work,[]);
  const turn={title:'one turn',requestId:randomUUID()};
  assert.equal((await post('/api/chat',turn,a)).status,201);
  assert.equal((await post('/api/chat',turn,a)).status,200);
  assert.equal((await post('/api/chat',{...turn,requestId:randomUUID()},a)).status,429);
  assert.equal(called,1);
  assert.equal((await state(a)).work[0].result,'integration result');
  assert.equal((await state(b)).work.length,0);
  assert.equal((await post('/api/posts',{body:'wrong origin'},a,'https://elsewhere.invalid')).status,403);
  assert.equal((await post('/api/posts',{body:'test'},'')).status,401);
  assert.equal((await post('/api/posts',{body:'Public note'},b)).status,201);
  const feed=await (await fetch(url+'/api/posts')).json();
  assert.deepEqual(feed.map(p=>[p.handle,p.body]),[['omar','Public note']]);
  assert.equal((await post('/api/logout',{},a)).status,200);
  assert.equal((await state(a)).user,null);
  assert.equal((await post('/api/login',{handle:'salma',password:'bad-pass-123'})).status,401);
  assert.equal((await post('/api/login',{handle:'salma',password:'long-secret-demo'})).status,200);
});
