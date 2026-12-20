import {get} from 'node:https';
import {resolve4} from 'node:dns/promises';
import {BlockList} from 'node:net';

const MiB=1024**2;
// Stable codes only. Do not store exception text, signed URLs or response bodies.
const bad=(problem='format')=>{throw Object.assign(Error('Unsupported provider response'),{problem})};
export function mediaProblem(error){
  if(['AbortError','TimeoutError'].includes(error?.name))return 'timeout';
  return ['format','authorization','credit','rate','rejected','provider','download','size','pending','parameter','upstream','login','artifact'].includes(error?.problem)?error.problem:'provider';
}
// Read a bounded error envelope only to classify failures. Never return the
// upstream text, URLs, request parameters or credentials, even to the admin.
async function failureReason(response){
  const reasons={401:'authorization',403:'authorization',402:'credit',429:'rate',400:'rejected',404:'rejected',422:'rejected',408:'timeout',504:'timeout',502:'upstream',503:'upstream'};
  const fallback=reasons[response.status]||'provider';
  if(!response.body)return fallback;
  if(!response.headers.get('content-type')?.includes('json')){
    await response.body.cancel().catch(()=>{});
    return fallback;
  }
  try{
    const body=JSON.parse(await bounded(response.body,16384));
    const error=body?.error??body;
    const code=error?.code;
    if(['insufficient_quota','billing_hard_limit_reached','insufficient_credits'].includes(code))return 'credit';
    if(code==='authentication_required')return 'login';
    if(code==='rate_limit_exceeded')return 'rate';
    if(['unknown_parameter','invalid_parameter','unsupported_parameter','unsupported_value'].includes(code))return 'parameter';
    if(code==='VIDEO_ARTIFACT_NOT_READY')return 'pending';
    if(code==='VIDEO_ARTIFACT_UNAVAILABLE')return 'artifact';
    if(code==='VIDEO_ARTIFACT_TOO_LARGE')return 'size';
    if(['VIDEO_ARTIFACT_SIGNATURE_INVALID','VIDEO_ARTIFACT_CONTENT_TYPE_INVALID'].includes(code))return 'format';
    if(['VIDEO_ARTIFACT_URL_BLOCKED','VIDEO_ARTIFACT_DOWNLOAD_FAILED','VIDEO_ARTIFACT_URL_INVALID'].includes(code))return 'download';
  }catch{/* Malformed or oversized errors use the HTTP status only. */}
  return fallback;
}
function textInput(model){
  const inputs=model.input_modalities??model.inputModalities;
  const media=model.media_capabilities;
  return model.enabled!==false&&model.active!==false&&
    (!Array.isArray(inputs)||inputs.includes('text'))&&
    !model.imageRequired&&!model.image_required&&!media?.imageRequired&&!media?.image_required&&
    !/(?:^|[./_-])(?:i2v|v2v|img2img|img2vid|image2video|lip[-_]?sync|edit|remix|upscale|extend|controlnet|interpolation|restyle|image[-_]to[-_]image)(?:$|[./_-])/i.test(model.id);
}

const paths={image:'images/generations',video:'videos/generations'};
const available=(url,key)=>key&&['http://127.0.0.1:24128/v1/chat/completions','http://127.0.0.1:24128/api/v1/chat/completions'].includes(url);
const blocked=new BlockList();
for(const rule of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','168.63.129.16/32','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16','198.18.0.0/15',
  '198.51.100.0/24','203.0.113.0/24','224.0.0.0/4','240.0.0.0/4']){
  const [ip,bits]=rule.split('/');blocked.addSubnet(ip,Number(bits));
}
async function bounded(stream,max){
  let size=0;const chunks=[];
  for await(const part of stream){
    if((size+=part.length)>max)bad('size');
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}
// Only download provider assets from known delivery networks. Pin a public
// address, retain TLS hostname verification and send no credentials or cookies.
async function download(url,signal){
  const {hostname}=url;
  if(url.protocol!=='https:'||url.port||url.username||url.password||url.href.length>8192||
    !/(^|\.)(fal\.media|fal\.run|replicate\.delivery|oaidalleapiprodscus\.blob\.core\.windows\.net|delivery\.runwayml\.com|storage\.googleapis\.com|videos\.openai\.com|cdn\.openai\.com|vidgen\.x\.ai|cdn\.leonardo\.ai)$/.test(hostname))bad();
  const ips=await resolve4(hostname+'.');
  if(!ips.length||ips.some(ip=>blocked.check(ip)))bad();
  const stream=await new Promise((ok,no)=>get(url,{signal,agent:false,family:4,
    lookup:(_host,_options,cb)=>cb(null,ips[0],4)},ok).once('error',no));
  if(stream.statusCode!==200){stream.destroy();bad()}
  return bounded(stream,16*MiB);
}
export function detectMedia(kind,b){
  if(!Buffer.isBuffer(b)||b.length<32)bad();
  if(b.length>(kind==='image'?8:16)*MiB)bad('size');
  const at=(s,i=0)=>b.subarray(i,i+s.length).toString('latin1')===s;
  if(kind==='image'&&b.length<=8*MiB){
    if(at('\x89PNG\r\n\x1a\n')&&at('IHDR',12)&&at('IEND',b.length-8))return 'image/png';
    if(at('\xff\xd8\xff')&&at('\xff\xd9',b.length-2))return 'image/jpeg';
    if(at('RIFF')&&at('WEBPVP8',8)&&b.readUInt32LE(4)+8===b.length)return 'image/webp';
  }
  if(kind==='video'){
    if(at('ftyp',4)&&b.includes('moov')&&b.includes('mdat'))return 'video/mp4';
    if(at('\x1a\x45\xdf\xa3')&&b.subarray(0,128).includes('webm'))return 'video/webm';
  }
  bad();
}
export function mediaProvider(gateway,key,transport=fetch){
  const request=async(path,signal,body)=>{
    if(!available(gateway,key))bad();
    const response=await transport(path.startsWith('/')?new URL(path,gateway):gateway.replace('chat/completions',path),{
      signal,redirect:'error',method:body?'POST':'GET',
      headers:{Authorization:'Bearer '+key,...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined});
    if(!response.ok)bad(await failureReason(response));
    return response;
  };
  async function catalog(kind){
    const response=await request(paths[kind],AbortSignal.timeout(7000));
    const {data}=JSON.parse(await bounded(response.body,2097152));
    if(!Array.isArray(data))bad();
    const ids=data.filter(x=>typeof x?.id==='string'&&x.id!==key&&!/^sk-/i.test(x.id)&&
      /^[a-z0-9_][a-z0-9_./:@+-]{0,180}$/i.test(x.id)&&(!x.type||x.type===kind)&&textInput(x)&&
      !/(?:upscal|inpaint|outpaint|image-to-video|video-to-video|face-swap|\/edit\b|background-remov)/i.test(x.id)).map(x=>x.id);
    return [...new Set(ids)].slice(0,500);
  }
  async function generate(kind,model,prompt,signal){
    // GPT Image always returns base64. Passing the legacy response_format
    // field through the router causes a 400 before generation starts.
    const options=kind==='video'?
      (/^(?:veoaifree-web|veo-free)\//i.test(model)?{}:{duration:5}):
      /^openai\/gpt-image-2(?:\.6-flare|-2026-04-21)?$/.test(model)?{n:1,quality:'low',size:'1024x1024'}:
      /(?:^|\/)gpt-image-\d/i.test(model)?{n:1}:{n:1,response_format:'b64_json'};
    const response=await request(paths[kind],signal,{model,prompt,...options});
    let bytes,usage;
    if(response.headers.get('content-type')?.startsWith(kind+'/'))bytes=await bounded(response.body,16*MiB);
    else{
      const body=JSON.parse(await bounded(response.body,23*MiB));
      usage=body.usage;
      const item=body.data?.[0];
      if(body.error)bad('rejected');
      if(!item)bad(body.id||body.job_id||body.task_id?'pending':'format');
      const raw=item.b64_json||item.url;
      if(typeof raw!=='string'||!raw.length)bad();
      const inline=/^data:(?:image|video)\/[a-z0-9.+-]+;base64,/i.exec(raw);
      if(inline||item.b64_json)bytes=Buffer.from(raw.slice(inline?.[0].length||0),'base64');
      else try{
        const url=new URL(item.url,gateway);
        if(url.origin===new URL(gateway).origin&&/^\/api\/v1\/media\/(?:[a-f0-9]{16}|none)__[a-f0-9]{32}\.[a-z0-9]{2,5}$/.test(url.pathname)&&!url.search&&!url.hash)
          bytes=await bounded((await request(url.pathname,signal)).body,16*MiB);
        else bytes=await download(url,signal);
      }catch(e){
        if(signal.aborted||e.problem==='size')throw e;
        bad('download');
      }
    }
    return {bytes,mime:detectMedia(kind,bytes),usage};
  }
  return {catalog,generate};
}
