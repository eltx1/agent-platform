// Recovery is read-only. A broken stream does not authorize another inference.
export async function receiveChat({submit,lookup,active,notice=()=>{},pause=ms=>new Promise(r=>setTimeout(r,ms))}){
  const controller=new AbortController();
  const abort=()=>controller.abort();
  let idle,slow,busy=false;
  const tick=()=>{
    clearTimeout(idle);
    idle=setTimeout(abort,32000);
  };
  const hard=setTimeout(abort,290000);
  slow=setTimeout(()=>{if(active())notice('slow')},11000);
  tick();
  try{
    return await submit(controller.signal,tick);
  }catch(error){
    // A busy thread may reject a new id before creating its reservation.
    busy=error.message==='inference_pending';
    // The proxy can close with HTML or a partial NDJSON line after admission.
    if(!controller.signal.aborted&&!(error instanceof TypeError)&&!(error instanceof SyntaxError)&&
       !['network','inference_pending','provider_failed'].includes(error.message))throw error;
  }finally{
    clearTimeout(hard);clearTimeout(idle);clearTimeout(slow);
  }
  if(!active())throw Error('provider_failed');
  notice('checking');
  let pending=false;
  for(const ms of [0,1500,3500,7000,10000]){
    if(ms)await pause(ms);
    if(!active())break;
    let record;
    try{record=await lookup()}catch(e){
      if(['chat_verify','chat_connection','login'].includes(e.message))throw e;
      continue;
    }
    if(!active())break;
    if(record.state==='complete'&&record.thread&&record.id)
      return {type:'done',id:record.id,thread:record.thread};
    if(record.state==='rejected')throw Error('provider_rejected');
    if(record.state==='uncertain')throw Error('inference_uncertain');
    if(record.state==='missing')throw Error(busy?'inference_pending':'chat_missing');
    pending=record.state==='reserved';
    if(!pending)break;
  }
  throw Error(pending?'inference_pending':'provider_failed');
}

// Only flag standalone acknowledgements after the stream has closed. Preserve
// the original text and its receipt, even when this could be an intended quote.
export function possibleStatusOnly(text){
  if(typeof text!=='string'||text.length>96)return false;
  const s=text.trim().replace(/[.…!]+$/u,'').trim().replace(/\s+/gu,' ');
  return /^(?:(?:i['’]m )?(?:checking|verifying|reviewing|calculating|working on)(?: (?:the |your )?(?:calculation|numbers|result|answer|request|it|this|that))?|one moment(?: please)?|just a moment|جار[ٍي]? (?:الحساب|التحقق|المراجعة|حساب النتيجة)|(?:براجع|بحسب|هراجع|هحسب)(?: (?:الحساب|النتيجة|الأرقام|الارقام))?|لحظة من فضلك)$/iu.test(s);
}
