import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readdir,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Writable} from 'node:stream';
import {speechDelivery} from '../lib/speech-delivery.mjs';
import {speechAssets} from '../lib/speech-assets.mjs';
import {speechDownloadMB,speechEnhancedMB} from '../public/offline-speech.js';

const body=Buffer.from('local test data');
const asset={url:'https://huggingface.co/fixture',size:body.length,
  sha256:createHash('sha256').update(body).digest('hex'),type:'application/octet-stream'};
const assets={'fixture.bin':asset};
function reply(){
  const chunks=[];
  const res=new Writable({write(chunk,encoding,done){chunks.push(chunk);done()}});
  res.writeHead=(status,headers)=>Object.assign(res,{status,headers});
  res.body=()=>Buffer.concat(chunks);
  return res;
}
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'speech-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
test('speech delivery coalesces cold starts and revalidates disk cache when changed',async t=>{
  let calls=0;
  const directory=await fixture(t);
  const get=speechDelivery(directory,{assets,request:async(url,opts)=>{
    assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'manual');
    assert.deepEqual(Object.keys(opts.headers),['accept-encoding']);
    calls++;
    if(url.hostname==='huggingface.co')return Response.redirect('https://us.aws.cdn.hf.co/storage');
    return new Response(body);
  }});
  const a=reply(),b=reply();
  assert.deepEqual(await Promise.all([get('fixture.bin',a),get('fixture.bin',b)]),[true,true]);
  for(const res of [a,b]){
    assert.equal(res.status,200);assert.deepEqual(res.body(),body);
    assert.equal(res.headers['Content-Length'],body.length);
    assert.match(res.headers['Cache-Control'],/private/);
    assert.equal(res.headers['Cross-Origin-Resource-Policy'],'same-origin');
  }
  await get('fixture.bin',reply());assert.equal(calls,2);
  await writeFile(join(directory,'fixture.bin'),Buffer.alloc(body.length));
  await get('fixture.bin',reply());assert.equal(calls,4);
  const restart=speechDelivery(directory,{assets,request:()=>assert.fail('must read from cache')});
  await restart('fixture.bin',reply());
  assert.deepEqual(await readdir(directory),['fixture.bin']);
});
test('unknown assets, external redirects and invalid responses never reach the browser',async t=>{
  const directory=await fixture(t);
  for(const response of [Response.redirect('https://example.org/'),Response.redirect('https://host.hf.co.example.org/'),
    Response.redirect('http://us.aws.cdn.hf.co/'),new Response(body,{status:206}),new Response(body.subarray(1)),
    new Response(Buffer.alloc(body.length)),new Response(Buffer.alloc(body.length+1))]){
    let calls=0;
    const get=speechDelivery(directory,{assets,request:async()=>{calls++;return response}});
    for(const name of ['__proto__','../fixture.bin','toString','fixture.bin?x'])assert.equal(await get(name,reply()),false);
    assert.equal(calls,0);
    const res=reply();
    await assert.rejects(get('fixture.bin',res),/speech_asset/);
    await assert.rejects(get('fixture.bin',res),/cooldown/);
    assert.equal(calls,1);assert.equal(res.status,undefined);assert.deepEqual(await readdir(directory),[]);
  }
});
test('simultaneous invalid first chunks leave no delayed writes in the speech directory',async t=>{
  const directory=await fixture(t);
  const entries=Object.fromEntries(Array.from({length:24},(_,i)=>[i+'.bin',asset]));
  const get=speechDelivery(directory,{assets:entries,request:async()=>new Response(Buffer.alloc(body.length+1))});
  await Promise.all(Object.keys(entries).map(name=>assert.rejects(get(name,reply()),/speech_asset_size/)));
  assert.deepEqual(await readdir(directory),[]);
});
test('worker URLs and user-visible first download sizes match the pinned manifest',async()=>{
  const worker=await readFile(new URL('../public/transcription-worker.js',import.meta.url),'utf8');
  let common=0;
  for(const [name,a] of Object.entries(speechAssets)){
    assert.ok(name.includes(a.sha256.slice(0,8)));assert.ok(worker.includes(name));
    if(!name.endsWith('.bin'))common+=a.size;
    else assert.equal(Math.ceil((common+a.size)/1e6),name.startsWith('small-')?speechEnhancedMB:speechDownloadMB);
  }
});
