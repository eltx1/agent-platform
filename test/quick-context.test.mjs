import test from 'node:test';
import assert from 'node:assert/strict';
import {compactMessages,extractEvidence,routerStats} from '../infra/tenant/pilot/host-model.mjs';
import {backend} from '../lib/model-performance.mjs';
import {teamDigest} from '../infra/tenant/native-work.mjs';
import {prepareTogether} from '../infra/tenant/docker.mjs';
import {configFor} from '../infra/tenant/live/network.mjs';

test('parallel preparation waits for cleanup even when one resource fails',async()=>{
 const done=Promise.withResolvers(),started=[];
 const work=prepareTogether(async()=>{started.push(1);throw Error('volume')},async()=>{started.push(2);await done.promise;started.push(3)});
 await Promise.resolve();assert.deepEqual(started,[1,2]);done.resolve();
 await assert.rejects(work,/volume/);assert.deepEqual(started,[1,2,3]);
});
test('isolate pruning and preserve raw evidence for exact and later requests',()=>{
 const cfg=configFor('b'.repeat(64)).agents.defaults.contextPruning;
 assert.equal(cfg.mode,'cache-ttl');assert.ok(!cfg.tools.allow.includes('exec'));
 const data='page header\n'+'a '.repeat(4500)+'\nINVOICE ABC-19745 EUR 99\n'+'b '.repeat(3400)+'end';
 const e=extractEvidence(data,'Invoice ABC-19745');
 assert.match(e,/EUR 99/);assert.ok(e.length<7500);
 assert.equal(extractEvidence(data,'Translate the full text'),data);
 const messages=[{role:'user',content:'Invoice ABC-19745'}];
 for(const [id,action,content] of [['a','snapshot',data],['b','navigate',data],['c','snapshot',data+'2'],['d','snapshot',data+'3'],['e','snapshot',data+'3']]){
   messages.push({role:'assistant',tool_calls:[{id,function:{name:'browser',arguments:JSON.stringify({action})}}]},{role:'tool',tool_call_id:id,content});
 }
 const copy=structuredClone(messages),out=compactMessages(messages);
 assert.deepEqual(messages,copy);
 assert.ok(out[2].content.length<3600);assert.equal(out[4].content,data);
 assert.match(out[8].content,/Duplicate/);assert.ok(out[10].content.includes(data));
 assert.deepEqual(out.map(m=>m.tool_call_id),messages.map(m=>m.tool_call_id));
});
test('parallel lead gets bounded notes with evidence attribution',()=>{
 const text='a'.repeat(1300)+'\nwarning 83\n'+'x'.repeat(1500);
 const items=[{role:'data',text},{role:'coding',text}];
 const [a,b]=teamDigest(items);
 assert.equal(b.sameAs,'data');assert.match(a.text,/warning 83/);assert.ok(a.text.length<2200);
 assert.equal(items[0].text,text);
});
test('router samples ignore route aliases, cache hits and incomplete headers',()=>{
 const h=new Headers({'x-omniroute-model':'a/b','x-omniroute-provider':'a','x-omniroute-fallback-attempts':'2'});
 assert.equal(routerStats(h).fallbacks,2);
 h.set('x-omniroute-cache-hit','true');assert.equal(routerStats(h).model,undefined);
 h.delete('x-omniroute-cache-hit');h.set('x-omniroute-model','lord-ir-summary');assert.equal(routerStats(h).model,undefined);
});
test('tenant telemetry keeps a namespaced Workers AI model through the performance sink without forwarding account identifiers',()=>{
 const h=new Headers({'x-omniroute-provider':'cf','x-omniroute-model':'@cf/example/next-1.2',
   'x-omniroute-selected-connection-id':'private-account','x-omniroute-response-cost':'0.0000001'});
 const sample=routerStats(h);
 assert.equal(backend(sample),'cf/@cf/example/next-1.2');
 assert.equal(sample.nanoUSD,100);
 assert.doesNotMatch(JSON.stringify(sample),/private-account/);
 for(const invalid of ['@cf/','@other/publisher/model','cf/@cf/example/model','user@example.org','@cf/acme/pkg@1','@cf/'+'a'.repeat(161)]){
   h.set('x-omniroute-model',invalid);
   assert.equal(backend(routerStats(h)),undefined,invalid);
 }
 h.set('x-omniroute-model','@cf/example/next-1.2');
 h.set('x-omniroute-cache-hit','1');
 assert.equal(backend(routerStats(h)),undefined);
});
