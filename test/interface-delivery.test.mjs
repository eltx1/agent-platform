import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {linkedHomes,interfaceFiles,interfaceDigest,viewSignals} from '../lib/interface-delivery.mjs';
import {monitor} from '../scripts/production-monitor.mjs';

const read=name=>readFileSync(new URL('../public/'+name,import.meta.url));
const rev='ab12'.repeat(4);
test('both languages and both membership states link to the same versioned interface',()=>{
  const source=read('index.html').toString();
  const full=source.replaceAll(/(src|href)="(\/[\w.-]+)"/g,'$1="$2?v='+rev+'"');
  const homes=new Map(['en','ar'].map(key=>[key,{guest:full,member:full}]));
  assert.equal(linkedHomes(homes,rev),true);
  homes.get('ar').member=full.replace('aurora.css','old.css');
  assert.equal(linkedHomes(homes,rev),false);
});
test('only current UI signals count and they retain no device data',()=>{
  const v=viewSignals(rev);
  const android={'user-agent':'Chrome Mobile AgentPlatformAndroid/2'};
  v.observe({...android,'x-lord-view':'old'});
  v.observe({'x-lord-view':rev});
  assert.deepEqual(v.read(),{android:false,web:false});
  v.observe({...android,'x-lord-view':rev});
  assert.deepEqual(v.read(),{android:true,web:false});
  v.observe({'user-agent':'Browser','x-lord-view':rev});
  assert.deepEqual(v.read(),{android:true,web:true});
});
test('monitor fails on missing or changed UI files even with identical web and worker SHAs',async()=>{
  const {privateKey}=generateKeyPairSync('ed25519');
  const sha='a'.repeat(40);
  const env={GITHUB_SHA:sha,TRIGGER_REVISION:sha,REPO_READ_TOKEN:'fixture',RELEASE_RECEIPT_SIGNING_KEY:privateKey.export({format:'der',type:'pkcs8'}).toString('base64url')};
  const verify=digest=>monitor(env,async url=>{
    if(url.startsWith('https://api.github.com/'))return Response.json({object:{sha}});
    const headers=new Headers({'cache-control':'no-store'});
    if(digest)headers.set('x-lord-interface',digest);
    return Response.json({web:sha,worker:sha,aligned:true},{headers});
  });
  await verify(interfaceDigest(read));
  await assert.rejects(verify(null),/interface does not match/);
  await assert.rejects(verify(interfaceDigest(name=>name==='aurora.css'?Buffer.from('outdated'):read(name))),/interface does not match/);
});

test('manual checks and delayed pushes verify only the promoted sources and recheck the ref last',async()=>{
  const {privateKey}=generateKeyPairSync('ed25519');
  const sha='a'.repeat(40),newer='b'.repeat(40);
  const env={GITHUB_SHA:newer,REPO_READ_TOKEN:'fixture',LORD_CF_ACCESS_CLIENT_ID:'id',LORD_CF_ACCESS_CLIENT_SECRET:'secret',
    RELEASE_RECEIPT_SIGNING_KEY:privateKey.export({format:'der',type:'pkcs8'}).toString('base64url')};
  const base='https://api.github.com/repos/eltx1/agent-platform/';
  const bytes=name=>name==='aurora.css'?Buffer.from('promoted stylesheet'):read(name);
  const promoted=interfaceDigest(bytes);
  const verify=async({trigger='',digest=promoted,final=sha,missing=false}={})=>{
    const files=new Set();
    let refs=0;
    await monitor({...env,TRIGGER_REVISION:trigger},async(url,options)=>{
      if(url==='https://lordai.net/api/ops/release-receipt'){
        assert.match(options.headers.Authorization,/^LordReceipt /);
        return Response.json({web:sha,worker:sha,aligned:true},{headers:{'cache-control':'no-store','x-lord-interface':digest}});
      }
      assert.equal(options.headers.Authorization,'Bearer fixture');
      assert.equal(options.headers['CF-Access-Client-Secret'],undefined);
      assert.equal(options.redirect,'error');
      if(url===base+'git/ref/heads/release/staging'){
        if(++refs===2)assert.equal(files.size,interfaceFiles.length);
        return Response.json({object:{sha:refs===1?sha:final}});
      }
      assert.equal(options.headers.Accept,'application/vnd.github.raw+json');
      const name=url.split('/').pop().split('?')[0];
      assert.equal(url,base+'contents/public/'+name+'?ref='+sha);
      files.add(name);
      if(missing&&name==='app.js')return new Response(null,{status:404});
      return new Response(bytes(name));
    });
    assert.equal(refs,2);
  };
  await verify();
  await verify({trigger:sha});
  await assert.rejects(verify({digest:interfaceDigest(read)}),/interface does not match/);
  await assert.rejects(verify({final:newer}),/changed during/);
  await assert.rejects(verify({missing:true}),/files are unavailable/);
});

test('the receipt covers each voice, editorial, browser and video entry point',()=>{
  const expected=interfaceDigest(read);
  for(const path of ['agent-runs.js','agent-intent.js','studio.js','task-space.js','voice.js','voice-pcm.js','creative.css','creative.js','video-analysis.js','video-sample.js','offline-speech.js','transcription-worker.js']){
    assert.notEqual(interfaceDigest(name=>name===path?Buffer.from('other build'):read(name)),expected,path);
  }
});
