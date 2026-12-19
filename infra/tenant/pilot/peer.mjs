// A closed fixture. Neither role connects to external networks or resolves a user URL.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const host='pilot.lord.test';
const capacity=512*1024;
const secureHeaders={'cache-control':'no-store','x-content-type-options':'nosniff',
  'content-security-policy':"default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'referrer-policy':'no-referrer'};
function deny(res,status=403){res.writeHead(status,secureHeaders).end()}
function site(req,res){
  if(req.method!=='GET'||![host,host+':443'].includes(req.headers.host))return deny(res);
  if(!['/','/remember','/download'].includes(req.url))return deny(res,404);
  const headers={...secureHeaders,'content-type':'text/html; charset=utf-8'};
  if(req.url==='/download'){
    return res.writeHead(200,{...secureHeaders,'content-type':'text/plain',
      'content-disposition':'attachment; filename="lord-pilot.txt"'}).end('Lord AI pilot download\n');
  }
  const marker=req.url==='/remember'||/(?:^|; *)__Host-pilot=present(?:;|$)/.test(req.headers.cookie||'');
  if(req.url==='/remember')headers['set-cookie']='__Host-pilot=present; Max-Age=3600; Secure; HttpOnly; SameSite=Strict; Path=/';
  res.writeHead(200,headers).end('<!doctype html><meta charset=utf-8><title>Lord AI pilot</title>'+
    '<h1>Private browser check</h1><p>'+(marker?'Demo session active':'Guest')+'</p>'+
    '<p>No accounts or passwords are needed.</p><a href="/remember">Save demo session</a> · <a href="/download">Download test file</a>');
}
function listen(server,port,ip){
  server.maxConnections=32;
  server.headersTimeout=10000;
  server.requestTimeout=20000;
  server.setTimeout(148000,s=>s.destroy());
  return new Promise((ok,bad)=>server.once('error',bad).listen(port,ip,()=>ok(server)));
}
export async function browserPeer({ip,port,key,cert}){
  const target=await listen(https.createServer({key,cert,maxHeaderSize:8192},site),0,'127.0.0.1');
  const proxy=http.createServer({maxHeaderSize:8192},(_,res)=>deny(res));
  proxy.on('connect',(req,client,head)=>{
    client.on('error',()=>client.destroy());
    if(req.url!==host+':443'||req.headers.host!==host+':443'){
      client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');return;
    }
    // No DNS, routing, port or host from the caller reaches the transport.
    const upstream=net.createConnection(target.address().port,'127.0.0.1');
    function close(){client.destroy();upstream.destroy()}
    upstream.on('error',close).on('close',close).setTimeout(45000,close);
    client.on('close',close);
    upstream.once('connect',()=>{
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if(head.length)upstream.write(head);
      client.pipe(upstream).pipe(client);
    });
  });
  try{await listen(proxy,port,ip)}catch(e){target.close();throw e}
  return {port:proxy.address().port,close(){proxy.close();target.close()}};
}
function valid(req,token){
  const auth=Buffer.from(req.headers.authorization||'');
  const expected=Buffer.from('Bearer '+token);
  return req.method==='POST'&&(req.url==='/v1/chat/completions'||req.url==='/repository')&&
    !req.headers.origin&&!req.headers['sec-fetch-site']&&
    /^application\/json(?:;|$)/i.test(req.headers['content-type']||'')&&
    auth.length===expected.length&&timingSafeEqual(auth,expected);
}
function synthetic(res,stream){
  const id='chatcmpl-'+randomUUID(),created=Math.floor(Date.now()/1000);
  const common={id,created,model:'lord-pilot'};
  const message={role:'assistant',content:'Lord AI isolated model check passed.'};
  if(stream){
    const chunk=(delta,finish_reason)=>'data: '+JSON.stringify({...common,object:'chat.completion.chunk',
      choices:[{index:0,delta,finish_reason}]})+'\n\n';
    res.writeHead(200,{...secureHeaders,'content-type':'text/event-stream'});
    res.end(chunk(message,null)+chunk({},'stop')+'data: [DONE]\n\n');
  }else{
    res.writeHead(200,{...secureHeaders,'content-type':'application/json'});
    res.end(JSON.stringify({...common,object:'chat.completion',choices:[{index:0,message,finish_reason:'stop'}]}));
  }
}
function forward(socketPath,body,res,ownerKey,chat,path='/v1/chat/completions'){
  // Only the fixed peer UDS is mounted. Caller headers and model access tokens stay here.
  const request=http.request({socketPath,path,method:'POST',
    headers:{'content-type':'application/json','content-length':body.length,...(ownerKey?{'x-lord-owner':ownerKey}:{}),...(chat?{'x-lord-chat':chat}:{})},agent:false,
    signal:AbortSignal.timeout(ownerKey?144000:95000)},up=>{
    const type=up.headers['content-type']?.split(';')[0];
    if(up.statusCode!==200||!['application/json','text/event-stream'].includes(type)){
      up.destroy();deny(res,502);return;
    }
    let bytes=0;
    res.writeHead(200,{...secureHeaders,'content-type':type});
    up.on('data',data=>{if((bytes+=data.length)>2*1024**2){up.destroy();res.destroy()}});
    up.on('error',()=>res.destroy()).pipe(res);
  });
  request.on('error',()=>res.headersSent?res.destroy():deny(res,502));
  res.once('close',()=>request.destroy());
  request.end(body);
}
export async function modelPeer({ip,port,token,socketPath,ownerKey,chat,dialog}){
  if(!/^[a-f0-9]{64}$/.test(token))throw Error('Invalid pilot credential');
  if(dialog&&(!ownerKey||!socketPath||chat||typeof dialog!=='function'))throw Error('Invalid dialog peer');
  return listen(http.createServer({maxHeaderSize:8192},async(req,res)=>{
    if(!valid(req,token))return deny(res);
    try{
      const stamp=dialog?.();
      const lease=dialog&&stamp!=='-'.repeat(97);
      if(lease&&!/^[a-f0-9]{64}:[a-f0-9]{32}$/.test(stamp))return deny(res);
      const chunks=[];let length=0;
      for await(const c of req){if((length+=c.length)>capacity)return deny(res,413);chunks.push(c)}
      const body=Buffer.concat(chunks);
      const value=JSON.parse(body);
      if(dialog&&stamp!==dialog())return deny(res);
      if(lease){
        if(req.url!=='/v1/chat/completions'||value?.model!=='lord-dialog'||!Array.isArray(value.messages)||
           !value.messages.length||![true,false,undefined].includes(value.stream))return deny(res);
        // This internal alias never reaches the upstream. Even an unexpected
        // tool advertisement from the gateway cannot escape the chat policy.
        const clean={model:'lord-pilot',messages:value.messages,stream:value.stream};
        return forward(socketPath,Buffer.from(JSON.stringify(clean)),res,ownerKey,stamp.slice(0,64));
      }
      if(dialog&&req.url==='/repository')return deny(res);
      if(req.url==='/repository'){
        if(!ownerKey||!socketPath||chat||length>80000)return deny(res);
        return forward(socketPath,body,res,ownerKey,null,'/repository');
      }
      if(value?.model!=='lord-pilot'||!Array.isArray(value.messages)||!value.messages.length||
        ![true,false,undefined].includes(value.stream))return deny(res,400);
      if(socketPath)return forward(socketPath,body,res,ownerKey,chat);
      synthetic(res,value.stream);
    }catch{if(!res.headersSent)deny(res,400)}
  }),port,ip);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const role=process.argv[2],mode=process.argv[3];
  if(!['agent','private'].includes(role)||!['fixture','socket'].includes(mode))throw Error('Invalid pilot mode');
  const ip='0.0.0.0';
  await browserPeer({ip,port:3128,key:readFileSync('/run/browser.key'),cert:readFileSync('/run/browser.crt')});
  if(role==='agent')await modelPeer({ip,port:8080,token:readFileSync('/run/model.token','utf8'),
    socketPath:mode==='socket'?'/run/model.sock':undefined});
}
