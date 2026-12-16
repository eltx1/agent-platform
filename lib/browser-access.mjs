import http from 'node:http';
import {createHash} from 'node:crypto';
import {readFileSync,realpathSync} from 'node:fs';
import {resolve,sep} from 'node:path';

const reject=(status,code)=>{throw Object.assign(Error(code),{status,code})};
const tag=value=>createHash('sha256').update('private-view:'+value).digest('hex');
export function browserAccess({principal,token,origin,enabled,assets,secret}){
  if(enabled&&(!secret||!origin.startsWith('https:')||!assets))throw Error('Browser requires HTTPS, private broker and noVNC');
  const root=enabled&&realpathSync(assets);
  const authorization='Bearer '+secret;
  const streams=new Map();
  const drop=req=>streams.get(tag(token(req)))?.destroy();
  function serve(req,res,path){
    if(!enabled||!principal(req)||!/^\/viewer\/(core|vendor)\/[a-zA-Z0-9_./-]+\.js$/.test(path))reject(404,'not_found');
    let bytes;
    try{
      const file=realpathSync(resolve(root,path.slice(8)));
      if(!file.startsWith(root+sep))throw Error();
      bytes=readFileSync(file);
    }catch{reject(404,'not_found')}
    res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'private, no-store'});
    res.end(bytes);
  }
  async function control(req,res,user,body){
    if(!enabled||!user)reject(404,'not_found');
    const action=body.action;
    if(Object.keys(body).length!==1||!['status','private','resume','stop','erase'].includes(action))reject(400,'invalid');
    const session=tag(token(req));
    const response=await fetch('http://127.0.0.1:24190/browser',{
      method:'POST',headers:{authorization,'Content-Type':'application/json'},redirect:'error',
      signal:AbortSignal.timeout(55000),body:JSON.stringify({action,workspaceId:user.id,session})
    });
    if(!response.ok)reject(response.status===409?409:503,'runtime_unavailable');
    const result=await response.json();
    if(principal(req)?.id!==user.id)reject(401,'login');
    if(action!=='status'){
      drop(req);
      const ticket=action==='private'?result.ticket:'';
      if(action==='private'&&!/^[a-f0-9-]{36}$/.test(ticket||''))reject(503,'runtime_unavailable');
      res.setHeader('Set-Cookie','__Secure-lordview='+ticket+'; Secure; HttpOnly; SameSite=Strict; Path=/api/browser/view; Max-Age='+(ticket?45:0));
    }
    return {mode:result.mode,paused:result.paused};
  }
  function install(server){
    if(!enabled)return;
    server.on('upgrade',(req,socket,head)=>{
      const h=req.headers;
      const ticket=(h.cookie||'').match(/(?:^|; *)__Secure-lordview=([a-f0-9-]{36})(?:;|$)/)?.[1];
      const key=h['sec-websocket-key'];
      if(!ticket||head.length||req.method!=='GET'||req.url!=='/api/browser/view'||
        h.origin!==origin||h.upgrade?.toLowerCase()!=='websocket'||h['sec-websocket-version']!=='13'||
        !/^[A-Za-z0-9+/]{22}==$/.test(key||'')||!h['sec-websocket-protocol']?.split(/, */).includes('binary'))return socket.destroy();
      const user=principal(req);
      if(!user)return socket.destroy();
      const session=tag(token(req));
      const abort=()=>socket.destroy();
      socket.on('error',abort);
      const upstream=http.request({host:'127.0.0.1',port:24190,path:'/viewer',method:'GET',headers:{
        authorization,'x-session':session,'x-ticket':ticket,'x-owner':user.id,
        connection:'Upgrade',upgrade:'websocket','sec-websocket-version':'13','sec-websocket-key':key,'sec-websocket-protocol':'binary'
      }});
      const deadline=setTimeout(abort,10000);
      socket.once('close',()=>{clearTimeout(deadline);upstream.destroy()});
      upstream.on('error',abort).on('response',abort);
      upstream.on('upgrade',(response,remote,initial)=>{
        clearTimeout(deadline);
        const accept=createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        if(socket.destroyed||response.statusCode!==101||response.headers['sec-websocket-accept']!==accept||
           response.headers['sec-websocket-protocol']!=='binary'||principal(req)?.id!==user.id){
          remote.destroy();return abort();
        }
        streams.get(session)?.destroy();
        streams.set(session,socket);
        const timer=setInterval(()=>{if(principal(req)?.id!==user.id)abort()},3000);
        socket.on('close',()=>{
          if(streams.get(session)===socket)streams.delete(session);
          clearInterval(timer);remote.destroy();
        });
        remote.on('error',abort).on('close',abort);
        socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Protocol: binary\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
        if(initial.length)socket.write(initial);
        socket.pipe(remote).pipe(socket);
      });
      upstream.end();
    });
  }
  return {enabled,serve,control,drop,install};
}
