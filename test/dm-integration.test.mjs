import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash,createHmac,randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';

const origin='https://workspace.test';
const channels={
  LORD_TELEGRAM_WEBHOOK_SECRET:randomUUID(),LORD_TELEGRAM_BOT:'LordFixtureBot',
  LORD_SLACK_SIGNING_SECRET:randomUUID(),LORD_SLACK_APP_ID:'A123456',LORD_SLACK_TEAM_ID:'T123456'
};

// Use the real HTTP handlers, sessions, plan checks and gateway projection.
// Freeze the child's clock so the same-second retry is deterministic on busy runners.
// All outbound calls are replaced, including the synthetic node inventory per owner.
async function workspace(t){
  const dir=await mkdtemp(join(tmpdir(),'lord-dm-'));
  const path=join(dir,'test.sqlite'),stub=join(dir,'offline.mjs');
  const admin=randomUUID(),session=randomBytes(32).toString('hex');
  const ts=String(Math.floor(Date.now()/1000));
  const diagnostics=new URL('../infra/tenant/native-diagnostics.mjs',import.meta.url);
  await writeFile(stub,`
    import {nativePairing,pairingInput} from ${JSON.stringify(diagnostics.href)};
    Date.now=()=>${ts}000;
    const removed=new Set(),nodeId='b'.repeat(64);
    globalThis.fetch=async(url,opts)=>{
      if(opts.headers.Authorization!=='Bearer '+process.env.LORD_TENANT_KEY)throw Error('Wrong broker');
      if(url==='http://127.0.0.1:24191/capacity')return Response.json({
        agents:0,privateSessions:0,starting:0,availableMiB:4096,
        canStartAgent:true,canStartPrivate:true,draining:false,native:1
      });
      if(url!=='http://127.0.0.1:24191/native')throw Error('Unexpected external request');
      const job=JSON.parse(opts.body),owner=job.workspaceId;
      const rows=removed.has(owner)?[]:[{deviceId:nodeId,role:'node'}];
      return Response.json(await nativePairing(job,(method,args)=>{
        if(method==='node.pair.remove'&&args.nodeId===nodeId){removed.add(owner);return {nodeId}}
        return {
          'channels.status':{channelOrder:[],channelAccounts:{}},
          'channels.pairing.list':{accounts:[],requests:[]},
          'device.pair.list':{pending:[{deviceId:'c'.repeat(64),role:'node',requestId:'fixture'}],paired:rows},
          'node.pair.list':{pending:[],paired:[]},'node.list':{nodes:[]}
        }[method];
      },pairingInput));
    };
  `);
  const probe=createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const app=spawn(process.execPath,['--import',stub,'server.mjs'],{stdio:'inherit',env:{
    ...channels,PORT:String(port),HOST:'127.0.0.1',APP_ORIGIN:origin,DB_PATH:path,PLATFORM_ADMIN_ID:admin,
    LORD_PRIVATE_BROWSER:'1',LORD_TENANT_LIVE:'1',LORD_TENANT_OWNERS:'*',LORD_TENANT_KEY:randomUUID(),
    LORD_NOVNC_ROOT:dir,AGENT_WORKER_MODE:'external',CHAT_MODEL:'fixture'
  }});
  const exit=once(app,'exit'),url='http://127.0.0.1:'+port;
  let db;
  t.after(async()=>{db?.close();app.kill();await exit;await rm(dir,{recursive:true,force:true})});
  for(let i=0;;i++){
    assert.ok(i<150&&app.exitCode===null,'Isolated DM test server did not start');
    if(await fetch(url+'/health').then(r=>r.ok,()=>false))break;
    await delay(50);
  }
  db=new DatabaseSync(path,{timeout:5000});
  db.prepare("INSERT INTO users VALUES (?,'operator','','')").run(admin);
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(createHash('sha256').update(session).digest('hex'),admin,Date.now()+60000);
  async function call(path,data,headers,expected=200){
    const res=await fetch(url+'/api/'+path,{method:data?'POST':'GET',body:JSON.stringify(data),
      headers:{'Content-Type':'application/json',...headers}});
    const body=await res.json();
    assert.equal(res.status,expected,path+' '+(body.error||''));
    assert.equal(res.headers.get('cache-control'),'no-store');
    const cookie=res.headers.get('set-cookie')?.split(';')[0];
    return cookie&&path!=='logout'?cookie:body;
  }
  const api=(cookie,path,data,expected)=>call(path,data,{Origin:origin,Cookie:cookie},expected);
  const creds={handle:'fixture.alice',password:randomUUID()};
  const alice=await api('','register',creds);
  const second=await api('','login',creds);
  const bob=await api('','register',{handle:'fixture.bob',password:randomUUID()});
  return {db,ts,alice,second,bob,admin:'workspace='+session,api,call};
}

test('private DM and node review through the web server with isolated callbacks',async t=>{
  const {db,ts,alice,second,bob,admin,api,call}=await workspace(t);
  const dm=(cookie,channel,action='status',revision,expected)=>api(cookie,'private-dm',{channel,action,revision},expected);
  const plan=async enabled=>{
    const {plans}=await api(admin,'admin/engine');
    const starter=plans.find(x=>x.plan==='Starter');
    await api(admin,'admin/engine',{...starter,access:{...starter.access,pairing:enabled}});
  };
  await dm('','telegram','status',undefined,401);
  for(const channel of ['telegram','slack'])await t.test(channel+' imports a draft only after approval, then isolates a new link from retries',async()=>{
    const hook='integrations/dm/'+channel;
    const status=cookie=>dm(cookie,channel);
    const invite=await dm(alice,channel,'invite');
    assert.equal(invite.state,'invited');
    // Same second, increasing provider sequence. Re-deliver earlier events
    // verbatim after this sender deliberately switches to a different account.
    function send(id,text,bad=false){
      const telegram=channel==='telegram';
      const body=telegram?{message:{message_id:id,date:Number(ts),chat:{type:'private',id:82345},from:{is_bot:false,id:82345},text}}:
        {type:'event_callback',team_id:channels.LORD_SLACK_TEAM_ID,api_app_id:channels.LORD_SLACK_APP_ID,
          event:{type:'message',channel_type:'im',channel:'D987654',user:'U123456',ts:ts+'.'+String(id).padStart(6,'0'),text}};
      const headers=telegram?{'x-telegram-bot-api-secret-token':bad?'wrong':channels.LORD_TELEGRAM_WEBHOOK_SECRET}:
        {'x-slack-request-timestamp':ts,'x-slack-signature':'v0='+createHmac('sha256',bad?'wrong':channels.LORD_SLACK_SIGNING_SECRET)
          .update('v0:'+ts+':'+JSON.stringify(body)).digest('hex')};
      return call(hook,body,headers,bad?403:200);
    }
    const connect='lord connect '+invite.code;
    await send(1,connect,true);
    assert.equal((await status(alice)).state,'invited');
    await send(1,connect);
    const pending=await status(alice);
    assert.equal(pending.state,'pending');
    await dm(second,channel,'accept',pending.revision,409);
    await dm(bob,channel,'accept',pending.revision,409);
    await send(2,'lord task before confirmation');
    assert.equal((await dm(alice,channel,'accept',pending.revision)).message,null);
    const draft='مراجعة مشروع خاص';
    await send(3,'lord task '+draft);
    assert.equal((await status(alice)).message,draft);
    const remote=await status(second);
    assert.equal(remote.state,'other');assert.equal(remote.message,undefined);
    assert.deepEqual(await status(bob),{state:'idle'});
    await send(4,'lord disconnect');
    assert.equal((await status(alice)).state,'idle');
    await send(5,'lord connect '+(await dm(bob,channel,'invite')).code);
    await dm(bob,channel,'accept',(await status(bob)).revision);
    await send(3,'lord task '+draft);
    assert.equal((await status(bob)).message,null,'an old link must never supply a draft to another account');
    await send(4,'lord disconnect');
    assert.equal((await status(bob)).state,'active','an old disconnect does not revoke a new link');
    await send(6,'lord task new draft');
    assert.equal((await status(bob)).message,'new draft');
    await dm(bob,channel,'disconnect',(await status(bob)).revision);
    await send(7,'lord task after disconnect');
    assert.equal((await status(bob)).state,'idle');
    await send(8,'lord connect '+(await dm(alice,channel,'invite')).code);
    await dm(alice,channel,'accept',(await status(alice)).revision);
    await send(9,'lord task blocked by plan');
    await plan(false);
    await send(10,'lord task revoked');
    assert.equal((await status(alice)).state,'blocked');
    await plan(true);
    assert.equal((await status(alice)).state,'idle');
  });

  await t.test('a revoked plan still permits a node disconnect, once, in the reviewing session',async()=>{
    const list=cookie=>api(cookie,'agent-pairing',{action:'pairing.list'});
    const before=await list(alice);
    const pending=before.rows.find(x=>x.kind==='device');
    assert.ok(pending.actions.includes('acceptDevice'));
    await plan(false);
    await api(alice,'agent-pairing',{action:'pairing.decide',ticket:before.ticket,ref:pending.ref,decision:'acceptDevice'},403);
    const after=await list(alice);
    assert.equal(after.disconnectOnly,true);
    assert.ok(after.rows.every(x=>!x.actions.includes('acceptDevice')));
    const paired=after.rows.find(x=>x.kind==='paired');
    const revoke={action:'pairing.decide',ticket:after.ticket,ref:paired.ref,decision:'revoke'};
    await api(second,'agent-pairing',revoke,409);
    await api(bob,'agent-pairing',revoke,409);
    assert.equal((await api(alice,'agent-pairing',revoke)).confirmed,true);
    await api(alice,'agent-pairing',revoke,409);
    assert.ok(!(await list(alice)).rows.some(x=>x.kind==='paired'));
    assert.ok((await list(bob)).rows.some(x=>x.kind==='paired'));
  });
  await t.test('logout clears only the departing session’s link',async()=>{
    await plan(true);
    await dm(alice,'telegram','invite');
    const linked=await dm(second,'slack','invite');
    await api(alice,'logout',{});
    await dm(alice,'telegram','status',undefined,401);
    assert.deepEqual(await dm(second,'telegram'),{state:'idle'});
    assert.deepEqual(await dm(second,'slack'),linked);
  });
  for(const table of ['agent_jobs','usage_agent','token_calls','ai_ledger'])
    assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0,table);
});
