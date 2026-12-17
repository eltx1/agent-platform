import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

test('admin limits reach chat and agent APIs with one receipt per admission',async t=>{
  const host='127.0.0.1',root=mkdtempSync(join(tmpdir(),'lord-admin-')),path=join(root,'app.sqlite');
  const received=[];
  const gateway=createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    received.push(JSON.parse(raw).max_tokens);
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({choices:[{message:{content:'ok'}}]}));
  }).listen(0,host);
  await once(gateway,'listening');
  const socket=createServer().listen(0,host);
  await once(socket,'listening');
  const port=socket.address().port;
  socket.close();await once(socket,'close');
  const origin='http://'+host+':'+port,admin=randomUUID();
  const child=spawn(process.execPath,[fileURLToPath(new URL('../server.mjs',import.meta.url))],{
    cwd:root,env:{HOME:root,HOST:host,PORT:String(port),APP_ORIGIN:origin,AGENT_WORKER_MODE:'external',DB_PATH:path,
      AGENT_BROKER_URL:origin+'/unused',AGENT_BROKER_KEY:randomUUID(),PLATFORM_ADMIN_ID:admin,
      CHAT_GATEWAY_URL:'http://'+host+':'+gateway.address().port,CHAT_GATEWAY_KEY:randomUUID(),CHAT_MODEL:'fixture',CHAT_DAILY_TURNS:'5'},
    stdio:['ignore','ignore','inherit']
  });
  const exit=once(child,'exit');
  t.after(async()=>{child.kill();await exit;gateway.close();rmSync(root,{recursive:true,force:true})});
  for(let i=0;i<60;i++){
    try{if((await fetch(origin+'/health')).ok)break}catch{}
    await delay(100);
  }
  const db=new DatabaseSync(path,{timeout:5000}),secret=randomBytes(32).toString('hex');
  try{
    db.prepare("INSERT INTO users VALUES (?,'operator','','')").run(admin);
    db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(createHash('sha256').update(secret).digest('hex'),admin,Date.now()+60000);
  }finally{db.close()}
  const call=(cookie,path,data)=>fetch(origin+'/api/'+path,{method:data?'POST':'GET',
    headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
  const edit=(route,data)=>call('workspace='+secret,'admin/'+route,data);
  const signup=await call('','register',{handle:'subscriber',password:randomUUID()});
  const member=signup.headers.get('set-cookie').split(';')[0];
  const api=(path,data)=>call(member,path,data);
  assert.equal((await api('admin/operations')).status,403);
  assert.equal((await edit('plan',{plan:'Plus',chat:1,chatPeriod:'month',agent:10,agentDaily:1,outputTokens:800,adfree:true})).status,200);
  assert.equal((await edit('member',{handle:'subscriber',plan:'Plus',days:1,outputTokens:512})).status,200);
  for(const path of ['admin/ads','admin/alerts']){
    assert.equal((await api(path)).status,403);
    assert.equal((await api(path,{})).status,403);
  }
  const {surfaces,version}=await (await edit('ads')).json();
  surfaces.web.feed='/12345/fixture_feed';
  surfaces.ios.feed='/12345/fixture_ios';
  assert.equal((await edit('ads',{version,enabled:true,surfaces})).status,200);
  for(const surface of ['web','ios']){
    const route='ads/delivery?surface='+surface;
    assert.deepEqual(await (await api(route)).json(),{enabled:false});
    assert.equal((await (await call('',route)).json()).feed,surfaces[surface].feed);
  }
  assert.equal((await edit('ads',{version:version+1,name:'ads.txt',content:'example.org, id, DIRECT'})).status,200);
  const file=await fetch(origin+'/ads.txt');
  assert.equal(await file.text(),'example.org, id, DIRECT');
  assert.match(file.headers.get('Content-Type'),/^text\/plain/);
  assert.equal((await fetch(origin+'/app-ads.txt')).status,404);
  assert.equal((await fetch(origin+'/ads.txt',{method:'HEAD'})).headers.get('Content-Length'),'23');
  const input={requestId:randomUUID(),title:'test'};
  assert.equal((await api('chat',input)).status,201);
  assert.equal((await api('chat',input)).status,200);
  assert.equal((await (await api('chat',{...input,requestId:randomUUID()})).json()).error,'monthly_chat_cap');
  assert.deepEqual(received,[512]);
  assert.equal((await edit('quota',{handle:'subscriber',chat:3,agent:null,outputTokens:null})).status,200);
  assert.equal((await api('chat',{...input,requestId:randomUUID()})).status,201);
  assert.deepEqual(received,[512,800]);
  const task=()=>api('work',{mode:'agent',title:'test',requestId:randomUUID(),run:true});
  const job=await (await task()).json();
  assert.ok(job.id);
  assert.equal((await (await task()).json()).error,'daily_task_cap');
  assert.equal((await api('agent/cancel',{id:job.id})).status,200);
  assert.equal((await task()).status,201);
  const m=(await (await api('state')).json()).user.membership;
  assert.deepEqual([m.chatUsed,m.agentDailyUsed,m.agentUsed],[2,1,1]);
});
