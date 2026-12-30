// No user data or account identifier is sent to the package distributor.
// The installed binaries remain separate from Lord and run with no credentials.
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir,open,rename,rm} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const cli=fileURLToPath(new URL('speak-worker.mjs',import.meta.url));
const exec=promisify(execFile);
const dist='https://cdn.jsdelivr.net/npm/espeak-ng@1.0.2/dist/';
const files=[
  ['espeak-ng.js','engine.mjs',178386,'406c6655a6cacf34d84fc69dc4478c81b71518809080ce2d05df1b706d76429d'],
  ['espeak-ng.wasm','engine.wasm',18485010,'10d24bb7e4124e983aa9cd8cd96c52c8ea4b607d81956ec70846684e2827d532']
];
async function* verify(input,bytes,digest){
  const h=createHash('sha256');
  let total=0;
  for await(const part of input){
    total+=part.length;
    if(total>bytes)throw Error('voice_size');
    h.update(part);yield part;
  }
  if(total!==bytes||h.digest('hex')!==digest)throw Error('voice_integrity');
}
export async function installVoice(folder,request=fetch){
  await mkdir(folder,{recursive:true,mode:0o700});
  for(const [url,name,bytes,digest] of files){
    const dest=join(folder,name);
    try{
      for await(const chunk of verify(createReadStream(dest),bytes,digest)){}
      continue;
    }catch(e){
      if(!['ENOENT','voice_size','voice_integrity'].includes(e.code||e.message))throw e;
    }
    const response=await request(dist+url,{signal:AbortSignal.timeout(50000),redirect:'error',credentials:'omit',headers:{'Accept-Encoding':'identity'}});
    if(response.status!==200||!response.body)throw Error('voice_package');
    const tmp=dest+'.'+randomUUID();
    // A rejected first chunk can outrun the asynchronous open of a
    // WriteStream. Own the temporary file before consuming the response
    // and close it before either atomic publication or error cleanup.
    const output=await open(tmp,'wx',0o600);
    try{
      try{
        for await(const part of verify(response.body,bytes,digest))await output.writeFile(part);
      }finally{await output.close()}
      await rename(tmp,dest);
    }finally{await rm(tmp,{force:true})}
  }
}
async function synth(folder,input){
  const proc=exec(process.execPath,['--permission','--allow-fs-read='+cli,'--allow-fs-read='+folder,
    '--no-addons','--max-old-space-size=48',cli,folder],{
    cwd:folder,env:{LC_ALL:'C.UTF-8'},timeout:12000,killSignal:'SIGKILL',maxBuffer:12*1024*1024,encoding:'buffer'});
  proc.child.stdin.on('error',()=>{});
  proc.child.stdin.end(input);
  const {stdout}=await proc;
  if(stdout.length<512||stdout.toString('ascii',0,4)!=='RIFF'||stdout.toString('ascii',8,12)!=='WAVE'||
    stdout.readUInt32LE(4)!==stdout.length-8)throw Error('voice_output');
  return stdout;
}
export const voiceExample='بلغت المبيعات ثمانمائة جنيه، والمصروفات خمسمائة وستين جنيهًا. صافي الربح مائتان وأربعون جنيهًا، بهامش ثلاثين في المائة.';

// eSpeak's Arabic voice can drop the percent and minus signs and read the
// two sides of an Arabic decimal separator as unrelated integers. Prepare
// only the spoken copy. Do not guess a locale for ambiguous ASCII commas.
export function arabicReading(text){
  return text.replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632))
    .replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776))
    .replace(/\*\*([−+-]?\d[\d٬٫.,]*[٪%]?)\*\*/gu,'$1')
    .replace(/(?<![\d٬])\d{1,3}(?:٬\d{3})+(?![\d٬])/gu,s=>s.replaceAll('٬',''))
    .replace(/(\d)٫(?=\d)/gu,'$1.')
    .replace(/(\d)[ \t]*([+−=×÷])[ \t]*(?=\d)/gu,(_,n,sign)=>n+' '+({
      '+':'زائد','−':'ناقص','=':'يساوي','×':'في','÷':'على'
    })[sign]+' ')
    .replace(/(^|[\s(،:=])[−-](?=\d)/gu,'$1سالب ')
    .replace(/(\d)[ \t]*[%٪](?![\d%٪])/gu,'$1 في المائة')
    .replace(/[\[\]]/g,' ');
}

export function arabicVoice(directory,{request,now=Date.now}={}){
  const folder=join(directory,'espeak-ng-1.0.2');
  let setup,retry=0,busy=false;
  function warm(){
    if(now()<retry)return Promise.resolve(null);
    return setup??=(async()=>{
      try{
        await installVoice(folder,request);
        return await synth(folder,voiceExample);
      }catch{retry=now()+60000;setup=null;return null}
    })();
  }
  return {warm,async speak(input){
    if(!await warm())throw Error('audio_unavailable');
    if(input===voiceExample)return warm();
    if(busy)throw Object.assign(Error('too_many'),{status:429});
    busy=true;
    try{return await synth(folder,input)}
    finally{busy=false}
  }};
}
