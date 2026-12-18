import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {cleanInspection,inspectGateway,queryNative,validRequest,withGateway} from '../infra/tenant/native.mjs';
import {keyOf,pool} from '../infra/tenant/pool.mjs';

const owner=randomUUID(),request={action:'inspect',workspaceId:owner};
const secret='private-value';
const hello={type:'hello-ok',protocol:4,server:{version:'2026.12.6',connId:secret},auth:{role:'operator',scopes:['operator.read'],deviceToken:secret},
  features:{methods:['skills.status','agents.list','cron.status','node.list','not-a-method','agents.files.get','channels.status']}};
const inventory={
  health:{ok:true},
  'agents.list':{agents:[{id:'platform',description:secret},{id:'coding'},{id:secret}]},
  'skills.status':{skills:[{name:'weather',filePath:secret,eligible:true,bundled:true},
    {name:'github',eligible:true,bundled:false},{name:'tmux',eligible:true,bundled:true,blockedByAgentFilter:true},
    {name:'slack',eligible:false,bundled:true},{name:secret,eligible:true,bundled:true}]},
  'tools.catalog':{groups:[{tools:[{id:'browser',name:secret},{id:secret}]}]},
  'sessions.list':{totalCount:47,count:1,sessions:[{id:secret,model:secret,workspace:secret}]},
  'usage.cost':{days:30,totals:{totalTokens:123456,totalCost:8}},
  'node.list':{nodes:[{nodeId:secret,paired:true,connected:false},{paired:true,connected:true}]},
  'cron.status':{jobs:6,enabled:true,path:secret},
  'channels.status':{channelOrder:['telegram',secret],channelAccounts:{telegram:[{accountId:secret}]}},
  'plugins.list':{plugins:[{id:'memory-core',origin:secret},{id:secret}]}
};

test('native inventory uses a closed read set and projects known metadata without transcripts, paths or credentials',async()=>{
  const calls=new Map();
  const result=await inspectGateway(hello,async(method,params)=>{
    assert(!calls.has(method));calls.set(method,params);
    return inventory[method];
  },cleanInspection);
  assert.deepEqual([...calls.keys()].sort(),Object.keys(inventory).sort());
  assert.deepEqual(calls.get('tools.catalog'),{agentId:'platform',includePlugins:false});
  assert.equal(calls.get('sessions.list').includeLastMessage,false);
  assert.equal(calls.get('channels.status').probe,false);
  assert.deepEqual(result.families,['agents','channels','cron','files','nodes','skills']);
  assert.equal(result.available.length,10);
  assert.equal(result.healthy,true);
  assert.equal(result.agents,3);
  assert.deepEqual(result.profiles,['coding','platform']);
  assert.equal(result.engineVersion,'2026.12.6');
  assert.deepEqual(result.skills,{total:5,eligible:3,bundled:4,names:['weather']});
  assert.deepEqual(result.tools,['browser']);
  assert.equal(result.sessions,47);
  assert.deepEqual(result.nodes,{paired:2,connected:1});
  assert.deepEqual(result.cron,{jobs:6,enabled:true});
  assert.deepEqual(result.channels,['telegram']);
  assert.deepEqual(result.plugins,['memory-core']);
  assert.deepEqual(result.usage,{tokens:123456,days:30});
  assert(!JSON.stringify(result).includes(secret));
  assert(!JSON.stringify(cleanInspection({...result,extra:secret,engineVersion:secret,profiles:[secret],tools:[secret]})).includes(secret));
});

test('unknown, incomplete or unsupported native results stay unavailable',async()=>{
  const result=await inspectGateway(hello,method=>{
    if(method==='health')return {ok:false};
    if(method==='sessions.list')return {count:1,hasMore:true};
    if(method==='plugins.list')return {plugins:[null]};
    if(method==='usage.cost')return {days:30,totals:{totalTokens:1},cacheStatus:{status:'partial'}};
    throw Error(secret);
  },cleanInspection);
  assert.deepEqual(result.available,['health']);
  assert.equal(result.healthy,false);
  for(const field of ['sessions','agents','profiles','tools','skills','cron','channels','plugins','nodes','usage'])assert.equal(result[field],null);
  await assert.rejects(inspectGateway(hello,async()=>{throw Error(secret)},cleanInspection),/No native results/);
});

test('native query locks the enrolled owner and never opens a private or busy workspace',async()=>{
  let starts=0,reads=0,paused=true;
  const driver={paused:()=>paused,start(k){assert.equal(k,keyOf(owner));starts++;return {}},async stop(){}};
  const runtime=pool(driver);
  const invoke=async k=>{assert.equal(k,keyOf(owner));reads++;return {agents:1,profiles:['platform'],leak:secret}};
  for(const bad of [null,{},[],{...request,workspaceId:'*'},{...request,workspaceId:[owner]},{...request,url:secret},
    {...request,method:'sessions.list'},{...request,role:'coding'},{...request,action:'config.get'}]){
    assert.equal(validRequest(bad),false);
    await assert.rejects(queryNative(runtime,bad,invoke),/Invalid native/);
  }
  await assert.rejects(queryNative(runtime,request,invoke),e=>e.status===409);
  assert.equal(starts,0);
  paused=false;
  await runtime.run(owner,async()=>await assert.rejects(queryNative(runtime,request,invoke),e=>e.status===409));
  assert.equal(reads,0);
  const data=await queryNative(runtime,request,invoke);
  assert.equal(data.agents,1);assert.equal(data.leak,undefined);
  assert.equal(starts,1);assert.equal(reads,1);
  await assert.rejects(queryNative(runtime,request,async()=>{throw Error(secret)}),/Gateway unavailable/);
  assert.equal(runtime.status(owner).mode,'agent');
  await runtime.drain();
});

class TestSocket extends EventTarget{
  sent=[];
  constructor(reply=hello){
    super();this.reply=reply;
    queueMicrotask(()=>this.in({type:'event',event:'connect.challenge',payload:{ts:1,nonce:'valid'}}));
  }
  in(frame){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(frame)}))}
  send(raw){
    const {id,method,params}=JSON.parse(raw);
    this.sent.push([method,params]);
    if(method==='connect')return queueMicrotask(()=>this.in({type:'res',id,ok:true,payload:this.reply}));
    queueMicrotask(()=>{
      this.in({type:'event',event:'tick',payload:{secret}});
      if(!Object.hasOwn(inventory,method))return this.in({type:'res',id,ok:false,error:{message:secret,details:{type:'agent_file_conflict',hash:secret}}});
      this.in({type:'res',id,ok:true,payload:inventory[method]});
    });
  }
  close(){this.closed=true}
}

test('authenticated loopback v4 RPC checks negotiated scopes and handles multiplexed replies',async()=>{
  const socket=new TestSocket();
  const result=await withGateway(socket,secret,false,(h,rpc)=>inspectGateway(h,rpc,cleanInspection));
  assert.deepEqual(socket.sent[0][1].scopes,['operator.read']);
  assert.equal(socket.sent[0][1].auth.token,secret);
  assert.equal(socket.sent.length,11);
  assert.equal(result.agents,3);assert(socket.closed);
  for(const reply of [{...hello,protocol:3},{...hello,auth:{role:'operator',scopes:[]}},hello]){
    const bad=new TestSocket(reply);
    await assert.rejects(withGateway(bad,secret,true,()=>assert.fail()),/Not authorized/);
    assert.equal(bad.sent.length,1);assert(bad.closed);
  }
  const writer=new TestSocket({...hello,auth:{role:'operator',scopes:['operator.admin']}});
  await assert.rejects(withGateway(writer,secret,true,(h,rpc)=>rpc('agents.files.set',{})),
    e=>e.code==='agent_file_conflict'&&!e.message.includes(secret)&&!JSON.stringify(e).includes(secret));
  assert.deepEqual(writer.sent[0][1].scopes,['operator.admin']);
});

test('the exact isolated helper reads and verifies preferences through a challenge without exposing the raw file',async t=>{
  const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const dir=mkdtempSync(join(tmpdir(),'lord-native-test-')),savedPath=process.env.PATH;
  t.after(()=>{process.env.PATH=savedPath;rmSync(dir,{force:true,recursive:true})});
  // Simulate only docker exec + the gateway. Run the same serialized helper,
  // in a separate process with no connection to the host or external services.
  function mock(){
    const [cmd,flag,target,node,option,script]=process.argv.slice(2);
    if(cmd!=='exec'||flag!=='-i'||target!=='lord-tenant-'+key||node!=='node'||option!=='-e'||script.includes(owner))process.exit(2);
    const {createHash}=require('node:crypto');
    const workspace='/home/node/.openclaw/workspace',path=workspace+'/USER.md';
    const current=content=>({name:'USER.md',path,missing:false,size:Buffer.byteLength(content),content,
      hash:createHash('sha256').update(content).digest('hex')});
    let file=current('Other private preferences.');
    globalThis.WebSocket=class extends EventTarget{
      constructor(url){
        super();
        if(url!=='ws://127.0.0.1:18789')process.exit(3);
        queueMicrotask(()=>this.in({type:'event',event:'connect.challenge',payload:{ts:99,nonce:'valid'}}));
      }
      in(message){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(message)}))}
      send(data){
        const {id,method,params}=JSON.parse(data);
        let payload;
        if(method==='connect'){
          if(params.auth.token!=='fixture-token')process.exit(4);
          this.write=params.scopes.includes('operator.admin');
          payload={type:'hello-ok',protocol:4,auth:{role:'operator',scopes:params.scopes}};
        }else if(method==='agents.files.get'||method==='agents.files.set'){
          if(params.name!=='USER.md'||params.agentId!=='platform')process.exit(5);
          if(method==='agents.files.set'){
            if(!this.write||params.expectedHash!==file.hash||!params.content.startsWith(file.content))process.exit(6);
            file=current(params.content);
          }
          payload={ok:true,agentId:'platform',workspace,file};
        }else payload=inventory[method];
        queueMicrotask(()=>this.in({type:'res',id,ok:true,payload}));
      }
      close(){}
    };
    process.env.OPENCLAW_GATEWAY_TOKEN='fixture-token';
    require('node:vm').runInThisContext(script,{importModuleDynamically:require('node:vm').constants.USE_MAIN_CONTEXT_DEFAULT_LOADER});
  }
  writeFileSync(join(dir,'docker'),'#!'+process.execPath+'\nconst [key,owner,inventory]='+JSON.stringify([keyOf(owner),owner,inventory])+';('+mock+')();',{mode:0o700});
  process.env.PATH=dir;
  const runtime={run:(id,fn)=>fn()};
  const status=await queryNative(runtime,request);
  assert.equal(status.agents,3);assert.equal(status.sessions,47);
  const read={action:'preferences.get',workspaceId:owner,role:'platform'};
  const original=await queryNative(runtime,read);
  const edited=await queryNative(runtime,{...read,action:'preferences.set',revision:original.revision,
    choices:{...original.choices,tone:'formal'}});
  assert.equal(edited.choices.tone,'formal');assert.notEqual(edited.revision,original.revision);
  assert(!JSON.stringify(edited).includes('private preferences'));
  await assert.rejects(queryNative(runtime,read,async()=>({...edited,role:'research'})),/Gateway unavailable/);
});
