// Only the fixed operator-owned local model service can be called here.
// No caller credentials, endpoint, account, provider selection or cookies pass through.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {availableParallelism} from 'node:os';
import {pathToFileURL} from 'node:url';

const routes=['http://127.0.0.1:24128/v1/chat/completions','http://127.0.0.1:24128/api/v1/chat/completions'];
const json='application/json',sse='text/event-stream';
export function modelSettings(env){
  const {CHAT_GATEWAY_URL:url,CHAT_GATEWAY_KEY:key,CHAT_MODEL:model}=env;
  if(!routes.includes(url)||!key?.trim()||!model?.trim()||/[\r\n]/.test(key+model))
    throw Error('Expected a reviewed local OmniRoute model and credential');
  return {url,key,model};
}
// A peer opens a fresh local socket for each request. Bound the validated
// backlog as well as the live upstream streams within the relay's 160 MiB.
const sockets=8,perMinute=24,windowMs=60000,deadlineMs=91000;
function admissions(limit,now){
  const queue=[],recent=[];
  let active=0,wake;
  function pump(){
    clearTimeout(wake);
    const time=now();
    while(recent.length&&time-recent[0]>=windowMs)recent.shift();
    while(queue.length&&active<limit){
      if(recent.length>=perMinute){
        wake=setTimeout(pump,Math.ceil(windowMs-(time-recent[0]))).unref();
        return;
      }
      const entry=queue.shift();
      entry.signal.removeEventListener('abort',entry.cancel);
      // A release or rate wake-up may run before an already due timeout.
      if(time>=entry.expires){entry.resolve();continue}
      active++;
      recent.push(time);
      entry.resolve(()=>{active--;pump()});
    }
  }
  return (signal,expires)=>new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    const entry={resolve,signal,expires,cancel(){
      queue.splice(queue.indexOf(entry),1);
      reject(signal.reason);
      pump();
    }};
    queue.push(entry);
    signal.addEventListener('abort',entry.cancel,{once:true});
    pump();
  });
}
function validated(raw,model){
  let task;
  try{task=JSON.parse(raw.toString('utf8'))}catch{return null}
  if(task?.model!=='lord-pilot'||!Array.isArray(task.messages)||!task.messages.length||
     ![true,false,undefined].includes(task.stream))return null;
  const body={model,messages:task.messages,max_tokens:4096,stream:task.stream===true};
  for(const attr of ['tools','tool_choice','temperature','parallel_tool_calls','top_p','stop'])
    if(Object.hasOwn(task,attr))body[attr]=task[attr];
  // Keep only the sanitized serialized request while waiting for a turn.
  return {payload:JSON.stringify(body),stream:body.stream};
}
export function modelBridge(settings,transport=fetch,{parallelism=availableParallelism(),now=()=>performance.now()}={}){
  const {url,key,model}=modelSettings(settings);
  if(!Number.isSafeInteger(parallelism)||parallelism<1)throw Error('Invalid processor count');
  const admit=admissions(Math.min(parallelism,sockets),now);
  const server=createServer({maxHeaderSize:8192},async(req,res)=>{
    function fail(status){
      if(res.destroyed||res.writableEnded)return;
      if(res.headersSent)res.destroy();
      else res.writeHead(status,{'Cache-Control':'no-store'}).end();
    }
    if(req.method!=='POST'||req.url!=='/v1/chat/completions'||req.headers.origin||req.headers.authorization||
       req.headers['content-type']?.split(';')[0]!==json)return fail(403);
    const ac=new AbortController();
    res.once('close',()=>ac.abort());
    // One deadline covers upload, waiting, model execution, and delivery.
    const expires=now()+deadlineMs;
    const timer=setTimeout(()=>{ac.abort();fail(504)},deadlineMs).unref();
    let release;
    try{
      const chunks=[];let size=0;
      for await(const c of req){if((size+=c.length)>524288)return fail(413);chunks.push(c)}
      const body=validated(Buffer.concat(chunks),model);
      chunks.length=0;
      if(!body)return fail(400);
      release=await admit(ac.signal,expires);
      if(!release||now()>=expires)return fail(504);
      ac.signal.throwIfAborted();
      const upstream=await transport(url,{method:'POST',redirect:'error',signal:ac.signal,
        headers:{Authorization:'Bearer '+key,'Content-Type':json},body:body.payload});
      const type=upstream.headers.get('content-type')?.split(';')[0];
      if(upstream.status!==200||!upstream.body||type!==(body.stream?sse:json)){
        await upstream.body?.cancel();
        return fail(502);
      }
      res.writeHead(200,{'Cache-Control':'no-store','Content-Type':type});
      let received=0;
      for await(const data of upstream.body){
        if((received+=data.length)>2097152)return fail(502);
        if(!res.write(data))await once(res,'drain',{signal:ac.signal});
      }
      res.end();
    }catch{fail(502)}
    finally{clearTimeout(timer);ac.abort();release?.()}
  });
  server.requestTimeout=20000;
  server.headersTimeout=10000;
  server.maxConnections=sockets;
  server.maxRequestsPerSocket=1;
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.env.LISTEN_PID!==String(process.pid)||process.env.LISTEN_FDS!=='1')
    throw Error('Start through the dedicated systemd Unix socket');
  const server=modelBridge(process.env);
  server.listen({fd:3});
  process.once('SIGTERM',()=>server.close());
}
