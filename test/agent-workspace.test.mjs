import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';

async function listen(server){
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return 'http://127.0.0.1:'+server.address().port;
}

async function workspace(t,{brokerEnabled=true,paused=false,cap=5,mode='inline'}={}){
  const dir=await mkdtemp(join(tmpdir(),'agent-workspace-'));
  const path=join(dir,'test.sqlite');
  const calls=[];
  const broker=createServer(async(req,res)=>{
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    const job=JSON.parse(Buffer.concat(chunks));
    calls.push({job,key:req.headers['idempotency-key']});
    if(paused){
      res.writeHead(409,{'X-Lord-Dispatch':'not-started'});res.end('{}');return;
    }
    const result=job.format==='csv'?'item,amount\nCoffee,8.5':'مراجعة الأرقام';
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({taskId:job.taskId,workspaceId:job.workspaceId,result}));
  });
  const url=await listen(broker);
  const probe=createServer();
  const origin=await listen(probe);
  await new Promise(resolve=>probe.close(resolve));
  const web=spawn(process.execPath,['server.mjs'],{env:{
    ...process.env,APP_ORIGIN:origin,PORT:new URL(origin).port,HOST:'127.0.0.1',DB_PATH:path,
    AGENT_WORKER_MODE:mode,AGENT_EXTENDED_PROTOCOL:'1',
    AGENT_BROKER_URL:brokerEnabled?url+'/run':'',AGENT_BROKER_KEY:brokerEnabled?'fixture':''
  },stdio:['ignore','ignore','inherit']});
  t.after(async()=>{
    if(web.exitCode===null&&web.signalCode===null){
      const stopped=once(web,'exit');web.kill();await stopped;
    }
    await new Promise(resolve=>broker.close(resolve));
    await rm(dir,{recursive:true,force:true});
  });
  for(let i=0;;i++){
    if(i===100)assert.fail('Workspace failed to start');
    assert.equal(web.exitCode,null,'workspace process exited');
    if(await fetch(origin+'/health').then(r=>r.ok,()=>false))break;
    await delay(50);
  }
  const db=new DatabaseSync(path,{timeout:5000});
  try {db.prepare("UPDATE plans SET agent=? WHERE code='Starter'").run(cap);}
  finally {db.close();}

  const api=(cookie,route,data)=>fetch(origin+route,{
    method:data?'POST':'GET',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},
    body:JSON.stringify(data)
  });
  async function signup(handle){
    const response=await api('','/api/register',{handle,password:'synthetic-workspace-pass'});
    assert.equal(response.status,200);
    return response.headers.get('set-cookie').split(';')[0];
  }
  async function json(cookie,route,data){
    const response=await api(cookie,route,data);
    const body=await response.json();
    assert.equal(response.status,data?201:200,route+': '+JSON.stringify(body));
    return body;
  }
  async function complete(cookie,id){
    for(let i=0;i<100;i++){
      const job=await json(cookie,'/api/agent/run?id='+id);
      if(job.state==='complete')return job;
      assert.ok(['queued','running'].includes(job.state),job.state);
      await delay(80);
    }
    assert.fail('Run did not finish');
  }
  const a=await signup('alpha'),b=await signup('beta');
  async function office(id,format){
    const route='/api/agent/artifact?id='+id+'&as='+format;
    assert.equal((await api('',route)).status,401);
    assert.equal((await api(b,route)).status,404);
    const download=await api(a,route);
    assert.equal(download.status,200);
    assert.match(download.headers.get('cache-control'),/no-store/);
    assert.match(download.headers.get('content-disposition'),/^attachment;/);
    const type=format==='xlsx'?'spreadsheetml.sheet':'wordprocessingml.document';
    assert.equal(download.headers.get('content-type'),'application/vnd.openxmlformats-officedocument.'+type);
    const file=Buffer.from(await download.arrayBuffer());
    assert.equal(file.readUInt32LE(0),0x04034b50);
    const manifest=route+'&manifest=1';
    assert.equal((await api('',manifest)).status,401);
    assert.equal((await api(b,manifest)).status,404);
    const proof=await api(a,manifest);
    assert.match(proof.headers.get('cache-control'),/no-store/);
    const text=await (await api(a,'/api/agent/artifact?id='+id)).text();
    const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
    assert.deepEqual(await proof.json(),{format,bytes:file.length,sha256:sha(file),resultSha256:sha(text)});
    const mismatch=await api(a,'/api/agent/artifact?id='+id+'&as='+(format==='xlsx'?'docx':'xlsx'));
    assert.ok([400,404].includes(mismatch.status));
  }
  return {a,b,api,json,calls,complete,office,dbPath:path};
}

test('research compares the complete TXT and DOCX with references but binds review to the answer alone',async t=>{
  const {a,b,api,json,complete,dbPath}=await workspace(t);
  const {id}=await json(a,'/api/work',{mode:'agent',title:'Research note',run:true,format:'txt',requestId:randomUUID()});
  const {result}=await complete(a,id);
  const db=new DatabaseSync(dbPath);
  try{
    const plan={source:'research',sources:[{title:'Original source',url:'https://example.org/'}]};
    db.prepare('INSERT INTO task_controls(job,plan) VALUES(?,?) ON CONFLICT(job) DO UPDATE SET plan=excluded.plan').run(id,JSON.stringify(plan));
  }finally{db.close()}
  const sha=data=>createHash('sha256').update(data).digest('hex');
  for(const format of ['txt','docx']){
    const path='/api/agent/artifact?id='+id+(format==='docx'?'&as=docx':'');
    const file=Buffer.from(await (await api(a,path)).arrayBuffer());
    if(format==='txt')assert.ok(file.toString().includes(result+'\n\nالمصادر\n[1] Original source'));
    assert.equal((await api(b,path+'&manifest=1')).status,404);
    const meta=await json(a,path+'&manifest=1');
    assert.deepEqual(meta,{format,bytes:file.length,sha256:sha(file),resultSha256:sha(result),appendix:'references'});
  }
});

test('direct runs deduplicate submissions, send only selected references and export owner-only files',async t=>{
  const {a,b,api,json,calls,complete,office}=await workspace(t);
  const path='/api/work';
  const file={name:'sales.csv',content:'item,amount,private\nCoffee,8.50,source-only'};
  const task={mode:'agent',title:'اعمل جدول الإيرادات بصيغة CSV',file,run:true,format:'auto',requestId:randomUUID()};
  const run=payload=>json(a,path,payload);
  assert.equal((await api(a,path,{...task,file:{...file,name:'report.exe'}})).status,400);
  assert.equal((await api(a,path,{...task,file:{...file,content:'ع'.repeat(12001)}})).status,400);
  assert.equal((await api(a,path,{...task,format:'unknown'})).status,400);
  assert.deepEqual((await json(a,'/api/state')).work,[]);
  const [first,retry]=await Promise.all([run(task),run(task)]);
  assert.ok(first.id);
  assert.equal(first.id,retry.id);
  assert.equal((await api(a,path,{...task,file:{...file,content:'a,b\nx,2'}})).status,409);
  assert.equal((await api(a,path,{...task,title:'Changed request'})).status,409);
  const completed=await complete(a,first.id);
  assert.equal(completed.format,'csv');
  assert.deepEqual(completed.preview,[['item','amount'],['Coffee','8.5']]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].key,first.id);
  assert.deepEqual(calls[0].job.context,{attachment:file});
  assert.equal((await run(task)).id,first.id);
  await office(first.id,'xlsx');
  const next={mode:'agent',run:true,format:'auto',title:'Summarize in prose',previous:first.id,requestId:randomUUID()};
  assert.equal((await api(b,path,next)).status,404);
  assert.deepEqual((await json(b,'/api/state')).work,[]);
  const review=await complete(a,(await run(next)).id);
  assert.equal(review.format,'txt');
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1].job.context,{message:task.title,reply:completed.result});
  await office(review.id,'docx');
  const chat=await run({mode:'chat',title:'A note',file});
  const selected=await run({mode:'agent',run:true,requestId:randomUUID(),title:'Review note',
    sourceEntry:chat.id,includeSource:true,includeAttachment:false,format:'auto'});
  await complete(a,selected.id);
  assert.deepEqual(calls[2].job.context,{message:'A note'});
  const state=await json(a,'/api/state');
  assert.equal(state.user.membership.agentUsed,3);
  assert.equal(state.work.filter(row=>row.mode==='agent').length,3);
});

test('offline statement reconciliation is atomic, exact, private and metered once per account',async t=>{
  const {a,b,api,json,calls,office}=await workspace(t,{brokerEnabled:false,cap:1});
  const path='/api/agent/reconcile';
  const left={name:'first.csv',content:'site,amount,private\nA,0.1,ignored\nA,0.2,ignored\nB,9,ignored'};
  const right={name:'second.csv',content:'amount,site\n0.3,A\n7,C'};
  const task={title:'مراجعة كشفين',key:'site',amount:'amount',left,right,requestId:randomUUID()};
  assert.equal((await api('',path,task)).status,401);
  for(const invalid of [{key:'missing'},{right:null},{left:{...left,content:'site,amount\nA,bad'}}]){
    assert.equal((await api(a,path,{...task,...invalid})).status,400);
  }
  const before=await json(a,'/api/state');
  assert.deepEqual(before.work,[]);
  assert.equal(before.user.membership.agentUsed,0);
  const [first,retry]=await Promise.all([json(a,path,task),json(a,path,task)]);
  assert.ok(first.id);
  assert.equal(first.id,retry.id);
  assert.equal((await api(a,path,{...task,right:{...right,content:'site,amount\nA,2'}})).status,409);
  const route='/api/agent/run?id='+first.id;
  assert.equal((await api(b,route)).status,404);
  const result=await json(a,route);
  assert.equal(result.state,'complete');
  assert.equal(result.format,'csv');
  assert.equal(result.summary.leftTotal,'9.3');
  assert.equal(result.summary.rightTotal,'7.3');
  assert.equal(result.summary.delta,'-2');
  assert.equal(result.summary.duplicates,1);
  assert.equal(result.csv.after,3);
  assert.equal(result.preview.length,4);
  assert.deepEqual(result.events.map(event=>event.state),['complete']);
  assert.doesNotMatch(JSON.stringify(result),/ignored/);
  await office(first.id,'xlsx');
  // The local tool never sends a private statement result to a model.
  const asReference={mode:'agent',title:'Summarize',run:true,previous:first.id,requestId:randomUUID()};
  assert.equal((await api(a,'/api/work',asReference)).status,404);
  assert.notEqual((await json(b,path,task)).id,first.id);
  const overflow=await api(a,path,{...task,requestId:randomUUID()});
  assert.equal(overflow.status,429);
  assert.equal((await overflow.json()).error,'monthly_cap');
  const after=await json(a,'/api/state');
  assert.equal(after.user.membership.agentUsed,1);
  assert.equal(after.work.length,1);
  assert.equal(calls.length,0);
});

test('unfinished tasks stay private, cannot be exported or referenced, and failed admission leaves no extra draft',async t=>{
  // Hold the queue without a worker so cancellation is deterministic.
  const {a,b,api,json}=await workspace(t,{cap:1,mode:'external'});
  const path='/api/work';
  const {id}=await json(a,path,{mode:'agent',title:'Keep as draft'});
  const task={mode:'agent',title:'Start',run:true,format:'auto',requestId:randomUUID()};
  assert.equal((await api(a,'/api/agent/artifact?id='+id+'&as=docx')).status,404);
  assert.equal((await api(a,path,{...task,previous:id})).status,404);
  assert.equal((await api(a,path,{...task,requestId:undefined})).status,400);
  const {id:started}=await json(a,path,task);
  assert.equal((await api(a,path,{...task,requestId:randomUUID()})).status,429);
  assert.equal((await json(a,path,task)).id,started);
  const state=await json(a,'/api/state');
  assert.equal(state.work.length,2);
  assert.equal(state.user.membership.agentUsed,1);
  const cancel='/api/agent/cancel';
  assert.equal((await api(b,cancel,{id:started})).status,404);
  assert.equal((await api(a,cancel,{id:started})).status,200);
  assert.equal((await json(a,path,task)).id,started);
  const cancelled=await json(a,'/api/agent/run?id='+started);
  assert.equal(cancelled.state,'cancelled');
  assert.equal((await json(a,'/api/state')).user.membership.agentUsed,0);
});

test('a private session admission refusal releases the reservation without replay',async t=>{
  const {a,b,json,api,calls}=await workspace(t,{paused:true,cap:1});
  const run={mode:'agent',title:'Private session',run:true,requestId:randomUUID()};
  const first=await json(a,'/api/work',run);
  let state;
  for(let i=0;i<60;i++){
    state=(await json(a,'/api/agent/run?id='+first.id)).state;
    if(state==='cancelled')break;
    await delay(100);
  }
  assert.equal(state,'cancelled');
  assert.equal(calls.length,1);
  assert.equal((await json(a,'/api/state')).user.membership.agentUsed,0);
  assert.equal((await api(b,'/api/agent/run?id='+first.id)).status,404);
  assert.equal((await api(a,'/api/browser',{action:'private'})).status,404);
  assert.equal((await api('','/api/browser',{action:'private'})).status,401);
});
