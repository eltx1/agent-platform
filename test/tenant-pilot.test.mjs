import test from 'node:test';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import http from 'node:http';
import tls from 'node:tls';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {browserPeer,modelPeer} from '../infra/tenant/pilot/peer.mjs';
import {pilotMounts} from '../infra/tenant/pilot/guard.mjs';

const ip='127.0.0.1';
const modelToken=()=>randomBytes(32).toString('hex');
function directory(t){
  const dir=mkdtempSync(join(tmpdir(),'lord-pilot-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}
function request(port,token,patch={},headers={}){
  return fetch('http://'+ip+':'+port+'/v1/chat/completions',{method:'POST',headers:{
    'content-type':'application/json',authorization:'Bearer '+token,...headers},signal:AbortSignal.timeout(2000),
    body:JSON.stringify({model:'lord-pilot',messages:[{role:'user',content:'test only'}],...patch})});
}

test('pilot fixtures mount only a certificate and a fixed browser policy',()=>{
  const flags=pilotMounts('/private/fixture').join(' ');
  assert.match(flags,/browser\.crt,readonly/);
  assert.match(flags,/managed\/lord\.json,readonly/);
  assert.doesNotMatch(flags,/\.key|\.sock|\.token|openclaw/);
  assert.throws(()=>pilotMounts('/private/bad,src=other'));
});
test('offline model rejects browser traffic, unknown credentials and unintended models',async t=>{
  const token=modelToken();
  const server=await modelPeer({ip,port:0,token});
  t.after(()=>server.close());
  const call=(...args)=>request(server.address().port,...args);
  assert.equal((await call('bad')).status,403);
  assert.equal((await call(token,{}, {origin:'https://pilot.lord.test'})).status,403);
  assert.equal((await call(token,{model:'not-the-pilot'})).status,400);
  const reply=await call(token);
  assert.equal(reply.status,200);
  assert.equal((await reply.json()).choices[0].message.content,'Lord AI isolated model check passed.');
  const stream=await (await call(token,{stream:true})).text();
  assert.match(stream,/^data: /);
  assert.match(stream,/data: \[DONE\]\n\n$/);
});
test('UDS forwarding drops caller headers and never follows redirects or falls back to fixture',async t=>{
  const socketPath=join(directory(t),'test.sock'),token=modelToken();
  let seen;
  const upstream=http.createServer((req,res)=>{
    seen={headers:req.headers,url:req.url};
    req.resume();
    res.writeHead(302,{location:'https://invalid.test'}).end();
  });
  upstream.listen(socketPath);
  try{await once(upstream,'listening')}catch(error){
    if(!process.env.CI&&error.code==='EPERM')return t.skip('This local sandbox does not permit Unix socket listeners');
    throw error;
  }
  const bridge=await modelPeer({ip,port:0,token,socketPath});
  t.after(()=>{bridge.close();upstream.close()});
  const response=await request(bridge.address().port,token,{}, {'x-pilot':'no'});
  assert.equal(response.status,502);
  assert.equal(seen.url,'/v1/chat/completions');
  assert.equal(seen.headers.authorization,undefined);
  assert.equal(seen.headers['x-pilot'],undefined);
});
test('CONNECT reaches only a local TLS test fixture and never an arbitrary origin',async t=>{
  const dir=directory(t),keyFile=join(dir,'fixture.key'),certFile=join(dir,'fixture.crt');
  execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes',
    '-days','1','-subj','/CN=pilot.lord.test','-addext','subjectAltName=DNS:pilot.lord.test',
    '-addext','basicConstraints=critical,CA:FALSE','-addext','extendedKeyUsage=serverAuth',
    '-keyout',keyFile,'-out',certFile],{stdio:'ignore'});
  const cert=readFileSync(certFile);
  const peer=await browserPeer({ip,port:0,key:readFileSync(keyFile),cert});
  t.after(()=>peer.close());
  async function connect(path){
    const req=http.request({host:ip,port:peer.port,method:'CONNECT',path,headers:{host:path},
      signal:AbortSignal.timeout(2500)});
    const result=once(req,'connect');req.end();return result;
  }
  for(const host of ['other.test:443','pilot.lord.test:80','127.0.0.1:8080','[::1]:443']){
    const [res,socket]=await connect(host);
    assert.equal(res.statusCode,403);socket.destroy();
  }
  const [res,socket]=await connect('pilot.lord.test:443');
  assert.equal(res.statusCode,200);
  const secure=tls.connect({socket,servername:'pilot.lord.test',ca:cert});
  await once(secure,'secureConnect');
  secure.write('GET /remember HTTP/1.1\r\nHost: pilot.lord.test\r\nConnection: close\r\n\r\n');
  let response='';for await(const chunk of secure)response+=chunk;
  assert.match(response,/Demo session active/);
  assert.match(response,/Secure; HttpOnly; SameSite=Strict/);
});
