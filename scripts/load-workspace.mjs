// Local-only integration load test. No URL, database, model or credential input.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {Agent,createServer,request} from 'node:http';
import {availableParallelism,tmpdir,freemem} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import {parseArgs} from 'node:util';
import {modelBridge} from '../infra/tenant/pilot/host-model.mjs';

const {values}=parseArgs({options:Object.fromEntries(
  ['steps','rounds','parallel','relay','agent-ms','chat-ms','poll-ms','chat-percent'].map(k=>[k,{type:'string'}])
)});
function number(key,value,min,max){
  if(!/^\d+$/.test(value)||+value<min||+value>max)throw Error(key+' must be between '+min+' and '+max);
  return +value;
}
const processors=availableParallelism();
const config={
  steps:(values.steps??'2,6,12,24').split(',').map(n=>number('users',n,2,24)),
  rounds:number('rounds',values.rounds??2,1,4),
  parallel:number('parallel',values.parallel??processors,1,processors),
  relay:number('relay',values.relay??Math.min(8,processors),1,8),
  agentMs:number('agent-ms',values['agent-ms']??1500,0,5000),
  chatMs:number('chat-ms',values['chat-ms']??250,0,5000),
  pollMs:number('poll-ms',values['poll-ms']??200,100,1000),
  chatPercent:number('chat-percent',values['chat-percent']??33,0,100)
};
assert(config.steps.length<=6&&config.steps.every((n,i,a)=>i===0||n>a[i-1]),'Use up to six increasing steps');
const host='127.0.0.1',base='http://'+host+':24417',origin='https://workspace.invalid';
const usage={prompt_tokens:80,completion_tokens:20,total_tokens:100};
const secret=()=>randomBytes(32).toString('hex');
const now=()=>performance.now();
const timings=a=>{
  const sorted=a.toSorted((x,y)=>x-y),p=q=>Math.round(sorted[Math.ceil(q*a.length)-1]);
  return a.length?{n:a.length,p50:p(.5),p95:p(.95),max:p(1)}:null;
};

function fixture(key,fn){
  return createServer(async(req,res)=>{
    if(req.method!=='POST'||req.headers.authorization!=='Bearer '+key)return res.writeHead(403).end();
    try{
      const chunks=[];
      for await(const part of req)chunks.push(part);
      const reply=await fn(req.url,JSON.parse(Buffer.concat(chunks)));
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(reply));
    }catch(e){
      console.error('Local fixture error',e.message);
      res.writeHead(502).end();
    }
  });
}

// One independent application, worker, database and rate window per burst.
// The ports below are the actual allowlist of the application and host relay.
async function burst(users,round){
  const dir=await mkdtemp(join(tmpdir(),'lord-load-'));
  const dbPath=join(dir,'load.sqlite');
  const env={HOME:dir,TMPDIR:dir,HOST:host,PORT:'24417',APP_ORIGIN:origin,DB_PATH:dbPath,
    AGENT_WORKER_MODE:'external',AGENT_EXTENDED_PROTOCOL:'1',LORD_PRIVATE_BROWSER:'1',
    LORD_NOVNC_ROOT:join(dir,'empty'),LORD_TENANT_LIVE:'1',LORD_TENANT_OWNERS:'*',LORD_TENANT_KEY:secret(),
    CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:secret(),
    CHAT_MODEL:'fixture-'+randomUUID(),CHAT_DAILY_TURNS:'1'};
  const listeners=[],children=[];
  let db;
  const cancel=new AbortController();
  const abort=()=>cancel.abort();
  const timeout=setTimeout(abort,150000);
  process.once('SIGINT',abort);
  process.once('SIGTERM',abort);
  async function listen(server,port){
    listeners.push(server);
    server.listen(port,host);
    await once(server,'listening');
    return 'http://'+host+':'+server.address().port;
  }
  async function launch(file){
    // A bind error must abort before any request could reach an existing service.
    const source='await import('+JSON.stringify(new URL(file,import.meta.url).href)+');await new Promise(setImmediate);process.send("ready");process.disconnect()';
    const child=spawn(process.execPath,['--input-type=module','--eval',source],
      {env,cwd:dir,stdio:['ignore','ignore','inherit','ipc']});
    children.push(child);
    child.once('exit',abort);
    await once(child,'message',{signal:AbortSignal.any([cancel.signal,AbortSignal.timeout(10000)])});
  }
  const signal=()=>AbortSignal.any([cancel.signal,AbortSignal.timeout(125000)]);
  const sql=(q,...args)=>db.prepare(q).all(...args);
  const served=new Map(),sent=new Set();
  let active=0,peak=0,agents=0,peakAgents=0,polls=0;
  const pool=new Agent({keepAlive:false,maxSockets:config.relay});
  const closing=new Map();
  const waiting=[];
  // No more simultaneous local connections than the real relay accepts.
  // The broker's wait is included in end-to-end latency.
  async function relayCall(url,body,chat){
    if(active>=config.relay)await new Promise(resolve=>waiting.push(resolve));
    else active++;
    peak=Math.max(peak,active);
    let closed;
    try{
      const owner=createHash('sha256').update('lord-runtime-v1:'+body.workspaceId).digest('hex');
      const r=await new Promise((resolve,reject)=>{
        const req=request(url+'/v1/chat/completions',{method:'POST',agent:pool,signal:signal(),
          headers:{'Content-Type':'application/json','x-lord-owner':owner,...(chat?{'x-lord-chat':body.scope}:{})}},resolve);
        req.on('error',reject);
        req.end(JSON.stringify({model:'lord-pilot',stream:false,
          messages:chat?body.messages:[{role:'user',content:body.prompt}]}));
      });
      closed=closing.get(r.socket.localPort);
      const reply=[];
      for await(const chunk of r)reply.push(chunk);
      if(r.statusCode!==200)throw Error('Relay HTTP '+r.statusCode);
      return JSON.parse(Buffer.concat(reply));
    }finally{
      // maxRequestsPerSocket is one. The server must retire the connection
      // before the broker can hand its slot to a new caller.
      await closed;
      if(waiting.length)waiting.shift()();
      else active--;
    }
  }
  async function api(user,path,data,status=200){
    const r=await fetch(base+path,{method:data?'POST':'GET',redirect:'error',signal:signal(),
      headers:{Origin:origin,'Content-Type':'application/json',...(user.cookie?{Cookie:user.cookie}:{})},
      body:JSON.stringify(data)});
    const result=await r.json();
    if(r.status!==status)throw Error(path.split('?')[0]+' HTTP '+r.status+' '+result.error+' expected '+status);
    if(path==='/api/register')user.cookie=r.headers.get('set-cookie').split(';')[0];
    return result;
  }
  try{
    await mkdir(env.LORD_NOVNC_ROOT);
    await listen(fixture(env.CHAT_GATEWAY_KEY,async(path,data)=>{
      assert.equal(path,'/v1/chat/completions');
      const tag=JSON.stringify(data.messages).match(/(?:CHAT|JOB)CASE\d+/)?.[0];
      assert(tag,'Missing account marker');
      served.set(tag,(served.get(tag)??0)+1);
      await sleep(tag.startsWith('JOB')?config.agentMs:config.chatMs,undefined,{signal:cancel.signal});
      return {choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'Completed local exercise '+tag}}],usage};
    }),24128);
    const bridge=modelBridge(env,fetch,{parallelism:config.relay});
    bridge.on('connection',socket=>{
      const port=socket.remotePort;
      closing.set(port,new Promise(resolve=>socket.once('close',()=>{closing.delete(port);resolve()})));
    });
    const relay=await listen(bridge,0);
    await listen(fixture(env.LORD_TENANT_KEY,async(path,data)=>{
      if(path==='/capacity')return {agents,privateSessions:0,starting:0,availableMiB:Math.floor(freemem()/1048576),
        canStartAgent:true,canStartPrivate:true,draining:false,shared:true,cpuPressure:false,
        realtime:1,native:1,work:1,lanes:1};
      const chat=path==='/chat';
      assert(chat||path==='/run','Unexpected broker endpoint '+path);
      const id=chat?data.request:data.taskId;
      assert(id&&!sent.has(id),'Duplicate broker dispatch');
      sent.add(id);
      if(!chat)peakAgents=Math.max(peakAgents,++agents);
      try{
        const reply=await relayCall(relay,data,chat);
        if(chat)return reply;
        return {taskId:id,workspaceId:data.workspaceId,result:reply.choices[0].message.content};
      }finally{if(!chat)agents--}
    }),24191);
    await launch('../server.mjs');
    db=new DatabaseSync(dbPath,{timeout:5000});
    db.prepare('UPDATE operation_policy SET parallel=?,version=version+1 WHERE id=1').run(config.parallel);
    db.exec('PRAGMA query_only=ON');
    await launch('../lib/agent-worker.mjs');
    const chatUsers=Math.round(users*config.chatPercent/100);
    const accounts=[];
    for(let i=0;i<users;i++){
      const user={handle:'load_'+i,chat:i<chatUsers,tag:(i<chatUsers?'CHAT':'JOB')+'CASE'+i};
      await api(user,'/api/register',{handle:user.handle,password:randomUUID()});
      user.id=sql('SELECT id FROM users WHERE handle=?',user.handle)[0].id;
      user.before=(await api(user,'/api/usage')).membership.tokens;
      accounts.push(user);
    }
    const samples={chat:[],agent:[],compare:[],queue:[],run:[]};
    const errors=[];
    let reviews=0,replays=0;
    async function compare(user){
      const start=now();
      const request={mode:'compare',title:'Compare '+user.tag,left:'one\ntwo',right:'two\nthree',requestId:randomUUID()};
      const {id}=await api(user,'/api/work',request,201);
      samples.compare.push(now()-start);
      assert.equal((await api(user,'/api/work',request,201)).id,id,'Comparison replay');
      replays++;
      const row=sql('SELECT result FROM work WHERE user=? AND id=?',user.id,id)[0];
      assert.deepEqual(JSON.parse(row.result),{added:['three'],removed:['one'],common:['two']});
    }
    async function run(user,index){
      const start=now(),review=index===chatUsers;
      const request={title:(review?'Publish a fictional notice ':'Write a short sentence ')+user.tag,
        requestId:randomUUID(),...(!user.chat?{mode:'agent',run:true,format:'txt',effort:'fast'}:{})};
      const path=user.chat?'/api/chat':'/api/work';
      const {id,review:pending}=await api(user,path,request,201);
      if(user.chat)samples.chat.push(now()-start);
      assert.equal((await api(user,path,request,user.chat?200:201)).id,id,'Replay');
      replays++;
      if(!user.chat){
        if(review){
          assert.equal(pending,true);
          const item=(await api(user,'/api/studio')).reviews.find(r=>r.job===id&&r.state==='pending');
          assert(item&&sql('SELECT 1 FROM agent_jobs WHERE id=?',id).length===0,'Approval gate');
          const decision={action:'approve',id:item.id};
          await api(accounts[(index+1)%users],'/api/studio',decision,409);
          await api(user,'/api/studio',decision);
          await api(user,'/api/studio',decision,409);
          reviews++;
        }
        const query='/api/agent/run?id='+id;
        for(;;){
          const job=await api(user,query);
          polls++;
          if(job.state==='complete')break;
          if(!['running','queued'].includes(job.state))throw Error('Job '+job.state);
          await sleep(config.pollMs,undefined,{signal:cancel.signal});
        }
        samples.agent.push(now()-start);
        await api(accounts[(index+1)%users],query,undefined,404);
        const events=sql('SELECT state,created FROM agent_events WHERE job=? ORDER BY seq',id);
        assert.deepEqual(events.map(e=>e.state),['queued','running','complete']);
        samples.queue.push(events[1].created-events[0].created);
        samples.run.push(events[2].created-events[1].created);
      }
      const row=sql('SELECT result FROM work WHERE user=? AND id=?',user.id,id)[0];
      assert(row?.result.endsWith(user.tag),'Wrong owner or content');
    }
    const start=now();
    const results=await Promise.allSettled(accounts.flatMap((u,i)=>[compare(u),run(u,i)]));
    const elapsedMs=Math.round(now()-start);
    for(const result of results)if(result.status==='rejected')errors.push(result.reason.message);
    for(const u of accounts){
      const t=(await api(u,'/api/usage')).membership.tokens;
      const receipts=sql('SELECT charged,status,channel FROM token_calls WHERE owner=?',u.id);
      if(t.held!==0||t.estimated!==0||u.before.remaining-t.remaining!==usage.total_tokens||
          t.used-u.before.used!==usage.total_tokens||receipts.length!==1||
          receipts[0].status!=='actual'||receipts[0].charged!==usage.total_tokens||
          receipts[0].channel!==(u.chat?'chat':'agent'))errors.push('Receipt or balance mismatch');
    }
    const count=table=>sql('SELECT count(*) n FROM '+table)[0].n;
    if(count('agent_jobs')!==users-chatUsers||count('work')!==users*2||sent.size!==users||
       served.size!==users||[...served.values()].some(n=>n!==1)||replays!==users*2)
      errors.push('Unexpected work, dispatch or replay count');
    if(sql('PRAGMA foreign_key_check').length)errors.push('Foreign key violation');
    const result={users,round,elapsedMs,peakAgents,peakRelay:peak,polls,reviews,replays,
      dispatches:sent.size,receipts:count('token_calls'),errors:errors.length,
      ms:Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,timings(v)]))};
    console.log(JSON.stringify(result));
    if(errors.length)throw Error([...new Set(errors)].join(', '));
    return samples;
  }finally{
    clearTimeout(timeout);
    process.off('SIGINT',abort);
    process.off('SIGTERM',abort);
    abort();
    await Promise.all(children.map(async child=>{
      if(child.exitCode!==null||child.signalCode!==null)return;
      const stopped=once(child,'exit');
      child.kill('SIGTERM');
      const force=setTimeout(()=>child.kill('SIGKILL'),2000);
      try{await stopped}finally{clearTimeout(force)}
    }));
    pool.destroy();
    db?.close();
    await Promise.all(listeners.map(server=>new Promise(resolve=>{
      server.close(resolve);
      server.closeAllConnections();
    })));
    await rm(dir,{recursive:true,force:true});
  }
}

console.log(JSON.stringify({node:process.version,processors,config,usage,localOnly:true}));
for(const users of config.steps){
  const totals={};
  for(let i=1;i<=config.rounds;i++){
    const samples=await burst(users,i);
    for(const [key,list] of Object.entries(samples))(totals[key]??=[]).push(...list);
  }
  console.log(JSON.stringify({users,pooledMs:Object.fromEntries(Object.entries(totals).map(([k,v])=>[k,timings(v)]))}));
}
