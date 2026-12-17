// A fallback for networks that cannot complete an initial WebSocket upgrade.
// The broker consumes exactly the same one-use ticket as the direct viewer.
// Never record input or screen data, resume a disconnected stream or retry input.
import {randomBytes,timingSafeEqual} from 'node:crypto';

const binary='application/octet-stream';
const empty=Buffer.alloc(0);
const denied=status=>{throw Object.assign(Error('Viewer unavailable'),{status,code:'unavailable'})};
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&/^[0-9a-f]{64}$/.test(a)&&
  /^[0-9a-f]{64}$/.test(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const respond=(res,data=empty)=>{
  res.writeHead(200,{'Cache-Control':'private, no-store','X-Accel-Buffering':'no','Content-Type':binary,'Content-Length':data.length});
  res.end(data);
};

function openStream({port,authorization,owner,session,ticket,streams,alive}){
  const socket=new WebSocket('ws://127.0.0.1:'+port+'/viewer',{
    protocols:['binary'],headers:{authorization,'x-session':session,'x-ticket':ticket,'x-owner':owner}
  });
  socket.binaryType='arraybuffer';
  const opened=Promise.withResolvers();
  const queue=[];
  let size=0,waiting=null,closed=false,scheduled=false,lastPoll=Date.now();
  let readSeq=0,writeSeq=0;
  const deadline=setTimeout(destroy,10000).unref();
  const watcher=setInterval(()=>{
    if(!alive()||Date.now()-lastPoll>30000)destroy();
  },3000).unref();
  function destroy(){
    if(closed)return;
    closed=true;
    clearTimeout(deadline);clearInterval(watcher);
    if(streams.get(session)===entry)streams.delete(session);
    queue.length=0;size=0;
    opened.resolve(false);
    waiting?.finish(false);
    socket.close();
  }
  function deliver(){
    scheduled=false;
    if(!waiting||closed||!size)return;
    waiting.finish(true);
  }
  socket.onclose=socket.onerror=destroy;
  socket.onopen=()=>{
    if(closed||socket.protocol!=='binary'||!alive())return destroy();
    clearTimeout(deadline);
    opened.resolve(true);
  };
  socket.onmessage=e=>{
    if(closed||!(e.data instanceof ArrayBuffer)||size+e.data.byteLength>4*1024*1024||queue.length>=4096)return destroy();
    if(!e.data.byteLength)return;
    queue.push(Buffer.from(e.data));
    size+=e.data.byteLength;
    if(waiting&&!scheduled){scheduled=true;setImmediate(deliver)}
  };
  const entry={
    key:randomBytes(32).toString('hex'),owner,destroy,ready:opened.promise,
    read(seq,res){
      if(closed||waiting||String(readSeq)!==seq)denied(409);
      lastPoll=Date.now();
      readSeq++;
      return new Promise(resolve=>{
        const aborted=()=>{if(!res.writableEnded)destroy()};
        const timeout=setTimeout(()=>finish(true),10000).unref();
        function finish(ok){
          clearTimeout(timeout);
          res.off('close',aborted);
          waiting=null;
          if(!ok||!alive())return resolve(null);
          const n=Math.min(size,524288);
          const data=Buffer.allocUnsafe(n);
          let cursor=0;
          while(cursor<n){
            const head=queue[0];
            const count=head.copy(data,cursor);
            cursor+=count;
            if(count===head.length)queue.shift();else queue[0]=head.subarray(count);
          }
          size-=n;
          resolve(data);
        }
        waiting={finish};
        res.once('close',aborted);
        if(size)deliver();
      });
    },
    write(seq,data){
      if(closed||String(writeSeq)!==seq)denied(409);
      if(!data.length||data.length>65536)denied(400);
      if(socket.readyState!==1||socket.bufferedAmount>524288){destroy();denied(409)}
      writeSeq++;
      socket.send(data);
    }
  };
  streams.set(session,entry);
  return entry;
}

export function viewerTransport({origin,current,token,tag,proofFor,validTicket,streams,port,authorization}){
  return async function transport(req,res,path){
    const h=req.headers;
    const action=/^\/api\/browser\/view\/(open|read|write|close)$/.exec(path)?.[1];
    if(!action||req.method!=='POST'||req.url!==path)denied(404);
    if(h.origin!==origin||h['content-type']!==binary||h['content-encoding']||h['transfer-encoding'])denied(403);
    const user=current(req);
    if(!user)denied(404);
    const session=tag(token(req)),owner=user.id;
    const alive=()=>current(req)?.id===owner;
    const key=h['x-lord-view'];
    if(action!=='write'&&Number(h['content-length']||0)!==0)denied(400);
    if(action==='open'){
      const ticket=(h.cookie||'').match(/(?:^|; *)__Secure-lordview=([a-f0-9-]{36})(?:;|$)/)?.[1];
      if(!validTicket.test(ticket||'')||!equal(key,proofFor(session,ticket)))denied(403);
      if(streams.has(session))denied(409);
      const entry=openStream({port,authorization,owner,session,ticket,streams,alive});
      const aborted=()=>{if(!res.writableEnded)entry.destroy()};
      res.once('close',aborted);
      if(!await entry.ready||!alive()||streams.get(session)!==entry){entry.destroy();denied(409)}
      res.setHeader('X-Lord-View',entry.key);
      return respond(res);
    }
    const stream=streams.get(session);
    if(!stream||stream.owner!==owner||!equal(key,stream.key))denied(403);
    if(action==='close'){stream.destroy();return respond(res)}
    if(action==='read'){
      const data=await stream.read(h['x-lord-seq'],res);
      if(!data||streams.get(session)!==stream||!alive()){stream.destroy();denied(409)}
      return respond(res,data);
    }
    const length=Number(h['content-length']);
    if(!Number.isInteger(length)||length<1||length>65536)denied(400);
    const parts=[];
    let size=0;
    for await(const chunk of req){
      size+=chunk.length;
      if(size>length)denied(400);
      parts.push(chunk);
    }
    if(size!==length||streams.get(session)!==stream||!alive())denied(409);
    stream.write(h['x-lord-seq'],Buffer.concat(parts));
    respond(res);
  };
}
