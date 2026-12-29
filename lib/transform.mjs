import {setTimeout as delay} from 'node:timers/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {asDocx,asPptx,asXlsx} from './agent-office.mjs';
import {readCsv} from './agent-csv.mjs';
import {arabicReading} from './arabic-voice.mjs';

const run=promisify(execFile);
const options={timeout:12000,killSignal:'SIGKILL',maxBuffer:12*1024*1024,encoding:'buffer',env:{PATH:'/usr/bin:/bin',LC_ALL:'C.UTF-8'}};
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const engine='/usr/bin/espeak-ng',ffmpeg='/usr/bin/ffmpeg';
const inFlight=new Set();
let available,arabic;
export function enableArabic(voice){
  arabic=voice;
  // Best effort. Native synthesis remains available during installation.
  void voice.warm();
}
export function exampleAudio(){return arabic?.warm()}
async function enginesReady(language){
  const base=await (available??=engines());
  if(language!=='en'&&!base.ar&&arabic&&await Promise.race([arabic.warm(),delay(4500,null,{ref:false})]))return {...base,ar:'local-wasm'};
  return base;
}

async function engines(){
  const detected={};
  try{
    const {stdout}=await run(engine,['--voices'],options);
    const voices=stdout.toString().split('\n').map(line=>line.trim().split(/\s+/)[1]);
    for(const key of ['ar','en'])if(voices.some(v=>v===key||v?.startsWith(key+'-')))detected[key]='espeak';
  }catch{}
  if(!detected.en)try{
    const {stdout}=await run(ffmpeg,['-hide_banner','-filters'],options);
    if(/\sflite\s/.test(stdout.toString()))detected.en='flite';
  }catch{}
  return detected;
}

export async function transformSupport(){
  const voices=await enginesReady();
  return {audio:Object.keys(voices)};
}

async function record(body,language,owner){
  if(language!=='en'&&language!=='ar')fail();
  if(body.length>1800)fail(413,'too_large');
  if(language==='ar'){
    body=arabicReading(body);
    if(body.length>3600)fail(413,'too_large');
  }
  if(inFlight.size>=2||inFlight.has(owner))fail(429,'too_many');
  inFlight.add(owner);
  let folder;
  try{
    const voices=await enginesReady(language);
    let wav;
    // Text is never placed in a command, argument, SSML or filter expression.
    if(voices[language]==='local-wasm'){
      wav=await arabic.speak(body);
    }else if(voices[language]==='espeak'){
      const proc=run(engine,['--stdin','--stdout','-b','1','-s','155','-v',language],options);
      proc.child.stdin.on('error',()=>{});
      proc.child.stdin.end(body);
      wav=(await proc).stdout;
    }else if(voices[language]==='flite'){
      // flite requires a seekable input. Use a private temporary directory.
      folder=await mkdtemp(join(tmpdir(),'lord-read-'));
      await writeFile(join(folder,'source.txt'),body,{mode:0o600,flag:'wx'});
      wav=(await run(ffmpeg,['-nostdin','-v','error','-threads','1','-f','lavfi','-i',
        'flite=textfile=source.txt:voice=slt','-map_metadata','-1','-f','wav','pipe:1'],{...options,cwd:folder})).stdout;
    }
    if(!wav||wav.length<100||wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE')throw Error();
    // A streaming encoder doesn't know final lengths. Fix its RIFF header.
    const start=wav.indexOf('data',12);
    if(start<36||start>2048||start+8>=wav.length)throw Error();
    wav.writeUInt32LE(wav.length-8,4);wav.writeUInt32LE(wav.length-start-8,start+4);
    return wav;
  }catch(error){
    if(error.status===429)fail(429,'too_many');
    fail(503,'audio_unavailable');
  }finally{
    inFlight.delete(owner);
    if(folder)await rm(folder,{recursive:true,force:true});
  }
}

// This operation never creates, edits or shares a draft. Existing workspace
// authentication, JSON body bounds and account request limits still apply.
export async function transformFile({format,body,language},owner,valid=()=>true){
  if(!owner||!valid())fail(401,'login');
  if(typeof body!=='string'||!body.trim()||!body.isWellFormed()||body.includes('\0'))fail();
  if(body.length>64000)fail(413,'too_large');
  let bytes;
  if(format==='wav')bytes=await record(body,language,owner);
  else try{
    if(format==='docx')bytes=asDocx(body);
    else if(format==='pptx')bytes=asPptx(body);
    else if(format==='xlsx')bytes=asXlsx(readCsv(body));
    else fail();
  }catch(error){if(error.status===413)fail(413,'too_large');fail()}
  if(!valid())fail(401,'login');
  return {base64:bytes.toString('base64')};
}
