import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {videoR2} from '../lib/video-r2.mjs';
import {socialVideo} from '../lib/social-video.mjs';
import {platform} from '../lib/platform.mjs';
import {postExtras} from '../lib/post-extras.mjs';
import {deliver} from '../integrations/cloudflare/video-worker.mjs';

const env={VIDEO_R2_BUCKET:'social-pilot',VIDEO_R2_ACCOUNT_ID:'0'.repeat(32),VIDEO_R2_ACCESS_KEY_ID:'pilot-test-id',VIDEO_R2_SECRET_ACCESS_KEY:'test-only-secret'};
function store(){
  const objects=new Map();
  return {objects,async fetch(url,opts){
    const key=new URL(url).pathname.split('/').slice(2).join('/');
    const headers=new Headers(opts.headers),object=objects.get(key),etag='"test"';
    if(opts.method==='PUT'){
      if(object&&headers.get('if-none-match')==='*')return new Response(null,{status:412});
      const bytes=Buffer.from(opts.body);objects.set(key,bytes);
      return new Response(null,{headers:{etag}});
    }
    if(opts.method==='DELETE'){objects.delete(key);return new Response(null,{status:204});}
    if(!object)return new Response(null,{status:404});
    if(headers.has('if-match')&&headers.get('if-match')!==etag)return new Response(null,{status:412});
    const response={'content-length':String(object.length),'content-type':'video/mp4',etag};
    if(opts.method==='HEAD')return new Response(null,{headers:response});
    if(headers.has('range')){
      const [start,end]=headers.get('range').slice(6).split('-').map(Number);
      response['content-range']=`bytes ${start}-${end}/${object.length}`;response['content-length']=String(end-start+1);
      return new Response(object.subarray(start,end+1),{status:206,headers:response});
    }
    return new Response(object,{headers:response});
  }};
}

test('bucket-scoped signed PUT binds exact size, type, origin and create-only condition',()=>{
  assert.equal(videoR2({}),null);
  assert.throws(()=>videoR2({VIDEO_R2_BUCKET:'main'}));
  const r2=videoR2(env),id=randomUUID(),put=r2.upload(id,1024,300),url=new URL(put.url);
  assert.equal(url.origin,r2.origin);
  assert.equal(url.pathname,'/social-pilot/social/source/'+id+'.mp4');
  assert.equal(url.searchParams.get('X-Amz-SignedHeaders'),'content-length;content-type;host;if-none-match');
  assert.equal(url.searchParams.get('X-Amz-Expires'),'300');
  assert.match(url.searchParams.get('X-Amz-Signature'),/^[a-f0-9]{64}$/);
  assert.deepEqual(put.headers,{'content-type':'video/mp4','if-none-match':'*'});
  assert.ok(!put.url.includes(env.VIDEO_R2_SECRET_ACCESS_KEY));
});

test('direct uploads, restartable canonical processing, attachment, moderation and private range fallback',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'agent-r2-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec(`PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT);
    CREATE TABLE posts(id TEXT PRIMARY KEY,user TEXT,body TEXT,created INTEGER);
    INSERT INTO users VALUES('owner','salma'),('reader','omar');`);
  platform(db,5);
  const backend=store(),r2=videoR2(env,backend.fetch);
  const videos=socialVideo(db,{directory:dir,r2}),disabled=socialVideo(db,{directory:dir,r2:null});
  t.after(()=>{videos.close();disabled.close();});
  const owner={id:'owner'},reader={id:'reader'};
  const sourceFile=join(dir,'source.mp4');
  execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=size=64x64:rate=3:duration=1','-threads','1','-c:v','libx264','-metadata','comment=private-r2-source-tag',sourceFile]);
  const bytes=await readFile(sourceFile);
  const input={request:randomUUID(),bytes:bytes.length,type:'video/mp4'};
  assert.throws(()=>disabled.prepare(owner,input),{status:503});
  await assert.rejects(disabled.upload(owner,{}),{status:503});
  await assert.rejects(videos.upload(owner,{}),{status:409});
  assert.throws(()=>videos.prepare(null,input),{status:401});
  assert.throws(()=>videos.prepare(owner,{...input,bytes:20*1048576}),{status:413});
  const session=videos.prepare(owner,input),id=session.id;
  assert.equal(videos.prepare(owner,input).id,id);
  assert.throws(()=>videos.status(reader,id),{status:404});
  await assert.rejects(videos.complete(reader,id),{status:404});
  await assert.rejects(videos.complete(owner,id),{status:409});
  backend.objects.set(r2.source(id),Buffer.from([0]));
  await assert.rejects(videos.complete(owner,id),{status:422});
  backend.objects.delete(r2.source(id));
  assert.equal((await backend.fetch(session.url,{method:'PUT',headers:session.headers,body:bytes})).status,200);
  assert.equal((await backend.fetch(session.url,{method:'PUT',headers:session.headers,body:bytes})).status,412);
  assert.equal((await videos.complete(owner,id)).state,'queued');
  assert.equal((await videos.complete(owner,id)).state,'queued');
  assert.equal(videos.prepare(owner,input).url,undefined);

  // Simulate an interrupted process owning a still-live lease and then its expiry.
  db.prepare("UPDATE video_processing SET state='processing',lease='orphan',lease_until=? WHERE id=?").run(Date.now()+100000,id);
  assert.equal(await videos.processNext(),false);
  db.prepare('UPDATE video_processing SET lease_until=0 WHERE id=?').run(id);
  const restarted=socialVideo(db,{directory:dir,r2});t.after(()=>restarted.close());
  assert.equal(await restarted.processNext(),true);
  assert.equal(videos.status(owner,id).state,'ready');
  assert.equal(await restarted.processNext(),false);
  assert.equal(db.prepare('SELECT length(media) AS bytes FROM social_videos WHERE id=?').get(id).bytes,0);
  const canonical=backend.objects.get(r2.canonical(id));
  assert.ok(canonical.length>0);assert.ok(!canonical.includes('private-r2-source-tag'));
  const extras=postExtras(db,videos),video={id,description:'A clip'};
  assert.throws(()=>extras.publish(reader,{body:'test',video}),{status:409});
  const post=extras.publish(owner,{body:'test',video}).id;
  assert.throws(()=>extras.publish(owner,{body:'duplicate',video}),{status:409});
  assert.equal(videos.edgeInfo(reader,post).key,r2.canonical(id));
  assert.throws(()=>disabled.edgeInfo(reader,post),{status:503});
  const server=createServer(async(req,res)=>{
    try{await videos.serve(reader,post,req,res,{legacyOnly:req.url==='/legacy'});}
    catch(e){res.writeHead(e.status||500);res.end();}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(done=>{server.close(done);server.closeAllConnections();}));
  const base='http://127.0.0.1:'+server.address().port;
  const range=await fetch(base,{headers:{range:'bytes=3-12'}});
  assert.equal(range.status,206);assert.deepEqual(Buffer.from(await range.arrayBuffer()),canonical.subarray(3,13));
  assert.equal((await fetch(base,{method:'HEAD'})).status,200);
  const headRange=await fetch(base,{method:'HEAD',headers:{range:'bytes=-3'}});assert.equal(headRange.status,206);assert.equal(headRange.headers.get('content-length'),'3');
  assert.equal((await fetch(base+'/legacy')).status,404);
  db.exec("INSERT INTO blocks VALUES('owner','reader')");
  assert.equal((await fetch(base)).status,404);db.exec('DELETE FROM blocks');
  db.exec("INSERT INTO blocks VALUES('reader','owner')");
  assert.throws(()=>videos.edgeInfo(reader,post),{status:404});db.exec('DELETE FROM blocks');
  db.prepare('INSERT INTO hidden_posts VALUES(?)').run(post);
  assert.throws(()=>videos.edgeInfo(reader,post),{status:404});
  db.prepare('UPDATE video_processing SET expires=0,created=0 WHERE id=?').run(id);
  await videos.collectRemote();
  assert.ok(!backend.objects.has(r2.source(id)));assert.ok(backend.objects.has(r2.canonical(id)));
  db.prepare('DELETE FROM hidden_posts WHERE post=?').run(post);
  db.prepare('DELETE FROM posts WHERE id=?').run(post);await videos.collectRemote();
  assert.ok(!backend.objects.has(r2.canonical(id)));
  const invalid=videos.prepare(owner,{...input,request:randomUUID(),bytes:3});
  backend.objects.set(r2.source(invalid.id),Buffer.from('bad'));
  await videos.complete(owner,invalid.id);await videos.processNext();
  assert.equal(videos.status(owner,invalid.id).state,'failed');
  assert.ok(!backend.objects.has(r2.canonical(invalid.id)));
});

test('edge checks current viewer for every request before reading any bytes',async()=>{
  const post=randomUUID(),key='social/playback/'+randomUUID()+'.mp4';
  let allow=true,checks=0,reads=0;
  const app=async(url,opts)=>{
    checks++;
    assert.equal(url.pathname,'/api/videos/delivery-info');assert.equal(url.searchParams.get('post'),post);
    assert.equal(opts.headers.cookie,'workspace=sample');assert.equal(opts.headers['X-Video-Edge-Key'],'test');
    return allow?Response.json({storage:'r2',key,size:4}):new Response(null,{status:404});
  };
  const binding={async get(object,opts){
    assert.equal(object,key);assert.deepEqual(opts.range,{offset:1,length:2});reads++;
    return {size:4,body:new Response('bc').body};
  }};
  const req=new Request('https://app.example.com/media/video/'+post,{headers:{cookie:'workspace=sample',range:'bytes=1-2'}});
  const config={APP_ORIGIN:'https://app.example.com',SOCIAL_MEDIA:binding,VIDEO_EDGE_SECRET:'test'};
  const good=await deliver(req,config,app);
  assert.equal(good.status,206);assert.equal(good.headers.get('content-range'),'bytes 1-2/4');assert.equal(await good.text(),'bc');
  allow=false;assert.equal((await deliver(req,config,app)).status,404);assert.equal(checks,2);assert.equal(reads,1);
});
