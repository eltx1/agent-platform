import {crc32,inflateSync} from 'node:zlib';
import {randomUUID} from 'node:crypto';

function fail(code='invalid',status=400){throw Object.assign(new Error(code),{status,code});}
function cleanPhoto(raw){
  if(typeof raw!=='string'||raw.length>1500000||!raw.length)fail();
  const bin=Buffer.from(raw,'base64');
  if(bin.toString('base64')!==raw||bin.length<45||bin.readBigUInt64BE(0)!==0x89504e470d0a1a0an)fail();
  // Keep image chunks only. Discard EXIF, text, arbitrary metadata and animation.
  const chunks=[bin.subarray(0,8)];
  const compressed=[];let offset=8,expectedBytes=0;
  while(offset+12<=bin.length){
    const length=bin.readUInt32BE(offset),end=offset+length+12;
    if(end>bin.length)fail();
    const type=bin.toString('ascii',offset+4,offset+8);
    if(crc32(bin.subarray(offset+4,end-4))!==bin.readUInt32BE(end-4))fail();
    if(offset===8){
      if(type!=='IHDR'||length!==13)fail();
      const width=bin.readUInt32BE(offset+8),height=bin.readUInt32BE(offset+12);
      if(!width||!height||width>1600||height>1600||bin[offset+16]!==8||![2,6].includes(bin[offset+17])||
        bin[offset+18]||bin[offset+19]||bin[offset+20])fail();
      expectedBytes=height*(1+width*(bin[offset+17]===6?4:3));
    }else if(type==='IHDR')fail();
    if(type==='IDAT')compressed.push(bin.subarray(offset+8,end-4));
    if(['IHDR','PLTE','tRNS','IDAT','IEND'].includes(type))chunks.push(bin.subarray(offset,end));
    if(type==='IEND'){
      if(!compressed.length||length||end!==bin.length)fail();
      try{if(inflateSync(Buffer.concat(compressed),{maxOutputLength:expectedBytes}).length!==expectedBytes)fail();}catch{fail();}
      return Buffer.concat(chunks);
    }
    offset=end;
  }
  fail();
}
export function postExtras(db){
  db.exec(`CREATE TABLE IF NOT EXISTS post_photos(post TEXT PRIMARY KEY REFERENCES posts(id),png BLOB NOT NULL,alt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS polls(post TEXT PRIMARY KEY REFERENCES posts(id),choices TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS votes(user TEXT NOT NULL REFERENCES users(id),post TEXT NOT NULL REFERENCES polls(post),choice INTEGER NOT NULL,PRIMARY KEY(user,post));`);
  function publish(user,d){
    const body=typeof d.body==='string'?d.body.trim():'';
    if(!body||body.length>1000)fail();
    const png=d.photo?cleanPhoto(d.photo):null;
    const alt=d.alt??'';
    if(typeof alt!=='string'||alt.length>250||png&&!alt.trim())fail();
    const choices=d.choices;
    if(choices!==undefined && (!Array.isArray(choices)||choices.length<2||choices.length>4||choices.some(x=>typeof x!=='string'||!x.trim()||x.length>80)||new Set(choices.map(x=>x.trim())).size!==choices.length))fail();
    db.exec('BEGIN IMMEDIATE');
    try{
      const id=randomUUID();
      db.prepare('INSERT INTO posts VALUES(?,?,?,?)').run(id,user.id,body,Date.now());
      if(png){
        const usage=db.prepare('SELECT coalesce(sum(length(png)),0) total,coalesce(sum(CASE WHEN p.user=? THEN length(png) ELSE 0 END),0) owned FROM post_photos JOIN posts p ON p.id=post').get(user.id);
        if(usage.total+png.length>300*1048576||usage.owned+png.length>30*1048576)fail('photo_limit',429);
        db.prepare('INSERT INTO post_photos VALUES(?,?,?)').run(id,png,alt.trim());
      }
      if(choices)db.prepare('INSERT INTO polls VALUES(?,?,?)').run(id,JSON.stringify(choices.map(x=>x.trim())),Date.now()+86400000);
      db.exec('COMMIT');return {id,ok:true};
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  function decorate(rows,user){
    for(const row of rows){
      row.photo=db.prepare('SELECT alt FROM post_photos WHERE post=?').get(row.id);
      const p=db.prepare('SELECT choices,expires FROM polls WHERE post=?').get(row.id);
      if(p){
        const votes=db.prepare('SELECT choice,count(*) n FROM votes WHERE post=? GROUP BY choice').all(row.id);
        row.poll={choices:JSON.parse(p.choices),expires:p.expires,votes,myVote:user?db.prepare('SELECT choice FROM votes WHERE user=? AND post=?').get(user.id,row.id)?.choice:null};
      }
    }
    return rows;
  }
  function allowed(user,id){
    return db.prepare(`SELECT 1 FROM posts WHERE id=? AND id NOT IN(SELECT post FROM hidden_posts)
      AND user NOT IN(SELECT target FROM blocks WHERE user=?) AND user NOT IN(SELECT user FROM blocks WHERE target=?)`).get(id,user?.id||'',user?.id||'');
  }
  function photo(user,id){
    if(!allowed(user,id))fail('not_found',404);
    return db.prepare('SELECT png FROM post_photos WHERE post=?').get(id)?.png||fail('not_found',404);
  }
  function vote(user,d){
    if(typeof d.post!=='string'||!allowed(user,d.post))fail('not_found',404);
    const p=db.prepare('SELECT choices,expires FROM polls WHERE post=?').get(d.post);
    if(!p||Date.now()>=p.expires||!Number.isInteger(d.choice)||d.choice<0||d.choice>=JSON.parse(p.choices).length)fail();
    db.prepare('INSERT OR IGNORE INTO votes VALUES(?,?,?)').run(user.id,d.post,d.choice);return {ok:true};
  }
  return {publish,decorate,photo,vote};
}
