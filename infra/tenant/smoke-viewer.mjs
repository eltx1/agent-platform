// Runs against the disposable private desktop. The only payload checked is
// the RFB greeting, before a VNC client can request a screen or send input.
import {createServer,request} from 'node:http';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {browserAccess} from '../../lib/browser-access.mjs';
import {installViewer} from './viewer.mjs';
import {pool,keyOf} from './pool.mjs';

async function listen(server){
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return server.address().port;
}
export async function checkViewer(open){
  const secret=randomBytes(32).toString('hex');
  const user={id:'first'},origin='https://fixture.test';
  const runtime=pool({
    pause(){},paused:()=>true,stop(){},
    start(k,mode){
      assert.equal(k,keyOf(user.id));assert.equal(mode,'private');
      return {open};
    }
  });
  const authorized=req=>req.headers.authorization==='Bearer '+secret;
  const broker=createServer(async(req,res)=>{
    if(req.url!=='/browser'||!authorized(req))return res.writeHead(403).end();
    let body='';
    for await(const chunk of req)body+=chunk;
    const {workspaceId,action,session}=JSON.parse(body);
    res.end(JSON.stringify(await runtime.control(workspaceId,action,session)));
  });
  installViewer(broker,runtime,authorized);
  const web=createServer();
  const access=browserAccess({enabled:true,origin,principal:()=>user,token:()=>'synthetic-session',
    secret,assets:'.',port:await listen(broker)});
  access.install(web);
  const port=await listen(web);
  try{
    let cookie;
    const response=await access.control({},{setHeader:(_,v)=>{cookie=v.split(';')[0]}},user,
      {action:'private',binding:access.binding({})});
    await new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,path:'/api/browser/view',headers:{
        cookie,origin,connection:'Upgrade',upgrade:'websocket','sec-websocket-version':'13',
        'sec-websocket-key':randomBytes(16).toString('base64'),
        'sec-websocket-protocol':'binary, lord-view-'+response.proof
      }});
      const timer=setTimeout(()=>reject(Error('Desktop relay timeout')),10000);
      req.once('error',reject).once('upgrade',(res,socket,head)=>{
        const closed=()=>reject(Error('Desktop disconnected before the greeting'));
        socket.once('error',reject).once('close',closed);
        let greeting=Buffer.alloc(0);
        function check(chunk){
          greeting=Buffer.concat([greeting,chunk]).subarray(0,32);
          if(!greeting.includes('RFB '))return;
          socket.off('close',closed);
          socket.off('data',check);
          socket.once('close',()=>{clearTimeout(timer);resolve()});
          access.drop({});
        }
        socket.on('data',check);
        check(head);
      });
      req.end();
    });
    console.log('One-use desktop relay and sign-out disconnect passed');
  }finally{
    access.drop({});
    await runtime.drain();
    web.close();broker.close();
  }
}
