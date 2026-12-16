import test from 'node:test';
import assert from 'node:assert/strict';
import {once,EventEmitter} from 'node:events';
import {createServer,request} from 'node:http';
import {PassThrough} from 'node:stream';
import {createHash,randomBytes} from 'node:crypto';
import {installViewer} from '../infra/tenant/viewer.mjs';
import {pool} from '../infra/tenant/pool.mjs';

test('only the bound web session can upgrade, and stopping immediately cuts the viewer off',async t=>{
  let opened=0,ended=0;
  const service=pool({
    pause(){},paused:()=>true,stop(){},
    start:()=>({open(){
      opened++;
      const child=new EventEmitter();
      child.stdin=new PassThrough();
      child.stdout=new PassThrough();
      child.kill=()=>{ended++};
      child.stdin.once('data',buf=>{
        const data=String(buf);
        assert.doesNotMatch(data,/x-owner|secret|Authorization|x-ticket|x-session|Cookie/i);
        const key=data.match(/Sec-WebSocket-Key: (.+)\r/i)[1];
        const proof=createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        child.stdout.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Protocol: binary\r\nSec-WebSocket-Accept: '+proof+'\r\n\r\n');
      });
      return child;
    }})
  });
  const server=createServer();
  installViewer(server,service,r=>r.headers.authorization==='Bearer secret');
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.close();return service.drain()});
  const {ticket}=await service.control('owner','private','session');
  function connect(headers={}){
    return new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port:server.address().port,path:'/viewer',headers:{
        authorization:'Bearer secret','x-owner':'owner','x-session':'session','x-ticket':ticket,
        'sec-websocket-key':randomBytes(16).toString('base64'),connection:'Upgrade',upgrade:'websocket',...headers}});
      req.once('upgrade',(_,socket)=>resolve(socket)).on('error',reject);req.end();
    });
  }
  for(const bad of [{'x-owner':'else'},{'x-session':'other'},{authorization:'invalid'}])await assert.rejects(connect(bad));
  assert.equal(opened,0);
  const socket=await connect();
  assert.equal(opened,1);
  await assert.rejects(connect());
  const closed=once(socket,'close');
  await service.control('owner','resume','session');
  await closed;
  assert.ok(ended>0);
});
