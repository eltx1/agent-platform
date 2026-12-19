import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes,createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer,request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {receiptPath} from '../lib/release-receipt.mjs';

const host='lord.example';
const token=randomBytes(32).toString('base64url');
const digest=createHash('sha256').update(token).digest('hex');
const auth={Authorization:'Bearer '+token};
const other={Authorization:'Bearer '+randomBytes(32).toString('base64url')};

async function fixture(t,digest){
  const dir=await mkdtemp(join(tmpdir(),'lord-receipt-'));
  const listener=createServer().listen(0,'127.0.0.1');
  await once(listener,'listening');
  const {port}=listener.address();
  await new Promise((resolve,reject)=>listener.close(e=>e?reject(e):resolve()));
  const proc=spawn(process.execPath,['server.mjs'],{
    env:{PATH:process.env.PATH,APP_ORIGIN:'https://'+host,PORT:String(port),DB_PATH:join(dir,'test.sqlite'),
      LORD_RELEASE_RECEIPT_TOKEN_SHA256:digest??''},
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
  for(let n=0;n<100;n++){
    if(proc.exitCode!==null)break;
    try{if((await get('/health')).status===200)return get}catch{}
    await wait(30);
  }
  assert.fail('Fixture did not start: '+stderr);
}

test('remote receipt is disabled by default even if a valid bearer is provided',async t=>{
  const get=await fixture(t);
  const r=await get(receiptPath,auth);
  assert.equal(r.status,404);
  assert.deepEqual(r.body,{error:'not_found'});
  assert.equal(r.headers['cache-control'],'no-store');
});

test('only the receipt credential and canonical HTTPS route can return release status',async t=>{
  const get=await fixture(t,digest);
  for(const [path,headers,method] of [
    [receiptPath,{}],[receiptPath,other],[receiptPath,{...auth,Host:'wrong.example'}],
    [receiptPath,{...auth,'X-Forwarded-Proto':'http'}],[receiptPath+'?unused=1',auth],
    [receiptPath,auth,'POST'],[receiptPath,{...auth,Origin:'https://other.example'},'OPTIONS']
  ]){
    const r=await get(path,headers,method);
    assert.equal(r.status,404);
    assert.deepEqual(r.body,{error:'not_found'});
    assert.equal(r.headers['cache-control'],'no-store');
    assert.equal(r.headers['access-control-allow-origin'],undefined);
  }
  const r=await get(receiptPath,{...auth,Origin:'https://other.example'});
  assert.equal(r.status,200);
  // A normal checkout cannot masquerade as a versioned OVH process.
  assert.deepEqual(r.body,{web:null,worker:null,aligned:null});
  assert.equal(r.headers['cache-control'],'no-store');
  assert.equal(r.headers['access-control-allow-origin'],undefined);
  assert.equal(r.headers['set-cookie'],undefined);
  assert.equal((await get('/api/studio',auth)).status,401);
  assert.equal((await get('/api/admin/engine',auth)).status,403);
  const health=await get('/health',auth);
  assert.deepEqual(health.body,{status:'ok'});
  assert.equal(health.headers['x-lord-release'],undefined);
});

test('monitor requires both authenticated revisions to equal the exact expected SHA',async()=>{
  const {checkRelease}=await import('../infra/check-release-receipt.mjs');
  const sha='a'.repeat(40),old='b'.repeat(40);
  const transport=body=>async(url,options)=>{
    assert.equal(url,'https://lordai.net'+receiptPath);
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.Authorization,auth.Authorization);
    return Response.json(body);
  };
  assert.equal((await checkRelease(sha,token,{transport:transport({web:sha,worker:sha,aligned:true})})).verified,true);
  assert.equal((await checkRelease(sha,token,{transport:transport({web:sha,worker:old,aligned:false})})).verified,false);
  assert.equal((await checkRelease(sha,token,{transport:transport({web:sha,worker:null,aligned:null})})).verified,false);
  assert.equal((await checkRelease(sha,token,{transport:transport({web:old,worker:old,aligned:true})})).verified,false);
  await assert.rejects(checkRelease(sha,token,{transport:transport({web:sha,worker:old,aligned:true})}),/Invalid release receipt/);
  await assert.rejects(checkRelease(sha,token,{transport:async()=>new Response(null,{status:404})}),/HTTP 404/);
});
