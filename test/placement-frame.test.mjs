import {test} from 'node:test';
import assert from 'node:assert/strict';
import {placementFrame,publisherOrigin} from '../lib/placement-frame.mjs';
import {runInNewContext} from 'node:vm';
const origin='https://lordai.net';
function frame({path='/1234567/lordai',surface='web',slot='feed',site='same-site',dest='iframe',
                host='www.lordai.net',owner=origin,method='GET'}={}){
  const res={writeHead(code,headers){Object.assign(this,{code,headers})},end(body){this.body=body}};
  const req={method,headers:{host,'sec-fetch-dest':dest,'sec-fetch-site':site}};
  placementFrame(res,req,{delivery:(user,channel)=>{
    assert.equal(user,null);assert.equal(channel,surface);
    return {enabled:!!path,feed:path,rail:path};
  }},new URLSearchParams({surface,slot,unit:'/123/fake'}),owner);
  return res;
}
test('rejects the account host, unknown deployments and unrelated requests',()=>{
  for(const options of [{dest:'document'},{site:'cross-site'},{site:'same-origin'},{slot:'inbox'},
     {surface:'ios'},{surface:'android'},{host:'lordai.net'},{host:'www.lordai.net.evil.test'},
     {host:''},{method:'POST'},{owner:'https://other.test'},{owner:'https://www.lordai.net'}])
    assert.equal(frame(options).code,404);
  assert.equal(frame({path:''}).code,204);
  assert.equal(publisherOrigin('https://lordai.net'),'https://www.lordai.net');
  assert.equal(publisherOrigin('http://lordai.net'),null);
  assert.equal(frame({owner:'http://127.0.0.1:4173',host:'localhost:4173',site:'cross-site'}).code,200);
});
test('the cross-origin sandbox uses limited ads and server-selected paths only',()=>{
  for(const channel of ['web','pwa']){
    const {code,headers,body}=frame({surface:channel});
    assert.equal(code,200);
    assert.equal(headers['Referrer-Policy'],'no-referrer');
    assert.equal(headers['Cache-Control'],'private, no-store');
    const csp=headers['Content-Security-Policy'];
    assert.ok(csp.includes('sandbox allow-scripts allow-same-origin'));
    assert.ok(csp.includes('frame-ancestors https://lordai.net;'));
    const nonce=csp.match(/nonce-([^']+)/)[1];
    assert.notEqual(nonce,frame().headers['Content-Security-Policy'].match(/nonce-([^']+)/)[1]);
    assert.equal(body.split('nonce="'+nonce+'"').length,2);
    assert.match(body,/limitedAds:true/);
    assert.ok(body.includes('/1234567/lordai'));
    assert.doesNotMatch(body,/document\.cookie|fake|<script[^>]*src=/);
  }
  assert.doesNotMatch(frame({slot:'rail'}).body,/320,50/);
  assert.doesNotMatch(frame({path:'</script><script>oops'}).body,/<script>oops/);
});
test('only the exact parent and matching unit can start the isolated tag once',()=>{
  const script=frame().body.match(/<script[^>]*>([\s\S]+?)<\/script>/)[1];
  const scripts=[],messages=[];
  let listener;
  const parent={postMessage:(data,target)=>messages.push([data.type,target])};
  function boot(host){
    runInNewContext(script,{window:{},parent,location:{origin:host},innerWidth:320,
      document:{head:{append:script=>scripts.push(script.src)},createElement:()=>({})},
      addEventListener:(type,fn)=>{listener=fn},removeEventListener:()=>{listener=null}});
  }
  boot(origin);assert.equal(listener,undefined);assert.equal(messages.length,0);
  boot('https://www.lordai.net');
  assert.deepEqual(messages,[['lord-ready',origin]]);
  const event={origin,source:parent,data:{type:'lord-start',unit:'/1234567/lordai'}};
  for(const forged of [{origin:'null'},{origin:'https://blog.lordai.net'},{source:{}},
       {data:{type:'lord-start',unit:'/12345/other'}},{data:{type:'unknown',unit:event.data.unit}}])
    listener({...event,...forged});
  assert.deepEqual(scripts,[]);
  listener(event);assert.equal(listener,null);
  assert.deepEqual(scripts,['https://pagead2.googlesyndication.com/tag/js/gpt.js']);
});

import {checkPage,probeStatus} from '../lib/placement-health.mjs';
test('connectivity tests never load tags or inspect accounts, and identify the stage reached',()=>{
  const req={method:'GET',headers:{host:'lordai.net'}};
  const res={writeHead(code,headers){Object.assign(this,{code,headers})},end(body){this.body=body}};
  const check=(host,site,expected)=>{
    checkPage(res,req,origin,publisherOrigin(origin));
    assert.equal(res.code,200);
    assert.equal(res.headers['Cache-Control'],'private, no-store');
    const id=res.body.match(/probe=([a-f0-9]{32})/)[1];
    assert.equal(probeStatus(id),'waiting');
    assert.doesNotMatch(res.body,/googlesyndication|googletag|lord-start|document\.cookie/);
    placementFrame(res,{method:'GET',headers:{host,'sec-fetch-dest':'iframe','sec-fetch-site':site}},
        {delivery:()=>assert.fail('no inventory lookup in the diagnostic')},
        new URLSearchParams({surface:'web',slot:'rail',probe:id}),origin);
    assert.equal(probeStatus(id),expected);
    if(expected==='served'){
      assert.equal(res.code,200);
      assert.match(res.body,/lord-probe/);
      assert.doesNotMatch(res.body,/googlesyndication|googletag|lord-start/);
    }else assert.equal(res.code,404);
  };
  check('www.lordai.net','same-site','served');
  check('lordai.net','same-site','host');
  check('www.lordai.net','cross-site','metadata');
  assert.equal(probeStatus('unknown'),'expired');
  placementFrame(res,{method:'GET',headers:{host:'www.lordai.net','sec-fetch-dest':'iframe','sec-fetch-site':'same-site'}},
      {},new URLSearchParams({surface:'web',slot:'rail',probe:"</script>"}),origin);
  assert.equal(res.code,404);
});

test('first-party receipt distinguishes a blocked frame, failed request, and expired test',async()=>{
  const res={writeHead(){},end(text){this.text=text}};
  checkPage(res,{method:'GET',headers:{host:'lordai.net'}},origin,publisherOrigin(origin));
  const script=res.text.match(/<script[^>]*>([\s\S]+?)<\/script>/)[1];
  async function simulate(response,expected,language='en',directive=null){
    let tick,onPolicy,calls=0;
    const output={dataset:{}},frame={isConnected:true,remove(){this.isConnected=false}};
    const document={documentElement:{},querySelector:s=>s==='iframe'?frame:s==='output'?output:{},
      addEventListener:(name,fn)=>{if(name==='securitypolicyviolation')onPolicy=fn}};
    runInNewContext(script,{document,navigator:{language},AbortSignal,
      setTimeout:fn=>{tick=fn},clearTimeout(){},addEventListener(){},
      fetch:async(path,options)=>{
        calls++;
        assert.equal(new URL(path,origin).href,origin+'/api/ads/placement-check?id='+new URL(frame.src).searchParams.get('probe'));
        assert.equal(options.mode,'same-origin');
        assert.equal(options.credentials,'same-origin');
        assert.equal(options.redirect,'error');
        return response;
      }});
    if(directive)onPolicy({effectiveDirective:directive,disposition:'enforce'});
    if(frame.isConnected)await tick();
    assert.equal(calls,directive==='frame-src'?0:1);
    assert.equal(output.dataset.ok,'false');
    assert.match(output.textContent,expected);
  }
  await simulate(new Response('',{status:403}),/HTTP 403/);
  await simulate(new Response('',{status:403,headers:{'cf-mitigated':'challenge'}}),/requires verification/);
  await simulate(Response.json({stage:'expired'}),/receipt expired/);
  await simulate(Response.json({stage:'waiting'}),/لم يصل للتطبيق/,'ar','script-src');
  await simulate(new Response('<html>'),/Could not read/);
  await simulate(null,/security policy blocked/,'en','frame-src');
});
