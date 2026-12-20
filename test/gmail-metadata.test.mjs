import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {workSources} from '../lib/work-sources.mjs';

async function connected(t){
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES('reader')");
  t.after(()=>db.close());
  const env={LORD_GOOGLE_ID:'test',LORD_GOOGLE_SECRET:'test',LORD_CONNECTION_KEY:'x'.repeat(32)};
  const plain=text=>({mimeType:'text/plain',body:{data:Buffer.from(text).toString('base64url')}});
  const messages={
    a:{payload:{...plain('Full text'),headers:[{name:'SUBJECT',value:'Report'},{name:'From',value:'Sender'}]}},
    b:{payload:plain('No headers')},
    c:{snippet:'Only a snippet'},
    d:{payload:{headers:[null,{name:42},{name:'subject',value:{}},{name:'From',value:'Other'}]},snippet:'Excerpt'},
    e:{payload:{headers:'malformed'}}
  };
  const transport=async url=>{
    if(url.endsWith('/token'))return Response.json({token_type:'bearer',access_token:'test',scope:'https://www.googleapis.com/auth/gmail.readonly'});
    const path=new URL(url).pathname;
    if(path.endsWith('/messages'))return Response.json({messages:Object.keys(messages).map(id=>({id}))});
    return Response.json(messages[path.split('/').at(-1)]);
  };
  const service=workSources(db,{origin:'https://example.org',env,transport});
  const act=(action,d={})=>service.action('reader','session',{provider:'gmail',action,...d});
  const q=new URL((await act('connect')).url).searchParams;
  q.set('code','fixture');
  await act('confirm',{receipt:await service.callback('gmail',q)});
  return act;
}

test('Gmail lists the whole page even if some messages have missing or malformed metadata',async t=>{
  const act=await connected(t);
  const {items}=await act('list');
  assert.deepEqual(items.map(x=>x.name),['Report — Sender','Gmail','Gmail','Other','Gmail']);
  assert.deepEqual(items.map(x=>x.id),['a','b','c','d','e']);
});

test('Gmail reads available text without headers, labels excerpts and rejects empty messages',async t=>{
  const act=await connected(t);
  assert.deepEqual(await act('read',{id:'a'}),{name:'Report',content:'Full text',partial:false});
  assert.deepEqual(await act('read',{id:'b'}),{name:'Gmail',content:'No headers',partial:false});
  assert.deepEqual(await act('read',{id:'c'}),{name:'Gmail',content:'Only a snippet',partial:true});
  assert.deepEqual(await act('read',{id:'d'}),{name:'Gmail',content:'Excerpt',partial:true});
  await assert.rejects(act('read',{id:'e'}),{code:'invalid'});
});
