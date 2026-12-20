import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {Resolver} from 'node:dns/promises';
import {createSocket} from 'node:dgram';
import fs,{copyFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startPeer} from '../infra/tenant/live/peer.mjs';

const ip='127.0.0.1';
async function fixture(t,role='private'){
  const root=mkdtempSync(join(tmpdir(),'lord-peer-'));
  const token=randomBytes(32).toString('hex');
  const events=[];
  const egress=http.createServer((req,res)=>{
    events.push([req.url,req.headers.host]);
    if(req.url==='/resolve/public.example')res.end('93.184.216.34');
    else if(req.url==='/resolve/bad.example')res.end('malformed');
    else if(req.url==='/resolve/large.example')res.end('1234567890123456');
    else res.writeHead(403).end();
  });
  egress.on('connect',(req,socket,head)=>{
    socket.on('error',()=>socket.destroy());
    events.push([req.url,req.headers,head.length]);
    if(req.url!=='public.example:443')return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.pipe(socket);
  });
  const model=http.createServer((req,res)=>{
    events.push([req.url,req.headers.authorization]);
    req.resume();
    res.writeHead(200,{'Content-Type':'application/json'}).end('{"choices":[]}');
  });
  t.after(()=>{egress.close();model.close();rmSync(root,{force:true,recursive:true})});
  const servers=new Map([[join(root,'egress.sock'),egress]]);
  if(role==='agent')servers.set(join(root,'model.sock'),model);
  try{
    for(const [path,server] of servers){
      server.listen(path);
      await once(server,'listening');
    }
  }catch(error){
    // The local scratch sandbox forbids Unix listeners. Mock only the socket
    // endpoints with loopback HTTP there; CI must exercise the real sockets.
    if(process.env.CI||error.code!=='EPERM')throw error;
    for(const server of servers.values()){
      server.listen(0,ip);
      await once(server,'listening');
    }
    const stat=fs.statSync;
    t.mock.method(fs,'statSync',(path,...args)=>servers.has(path)?{isSocket:()=>true}:stat(path,...args));
    for(const method of ['get','request']){
      const send=http[method];
      t.mock.method(http,method,(opts,...args)=>{
        const service=servers.get(opts.socketPath);
        if(service)opts={...opts,socketPath:undefined,host:ip,port:service.address().port};
        return send(opts,...args);
      });
    }
  }
  if(role==='agent'){
    copyFileSync(new URL('../infra/tenant/pilot/peer.mjs',import.meta.url),join(root,'peer.mjs'));
    writeFileSync(join(root,'model.token'),token);
  }
  const peer=await startPeer({role,ip,root,proxyPort:0,dnsPort:0,modelPort:0});
  t.after(peer.close);
  const proxyPort=peer.proxy.address().port;
  async function connect(path,host=path,extra={}){
    const req=http.request({host:ip,port:proxyPort,path,method:'CONNECT',agent:false,
      headers:{host,...extra},signal:AbortSignal.timeout(2500)});
    const ready=once(req,'connect');req.end();
    const [res,socket]=await ready;
    t.after(()=>socket.destroy());
    return {code:res.statusCode,socket};
  }
  const dnsPort=peer.dns.address().port;
  const dns=new Resolver({timeout:1000,tries:1});
  dns.setServers([ip+':'+dnsPort]);
  return {root,token,events,peer,dns,dnsPort,connect,proxyPort};
}

test('private peer only exposes CONNECT and DNS, never model access or caller headers',async t=>{
  const {peer,connect,events,proxyPort}=await fixture(t);
  assert.equal(peer.model,undefined);
  const blocked=await fetch('http://'+ip+':'+proxyPort+'/resolve/public.example');
  assert.equal(blocked.status,403);
  for(const path of ['127.0.0.1:443','[::1]:443','foo:443','public.example:80','public.example:443/x',
      'user@public.example:443','public.example.:443','public..example:443']){
    assert.equal((await connect(path)).code,403);
  }
  assert.equal((await connect('public.example:443','second.example:443')).code,403);
  assert.deepEqual(events,[]);
  assert.equal((await connect('denied.example:443')).code,403);
  const {code,socket}=await connect('PUBLIC.Example:443','public.EXAMPLE:443',{
    authorization:'test','proxy-authorization':'test',cookie:'fixture=test','x-forwarded-for':'test'
  });
  assert.equal(code,200);
  assert.equal(events.length,2);
  const [authority,headers,head]=events.at(-1);
  assert.equal(authority,'public.example:443');
  assert.equal(headers.host,authority);
  assert.equal(head,0);
  assert.ok(Object.keys(headers).every(k=>['host','connection'].includes(k)));
  const bytes=randomBytes(40);
  const echoed=once(socket,'data',{signal:AbortSignal.timeout(2000)});
  socket.write(bytes);
  assert.deepEqual((await echoed)[0],bytes);
  socket.destroy();
});

test('UDP requests use only the fixed resolver, with no AAAA forwarding or private model alias',async t=>{
  const {dns,events}=await fixture(t);
  assert.deepEqual(await dns.resolve4('lord-browser-proxy'),[ip]);
  await assert.rejects(dns.resolve4('lord-agent-proxy'),{code:'ENOTFOUND'});
  await assert.rejects(dns.resolve6('public.example'),{code:'ENODATA'});
  assert.deepEqual(events,[]);
  assert.deepEqual(await dns.resolve4('Public.Example.'),['93.184.216.34']);
  assert.deepEqual(events,[['/resolve/public.example','localhost']]);
  await assert.rejects(dns.resolve4('denied.example'),{code:'ENOTFOUND'});
  for(const name of ['bad.example','large.example'])await assert.rejects(dns.resolve4(name),{code:'ESERVFAIL'});
});

test('malformed and compressed questions never reach the host, EDNS records stay local',async t=>{
  const {dnsPort,events}=await fixture(t);
  const client=createSocket('udp4');
  t.after(()=>client.close());
  const query=Buffer.from('112201000001000000000000067075626c6963076578616d706c650000010001','hex');
  const alter=(at,b)=>{const v=Buffer.from(query);v[at]=b;return v};
  for(const invalid of [query.subarray(0,13),alter(2,0x81),alter(5,2),alter(12,0xc0),alter(12,64),
    alter(13,0x2f),alter(14,0xff),alter(11,1),alter(31,2),Buffer.concat([query,Buffer.alloc(1)])]){
    client.send(invalid,dnsPort,ip);
  }
  const ready=once(client,'message',{signal:AbortSignal.timeout(2000)});
  client.send(Buffer.concat([alter(11,1),Buffer.from('00002904d0000000000000','hex')]),dnsPort,ip);
  const [reply]=await ready;
  assert.equal(reply.readUInt16BE(0),0x1122);
  assert.equal(reply.readUInt16BE(6),1);
  assert.equal(reply.readUInt16BE(10),0);
  assert.deepEqual([...reply.subarray(-4)],[93,184,216,34]);
  assert.deepEqual(events,[['/resolve/public.example','localhost']]);
});

test('agent alone gets a model endpoint and never forwards the workspace credential',async t=>{
  const {peer,dns,events,token}=await fixture(t,'agent');
  assert.deepEqual(await dns.resolve4('lord-agent-proxy'),[ip]);
  const request=cred=>fetch('http://'+ip+':'+peer.model.address().port+'/v1/chat/completions',{
    method:'POST',headers:{'Content-Type':'application/json',authorization:'Bearer '+cred},
    body:JSON.stringify({model:'lord-pilot',messages:[{role:'user',content:'synthetic'}]})
  });
  assert.equal((await request('wrong')).status,403);
  assert.deepEqual(events,[]);
  assert.equal((await request(token)).status,200);
  assert.deepEqual(events,[['/v1/chat/completions',undefined]]);
});

test('unknown roles and missing production sockets fail closed',async t=>{
  await assert.rejects(startPeer({role:'demo'}),/Invalid network role/);
  const {root}=await fixture(t);
  await assert.rejects(startPeer({role:'agent',root,ip,proxyPort:0,dnsPort:0,modelPort:0}),{code:'ENOENT'});
  await assert.rejects(startPeer({role:'private',root:join(root,'absent'),ip}),{code:'ENOENT'});
});

test('one-host lookup accepts the Node CONNECT Host default and denies every other destination',async t=>{
  const saved=process.env.LORD_LOOKUP_HOST;
  process.env.LORD_LOOKUP_HOST='public.example';
  t.after(()=>{if(saved===undefined)delete process.env.LORD_LOOKUP_HOST;else process.env.LORD_LOOKUP_HOST=saved});
  const {connect,events}=await fixture(t,'agent');
  assert.equal((await connect('other.example:443')).code,403);
  assert.equal((await connect('other.example:443','public.example')).code,403);
  assert.equal((await connect('public.example:443','other.example')).code,403);
  assert.equal(events.length,0);
  assert.equal((await connect('public.example:443','public.example')).code,200);
  assert.equal(events[0][0],'public.example:443');
  assert.equal(events[0][1].host,'public.example:443');
});
