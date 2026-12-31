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
function fixture(t,now=Date.now){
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
  const media=generation(db,{product,ai,provider,routing,active,now,capacity:async()=>({generate:1}),transport:async(url,opts)=>{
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

test('provider failures are classified once, with no response data in member or operator history',async t=>{
  const {media,db,provider,start,relay,finish}=fixture(t);
  let invoked=0;
  provider.generate=async()=>{
    invoked++;
    throw Object.assign(Error('sensitive provider message'),{problem:'credit'});
  };
  await start(data());await assert.rejects(relay());await finish();
  const list=await media.list(a),report=await media.admin(admin);
  assert.equal(invoked,1);
  assert.equal(list.remaining.image,1);
  assert.equal(list.items[0].failure,'credit');
  assert.equal(report.failures[0].reason,'credit');
  assert.ok(!JSON.stringify([list,report]).includes('sensitive'));
  db.exec('DELETE FROM creation_errors');
  assert.equal((await media.list(a)).items[0].failure,'unconfirmed');
  db.exec('DELETE FROM token_calls');
  assert.equal((await media.list(a)).items[0].failure,'no_reservation');
});
test('only text-capable media routes are selected and inline provider files are verified',async()=>{
  let status=200;
  const provider=mediaProvider(gateway,'token',async(url,{method})=>{
    if(method==='GET')return Response.json({data:[{id:'a/img2img'},{id:'a/x',input_modalities:['image']},
      {id:'b/edit-photo'},{id:'a/image',media_capabilities:{image_required:true}},
      {id:'c/fast',input_modalities:['text','image']}]});
    return Response.json({data:[{b64_json:'data:image/png;base64,'+png.toString('base64')}]},{status});
  });
  assert.deepEqual(await provider.catalog('image'),['c/fast']);
  const run=()=>provider.generate('image','c/fast','sunrise',AbortSignal.timeout(2000));
  assert.deepEqual((await run()).bytes,png);
  for(const [code,problem] of [[403,'authorization'],[402,'credit'],[429,'rate'],[422,'rejected'],[500,'provider']]){
    status=code;await assert.rejects(run(),{problem});
  }
});
test('GPT Image accepts the native payload, other image routes keep their explicit format',async()=>{
  const calls=[];
  const provider=mediaProvider(gateway,'token',async(url,{body})=>{
    assert.equal(url,'http://127.0.0.1:24128/v1/images/generations');
    calls.push(JSON.parse(body));
    return Response.json({data:[{b64_json:png.toString('base64')}],usage:{total_tokens:43}});
  });
  const models=['openai/gpt-image-1-mini','openai/gpt-image-1.5','gpt-image-2','route/dall-e-3'];
  for(const model of models){
    const result=await provider.generate('image',model,'quiet river',AbortSignal.timeout(3000));
    assert.deepEqual(result.bytes,png);
    assert.equal(result.usage.total_tokens,43);
  }
  assert.deepEqual(calls,models.map((model,i)=>({model,prompt:'quiet river',n:1,...(i===3?{response_format:'b64_json'}:{})})));
});
test('video routes send only supported fields and classify provider errors without retry or raw text',async()=>{
  const payloads=[];
  let status=502,code='VIDEO_ARTIFACT_UNAVAILABLE',message='private signed URL';
  const service=mediaProvider(gateway,'token',async(url,opts)=>{
    assert.equal(url,'http://127.0.0.1:24128/v1/videos/generations');
    payloads.push(JSON.parse(opts.body));
    return Response.json({error:{code,message}},{status});
  });
  const model='veoaifree-web/veo',prompt='a small boat';
  async function check(problem,id=model){
    const n=payloads.length;
    await assert.rejects(service.generate('video',id,prompt,AbortSignal.timeout(2000)),e=>
      e.problem===problem&&!JSON.stringify(e).includes('private')&&!e.message.includes('private'));
    assert.equal(payloads.length,n+1);
  }
  await check('artifact');
  assert.deepEqual(payloads[0],{model,prompt});
  code='VIDEO_ARTIFACT_NOT_READY';await check('pending');
  code='VIDEO_ARTIFACT_URL_BLOCKED';await check('download');
  status=401;code='authentication_required';await check('login');
  status=400;code='billing_hard_limit_reached';await check('credit');
  code='unknown_parameter';await check('parameter','api/t2v');
  assert.deepEqual(payloads.at(-1),{model:'api/t2v',prompt,duration:5});
  status=502;code='private-details';await check('upstream');
  message='x'.repeat(18000);code='authentication_required';await check('upstream');
});
test('automatic routing prefers an API over a web session and respects an explicit admin selection',async t=>{
  const {media,provider}=fixture(t);
  const web='veoaifree-web/veo',api='api/fast-video';
  provider.catalog=async kind=>kind==='video'?[web,api]:['openai/gpt-image-1-mini'];
  assert.equal((await media.admin(admin)).selected.video,api);
  await media.save(admin,{kind:'video',version:1,route:web});
  assert.equal((await media.admin(admin)).selected.video,web);
  assert.ok(!JSON.stringify(await media.list(a)).includes('veoaifree'));
  const standalone=fixture(t);
  standalone.provider.catalog=async()=>[web];
  assert.equal((await standalone.media.admin(admin)).selected.video,web);
});
test('auto prefers the connected GPT Image 2 over stale mini or anonymous queues and requests one economical result',async t=>{
  const {media,provider}=fixture(t,()=>Date.UTC(2026,11,20));
  provider.catalog=async()=>['aihorde/A','openai/dall-e-3','openai/gpt-image-1-mini','openai/gpt-image-2'];
  const route=(await media.admin(admin)).selected.image;
  assert.equal(route,'openai/gpt-image-2');
  let body;
  await mediaProvider(gateway,'token',async(url,opts)=>{
    body=JSON.parse(opts.body);
    return Response.json({data:[{b64_json:png.toString('base64')}]});
  }).generate('image',route,'boat',AbortSignal.timeout(3000));
  assert.deepEqual(body,{model:route,prompt:'boat',n:1,quality:'low',size:'1024x1024'});
  await media.save(admin,{kind:'image',version:1,route:'openai/gpt-image-1-mini'});
  assert.equal((await media.admin(admin)).selected.image,'openai/gpt-image-1-mini');
});
test('web video login failure cools down both aliases without retrying or blocking a connected API',async t=>{
  const {media,db,provider,start}=fixture(t);
  const web='veoaifree-web/veo',list=['veo-free/veo',web];
  provider.catalog=async kind=>kind==='video'?list:['openai/gpt-image-2'];
  db.prepare("INSERT INTO creations VALUES ('v','a','r','video','example','demo',?,'failed',?,NULL,NULL,NULL)").run(web,Date.now());
  db.exec("INSERT INTO creation_errors VALUES('v','login')");
  assert.equal((await media.list(b)).available.video,false);
  await assert.rejects(start(data('video')),{status:503});
  db.exec("UPDATE creations SET created=created-960000");
  assert.equal((await media.list(b)).available.video,true);
  db.exec("UPDATE creations SET created=created+960000");
  list.push('api/fast-video');
  assert.equal((await media.admin(admin)).selected.video,'api/fast-video');
  await media.save(admin,{kind:'video',version:1,route:web});
  assert.equal((await media.admin(admin)).selected.video,web);
});
test('a stale image catalog never causes a silent switch to a volunteer queue or retired route',async t=>{
  let clock=Date.UTC(2027,1,9);
  const {media,provider}=fixture(t,()=>clock);
  const routes=['aihorde/A','openai/dall-e-3','openai/gpt-image-1-mini','openai/gpt-image-1.5','openai/gpt-image-2'];
  provider.catalog=async kind=>kind==='image'?routes:['api/t2v'];
  assert.equal((await media.admin(admin)).selected.image,'openai/gpt-image-2');
  clock=Date.UTC(2027,1,10);
  assert.equal((await media.list(a)).available.image,false);
  assert.equal((await media.list(a)).available.video,true);
  routes.push('openai/gpt-image-2.6-flare');
  const route=(await media.admin(admin)).selected.image;
  assert.equal(route,'openai/gpt-image-2.6-flare');
  await mediaProvider(gateway,'token',async(url,opts)=>{
    assert.deepEqual(JSON.parse(opts.body),{model:route,prompt:'port',n:1,size:'1024x1024',quality:'low'});
    return Response.json({data:[{b64_json:png.toString('base64')}]});
  }).generate('image',route,'port',AbortSignal.timeout(3000));
});

test('restricted plans reject unpriced media before any dispatch and hide unavailable actions',async t=>{
  const {media,db,product,start,calls}=fixture(t);
  db.prepare('INSERT INTO free_plans(plan) VALUES(?)').run(product.entitlement('a').code);
  const status=await media.list(a);
  assert.equal(status.available.image,false);
  assert.equal(status.remaining.video,0);
  await assert.rejects(start(data()),{status:403});
  assert.equal(calls.length,0);
  assert.equal(db.prepare('SELECT count(*) n FROM creations').get().n,0);
});
