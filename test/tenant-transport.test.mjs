import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createHash,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {browserAccess} from '../lib/browser-access.mjs';

const origin='https://unit.test',foreign='https://other.test';
const token=req=>req.headers.cookie?.match(/workspace=([a-z]+)/)?.[1];
const reqFor=id=>({headers:{cookie:'workspace='+id}});
const greeting=Buffer.from([0,255,10,128,0,13]);
const frame=data=>Buffer.concat([Buffer.from([0x82,data.length]),data]);
const denied=reply=>assert.ok(reply.status>=400&&reply.status<500,'expected denial, got '+reply.status);

async function listen(server){
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return server.address().port;
}

// Decode a masked client frame regardless of TCP packet boundaries.
function receive(socket){
  let pending=Buffer.alloc(0);
  socket.on('data',part=>{pending=Buffer.concat([pending,part])});
  async function take(size){
    while(pending.length<size)await once(socket,'data');
    const bytes=pending.subarray(0,size);
    pending=pending.subarray(size);
    return bytes;
  }
  return async()=>{
    const [opcode,length]=await take(2);
    assert.ok(length&128,'client frames must be masked');
    let size=length&127;
    if(size===126)size=(await take(2)).readUInt16BE();
    else if(size===127)size=Number((await take(8)).readBigUInt64BE());
    const key=await take(4);
    const body=(await take(size)).map((byte,i)=>byte^key[i%4]);
    if(opcode===0x88){
      socket.end(Buffer.from([0x88,0]));
      return null;
    }
    assert.equal(opcode,0x82);
    return body;
  };
}

async function fixture(t){
  const user={id:'alpha'};
  const sessions=new Map([['first',user],['second',user],['third',{id:'beta'}]]);
  const viewers=[],calls=[];
  const broker=createServer(async(req,res)=>{
    let json='';
    for await(const part of req)json+=part;
    calls.push(JSON.parse(json));
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({mode:'private',paused:true,remainingMs:260000,ticket:randomUUID()}));
  });
  broker.on('upgrade',(req,socket)=>{
    socket.on('error',()=>{}).on('end',()=>socket.destroy());
    viewers.push({req,socket,next:receive(socket)});
    const accept=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    const headers=['HTTP/1.1 101 Switching Protocols','Connection: Upgrade','Upgrade: websocket',
      'Sec-WebSocket-Accept: '+accept,'Sec-WebSocket-Protocol: binary','',''].join('\r\n');
    // The broker can deliver the first screen bytes in the upgrade packet.
    socket.write(Buffer.concat([Buffer.from(headers),frame(greeting)]));
  });
  const access=browserAccess({principal:req=>sessions.get(token(req)),token,origin,
    enabled:true,assets:'.',secret:'local-test-only',port:await listen(broker)});
  const web=createServer(async(req,res)=>{
    try{await access.transport(req,res,req.url)}
    catch(error){res.writeHead(error.status||500).end()}
  });
  access.install(web);
  const port=await listen(web);
  t.after(()=>{
    for(const {socket} of viewers)socket.destroy();
    for(const id of ['first','second','third'])access.drop(reqFor(id));
    for(const server of [web,broker]){server.close();server.closeAllConnections()}
  });

  const req=reqFor('first');
  let ticket;
  const {proof}=await access.control(req,{setHeader:(_,cookie)=>{ticket=cookie.split(';')[0]}},
    user,{action:'private',binding:access.binding(req)});
  async function post(action,{identity='first',clientOrigin=origin,view=proof,cookie=action==='open'?ticket:'',
    type='application/octet-stream',seq=0,body,method='POST'}={}){
    const headers={origin:clientOrigin,cookie:(identity?'workspace='+identity:'')+(cookie?'; '+cookie:''),
      'Content-Type':type,'X-Lord-View':view};
    if(action==='read'||action==='write')headers['X-Lord-Seq']=String(seq);
    const response=await fetch('http://127.0.0.1:'+port+'/api/browser/view/'+action,
      {method,headers,body,signal:AbortSignal.timeout(3500)});
    return {status:response.status,view:response.headers.get('X-Lord-View'),data:Buffer.from(await response.arrayBuffer())};
  }
  async function open(){
    const reply=await post('open');
    assert.equal(reply.status,200);
    assert.match(reply.view,/^[0-9a-f]{64}$/);
    assert.notEqual(reply.view,proof);
    return reply.view;
  }
  return {post,open,access,viewers,calls,proof,ticket};
}

test('HTTPS open requires the original login, ticket, proof and origin and cannot replace a live viewer',{timeout:5000},async t=>{
  const {post,open,viewers,calls,ticket}=await fixture(t);
  for(const bad of [{identity:''},{identity:'second'},{identity:'third'},{clientOrigin:foreign},
    {view:'0'.repeat(64)},{cookie:''},{cookie:'__Secure-lordview='+randomUUID()},{type:'text/plain'},{method:'GET'}])
    denied(await post('open',bad));
  assert.equal(viewers.length,0);
  const view=await open();
  denied(await post('open'));
  assert.equal(viewers.length,1);
  const {url,headers}=viewers[0].req;
  assert.equal(url,'/viewer');
  assert.equal(headers['x-owner'],'alpha');
  assert.equal(headers['x-session'],calls[0].session);
  assert.equal(headers['x-ticket'],ticket.split('=')[1]);
  assert.equal(headers.cookie,undefined);
  assert.equal(headers['x-lord-view'],undefined);
  assert.deepEqual((await post('read',{view})).data,greeting);
});

test('other accounts, other logins, stale proofs and foreign origins cannot use or close the viewer',{timeout:5000},async t=>{
  const {post,open,proof,viewers}=await fixture(t);
  const view=await open();
  for(const bad of [{identity:'second'},{identity:'third'},{identity:''},{view:proof},{clientOrigin:foreign}]){
    for(const action of ['read','write','close'])
      denied(await post(action,{view,...bad,body:action==='write'?Buffer.from([88]):undefined}));
  }
  assert.deepEqual((await post('read',{view})).data,greeting);
  assert.equal((await post('write',{view,body:greeting})).status,200);
  assert.deepEqual(await viewers[0].next(),greeting);
});

test('binary reads and writes preserve bytes, count independently and reject replays',{timeout:5000},async t=>{
  const {post,open,viewers}=await fixture(t);
  const view=await open();
  const {socket,next}=viewers[0];
  const first=await post('read',{view});
  assert.equal(first.status,200);
  assert.deepEqual(first.data,greeting);
  const second=Buffer.from([255,0,128]);
  socket.write(frame(second));
  denied(await post('read',{view,seq:0}));
  assert.deepEqual((await post('read',{view,seq:1})).data,second);
  for(const [seq,body] of [Buffer.from([0]),Buffer.alloc(65536,0xff)].entries()){
    assert.equal((await post('write',{view,seq,body})).status,200);
    assert.deepEqual(await next(),body);
    denied(await post('write',{view,seq,body}));
  }
  assert.equal((await post('close',{view})).status,200);
  denied(await post('write',{view,seq:2,body:greeting}));
});

test('empty, oversized, out-of-order and nonbinary writes are denied',{timeout:5000},async t=>{
  const {post,open}=await fixture(t);
  const view=await open();
  for(const bad of [{body:Buffer.alloc(0)},{body:Buffer.alloc(65537)},{seq:1},{seq:-1},{type:'text/plain'}])
    denied(await post('write',{view,body:greeting,...bad}));
});

test('logout drops the broker connection and invalidates the handle even with the old cookie',{timeout:5000},async t=>{
  const {post,open,access,viewers}=await fixture(t);
  const view=await open();
  const closed=once(viewers[0].socket,'close');
  access.drop(reqFor('first'));
  assert.equal(await viewers[0].next(),null);
  await closed;
  denied(await post('read',{view}));
  denied(await post('write',{view,body:greeting}));
});
