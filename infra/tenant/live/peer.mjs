// One ephemeral peer per isolated bridge. The tenant never receives a host
// socket. The host performs public address filtering, IP pinning and TLS checks.
import http from 'node:http';
import {createSocket} from 'node:dgram';
import {isIPv4} from 'node:net';
import {networkInterfaces} from 'node:os';
import fs from 'node:fs';
import {once} from 'node:events';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const label=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
function publicName(name){
  const parts=name.split('.');
  return name.length<=253&&parts.length>1&&parts.every(s=>label.test(s))&&/^[a-z]/.test(parts.at(-1));
}
function reject(client){
  client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
}
function forwarding(socketPath,connections){
  const proxy=http.createServer({maxHeaderSize:8192,headersTimeout:8000,requestTimeout:10000},(_,res)=>{
    res.writeHead(403,{Connection:'close'}).end();
  });
  proxy.maxConnections=64;
  proxy.setTimeout(12000,s=>s.destroy());
  proxy.on('connection',s=>{
    connections.add(s);
    s.once('close',()=>connections.delete(s));
  });
  proxy.on('connect',(req,client,head)=>{
    client.on('error',()=>client.destroy());
    const authority=req.url.toLowerCase();
    const host=authority.slice(0,-4);
    if((process.env.LORD_LOOKUP_HOST&&host!==process.env.LORD_LOOKUP_HOST)||
       !authority.endsWith(':443')||!publicName(host)||req.headersDistinct.host?.length!==1||
       // Node's CONNECT omits the default :443 in Host. Normalize only an
       // exact authority on a dedicated single-destination research peer.
       !(req.headers.host?.toLowerCase()===authority||
         (process.env.LORD_LOOKUP_HOST===host&&req.headers.host?.toLowerCase()===host))||
       req.headers['transfer-encoding']!==undefined||
       (req.headers['content-length']??'0')!=='0'||head.length>65536)return reject(client);
    // Do not forward cookies, authorization, proxy headers or arbitrary paths.
    const upstream=http.request({socketPath,method:'CONNECT',path:authority,agent:false,
      headers:{host:authority},maxHeaderSize:4096});
    let tunnel;
    const deadline=setTimeout(()=>client.destroy(),12000).unref();
    client.once('close',()=>{
      clearTimeout(deadline);
      upstream.destroy();
      tunnel?.destroy();
    });
    upstream.on('error',()=>client.destroy());
    upstream.once('response',res=>{res.destroy();reject(client)});
    upstream.once('connect',(res,socket,extra)=>{
      clearTimeout(deadline);
      tunnel=socket;
      socket.on('error',()=>client.destroy());
      if(client.destroyed||res.statusCode!==200){
        socket.destroy();
        if(!client.destroyed)reject(client);
        return;
      }
      socket.setTimeout(120000,()=>socket.destroy());
      client.setTimeout(120000,()=>client.destroy());
      socket.once('close',()=>client.destroy());
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if(extra.length)client.write(extra);
      if(head.length)socket.write(head);
      socket.pipe(client).pipe(socket);
    });
    upstream.end();
  });
  return proxy;
}

// Accept exactly one uncompressed IN question, plus at most one EDNS OPT.
// Never send caller-controlled DNS packets or raw options to a nameserver.
function parse(packet){
  if(packet.length<17||packet.length>1232||packet.readUInt16BE(2)&~0x0110||
     packet.readUInt16BE(4)!==1||packet.readUInt32BE(6)!==0||packet.readUInt16BE(10)>1)return;
  const names=[];
  let pos=12;
  while(pos<packet.length&&packet[pos]!==0){
    const n=packet[pos++];
    if(n>63||pos+n>packet.length||pos+n-12>254)return;
    const name=packet.toString('latin1',pos,pos+n).toLowerCase();
    if(!label.test(name))return;
    names.push(name);
    pos+=n;
  }
  const end=pos+5;
  if(!names.length||end>packet.length||packet.readUInt16BE(pos+3)!==1)return;
  if(packet.readUInt16BE(10)===0){
    if(end!==packet.length)return;
  }else if(end+11>packet.length||packet[end]!==0||packet.readUInt16BE(end+1)!==41||
           packet.readUInt16BE(end+9)!==packet.length-end-11)return;
  return {name:names.join('.'),type:packet.readUInt16BE(pos+1),question:packet.subarray(0,end)};
}
function response(question,code,ip){
  const data=Buffer.from(question);
  data.writeUInt16BE(0x8080|(question.readUInt16BE(2)&0x0100)|code,2);
  data.writeUInt16BE(0,10);
  if(!ip)return data;
  data.writeUInt16BE(1,6);
  // Name pointer, A, class IN, short TTL, four bytes of network address.
  return Buffer.concat([data,Buffer.from([0xc0,12,0,1,0,1,0,0,0,15,0,4,...ip.split('.').map(Number)])]);
}
function lookup(socketPath,name){
  return new Promise(resolve=>{
    const req=http.get({socketPath,path:'/resolve/'+name,headers:{host:'localhost'},agent:false,
      signal:AbortSignal.timeout(3500),maxHeaderSize:4096},res=>{
      res.on('error',()=>resolve({code:2}));
      if(res.statusCode!==200){
        res.destroy();
        return resolve({code:res.statusCode===403||res.statusCode===404?3:2});
      }
      let value='';
      res.on('data',chunk=>{
        value+=chunk.toString('latin1');
        if(value.length>15){res.destroy();resolve({code:2})}
      });
      res.once('end',()=>resolve(isIPv4(value)?{code:0,ip:value}:{code:2}));
    });
    req.on('error',()=>resolve({code:2}));
  });
}
function resolver(socketPath,role,local){
  const dns=createSocket('udp4');
  let closed=false,inFlight=0,start=0,queries=0;
  dns.once('close',()=>{closed=true});
  dns.on('message',async(packet,remote)=>{
    const now=performance.now();
    if(now-start>=1000){queries=0;start=now}
    if(++queries>100||inFlight>=16||!remote.port)return;
    const query=parse(packet);
    if(!query)return;
    inFlight++;
    try{
      let reply;
      if(query.type!==1)reply={code:0}; // IPv4-only network. AAAA receives NODATA.
      else if(query.name==='lord-browser-proxy'||(role==='agent'&&query.name==='lord-agent-proxy'))
        reply=local?{code:0,ip:local}:{code:3};
      else if(!publicName(query.name))reply={code:3};
      else reply=await lookup(socketPath,query.name);
      if(!closed)dns.send(response(query.question,reply.code,reply.ip),remote.port,remote.address,()=>{});
    }catch{/* Ignore a client disconnect or concurrent shutdown. */}
    finally{inFlight--}
  });
  return dns;
}

export async function startPeer({role,root='/run',ip='0.0.0.0',proxyPort=3128,dnsPort=53,modelPort=8080}){
  if(!['agent','private'].includes(role))throw Error('Invalid network role');
  const socketPath=join(root,'egress.sock');
  if(!fs.statSync(socketPath).isSocket())throw Error('Missing egress service');
  const addresses=ip!=='0.0.0.0'?[]:Object.values(networkInterfaces()).flat().filter(a=>!a.internal&&a.family==='IPv4');
  if(ip==='0.0.0.0'&&addresses.length!==1)throw Error('Peer requires one workspace bridge');
  const local=ip==='0.0.0.0'?addresses[0].address:ip;
  const connections=new Set();
  const proxy=forwarding(socketPath,connections),dns=resolver(socketPath,role,local);
  let model;
  function close(){
    for(const s of connections)s.destroy();
    proxy.close();
    model?.closeAllConnections();
    model?.close();
    try{dns.close()}catch{}
  }
  try{
    if(role==='agent'){
      const provider=join(root,'model.sock');
      if(!fs.statSync(provider).isSocket())throw Error('Missing model service');
      const {modelPeer}=await import(pathToFileURL(join(root,'peer.mjs')).href);
      model=await modelPeer({ip,
        dialog:process.env.LORD_PEER_DIALOG==='1'?()=>fs.readFileSync(join(root,'dialog'),'utf8'):undefined,
        chat:process.env.LORD_PEER_CHAT,ownerKey:process.env.LORD_PEER_OWNER,port:modelPort,token:fs.readFileSync(join(root,'model.token'),'utf8'),socketPath:provider});
    }
    dns.bind(dnsPort,ip);
    await once(dns,'listening');
    proxy.listen(proxyPort,ip);
    await once(proxy,'listening');
    return {proxy,dns,model,close};
  }catch(e){close();throw e}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv[2]==='agent'&&!/^[a-f0-9]{64}$/.test(process.env.LORD_PEER_OWNER||''))throw Error('Owner required');
    const peer=await startPeer({role:process.argv[2]});
    const fail=()=>{peer.close();process.exit(1)};
    for(const server of [peer.proxy,peer.dns,peer.model])server?.on('error',fail);
    process.once('SIGTERM',()=>{peer.close();process.exit(0)});
  }catch{process.exitCode=1}
}
