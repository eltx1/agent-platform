import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createServer as createSocket} from 'node:net';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {dialogLease,configFor,networkManager,taskHosts} from '../infra/tenant/live/network.mjs';
import {modelPeer} from '../infra/tenant/pilot/peer.mjs';
import {pool,preparations,capacityScope,previousBoot,currentBoot} from '../infra/tenant/pool.mjs';

const ownerKey='1'.repeat(64),token='a'.repeat(64),scope='b'.repeat(64),idle='-'.repeat(97);
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'lord-dialog-')),path=join(dir,'stamp');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(path,idle);
  return {run:dialogLease(path),read:()=>readFileSync(path,'utf8'),socketPath:join(dir,'peer.sock')};
}
test('text role has no tools or shared agent workspace and is never available with extra grants',()=>{
  const config=configFor(token,[],null,false,false,true);
  const {dialog,platform}=config.agents.entries;
  assert.notEqual(dialog.workspace,platform.workspace);
  assert.equal(dialog.model,'pilot/lord-dialog');
  assert.equal(dialog.thinkingDefault,'off');
  for(const [name,role] of Object.entries(config.agents.entries)){
    if(name!=='dialog')assert.equal(role.thinkingDefault,undefined);
  }
  assert.equal(dialog.contextInjection,'never');
  assert.deepEqual(dialog.skills,[]);
  assert.equal(platform.contextInjection,undefined);
  assert.equal(platform.skills,undefined);
  assert.deepEqual(dialog.tools,{deny:['*']});
  assert.ok(config.models.providers.pilot.models.find(x=>x.id==='lord-dialog'));
  for(const args of [[['www.iana.org']],[[],{job:'1'.repeat(36),attempt:1}],[[],null,true],[[],null,false,true]]){
    const [hosts,repo,search,chat]=args;
    assert.throws(()=>configFor(token,hosts,repo,search,chat,true));
    assert.equal(configFor(token,...args).agents.entries.dialog,undefined);
  }
});
test('cold native inspection prepares the same zero-grant runtime as a subsequent chat',async t=>{
  const root=mkdtempSync(join(tmpdir(),'lord-dialog-net-')),bridge=join(root,'bridge');
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(bridge,{mode:0o700});
  for(const name of ['model','egress']){
    const socket=createSocket();
    t.after(()=>socket.close());
    socket.listen(join(bridge,name+'.sock'));
    try{await once(socket,'listening')}catch(e){
      if(!process.env.CI&&e.code==='EPERM')return t.skip('Unix sockets unavailable locally');
      throw e;
    }
  }
  const peers=[];
  const docker=async ([command,action,...args])=>{
    if(command==='run'){peers.push(args);return ''}
    if(command==='exec'||command==='network'&&action==='create')return '';
    assert.equal(command+':'+action,'network:inspect');
    const key=args[0].slice('lord-net-'.length);
    return JSON.stringify([{Name:args[0],Driver:'bridge',Internal:true,EnableIPv6:false,
      Labels:{'net.lordai.link':key},Options:{'com.docker.network.bridge.gateway_mode_ipv4':'isolated'},
      Containers:{peer:{Name:'lord-netpeer-'+key,IPv4Address:'172.20.0.2/24'}}}]);
  };
  const network=networkManager(docker,join(root,'runtime'),'fixture');
  const runtime=pool({paused:()=>false,start:network.prepare,stop:async()=>{}});
  const initial=await runtime.run('owner',target=>target);
  assert.deepEqual(JSON.parse(readFileSync(initial.config)).agents.entries.dialog.tools,{deny:['*']});
  await runtime.run('owner',target=>{
    assert.equal(target,initial);
    return target.dialog(scope,()=>assert.equal(peers.length,1));
  },[]);
  assert.ok(peers[0].includes('LORD_PEER_DIALOG=1'));
  for(const [k,extra] of [[ownerKey,{}],[token,{chat:scope}]]){
    const text=await network.prepare(k,'agent',{scratch:true,...extra});
    const args=peers.at(-1);
    assert.equal(args.includes('LORD_PEER_DIALOG=1'),false);
    assert.equal(args.includes('LORD_PEER_CHAT='+scope),!!extra.chat);
    assert.ok(args.includes('LORD_PEER_OWNER='+k));
    assert.deepEqual(JSON.parse(readFileSync(text.config)).tools.deny,['*']);
    assert.equal(text.talk,false);assert.equal(text.dialog,undefined);
  }
  const probe=await network.prepare('c'.repeat(64),'agent',capacityScope);
  const flags=peers.at(-1).join(' ');
  assert.doesNotMatch(flags,/\.sock|LORD_PEER_|live\.mjs/);
  assert.match(flags,/modelPeer/);
  assert.deepEqual(JSON.parse(readFileSync(probe.config)).tools.deny,['*']);
  for(const [label,variant] of [['d',previousBoot],['e',currentBoot]]){
    const cold=await network.prepare(label.repeat(64),'agent',variant);
    assert.doesNotMatch(peers.at(-1).join(' '),/\.sock|LORD_PEER_|live\.mjs/);
    const actual=JSON.parse(readFileSync(cold.config));
    assert.equal(cold.talk,true);
    assert.ok(actual.agents.entries.dialog);
    assert.equal(actual.agents.defaults.contextPruning.keepLastAssistants,variant===previousBoot?3:undefined);
    assert.equal(actual.plugins.entries.browser?.enabled,variant===currentBoot?true:undefined);
  }
});
test('per-owner exclusive lease rotates even in one thread and clears on errors',async t=>{
  const {run,read}=fixture(t);
  await assert.rejects(run('bad',assert.fail));
  let prior;
  await run(scope,async()=>{
    prior=read();
    assert.equal(prior.slice(0,64),scope);
    await assert.rejects(run(ownerKey,assert.fail));
    assert.equal(read(),prior);
  });
  assert.equal(read(),idle);
  await assert.rejects(run(scope,()=>{assert.notEqual(read(),prior);throw Error('stream closed')}),/stream closed/);
  assert.equal(read(),idle);
});
test('reuse is owner-scoped and never crosses an allowed-host change or private handoff',async t=>{
  let boots=0,paused=false;
  const p=pool({paused:()=>paused,pause:(_,flag)=>{paused=flag},stop:async()=>{},
    start:async()=>({boot:++boots,dialog:fixture(t).run})},{max:2});
  await p.warm('a',[]);
  await p.run('a',async({dialog,boot})=>dialog(scope,async()=>{
    assert.equal(boot,1);
    await assert.rejects(p.run('a',assert.fail,[]));
  }),[]);
  await p.run('a',async target=>assert.equal(target.boot,1),[]);
  await p.run('b',async target=>assert.equal(target.boot,2),[]);
  await p.run('a',async target=>assert.equal(target.boot,3),['www.iana.org']);
  assert.equal(await p.warm('a',[]),false);
  await p.run('a',async target=>assert.equal(target.boot,4),[]);
  p.handoff('a');
  await assert.rejects(p.run('a',assert.fail,[]));
  assert.equal(await p.warm('a',[]),false);
});
test('only the peer stamps the active chat and rejects mode changes during a request',async t=>{
  const {run,read,socketPath}=fixture(t);
  const seen=[];
  const upstream=createServer(async(req,res)=>{
    let body='';
    for await(const chunk of req)body+=chunk;
    seen.push({headers:req.headers,data:JSON.parse(body)});
    res.writeHead(200,{'content-type':'application/json'}).end('{}');
  });
  upstream.listen(socketPath);
  try{await once(upstream,'listening')}catch(e){
    if(!process.env.CI&&e.code==='EPERM')return t.skip('Unix sockets unavailable locally');
    throw e;
  }
  t.after(()=>upstream.close());
  let changed=false;
  const server=await modelPeer({ip:'127.0.0.1',port:0,token,socketPath,ownerKey,dialog:()=>{
    if(changed){changed=false;return scope+':'+'0'.repeat(32)}
    return read();
  }});
  t.after(()=>server.close());
  const call=async(model,path='/v1/chat/completions')=>{
    const r=await fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',
      headers:{authorization:'Bearer '+token,'content-type':'application/json','x-lord-owner':token,'x-lord-chat':token},
      body:JSON.stringify({model,messages:[{role:'user',content:'hello'}],tools:[{name:'browser'}],reasoning_effort:'none'})});
    await r.text();
    return r.status;
  };
  assert.equal(await call('lord-dialog'),400);
  await run(scope,async()=>{
    assert.equal(await call('lord-pilot'),403);
    assert.equal(await call('lord-dialog','/repository'),403);
    changed=true;
    assert.equal(await call('lord-dialog'),403);
    assert.equal(await call('lord-dialog'),200);
  });
  assert.equal(await call('lord-pilot'),200);
  assert.equal(seen.length,2);
  assert.equal(seen[0].headers['x-lord-owner'],ownerKey);
  assert.equal(seen[0].headers['x-lord-chat'],scope);
  assert.equal(seen[0].data.tools,undefined);
  assert.equal(seen[0].data.reasoning_effort,undefined);
  assert.equal(seen[0].data.model,'lord-pilot');
  assert.equal(seen[1].headers['x-lord-chat'],undefined);
});

test('a mic tap only cancels unclaimed preparation of its own account and waits for cleanup',async()=>{
  const starting=Promise.withResolvers(),release=Promise.withResolvers();
  let stopped=0,done=false;
  const runtime=pool({
    paused:()=>false,
    async start(key,mode,hosts,signal){
      starting.resolve(signal);
      await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
    },
    async stop(){stopped++;await release.promise}
  });
  const registry=preparations(runtime);
  const warm=registry.start('alice',[]);
  const signal=await starting.promise;
  await registry.before('bob',true);
  assert.equal(signal.aborted,false);
  const voice=registry.before('alice',true).then(()=>{done=true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(signal.aborted,true);
  assert.equal(stopped,1);
  assert.equal(done,false);
  release.resolve();
  assert.deepEqual(await warm,{ready:false});
  await voice;
  assert.equal(runtime.status('alice').mode,'off');
});

test('a grant change cancels only the owner’s speculative boot and waits for teardown before dispatch',async()=>{
  const hosts=taskHosts('Inspect https://www.iana.org/');
  assert.deepEqual(hosts,['www.iana.org']);
  for(const [initial,grants] of [
    [[],hosts],
    [[],{repository:{job:'a'.repeat(36),attempt:1}}],
    [[],{webSearch:true}],
    [[],{chat:scope}],
    [{chat:scope},[]],
    [{chat:scope},{chat:token}]
  ]){
    const starting=Promise.withResolvers(),release=Promise.withResolvers();
    const boots=[];
    let stopped=0;
    const runtime=pool({
      paused:()=>false,
      async start(key,mode,hosts,signal){
        boots.push(hosts);
        if(signal){
          starting.resolve(signal);
          await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
        }
        return hosts;
      },
      async stop(){stopped++;await release.promise}
    });
    const registry=preparations(runtime);
    const warm=registry.start('alice',initial);
    const signal=await starting.promise;
    await registry.before('bob',false,grants);
    assert.equal(signal.aborted,false);
    const next=registry.before('alice',false,grants).then(()=>runtime.run('alice',async value=>value,grants));
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(signal.aborted,true);
    assert.equal(stopped,1);
    assert.deepEqual(boots,[initial]);
    assert.throws(()=>runtime.handoff('alice'),{status:409});
    release.resolve();
    assert.deepEqual(await warm,{ready:false});
    assert.deepEqual(await next,grants);
    assert.deepEqual(boots,[initial,grants]);
  }
});

test('an unscoped native read joins a scoped preparation and respects a subsequent private handoff',async()=>{
  const starting=Promise.withResolvers(),release=Promise.withResolvers();
  let paused=false;
  const runtime=pool({
    paused:()=>paused,pause:(_,flag)=>{paused=flag},
    async start(key,mode,hosts,signal){starting.resolve(signal);await release.promise},
    async stop(){}
  });
  const registry=preparations(runtime);
  const warm=registry.start('alice',{chat:scope});
  const signal=await starting.promise;
  const read=registry.before('alice',false);
  const task=registry.before('alice',false,[]);
  assert.equal(signal.aborted,false);
  release.resolve();
  await Promise.all([read,task]);
  assert.deepEqual(await warm,{ready:true});
  runtime.handoff('alice');
  await assert.rejects(runtime.run('alice',assert.fail),{status:409});
  await assert.rejects(runtime.run('alice',assert.fail,[]),{status:409});
});

test('matching warmups join once, and a waiting real chat protects the original startup',async()=>{
  const held=Promise.withResolvers();
  let count=0,signal;
  const registry=preparations({capacity:()=>({starting:0}),
    async warm(id,hosts,s){count++;signal=s;return held.promise}});
  const a=registry.start('alice',[]),b=registry.start('alice',[]);
  assert.deepEqual(await registry.start('bob',[]),{ready:false,retry:true});
  assert.deepEqual(await registry.start('alice',{chat:scope}),{ready:false,retry:true});
  const chat=registry.before('alice',false,[]),voice=registry.before('alice',true);
  const task=registry.before('alice',false,['www.iana.org']);
  assert.equal(count,1);
  assert.equal(signal.aborted,false);
  held.resolve(true);
  await Promise.all([chat,voice,task]);
  assert.deepEqual(await a,{ready:true});
  assert.deepEqual(await b,{ready:true});
});

test('reopening an idle plain conversation keeps the ready gateway through composition and still expires',async()=>{
  let now=0,boots=0,stops=0;
  const p=pool({paused:()=>false,stop:async()=>{stops++},start:async()=>++boots},
    {idle:1000,now:()=>now,max:2});
  await p.run('alice',async n=>assert.equal(n,1),[]);
  await p.run('bob',async n=>assert.equal(n,2),[]);
  now=950;
  assert.equal(await p.warm('alice',[]),true);
  now=1100;
  await p.sweep();
  assert.equal(p.status('bob').mode,'off');
  assert.equal(p.status('alice').mode,'agent');
  await p.run('alice',async n=>assert.equal(n,1),[]);
  assert.equal(boots,2);
  now=2100;
  await p.sweep();
  assert.equal(stops,2);
});

test('an expired plain runtime can be prepared before the next sweep without reuse of the expired process',async()=>{
  let now=0,boots=0,stops=0;
  const p=pool({paused:()=>false,stop:async()=>{stops++},start:async()=>{now+=600;return ++boots}},
    {idle:1000,now:()=>now});
  assert.equal(await p.warm('alice',[]),true);
  now=1200;
  await p.sweep();
  assert.equal(stops,0,'the initial idle window begins at readiness');
  now=1600;
  assert.equal(await p.warm('alice',[]),true);
  assert.equal(stops,1);
  await p.run('alice',async n=>assert.equal(n,2),[]);
  assert.equal(boots,2);
});

test('preparation never renews privileged scopes or a paused workspace',async()=>{
  for(const hosts of [['www.iana.org'],{repository:{job:'sample'}},{webSearch:true},{talk:true},[]]){
    let now=0,paused=false;
    const p=pool({paused:()=>paused,stop:async()=>{},start:async()=>1},{idle:1000,now:()=>now});
    await p.run('alice',async()=>{},hosts);
    now=950;
    paused=Array.isArray(hosts)&&!hosts.length;
    assert.equal(await p.warm('alice',[]),false);
    if(!paused)await p.warm('alice',hosts);
    now=1050;
    await p.sweep();
    assert.equal(p.status('alice').mode,'off');
  }
});

test('a competing cold launch keeps one preparation slot but cannot strand a returning plain composer',async()=>{
  const starting=Promise.withResolvers(),release=Promise.withResolvers();
  let now=0,boots=0,pressure=false,paused=false;
  const p=pool({paused:()=>paused,cpuPressure:()=>pressure,stop:async()=>{},
    async start(){
      if(++boots===4){starting.resolve();await release.promise}
      return boots;
    }},{idle:1000,now:()=>now,max:5});
  const registry=preparations(p);
  await p.run('returning',async()=>{},[]);
  await p.run('browser',async()=>{},['www.iana.org']);
  await p.run('untouched',async()=>{},[]);
  now=900;
  const pending=registry.start('first',[]);
  await starting.promise;
  const deferred={ready:false,retry:true};
  assert.deepEqual(await registry.start('absent',[]),deferred);
  assert.deepEqual(await registry.start('browser',[]),deferred);
  assert.deepEqual(await registry.start('returning',{chat:scope}),deferred);
  pressure=true;
  assert.deepEqual(await registry.start('untouched',[]),deferred);
  pressure=false;paused=true;
  assert.deepEqual(await registry.start('untouched',[]),deferred);
  paused=false;
  assert.deepEqual(await registry.start('returning',[]),{ready:true});
  now=1050;
  assert.deepEqual(await registry.start('untouched',[]),deferred);
  await p.sweep();
  assert.equal(p.status('untouched').mode,'off');
  assert.equal(p.status('browser').mode,'off');
  await p.run('returning',async n=>{
    assert.equal(n,1);
    assert.deepEqual(await registry.start('returning',[]),deferred);
  },[]);
  assert.equal(boots,4);
  release.resolve();assert.deepEqual(await pending,{ready:true});
  now=2100;await p.sweep();assert.equal(p.status('returning').mode,'off');
});

test('report preparation retires only idle search grants, sharing a clean launch with analysis',async()=>{
  let now=0,space=false;
  const log=[],started=Promise.withResolvers(),release=Promise.withResolvers();
  const p=pool({paused:()=>false,canFit:()=>space,memoryStatus:()=>({shared:true}),
    async stop(){log.push('stop')},async start(k,mode,hosts){
      log.push(hosts);
      if(Array.isArray(hosts)&&!hosts.length){started.resolve();await release.promise}
      return log.length;
    }},{idle:1000,now:()=>now});
  const registry=preparations(p);
  space=true;
  await p.run('alice',async()=>assert.equal(await p.warm('alice',[],undefined,true),false),{webSearch:true});
  space=false;
  assert.deepEqual(await registry.start('alice',[],true),{ready:false});
  space=true;
  assert.deepEqual(await registry.start('alice',[]),{ready:false});
  const prep=registry.start('alice',[],true);
  await started.promise;
  const join=registry.before('alice',false,[]);
  release.resolve();
  assert.deepEqual(await prep,{ready:true});
  await join;
  await p.run('alice',async n=>assert.equal(n,3),[]);
  assert.deepEqual(log,[{webSearch:true},'stop',[]]);
  for(const scope of [['www.iana.org'],{webTool:'fetch',hostname:'one.org'},{repository:{job:'x'}},{webSearch:true,extra:true}]){
    await p.run('alice',async()=>{},scope);
    assert.deepEqual(await registry.start('alice',[],true),{ready:false});
    assert.deepEqual(log.at(-1),scope);
  }
});
