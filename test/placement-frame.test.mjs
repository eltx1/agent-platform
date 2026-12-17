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
