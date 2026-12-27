import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough,Readable} from 'node:stream';
import {readSite,reopenSite} from '../infra/tenant/docker.mjs';

test('preview accepts exactly the byte frame without waiting on Docker EOF',{timeout:1500},async()=>{
  const stream=new PassThrough();
  const text='<!doctype html><main>نتيجة 📥</main>',body=Buffer.from(text);
  const ready=readSite(stream,body.length);
  stream.write(body.subarray(0,22));
  await new Promise(resolve=>setImmediate(resolve));
  stream.write(body.subarray(22));
  assert.equal(await ready,text);
  assert.equal(stream.writableEnded,false);
});
test('preview rejects malformed lengths and broken streams without copying page text into diagnostics',async()=>{
  for(const size of [0,-1,1.2,65537,NaN])await assert.rejects(readSite(null,size),/Invalid preview length/);
  for(const size of [3,12])await assert.rejects(readSite(Readable.from([Buffer.from('SECRET')]),size),/^(Error: )?(Incomplete|Oversize) preview$/);
  await assert.rejects(reopenSite('آ'.repeat(32769)),/Invalid preview size/);
});
