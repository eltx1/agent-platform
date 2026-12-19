import {get} from 'node:https';
import {resolve4} from 'node:dns/promises';
import {BlockList} from 'node:net';

const MiB=1024**2;
const bad=()=>{throw Error('Unsupported provider response')};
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
    if((size+=part.length)>max)bad();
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
  if(!Buffer.isBuffer(b)||b.length<32||b.length>16*MiB)bad();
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
    if(!response.ok){await response.body?.cancel();bad()}
    return response;
  };
  async function catalog(kind){
    const response=await request(paths[kind],AbortSignal.timeout(7000));
    const {data}=JSON.parse(await bounded(response.body,2097152));
    if(!Array.isArray(data))bad();
    const ids=data.filter(x=>typeof x?.id==='string'&&x.id!==key&&!/^sk-/i.test(x.id)&&
      /^[a-z0-9_][a-z0-9_./:@+-]{0,180}$/i.test(x.id)&&(!x.type||x.type===kind)&&
      !/(?:upscal|inpaint|outpaint|image-to-video|video-to-video|face-swap|\/edit\b|background-remov)/i.test(x.id)).map(x=>x.id);
    return [...new Set(ids)].slice(0,500);
  }
  async function generate(kind,model,prompt,signal){
    const response=await request(paths[kind],signal,{model,prompt,n:1,...(kind==='image'?{response_format:'b64_json'}:{duration:5})});
    let bytes,usage;
    if(response.headers.get('content-type')?.startsWith(kind+'/'))bytes=await bounded(response.body,16*MiB);
    else{
      const body=JSON.parse(await bounded(response.body,23*MiB));
      usage=body.usage;
      const item=body.data?.[0];
      if(body.error||!item)bad();
      const b64=item.b64_json||(/^data:(?:image|video)\/[a-z0-9]+;base64,/.test(item.url)?item.url.slice(item.url.indexOf(',')+1):null);
      if(typeof b64==='string')bytes=Buffer.from(b64,'base64');
      else{
        const url=new URL(item.url,gateway);
        if(url.origin===new URL(gateway).origin&&/^\/api\/v1\/media\/(?:[a-f0-9]{16}|none)__[a-f0-9]{32}\.[a-z0-9]{2,5}$/.test(url.pathname)&&!url.search&&!url.hash)
          bytes=await bounded((await request(url.pathname,signal)).body,16*MiB);
        else bytes=await download(url,signal);
      }
    }
    return {bytes,mime:detectMedia(kind,bytes),usage};
  }
  return {catalog,generate};
}
