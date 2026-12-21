// Optional, query-only transport. No general purpose MCP client, user tokens,
// agent context, redirects, or reuse of sessions between searches.
import {randomUUID} from 'node:crypto';
const endpoint='https://mcp.parallel.ai/mcp';
const invalid=()=>{throw Error('Search provider unavailable')};
function match(data,id){
  const messages=JSON.parse(data);
  const reply=(Array.isArray(messages)?messages:[messages]).find(m=>m?.jsonrpc==='2.0'&&m.id===id);
  if(reply&&(reply.error||!reply.result))invalid();
  return reply?.result;
}
async function read(response,id){
  const sse=response.headers.get('content-type')?.split(';')[0].trim()==='text/event-stream';
  const decoder=new TextDecoder();
  let size=0,buffer='';
  function event(frame){
    const data=frame.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5).trimStart()).join('\n');
    if(data&&data!=='[DONE]')return match(data,id);
  }
  // Return when our RPC completes, even when the server keeps SSE open.
  for await(const chunk of response.body){
    if((size+=chunk.length)>512*1024)invalid();
    buffer+=decoder.decode(chunk,{stream:true});
    if(!sse)continue;
    const frames=buffer.split(/\r?\n\r?\n/);
    buffer=frames.pop();
    for(const frame of frames){
      const data=event(frame);
      if(data)return data;
    }
  }
  buffer+=decoder.decode();
  return (sse?event(buffer):match(buffer,id))||invalid();
}
function extract(result){
  if(result.isError)invalid();
  const decode=text=>{try{return JSON.parse(text)}catch{return null}};
  const payload=result.structuredContent??result.content?.filter(x=>x.type==='text').map(x=>decode(x.text)).find(x=>Array.isArray(x?.results));
  if(!Array.isArray(payload?.results))invalid();
  return payload.results.slice(0,20).map(r=>({
    title:r?.title,url:r?.url,date:r?.publish_date,
    text:Array.isArray(r?.excerpts)?r.excerpts.filter(x=>typeof x==='string').join(' '):r?.snippet||r?.description
  }));
}
export async function parallelSearch(query,transport,allowed,angles=[]){
  const signal=AbortSignal.timeout(18000);
  const headers={'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
  async function request(method,params,id){
    if(!allowed())invalid();
    const response=await transport(endpoint,{method:'POST',redirect:'error',signal,headers:{...headers},
      body:JSON.stringify({jsonrpc:'2.0',method,params,id})});
    if(!response.ok||!id){
      await response.body?.cancel();
      if(!response.ok)invalid();
      return;
    }
    const result=await read(response,id);
    if(method==='initialize'){
      const sid=response.headers.get('mcp-session-id');
      if(sid!==null){
        if(!/^[\x21-\x7e]{1,256}$/.test(sid))invalid();
        headers['MCP-Session-Id']=sid;
      }
      if(!['2025-03-26','2025-06-18','2025-11-25'].includes(result.protocolVersion))invalid();
      headers['MCP-Protocol-Version']=result.protocolVersion;
    }
    return result;
  }
  await request('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'lord-ai',version:'1.0.0'}},randomUUID());
  await request('notifications/initialized');
  // Keep the objective intact, and batch at most two distinct reviewed
  // variations. Never send provider session state, documents or prompt data.
  const variants=[...new Set([query,...angles])].slice(0,3);
  return extract(await request('tools/call',{name:'web_search',arguments:{objective:query,search_queries:variants}},randomUUID()));
}
