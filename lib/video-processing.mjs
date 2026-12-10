import {randomUUID} from 'node:crypto';
import {createWriteStream} from 'node:fs';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';

const HOUR=3600000,MAX=16*1048576;
const fail=(status,code)=>Object.assign(new Error(code),{status,code});
const sourceLease=10*60000;
export function videoProcessing(db,r2,{directory,sanitize}){
  db.exec(`CREATE TABLE IF NOT EXISTS video_processing (
    id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id),request TEXT NOT NULL,
    bytes INTEGER NOT NULL,state TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,etag TEXT,
    lease TEXT,lease_until INTEGER NOT NULL DEFAULT 0,attempts INTEGER NOT NULL DEFAULT 0,
    retry_at INTEGER NOT NULL DEFAULT 0,error TEXT,source_deleted INTEGER NOT NULL DEFAULT 0,
    UNIQUE(owner,request));
    CREATE INDEX IF NOT EXISTS video_queue ON video_processing(state,retry_at,created);`);
  const rowById=db.prepare('SELECT * FROM video_processing WHERE id=? AND owner=?');
  const usage=db.prepare(`SELECT coalesce(sum(size),0) total,coalesce(sum(CASE WHEN owner=? THEN size ELSE 0 END),0) owned FROM (
    SELECT owner,size FROM social_videos UNION ALL SELECT owner,bytes size FROM video_processing
      WHERE state IN('awaiting','queued','processing') AND id!=?)`);
  function capacity(owner,bytes,exclude=''){
    const current=usage.get(owner,exclude);
    if(current.total+bytes>512*1048576||current.owned+bytes>64*1048576)throw fail(429,'video_limit');
  }
  function owned(user,id){
    if(!user)throw fail(401,'login');
    const r=typeof id==='string'&&rowById.get(id,user.id);
    if(!r||r.expires<=Date.now())throw fail(404,'video_expired');
    return r;
  }
  const response=row=>({id:row.id,state:row.state,...(row.error?{error:row.error}:{})});
  function prepare(user,d){
    if(!user)throw fail(401,'login');
    if(!r2)throw fail(503,'video_unavailable');
    if(!d||typeof d.request!=='string'||!/^[a-zA-Z0-9-]{32,64}$/.test(d.request)||d.type!=='video/mp4')throw fail(400,'video_invalid');
    if(!Number.isSafeInteger(d.bytes)||d.bytes<1||d.bytes>MAX)throw fail(413,'video_size');
    let row;
    db.exec('BEGIN IMMEDIATE');
    try{
      row=db.prepare('SELECT * FROM video_processing WHERE owner=? AND request=?').get(user.id,d.request);
      if(!row){
        capacity(user.id,d.bytes);
        const slots=db.prepare("SELECT count(*) n FROM video_processing WHERE owner=? AND state IN('awaiting','queued','processing')").get(user.id).n;
        if(slots>=4)throw fail(429,'video_limit');
        const now=Date.now(),id=randomUUID();
        db.prepare("INSERT INTO video_processing(id,owner,request,bytes,state,created,expires) VALUES(?,?,?,?,'awaiting',?,?)").run(id,user.id,d.request,d.bytes,now,now+HOUR);
        row=rowById.get(id,user.id);
      }else if(row.bytes!==d.bytes||row.expires<=Date.now())throw fail(409,'video_expired');
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    if(row.state!=='awaiting')return {transport:'r2',...response(row)};
    const ttl=Math.floor((Math.min(row.created+sourceLease,row.expires)-Date.now())/1000);
    if(ttl<1)throw fail(409,'video_expired');
    return {transport:'r2',...response(row),...r2.upload(row.id,row.bytes,ttl)};
  }
  async function complete(user,id){
    const row=owned(user,id);
    if(row.state!=='awaiting')return response(row);
    if(!r2)throw fail(503,'video_unavailable');
    const head=await r2.request('HEAD',r2.source(id));
    if(!head.ok&&head.status!==404)throw fail(503,'video_unavailable');
    if(!head.ok||Number(head.headers.get('content-length'))!==row.bytes||head.headers.get('content-type')?.split(';')[0]!=='video/mp4'||!head.headers.get('etag'))
      throw fail(head.status===404?409:422,'video_incomplete');
    db.prepare("UPDATE video_processing SET state='queued',etag=? WHERE id=? AND state='awaiting'").run(head.headers.get('etag'),id);
    return response(owned(user,id));
  }
  function claim(){
    const now=Date.now();const lease=randomUUID();
    return db.prepare(`UPDATE video_processing SET state='processing',lease=?,lease_until=?,attempts=attempts+1 WHERE id=(
      SELECT id FROM video_processing WHERE expires>? AND (state='queued' AND retry_at<=? OR state='processing' AND lease_until<?)
      AND NOT EXISTS(SELECT 1 FROM video_processing WHERE state='processing' AND lease_until>=?) ORDER BY created LIMIT 1)
      RETURNING *`).get(lease,now+10*60000,now,now,now,now);
  }
  async function processNext(){
    if(!r2)return false;
    const job=claim();if(!job)return false;
    let temp;
    try{
      const staging=join(directory,'social-video-staging');await mkdir(staging,{recursive:true,mode:0o700});
      temp=await mkdtemp(join(staging,'clip-'));const source=join(temp,'input'),out=join(temp,'normalized.mp4');
      const download=await r2.request('GET',r2.source(job.id),{'if-match':job.etag});
      if(!download.ok||!download.body||Number(download.headers.get('content-length'))!==job.bytes){await download.body?.cancel();throw fail(502,'video_unavailable');}
      let seen=0;
      await pipeline(Readable.fromWeb(download.body),new Transform({transform(chunk,_enc,cb){seen+=chunk.length;cb(seen>job.bytes?fail(400,'video_invalid'):null,chunk);}}),createWriteStream(source,{flags:'wx',mode:0o600}));
      if(seen!==job.bytes)throw fail(502,'video_unavailable');
      const duration=await sanitize(source,out),media=await readFile(out);
      const saved=await r2.request('PUT',r2.canonical(job.id),{'content-type':'video/mp4','content-length':String(media.length)},media);
      await saved.body?.cancel();
      if(!saved.ok)throw fail(502,'video_unavailable');
      const verified=await r2.request('HEAD',r2.canonical(job.id));
      if(!verified.ok||Number(verified.headers.get('content-length'))!==media.length)throw fail(502,'video_unavailable');
      db.exec('BEGIN IMMEDIATE');
      try{
        const now=Date.now();
        capacity(job.owner,media.length,job.id);
        const ok=db.prepare("UPDATE video_processing SET state='ready',lease=NULL,lease_until=0,error=NULL,expires=? WHERE id=? AND state='processing' AND lease=?").run(now+HOUR,job.id,job.lease);
        if(ok.changes)db.prepare("INSERT INTO social_videos(id,owner,duration,size,created,media) VALUES(?,?,?,?,?,x'')").run(job.id,job.owner,duration,media.length,now);
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e;}
    }catch(e){
      const permanent=['video_invalid','video_limit'].includes(e.code);
      const terminal=job.attempts>=3||permanent;
      db.prepare('UPDATE video_processing SET state=?,error=?,retry_at=?,lease=NULL,lease_until=0 WHERE id=? AND lease=?').run(terminal?'failed':'queued',terminal?(permanent?e.code:'video_unavailable'):null,Date.now()+job.attempts*10000,job.id,job.lease);
    }finally{if(temp)await rm(temp,{recursive:true,force:true});}
    return true;
  }
  async function remove(key){const res=await r2.request('DELETE',key);await res.body?.cancel();if(!res.ok&&res.status!==404)throw fail(502,'video_unavailable');}
  async function collect(){
    if(!r2)return;
    const now=Date.now();
    for(const row of db.prepare(`SELECT j.* FROM video_processing j LEFT JOIN social_videos v ON v.id=j.id
        WHERE j.expires<=? AND v.post IS NULL AND (j.state!='processing' OR j.lease_until<?) LIMIT 12`).all(now,now)){
      await remove(r2.source(row.id));await remove(r2.canonical(row.id));
      db.exec('BEGIN IMMEDIATE');
      try{
        db.prepare('DELETE FROM social_videos WHERE id=? AND post IS NULL').run(row.id);
        db.prepare('DELETE FROM video_processing WHERE id=?').run(row.id);
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e;}
    }
    for(const row of db.prepare("SELECT id FROM video_processing WHERE state IN ('ready','failed') AND source_deleted=0 AND created<? LIMIT 12").all(now-sourceLease)){
      await remove(r2.source(row.id));db.prepare('UPDATE video_processing SET source_deleted=1 WHERE id=?').run(row.id);
    }
  }
  return {prepare,complete,status:(u,id)=>response(owned(u,id)),processNext,collect};
}
