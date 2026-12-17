import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createEgress} from '../infra/tenant/live/egress.mjs';

const host='www.example.org',address='93.184.216.34';
async function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'lord-egress-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const socketPath=join(dir,'proxy.sock');
  const state={answers:[address],lookups:[],dials:[]};
  const proxy=createEgress({
    resolve:async name=>{
      state.lookups.push(name);
      if(state.answers instanceof Error)throw state.answers;
      return state.answers;
    },
    interfaces:()=>({eth0:[{address:'93.184.216.35'}]}),
    connect:opts=>{
      state.dials.push(opts);
      assert.ok(state.target);
      return net.connect(state.target.address().port,'127.0.0.1');
    }
  });
  // The local executor permits loopback but has no Unix listener. Hosted
  // integration tests use the actual Unix transport.
  const unix=process.env.GITHUB_ACTIONS==='true';
  if(unix)proxy.listen(socketPath);else proxy.listen(0,'127.0.0.1');
  await once(proxy,'listening');
  t.after(()=>proxy.close());
  const target=unix?{socketPath}:{host:'127.0.0.1',port:proxy.address().port};
  async function get(path='/resolve/'+host,headers={Host:'localhost'}){
    const req=http.get({...target,path,agent:false,headers});
    const [res]=await once(req,'response');
    let body='';
    for await(const chunk of res)body+=chunk;
    return {code:res.statusCode,body};
  }
  async function tunnel(authority=host+':443',header=authority,extra=''){
    const socket=net.connect(unix?socketPath:target);
    t.after(()=>socket.destroy());
    socket.write('CONNECT '+authority+' HTTP/1.1\r\nHost: '+header+'\r\n'+extra+'\r\n');
    const [head]=await once(socket,'data');
    const code=Number(head.toString('ascii').split(' ')[1]);
    return {code,socket};
  }
  return {state,get,tunnel,dir};
}
test('DNS and CONNECT reject noncanonical authorities before resolving',{timeout:6000},async t=>{
  const {state,tunnel,get}=await fixture(t);
  for(const name of [
    'localhost','foo.local','node.internal','svc.cluster.local','metadata.google.internal',
    'secret.lordai.net','foo.localhost','127.0.0.1','127.1','0x7f.0.0.1','2130706433',
    '1.2.3.4','[::1]','www.example.org.','example..org','bad-.com','-bad.com',
    'x'.repeat(64)+'.com','user@example.org','test%2ecom','www.example.org:443'
  ]){
    assert.equal((await get('/resolve/'+name)).code,403,name);
    assert.notEqual((await tunnel(name+':443')).code,200,name);
  }
  assert.equal((await get('/resolve/'+host,{Host:host})).code,403);
  assert.equal((await get('/resolve/'+host+'?dns=1')).code,403);
  assert.equal((await get('/')).code,403);
  assert.equal((await tunnel(host+':8080')).code,403);
  assert.equal((await tunnel(host+':443','other.org:443')).code,403);
  assert.equal((await tunnel(host+':443',host+':443','Host: other.org:443\r\n')).code,403);
  assert.equal((await tunnel(host+':443',host+':443','Cookie: ignore=1\r\n')).code,403);
  assert.deepEqual(state.lookups,[]);
  assert.deepEqual(state.dials,[]);
});
test('rejects all special-purpose, local and mixed responses, including host public interfaces',{timeout:6000},async t=>{
  const {state,get,tunnel}=await fixture(t);
  for(const ip of [
    '0.0.0.0','10.10.0.8','100.100.100.200','127.0.0.7','168.63.129.16','169.254.169.254',
    '172.16.0.1','172.31.255.254','192.168.1.1','192.0.0.8','192.0.2.1','192.31.196.1',
    '192.52.193.1','192.88.99.1','192.175.48.1','198.19.0.1','198.51.100.1','203.0.113.1',
    '224.0.0.1','255.255.255.255','93.184.216.35','::ffff:127.0.0.1','::1','a.b.c.d'
  ]){
    state.answers=[address,ip];
    assert.equal((await get()).code,403,ip);
    assert.equal((await tunnel()).code,403,ip);
  }
  for(const answer of [[],new Error('not found'),null]){
    state.answers=answer;
    assert.equal((await get()).code,403);
  }
  assert.deepEqual(state.dials,[]);
  state.answers=[address,'93.184.216.36'];
  assert.deepEqual(await get(),{code:200,body:address});
  state.answers=['127.0.0.1'];
  assert.equal((await tunnel()).code,403);
});
test('plaintext, malformed TLS and a mismatched SNI or ALPN cannot open an outbound socket',{timeout:6000},async t=>{
  const {state,tunnel}=await fixture(t);
  for(const input of ['GET / HTTP/1.1\r\n\r\n',Buffer.from([22,3,1,0,5,1,0,0,1,0]),Buffer.from([23,3,3,0,4,0,0,0,0])]){
    const {code,socket}=await tunnel();
    assert.equal(code,200);
    const closed=once(socket,'close');
    socket.write(input);
    await closed;
  }
  for(const [servername,protocol] of [['other.example.org','h2'],[host,'smtp']]){
    const {socket}=await tunnel();
    const client=tls.connect({socket,servername,ALPNProtocols:[protocol]});
    client.on('error',()=>{});
    await new Promise(resolve=>client.once('close',resolve));
  }
  assert.deepEqual(state.dials,[]);
});
test('TLS stays end to end and the dial uses only the single checked address',{timeout:9000},async t=>{
  const {state,tunnel,dir}=await fixture(t);
  const key=join(dir,'fixture.key'),cert=join(dir,'fixture.crt');
  execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
    '-nodes','-days','1','-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,
    '-keyout',key,'-out',cert],{stdio:'ignore'});
  const peer=state.target=tls.createServer({key:readFileSync(key),cert:readFileSync(cert),ALPNProtocols:['http/1.1']},
    s=>s.once('data',buf=>s.write(buf)));
  peer.listen(0,'127.0.0.1');
  await once(peer,'listening');
  t.after(()=>peer.close());
  const {socket,code}=await tunnel();
  assert.equal(code,200);
  state.answers=['10.0.0.1'];
  const client=tls.connect({socket,servername:host,ca:readFileSync(cert),ALPNProtocols:['h2','http/1.1']});
  t.after(()=>client.destroy());
  await once(client,'secureConnect');
  assert.ok(client.authorized);
  assert.equal(client.alpnProtocol,'http/1.1');
  const data=Buffer.from('GET / HTTP/1.1\r\nHost: '+host+'\r\n\r\n');
  client.write(data);
  assert.deepEqual((await once(client,'data'))[0],data);
  assert.deepEqual(state.lookups,[host]);
  assert.deepEqual(state.dials,[{host:address,family:4,port:443}]);
});
