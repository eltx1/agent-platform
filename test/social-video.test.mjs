import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,readFile,rm,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import http from 'node:http';
import {once} from 'node:events';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Readable} from 'node:stream';
import {socialVideo} from '../lib/social-video.mjs';
import {platform} from '../lib/platform.mjs';
import {postExtras} from '../lib/post-extras.mjs';

test('MP4 staging, atomic ownership, private playback and byte ranges',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'agent-videos-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const db=new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT);
    CREATE TABLE posts(id TEXT PRIMARY KEY,user TEXT,body TEXT,created INTEGER);
    INSERT INTO users VALUES('owner','salma'),('reader','omar');`);
  platform(db,5);
  const videos=socialVideo(db,{directory:dir,r2:null,allowLocalUpload:true});t.after(()=>videos.close());
  const extras=postExtras(db,videos);
  const owner={id:'owner'},reader={id:'reader'};
  const input=(bytes,headers={})=>{const req=Readable.from([bytes]);req.headers={'content-type':'video/mp4',...headers};return req;};
  await assert.rejects(videos.upload(null,input(Buffer.alloc(0))),{status:401});
  await assert.rejects(videos.upload(owner,input(Buffer.alloc(1),{'content-length':String(20*1048576)})),{status:413});
  await assert.rejects(videos.upload(owner,input(Buffer.from('Not a movie'))),{status:400});
  const filename=join(dir,'source.mp4');
  await promisify(execFile)('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=size=64x64:rate=3:duration=1','-threads','1','-c:v','libx264','-metadata','comment=private-original-tag',filename]);
  const {id}=await videos.upload(owner,input(await readFile(filename)));
  const desc={id,description:'A test clip'};
  assert.throws(()=>extras.publish(reader,{body:'wrong owner',video:desc}),{status:409});
  assert.equal(db.prepare('SELECT count(*) n FROM posts').get().n,0);
  const post=extras.publish(owner,{body:'a post',video:desc}).id;
  assert.throws(()=>extras.publish(owner,{body:'duplicate',video:desc}),{status:409});
  assert.equal(videos.metadata(post).description,'A test clip');
  const server=http.createServer(async(req,res)=>{
    try{await videos.serve(reader,req.url.slice(1),req,res);}
    catch(e){res.writeHead(e.status||500);res.end();}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(done=>{server.close(done);server.closeAllConnections();}));
  const base='http://127.0.0.1:'+server.address().port+'/';
  assert.equal((await fetch(base+id)).status,404);
  const resp=await fetch(base+post);
  const full=Buffer.from(await resp.arrayBuffer());assert.equal(resp.status,200);
  assert.equal(full.includes('private-original-tag'),false);
  for(const [range,expected] of [['bytes=3-10',full.subarray(3,11)],['bytes=-4',full.subarray(-4)],['bytes=7-',full.subarray(7)]]){
    const slice=await fetch(base+post,{headers:{Range:range}});
    assert.equal(slice.status,206);assert.deepEqual(Buffer.from(await slice.arrayBuffer()),expected);
  }
  const head=await fetch(base+post,{method:'HEAD'});assert.equal(head.headers.get('content-length'),String(full.length));
  assert.equal((await fetch(base+post,{headers:{Range:'bytes=99999999-'}})).status,416);
  for(const [blocker,blocked] of [['owner','reader'],['reader','owner']]){
    db.prepare('INSERT INTO blocks VALUES(?,?)').run(blocker,blocked);
    assert.equal((await fetch(base+post)).status,404);db.exec('DELETE FROM blocks');
  }
  db.prepare('INSERT INTO hidden_posts VALUES(?)').run(post);
  assert.equal((await fetch(base+post)).status,404);
  const draft=await videos.upload(owner,input(await readFile(filename)));
  db.prepare('UPDATE social_videos SET created=0 WHERE id=?').run(draft.id);
  await videos.collect();assert.equal(db.prepare('SELECT count(*) n FROM social_videos').get().n,1);
  assert.deepEqual(await readdir(join(dir,'social-video-staging')),[]);
});
