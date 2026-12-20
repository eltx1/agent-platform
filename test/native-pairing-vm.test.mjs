import {test} from 'node:test';
import cp from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

// Exercise the actual serialized broker program without opening a socket,
// invoking Docker or using any account, bot, device or service credential.
test('serialized v4 gateway helper handles both DM decisions and node-only device lifecycle',async t=>{
  const original=cp.spawn;
  t.after(()=>{cp.spawn=original;syncBuiltinESMExports()});
  const key='c'.repeat(64),owner=randomUUID(),secret='synthetic-gateway';
  const rows=['telegram','slack'].map(channel=>({channel,accountId:'default',requestId:randomUUID(),senderId:channel==='slack'?'U123456':'1029384756',expiresAt:new Date(Date.now()+300000).toISOString()}));
  const device={deviceId:key,requestId:randomUUID(),role:'node',scopes:[],publicKey:'synthetic-pub'};
  const node={nodeId:key,requestId:randomUUID(),caps:['device'],commands:['device.status'],requiredApproveScopes:['operator.pairing','operator.write']};
  const f={
    'channels.status':{channelOrder:['telegram','slack'],channelAccounts:{telegram:[{accountId:'default',configured:true,running:true}],slack:[{accountId:'default',configured:true,running:true}]}},
    'channels.pairing.list':{accounts:rows.map(x=>({channel:x.channel,accountId:'default'})),requests:[...rows]},
    'node.list':{nodes:[]},'device.pair.list':{pending:[device],paired:[]},'node.pair.list':{pending:[],paired:[]}
  };
  const log=[];let length;
  class Socket extends EventTarget{
   constructor(url){super();assert.equal(url,'ws://127.0.0.1:18789');this.url=url;this.answer({type:'event',event:'connect.challenge',payload:{ts:1,nonce:'abc'}})}
   answer(message){queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(message)})))}
   send(raw){
     const {id,method:m,params:p}=JSON.parse(raw);
     let payload;
     if(m==='connect'){
       this.scopes=p.scopes;assert.equal(p.auth.token,secret);
       payload={type:'hello-ok',protocol:4,auth:{role:'operator',scopes:p.scopes}};
     }else if(f[m])payload=f[m];
     else{
       log.push([m,this.scopes]);
       if(m==='channels.pairing.approve'){
         const req=rows.find(x=>x.requestId===p.requestId);assert.equal(p.channel,req.channel);
         payload={requestId:req.requestId,senderId:req.senderId};
         f['channels.pairing.list'].requests=f['channels.pairing.list'].requests.filter(x=>x.requestId!==req.requestId);
       }else if(m==='device.pair.approve'){
         assert.equal(p.requestId,device.requestId);assert.ok(this.scopes.includes('operator.admin'));
         payload={device,requestId:p.requestId};
         f['device.pair.list']={pending:[],paired:[device]};f['node.pair.list'].pending=[node];
       }else if(m==='node.pair.approve'){
         assert.equal(p.requestId,node.requestId);assert.ok(this.scopes.includes('operator.write'));
         payload={requestId:p.requestId,node};
         f['node.pair.list']={pending:[],paired:[node]};f['node.list'].nodes=[{nodeId:key,connected:true}];
       }else if(m==='node.pair.remove'){
         assert.equal(p.nodeId,key);payload={nodeId:p.nodeId};
         f['device.pair.list'].paired=[];f['node.pair.list'].paired=[];f['node.list'].nodes=[];
       }else throw Error(m);
     }
     this.answer({type:'res',id,ok:true,payload})
   }
   close(){}
  }
  cp.spawn=(call,args,opts)=>{
   assert.equal(call,'docker');assert.equal(args[4],'-e');const src=args[5];length=Buffer.byteLength(src);
   const child=new EventEmitter();
   child.stdout=new PassThrough();child.stdin=new PassThrough();child.kill=()=>{};
   const exit=code=>queueMicrotask(()=>child.emit('close',code));
   vm.runInNewContext(src,{crypto,Buffer,setTimeout:(cb,ms)=>{const t=setTimeout(cb,ms);t.unref();return t},clearTimeout,WebSocket:Socket,process:{stdin:child.stdin,stdout:child.stdout,env:{OPENCLAW_GATEWAY_TOKEN:secret},exit}});
   return child;
  };
  syncBuiltinESMExports();
  const {queryNative}=await import('../infra/tenant/native.mjs');
  const {pairingPanel}=await import('../lib/pairing.mjs');
  const panel=pairingPanel({request:(user,params)=>queryNative({run:(id,fn)=>{assert.equal(id,owner);return fn()}},{workspaceId:user.id,...params})});
  const call=(d={action:'pairing.list'})=>panel({id:owner},'test-session',d,()=>true);
  for(const action of ['acceptDM','acceptDM','acceptDevice','allowStatus','revoke']){
   const info=await call();const row=info.rows.find(x=>x.actions.includes(action));
   assert.ok(row,action);assert.equal((await call({action:'pairing.decide',ticket:info.ticket,decision:action,ref:row.ref})).confirmed,true);
  }
  assert.ok((await call()).rows.every(x=>x.kind==='channel'));
  assert.ok(length<128*1024,'single Linux argv argument exceeds the kernel limit');
  assert.deepEqual(log,[
    ['channels.pairing.approve',['operator.pairing','operator.read']],
    ['channels.pairing.approve',['operator.pairing','operator.read']],
    ['device.pair.approve',['operator.admin']],
    ['node.pair.approve',['operator.pairing','operator.write']],
    ['node.pair.remove',['operator.pairing','operator.read']]
  ]);
});
