import {subscriptionEvents} from '../lib/subscriptions.mjs';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {platform} from '../lib/platform.mjs';
import {aiControl} from '../lib/ai-control.mjs';
import {ensureOperations} from '../lib/operations.mjs';
import {generation} from '../lib/generation.mjs';
import {mediaProvider,detectMedia} from '../lib/media-provider.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const sha=value=>createHash('sha256').update(value).digest('hex');
const gateway='http://127.0.0.1:24128/v1/chat/completions';
const a={id:'a'},b={id:'b'},admin={id:'admin'};
const data=(kind='image')=>({requestId:randomUUID(),kind,prompt:'A misty dawn over a river'});
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,handle TEXT UNIQUE);
    INSERT INTO users VALUES ('admin','owner'),('a','alice'),('b','bob');
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT,mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE inference_uses(user TEXT,period TEXT,state TEXT);
    CREATE TABLE posts(id TEXT PRIMARY KEY,user TEXT,body TEXT);`);
  const product=platform(db,7,'',{live:true,active:true});
  product.admin=u=>u.id===admin.id;
  const ai=aiControl(db,{model:'chat',admin:product.admin});
  ensureOperations(db);
  subscriptionEvents(db);
  const active=new Set(),calls=[];
  const routing={live:true,route:()=>({isolated:true,url:'http://127.0.0.1:24191/run',key:'tenant'})};
  const provider={catalog:async kind=>[kind+'/private-route'],generate:async(...args)=>{
    calls.push(args);
    return {mime:'image/png',bytes:png,usage:{prompt_tokens:18,completion_tokens:245}};
  }};
  let request,release;
  const pending=new Promise(resolve=>{release=resolve});
  const media=generation(db,{product,ai,provider,routing,active,capacity:async()=>({generate:1}),transport:async(url,opts)=>{
    assert.equal(url.pathname,'/generate');
    const {workspaceId,ticket}=JSON.parse(opts.body);
    assert.equal(opts.headers.Authorization,'Bearer tenant');
    request={socket:{remoteAddress:'127.0.0.1'},headers:{host:'127.0.0.1:24417','x-lord-owner':sha('lord-runtime-v1:'+workspaceId),authorization:'Bearer '+ticket}};
    return await pending;
  }});
  const start=(body,valid=()=>true)=>media.start(a,body,valid);
  const relay=async(overrides={})=>{
    const args={...request,headers:{...request.headers,...overrides}};
    let bytes;
    await media.relay(args,{writeHead(status,headers){assert.equal(status,200);assert.equal(headers['Content-Type'],'image/png')},end(value){bytes=value}});
    return bytes;
  };
  const finish=async(digest=sha(png))=>{release(Response.json({digest}));await Promise.all(active)};
  return {db,media,provider,product,calls,relay,start,finish};
}

test('member generation uses one owner-bound invocation, exact output receipt, quota and private byte ranges',async t=>{
  const {media,product,db,calls,relay,start,finish}=fixture(t);
  const payload=data();
  const result=await start(payload);
  assert.equal(result.state,'running');
  assert.equal((await start(payload)).id,result.id);
  await assert.rejects(start({...payload,prompt:'change'}),{status:409});
  await assert.rejects(start({...data(),model:'other'}),{status:400});
  await assert.rejects(relay({'x-lord-owner':sha('lord-runtime-v1:b')}),{status:404});
  const bytes=await relay();
  assert.deepEqual(bytes,png);
  await assert.rejects(relay(),{status:404});
  await finish();
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].slice(0,3),['image','image/private-route',payload.prompt]);
  const list=await media.list(a);
  assert.equal(list.items[0].state,'ready');
  assert(!JSON.stringify(list).includes('private-route'));
  assert.equal((await media.list(b)).items.length,0);
  assert.equal(product.entitlement('a').tokens.used,263);
  assert.equal(db.prepare('SELECT cost FROM ai_ledger').get().cost,null);
  const url=new URL('http://localhost/?id='+result.id);
  const serve=(user,range)=>{
    let status,body;
    media.serve(user,{headers:{range}},{writeHead(n){status=n;return this},end(v){body=v}},url);
    return [status,body];
  };
  assert.throws(()=>serve(b),{status:404});
  assert.equal(serve(a,'bytes=999-')[0],416);
  const [status,part]=serve(a,'bytes=2-8');
  assert.equal(status,206);assert.deepEqual(Buffer.from(part),png.subarray(2,9));
  assert.throws(()=>media.remove(b,result.id),{status:404});
  media.remove(a,result.id);
  assert.throws(()=>serve(a),{status:404});
  await assert.rejects(start(data()),{code:'media_limit'});
});

test('revocation, missing providers, admin controls and mismatched OpenClaw results fail closed',async t=>{
  const {media,db,relay,start,finish,calls}=fixture(t);
  await assert.rejects(media.admin(a),{status:403});
  const update={plan:'Starter',voice:false,image:0,video:1,version:1};
  await assert.rejects(media.save(a,update),{status:403});
  await start(data());
  await media.save(admin,update);
  await assert.rejects(media.save(admin,update),{status:409});
  assert.equal(media.voice('Starter'),false);
  await assert.rejects(relay(),{status:403});await finish();
  assert.equal(calls.length,0);
  await assert.rejects(start(data()),{status:403});
  await assert.rejects(media.save(admin,{kind:'video',route:'unknown',version:1}),{status:400});
  await media.save(admin,{kind:'video',route:'off',version:1});
  await assert.rejects(start(data('video')),{code:'media_unavailable'});
  assert.equal(db.prepare('SELECT count(*) n FROM token_calls').get().n,0);
  const other=fixture(t);
  await other.start(data());await other.relay();await other.finish(sha('different'));
  assert.equal((await other.media.list(a)).items[0].state,'failed');
  assert.equal(other.db.prepare('SELECT data FROM creations').get().data,null);
});

test('generation does not expose credentials, accept redirects, active documents or arbitrary URLs',async()=>{
  const calls=[];
  let reply={data:[{b64_json:png.toString('base64')}]};
  const transport=async(url,opts)=>{
    calls.push(url);
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers.Authorization,'Bearer private-key');
    return Response.json(opts.method==='POST'?reply:{data:[{id:'demo/image'},{id:'private-key'},{id:'sk-private'},{id:'other',type:'video'}]});
  };
  const service=mediaProvider(gateway,'private-key',transport);
  assert.deepEqual(await service.catalog('image'),['demo/image']);
  const generate=()=>service.generate('image','demo/image','sunset',AbortSignal.timeout(3000));
  assert.deepEqual((await generate()).bytes,png);
  for(const url of ['https://localhost/file','http://127.0.0.1:24128/v1/models','file:///etc/passwd','https://fal.media.evil.test/test']){
    reply={data:[{url}]};await assert.rejects(generate());
  }
  assert(calls.every(x=>x==='http://127.0.0.1:24128/v1/images/generations'));
  assert.throws(()=>detectMedia('video',png));
  assert.throws(()=>detectMedia('image',Buffer.from('<svg onload="alert(0)"></svg>'.repeat(3))));
  await assert.rejects(mediaProvider('https://other.test','private-key',transport).catalog('image'));
});

test('parallel generation allows separate owners but limits videos and duplicate work',async t=>{
  const {media,start,finish}=fixture(t);
  await start(data('video'));
  await assert.rejects(start(data()),{code:'media_busy'});
  await assert.rejects(media.start(b,data('video'),()=>true),{code:'media_busy'});
  assert.equal((await media.start(b,data(),()=>true)).state,'running');
  assert.equal((await media.list(a)).items.length,1);
  assert.equal((await media.list(b)).items.length,1);
  await finish();
});
