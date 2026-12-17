// Streamed into an empty CI container with docker exec. No browser debugging port.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {existsSync,readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';

const [mode,before,after,owner]=process.argv.slice(2);
assert.equal(process.env.LORD_EMPTY_CI_FIXTURE,'1');
assert.ok(['agent','private'].includes(mode)&&['alpha','beta'].includes(owner));
assert.ok([before,after].every(v=>['guest','manual',owner].includes(v)));
const initial=before==='guest'&&after===owner;
const file='/home/node/Downloads/fixture.txt';
if(initial)assert.ok(!existsSync(file),'Unexpected download in a fresh workspace');
else assert.equal(readFileSync(file,'utf8'),owner,'Owner download missing or mixed');

// Keep scheme, host and port identical across every cold start, including private mode.
// A fresh path prevents a tab left over from an earlier visit from satisfying the probe.
const host='127.0.0.1',port=18767,path='/'+randomUUID();
const result=Promise.withResolvers();
const page=`<!doctype html><meta charset="utf-8"><title>Disposable fixture</title>
<script>
(async()=>{
  const db=await new Promise((ok,fail)=>{
    const r=indexedDB.open('fixture',1);
    r.onupgradeneeded=()=>r.result.createObjectStore('rows');
    r.onsuccess=()=>ok(r.result); r.onerror=fail;
  });
  const cache=await caches.open('fixture');
  async function report(step){
    const idb=await new Promise((ok,fail)=>{
      const r=db.transaction('rows').objectStore('rows').get('marker');
      r.onsuccess=()=>ok(r.result); r.onerror=fail;
    });
    const cached=await cache.match('/marker');
    const state=[localStorage.getItem('marker'),idb,cached?await cached.text():null,
      document.cookie.includes('fixture=')];
    const response=await fetch(location.pathname+'/'+step,{method:'POST',body:JSON.stringify(state)});
    if(!response.ok)throw Error();
    return response.text();
  }
  const marker=await report('before');
  if(marker){
    localStorage.setItem('marker',marker);
    await new Promise((ok,fail)=>{
      const tx=db.transaction('rows','readwrite');
      tx.oncomplete=ok; tx.onabort=fail;
      tx.objectStore('rows').put(marker,'marker');
    });
    await cache.put('/marker',new Response(marker));
  }
  if(await report('after')){
    const link=document.createElement('a');
    link.href=location.pathname+'/download'; link.download='fixture.txt'; link.click();
  }
  db.close();
})().catch(()=>fetch(location.pathname+'/error'));
</script>`;
let step='before';
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  try{
    if(req.headers.host!==host+':'+port)return res.writeHead(403).end();
    if(req.url===path)return res.writeHead(200,{'Content-Type':'text/html'}).end(page);
    if(req.url===path+'/error')throw Error('Browser storage probe failed');
    if(req.url===path+'/download'&&step==='download'){
      res.writeHead(200,{'Content-Type':'text/plain','Content-Disposition':'attachment; filename="fixture.txt"'}).end(owner);
      result.resolve();
      return;
    }
    if(req.method!=='POST'||req.url!==path+'/'+step)return res.writeHead(404).end();
    const expected=step==='before'?before:after;
    const marker=expected==='guest'?null:expected;
    const cookie=/(?:^|;\s*)fixture=([^;]*)/.exec(req.headers.cookie||'')?.[1];
    let body='';
    for await(const chunk of req)body+=chunk;
    assert.deepEqual(JSON.parse(body),[marker,marker,marker,false],'Unexpected browser storage at '+step);
    assert.ok((cookie??null)===marker,'Unexpected persistent HttpOnly cookie at '+step);
    if(step==='before'){
      step='after';
      if(before===after)return res.end();
      res.setHeader('Set-Cookie','fixture='+after+'; Path=/; Max-Age=3600; SameSite=Strict; HttpOnly');
      return res.end(after);
    }
    step=initial?'download':'done';
    res.end(initial?'download':'');
    if(!initial)result.resolve();
  }catch(error){res.writeHead(500).end();result.reject(error)}
});
server.listen(port,host);
await once(server,'listening');
// A second invocation in private mode opens a tab in the running Xvfb browser.
// In agent mode start Chromium ourselves with the same production wrapper and profile.
const args=mode==='private'?['--new-tab']:['--disable-background-networking','--disable-sync'];
const browser=spawn('/usr/local/bin/browser.sh',[...args,'http://'+host+':'+port+path],{
  env:{DISPLAY:':91'},stdio:['ignore','ignore','inherit']
});
const exited=once(browser,'exit');
exited.then(([code])=>{
  if(mode==='agent'||code!==0)result.reject(Error('Chromium exited before completing the probe'));
},result.reject);
const deadline=setTimeout(()=>result.reject(Error('Timed out at '+step)),20000);
try{
  await result.promise;
  for(let i=0;initial&&!existsSync(file)&&i<50;i++)await delay(100);
  assert.equal(readFileSync(file,'utf8'),owner,'Unexpected same-name browser download');
  // Allow delayed DOM storage commits before shutting down the profile.
  if(before!==after)await delay(1500);
}finally{
  clearTimeout(deadline);
  server.close();
  server.closeAllConnections();
  if(mode==='agent')execFileSync('/usr/local/bin/close-browser.sh',{timeout:8000});
  const [code,signal]=await Promise.race([exited,delay(7000,null,{ref:false}).then(()=>{throw Error('Chromium shutdown timed out')})]);
  console.log('Chromium launcher exit',code,signal);
}
assert.ok(existsSync('/opt/lord/runtime/browser/openclaw/user-data/Local State'),'Missing persistent Chromium profile');
console.log('Chromium '+mode+' '+before+' → '+after+' passed');
