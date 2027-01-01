import http from 'node:http';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,realpathSync} from 'node:fs';
import {resolve,sep} from 'node:path';
import {viewerTransport} from './viewer-transport.mjs';

const reject=(status,code)=>{throw Object.assign(Error(code),{status,code})};
const digest=value=>createHash('sha256').update(value).digest('hex');
const tag=value=>digest('private-view:'+value);
// A stale tab must not inherit a different tab's viewer just because they share cookies.
// This proof requires the corresponding HttpOnly ticket and the original live session.
const proofFor=(session,ticket)=>digest('private-view-proof:'+session+':'+ticket);
const validTicket=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const actions=new Set(['status','private','extend','resume','stop','erase','cancel-wait','watch','handoff']);

// Scratch jobs do not own a desktop. A delayed watch or stop must not be
// rebound to a new job or to a resumed turn of the same job.
export function browserTurn(db,owner,{task,attempt},optional=false){
  const active=db.prepare(`SELECT id,updated FROM agent_jobs WHERE owner=? AND state='running'
    AND NOT EXISTS(SELECT 1 FROM task_lanes WHERE job=agent_jobs.id) LIMIT 2`).all(owner);
  if(!active.length&&optional&&task===undefined&&attempt===undefined)return null;
  if(active.length!==1||task!==undefined&&task!==active[0].id||
     attempt!==undefined&&(task===undefined||!Number.isSafeInteger(attempt)||attempt!==active[0].updated))
    reject(409,'no_active_task');
  return {task:active[0].id,attempt:active[0].updated};
}

export function browserAccess({principal,token,origin,enabled,assets,secret,allowed=()=>true,port=24191}){
  if(enabled&&(!secret||!origin.startsWith('https:')||!assets))throw Error('Browser requires HTTPS, private broker and noVNC');
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid broker port');
  const root=enabled&&realpathSync(assets);
  const authorization='Bearer '+secret;
  const streams=new Map();
  const binding=req=>enabled&&token(req)?digest('private-controls:'+token(req)):null;
  // One web process owns the live viewer connections. A queue entry only
  // orders future, authenticated clicks/polls. It cannot start a browser,
  // acquire a viewer ticket or resume an agent in the background.
  const queue=new Map(),opening=new Map();
  function withdraw(id){
    clearTimeout(queue.get(id)?.timer);
    queue.delete(id);
    opening.delete(id);
  }
  function drop(req){
    const session=tag(token(req));
    for(const [id,entry] of queue)if(entry.session===session)withdraw(id);
    for(const [id,entry] of opening)if(entry.session===session)withdraw(id);
    streams.get(session)?.destroy();
  }
  function wait(id,entry){
    // Refresh in place so a fast polling client can never skip the line.
    queue.set(id,entry);
    clearTimeout(entry.timer);
    entry.timer=setTimeout(()=>{if(queue.get(id)===entry)withdraw(id)},30000).unref();
    let position=1;
    for(const owner of queue.keys()){if(owner===id)break;position++}
    return {mode:'waiting',waitId:entry.waitId,position};
  }
  function current(req){
    if(!enabled||!token(req))return null;
    try{
      const user=principal(req);
      return user&&allowed(user)?user:null;
    }catch{return null}
  }
  function serve(req,res,path){
    if(!current(req)||!/^\/viewer\/(core|vendor)\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.js$/.test(path))reject(404,'not_found');
    let bytes;
    try{
      const file=realpathSync(resolve(root,path.slice(8)));
      if(!file.startsWith(root+sep))throw Error();
      bytes=readFileSync(file);
    }catch{reject(404,'not_found')}
    res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'private, no-store'});
    res.end(bytes);
  }
  async function control(req,res,user,body,preview){
    if(!enabled||!user||!allowed(user))reject(404,'not_found');
    const retry=body!=null&&Object.hasOwn(body,'waitId');
    const reentry=body!=null&&Object.hasOwn(body,'reopen');
    if(reentry&&(retry||body.action!=='private'||typeof body.reopen!=='string'||!/^[0-9a-f]{64}$/.test(body.reopen)))reject(400,'invalid');
    if(!body||Object.keys(body).length!==(retry||reentry?3:2)||!Object.hasOwn(body,'binding')||
       !Object.hasOwn(body,'action')||!actions.has(body.action)||
       (retry&&(!['private','cancel-wait'].includes(body.action)||typeof body.waitId!=='string'||!validTicket.test(body.waitId)))||
       (body.action==='cancel-wait'&&!retry))
      reject(400,'invalid');
    if(!body.binding||body.binding!==binding(req)||current(req)?.id!==user.id)reject(401,'login');
    const action=body.action,session=tag(token(req)),id=user.id;
    const window=action==='watch'&&preview?.();
    if(action==='watch'&&!window)return {preparing:true,withheld:true};
    const prior=queue.get(id);
    if(retry&&(prior?.session!==session||prior.waitId!==body.waitId))reject(409,'wait_expired');
    if(action==='cancel-wait'){
      withdraw(id);
      return {mode:'cancelled'};
    }
    if(['stop','erase','resume'].includes(action))withdraw(id);
    let entry,checkOnly=false;
    if(action==='private'){
      if(opening.has(id)||(!retry&&prior))reject(409,'runtime_unavailable');
      entry=prior||{session,waitId:randomUUID()};
      if(queue.size&&queue.keys().next().value!==id){
        if(prior)return wait(id,entry);
        // Don't defer a privacy conflict behind a capacity wait. Inspect
        // status only, without stopping or replacing an existing screen.
        checkOnly=true;
        queue.set(id,entry);
      }
      // Allow simultaneous starts for unrelated accounts until the broker
      // reports actual pressure. A queued head keeps its position during launch.
      clearTimeout(entry.timer);
      opening.set(id,entry);
    }
    function validate(){
      if(current(req)?.id!==id||binding(req)!==body.binding)reject(401,'login');
      if(entry&&opening.get(id)!==entry)reject(409,'wait_expired');
    }
    let result,queued=false;
    try{
      const response=await fetch('http://127.0.0.1:'+port+'/browser',{
        method:'POST',headers:{authorization,'Content-Type':'application/json'},redirect:'error',
        signal:AbortSignal.timeout(action==='watch'?5000:55000),body:JSON.stringify({action:checkOnly?'status':action,workspaceId:id,session,...(reentry&&!checkOnly?{reopen:body.reopen}:{})})
      });
      if(!response.ok){
        response.body?.cancel().catch(()=>{});
        validate();
        if(entry&&!checkOnly&&response.status===409&&response.headers.get('x-lord-reason')==='capacity'){
          queued=true;
          return wait(id,entry);
        }
        if(action==='handoff'&&response.status===409&&response.headers.get('x-lord-reason')==='starting')reject(409,'handoff_starting');
        reject(response.status===409?409:503,'runtime_unavailable');
      }
      result=await response.json();
      validate();
      if(checkOnly){
        if(!['off','agent'].includes(result?.mode)||typeof result.paused!=='boolean')reject(409,'runtime_unavailable');
        queued=true;
        return wait(id,entry);
      }
    }finally{
      if(entry&&opening.get(id)===entry){
        opening.delete(id);
        if(!queued)queue.delete(id);
      }
    }
    if(action==='watch'){
      if(preview()!==window)return {preparing:true,withheld:true};
      if(typeof result?.frame!=='string'||result.frame.length>1100000||!/^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(result.frame))reject(503,'runtime_unavailable');
      return {frame:result.frame};
    }
    if(action==='handoff'){
      if(!result?.paused||!['busy','off'].includes(result.mode))reject(503,'runtime_unavailable');
      return {paused:true,mode:result.mode};
    }
    const {mode,paused,remainingMs}=result;
    if(!['agent','busy','private','off'].includes(mode)||typeof paused!=='boolean')reject(503,'runtime_unavailable');
    const reply={mode,paused};
    if(mode==='private'){
      if(!paused||!Number.isFinite(remainingMs)||remainingMs<=0)reject(503,'runtime_unavailable');
      reply.remainingMs=Math.min(300000,remainingMs);
    }
    if(['private','extend'].includes(action)&&mode!=='private')reject(503,'runtime_unavailable');
    if(action!=='status'&&action!=='extend'){
      drop(req);
      const ticket=action==='private'?result.ticket:'';
      if(action==='private'){
        if(!validTicket.test(ticket||''))reject(503,'runtime_unavailable');
        reply.proof=proofFor(session,ticket);
      }
      res.setHeader('Set-Cookie','__Secure-lordview='+ticket+'; Secure; HttpOnly; SameSite=Strict; Path=/api/browser/view; Max-Age='+(ticket?45:0));
    }
    return reply;
  }
  function install(server){
    if(!enabled)return;
    server.on('upgrade',(req,socket,head)=>{
      const h=req.headers;
      const ticket=(h.cookie||'').match(/(?:^|; *)__Secure-lordview=([a-f0-9-]{36})(?:;|$)/)?.[1];
      const key=h['sec-websocket-key'];
      if(!validTicket.test(ticket||'')||head.length||req.method!=='GET'||req.url!=='/api/browser/view'||
        h.origin!==origin||h.upgrade?.toLowerCase()!=='websocket'||h['sec-websocket-version']!=='13'||
        !/^[A-Za-z0-9+/]{22}==$/.test(key||''))return socket.destroy();
      const user=current(req);
      if(!user)return socket.destroy();
      const session=tag(token(req));
      const protocols=h['sec-websocket-protocol']?.split(/,\s*/);
      if(streams.has(session)||!protocols?.includes('binary')||!protocols.includes('lord-view-'+proofFor(session,ticket)))
        return socket.destroy();
      const abort=()=>socket.destroy();
      socket.on('error',abort).on('end',abort);
      // Track pending upgrades as well, so logout cancels them immediately.
      streams.set(session,socket);
      const upstream=http.request({host:'127.0.0.1',port,path:'/viewer',method:'GET',headers:{
        authorization,'x-session':session,'x-ticket':ticket,'x-owner':user.id,
        connection:'Upgrade',upgrade:'websocket','sec-websocket-version':'13','sec-websocket-key':key,'sec-websocket-protocol':'binary'
      }});
      const deadline=setTimeout(abort,10000);
      socket.once('close',()=>{
        if(streams.get(session)===socket)streams.delete(session);
        clearTimeout(deadline);
        upstream.destroy();
      });
      upstream.on('error',abort).on('response',abort);
      upstream.on('upgrade',(response,remote,initial)=>{
        clearTimeout(deadline);
        const accept=createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        if(socket.destroyed||response.statusCode!==101||response.headers['sec-websocket-accept']!==accept||
           response.headers['sec-websocket-protocol']!=='binary'||current(req)?.id!==user.id){
          remote.destroy();return abort();
        }
        const timer=setInterval(()=>{if(current(req)?.id!==user.id)abort()},3000);
        socket.on('close',()=>{clearInterval(timer);remote.destroy()});
        remote.on('error',abort).on('end',abort).on('close',abort);
        socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Protocol: binary\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
        if(initial.length)socket.write(initial);
        socket.pipe(remote).pipe(socket);
      });
      upstream.end();
    });
  }
  const transport=viewerTransport({origin,current,token,tag,proofFor,validTicket,streams,port,authorization});
  return {enabled,binding,serve,control,drop,install,transport,waiting:()=>queue.size};
}
