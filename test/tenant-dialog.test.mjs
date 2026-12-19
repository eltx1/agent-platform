import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {dialogLease,configFor} from '../infra/tenant/live/network.mjs';
import {modelPeer} from '../infra/tenant/pilot/peer.mjs';
import {pool} from '../infra/tenant/pool.mjs';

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
  assert.deepEqual(dialog.tools,{deny:['*']});
  assert.ok(config.models.providers.pilot.models.find(x=>x.id==='lord-dialog'));
  for(const args of [[['www.iana.org']],[[],{job:'1'.repeat(36),attempt:1}],[[],null,true],[[],null,false,true]]){
    const [hosts,repo,search,chat]=args;
    assert.throws(()=>configFor(token,hosts,repo,search,chat,true));
    assert.equal(configFor(token,...args).agents.entries.dialog,undefined);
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
      body:JSON.stringify({model,messages:[{role:'user',content:'hello'}],tools:[{name:'browser'}]})});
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
  assert.equal(seen[0].data.model,'lord-pilot');
  assert.equal(seen[1].headers['x-lord-chat'],undefined);
});
