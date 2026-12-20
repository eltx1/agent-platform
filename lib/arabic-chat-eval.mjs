// Operator only. In the web runtime, using its existing scoped gateway key:
// node --input-type=module - compare < lib/arabic-chat-eval.mjs
// Replace compare with one route label for three requests instead of twelve.
// These are requested targets. A gateway alias alone cannot prove which backend ran.
const routes={
  flash:'agy/gemini-3-flash',
  luna:'openai/gpt-6-luna',
  helium:'agy/gemini-helium-tiered-high',
  lightning:'nvidia/nvidia/nemotron-3.5-lightning-30b-a3b'
};
const user=content=>({role:'user',content});
const cases=[
  ['cart','149',[user('اشتريت ٣ كراسات، الواحدة بـ٤٧ جنيه. اتخصم ١١ جنيه مرة واحدة من الطلب، والشحن ١٩ جنيه. هدفع كام؟ رد بالرقم بس.')]],
  ['update','185',[
    user('عايز أطلب ٣ كتب، الكتاب بـ٨٠ جنيه والشحن ٢٥ جنيه للطلب كله.'),
    {role:'assistant',content:'تمام، الشحن بيتحسب مرة واحدة.'},
    user('خلّيهم كتابين بس. هدفع كام بالشحن؟ رد بالرقم بس.')
  ]],
  ['order','كريم',[user('كريم وصل قبل عمر، وليلى وصلت بعد عمر، ونور وصلت قبل كريم. مين من الأربعة وصل تاني؟ رد بالاسم بس.')]]
];

async function check(url,key,model,messages,expected,send){
  const signal=AbortSignal.timeout(20000);
  try{
    const res=await send(url,{
      method:'POST',redirect:'error',signal,
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({model,stream:false,max_tokens:640,messages})
    });
    if(!res.ok){
      await res.body?.cancel();
      return 'http'+res.status;
    }
    const data=await res.json();
    const choice=data?.choices?.[0],message=choice?.message;
    if(data?.choices?.length!==1||choice.finish_reason!=='stop'||
       typeof message?.content!=='string'||message.tool_calls?.length||message.function_call)return 'incomplete';
    const answer=message.content.trim().replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632));
    return answer===expected?'pass':'fail';
  }catch{
    return signal.aborted?'timeout':'error';
  }
}

export async function evaluate(target,env,send=fetch,print=console.log){
  const {CHAT_GATEWAY_URL:url,CHAT_GATEWAY_KEY:key}=env;
  if(!['http://127.0.0.1:24128/v1/chat/completions','http://127.0.0.1:24128/api/v1/chat/completions'].includes(url)||
     !key||!(target==='compare'||Object.hasOwn(routes,target)))throw Error('Invalid probe configuration');
  // Sequential calls avoid making the probes compete with one another.
  let allPassed=true;
  for(const name of target==='compare'?Object.keys(routes):[target]){
    let count=0;
    const line=[name];
    for(const [id,expected,messages] of cases){
      const start=performance.now();
      const verdict=await check(url,key,routes[name],messages,expected,send);
      line.push(id+'='+verdict+'/'+Math.round(performance.now()-start)+'ms');
      if(verdict==='pass')count++;
    }
    print([...line,count+'/'+cases.length].join(' '));
    if(count!==cases.length)allPassed=false;
  }
  return allPassed;
}

if(process.argv[1]==='-'){
  try{
    if(process.argv.length!==3)throw Error();
    if(!await evaluate(process.argv[2],process.env))process.exitCode=1;
  }catch{
    console.error('Arabic chat evaluation unavailable');
    process.exitCode=2;
  }
}
