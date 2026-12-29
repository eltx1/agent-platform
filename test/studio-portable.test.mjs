import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Script,runInNewContext} from 'node:vm';
import {crc32,inflateSync} from 'node:zlib';
import {appHTML,fromBrief} from '../public/interactive-app.js';
import {webProject,desktopProject,appIcon} from '../lib/studio-portable.mjs';

const id='app12345678';
const spec=fromBrief('اعمل تطبيق متعدد الصفحات للمهام والمخزون',ar=>ar);
spec.title='قائمتي </script><img src=x> & $1';
const html=appHTML(JSON.stringify(spec),undefined,id);
const web=webProject(spec,id,html);

test('PWA retains nonce boundaries and supplies installable scoped icons',()=>{
  const manifest=JSON.parse(web['manifest.webmanifest']);
  assert.equal(manifest.name,spec.title);
  assert.equal(manifest.dir,'rtl');
  assert.equal(manifest.id,'./'+id);
  assert.equal(manifest.scope,'./');
  assert.equal(manifest.start_url,'./index.html');
  assert.equal(manifest.display,'standalone');
  assert.match(web['index.html'],/worker-src 'self'/);
  assert.match(web['index.html'],/script-src 'nonce-/);
  assert.match(web['index.html'],/serviceWorker\.register\('\.\/sw\.js'\)/);
  assert.doesNotMatch(web['index.html'],/<img src|unsafe-inline|unsafe-eval/);
  assert.doesNotMatch(html,/serviceWorker/);
  assert.deepEqual(manifest.icons.map(i=>i.sizes),['192x192','512x512']);
  for(const {src,sizes} of manifest.icons){
    const buf=Buffer.from(web[src.slice(2)]),size=parseInt(sizes,10);
    assert.equal(buf.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.equal(buf.readUInt32BE(16),size);
    assert.equal(buf.readUInt32BE(20),size);
    const chunks={};
    for(let i=8;i<buf.length;){
      const end=i+8+buf.readUInt32BE(i);
      chunks[buf.toString('ascii',i+4,i+8)]=buf.subarray(i+8,end);
      assert.equal(crc32(buf.subarray(i+4,end)),buf.readUInt32BE(end));
      i=end+4;
    }
    assert.equal(inflateSync(chunks.IDAT).length,size*(1+size/8));
  }
  assert.throws(()=>appIcon(4096));
});

test('PWA caches only its own shell and keeps adjacent projects intact',async()=>{
  const scope='https://example.com/one/',events={},saved=new Map();
  const older='studio|'+scope+'|old',other='studio|'+scope+'two/|old';
  saved.set(older,[]);saved.set(other,[]);
  const caches={
    keys:async()=>[...saved.keys()],delete:async key=>saved.delete(key),
    open:async key=>({
      addAll:async urls=>saved.set(key,[...urls]),
      match:async url=>saved.get(key).includes(url)?'cached':null
    })
  };
  const self={registration:{scope},clients:{claim(){}},addEventListener:(k,fn)=>events[k]=fn};
  runInNewContext(web['sw.js'],{self,caches,URL});
  let waiting;
  for(const stage of ['install','activate']){
    events[stage]({waitUntil:job=>waiting=job});
    await waiting;
  }
  assert.ok(saved.has(other)&&!saved.has(older));
  assert.deepEqual([...saved.values()].at(-1).sort(),['icon-192.png','icon-512.png','index.html','manifest.webmanifest'].map(f=>scope+f));
  const lookup=(url,method='GET')=>{
    let response;
    events.fetch({request:{url,method},respondWith:job=>response=job});
    return response;
  };
  assert.equal(await lookup(scope),'cached');
  assert.equal(await lookup(scope+'index.html'),'cached');
  assert.equal(lookup(scope+'index.html','POST'),undefined);
  assert.equal(lookup(scope+'two/index.html'),undefined);
  assert.equal(lookup('https://other.example/index.html'),undefined);
});

test('local PWA launch serves just the packaged assets on the loopback address',{timeout:30000},async t=>{
  const folder=await mkdtemp(join(tmpdir(),'studio-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await Promise.all(Object.entries(web).map(([path,data])=>writeFile(join(folder,path),data)));
  const server=spawn(process.execPath,[join(folder,'start.mjs')],{env:{...process.env,PORT:'0'}});
  t.after(()=>server.kill());
  const [printed]=await once(server.stdout,'data');
  const root=printed.toString().trim();
  assert.match(root,/^http:\/\/127\.0\.0\.1:\d+\/$/);
  const page=await fetch(root);
  assert.equal(await page.text(),web['index.html']);
  assert.equal(page.headers.get('x-frame-options'),'DENY');
  assert.equal((await fetch(root+'manifest.webmanifest')).headers.get('content-type'),'application/manifest+json');
  for(const path of ['start.mjs','README.txt','constructor','../package.json','sw.js?x=1'])
    assert.equal((await fetch(root+path)).status,404);
  assert.equal((await fetch(root,{method:'POST'})).status,404);
});

test('desktop export pins free tooling and keeps model text out of the privileged process',()=>{
  const files=desktopProject(spec,id,html);
  const pkg=JSON.parse(files['package.json']);
  assert.equal(pkg.name,'studio-'+id);
  for(const version of Object.values(pkg.devDependencies))assert.match(version,/^\d+\.\d+\.\d+$/);
  assert.equal(files['index.html'],html);
  assert.equal(files['main.cjs'],desktopProject({...spec,title:'different'},id,html)['main.cjs']);
  const main=files[pkg.main];
  assert.doesNotThrow(()=>new Script(main));
  assert.match(main,/sandbox:true,contextIsolation:true,nodeIntegration:false/);
  assert.match(main,/cancel:details.url!==home/);
  assert.match(main,/setWindowOpenHandler.*deny/);
  assert.doesNotMatch(main,/loadFile|file:\/\/|https?:|preload|eval\(/);
  for(const project of [desktopProject,webProject]){
    for(const key of ['../oops',[id],id+'\n'])assert.throws(()=>project(spec,key,html));
    assert.throws(()=>project(spec,id,''));
  }
});
