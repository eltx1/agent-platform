// A private, socket-activated service for per-workspace proxy sidecars.
// No caller headers, cookies, request URLs or TLS keys go to a log. The
// browser still authenticates the remote certificate and terminates TLS.
import {createServer} from 'node:http';
import {BlockList,createConnection,isIPv4} from 'node:net';
import {Resolver} from 'node:dns/promises';
import {networkInterfaces} from 'node:os';
import {Transform} from 'node:stream';
import {domainToASCII,pathToFileURL} from 'node:url';

// Exclude the IANA special-purpose IPv4 registry, multicast, reserved
// space and cloud fabric endpoints. No IPv6, IPv4-mapped or literal targets.
const blocked=new BlockList();
for(const cidr of [
  '0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','168.63.129.16/32',
  '169.254.0.0/16','172.16.0.0/12','192.0.0.0/24','192.0.2.0/24',
  '192.31.196.0/24','192.52.193.0/24','192.88.99.0/24','192.168.0.0/16',
  '192.175.48.0/24','198.18.0.0/15','198.51.100.0/24','203.0.113.0/24',
  '224.0.0.0/4','240.0.0.0/4'
]){
  const [address,bits]=cidr.split('/');
  blocked.addSubnet(address,Number(bits),'ipv4');
}
const reserved=/(^|\.)(localhost|localdomain|local|internal|arpa|lan|corp|home|private|intranet|onion|alt|invalid|test|example|lordai\.net)$/;
function check(condition){if(!condition)throw Error('Refused')}
function canonical(name){
  check(typeof name==='string'&&name.length<=253&&/^[a-z0-9.-]+$/.test(name));
  const labels=name.split('.');
  check(labels.length>=2&&labels.every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)));
  check(/^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(labels.at(-1))&&
    domainToASCII(name)===name&&!reserved.test(name));
}
async function resolveA(name){
  const resolver=new Resolver({timeout:2000,tries:2});
  const timer=setTimeout(()=>resolver.cancel(),4500).unref();
  try{return await resolver.resolve4(name+'.')}finally{clearTimeout(timer)}
}

// Read bounded TLS vectors. Require one matching SNI and an HTTP protocol.
// This is a framing and destination check, not a TLS interceptor.
function vectors(bytes){
  let cursor=0;
  function take(n){
    check(cursor+n<=bytes.length);
    const v=bytes.subarray(cursor,cursor+n);
    cursor+=n;
    return v;
  }
  const u16=()=>take(2).readUInt16BE(0);
  return {take,u16,short:()=>take(take(1)[0]),long:()=>take(u16()),more:()=>cursor<bytes.length};
}
function clientHello(bytes,name){
  const v=vectors(bytes);
  check(v.u16()===0x0303);
  v.take(32);
  check(v.short().length<=32);
  const suites=v.long();
  check(suites.length>0&&suites.length%2===0&&v.short().equals(Buffer.from([0])));
  const extensions=vectors(v.long());
  check(!v.more());
  const seen=new Set();
  while(extensions.more()){
    const kind=extensions.u16(),data=extensions.long();
    check(!seen.has(kind));
    seen.add(kind);
    if(kind===0){
      const sni=vectors(data),names=vectors(sni.long());
      check(!sni.more()&&names.take(1)[0]===0&&names.long().equals(Buffer.from(name))&&!names.more());
    }
    if(kind===16){
      const alpn=vectors(data),protocols=vectors(alpn.long());
      check(!alpn.more()&&protocols.more());
      while(protocols.more())check(['http/1.1','h2'].includes(protocols.short().toString('latin1')));
    }
  }
  check(seen.has(0)&&seen.has(16));
}

// Only connect after a complete ClientHello, even if fragmented. Keep record
// boundaries enforced for later browser traffic without decoding any payload.
function tlsGate(name){
  let pending=Buffer.alloc(0),hello=Buffer.alloc(0),verified=false;
  const initial=[];
  return new Transform({
    transform(data,encoding,done){
      try{
        pending=pending.length?Buffer.concat([pending,data]):data;
        while(pending.length>=5){
          const type=pending[0],version=pending.readUInt16BE(1),length=pending.readUInt16BE(3);
          check(version>=0x0301&&version<=0x0303&&length>0&&length<=18432);
          check(verified?[20,21,22,23].includes(type):type===22);
          if(pending.length<5+length)break;
          const record=pending.subarray(0,5+length);
          pending=pending.subarray(5+length);
          if(verified){this.push(record);continue}
          initial.push(record);
          check(initial.length<=16&&hello.length+length<=32768);
          hello=Buffer.concat([hello,record.subarray(5)]);
          if(hello.length<4)continue;
          const end=4+hello.readUIntBE(1,3);
          check(hello[0]===1&&end<=32768&&hello.length<=end);
          if(hello.length<end)continue;
          clientHello(hello.subarray(4),name);
          verified=true;
          this.push(Buffer.concat(initial));
          initial.length=0;
          hello=Buffer.alloc(0);
        }
        done();
      }catch{done(Error('Invalid TLS'))}
    }
  });
}
const headers={'Content-Type':'text/plain','Cache-Control':'no-store',Connection:'close'};
function unambiguous(req){
  return req.httpVersion==='1.1'&&req.headersDistinct.host?.length===1&&
    !['transfer-encoding','content-length','upgrade','expect','authorization','proxy-authorization','cookie']
      .some(k=>Object.hasOwn(req.headers,k));
}
export function createEgress({resolve=resolveA,connect=createConnection,interfaces=networkInterfaces}={}){
  async function pin(name){
    canonical(name);
    const answers=await resolve(name);
    const local=new Set(Object.values(interfaces()).flat().map(i=>i.address));
    check(Array.isArray(answers)&&answers.length>0&&answers.length<=64&&
      answers.every(ip=>isIPv4(ip)&&!blocked.check(ip,'ipv4')&&!local.has(ip)));
    return answers[0];
  }
  const server=createServer({maxHeaderSize:4096,headersTimeout:7500,requestTimeout:10000,
    connectionsCheckingInterval:2000},async(req,res)=>{
    try{
      check(unambiguous(req)&&req.method==='GET'&&req.headers.host==='localhost'&&req.url.startsWith('/resolve/'));
      const address=await pin(req.url.slice('/resolve/'.length));
      res.writeHead(200,headers).end(address);
    }catch{res.writeHead(403,headers).end()}
  });
  server.maxConnections=128;
  server.maxRequestsPerSocket=1;
  server.setTimeout(15000,s=>s.destroy());
  server.on('clientError',(_,s)=>s.destroy());
  server.on('upgrade',(_,s)=>s.destroy());
  server.on('checkContinue',(_,res)=>res.writeHead(403,headers).end());
  server.on('connect',async(req,client,head)=>{
    let upstream,gate;
    const deadline=setTimeout(close,15000).unref();
    function close(){
      clearTimeout(deadline);
      client.destroy();gate?.destroy();upstream?.destroy();
    }
    client.on('error',close).on('close',close).on('end',close);
    client.pause();
    try{
      check(unambiguous(req)&&req.url.endsWith(':443')&&req.headers.host===req.url&&!head.length);
      const name=req.url.slice(0,-4);
      const address=await pin(name);
      if(client.destroyed)return;
      gate=tlsGate(name);
      gate.on('error',close).once('readable',()=>{
        if(client.destroyed||gate.destroyed||!gate.readableLength)return close();
        try{
          upstream=connect({host:address,family:4,port:443});
          upstream.on('error',close).on('close',close).setTimeout(90000,close);
          upstream.once('connect',()=>{
            clearTimeout(deadline);
            gate.pipe(upstream).pipe(client);
          });
        }catch{close()}
      });
      client.setTimeout(90000,close);
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      client.pipe(gate);
    }catch{
      client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    }
  });
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.env.LISTEN_PID!==String(process.pid)||process.env.LISTEN_FDS!=='1')
    throw Error('Start through the dedicated systemd Unix socket');
  const server=createEgress();
  server.listen({fd:3});
  process.once('SIGTERM',()=>{
    server.close();
    setTimeout(()=>process.exit(0),5000).unref();
  });
}
