import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

async function listened(s) {s.listen(0,'127.0.0.1');await once(s,'listening');return s.address().port;}
async function waitFor(f) {for(let i=0;i<120;i++){try{const r=await f();if(r)return r;}catch{}await delay(100);}throw Error('timed out');}

test('isolated HTTP workspace keeps one durable run across web restart and scopes selected context and CSV download',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'lord-agent-'));
  const children=new Set();
  let releaseFirst;
  const blockFirst=new Promise(r=>releaseFirst=r);
  const calls=[];
  const broker=createServer(async(req,res)=>{
    const chunks=[];for await(const c of req)chunks.push(c);
    const body=JSON.parse(Buffer.concat(chunks));calls.push(body);
    if(calls.length===1)await blockFirst;
    let result=body.format==='csv'?'name,amount\n"+1+1",-12\n"Coffee, milk",7':'Verified plain result';
    if(body.format==='site')result=JSON.stringify({language:'ar',theme:'ink',brand:'Lord AI',title:'عنوان مختبر',summary:'<script>no</script>',button:'التفاصيل',sections:[{title:'نتيجة العمل',body:'صفحة ثابتة'}]});
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({workspaceId:body.workspaceId,taskId:body.taskId,result}));
  });
  t.after(async()=>{
    releaseFirst();const shutdown=[...children].map(p=>p.exitCode===null&&p.signalCode===null?(p.kill('SIGKILL'),once(p,'exit')):null);
    await Promise.all(shutdown);await new Promise(r=>broker.close(r));await rm(dir,{recursive:true,force:true});
  });
  const brokerPort=await listened(broker);
  const probe=createServer();const port=await listened(probe);await new Promise(r=>probe.close(r));
  const origin='http://127.0.0.1:'+port;
  const env={...process.env,PORT:String(port),APP_ORIGIN:origin,DB_PATH:join(dir,'workspace.sqlite'),AGENT_BROKER_KEY:'test',AGENT_BROKER_URL:'http://127.0.0.1:'+brokerPort+'/run',AGENT_WORKER_MODE:'external',AGENT_EXTENDED_PROTOCOL:'1'};
  function launch(file){const p=spawn(process.execPath,[file],{env,stdio:['ignore','ignore','inherit']});children.add(p);return p;}
  async function api(path,cookie='',data){
    const headers={Origin:origin};if(cookie)headers.Cookie=cookie;
    if(data!==undefined)headers['Content-Type']='application/json';
    return fetch(origin+path,{headers,method:data!==undefined?'POST':'GET',body:data!==undefined?JSON.stringify(data):undefined});
  }
  async function user(handle){const r=await api('/api/register','',{handle,password:'local-test-pass'});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];}
  let web=launch('server.mjs');await waitFor(async()=> (await api('/health')).ok);
  const a=await user('first');const b=await user('second');
  const chat=(await (await api('/api/work',a,{mode:'chat',title:'Target only',file:{name:'input.csv',content:'sku,amount\nx,3'}})).json());
  await api('/api/work',a,{mode:'chat',thread:chat.thread,title:'DO NOT TRANSFER'});
  const forged=await api('/api/work',b,{mode:'agent',sourceEntry:chat.id,title:'Forged',includeSource:true});assert.equal(forged.status,404);
  const csvDraft=(await (await api('/api/work',a,{mode:'agent',title:'Make CSV',sourceEntry:chat.id,includeSource:true,includeAttachment:true,format:'csv'})).json()).id;
  const textDraft=(await (await api('/api/work',b,{mode:'agent',title:'Give a text result'})).json()).id;
  assert.equal((await api('/api/agent/submit',a,{id:csvDraft})).status,200);
  const worker=launch('lib/agent-worker.mjs');
  await waitFor(()=>calls.length===1);
  assert.equal((await api('/api/agent/submit',b,{id:textDraft})).status,200);
  const run=async(cookie,id)=>(await api('/api/agent/run?id='+id,cookie)).json();
  assert.equal((await run(a,csvDraft)).state,'running');assert.equal((await run(b,textDraft)).state,'queued');
  const gone=once(web,'exit');web.kill('SIGTERM');await gone;
  web=launch('server.mjs');await waitFor(async()=> (await api('/health')).ok);
  assert.equal((await run(a,csvDraft)).state,'running');assert.equal((await run(b,textDraft)).state,'queued');
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].context,{message:'Target only',attachment:{name:'input.csv',content:'sku,amount\nx,3'}});
  releaseFirst();
  await waitFor(async()=> (await run(b,textDraft)).state==='complete');
  assert.equal(calls.length,2);
  assert.equal(calls[1].context,undefined);
  assert.deepEqual((await run(a,csvDraft)).events.map(x=>x.state),['draft','queued','running','complete']);
  assert.deepEqual((await run(a,csvDraft)).csv,{after:2,before:1,columns:2});
  const path='/api/agent/artifact?id='+csvDraft;
  assert.equal((await api(path)).status,401);
  assert.equal((await api(path,b)).status,404);
  const download=await api(path,a);
  assert.equal(download.headers.get('content-type'),'text/csv; charset=utf-8');
  assert.match(download.headers.get('content-disposition'),/^attachment;/);
  assert.equal(download.headers.get('cache-control'),'private, no-store');
  const csv=Buffer.from(await download.clone().arrayBuffer());
  const digest=input=>createHash('sha256').update(input).digest('hex');
  const manifest=await (await api(path+'&manifest=1',a)).json();
  assert.deepEqual(manifest,{format:'csv',bytes:csv.length,sha256:digest(csv),resultSha256:digest(csv.subarray(3))});
  assert.equal(await download.text(),'"name","amount"\r\n"\'+1+1","-12"\r\n"Coffee, milk","7"\r\n');
  assert.equal((await api('/api/agent/submit',a,{id:csvDraft})).status,200);
  await delay(1100);assert.equal(calls.length,2);
  const siteDraft=(await (await api('/api/work',a,{mode:'agent',title:'Create a work preview',format:'site'})).json()).id;
  assert.equal((await api('/api/agent/submit',a,{id:siteDraft})).status,200);
  await waitFor(async()=> (await run(a,siteDraft)).state==='complete');
  const previewPath='/api/agent/site-preview?id='+siteDraft;
  assert.equal((await api(previewPath)).status,401);
  assert.equal((await api(previewPath,b)).status,404);
  const preview=await api(previewPath,a);
  assert.equal(preview.status,200);
  assert.match(preview.headers.get('content-security-policy'),/^sandbox; default-src 'none'/);
  assert.equal(preview.headers.get('cache-control'),'private, no-store');
  const html=await preview.text();
  assert.match(html,/id="details"/);
  assert.match(html,/&lt;script&gt;no/);
  const zipPath='/api/agent/artifact?id='+siteDraft;
  assert.equal((await api(zipPath,b)).status,404);
  const zipResponse=await api(zipPath,a);
  assert.equal(zipResponse.headers.get('content-type'),'application/zip');
  const zip=Buffer.from(await zipResponse.arrayBuffer());
  const site=await (await api(zipPath+'&manifest=1',a)).json();
  assert.equal(site.format,'zip');
  assert.equal(site.sha256,digest(zip));
  assert.equal(site.bytes,zip.length);
  assert.equal(zip.readUInt32LE(0),0x04034b50);
  assert.equal(zip.subarray(40,40+zip.readUInt32LE(22)).toString(),html);
  assert.equal(worker.exitCode,null);
});
