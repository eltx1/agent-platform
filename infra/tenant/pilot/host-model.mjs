// Only the fixed operator-owned local model service can be called here.
// No caller credentials, endpoint, account, provider selection or cookies pass through.
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';

const routes=['http://127.0.0.1:24128/v1/chat/completions','http://127.0.0.1:24128/api/v1/chat/completions'];
const json='application/json',sse='text/event-stream';
export function modelSettings(env){
  const {CHAT_GATEWAY_URL:url,CHAT_GATEWAY_KEY:key,CHAT_MODEL:model}=env;
  if(!routes.includes(url)||!key?.trim()||!model?.trim()||/[\r\n]/.test(key+model))
    throw Error('Expected a reviewed local OmniRoute model and credential');
  return {url,key,model};
}
export function modelBridge(settings,transport=fetch){
  const {url,key,model}=modelSettings(settings);
  let active=false;
  const recent=[];
  const server=createServer({maxHeaderSize:8192},async(req,res)=>{
    const fail=status=>res.headersSent?res.destroy():res.writeHead(status,{'Cache-Control':'no-store'}).end();
    if(req.method!=='POST'||req.url!=='/v1/chat/completions'||req.headers.origin||req.headers.authorization||
       req.headers['content-type']?.split(';')[0]!==json)return fail(403);
    while(recent.length&&recent[0]<Date.now()-60000)recent.shift();
    if(active||recent.length>=24)return fail(429);
    active=true;
    const ac=new AbortController();
    res.once('close',()=>ac.abort());
    const timer=setTimeout(()=>ac.abort(),91000);
    try{
      const chunks=[];let size=0;
      for await(const c of req){if((size+=c.length)>524288)return fail(413);chunks.push(c)}
      let task;
      try{task=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return fail(400)}
      if(task?.model!=='lord-pilot'||!Array.isArray(task.messages)||!task.messages.length||
         ![true,false,undefined].includes(task.stream))return fail(400);
      const body={model,messages:task.messages,max_tokens:4096,stream:task.stream===true};
      for(const attr of ['tools','tool_choice','temperature','parallel_tool_calls','top_p','stop'])
        if(Object.hasOwn(task,attr))body[attr]=task[attr];
      recent.push(Date.now());
      const upstream=await transport(url,{method:'POST',redirect:'error',signal:ac.signal,
        headers:{Authorization:'Bearer '+key,'Content-Type':json},body:JSON.stringify(body)});
      const type=upstream.headers.get('content-type')?.split(';')[0];
      if(upstream.status!==200||!upstream.body||type!==(body.stream?sse:json)){
        await upstream.body?.cancel();
        return fail(502);
      }
      res.writeHead(200,{'Cache-Control':'no-store','Content-Type':type});
      let received=0;
      for await(const data of upstream.body){
        if((received+=data.length)>2097152)return fail(502);
        if(!res.write(data))await new Promise((resolve,reject)=>{
          const close=()=>{res.off('drain',drain);reject(Error('closed'))};
          const drain=()=>{res.off('close',close);resolve()};
          res.once('close',close).once('drain',drain);
        });
      }
      res.end();
    }catch{fail(502)}
    finally{clearTimeout(timer);ac.abort();active=false}
  });
  server.requestTimeout=20000;
  server.headersTimeout=10000;
  server.maxConnections=8;
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.env.LISTEN_PID!==String(process.pid)||process.env.LISTEN_FDS!=='1')
    throw Error('Start through the dedicated systemd Unix socket');
  const server=modelBridge(process.env);
  server.listen({fd:3});
  process.once('SIGTERM',()=>server.close());
}
