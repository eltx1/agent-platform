import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createWriteStream,existsSync} from 'node:fs';
import {mkdir,mkdtemp,readdir,readFile,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {Readable,Transform} from 'node:stream';
import {videoR2} from './video-r2.mjs';
import {videoProcessing} from './video-processing.mjs';
import {pipeline} from 'node:stream/promises';
import {once} from 'node:events';

const run=promisify(execFile);
const MIB=1024*1024;
const MAX=16*MIB;
const TTL=60*60*1000;
const CHUNK=256*1024;
const invalid=(code,status=400)=>Object.assign(new Error(code),{status,code});
const opts={timeout:45000,killSignal:'SIGKILL',maxBuffer:65536,env:{PATH:process.env.PATH,LC_ALL:'C'}};
const reader=['-threads','1','-max_pixels','2073600','-max_alloc','33554432','-protocol_whitelist','file','-f','mov','-enable_drefs','0','-use_absolute_path','0'];

async function sanitize(source,dest){
  try{
    const {stdout}=await run('ffprobe',['-v','error',...reader,'-show_entries','format=duration:stream=codec_type,codec_name,width,height,duration,avg_frame_rate','-of','json',source],opts);
    const data=JSON.parse(stdout);
    const streams=data.streams||[];
    const video=streams.filter(s=>s.codec_type==='video');
    const audio=streams.filter(s=>s.codec_type==='audio');
    const duration=Number(data.format?.duration);
    if(video.length!==1||video[0].codec_name!=='h264'||audio.length>1||audio.some(s=>s.codec_name!=='aac')||streams.length!==video.length+audio.length||
      !Number.isFinite(duration)||duration<=0||duration>120||!video[0].width||!video[0].height||video[0].width>1920||video[0].height>1920||
      video[0].width*video[0].height>1920*1080)throw Error();
    // Remux only the two explicitly allowed local media streams, then decode the
    // normalized file before admitting it. No HLS, external tracks or network protocols.
    await run('ffmpeg',['-nostdin','-v','error','-xerror',...reader,'-i',source,'-map','0:v:0','-map','0:a:0?','-map_metadata','-1','-map_chapters','-1','-c','copy','-movflags','+faststart','-f','mp4',dest],opts);
    if((await stat(dest)).size>MAX)throw Error();
    await run('ffmpeg',['-nostdin','-v','error','-xerror','-filter_threads','1','-filter_complex_threads','1',...reader,'-i',dest,'-map','0:v:0','-map','0:a:0?','-f','null','-'],opts);
    return Math.ceil(duration);
  }catch(e){
    if(e.code==='ENOENT')throw invalid('video_unavailable',503);
    throw invalid('video_invalid');
  }
}

export function byteRange(header,size){
  if(header==null)return [0,size-1];
  const match=/^bytes=(\d*)-(\d*)$/.exec(header);
  if(!match||(!match[1]&&!match[2]))return null;
  const start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]));
  const end=match[1]&&match[2]?Math.min(size-1,Number(match[2])):size-1;
  return Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start<=end&&start<size?[start,end]:null;
}

function configuredR2(){
  try{return videoR2();}
  catch{console.error('Social video uploads disabled: incomplete R2 configuration');return null;}
}
export function socialVideo(db,{directory,r2=configuredR2(),allowLocalUpload=false}){
  const staging=join(directory,'social-video-staging');
  db.exec(`CREATE TABLE IF NOT EXISTS social_videos(
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id),
    post TEXT UNIQUE REFERENCES posts(id) ON DELETE CASCADE, description TEXT NOT NULL DEFAULT '',
    duration INTEGER NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL, media BLOB NOT NULL);
    CREATE INDEX IF NOT EXISTS staged_social_video ON social_videos(owner,created) WHERE post IS NULL;`);
  const queue=videoProcessing(db,r2,{directory,sanitize});
  const expire=db.prepare('DELETE FROM social_videos WHERE post IS NULL AND created<=?');
  let busy=false,cleaning=false;
  async function collect(){
    if(cleaning)return;
    cleaning=true;
    try{
      expire.run(Date.now()-TTL);
      if(!existsSync(staging))return;
      for(const name of await readdir(staging)){
        if(!/^clip-[a-zA-Z0-9]+$/.test(name))continue;
        const dir=join(staging,name);
        const info=await stat(dir).catch(()=>null);
        if(info?.isDirectory()&&info.mtimeMs<Date.now()-TTL)await rm(dir,{recursive:true,force:true});
      }
    }finally{cleaning=false;}
  }
  const timer=setInterval(()=>collect().catch(()=>{}),TTL);timer.unref();
  const usage=db.prepare('SELECT coalesce(sum(size),0) total,coalesce(sum(CASE WHEN owner=? THEN size END),0) owned FROM social_videos');
  function capacity(owner,bytes){
    const current=usage.get(owner);
    if(current.total+bytes>512*MIB||current.owned+bytes>64*MIB)throw invalid('video_limit',429);
  }
  async function upload(user,req){
    if(!user)throw invalid('login',401);
    if(!allowLocalUpload||r2)throw invalid(r2?'video_direct_required':'video_unavailable',r2?409:503);
    if(busy)throw invalid('video_busy',429);
    if((req.headers['content-type']||'').split(';')[0]!=='video/mp4')throw invalid('video_invalid',415);
    const hint=Number(req.headers['content-length']||0);
    if(!Number.isSafeInteger(hint)||hint<0||hint>MAX)throw invalid('video_size',413);
    busy=true;
    let temp;
    try{
      await collect();
      capacity(user.id,hint||1);
      await mkdir(staging,{recursive:true,mode:0o700});
      temp=await mkdtemp(join(staging,'clip-'));
      const source=join(temp,'input'),dest=join(temp,'normalized.mp4');
      let bytes=0;
      const limiter=new Transform({transform(chunk,encoding,done){
        bytes+=chunk.length;done(bytes>MAX?invalid('video_size',413):null,chunk);
      }});
      await pipeline(req,limiter,createWriteStream(source,{flags:'wx',mode:0o600}),{signal:AbortSignal.timeout(60000)});
      if(!bytes)throw invalid('video_invalid');
      const duration=await sanitize(source,dest);
      const media=await readFile(dest);
      const id=randomUUID();
      db.exec('BEGIN IMMEDIATE');
      try{
        capacity(user.id,media.length);
        db.prepare('INSERT INTO social_videos(id,owner,duration,size,created,media) VALUES(?,?,?,?,?,?)').run(id,user.id,duration,media.length,Date.now(),media);
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e;}
      return {id};
    }finally{try{if(temp)await rm(temp,{recursive:true,force:true});}finally{busy=false;}}
  }
  function attach(user,post,video){
    if(!video||typeof video.id!=='string'||typeof video.description!=='string'||!video.description.trim()||video.description.length>250)throw invalid('video_invalid');
    const used=db.prepare('UPDATE social_videos SET post=?,description=? WHERE id=? AND owner=? AND post IS NULL AND created>?').run(post,video.description.trim(),video.id,user.id,Date.now()-TTL);
    if(!used.changes)throw invalid('video_expired',409);
  }
  function metadata(post){return db.prepare('SELECT duration,description FROM social_videos WHERE post=?').get(post);}
  function edgeInfo(user,post){
    const viewer=user?.id||'';
    const clip=db.prepare(`SELECT v.id,v.size,length(v.media) stored,j.id remote FROM social_videos v JOIN public_social_posts p ON p.id=v.post LEFT JOIN video_processing j ON j.id=v.id
      WHERE v.post=? AND p.user NOT IN(SELECT excluded FROM social_exclusions WHERE viewer=?)`).get(post,viewer);
    if(!clip)throw invalid('not_found',404);
    if(clip.remote){
      if(!r2)throw invalid('video_unavailable',503);
      return {storage:'r2',id:clip.id,size:clip.size,key:r2.canonical(clip.id)};
    }
    if(clip.stored!==clip.size)throw invalid('video_unavailable',503);
    return {storage:'local',id:clip.id,size:clip.size};
  }
  async function serve(user,post,req,res,{legacyOnly=false}={}){
    const clip=edgeInfo(user,post);
    if(legacyOnly&&clip.storage!=='local')throw invalid('not_found',404);
    const bounds=byteRange(req.headers.range,clip.size);
    const headers={'Content-Type':'video/mp4','Cache-Control':'private, no-store','Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff'};
    if(!bounds){res.writeHead(416,{...headers,'Content-Range':'bytes */'+clip.size});res.end();return;}
    const [start,end]=bounds;
    headers['Content-Length']=end-start+1;
    if(req.headers.range)headers['Content-Range']='bytes '+start+'-'+end+'/'+clip.size;
    if(clip.storage==='r2'){
      const expected=req.headers.range?206:200;
      const partial=req.method!=='HEAD'&&Boolean(req.headers.range);
      const remote=await r2.request(req.method,clip.key,partial?{range:'bytes='+start+'-'+end}:{});
      if(remote.status!==(partial?206:200)||Number(remote.headers.get('content-length'))!==(partial?headers['Content-Length']:clip.size)||
        (partial&&remote.headers.get('content-range')!==headers['Content-Range'])||
        (req.method!=='HEAD'&&!remote.body)){
        await remote.body?.cancel();throw invalid('video_unavailable',503);
      }
      res.writeHead(expected,headers);
      if(req.method==='HEAD'){res.end();return;}
      await pipeline(Readable.fromWeb(remote.body),res).catch(()=>res.destroy());
      return;
    }
    res.writeHead(req.headers.range?206:200,headers);
    if(req.method==='HEAD'){res.end();return;}
    const slice=db.prepare('SELECT substr(media,?,?) part FROM social_videos WHERE id=?');
    const controller=new AbortController();
    const closed=()=>controller.abort();
    res.once('close',closed);
    try{
      for(let offset=start;offset<=end&&!res.destroyed;offset+=CHUNK){
        const row=slice.get(offset+1,Math.min(CHUNK,end-offset+1),clip.id);
        if(!row){res.destroy();return;}
        if(!res.write(row.part))await once(res,'drain',{signal:controller.signal});
      }
      res.end();
    }catch(e){if(!controller.signal.aborted)throw e;}
    finally{res.off('close',closed);}
  }
  return {upload,attach,metadata,serve,edgeInfo,collect,prepare:queue.prepare,complete:queue.complete,status:queue.status,
    processNext:queue.processNext,collectRemote:queue.collect,uploadOrigin:r2?.origin||null,close:()=>clearInterval(timer)};
}
