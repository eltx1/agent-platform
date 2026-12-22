import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {linkedHomes,interfaceDigest,viewSignals} from '../lib/interface-delivery.mjs';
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
  const env={TRIGGER_REVISION:sha,REPO_READ_TOKEN:'fixture',RELEASE_RECEIPT_SIGNING_KEY:privateKey.export({format:'der',type:'pkcs8'}).toString('base64url')};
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
