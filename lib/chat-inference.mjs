// The configured gateway is dispatched once per admitted turn. Stream mode is opt-in;
// some OpenAI-compatible proxies only support their existing JSON response.
const MAX_ANSWER_CHARS=64000;
const MAX_WIRE_BYTES=2*1024*1024;
const REJECTED=new Set([400,401,403,404,413,422,429]);

export function chatNumber(raw,fallback,min,max){
  if(raw===undefined||raw==='')return fallback;
  const n=Number(raw);
  return Number.isSafeInteger(n)&&n>=min&&n<=max?n:fallback;
}
export function rejectedChat(response){
  return !response.ok&&REJECTED.has(response.status);
}
function addAnswer(result,chunk,onDelta){
  if(typeof chunk!=='string'||!chunk)return;
  if(result.answer.length+chunk.length>MAX_ANSWER_CHARS)throw Error('response');
  result.answer+=chunk;
  onDelta(chunk);
}
function consumeFrame(frame,result,onDelta){
  const raw=frame.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5).replace(/^ /,'')).join('\n');
  if(!raw)return false;
  if(raw==='[DONE]')return true;
  const body=JSON.parse(raw);
  if(body.error)throw Error('response');
  if(body.usage)result.usage=body.usage;
  const choice=body.choices?.[0];
  if(!choice)return false; // Valid usage-only or keepalive event.
  addAnswer(result,choice.delta?.content,onDelta);
  if(typeof choice.finish_reason==='string')result.reason=choice.finish_reason;
  return false;
}
export async function readChatAnswer(response,onDelta=()=>{}){
  if(!response.body)throw Error('response');
  const stream=/^text\/event-stream\b/i.test(response.headers.get('content-type')||'');
  const reader=response.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const result={answer:'',reason:null};
  let buffer='',bytes=0,doneMarker=false;
  try {
    while(!doneMarker){
      const {value,done}=await reader.read();
      if(done){buffer+=decoder.decode();break;}
      bytes+=value.byteLength;
      if(bytes>MAX_WIRE_BYTES)throw Error('response');
      buffer+=decoder.decode(value,{stream:true});
      if(stream)while(true){
        const boundary=/\r?\n\r?\n/.exec(buffer);
        if(!boundary)break;
        const frame=buffer.slice(0,boundary.index);
        buffer=buffer.slice(boundary.index+boundary[0].length);
        if(consumeFrame(frame,result,onDelta)){doneMarker=true;break;}
      }
    }
    if(stream){
      if(!doneMarker&&buffer.trim())doneMarker=consumeFrame(buffer,result,onDelta);
      if(!doneMarker&&!result.reason)throw Error('response');
    }else{
      const body=JSON.parse(buffer);
      if(body.error)throw Error('response');
      if(body.usage)result.usage=body.usage;
  const choice=body.choices?.[0];
      addAnswer(result,choice?.message?.content,onDelta);
      result.reason=choice?.finish_reason;
    }
    if(!result.answer.trim())throw Error('response');
    return {...(result.usage?{usage:result.usage}:{}),answer:result.answer,truncated:result.reason==='length'||result.reason==='max_tokens'};
  }finally{
    reader.cancel().catch(()=>{});
  }
}

// Standard conversation and attachment analysis have different output needs.
// Named tier overrides never bypass the global budget cap.
export function chatOutputBudget(env,plan,hasAttachment,policy){
  const ceiling=chatNumber(env.CHAT_MAX_OUTPUT_TOKENS,4096,768,32768);
  if(policy)return Math.min(ceiling,hasAttachment?policy.attachmentReply:policy.reply);
  const base=Math.min(4096,ceiling);
  const tierCap=plan==='Plus'
    ? chatNumber(env.CHAT_PLUS_OUTPUT_TOKENS,ceiling,768,32768)
    : plan==='Business'
      ? chatNumber(env.CHAT_BUSINESS_OUTPUT_TOKENS,ceiling,768,32768)
    : plan==='Studio'
      ? chatNumber(env.CHAT_STUDIO_OUTPUT_TOKENS,ceiling,768,32768)
      : chatNumber(env.CHAT_STARTER_OUTPUT_TOKENS,base,768,32768);
  const need=hasAttachment?ceiling:base;
  return Math.min(need,tierCap,ceiling);
}

// Existing native conversations own their history. For an imported thread,
// keep complete adjacent turns in order and count UTF-8, including Arabic.
// Never truncate the new message to make room for older attachments.
export function chatHistory({chatTurns,chatContextBytes},message,read,pair){
  let room=chatContextBytes-Buffer.byteLength(message);
  if(!chatTurns||room<=0)return [];
  const history=[];
  for(const item of read(chatTurns).slice(-chatTurns).reverse()){
    if(item.mode!=='reply')continue;
    const [question,answer]=pair(item);
    room-=Buffer.byteLength(question)+Buffer.byteLength(answer);
    if(room<0)break;
    history.unshift({role:'user',content:question},{role:'assistant',content:answer});
    if(!room)break;
  }
  return history;
}
