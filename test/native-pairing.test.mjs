import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {Readable} from 'node:stream';
import {queryNative,validRequest,withGateway} from '../infra/tenant/native.mjs';
import {nativePairing,cleanPairing,pairingInput} from '../infra/tenant/native-diagnostics.mjs';
import * as web from '../lib/pairing.mjs';
import {engine} from '../lib/engine.mjs';
import {ensureOperations} from '../lib/operations.mjs';
import {channelHandoff} from '../lib/channel-handoff.mjs';
import {pairing} from '../public/agent-pairing.js';

const owner=randomUUID(),identity='a'.repeat(64),newID='b'.repeat(64),secret='must-not-appear-in-projection';
const req={action:'pairing.list',workspaceId:owner};
const cli=Function('return ('+nativePairing.toString()+')')();
const input=Function('return ('+pairingInput.toString()+')')();
const decide=(ref,decision)=>({action:'pairing.decide',workspaceId:owner,ref,decision});
function store(){
  const p={channel:'telegram',accountId:'default',requestId:randomUUID(),senderId:'1020385',expiresAt:new Date(Date.now()+360000).toISOString()};
  const n={nodeId:identity,requestId:randomUUID(),commands:['device.status'],caps:['device'],requiredApproveScopes:['operator.pairing','operator.write']};
  const result={
    'channels.status':{channelOrder:['telegram','slack'],channelAccounts:{
      telegram:[{accountId:'default',configured:true,running:true,secret}],slack:[{accountId:'work',configured:true,running:false}]}},
    'channels.pairing.list':{requests:[{...p,metadata:{private:secret}}],accounts:[{accountId:'default',channel:'telegram'},{channel:'slack',accountId:'work'}]},
    'device.pair.list':{pending:[
      {deviceId:newID,requestId:'new-id',role:'node',scopes:[],publicKey:secret,remoteIp:secret},
      {deviceId:'f'.repeat(64),requestId:'unsafe',role:'operator',scopes:['operator.admin']}
    ],paired:[{deviceId:identity,role:'node',tokens:[{token:secret}]}]},
    'node.pair.list':{pending:[n],paired:[]},'node.list':{nodes:[{nodeId:identity,connected:true}]},
    'channels.start':{channel:'slack',accountId:'work',started:true},
    'channels.stop':{channel:'telegram',accountId:'default',stopped:true},
    'channels.pairing.approve':p,'channels.pairing.dismiss':p,
    'device.pair.approve':{requestId:'new-id',device:{deviceId:newID,role:'node',token:secret}},
    'device.pair.reject':{requestId:'new-id',deviceId:newID},
    'node.pair.approve':{requestId:n.requestId,node:n},'node.pair.reject':n,'node.pair.remove':{nodeId:identity}
  };
  return result;
}
test('pairing scopes are present only for explicit calls and must all be granted',async()=>{
  class Local extends EventTarget{
    constructor(missing=false){super();this.missing=missing;queueMicrotask(()=>this.frame({type:'event',event:'connect.challenge',payload:{ts:1,nonce:'a'}}))}
    frame(data){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}))}
    send(raw){
      const {params,id}=JSON.parse(raw);this.scopes=params.scopes;
      queueMicrotask(()=>this.frame({type:'res',ok:true,id,payload:{type:'hello-ok',protocol:4,
        auth:{role:'operator',scopes:this.missing?['operator.read']:params.scopes}}}));
    }
    close(){}
  }
  for(const [mode,scope] of [['pairing','operator.read'],['pairing.status','operator.write']]){
    const ws=new Local();await withGateway(ws,'secret',mode,async()=>true);
    assert.deepEqual(ws.scopes,['operator.pairing',scope]);
    await assert.rejects(withGateway(new Local(true),'secret',mode,assert.fail));
  }
});
test('native v4 approval uses only the request selected in this workspace and does not expose credentials or extra roles',async()=>{
  assert.equal(web.pairingInput.toString(),pairingInput.toString());assert.equal(web.cleanPairing.toString(),cleanPairing.toString());
  const g=store(),calls=[];
  const rpc=async(m,p)=>{calls.push([m,p]);return g[m]};
  const info=await cli(req,rpc,input);
  assert.deepEqual(info.unavailable,[]);assert.equal(info.rows.length,6);
  assert.deepEqual(cleanPairing(info,req),info);
  for(const s of [secret,'1020385',identity,newID,'new-id','unsafe','operator.admin'])assert.ok(!JSON.stringify(info).includes(s));
  for(const row of info.rows)for(const action of row.actions){
    calls.length=0;
    const changed=decide(row.ref,action);
    assert.ok(validRequest(changed));
    const answer=await cli(changed,rpc,input);
    assert.equal(calls.length,6);
    assert.deepEqual(cleanPairing(answer,changed),{confirmed:true,ref:row.ref,decision:action});
    const [method,args]=calls.at(-1);
    if(action==='revoke'){assert.equal(method,'node.pair.remove');assert.deepEqual(args,{nodeId:identity})}
    if(action==='acceptDM'){
      assert.equal(method,'channels.pairing.approve');
      assert.deepEqual(args,{channel:'telegram',accountId:'default',requestId:g[method].requestId});
    }
  }
  const target=info.rows.find(x=>x.kind==='dm');
  calls.length=0;
  await assert.rejects(cli({...decide(target.ref,'acceptDM'),workspaceId:randomUUID()},rpc,input));
  assert.equal(calls.length,5);
  g['channels.pairing.list'].requests[0].senderId='9990385';
  await assert.rejects(cli(decide(target.ref,'acceptDM'),rpc,input));
  assert.equal(calls.length,10);
  const device=info.rows.find(x=>x.kind==='device');
  g['device.pair.list'].pending[0].roles=['node','operator'];
  await assert.rejects(cli(decide(device.ref,'acceptDevice'),rpc,input));
  const surface=info.rows.find(x=>x.kind==='surface');
  g['node.pair.list'].pending[0].commands.push('system.run');
  await assert.rejects(cli(decide(surface.ref,'allowStatus'),rpc,input));
  const denied=await cli(req,rpc,input);
  assert.deepEqual(denied.rows.find(x=>x.kind==='surface').actions,['rejectStatus']);
  assert.ok(!denied.rows.some(x=>x.kind==='device'));
  const partial=await cli(req,async()=>{throw Error(secret)},input);
  assert.equal(partial.unavailable.length,5);
  assert.ok(partial.rows.every(r=>r.state==='unavailable'&&r.actions.length===0));
});
test('native pairing rejects parameter injection and unknown or invalid actions before gateway access',async()=>{
  for(const bad of [{...req,owner},{...req,channel:'telegram'},decide('a'.repeat(64),'admin'),decide(secret,'start'),
    {...decide('b'.repeat(64),'acceptDM'),bootstrapCommandOwner:true},{...req,action:'device.pair.approve'}]){
    assert.equal(validRequest(bad),false);
    await assert.rejects(cli(bad,assert.fail,input));
  }
  const raw=await cli(req,m=>store()[m],input);
  raw.rows[0].actions.push('revoke');
  assert.throws(()=>web.cleanPairing(raw,req));
});
test('web session-bound, one-use decisions pass through engine permissions and a serialized owner workspace',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());ensureOperations(db);
  db.exec("CREATE TABLE plans(code TEXT PRIMARY KEY); INSERT INTO plans VALUES('trial'); CREATE TABLE agent_jobs(owner TEXT, state TEXT);");
  const member={id:owner},admin={id:randomUUID()},calls=[],g=store();
  const product={admin:u=>u.id===admin.id,entitlement:()=>({agent:true,code:'trial'})};
  const routing={live:true,all:true,allowed:()=>true,capacityKey:secret};
  const transport=async(url,init)=>{
    assert.equal(url,'http://127.0.0.1:24191/native');
    const q=JSON.parse(init.body);assert.equal(q.workspaceId,owner);
    assert.ok(!Object.hasOwn(q,'ticket'));
    const runtime={run:(id,fn)=>{calls.push(id);return fn()}};
    return Response.json(await queryNative(runtime,q,(_key,j)=>cli(j,m=>g[m],input)));
  };
  const service=engine(db,{product,ai:{select:()=>({})},routing,transport,capacity:async()=>({native:1})});
  const panel=web.pairingPanel(service);
  const snapshot=await panel(member,'first',{action:'pairing.list'},()=>true);
  const yes={ticket:snapshot.ticket,action:'pairing.decide',ref:snapshot.rows.find(r=>r.kind==='paired').ref,decision:'revoke'};
  const err=status=>e=>e.status===status;
  await assert.rejects(panel(member,'first',yes,()=>false),err(403));
  await assert.rejects(panel(admin,'first',yes,()=>true),err(409));
  await assert.rejects(panel(member,'second',yes,()=>true),err(409));
  await assert.rejects(panel(member,'first',{...yes,decision:'acceptDM'},()=>true),err(409));
  assert.equal((await panel(member,'first',yes,()=>true)).confirmed,true);
  await assert.rejects(panel(member,'first',yes,()=>true),err(409));
  const plan=(await service.status(admin,true)).plans[0];
  service.change(admin,{...plan,access:{...plan.access,pairing:false}});
  const restricted=await panel(member,'first',{action:'pairing.list'},()=>true);
  assert.equal(restricted.disconnectOnly,true);
  assert.ok(restricted.rows.every(r=>r.actions.every(a=>['stop','dismissDM','rejectDevice','rejectStatus','revoke'].includes(a))));
  const revoke={...yes,ticket:restricted.ticket};
  await assert.rejects(panel(member,'first',{...revoke,decision:'acceptDevice'},()=>true),err(409));
  await assert.rejects(service.request(member,{action:'pairing.decide',ref:yes.ref,decision:'acceptDevice'},'pairing'),err(403));
  assert.equal((await panel(member,'first',revoke,()=>true)).confirmed,true);
  assert.deepEqual(calls,[owner,owner,owner,owner]);
});

const config={LORD_TELEGRAM_BOT:'LordExampleBot',LORD_TELEGRAM_WEBHOOK_SECRET:'t'.repeat(40),LORD_SLACK_SIGNING_SECRET:'s'.repeat(32),
 LORD_SLACK_TEAM_ID:'T123456',LORD_SLACK_APP_ID:'A123456'};
function callback(channel,text,stamp,bad=false,group=false,messageId=1){
  const ts=String(Math.floor(stamp/1000));
  const body=channel==='telegram'?{message:{message_id:messageId,chat:{type:group?'group':'private',id:12345},date:Number(ts),from:{is_bot:false,id:12345},text}}:
    {type:'event_callback',team_id:'T123456',api_app_id:'A123456',event:{channel:'D123456',channel_type:group?'channel':'im',type:'message',user:'U123456',ts:ts+'.00002',text}};
  const raw=JSON.stringify(body),request=Readable.from([Buffer.from(raw)]);
  request.headers={'content-type':'application/json; charset=utf-8','x-slack-request-timestamp':ts,
    'x-slack-signature':bad?secret:'v0='+createHmac('sha256',config.LORD_SLACK_SIGNING_SECRET).update('v0:'+ts+':'+raw).digest('hex'),
    'x-telegram-bot-api-secret-token':bad?secret:config.LORD_TELEGRAM_WEBHOOK_SECRET};
  return request;
}
for(const channel of ['telegram','slack'])test(channel+' DM transport only accepts authenticated private opt-in submissions, expires and revokes',async t=>{
  let now=Date.now(),enabled=true;
  const service=channelHandoff(()=>enabled,config,()=>now);t.after(service.close);
  const act=(action,revision,session='first',id=owner)=>service.action({id},session,{channel,action,...(revision?{revision}:{})});
  const send=(text,bad=false,group=false)=>service.webhook(channel,callback(channel,text,now,bad,group));
  const {code}=act('invite');
  const connect='lord connect '+code;
  await assert.rejects(send(connect,true),e=>e.status===403);
  await send(connect,false,true);assert.equal(act('status').state,'invited');
  await send(connect);const pending=act('status');assert.equal(pending.state,'pending');assert.ok(!pending.code);
  assert.equal(act('status',null,'other').state,'other');
  assert.equal(act('status',null,'other',randomUUID()).state,'idle');
  assert.throws(()=>act('accept',pending.revision,'other'),e=>e.status===409);
  await send('lord task before approval');act('accept',pending.revision);
  assert.equal(act('status').message,null);
  now+=2000;await send('private notes');assert.equal(act('status').message,null);
  await send('lord task hello');const msg=act('status');assert.equal(msg.message,'hello');
  assert.throws(()=>act('clear',pending.revision),e=>e.status===409);
  act('clear',msg.revision);await send('lord task hello');
  assert.equal(act('status').message,null);
  now+=2000;await send('lord task test');assert.equal(act('status').message,'test');
  act('disconnect',act('status').revision);
  await send(connect);assert.equal(act('status').state,'idle');
  act('invite');now+=301000;assert.equal(act('status').state,'idle');
  enabled=false;assert.equal(act('status').state,'blocked');
});
test('UI waits for user interaction and requires explicit native approval',async t=>{
  class Element{
    constructor(tag){this.tag=tag;this.children=[];this.isConnected=true}
    append(...args){this.children.push(...args)}
    replaceChildren(...args){this.children=args}
    setAttribute(){}
    *walk(){yield this;for(const x of this.children)yield* x.walk()}
  }
  const prior=globalThis.document,prevConfirm=globalThis.confirm;
  globalThis.document={createElement:tag=>new Element(tag)};
  t.after(()=>{globalThis.document=prior;globalThis.confirm=prevConfirm});
  const root=new Element('div'),g=store(),calls=[];
  const get=label=>[...root.walk()].find(x=>x.tag==='button'&&x.textContent===label);
  pairing({root,tr:(_,en)=>en,active:()=>true,request:async(path,body)=>{
    calls.push([path,body]);
    if(body.action==='pairing.list')return {...await cli(req,m=>g[m],input),ticket:'ticket'};
    return {confirmed:true};
  }});
  assert.equal(calls.length,0);
  await get('Check channels and devices').onclick();
  assert.deepEqual(calls,[['/api/agent-pairing',{action:'pairing.list'}]]);
  globalThis.confirm=()=>false;
  await get('Revoke node pairing').onclick();assert.equal(calls.length,1);
  globalThis.confirm=()=>true;await get('Revoke node pairing').onclick();assert.equal(calls[1][1].decision,'revoke');
  assert.ok(!JSON.stringify(calls).includes(identity));
});

test('Telegram uses the newest message within one second and ignores stale, repeated or pre-approval callbacks',async t=>{
  const now=Date.now(),service=channelHandoff(()=>true,config,()=>now);
  t.after(service.close);
  const act=(action,revision)=>service.action({id:owner},'session',{channel:'telegram',action,...(revision?{revision}:{})});
  const send=(id,text,ms=now)=>service.webhook('telegram',callback('telegram',text,ms,false,false,id));
  await send(1,'lord connect '+act('invite').code);
  await send(2,'lord task pending');
  act('accept',act('status').revision);
  await send(2,'lord task pending');assert.equal(act('status').message,null);
  await send(3,'lord task first');assert.equal(act('status').message,'first');
  await send(4,'lord task second');assert.equal(act('status').message,'second');
  await send(3,'lord task first');assert.equal(act('status').message,'second');
  await send(-2,'lord task invalid');assert.equal(act('status').message,'second');
  act('clear',act('status').revision);
  await send(4,'lord task second');assert.equal(act('status').message,null);
  await send(5,'lord task third');assert.equal(act('status').message,'third');
});

test('DM handoff invalidates a signed-out session without deleting another session’s link',async t=>{
  const now=Date.now(),sessions=new Set(['a','b']);
  const service=channelHandoff((id,session)=>sessions.has(session),config,()=>now);
  t.after(service.close);
  const act=(channel,session,action,revision)=>service.action({id:owner},session,{channel,action,...(revision?{revision}:{})});
  const send=(channel,code)=>service.webhook(channel,callback(channel,'lord connect '+code,now));
  const {code}=act('telegram','a','invite');
  const slack=act('slack','b','invite');
  service.dropSession('a');
  await send('telegram',code);assert.equal(act('telegram','a','status').state,'idle');
  await send('slack',slack.code);
  act('slack','b','accept',act('slack','b','status').revision);
  service.dropSession('a');assert.equal(act('slack','b','status').state,'active');
  service.dropSession('b');assert.equal(act('slack','b','status').state,'idle');
  const revoked=act('telegram','a','invite');
  sessions.delete('a');
  await send('telegram',revoked.code);
  sessions.add('a');assert.equal(act('telegram','a','status').state,'idle');
  act('telegram','a','invite');sessions.delete('a');
  assert.equal(act('telegram','b','status').state,'idle');
});
