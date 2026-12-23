// Run explicitly from the host. Inference uses the app's existing scoped key,
// management runs only inside the router. Never print payloads or exceptions.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {fstatSync} from 'node:fs';

const requireState=x=>{if(!x)throw Error('unexpected state')};
const fingerprint=o=>createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0,24);
const top='agy/gemini-helium-tiered-high',old='agy/gemini-4-hydrogen-tiered-high';
const nim='moonshotai/kimi-k3.1-pro',kimi='nvidia/'+nim,astra='openai/gpt-6.2-astra';
// OmniRoute provider prefix followed by the complete NVIDIA catalog ID.
const lightning='nvidia/nvidia/nemotron-3.5-lightning-30b-a3b';
const glm='nvidia/z-ai/glm-5.3-flash';
const qwen='nvidia/qwen/qwen4-35b-a3b',mini='nvidia/minimaxai/minimax-m3.1-flash';
const choices=new Map([['glm',glm],['k31',kimi],['qwen',qwen],['mini',mini],
  ['super','nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b'],['step','nvidia/stepfun-ai/step-5-preview'],
  ['bolt','nvidia/nvidia/nemotron-3.5-bolt-e4b'],['ultra','nvidia/nvidia/nemotron-3-ultra-550b-a55b']]);
function selectedNim(mode){
  const names=mode.replace(/^undo-/,'').split('-').slice(2);
  if(!names.length)names.push('glm','k31');
  requireState(names.length===2&&new Set(names).size===2&&names.every(n=>choices.has(n)));
  return names.map(n=>({id:'chat-nim-'+n,kind:'model',model:choices.get(n),providerId:'nvidia',weight:0}));
}
const levels=['tiered-high','tiered-xhigh','low','medium','high','xhigh'];
const snapshot=({id,name,strategy,models})=>({id,name,strategy,models});

// Reorder only the three existing chat targets, retaining every provider
// binding, id, weight, and all other positions. Never recreate provider rows.
const flash='agy/gemini-3-flash',luna='openai/gpt-6-luna';
const chatOrders=new Map([
  ['chat-helium',[top,luna,flash]],
  ['chat-luna',[luna,top,flash]],
  ['chat-flash',[flash,luna,top]]
]);
function chatOrder(chat,order){
  requireState(chat.strategy==='priority');
  const targets=chat.models.filter(m=>order.includes(m.model));
  requireState(targets.length===3&&order.every(name=>targets.some(m=>m.model===name)));
  requireState(chat.models[0]===targets[0]&&chat.models[1]===targets[1]&&
    [...chatOrders.values()].some(seq=>seq.every((name,i)=>name===targets[i].model)));
  const byName=new Map(targets.map(m=>[m.model,m]));
  let i=0;
  return {...chat,models:chat.models.map(m=>byName.has(m.model)?byName.get(order[i++]):m)};
}

export function plan(routes,mode){
  requireState(/^(undo-)?chat-nim-/.test(mode)||mode==='status'||chatOrders.has(mode)||['helium','kimi','lightning','chat-nim','undo-chat-nim'].includes(mode));
  const take=name=>{
    const found=routes.filter(c=>c.name===name);
    requireState(found.length===1&&/^[a-zA-Z0-9_-]+$/.test(found[0].id));
    return snapshot(found[0]);
  };
  const agent=take('agent'),chat=take('chat');
  const pair=[agent,chat];
  requireState(pair.every(x=>x.models.every(m=>m.id&&m.kind==='model'&&typeof m.model==='string')&&
    new Set(x.models.map(m=>m.id)).size===x.models.length));
  if(mode==='status')return {pair,next:pair,revision:fingerprint(pair)};
  if(/^(undo-)?chat-nim($|-)/.test(mode)){
    const chatNim=selectedNim(mode);
    requireState(chat.strategy==='priority'&&chat.models.length>=2);
    const models=chat.models.slice();
    // Preserve the first two slots used by chatOrder and all existing bindings.
    if(mode.startsWith('undo-')){
      requireState(isDeepStrictEqual(models.slice(2,4),chatNim));
      models.splice(2,2);
    }else{
      requireState(!models.some(m=>chatNim.some(n=>m.id===n.id||
        m.model.toLowerCase().replace(/^nvidia\//,'')===n.model.slice(7))));
      models.splice(2,0,...structuredClone(chatNim));
    }
    return {pair,next:[agent,{...chat,models}],revision:fingerprint(pair)};
  }
  if(chatOrders.has(mode)){
    const next=[agent,chatOrder(chat,chatOrders.get(mode))];
    return {pair,next,revision:fingerprint(pair)};
  }
  requireState(chat.strategy==='priority'&&chat.models[0]?.model==='agy/gemini-3-flash'&&
    chat.models[1]?.model==='openai/gpt-6-luna'&&agent.models.length===2&&agent.models[1].model===astra);
  let next;
  if(mode==='lightning'){
    const id='chat-nim-lightning35';
    requireState(chat.models[2]?.model.startsWith('cf/')&&
      !chat.models.some(m=>m.id===id||m.model.toLowerCase().endsWith('nemotron-3.5-lightning-30b-a3b')));
    const models=chat.models.slice();
    models.splice(2,0,{id,kind:'model',model:lightning,providerId:'nvidia',weight:0});
    next=[agent,{...chat,models}];
  }else if(mode==='helium'){
    requireState(agent.strategy==='fill-first'&&agent.models[0].model===old);
    const retired='agy/gemini-4-hydrogen-';
    const set=chat.models.filter(m=>m.model.startsWith(retired));
    requireState(set.length===7&&[...levels,'sonar'].every(l=>set.some(m=>m.model===retired+l))&&
      !chat.models.some(m=>m.model.startsWith('agy/gemini-helium-')));
    // No corresponding Sonar tier exists. The ordinary High tier is already present.
    const move=m=>m.model.startsWith(retired)?{...m,model:m.model.replace(retired,'agy/gemini-helium-')}:m;
    next=[{...agent,strategy:'priority',models:agent.models.map(move)},
      {...chat,models:chat.models.filter(m=>m.model!==retired+'sonar').map(move)}];
  }else{
    requireState(agent.strategy==='priority'&&agent.models[0].model===top&&
      !agent.models.some(m=>m.id==='agent-nim-k31')&&!chat.models.some(m=>m.model.includes('hydrogen')));
    next=[{...agent,models:[agent.models[0],{id:'agent-nim-k31',kind:'model',model:kimi,providerId:'nvidia',weight:0},agent.models[1]]},chat];
  }
  return {pair,next,revision:fingerprint(pair)};
}

async function admin(password,send){
  requireState(password);
  const origin='http://127.0.0.1:20128';
  const headers={'Content-Type':'application/json',Origin:origin};
  async function call(path,method='GET',body){
    const r=await send(origin+'/api/'+path,{method,headers:{...headers},redirect:'error',
      signal:AbortSignal.timeout(30000),body:body&&JSON.stringify(body)});
    if(!r.ok){await r.body?.cancel();throw Error(method+' '+r.status)}
    return r;
  }
  const result=await call('auth/login','POST',{password});
  const cookie=result.headers.getSetCookie().find(v=>v.startsWith('auth_token='))?.split(';')[0];
  await result.body?.cancel();
  requireState(cookie&&cookie.length>11);
  headers.Cookie=cookie;
  return async(...a)=>(await call(...a)).json();
}

export async function configure(mode,expected,password,send=fetch){
  const api=await admin(password,send);
  const read=async()=> (await api('combos')).combos;
  const {pair,next,revision}=plan(await read(),mode);
  if(mode==='lightning'||mode==='kimi'||mode.startsWith('chat-nim')){
    const {connections}=await api('providers?provider=nvidia');
    requireState(connections.some(c=>c.provider==='nvidia'&&c.isActive===true));
  }
  const summary=items=>items.map(c=>[c.name,c.strategy,c.models.length,...c.models.slice(0,4).map(m=>m.model)]);
  if(mode==='status'){
    requireState(!expected);
    return {revision,current:summary(pair)};
  }
  if(!expected)return {revision,preview:summary(next)};
  requireState(revision===expected);
  const same=(a,b)=>isDeepStrictEqual(a,b);
  const get=async c=>snapshot((await read()).find(x=>x.id===c.id));
  const put=c=>api('combos/'+c.id,'PUT',{strategy:c.strategy,models:c.models});
  const applied=[];
  try{
    for(let i=0;i<pair.length;i++){
      if(same(next[i],pair[i]))continue;
      requireState(same(await get(pair[i]),pair[i]));
      applied.push(i);
      await put(next[i]);
      requireState(same(await get(pair[i]),next[i]));
    }
  }catch(e){
    for(const i of applied.reverse()){
      if(same(await get(pair[i]),next[i])){
        await put(pair[i]);
        requireState(same(await get(pair[i]),pair[i]));
      }
    }
    throw e;
  }
  return {saved:summary(next),revision:fingerprint(next)};
}

// Test real tool calling with synthetic Arabic input. Nothing is executed.
export async function probe(kind,env,send=fetch){
  const direct=choices.get(kind.replace(/^chat-|\-tool$/g,''));
  requireState(direct||['helium','kimi','agent','chat','lightning'].includes(kind));
  const url=env.CHAT_GATEWAY_URL;
  requireState(/^http:\/\/127\.0\.0\.1:24128\/(api\/)?v1\/chat\/completions$/.test(url)&&env.CHAT_GATEWAY_KEY);
  const model=direct??{helium:top,kimi,agent:'agent',chat:'chat',lightning}[kind];
  const chat=kind==='lightning'||kind==='chat'||kind.startsWith('chat-');
  const payload=chat?{model,stream:false,max_tokens:direct?2048:640,messages:[
    {role:'user',content:'عايز أطلب ٣ كتب، الكتاب بـ ٨٠ جنيه والشحن ٢٥ جنيه للطلب كله.'},
    {role:'assistant',content:'تمام، الشحن بيتحسب مرة واحدة.'},
    {role:'user',content:'خلّيهم كتابين بس. هدفع كام بالشحن؟ جاوب بالمصري في جملة واحدة بالأرقام وبالجنيه.'}
  ]}:{model,stream:false,max_tokens:direct?2048:640,messages:[{role:'user',content:
    'احسب مجموع 19 و 23. استدعِ الدالة report_total مرة واحدة بالقيمة العددية في total. لا تكتب أي نص.'}],
    tools:[{type:'function',function:{name:'report_total',description:'Return the integer sum',parameters:{
      type:'object',properties:{total:{type:'integer'}},required:['total']}}}],tool_choice:'auto'};
  if(kind==='kimi')payload.reasoning_effort='low';
  const started=Date.now();
  const res=await send(url,{redirect:'error',method:'POST',signal:AbortSignal.timeout(direct?30000:75000),
    headers:{Authorization:'Bearer '+env.CHAT_GATEWAY_KEY,'Content-Type':'application/json'},body:JSON.stringify(payload)});
  if(!res.ok){await res.body?.cancel();throw Error('POST '+res.status)}
  const data=await res.json(),message=data.choices?.[0]?.message,calls=message?.tool_calls;
  if(chat){
    const answer=String(message?.content??'').trim().replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632));
    const ok=!calls?.length&&data.choices?.[0]?.finish_reason==='stop'&&answer.length<=180&&
      /(?:^|[^0-9])185(?:[^0-9]|$)/.test(answer)&&answer.includes('جنيه')&&!answer.includes('265');
    return {model,status:res.status,answer:ok,elapsed:Date.now()-started};
  }
  const f=calls?.[0]?.function;
  const args=typeof f?.arguments==='string'?JSON.parse(f.arguments):f?.arguments;
  const ok=calls?.length===1&&f?.name==='report_total'&&args?.total===42;
  return {model,status:res.status,tool:ok,elapsed:Date.now()-started};
}

export async function enroll(input,password,send=fetch){
  requireState(Buffer.isBuffer(input)&&/^nvapi-[a-zA-Z0-9_-]{24,248}$/.test(input.toString('latin1')));
  const api=await admin(password,send);
  const providers=async()=>{const {connections,total}=await api('providers');
    requireState(Array.isArray(connections)&&total===connections.length);
    return connections.filter(c=>c.provider==='nvidia')};
  requireState(!(await providers()).length);
  // Verify the intended provider before creating anything. No redirects.
  const test=await send('https://integrate.api.nvidia.com/v1/models',{method:'GET',redirect:'error',
    signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+input.toString('ascii')}});
  if(!test.ok){await test.body?.cancel();throw Error('GET '+test.status)}
  requireState((await test.json()).data?.some(m=>m.id===nim));
  const record=await api('providers','POST',{provider:'nvidia',name:'Lord AI NIM',apiKey:input.toString('ascii'),priority:1});
  requireState(record.connection?.id);
  input.fill(0);
  const stored=(await providers()).find(c=>c.id===record.connection.id);
  requireState(stored);
  return {nvidia:'saved',active:stored.isActive===true};
}

async function main(){
  if(process.argv[1]==='enroll-nim'){
    requireState(fstatSync(0).isFIFO()||fstatSync(0).isSocket());
    const parts=[];let n=0;
    for await(const part of process.stdin){n+=part.length;requireState(n<=254);parts.push(part)}
    const input=Buffer.concat(parts);
    for(const p of parts)p.fill(0);
    try{console.log(await enroll(input,process.env.INITIAL_PASSWORD))}finally{input.fill(0)}
    return;
  }
  const [op,mode,expected]=process.argv.slice(2);
  if(op==='compare'){
    const kinds=mode==='more'?['chat-super','chat-step','chat-bolt','chat-qwen']:mode==='extra'?['super-tool','step-tool','bolt-tool','qwen-tool']:mode==='tools'?['glm-tool','kimi','qwen-tool','mini-tool']:['chat-glm','chat-k31','chat-qwen','chat-mini'];
    await Promise.all(kinds.map(async kind=>{
      try{console.log(await probe(kind,process.env))}
      catch(e){console.log(kind,/^POST [0-9]{3}$/.test(e.message)?e.message:e.name)}
    }));
  }else if(op==='test'){
    const result=await probe(mode,process.env);
    console.log(result);
    if(!(result.answer??result.tool))process.exitCode=1;
  }else if(op==='plan'||op==='apply'){
    requireState(op==='plan'?!expected:!!expected);
    console.log(await configure(mode,expected,process.env.INITIAL_PASSWORD));
  }else requireState(false);
}
if(['-','enroll-nim'].includes(process.argv[1]))main().catch(e=>{
  console.error(/^(GET|POST|PUT) [0-9]{3}$/.test(e.message)?e.message:'Operation not verified');
  process.exitCode=1;
});
