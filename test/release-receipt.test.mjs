import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {interfaceDigest} from '../lib/interface-delivery.mjs';
import {createServer,request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {liveReceiptOrigin,receiptAccess,receiptMessage,receiptPath} from '../lib/release-receipt.mjs';
import {receiptSigner,checkRelease} from '../infra/check-release-receipt.mjs';

const host='lordai.net';
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const pin=publicKey.export({format:'jwk'}).x;
const signer=key=>receiptSigner(key.export({type:'pkcs8',format:'der'}).toString('base64url'));
const authorize=signer(privateKey);
const other=signer(generateKeyPairSync('ed25519').privateKey);
const auth=()=>({Authorization:authorize()});

async function fixture(t,fixturePin){
  const dir=await mkdtemp(join(tmpdir(),'lord-receipt-'));
  const listener=createServer().listen(0,'127.0.0.1');
  await once(listener,'listening');
  const {port}=listener.address();
  await new Promise((resolve,reject)=>listener.close(e=>e?reject(e):resolve()));
  // Substitute only fixture configuration; run the real app and route.
  const pinURL=new URL('../lib/release-receipt-pin.mjs',import.meta.url).href;
  const loader=`import{registerHooks}from'node:module';registerHooks({load:(url,context,next)=>url===${JSON.stringify(pinURL)}?
    {format:'module',source:${JSON.stringify('export const releaseReceiptPublicKey='+JSON.stringify(fixturePin))},shortCircuit:true}:next(url,context)});`;
  const args=fixturePin!==undefined?['--import','data:text/javascript,'+encodeURIComponent(loader),'server.mjs']:['server.mjs'];
  const proc=spawn(process.execPath,args,{
    env:{PATH:process.env.PATH,APP_ORIGIN:'https://'+host,PORT:String(port),DB_PATH:join(dir,'test.sqlite')},
    stdio:['ignore','ignore','pipe']
  });
  const done=once(proc,'exit');
  let stderr='';
  proc.stderr.on('data',data=>{stderr+=data});
  t.after(async()=>{if(proc.exitCode===null)proc.kill();await done;await rm(dir,{recursive:true,force:true})});
  const get=(path,headers={},method='GET')=>new Promise((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port,path,method,
      headers:{Host:host,'X-Forwarded-Proto':'https',...headers}},res=>{
      let data='';
      res.setEncoding('utf8');
      res.on('data',chunk=>{data+=chunk});
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:data?JSON.parse(data):null}));
      res.on('error',reject);
    });
    req.on('error',reject);
    req.setTimeout(1000,()=>req.destroy(Error('Fixture HTTP timeout')));
    req.end();
  });
  // Allow cold startup alongside other workers on a busy CI runner.
  const deadline=Date.now()+12000;
  while(Date.now()<deadline){
    if(proc.exitCode!==null)break;
    try{if((await get('/health')).status===200)return get}catch{}
    await wait(30);
  }
  assert.fail('Fixture did not start: '+stderr);
}

test('remote receipt is disabled by default even with a correctly signed request',async t=>{
  const get=await fixture(t,null);
  const r=await get(receiptPath,auth());
  assert.equal(r.status,404);
  assert.equal(r.headers['x-lord-interface'],undefined);
  assert.deepEqual(r.body,{error:'not_found'});
  assert.equal(r.headers['cache-control'],'no-store');
});

test('only the receipt credential and canonical HTTPS route can return release status',async t=>{
  const get=await fixture(t,pin);
  for(const [path,headers,method] of [
    [receiptPath,{}],[receiptPath,{Authorization:other()}],[receiptPath,{...auth(),Host:'wrong.example'}],
    [receiptPath,{...auth(),'X-Forwarded-Proto':'http'}],[receiptPath+'?unused=1',auth()],
    [receiptPath,auth(),'POST'],[receiptPath,{...auth(),Origin:'https://other.example'},'OPTIONS']
  ]){
    const r=await get(path,headers,method);
    assert.equal(r.status,404);
    assert.equal(r.headers['x-lord-interface'],undefined);
    assert.deepEqual(r.body,{error:'not_found'});
    assert.equal(r.headers['cache-control'],'no-store');
    assert.equal(r.headers['access-control-allow-origin'],undefined);
  }
  const signed=auth();
  const r=await get(receiptPath,{...signed,Origin:'https://other.example'});
  assert.equal((await get(receiptPath,signed)).status,404,'same signed request cannot be replayed');
  assert.equal(r.status,200);
  assert.equal(r.headers['x-lord-interface'],interfaceDigest(name=>
    readFileSync(new URL('../public/'+name,import.meta.url))));
  // A normal checkout cannot masquerade as a versioned OVH process.
  assert.deepEqual(r.body,{web:null,worker:null,aligned:null});
  assert.equal(r.headers['cache-control'],'no-store');
  assert.equal(r.headers['access-control-allow-origin'],undefined);
  assert.equal(r.headers['set-cookie'],undefined);
  assert.equal((await get('/api/studio',auth())).status,401);
  assert.equal((await get('/api/admin/engine',auth())).status,403);
  const health=await get('/health',auth());
  assert.deepEqual(health.body,{status:'ok'});
  assert.equal(health.headers['x-lord-release'],undefined);
});

test('monitor requires both authenticated revisions to equal the exact expected SHA',async()=>{
  const sha='a'.repeat(40),old='b'.repeat(40);
  const transport=body=>async(url,options)=>{
    assert.equal(url,'https://lordai.net'+receiptPath);
    assert.equal(options.redirect,'error');
    assert.match(options.headers.Authorization,/^LordReceipt /);
    return Response.json(body,{headers:{'cache-control':'no-store'}});
  };
  assert.equal((await checkRelease(sha,authorize,{transport:transport({web:sha,worker:sha,aligned:true})})).verified,true);
  assert.equal((await checkRelease(sha,authorize,{transport:transport({web:sha,worker:old,aligned:false})})).verified,false);
  assert.equal((await checkRelease(sha,authorize,{transport:transport({web:sha,worker:null,aligned:null})})).verified,false);
  assert.equal((await checkRelease(sha,authorize,{transport:transport({web:old,worker:old,aligned:true})})).verified,false);
  await assert.rejects(checkRelease(sha,authorize,{transport:transport({web:sha,worker:old,aligned:true})}),/Invalid release receipt/);
  await assert.rejects(checkRelease(sha,authorize,{transport:async()=>new Response(null,{status:404})}),/HTTP 404/);
  await assert.rejects(checkRelease(sha,authorize,{transport:async()=>Response.json({web:sha,worker:sha,aligned:true})}),/Missing receipt headers/);
  await assert.rejects(checkRelease(sha,authorize,{transport:async()=>new Response(null,{
    status:403,headers:{'cf-mitigated':'challenge'}})}),/Cloudflare challenge/);
});

test('signature freshness, audience, canonical fields and replay are scoped to the request',()=>{
  let seconds=1798000010;
  const check=receiptAccess(liveReceiptOrigin,pin,{now:()=>seconds*1000});
  const issued=seconds.toString();
  function signed({time=issued,nonce=randomBytes(16).toString('base64url'),origin=liveReceiptOrigin}={}){
    const signature=sign(null,receiptMessage(origin,time,nonce),privateKey).toString('base64url');
    return 'LordReceipt '+[time,nonce,signature].join('.');
  }
  const req=authorization=>({method:'GET',url:receiptPath,socket:{remoteAddress:'127.0.0.1'},
    headers:{host,'x-forwarded-proto':'https',authorization}});
  const valid=req(signed());
  assert.equal(check(valid),true);
  assert.equal(check(valid),false);
  assert.equal(check(req(signed({origin:'https://other.example'}))),false);
  assert.equal(check(req(signed({time:(seconds+6).toString()}))),false);
  assert.equal(check(req(signed({time:(seconds-31).toString()}))),false);
  assert.equal(check(req(signed({time:(seconds+5).toString()}))),true);
  assert.equal(check(req(signed()+'=')),false);
  assert.equal(receiptAccess('https://other.example',pin)(req(signed())),false);
  assert.equal(receiptAccess(liveReceiptOrigin,'malformed')(req(signed())),false);
  seconds+=36;
  assert.equal(check(req(signed())),false);
});

test('CI polls only the fixed endpoints and catches a stale trigger or superseding promotion',async()=>{
  const {confirmPromotedRelease}=await import('../infra/check-release-receipt.mjs');
  const sha='c'.repeat(40),old='d'.repeat(40);
  const ref='https://api.github.com/repos/eltx1/agent-platform/git/ref/heads/release/staging';
  const endpoint=liveReceiptOrigin+receiptPath;
  const cases=[
    {ref:[sha,sha],worker:[old,sha],calls:4},
    {ref:[old],worker:[],calls:1,error:/no longer matches/},
    {ref:[sha,old],worker:[sha],calls:3,error:/changed during/},
    {ref:[sha],worker:[],challenge:true,calls:2,error:/Cloudflare challenge/},
  ];
  for(const c of cases){
    const calls=[],signatures=new Set();
    const transport=async(url,options)=>{
      calls.push(url);
      assert.equal(options.redirect,'error');
      if(url===ref){
        assert.equal(options.headers.Authorization,'Bearer synthetic-ci-token');
        return Response.json({object:{sha:c.ref.shift()}});
      }
      assert.equal(url,endpoint);
      const requestAuth=options.headers.Authorization;
      assert.match(requestAuth,/^LordReceipt /);
      assert(!signatures.has(requestAuth),'sign each receipt request separately');
      signatures.add(requestAuth);
      if(c.challenge)return new Response(null,{status:403,headers:{'cf-mitigated':'challenge'}});
      const worker=c.worker.shift();
      assert(worker,'unplanned receipt call');
      return Response.json({web:sha,worker,aligned:worker===sha},{headers:{'cache-control':'no-store'}});
    };
    const run=confirmPromotedRelease({gitToken:'synthetic-ci-token',trigger:sha,authorize,transport,pause:async()=>{}});
    if(c.error)await assert.rejects(run,c.error);else await run;
    assert.equal(calls.length,c.calls);
  }
});

test('monitor scopes optional service credentials and fails closed on an edge challenge or login redirect',async()=>{
  const {edgeTransport}=await import('../scripts/production-monitor.mjs');
  const vars={LORD_CF_ACCESS_CLIENT_ID:'fixture-id',LORD_CF_ACCESS_CLIENT_SECRET:'fixture-secret'};
  const url=liveReceiptOrigin+receiptPath;
  const opts={headers:{Authorization:'signed-request'},redirect:'error'};
  assert.throws(()=>edgeTransport({...vars,LORD_CF_ACCESS_CLIENT_SECRET:''}),/Incomplete/);
  const requests=[];
  const transport=edgeTransport(vars,async(u,o)=>{requests.push(o);return Response.json({ok:true})});
  await transport('https://api.github.com/repos/eltx1/agent-platform',opts);
  await transport(url,opts);
  assert.deepEqual(requests[0].headers,{Authorization:'signed-request'});
  assert.equal(requests[1].headers['CF-Access-Client-Secret'],'fixture-secret');
  assert.equal(requests[1].headers.Authorization,opts.headers.Authorization);
  assert.equal(requests[1].redirect,'manual');
  assert.deepEqual(opts.headers,{Authorization:'signed-request'});
  const result=h=>edgeTransport({},async(u,o)=>{
    assert.deepEqual(o.headers,opts.headers);
    return new Response(null,h);
  })(url,opts);
  await assert.rejects(result({status:302,headers:{location:'https://example.org'}}),/redirected/);
  await assert.rejects(result({status:403,headers:{'cf-ray':'unexpected-content'}}),e=>!e.ray&&/denied/.test(e.message));
  const ray='0000aaaa0000bbbb-CAI';
  await assert.rejects(result({status:403,headers:{'cf-ray':ray,'cf-mitigated':'challenge'}}),
    e=>e.ray===ray&&/challenged/.test(e.message));
});
