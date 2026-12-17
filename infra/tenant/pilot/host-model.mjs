// Only the fixed operator-owned local model service can be called here.
// No caller credentials, endpoint, account, provider selection or cookies pass through.
import {createHmac,randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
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
async function consult(data,key,signal){
  const body=JSON.stringify({...data,nonce:randomUUID(),at:Date.now()});
  const signature=createHmac('sha256',key).update('lord-ai-relay/1\n'+body).digest('hex');
  const res=await fetch('http://127.0.0.1:24417/_local/agent-policy',{method:'POST',redirect:'error',
    headers:{'x-lord-signature':signature},body,signal});
  if(!res.ok)throw Error('No matching policy');
  return res.json();
}
// Validate a single structured response before forwarding any executable fragment.
// Reconstruct the stream from approved fields to prevent parser disagreement.
async function protectedTurn({owner,key,body,signal,transport,url,res,policy}){
  if(!/^[a-f0-9]{64}$/.test(owner))throw Error('Missing owner');
  const query=data=>policy({...data,owner},key,signal);
  const selected=await query({action:'select'}),request=JSON.parse(body.payload);
  if(!selected.probe){
    if(!selected.route||!selected.call)throw Error('Policy unavailable');
    request.model=selected.route;
    request.max_tokens=selected.limit;
  }
  request.stream=false;
  if(request.tools){
    request.tools=request.tools.filter(x=>x.type==='function'&&x.function?.name==='browser');
    if(!request.tools.length){delete request.tools;delete request.tool_choice}
  }
  const upstream=await transport(url,{method:'POST',redirect:'error',signal,
    headers:{Authorization:'Bearer '+key,'Content-Type':json},body:JSON.stringify(request)});
  if(!upstream.ok||upstream.headers.get('content-type')?.split(';')[0]!==json){
    await upstream.body?.cancel();throw Error('Upstream unavailable');
  }
  let size=0;const chunks=[];
  for await(const bytes of upstream.body){if((size+=bytes.length)>2097152)throw Error('Too large');chunks.push(bytes)}
  const raw=JSON.parse(Buffer.concat(chunks).toString()),choice=raw.choices?.[0],reply=choice?.message;
  if(!reply||reply.function_call||raw.error)throw Error('Unexpected response');
  const message={role:'assistant',content:typeof reply.content==='string'?reply.content:null};
  let detail='';
  if(reply.tool_calls?.length){
    if(selected.probe||!Array.isArray(reply.tool_calls)||reply.tool_calls.length>4)throw Error('Invalid tool request');
    const changes=[];
    message.tool_calls=reply.tool_calls.map(tool=>{
      if(tool.type!=='function'||tool.function?.name!=='browser'||typeof tool.id!=='string'||!/^[a-zA-Z0-9._:-]{1,160}$/.test(tool.id))throw Error('Unknown tool');
      const args=JSON.parse(tool.function.arguments),value=JSON.stringify(args);
      if(typeof args?.action!=='string'||/password|passwd|authorization|secret|access[_-]?token|one.time.code|كلمة (?:السر|المرور)/iu.test(value))throw Error('Private handoff required');
      if(!['status','tabs','snapshot','screenshot'].includes(args.action))changes.push(args);
      return {id:tool.id,type:'function',function:{name:'browser',arguments:value}};
    });
    if(changes.length)detail=JSON.stringify(changes,null,2);
  }
  if(!selected.probe){
    const receipt={action:'result',call:selected.call,detail,
      usage:{prompt_tokens:raw.usage?.prompt_tokens,completion_tokens:raw.usage?.completion_tokens}};
    let result=await query(receipt);
    if(result.ticket){
      const until=Date.now()+45000,ticket=result.ticket;
      do{
        await wait(1100,undefined,{signal});
        result=await query({action:'decision',ticket,call:selected.call});
      }while(result.waiting&&Date.now()<until);
    }
    if(!result.allow)throw Error('Action not approved');
  }
  const base={model:'lord-pilot',id:'chatcmpl-'+randomUUID(),created:Math.floor(Date.now()/1000)};
  const finish_reason=message.tool_calls?'tool_calls':choice.finish_reason==='length'?'length':'stop';
  res.writeHead(200,{'Cache-Control':'no-store','Content-Type':body.stream?sse:json});
  if(!body.stream)return res.end(JSON.stringify({...base,object:'chat.completion',choices:[{index:0,message,finish_reason}]}));
  if(message.tool_calls)message.tool_calls.forEach((tool,index)=>tool.index=index);
  const frame=(delta,reason)=>'data: '+JSON.stringify({...base,object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason:reason}]})+'\n\n';
  res.end(frame(message,null)+frame({},finish_reason)+'data: [DONE]\n\n');
}
export function modelBridge(settings,transport=fetch,{policy=consult,parallelism=availableParallelism(),now=()=>performance.now()}={}){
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
      const owner=req.headers['x-lord-owner'];
      if(owner!==undefined)return await protectedTurn({owner,key,body,signal:ac.signal,transport,url,res,policy});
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
