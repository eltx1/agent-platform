import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir,open,rename,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {speechAssets} from './speech-assets.mjs';

// Only manifest entries are accepted. Neither client parameters, cookies nor
// request headers are forwarded. Never buffer a full model in the web process.
async function upstream(asset,request){
  let url=new URL(asset.url);
  const signal=AbortSignal.timeout(85000);
  for(let hop=0;hop<=4;hop++){
    if(url.protocol!=='https:' || url.username || url.password || url.port ||
      !(url.hostname==='cdn.jsdelivr.net'||url.hostname==='huggingface.co'||
      url.hostname==='cdn-lfs.huggingface.co'||url.hostname.endsWith('.hf.co')))break;
    const response=await request(url,{redirect:'manual',signal,credentials:'omit',headers:{'accept-encoding':'identity'}});
    if(response.status===200&&response.body)return response.body;
    await response.body?.cancel();
    const location=response.headers.get('location');
    if(![301,302,303,307,308].includes(response.status)||!location)break;
    url=new URL(location,url);
  }
  throw Error('speech_asset_unavailable');
}
async function verifiedCopy(source,file,asset){
  const hash=createHash('sha256');
  let size=0;
  async function* checked(stream){
    for await(const chunk of stream){
      size+=chunk.byteLength;
      if(size>asset.size)throw Error('speech_asset_size');
      hash.update(chunk);
      yield chunk;
    }
    if(size!==asset.size||hash.digest('hex')!==asset.sha256)throw Error('speech_asset_integrity');
  }
  // A bad first chunk can reject the pipeline before an asynchronous
  // WriteStream has opened. Own the file before validating any bytes.
  const output=await open(file,'wx',0o600);
  try{
    for await(const part of checked(source))await output.writeFile(part);
  }finally{await output.close()}
}

export function speechDelivery(directory,{assets=speechAssets,request=fetch}={}){
  const pending=new Map(),known=new Map(),retryAfter=new Map();
  async function ensure(name,asset){
    const file=join(directory,name);
    try{
      const info=await stat(file);
      if(info.isFile()&&info.size===asset.size){
        const key=info.ino+'-'+info.ctimeMs;
        if(known.get(name)===key)return file;
        const hash=createHash('sha256');
        for await(const chunk of createReadStream(file))hash.update(chunk);
        if(hash.digest('hex')===asset.sha256){known.set(name,key);return file}
      }
    }catch(e){if(e.code!=='ENOENT')throw e}
    await mkdir(directory,{recursive:true,mode:0o700});
    const tmp=file+'.'+randomUUID()+'.part';
    try{
      await verifiedCopy(await upstream(asset,request),tmp,asset);
      await rename(tmp,file);
      const info=await stat(file);
      known.set(name,info.ino+'-'+info.ctimeMs);
      return file;
    }finally{await rm(tmp,{force:true})}
  }
  return async function deliver(name,res){
    if(!Object.hasOwn(assets,name))return false;
    const asset=assets[name];
    if((retryAfter.get(name)||0)>Date.now())throw Error('speech_asset_cooldown');
    if(!pending.has(name))pending.set(name,ensure(name,asset).catch(error=>{
      retryAfter.set(name,Date.now()+15000);throw error;
    }).finally(()=>pending.delete(name)));
    const file=await pending.get(name);
    if(!res.destroyed){
      res.writeHead(200,{'Content-Type':asset.type,'Content-Length':asset.size,
        'Cross-Origin-Resource-Policy':'same-origin','Cache-Control':'private, max-age=2592000, immutable, no-transform'});
      await pipeline(createReadStream(file),res);
    }
    return true;
  };
}
