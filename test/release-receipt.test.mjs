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

const routingSample={revision:1,chat:true,agent:false,primary:'present',secondary:'testing',
  secondaryChat:false,secondaryAgent:false,trials:12,passed:7};

test('release projection exposes only fixed status fields from fresh, post-release evidence',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {releaseReadiness,safeReadiness}=await import('../lib/release-readiness.mjs');
  const db=new DatabaseSync(':memory:'),web='a'.repeat(40),now=1700000000000,start=now-30000;
  t.after(()=>db.close());
  const get=()=>releaseReadiness(db,web,now);
  assert.deepEqual(get(),{revision:1,routing:null,retry:false,latency:false,backfill:'pending'});
  db.exec(`CREATE TABLE finance_web_release(id INTEGER PRIMARY KEY,revision,observed);
    CREATE TABLE evaluation_status(id INTEGER PRIMARY KEY,at,report);
    CREATE TABLE historical_rescan(id INTEGER PRIMARY KEY,started,state,windows,answered,dense);
    CREATE TABLE historical_probes(returned,outcome);
    CREATE TABLE chat_latency(created,first_ms,total_ms);
    INSERT INTO finance_web_release VALUES(1,'${web}',${start});
    INSERT INTO chat_latency VALUES(${start+1},10,500);
    INSERT INTO chat_latency VALUES(${now},100,50);
    INSERT INTO historical_probes VALUES(${start-1},'answered')`);
  const post=(at,fields={})=>db.prepare('INSERT OR REPLACE INTO evaluation_status VALUES(1,?,?)').run(at,JSON.stringify({
    account:'private-identifier',lab:{token:'private-token',rollout:{...routingSample,provider:'https://private.example',...fields}}}));
  assert.equal(get().retry,true);
  for(const stale of [start-1,now+1]){post(stale);assert.equal(get().routing,null)}
  post(now);
  assert.deepEqual(get(),{revision:1,routing:routingSample,retry:false,follow:true,latency:false,backfill:'pending'});
  assert.equal(releaseReadiness(db,web,now+96000).follow,undefined);
  assert.equal(releaseReadiness(db,'c'.repeat(40),now).routing,null);
  assert.equal(releaseReadiness(db,web,now+600001).routing,null);
  assert.equal(releaseReadiness(db,web,now+600001).retry,false);
  db.exec(`INSERT INTO chat_latency VALUES(${now},0,500);
    INSERT INTO historical_probes VALUES(${now},'answered')`);
  assert.equal(get().latency,true);assert.equal(get().backfill,'partial');
  db.exec(`INSERT INTO historical_rescan VALUES(1,${start},'finished',2,1,0)`);
  assert.equal(get().backfill,'partial');
  db.exec("UPDATE historical_rescan SET answered=2");
  assert.equal(get().backfill,'complete');
  db.exec("UPDATE historical_rescan SET dense=1");
  assert.equal(get().backfill,'partial');
  for(const field of [{primary:'private-model'},{secondary:'http-422'},{trials:1e9},{revision:3},
       {trials:3.1},{passed:-1},{passed:15},{chat:1},{secondaryChat:'false'}]){
    post(now,field);
    assert.equal(get().routing,null);
    assert.equal(safeReadiness({revision:1,routing:{...routingSample,...field}}).routing,null);
  }
  db.exec("UPDATE evaluation_status SET report='invalid'");
  assert.equal(get().routing,null);
  assert.equal(safeReadiness({revision:2,routing:routingSample}),undefined);
});

test('CI retries readiness once per rollout, signs each read, redacts arbitrary fields and verifies the ref after polling',async t=>{
  const {confirmPromotedRelease}=await import('../infra/check-release-receipt.mjs');
  const sha='5'.repeat(40),newer='6'.repeat(40);
  const logs=[];
  t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));
  async function run({on=2,changed=false,malformed=false,challenge=false,workerLag=false,follow=false}={}){
    const authSet=new Set(),pauses=[];
    let refs=0,checks=0,replies=0;
    const transport=async(url,options)=>{
      if(url.startsWith('https://api.github.com/')){
        refs++;
        return Response.json({object:{sha:refs===2&&changed?newer:sha}});
      }
      assert.equal(url,liveReceiptOrigin+receiptPath);
      assert.equal(options.redirect,'error');
      assert(!authSet.has(options.headers.Authorization));authSet.add(options.headers.Authorization);
      replies++;
      if(replies===2&&challenge)return new Response(null,{status:403,headers:{'cf-mitigated':'challenge'}});
      const worker=replies===2&&workerLag?newer:sha;
      const readiness={revision:1,routing:replies>=on?{...routingSample,provider:'sensitive',
        ...(malformed?{secondary:'sensitive',passed:99999999}:{})}:null,retry:replies<on,
        follow,backfill:'sensitive',latency:'sensitive',secret:'sensitive'};
      return Response.json({web:sha,worker,aligned:worker===sha,readiness,creative:{engine:'sensitive'}},
        {headers:{'cache-control':'no-store'}});
    };
    await confirmPromotedRelease({gitToken:'test-token',trigger:sha,authorize,transport,
      pause:async ms=>pauses.push(ms),verifyInterface:async current=>{assert.equal(current,sha);checks++}});
    assert.equal(refs,2);assert.equal(checks,1);
    return {pauses,replies};
  }
  assert.deepEqual(await run(),{pauses:[15000],replies:2});
  assert.equal(logs.filter(line=>line.startsWith('Media readiness')).length,1);
  assert.match(logs.join(' '),/primary present · chat yes · agent no/);
  assert.match(logs.join(' '),/qualification 7\/12/);
  assert.match(logs.join(' '),/backfill scan pending · latency samples absent/);
  assert.doesNotMatch(logs.join(' '),/sensitive|https:|LordReceipt|test-token|[0-9a-f]{40}/);
  logs.length=0;
  assert.deepEqual(await run({on:1,malformed:true}),{pauses:[],replies:1});
  assert.match(logs.join(' '),/Routing readiness · unavailable/);
  assert.doesNotMatch(logs.join(' '),/sensitive|99999999/);
  logs.length=0;
  const timed=await run({on:99});
  assert.equal(timed.replies,4);assert.ok(timed.pauses.reduce((a,b)=>a+b,0)<=95000);
  assert.equal(logs.filter(line=>line.startsWith('Routing readiness')).length,1);
  assert.deepEqual(await run({on:99,workerLag:true}),{pauses:[15000,15000],replies:3});
  logs.length=0;
  assert.deepEqual(await run({on:1,follow:true}),{pauses:[60000],replies:2});
  assert.equal(logs.filter(line=>line.startsWith('Qualification progress')).length,1);
  assert.match(logs.join(' '),/Qualification progress · testing · 7\/12/);
  assert.equal(logs.filter(line=>line.startsWith('Routing readiness')).length,1);
  logs.length=0;
  await assert.rejects(run({changed:true}),/changed during/);
  await assert.rejects(run({challenge:true}),/Cloudflare challenge/);
  assert.deepEqual(logs,[]);
});

test('an isolated decline retains operator detail while the monitor gets only a fixed diagnostic category',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {releaseReadiness,safeReadiness,operatorRollout}=await import('../lib/release-readiness.mjs');
  const db=new DatabaseSync(':memory:'),web='c'.repeat(40),now=1700000000000;
  t.after(()=>db.close());
  db.exec(`CREATE TABLE finance_web_release(id INTEGER PRIMARY KEY,revision,observed);
    CREATE TABLE evaluation_status(id INTEGER PRIMARY KEY,at,report);
    INSERT INTO finance_web_release VALUES(1,'${web}',${now-10000})`);
  const issue={kind:'reasoning',round:2,reason:'http-503',text:'secret body'};
  const summary={...routingSample,secondary:'failed',trials:24,passed:23,graded:23,issues:[issue]};
  const project=r=>{
    db.prepare('INSERT OR REPLACE INTO evaluation_status VALUES(1,?,?)').run(now,JSON.stringify({lab:{rollout:r}}));
    return safeReadiness(releaseReadiness(db,web,now)).routing;
  };
  assert.deepEqual(operatorRollout(summary).issues,[{kind:'reasoning',round:2,reason:'http-503'}]);
  assert.equal(project(summary).secondary,'failed-reasoning-http');
  assert.doesNotMatch(JSON.stringify(project(summary)),/503|secret|issues|round|graded/);
  assert.equal(project({...summary,graded:24,issues:[{...issue,reason:'answer'}]}).secondary,'failed-reasoning-answer');
  for(const bad of [{kind:'private-name'},{reason:'http-502 secret'},{round:4},{reason:'answer'}]){
    const mutated={...summary,issues:[{...issue,...bad}]};
    assert.equal(project(mutated).secondary,'failed');assert.equal(operatorRollout(mutated).issues,undefined);
  }
  assert.equal(operatorRollout({...summary,trials:12,passed:11,graded:11}).issues,undefined);
  assert.equal(operatorRollout({...summary,passed:22,graded:22,issues:[issue,issue]}).issues,undefined);
  assert.equal(safeReadiness({revision:1,routing:{...summary,secondary:'failed-unknown-http'}}).routing,null);
});

test('a supplemental single-turn attempt preserves the original gap for operators only',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {operatorRollout,releaseReadiness,safeReadiness}=await import('../lib/release-readiness.mjs');
  const {readLab}=await import('../lib/evaluation-link.mjs');
  const db=new DatabaseSync(':memory:'),web='c'.repeat(40),now=1700000000000;
  t.after(()=>db.close());
  db.exec(`CREATE TABLE finance_web_release(id INTEGER PRIMARY KEY,revision,observed);
    CREATE TABLE evaluation_status(id INTEGER PRIMARY KEY,at,report);
    INSERT INTO finance_web_release VALUES(1,'${web}',${now-10000})`);
  const project=rollout=>{
    const lab=readLab({version:1,token:'a'.repeat(64),total:0,remaining:0,candidates:[],rollout},now);
    assert.deepEqual(lab.rollout,operatorRollout(rollout));
    db.prepare('INSERT OR REPLACE INTO evaluation_status VALUES(1,?,?)').run(now,JSON.stringify({lab}));
    const result=releaseReadiness(db,web,now);
    assert.deepEqual(safeReadiness(result),result);
    assert.doesNotMatch(JSON.stringify(result),/http-503|original|issues|graded|round|"reason"|"kind"|private|"recheck"/);
    return result.routing;
  };
  const issue={kind:'reasoning',round:2,reason:'http-503'};
  const original={...issue,originalPassed:23,originalTrials:24,originalGraded:23};
  const before={...routingSample,trials:24,passed:23,graded:23,issues:[issue]};
  for(const [state,secondary] of [['pending','testing'],['stopped','blocked']]){
    const report={...before,secondary,recheck:{...original,state}};
    assert.deepEqual(operatorRollout(report).recheck,report.recheck);
    assert.equal(project(report).secondary,secondary);
  }
  const recheck={...original,state:'completed'};
  const after={...before,secondary:'passed',passed:24,graded:24,issues:[],recheck,debug:'private'};
  assert.deepEqual(operatorRollout(after).recheck,recheck);
  const published=project(after);
  assert.deepEqual(published,{...routingSample,secondary:'passed-recheck',passed:24,trials:24});
  assert.equal(project({...after,recheck:undefined}).secondary,'passed');
  assert.equal(project({...after,secondary:'partial'}).secondary,'partial');
  assert.equal(project({...before,secondary:'failed',recheck}).secondary,'failed-reasoning-http');
  assert.equal(project({...before,graded:24,secondary:'failed',issues:[{...issue,reason:'answer'}],recheck}).secondary,
    'failed-reasoning-answer');
  assert.equal(operatorRollout(published),null);
  assert.equal(safeReadiness({revision:1,routing:{...published,recheck}}).routing.recheck,undefined);
  for(const bad of [{passed:23},{trials:12,passed:12},{trials:25,passed:25},{trials:48,passed:48},
    {primary:'passed-recheck'},{secondary:'passed-recheck-http-503'}])
    assert.equal(safeReadiness({revision:1,routing:{...published,...bad}}).routing,null);
});

test('supplemental evidence requires an exact transient failure and a single valid missing slot',async()=>{
  const {operatorRollout}=await import('../lib/release-readiness.mjs');
  const report={...routingSample,trials:24,passed:24,graded:24,issues:[],secondary:'passed'};
  const retry={kind:'json',round:2,reason:'http-502',originalPassed:23,originalGraded:23,originalTrials:24,state:'completed'};
  const read=(input,patch={})=>operatorRollout({...report,...patch,recheck:input})?.recheck;
  for(const kind of ['arabic','egyptian','reasoning','coding','json'])
    for(const reason of ['http-408','http-500','http-502','http-503','http-504']){
      const valid={...retry,kind,reason,round:3,originalTrials:36,originalPassed:35,originalGraded:35};
      assert.deepEqual(read(valid,{trials:36,passed:36,graded:36}),valid);
    }
  for(const bad of [null,[],[retry],'private',{},...Object.keys(retry).map(key=>{
    const copy={...retry};delete copy[key];return copy;
  }),...[{state:'skipped'},{state:'pending'},{state:'stopped'},{kind:'sites'},{kind:'tools'},{kind:'delegate'},
    {round:'2'},{round:0},{round:3},{reason:'timeout'},{reason:'answer'},{reason:'http-429'},{reason:'http-501'},
    {reason:'http-403'},{reason:'http-502 private'},{raw:'private'},{originalPassed:22},{originalGraded:24},
    {originalTrials:'24'},{originalTrials:36,originalPassed:35,originalGraded:35}].map(b=>({...retry,...b}))])
    assert.equal(read(bad),undefined);
  for(const n of [12,21,25,35,37])
    assert.equal(read({...retry,round:1,originalTrials:n,originalGraded:n-1,originalPassed:n-1},
      {trials:n,passed:n,graded:n}),undefined);
  const issue={kind:'json',round:2,reason:'http-502'};
  const missing={passed:23,graded:23,secondary:'testing'};
  for(const different of [{kind:'arabic'},{round:1}])
    assert.equal(read(retry,{...missing,issues:[{...issue,...different}]}),undefined);
  assert.equal(read({...retry,state:'pending'},{...missing,issues:[{...issue,reason:'http-503'}]}),undefined);
  assert.equal(read(retry,{...missing,passed:22,graded:22,issues:[issue,{...issue,round:1}]}),undefined);
});

test('a redeploy can show a recent complete scan only when the signed order and release audit agree',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {releaseReadiness}=await import('../lib/release-readiness.mjs');
  const db=new DatabaseSync(':memory:'),web='b'.repeat(40),now=1700000000000,start=now-30000,prior=now-600000;
  t.after(()=>db.close());
  const status=()=>releaseReadiness(db,web,now).backfill;
  db.exec(`CREATE TABLE finance_web_release(id,revision,observed);
    CREATE TABLE historical_rescan(id,started,month,state,windows,answered,dense,expires);
    CREATE TABLE release_check_order(checked,scan);
    CREATE TABLE audit(actor,action,target,created);
    INSERT INTO finance_web_release VALUES(1,'${web}',${start});
    INSERT INTO historical_rescan VALUES(1,${prior},'2023-11','finished',4,4,0,${now+1000});
    INSERT INTO release_check_order VALUES(${prior},1)`);
  assert.equal(status(),'pending');
  db.exec(`INSERT INTO audit VALUES('release','finance-rescanCosts','2023-11',${prior})`);
  assert.equal(status(),'complete');
  db.exec('UPDATE historical_rescan SET answered=3');assert.equal(status(),'partial');
  db.exec('UPDATE historical_rescan SET expires=started');assert.equal(status(),'pending');
});
