// Personal memory is private reference data. Automatic chat recall is
// entirely local, synchronous and limited to explicitly enabled cards.
import {request} from 'node:http';
import {lstatSync} from 'node:fs';
import {memoryQuery,rankSources,recallQuery,cardNeighbors} from './memory-rank.mjs';

const sensitive=/[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufffd]|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:Bearer\s+\S{12,}|(?:password|api[_-]?key|secret|access[_-]?token)\s*[:=]\s*\S+|sk-(?:proj-)?[\w-]{16,})/iu;
export const safeMemory=text=>!sensitive.test(text);
const eligible=row=>row.enabled&&safeMemory(row.body)&&safeMemory(row.name);
const documents=rows=>rows.map(({body,...x})=>({source:{...x,at:x.updated},parts:[['name',x.name],['body',body]]}));
const fail=(status,code)=>{throw Object.assign(Error(code),{status,code})};

export function chatMemory(prompt,rows){
  const allowed=rows.filter(eligible);
  if(!allowed.length)return {items:[],payload:''};
  const query=recallQuery(prompt);
  const matches=memoryQuery(query)?rankSources(query,'hybrid',documents(allowed)):[];
  const reasons=new Map(matches.filter(m=>m.match==='literal'||m.match==='concept').map(m=>[m.id,m.match]));
  // Contextual neighbors are search suggestions. Never send them implicitly.
  for(const row of allowed)if(['style','preference'].includes(row.category)&&!reasons.has(row.id))reasons.set(row.id,'general');
  const items=[],notes=[];
  for(const [id,match] of reasons){
    const {body,...item}=allowed.find(r=>r.id===id);
    if(notes.includes(body)||Buffer.byteLength(JSON.stringify([...notes,body]))>1200)continue;
    notes.push(body);
    items.push({...item,match,excerpt:body});
    if(items.length===4)break;
  }
  return {items,payload:notes.length?JSON.stringify(notes):''};
}

// The opt-in OpenClaw-compatible local embedding service has no network
// listener. Keep the endpoint, model and socket path out of HTTP input.
const socketPath='/run/lord-memory/embeddings.sock',model='embeddinggemma-300m-qat-q8_0';
function available(){
  try{
    const dir=lstatSync('/run/lord-memory'),socket=lstatSync(socketPath);
    return dir.isDirectory()&&!(dir.mode&0o027)&&socket.isSocket()&&socket.uid===dir.uid;
  }catch{return false}
}
function vectors(connect,input,signal){
  return new Promise((resolve,reject)=>{
    const req=connect({socketPath,path:'/v1/embeddings',method:'POST',agent:false,signal,
      headers:{'content-type':'application/json'}},async res=>{
      try{
        if(res.statusCode!==200||!/^application\/json(?:;|$)/i.test(res.headers['content-type']))throw Error();
        let bytes=0;const chunks=[];
        for await(const chunk of res){
          if((bytes+=chunk.length)>512000)throw Error();
          chunks.push(chunk);
        }
        const payload=JSON.parse(Buffer.concat(chunks));
        if(!Array.isArray(payload.data)||payload.data.length!==input.length||payload.model!==model)throw Error();
        const batch=[];
        for(const {index,embedding:v} of payload.data){
          if(!Number.isInteger(index)||index<0||index>=input.length||batch[index]||!Array.isArray(v)||
            v.length!==768||!v.every(Number.isFinite))throw Error();
          const norm=Math.hypot(...v);
          if(!Number.isFinite(norm)||!norm)throw Error();
          batch[index]=v.map(x=>x/norm);
        }
        resolve(batch);
      }catch{res.destroy();reject(Error('memory_unavailable'))}
    });
    req.once('error',reject);
    req.end(JSON.stringify({input,model,encoding_format:'float'}));
  });
}
async function dense(connect,rows,query,current){
  const active=rows.filter(eligible),signal=AbortSignal.timeout(10000);
  // Same asymmetric retrieval prefixes as OpenClaw's EmbeddingGemma adapter.
  const input=['task: search result | query: '+query,
    ...active.map(r=>'title: none | text: '+r.name+'\n'+r.body)];
  const scores=new Map();
  let q;
  for(let i=0;i<input.length;i+=4){
    if(!current())throw Error();
    const batch=await vectors(connect,input.slice(i,i+4),signal);
    for(const [j,v] of batch.entries()){
      if(!q){q=v;continue}
      if(v.length!==q.length)throw Error();
      const score=v.reduce((sum,x,k)=>sum+x*q[k],0);
      if(score>=0.70)scores.set(active[i+j-1].id,score);
    }
  }
  // Strong and nearby results only, never a forced top hit for an unrelated question.
  const floor=Math.max(0.70,Math.max(...scores.values())-0.055);
  return new Map([...scores].filter(([,score])=>score>=floor));
}
function rank(query,rows,scores){
  const direct=rankSources(query,'hybrid',documents(rows));
  const seen=new Set(direct.filter(x=>x.match!=='context').map(x=>x.id));
  const related=cardNeighbors(query,rows),extra=[];
  const context=new Set(direct.filter(x=>x.match==='context').map(x=>x.id));
  rows.forEach(({body,...x},i)=>{
    if(seen.has(x.id))return;
    const score=scores?.get(x.id);
    if(score||related.has(i)||context.has(x.id))extra.push({item:{...x,match:score?'vector':'context',excerpt:body},
      priority:score?1+score:related.get(i)||0});
  });
  extra.sort((a,b)=>b.priority-a.priority);
  return [...direct.filter(x=>seen.has(x.id)),...extra.slice(0,8).map(x=>x.item)];
}
export function personalMemory(db,canUse,{ready=available,connect=request}={}){
  const busy=new Set();
  const sql="SELECT id,category,name,body,enabled,revision,updated FROM personal_items WHERE owner=? AND kind='memory'";
  const order=' ORDER BY updated DESC,id LIMIT 60';
  const read=db.prepare(sql+order),active=db.prepare(sql+' AND enabled=1'+order);
  const chat=(owner,prompt)=>canUse(owner,'memory')?chatMemory(prompt,active.all(owner)).payload:'';
  function search(owner,data,valid=()=>true){
    if(!valid()||!canUse(owner,'memory'))fail(403,'forbidden');
    if(!memoryQuery(data.query))fail(400,'invalid');
    if(data.action==='preview'){
      const {items,payload}=chatMemory(data.query,active.all(owner));
      return {items,bytes:Buffer.byteLength(payload)};
    }
    const rows=read.all(owner);
    if(!rows.some(eligible)||!safeMemory(data.query)||!ready())return {items:rank(data.query,rows),method:'local'};
    if(busy.has(owner)||busy.size>=2)return {items:rank(data.query,rows),method:'fallback'};
    const unchanged=()=>{
      if(!valid()||!canUse(owner,'memory'))return false;
      const latest=read.all(owner);
      return rows.length===latest.length&&rows.every((x,i)=>latest[i].id===x.id&&latest[i].revision===x.revision);
    };
    busy.add(owner);
    return dense(connect,rows,data.query,unchanged).catch(()=>null).then(scores=>{
      if(!unchanged())fail(409,'stale');
      return {items:rank(data.query,rows,scores),method:scores?'hybrid':'fallback'};
    }).finally(()=>busy.delete(owner));
  }
  return {chat,search};
}
