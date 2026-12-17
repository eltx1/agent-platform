import {test} from 'node:test';
import assert from 'node:assert/strict';
import {placementFrame} from '../lib/placement-frame.mjs';
const origin='https://lordai.net';
function frame({path='/1234567/lordai',surface='web',slot='feed',site='same-origin',dest='iframe'}={}){
  const res={writeHead(code,headers){Object.assign(this,{code,headers})},end(body){this.body=body}};
  const req={method:'GET',headers:{'sec-fetch-dest':dest,'sec-fetch-site':site}};
  placementFrame(res,req,{delivery:()=>({enabled:!!path,feed:path,rail:path})},
    {handle:'private-test-handle'},new URLSearchParams({surface,slot,unit:'/123/fake'}),origin);
  return res;
}
test('rejects unframed and unrelated requests, accepts only public web inventory',()=>{
  for(const options of [{dest:'document'},{site:'cross-site'},{slot:'inbox'},{surface:'ios'},{surface:'android'}])
    assert.equal(frame(options).code,404);
  assert.equal(frame({path:''}).code,204);
});
test('tag is contained, uses limited ads, and cannot receive a unit or account from the query string',()=>{
  for(const channel of ['web','pwa']){
    const {code,headers,body}=frame({surface:channel});
    assert.equal(code,200);
    assert.equal(headers['Referrer-Policy'],'no-referrer');
    const csp=headers['Content-Security-Policy'];
    assert.ok(csp.includes('sandbox allow-scripts'));
    assert.ok(!csp.includes('allow-same-origin'));
    const nonce=csp.match(/nonce-([^']+)/)[1];
    assert.notEqual(nonce,frame().headers['Content-Security-Policy'].match(/nonce-([^']+)/)[1]);
    assert.equal(body.split('nonce="'+nonce+'"').length,3);
    assert.ok(body.includes('https://pagead2.googlesyndication.com/tag/js/gpt.js'));
    assert.match(body,/limitedAds:true/);
    assert.ok(body.includes('/1234567/lordai'));
    assert.doesNotMatch(body,/private-test-handle|fake/);
  }
  assert.doesNotMatch(frame({slot:'rail'}).body,/320,50/);
});
