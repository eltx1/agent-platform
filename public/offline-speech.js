// The only network assets are the worker, its runtime and the model. The
// transferred audio buffer belongs to a single, disposable worker.
export const speechDownloadMB=65;
export const speechEnhancedMB=195;
const rate=16000;
let busy=false;

export function speechSupported(){
  return typeof Worker==='function' && typeof WebAssembly==='object' &&
    typeof OfflineAudioContext==='function' && typeof AudioBuffer==='function';
}
function check(signal){
  if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
}

// A stereo recording may change phase at an edit. Decide on each 20 ms
// of source PCM, before applying gain. If the two tracks would cancel, use
// one consistent side across consecutive frames. A 2 ms ramp avoids clicks
// when switching to or from the ordinary mix.
export function mixSpeechChannels(left,right){
  const frame=rate/50,ramp=rate/500;
  let previous;
  for(let start=0;start<left.length;start+=frame){
    const end=Math.min(start+frame,left.length);
    let a=0,b=0,mix=0;
    for(let i=start;i<end;i++){
      a+=left[i]**2;b+=right[i]**2;mix+=(left[i]+right[i])**2;
    }
    let target=.5;
    if(mix<.2*(a+b)){
      target=previous===0||previous===1?previous:a>=b?1:0;
    }
    previous??=target;
    for(let i=start;i<end;i++){
      const weight=previous+(target-previous)*Math.min(1,(i-start+1)/ramp);
      left[i]=left[i]*weight+right[i]*(1-weight);
    }
    previous=target;
  }
}

async function pcm(input,signal){
  if(input instanceof Blob){
    // Only short microphone recordings use this path. Video is decoded in
    // bounded excerpts upstream and never read as an unbounded Blob here.
    if(!input.size||input.size>8*1024*1024)throw Error('limit');
    const bytes=await input.arrayBuffer();
    check(signal);
    try{input=await new OfflineAudioContext(1,1,rate).decodeAudioData(bytes)}
    catch{throw Error('audio')}
  }
  check(signal);
  if(!(input instanceof AudioBuffer)||input.duration<.2)throw Error('audio');
  if(input.duration>120.001||input.numberOfChannels>8)throw Error('limit');
  const count=Math.min(120*rate,Math.round(input.duration*rate));
  if(input.sampleRate!==rate||input.numberOfChannels>1){
    // Downsample with the browser's band-limited resampler. Recover stereo
    // sources with opposite polarity instead of erasing the dialogue.
    const channels=Math.min(input.numberOfChannels,2);
    const context=new OfflineAudioContext(channels,count,rate);
    const src=context.createBufferSource();
    src.buffer=input;src.connect(context.destination);src.start();
    try{input=await context.startRendering()}catch{throw Error('audio')}
    finally{src.disconnect()}
  }
  check(signal);
  const data=input.getChannelData(0).slice(0,count);
  if(input.numberOfChannels===2)mixSpeechChannels(data,input.getChannelData(1));
  let peak=0,power=0;
  for(const sample of data){peak=Math.max(peak,Math.abs(sample));power+=sample*sample}
  if(!Number.isFinite(power))throw Error('audio');
  if(peak<.001||power/data.length<1e-8)throw Error('no-speech');
  const gain=Math.min(8,.9/peak);
  if(gain>1)for(let i=0;i<data.length;i++)data[i]*=gain;
  return data;
}

function cleanResult(data,duration){
  const text=typeof data.text==='string'?data.text.trim():'';
  if(!text)throw Error('no-speech');
  if(text.length>24000)throw Error('engine');
  const segments=[];
  for(const part of Array.isArray(data.segments)?data.segments.slice(0,600):[]){
    if(!Number.isFinite(part?.start)||!Number.isFinite(part.end)||typeof part.text!=='string')continue;
    const start=Math.max(0,part.start),end=Math.min(duration,part.end);
    if(end>start&&part.text.trim())segments.push({start,end,text:part.text.trim().slice(0,4000)});
  }
  const gaps=(Array.isArray(data.gaps)?data.gaps:[]).filter(g=>Number.isFinite(g?.start)&&
    Number.isFinite(g.end)&&g.start>=0&&g.start<g.end&&g.end<=duration).slice(0,24);
  return gaps.length?{text,segments,gaps}:{text,segments};
}

export async function recognizeSpeech(input,locale,signal,onProgress=()=>{},options={}){
  check(signal);
  const start=()=>recognize(input,locale,signal,onProgress,options);
  // Avoid loading another full WASM model in a second tab on the same device.
  const locks=globalThis.navigator?.locks;
  if(!locks?.request)return start();
  return locks.request('lord-speech-model',{ifAvailable:true},lock=>{
    if(!lock)throw Error('busy');
    return start();
  });
}

async function recognize(input,locale,signal,onProgress,{quality='base'}){
  check(signal);
  if(!speechSupported())throw Error('unsupported');
  if(busy)throw Error('busy');
  busy=true;
  let worker,timeout,abort;
  try{
    const samples=await pcm(input,signal);
    const duration=samples.length/rate;
    check(signal);
    const language=String(locale).toLowerCase().split(/[-_]/)[0];
    if(!/^[a-z]{2,3}$/.test(language))throw Error('unsupported');
    try{worker=new Worker(new URL('./transcription-worker.js',import.meta.url),{type:'module'})}
    catch{throw Error('unsupported')}
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(new DOMException('Cancelled','AbortError'));
      signal?.addEventListener('abort',abort,{once:true});
      worker.onerror=worker.onmessageerror=()=>reject(Error('engine'));
      timeout=setTimeout(()=>reject(Error('timeout')),quality==='small'?600000:300000);
      worker.onmessage=({data})=>{
        try{
          check(signal);
          if(data?.type==='progress'){
            const phase=data.phase==='loading'?'loading':'recognizing';
            const percent=Number.isFinite(data.percent)?Math.min(100,Math.max(0,data.percent)):undefined;
            onProgress({phase,percent});
          }else if(data?.type==='result')resolve(cleanResult(data,duration));
          else reject(Error(['unsupported','download','no-speech','limit'].includes(data?.error)?data.error:'engine'));
        }catch(e){reject(e)}
      };
      worker.postMessage({language,samples,quality:quality==='small'?'small':'base'},[samples.buffer]);
    });
  }finally{
    clearTimeout(timeout);
    if(abort)signal?.removeEventListener('abort',abort);
    worker?.terminate();
    busy=false;
  }
}
